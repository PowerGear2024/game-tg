"""The joined scripts of the client (made by tools/bundle.py, kept in frontend/build/): are they there, whole, and made from exactly the sources that lie in frontend/ now?

The page with the joined files is given out only then; in every other case the single files are used as if there were no build. A change of a source is noticed at the next opening of the page, without a restart.
"""
import glob
import hashlib
import json
import logging
import os
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger("clientfiles")
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FRONTEND_DIR = os.path.join(BASE_DIR, "frontend")
BUILD_DIR = os.path.join(FRONTEND_DIR, "build")
LOOK_EVERY = 1.0        # s, not more often than this the files are looked at


def sources() -> List[str]:
    return sorted(glob.glob(os.path.join(FRONTEND_DIR, "js", "**", "*.js"), recursive=True)) + [os.path.join(FRONTEND_DIR, "index.html"), os.path.join(BASE_DIR, "tools", "bundle.py")]


def fingerprint(files: Optional[List[str]] = None) -> str:
    """Names and contents of everything the build is made from. Windows and Unix line ends count as the same."""
    h = hashlib.sha256()
    for path in files or sources():
        h.update(os.path.relpath(path, BASE_DIR).replace(os.sep, "/").encode() + b"\0")
        try:
            with open(path, "rb") as f:
                h.update(hashlib.sha256(f.read().replace(b"\r\n", b"\n")).digest())
        except OSError:
            h.update(b"-")
    return h.hexdigest()


def read_manifest() -> Optional[Dict[str, Any]]:
    try:
        with open(os.path.join(BUILD_DIR, "manifest.json"), encoding="utf-8") as f:
            m = json.load(f)
        return m if isinstance(m, dict) and isinstance(m.get("files"), dict) and m.get("page") in m["files"] else None
    except (OSError, ValueError):
        return None


def _stamp(files: List[str]) -> Tuple[Any, ...]:
    out = []
    for p in files:
        try:
            st = os.stat(p)
            out.append((p, st.st_mtime_ns, st.st_size))
        except OSError:
            out.append((p, 0, -1))
    return tuple(out)


class Bundle:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._seen: Optional[Tuple[Any, ...]] = None
        self._at = -1e9
        self._page: Optional[str] = None
        self._said: Optional[str] = None

    def state(self) -> str:
        """'' when the build may be used, otherwise why not."""
        m = read_manifest()
        if m is None:
            return "no joined scripts (python tools/bundle.py)"
        if m.get("sources") != fingerprint():
            return "the joined scripts are older than the sources, run python tools/bundle.py"
        for name, digest in m["files"].items():
            try:
                with open(os.path.join(BUILD_DIR, name), "rb") as f:
                    if hashlib.sha256(f.read()).hexdigest()[:16] != digest:
                        return f"{name} is damaged, run python tools/bundle.py"
            except OSError:
                return f"{name} is missing, run python tools/bundle.py"
        self._page = m["page"]
        return ""

    def page(self) -> Optional[str]:
        """Name of the page inside frontend/build, or None: take the single files. Called from a thread of the server."""
        with self._lock:
            now = time.monotonic()
            if now - self._at < LOOK_EVERY:
                return self._page
            m = read_manifest()
            seen = _stamp(sources() + [os.path.join(BUILD_DIR, n) for n in (m or {"files": {}})["files"]] + [os.path.join(BUILD_DIR, "manifest.json")])
            if seen != self._seen:
                self._page = None
                why = self.state()
                if why != self._said:
                    self._said = why
                    logger.info("Client: %s", "single files: " + why if why else "joined scripts " + str(self._page))
                self._seen = seen
            self._at = time.monotonic()
            return self._page
