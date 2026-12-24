"""Measure Jev against known answers: `python accuracy.py FILE` (CSV: item,expected_category).

Calls Jev directly, bypassing stored mappings, and writes nothing.
"""

import argparse
import asyncio
import csv
import logging
import sys
from pathlib import Path
from typing import NamedTuple

import httpx
from pydantic import SecretStr, ValidationError

from jacob import jev
from jacob.config import ConfigError, Settings, StorageSettings, load_categories
from jacob.models import MAX_ITEM

CONCURRENCY = 5
MAX_CALLS = 500
THRESHOLDS = tuple(step / 100 for step in range(50, 100, 5))
_HEADER = ["item", "expected_category"]


class JevSettings(StorageSettings):
    """What classification needs; unlike the server, no token or origin."""

    openrouter_api_key: SecretStr = SecretStr("")
    model: str = Settings.model_fields["model"]
    decisions_url: str = Settings.model_fields["decisions_url"]
    classify_timeout_seconds: float = Settings.model_fields["classify_timeout_seconds"]
    categories_file: Path = Settings.model_fields["categories_file"]


class Row(NamedTuple):
    item: str
    expected: str


def read_rows(path: Path) -> list[Row]:
    rows = []
    with path.open(encoding="utf-8-sig", newline="") as handle:
        for number, cells in enumerate(csv.reader(handle), start=1):
            cells = [cell.strip() for cell in cells]
            if not any(cells) or (number == 1 and [c.lower() for c in cells] == _HEADER):
                continue
            if len(cells) != 2 or not all(cells) or len(cells[0]) > MAX_ITEM:
                raise ValueError(
                    f"row {number}: expected item,expected_category "
                    f"(both filled, item at most {MAX_ITEM} characters)"
                )
            rows.append(Row(*cells))
    if not rows:
        raise ValueError("no rows to check")
    return rows


async def classify_all(
    items: list[str], settings: JevSettings, categories
) -> dict[str, tuple[str, float] | None]:
    """One call per item; None marks a failed call."""
    limit = asyncio.Semaphore(CONCURRENCY)
    async with httpx.AsyncClient() as client:

        async def one(item: str):
            async with limit:
                return await jev.classify(
                    item, None, client=client, settings=settings, categories=categories
                )

        return dict(zip(items, await asyncio.gather(*map(one, items)), strict=True))


def report(rows: list[Row], results: dict[str, tuple[str, float] | None]) -> str:
    lines = []
    answered: list[tuple[bool, float]] = []
    mismatches = []
    for row in rows:
        item = " ".join(row.item.split())
        result = results[row.item]
        if result is None:
            lines.append(f"{item} | FAILED")
            continue
        category, confidence = result
        right = category == row.expected
        answered.append((right, confidence))
        lines.append(f"{item} | {category} | {confidence:.2f}")
        if not right:
            mismatches.append(f"  {item}: expected {row.expected}, got {category}")

    lines += ["", f"Mismatches: {len(mismatches)}", *mismatches]
    lines.append(f"Failed (not counted below): {len(rows) - len(answered)}")
    if not answered:
        return "\n".join([*lines, "Overall accuracy: n/a (no answers)"])
    correct = sum(right for right, _ in answered)
    lines.append(f"Overall accuracy: {correct}/{len(answered)} = {correct / len(answered):.1%}")
    lines += ["", "threshold  auto-accepted  accuracy among accepted"]
    for threshold in THRESHOLDS:
        accepted = [right for right, confidence in answered if confidence >= threshold]
        accuracy = f"{sum(accepted) / len(accepted):.1%}" if accepted else "n/a"
        lines.append(f"{threshold:>9.2f}  {len(accepted) / len(answered):>13.1%}  {accuracy:>23}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Measure Jev's accuracy on labelled items.")
    parser.add_argument("file", type=Path, help="CSV with columns item,expected_category")
    parser.add_argument(
        "--max-calls", type=int, default=MAX_CALLS, help=f"refuse beyond this (default {MAX_CALLS})"
    )
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(message)s")

    try:
        settings = JevSettings()
        categories = load_categories(settings.categories_file)
        rows = read_rows(args.file)
    except ValidationError as exc:
        fields = ", ".join(f"JACOB_{str(e['loc'][0]).upper()}" for e in exc.errors())
        return _fail(f"Invalid configuration: {fields}")
    except (ConfigError, OSError, ValueError, csv.Error) as exc:
        return _fail(str(exc))
    if not settings.openrouter_api_key.get_secret_value():
        return _fail("Classification is disabled: set JACOB_OPENROUTER_API_KEY.")

    items = list(dict.fromkeys(row.item for row in rows))
    if len(items) > args.max_calls:
        return _fail(f"{len(items)} calls needed, more than --max-calls {args.max_calls}.")
    unknown = sorted({row.expected for row in rows} - {c.name for c in categories})
    if unknown:
        print(
            f"Warning: unknown expected categories (they cannot match): {', '.join(unknown)}",
            file=sys.stderr,
        )

    print(f"Making {len(items)} calls to Jev for {len(rows)} rows", flush=True)
    results = asyncio.run(classify_all(items, settings, categories))
    print(report(rows, results))
    return 1 if all(result is None for result in results.values()) else 0


def _fail(message: str) -> int:
    print(message, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
