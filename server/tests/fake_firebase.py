"""Deterministic in-memory RSA keypair and Firebase ID token minter for tests."""

import json
import time

import httpx
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa

from jacob.firebase_auth import FirebaseVerifier, ledger_id_for_uid

PROJECT_ID = "jacob-test-project"
API_KEY = "fake-test-api-key"
JWKS_URL = "https://jwks.test/keys"
UID = "firebase-user-personal"
OTHER_UID = "firebase-user-other"
EMAIL = "alice@example.com"
OTHER_EMAIL = "bob@example.com"
LEDGER = ledger_id_for_uid(UID)
OTHER_LEDGER = ledger_id_for_uid(OTHER_UID)

KEY_ID = "test-kid-1"
PRIVATE_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
PUBLIC_JWK = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(PRIVATE_KEY.public_key()))
PUBLIC_JWK["kid"] = KEY_ID
PUBLIC_JWK["use"] = "sig"
PUBLIC_JWK["alg"] = "RS256"
JWKS_PAYLOAD = {"keys": [PUBLIC_JWK]}
PUBLIC_KEY = jwt.PyJWK.from_dict(PUBLIC_JWK).key


def mint_token(
    uid: str = UID,
    *,
    email: str = EMAIL,
    email_verified: bool = True,
    project_id: str = PROJECT_ID,
    exp_offset: int = 3600,
    iat_offset: int = -10,
    kid: str = KEY_ID,
    private_key=None,
    extra_claims: dict | None = None,
) -> str:
    now = int(time.time())
    payload = {
        "iss": f"https://securetoken.google.com/{project_id}",
        "aud": project_id,
        "sub": uid,
        "user_id": uid,
        "email": email,
        "email_verified": email_verified,
        "auth_time": now - 10,
        "iat": now + iat_offset,
        "exp": now + exp_offset,
    }
    if extra_claims:
        payload.update(extra_claims)
    return jwt.encode(
        payload,
        private_key or PRIVATE_KEY,
        algorithm="RS256",
        headers={"kid": kid},
    )


def make_test_verifier(project_id: str = PROJECT_ID) -> FirebaseVerifier:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=JWKS_PAYLOAD, headers={"cache-control": "max-age=3600"})

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return FirebaseVerifier(project_id, jwks_url=JWKS_URL, http_client=client)


TOKEN = mint_token()
AUTH = {"Authorization": f"Bearer {TOKEN}", "X-Jacob-Ledger": LEDGER}
