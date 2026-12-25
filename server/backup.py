"""Back up and restore the JACOB database: `python backup.py run|loop|restore FILE`."""

import argparse
import logging
import os
import signal
import sqlite3
import sys
from pathlib import Path

from pydantic import ValidationError

from jacob import backup
from jacob.config import ConfigError, StorageSettings


def _exit_on_signal(signum, frame) -> None:
    # Raising unwinds through the cleanup handlers and interrupts any sleep.
    sys.exit(0)


def main(argv: list[str] | None = None) -> int:
    os.umask(0o077)
    parser = argparse.ArgumentParser(description="Back up and restore the JACOB database.")
    commands = parser.add_subparsers(dest="command", required=True)
    run = commands.add_parser("run", help="take one backup now")
    run.add_argument("--ledger", metavar="ID")
    commands.add_parser("loop", help="take a backup every day until stopped")
    restore = commands.add_parser(
        "restore",
        help="replace the database with a backup (stop the server first)",
        description="Replace the database with a backup. Stop the server first.",
    )
    restore.add_argument("file", type=Path)
    restore.add_argument("--ledger", metavar="ID")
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

    try:
        if args.command != "loop" and args.ledger:
            settings = settings.for_ledger(args.ledger)
        elif args.command == "restore" and settings.ledger_dir:
            raise ConfigError("Specify the target ledger with --ledger ID.")
    except ConfigError as exc:
        print(str(exc), file=sys.stderr)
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
            targets = (
                backup.ledger_targets(settings)
                if settings.ledger_dir and settings.ledger is None
                else [settings]
            )
            if not targets:
                raise backup.DatabaseMissing("no ledger databases found")
            failed = False
            for target in targets:
                try:
                    print(f"Backup written: {backup.run_backup(target)}")
                except (backup.BackupError, sqlite3.Error, OSError) as exc:
                    print(f"Backup failed: {exc}", file=sys.stderr)
                    failed = True
            return int(failed)
        elif args.command == "loop":
            signal.signal(signal.SIGTERM, _exit_on_signal)
            signal.signal(signal.SIGINT, _exit_on_signal)
            if settings.ledger_dir:
                backup.loop_ledgers(settings)
            else:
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
