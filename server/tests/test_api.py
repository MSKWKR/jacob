import json
import logging
from contextlib import closing

import pytest

from jacob import db
from jacob.auth import MAX_BODY
from jacob.normalize import normalize
from tests.conftest import AUTH, ORIGIN, TOKEN, body, entry, mapping, raw_post, sync

PROTECTED = [
    ("POST", "/api/v1/sync"),
    ("POST", "/api/v1/classify"),
    ("GET", "/api/v1/summary?month=2026-01"),
    ("GET", "/nothing-here"),
]


def test_health_needs_no_token_and_says_nothing_else(client):
    del client.headers["Authorization"]
    response = client.get("/health")
    assert (response.status_code, response.json()) == (200, {"status": "ok"})


def test_health_fails_when_the_database_is_gone(client, settings):
    for path in settings.db_path.parent.iterdir():
        path.unlink()
    assert client.get("/health").status_code == 503
    assert not settings.db_path.exists()


@pytest.mark.parametrize(("method", "path"), PROTECTED)
@pytest.mark.parametrize(
    "header",
    [None, "Bearer wrong", "Bearer " + TOKEN + "x", TOKEN, "Basic " + TOKEN, "Bearer \xe9"],
)
def test_missing_or_wrong_token_is_401(client, method, path, header):
    del client.headers["Authorization"]
    headers = {} if header is None else {"Authorization": header.encode("latin-1")}
    response = client.request(method, path, headers=headers)
    assert response.status_code == 401
    assert response.json().keys() == {"detail"}


def test_rejection_happens_before_the_body_is_read(client):
    response = client.post(
        "/api/v1/sync", content=b"x" * (MAX_BODY + 1), headers={"Authorization": "Bearer no"}
    )
    assert response.status_code == 401


def test_wrong_origin_is_403(client):
    for origin in ("https://evil.example", "null", ORIGIN + "/"):
        response = client.post("/api/v1/sync", json=body(), headers={"Origin": origin})
        assert response.status_code == 403
        assert "access-control-allow-origin" not in response.headers


def test_allowed_origin_gets_cors_headers_even_on_errors(client):
    ok = client.post("/api/v1/sync", json=body(), headers={"Origin": ORIGIN})
    denied = client.post(
        "/api/v1/sync", json=body(), headers={"Origin": ORIGIN, "Authorization": "Bearer no"}
    )
    assert (ok.status_code, denied.status_code) == (200, 401)
    for response in (ok, denied):
        assert response.headers["access-control-allow-origin"] == ORIGIN
        assert "access-control-allow-credentials" not in response.headers


def test_preflight(client):
    del client.headers["Authorization"]
    headers = {
        "Origin": ORIGIN,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type",
    }
    response = client.options("/api/v1/sync", headers=headers)
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == ORIGIN
    assert response.headers["access-control-allow-methods"] == "GET, POST"
    refused = client.options("/api/v1/sync", headers={**headers, "Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in refused.headers
    assert refused.status_code == 400


@pytest.mark.parametrize("chunked", [False, True])
def test_oversized_body_is_413(client, chunked):
    def chunks():
        for _ in range(MAX_BODY // 65536 + 1):
            yield b" " * 65536

    content = chunks() if chunked else b" " * (MAX_BODY + 1)
    response = client.post(
        "/api/v1/sync", content=content, headers={**AUTH, "Content-Type": "application/json"}
    )
    assert response.status_code == 413
    assert sync(client)["cursor"] == 0


def test_chunked_body_under_the_limit_works(client):
    payload = json.dumps(body([entry()])).encode()
    response = client.post(
        "/api/v1/sync",
        content=iter([payload[:10], payload[10:]]),
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 200
    assert response.json()["cursor"] == 1


BAD_ENTRY_FIELDS = [
    ("updated_at", "2026-01-01T00:00:00Z"),
    ("updated_at", "2026-01-01T00:00:00.000+00:00"),
    ("updated_at", "2026-01-01T00:00:00.000000Z"),
    ("updated_at", "2026-02-30T00:00:00.000Z"),
    ("updated_at", "2026-01-01T24:00:00.000Z"),
    ("created_at", "yesterday"),
    ("created_at", "٢٠٢٦-01-01T00:00:00.000Z"),
    ("occurred_on", "2026-02-30"),
    ("occurred_on", "2026-1-1"),
    ("occurred_on", "20260101"),
    ("amount", float("nan")),
    ("amount", float("inf")),
    ("amount", -5),
    ("amount", 0),
    ("amount", 1e9),
    ("amount", 10**400),
    ("amount", True),
    ("amount", "5"),
    ("amount", None),
    ("confidence", float("nan")),
    ("confidence", 1.1),
    ("deleted", 2),
    ("deleted", True),
    ("status", "done"),
    ("source", "bank"),
    ("payment_method", "cheque"),
    ("id", "not-a-uuid"),
    ("item", ""),
    ("item", "   "),
    ("item", "\u3000\t\ufeff"),
    ("item", "x" * 501),
    ("item", "bad \ud800"),
    ("category", "x" * 101),
    ("category", "\udfff"),
    ("dedupe_key", "\ud800"),
]


@pytest.mark.parametrize(("field", "value"), BAD_ENTRY_FIELDS)
def test_bad_entry_is_422_and_nothing_is_stored(client, field, value):
    payload = body([entry(), entry(**{"item": "private words", field: value})])
    response = raw_post(client, "/api/v1/sync", payload)
    assert response.status_code == 422, response.text
    assert "private words" not in response.text
    assert "NaN" not in response.text
    assert sync(client)["cursor"] == 0


@pytest.mark.parametrize(
    "bad",
    [
        mapping(item="Lunch"),
        mapping(item=" lunch"),
        mapping(item="two  spaces"),
        mapping(item=""),
        mapping(item="\ud800"),
        mapping(source="bank"),
        mapping(category=None),
        mapping(updated_at="2026-01-01"),
    ],
)
def test_bad_mapping_is_422(client, bad):
    assert raw_post(client, "/api/v1/sync", body(mappings=[bad])).status_code == 422


def test_mapping_for_a_recomposed_item_is_accepted(client):
    pushed = mapping(item=normalize("J\u030c"))
    assert sync(client, mappings=[pushed])["changes"]["item_mappings"] == [pushed]


@pytest.mark.parametrize("since", ["-1", "1e30", str(2**63), "9" * 40, "9" * 5000, "true", "1.5"])
def test_bad_since_is_422(client, since):
    payload = f'{{"since":{since},"server_id":null,"changes":{{}}}}'
    assert raw_post(client, "/api/v1/sync", payload).status_code == 422


def test_largest_since_triggers_a_full_resync(client):
    assert sync(client, since=2**63 - 1)["full_resync"] is True


@pytest.mark.parametrize("name", ["entries", "item_mappings"])
def test_more_than_1000_rows_is_422(client, name):
    rows = [entry() for _ in range(1001)]
    if name == "item_mappings":
        rows = [mapping(item=f"item {i}") for i in range(1001)]
    payload = {"changes": {name: rows}}
    assert client.post("/api/v1/sync", json=payload).status_code == 422
    assert client.post("/api/v1/sync", json={"changes": {name: rows[:1000]}}).status_code == 200


@pytest.mark.parametrize("payload", ["", "[]", "null", "{", "[" * 100_000, b"\xff\xfe\x00"])
def test_malformed_bodies_are_422(client, payload):
    assert raw_post(client, "/api/v1/sync", payload).status_code == 422


def test_no_documentation_routes(client):
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404


def test_internal_errors_reveal_nothing_and_are_logged_without_values(client, settings, caplog):
    with closing(db.connect(settings.db_path)) as conn:
        conn.execute("DROP TABLE entries")
    with caplog.at_level(logging.DEBUG):
        response = client.post(
            "/api/v1/sync", json=body([entry(item="private words")]), headers={"Origin": ORIGIN}
        )
    assert response.status_code == 500
    assert response.json() == {"detail": "Internal server error"}
    assert response.headers["access-control-allow-origin"] == ORIGIN
    assert "request failed: OperationalError" in caplog.text
    assert "private words" not in caplog.text
    assert TOKEN not in caplog.text
