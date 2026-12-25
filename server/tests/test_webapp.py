import pytest
from fastapi.testclient import TestClient

from jacob.main import create_app


@pytest.fixture
def web(make_settings, tmp_path):
    built = tmp_path / "dist"
    (built / "assets").mkdir(parents=True)
    (built / "index.html").write_text("<title>JACOB</title>")
    (built / "sw.js").write_text("self")
    (built / "assets" / "index-abc123.js").write_text("1")
    (tmp_path / "secret.txt").write_text("private")
    # No token: a browser cannot send one when it opens the page.
    with TestClient(create_app(make_settings(app_dir=built))) as client:
        yield client


def test_the_app_opens_without_a_token(web):
    page = web.get("/")
    assert (page.status_code, page.text) == (200, "<title>JACOB</title>")
    assert page.headers["content-type"].startswith("text/html")
    assert page.headers["x-content-type-options"] == "nosniff"
    assert page.headers["x-frame-options"] == "DENY"


def test_updates_are_noticed(web):
    for path in ("/", "/index.html", "/sw.js"):
        assert web.get(path).headers["cache-control"] == "no-cache"
    assert "immutable" in web.get("/assets/index-abc123.js").headers["cache-control"]
    assert web.get("/assets/gone.js").status_code == 404
    assert "immutable" not in web.get("/assets/gone.js").headers.get("cache-control", "")


def test_serving_the_app_does_not_open_the_api(web):
    assert web.get("/health").json() == {"status": "ok"}
    assert web.post("/api/v1/sync", json={}).status_code == 401
    assert web.get("/api/v1/summary?month=2026-01").status_code == 401
    assert web.post("/", json={}).status_code == 401


@pytest.mark.parametrize("path", ["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt"])
def test_files_outside_the_app_are_not_served(web, path):
    response = web.get(path)
    assert response.status_code == 404
    assert "private" not in response.text
