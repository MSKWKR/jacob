"""The only module that knows about OpenRouter's Decisions API."""

import asyncio
import logging

import httpx

log = logging.getLogger(__name__)

_INSTRUCTIONS = "Which spending category does this personal purchase belong to?"


async def classify(
    item: str,
    amount: float | None,
    *,
    client: httpx.AsyncClient,
    settings,
    categories,
) -> tuple[str, float] | None:
    """Ask Jev once. Returns (category, confidence), or None if disabled or anything failed."""
    key = settings.openrouter_api_key.get_secret_value()
    if not key:
        return None
    state: dict[str, object] = {"item": item}
    if amount is not None:
        state["amount"] = int(amount) if amount == int(amount) else amount
    body = {
        "model": settings.model,
        "state": state,
        "questions": {
            "category": {
                "type": "choice",
                "instructions": _INSTRUCTIONS,
                "criteria": {c.name: c.description for c in categories},
            }
        },
    }
    timeout = settings.classify_timeout_seconds
    # Failures are logged by kind only: exception messages may contain the key or the item.
    try:
        async with asyncio.timeout(timeout):
            response = await client.post(
                settings.decisions_url,
                json=body,
                headers={"Authorization": f"Bearer {key}"},
                timeout=timeout,
            )
    except Exception as exc:
        log.warning("classification failed: %s", type(exc).__name__)
        return None
    if not response.is_success:
        log.warning("classification failed: HTTP %d", response.status_code)
        return None
    try:
        return _parse(response.json(), {c.name for c in categories})
    except Exception as exc:
        log.warning(
            "classification failed: unusable response (%s), HTTP %d",
            type(exc).__name__,
            response.status_code,
        )
        return None


def _parse(data: object, names: set[str]) -> tuple[str, float]:
    answer = data["answers"]["category"]
    if answer["type"] != "choice":
        raise ValueError("not a choice")
    choice = answer["choice"]
    if choice not in names:
        raise ValueError("unknown choice")
    confidence = (answer.get("probabilities") or {}).get(choice)
    if confidence is None:
        confidence = answer.get("confidence")
    if isinstance(confidence, bool) or not isinstance(confidence, int | float):
        raise ValueError("no confidence")
    if not 0 <= confidence <= 1:
        raise ValueError("confidence out of range")
    return choice, float(confidence)
