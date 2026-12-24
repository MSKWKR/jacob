import os
import signal
import sqlite3
import subprocess
import sys
import time
from contextlib import closing
from datetime import UTC, datetime, timedelta

import pytest
from conftest import REPO, entry

import backup as cli
from jacob import backup, db, sync
from jacob.config import StorageSettings
from jacob.models import Entry

NOW = datetime(2026, 3, 15, 12, 0, 0, tzinfo=UTC)


@pytest.fixture
def storage(tmp_path):
    return StorageSettings(db_path=tmp_path / "data" / "jacob.db", backup_dir=tmp_path / "backups")


def add(path, **overrides):
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(db.connect(path)) as conn:
        db.migrate(conn)
        with db.transaction(conn):
            sync.upsert_entry(conn, Entry(**entry(**overrides)))


def add_damaged(path):
    """A JACOB database whose date index disagrees with its table.

    Everything still opens and reads normally; only integrity_check notices.
    """
    marker, replacement = b"2031-07-19", b"2031-07-20"
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(db.connect(path)) as conn:
        db.migrate(conn)
        with db.transaction(conn):
            for number in range(2000):
                sync.upsert_entry(conn, Entry(**entry(item=f"row {number}")))
            # The only row with this date, and the latest, so it ends the date index.
            sync.upsert_entry(conn, Entry(**entry(occurred_on=marker.decode())))
    damage_date_index(path, marker, replacement)


def damage_date_index(path, marker, replacement):
    with closing(sqlite3.connect(path)) as conn:
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        size = conn.execute("PRAGMA page_size").fetchone()[0]
        (page,) = conn.execute(
            "SELECT rootpage FROM sqlite_master WHERE name = 'idx_entries_date'"
        ).fetchone()
    data = bytearray(path.read_bytes())
    root = page
    # Follow the right-most child pointers of interior index pages (type 2) to the last leaf.
    while data[(start := (page - 1) * size)] == 0x02:
        page = int.from_bytes(data[start + 8 : start + 12], "big")
    assert page != root, "the index should span several pages"
    assert data[start : start + size].count(marker) == 1
    offset = data.index(marker, start)
    data[offset : offset + len(marker)] = replacement
    path.write_bytes(data)

    assert query(path, "PRAGMA integrity_check") != ["ok"]
    assert query(path, "PRAGMA user_version") == [db.SCHEMA_VERSION]
    assert query(path, "SELECT count(*) FROM meta WHERE key IN ('server_id', 'rev')") == [2]


def query(path, sql):
    with closing(sqlite3.connect(path)) as conn:
        return [row[0] for row in conn.execute(sql)]


def items(path):
    return sorted(query(path, "SELECT item FROM entries"))


def server_id(path):
    return query(path, "SELECT value FROM meta WHERE key = 'server_id'")[0]


def name(when):
    return f"jacob-{when:%Y%m%dT%H%M%SZ}.db"


def listing(directory):
    return sorted(p.name for p in directory.iterdir())


def test_backup_during_open_write_is_consistent(storage):
    add(storage.db_path, item="committed")
    with closing(db.connect(storage.db_path)) as writer:
        writer.execute("BEGIN IMMEDIATE")
        sync.upsert_entry(writer, Entry(**entry(item="uncommitted")))
        path = backup.run_backup(storage, NOW)
        writer.execute("COMMIT")

    assert path.name == "jacob-20260315T120000Z.db"
    assert items(path) == ["committed"]
    assert query(path, "PRAGMA journal_mode") == ["delete"]
    assert listing(storage.backup_dir) == [path.name]


def test_backup_removes_temp_files_left_by_a_crash(storage):
    add(storage.db_path)
    storage.backup_dir.mkdir()
    (storage.backup_dir / ".tmp-abc.db").write_bytes(b"half")
    (storage.backup_dir / "notes.txt").write_text("mine")

    path = backup.run_backup(storage, NOW)

    assert listing(storage.backup_dir) == sorted([path.name, "notes.txt"])


def test_missing_database_is_not_created(storage, monkeypatch, capsys):
    with pytest.raises(backup.DatabaseMissing):
        backup.run_backup(storage, NOW)

    monkeypatch.setenv("JACOB_DB_PATH", str(storage.db_path))
    monkeypatch.setenv("JACOB_BACKUP_DIR", str(storage.backup_dir))
    assert cli.main(["run"]) == 1
    assert "no database" in capsys.readouterr().err
    assert not storage.db_path.exists()


def test_retention_keeps_daily_weekly_and_monthly():
    daily = [name(NOW - timedelta(days=n)) for n in range(400)]
    kept = backup.select_keep(daily)

    def days(*dates):
        return {name(datetime(*d, 12, tzinfo=UTC)) for d in dates}

    # 2026-03-15 is a Sunday.
    assert kept == days(
        *[(2026, 3, d) for d in range(9, 16)],
        (2026, 3, 8),
        (2026, 3, 1),
        (2026, 2, 22),
        (2026, 2, 28),
        (2026, 1, 31),
        (2025, 12, 31),
        (2025, 11, 30),
        (2025, 10, 31),
    )


def test_retention_counts_only_periods_with_a_backup():
    sparse = [name(datetime(year, 1, 1, tzinfo=UTC)) for year in range(2010, 2027)]
    assert backup.select_keep(sparse) == set(sorted(sparse)[-7:])


def test_retention_keeps_newest_of_a_day_and_ignores_other_names():
    early, late = name(NOW - timedelta(hours=3)), name(NOW)
    others = ["pre-restore-20260101T000000Z.db", "jacob-99999999T999999Z.db", "jacob.db"]
    assert backup.select_keep([early, late, *others]) == {late}


def test_backup_prunes_only_backup_files(storage):
    add(storage.db_path)
    storage.backup_dir.mkdir()
    old = [name(NOW - timedelta(days=n)) for n in range(1, 400)]
    others = ["pre-restore-20200101T000000Z.db", "jacob-20200101T000000Z.db.bak"]
    for filename in old + others:
        (storage.backup_dir / filename).touch()

    path = backup.run_backup(storage, NOW)

    expected = backup.select_keep([*old, path.name]) | set(others)
    assert listing(storage.backup_dir) == sorted(expected)


@pytest.mark.parametrize("damage", ["garbage", "unmigrated", "integrity"])
def test_failed_backup_prunes_nothing(storage, damage):
    if damage == "integrity":
        add_damaged(storage.db_path)
    else:
        storage.db_path.parent.mkdir()
        storage.db_path.write_bytes(b"not a database" * 100 if damage == "garbage" else b"")
    storage.backup_dir.mkdir()
    old = [name(NOW - timedelta(days=n)) for n in range(1, 30)]
    for filename in old:
        (storage.backup_dir / filename).touch()

    with pytest.raises((backup.BackupError, sqlite3.DatabaseError)):
        backup.run_backup(storage, NOW)

    assert listing(storage.backup_dir) == sorted(old)


def test_restore_round_trip(storage):
    add(storage.db_path, item="kept")
    original_id = server_id(storage.db_path)
    path = backup.run_backup(storage, NOW)
    add(storage.db_path, item="later")
    storage.db_path.chmod(0o600)

    saved = backup.restore(storage, path)

    assert items(storage.db_path) == ["kept"]
    assert server_id(storage.db_path) not in (original_id, "")
    assert items(saved) == ["kept", "later"]
    assert saved.name.startswith("pre-restore-")
    assert storage.db_path.stat().st_mode & 0o777 == 0o600
    assert listing(storage.db_path.parent) == ["jacob.db"]
    assert server_id(path) == original_id


def test_restore_discards_a_stale_wal(storage, tmp_path):
    add(storage.db_path, item="kept")
    path = backup.run_backup(storage, NOW)
    # Copy the files while a write sits only in the WAL, as a killed server would leave them.
    with closing(db.connect(storage.db_path)) as conn:
        conn.execute("PRAGMA wal_autocheckpoint = 0")
        with db.transaction(conn):
            sync.upsert_entry(conn, Entry(**entry(item="only in wal")))
        crashed = tmp_path / "crashed"
        crashed.mkdir()
        for suffix in ("", "-wal", "-shm"):
            (crashed / f"jacob.db{suffix}").write_bytes(
                storage.db_path.with_name(f"jacob.db{suffix}").read_bytes()
            )
    target = StorageSettings(db_path=crashed / "jacob.db", backup_dir=storage.backup_dir)

    saved = backup.restore(target, path)

    assert items(target.db_path) == ["kept"]
    assert items(saved) == ["kept", "only in wal"]


def test_restore_replaces_an_unreadable_database(storage):
    add(storage.db_path, item="kept")
    path = backup.run_backup(storage, NOW)
    garbage = b"damaged" * 1000
    storage.db_path.write_bytes(garbage)

    saved = backup.restore(storage, path)

    assert items(storage.db_path) == ["kept"]
    assert saved.read_bytes() == garbage


def test_restore_into_an_empty_install(storage, tmp_path):
    add(storage.db_path, item="kept")
    path = backup.run_backup(storage, NOW)
    fresh = StorageSettings(db_path=tmp_path / "new" / "jacob.db", backup_dir=storage.backup_dir)

    assert backup.restore(fresh, path) is None
    assert items(fresh.db_path) == ["kept"]


@pytest.mark.parametrize("kind", ["missing", "garbage", "other", "newer", "truncated", "integrity"])
def test_restore_rejects_bad_files_without_touching_anything(storage, tmp_path, kind):
    add(storage.db_path, item="current")
    before = storage.db_path.read_bytes()
    bad = tmp_path / "bad.db"
    if kind == "garbage":
        bad.write_bytes(b"nonsense" * 100)
    elif kind == "other":
        with closing(sqlite3.connect(bad)) as conn:
            conn.execute("CREATE TABLE something (x)")
    elif kind == "integrity":
        add_damaged(bad)
    elif kind in ("newer", "truncated"):
        add(bad)
        with closing(sqlite3.connect(bad)) as conn:
            if kind == "newer":
                conn.execute(f"PRAGMA user_version = {db.SCHEMA_VERSION + 1}")
        if kind == "truncated":
            bad.write_bytes(bad.read_bytes()[:6000])

    reason = "integrity check failed" if kind == "integrity" else None
    with pytest.raises(backup.BackupError, match=reason):
        backup.restore(storage, bad)

    assert storage.db_path.read_bytes() == before
    assert listing(storage.db_path.parent) == ["jacob.db"]
    assert not storage.backup_dir.exists()


def test_restore_needs_yes(storage, monkeypatch, capsys):
    add(storage.db_path, item="current")
    path = backup.run_backup(storage, NOW)
    add(storage.db_path, item="later")
    monkeypatch.setenv("JACOB_DB_PATH", str(storage.db_path))
    monkeypatch.setenv("JACOB_BACKUP_DIR", str(storage.backup_dir))

    assert cli.main(["restore", str(path)]) == 2
    assert "Stop the server first" in capsys.readouterr().err
    assert items(storage.db_path) == ["current", "later"]

    assert cli.main(["restore", str(path), "--yes"]) == 0
    assert items(storage.db_path) == ["current"]


@pytest.fixture
def timezone(monkeypatch):
    def use(value):
        monkeypatch.setenv("TZ", value)
        time.tzset()

    yield use
    monkeypatch.undo()
    time.tzset()


def test_next_run_is_the_next_local_hour_across_dst(timezone):
    timezone("Europe/Berlin")

    def at(*parts):
        return datetime(*parts, tzinfo=UTC).timestamp()

    assert backup.next_run(at(2026, 1, 1, 0, 0), 3) == at(2026, 1, 1, 2, 0)
    assert backup.next_run(at(2026, 1, 1, 2, 0), 3) == at(2026, 1, 2, 2, 0)
    # 02:00 does not exist on 2026-03-29 and happens twice on 2026-10-25.
    assert backup.next_run(at(2026, 3, 29, 0, 0), 2) == at(2026, 3, 29, 1, 0)
    assert backup.next_run(at(2026, 10, 25, 0, 0), 2) == at(2026, 10, 26, 1, 0)


def test_is_due_after_24_hours(storage):
    assert backup.is_due(storage.backup_dir, NOW)
    storage.backup_dir.mkdir()
    (storage.backup_dir / name(NOW - timedelta(hours=23))).touch()
    assert not backup.is_due(storage.backup_dir, NOW)
    assert backup.is_due(storage.backup_dir, NOW + timedelta(hours=2))


class Stop(BaseException):
    pass


def test_loop_survives_failures_and_retries_a_missing_database(storage, monkeypatch):
    outcomes = [backup.DatabaseMissing("none yet"), OSError("disk full"), Stop()]
    waits = []

    def attempt(settings):
        raise outcomes.pop(0)

    monkeypatch.setattr(backup, "run_backup", attempt)
    monkeypatch.setattr(backup, "next_run", lambda now, hour: now + 7200)
    monkeypatch.setattr(backup, "_sleep_until", lambda moment: waits.append(moment - time.time()))

    with pytest.raises(Stop):
        backup.loop(storage)

    assert waits[0] <= 0
    assert waits[1] == pytest.approx(300, abs=5)
    assert waits[2] == pytest.approx(7200, abs=5)


def test_loop_backs_up_at_start_and_stops_on_sigterm(storage):
    add(storage.db_path)
    env = {
        **os.environ,
        "JACOB_DB_PATH": str(storage.db_path),
        "JACOB_BACKUP_DIR": str(storage.backup_dir),
    }
    process = subprocess.Popen(  # noqa: S603
        [sys.executable, "backup.py", "loop"], cwd=REPO / "server", env=env
    )
    try:
        deadline = time.monotonic() + 10
        while not list(storage.backup_dir.glob("jacob-*.db")):
            assert time.monotonic() < deadline
            time.sleep(0.05)
        process.send_signal(signal.SIGTERM)
        assert process.wait(timeout=2) == 0
    finally:
        process.kill()
        process.wait()
