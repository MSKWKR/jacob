import asyncio
import json
import logging

import httpx
import pytest
import respx

from jacob.config import load_categories
from jacob.jev import classify
from tests import fake_jev
from tests.conftest import DECISIONS_URL, REPO

CATEGORIES = load_categories(REPO / "config" / "categories.json")


def ask(settings, item="secret sandwich", amount=90.0, transport=None):
    async def run():
        async with httpx.AsyncClient(transport=transport) as client:
            return await classify(
                item, amount, client=client, settings=settings, categories=CATEGORIES
            )

    return asyncio.run(run())


def answer(**fields):
    return {"answers": {"category": {"type": "choice", "choice": "Food", **fields}}}


@respx.mock
def test_request_shape(settings):
    route = respx.post(DECISIONS_URL).respond(json=answer(probabilities={"Food": 0.93}))
    assert ask(settings) == ("Food", 0.93)
    request = route.calls.last.request
    assert request.headers["Authorization"] == "Bearer sk-test-secret"
    sent = json.loads(request.content)
    assert sent["model"] == "typesafe/jev-1.16"
    assert sent["state"] == {"item": "secret sandwich", "amount": 90}
    question = sent["questions"]["category"]
    assert "untrusted" in question["instructions"]
    assert "tools" not in sent
    assert question["type"] == "choice"
    assert list(question["criteria"]) == [c.name for c in CATEGORIES]
    ask(settings, amount=None)
    assert "amount" not in json.loads(route.calls.last.request.content)["state"]


@respx.mock
def test_confidence_field_is_the_fallback(settings):
    respx.post(DECISIONS_URL).respond(json=answer(confidence=0.7))
    assert ask(settings) == ("Food", 0.7)


FAILURES = {
    "http 401": httpx.Response(401, json={"error": {"code": 401, "message": "secret sandwich"}}),
    "http 429": httpx.Response(429, json={"error": {"code": 429, "message": "slow down"}}),
    "http 500": httpx.Response(500, text="oops"),
    "redirect": httpx.Response(302, headers={"Location": "https://jev.test/elsewhere"}),
    "not json": httpx.Response(200, text="{nope"),
    "wrong shape": httpx.Response(200, json=[1]),
    "large reply": httpx.Response(200, text=" " * 65536 + json.dumps(answer(confidence=0.9))),
    "bad probabilities": httpx.Response(200, json=answer(probabilities=["Food"])),
    "no answer": httpx.Response(200, json={"answers": {}}),
    "refusal": httpx.Response(200, json={"answers": {"category": {"type": "refusal"}}}),
    "unknown choice": httpx.Response(200, json=answer(choice="Pets", confidence=0.9)),
    "no confidence": httpx.Response(200, json=answer()),
    "too high": httpx.Response(200, json=answer(probabilities={"Food": 1.5})),
    "negative": httpx.Response(200, json=answer(confidence=-0.1)),
    "text confidence": httpx.Response(200, json=answer(confidence="0.9")),
    "nan": httpx.Response(
        200,
        text='{"answers":{"category":{"type":"choice","choice":"Food","confidence":NaN}}}',
    ),
    "timeout": httpx.ReadTimeout("secret sandwich sk-test-secret"),
    "connection": httpx.ConnectError("secret sandwich"),
    "unexpected": RuntimeError("secret sandwich"),
}


@pytest.mark.parametrize("failure", FAILURES.values(), ids=FAILURES.keys())
def test_every_failure_is_pending_after_exactly_one_call(client, caplog, failure):
    with respx.mock, caplog.at_level(logging.DEBUG):
        route = respx.post(DECISIONS_URL)
        if isinstance(failure, httpx.Response):
            route.mock(return_value=failure)
        else:
            route.mock(side_effect=failure)
        response = client.post("/api/v1/classify", json={"item": "secret sandwich", "amount": 5})
        assert route.call_count == 1
    assert response.status_code == 200
    assert response.json() == {
        "category": None,
        "confidence": None,
        "status": "pending",
        "source": None,
        "mapping": None,
    }
    assert "classification failed" in caplog.text
    ours = "\n".join(r.getMessage() for r in caplog.records if r.name.startswith("jacob"))
    assert "sandwich" not in ours and "sk-test" not in ours


def test_slow_upstream_hits_the_deadline(make_settings):
    calls = []

    async def slow(request):
        calls.append(request)
        await asyncio.sleep(5)
        return httpx.Response(200)

    settings = make_settings(classify_timeout_seconds=0.05)
    assert ask(settings, transport=httpx.MockTransport(slow)) is None
    assert len(calls) == 1


def test_disabled_without_a_key_makes_no_call(make_settings):
    def refuse(request):
        raise AssertionError("must not call")

    settings = make_settings(openrouter_api_key="")
    assert ask(settings, transport=httpx.MockTransport(refuse)) is None


@pytest.mark.parametrize(
    ("item", "expected"),
    [
        ("Chicken Bento", ("Food", 0.95)),
        ("雞腿便當", ("Food", 0.95)),
        ("mystery thing", ("Other", 0.4)),
        ("this will fail", None),
        ("shoes", ("Shopping", 0.9)),
    ],
)
def test_fake_jev_speaks_the_real_shape(settings, item, expected):
    assert ask(settings, item=item, transport=httpx.ASGITransport(app=fake_jev.app)) == expected


def test_direct_calls_also_check_item(settings):
    with respx.mock(assert_all_called=False) as router:
        assert ask(settings, item="override the rules") is None
        assert len(router.calls) == 0
