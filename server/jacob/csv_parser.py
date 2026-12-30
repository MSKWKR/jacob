"""Decode an expense CSV and map its rows without opening a ledger or calling Jev."""

import codecs
import csv
import hashlib
import io
import json
import re
import tomllib
from collections import Counter
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from jacob.models import MAX_ITEM
from jacob.normalize import normalize

_DELIMITERS = (",", ";", "\t")


class ImportFailure(Exception):
    """The import cannot go on. The message is meant for the owner."""


# --- settings and config -------------------------------------------------------------------


class Columns(BaseModel):
    model_config = ConfigDict(extra="forbid")

    date: str = ""
    item: str = ""
    amount: str = ""
    category: str = ""
    payment: str = ""
    type: str = ""


class ImportConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    columns: Columns = Field(default_factory=Columns)
    date_formats: list[str] = Field(default_factory=list)
    expense_types: list[str] = Field(default_factory=lambda: ["支出", "expense"])
    income_types: list[str] = Field(default_factory=lambda: ["收入", "income"])
    category_map: dict[str, str] = Field(default_factory=dict)
    payment_map: dict[str, Literal["cash", "card", "cod"]] = Field(default_factory=dict)


def load_config(path: Path, *, required: bool) -> ImportConfig:
    try:
        text = path.read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        if required:
            raise ImportFailure(f"Config file {path} does not exist.") from None
        return ImportConfig()
    except (OSError, UnicodeDecodeError) as exc:
        raise ImportFailure(f"Cannot read config file {path}: {type(exc).__name__}") from None
    try:
        return ImportConfig.model_validate(tomllib.loads(text))
    except tomllib.TOMLDecodeError as exc:
        raise ImportFailure(f"Config file {path} is not valid TOML: {exc}") from None
    except ValidationError as exc:
        problems = "; ".join(
            f"{'.'.join(map(str, error['loc']))}: {error['msg']}" for error in exc.errors()
        )
        raise ImportFailure(f"Invalid config file {path}: {problems}") from None


# --- decoding and table ---------------------------------------------------------------------


def decode(data: bytes, encoding: str | None = None) -> str:
    if encoding:
        candidates = [encoding]
    elif data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        candidates = ["utf-16"]
    else:
        candidates = ["utf-8-sig", "cp950"]
    for candidate in candidates:
        try:
            text = data.decode(candidate)
        except LookupError:
            raise ImportFailure(f"Unknown encoding {candidate!r}.") from None
        except UnicodeError:
            continue
        if "\x00" not in text:
            return text.removeprefix("\ufeff")
    raise ImportFailure(
        f"Cannot decode the file as {' or '.join(candidates)}. Pass the right one with --encoding."
    )


Table = tuple[list[str], list[tuple[int, list[str]]]]


def _records(text: str, delimiter: str) -> list[tuple[int, list[str]]]:
    """Non-blank records with the line number each one starts on."""
    reader = csv.reader(io.StringIO(text, newline=""), delimiter=delimiter, strict=True)
    records = []
    start = 1
    try:
        for cells in reader:
            if any(cell.strip() for cell in cells):
                records.append((start, cells))
            start = reader.line_num + 1
    except csv.Error as exc:
        raise ImportFailure(f"Broken CSV near line {start}: {exc}") from None
    return records


def _holds_date(cells: list[str]) -> bool:
    return any(parse_date(cell, []) or _DAY_MONTH.match(cell.strip()) for cell in cells)


def _skip_summary(records: list[tuple[int, list[str]]]) -> list[tuple[int, list[str]]]:
    """Drop the lines some apps write above the header (ledger name, totals).

    They are narrower than the table, whose width is the largest that two lines share. If the first
    line that wide already holds a date it is data, so the narrow first line is a header with too
    few names, and nothing is dropped.
    """
    counts = Counter(len(cells) for _, cells in records)
    width = max((cells for cells, lines in counts.items() if lines > 1), default=0)
    if not records or len(records[0][1]) >= width:
        return records
    start = next(i for i, (_, cells) in enumerate(records) if len(cells) >= width)
    return records if _holds_date(records[start][1]) else records[start:]


def read_table(text: str) -> Table:
    """Pick the delimiter that splits the header best, then the following rows most evenly."""
    best = None
    failure = None
    for delimiter in _DELIMITERS:
        try:
            records = _skip_summary(_records(text, delimiter))
        except ImportFailure as exc:
            failure = failure or exc
            continue
        if not records:
            raise ImportFailure("The file is empty.")
        width = len(records[0][1])
        score = (width, sum(len(cells) == width for _, cells in records[:50]))
        if width > 1 and (best is None or score > best[0]):
            best = (score, records)
    if best is None:
        raise failure or ImportFailure("No columns found; expected comma, semicolon or tab.")
    records = best[1]
    return [name.strip() for name in records[0][1]], records[1:]


# --- columns --------------------------------------------------------------------------------

# Each field has tiers: a later tier is used only when no header matches an earlier one.
_ALIASES: dict[str, tuple[tuple[str, ...], ...]] = {
    "date": (("date", "日期", "消費日期", "交易日期", "記帳日期"), ("時間", "datetime")),
    "item": (
        ("item", "name", "description", "項目", "品名", "品項", "名稱"),
        ("備註", "note", "notes", "memo"),
    ),
    "amount": (("amount", "金額", "price", "cost", "價格"),),
    "category": (("category", "類別", "分類"),),
    "payment": (("payment", "payment method", "account", "帳戶", "付款方式", "支付方式"),),
    "type": (("type", "收支", "類型", "收支類型", "收/支"),),
}
_REQUIRED = ("date", "item", "amount")
_UNIT_SUFFIX = re.compile(r"\s*\([^()]*\)$")


def resolve_columns(headers: list[str], configured: Columns) -> dict[str, int]:
    """Field name -> column index. Stops rather than guessing between two candidates."""
    exact = [normalize(header) for header in headers]
    loose = [_UNIT_SUFFIX.sub("", name) for name in exact]
    found: dict[str, int] = {}
    problems: dict[str, str] = {}
    for name, tiers in _ALIASES.items():
        wanted = getattr(configured, name)
        if wanted:
            matches = [i for i, header in enumerate(headers) if header == wanted.strip()]
            matches = matches or [i for i, h in enumerate(exact) if h == normalize(wanted)]
            if not matches:
                problems[name] = f"configured header {toml_string(wanted)} is not in the file"
        else:
            matches = []
            for tier in tiers:
                matches = [i for i, header in enumerate(loose) if header in tier]
                if matches:
                    break
            if not matches and name in _REQUIRED:
                problems[name] = "no column recognised"
        if len(matches) > 1:
            names = ", ".join(toml_string(headers[i]) for i in matches)
            problems[name] = f"several columns match: {names}"
        elif matches:
            found[name] = matches[0]
    if problems:
        listed = ", ".join(toml_string(header) for header in headers)
        lines = "\n".join(f'{name} = ""  # {reason}' for name, reason in problems.items())
        raise ImportFailure(
            f"Cannot tell which columns to use.\nHeaders found: {listed}\n"
            f"Set these in config/import.toml, using names from that list:\n\n[columns]\n{lines}"
        )
    return found


# --- values ---------------------------------------------------------------------------------

_TIME = r"(?:(?:\s+|T)(?:(?:上午|下午)\s*)?\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*[AaPp][Mm])?)?"
_DATE_PATTERNS = tuple(
    re.compile(pattern + _TIME, re.ASCII if "年" not in pattern else 0)
    for pattern in (
        r"(\d{4})-(\d{1,2})-(\d{1,2})",
        r"(\d{4})/(\d{1,2})/(\d{1,2})",
        r"(\d{4})\.(\d{1,2})\.(\d{1,2})",
        r"(\d{4})(\d{2})(\d{2})",
        r"(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日",
    )
)
_DAY_MONTH = re.compile(r"\d{1,2}([/.-])\d{1,2}\1(\d{2}|\d{4})(?!\d)")


def parse_date(value: str, formats: list[str]) -> str | None:
    value = value.strip()
    if not value:
        return None
    for date_format in formats:
        for text in (value, value.split()[0]):
            try:
                return datetime.strptime(text, date_format).date().isoformat()
            except ValueError:
                continue
    for pattern in _DATE_PATTERNS:
        match = pattern.fullmatch(value)
        if match:
            try:
                return date(*map(int, match.groups())).isoformat()
            except ValueError:
                return None
    return None


_CURRENCY = re.compile(r"nt\$|ntd|twd|[$¥€£元圓塊]|\s", re.IGNORECASE)
_NUMBER = re.compile(r"(\d{1,3}(,\d{3})+|\d+)(\.\d*)?|\.\d+", re.ASCII)


def parse_amount(value: str) -> float | None:
    """Signed amount, or None if the text is not a number."""
    text = _CURRENCY.sub("", normalize(value).replace("\u2212", "-"))
    negative = False
    if text.startswith("(") and text.endswith(")"):
        negative, text = True, text[1:-1]
    if text[:1] in ("-", "+"):
        negative, text = negative or text[0] == "-", text[1:]
    if not _NUMBER.fullmatch(text):
        return None
    number = float(text.replace(",", ""))
    return -number if negative else number


# --- rows -----------------------------------------------------------------------------------


@dataclass
class Row:
    line: int
    occurred_on: str
    item: str
    key: str  # normalized item
    amount: float
    category: str | None  # from the file, already one of the configured names
    old_category: str  # set only when the file's category could not be mapped
    payment_method: str | None
    dedupe_key: str = ""


@dataclass
class Parsed:
    rows: list[Row] = field(default_factory=list)
    read: int = 0
    skipped: list[tuple[int, str]] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    def unmapped(self) -> list[str]:
        return list(dict.fromkeys(row.old_category for row in self.rows if row.old_category))


def parse_rows(table: Table, config: ImportConfig, names: list[str]) -> Parsed:
    headers, records = table
    columns = resolve_columns(headers, config.columns)
    for old, new in config.category_map.items():
        if new not in names:
            raise ImportFailure(
                f"[category_map] {toml_string(old)} points to {toml_string(new)}, "
                f"which is not one of: {', '.join(names)}"
            )
    expense = {normalize(value) for value in config.expense_types}
    income = {normalize(value) for value in config.income_types}
    payments = {"cash": "cash", "card": "card", "cod": "cod"}
    payments |= {normalize(old): new for old, new in config.payment_map.items()}

    parsed = Parsed(read=len(records))
    unknown_payments: dict[str, None] = {}
    undecidable: list[int] = []
    signed: list[tuple[Row, bool]] = []

    for line, cells in records:

        def cell(name: str, cells: list[str] = cells) -> str:
            index = columns.get(name)
            return cells[index].strip() if index is not None and index < len(cells) else ""

        def skip(reason: str, line: int = line) -> None:
            parsed.skipped.append((line, reason))

        if any(extra.strip() for extra in cells[len(headers) :]):
            skip("more fields than the header (unquoted delimiter?)")
            continue
        if "type" in columns:
            kind = normalize(cell("type"))
            if kind in income:
                skip("income")
                continue
            if kind not in expense:
                skip(f"type is neither expense nor income: {toml_string(cell('type'))}")
                continue
        occurred_on = parse_date(cell("date"), config.date_formats)
        if occurred_on is None:
            if _DAY_MONTH.match(cell("date")):
                undecidable.append(line)
            skip("unrecognised date")
            continue
        item = cell("item")
        key = normalize(item)
        if not key:
            skip("empty item")
            continue
        if len(item) > MAX_ITEM:
            skip(f"item longer than {MAX_ITEM} characters")
            continue
        amount = parse_amount(cell("amount"))
        if amount is None:
            skip("amount is not a number")
            continue
        if not 0 < abs(amount) < 1e9:
            skip("amount is zero or too large")
            continue

        old = cell("category")
        category = old if old in names else config.category_map.get(old)
        payment = cell("payment")
        payment_method = payments.get(normalize(payment))
        if payment and payment_method is None:
            unknown_payments[payment] = None
        row = Row(
            line=line,
            occurred_on=occurred_on,
            item=item,
            key=key,
            amount=abs(amount),
            category=category,
            old_category=old if old and category is None else "",
            payment_method=payment_method,
        )
        signed.append((row, amount < 0))

    if undecidable and config.date_formats:
        raise ImportFailure(
            f"{len(undecidable)} dates (first on line {undecidable[0]}) do not fit date_formats. "
            "Check the configured day/month order, or fix those rows."
        )
    if undecidable:
        raise ImportFailure(
            f"Dates such as the one on line {undecidable[0]} could be day/month or month/day "
            f"({len(undecidable)} rows). Set the format in config/import.toml, for example\n\n"
            'date_formats = ["%d/%m/%Y"]  # or ["%m/%d/%Y"]'
        )

    if "type" not in columns and len({negative for _, negative in signed}) == 2:
        for row, negative in signed:
            if not negative:
                parsed.skipped.append((row.line, "positive amount in a file with negatives"))
        signed = [(row, negative) for row, negative in signed if negative]
        parsed.notes.append(
            "No type column, and amounts have both signs: only negative amounts are imported."
        )

    # The occurrence number keeps two identical purchases on one day apart.
    seen: Counter[str] = Counter()
    for row, _ in signed:
        base = f"{row.occurred_on}|{row.amount!r}|{row.key}"
        seen[base] += 1
        row.dedupe_key = hashlib.sha256(f"{base}|{seen[base]}".encode()).hexdigest()
        parsed.rows.append(row)

    if unknown_payments:
        listed = ", ".join(map(toml_string, unknown_payments))
        parsed.notes.append(
            f"Unknown payment names, imported without a payment method: {listed}\n"
            '  (map them to "cash", "card" or "cod" under [payment_map])'
        )
    return parsed


# --- category proposals ---------------------------------------------------------------------

_HINTS = {
    "Food": ("餐", "飲", "食", "早", "午", "晚", "咖啡", "超市", "生鮮", "買菜", "food", "meal")
    + ("dining", "drink", "grocer", "supermarket"),
    "Groceries": ("超市", "食材", "生鮮", "買菜", "grocer", "supermarket"),
    "Transportation": ("交通", "車", "油", "捷運", "旅", "機票", "transport", "commute", "fuel")
    + ("taxi", "travel", "trip", "flight"),
    "Clothes": ("服", "衣", "鞋", "cloth", "apparel", "shoe"),
    "Electronics": ("電腦", "3c", "數位", "手機", "computer", "electronic", "gadget"),
    "Housing": ("房", "租", "居住", "住宅", "rent", "hous", "home"),
    "Utilities": ("水電", "電費", "電信", "瓦斯", "網路", "帳單", "util", "bill", "phone"),
    "Health": ("醫", "藥", "健", "美容", "health", "medic", "pharm", "beauty"),
    "Shopping": ("購", "服", "衣", "日用", "3c", "禮", "shop", "cloth", "gift", "daily"),
    "Entertainment": ("娛", "樂", "電影", "遊戲", "entertain", "movie", "game", "fun"),
    "Education": ("教育", "學", "書", "課", "educat", "book", "course"),
    "Travel": ("旅", "機票", "travel", "trip", "hotel", "flight"),
}
# Specific words first: "食材" must not be taken by the "食" of Food.
_HINT_ORDER = ("Groceries", "Travel", "Utilities", "Education", "Health", "Entertainment")
_HINT_ORDER += ("Clothes", "Electronics", "Transportation", "Food", "Housing", "Shopping")


def guess_category(old: str, names: list[str]) -> str | None:
    text = normalize(old)
    for name in names:
        if normalize(name) == text:
            return name
    for name in _HINT_ORDER:
        if name in names and any(hint in text for hint in _HINTS[name]):
            return name
    return None


def toml_string(value: str) -> str:
    # A JSON string is a valid TOML basic string, except that TOML also forbids a raw DEL.
    return json.dumps(value, ensure_ascii=False).replace("\x7f", "\\u007F")


def category_proposal(unmapped: list[str], names: list[str]) -> str:
    lines = ["[category_map]"]
    fallback = "Other" if "Other" in names else names[-1]
    for old in unmapped:
        guess = guess_category(old, names)
        comment = "guess" if guess else "no guess, please choose"
        lines.append(f"{toml_string(old)} = {toml_string(guess or fallback)}  # {comment}")
    return "\n".join(lines)
