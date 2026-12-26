import json

import pytest

from tests.conftest import OLD, REPO, sync

CASES = json.loads((REPO / "shared" / "summary_cases.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_shared_case(client, case):
    sync(client, [{**row, "created_at": OLD, "updated_at": OLD} for row in case["entries"]])
    response = client.get("/api/v1/summary", params={"month": case["month"]})
    assert response.status_code == 200
    assert response.json() == case["expected"]


@pytest.mark.parametrize("month", ["2026-13", "2026-1", "202601", "2026-01-01", "", "secret"])
def test_bad_month_is_422_without_echo(client, month):
    response = client.get("/api/v1/summary", params={"month": month})
    assert response.status_code == 422
    assert "secret" not in response.text


def test_month_is_required(client):
    assert client.get("/api/v1/summary").status_code == 422
