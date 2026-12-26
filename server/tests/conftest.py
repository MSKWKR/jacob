import json
import os
import time
import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from jacob.config import Settings
from jacob.firebase_auth import FirebaseVerifier
from jacob.main import create_app
from tests.fake_firebase import (
    API_KEY,
    AUTH,
    EMAIL,
    JWKS_URL,
    KEY_ID,
    LEDGER,
    OTHER_EMAIL,
    OTHER_LEDGER,
    OTHER_UID,
    PROJECT_ID,
    PUBLIC_KEY,
    TOKEN,
    UID,
    make_test_verifier,
    mint_token,
)

__all__ = [
    "API_KEY",
    "AUTH",
    "CHAT_COMPLETIONS_URL",
    "DECISIONS_URL",
    "EMAIL",
    "LEDGER",
    "NEW",
    "NEWEST",
    "OLD",
    "ORIGIN",
    "OTHER_EMAIL",
    "OTHER_LEDGER",
    "OTHER_UID",
    "PROJECT_ID",
    "REPO",
    "TOKEN",
    "UID",
    "body",
    "entry",
    "make_test_verifier",
    "mapping",
    "mint_token",
    "raw_post",
    "sync",
]

REPO = Path(__file__).resolve().parents[2]
ORIGIN = "http://testserver"
DECISIONS_URL = "https://jev.test/api/v1/decisions"
CHAT_COMPLETIONS_URL = "https://jev.test/api/v1/chat/completions"
OLD = "2026-01-01T00:00:00.000Z"
NEW = "2026-01-02T00:00:00.000Z"
NEWEST = "2026-01-03T00:00:00.000Z"


@pytest.fixture(autouse=True)
def clean_environment(monkeypatch):
    for name in list(os.environ):
        if name.upper().startswith("JACOB_"):
            monkeypatch.delenv(name)


@pytest.fixture(autouse=True)
def fake_firebase_jwks(monkeypatch):
    """Serve the test RSA public key whenever a verifier targets JWKS_URL."""
    real_fetch = FirebaseVerifier._fetch_keys

    async def _fetch(self: FirebaseVerifier) -> None:
        if self.jwks_url == JWKS_URL:
            now = time.monotonic()
            self._keys = {KEY_ID: PUBLIC_KEY}
            self._last_fetch_at = now
            self._expires_at = now + 3600.0
            return
        await real_fetch(self)

    monkeypatch.setattr(FirebaseVerifier, "_fetch_keys", _fetch)


@pytest.fixture
def make_settings(tmp_path):
    def make(**overrides) -> Settings:
        values = {
            "firebase_project_id": PROJECT_ID,
            "firebase_api_key": API_KEY,
            "firebase_jwks_url": JWKS_URL,
            "allow_custom_endpoints": True,
            "openrouter_api_key": "sk-test-secret",
            "decisions_url": DECISIONS_URL,
            "chat_completions_url": CHAT_COMPLETIONS_URL,
            "db_path": tmp_path / "data" / "jacob.db",
            "categories_file": REPO / "config" / "categories.json",
        }
        return Settings(**{**values, **overrides})

    return make


@pytest.fixture
def settings(make_settings):
    config = make_settings()
    return config.model_copy(
        update={
            "ledger_dir": config.ledger_root,
            "db_path": config.for_ledger(LEDGER).db_path,
        }
    )


@pytest.fixture
def client(settings):
    with TestClient(create_app(settings), headers=AUTH) as client:
        # Ensure the primary ledger DB exists for tests that inspect db_path directly.
        assert client.post("/api/v1/session").status_code == 200
        yield client


def entry(**overrides) -> dict:
    row = {
        "id": str(uuid.uuid4()),
        "item": "lunch",
        "amount": 100,
        "category": "Food",
        "confidence": None,
        "status": "ok",
        "source": "user",
        "payment_method": "cash",
        "occurred_on": "2026-01-01",
        "created_at": OLD,
        "updated_at": OLD,
        "deleted": 0,
        "dedupe_key": None,
    }
    return {**row, **overrides}


def mapping(**overrides) -> dict:
    row = {"item": "lunch", "category": "Food", "source": "user", "updated_at": OLD}
    return {**row, **overrides}


def body(entries=(), mappings=(), since=None, server_id=None) -> dict:
    return {
        "since": since,
        "server_id": server_id,
        "changes": {"entries": list(entries), "item_mappings": list(mappings)},
    }


def sync(client, entries=(), mappings=(), since=None, server_id=None) -> dict:
    response = client.post("/api/v1/sync", json=body(entries, mappings, since, server_id))
    assert response.status_code == 200, response.text
    return response.json()


def raw_post(client, path, payload: str | bytes | dict):
    """Post a body that the client's own JSON encoder would refuse to produce."""
    content = json.dumps(payload) if isinstance(payload, dict) else payload
    return client.post(path, content=content, headers={"Content-Type": "application/json"})
