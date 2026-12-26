import asyncio
import logging
import os
import sqlite3
import threading
from contextlib import asynccontextmanager, closing
from typing import Annotated
from urllib.parse import quote

import httpx
from fastapi import FastAPI, Query, Request
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException

from jacob import classify, db, photo, summary, sync
from jacob.auth import Guard, TokenVerifier
from jacob.config import ConfigError, Settings, load_categories, load_settings
from jacob.firebase_auth import FirebaseVerifier
from jacob.models import (
    ClassifyRequest,
    ClassifyResponse,
    PhotoIdentifyResponse,
    PhotoLocale,
    SyncRequest,
    SyncResponse,
)
from jacob.webapp import WebApp

log = logging.getLogger(__name__)


def _prepare_ledger_dir(settings: Settings) -> None:
    root = settings.ledger_root
    try:
        root.mkdir(parents=True, exist_ok=True)
        if not root.is_dir() or not os.access(root, os.W_OK):
            raise PermissionError
    except OSError as exc:
        raise ConfigError(
            f"Cannot use the ledger directory at {root} ({type(exc).__name__}): check "
            "JACOB_DB_PATH / JACOB_LEDGER_DIR and that it is writable by the server user"
        ) from None


def _prepare_database(settings: Settings) -> None:
    path = settings.db_path
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        # WAL creates files next to the database, so the directory itself must be writable.
        if not os.access(path.parent, os.W_OK):
            raise PermissionError
        with closing(db.connect(path, max_bytes=settings.ledger_max_bytes)) as conn:
            db.migrate(conn, settings.ledger)
            with db.transaction(conn):
                conn.execute("UPDATE meta SET value = value WHERE key = 'rev'")
    except (OSError, sqlite3.Error) as exc:
        raise ConfigError(
            f"Cannot use the database at {path} ({type(exc).__name__}): check JACOB_DB_PATH and "
            "that its directory and files are writable by the server user and belong to this ledger"
        ) from None


def create_app(
    settings: Settings | None = None, *, verify_token: TokenVerifier | None = None
) -> FastAPI:
    os.umask(0o077)
    settings = settings or load_settings()
    categories = load_categories(settings.categories_file)
    names = [category.name for category in categories]
    _prepare_ledger_dir(settings)
    if not settings.openrouter_api_key.get_secret_value():
        log.warning("JACOB_OPENROUTER_API_KEY is not set: classification is disabled")

    ledger_lock = threading.Lock()
    health_sample: Settings | None = None

    def _ledger(ledger_id: str) -> Settings:
        nonlocal health_sample
        target = settings.for_ledger(ledger_id)
        with ledger_lock:
            if not target.db_path.is_file():
                with os.scandir(settings.ledger_root) as files:
                    count = 0
                    for file in files:
                        if (
                            file.name.endswith(".db")
                            and not file.name.startswith(".")
                            and file.is_file()
                        ):
                            count += 1
                            if count >= settings.max_ledgers:
                                raise HTTPException(507, "Ledger capacity reached")
                _prepare_database(target)
            if health_sample is None:
                health_sample = target
        return target

    verifier_holder: dict[str, FirebaseVerifier] = {}

    async def _verify(token: str):
        if verify_token is not None:
            return await verify_token(token)
        verifier = verifier_holder.get("default")
        if verifier is None:
            verifier = FirebaseVerifier(
                settings.firebase_project_id,
                jwks_url=settings.firebase_jwks_url,
            )
            verifier_holder["default"] = verifier
        return await verifier.verify(token)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        async with httpx.AsyncClient() as client:
            app.state.http = client
            app.state.classify_semaphore = asyncio.Semaphore(classify._MAX_CONCURRENT_CLASSIFY)
            app.state.photo_semaphore = asyncio.Semaphore(photo._MAX_CONCURRENT_PHOTO)
            if verify_token is None:
                verifier_holder["default"] = FirebaseVerifier(
                    settings.firebase_project_id,
                    jwks_url=settings.firebase_jwks_url,
                    http_client=client,
                )
            yield

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(
        Guard,
        verify_token=_verify,
        path_limits={"/api/v1/photo-identify": photo.MAX_PHOTO},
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

    @app.exception_handler(sqlite3.OperationalError)
    async def storage_error(request: Request, exc: sqlite3.OperationalError):
        if getattr(exc, "sqlite_errorcode", None) == sqlite3.SQLITE_FULL:
            return JSONResponse({"detail": "Ledger capacity reached"}, 507)
        raise exc

    @app.get("/health")
    def health():
        root = settings.ledger_root
        if not root.is_dir() or not os.access(root, os.W_OK):
            log.error("health check failed: ledger directory unavailable")
            return JSONResponse({"status": "error"}, 503)
        # Probe at most one active database to verify SQLite health in O(1) time.
        sample = health_sample
        if sample is not None:
            try:
                uri = f"file:{quote(str(sample.db_path.resolve()))}?mode=rw"
                with closing(sqlite3.connect(uri, uri=True, timeout=5.0)) as conn:
                    db.check_ledger(conn, sample.ledger)
            except sqlite3.Error as exc:
                log.error("health check failed: %s", type(exc).__name__)
                return JSONResponse({"status": "error"}, 503)
        return {"status": "ok"}

    @app.get("/api/v1/auth-config")
    def auth_config():
        return {
            "apiKey": settings.firebase_api_key,
            "authDomain": settings.effective_firebase_auth_domain,
            "projectId": settings.firebase_project_id,
        }

    @app.post("/api/v1/session")
    def session(request: Request):
        _ledger(request.state.ledger)
        return {"ledger": request.state.ledger, "email": request.state.email}

    @app.post("/api/v1/sync")
    def sync_route(body: SyncRequest, request: Request) -> SyncResponse:
        if sync.has_future_dates(body.changes):
            raise HTTPException(422, "Expense dates or timestamps are too far in the future")
        ledger = _ledger(request.state.ledger)
        with closing(db.connect(ledger.db_path, max_bytes=ledger.ledger_max_bytes)) as conn:
            db.check_ledger(conn, ledger.ledger)
            return sync.run_sync(conn, body, names)

    @app.post("/api/v1/classify")
    async def classify_route(body: ClassifyRequest, request: Request) -> ClassifyResponse:
        return await classify.classify(
            body,
            client=request.app.state.http,
            settings=await run_in_threadpool(_ledger, request.state.ledger),
            categories=categories,
            semaphore=getattr(request.app.state, "classify_semaphore", None),
        )

    @app.post("/api/v1/photo-identify")
    async def photo_identify_route(
        request: Request,
        locale: Annotated[PhotoLocale, Query()] = "zh-TW",
    ) -> PhotoIdentifyResponse:
        jpeg = await request.body()
        if len(jpeg) > photo.MAX_PHOTO:
            raise HTTPException(413, "Photo too large")
        if not photo.looks_like_jpeg(jpeg):
            raise HTTPException(415, "Not a JPEG photo")
        return await photo.identify(
            jpeg,
            locale,
            client=request.app.state.http,
            settings=await run_in_threadpool(_ledger, request.state.ledger),
            semaphore=getattr(request.app.state, "photo_semaphore", None),
        )

    @app.get("/api/v1/summary")
    def summary_route(
        request: Request, month: Annotated[str, Query(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")]
    ):
        ledger = _ledger(request.state.ledger)
        with closing(db.connect(ledger.db_path)) as conn:
            db.check_ledger(conn, ledger.ledger)
            return summary.summarize_db(conn, month, names)

    # Last, so that it only gets what no route above has claimed.
    if settings.app_dir is not None:
        app.mount("/", WebApp(settings.app_dir))
    return app
