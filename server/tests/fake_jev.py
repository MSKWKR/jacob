"""Stand-in for OpenRouter's Decisions API: `uvicorn tests.fake_jev:app`."""

import json

_RULES = (("bento", "Food", 0.95), ("便當", "Food", 0.95), ("mystery", "Other", 0.4))


async def app(scope, receive, send):
    if scope["type"] == "lifespan":
        while (await receive())["type"] != "lifespan.shutdown":
            await send({"type": "lifespan.startup.complete"})
        await send({"type": "lifespan.shutdown.complete"})
        return

    body = bytearray()
    while True:
        message = await receive()
        body += message.get("body", b"")
        if not message.get("more_body", False):
            break

    if scope["method"] != "POST":
        await _reply(send, 200, {"status": "ok"})
        return
    try:
        request = json.loads(bytes(body))
        item = request["state"]["item"].lower()
        options = list(request["questions"]["category"]["criteria"])
    except (ValueError, KeyError, TypeError, AttributeError):
        await _reply(send, 400, {"error": {"code": 400, "message": "bad request"}})
        return

    if "fail" in item and not any(word in item for word, _, _ in _RULES):
        await _reply(send, 502, {"error": {"code": 502, "message": "upstream failed"}})
        return
    choice, probability = next(
        ((category, p) for word, category, p in _RULES if word in item), ("Shopping", 0.9)
    )
    rest = (1 - probability) / max(len(options) - 1, 1)
    probabilities = {name: probability if name == choice else rest for name in options}
    answer = {"type": "choice", "choice": choice, "probabilities": probabilities}
    await _reply(send, 200, {"answers": {"category": answer}})


async def _reply(send, status, data):
    body = json.dumps(data).encode()
    headers = [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]
    await send({"type": "http.response.start", "status": status, "headers": headers})
    await send({"type": "http.response.body", "body": body})
