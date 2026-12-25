from fastapi.testclient import TestClient

from jacob import backup
from jacob.main import create_app
from tests.conftest import AUTH, LEDGER, NEW, TOKEN, body, entry, mapping, sync


def test_ledger_isolation(make_settings, monkeypatch):
    second = "b" * 64
    another_device = "c" * 64
    settings = make_settings(ledgers={LEDGER: [TOKEN, another_device], "other": [second]})

    async def unavailable(*args, **kwargs):
        return None

    monkeypatch.setattr("jacob.jev.classify", unavailable)
    other = {"Authorization": f"Bearer {second}", "X-Jacob-Ledger": "other"}
    with TestClient(create_app(settings), headers=AUTH) as client:
        original = entry(dedupe_key="same-import-id")
        mine = sync(client, [original], [mapping()])
        assert client.post("/api/v1/session", headers=other).json() == {"ledger": "other"}
        assert client.post(
            "/api/v1/session", headers={"Authorization": f"Bearer {another_device}"}
        ).json() == {"ledger": LEDGER}
        assert (
            client.post(
                "/api/v1/sync", headers={**other, "X-Jacob-Ledger": LEDGER}, json=body()
            ).status_code
            == 403
        )
        pulled = client.post(
            "/api/v1/sync",
            headers=other,
            json=body(
                since=mine["cursor"],
                server_id=mine["server_id"],
            ),
        ).json()
        assert pulled["full_resync"] and pulled["cursor"] == 0
        assert pulled["changes"] == {"entries": [], "item_mappings": []}
        assert client.get("/api/v1/summary?month=2026-01", headers=other).json()["count"] == 0
        classify = {"item": "lunch", "amount": 100}
        assert client.post("/api/v1/classify", json=classify).json()["category"] == "Food"
        assert (
            client.post("/api/v1/classify", headers=other, json=classify).json()["status"]
            == "pending"
        )
        assert (
            client.post(
                "/api/v1/sync",
                headers=other,
                json=body(
                    [
                        {**original, "deleted": 1, "updated_at": NEW},
                    ]
                ),
            ).status_code
            == 200
        )
        assert sync(client)["changes"]["entries"] == [original]


def test_restore_refuses_a_backup_from_another_ledger(make_settings):
    import pytest

    settings = make_settings(ledgers={LEDGER: [TOKEN], "other": []})
    create_app(settings)
    personal = backup.run_backup(settings.for_ledger(LEDGER))
    with pytest.raises(backup.BackupError, match="different ledger"):
        backup.restore(settings.for_ledger("other"), personal)
