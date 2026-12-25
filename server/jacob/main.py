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
from starlette.exceptions import HTTPException

from jacob import classify, db, summary, sync
from jacob.auth import Guard, TokenVerifier
from jacob.config import ConfigError, Settings, load_categories, load_settings
from jacob.firebase_auth import FirebaseVerifier
from jacob.models import ClassifyRequest, ClassifyResponse, SyncRequest, SyncResponse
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
        with closing(db.connect(path)) as conn:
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
    active_ledgers: dict[str, Settings] = {}

    def _ledger(ledger_id: str) -> Settings:
        cached = active_ledgers.get(ledger_id)
        if cached is not None and cached.db_path.is_file():
            return cached
        with ledger_lock:
            target = settings.for_ledger(ledger_id)
            if not target.db_path.is_file():
                _prepare_database(target)
            active_ledgers[ledger_id] = target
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
        allowed_emails=settings.allowed_email_set,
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
        root = settings.ledger_root
        if not root.is_dir() or not os.access(root, os.W_OK):
            log.error("health check failed: ledger directory unavailable")
            return JSONResponse({"status": "error"}, 503)
        ledgers_snapshot = list(active_ledgers.values())
        if any(not ledger.db_path.is_file() for ledger in ledgers_snapshot):
            log.error("health check failed: active ledger database missing")
            return JSONResponse({"status": "error"}, 503)
        # Probe at most one active database to verify SQLite health in O(1) time.
        if ledgers_snapshot:
            sample = ledgers_snapshot[0]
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
        ledger = _ledger(request.state.ledger)
        with closing(db.connect(ledger.db_path)) as conn:
            db.check_ledger(conn, ledger.ledger)
            return sync.run_sync(conn, body, names)

    @app.post("/api/v1/classify")
    async def classify_route(body: ClassifyRequest, request: Request) -> ClassifyResponse:
        return await classify.classify(
            body,
            client=request.app.state.http,
            settings=_ledger(request.state.ledger),
            categories=categories,
            semaphore=getattr(request.app.state, "classify_semaphore", None),
        )

    @app.get("/api/v1/summary")
    def summary_route(
        request: Request, month: Annotated[str, Query(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")]
    ):
        ledger = _ledger(request.state.ledger)
        with closing(db.connect(ledger.db_path)) as conn:
            db.check_ledger(conn, ledger.ledger)
            rows = conn.execute(
                "SELECT * FROM entries WHERE deleted = 0 AND substr(occurred_on, 1, 7) = ?",
                (month,),
            ).fetchall()
        return summary.summarize(rows, month)

    # Last, so that it only gets what no route above has claimed.
    if settings.app_dir is not None:
        app.mount("/", WebApp(settings.app_dir))
    return app
