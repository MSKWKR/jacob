from contextlib import closing
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jacob import db
from jacob.main import create_app
from jacob.sync import PULL_PAGE_SIZE
from tests.conftest import AUTH, NEW, NEWEST, OLD, body, entry, mapping, sync


def test_round_trip(client):
    first = entry(item="雞腿便當", amount=90.5, confidence=0.9)
    pushed = sync(client, [first], [mapping(item="雞腿便當")])
    assert pushed["full_resync"] is False
    assert pushed["changes"]["entries"] == [first]
    assert pushed["changes"]["item_mappings"] == [mapping(item="雞腿便當")]
    assert pushed["categories"][0] == "Food"
    assert pushed["cursor"] == 2
    later = sync(client, since=pushed["cursor"], server_id=pushed["server_id"])
    assert later["changes"] == {"entries": [], "item_mappings": []}
    assert later["cursor"] == pushed["cursor"]


def test_restore_with_null_since_returns_everything(client):
    rows = [entry(), entry(deleted=1)]
    sync(client, rows, [mapping()])
    restored = sync(client)
    assert {e["id"] for e in restored["changes"]["entries"]} == {r["id"] for r in rows}
    assert len(restored["changes"]["item_mappings"]) == 1


def test_tombstone_syncs(client):
    row = entry()
    cursor = sync(client, [row])["cursor"]
    deleted = {**row, "deleted": 1, "updated_at": NEW}
    result = sync(client, [deleted], since=cursor)
    assert result["changes"]["entries"] == [deleted]
    assert client.get("/api/v1/summary", params={"month": "2026-01"}).json()["count"] == 0


@pytest.mark.parametrize("change", ["tombstone", "mapping"])
def test_future_push_is_atomic(client, change):
    saved = entry()
    cursor = sync(client, [saved])["cursor"]
    future = (datetime.now(UTC) + timedelta(days=1)).isoformat(timespec="milliseconds")
    future = future.replace("+00:00", "Z")
    rows = [entry()]
    mappings = []
    if change == "tombstone":
        rows.append({**saved, "deleted": 1, "updated_at": future})
    else:
        mappings.append(mapping(updated_at=future))
    response = client.post("/api/v1/sync", json=body(rows, mappings, since=cursor))
    assert response.status_code == 422
    result = sync(client)
    assert result["cursor"] == cursor
    assert result["changes"] == {"entries": [saved], "item_mappings": []}


def test_pages_share_one_cursor_and_keep_conflict_winners(client):
    rows = [entry(deleted=1, updated_at=NEW) for _ in range(PULL_PAGE_SIZE + 1)]
    original = sync(client, rows[:1], [mapping()])
    sync(client, rows[1:], [mapping(item="tea")], since=original["cursor"])

    page = sync(client, since=0, server_id="previous-database")
    assert page["full_resync"] and page["has_more"]
    assert page["cursor"] == PULL_PAGE_SIZE
    assert page["changes"]["entries"] == rows[: PULL_PAGE_SIZE - 1]
    assert page["changes"]["item_mappings"] == [mapping()]

    page = sync(
        client,
        entries=[{**rows[0], "updated_at": OLD}],
        since=page["cursor"],
        server_id=page["server_id"],
    )
    assert not page["full_resync"] and not page["has_more"]
    assert page["cursor"] == len(rows) + 2
    assert page["changes"]["entries"] == [*rows[PULL_PAGE_SIZE - 1 :], rows[0]]
    assert page["changes"]["item_mappings"] == [mapping(item="tea")]


def test_losing_push_returns_the_old_winner(client):
    row = entry(updated_at=NEW)
    cursor = sync(client, [row])["cursor"]
    for stamp in (OLD, NEW):
        result = sync(client, [{**row, "item": "stale", "updated_at": stamp}], since=cursor)
        assert result["changes"]["entries"] == [row]
        assert result["cursor"] == cursor
    winner = {**row, "item": "fresh", "updated_at": NEWEST}
    assert sync(client, [winner], since=cursor)["changes"]["entries"] == [winner]


def test_user_mapping_beats_newer_jev_mapping(client):
    user = mapping(source="user", updated_at=OLD)
    jev = mapping(source="jev", category="Other", updated_at=NEWEST)
    cursor = sync(client, mappings=[user])["cursor"]
    result = sync(client, mappings=[jev], since=cursor)
    assert result["changes"]["item_mappings"] == [user]
    assert result["cursor"] == cursor


def test_older_user_mapping_replaces_jev_mapping(client):
    sync(client, mappings=[mapping(source="jev", updated_at=NEWEST)])
    user = mapping(source="user", category="Other", updated_at=OLD)
    assert sync(client, mappings=[user])["changes"]["item_mappings"] == [user]


def test_mappings_of_equal_rank_need_a_strictly_newer_time(client):
    first = mapping(source="import", updated_at=NEW)
    cursor = sync(client, mappings=[first])["cursor"]
    for stamp in (OLD, NEW):
        rival = mapping(source="jev", category="Other", updated_at=stamp)
        result = sync(client, mappings=[rival], since=cursor)
        assert result["changes"]["item_mappings"] == [first]
    newer = mapping(source="jev", category="Other", updated_at=NEWEST)
    assert sync(client, mappings=[newer])["changes"]["item_mappings"] == [newer]


def test_noop_push_does_not_bump_the_cursor(client):
    row, known = entry(), mapping()
    cursor = sync(client, [row], [known])["cursor"]
    again = sync(client, [row], [known], since=cursor)
    assert again["cursor"] == cursor
    assert again["changes"] == {"entries": [], "item_mappings": []}


def test_full_resync_on_foreign_server_id(client):
    old = entry()
    first = sync(client, [old])
    pushed = entry()
    result = sync(client, [pushed], since=first["cursor"], server_id="another-server")
    assert result["full_resync"] is True
    assert result["server_id"] == first["server_id"]
    assert {e["id"] for e in result["changes"]["entries"]} == {old["id"], pushed["id"]}


def test_full_resync_when_since_is_ahead_of_the_server(client):
    row = entry()
    first = sync(client, [row])
    for server_id in (first["server_id"], None):
        result = sync(client, since=first["cursor"] + 1, server_id=server_id)
        assert result["full_resync"] is True
        assert result["changes"]["entries"] == [row]
    assert sync(client, since=first["cursor"])["full_resync"] is False


def test_taken_dedupe_key_is_dropped_instead_of_failing(client):
    first = entry(dedupe_key="k1")
    second = entry(dedupe_key="k1")
    result = sync(client, [first, second])
    stored = {e["id"]: e["dedupe_key"] for e in result["changes"]["entries"]}
    assert stored == {first["id"]: "k1", second["id"]: None}


def test_data_survives_a_restart(settings):
    row = entry()
    with TestClient(create_app(settings), headers=AUTH) as client:
        server_id = sync(client, [row])["server_id"]
    with TestClient(create_app(settings), headers=AUTH) as client:
        result = sync(client, server_id=server_id)
    assert result["full_resync"] is False
    assert result["changes"]["entries"] == [row]


def test_a_failing_sync_changes_nothing(client, settings):
    with closing(db.connect(settings.db_path)) as conn:
        conn.execute(
            "CREATE TRIGGER boom BEFORE INSERT ON item_mappings BEGIN SELECT RAISE(ABORT, 'x'); END"
        )
    response = client.post("/api/v1/sync", json=body([entry()], [mapping()]))
    assert response.status_code == 500
    assert response.json() == {"detail": "Internal server error"}
    assert sync(client)["cursor"] == 0
    assert sync(client)["changes"]["entries"] == []
