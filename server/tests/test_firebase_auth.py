import asyncio

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from jacob.firebase_auth import (
    EmailNotVerifiedError,
    FirebaseVerifier,
    InvalidTokenError,
    ledger_id_for_uid,
)
from jacob.main import create_app
from tests.conftest import EMAIL, PROJECT_ID, UID, make_test_verifier, mint_token
from tests.fake_firebase import AUTH, JWKS_PAYLOAD


def verify(token: str):
    verifier = make_test_verifier(PROJECT_ID)
    return asyncio.run(verifier.verify(token))


def test_accepts_valid_verified_firebase_token():
    user = verify(mint_token())
    assert user.uid == UID
    assert user.email == EMAIL
    assert user.ledger == ledger_id_for_uid(UID)
    assert user.ledger.startswith("u-")
    assert len(user.ledger) == 34


def test_rejects_unverified_email():
    with pytest.raises(EmailNotVerifiedError):
        verify(mint_token(email_verified=False))


def test_rejects_expired_wrong_audience_wrong_key_and_unknown_kid():
    with pytest.raises(InvalidTokenError):
        verify(mint_token(exp_offset=-120))
    with pytest.raises(InvalidTokenError):
        verify(mint_token(project_id="other-project"))
    with pytest.raises(InvalidTokenError):
        verify(mint_token(kid="unknown-kid"))
    other_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    with pytest.raises(InvalidTokenError):
        verify(mint_token(private_key=other_key))
    with pytest.raises(InvalidTokenError):
        verify(mint_token(iat_offset=120))
    with pytest.raises(InvalidTokenError):
        verify(mint_token(email=""))
    with pytest.raises(InvalidTokenError):
        verify("not-a-jwt")


def test_signing_key_outage_never_uses_expired_keys_or_hammers_provider(make_settings):
    replies = [
        httpx.Response(200, json=JWKS_PAYLOAD),
        httpx.Response(503),
        httpx.Response(200, json=JWKS_PAYLOAD),
    ]

    def fetch(request):
        return replies.pop(0)

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(fetch)) as client:
            verifier = FirebaseVerifier(PROJECT_ID, http_client=client)
            app = create_app(make_settings(), verify_token=verifier.verify)
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="https://test", headers=AUTH
            ) as api:
                assert (await api.post("/api/v1/session")).status_code == 200
                verifier._expires_at = 0
                verifier._last_fetch_at -= 60
                for _ in range(2):
                    response = await api.post("/api/v1/session")
                    assert response.status_code == 503
                    assert response.headers["cache-control"] == "no-store"
                assert len(replies) == 1
                verifier._last_fetch_at -= 60
                assert (await api.post("/api/v1/session")).status_code == 200

    asyncio.run(run())
