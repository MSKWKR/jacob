import asyncio

import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from jacob.firebase_auth import (
    EmailNotVerifiedError,
    InvalidTokenError,
    ledger_id_for_uid,
)
from tests.conftest import EMAIL, PROJECT_ID, UID, make_test_verifier, mint_token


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
