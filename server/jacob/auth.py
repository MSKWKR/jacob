"""Pure ASGI guard: origin, Firebase ID token, email verification, headers and body size."""

import asyncio
import logging
import time
import traceback
from collections import OrderedDict
from collections.abc import Awaitable, Callable

from starlette.responses import JSONResponse

from jacob.firebase_auth import (
    EmailNotVerifiedError,
    InvalidTokenError,
    SigningKeysUnavailable,
    VerifiedUser,
)

log = logging.getLogger(__name__)

MAX_BODY = 5 * 1024 * 1024
BODY_TIMEOUT_SECONDS = 15.0
_API = "/api/"
_PUBLIC_API = {("GET", "/api/v1/auth-config")}
_BODYLESS_METHODS = {"GET", "HEAD", "OPTIONS"}
_WRITE_BURST = 40
_WRITES_PER_SECOND = 2
_MAX_CONCURRENT_WRITES = 4
_MAX_RATE_BUCKETS = 2048
_SECURITY_HEADERS = (
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"referrer-policy", b"no-referrer"),
    (b"permissions-policy", b"camera=(), geolocation=(), microphone=(self)"),
)

TokenVerifier = Callable[[str], Awaitable[VerifiedUser]]


class _RequestLimit:
    """One in-flight request per UID, with separate pools for sync, text and photos."""

    def __init__(self, burst: int, per_second: int, concurrent: int):
        self.burst = burst
        self.per_second = per_second
        self.concurrent = concurrent
        self.buckets: OrderedDict[str, tuple[float, float]] = OrderedDict()
        self.active: set[str] = set()

    def acquire(self, uid: str) -> bool:
        if uid in self.active or len(self.active) >= self.concurrent:
            return False
        now = time.monotonic()
        available, previous = self.buckets.pop(uid, (self.burst, now))
        available = min(self.burst, available + (now - previous) * self.per_second)
        accepted = available >= 1
        self.buckets[uid] = (available - int(accepted), now)
        if len(self.buckets) > _MAX_RATE_BUCKETS:
            self.buckets.popitem(last=False)
        if accepted:
            self.active.add(uid)
        return accepted


class Guard:
    def __init__(
        self,
        app,
        *,
        verify_token: TokenVerifier,
        max_body: int = MAX_BODY,
        path_limits: dict[str, int] | None = None,
    ):
        self.app = app
        self.verify_token = verify_token
        self.max_body = max_body
        self.path_limits = path_limits or {}
        writes = _RequestLimit(_WRITE_BURST, _WRITES_PER_SECOND, _MAX_CONCURRENT_WRITES)
        self.limits = {
            "/api/v1/session": writes,
            "/api/v1/sync": writes,
            # Allow one whole classification batch, including local mapping hits.
            "/api/v1/classify": _RequestLimit(burst=50, per_second=5, concurrent=5),
            "/api/v1/photo-identify": _RequestLimit(burst=6, per_second=1, concurrent=4),
        }

    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan":
            await self.app(scope, receive, send)
            return
        if scope["type"] != "http":
            await send({"type": "websocket.close", "code": 1008})
            return

        headers = scope["headers"]
        if not _same_origin(headers):
            await _error(403, "Origin not allowed", scope, receive, send)
            return
        protected = not _public(scope)
        no_store = protected or scope["path"].startswith(_API)
        if protected:
            token = _bearer(headers)
            if token is None:
                await _error(
                    401,
                    "Invalid or missing token",
                    scope,
                    receive,
                    send,
                    {"WWW-Authenticate": "Bearer"},
                )
                return
            try:
                user = await self.verify_token(token)
            except SigningKeysUnavailable:
                await _error(503, "Authentication unavailable", scope, receive, send)
                return
            except EmailNotVerifiedError:
                await _error(403, "Email not verified", scope, receive, send)
                return
            except InvalidTokenError:
                await _error(
                    401,
                    "Invalid or missing token",
                    scope,
                    receive,
                    send,
                    {"WWW-Authenticate": "Bearer"},
                )
                return
            if (
                scope["path"] != "/api/v1/session"
                and _header(headers, b"x-jacob-ledger") != user.ledger.encode()
            ):
                await _error(403, "Ledger mismatch", scope, receive, send)
                return
            state = scope.setdefault("state", {})
            state["ledger"] = user.ledger
            state["email"] = user.email
            state["uid"] = user.uid

            limit = self.limits.get(scope["path"])
            if scope["method"] == "POST" and limit is not None:
                if not limit.acquire(user.uid):
                    await _error(
                        429, "Request rate limit", scope, receive, send, {"Retry-After": "1"}
                    )
                    return
                try:
                    await self._serve(scope, receive, send, no_store)
                finally:
                    limit.active.remove(user.uid)
                return

        await self._serve(scope, receive, send, no_store)

    async def _serve(self, scope, receive, send, no_store: bool):
        headers = scope["headers"]
        method = scope["method"]
        if method in _BODYLESS_METHODS:
            content_length = _header(headers, b"content-length")
            if content_length.isdigit() and int(content_length) > 0:
                await _error(413, "Request body not allowed", scope, receive, send)
                return
            next_receive = receive
        else:
            limit = (
                self.max_body
                if scope["path"] == "/api/v1/sync"
                else self.path_limits.get(scope["path"], 16 * 1024)
            )
            try:
                body = await asyncio.wait_for(
                    self._read_body(headers, receive, limit), timeout=BODY_TIMEOUT_SECONDS
                )
            except TimeoutError:
                await _error(408, "Request timeout", scope, receive, send)
                return
            if body is None:
                await _error(413, "Request body too large", scope, receive, send)
                return
            replayed = False

            async def replay():
                nonlocal replayed
                if replayed:
                    return await receive()
                replayed = True
                return {"type": "http.request", "body": body, "more_body": False}

            next_receive = replay

        started = False

        async def track(message):
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
                resp_headers = list(message["headers"])
                present = {key.lower() for key, _ in resp_headers}
                for key, value in _SECURITY_HEADERS:
                    if key not in present:
                        resp_headers.append((key, value))
                if no_store:
                    resp_headers = [
                        (key, value)
                        for key, value in resp_headers
                        if key.lower() != b"cache-control"
                    ]
                    resp_headers.append((b"cache-control", b"no-store"))
                message = {**message, "headers": resp_headers}
            await send(message)

        try:
            await self.app(scope, next_receive, track)
        except Exception as exc:
            # No message or traceback text: either could quote item text or tokens.
            frame = traceback.extract_tb(exc.__traceback__)[-1]
            log.error(
                "request failed: %s at %s:%s", type(exc).__name__, frame.filename, frame.lineno
            )
            if not started:
                await _error(500, "Internal server error", scope, receive, send)

    async def _read_body(self, headers, receive, limit: int) -> bytes | None:
        """Read the whole body, or return None as soon as it is known to exceed the limit."""
        for name, value in headers:
            if name == b"content-length" and value.isdigit() and int(value) > limit:
                return None
        body = bytearray()
        while True:
            message = await receive()
            if message["type"] != "http.request":
                return bytes(body)
            body += message.get("body", b"")
            if len(body) > limit:
                return None
            if not message.get("more_body", False):
                return bytes(body)


def _bearer(headers) -> str | None:
    raw = _header(headers, b"authorization")
    scheme, _, token_bytes = raw.partition(b" ")
    if scheme.lower() != b"bearer" or not token_bytes or len(token_bytes) > 8192:
        return None
    try:
        token = token_bytes.decode("ascii")
    except UnicodeDecodeError:
        return None
    if any(ord(ch) < 0x21 or ord(ch) > 0x7E for ch in token):
        return None
    return token


def _public(scope) -> bool:
    """The health check, public auth config, and the app's own files."""
    if (scope["method"], scope["path"]) in _PUBLIC_API:
        return True
    return scope["method"] in ("GET", "HEAD") and not scope["path"].startswith(_API)


def _header(headers, key: bytes) -> bytes:
    return next((value for name, value in headers if name == key), b"")


def _same_origin(headers) -> bool:
    """Only the app served from this address may call; other sites and "null" may not."""
    host = next((value for name, value in headers if name == b"host"), b"")
    if not host:
        return not any(name == b"origin" for name, _ in headers)
    for name, value in headers:
        if name != b"origin":
            continue
        scheme, sep, authority = value.partition(b"://")
        if not sep or scheme not in (b"http", b"https") or authority != host:
            return False
    return True


async def _error(status, detail, scope, receive, send, headers=None):
    merged = {
        **{key.decode(): value.decode() for key, value in _SECURITY_HEADERS},
        "Cache-Control": "no-store",
        **(headers or {}),
    }
    await JSONResponse({"detail": detail}, status, merged)(scope, receive, send)
