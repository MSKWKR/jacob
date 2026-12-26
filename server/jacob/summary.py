import math
import sqlite3
from collections.abc import Iterable, Mapping


def _round2(value: float) -> float:
    # Half up, like the app's Math.round; Python's round() is half-even.
    return math.floor(value * 100 + 0.5) / 100


def summarize(entries: Iterable[Mapping], month: str) -> dict:
    """Totals for one YYYY-MM month; entries are rows or dicts with the wire field names."""
    total = 0.0
    count = 0
    groups: dict[str | None, list] = {}
    for entry in entries:
        if entry["deleted"] or entry["occurred_on"][:7] != month:
            continue
        total += entry["amount"]
        count += 1
        group = groups.setdefault(entry["category"], [0.0, 0])
        group[0] += entry["amount"]
        group[1] += 1
    return _result(month, total, count, groups)


def summarize_db(conn: sqlite3.Connection, month: str, categories: list[str]) -> dict:
    # Retired categories remain on the original rows and appear as uncategorized in this summary.
    placeholders = ", ".join("?" for _ in categories)
    rows = conn.execute(
        f"SELECT CASE WHEN category IN ({placeholders}) THEN category END AS category_group, "  # noqa: S608
        "sum(amount), count(*) FROM entries WHERE deleted = 0 AND occurred_on BETWEEN ? AND ? "
        "GROUP BY category_group",
        (*categories, f"{month}-01", f"{month}-31"),
    )
    groups = {category: (amount, count) for category, amount, count in rows}
    return _result(
        month,
        math.fsum(amount for amount, _ in groups.values()),
        sum(count for _, count in groups.values()),
        groups,
    )


def _result(month: str, total: float, count: int, groups: dict) -> dict:
    by_category = [
        {"category": category, "total": _round2(amount), "count": n}
        for category, (amount, n) in groups.items()
    ]
    by_category.sort(
        key=lambda row: (-row["total"], row["category"] is None, row["category"] or "")
    )
    return {"month": month, "total": _round2(total), "count": count, "by_category": by_category}
