"""Classification order: stored mapping, then Jev, then the confidence threshold."""

from contextlib import closing
from datetime import UTC, datetime

import httpx
from starlette.concurrency import run_in_threadpool

from jacob import db, jev, sync
from jacob.config import Category, Settings
from jacob.models import ClassifyRequest, ClassifyResponse, ItemMapping
from jacob.normalize import normalize


async def classify(
    request: ClassifyRequest,
    *,
    client: httpx.AsyncClient,
    settings: Settings,
    categories: list[Category],
) -> ClassifyResponse:
    item = normalize(request.item)
    names = {category.name for category in categories}

    hit = await run_in_threadpool(_lookup, settings, item, names)
    if hit is not None:
        return hit
    if not settings.openrouter_api_key.get_secret_value() or not await run_in_threadpool(
        _reserve_classification, settings
    ):
        return ClassifyResponse(status="pending")

    # No connection or transaction is held across this network call.
    result = await jev.classify(
        item, request.amount, client=client, settings=settings, categories=categories
    )
    if result is None:
        return ClassifyResponse(status="pending")
    category, confidence = result
    if confidence < settings.confidence_threshold:
        return ClassifyResponse(
            status="needs_review", category=category, confidence=confidence, source="jev"
        )
    return await run_in_threadpool(_store, settings, item, category, confidence, names)


def _hit(mapping: ItemMapping | None, names: set[str]) -> ClassifyResponse | None:
    if mapping is None or mapping.category not in names:
        return None
    return ClassifyResponse(
        status="ok", category=mapping.category, source=mapping.source, mapping=mapping
    )


def _lookup(settings: Settings, item: str, names: set[str]) -> ClassifyResponse | None:
    with closing(db.connect(settings.db_path)) as conn:
        db.check_ledger(conn, settings.ledger)
        return _hit(sync.get_mapping(conn, item), names)


def _reserve_classification(settings: Settings) -> bool:
    day = datetime.now(UTC).date().isoformat()
    with closing(db.connect(settings.db_path)) as conn, db.transaction(conn):
        db.check_ledger(conn, settings.ledger)
        row = conn.execute("SELECT value FROM meta WHERE key = 'classify_budget'").fetchone()
        stored_day, _, count = row[0].partition(":") if row else ("", "", "")
        used = int(count) if stored_day == day else 0
        if used >= settings.classify_daily_limit:
            return False
        conn.execute(
            "INSERT OR REPLACE INTO meta (key, value) VALUES ('classify_budget', ?)",
            (f"{day}:{used + 1}",),
        )
        return True


def _store(
    settings: Settings, item: str, category: str, confidence: float, names: set[str]
) -> ClassifyResponse:
    with closing(db.connect(settings.db_path)) as conn, db.transaction(conn):
        db.check_ledger(conn, settings.ledger)
        existing = sync.get_mapping(conn, item)
        mapping = ItemMapping(
            item=item,
            category=category,
            source="jev",
            updated_at=sync.bump_iso(existing and existing.updated_at),
        )
        if not sync.upsert_mapping(conn, mapping):
            # A user mapping made during the Jev call wins over this answer.
            mapping = None
            winner = _hit(sync.get_mapping(conn, item), names)
            if winner is not None:
                return winner
    return ClassifyResponse(
        status="ok", category=category, confidence=confidence, source="jev", mapping=mapping
    )
