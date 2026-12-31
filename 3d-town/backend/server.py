"""
3D-Городок: one seamless world for all players (aiohttp + WebSocket).

server.py  — transport: auth, REST, static files, sessions, the 10 Hz loop, interest-managed snapshots, persistence.
sim/actions.py — everything a player may do, with validation.
sim/sim.py — the living town. All of it runs on the event loop; one tick must stay well under 20 ms.
"""

from __future__ import annotations

import asyncio
import gzip
import json
import logging
import math
import mimetypes
import os
import signal
import time
from collections import deque
from typing import Any, Deque, Dict, List, Optional, Set, Tuple

from aiohttp import WSMsgType, web

import auth
from auth import DEV_MODE, create_session_token, make_dev_identity, verify_session_token, verify_telegram_init_data
from database import TownDatabase
from sim.actions import Actions
from sim.sim import Sim
from world.nav import Nav
from world.physics import Physics

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("3d-town")

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FRONTEND_DIR = os.path.join(BASE_DIR, "frontend")
SHARED_DIR = os.path.join(BASE_DIR, "shared")
ASSETS_DIR = os.path.join(BASE_DIR, "assets")
DEV_DIR = os.path.join(BASE_DIR, "dev")

TICK = 0.1
TICK_BUDGET = 0.020
NEAR_R2 = 70.0 ** 2
SAVE_EVERY = float(os.environ.get("SAVE_EVERY", "30"))
# A reload or a lost mobile connection within this time continues where the player stood; later the body goes home (§8).
DISCONNECT_GRACE = float(os.environ.get("DISCONNECT_GRACE", "12"))
MAX_AWAY_HOURS = float(os.environ.get("MAX_AWAY_HOURS", "12"))   # game hours the town catches up after a restart
WORLD_SEED = int(os.environ.get("WORLD_SEED", "2026"))
MAX_BACKLOG = 600


def dumps(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def load_shared(name: str) -> Any:
    with open(os.path.join(SHARED_DIR, name), "r", encoding="utf-8") as f:
        return json.load(f)


# ---------------------------------------------------------------------------
# Sessions
# ---------------------------------------------------------------------------

class Session:
    """One WebSocket. Sending never awaits the client: a writer task drains the queue, a hopeless client is dropped."""

    def __init__(self, pid: int, ws: web.WebSocketResponse, user: Dict[str, Any]) -> None:
        self.pid, self.ws, self.user = pid, ws, user
        self.who = f"p:{pid}"
        self.active = False
        self.sent: Dict[str, str] = {}       # entity id -> last row sent
        self.known: Set[str] = set()
        self.queue: Deque[str] = deque()
        self.wake = asyncio.Event()
        self.writer = asyncio.create_task(self._write())

    def send(self, payload: Dict[str, Any]) -> None:
        self.send_raw(dumps(payload))

    def send_raw(self, text: str) -> None:
        if self.ws.closed:
            return
        if len(self.queue) > MAX_BACKLOG:
            logger.warning("Session %s: backlog, closing", self.pid)
            self.queue.clear()
            asyncio.ensure_future(self.ws.close(code=1013))
            return
        self.queue.append(text)
        self.wake.set()

    async def _write(self) -> None:
        try:
            while True:
                await self.wake.wait()
                self.wake.clear()
                while self.queue:
                    await self.ws.send_str(self.queue.popleft())
        except (ConnectionResetError, RuntimeError, asyncio.CancelledError):
            pass

    async def close(self) -> None:
        self.writer.cancel()
        if not self.ws.closed:
            await self.ws.close()


# ---------------------------------------------------------------------------
# Static files: gzip in memory, ETag revalidation
# ---------------------------------------------------------------------------

class StaticFiles:
    TYPES = {".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".html": "text/html",
             ".json": "application/json", ".svg": "image/svg+xml", ".wasm": "application/wasm"}
    TEXT = {".js", ".mjs", ".css", ".html", ".json", ".svg", ".txt", ".glsl"}

    def __init__(self) -> None:
        self.cache: Dict[str, Tuple[str, bytes, Optional[bytes]]] = {}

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

    async def serve(self, request: web.Request, root: str, rel: str, cache: str = "no-cache") -> web.StreamResponse:
        root = os.path.realpath(root)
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
        if packed is not None and "gzip" in request.headers.get("Accept-Encoding", ""):
            headers["Content-Encoding"] = "gzip"
            body = packed
        ctype = self.TYPES.get(ext) or mimetypes.guess_type(path)[0] or "application/octet-stream"
        return web.Response(body=body, headers=headers, content_type=ctype, charset="utf-8" if ext in self.TEXT else None)


# ---------------------------------------------------------------------------
# Town server
# ---------------------------------------------------------------------------

class TownServer:
    def __init__(self) -> None:
        self.world: Dict[str, Any] = load_shared("world.json")
        self.residents = load_shared("residents.json")
        self.db = TownDatabase()
        auth.use_persistent_secret(self.db.session_secret())
        self.static = StaticFiles()
        self.sessions: Dict[int, Session] = {}        # active session per player
        self.passive: List[Session] = []              # same account opened elsewhere: waits, gets a toast
        self.leaving: Dict[int, float] = {}           # pid -> when the body goes home
        self.session_count = 0
        self.speed = 1.0
        self._task: Optional[asyncio.Task] = None
        self._save_task: Optional[asyncio.Task] = None
        self.stats = {"ticks": 0, "overruns": 0, "max_ms": 0.0, "avg_ms": 0.0, "lag_ms": 0.0}
        self._over_log = 0.0
        self._rows: Dict[str, Tuple[str, float, float]] = {}
        self._full: Dict[str, Dict[str, Any]] = {}
        self._build_world()
        self.actions = Actions(self)

    # -- world -------------------------------------------------------------
    def _build_world(self) -> None:
        saved = self.db.load_world()
        t0 = time.perf_counter()
        self.physics = Physics(self.world)
        self.nav = Nav(self.world, self.physics)
        state = (saved or {}).get("sim")
        try:
            self.sim = Sim(self.world, self.physics, self.nav, self.residents, state, WORLD_SEED)
        except Exception:
            if state is None:
                raise
            logger.exception("Saved world cannot be loaded; it is kept under 'sim_broken', a fresh town starts")
            self.db.set_state("sim_broken", saved)
            self.sim = Sim(self.world, self.physics, self.nav, self.residents, None, WORLD_SEED)
            state = None
        logger.info("World ready in %.1f s (%s)", time.perf_counter() - t0, "continued" if state else "new")
        self.away_seconds = max(0.0, time.time() - float(saved["savedAt"])) if state else 0.0

    # -- outgoing ----------------------------------------------------------
    def send_to(self, pid: Any, msg: Dict[str, Any]) -> None:
        try:
            s = self.sessions.get(int(str(pid).removeprefix("p:")))
        except ValueError:
            return
        if s:
            s.send(msg)

    def broadcast(self, msg: Dict[str, Any], exclude: Optional[int] = None) -> None:
        if not self.sessions:
            return
        text = dumps(msg)
        for pid, s in self.sessions.items():
            if pid != exclude:
                s.send_raw(text)

    def flush_outbox(self) -> None:
        for scope, msg in self.sim.bus.drain():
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

    # -- snapshots ---------------------------------------------------------
    def refresh_entities(self) -> None:
        rows: Dict[str, Tuple[str, float, float]] = {}
        full: Dict[str, Dict[str, Any]] = {}
        for e in self.actions.entities():
            full[e["id"]] = e
            rows[e["id"]] = self.actions.row(e)
        self._rows, self._full = rows, full

    def send_snapshots(self, slow: bool) -> None:
        """5 Hz near, `slow` (1 Hz) also everything beyond 70 m. Only rows that differ from the last one sent."""
        self.refresh_entities()
        rows, full = self._rows, self._full
        t = int(time.monotonic() * 1000)
        ids = set(rows)
        for s in self.sessions.values():
            body = self.actions.body(s.pid)
            if body is None:
                continue
            for eid in s.known - ids:
                s.sent.pop(eid, None)
                s.send({"type": "leave", "id": eid})
            for eid in ids - s.known:
                if eid != s.who:
                    s.send({"type": "enter", "entity": self.actions.full(full[eid])})
            s.known = ids
            out, sent, x, z = [], s.sent, body.x, body.z
            for eid, (row, ex, ez) in rows.items():
                if sent.get(eid) == row or eid == s.who:
                    continue
                if not slow and (ex - x) ** 2 + (ez - z) ** 2 > NEAR_R2:
                    continue
                sent[eid] = row
                out.append(row)
            if out:
                s.send_raw('{"type":"snap","t":%d,"e":[%s]}' % (t, ",".join(out)))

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
            if now - saved_at >= SAVE_EVERY and (self._save_task is None or self._save_task.done()):
                saved_at = now
                self._save_task = asyncio.create_task(self.save())

    last_parts: Dict[str, float] = {}

    def step(self, dt: float, n: int) -> None:
        a = time.perf_counter()
        self.sim.tick(dt * self.speed)
        b = time.perf_counter()
        self.actions.tick(dt)
        self._leave_due()
        c = time.perf_counter()
        self.flush_outbox()
        if n % 2 == 0 and self.sessions:
            self.send_snapshots(n % 10 == 0)
        if n % 100 == 0:
            self.broadcast(self.actions.clock_msg())
        d = time.perf_counter()
        self.last_parts = {"sim": round((b - a) * 1000, 1), "actions": round((c - b) * 1000, 1), "net": round((d - c) * 1000, 1)}

    # -- persistence -------------------------------------------------------
    async def save(self) -> None:
        """Serialised on the loop (consistent snapshot, a few ms), written by a thread."""
        t0 = time.perf_counter()
        try:
            blob = dumps(self.sim.to_state())
            players = {int(p): dumps(st) for p, st in self.actions.players_state().items()}
        except Exception:
            logger.exception("World state cannot be serialised; previous save is kept")
            return
        ms = (time.perf_counter() - t0) * 1000
        if ms > 40:
            logger.warning("Serialising the world took %.0f ms (%d KB)", ms, len(blob) // 1024)
        try:
            await asyncio.to_thread(self.db.save_world, blob, players)
        except Exception:
            logger.exception("Autosave failed")

    async def start(self, app: web.Application) -> None:
        self.actions.restore(self.db.load_players(), self.away_seconds, MAX_AWAY_HOURS)
        self.sim.bus.drain()
        await asyncio.to_thread(self.static._load, os.path.realpath(os.path.join(SHARED_DIR, "world.json")))
        self._task = asyncio.create_task(self.run_loop())

    async def shutdown(self, app: web.Application) -> None:
        for s in list(self.sessions.values()) + list(self.passive):
            asyncio.ensure_future(s.ws.close(code=1012, message=b"restart"))
        await asyncio.sleep(0)

    async def stop(self, app: web.Application) -> None:
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)
        if self._save_task and not self._save_task.done():
            await asyncio.gather(self._save_task, return_exceptions=True)
        for pid in list(self.leaving):
            self.leaving[pid] = 0.0
        self._leave_due()
        await self.save()
        self.db.close()
        logger.info("World saved, bye")

    # -- REST ---------------------------------------------------------------
    async def handle_health(self, request: web.Request) -> web.Response:
        return web.json_response({"status": "ok", "pid": os.getpid() if DEV_MODE else None, "playersOnline": len(self.sessions), "weather": self.actions.weather_msg(),
                                  "clock": self.actions.clock_msg(), "devMode": DEV_MODE,
                                  "tick": {k: round(v, 2) for k, v in self.stats.items()}, "parts": self.last_parts})

    async def handle_layout(self, request: web.Request) -> web.StreamResponse:
        return await self.static.serve(request, SHARED_DIR, "world.json")

    async def handle_auth_session(self, request: web.Request) -> web.Response:
        try:
            body = await request.json()
        except Exception:
            body = None
        if not isinstance(body, dict):
            return web.json_response({"error": "Invalid JSON"}, status=400)
        identity: Optional[Dict[str, Any]] = None
        if body.get("initData"):
            try:
                identity = verify_telegram_init_data(body["initData"])
            except ValueError as exc:
                logger.warning("initData validation failed: %s", exc)
                if not DEV_MODE:
                    return web.json_response({"error": str(exc)}, status=401)
        if identity is None:
            if not DEV_MODE:
                return web.json_response({"error": "Valid Telegram initData required"}, status=401)
            identity = make_dev_identity(str(body.get("devKey") or "") or None)
        user = self.db.upsert_user(telegram_id=identity["telegram_id"], username=identity["username"],
                                   first_name=identity["first_name"], photo_url=identity["photo_url"])
        return web.json_response({"token": create_session_token(user["telegramId"]), "user": user,
                                  "weather": self.actions.weather_msg(), "devMode": identity["is_dev"]})

    def _auth_request(self, request: web.Request) -> int:
        header = request.headers.get("Authorization", "")
        uid = verify_session_token(header[7:].strip() if header.startswith("Bearer ") else request.query.get("token", ""))
        if uid is None:
            raise web.HTTPUnauthorized(text='{"error":"Unauthorized"}', content_type="application/json")
        return uid

    @staticmethod
    def _int_arg(request: web.Request) -> int:
        try:
            return int(request.match_info["tg_id"])
        except ValueError:
            raise web.HTTPBadRequest(text='{"error":"Bad user id"}', content_type="application/json")

    async def handle_profile(self, request: web.Request) -> web.Response:
        self._auth_request(request)
        user = self.db.get_user(self._int_arg(request))
        if not user:
            return web.json_response({"error": "User not found"}, status=404)
        return web.json_response(self.actions.profile(user))

    async def handle_dm_list(self, request: web.Request) -> web.Response:
        convs = self.db.get_dm_conversations(self._auth_request(request))
        for c in convs:
            c["peer"]["online"] = c["peer"]["telegramId"] in self.sessions
        return web.json_response({"conversations": convs})

    async def handle_dm_history(self, request: web.Request) -> web.Response:
        uid = self._auth_request(request)
        return web.json_response({"messages": self.db.get_dm_history(uid, self._int_arg(request), limit=60)})

    async def handle_weather_get(self, request: web.Request) -> web.Response:
        return web.json_response(self.actions.weather_msg())

    # -- WebSocket ------------------------------------------------------------
    async def handle_ws(self, request: web.Request) -> web.StreamResponse:
        uid = verify_session_token(request.query.get("token", ""))
        if uid is None:
            return web.Response(status=401, text="Unauthorized")
        user = self.db.get_user(uid)
        if not user:
            return web.Response(status=404, text="User not found")
        ws = web.WebSocketResponse(heartbeat=20.0, max_msg_size=65536)
        await ws.prepare(request)
        s = Session(uid, ws, user)
        old = self.sessions.get(uid)
        if old is not None:
            # The old window is parked, not closed: closing would make both clients reconnect and evict each other forever.
            old.active = False
            self.passive.append(old)
            old.send({"type": "replaced", "text": "Игра открыта в другом окне"})
            old.send({"type": "toast", "text": "Игра открыта в другом окне", "kind": "warn"})
        self.activate(s, resumed=old is not None)
        try:
            async for msg in ws:
                if msg.type == WSMsgType.TEXT:
                    if s.active:
                        try:
                            self.actions.handle(s, msg.data)
                        except Exception:
                            logger.exception("Action failed: %s", msg.data[:200])
                        self.flush_outbox()
                    else:
                        self.actions.handle_passive(s, msg.data)
                elif msg.type == WSMsgType.ERROR:
                    logger.warning("WS error for %s: %s", uid, ws.exception())
                    break
        finally:
            self.deactivate(s)
            await s.close()
        return ws

    def activate(self, s: Session, resumed: bool) -> None:
        resumed = self.leaving.pop(s.pid, None) is not None or resumed
        self.sessions[s.pid] = s
        s.active = True
        s.sent, s.known = {}, set()
        welcome = self.actions.join(s, resumed)
        self.flush_outbox()
        held = list(s.queue)         # caused by the login itself; the client must see the welcome first
        s.queue.clear()
        self.refresh_entities()
        welcome["entities"] = [self.actions.full(e) for i, e in self._full.items() if i != s.who]
        s.known = set(self._full)
        s.send(welcome)
        s.queue.extend(held)
        self.actions.after_welcome(s)
        self.broadcast({"type": "online_count", "online": self.online()})
        logger.info("Player connected: %s (%s)%s", s.user["nickname"], s.pid, " resumed" if resumed else "")

    def deactivate(self, s: Session) -> None:
        if s in self.passive:
            self.passive.remove(s)
        if self.sessions.get(s.pid) is not s:
            return
        s.active = False
        del self.sessions[s.pid]
        heir = next((p for p in reversed(self.passive) if p.pid == s.pid and not p.ws.closed), None)
        if heir is not None:
            self.passive.remove(heir)
            self.activate(heir, resumed=True)
            return
        self.actions.disconnected(s.pid)
        self.leaving[s.pid] = time.monotonic() + DISCONNECT_GRACE
        if DISCONNECT_GRACE <= 0:
            self._leave_due()
        self.broadcast({"type": "online_count", "online": self.online()})
        logger.info("Player disconnected: %s (%s)", s.user["nickname"], s.pid)

    def _leave_due(self) -> None:
        now = time.monotonic()
        for pid in [p for p, t in self.leaving.items() if t <= now]:
            del self.leaving[pid]
            self.actions.leave(pid)

    def online(self) -> Dict[str, Any]:
        return {"total": len(self.sessions)}


@web.middleware
async def security_headers(request: web.Request, handler: Any) -> web.StreamResponse:
    resp = await handler(request)
    if not resp.prepared:
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        if request.path.startswith("/api/"):
            resp.headers.setdefault("Cache-Control", "no-store")
            if isinstance(resp, web.Response) and resp.body and len(resp.body) > 1024 and "Content-Encoding" not in resp.headers:
                resp.enable_compression()
    return resp


def create_app() -> web.Application:
    town = TownServer()
    app = web.Application(middlewares=[security_headers], client_max_size=256 * 1024)
    app["town"] = town
    app.on_startup.append(town.start)
    app.on_shutdown.append(town.shutdown)
    app.on_cleanup.append(town.stop)

    def files(prefix: str, root: str, cache: str = "no-cache") -> None:
        async def handler(request: web.Request) -> web.StreamResponse:
            return await town.static.serve(request, root, request.match_info["path"], cache)
        app.router.add_get(prefix + "{path:.+}", handler)

    def single(route: str, name: str) -> None:
        async def handler(request: web.Request) -> web.StreamResponse:
            return await town.static.serve(request, FRONTEND_DIR, name)
        app.router.add_get(route, handler)

    r = app.router
    single("/", "index.html")
    single("/index.html", "index.html")
    single("/style.css", "style.css")
    r.add_get("/ws", town.handle_ws)
    r.add_get("/api/health", town.handle_health)
    r.add_get("/api/world-layout", town.handle_layout)
    r.add_post("/api/auth/session", town.handle_auth_session)
    r.add_get("/api/profile/{tg_id}", town.handle_profile)
    r.add_get("/api/dm", town.handle_dm_list)
    r.add_get("/api/dm/{tg_id}", town.handle_dm_history)
    r.add_get("/api/weather", town.handle_weather_get)
    # `no-cache` = revalidate by ETag: modules have no hashed names, a stale one would break the client after an update
    files("/js/", os.path.join(FRONTEND_DIR, "js"))
    files("/shared/", SHARED_DIR)
    files("/assets/", ASSETS_DIR, "public, max-age=3600")
    if DEV_MODE:
        files("/dev/", DEV_DIR)
    return app


if __name__ == "__main__":
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "8080"))
    if hasattr(signal, "SIGBREAK"):          # Windows: Ctrl+Break / service managers -> the same graceful stop as Ctrl+C
        signal.signal(signal.SIGBREAK, signal.default_int_handler)
    logger.info("Starting 3D-Городок on http://%s:%d (DEV_MODE=%s)", host, port, DEV_MODE)
    web.run_app(create_app(), host=host, port=port, shutdown_timeout=5, access_log=None)
