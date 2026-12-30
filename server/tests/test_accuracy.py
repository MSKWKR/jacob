import json

import httpx
import pytest
import respx
from conftest import DECISIONS_URL

import accuracy

ANSWERS = {
    "bento": ("Food", 0.95),
    "bus": ("Food", 0.55),
    "shoes": ("Shopping", 0.8),
}


def answer(request):
    item = json.loads(request.content)["state"]["item"]
    if item not in ANSWERS:
        return httpx.Response(502, json={"error": {"code": 502, "message": "down"}})
    choice, probability = ANSWERS[item]
    return httpx.Response(
        200,
        json={
            "answers": {
                "category": {
                    "type": "choice",
                    "choice": choice,
                    "probabilities": {choice: probability},
                }
            }
        },
    )


@pytest.fixture
def jev(monkeypatch):
    monkeypatch.setenv("JACOB_OPENROUTER_API_KEY", "sk-test-secret")
    monkeypatch.setenv("JACOB_DECISIONS_URL", DECISIONS_URL)
    with respx.mock(assert_all_called=False) as mock:
        yield mock.post(DECISIONS_URL).mock(side_effect=answer)


def write(tmp_path, text):
    path = tmp_path / "labels.csv"
    path.write_text(text, encoding="utf-8-sig")
    return path


def test_report(jev, tmp_path, capsys):
    path = write(
        tmp_path,
        "item,expected_category\nbento,Food\nbus,Transportation\nshoes,Shopping\n"
        "broken,Food\nbento,Food\n\n",
    )

    assert accuracy.main([str(path)]) == 0

    out = capsys.readouterr().out
    assert jev.call_count == 4
    assert "Making 4 calls to Jev for 5 rows" in out
    assert "bento | Food | 0.95" in out
    assert "broken | FAILED" in out
    assert "Mismatches: 1\n  bus: expected Transportation, got Food\n" in out
    assert "Failed (not counted below): 1" in out
    assert "Overall accuracy: 3/4 = 75.0%" in out
    table = {line.split()[0]: line.split()[1:] for line in out.splitlines() if line[:4] == "    "}
    assert list(table) == [f"{t / 100:.2f}" for t in range(50, 100, 5)]
    assert table["0.50"] == ["100.0%", "75.0%"]
    assert table["0.80"] == ["75.0%", "100.0%"]
    assert table["0.95"] == ["50.0%", "100.0%"]
    assert list(tmp_path.iterdir()) == [path]


def test_unknown_category_warns(jev, tmp_path, capsys):
    path = write(tmp_path, "bento,Fod\n")

    assert accuracy.main([str(path)]) == 0

    captured = capsys.readouterr()
    assert "unknown expected categories (they cannot match): Fod" in captured.err
    assert "Overall accuracy: 0/1" in captured.out


def test_all_failures(jev, tmp_path, capsys):
    path = write(tmp_path, "broken,Food\n")

    assert accuracy.main([str(path)]) == 1

    out = capsys.readouterr().out
    assert "Mismatches: 0" in out
    assert "Overall accuracy: n/a" in out


@pytest.mark.parametrize(
    ("text", "args", "message"),
    [
        ("bento,Food\nbus,Food\n", ["--max-calls", "1"], "more than --max-calls 1"),
        ("bento\n", [], "row 1"),
        ("item,expected_category\n", [], "no rows"),
    ],
)
def test_refuses_without_calling(jev, tmp_path, capsys, text, args, message):
    assert accuracy.main([str(write(tmp_path, text)), *args]) == 2
    assert message in capsys.readouterr().err
    assert not jev.called


def test_missing_key(jev, monkeypatch, tmp_path, capsys):
    monkeypatch.delenv("JACOB_OPENROUTER_API_KEY")

    assert accuracy.main([str(write(tmp_path, "bento,Food\n"))]) == 2

    assert "JACOB_OPENROUTER_API_KEY" in capsys.readouterr().err
    assert not jev.called


def test_accuracy_ignores_storage_settings(monkeypatch, jev, tmp_path):
    monkeypatch.setenv("JACOB_BACKUP_HOUR", "invalid")
    assert accuracy.main([str(write(tmp_path, "bento,Food"))]) == 0
