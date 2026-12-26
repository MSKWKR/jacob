import sqlite3
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

SCHEMA_VERSION = 1

_SCHEMA = (
    """
    CREATE TABLE entries (
      id             TEXT PRIMARY KEY,
      item           TEXT NOT NULL,
      amount         REAL NOT NULL,
      category       TEXT,
      confidence     REAL,
      status         TEXT NOT NULL CHECK (status IN ('ok', 'pending', 'needs_review')),
      source         TEXT NOT NULL CHECK (source IN ('user', 'jev', 'import')),
      payment_method TEXT CHECK (payment_method IN ('cash', 'card', 'cod')),
      occurred_on    TEXT NOT NULL,
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL,
      deleted        INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
      dedupe_key     TEXT UNIQUE,
      rev            INTEGER NOT NULL
    )
    """,
    "CREATE INDEX idx_entries_date ON entries(occurred_on)",
    "CREATE INDEX idx_entries_category ON entries(category)",
    "CREATE INDEX idx_entries_updated ON entries(updated_at)",
    "CREATE INDEX idx_entries_rev ON entries(rev)",
    """
    CREATE TABLE item_mappings (
      item       TEXT PRIMARY KEY,
      category   TEXT NOT NULL,
      source     TEXT NOT NULL CHECK (source IN ('user', 'jev', 'import')),
      updated_at TEXT NOT NULL,
      rev        INTEGER NOT NULL
    )
    """,
    "CREATE INDEX idx_item_mappings_rev ON item_mappings(rev)",
    "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
)


def connect(path: Path | str, *, max_bytes: int | None = None) -> sqlite3.Connection:
    """Open the database in autocommit mode; use transaction() for writes. Caller closes."""
    conn = sqlite3.connect(path, timeout=5.0, isolation_level=None)
    try:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout = 5000")
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("PRAGMA foreign_keys = ON")
        if max_bytes is not None:
            page_size = conn.execute("PRAGMA page_size").fetchone()[0]
            # SQLite permits reads and reuse of free pages in an existing, larger database.
            conn.execute(f"PRAGMA max_page_count = {max_bytes // page_size}")
    except BaseException:
        conn.close()
        raise
    return conn


@contextmanager
def transaction(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
        conn.execute("COMMIT")
    except BaseException:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise


def migrate(conn: sqlite3.Connection, ledger: str | None = None) -> None:
    with transaction(conn):
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version > SCHEMA_VERSION:
            raise sqlite3.DatabaseError("database was created by a newer version of JACOB")
        if version < 1:
            for statement in _SCHEMA:
                conn.execute(statement)
            conn.execute(
                "INSERT INTO meta (key, value) VALUES ('server_id', ?), ('rev', '0')",
                (str(uuid.uuid4()),),
            )
            if ledger is not None:
                conn.execute("INSERT INTO meta (key, value) VALUES ('ledger_id', ?)", (ledger,))
            conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
        check_ledger(conn, ledger)


def check_ledger(conn: sqlite3.Connection, ledger: str | None) -> None:
    if ledger is not None:
        row = conn.execute("SELECT value FROM meta WHERE key = 'ledger_id'").fetchone()
        if row is None or row[0] != ledger:
            raise sqlite3.DatabaseError("database belongs to a different ledger")
