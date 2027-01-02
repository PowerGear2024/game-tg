"""
3D-Городок: one seamless world for all players (aiohttp + WebSocket).

server.py  — transport: auth, REST, static files, sessions, the 10 Hz loop, interest-managed snapshots, persistence.
accounts.py, database.py, backup.py — town numbers and nicknames, SQLite, copies.
Money and things: a session's outgoing messages are held until the change behind them is in the database (`release`).
sim/actions.py — everything a player may do, with validation.
sim/sim.py — the living town. All of it runs on the event loop; one tick must stay well under 20 ms.
"""

from __future__ import annotations

import asyncio
import base64
import gc
import gzip
import hashlib
import io
import json
import logging

import mimetypes
import os
import re
import signal
import sys
import time
from collections import deque
from typing import Any, Deque, Dict, Iterable, List, Optional, Set, Tuple
from urllib.parse import urlsplit

from aiohttp import ClientSession, ClientTimeout, WSMsgType, web

import auth
import backup
import clientfiles
import fastjson
from accounts import Creation, Names, parse_message
from auth import DEV_MODE, make_dev_identity, verify_telegram_init_data
from database import TIDY, TownDatabase
from cityworld import load as load_city, walked
from i18n import get_city_config, normalize_lang, t_sys
from interest import Interest, View
from sim.actions import Actions, Bucket
from sim.realweather import LiveWeatherService, city_now
from sim.sim import SYSTEMS, Sim
from stars import StarsService
from world.nav import Nav
from wire import Frames
from world.physics import Physics
from worldfiles import WorldFiles

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("3d-town")

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FRONTEND_DIR = os.path.join(BASE_DIR, "frontend")
FRONTEND_DIST_DIR = os.path.join(FRONTEND_DIR, "dist")
SHARED_DIR = os.path.join(BASE_DIR, "shared")
ASSETS_DIR = os.path.join(BASE_DIR, "assets")
DEV_DIR = os.path.join(BASE_DIR, "dev")
WORLD_DIR = os.environ.get("TOWN_WORLD_DIR") or os.path.join(SHARED_DIR, "world")      # another folder: trial of the real-scale city
SERVER_ONLY = {"townspeople.json"}             # of shared/, read by the simulation, never sent to a client
TOWN_WORLD = os.environ.get("TOWN_WORLD", "city").strip().lower()      # city = shared/world/, quarter = shared/world.json, the small one for tests (CONTRACT §24)
if TOWN_WORLD not in ("quarter", "city"):
    raise SystemExit(f"TOWN_WORLD={TOWN_WORLD!r}: only city or quarter")

TICK = 0.1
TICK_BUDGET = 0.020
AOI_R = float(os.environ.get("AOI_R", "120"))          # m, nobody hears of a body further away (CONTRACT §24)
HEAVY = 262_144                # bytes still waiting in the socket of a slow client: nothing more is written until it has read them
SAVE_EVERY = float(os.environ.get("SAVE_EVERY", "60"))
# A reload or a lost mobile connection within this time continues where the player stood; later the body goes home (§8).
DISCONNECT_GRACE = float(os.environ.get("DISCONNECT_GRACE", "120"))
MAX_AWAY_HOURS = float(os.environ.get("MAX_AWAY_HOURS", "12"))   # game hours the town catches up after a restart
WORLD_SEED = int(os.environ.get("WORLD_SEED", "2026"))
MAX_BACKLOG, MAX_BACKLOG_BYTES = 600, 16_000_000       # messages waiting for ten seconds / bytes at any moment
SESSION_TTL = float(os.environ.get("SESSION_TTL", "86400"))      # unused this long = a new login by Telegram
MAX_MSG = 16384
MAX_CONNECTIONS = int(os.environ.get("MAX_CONNECTIONS", "1200"))
MAX_PER_IP = int(os.environ.get("MAX_PER_IP", "1000" if DEV_MODE else "400"))           # players in the town: a phone network puts many behind one address
MAX_PER_IP_NEW = int(os.environ.get("MAX_PER_IP_NEW", "1000" if DEV_MODE else "40"))    # those who have not entered yet (no character)
MAX_PARKED = 8                 # more windows of one account are closed, the oldest first: one account may not fill the town
TIDY_EVERY, TIDY_PAUSE = 86400.0, 0.2
LOGINS_PER_MIN = float(os.environ.get("LOGINS_PER_MIN", "6000" if DEV_MODE else "40"))
ALLOWED_ORIGINS = {o.strip().rstrip("/") for o in os.environ.get("ALLOWED_ORIGINS", "").split(",") if o.strip()}
# Per player parts of these modules travel with the character, the listed shared ones with every purchase
PLAYER_PARTS = ("vitals", "campaign")
LIVE_PARTS = ("objects",) + tuple(k for k in SYSTEMS if k not in PLAYER_PARTS + ("events", "holiday")) + (("careers",) if "careers" not in SYSTEMS else ())


def dumps(obj: Any) -> str:
    return fastjson.dumps(obj)


UVLOOP_ACTIVE = False


def load_optional(name: str) -> Any:
    try:
        return load_shared(name)
    except (OSError, ValueError):
        return {}


def load_shared(name: str) -> Any:
    with open(os.path.join(SHARED_DIR, name), "r", encoding="utf-8") as f:
        return json.load(f)


# ---------------------------------------------------------------------------
# Sessions
# ---------------------------------------------------------------------------

class Session:
    """One WebSocket. Sending only queues; `flush` hands everything to the socket with one write, a hopeless client is dropped."""

    def __init__(self, tg: int, ws: web.WebSocketResponse, ip: str, transport: Any, pending: Set["Session"]) -> None:
        self.tg, self.ws, self.ip = tg, ws, ip
        self.transport, self.pending = transport, pending        # pending: all sessions with something in the queue
        self.pack = int(ws.compress or 0)    # window for big messages, 0 = the client wants them plain
        self.pid = 0                         # town number; 0 while the character is being created
        self.who = ""
        self.user: Dict[str, Any] = {}
        self.active = False
        self.seats: Optional[Dict[str, int]] = None        # where the socket is counted, see TownServer.seat
        self.half, self.turn = -1, 0         # which of the two kinds of ticks is his; -1 (creating a character) = both
        self.view = View()
        self.flood = Bucket(45.0, 150.0)
        self.dropped = 0
        self.late = 0                        # looks around in a row with a long queue
        self.queue: List[str] = []
        self.bytes = 0
        self.lang: str = "ru"

    def enter(self, user: Dict[str, Any]) -> None:
        self.user, self.pid = user, user["no"]
        self.who = f"p:{self.pid}"
        self.half, self.turn = self.pid % 2, self.pid // 2

    def send(self, payload: Dict[str, Any]) -> None:
        self.send_raw(dumps(payload))

    def send_raw(self, text: str) -> None:
        """Only queues; `release` lets it out when the state behind it is safe."""
        if self.ws.closed:
            return
        if self.bytes > MAX_BACKLOG_BYTES or self.late > 50:
            logger.warning("Session %s: backlog, closing", self.pid)
            self.drop()
            asyncio.ensure_future(self.ws.close(code=1013))
            return
        self.queue.append(text)
        self.bytes += len(text)
        self.pending.add(self)

    def drop(self) -> None:
        self.queue = []
        self.bytes = self.late = 0

    def flush(self, frames: Frames) -> bool:
        """One write for everything queued. Called right after a commit, so all of it is safe. False: the client is slow, try later."""
        t = self.transport
        if self.ws.closed or t is None or t.is_closing():
            self.drop()
        elif self.queue:
            if t.get_write_buffer_size() > HEAVY:
                return False
            t.write(frames.join(self.queue, self.pack))
            self.queue = []
            self.bytes = 0
        return True

    async def close(self) -> None:
        self.drop()
        self.pending.discard(self)
        if not self.ws.closed:
            await self.ws.close()


# ---------------------------------------------------------------------------
# Static files: gzip in memory, ETag revalidation
# ---------------------------------------------------------------------------

class StaticFiles:
    TYPES = {".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".html": "text/html",
             ".json": "application/json", ".svg": "image/svg+xml", ".wasm": "application/wasm"}
    TEXT = {".js", ".mjs", ".css", ".html", ".json", ".svg", ".txt", ".glsl"}
    # Everything else (.py, .db, .env, mayor_id.txt…) does not exist for the web
    ALLOWED = (TEXT - {".txt"}) | {".wasm", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".glb", ".gltf", ".bin", ".ktx2", ".hdr", ".mp3", ".ogg", ".m4a", ".wav", ".woff", ".woff2"}

    def __init__(self) -> None:
        self.cache: Dict[str, Tuple[str, bytes, Optional[bytes]]] = {}
        self.small: Dict[str, Tuple[str, bytes]] = {}     # files with a ready .zst beside them (tools/bundle.py)

    def _load(self, path: str) -> Tuple[str, bytes, Optional[bytes]]:
        st = os.stat(path)
        etag = f'"{st.st_mtime_ns:x}-{st.st_size:x}"'
        hit = self.cache.get(path)
        if hit and hit[0] == etag:
            return hit
        with open(path, "rb") as f:
            raw = f.read()
        packed = None
        if os.path.splitext(path)[1].lower() in self.TEXT and len(raw) > 512:
            packed = gzip.compress(raw, 6, mtime=0)
        hit = (etag, raw, packed)
        if len(raw) < 16_000_000:
            self.cache[path] = hit
        return hit

    def _zst(self, path: str, etag: str) -> Optional[bytes]:
        hit = self.small.get(path)
        if not hit or hit[0] != etag:
            try:
                with open(path + ".zst", "rb") as f:
                    hit = self.small[path] = (etag, f.read())
            except OSError:
                return None
        return hit[1]

    async def serve(self, request: web.Request, root: str, rel: str, cache: str = "no-cache") -> web.StreamResponse:
        root = os.path.realpath(root)
        if "\0" in rel or len(rel) > 300 or os.path.splitext(rel)[1].lower() not in self.ALLOWED:
            raise web.HTTPNotFound(text="Not found")
        path = os.path.realpath(os.path.join(root, rel))
        if not path.startswith(root + os.sep) or any(p.startswith(".") for p in rel.replace("\\", "/").split("/") if p) \
                or not os.path.isfile(path):
            raise web.HTTPNotFound(text="Not found")
        etag, raw, packed = await asyncio.to_thread(self._load, path)
        ext = os.path.splitext(path)[1].lower()
        headers = {"ETag": etag, "Cache-Control": cache, "Vary": "Accept-Encoding", "X-Content-Type-Options": "nosniff"}
        if etag in request.headers.get("If-None-Match", ""):
            return web.Response(status=304, headers=headers)
        body = raw
        accepts = request.headers.get("Accept-Encoding", "")
        small = await asyncio.to_thread(self._zst, path, etag) if "zstd" in accepts and root == os.path.realpath(clientfiles.BUILD_DIR) else None
        if small:
            headers["Content-Encoding"] = "zstd"
            body = small
        elif packed is not None and "gzip" in accepts:
            headers["Content-Encoding"] = "gzip"
            body = packed
        ctype = self.TYPES.get(ext) or mimetypes.guess_type(path)[0] or "application/octet-stream"
        if ext == ".html":
            headers["Content-Security-Policy"] = content_policy(raw.decode("utf-8", "replace"))
        return web.Response(body=body, headers=headers, content_type=ctype, charset="utf-8" if ext in self.TEXT else None)


def content_policy(html: str) -> str:
    """Scripts only from here and Telegram (three.js lies in frontend/vendor; the CDN is for the preview pages of dev/); the inline ones of the page itself are allowed by hash."""
    hashes = " ".join("'sha256-%s'" % base64.b64encode(hashlib.sha256(m.replace("\r\n", "\n").encode()).digest()).decode()
                      for m in re.findall(r"<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>", html, re.S))
    cdn = " https://cdn.jsdelivr.net" if DEV_MODE else ""
    return ("default-src 'self'; script-src 'self' https://telegram.org" + cdn + " 'wasm-unsafe-eval' " + hashes +
            "; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://t.me https://*.t.me https://*.telegram.org https://*.telesco.pe; font-src 'self' data:; "
            "media-src 'self' blob: data:; connect-src 'self' ws: wss: blob: data:" + cdn + "; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; "
            "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org")


# ---------------------------------------------------------------------------
# Town server
# ---------------------------------------------------------------------------

def _serialize_world(state: Dict[str, Any], offers: Dict[str, Any], players_raw: Dict[int, Any]) -> tuple[str, Dict[int, str], int]:
    """Stream world state + offers via StringIO to avoid duplicate giant string copies in RAM."""
    base = dumps(state)
    if offers:
        buf = io.StringIO()
        buf.write(base[:-1])
        buf.write(',"offers":{')
        first = True
        for i, o in offers.items():
            if not first:
                buf.write(",")
            first = False
            buf.write('"')
            buf.write(str(i))
            buf.write('":')
            buf.write(dumps(o))
        buf.write("}}")
        base = buf.getvalue()
        buf.close()
    players = {int(p): dumps(st) for p, st in players_raw.items()}
    return base, players, len(base) // 1024


class TownServer:
    def __init__(self) -> None:
        self.world_name = TOWN_WORLD
        self.city = get_city_config()
        self.city_id = self.city["id"]
        self.user_langs: Dict[int, str] = {}
        if TOWN_WORLD == "city":
            self.solid, self.world = load_city(WORLD_DIR)        # for physics and navigation / for the simulation
        else:
            self.solid = self.world = load_shared("world.json")
        self.residents = load_shared("residents.json")
        self.shared_economy = load_optional("economy.json")
        path = backup.default_db()
        self.db_lock = backup.Lock(path)
        copy = backup.ensure_good(path)
        if copy:
            logger.error("The town continues from the backup %s", copy)
        self._dev_mayor: Optional[int] = None
        self.db = TownDatabase(path, self.is_mayor_tg, Names.of_town(self.residents))
        auth.use_persistent_secret(self.db.session_secret())
        self.bot_username = os.environ.get("TELEGRAM_BOT_USERNAME", "").strip().lstrip("@")
        self.app_short_name = os.environ.get("TELEGRAM_APP_SHORT_NAME", "").strip()
        self.webhook_secret = os.environ.get("TELEGRAM_WEBHOOK_SECRET", "").strip()
        self.stars = StarsService(self)
        if DEV_MODE:
            self._dev_mayor = make_dev_identity("mayor")["telegram_id"]
        self.static = StaticFiles()
        self.world_files = WorldFiles(WORLD_DIR, frozen=TOWN_WORLD == "city")
        self.creation = Creation(self)
        self.sessions: Dict[int, Session] = {}        # active session per player, by town number
        self.creating: Dict[int, Session] = {}        # by Telegram id: no character yet
        self.passive: List[Session] = []              # same account opened elsewhere: waits, gets a toast
        self.leaving: Dict[int, float] = {}           # pid -> when the body goes home
        self.per_ip: Dict[str, int] = {}
        self.per_ip_new: Dict[str, int] = {}
        self._tidy_task: Optional[asyncio.Task] = None
        self.logins: Dict[str, Bucket] = {}
        self.complaints = Bucket(0.2, 20)
        self.speed = 1.0
        self.real_sync = os.environ.get("REAL_WORLD_SYNC", "1").strip().lower() not in ("0", "false", "no", "off")
        self.dev_clock_override = False
        self.live_weather = LiveWeatherService(self.city, enabled=self.real_sync)
        self._task: Optional[asyncio.Task] = None
        self._weather_task: Optional[asyncio.Task] = None
        self._save_task: Optional[asyncio.Task] = None
        self._backup_task: Optional[asyncio.Task] = None
        self._letters: Set[asyncio.Future] = set()
        self._release_at: Optional[asyncio.Handle] = None
        self.pending: Set[Session] = set()            # has something to send
        self._asked: Set[Session] = set()             # sent a request: gets the answer at once, everybody else with the tick
        self.frames = Frames()
        self._count_changed = False
        self._saved: Dict[int, Any] = {}              # pid -> fingerprint of what the database holds
        self._decided: Any = None
        self._touched: Set[int] = set()
        self._batches: List[Dict[str, Any]] = []      # operations of the ledger waiting for the commit
        self._no_commit = 0.0
        self.stats = {"ticks": 0, "overruns": 0, "max_ms": 0.0, "avg_ms": 0.0, "lag_ms": 0.0, "commits": 0, "commit_ms": 0.0}
        self.recent: Deque[float] = deque(maxlen=600)
        self._over_log = 0.0
        self.interest = Interest(AOI_R)
        self._changes: Tuple[List[Any], Set[str]] = ([], set())
        self._enters: Dict[str, str] = {}             # texts of the newcomers of this pass
        self._pass = 0
        self._looked = -1e9                           # when the bodies were looked at; not at all while nobody plays
        self._build_world()
        if getattr(self.sim, "campaign", None) is not None:
            self.sim.campaign.lang_of = self.lang_of_pid
        self.actions = Actions(self)
        self._away: List[Any] = []                    # left the game open and went off: their sessions end after this tick
        self.sim.bus.on("away", lambda who="", **_: self._away.append(who))

    def lang_of_pid(self, pid: Any) -> str:
        try:
            no = int(str(pid).removeprefix("p:"))
        except ValueError:
            return "ru"
        s = self.sessions.get(no)
        if s is not None:
            return s.lang
        tg = self.db.tg_of(no)
        return self.user_langs.get(tg, "ru") if tg is not None else "ru"

    def is_mayor_tg(self, tg: Any) -> bool:
        """The verified Telegram account decides, never a town number or a word from the client."""
        from sim import mayor
        return isinstance(tg, int) and (tg == getattr(mayor, "MAYOR_TG_ID", -1) and tg > 0 or self._dev_mayor is not None and tg == self._dev_mayor)

    # -- world -------------------------------------------------------------
    def _load_real_zone(self) -> Optional[Dict[str, Any]]:
        path = os.path.join(SHARED_DIR, "kharkiv_real_1to1.json")
        if not os.path.isfile(path):
            return None
        try:
            with open(path, encoding="utf-8") as f:
                meta = json.load(f).get("meta")
            if isinstance(meta, dict) and isinstance(meta.get("bounds"), list) and len(meta["bounds"]) >= 4:
                return meta
        except Exception as e:
            logger.warning("Could not read kharkiv_real_1to1.json meta: %s", e)
        return None

    def _build_world(self) -> None:
        saved = self.saved = self.db.load_world()
        t0 = time.perf_counter()
        self.real_zone = self._load_real_zone()
        if self.real_zone:
            self.solid["realZone"] = self.real_zone
            self.world["realZone"] = self.real_zone
        self.physics = Physics(self.solid)
        self.nav = Nav(walked(self.solid), self.physics)
        state = saved["sim"]
        try:
            self.sim = Sim(self.world, self.physics, self.nav, self.residents, state, WORLD_SEED)
        except Exception:
            if state is None:
                raise
            logger.exception("Saved world cannot be loaded; it is kept under 'sim_broken', a fresh town starts")
            self.db.set_state("sim_broken", state)
            self.sim = Sim(self.world, self.physics, self.nav, self.residents, None, WORLD_SEED)
            saved["loose"], state = state, None
        for name in SYSTEMS if saved["loose"] else ():          # what the players own survives a broken town
            part, module = saved["loose"].get(name), getattr(self.sim, name, None)
            if part and hasattr(module, "load_state"):
                try:
                    module.load_state(part)
                except Exception:
                    logger.exception("Saved part %s cannot be loaded", name)
        if not hasattr(self.sim, "careers"):                    # until sim.py creates it itself
            jobs = self.sim.careers = self.sim._make("careers", "Careers")
            if jobs is not None:
                jobs.load_state(((state or saved["loose"]) or {}).get("careers"))
                self.sim._systems.append(jobs)
        t1 = time.perf_counter()
        gc.collect()
        gc.disable()                                             # from now on only run_loop collects, in the pause after a tick (a collection in the middle of one took up to 117 ms)
        gc.freeze()                                              # the world lives as long as the process: the collector need not walk it again
        logger.info("World ready in %.1f s (%s; navigation %.1f s, cached %s; gc %.2f s, %d objects frozen)", time.perf_counter() - t0, "continued" if state else "new",
                    self.nav.build_time, self.nav.from_cache or self.nav.reused, time.perf_counter() - t1, gc.get_freeze_count())
        self.away_seconds = max(0.0, time.time() - saved["savedAt"]) if state else 0.0

    # -- outgoing ----------------------------------------------------------
    def send_to(self, pid: Any, msg: Dict[str, Any]) -> None:
        try:
            s = self.sessions.get(int(str(pid).removeprefix("p:")))
        except ValueError:
            return
        if s:
            s.send(msg)

    def broadcast(self, msg: Dict[str, Any], exclude: Optional[int] = None) -> None:
        if msg["type"] in ("player_updated", "family_update"):
            self.actions._texts.clear()
        if not self.sessions:
            return
        text = dumps(msg)
        for pid, s in self.sessions.items():
            if pid != exclude:
                s.send_raw(text)

    def flush_outbox(self) -> None:
        for scope, msg in self.sim.bus.drain():
            try:
                self._deliver(scope, msg)
            except Exception:
                self.sim.guard.failed("outbox", msg.get("type"))

    def _deliver(self, scope: Any, msg: Dict[str, Any]) -> None:
        if scope == "all":
            self.broadcast(msg)
        elif scope[0] == "player":
            self.send_to(scope[1], msg)
        elif scope[0] == "near":
            _, x, z, r = scope
            text, r2 = None, r * r
            for s in self.sessions.values():
                b = self.actions.body(s.pid)
                if b is not None and (b.x - x) ** 2 + (b.z - z) ** 2 <= r2:
                    text = text or dumps(msg)
                    s.send_raw(text)

    # -- commit first, then tell --------------------------------------------
    def release_soon(self, *sessions: Optional[Session]) -> None:
        """Somebody asked for something: save now and answer him now. What others have to hear of it goes out with the tick."""
        for s in sessions:
            if s is not None:
                self._asked.add(s)
                if s.pid:
                    self._touched.add(s.pid)
        if self._release_at is None:
            self._release_at = asyncio.get_running_loop().call_soon(self._release_due)

    def _release_due(self) -> None:
        self._release_at = None
        asked, self._asked = self._asked, set()
        if not self.release(self._touched, asked & self.pending):
            self._asked |= asked

    def release(self, pids: Any, sessions: Iterable[Session]) -> bool:
        """Writes changed money, things and decisions and only then lets the queued messages out. A failed write keeps them back."""
        try:
            if not self.commit(pids):
                return False                              # the autosave holds the file: the next tick tries again
        except Exception:
            now = time.monotonic()
            if now - self._no_commit > 5:
                self._no_commit = now
                logger.exception("Cannot write to the database, answers are held back")
            return False
        self._touched.clear()
        for s in sessions:
            try:
                if s.flush(self.frames):
                    self.pending.discard(s)
            except Exception:
                self.pending.discard(s)
                self.sim.guard.failed("send", s.who)
        self.frames.clear()
        return True

    def on_operation(self, batch: Dict[str, Any]) -> None:
        """economy.persist. The batch waits for the commit of this very moment, together with everything it changed; nobody hears of it before."""
        self._batches.append(batch)
        for who in batch["players"]:
            if who[2:].isdigit():
                self._touched.add(int(who[2:]))
                self.release_soon(self.sessions.get(int(who[2:])))
        self.release_soon()

    def tell_mayor(self, text: str) -> None:
        """A Telegram message about a new application; only when the real bot is configured."""
        from sim import mayor
        chat = getattr(mayor, "MAYOR_TG_ID", -1)
        if auth.BOT_TOKEN and chat > 0 and len(self._letters) < 20:
            t = asyncio.ensure_future(self._bot_message(chat, str(text)[:1000]))
            self._letters.add(t)
            t.add_done_callback(self._letters.discard)

    async def _bot_message(self, chat: int, text: str) -> None:
        try:
            async with ClientSession(timeout=ClientTimeout(total=10)) as http:
                async with http.post(f"https://api.telegram.org/bot{auth.BOT_TOKEN}/sendMessage", json={"chat_id": chat, "text": text}) as r:
                    if r.status != 200:
                        logger.warning("Telegram did not take the message: %s", r.status)
        except Exception as exc:                          # its text may contain the token
            logger.warning("Telegram is not reachable: %s", type(exc).__name__)

    def commit(self, pids: Any) -> bool:
        dirty = {}
        for pid in set(pids) | self._touched if self._batches else pids:
            fp = self.actions.fingerprint(pid)
            if fp != self._saved.get(pid):
                dirty[pid] = fp
        decided = self.actions.decisions()
        if not dirty and decided == self._decided and not self._batches:
            return True
        if self._save_task is not None and not self._save_task.done():
            return False
        t0 = time.perf_counter()
        parts: Dict[str, Any] = {}
        for name in PLAYER_PARTS:
            m = getattr(self.sim, name, None)
            if m is not None:
                parts[name] = m.to_state().get("players", {})
        rows = {}
        for pid in dirty:
            st = self.actions.player_state(pid)
            if st is not None:
                st["sys"] = {name: p[str(pid)] for name, p in parts.items() if str(pid) in p}
                rows[pid] = dumps(st)
        live = {}
        for name in LIVE_PARTS:
            m = getattr(self.sim, name, None)
            if name == "quests" and m is not None:
                live[name] = self.quests_light()
            elif m is not None and hasattr(m, "to_state"):
                live[name] = m.to_state()
        self.db.commit_live(rows, dumps(live), self._batches)
        self._batches = []
        self._saved.update(dirty)
        self._decided = decided
        ms = (time.perf_counter() - t0) * 1000
        self.stats["commits"] += 1
        self.stats["commit_ms"] += (ms - self.stats["commit_ms"]) * 0.05
        self.stats["commit_max"] = max(self.stats.get("commit_max", 0.0), ms)
        if ms > 50:
            logger.warning("Slow commit: %.0f ms (%d characters)", ms, len(rows))
        return True

    # -- snapshots ---------------------------------------------------------
    def send_snapshots(self, half: int) -> None:
        """Five times a second to everybody: one half of the clients in the even ticks, the other in the odd ones. The full look
        around is done once a second per client, at different moments for different clients."""
        if half == 0:
            self.interest.set_load(len(self.sessions), self.stats["avg_ms"])
            self.look_at_bodies()
            self._pass += 1
        head = '{"type":"snap","t":%d,"e":[' % int(time.monotonic() * 1000)
        for s in self.sessions.values():
            body = self.actions.body(s.pid)
            if s.half != half or body is None:
                continue
            try:
                self._snapshot(s, body, head)
            except Exception:
                self.sim.guard.failed("snapshot", s.who)

    def look_at_bodies(self) -> None:
        self._changes = self.interest.refresh(self.actions.rows())
        self._enters.clear()
        self._looked = time.monotonic()

    def enter_text(self, eid: str) -> str:
        text = self._enters.get(eid)
        if text is None:
            text = self._enters[eid] = '{"type":"enter","entity":%s}' % self.actions.full_text(eid)
        return text

    def _snapshot(self, s: Session, body: Any, head: str) -> None:
        (appeared, vanished), view, hub = self._changes, s.view, self.interest

        def enter(eid: str) -> None:
            s.send_raw(self.enter_text(eid))

        def leave(eid: str) -> None:
            s.send_raw('{"type":"leave","id":"%s"}' % eid)

        for eid in vanished & view.known.keys() if vanished else ():
            del view.known[eid]
            leave(eid)
        s.late = s.late + 1 if len(s.queue) > MAX_BACKLOG else 0      # a burst is no reason to throw anybody out
        slow = len(s.queue) > 25                 # a slow connection gets fewer snapshots, not older ones
        if (self._pass + s.turn) % 5 == 0 and not slow:
            out = hub.look(view, s.who, body.x, body.z, enter, leave, self._pass // 5)
        else:
            if appeared:
                hub.meet(view, s.who, body.x, body.z, appeared, enter)
            if slow:
                return
            if hub.near_skip > 1 and (self._pass + s.turn) % hub.near_skip != 0:
                return
            out = hub.news(view)
        if out:
            s.send_raw(head + ",".join(out) + "]}")

    # -- loop --------------------------------------------------------------
    async def run_loop(self) -> None:
        loop = asyncio.get_running_loop()
        next_at, last, n = loop.time() + TICK, loop.time(), 0
        saved_at = last
        while True:
            await asyncio.sleep(max(0.0, next_at - loop.time()))
            now = loop.time()
            self.stats["lag_ms"] = round(max(0.0, now - next_at) * 1000, 1)
            dt, last = min(0.5, now - last), now
            next_at = max(next_at + TICK, now + TICK * 0.3)
            t0 = time.perf_counter()
            n += 1
            try:
                self.step(dt, n)
            except Exception:
                logger.exception("Tick failed")
            spent = (time.perf_counter() - t0) * 1000
            self.recent.append(spent)
            st = self.stats
            st["ticks"] += 1
            st["avg_ms"] += (spent - st["avg_ms"]) * 0.02
            st["max_ms"] = max(st["max_ms"], spent)
            if spent > TICK_BUDGET * 1000:
                st["overruns"] += 1
                if now - self._over_log > 10:
                    self._over_log = now
                    logger.warning("Slow tick: %.1f ms (avg %.1f, overruns %d of %d) %s", spent, st["avg_ms"],
                                   st["overruns"], st["ticks"], self.last_parts)
            nav = self.sim.nav
            while getattr(nav, "busy", False) and next_at - loop.time() > 0.012:      # ways for a crowd: in the time that is left before the next tick
                self.sim.guard.run("nav", nav.tick, 0.004)
                await asyncio.sleep(0)
            if now - saved_at >= SAVE_EVERY and (self._save_task is None or self._save_task.done()):
                saved_at = now
                self._save_task = asyncio.create_task(self.save())
            if n % 10 == 5:                                      # right after a tick: the young every second, the middle ones every ten, all every ten minutes
                t1 = time.perf_counter()
                gc.collect(2 if n % 6000 == 3005 else 1 if n % 300 == 5 else 0)
                self.stats["gc_ms"] = round(max(self.stats.get("gc_ms", 0.0) * 0.99, (time.perf_counter() - t1) * 1000), 1)
            if n % 600 == 300 and (self._backup_task is None or self._backup_task.done()):
                self._backup_task = asyncio.create_task(self.backups())
                if self._tidy_task is None or self._tidy_task.done():
                    self._tidy_task = asyncio.create_task(self.tidy())

    last_parts: Dict[str, float] = {}

    def step(self, dt: float, n: int) -> None:
        a = time.perf_counter()
        run = self.sim.guard.run                       # nobody's error may keep the others from their turn
        run("sim", self.sim.tick, dt * self.speed)
        b = time.perf_counter()
        run("actions", self.actions.tick, dt)
        run("leave", self._leave_due)
        c = time.perf_counter()
        run("outbox", self.flush_outbox)
        if self.sessions:
            run("snapshots", self.send_snapshots, n % 2)
        if n % 100 == 0:
            run("clock_msg", lambda: self.broadcast(self.actions.clock_msg()))
        if self._count_changed and n % 10 == 0:          # a crowd that comes in is counted once a second, not once a head
            self._count_changed = False
            run("count", lambda: self.broadcast({"type": "online_count", "online": self.online()}))
        # everybody has his tick, the one of his snapshot: all that happened since then goes out with it in one write
        run("release", self.release, self.sim.players, [s for s in self.pending if s.half in (n % 2, -1) or not s.active])
        d = time.perf_counter()
        self.last_parts = {"sim": round((b - a) * 1000, 1), "actions": round((c - b) * 1000, 1), "net": round((d - c) * 1000, 1)}

    # -- persistence -------------------------------------------------------
    def quests_light(self) -> Dict[str, Any]:
        """Errands without the texts of the offers: what is taken, done and paid, and which offers are still open."""
        q = self.sim.quests
        return {"seq": q.seq, "active": q.active, "stats": q.stats, "cool": q.cool, "open": list(q.offers)}

    async def save(self) -> None:
        """Serialised on the loop (consistent snapshot, a few ms), written and synced to the disk by a thread."""
        t0 = time.perf_counter()
        try:
            rev = self.db.next_rev()
            q, offers = self.sim.quests, {}
            if q is not None:
                offers = dict(q.offers)
                q.to_state = lambda: {}                          # its offers are most of the world by size: written below in slices
            try:
                state = self.sim.to_state()
            finally:
                if q is not None:
                    del q.to_state
            if q is not None:
                state["quests"] = self.quests_light()
            if "careers" in LIVE_PARTS and self.sim.careers is not None:
                state.setdefault("careers", self.sim.careers.to_state())
            players_raw = self.actions.players_state()
        except Exception:
            logger.exception("World state cannot be serialised; previous save is kept")
            return
        try:
            blob, players, kb = await asyncio.to_thread(_serialize_world, state, offers, players_raw)
        except MemoryError:
            logger.warning("Autosave skipped due to MemoryError; previous save kept")
            gc.collect()
            return
        except Exception:
            logger.exception("World state cannot be serialised; previous save is kept")
            return
        finally:
            state = None  # type: ignore[assignment]
            offers = {}
            players_raw = {}
        ms = (time.perf_counter() - t0) * 1000
        self.stats["save_ms"], self.stats["save_kb"] = ms, kb
        if ms > 40:
            logger.warning("Serialising the world took %.0f ms (%d KB)", ms, kb)
        try:
            await asyncio.to_thread(self.db.save_world, rev, blob, players)
        except MemoryError:
            logger.warning("Autosave DB write skipped due to MemoryError; previous save kept")
            gc.collect()
        except Exception:
            logger.exception("Autosave failed")

    async def backups(self) -> None:
        try:
            for kind in await asyncio.to_thread(backup.due, self.db.db_path):
                await asyncio.to_thread(backup.make, self.db.db_path, kind)
        except Exception:
            logger.exception("Backup failed")

    async def tidy(self) -> None:
        """Once a day: old chat, read letters and finished operations, a small portion at a time in a worker thread, so that no tick waits."""
        try:
            if time.time() - float(self.db.get_state("tidied", 0) or 0) < TIDY_EVERY:
                return
            gone = {}
            for table in TIDY:
                at: Optional[int] = 0
                while at is not None:
                    at, n = await asyncio.to_thread(self.db.tidy, table, at)
                    gone[table] = gone.get(table, 0) + n
                    await asyncio.sleep(TIDY_PAUSE)
            self.db.set_state("tidied", time.time())
            logger.info("Old rows removed: %s", gone)
        except Exception:
            logger.exception("Cleaning of the database failed")

    async def start(self, app: web.Application) -> None:
        self.actions.restore(self.saved["players"], self.away_seconds, MAX_AWAY_HOURS)
        self.saved = {}
        self.sim.bus.drain()
        await asyncio.to_thread(self.static._load, os.path.realpath(os.path.join(SHARED_DIR, "world.json")))
        await asyncio.to_thread(self.world_files.load)
        self._saved = {pid: self.actions.fingerprint(pid) for pid in self.sim.players}
        self._decided = self.actions.decisions()
        eco = self.sim.economy
        if hasattr(eco, "persist"):
            eco.persist, eco.lookup = self.on_operation, self.db.done_op
            eco.city.notify = self.tell_mayor
        await self.save()
        self._backup_task = asyncio.create_task(self.backups())
        self._task = asyncio.create_task(self.run_loop())
        if self.real_sync:
            self._weather_task = asyncio.create_task(self._run_live_weather())

    async def _run_live_weather(self) -> None:
        def _on_weather(snap: Dict[str, Any]) -> None:
            if self.sim.weather.apply_live({**snap, "season": city_now(self.city["timeZone"])["realSeason"]}):
                self.broadcast(self.actions.weather_msg())
            self.broadcast(self.actions.clock_msg())
        await self.live_weather.run(_on_weather)

    async def shutdown(self, app: web.Application) -> None:
        for s in list(self.sessions.values()) + list(self.creating.values()) + list(self.passive):
            asyncio.ensure_future(s.ws.close(code=1012, message=b"restart"))
        await asyncio.sleep(0)

    async def stop(self, app: web.Application) -> None:
        if self._weather_task:
            self._weather_task.cancel()
            await asyncio.gather(self._weather_task, return_exceptions=True)
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)
        if self._tidy_task is not None:
            self._tidy_task.cancel()                       # every portion is complete in itself
        for t in (self._save_task, self._backup_task):
            if t and not t.done():
                await asyncio.gather(t, return_exceptions=True)
        for pid in list(self.leaving):
            self.leaving[pid] = 0.0
        self._leave_due()
        await self.save()
        self.db.close()
        self.db_lock.close()
        logger.info("World saved, bye")

    # -- REST ---------------------------------------------------------------
    async def handle_health(self, request: web.Request) -> web.Response:
        out = {"status": "ok", "playersOnline": len(self.sessions), "devMode": DEV_MODE, "world": self.world_name, "worldHash": self.world_files.rev,
               "cityId": self.city_id, "city": self.city}
        if DEV_MODE:
            t = sorted(self.recent) or [0.0]
            out.update(pid=os.getpid(), orjson=fastjson.HAS_ORJSON, uvloop=UVLOOP_ACTIVE, interest=self.interest.status(),
                       weather=self.actions.weather_msg(), clock=self.actions.clock_msg(), parts=self.last_parts, errors=dict(self.sim.guard.errors),
                       tick={**{k: round(v, 2) for k, v in self.stats.items()}, "p50": round(t[len(t) // 2], 1), "p95": round(t[int(len(t) * 0.95)], 1)})
        return web.json_response(out)

    async def handle_layout(self, request: web.Request) -> web.StreamResponse:
        return await self.static.serve(request, SHARED_DIR, "world.json")

    @staticmethod
    def client_ip(request: web.Request) -> str:
        """Behind nginx on the same machine the real address is in X-Real-IP; from anywhere else that header is not believed."""
        ip = request.remote or "?"
        return (request.headers.get("X-Real-IP") or ip)[:64] if ip in ("127.0.0.1", "::1") else ip

    @staticmethod
    def check_origin(request: web.Request) -> None:
        """Another site may not use the player's browser to talk to the game."""
        origin = request.headers.get("Origin")
        if origin and origin.rstrip("/") not in ALLOWED_ORIGINS and urlsplit(origin).netloc.lower() != request.host.lower():
            raise web.HTTPForbidden(text='{"error":"Forbidden"}', content_type="application/json")

    async def handle_auth_session(self, request: web.Request) -> web.Response:
        self.check_origin(request)
        ip = self.client_ip(request)
        if len(self.logins) > 5000:
            self.logins.clear()
        if not self.logins.setdefault(ip, Bucket(LOGINS_PER_MIN / 60, LOGINS_PER_MIN)).take():
            return web.json_response({"error": t_sys("rate_limit", "ru")}, status=429)
        try:
            body = await request.json()
        except Exception:
            body = None
        if not isinstance(body, dict):
            return web.json_response({"error": "Invalid JSON"}, status=400)
        has_lang = isinstance(body.get("lang"), str) and bool(body.get("lang").strip())
        lang = normalize_lang(body.get("lang"), default="ru") if has_lang else "ru"
        identity: Optional[Dict[str, Any]] = None
        init = body.get("initData")
        if init:
            try:
                identity = verify_telegram_init_data(init)
                if not auth.count_init_data(init):
                    raise ValueError("initData used too often")
            except ValueError as exc:
                logger.warning("Login refused: %s", exc)
                identity = None
        if identity is None:
            if not DEV_MODE:
                return web.json_response({"error": t_sys("telegram_only", lang)}, status=401)
            identity = make_dev_identity(str(body.get("devKey") or "") or None)
        tg = identity["telegram_id"]
        if has_lang:
            self.user_langs[tg] = lang
        a = self.db.login(tg, identity["username"], identity["first_name"], identity["photo_url"])
        if a["banned"] > time.time():
            return web.json_response({"error": t_sys("banned", lang)}, status=403)
        start_raw = str(identity.get("start_param") or (body.get("startParam") if isinstance(body.get("startParam"), str) else "")).strip()
        ref_m = re.fullmatch(r"inv_(\d{1,9})", start_raw)
        if ref_m and not a["created"]:
            self.db.record_referral(tg, int(ref_m[1]))
        user = self.db.get_user(a["no"]) if a["created"] else {"id": None, "no": None, "nickname": a["nickname"], "avatar": a["look"], "level": 1, "xp": 0, "family": None}
        user["mayor"] = a["mayor"]
        return web.json_response({"token": self.db.new_token(tg, SESSION_TTL), "user": user, "creating": not a["created"],
                                  "weather": self.actions.weather_msg(), "devMode": identity["is_dev"],
                                  "cityId": self.city_id, "city": self.city, "lang": lang})

    def _auth_request(self, request: web.Request) -> int:
        header = request.headers.get("Authorization", "")
        tg = self.db.check_token(header[7:].strip() if header.startswith("Bearer ") else "")
        no = self.db.no_of(tg) if tg is not None else None
        if no is None:
            raise web.HTTPUnauthorized(text='{"error":"Unauthorized"}', content_type="application/json")
        s = self.sessions.get(no)
        if s is not None and not s.flood.take(3):
            raise web.HTTPTooManyRequests(text='{"error":"Too many requests"}', content_type="application/json")
        return no

    @staticmethod
    def _no_arg(request: web.Request) -> int:
        """«27», «p:27» and «ID 27» are the same player."""
        m = re.fullmatch(r"(?:p:|id ?)?(\d{1,9})", request.match_info["no"].strip().lower())
        if m is None:
            raise web.HTTPBadRequest(text='{"error":"Bad town ID"}', content_type="application/json")
        return int(m[1])

    async def handle_profile(self, request: web.Request) -> web.Response:
        self._auth_request(request)
        lang = normalize_lang(request.query.get("lang"), default="ru")
        user = self.db.get_user(self._no_arg(request))
        if not user:
            return web.json_response({"error": t_sys("player_not_found", lang)}, status=404)
        return web.json_response(self.actions.profile(user))

    async def handle_dm_list(self, request: web.Request) -> web.Response:
        convs = self.db.get_dm_conversations(self._auth_request(request))
        for c in convs:
            c["peer"]["online"] = c["peer"]["no"] in self.sessions
        return web.json_response({"conversations": convs})

    async def handle_dm_history(self, request: web.Request) -> web.Response:
        no = self._auth_request(request)
        return web.json_response({"messages": self.db.get_dm_history(no, self._no_arg(request), limit=60)})

    async def handle_weather_get(self, request: web.Request) -> web.Response:
        return web.json_response(self.actions.weather_msg())

    async def handle_stars_catalog(self, request: web.Request) -> web.Response:
        no = self._auth_request(request)
        lang = normalize_lang(request.query.get("lang"), default="uk")
        return web.json_response(self.stars.catalog_for(no, lang))

    async def handle_stars_invoice(self, request: web.Request) -> web.Response:
        self.check_origin(request)
        no = self._auth_request(request)
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "Invalid JSON"}, status=400)
        if not isinstance(body, dict):
            return web.json_response({"error": "Invalid JSON"}, status=400)
        lang = normalize_lang(body.get("lang"), default="uk")
        status, payload = await self.stars.create_invoice(no, body.get("sku"), lang)
        return web.json_response(payload, status=status)

    async def handle_stars_dev_complete(self, request: web.Request) -> web.Response:
        if not DEV_MODE:
            return web.json_response({"error": "Forbidden"}, status=403)
        self.check_origin(request)
        no = self._auth_request(request)
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "Invalid JSON"}, status=400)
        order_id = str(body.get("orderId") or "") if isinstance(body, dict) else ""
        order = self.db.get_stars_order(order_id) if order_id else None
        if not order or int(order["player_no"]) != no:
            return web.json_response({"error": "Order not found"}, status=404)
        fulfilled, _ = self.stars.fulfill_order(order_id, f"dev_{order_id}")
        return web.json_response({"ok": True, "fulfilled": fulfilled, "orderId": order_id})

    # -- WebSocket ------------------------------------------------------------
    async def handle_ws(self, request: web.Request) -> web.StreamResponse:
        self.check_origin(request)
        tg = self.db.check_token(request.query.get("token", ""), extend=SESSION_TTL)
        account = self.db.account(tg) if tg is not None else None
        if account is None or account["banned"] > time.time():
            return web.Response(status=401, text="Unauthorized")
        ip = self.client_ip(request)
        seats, most = (self.per_ip, MAX_PER_IP) if account["created"] else (self.per_ip_new, MAX_PER_IP_NEW)
        if seats.get(ip, 0) >= most or sum(self.per_ip.values()) + sum(self.per_ip_new.values()) >= MAX_CONNECTIONS:
            return web.Response(status=503, text="Too many connections")
        # Compression pays off for a few dozen players; for hundreds it would eat the processor
        ws = web.WebSocketResponse(heartbeat=20.0, max_msg_size=MAX_MSG, compress=len(self.sessions) < 100)
        await ws.prepare(request)
        s = Session(tg, ws, ip, request.transport, self.pending)
        q_lang = request.query.get("lang")
        if q_lang:
            s.lang = normalize_lang(q_lang, default="ru")
            self.user_langs[tg] = s.lang
        else:
            s.lang = self.user_langs.get(tg, "ru")
        self.seat(s, seats)
        try:
            if account["created"]:
                self.come_in(s)
            else:
                self.park(self.creating.get(tg))
                self.creating[tg] = s
                s.active = True
                s.send(self.creation.state(tg, lang=s.lang))
                self.release_soon(s)
            async for msg in ws:
                if msg.type == WSMsgType.TEXT:
                    if s.flood.take():
                        self.on_text(s, msg.data)
                    else:
                        s.dropped += 1
                        if s.dropped > 500:
                            logger.warning("Session %s: flood, closing", s.pid)
                            await ws.close(code=1008)
                            break
                elif msg.type == WSMsgType.ERROR:
                    logger.warning("WS error for %s: %s", s.pid, ws.exception())
                    break
        finally:
            self.seat(s, None)
            self.deactivate(s)
            self.release_soon()
            await s.close()
        return ws

    @staticmethod
    def seat(s: Session, seats: Optional[Dict[str, int]]) -> None:
        """Counts the socket of an address among the new ones or among the players; None = it is gone."""
        old, s.seats = s.seats, seats
        if old is not None:
            old[s.ip] -= 1
            if not old[s.ip]:
                del old[s.ip]
        if seats is not None:
            seats[s.ip] = seats.get(s.ip, 0) + 1

    def on_text(self, s: Session, raw: str) -> None:
        d = parse_message(raw)
        if d is None:
            return
        queued = len(s.queue)
        try:
            if d["type"] == "ping":
                t = d.get("t", 0)
                s.send({"type": "pong", "t": t if isinstance(t, (int, float)) and not isinstance(t, bool) else 0})
            elif not s.active:
                pass
            elif d["type"] == "lang":
                new_lang = normalize_lang(d.get("lang"), default=s.lang)
                s.lang = new_lang
                self.user_langs[s.tg] = new_lang
                s.send({"type": "lang", "lang": new_lang})
                if s.pid:
                    s.send(self.actions.campaign.payload(s.pid, lang=new_lang))
                elif self.creating.get(s.tg) is s:
                    s.send(self.creation.state(s.tg, lang=new_lang))
            elif s.pid:
                self.actions.handle(s, d)
                self.flush_outbox()
            elif d["type"] == "create" and self.creation.handle(s, d):
                del self.creating[s.tg]
                if s.seats is not None:
                    self.seat(s, self.per_ip)
                self.come_in(s, first=True)
        except Exception:
            self.complain("Action failed: %r %r", str(d["type"])[:20], str(d.get("cmd", ""))[:20])
        if d["type"] != "move" or len(s.queue) > queued:  # a step is answered at once only when it was refused; what waited already goes with the tick
            self.release_soon(s)

    def complain(self, text: str, *args: Any) -> None:
        """An exception a client can cause goes to the log without what he wrote, and not more often than the disk can bear."""
        if self.complaints.take():
            logger.exception(text, *args)

    def park(self, old: Optional[Session]) -> None:
        """The other window is parked, not closed: closing would make both clients reconnect and evict each other forever."""
        if old is None:
            return
        old.active = False
        self.passive.append(old)
        msg_rep = t_sys("replaced", old.lang)
        old.send({"type": "replaced", "text": msg_rep})
        old.send({"type": "toast", "text": msg_rep, "kind": "warn"})
        mine = [p for p in self.passive if p.tg == old.tg and not p.ws.closed]
        if len(mine) > MAX_PARKED:
            asyncio.ensure_future(mine[0].ws.close(code=1008, message=b"too many windows"))

    def come_in(self, s: Session, first: bool = False) -> None:
        s.enter(self.db.get_user(self.db.no_of(s.tg)))
        old = self.sessions.get(s.pid)
        self.park(old)
        self.activate(s, resumed=old is not None, first=first)

    def activate(self, s: Session, resumed: bool, first: bool = False) -> None:
        resumed = self.leaving.pop(s.pid, None) is not None or resumed
        self.sessions[s.pid] = s
        s.active = True
        s.view = View()
        before = len(s.queue)
        welcome = self.actions.join(s, resumed)
        scene = self.actions.arrival(s.pid, s.user["nickname"], lang=s.lang) if first else None
        if scene:
            welcome["self"].update(pos=scene["pos"], rot=scene["rot"], anim=self.actions.body(s.pid).anim)
            welcome["campaign"] = self.actions.campaign.payload(s.pid, lang=s.lang)
        welcome["firstEntry"] = first
        self.flush_outbox()
        held = s.queue[before:]               # caused by the login itself; the client must see the welcome first
        del s.queue[before:]
        s.bytes = sum(map(len, s.queue))
        b = self.actions.body(s.pid)
        if time.monotonic() - self._looked > 1:
            self.look_at_bodies()
        seen = self.interest.introduce(s.view, s.who, b.x, b.z)
        s.send_raw(dumps(welcome)[:-1] + ',"entities":[' + ",".join(self.actions.full_text(i) for i in seen) + "]}")
        for text in held:
            s.send_raw(text)
        if scene:
            s.send(scene)
        self.actions.after_welcome(s)
        self._count_changed = True
        self.release_soon(s)
        logger.info("Player connected: %s (ID %s)%s", s.user["nickname"], s.pid, " resumed" if resumed else " first entry" if first else "")

    def kick(self, pid: int, text: str) -> None:
        for s in [self.sessions.get(pid)] + [p for p in self.passive if p.pid == pid]:
            if s is not None:
                s.send({"type": "toast", "text": text, "kind": "warn"})
                self.release_soon(s)
                asyncio.get_running_loop().call_later(0.5, lambda w=s.ws: asyncio.ensure_future(w.close(code=1008)))

    def go_away(self, who: Any) -> None:
        """Nobody has touched the game for a quarter of an hour: the session ends kindly, the person goes home to sleep.
        The client does not reconnect by itself after `away`, only when somebody clicks."""
        pid = self.actions.number(who)
        s = self.sessions.pop(pid, None)
        if s is None:
            return
        self.actions.disconnected(pid)
        self.actions.leave(pid)
        windows = [s] + [p for p in self.passive if p.pid == pid]
        self.passive = [p for p in self.passive if p.pid != pid]          # closing: none of them may take over when he comes back at once
        for w in windows:
            w.active = False
            w.send({"type": "away", "text": t_sys("away", w.lang)})
            asyncio.get_running_loop().call_later(1.0, lambda ws=w.ws: asyncio.ensure_future(ws.close(code=4000)))
        self.release_soon(*windows)
        self._count_changed = True
        logger.info("Player is away: %s (ID %s)", s.user["nickname"], pid)

    def deactivate(self, s: Session) -> None:
        if s in self.passive:
            self.passive.remove(s)
        if self.creating.get(s.tg) is s:
            del self.creating[s.tg]
            heir = next((p for p in reversed(self.passive) if p.tg == s.tg and not p.ws.closed), None)
            if heir is not None:
                self.passive.remove(heir)
                heir.active = True
                self.creating[s.tg] = heir
                heir.send(self.creation.state(s.tg, lang=heir.lang))
            return
        if self.sessions.get(s.pid) is not s:
            return
        s.active = False
        del self.sessions[s.pid]
        heir = next((p for p in reversed(self.passive) if p.tg == s.tg and not p.ws.closed), None)
        if heir is not None:
            self.passive.remove(heir)
            heir.enter(self.db.get_user(s.pid))
            self.activate(heir, resumed=True)
            return
        self.actions.disconnected(s.pid)
        self.leaving[s.pid] = time.monotonic() + DISCONNECT_GRACE
        if DISCONNECT_GRACE <= 0:
            self._leave_due()
        self._count_changed = True
        logger.info("Player disconnected: %s (ID %s)", s.user["nickname"], s.pid)

    def _leave_due(self) -> None:
        while self._away:
            self.go_away(self._away.pop())
        now = time.monotonic()
        for pid in [p for p, t in self.leaving.items() if t <= now]:
            del self.leaving[pid]
            self.actions.leave(pid)

    def online(self) -> Dict[str, Any]:
        return {"total": len(self.sessions)}


def from_this_computer(request: web.Request) -> bool:
    """In DEV_MODE everybody is let in, even as the governor: a tunnel or nginx in front of it would open the town to the whole internet."""
    if any(h in request.headers for h in ("X-Real-IP", "X-Forwarded-For", "X-Forwarded-Host", "Forwarded", "CF-Connecting-IP")):
        return False
    try:
        return (urlsplit("//" + request.host).hostname or "") in auth.LOCAL_HOSTS
    except ValueError:
        return False


@web.middleware
async def security_headers(request: web.Request, handler: Any) -> web.StreamResponse:
    try:
        if DEV_MODE and not from_this_computer(request):
            raise web.HTTPForbidden(text='{"error":"DEV_MODE works on this computer only"}', content_type="application/json")
        resp = await handler(request)
    except web.HTTPException as e:
        e.headers.setdefault("X-Content-Type-Options", "nosniff")
        e.headers.setdefault("Referrer-Policy", "no-referrer")
        raise
    except Exception:
        logger.exception("Request failed: %s", request.path[:200])
        resp = web.json_response({"error": "Внутренняя ошибка"}, status=500)
    if not resp.prepared:
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("Referrer-Policy", "no-referrer")
        resp.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()")
        if request.path.startswith("/api/"):
            resp.headers.setdefault("Cache-Control", "no-store")
            if isinstance(resp, web.Response) and resp.body and len(resp.body) > 1024 and "Content-Encoding" not in resp.headers:
                resp.enable_compression()
    return resp


def create_app() -> web.Application:
    town = TownServer()
    app = web.Application(middlewares=[security_headers], client_max_size=32 * 1024)
    app["town"] = town
    app.on_startup.append(town.start)
    app.on_shutdown.append(town.shutdown)
    app.on_cleanup.append(town.stop)

    def files(prefix: str, root: str, cache: str = "no-cache") -> None:
        async def handler(request: web.Request) -> web.StreamResponse:
            if root == SHARED_DIR and os.path.basename(request.match_info["path"]).lower() in SERVER_ONLY:
                raise web.HTTPNotFound(text="Not found")
            return await town.static.serve(request, root, request.match_info["path"], cache)
        app.router.add_get(prefix + "{path:.+}", handler)

    serve_fe = FRONTEND_DIST_DIR if os.path.isfile(os.path.join(FRONTEND_DIST_DIR, "index.html")) else FRONTEND_DIR

    def single(route: str, name: str, root: Optional[str] = None) -> None:
        async def handler(request: web.Request) -> web.StreamResponse:
            return await town.static.serve(request, root or serve_fe, name)
        app.router.add_get(route, handler)

    r = app.router
    # Vite production build (frontend/dist) takes priority when present; otherwise optional Python clientfiles.Bundle fallback.
    use_vite = serve_fe == FRONTEND_DIST_DIR
    use_bundle = (not use_vite) and os.environ.get("BUNDLE", "0" if DEV_MODE else "1").strip() != "0"
    joined = clientfiles.Bundle()

    async def page(request: web.Request) -> web.StreamResponse:
        if use_vite:
            return await town.static.serve(request, FRONTEND_DIST_DIR, "index.html")
        name = await asyncio.to_thread(joined.page) if use_bundle else None
        return await town.static.serve(request, clientfiles.BUILD_DIR if name else FRONTEND_DIR, name or "index.html")

    async def built(request: web.Request) -> web.StreamResponse:
        name = request.match_info["path"]
        if not use_bundle or not name.endswith(".js"):
            raise web.HTTPNotFound(text="Not found")
        return await town.static.serve(request, clientfiles.BUILD_DIR, name, "public, max-age=31536000, immutable")     # the name holds the hash of the content
    r.add_get("/", page)
    r.add_get("/index.html", page)
    r.add_get("/build/{path:.+}", built)
    single("/style.css", "style.css", FRONTEND_DIR)
    r.add_get("/ws", town.handle_ws)
    r.add_get("/api/health", town.handle_health)
    r.add_get("/api/world-layout", town.handle_layout)
    r.add_post("/api/auth/session", town.handle_auth_session)
    r.add_get("/api/profile/{no}", town.handle_profile)
    r.add_get("/api/dm", town.handle_dm_list)
    r.add_get("/api/dm/{no}", town.handle_dm_history)
    r.add_get("/api/weather", town.handle_weather_get)
    r.add_get("/api/stars/catalog", town.handle_stars_catalog)
    r.add_post("/api/stars/invoice", town.handle_stars_invoice)
    r.add_post("/api/stars/dev-complete", town.handle_stars_dev_complete)
    r.add_post("/api/telegram/webhook", town.stars.handle_webhook)
    # `no-cache` = revalidate by ETag: modules have no hashed names, a stale one would break the client after an update
    r.add_get("/world/{path:.+}", town.world_files.handle)
    if os.path.isdir(os.path.join(FRONTEND_DIST_DIR, "bundle")):
        files("/bundle/", os.path.join(FRONTEND_DIST_DIR, "bundle"), "public, max-age=31536000, immutable")
    files("/js/", os.path.join(FRONTEND_DIR, "js"))
    files("/vendor/", os.path.join(FRONTEND_DIR, "vendor"), "public, max-age=31536000, immutable")     # the version is in the name of the folder
    files("/shared/", SHARED_DIR)
    files("/assets/", ASSETS_DIR, "public, max-age=3600")
    if DEV_MODE:
        files("/dev/", DEV_DIR)
        single("/studio", "studio.html")
        single("/studio.html", "studio.html")
    return app


def full_speed() -> None:
    """Windows runs a program without a window in its economy mode, five times slower here: one tick then took 60 ms instead of 12. Only this process opts out."""
    if os.name != "nt":
        return
    import ctypes
    k = ctypes.windll.kernel32
    k.GetCurrentProcess.restype = ctypes.c_void_p
    state = (ctypes.c_ulong * 3)(1, 1, 0)                      # PROCESS_POWER_THROTTLING_STATE: version 1, execution speed, off
    if not k.SetProcessInformation(ctypes.c_void_p(k.GetCurrentProcess()), 4, ctypes.byref(state), ctypes.sizeof(state)):
        logger.warning("Economy mode stays on, the server may be slow")


if __name__ == "__main__":
    full_speed()
    if sys.platform != "win32" and os.environ.get("USE_UVLOOP", "1").strip().lower() not in ("0", "false", "no", "off"):
        try:
            import uvloop  # type: ignore[import-not-found]
            uvloop.install()
            UVLOOP_ACTIVE = True
        except ImportError:
            pass
    host = os.environ.get("HOST", "").strip() or "127.0.0.1"      # nginx on the same machine is the way in; another address only on purpose
    auth.check_environment(host)
    port = int(os.environ.get("PORT", "8080"))
    if hasattr(signal, "SIGBREAK"):          # Windows: Ctrl+Break / service managers -> the same graceful stop as Ctrl+C
        signal.signal(signal.SIGBREAK, signal.default_int_handler)
    logger.info("Starting 3D-Городок on http://%s:%d (DEV_MODE=%s, orjson=%s, uvloop=%s)",
                host, port, DEV_MODE, fastjson.HAS_ORJSON, UVLOOP_ACTIVE)
    web.run_app(create_app(), host=host, port=port, shutdown_timeout=5, access_log=None)
