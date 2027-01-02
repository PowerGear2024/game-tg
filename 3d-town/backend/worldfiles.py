"""The files of the big city for the client: /world/index.json, /world/c_<ix>_<iz>.json, /world/templates.json, /world/arch/<id>.json.

Read, hashed and packed once, then served from memory, so they always fit the world the server runs. ETag = hash of the content.
index.json gets one more field `rev` (hash of all files): `/world/<file>?v=<rev>` may be kept by the browser for a year, without `v`
(or with an old one) it asks again every time. index.json itself is always asked for again (304 when nothing changed).
"""
from __future__ import annotations

import asyncio
import gzip
import hashlib
import logging
import os
import re
import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Dict, Tuple

from aiohttp import web

log = logging.getLogger("3d-town")
NAME = re.compile(r"index\.json|real_far\.json|templates\.json|c_-?\d{1,4}_-?\d{1,4}\.json|arch/[a-z0-9_]{1,40}\.json")
FOREVER, ASK = "public, max-age=31536000, immutable", "public, no-cache"


class WorldFiles:
    def __init__(self, folder: str, frozen: bool) -> None:
        self.folder, self.frozen = folder, frozen              # frozen: the simulation runs on these files, changes wait for a restart
        self.files: Dict[str, Tuple[str, bytes]] = {}          # name -> (etag, gzip)
        self.rev = ""
        self._stamp = 0
        self._lock = threading.Lock()

    def load(self) -> None:
        """Blocking, ~1 s: call it in a thread."""
        with self._lock:
            try:
                stamp = os.stat(os.path.join(self.folder, "index.json")).st_mtime_ns
            except OSError:
                return
            if stamp == self._stamp or self.files and self.frozen:
                return
            names = [n for sub in ("", "arch/") for n in sorted(sub + f for f in os.listdir(os.path.join(self.folder, sub)))
                     if NAME.fullmatch(n) and n != "index.json"]

            def pack(name: str) -> Tuple[str, bytes]:
                with open(os.path.join(self.folder, name), "rb") as f:
                    raw = f.read()
                return f'"{hashlib.blake2b(raw, digest_size=12).hexdigest()}"', gzip.compress(raw, 9, mtime=0)

            with ThreadPoolExecutor(4) as pool:
                files = dict(zip(names, pool.map(pack, names)))
            with open(os.path.join(self.folder, "index.json"), "rb") as f:
                index = f.read().rstrip()
            rev = hashlib.blake2b(index + "".join(n + files[n][0] for n in names).encode(), digest_size=8).hexdigest()
            index = index[:-1] + b',"rev":"%s"}' % rev.encode()
            files["index.json"] = f'"{rev}"', gzip.compress(index, 9, mtime=0)
            self.files, self.rev, self._stamp = files, rev, stamp
            log.info("City files: %d, %.1f MB packed, index %d KB, rev %s", len(files), sum(len(p) for _, p in files.values()) / 1e6,
                     len(files["index.json"][1]) // 1024, rev)

    async def handle(self, request: web.Request) -> web.StreamResponse:

        name = request.match_info["path"]
        if not NAME.fullmatch(name):
            raise web.HTTPNotFound(text="Not found")
        if not self.files or name == "index.json" and not self.frozen:
            await asyncio.to_thread(self.load)
        hit = self.files.get(name)
        if hit is None:
            raise web.HTTPNotFound(text="Not found")
        etag, packed = hit
        forever = name != "index.json" and request.query.get("v") == self.rev
        headers = {"ETag": etag, "Cache-Control": FOREVER if forever else ASK, "Vary": "Accept-Encoding", "X-Content-Type-Options": "nosniff"}
        if etag in request.headers.get("If-None-Match", ""):
            return web.Response(status=304, headers=headers)
        if "gzip" in request.headers.get("Accept-Encoding", ""):
            headers["Content-Encoding"] = "gzip"
        else:
            packed = await asyncio.to_thread(gzip.decompress, packed)
        return web.Response(body=packed, headers=headers, content_type="application/json", charset="utf-8")
