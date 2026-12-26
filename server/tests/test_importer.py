import asyncio
import json
import re
import sqlite3
import tomllib
from contextlib import closing

import httpx
import pytest
import respx

from jacob import db, importer, sync
from jacob.importer import ImportConfig, ImportFailure, main
from jacob.models import Entry, ItemMapping
from tests.conftest import DECISIONS_URL, OLD

NAMES = ["Food", "Groceries", "Transportation", "Shopping", "Other"]


def answer(request: httpx.Request) -> httpx.Response:
    item = json.loads(request.content)["state"]["item"]
    if "fail" in item:
        return httpx.Response(502)
    choice, p = ("Other", 0.4) if "mystery" in item else ("Shopping", 0.9)
    return httpx.Response(
        200,
        json={"answers": {"category": {"type": "choice", "choice": choice, "confidence": p}}},
    )


@pytest.fixture
def db_path(tmp_path, monkeypatch):
    path = tmp_path / "data" / "jacob.db"
    monkeypatch.setenv("JACOB_DB_PATH", str(path))
    monkeypatch.setenv("JACOB_OPENROUTER_API_KEY", "sk-test-secret")
    monkeypatch.setenv("JACOB_DECISIONS_URL", DECISIONS_URL)
    monkeypatch.setattr(importer, "DEFAULT_CONFIG", tmp_path / "absent.toml")
    return path


@pytest.fixture
def jev():
    with respx.mock(assert_all_called=False) as mock:
        yield mock.post(DECISIONS_URL).mock(side_effect=answer)


def write_csv(tmp_path, text: str, encoding="utf-8", name="old.csv"):
    path = tmp_path / name
    path.write_bytes(text.encode(encoding))
    return path


def write_config(tmp_path, text: str):
    path = tmp_path / "import.toml"
    path.write_text(text, encoding="utf-8")
    return path


def rows(path, table="entries") -> list[dict]:
    with closing(db.connect(path)) as conn:
        return [dict(row) for row in conn.execute(f"SELECT * FROM {table} ORDER BY rowid")]  # noqa: S608


def run(*args) -> int:
    return main([str(arg) for arg in args])


BASIC = "date,item,amount\n2026-01-05,notebook,90\n2026-01-06,socks,120\n"


@pytest.mark.parametrize("encoding", ["utf-8-sig", "utf-16", "cp950"])
def test_encodings_and_chinese_headers(tmp_path, db_path, jev, encoding):
    text = (
        "日期,項目,金額,類別,帳戶,收支\n"
        "2026/1/5,雞腿便當,90,Food,現金,支出\n"
        "2026年1月6日 12:30,捷運,35,交通,悠遊卡,支出\n"
        "2026.1.7,薪水,50000,薪資,現金,收入\n"
    )
    config = write_config(
        tmp_path, '[category_map]\n"交通" = "Transportation"\n[payment_map]\n"現金" = "cash"\n'
    )
    assert run(write_csv(tmp_path, text, encoding), "--config", config) == 0
    stored = rows(db_path)
    assert [(r["item"], r["amount"], r["category"], r["occurred_on"]) for r in stored] == [
        ("雞腿便當", 90.0, "Food", "2026-01-05"),
        ("捷運", 35.0, "Transportation", "2026-01-06"),
    ]
    assert [r["payment_method"] for r in stored] == ["cash", None]
    assert {(r["status"], r["source"]) for r in stored} == {("ok", "import")}
    assert {m["source"] for m in rows(db_path, "item_mappings")} == {"import"}
    assert not jev.called
    for row in stored:
        Entry.model_validate({k: v for k, v in row.items() if k != "rev"})


@pytest.mark.parametrize("delimiter", [",", ";", "\t"])
def test_delimiters(delimiter):
    text = delimiter.join(["date", "item", "amount"]) + "\n" + delimiter.join(["a", "b", "c"])
    assert importer.read_table(text) == (["date", "item", "amount"], [(2, ["a", "b", "c"])])


def test_summary_above_the_header_is_skipped():
    text = (
        "Export summary\nItem,Value\nExported at,2026-01-05\nExpense,2 bills\n\nBill details\n"
        "Date,Category,Amount,Note\n2026-01-05 12:00:00,Food,90,bento\n2026-01-06,Food,35,tea\n"
    )
    headers, records = importer.read_table(text)
    assert headers == ["Date", "Category", "Amount", "Note"]
    assert [line for line, _ in records] == [8, 9]


@pytest.mark.parametrize("day", ["2026-01-05", "05/01/2026"])
def test_a_header_with_too_few_names_is_still_the_header(day):
    headers, records = importer.read_table(f"date,item,amount\n{day},a,1,x\n{day},b,2,y\n")
    assert headers == ["date", "item", "amount"]
    assert len(records) == 2


def test_line_numbers_follow_quoted_newlines():
    _, records = importer.read_table('date,item,amount\nd,"two\nlines",1\n\nd,x,2\n')
    assert [line for line, _ in records] == [2, 5]


def test_broken_quoting_and_undecodable_input():
    with pytest.raises(ImportFailure, match="Broken CSV"):
        importer.read_table('date,item,amount\nd,"open,1\nd,x,2\n')
    with pytest.raises(ImportFailure, match="--encoding"):
        importer.decode(b"\xff\x00\x00")


@pytest.mark.parametrize(
    ("headers", "problem"),
    [
        (["when", "item", "amount"], "no column recognised"),
        (["date", "item", "amount", "金額"], "several columns match"),
    ],
)
def test_unresolved_columns_stop(headers, problem):
    with pytest.raises(ImportFailure) as failure:
        importer.resolve_columns(headers, importer.Columns())
    message = str(failure.value)
    assert problem in message and "Headers found" in message and "[columns]" in message


def test_column_override_and_note_fallback():
    assert importer.resolve_columns(["日期", "備註", "金額(元)"], importer.Columns())["item"] == 1
    assert (
        importer.resolve_columns(["日期", "項目", "備註", "金額"], importer.Columns())["item"] == 1
    )
    columns = importer.Columns(item="備註")
    assert importer.resolve_columns(["日期", "項目", "備註", "金額"], columns)["item"] == 2


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("90", 90.0),
        ("NT$1,200", 1200.0),
        ("-NT$1,200", -1200.0),
        ("NT$-12.5", -12.5),
        ("(350)", -350.0),
        ("１，２００元", 1200.0),
        ("12,5", None),
        ("NaN", None),
        ("inf", None),
        ("1e3", None),
        ("", None),
    ],
)
def test_amounts(value, expected):
    assert importer.parse_amount(value) == expected


@pytest.mark.parametrize(
    "value",
    ["2026-01-05", "2026/1/5", "2026.1.5", "20260105", "2026年1月5日", "2026/1/5 下午 3:04"],
)
def test_year_first_dates(value):
    assert importer.parse_date(value, []) == "2026-01-05"


def test_ambiguous_date_is_refused_until_configured(tmp_path, db_path, capsys):
    source = write_csv(tmp_path, "date,item,amount\n05/03/2026,tea,30\n")
    assert run(source) == 1
    assert "date_formats" in capsys.readouterr().out
    assert not db_path.exists()
    config = write_config(tmp_path, 'date_formats = ["%d/%m/%Y"]\n')
    assert run(source, "--config", config) == 0
    assert rows(db_path)[0]["occurred_on"] == "2026-03-05"
    wrong = write_config(tmp_path, 'date_formats = ["%m/%d/%Y"]\n')
    source = write_csv(tmp_path, "date,item,amount\n25/03/2026,tea,30\n")
    assert run(source, "--config", wrong) == 1
    assert "do not fit date_formats" in capsys.readouterr().out


def test_negatives_only_when_signs_are_mixed(tmp_path, db_path, jev, capsys):
    text = 'date,item,amount\n2026-01-05,shoes,"-NT$1,200"\n2026-01-05,refund,300\n'
    assert run(write_csv(tmp_path, text)) == 0
    assert [(r["item"], r["amount"]) for r in rows(db_path)] == [("shoes", 1200.0)]
    assert "only negative amounts" in capsys.readouterr().out


def test_bad_rows_are_skipped_with_line_numbers(tmp_path, db_path, jev, capsys):
    text = (
        "date,item,amount\n"
        f"2026-01-05,{'x' * 501},1\n"
        "2026-01-05,zero,0\n"
        "2026-01-05,huge,1000000000\n"
        "2026-01-05,nan,NaN\n"
        "2026-02-30,date,5\n"
        "2026-01-05,,5\n"
        "2026-01-05,split,1,200\n"
        f"2026-01-05,{'y' * 500},1\n"
    )
    assert run(write_csv(tmp_path, text)) == 0
    assert [len(r["item"]) for r in rows(db_path)] == [500]
    out = capsys.readouterr().out
    assert "Rows read: 8" in out and "Rows skipped: 7" in out
    assert "amount is zero or too large: 2 (line 3, 4)" in out
    assert "item longer than 500 characters: 1 (line 2)" in out
    assert "xxxx" not in out


def test_identical_rows_survive_and_rerun_adds_nothing(tmp_path, db_path, jev, capsys):
    source = write_csv(tmp_path, "date,item,amount\n" + "2026-01-05,Tea,30\n" * 2)
    assert run(source) == 0
    first = rows(db_path), rows(db_path, "item_mappings"), rows(db_path, "meta")
    assert len(first[0]) == 2 and len({r["dedupe_key"] for r in first[0]}) == 2
    capsys.readouterr()
    assert run(source) == 0
    assert (rows(db_path), rows(db_path, "item_mappings"), rows(db_path, "meta")) == first
    assert "Added: 0 entries" in capsys.readouterr().out
    assert jev.call_count == 1


@pytest.mark.parametrize("change", [{"deleted": 1}, {"amount": 75.0, "item": "edited"}])
def test_rerun_leaves_phone_changes_alone(tmp_path, db_path, jev, change):
    source = write_csv(tmp_path, BASIC)
    assert run(source) == 0
    with closing(db.connect(db_path)) as conn, db.transaction(conn):
        entry = sync.get_entry(conn, rows(db_path)[0]["id"])
        # A phone edit may also drop the dedupe_key; the id still identifies the row.
        update = {**change, "updated_at": sync.bump_iso(entry.updated_at), "dedupe_key": None}
        assert sync.upsert_entry(conn, entry.model_copy(update=update))
    before = rows(db_path)
    assert run(source) == 0
    assert rows(db_path) == before


def test_unmapped_category_stops_with_pasteable_toml(tmp_path, db_path, jev, capsys):
    text = 'date,item,amount,category\n2026-01-05,a,1,餐飲\n2026-01-05,b,1,"odd ""one"" \\ x"\n'
    source = write_csv(tmp_path, text)
    assert run(source) == 1
    out = capsys.readouterr().out
    assert not db_path.exists() and not jev.called
    block = re.search(r"^\[category_map\]\n(?:.+\n)+", out, re.MULTILINE).group()
    assert tomllib.loads(block)["category_map"] == {"餐飲": "Food", 'odd "one" \\ x': "Other"}
    assert run(source, "--config", write_config(tmp_path, block)) == 0
    assert [r["category"] for r in rows(db_path)] == ["Food", "Other"]


def test_classify_unmapped(tmp_path, db_path, jev):
    text = "date,item,amount,category\n2026-01-05,lamp,1,mystery box\n"
    assert run(write_csv(tmp_path, text), "--classify-unmapped") == 0
    assert (rows(db_path)[0]["category"], rows(db_path)[0]["source"]) == ("Shopping", "jev")


def test_each_unique_item_is_classified_once(tmp_path, db_path, jev):
    text = (
        "date,item,amount\n2026-01-05,Lamp,1\n2026-01-06,ｌａｍｐ ,2\n"
        "2026-01-05,mystery,3\n2026-01-05,fail,4\n2026-01-06,fail,4\n"
    )
    assert run(write_csv(tmp_path, text)) == 0
    assert jev.call_count == 3
    got = [(r["status"], r["category"], r["confidence"], r["source"]) for r in rows(db_path)]
    assert got == [
        ("ok", "Shopping", 0.9, "jev"),
        ("ok", "Shopping", 0.9, "jev"),
        ("ok", "Other", 0.4, "jev"),
        ("pending", None, None, "import"),
        ("pending", None, None, "import"),
    ]
    assert [(m["item"], m["source"]) for m in rows(db_path, "item_mappings")] == [
        ("lamp", "jev"),
        ("mystery", "jev"),
    ]


def test_concurrency_is_limited(monkeypatch, db_path):
    active = peak = 0

    async def fake(*args, **kwargs):
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        await asyncio.sleep(0.001)
        active -= 1

    monkeypatch.setattr(importer.jev, "classify", fake)
    items = {str(i): 1.0 for i in range(35)}
    asyncio.run(importer.classify_items(items, importer.ImportSettings(), []))
    assert peak == 10


def test_without_a_key_rows_are_pending(tmp_path, db_path, monkeypatch, jev, capsys):
    monkeypatch.delenv("JACOB_OPENROUTER_API_KEY")
    assert run(write_csv(tmp_path, BASIC)) == 0
    assert [r["status"] for r in rows(db_path)] == ["pending", "pending"]
    assert "Classification is disabled" in capsys.readouterr().out
    assert not jev.called


def test_existing_mappings_are_used_and_merged(tmp_path, db_path, jev):
    db_path.parent.mkdir()
    with closing(db.connect(db_path)) as conn:
        db.migrate(conn)
        with db.transaction(conn):
            for item, source in (("mine", "user"), ("guess", "jev"), ("known", "user")):
                sync.upsert_mapping(
                    conn, ItemMapping(item=item, category="Food", source=source, updated_at=OLD)
                )
    text = (
        "date,item,amount,category\n2026-01-05,mine,1,Other\n"
        "2026-01-05,guess,1,Other\n2026-01-05,known,1,\n"
        "2026-01-05,freq,1,Other\n2026-01-06,freq,1,Food\n2026-01-07,freq,1,Food\n"
        "2026-01-08,freq,1,\n"
    )
    assert run(write_csv(tmp_path, text)) == 0
    assert not jev.called
    mappings = {m["item"]: (m["category"], m["source"]) for m in rows(db_path, "item_mappings")}
    assert mappings == {
        "mine": ("Food", "user"),
        "guess": ("Other", "import"),
        "known": ("Food", "user"),
        "freq": ("Food", "import"),
    }
    stored = {r["item"]: (r["category"], r["source"]) for r in rows(db_path)}
    assert stored["known"] == ("Food", "user")
    assert stored["freq"] == ("Food", "import")


def test_dry_run_writes_nothing_and_calls_nothing(tmp_path, db_path, jev, capsys):
    text = "date,item,amount,category\n2026-01-05,lamp,1,\n2026-01-05,tea,1,Food\n"
    assert run(write_csv(tmp_path, text), "--dry-run") == 0
    assert not db_path.parent.exists() and not jev.called
    out = capsys.readouterr().out
    assert "Would call Jev: 1 unique items" in out
    assert "New import mappings: 1" in out
    assert "nothing was written" in out


def test_dry_run_reads_an_existing_database(tmp_path, db_path, jev, capsys):
    source = write_csv(tmp_path, BASIC)
    assert run(source) == 0
    before = rows(db_path)
    capsys.readouterr()
    assert run(source, "--dry-run") == 0
    out = capsys.readouterr().out
    assert "Already imported: 2" in out and "Would call Jev: 0" in out
    assert rows(db_path) == before


def test_failure_mid_write_rolls_back(tmp_path, db_path, jev, monkeypatch, capsys):
    real = sync.upsert_entry
    calls = []

    def failing(conn, entry):
        calls.append(entry)
        if len(calls) == 2:
            raise sqlite3.OperationalError("disk I/O error")
        return real(conn, entry)

    monkeypatch.setattr(sync, "upsert_entry", failing)
    assert run(write_csv(tmp_path, BASIC)) == 1
    assert "nothing was imported" in capsys.readouterr().out
    assert rows(db_path) == [] and rows(db_path, "item_mappings") == []


def test_config_from_environment_and_errors(tmp_path, db_path, monkeypatch, capsys):
    source = write_csv(tmp_path, BASIC)
    monkeypatch.setenv("JACOB_IMPORT_CONFIG", str(tmp_path / "missing.toml"))
    assert run(source) == 1
    assert "does not exist" in capsys.readouterr().out
    monkeypatch.setenv("JACOB_IMPORT_CONFIG", str(write_config(tmp_path, "typo = 1\n")))
    assert run(source) == 1
    assert "typo" in capsys.readouterr().out
    with pytest.raises(ImportFailure, match="not one of"):
        config = ImportConfig(category_map={"x": "Nope"})
        importer.parse_rows((["date", "item", "amount"], []), config, NAMES)


def test_example_config_is_accepted():
    example = importer.DEFAULT_CONFIG.with_name("import.example.toml")
    assert importer.load_config(example, required=True) == ImportConfig()
