"""Backups of the live database: snapshot, retention, daily loop and restore."""

import fcntl
import logging
import os
import re
import shutil
import sqlite3
import stat
import tempfile
import time
import uuid
from collections.abc import Iterable, Iterator
from contextlib import closing, contextmanager, suppress
from datetime import UTC, datetime, timedelta
from pathlib import Path

from jacob import db
from jacob.config import ConfigError, StorageSettings

log = logging.getLogger(__name__)

_NAME = re.compile(r"jacob-([0-9]{8}T[0-9]{6}Z)\.db")
_STAMP = "%Y%m%dT%H%M%SZ"
_TABLES = {"entries", "item_mappings", "meta"}
_SIDECARS = ("-wal", "-shm", "-journal")
_TEMP = ".tmp-"
_RESTORE_TEMP = ".restore-tmp-"
_STALE_AFTER = timedelta(hours=24)
_MISSING_DB_RETRY_SECONDS = 300.0
# Short naps so a clock change or a suspended host cannot postpone a run by much.
_MAX_NAP_SECONDS = 60.0


class BackupError(Exception):
    pass


class DatabaseMissing(BackupError):
    pass


def _taken_at(name: str) -> datetime | None:
    match = _NAME.fullmatch(name)
    if match is None:
        return None
    try:
        return datetime.strptime(match[1], _STAMP).replace(tzinfo=UTC)
    except ValueError:
        return None


def select_keep(names: Iterable[str]) -> set[str]:
    """Backup names to keep: the newest of each of the last 7 days, 4 ISO weeks and 6 months.

    Only days, weeks and months that have a backup count. Other names are ignored.
    """
    dated = sorted(((when, name) for name in names if (when := _taken_at(name))), reverse=True)
    rules = (
        (7, lambda when: when.date()),
        (4, lambda when: when.isocalendar()[:2]),
        (6, lambda when: (when.year, when.month)),
    )
    keep: set[str] = set()
    for limit, bucket_of in rules:
        newest: dict[object, str] = {}
        for when, name in dated:
            newest.setdefault(bucket_of(when), name)
            if len(newest) == limit:
                break
        keep.update(newest.values())
    return keep


@contextmanager
def _locked(directory: Path) -> Iterator[None]:
    """One backup or restore at a time, also across containers sharing the directory."""
    fd = os.open(directory, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def _fsync(path: Path) -> None:
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _open(path: Path, mode: str) -> sqlite3.Connection:
    """Open an existing database; unlike a plain connect this never creates one."""
    uri = f"{path.resolve().as_uri()}?mode={mode}"
    return sqlite3.connect(uri, uri=True, timeout=5.0, isolation_level=None)


def _verify(conn: sqlite3.Connection) -> None:
    if [tuple(row) for row in conn.execute("PRAGMA integrity_check")] != [("ok",)]:
        raise BackupError("integrity check failed")
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    if version > db.SCHEMA_VERSION:
        raise BackupError("database was created by a newer version of JACOB")
    tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    if version < 1 or not tables >= _TABLES:
        raise BackupError("not a JACOB database")
    keys = conn.execute("SELECT count(*) FROM meta WHERE key IN ('server_id', 'rev')")
    if keys.fetchone()[0] != 2:
        raise BackupError("not a JACOB database")


def _remove(path: Path) -> None:
    for suffix in ("", *_SIDECARS):
        Path(f"{path}{suffix}").unlink(missing_ok=True)


@contextmanager
def _temp_database(directory: Path, prefix: str) -> Iterator[Path]:
    """A temp file next to its destination; removed unless it has been renamed away."""
    fd, name = tempfile.mkstemp(prefix=prefix, suffix=".db", dir=directory)
    os.close(fd)
    path = Path(name)
    try:
        yield path
    finally:
        _remove(path)


def _remove_leftovers(directory: Path, prefix: str) -> None:
    for path in directory.glob(f"{prefix}*"):
        path.unlink(missing_ok=True)


def _copy(source: Path, mode: str, target: Path) -> None:
    """Consistent snapshot into a self-contained file that needs no -wal."""
    with closing(_open(source, mode)) as src, closing(sqlite3.connect(target)) as dst:
        src.backup(dst)
        dst.execute("PRAGMA journal_mode = DELETE")


def _backup_names(directory: Path) -> list[str]:
    if not directory.is_dir():
        return []
    return [p.name for p in directory.iterdir() if _taken_at(p.name) and p.is_file()]


def run_backup(settings: StorageSettings, now: datetime | None = None) -> Path:
    """Take one verified backup, then prune. Nothing is pruned if the backup fails."""
    source = settings.db_path
    if not source.is_file():
        raise DatabaseMissing(f"no database at {source} (has the server started yet?)")
    directory = settings.backup_dir
    directory.mkdir(parents=True, exist_ok=True)
    with _locked(directory):
        _remove_leftovers(directory, _TEMP)
        now = now or datetime.now(UTC)
        final = directory / f"jacob-{now.astimezone(UTC).strftime(_STAMP)}.db"
        with _temp_database(directory, _TEMP) as temp:
            # rw, not ro: reading a WAL database may require creating its -shm file.
            _copy(source, "rw", temp)
            with closing(_open(temp, "ro")) as conn:
                _verify(conn)
                db.check_ledger(conn, settings.ledger)
            temp.chmod(0o600)
            _fsync(temp)
            os.replace(temp, final)
        _fsync(directory)
        names = _backup_names(directory)
        for name in set(names) - select_keep(names) - {final.name}:
            (directory / name).unlink(missing_ok=True)
    return final


def _save_current(current: Path, directory: Path) -> Path:
    stem = f"pre-restore-{datetime.now(UTC).strftime(_STAMP)}"
    target = directory / f"{stem}.db"
    number = 1
    while target.exists():
        number += 1
        target = directory / f"{stem}-{number}.db"
    with _temp_database(directory, _TEMP) as temp:
        try:
            _copy(current, "rw", temp)
        except sqlite3.DatabaseError:
            # Too damaged for SQLite to read, which may be why it is being replaced.
            log.warning("current database is unreadable; saving its raw files")
            shutil.copyfile(current, temp)
            wal = Path(f"{current}-wal")
            if wal.is_file():
                wal_target = Path(f"{target}-wal")
                shutil.copyfile(wal, wal_target)
                wal_target.chmod(0o600)
                _fsync(wal_target)
        temp.chmod(0o600)
        _fsync(temp)
        os.replace(temp, target)
    _fsync(directory)
    return target


def _keep_ownership(staged: Path, database: Path) -> None:
    """Give the replacement the owner and mode the server already uses."""
    exists = database.exists()
    reference = (database if exists else database.parent).stat()
    with suppress(PermissionError):
        os.chown(staged, reference.st_uid, reference.st_gid)
    if staged.stat().st_uid != reference.st_uid:
        raise BackupError(
            f"run restore as the user that owns the database (uid {reference.st_uid})"
        )
    staged.chmod(stat.S_IMODE(reference.st_mode) if exists else 0o600)


def restore(settings: StorageSettings, source: Path) -> Path | None:
    """Replace the database with a backup. Returns where the previous one was saved.

    The server must be stopped. The restored database gets a new server_id, so clients
    do a full re-sync and their newer rows win through the normal merge.
    """
    if not source.is_file():
        raise BackupError(f"no such file: {source}")
    try:
        with closing(_open(source, "ro")) as conn:
            _verify(conn)
            db.check_ledger(conn, settings.ledger)
    except sqlite3.DatabaseError as exc:
        raise BackupError(f"{source} is not a usable database: {exc}") from None

    database = settings.db_path
    database.parent.mkdir(parents=True, exist_ok=True)
    settings.backup_dir.mkdir(parents=True, exist_ok=True)
    with _locked(settings.backup_dir):
        _remove_leftovers(settings.backup_dir, _TEMP)
        _remove_leftovers(database.parent, _RESTORE_TEMP)
        with _temp_database(database.parent, _RESTORE_TEMP) as staged:
            _copy(source, "ro", staged)
            with closing(_open(staged, "rw")) as conn:
                _verify(conn)
                db.migrate(conn, settings.ledger)
                conn.execute(
                    "UPDATE meta SET value = ? WHERE key = 'server_id'", (str(uuid.uuid4()),)
                )
                _verify(conn)
            _keep_ownership(staged, database)
            _fsync(staged)
            saved = _save_current(database, settings.backup_dir) if database.is_file() else None
            # Before the rename: an old -wal left next to the new file would be replayed into it.
            for suffix in _SIDECARS:
                Path(f"{database}{suffix}").unlink(missing_ok=True)
            _fsync(database.parent)
            os.replace(staged, database)
        _fsync(database.parent)
    return saved


def next_run(now: float, hour: int) -> float:
    """Epoch seconds of the next `hour`:00 local time strictly after `now`."""
    day = datetime.fromtimestamp(now).date()
    while True:
        # Naive datetimes are local time here, which takes care of DST.
        moment = datetime(day.year, day.month, day.day, hour).timestamp()
        if moment > now:
            return moment
        day += timedelta(days=1)


def is_due(directory: Path, now: datetime) -> bool:
    """Whether there is no backup from the last 24 hours."""
    taken = [_taken_at(name) for name in _backup_names(directory)]
    return not taken or now - max(taken) > _STALE_AFTER


def _sleep_until(moment: float) -> None:
    while (remaining := moment - time.time()) > 0:
        time.sleep(min(remaining, _MAX_NAP_SECONDS))


def ledger_targets(settings: StorageSettings) -> list[StorageSettings]:
    targets: list[StorageSettings] = []
    if not settings.ledger_root.is_dir():
        return targets
    for file in sorted(settings.ledger_root.glob("*.db")):
        if file.name.startswith("."):
            continue
        try:
            targets.append(settings.for_ledger(file.stem))
        except ConfigError:
            log.warning("ignoring non-ledger database file: %s", file.name)
    return targets


def loop_ledgers(settings: StorageSettings) -> None:
    """Discover ledgers without access to device credentials, including new ledgers."""
    while True:
        now = datetime.now(UTC)
        local = now.astimezone()
        for target in ledger_targets(settings):
            try:
                times = [_taken_at(name) for name in _backup_names(target.backup_dir)]
                latest = max((when for when in times if when is not None), default=None)
                if (
                    latest is None
                    or now - latest > _STALE_AFTER
                    or local.hour >= settings.backup_hour
                    and latest.astimezone().date() < local.date()
                ):
                    log.info("backup written: %s", run_backup(target))
            except (BackupError, sqlite3.Error, OSError):
                log.exception("backup failed for ledger %s", target.ledger)
        time.sleep(_MISSING_DB_RETRY_SECONDS)


def loop(settings: StorageSettings) -> None:
    """Back up daily, and at start if due. Runs until the process is told to exit."""
    now = time.time()
    due = True
    try:
        due = is_due(settings.backup_dir, datetime.now(UTC))
    except OSError:
        log.exception("cannot read the backup directory")
    moment = now if due else next_run(now, settings.backup_hour)
    while True:
        log.info("next backup at %s", f"{datetime.fromtimestamp(moment).astimezone():%F %T %Z}")
        _sleep_until(moment)
        try:
            log.info("backup written: %s", run_backup(settings))
        except DatabaseMissing as exc:
            log.warning("backup skipped: %s", exc)
            moment = time.time() + _MISSING_DB_RETRY_SECONDS
            continue
        except Exception:
            log.exception("backup failed")
        moment = next_run(time.time(), settings.backup_hour)
