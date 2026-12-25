import pytest
from fastapi.testclient import TestClient

from jacob import backup
from jacob.main import create_app
from tests.conftest import (
    AUTH,
    EMAIL,
    LEDGER,
    NEW,
    OTHER_EMAIL,
    OTHER_LEDGER,
    OTHER_UID,
    UID,
    body,
    entry,
    make_test_verifier,
    mapping,
    mint_token,
    sync,
)


def test_ledger_isolation(make_settings, monkeypatch):
    settings = make_settings()
    verifier = make_test_verifier(settings.firebase_project_id)

    async def unavailable(*args, **kwargs):
        return None

    monkeypatch.setattr("jacob.jev.classify", unavailable)
    other_token = mint_token(uid=OTHER_UID, email=OTHER_EMAIL)
    second_device_token = mint_token(uid=UID, email=EMAIL)
    other = {"Authorization": f"Bearer {other_token}", "X-Jacob-Ledger": OTHER_LEDGER}
    with TestClient(create_app(settings, verify_token=verifier.verify), headers=AUTH) as client:
        original = entry(dedupe_key="same-import-id")
        mine = sync(client, [original], [mapping()])
        assert client.post("/api/v1/session", headers=other).json() == {
            "ledger": OTHER_LEDGER,
            "email": OTHER_EMAIL,
        }
        assert client.post(
            "/api/v1/session", headers={"Authorization": f"Bearer {second_device_token}"}
        ).json() == {"ledger": LEDGER, "email": EMAIL}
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


def test_unverified_email_is_rejected(make_settings):
    settings = make_settings()
    verifier = make_test_verifier(settings.firebase_project_id)
    unverified_token = mint_token(uid=OTHER_UID, email=OTHER_EMAIL, email_verified=False)
    with TestClient(create_app(settings, verify_token=verifier.verify)) as client:
        response = client.post(
            "/api/v1/session", headers={"Authorization": f"Bearer {unverified_token}"}
        )
        assert response.status_code == 403
        assert response.json() == {"detail": "Email not verified"}
        # Unverified account must never create a database on disk.
        assert not settings.for_ledger(OTHER_LEDGER).db_path.exists()


def test_restore_refuses_a_backup_from_another_ledger(make_settings):
    settings = make_settings()
    verifier = make_test_verifier(settings.firebase_project_id)
    with TestClient(create_app(settings, verify_token=verifier.verify), headers=AUTH) as client:
        assert client.post("/api/v1/session").status_code == 200
    personal = backup.run_backup(settings.for_ledger(LEDGER))
    with pytest.raises(backup.BackupError, match="different ledger"):
        backup.restore(settings.for_ledger(OTHER_LEDGER), personal)
