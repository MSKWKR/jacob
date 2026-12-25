"""Pure ASGI guard: origin, token and body size are checked before the app sees anything."""

import hmac
import logging
import traceback

from starlette.responses import JSONResponse

log = logging.getLogger(__name__)

MAX_BODY = 5 * 1024 * 1024
_API = "/api/"


class Guard:
    def __init__(self, app, *, token: str, max_body: int = MAX_BODY):
        self.app = app
        self.token = token.encode()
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
        if not _public(scope) and not self._authorized(headers):
            await _error(
                401,
                "Invalid or missing token",
                scope,
                receive,
                send,
                {"WWW-Authenticate": "Bearer"},
            )
            return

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
            started = started or message["type"] == "http.response.start"
            await send(message)

        try:
            await self.app(scope, replay, track)
        except Exception as exc:
            # No message or traceback text: either could quote item text.
            frame = traceback.extract_tb(exc.__traceback__)[-1]
            log.error(
                "request failed: %s at %s:%s", type(exc).__name__, frame.filename, frame.lineno
            )
            if not started:
                await _error(500, "Internal server error", scope, receive, send)

    def _authorized(self, headers) -> bool:
        value = next((v for name, v in headers if name == b"authorization"), b"")
        scheme, _, token = value.partition(b" ")
        return scheme.lower() == b"bearer" and hmac.compare_digest(token, self.token)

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


def _public(scope) -> bool:
    """The health check and the app's own files. They hold no data."""
    return scope["method"] in ("GET", "HEAD") and not scope["path"].startswith(_API)


def _same_origin(headers) -> bool:
    """Only the app served from this address may call; other sites and "null" may not."""
    host = next((value for name, value in headers if name == b"host"), b"")
    return all(
        value.partition(b"://")[2] == host and host for name, value in headers if name == b"origin"
    )


async def _error(status, detail, scope, receive, send, headers=None):
    await JSONResponse({"detail": detail}, status, headers)(scope, receive, send)
