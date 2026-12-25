"""Pure ASGI guard: origin, Firebase ID token, email verification and body size."""

import logging
import traceback
from collections.abc import Awaitable, Callable

from starlette.responses import JSONResponse

from jacob.firebase_auth import EmailNotVerifiedError, InvalidTokenError, VerifiedUser

log = logging.getLogger(__name__)

MAX_BODY = 5 * 1024 * 1024
_API = "/api/"
_PUBLIC_API = {("GET", "/api/v1/auth-config")}

TokenVerifier = Callable[[str], Awaitable[VerifiedUser]]


class Guard:
    def __init__(self, app, *, verify_token: TokenVerifier, max_body: int = MAX_BODY):
        self.app = app
        self.verify_token = verify_token
        self.max_body = max_body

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

        body = await self._read_body(headers, receive)
        if body is None:
            await _error(413, "Request body too large", scope, receive, send)
            return

        replayed = False
        started = False

        async def replay():
            nonlocal replayed
            if replayed:
                return await receive()
            replayed = True
            return {"type": "http.request", "body": body, "more_body": False}

        async def track(message):
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
                if no_store:
                    resp_headers = [
                        (key, value) for key, value in message["headers"] if key != b"cache-control"
                    ]
                    message = {
                        **message,
                        "headers": [*resp_headers, (b"cache-control", b"no-store")],
                    }
            await send(message)

        try:
            await self.app(scope, replay, track)
        except Exception as exc:
            # No message or traceback text: either could quote item text or tokens.
            frame = traceback.extract_tb(exc.__traceback__)[-1]
            log.error(
                "request failed: %s at %s:%s", type(exc).__name__, frame.filename, frame.lineno
            )
            if not started:
                await _error(500, "Internal server error", scope, receive, send)

    async def _read_body(self, headers, receive) -> bytes | None:
        """Read the whole body, or return None as soon as it is known to exceed the limit."""
        for name, value in headers:
            if name == b"content-length" and value.isdigit() and int(value) > self.max_body:
                return None
        body = bytearray()
        while True:
            message = await receive()
            if message["type"] != "http.request":
                return bytes(body)
            body += message.get("body", b"")
            if len(body) > self.max_body:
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
    return all(
        value.partition(b"://")[2] == host and host for name, value in headers if name == b"origin"
    )


async def _error(status, detail, scope, receive, send, headers=None):
    await JSONResponse({"detail": detail}, status, headers)(scope, receive, send)
