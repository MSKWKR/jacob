"""Classification order: stored mapping, then Jev."""

from contextlib import closing

import httpx
from starlette.concurrency import run_in_threadpool

from jacob import db, jev, sync
from jacob.budget import reserve_daily_budget
from jacob.config import Category, Settings
from jacob.model_input import is_model_item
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
    if not is_model_item(request.item):
        # Permanent, local decision. Do not spend quota or retry this entry every sync.
        return ClassifyResponse(status="needs_review")
    if not settings.openrouter_api_key.get_secret_value():
        return ClassifyResponse(status="pending")

    limits = {
        "global": settings.classify_global_daily_limit,
        f"ledger:{settings.ledger}": settings.classify_daily_limit,
    }
    if not await run_in_threadpool(reserve_daily_budget, settings.ledger_root, limits):
        return ClassifyResponse(status="pending")
    # No connection or transaction is held across this network call.
    result = await jev.classify(
        item, request.amount, client=client, settings=settings, categories=categories
    )
    if result is None:
        return ClassifyResponse(status="pending")
    category, confidence = result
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


def _store(
    settings: Settings, item: str, category: str, confidence: float, names: set[str]
) -> ClassifyResponse:
    with (
        closing(db.connect(settings.db_path, max_bytes=settings.ledger_max_bytes)) as conn,
        db.transaction(conn),
    ):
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
