import pytest

from jacob import csv_parser
from jacob.csv_parser import ImportFailure


@pytest.mark.parametrize("delimiter", [",", ";", "\t"])
def test_delimiters(delimiter):
    text = delimiter.join(["date", "item", "amount"]) + "\n" + delimiter.join(["a", "b", "c"])
    assert csv_parser.read_table(text) == (["date", "item", "amount"], [(2, ["a", "b", "c"])])


def test_summary_above_the_header_is_skipped():
    text = (
        "Export summary\nItem,Value\nExported at,2026-01-05\nExpense,2 bills\n\nBill details\n"
        "Date,Category,Amount,Note\n2026-01-05 12:00:00,Food,90,bento\n2026-01-06,Food,35,tea\n"
    )
    headers, records = csv_parser.read_table(text)
    assert headers == ["Date", "Category", "Amount", "Note"]
    assert [line for line, _ in records] == [8, 9]


@pytest.mark.parametrize("day", ["2026-01-05", "05/01/2026"])
def test_a_header_with_too_few_names_is_still_the_header(day):
    headers, records = csv_parser.read_table(f"date,item,amount\n{day},a,1,x\n{day},b,2,y\n")
    assert headers == ["date", "item", "amount"]
    assert len(records) == 2


def test_line_numbers_follow_quoted_newlines():
    _, records = csv_parser.read_table('date,item,amount\nd,"two\nlines",1\n\nd,x,2\n')
    assert [line for line, _ in records] == [2, 5]


def test_broken_quoting_and_undecodable_input():
    with pytest.raises(ImportFailure, match="Broken CSV"):
        csv_parser.read_table('date,item,amount\nd,"open,1\nd,x,2\n')
    with pytest.raises(ImportFailure, match="--encoding"):
        csv_parser.decode(b"\xff\x00\x00")


@pytest.mark.parametrize(
    ("headers", "problem"),
    [
        (["when", "item", "amount"], "no column recognised"),
        (["date", "item", "amount", "金額"], "several columns match"),
    ],
)
def test_unresolved_columns_stop(headers, problem):
    with pytest.raises(ImportFailure) as failure:
        csv_parser.resolve_columns(headers, csv_parser.Columns())
    message = str(failure.value)
    assert problem in message and "Headers found" in message and "[columns]" in message


def test_column_override_and_note_fallback():
    assert (
        csv_parser.resolve_columns(["日期", "備註", "金額(元)"], csv_parser.Columns())["item"] == 1
    )
    assert (
        csv_parser.resolve_columns(["日期", "項目", "備註", "金額"], csv_parser.Columns())["item"]
        == 1
    )
    columns = csv_parser.Columns(item="備註")
    assert csv_parser.resolve_columns(["日期", "項目", "備註", "金額"], columns)["item"] == 2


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
    assert csv_parser.parse_amount(value) == expected


@pytest.mark.parametrize(
    "value",
    ["2026-01-05", "2026/1/5", "2026.1.5", "20260105", "2026年1月5日", "2026/1/5 下午 3:04"],
)
def test_year_first_dates(value):
    assert csv_parser.parse_date(value, []) == "2026-01-05"
