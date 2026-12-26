"""Merge rules and the only write paths for entries and item mappings."""

import sqlite3
from datetime import UTC, datetime, timedelta

from jacob import db
from jacob.models import Changes, Entry, ItemMapping, PulledChanges, SyncRequest, SyncResponse

_ENTRY_FIELDS = tuple(Entry.model_fields)
_MAPPING_FIELDS = tuple(ItemMapping.model_fields)
PULL_PAGE_SIZE = 200


def _format(moment: datetime) -> str:
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def now_iso() -> str:
    return _format(datetime.now(UTC))


def has_future_dates(changes: Changes) -> bool:
    now = datetime.now(UTC)
    timestamp_limit = _format(now + timedelta(minutes=5))
    day_limit = (now.date() + timedelta(days=5 * 366)).isoformat()
    return any(
        row.updated_at > timestamp_limit
        or row.created_at > timestamp_limit
        or row.occurred_on > day_limit
        for row in changes.entries
    ) or any(row.updated_at > timestamp_limit for row in changes.item_mappings)


def bump_iso(old: str | None) -> str:
    """Timestamp for modifying a row: max(now, old + 1ms), so clock skew never loses an edit."""
    now = now_iso()
    if old is None or old < now:
        return now
    try:
        return _format(datetime.fromisoformat(old) + timedelta(milliseconds=1))
    except OverflowError:
        return old


def _read_meta(conn: sqlite3.Connection, key: str) -> str:
    return conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()[0]


def _next_rev(conn: sqlite3.Connection) -> int:
    conn.execute("UPDATE meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'rev'")
    return int(_read_meta(conn, "rev"))


def _require_transaction(conn: sqlite3.Connection) -> None:
    if not conn.in_transaction:
        raise RuntimeError("upserts must run inside db.transaction()")


def get_entry(conn: sqlite3.Connection, entry_id: str) -> Entry | None:
    row = conn.execute("SELECT * FROM entries WHERE id = ?", (entry_id,)).fetchone()
    return None if row is None else _entry(row)


def get_mapping(conn: sqlite3.Connection, item: str) -> ItemMapping | None:
    row = conn.execute("SELECT * FROM item_mappings WHERE item = ?", (item,)).fetchone()
    return None if row is None else _mapping(row)


# Stored rows were validated on the way in, so they are not validated again.
def _entry(row: sqlite3.Row) -> Entry:
    return Entry.model_construct(**{name: row[name] for name in _ENTRY_FIELDS})


def _mapping(row: sqlite3.Row) -> ItemMapping:
    return ItemMapping.model_construct(**{name: row[name] for name in _MAPPING_FIELDS})


def upsert_entry(conn: sqlite3.Connection, entry: Entry) -> bool:
    """Store the entry if it wins the merge. Returns whether anything changed."""
    _require_transaction(conn)
    existing = get_entry(conn, entry.id)
    if existing is not None and entry.updated_at <= existing.updated_at:
        return False
    values = entry.model_dump()
    if entry.dedupe_key is not None:
        taken = conn.execute(
            "SELECT 1 FROM entries WHERE dedupe_key = ? AND id <> ?", (entry.dedupe_key, entry.id)
        ).fetchone()
        if taken:
            values["dedupe_key"] = None
    values["rev"] = _next_rev(conn)
    # Column names come from the model, never from input.
    conn.execute(
        f"INSERT INTO entries ({', '.join(values)}) "  # noqa: S608
        f"VALUES ({', '.join(':' + name for name in values)}) "
        "ON CONFLICT(id) DO UPDATE SET "
        + ", ".join(f"{name} = excluded.{name}" for name in values if name != "id"),
        values,
    )
    return True


def upsert_mapping(conn: sqlite3.Connection, mapping: ItemMapping) -> bool:
    """Store the mapping if it wins the merge. Returns whether anything changed."""
    _require_transaction(conn)
    existing = get_mapping(conn, mapping.item)
    if existing is not None:
        if existing == mapping:
            return False
        if (existing.source == "user") != (mapping.source == "user"):
            if existing.source == "user":
                return False
        elif mapping.updated_at <= existing.updated_at:
            return False
    conn.execute(
        "INSERT INTO item_mappings (item, category, source, updated_at, rev) "
        "VALUES (:item, :category, :source, :updated_at, :rev) "
        "ON CONFLICT(item) DO UPDATE SET category = excluded.category, "
        "source = excluded.source, updated_at = excluded.updated_at, rev = excluded.rev",
        {**mapping.model_dump(), "rev": _next_rev(conn)},
    )
    return True


def run_sync(conn: sqlite3.Connection, request: SyncRequest, categories: list[str]) -> SyncResponse:
    with db.transaction(conn):
        server_id = _read_meta(conn, "server_id")
        current = int(_read_meta(conn, "rev"))
        foreign = request.server_id is not None and request.server_id != server_id
        full_resync = foreign or (request.since is not None and request.since > current)
        since = 0 if full_resync or request.since is None else request.since

        push: Changes = request.changes
        rejected_entries = [e for e in push.entries if not upsert_entry(conn, e)]
        rejected_mappings = [m for m in push.item_mappings if not upsert_mapping(conn, m)]

        revisions = conn.execute(
            "SELECT rev FROM entries WHERE rev > ? "
            "UNION ALL SELECT rev FROM item_mappings WHERE rev > ? ORDER BY rev LIMIT ?",
            (since, since, PULL_PAGE_SIZE + 1),
        ).fetchall()
        has_more = len(revisions) > PULL_PAGE_SIZE
        cursor = revisions[PULL_PAGE_SIZE - 1][0] if has_more else int(_read_meta(conn, "rev"))
        entries = {
            row["id"]: _entry(row)
            for row in conn.execute(
                "SELECT * FROM entries WHERE rev > ? AND rev <= ? ORDER BY rev", (since, cursor)
            )
        }
        mappings = {
            row["item"]: _mapping(row)
            for row in conn.execute(
                "SELECT * FROM item_mappings WHERE rev > ? AND rev <= ? ORDER BY rev",
                (since, cursor),
            )
        }
        # A pushed row that lost must get the winner back, however old the winner is.
        for pushed in rejected_entries:
            stored = get_entry(conn, pushed.id)
            if stored != pushed:
                entries[stored.id] = stored
        for pushed in rejected_mappings:
            stored = get_mapping(conn, pushed.item)
            if stored != pushed:
                mappings[stored.item] = stored

        return SyncResponse(
            cursor=cursor,
            server_id=server_id,
            full_resync=full_resync,
            has_more=has_more,
            changes=PulledChanges.model_construct(
                entries=list(entries.values()), item_mappings=list(mappings.values())
            ),
            categories=categories,
        )
