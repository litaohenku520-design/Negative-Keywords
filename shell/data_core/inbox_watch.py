"""Opt-in per-store report inbox watcher for canonical SQLite ingestion."""

from __future__ import annotations

import argparse
import json
import sqlite3
import time
from pathlib import Path

from .report_ingest import import_report


ALLOWED_SUFFIXES = {".xlsx", ".xlsm", ".csv", ".txt"}


class InboxWatcher:
    def __init__(self, store_id: str, inbox: Path, db_root: Path, min_age_seconds: float = 3.0):
        self.store_id = store_id
        self.inbox = inbox.resolve()
        self.db_root = db_root
        self.min_age_seconds = min_age_seconds
        self.observed: dict[Path, tuple[int, int]] = {}
        self.processed: dict[Path, tuple[int, int]] = {}

    def scan(self, require_stable: bool = True) -> list[dict]:
        results = []
        if not self.inbox.is_dir():
            raise NotADirectoryError(self.inbox)
        for file in sorted(self.inbox.iterdir()):
            if not file.is_file() or file.is_symlink() or file.name.startswith((".", "~$")) or file.suffix.casefold() not in ALLOWED_SUFFIXES:
                continue
            stat = file.stat()
            signature = (stat.st_size, stat.st_mtime_ns)
            if stat.st_size == 0 or time.time() - stat.st_mtime < self.min_age_seconds:
                continue
            if self.processed.get(file) == signature:
                continue
            if require_stable and self.observed.get(file) != signature:
                self.observed[file] = signature
                continue
            try:
                result = import_report(file, self.store_id, self.db_root)
                results.append(result)
                self.processed[file] = signature
            except (OSError, ValueError, RuntimeError, sqlite3.Error) as exc:
                results.append({"file": file.name, "error": str(exc)})
                self.processed[file] = signature  # Retry only after the source changes.
        return results


def main() -> None:
    parser = argparse.ArgumentParser(description="Watch one store's report inbox and import stable files")
    parser.add_argument("--store", required=True)
    parser.add_argument("--inbox", type=Path, required=True)
    parser.add_argument("--db-root", type=Path, default=Path(__file__).resolve().parents[2] / "stores")
    parser.add_argument("--interval", type=float, default=10.0)
    parser.add_argument("--once", action="store_true", help="Import current files and exit")
    args = parser.parse_args()
    if args.interval < 1:
        parser.error("--interval must be at least 1 second")
    watcher = InboxWatcher(args.store, args.inbox, args.db_root, min_age_seconds=0 if args.once else 3)
    try:
        while True:
            for result in watcher.scan(require_stable=not args.once):
                print(json.dumps(result, ensure_ascii=False), flush=True)
            if args.once:
                break
            time.sleep(args.interval)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
