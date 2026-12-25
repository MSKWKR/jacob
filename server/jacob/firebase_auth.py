"""Verify Firebase Authentication ID tokens via Google's public JWKS endpoint."""

import asyncio
import hashlib
import logging
import re
import time
from dataclasses import dataclass

import httpx
import jwt

log = logging.getLogger(__name__)

_DEFAULT_JWKS_URL = (
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"
)
_MAX_AGE = re.compile(r"max-age=(\d+)")
_MIN_CACHE_SECONDS = 60.0
_MAX_CACHE_SECONDS = 86_400.0
_DEFAULT_CACHE_SECONDS = 3600.0
_REFRESH_COOLDOWN_SECONDS = 15.0
_LEEWAY_SECONDS = 30


class AuthError(Exception):
    """Base authentication error."""


class InvalidTokenError(AuthError):
    """Token is missing, malformed, expired, or has an invalid signature."""


class EmailNotVerifiedError(AuthError):
    """Token is valid, but the Firebase account's email address is not verified."""


@dataclass(frozen=True)
class VerifiedUser:
    uid: str
    email: str
    ledger: str


def ledger_id_for_uid(uid: str) -> str:
    """Deterministic, filesystem-safe ledger ID derived from a Firebase UID."""
    digest = hashlib.sha256(uid.encode("utf-8")).hexdigest()[:32]
    return f"u-{digest}"


class FirebaseVerifier:
    """Verifies Firebase RS256 ID tokens and caches Google's public signing keys."""

    def __init__(
        self,
        project_id: str,
        *,
        jwks_url: str = _DEFAULT_JWKS_URL,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self.project_id = project_id
        self.issuer = f"https://securetoken.google.com/{project_id}"
        self.jwks_url = jwks_url
        self._client = http_client
        self._lock = asyncio.Lock()
        self._keys: dict[str, object] = {}
        self._expires_at = 0.0
        self._last_fetch_at = 0.0

    async def _fetch_keys(self) -> None:
        now = time.monotonic()
        self._last_fetch_at = now
        try:
            if self._client is not None:
                response = await self._client.get(self.jwks_url, timeout=10.0)
            else:
                async with httpx.AsyncClient() as client:
                    response = await client.get(self.jwks_url, timeout=10.0)
            response.raise_for_status()
            payload = response.json()
        except Exception as exc:
            log.warning("failed to fetch Firebase JWKS: %s", type(exc).__name__)
            if not self._keys:
                raise InvalidTokenError("Unable to fetch signing keys") from None
            return

        raw_keys = payload.get("keys") if isinstance(payload, dict) else None
        if not isinstance(raw_keys, list) or not raw_keys:
            if not self._keys:
                raise InvalidTokenError("Signing keys response was empty")
            return

        parsed: dict[str, object] = {}
        for item in raw_keys:
            if not isinstance(item, dict) or not isinstance(item.get("kid"), str):
                continue
            try:
                parsed[item["kid"]] = jwt.PyJWK.from_dict(item).key
            except Exception as exc:
                log.warning("skipping unreadable Firebase JWK: %s", type(exc).__name__)
                continue
        if not parsed:
            if not self._keys:
                raise InvalidTokenError("No usable signing keys")
            return

        self._keys = parsed
        self._last_fetch_at = now
        ttl = _DEFAULT_CACHE_SECONDS
        cache_control = response.headers.get("cache-control", "")
        match = _MAX_AGE.search(cache_control)
        if match:
            ttl = max(_MIN_CACHE_SECONDS, min(_MAX_CACHE_SECONDS, float(match.group(1))))
        self._expires_at = now + ttl

    async def _get_key(self, kid: str) -> object:
        now = time.monotonic()
        key = self._keys.get(kid) if now < self._expires_at else None
        if key is not None:
            return key
        async with self._lock:
            now = time.monotonic()
            if not self._keys or now >= self._expires_at:
                if not self._keys or now - self._last_fetch_at >= _REFRESH_COOLDOWN_SECONDS:
                    await self._fetch_keys()
            key = self._keys.get(kid)
            if key is None and now - self._last_fetch_at >= _REFRESH_COOLDOWN_SECONDS:
                await self._fetch_keys()
                key = self._keys.get(kid)
        if key is None:
            raise InvalidTokenError("Unknown signing key")
        return key

    async def verify(self, token: str) -> VerifiedUser:
        if not token or len(token) > 8192:
            raise InvalidTokenError("Invalid token length")
        try:
            header = jwt.get_unverified_header(token)
        except jwt.PyJWTError:
            raise InvalidTokenError("Malformed token header") from None

        if header.get("alg") != "RS256":
            raise InvalidTokenError("Unsupported token algorithm")
        kid = header.get("kid")
        if not isinstance(kid, str) or not kid:
            raise InvalidTokenError("Missing key id")

        key = await self._get_key(kid)
        try:
            claims = jwt.decode(
                token,
                key=key,
                algorithms=["RS256"],
                audience=self.project_id,
                issuer=self.issuer,
                leeway=_LEEWAY_SECONDS,
                options={"require": ["exp", "iat", "sub", "aud", "iss"]},
            )
        except jwt.PyJWTError:
            raise InvalidTokenError("Token verification failed") from None

        now_epoch = time.time()
        iat = claims.get("iat")
        if (
            isinstance(iat, bool)
            or not isinstance(iat, int | float)
            or iat > now_epoch + _LEEWAY_SECONDS
        ):
            raise InvalidTokenError("Invalid issued-at claim")
        auth_time = claims.get("auth_time")
        if auth_time is not None and (
            isinstance(auth_time, bool)
            or not isinstance(auth_time, int | float)
            or auth_time > now_epoch + _LEEWAY_SECONDS
        ):
            raise InvalidTokenError("Invalid auth_time claim")

        sub = claims.get("sub")
        if not isinstance(sub, str) or not sub or len(sub) > 128:
            raise InvalidTokenError("Invalid subject claim")
        email = claims.get("email")
        if not isinstance(email, str) or not email or len(email) > 320:
            raise InvalidTokenError("Missing email claim")
        if claims.get("email_verified") is not True:
            raise EmailNotVerifiedError("Email address is not verified")

        return VerifiedUser(uid=sub, email=email, ledger=ledger_id_for_uid(sub))
