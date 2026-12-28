"""Stand-in for OpenRouter's Decisions and Chat Completions APIs: `uvicorn tests.fake_jev:app`."""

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
    if scope["path"].endswith("/chat/completions"):
        await _chat(bytes(body), send)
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


async def _chat(raw: bytes, send):
    try:
        request = json.loads(raw)
        content = request["messages"][-1]["content"]
        text = next(part["text"] for part in content if part.get("type") == "text")
        image_url = next(
            part["image_url"]["url"] for part in content if part.get("type") == "image_url"
        )
    except (ValueError, KeyError, TypeError, AttributeError, StopIteration, IndexError):
        await _reply(send, 400, {"error": {"code": 400, "message": "bad request"}})
        return
    if not isinstance(image_url, str) or not image_url.startswith("data:image/jpeg;base64,"):
        await _reply(send, 400, {"error": {"code": 400, "message": "missing jpeg"}})
        return
    name = "雞腿便當" if "繁體中文" in text else "Chicken Bento"
    payload = json.dumps({"sure": True, "name": name}, ensure_ascii=False)
    await _reply(
        send,
        200,
        {"choices": [{"finish_reason": "stop", "message": {"content": payload}}]},
    )


async def _reply(send, status, data):
    body = json.dumps(data).encode()
    headers = [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]
    await send({"type": "http.response.start", "status": status, "headers": headers})
    await send({"type": "http.response.body", "body": body})
