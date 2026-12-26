import json
import logging

import pytest
from fastapi.testclient import TestClient

from jacob.config import ConfigError, Settings, StorageSettings, load_categories
from jacob.main import create_app
from tests.conftest import API_KEY, PROJECT_ID, REPO


def environment(monkeypatch, tmp_path, **values):
    values = {
        "FIREBASE_PROJECT_ID": PROJECT_ID,
        "FIREBASE_API_KEY": API_KEY,
        "DB_PATH": str(tmp_path / "j.db"),
    } | values
    for name, value in values.items():
        if value is not None:
            monkeypatch.setenv(f"JACOB_{name}", value)


def test_app_starts_from_environment_with_defaults(monkeypatch, tmp_path):
    environment(monkeypatch, tmp_path, OPENROUTER_API_KEY="")
    monkeypatch.chdir(tmp_path)
    with TestClient(create_app()) as client:
        assert client.get("/health").json() == {"status": "ok"}
        assert client.get("/api/v1/auth-config").json() == {
            "apiKey": API_KEY,
            "authDomain": f"{PROJECT_ID}.firebaseapp.com",
            "projectId": PROJECT_ID,
        }
    settings = Settings()
    assert settings.confidence_threshold == 0.8
    assert settings.model == "typesafe/jev-1.16"
    assert settings.vision_model == "deepseek/deepseek-v4.1-flash-1214"
    assert settings.categories_file == REPO / "config" / "categories.json"


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("FIREBASE_PROJECT_ID", "FILL_IN"),
        ("FIREBASE_PROJECT_ID", "Bad_Project"),
        ("FIREBASE_PROJECT_ID", None),
        ("FIREBASE_PROJECT_ID", ""),
        ("FIREBASE_API_KEY", "FILL_IN"),
        ("FIREBASE_API_KEY", "short"),
        ("FIREBASE_API_KEY", None),
        ("FIREBASE_API_KEY", ""),
        ("FIREBASE_AUTH_DOMAIN", "bad domain with spaces"),
        ("APP_DIR", "/nowhere/at/all"),
        ("CONFIDENCE_THRESHOLD", "7"),
    ],
)
def test_bad_configuration_fails_startup_without_printing_it(monkeypatch, tmp_path, name, value):
    environment(monkeypatch, tmp_path, **{name: value})
    with pytest.raises(ConfigError) as failure:
        create_app()
    message = str(failure.value)
    assert f"JACOB_{name}" in message
    assert not value or value == "*" or len(value) < 3 or value not in message


def test_storage_settings_need_no_secrets(monkeypatch):
    monkeypatch.setenv("JACOB_BACKUP_HOUR", "5")
    settings = StorageSettings()
    assert settings.backup_hour == 5
    assert settings.db_path.name == "jacob.db"


def test_missing_api_key_warns_once(make_settings, caplog):
    with caplog.at_level(logging.WARNING):
        create_app(make_settings(openrouter_api_key=""))
    assert caplog.text.count("classification is disabled") == 1


def test_unusable_database_location_fails_clearly(make_settings, tmp_path):
    blocker = tmp_path / "file"
    blocker.write_text("")
    with pytest.raises(ConfigError, match="JACOB_DB_PATH"):
        create_app(make_settings(db_path=blocker / "jacob.db"))


def test_categories_load_and_reject_duplicates(tmp_path):
    # The owner edits this list, so only its shape is fixed here.
    shipped = REPO / "config" / "categories.json"
    names = [c.name for c in load_categories(shipped)]
    assert names == [c["name"] for c in json.loads(shipped.read_text(encoding="utf-8"))]
    assert "Food" in names
    path = tmp_path / "c.json"
    path.write_text('[{"name":"A","description":"a"},{"name":"A","description":"b"}]')
    with pytest.raises(ConfigError):
        load_categories(path)
    with pytest.raises(ConfigError):
        load_categories(tmp_path / "missing.json")
