"""Back up and restore the JACOB database: `python backup.py run|loop|restore FILE`."""

import argparse
import logging
import signal
import sqlite3
import sys
from pathlib import Path

from pydantic import ValidationError

from jacob import backup
from jacob.config import StorageSettings


def _exit_on_signal(signum, frame) -> None:
    # Raising unwinds through the cleanup handlers and interrupts any sleep.
    sys.exit(0)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Back up and restore the JACOB database.")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("run", help="take one backup now")
    commands.add_parser("loop", help="take a backup every day until stopped")
    restore = commands.add_parser(
        "restore",
        help="replace the database with a backup (stop the server first)",
        description="Replace the database with a backup. Stop the server first.",
    )
    restore.add_argument("file", type=Path)
    restore.add_argument("--yes", action="store_true", help="confirm replacing the database")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    try:
        settings = StorageSettings()
    except ValidationError as exc:
        problems = "; ".join(
            f"JACOB_{str(error['loc'][0]).upper()}: {error['msg']}" for error in exc.errors()
        )
        print(f"Invalid configuration: {problems}", file=sys.stderr)
        return 2

    if args.command == "restore" and not args.yes:
        print(
            f"Restoring replaces {settings.db_path} with {args.file}.\n"
            "Stop the server first, then run this again with --yes.",
            file=sys.stderr,
        )
        return 2

    try:
        if args.command == "run":
            print(f"Backup written: {backup.run_backup(settings)}")
        elif args.command == "loop":
            signal.signal(signal.SIGTERM, _exit_on_signal)
            signal.signal(signal.SIGINT, _exit_on_signal)
            backup.loop(settings)
        else:
            saved = backup.restore(settings, args.file)
            print(f"Restored {args.file} to {settings.db_path}")
            if saved:
                print(f"The previous database was saved as {saved}")
            print("Start the server again; the phone will re-sync everything.")
    except (backup.BackupError, sqlite3.Error, OSError) as exc:
        print(f"{args.command} failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
