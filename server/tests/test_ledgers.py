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


def test_allowed_emails_restricts_access(make_settings):
    settings = make_settings(allowed_emails=f"  {EMAIL.upper()}  ")
    verifier = make_test_verifier(settings.firebase_project_id)
    other_token = mint_token(uid=OTHER_UID, email=OTHER_EMAIL)
    with TestClient(create_app(settings, verify_token=verifier.verify), headers=AUTH) as client:
        assert client.post("/api/v1/session").status_code == 200
        denied = client.post("/api/v1/session", headers={"Authorization": f"Bearer {other_token}"})
        assert denied.status_code == 403
        assert denied.json() == {"detail": "Account not allowed"}
        assert not settings.for_ledger(OTHER_LEDGER).db_path.exists()


def test_global_classify_limit_caps_across_ledgers(make_settings, monkeypatch):
    settings = make_settings(classify_daily_limit=10, classify_global_daily_limit=1)
    verifier = make_test_verifier(settings.firebase_project_id)
    calls = 0

    async def fake_jev(*args, **kwargs):
        nonlocal calls
        calls += 1
        return ("Food", 0.95)

    monkeypatch.setattr("jacob.jev.classify", fake_jev)
    other_token = mint_token(uid=OTHER_UID, email=OTHER_EMAIL)
    other = {"Authorization": f"Bearer {other_token}", "X-Jacob-Ledger": OTHER_LEDGER}
    with TestClient(create_app(settings, verify_token=verifier.verify), headers=AUTH) as client:
        first = client.post("/api/v1/classify", json={"item": "noodles", "amount": 80}).json()
        assert first["status"] == "ok"
        second = client.post(
            "/api/v1/classify", headers=other, json={"item": "bento", "amount": 90}
        ).json()
        assert second["status"] == "pending"
        assert calls == 1


def test_ledger_targets_ignores_temp_dotfiles(make_settings):
    settings = make_settings()
    settings.ledger_root.mkdir(parents=True, exist_ok=True)
    (settings.ledger_root / ".restore-tmp-abc.db").write_text("")
    (settings.ledger_root / "Bad_Name.db").write_text("")
    (settings.ledger_root / f"{LEDGER}.db").write_text("")
    targets = backup.ledger_targets(settings)
    assert [target.ledger for target in targets] == [LEDGER]
