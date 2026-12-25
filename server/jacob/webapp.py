"""Serves the built app, so the phone needs one address and no cross-origin access."""

from pathlib import Path

from starlette.staticfiles import StaticFiles

_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
}


class WebApp(StaticFiles):
    """Static files that a phone always revalidates, except those with a hash in their name."""

    def __init__(self, directory: Path):
        super().__init__(directory=directory, html=True)

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        hashed = Path(path).parts[:1] == ("assets",) and response.status_code == 200
        response.headers["Cache-Control"] = (
            "public, max-age=31536000, immutable" if hashed else "no-cache"
        )
        response.headers.update(_HEADERS)
        return response
