"""The real centre of Kharkiv (1:1, OpenStreetMap) beside the town: shared/center.zip holds only what differs from shared/world.

TOWN_CENTER=1 switches it on. The server then plays in a folder joined from both (backend/.cache/center/, made again when one of them changes).
Made by tools/worldgen/real/pack.py. The archive belongs to one exact shared/world: if that was changed since, the town starts without the centre.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import shutil
import zipfile
from typing import Iterable

logger = logging.getLogger("3d-town")
NEED = 3.0                       # GB of memory the computer should have: the server takes 1.5, and twice that while a new version replaces the old one


def files(folder: str) -> list[str]:
    return sorted(os.path.relpath(os.path.join(r, f), folder).replace("\\", "/") for r, _, names in os.walk(folder) for f in names)


def stamp(folder: str, names: Iterable[str]) -> str:
    """One number for these files of a world; line ends do not count (git may change them), other files that lie there do not either."""
    h = hashlib.sha256()
    for name in sorted(names):
        h.update(name.encode() + b"\0")
        with open(os.path.join(folder, name), "rb") as q:
            h.update(hashlib.sha256(q.read().replace(b"\r\n", b"\n")).digest())
    return h.hexdigest()[:20]


def memory() -> float:
    """GB of the computer, 0 = unknown."""
    try:
        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 2 ** 30
    except (AttributeError, ValueError, OSError):
        return 0.0


def folder(shared: str, cache: str) -> str:
    """The world to play in: shared/world, or the one with the centre."""
    plain, pack = os.path.join(shared, "world"), os.path.join(shared, "center.zip")
    if os.environ.get("TOWN_CENTER", "0").strip().lower() not in ("1", "on", "true", "yes"):
        return plain
    try:
        with zipfile.ZipFile(pack) as z:
            about = json.loads(z.read("center.json"))
            base = stamp(plain, about["files"])
            if about["base"] != base:
                logger.error("TOWN_CENTER=1: center.zip was made for another shared/world, the town starts without the centre (tools/worldgen/real/pack.py)")
                return plain
            have = memory()
            if 0 < have < NEED:
                logger.warning("TOWN_CENTER=1: this computer has %.1f GB of memory, the centre should have %.1f or more", have, NEED)
            want = f"{base} {about['rev']}"
            done = os.path.join(cache, "center.done")
            if os.path.exists(done):
                with open(done, encoding="utf8") as f:
                    if f.read() == want:
                        return cache
            shutil.rmtree(cache, ignore_errors=True)
            for name in set(about["files"]) - set(about["gone"]):
                os.makedirs(os.path.dirname(os.path.join(cache, name)), exist_ok=True)
                shutil.copyfile(os.path.join(plain, name), os.path.join(cache, name))
            z.extractall(cache, [n for n in z.namelist() if n != "center.json"])
            with open(done, "w", encoding="utf8") as f:
                f.write(want)
            logger.info("TOWN_CENTER=1: the centre of Kharkiv is joined to the town (%d files)", len(z.namelist()) - 1)
            return cache
    except (OSError, KeyError, ValueError, RuntimeError, zipfile.BadZipFile) as e:      # RuntimeError: a Python without lzma
        logger.error("TOWN_CENTER=1: the centre cannot be used (%s: %s), the town starts without it", type(e).__name__, e)
        return plain
