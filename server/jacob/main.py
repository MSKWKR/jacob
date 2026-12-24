import logging
import os
import sqlite3
from contextlib import asynccontextmanager, closing
from typing import Annotated
from urllib.parse import quote

import httpx
from fastapi import FastAPI, Query, Request
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from jacob import classify, db, summary, sync
from jacob.auth import Guard
from jacob.config import ConfigError, Settings, load_categories, load_settings
from jacob.models import ClassifyRequest, ClassifyResponse, SyncRequest, SyncResponse

log = logging.getLogger(__name__)


def _prepare_database(settings: Settings) -> None:
    path = settings.db_path
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        # WAL creates files next to the database, so the directory itself must be writable.
        if not os.access(path.parent, os.W_OK):
            raise PermissionError
        with closing(db.connect(path)) as conn:
            db.migrate(conn)
            with db.transaction(conn):
                conn.execute("UPDATE meta SET value = value WHERE key = 'rev'")
    except (OSError, sqlite3.Error) as exc:
        raise ConfigError(
            f"Cannot use the database at {path} ({type(exc).__name__}): check JACOB_DB_PATH and "
            "that its directory and files are writable by the server user"
        ) from None


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or load_settings()
    categories = load_categories(settings.categories_file)
    names = [category.name for category in categories]
    _prepare_database(settings)
    if not settings.openrouter_api_key.get_secret_value():
        log.warning("JACOB_OPENROUTER_API_KEY is not set: classification is disabled")

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        async with httpx.AsyncClient() as client:
            app.state.http = client
            yield

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    # The last middleware added is the outermost, so CORS also covers the guard's responses.
    app.add_middleware(
        Guard,
        token=settings.token.get_secret_value(),
        allowed_origin=settings.allowed_origin,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.allowed_origin],
        allow_methods=["GET", "POST"],
        allow_headers=["Authorization", "Content-Type"],
        allow_credentials=False,
    )

    @app.exception_handler(RequestValidationError)
    async def invalid(request: Request, exc: RequestValidationError):
        # Never echo the input: it is private and may not even be serializable (NaN).
        detail = [
            {key: error[key] for key in ("type", "loc", "msg")} for error in exc.errors()[:20]
        ]
        return JSONResponse({"detail": detail}, 422)

    @app.exception_handler(HTTPException)
    async def http_error(request: Request, exc: HTTPException):
        # FastAPI answers 400 for JSON it cannot parse (e.g. absurdly long integers).
        if exc.status_code == 400:
            return JSONResponse({"detail": "Invalid request body"}, 422)
        return await http_exception_handler(request, exc)

    @app.get("/health")
    def health():
        try:
            # mode=rw so that a missing database is reported instead of silently created
            uri = f"file:{quote(str(settings.db_path.resolve()))}?mode=rw"
            with closing(sqlite3.connect(uri, uri=True, timeout=5.0)) as conn:
                conn.execute("SELECT value FROM meta WHERE key = 'server_id'").fetchone()
        except sqlite3.Error as exc:
            log.error("health check failed: %s", type(exc).__name__)
            return JSONResponse({"status": "error"}, 503)
        return {"status": "ok"}

    @app.post("/api/v1/sync")
    def sync_route(body: SyncRequest) -> SyncResponse:
        with closing(db.connect(settings.db_path)) as conn:
            return sync.run_sync(conn, body, names)

    @app.post("/api/v1/classify")
    async def classify_route(body: ClassifyRequest, request: Request) -> ClassifyResponse:
        return await classify.classify(
            body, client=request.app.state.http, settings=settings, categories=categories
        )

    @app.get("/api/v1/summary")
    def summary_route(month: Annotated[str, Query(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")]):
        with closing(db.connect(settings.db_path)) as conn:
            rows = conn.execute(
                "SELECT * FROM entries WHERE deleted = 0 AND substr(occurred_on, 1, 7) = ?",
                (month,),
            ).fetchall()
        return summary.summarize(rows, month)

    return app
