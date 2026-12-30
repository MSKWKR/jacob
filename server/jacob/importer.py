"""Plan, classify and commit expenses from an old bookkeeping app's CSV export."""

import argparse
import asyncio
import os
import sqlite3
import uuid
from collections import Counter
from collections.abc import Callable, Iterator
from contextlib import closing, contextmanager
from dataclasses import dataclass
from pathlib import Path

import httpx

from jacob import db, jev, sync
from jacob.config import Category, ConfigError, JevSettings, StorageSettings, load_categories
from jacob.csv_parser import (
    ImportFailure,
    Parsed,
    Row,
    category_proposal,
    decode,
    load_config,
    parse_rows,
    read_table,
)
from jacob.models import Entry, ItemMapping
from jacob.normalize import normalize

DEFAULT_CONFIG = Path(__file__).resolve().parents[2] / "config" / "import.toml"
CONCURRENCY = 10
_LINES_SHOWN = 20


class ImportSettings(StorageSettings, JevSettings):
    import_config: Path | None = None


def seed_mappings(rows: list[Row]) -> dict[str, str]:
    """Most frequent category per normalized item; the first seen wins a tie."""
    counts: dict[str, Counter[str]] = {}
    for row in rows:
        if row.category:
            counts.setdefault(row.key, Counter())[row.category] += 1
    return {key: counter.most_common(1)[0][0] for key, counter in counts.items()}


def _imported(conn: sqlite3.Connection, row: Row) -> bool:
    return (
        conn.execute(
            "SELECT 1 FROM entries WHERE dedupe_key = ? OR id = ?",
            (row.dedupe_key, _entry_id(row)),
        ).fetchone()
        is not None
    )


def _entry_id(row: Row) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_OID, row.dedupe_key))


def _mapped(conn: sqlite3.Connection, key: str, names: list[str]) -> ItemMapping | None:
    mapping = sync.get_mapping(conn, key)
    return mapping if mapping and mapping.category in names else None


@dataclass
class Plan:
    new: list[Row]
    mappings: dict[str, str]  # import mappings to write
    unknown: dict[str, float]  # normalized item -> amount, for Jev


def make_plan(
    parsed: Parsed, conn: sqlite3.Connection | None, names: list[str], classify_unmapped: bool
) -> Plan:
    """Read only. conn is None when there is no database yet."""
    new = [row for row in parsed.rows if conn is None or not _imported(conn, row)]
    seeds = seed_mappings(parsed.rows)
    mappings = {}
    # Only items with new rows: a rerun must not touch anything.
    for key in dict.fromkeys(row.key for row in new if row.key in seeds):
        existing = sync.get_mapping(conn, key) if conn else None
        if existing is None or (existing.source != "user" and existing.category != seeds[key]):
            mappings[key] = seeds[key]
    unknown: dict[str, float] = {}
    for row in new:
        if row.category or row.key in seeds or (row.old_category and not classify_unmapped):
            continue
        if conn is None or _mapped(conn, row.key, names) is None:
            unknown.setdefault(row.key, row.amount)
    return Plan(new, mappings, unknown)


async def classify_items(
    items: dict[str, float], settings: ImportSettings, categories: list[Category]
) -> dict[str, tuple[str, float] | None]:
    limit = asyncio.Semaphore(CONCURRENCY)
    async with httpx.AsyncClient() as client:

        async def one(item: str, amount: float):
            async with limit:
                return await jev.classify(
                    item, amount, client=client, settings=settings, categories=categories
                )

        results = await asyncio.gather(*(one(item, amount) for item, amount in items.items()))
    return dict(zip(items, results, strict=True))


def write(
    conn: sqlite3.Connection,
    plan: Plan,
    answers: dict[str, tuple[str, float] | None],
    names: list[str],
) -> tuple[Counter[str], int]:
    """Everything in one transaction. Returns inserted rows by status and mappings written."""
    inserted: Counter[str] = Counter()
    written = 0

    def store_mapping(key: str, category: str, source: str) -> int:
        if normalize(key) != key:
            return 0
        existing = sync.get_mapping(conn, key)
        mapping = ItemMapping(
            item=key,
            category=category,
            source=source,
            updated_at=sync.bump_iso(existing and existing.updated_at),
        )
        return int(sync.upsert_mapping(conn, mapping))

    with db.transaction(conn):
        for key, category in plan.mappings.items():
            written += store_mapping(key, category, "import")
        for key, answer in answers.items():
            if answer and _mapped(conn, key, names) is None:
                written += store_mapping(key, answer[0], "jev")
        now = sync.now_iso()
        for row in plan.new:
            # Checked again: a sync may have run while Jev was being asked.
            if _imported(conn, row):
                continue
            category, confidence, status, source = row.category, None, "ok", "import"
            if category is None:
                mapping = _mapped(conn, row.key, names)
                answer = answers.get(row.key)
                # Our own jev mapping must not hide the confidence; a user's choice wins.
                if mapping and (answer is None or mapping.source == "user"):
                    category, source = mapping.category, mapping.source
                elif answer:
                    category, confidence = answer
                    status = "ok"
                    source = "jev"
                else:
                    status = "pending"
            entry = Entry(
                id=_entry_id(row),
                item=row.item,
                amount=row.amount,
                category=category,
                confidence=confidence,
                status=status,
                source=source,
                payment_method=row.payment_method,
                occurred_on=row.occurred_on,
                created_at=now,
                updated_at=now,
                deleted=0,
                dedupe_key=row.dedupe_key,
            )
            if sync.upsert_entry(conn, entry):
                inserted[status] += 1
    return inserted, written


@contextmanager
def _read_only(path: Path) -> Iterator[sqlite3.Connection | None]:
    """Open an existing database without creating or changing it."""
    if not path.exists():
        yield None
        return
    uri = f"{path.resolve().as_uri()}?mode=ro"
    with closing(sqlite3.connect(uri, uri=True, isolation_level=None)) as conn:
        conn.row_factory = sqlite3.Row
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version > db.SCHEMA_VERSION:
            raise ImportFailure("The database was created by a newer version of JACOB.")
        yield conn if version else None


# --- command line ---------------------------------------------------------------------------


def _summary(parsed: Parsed, out: Callable[[str], None]) -> None:
    out(f"Rows read: {parsed.read}")
    out(f"Rows skipped: {len(parsed.skipped)}")
    reasons: dict[str, list[int]] = {}
    for line, reason in sorted(parsed.skipped):
        reasons.setdefault(reason, []).append(line)
    for reason, lines in reasons.items():
        shown = ", ".join(map(str, lines[:_LINES_SHOWN]))
        more = f" and {len(lines) - _LINES_SHOWN} more" if len(lines) > _LINES_SHOWN else ""
        out(f"  {reason}: {len(lines)} (line {shown}{more})")
    for note in parsed.notes:
        out(f"Note: {note}")


def run(args: argparse.Namespace, out: Callable[[str], None] = print) -> int:
    # Cover SQLite sidecars on dry runs too. Restore the caller's mask on every exit.
    previous = os.umask(0o077)
    try:
        return _run(args, out)
    finally:
        os.umask(previous)


def _run(args: argparse.Namespace, out: Callable[[str], None]) -> int:
    settings = ImportSettings.load()
    if args.ledger:
        settings = settings.for_ledger(args.ledger)
        if not settings.db_path.is_file():
            raise ImportFailure("Ledger database is missing. Start JACOB with this ledger first.")
    elif settings.ledger_dir:
        raise ImportFailure("Specify the target ledger with --ledger ID.")
    explicit = args.config or settings.import_config
    config = load_config(explicit or DEFAULT_CONFIG, required=explicit is not None)
    categories = load_categories(settings.categories_file)
    names = [category.name for category in categories]
    try:
        data = args.file.read_bytes()
    except OSError as exc:
        raise ImportFailure(f"Cannot read {args.file}: {exc.strerror}") from None
    parsed = parse_rows(read_table(decode(data, args.encoding)), config, names)
    unmapped = parsed.unmapped()
    blocked = bool(unmapped) and not args.classify_unmapped
    proposal = category_proposal(unmapped, names) if unmapped else ""
    advice = (
        "Check the guesses, then add these lines under [category_map] in "
        f"{explicit or DEFAULT_CONFIG} (keep a single [category_map] header):\n\n{proposal}\n"
    )
    has_key = bool(settings.openrouter_api_key.get_secret_value())
    _summary(parsed, out)

    if args.dry_run:
        with _read_only(settings.db_path) as conn:
            if conn:
                db.check_ledger(conn, settings.ledger)
            plan = make_plan(parsed, conn, names, args.classify_unmapped)
        out(f"Already imported: {len(parsed.rows) - len(plan.new)}")
        out(f"Would add: {len(plan.new)} entries")
        out(f"Would call Jev: {len(plan.unknown)} unique items")
        if plan.unknown and not has_key:
            out("  No OpenRouter key is set: those rows would be stored as pending.")
        out(f"New import mappings: {len(plan.mappings)}")
        if unmapped:
            out(f"Unmapped old categories: {len(unmapped)}")
            if blocked:
                out("A real run will stop on these unless you use --classify-unmapped.")
            out(advice)
        out("Dry run: nothing was written.")
        return 0

    if blocked:
        out(f"Stopped, nothing written: {len(unmapped)} old categories are not mapped.")
        out(advice)
        out("Or pass --classify-unmapped to let Jev decide for those rows.")
        return 1

    settings.db_path.parent.mkdir(parents=True, exist_ok=True)
    with closing(db.connect(settings.db_path)) as conn:
        db.migrate(conn, settings.ledger)
        plan = make_plan(parsed, conn, names, args.classify_unmapped)
        # No transaction is open during the network calls.
        answers = (
            asyncio.run(classify_items(plan.unknown, settings, categories)) if plan.unknown else {}
        )
        inserted, written = write(conn, plan, answers, names)

    out(f"Already imported: {len(parsed.rows) - len(plan.new)}")
    out(
        f"Added: {sum(inserted.values())} entries ({inserted['ok']} ok, "
        f"{inserted['pending']} pending)"
    )
    out(f"Mappings written: {written}")
    if plan.unknown and not has_key:
        out(
            f"Classification is disabled (no OpenRouter key): {len(plan.unknown)} unique items "
            "were not sent to Jev and their rows are pending."
        )
    elif plan.unknown:
        failed = sum(answer is None for answer in answers.values())
        out(f"Jev was asked about {len(answers)} unique items; {failed} failed (rows pending).")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="import_csv.py", description="Import an old bookkeeping CSV into JACOB."
    )
    parser.add_argument("file", type=Path, metavar="FILE")
    parser.add_argument("--ledger", metavar="ID", help="target private ledger")
    parser.add_argument("--dry-run", action="store_true", help="report only, write nothing")
    parser.add_argument("--config", type=Path, metavar="PATH", help="default config/import.toml")
    parser.add_argument("--encoding", metavar="ENC", help="skip encoding detection")
    parser.add_argument(
        "--classify-unmapped",
        action="store_true",
        help="classify rows whose old category is not mapped instead of stopping",
    )
    args = parser.parse_args(argv)
    try:
        return run(args)
    except (ImportFailure, ConfigError) as exc:
        print(f"Error: {exc}")
    except (sqlite3.Error, OSError) as exc:
        print(f"Error: nothing was imported: {type(exc).__name__}: {exc}")
    return 1
