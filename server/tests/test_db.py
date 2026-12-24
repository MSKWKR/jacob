import sqlite3
from contextlib import closing

import pytest

from jacob import db, sync
from jacob.models import Entry
from tests.conftest import entry


@pytest.fixture
def conn(tmp_path):
    with closing(db.connect(tmp_path / "jacob.db")) as conn:
        db.migrate(conn)
        yield conn


def meta(conn):
    return dict(conn.execute("SELECT key, value FROM meta").fetchall())


def test_connection_settings(conn):
    assert conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
    assert conn.execute("PRAGMA busy_timeout").fetchone()[0] == 5000
    assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1


def test_migrate_is_idempotent_and_keeps_server_id(conn):
    before = meta(conn)
    db.migrate(conn)
    assert meta(conn) == before
    assert conn.execute("PRAGMA user_version").fetchone()[0] == db.SCHEMA_VERSION


def test_newer_schema_is_refused(conn):
    conn.execute("PRAGMA user_version = 99")
    with pytest.raises(sqlite3.DatabaseError):
        db.migrate(conn)


def test_transaction_rolls_back_rows_and_rev(conn):
    with pytest.raises(KeyboardInterrupt), db.transaction(conn):
        assert sync.upsert_entry(conn, Entry(**entry()))
        raise KeyboardInterrupt
    assert conn.execute("SELECT count(*) FROM entries").fetchone()[0] == 0
    assert meta(conn)["rev"] == "0"


def test_upsert_outside_a_transaction_is_refused(conn):
    with pytest.raises(RuntimeError):
        sync.upsert_entry(conn, Entry(**entry()))


def test_bump_is_strictly_later_than_a_future_timestamp():
    assert sync.bump_iso("2999-01-01T00:00:00.999Z") == "2999-01-01T00:00:01.000Z"
    assert sync.bump_iso("2000-01-01T00:00:00.000Z") > "2000-01-01T00:00:00.000Z"
    assert sync.bump_iso("9999-12-31T23:59:59.999Z") == "9999-12-31T23:59:59.999Z"
