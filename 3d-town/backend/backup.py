"""Backups of the town database (contract §18).

    python backend/backup.py list
    python backend/backup.py now                      make one more copy
    python backend/backup.py restore [file|latest]    stop the server first

The server makes them itself: hourly (24 kept) and daily (30 kept) in BACKUP_DIR (default: `backups` next to the database).
Every copy is checked before it counts. A damaged database is set aside, never deleted, and the latest good copy takes its place.
"""
from __future__ import annotations

import logging
import os
import shutil
import sqlite3
import sys
import time
from typing import Any, List, Optional

log = logging.getLogger("backup")

KEEP = {"hourly": 24, "daily": 30, "manual": 20, "upgrade": 5}
PERIOD = {"hourly": 3600.0, "daily": 86400.0}


def default_db() -> str:
    return os.environ.get("TOWN_DB_PATH", os.path.join(os.path.dirname(os.path.abspath(__file__)), "town.db"))


def folder(db_path: str) -> str:
    return os.environ.get("BACKUP_DIR") or os.path.join(os.path.dirname(os.path.abspath(db_path)), "backups")


def is_good(path: str) -> bool:
    """Opens, passes sqlite's own check and really is a town."""
    if not os.path.isfile(path) or os.path.getsize(path) == 0:
        return False
    conn = None
    try:
        conn = sqlite3.connect(path, timeout=10)
        ok = conn.execute("PRAGMA quick_check").fetchone()[0] == "ok"
        conn.execute("SELECT COUNT(*) FROM users").fetchone()
        return ok
    except sqlite3.DatabaseError:
        return False
    finally:
        if conn is not None:
            conn.close()


def copies(db_path: str, kind: Optional[str] = None) -> List[str]:
    """Newest first."""
    d = folder(db_path)
    if not os.path.isdir(d):
        return []
    out = [os.path.join(d, f) for f in os.listdir(d) if f.startswith("town-") and f.endswith(".db") and (kind is None or f.startswith(f"town-{kind}-"))]
    return sorted(out, key=os.path.getmtime, reverse=True)


def make(db_path: str, kind: str = "manual") -> str:
    """A consistent copy of a live database; safe to run in a thread while the server writes."""
    d = folder(db_path)
    os.makedirs(d, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    out = os.path.join(d, f"town-{kind}-{stamp}.db")
    n = 1
    while os.path.exists(out):
        n += 1
        out = os.path.join(d, f"town-{kind}-{stamp}-{n}.db")
    tmp = out + ".part"
    src = sqlite3.connect(db_path, timeout=10)
    try:
        dst = sqlite3.connect(tmp)
        try:
            src.backup(dst)
            dst.execute("PRAGMA journal_mode=DELETE")        # one self-contained file, no -wal next to it
        finally:
            dst.close()
    finally:
        src.close()
    if not is_good(tmp):
        os.remove(tmp)
        raise RuntimeError("the new backup did not pass the check")
    os.replace(tmp, out)
    for old in copies(db_path, kind)[KEEP.get(kind, 20):]:
        os.remove(old)
    log.info("Backup: %s (%d KB)", out, os.path.getsize(out) // 1024)
    return out


def due(db_path: str) -> List[str]:
    now = time.time()
    return [k for k, sec in PERIOD.items() if not (c := copies(db_path, k)) or now - os.path.getmtime(c[0]) >= sec]


def latest_good(db_path: str) -> Optional[str]:
    return next((c for c in copies(db_path) if is_good(c)), None)


def _aside(db_path: str, tag: str) -> str:
    to = f"{db_path}.{tag}-{time.strftime('%Y%m%d-%H%M%S')}"
    n, base = 1, to
    while os.path.exists(to):
        n += 1
        to = f"{base}-{n}"
    for ext in ("", "-wal", "-shm"):
        if os.path.exists(db_path + ext):
            os.replace(db_path + ext, to + ext)
    return to


def restore(db_path: str, copy: Optional[str] = None, tag: str = "before-restore") -> str:
    src = latest_good(db_path) if copy in (None, "latest") else copy if os.path.isfile(copy) else os.path.join(folder(db_path), copy)
    if not src or not is_good(src):
        raise RuntimeError("no good backup to restore from")
    tmp = db_path + ".restoring"
    shutil.copyfile(src, tmp)
    if os.path.exists(db_path):
        log.warning("The current database is kept as %s", _aside(db_path, tag))
    os.replace(tmp, db_path)
    return src


def ensure_good(db_path: str) -> Optional[str]:
    """At server start. Returns the copy that was put in place of a damaged database."""
    if not os.path.exists(db_path):
        c = latest_good(db_path)
        if c:
            log.warning("%s does not exist, a new town starts. To bring the old one back: python backend/backup.py restore", db_path)
        return None
    if os.path.getsize(db_path) == 0 and not copies(db_path) or is_good(db_path):
        return None
    log.error("The database is damaged: %s", db_path)
    return restore(db_path, tag="damaged")


class Lock:
    """One server per database. The system frees the lock by itself when the process dies."""

    def __init__(self, db_path: str) -> None:
        self.f: Any = open(db_path + ".lock", "a+b")
        try:
            if os.name == "nt":
                import msvcrt
                self.f.seek(0)
                msvcrt.locking(self.f.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            self.f.close()
            raise RuntimeError("the database is in use by a running server")

    def close(self) -> None:
        self.f.close()


def main(argv: List[str]) -> int:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    db, cmd = default_db(), (argv or ["list"])[0]
    if cmd == "list":
        for c in copies(db):
            print(f"{'ok ' if is_good(c) else 'BAD'}  {os.path.getsize(c) // 1024:>7} KB  {c}")
    elif cmd == "now":
        print(make(db))
    elif cmd == "restore":
        try:
            lock = Lock(db)
            try:
                print("restored from", restore(db, argv[1] if len(argv) > 1 else None))
            finally:
                lock.close()
        except (RuntimeError, OSError) as e:
            print("not restored:", e)
            return 1
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
