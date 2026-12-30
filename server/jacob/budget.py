"""Atomic daily reservations for classification and photo requests."""

from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

from jacob import db


def reserve_daily_budget(ledger_root: Path, limits: dict[str, int]) -> bool:
    """Charge the global and ledger scopes together, or neither."""
    day = datetime.now(UTC).date().isoformat()
    if len(limits) != 2 or not all(limits.values()):
        return False
    path = ledger_root / ".classify-budget.db"
    with closing(db.connect(path)) as conn, db.transaction(conn):
        conn.execute(
            "CREATE TABLE IF NOT EXISTS usage (scope TEXT PRIMARY KEY, day TEXT, count INTEGER)"
        )
        conn.execute("DELETE FROM usage WHERE day <> ?", (day,))
        used = dict(
            conn.execute("SELECT scope, count FROM usage WHERE scope IN (?, ?)", tuple(limits))
        )
        if any(used.get(scope, 0) >= limit for scope, limit in limits.items()):
            return False
        conn.executemany(
            "INSERT OR REPLACE INTO usage (scope, day, count) VALUES (?, ?, ?)",
            [(scope, day, used.get(scope, 0) + 1) for scope in limits],
        )
        return True
