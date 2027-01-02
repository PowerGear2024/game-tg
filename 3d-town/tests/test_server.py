"""End-to-end check of the real server: python tests/test_server.py [--keep-log]

Starts backend/server.py on port 8307 (or a free one when 8307 is taken, e.g. by a parallel run) with a scratch DB (a copy of the v2 town.db with its -wal/-shm, never the original),
drives several WebSocket clients and finally restarts it.
"""
from __future__ import annotations

import asyncio
import colorsys
import contextlib
import json
import math
import os
import re
import shutil
import signal
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Callable, Optional
from urllib.parse import quote

import aiohttp
from yarl import URL

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from database import default_look                 # noqa: E402
from sim.actions import Actions                  # noqa: E402
from sim.objects import Doors, Slots, to_world          # noqa: E402
from world.physics import Physics                # noqa: E402



def pick_port(want: int) -> int:
    for port in (want, 0):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", port))
                return s.getsockname()[1]
            except OSError:
                pass
    raise SystemExit("no free port")


PORT = pick_port(int(os.environ.get("TEST_PORT", "8307")))
BASE = f"http://127.0.0.1:{PORT}"
CITY = os.environ.setdefault("TOWN_WORLD", "quarter") == "city"                      # small world unless asked for; the same checks in the big city
if CITY:
    from cityworld import load as load_city
    SOLID, WORLD = load_city(str(ROOT / "shared" / "world"))
else:
    SOLID = WORLD = json.loads((ROOT / "shared" / "world.json").read_text(encoding="utf-8"))
SLOTS = Slots(WORLD)
PHYS = Physics(SOLID)
DOORS = Doors(WORLD)
SERVER_DOORS = list(DOORS.doors.values())
V2 = (ROOT / "backend" / "town.db").exists()
BUILDINGS = {b["id"]: b for b in WORLD["buildings"]}
results: list[tuple[bool, str]] = []
SECRET_IDS: set[str] = set()                     # Telegram ids of everybody in the database: none may ever be sent to a client
LEAKS: list[tuple[str, str]] = []
CLIENTS: list["Client"] = []


def check(ok: Any, name: str, info: Any = "") -> bool:
    results.append((bool(ok), name))
    print(("  ok   " if ok else "  FAIL ") + name + (f"   [{info}]" if info != "" and not ok else ""), flush=True)
    return bool(ok)


class Server:
    def __init__(self, tmp: Path) -> None:
        self.db = tmp / "town.db"
        self.log = tmp / "server.log"
        self.proc: Optional[subprocess.Popen] = None
        self.env: dict[str, str] = {}

    def start(self) -> None:
        env = {**os.environ, "DEV_MODE": "1", "PORT": str(PORT), "HOST": "127.0.0.1", "TOWN_DB_PATH": str(self.db), "DISCONNECT_GRACE": "1.5",
               "SAVE_EVERY": "5", "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1", "SESSION_SECRET": "", "TELEGRAM_BOT_TOKEN": "", "BACKUP_DIR": str(self.db.parent / "backups"), **self.env}
        flags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
        self.proc = subprocess.Popen([sys.executable, os.environ.get("TEST_ENTRY", "server.py")], cwd=ROOT / "backend", env=env, creationflags=flags,
                                     stdout=open(self.log, "ab"), stderr=subprocess.STDOUT)

    async def ready(self, http: aiohttp.ClientSession, timeout: float = 180) -> dict:
        end = time.time() + timeout
        while time.time() < end:
            if self.proc.poll() is not None:
                raise SystemExit("server died:\n" + self.log.read_text("utf-8", "replace")[-4000:])
            with contextlib.suppress(aiohttp.ClientError, asyncio.TimeoutError):
                async with http.get(BASE + "/api/health") as r:
                    d = await r.json()
                # Another server on this port would answer while ours is still loading: its DB is not our DB.
                if d.get("pid") != self.proc.pid:
                    raise SystemExit(f"port {PORT} belongs to another server (pid {d.get('pid')}, ours {self.proc.pid})")
                return d
            await asyncio.sleep(0.3)
        raise SystemExit("server did not start")

    def kill(self) -> None:
        self.proc.kill()
        self.proc.wait()

    def stop(self) -> int:
        self.proc.send_signal(signal.CTRL_BREAK_EVENT if os.name == "nt" else signal.SIGTERM)
        try:
            return self.proc.wait(20)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            return -999


class Client:
    def __init__(self, http: aiohttp.ClientSession, key: str) -> None:
        self.http, self.key = http, key
        self.msgs: list[dict] = []
        self.heard = 0
        self.ent: dict[str, dict] = {}
        self.last_row: dict[str, list] = {}
        self.pos = [0.0, 0.0, 0.0]
        self.rot = 0.0

    async def login(self) -> "Client":
        async with self.http.post(BASE + "/api/auth/session", json={"initData": "", "devKey": self.key}) as r:
            d = await r.json()
        self.token, self.user = d["token"], d["user"]
        self.known_as(self.user["no"])
        return self

    def known_as(self, no: Optional[int]) -> None:
        self.pid, self.id = no, f"p:{no}"

    async def open(self) -> dict:
        """Connects and returns the first message: `create` for a new account, else `welcome`."""
        self.msgs.clear()
        self.ws = await self.http.ws_connect(URL(f"{BASE.replace('http', 'ws')}/ws?token={quote(self.token, safe='')}", encoded=True), max_msg_size=0)
        self.reader = asyncio.create_task(self._read())
        CLIENTS.append(self)
        await self.until(lambda: self.msgs, 10)
        return self.msgs[0]

    async def connect(self, name: str = "") -> dict:
        m = await self.open()
        if m["type"] == "create":
            await self.send("create", cmd="finish", name=name or f"Игрок {self.key}")
            done = await self.wait("create", lambda m: m.get("done"))
            assert done, self.msgs[-1]
            self.known_as(done["no"])
        self.welcome = w = await self.wait("welcome", timeout=10)
        self.pos, self.rot = list(w["self"]["pos"]), w["self"]["rot"]
        self.ent = {e["id"]: dict(e) for e in w["entities"]}
        self.home = w["home"]
        return w

    async def _read(self) -> None:
        async for m in self.ws:
            if m.type is not aiohttp.WSMsgType.TEXT:
                continue
            d = json.loads(m.data)
            t = d["type"]
            if any(i in m.data for i in SECRET_IDS):
                LEAKS.append((self.key, m.data[:300]))
            self.heard += 1
            if t == "snap":
                for i, x, y, z, rot, anim, emo, flags, prop, look in d["e"]:
                    self.last_row[i] = [i, x, y, z, rot, anim, emo, flags, prop, look]
                    self.ent.setdefault(i, {"id": i}).update(pos=[x, y, z], rot=rot, anim=anim, emo=emo, flags=flags)
            elif t == "enter":
                self.ent[d["entity"]["id"]] = d["entity"]
            elif t == "leave":
                self.ent.pop(d["id"], None)
            elif t == "home":
                self.home = d
            elif t == "correct" or t in ("slot", "unslot") and d.get("who") == self.id:
                self.pos, self.rot = list(d["pos"]), d["rot"]
            self.msgs.append(d)

    async def send(self, kind: str, /, **data: Any) -> None:
        await self.ws.send_str(json.dumps({"type": kind, **data}))

    async def wait(self, kind: str, pred: Callable[[dict], bool] = lambda m: True, timeout: float = 4, since: int = 0) -> Optional[dict]:
        end = time.time() + timeout
        while True:
            for m in self.msgs[since:]:
                if m["type"] == kind and pred(m):
                    return m
            if time.time() > end:
                return None
            await asyncio.sleep(0.02)

    async def ask(self, kind: str, answer: str, pred: Callable[[dict], bool] = lambda m: True, /, timeout: float = 4, **data: Any) -> Optional[dict]:
        n = len(self.msgs)
        await self.send(kind, **data)
        return await self.wait(answer, pred, timeout, n)

    async def until(self, fn: Callable[[], Any], timeout: float = 5) -> Any:
        end = time.time() + timeout
        while time.time() < end:
            v = fn()
            if v:
                return v
            await asyncio.sleep(0.05)
        return None

    async def tp(self, target: Any) -> list[float]:
        data = {"id": target} if isinstance(target, str) else dict(zip("xyz", target))
        await self.ask("dev", "correct", cmd="tp", **data)
        return self.pos

    async def walk(self, dx: float, dz: float, speed: float = 3.0, stop_on_correct: bool = True) -> bool:
        """Moves like the client does: own physics, 12 packets a second. False when the server corrected us."""
        n = len(self.msgs)
        dist = math.hypot(dx, dz)
        steps = max(1, round(dist / speed * 12))
        for _ in range(steps):
            x, y, z, _ = PHYS.move(*self.pos, dx / steps, dz / steps)
            self.pos, self.rot = [x, y, z], math.atan2(dx, dz)
            await self.send("move", p=self.pos, r=self.rot, a="walk")
            await asyncio.sleep(1 / 12)
            if stop_on_correct and any(m["type"] == "correct" for m in self.msgs[n:]):
                return False
        await self.send("move", p=self.pos, r=self.rot, a="idle")
        return True

    async def set_hour(self, hour: float) -> None:
        """Waits for the jump itself: the periodic `clock` may arrive before the town has lived through the skipped hours."""
        if 0 <= (await self.where())["clock"]["hour"] - hour < 0.5:
            return
        m = await self.ask("dev", "clock", lambda m: 0 <= m["hour"] - hour < 0.5, 90, cmd="time", hour=hour)
        check(m, f"clock set to {hour}:00", m)

    async def where(self) -> dict:
        return await self.ask("dev", "dev_state", cmd="state")

    async def close(self) -> None:
        await self.ws.close()
        self.reader.cancel()


def dist(a: list, b: list) -> float:
    return math.hypot(a[0] - b[0], a[2] - b[2])


def free_dir(p: list, length: float = 2.0) -> tuple[float, float]:
    best, bd = (1.0, 0.0), 0.0
    for k in range(16):
        a = k * math.pi / 8
        x, _, z, hit = PHYS.move(*p, math.sin(a) * length, math.cos(a) * length)
        d = math.hypot(x - p[0], z - p[2])
        if d > bd + 0.01:
            best, bd = (math.sin(a), math.cos(a)), d
    return best


def home_of(c: "Client") -> str:
    """The flat in the big city ('b_007/1'), the house in the quarter."""
    return c.home["unit"] if CITY and "/" in (c.home.get("unit") or "") else c.home["buildingId"]


def front(home: str) -> dict:
    """The front door with world coordinates; rotY is turned so that it always points out of the home."""
    if "/" not in home:
        return next(d for d in SERVER_DOORS if d["building"] == home and d["kind"] == "entry")
    d = dict(DOORS.doors[home + "/door_flat"])
    if (PHYS.locate(d["x"] + math.sin(d["rotY"]), d["y"] + 0.05, d["z"] + math.cos(d["rotY"]))[2] or "").startswith(home + "/"):
        d["rotY"] += math.pi
    return d


def step_out(d: dict, far: float = 1.0) -> list:
    return [d["x"] + math.sin(d["rotY"]) * far, d["y"], d["z"] + math.cos(d["rotY"]) * far]


def at_home(st: dict, home: str) -> bool:
    return st["location"][0] == home or str(st["location"][2]).startswith(home + "/")


def find(kind: str, building: Optional[str] = None, **kw: Any) -> Optional[dict]:
    for i in SLOTS.items.values() if building is None else SLOTS.items.inside(building):
        if i["kind"] == kind and all(i.get(k) == v for k, v in kw.items()):
            return i
    return None


async def rest_checks(http: aiohttp.ClientSession, a: Client) -> None:
    print("REST and static")
    async with http.post(BASE + "/api/auth/session", data="[1") as r:
        check(r.status == 400, "broken JSON -> 400")
    async with http.get(BASE + "/api/dm") as r:
        check(r.status == 401, "no token -> 401")
    async with http.get(BASE + "/ws?token=abc.def") as r:
        check(r.status == 401, "bad ws token -> 401")
    async with http.get(f"{BASE}/api/profile/{a.pid}", headers={"Authorization": "Bearer " + a.token}) as r:
        d = await r.json()
        check(r.status == 200 and d["avatar"]["outfits"]["winter"]["top"], "profile with the new look", d)
    async with http.get(BASE + "/shared/world.json", headers={"Accept-Encoding": "gzip"}) as r:
        body, etag = await r.read(), r.headers.get("ETag")
        check(r.headers.get("Content-Encoding") == "gzip" and json.loads(body)["version"] == 3, "world.json gzipped")
    async with http.get(BASE + "/shared/world.json", headers={"If-None-Match": etag}) as r:
        check(r.status == 304, "ETag -> 304")
    for path in ("/", "/style.css", "/js/network.js"):
        async with http.get(BASE + path) as r:
            check(r.status == 200, f"GET {path}", r.status)
    for path in ("/js/..%2f..%2fbackend%2ftown.db", "/shared/../backend/auth.py", "/js/%2e%2e/%2e%2e/backend/auth.py",
                 "/dev/serve.py", "/shared/../backend/mayor_id.txt", "/.env", "/js/%00.js", "/backend/town.db"):
        async with http.get(URL(BASE + path, encoded=True)) as r:
            check(r.status == 404, f"traversal {path} -> 404", r.status)


async def movement(a: Client, b: Client) -> None:
    print("Movement")
    await a.tp("poi_plaza")
    await b.tp([a.pos[0] + 6, 0, a.pos[2]])
    d = free_dir(a.pos)
    p0 = list(a.pos)
    ok = await a.walk(d[0] * 2, d[1] * 2)
    seen = await b.until(lambda: a.id in b.ent and dist(b.ent[a.id]["pos"], a.pos) < 0.15)
    check(ok and dist(p0, a.pos) > 1.0 and seen, "valid walk accepted and seen by the other client", (ok, p0, a.pos, b.ent[a.id]["pos"]))
    n = len(a.msgs)
    far = [a.pos[0] + 25, 0, a.pos[2]]
    await a.send("move", p=far, r=0, a="run")
    c = await a.wait("correct", since=n)
    check(c and dist(c["pos"], far) > 20, "teleport cheat corrected", c)
    n = len(a.msgs)
    p0, sent = list(a.pos), [0.0]
    for k in range(20):                      # 18 m/s
        sent[0] += 1.2
        await a.send("move", p=[p0[0] + d[0] * sent[0], 0, p0[2] + d[1] * sent[0]], r=0, a="run")
        await asyncio.sleep(1 / 15)
    st = await a.where()
    check(dist(st["pos"], p0) < 5.2 * 1.18 * 1.35 + 9.8 and await a.wait("correct", since=n), "speed cheat limited", dist(st["pos"], p0))
    await a.ask("dev", "vitals", cmd="vitals", energy=50)
    st, n = await a.where(), len(b.msgs)
    for _ in range(12):                      # a jumping machine: 12 in 0.6 s
        await a.send("jump")
        await asyncio.sleep(0.05)
    up = await b.until(lambda: b.ent[a.id].get("anim") == "jump", 1)
    st2 = await a.where()
    used = st["vitals"]["energy"] - st2["vitals"]["energy"] if st.get("vitals") else None
    check(up and dist(st["pos"], st2["pos"]) < 0.01, "a jump is seen by others and moves nobody", (up, st["pos"], st2["pos"]))
    check(used is not None and 0.35 < used < 1.7, "as many jumps as legs can do, each costs energy", used)
    for bad in ([1, 2], ["x", 0, 0], [float("nan"), 0, 0], None, [1e300, 0, 0]):
        await a.ws.send_str(json.dumps({"type": "move", "p": bad}))
    await a.ws.send_str("not json")
    await a.ws.send_str('{"type":["x"]}')
    check(await a.ask("ping", "pong", t=5), "garbage does not break the session")

    # through the wall of a foreign house, ignoring client physics
    h = next(b for b in WORLD["buildings"] if b["id"] == "house_12")
    door = next(x for x in h["doors"] if x["kind"] == "entry")
    x, z, rot = to_world(h, door["x"] + 2.2, door["z"], door.get("rotY", 0))
    out = None
    for off in (0.6, 0.9, 1.3, 1.8, 2.4):
        q = [x + math.sin(rot) * off, door["y"], z + math.cos(rot) * off]
        y = PHYS.ground(q[0], q[2], q[1])
        if y is not None and PHYS.can_stand(q[0], q[2], y):
            out = [q[0], y, q[2]]
            break
    if check(out, "found a spot by the wall"):
        await a.tp(out)
        n = len(a.msgs)
        for k in range(12):
            await a.send("move", p=[out[0] - math.sin(rot) * 0.25 * k, out[1], out[2] - math.cos(rot) * 0.25 * k], r=0, a="walk")
            await asyncio.sleep(1 / 12)
        st = await a.where()
        check(PHYS.locate(*st["pos"])[0] != "house_12" and await a.wait("correct", since=n), "cannot walk through a house wall", st["pos"])

    # into the water
    lake = max(WORLD["water"]["bodies"], key=lambda w: len(w["poly"]))
    shore = None
    for i, (px, pz) in enumerate(lake["poly"]):
        q = lake["poly"][(i + 1) % len(lake["poly"])]
        ex, ez = q[0] - px, q[1] - pz
        m = math.hypot(ex, ez) or 1
        for s in (1, -1):
            nx, nz = -ez / m * s, ex / m * s
            land = [(px + q[0]) / 2 + nx * 0.8, 0, (pz + q[1]) / 2 + nz * 0.8]
            sea = [land[0] - nx * 3, land[2] - nz * 3]
            if PHYS.ground(land[0], land[2], 0.3) is not None and PHYS.can_stand(land[0], land[2], 0.2) and all(
                    PHYS.ground(land[0] - nx * t, land[2] - nz * t, 0.6) is None for t in (1.6, 2.2, 3)):
                shore = (land, nx, nz)
                break
        if shore:
            break
    if check(shore, "found a shore"):
        land, nx, nz = shore
        await a.tp(land)
        start = list(a.pos)
        for k in range(1, 13):
            await a.send("move", p=[start[0] - nx * 0.25 * k, 0, start[2] - nz * 0.25 * k], r=0, a="walk")
            await asyncio.sleep(1 / 12)
        st = await a.where()
        check(PHYS.ground(st["pos"][0], st["pos"][2], 0.3) is not None, "cannot walk into the water", st["pos"])


async def tired(a: Client) -> None:
    print("Speed follows the vitals, hidden bodies")

    async def run() -> bool:
        await a.tp("poi_plaza")
        await asyncio.sleep(1.2)
        d, k = free_dir(a.pos, 3.0), 1
        for _ in range(7):
            if not await a.walk(d[0] * 3 * k, d[1] * 3 * k, speed=5.0):
                return False
            k = -k
        return True
    await a.ask("dev", "vitals", cmd="vitals", energy=90, hunger=90, thirst=90, warmth=90, health=100)
    check(await run(), "a healthy player may run")
    v = await a.ask("dev", "vitals", lambda m: not m["canRun"], cmd="vitals", energy=2)
    check(v and v["speed"] < 1, "vitals tell the client the limits", v)
    check(not await run(), "an exhausted player cannot run")
    await a.tp("poi_plaza")
    await asyncio.sleep(1.2)
    d = free_dir(a.pos, 3.0)
    check(await a.walk(d[0] * 3, d[1] * 3, speed=3.0 * v["speed"]), "but walks at the allowed pace")
    await a.ask("dev", "vitals", cmd="vitals", energy=90)
    bodies = {i: SimpleNamespace(hidden=i == 1, location=None, carry=None, prop=None, x=1.0, y=0.0, z=-0.001, rot=0.5, anim="idle", emo=None) for i in (1, 2)}
    fake = SimpleNamespace(sim=SimpleNamespace(entity_list=list, players=bodies), _flags=Actions._flags)
    rows = Actions.rows(fake)
    check(list(rows) == ["p:2"] and json.loads(rows["p:2"][0]) == ["p:2", 1.0, 0.0, 0.0, 0.5, "idle", "neutral", 0, None, None], "hidden bodies are not sent, rows are valid", rows)


async def doors_and_homes(a: Client, b: Client) -> None:
    print("Doors, homes, beds")
    ha, hb = home_of(a), home_of(b)
    check(ha != hb and ("/" in ha and "/" in hb if CITY else ha.startswith("house_3")), "two players got different player houses", (ha, hb))
    entry = front(ha)
    await b.tp(step_out(entry, 1.4) if CITY else b.pos)
    await a.tp(step_out(entry) if CITY else ha)
    m = await a.ask("door", "door", lambda m: m["id"] == entry["id"] and m["open"] == 1, id=entry["id"])
    check(m, "own door opens")
    m = await b.wait("door", lambda m: m["id"] == entry["id"] and m["open"] == 1)
    check(m, "the other client sees the door open")
    PHYS.set_door(entry["id"], 1.0)
    await asyncio.sleep(0.5)
    x, z, rot = entry["x"], entry["z"], entry["rotY"]
    if CITY:
        await b.tp("poi_plaza")                  # out of the narrow landing
    ok = await a.walk((x - math.sin(rot) * 1.3) - a.pos[0], (z - math.cos(rot) * 1.3) - a.pos[2], speed=2.0)
    st = await a.where()
    check(ok and at_home(st, ha), "walks into the own house through the door", (ok, st["location"], st["pos"]))
    PHYS.set_door(entry["id"], 0.0)
    m = await a.wait("door", lambda m: m["id"] == entry["id"] and m["open"] == 0, timeout=12)
    dw = [x, 0, z]
    check(m, "door closes by itself", [(i, round(dist(e["pos"], dw), 2), e["pos"][1]) for i, e in a.ent.items() if dist(e["pos"], dw) < 2] + [a.pos, dw])

    foreign = "house_12"
    await a.tp(foreign)
    fe = next(d for d in BUILDINGS[foreign]["doors"] if d["kind"] == "entry")
    n = len(a.msgs)
    m = await a.ask("door", "toast", id=fe["id"])
    check(m and not [q for q in a.msgs[n:] if q["type"] == "door" and q["id"] == fe["id"] and q["open"]], "foreign house refuses", m)
    m = await a.ask("knock", "toast", buildingId=foreign, timeout=5)
    check(m and m["text"], "knock is answered", m)
    print("         ", m and m["text"])

    fb = SLOTS.interact(f"{foreign}/bed_main")
    await a.tp(f"{foreign}/bed_main")
    n = len(a.msgs)
    m = await a.ask("use", "toast", id=fb["id"])
    check(m and not [q for q in a.msgs[n:] if q["type"] == "slot" and q["who"] == a.id], "foreign bed refused", m)
    print("         ", m and m["text"])
    own = a.home["bed"]
    await a.tp(own)
    if CITY:
        await b.tp(step_out(entry))              # only people within 120 m are sent
    m = await a.ask("use", "slot", lambda m: m["who"] == a.id, id=own)
    check(m and m["pose"] == "lie", "own bed allowed", m)
    check(await b.until(lambda: b.ent.get(a.id, {}).get("anim") == "sleep", 3), "seen sleeping by the other client", b.ent.get(a.id))
    m = await a.ask("stand", "unslot", lambda m: m["who"] == a.id)
    st = await a.where()
    check(m and st["slot"] is None and PHYS.can_stand(*[st["pos"][i] for i in (0, 2, 1)]), "gets up next to the bed", st)
    m = await a.ask("light", "object", lambda m: "on" in m, roomId=st["location"][2])
    check(m and m["id"] == st["location"][2], "light switch in the room", m)
    m = await a.ask("light", "toast", roomId="house_12/living")
    check(m, "light in another house refused", m)


async def sitting(a: Client, b: Client) -> None:
    print("Sitting (v2 bug: stuck on the bench)")
    tried = 0
    benches = [i for i in SLOTS.items.values() if i["kind"] in ("bench", "busstop")]
    if CITY:                                     # near the other client, who sees 120 m
        await b.tp("poi_plaza")
        benches.sort(key=lambda i: dist([i["x"], 0, i["z"]], b.pos))
        benches = benches[:54]
    for bench in benches[::9][:6]:
        await a.tp(bench["id"])
        m = await a.ask("use", "slot", lambda m: m["who"] == a.id, id=bench["id"], slot=0)
        if not m:
            continue
        tried += 1
        anim = await b.until(lambda: b.ent.get(a.id, {}).get("anim") in ("sit", "sit_talk"), 3)
        taken = None
        if tried == 1:
            await b.tp(bench["id"])
            taken = await b.ask("use", "slot", lambda m: m["who"] == b.id, id=bench["id"], slot=0)
            check(taken is None or taken["slot"] != 0, "a taken place is not given twice", taken)
            await b.send("stand")
            await b.tp([b.pos[0], b.pos[1], b.pos[2]])
        up = await a.ask("stand", "unslot", lambda m: m["who"] == a.id)
        await asyncio.sleep(0.7)
        d = free_dir(a.pos, 1.5)
        p0 = list(a.pos)
        ok = await a.walk(d[0] * 1.5, d[1] * 1.5)
        if not check(m and up and anim and ok and dist(p0, a.pos) > 0.8, f"{bench['id']}: sit, stand, walk away", (bool(m), bool(up), anim, ok, p0, a.pos)):
            break
    check(tried >= 3, "several benches tried", tried)
    # walking away without `stand`
    bench = next(i for i in SLOTS.items.values() if i["kind"] == "bench")
    await a.tp(bench["id"])
    await a.ask("use", "slot", lambda m: m["who"] == a.id, id=bench["id"])
    await asyncio.sleep(0.8)
    m = await a.ask("move", "unslot", lambda m: m["who"] == a.id, p=[a.pos[0] + 0.5, a.pos[1], a.pos[2] + 0.5], r=0, a="walk")
    check(m, "moving keys free the seat too", m)
    await a.tp([a.pos[0] + 9, a.pos[1], a.pos[2]])
    m = await a.ask("use", "toast", id=bench["id"])
    check(m, "a bench cannot be used from afar", m)


async def social(a: Client, b: Client) -> None:
    print("Chat, DM, emotes, avatar")
    await a.tp("poi_plaza")
    await b.tp([a.pos[0] + 4, a.pos[1], a.pos[2]])
    n = len(b.msgs)
    await a.send("chat", text="  Привет,\n всем!  ")
    m = await b.wait("chat_message", since=n)
    check(m and m["message"]["text"] == "Привет, всем!" and m["message"]["senderId"] == a.pid, "chat is global", m)
    check(await b.wait("bubble", lambda m: m["id"] == a.id, since=n), "chat bubble nearby")
    m = await b.ask("dm", "dm_message", recipientId=a.pid, text="секрет")
    check(m and await a.wait("dm_message", lambda m: m["message"]["text"] == "секрет"), "dm delivered")
    n = len(b.msgs)
    await a.send("emote", emote="wave")
    check(await b.wait("player_emote", lambda m: m["id"] == a.id, since=n), "emote seen")
    look = json.loads(json.dumps(a.welcome["self"]["look"]))
    hair = dict(look["hair"])
    look["hair"]["color"], look["face"]["eyes"], look["skin"], look["outfits"]["spring"]["top"] = "#ff0000", "#ff0000", "<script>", "bomb"
    n = len(b.msgs)
    await a.send("update_avatar", avatar=look)
    m = await b.wait("player_updated", since=n)
    lk = m and m["player"]["look"]
    check(lk and lk["face"]["eyes"] == "#ff0000" and lk["hair"] == hair and lk["skin"][0] == "#" and lk["outfits"]["spring"]["top"] != "bomb",
          "avatar update sanitised", lk)
    m = await a.ask("family_create", "family_update", name="Тестовы")
    check(m and m["family"]["name"] == "Тестовы", "family created", m)
    m = await b.ask("family_respond", "toast", familyId=m["family"]["id"], accept=True)
    check(m, "joining a family without an invitation refused", m)
    await a.send("family_invite", targetId=b.pid)
    inv = await b.wait("family_invite_received")
    m = await b.ask("family_respond", "family_update", familyId=inv and inv["familyId"], accept=True)
    check(m and len(m["family"]["members"]) == 2, "family invitation accepted", m)
    h = await b.wait("home", lambda m: m["buildingId"] == a.home["buildingId"] and m.get("unit") == a.home.get("unit"), timeout=2)
    check(h, "family member moves into the family house", b.home)


async def friendship(http: aiohttp.ClientSession, a: Client, b: Client) -> None:
    print("Friends, presents, invitations, own money")
    c = await Client(http, "far").login()
    await c.connect("Далёкий")
    n = len(b.msgs)
    await a.send("friend", cmd="add", id=b.pid)
    m = await b.wait("friend_request", since=n)
    check(m and m["from"]["no"] == a.pid and m["from"]["online"] and m["from"]["look"] and m["from"]["home"]["address"], "the other one is asked", m)
    m = await b.ask("friend", "friends", lambda m: m["friends"], cmd="accept", id=a.pid)
    check(m and m["friends"][0]["no"] == a.pid and not m["in"], "friends now", m)
    m = await a.ask("friend", "friends", cmd="list")
    check([p["no"] for p in m["friends"]] == [b.pid], "on both sides", m)
    m = await a.ask("friend", "toast", cmd="accept", id=c.pid)
    check(m and m["kind"] == "warn", "nobody becomes a friend without asking", m)
    await c.send("friend", cmd="add", id=a.pid)
    await a.wait("friends", lambda m: m["in"])
    await asyncio.sleep(1.2)
    await a.send("friend", cmd="decline", id=c.pid)
    m = await c.wait("friends", lambda m: not m["out"] and not m["friends"])
    check(m, "declined")
    m = await c.ask("gift", "toast", to=a.pid, item="bread", n=1, op="x")
    check(m and "3 дня" in m["text"], "a new account gives nothing away", m)
    await a.send("dev", cmd="veteran")
    await a.send("dev", cmd="item", id="candy_box", n=3)
    await a.send("dev", cmd="money", n=300)
    st, other = await a.where(), await b.where()
    n = len(b.msgs)
    for _ in range(3):
        await a.send("gift", to=b.pid, item="candy_box", n=2, op="gift-1")
    m = await b.wait("gift_in", since=n)
    check(m and m["item"] == "candy_box" and m["n"] == 2 and m["from"]["no"] == a.pid, "the present is told", m)
    s1, s2 = await a.where(), await b.where()
    check(st["items"]["candy_box"] - s1["items"].get("candy_box", 0) == 2 and s2["items"]["candy_box"] - other["items"].get("candy_box", 0) == 2, "sent three times, given once", (s1["items"], s2["items"]))
    m = await a.ask("gift", "toast", to=b.pid, item="candy_box", n=9, op="gift-2")
    check(m and "10" in m["text"], "daily limit", m)
    n = len(b.msgs)
    await asyncio.gather(*(a.send("pay", to=b.pid, amount=30, op="pay-1") for _ in range(2)))
    m = await b.wait("gift_in", lambda m: m.get("money"), since=n)
    await asyncio.sleep(0.3)
    check(m and m["money"] == 30 and (await b.where())["money"] - other["money"] == 30, "coins arrive once", m)
    await c.close()
    for key in ("friend", "money"):
        await asyncio.sleep(0.3)
    m = await a.ask("money", "money_page", cmd="mine")
    check(m and m["today"]["out"] >= 30 and any(x["n"] == -30 for x in m["last"]) and all(re.search("[а-я]|dev", x["why"]) for x in m["last"]) and m["gift"]["left"] == 470, "the page about own money", m)
    n = len(b.msgs)
    await a.send("invite_home", to=b.pid)
    m = await b.wait("home_invite", since=n)
    check(m and m["buildingId"] == home_of(a) and m["address"], "invitation home", m)
    m = await b.ask("invite_home_reply", "toast", **{"from": a.pid, "ok": True})
    door = front(home_of(a))
    await b.tp(step_out(door))
    m = await b.ask("door", "door", lambda m: m["id"] == door["id"] and m["open"], id=door["id"])
    check(m, "the guest may enter", m)
    await b.tp("poi_plaza")                      # out of the doorway, or the door stays open


async def shopping(a: Client) -> None:
    print("Shop, food, cooking")
    await a.set_hour(12)
    counter = next((i for i in SLOTS.items.values() if i["b"] == "pub_shop" and ("shop" in i["tags"] or i["kind"] in ("shop", "cash_desk", "counter", "cash_register"))), None)
    m = await a.ask("buy", "toast", shop="pub_shop", item="bread", qty=1)
    check(m and m["kind"] == "warn", "cannot buy from afar", m)
    await a.send("dev", cmd="money", n=500)
    if check(counter, "the shop has a counter"):
        await a.tp(counter["id"])
        m = await a.ask("use", "shop", id=counter["id"])
        check(m and any(i["id"] == "bread" for i in m["items"]), "shop window", m)
    st = await a.where()
    before, bread = st["money"], st["items"].get("bread", 0)
    m = await a.ask("buy", "inventory", lambda m: m["money"] < before, shop="pub_shop", item="bread", qty=1)
    check(m and m["money"] < before, "bread bought and paid", m)
    m = await a.ask("buy", "toast", shop="pub_shop", item="bread", qty=-5)
    check(m and m["kind"] == "warn", "negative quantity refused", m)
    await a.ask("dev", "vitals", cmd="vitals", hunger=40, thirst=50)
    n = len(a.msgs)
    m = await a.ask("eat", "vitals", lambda m: m["hunger"] > 55, item="bread", timeout=6)
    check(m, "eating raises hunger", m)
    seen = [x["items"].get("bread", 0) for x in a.msgs[n:a.msgs.index(m)] if x["type"] == "inventory"] if m else []
    check(seen and seen[-1] == bread, "the bread is taken before the new vitals arrive", (bread, seen))
    st = await a.where()
    check(st["items"].get("bread", 0) == bread, "bread is gone", (bread, st["items"]))
    for i, n in (("egg", 3), ("milk", 1)):
        await a.send("dev", cmd="item", id=i, n=n)
    stove = find("stove", home_of(a))
    if check(stove, "a stove at home"):
        await a.tp(stove["id"])
        m = await a.ask("use", "cook", id=stove["id"])
        check(m and any(r["id"] == "omelette" and r["can"] for r in m["recipes"]), "stove offers recipes", m)
        m = await a.ask("cook", "inventory", lambda m: m["items"].get("omelette"), timeout=26, id=stove["id"], recipe="omelette")
        check(m and not m["items"].get("egg"), "omelette cooked from ingredients", m)
    sink = next(i for i in SLOTS.items.inside(home_of(a)) if i["kind"] == "sink" and "wash" not in i["tags"])
    await a.tp(sink["id"])
    await a.ask("dev", "vitals", cmd="vitals", thirst=30)
    m = await a.ask("use", "vitals", lambda m: m["thirst"] > 60, id=sink["id"], timeout=5)
    check(m, "drinking from the tap", m)
    chest = find("chest", home_of(a)) or find("fridge", home_of(a))
    await a.tp(chest["id"])
    m = await a.ask("use", "chest", id=chest["id"])
    check(m, "own chest opens", m)
    m = await a.ask("chest", "chest", lambda m: m["money"] == 50, action="put", money=50)
    check(m, "money goes into the chest", m)


async def people_and_quests(a: Client) -> None:
    print("Residents and quests")
    far = [i for i, e in a.ent.items() if dist(e["pos"], a.pos) > 160]
    n = (await a.where())["residents"]
    check(n == 40 and not far, "40 residents live in the town, nobody far away is sent", (n, far))
    awake = [e for e in a.ent.values() if e["id"].startswith("n:") and e.get("anim") != "sleep"]
    npc = m = None
    check(awake, "somebody is awake at 11:00")
    for e in awake[:6]:
        await a.tp(e["id"])
        npc = e["id"][2:]
        m = await a.ask("talk", "dialog", npc=npc, timeout=2)
        if m:
            break
    check(m and m["text"] and m["options"], "talk opens a dialog", m)
    if m:
        print("         ", m["name"], "|", m["text"][:90], "|", [o["label"] for o in m["options"]][:5])
    m = await a.ask("ask", "card", what="card", id=npc)
    check(m and m.get("name"), "resident card", m)
    m = await a.ask("ask", "house", what="house", id="house_01")
    check(m and m["owners"], "house card", m)

    q = await a.ask("dev", "quests", cmd="state") or a.welcome["quests"]
    q = next((x for x in reversed(a.msgs) if x["type"] == "quests"), a.welcome["quests"])
    check(q["available"], "quests on offer", len(q["available"]))
    done = False
    offers = {o["quest"]["id"]: {**o["quest"], "npc": o["npc"]} for o in q["available"]}
    order = sorted(offers.values(), key=lambda x: (len(x["steps"]), "дать" in x["steps"][0]["text"]))
    for offer in order[:8]:
        n = len(a.msgs)
        await a.tp("n:" + offer["npc"].removeprefix("n:"))
        m = await a.ask("quest", "quests", lambda m: any(x["id"] == offer["id"] for x in m["active"]), action="accept", id=offer["id"])
        if not m:
            print("          not accepted:", offer["title"], [x["text"] for x in a.msgs[n:] if x["type"] == "toast"])
            continue
        print("          quest:", offer["title"], "|", [s["text"] for s in offer["steps"]])
        if await play_quest(a, offer):
            done = True
            break
        await a.send("quest", action="drop", id=offer["id"])
    check(done, "quest accepted, played with real actions, reward received")


async def play_quest(a: Client, offer: dict) -> bool:
    """Follows the compass of the quest: walks (tp) to the target, uses quest things there, talks to people."""
    qid = offer["id"]
    money0, xp0 = (await a.where())["money"], a.welcome["self"]["xp"]
    end = time.time() + 45
    while time.time() < end:
        n = len(a.msgs)
        log = next((x for x in reversed(a.msgs) if x["type"] == "quests"), None)
        q = next((x for x in (log or {}).get("active", []) if x["id"] == qid), None)
        if q is None:
            await asyncio.sleep(0.3)
            inv = next((x for x in reversed(a.msgs) if x["type"] == "inventory"), None)
            return bool(inv and (inv["money"] > money0 or inv["xp"] > xp0))
        step = next((s for s in q["steps"] if s.get("active") and not s["done"]), None)
        if not step:
            await asyncio.sleep(0.5)
            continue
        t = step.get("target")
        if t is None:
            return False
        if t.get("ent"):
            await a.tp(t["ent"])
            d = await a.ask("talk", "dialog", npc=t["ent"][2:], timeout=2)
            opt = next((o for o in (d or {}).get("options", []) if o["id"].startswith(f"q:step:{qid}")), None)
            if opt:
                await a.ask("say", "dialog", npc=t["ent"][2:], option=opt["id"], timeout=2)
            else:
                await asyncio.sleep(1)
        else:
            await a.tp([t["x"], t["y"], t["z"]])
            await asyncio.sleep(0.5)
            objs = {}
            for m in [{"type": "object", "id": k, **v} for k, v in a.welcome["objects"].items()] + a.msgs:
                if m["type"] == "object" and m["id"].startswith(f"q:{qid}:"):
                    objs.setdefault(m["id"], {}).update(m)
            here = [o for o in objs.values() if not o.get("gone") and dist([o["x"], 0, o["z"]], a.pos) < 2.4]
            if here:
                await a.ask("use", "act", id=here[0]["id"], timeout=2)
                await asyncio.sleep(float(here[0].get("sec") or 0) + 0.7)
            else:
                await asyncio.sleep(1)
    return False


def guess(m: dict) -> Any:
    k = m["kind"]
    if k == "pick":
        return m["want"]
    if k == "sort":
        return [0] * len(m["items"])
    if k == "bar":
        return [(z[0] + z[1]) / 2 * m["ms"] for z in m["zones"][:1]]
    if k == "hold":
        return (m["lo"] + m["hi"]) / 2 * m["ms"]
    if k == "seq":
        return m["show"]
    if k == "order":
        return list(range(len(m["items"])))
    if k == "change":
        return [10]
    return 0 if k == "ask" else []


async def work_and_life(http: aiohttp.ClientSession, a: Client) -> None:
    print("Work, guests, death")
    await a.set_hour(12)
    await a.ask("dev", "vitals", cmd="vitals", energy=95, hunger=95, thirst=95, warmth=95, health=100)
    desk = next((i for i in SLOTS.items.values() if i["b"] == "pub_shop" and "anim:pickup" in i["tags"]), None)
    if check(desk, "a work place in the shop"):
        await a.tp(desk["id"])
        m = await a.ask("work", "job", lambda m: m["what"] == "board", id=desk["id"])
        job = m and next((j["id"] for j in m["jobs"] if j["here"] and j["open"]), None)
        m = await a.ask("job", "job", lambda m: m["what"] == "shift", cmd="start", id=job) if job else m
        if check(m and m["what"] == "shift", "shift started", (job, [x for x in a.msgs[-8:] if x["type"] in ("toast", "job")])):
            m0, t0 = (await a.where())["money"], time.monotonic()
            n = len(a.msgs)
            await a.send("job", cmd="answer", n=1, a=0)
            steps = 0
            while steps < 4 and time.monotonic() - t0 < 40:
                q = m["step"].get("target")
                if q:
                    await a.tp([q["x"], q["y"], q["z"]])
                n = len(a.msgs)
                await a.send("job", cmd="act")
                r = await a.wait("job", lambda x: x["what"] in ("mini", "step"), 6, since=n)
                if r and r["what"] == "mini":
                    await asyncio.sleep(1.5)
                    r = await a.ask("job", "job", lambda x: x["what"] in ("step", "shift"), cmd="answer", n=r["n"], a=guess(r))
                steps += bool(r)
                m = await a.wait("job", lambda x: x["what"] == "shift", 6, since=n) or m
            n = len(a.msgs)
            await a.send("job", cmd="stop")
            m = await a.wait("job", lambda x: x["what"] == "end", since=n)
            m1 = (await a.where())["money"]
            check(steps >= 1 and m and m["net"] > 0 and m1 - m0 == m["net"], "wage paid for the finished work", (steps, m0, m1, m))
            await a.send("job", cmd="stop")
            await asyncio.sleep(0.3)
            check((await a.where())["money"] == m1, "the shift is not paid twice")
    tree = next((i for i in SLOTS.items.values() if i["kind"] == "wood"), None)
    await a.tp(tree["id"])
    m = await a.ask("use", "inventory", lambda m: m["items"].get("wood"), timeout=7, id=tree["id"])
    check(m, "gathering gives things", m)

    c = await Client(http, "carol").login()
    await c.connect()
    house = home_of(a)
    await a.tp(a.home["bed"])
    entry = front(house)
    await c.tp(step_out(entry) if CITY else house)
    m = await c.ask("door", "toast", id=entry["id"])
    check(m and m["kind"] == "warn", "a stranger cannot open a player's house", m)
    n = len(a.msgs)
    await c.send("knock", buildingId=house)
    inv = await a.wait("invite", since=n)
    if check(inv and inv["from"] == c.id, "the host hears the knock", inv):
        await a.send("invite_reply", **{"from": inv["from"], "accept": True})
        await asyncio.sleep(0.4)
        m = await c.ask("door", "door", lambda m: m["id"] == entry["id"] and m["open"] == 1, id=entry["id"], timeout=2) or c.ent and next(
            (m for m in reversed(c.msgs) if m["type"] == "door" and m["id"] == entry["id"] and m["open"] == 1), None)
        check(m, "the guest may enter after the invitation", m)
        await c.tp(a.home["bed"])
        n = len(c.msgs)
        m = await c.ask("use", "toast", id=a.home["bed"])
        check(m and not any(x["type"] == "slot" and x["who"] == c.id for x in c.msgs[n:]), "a guest cannot sleep in the host's bed", m)
    await c.send("dev", cmd="item", id="bread", n=2)
    await c.send("dev", cmd="item", id="umbrella", n=1)
    await c.send("dev", cmd="money", n=100)
    n0 = len(c.msgs)
    await c.ask("dev", "vitals", cmd="vitals", health=0.01, hunger=0, thirst=0, zero=0)
    m = await c.wait("need", lambda m: m["level"] == 4, since=n0)
    check(m and m["minutes"] == 5 and m["hint"] and m["text"], "nothing left: five minutes and the way to food or water", m)
    await asyncio.sleep(2.5)
    check(not any(x["type"] == "death" for x in c.msgs), "the last five minutes are real")
    had = await c.where()
    await c.send("dev", cmd="vitals", zero=299)
    m = await c.wait("death", timeout=25)
    check(m and m["summary"], "no food and water -> death", m)
    now = await c.where()
    check(m and m["summary"]["bill"]["coins"] == m["summary"]["bill"]["debt"] == 0 and (now["money"], now["items"]) == (had["money"], had["items"]), "the first treatment of a newcomer is free and nothing is lost",
          (had, now, m))
    check(await c.ask("respawn", "respawned"), "awake again")
    had, n0 = await c.where(), len(c.msgs)
    await c.send("dev", cmd="vitals", health=0.01, hunger=0, thirst=0, zero=299)
    m = await c.wait("death", timeout=25, since=n0)
    check(m and m["summary"], "the second time", m)
    bill = max(40, min(300, int(had["money"] * 0.2)))
    now = await c.where()
    check(m and bill > 0 and m["summary"]["bill"]["coins"] == bill == had["money"] - now["money"] and m["summary"]["lost"]["items"].get("bread", 0) >= 2, "the hospital takes a fifth and the food", (had["money"], now["money"], m))
    check(now["items"] == {i: k for i, k in had["items"].items() if i not in m["summary"]["lost"]["items"]} and "umbrella" in now["items"], "other things stay", (had["items"], now["items"]))
    p0 = list(c.pos)
    await c.send("move", p=[p0[0] + 0.3, p0[1], p0[2]], r=0, a="walk")
    m = await c.ask("use", "toast", id=a.home["bed"])
    check(m, "the dead do nothing", m)
    m = await c.ask("respawn", "respawned")
    check(m and "pub_clinic" in str(PHYS.locate(*m["pos"])[0]), "wakes up in the clinic", m)
    now = await c.where()
    check(all(43 <= now["vitals"][k] <= 47 for k in ("hunger", "thirst", "energy", "hygiene", "warmth")) and 58 <= now["vitals"]["health"] <= 62 and now["money"] == had["money"] - bill, "the second time with 45 in all needs, paid once", now["vitals"])
    n0 = len(c.msgs)
    await c.walk(*(v * 1.0 for v in free_dir(c.pos, 1.0)), stop_on_correct=False)
    check(dist(c.pos, m["pos"]) > 0.3 and not any(x["type"] == "correct" for x in c.msgs[n0:]), "and can walk at once")
    await c.close()


async def away(http: aiohttp.ClientSession) -> None:
    print("The player went off and left the game open")
    d = await Client(http, "dora").login()
    await d.connect()
    await d.tp("poi_plaza")
    await d.ask("dev", "vitals", cmd="vitals", hunger=0, thirst=0, warmth=5, health=5, zero=9999, idle=179)
    m = await d.wait("vitals", lambda m: m.get("doze"), 5, len(d.msgs) - 1)
    check(m and not any(x["type"] == "death" for x in d.msgs), "three minutes without input: dozes", m)
    for _ in range(12):                        # a page open in a forgotten tab still pings, asks and stands
        await d.send("ping", t=1)
        await d.send("ask", what="online")
        await d.send("move", p=d.pos, r=d.rot, a="idle")
        await asyncio.sleep(0.25)
    check(not any(x["type"] in ("death", "away") for x in d.msgs), "no harm to somebody who is away, near death too")
    n = len(d.msgs)
    m = await d.ask("active", "vitals", lambda m: not m.get("doze"))
    check(m, "a touch of the screen wakes", d.msgs[n:])
    had = await d.where()
    d2 = Client(http, d.key)                   # the same game in two tabs
    await d2.login()
    await d2.connect()
    await d.wait("replaced")
    await d2.send("dev", cmd="vitals", idle=899.5)
    m, m2 = await d2.wait("away", timeout=6), await d.wait("away", timeout=6)
    check(m and m2 and "Персонаж спит дома" in m["text"], "a quarter of an hour: the session ends with kind words in every tab", (m, m2))
    check(await d2.until(lambda: d2.ws.closed and d.ws.closed, 5), "the server closes the connection", (d2.ws.close_code, d.ws.close_code))
    bed = SLOTS.interact(d.home["bed"])
    w = await d.connect()
    check(dist(w["self"]["pos"], [bed["x"], 0, bed["z"]]) < 3, "the person has slept in the own bed", (w["self"]["pos"], bed["x"], bed["z"]))
    st = await d.where()
    check(not w["resumed"] and st["money"] >= had["money"] and all(st["items"].get(i, 0) >= k for i, k in had["items"].items()) and st["vitals"]["health"] > 0 and not st["vitals"]["dead"], "a click brings back: no coin and no thing lost (a New Year gift may have come), alive", (had["money"], st))
    await d.close()


PRODUCTION = """
import hashlib, hmac, json, sys, time, urllib.parse
sys.path.insert(0, "backend")
import auth
from sim.mayor import MAYOR_TG_ID, Mayor
from types import SimpleNamespace
is_mayor = lambda i: Mayor.is_mayor(SimpleNamespace(tg_of=lambda no: i), 7)
def sign(uid, token):
    d = {"auth_date": str(int(time.time())), "user": json.dumps({"id": uid, "first_name": "X", "mayor": True})}
    key = hmac.new(b"WebAppData", token.encode(), hashlib.sha256).digest()
    d["hash"] = hmac.new(key, chr(10).join(f"{k}={d[k]}" for k in sorted(d)).encode(), hashlib.sha256).hexdigest()
    return urllib.parse.urlencode(d)
def refused(f, *a):
    try:
        f(*a)
    except ValueError:
        return True
    return False
good = auth.verify_telegram_init_data(sign(MAYOR_TG_ID, "1:test"))
other = auth.verify_telegram_init_data(sign(MAYOR_TG_ID + 1, "1:test"))
print(json.dumps({"signed mayor is the mayor": is_mayor(good["telegram_id"]), "another signed id is not": not is_mayor(other["telegram_id"]),
                  "forged signature refused": refused(auth.verify_telegram_init_data, sign(MAYOR_TG_ID, "2:wrong")),
                  "dev login is off": refused(auth.make_dev_identity, "mayor")}))
"""


async def mayor(http: aiohttp.ClientSession, a: Client, b: Client) -> None:
    print("Mayor, permits, notice board")
    env = {**os.environ, "DEV_MODE": "0", "TELEGRAM_BOT_TOKEN": "1:test", "PYTHONIOENCODING": "utf-8"}
    env.pop("MAYOR_TG_ID", None)

    def run(code: str) -> subprocess.CompletedProcess:
        return subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, capture_output=True, text=True, encoding="utf-8")
    out = await asyncio.to_thread(run, PRODUCTION)
    for name, ok in (json.loads(out.stdout) if out.returncode == 0 else {"production auth": False}).items():
        check(ok, f"without DEV_MODE: {name}", out.stderr[-600:])
    boss_id = int((await asyncio.to_thread(run, "import sys; sys.path.insert(0,'backend'); from sim.mayor import MAYOR_TG_ID; print(MAYOR_TG_ID)")).stdout)
    # a normal player who sends everything that could look like a role
    forged = {"initData": "", "devKey": "alice", "telegramId": boss_id, "telegram_id": boss_id, "id": boss_id, "uid": boss_id, "mayor": True, "user": {"id": boss_id}}
    async with http.post(BASE + "/api/auth/session", json=forged) as r:
        d = (await r.json())["user"]
        check(d["no"] == a.pid and not d["mayor"], "forged login fields change nothing")
    bad = a.token[:-1] + ("A" if a.token[-1] != "A" else "B")
    async with http.get(URL(f"{BASE}/ws?token={quote(bad, safe='')}", encoded=True)) as r:
        check(r.status == 401, "a changed token is refused", r.status)
    me = {"mayor": True, "pid": 1, "no": 1, "telegramId": boss_id, "who": "p:1", "from": "p:1", "id": 1, "role": "mayor"}
    await a.tp("w/board_hall")
    for cmd, extra in (("announce", {"title": "Взлом", "text": "Я мэр"}), ("approve", {}), ("reject", {}), ("build", {"buildingId": "house_43"}),
                       ("demolish", {"buildingId": "house_12"}), ("repaint", {"buildingId": "house_12", "style": {"wallColor": "#4f86a8"}}), ("unannounce", {}), ("list", {}),
                       ("rename", {"id": b.pid}), ("mute", {"id": b.pid}), ("ban", {"id": b.pid})):
        n = len(a.msgs)
        m = await a.ask("mayor", "toast", **{**me, "cmd": cmd, **extra})
        await asyncio.sleep(0.3)
        got = [x for x in a.msgs[n:] if x["type"] in ("mayor", "board", "building_state")]
        check(m and m["kind"] == "warn" and not got, f"forged mayor command refused: {cmd}", (m, got))
    look = {**a.welcome["self"]["look"], "mayor": True}
    n = len(b.msgs)
    for o in look["outfits"].values():
        o.update(top="mayor_suit", hat="mayor_fedora", shoes="mayor_shoes", glasses="mayor_shades", chain="mayor_chain", watch="mayor_watch", cane="mayor_cane")
    await a.send("update_avatar", avatar=look, mayor=True, title="Мэр")
    m = await b.wait("player_updated", lambda m: m["player"]["id"] == a.id, since=n)
    check(m and "mayor" not in json.dumps(m) and "Мэр" not in json.dumps(m, ensure_ascii=False), "neither the role nor the mayor's clothes through the profile", m)
    check("mayor" not in a.welcome["self"] and not a.welcome.get("mayor"), "no role in the welcome")

    boss = await Client(http, "mayor").login()
    w = await boss.connect("Главный")
    check(w["self"].get("mayor") is True and w["self"].get("title"), "the mayor has the flag and the title")
    check(boss.pid == 1, "the mayor has town ID 1", boss.pid)
    prepared = json.loads((ROOT / "shared" / "mayor_look.json").read_text(encoding="utf8"))["look"]
    check(w["self"]["look"]["hair"] == prepared["hair"] and w["self"]["look"]["outfits"]["winter"]["top"] == prepared["outfits"]["winter"]["top"], "the governor starts in the prepared look", w["self"]["look"]["hair"])
    if CITY:
        await b.tp(step_out(front(home_of(boss))))
    check(await b.until(lambda: b.ent.get(boss.id, {}).get("mayor") is True), "others see the flag")
    states = {x["id"]: x["state"] for x in w["buildingStates"]}
    check(states.get("house_43") == "plot", "empty plots are in the welcome", states)
    n, nb = len(b.msgs), len(boss.msgs)
    text = "Ёлка на площади <b>ждёт</b> всех!"
    await boss.send("mayor", cmd="announce", title="С Новым годом", text=text)
    m = await b.wait("board", since=n)
    check(m and m["title"] == "С Новым годом" and "ждёт" in m["text"], "the announcement reaches everybody", m)
    await a.send("dev", cmd="money", n=60000)
    m = await a.ask("apply", "toast", kind="build", buildingId="house_43", cash=True)
    check(m and "купите" in m["text"], "no building on a plot that is not bought", m)
    await a.send("estate", cmd="buy", id="house_43", op="buy-plot")
    m = await boss.wait("city_apps", lambda m: any(x["status"] == "wait" for x in m["apps"]), since=nb)
    deal = m and next(x for x in m["apps"] if x["status"] == "wait")
    if check(deal and deal["who"] == a.id and deal["amount"] > 0, "the governor gets the purchase of the plot", m):
        m = await a.ask("city", "toast", cmd="approve", id=deal["id"])
        check(m and "губернатор" in m["text"], "nobody approves his own purchase", m)
        await boss.send("city", cmd="approve", id=deal["id"])
        await asyncio.sleep(0.3)
    m = await a.ask("apply", "application", kind="build", buildingId="house_43", cash=True)
    app = m and next((x for x in m["list"] if "house_43" in x.values()), None)
    check(app and app["status"] == "pending", "application filed at the board", m)
    m = await boss.wait("mayor", lambda m: any(x["status"] == "pending" for x in m["applications"]), since=nb)
    if check(m, "the mayor gets the application") and app:
        n = len(b.msgs)
        await boss.send("mayor", cmd="approve", id=app["id"], comment="Стройте")
        m = await b.wait("building_state", lambda m: m["id"] == "house_43" and m["state"] == "construction", since=n)
        check(m, "approved: everybody sees the building site", m)
        check(await a.wait("application", lambda m: m.get("status") == "approved"), "the applicant is told")
    # the mayor's order: a bad nickname, silence, a closed door
    c = await Client(http, "rude").login()
    await c.connect("Грубиян")
    n = len(c.msgs)
    await boss.send("mayor", cmd="rename", id=f"ID {c.pid}")
    m = await b.wait("player_updated", lambda m: m["player"]["id"] == c.id and m["player"]["name"] == f"Горожанин {c.pid}", timeout=3)
    check(m, "forced rename seen by everybody")
    m = await c.ask("rename", "rename", name="Грубиян")
    check(m and not m["ok"], "the name taken away does not come back", m)
    m = await c.ask("rename", "rename", name="Вежливый")
    check(m and m["ok"] and m["price"] == 0, "after that a new name is free", m)
    await boss.ask("mayor", "toast", cmd="mute", id=c.pid, hours=1)
    n = len(b.msgs)
    m = await c.ask("chat", "toast", lambda m: "запрещено" in m["text"], text="Меня слышно?")
    check(m and not any(x["type"] == "chat_message" and "слышно" in x["message"]["text"] for x in b.msgs[n:]), "a muted player is not heard", m)
    await boss.send("mayor", cmd="ban", id=c.pid, hours=1)
    check(await c.until(lambda: c.ws.closed, 4), "a banned player is disconnected")
    async with http.get(URL(f"{BASE}/ws?token={quote(c.token, safe='')}", encoded=True)) as r:
        check(r.status == 401, "his token is dead", r.status)
    async with http.post(BASE + "/api/auth/session", json={"devKey": "rude"}) as r:
        check(r.status == 403, "and he cannot log in", r.status)
    await boss.close()


async def creation(http: aiohttp.ClientSession, a: Client, b: Client) -> None:
    print("First entry: nickname, character, town ID")
    c, d = await Client(http, "newbie").login(), await Client(http, "rival").login()
    check(c.user["no"] is None and c.user["id"] is None, "no town ID before the creation is finished", c.user)
    m = await c.open()
    check(m["type"] == "create" and m["step"] == "name" and m["name"] and m["look"]["outfits"], "a new account starts with the nickname", m)
    await d.open()
    n = len(c.msgs)
    for kind, data in (("move", {"p": [0, 0, 5]}), ("chat", {"text": "Я призрак"}), ("dev", {"cmd": "money", "n": 9}), ("use", {"id": "w/board_hall"}), ("buy", {"shop": "pub_shop", "item": "bread"}),
                       ("mayor", {"cmd": "list"}), ("dm", {"recipientId": a.pid, "text": "бу"}), ("respawn", {})):
        await c.send(kind, **data)
    await asyncio.sleep(0.6)
    check(len(c.msgs) == n and not any("призрак" in json.dumps(x, ensure_ascii=False) for x in a.msgs[-50:]), "nothing but `create` works before that", c.msgs[n:])
    async with http.get(f"{BASE}/api/dm", headers={"Authorization": "Bearer " + c.token}) as r:
        check(r.status == 401, "no REST either", r.status)
    for name in ("Мэр", "Гу6ернатор", "Анна", "ab", "<b>x</b>", "хуйня", "х" * 17, "admin1", 5, None, {"a": 1}, "Tеst\u200b"):
        m = await c.ask("create", "create", cmd="name", name=name)
        check(m and not m["ok"] and m["error"] and m["step"] == "name", f"refused nickname {name!r}", m)
    m = await c.ask("create", "create", cmd="finish", name="Мэр")
    check(m and not m.get("done"), "finish does not bypass the rules", m)
    m = await c.ask("create", "create", cmd="check", name="Чистый Лист")
    check(m and m["free"], "a free nickname", m)
    # one name, two players, the same moment
    nc, nd = len(c.msgs), len(d.msgs)
    await asyncio.gather(c.send("create", cmd="name", name="Соня Ёлка"), d.send("create", cmd="name", name="CОНЯ  ЕЛКА"))
    x, y = await c.wait("create", since=nc), await d.wait("create", since=nd)
    check(bool(x["ok"]) != bool(y["ok"]), "two players race for one nickname: exactly one gets it", (x, y))
    win, lose = (c, d) if x["ok"] else (d, c)
    m = y if win is c else x
    check(m["suggest"] and m["error"], "the other one gets suggestions", m)
    look = json.loads(json.dumps(m.get("look") or (x if win is c else y)["look"]))
    look["hair"]["color"], look["outfits"]["spring"]["top"] = "#123456", "mayor_suit"
    m = await win.ask("create", "create", cmd="look", look=look)
    check(m and m["step"] == "look" and m["look"]["hair"]["color"] == "#123456" and "mayor_" not in json.dumps(m["look"]), "the look is saved without the mayor's clothes", m)
    await win.close()
    again = await Client(http, win.key).login()
    m = await again.open()
    check(m["step"] == "look" and m["look"]["hair"]["color"] == "#123456" and m["name"].upper().split()[0] in ("СОНЯ", "CОНЯ"), "another device continues at the same step", m)
    n = len(again.msgs)
    await asyncio.gather(*(again.send("create", cmd="finish") for _ in range(3)))
    done = await again.wait("create", lambda m: m.get("done"), since=n)
    w = await again.wait("welcome", timeout=8)
    again.known_as(done["no"])
    check(w and w["firstEntry"] and w["self"]["no"] == done["no"] and w["self"]["look"]["hair"]["color"] == "#123456" and w["home"]["buildingId"], "creation leads into the world, into an own home", w and w["self"])
    check(w["self"]["money"] == 1000, "1000 coins once", w["self"]["money"])
    m = await again.wait("arrival", timeout=3)
    check(m and m["first"] and m["scene"] and m["day"] == 1 and dist(m["pos"], w["self"]["pos"]) < 0.01, "the arrival scene comes once, day 1", m and {k: m[k] for k in ("first", "day", "pos")})
    check(sum(m.get("done", False) for m in again.msgs) == 1, "three clicks on «Начать» make one character")
    if CITY:
        await b.tp(step_out(front(home_of(again))))
    check(await b.until(lambda: again.id in b.ent), "others see the new neighbour")
    await again.close()
    await lose.close()
    # numbers are unique and stay
    many = [Client(http, f"crowd{i}") for i in range(12)]
    await asyncio.gather(*(x.login() for x in many))
    twins = [Client(http, "crowd0"), Client(http, "crowd0")]
    await asyncio.gather(*(x.login() for x in twins))
    await asyncio.gather(*(x.connect(f"Толпа {i}") for i, x in enumerate(many)))
    nos = [x.pid for x in many]
    check(len(set(nos)) == 12 and all(isinstance(i, int) and i > 1 for i in nos), "12 parallel entries, 12 different town IDs", nos)
    m = await twins[0].login()
    check(m.pid == many[0].pid, "the same account has the same ID on another device", (m.pid, many[0].pid))
    m = await many[1].ask("rename", "rename", name="Новое Имя")
    check(m and m["ok"] and m["price"] > 0, "a rename costs coins", m)
    m = await many[1].ask("rename", "rename", name="Ещё Новее")
    check(m and not m["ok"] and "30 дней" in m["error"], "once in 30 days", m)
    m = await many[2].ask("rename", "rename", name="Толпа 1")
    check(m and not m["ok"], "the old name waits for its owner", m)
    m = await a.ask("ask", "card", what="player", id=f"ID {many[1].pid}")
    check(m and m["found"] and m["nickname"] == "Новое Имя" and m["no"] == many[1].pid, "found by town ID, the ID stays after the rename", m)
    m = await a.ask("ask", "online_list", what="online")
    check(m and {x["no"] for x in m["players"]} >= {a.pid, b.pid}, "list of players online", m)
    await asyncio.gather(*(x.close() for x in many))


async def free_house(c_http: aiohttp.ClientSession, a: Client) -> None:
    print("A free house: look, don't touch")
    await a.set_hour(12)
    await a.send("respawn")
    await a.ask("dev", "vitals", cmd="vitals", energy=90, hunger=90, thirst=90, warmth=90, health=100)
    owned = {h for h, names in a.welcome["home"]["owners"].items() if names}
    n = len(a.msgs)
    states = {x["id"]: x["state"] for x in a.welcome["buildingStates"]}
    free = None
    for h in sorted((b for b in BUILDINGS if b.startswith("house_") and b not in owned and states.get(b, "built") == "built"), reverse=True):
        card = await a.ask("ask", "house", what="house", id=h)
        if card and not card["owners"]:
            free = h
            break
    if not check(free, "there is a free house"):
        return
    door = next(d for d in SERVER_DOORS if d["building"] == free and d["kind"] == "entry")
    await a.tp([door["x"] + math.sin(door["rotY"]) * 1.0, door["y"], door["z"] + math.cos(door["rotY"]) * 1.0])
    m = await a.ask("door", "door", lambda m: m["id"] == door["id"], id=door["id"])
    check(m and m["open"] == 1, "the door opens without a key", m)
    PHYS.set_door(door["id"], 1.0)
    await asyncio.sleep(0.5)
    ok = await a.walk(-math.sin(door["rotY"]) * 2.4, -math.cos(door["rotY"]) * 2.4, speed=2.6)
    st = await a.where()
    PHYS.set_door(door["id"], 0.0)
    check(st["location"][0] == free, "a visitor walks in", (ok, st["location"]))
    things = [i for i in SLOTS.items.values() if i["b"] == free and i["kind"] not in ("site", "board", "sale")]
    used = []
    for i in things:
        await a.tp([i["x"], i["y"], i["z"]])
        n = len(a.msgs)
        m = await a.ask("use", "toast", id=i["id"])
        if not m or "Дом свободен" not in m["text"] or any(
                x["type"] in ("act", "slot", "chest", "cook", "wardrobe") and x.get("who", a.id) == a.id
                or x["type"] == "object" and str(x.get("id")).startswith(free + "/") for x in a.msgs[n:]):      # a lamp in another house is not his doing
            used.append((i["id"], m))
        await asyncio.sleep(0.18)
    check(not used, f"{free}: none of {len(things)} things can be used", used[:4])
    inner = next((d for d in SERVER_DOORS if d["building"] == free and d["kind"] not in ("entry", "back")), None)
    if inner:
        await a.tp([inner["x"] + math.sin(inner["rotY"]) * 0.9, inner["y"], inner["z"] + math.cos(inner["rotY"]) * 0.9])
        m = await a.ask("door", "door", lambda m: m["id"] == inner["id"], id=inner["id"])
        check(m, "inner doors work", m)
    room = BUILDINGS[free]["levels"][0]["rooms"][0]["id"]
    m = await a.ask("light", "toast", roomId=room)
    check(m and "Дом свободен" in m["text"], "no light switches either", m)
    inside = next(i for i in things if PHYS.locate(i["x"], i["y"] + 0.05, i["z"])[0] == free)
    await a.tp([inside["x"], inside["y"], inside["z"]])
    check((await a.where())["location"][0] == free, "inside again shortly before closing")
    n = len(a.msgs)
    await a.set_hour(22.2)
    m = await a.wait("toast", lambda m: "Осмотр закончен" in m["text"], since=n)
    st = await a.where()
    check(m and st["location"][0] != free, "led out at closing time", (m, st["location"]))
    await a.tp([door["x"] + math.sin(door["rotY"]) * 1.0, door["y"], door["z"] + math.cos(door["rotY"]) * 1.0])
    m = await a.ask("door", "toast", id=door["id"])
    check(m and "8 до 22" in m["text"], "closed at night", m)
    await a.set_hour(11)


async def defence(http: aiohttp.ClientSession, a: Client) -> None:
    print("Defence")
    async with http.get(BASE + "/") as r:
        check("script-src 'self'" in r.headers.get("Content-Security-Policy", "") and "sha256-" in r.headers["Content-Security-Policy"], "content security policy")
    for origin, want in (("https://evil.example", 403), (BASE, 200)):
        async with http.post(BASE + "/api/auth/session", json={"devKey": "alice"}, headers={"Origin": origin}) as r:
            check(r.status == want, f"login from {origin} -> {want}", r.status)
    async with http.get(URL(f"{BASE}/ws?token={quote(a.token, safe='')}", encoded=True), headers={"Origin": "https://evil.example"}) as r:
        check(r.status == 403, "socket from another site refused", r.status)
    for extra, why in (({"TELEGRAM_BOT_TOKEN": "1:x"}, "with a bot token"), ({"HOST": "0.0.0.0"}, "on an open address")):
        env = {**os.environ, "DEV_MODE": "1", "TELEGRAM_BOT_TOKEN": "", "HOST": "127.0.0.1", "PORT": "0", **extra}
        p = await asyncio.to_thread(subprocess.run, [sys.executable, "server.py"], cwd=ROOT / "backend", env=env, capture_output=True, text=True, timeout=60)
        check(p.returncode != 0 and "DEV_MODE" in p.stderr, f"DEV_MODE does not start {why}", p.stderr[-200:])
    st = await a.where()
    for raw in ('{"type":"buy","shop":"pub_shop","item":"bread","qty":NaN}', '{"type":"chest","action":"take","money":1e999}', '{"type":"move","p":[Infinity,0,0]}', "[" * 5000, '{"type":' + '{"a":' * 40 + "1" + "}" * 41,
                '{"type":"buy","shop":"pub_shop","item":"bread","qty":-5}', '{"type":"chest","action":"put","money":-100}', '{"type":"chest","action":"put","money":true}', '{"type":["buy"]}', "null", "\u0000"):
        await a.ws.send_str(raw)
    st2 = await a.where()
    check(st2 and st2["money"] == st["money"] and st2["items"] == st["items"], "garbage changes nothing", (st["money"], st2 and st2["money"]))
    f = await Client(http, "flood").login()
    await f.connect()
    with contextlib.suppress(ConnectionError, aiohttp.ClientError):
        for _ in range(3000):
            await f.ws.send_str('{"type":"chat","text":"x"}')
    check(await f.until(lambda: f.ws.closed, 6), "a flood is cut off")
    g = await Client(http, "big").login()
    await g.connect()
    with contextlib.suppress(ConnectionError, aiohttp.ClientError):
        await g.ws.send_str(json.dumps({"type": "chat", "text": "x" * 100_000}))
    check(await g.until(lambda: g.ws.closed, 6), "a huge message closes the connection")
    n = len(a.msgs)
    for _ in range(4):
        await a.send("chat", text="Купите слона")
        await asyncio.sleep(1.4)
    check(sum(m["type"] == "chat_message" and "слона" in m["message"]["text"] for m in a.msgs[n:]) == 2, "the same words again and again are not repeated")


async def kill_test(srv: Server, http: aiohttp.ClientSession) -> None:
    """kill -9 between purchases: what the client was told is what the database has (§18)."""
    print("Sudden death of the server")
    for turn in range(3):
        c = await Client(http, "shopper").login()
        w = await c.connect("Покупатель")
        await c.set_hour(12)
        till = next(i for i in SLOTS.items.values() if i["b"] == "pub_shop" and i["kind"] in ("shop", "counter", "work") or i["b"] == "pub_shop")
        await c.tp([till["x"], till["y"], till["z"]])
        for k in range(12):
            await c.send("buy", shop="pub_shop", item="bread" if k % 2 else "water", qty=1, op=f"t{turn}-{k}")
            if k % 3 == 0:
                await c.send("buy", shop="pub_shop", item="water", qty=1, op=f"t{turn}-{k}")     # an impatient second click
            await asyncio.sleep(0.12)
        srv.kill()
        await asyncio.sleep(0.3)
        inv = next((m for m in reversed(c.msgs) if m["type"] == "inventory"), None)
        bought = sum(m["type"] == "toast" and m["text"].startswith("Куплено") for m in c.msgs)
        c.reader.cancel()
        srv.start()
        await srv.ready(http)
        d = await Client(http, "shopper").login()
        w2 = await d.connect()
        money, items = w2["self"]["money"], w2["self"]["items"]
        more = {i: items.get(i, 0) - inv["items"].get(i, 0) for i in {*items, *inv["items"]}} if inv else {}
        more = {i: n for i, n in more.items() if n}
        # the last purchase may be saved and its answer lost with the server, paid and received in full; the database is never behind
        same = inv and (not more and money == inv["money"] or more in ({"bread": 1}, {"water": 1}) and 0 < inv["money"] - money <= 40)
        check(bought >= 5 and same, f"kill -9 #{turn + 1} after {bought} purchases: coins and things as the player saw them", (inv, w2["self"]["money"], w2["self"]["items"], w["self"]["money"]))
        check(d.pid == c.pid and w2["home"]["buildingId"] == w["home"]["buildingId"], "same ID and home")
        await d.tp([till["x"], till["y"], till["z"]])
        await d.set_hour(12)
        st = await d.where()
        n = len(d.msgs)
        await d.send("buy", shop="pub_shop", item="water", qty=1, op=f"t{turn}-0")
        await asyncio.sleep(0.5)
        st2 = await d.where()
        check(st2["money"] == st["money"] and st2["items"] == st["items"], "an operation done before the crash is not repeated after it", (st["money"], st2["money"], d.msgs[n:]))
        check(st["audit"] == 0, "no coin appeared or vanished", st["audit"])
        await d.close()


async def damaged(srv: Server, http: aiohttp.ClientSession) -> None:
    print("Backups")
    d = srv.db.parent / "backups"
    names = sorted(f.name for f in d.glob("*.db"))
    check(any("upgrade" in n for n in names) or not V2, "a copy was made before the upgrade", names)
    env = {**os.environ, "TOWN_DB_PATH": str(srv.db), "BACKUP_DIR": str(d), "PYTHONIOENCODING": "utf-8"}

    def tool(*args: str) -> subprocess.CompletedProcess:
        return subprocess.run([sys.executable, str(ROOT / "backend" / "backup.py"), *args], env=env, capture_output=True, text=True, encoding="utf-8")
    p = await asyncio.to_thread(tool, "now")
    check(p.returncode == 0, "one-command backup of the running town", p.stderr)
    p = await asyncio.to_thread(tool, "restore")
    check(p.returncode == 1 and "in use" in p.stdout, "restore refuses while the server runs", p.stdout + p.stderr)
    c = await Client(http, "shopper").login()
    w = await c.connect()
    await c.close()
    srv.kill()
    for ext in ("-wal", "-shm"):
        with contextlib.suppress(FileNotFoundError):
            os.remove(str(srv.db) + ext)
    raw = bytearray(srv.db.read_bytes())
    raw[0:4096] = b"\x00garbage" * 512
    srv.db.write_bytes(raw)
    srv.start()
    await srv.ready(http)
    c = await Client(http, "shopper").login()
    w2 = await c.connect()
    check(w2["self"]["money"] == w["self"]["money"] and w2["self"]["no"] == w["self"]["no"] and w2["self"]["items"] == w["self"]["items"], "damaged database: the town goes on from the latest copy",
          (w["self"]["money"], w2["self"]["money"]))
    check(list(srv.db.parent.glob("town.db-damaged-*")), "the damaged file is kept")
    await c.close()
    check(await asyncio.to_thread(srv.stop) == 0, "graceful stop")
    p = await asyncio.to_thread(tool, "restore", "latest")
    check(p.returncode == 0, "one-command restore", p.stdout + p.stderr)


async def own_home(http: aiohttp.ClientSession) -> None:
    """Everything in a player's home answers from its approach point, on both floors."""
    print("Every thing at home, umbrella")
    check(not any(near_skin(o[k]) for i in range(30) for key, o in default_look(i)["outfits"].items() for k in ("topColor", "bottomColor")), "default clothes do not look like skin")
    c = None
    for key in ("dave", "erin", "frank", "gina", "hugo", "ivy", "jack", "kate", "liam", "mona", "nick"):
        c = await Client(http, key).login()
        await c.connect()
        if (CITY or c.home["buildingId"] >= "house_31") and not c.home["buildingId"].startswith("pub_"):
            break
        await c.close()
    house = home_of(c)
    if c.ws.closed:
        await c.connect()
    things = [i for i in SLOTS.items.inside(house) if PHYS.locate(i["x"], i["y"] + 0.05, i["z"])[0] == c.home["buildingId"]]
    far = []
    for i in things:
        await c.ask("dev", "vitals", cmd="vitals", energy=80, hunger=60, thirst=60, hygiene=60, warmth=80, health=100)
        await c.tp([i["x"], i["y"], i["z"]])
        n = len(c.msgs)
        await c.send("use", id=i["id"])
        end = time.time() + 2.5
        ok = None
        while time.time() < end and ok is None:
            for m in c.msgs[n:]:
                if m["type"] == "toast" and m["text"] in ("Подойдите ближе", "Здесь ничего нет"):
                    ok = False
                elif m["type"] in ("act", "slot", "chest", "cook", "wardrobe", "object", "shop", "job") or m["type"] == "toast":
                    ok = True
            await asyncio.sleep(0.03)
        if not ok or abs(c.pos[1] - i["y"]) > 1.2:
            far.append((i["id"], i["level"], ok, c.pos, [m.get("text") for m in c.msgs[n:] if m["type"] == "toast"]))
        await c.send("stand")
        await asyncio.sleep(0.1)
    check(things and not far, f"{house}: all {len(things)} things usable, floors {sorted({i['level'] for i in things})}", far)
    w = await Client(http, "watcher").login()
    await w.connect()
    await c.tp("poi_plaza")
    await w.tp([c.pos[0] + 4, c.pos[1], c.pos[2]])
    m = await c.ask("umbrella", "toast", timeout=2)
    check(m, "no umbrella in the bag -> refused", m)
    await c.send("dev", cmd="item", id="umbrella", n=1)
    await c.send("umbrella")
    ok = await w.until(lambda: w.ent[c.id]["flags"] & 4 and w.last_row[c.id][8] == "umbrella")
    check(ok, "open umbrella: prop and flag bit2 seen by others", w.last_row.get(c.id))
    await c.send("umbrella", on=False)
    check(await w.until(lambda: not w.ent[c.id]["flags"] & 4 and w.last_row[c.id][8] is None), "folded again", w.last_row.get(c.id))
    await w.close()
    await c.close()


def near_skin(color: str) -> bool:
    h, sat, v = colorsys.rgb_to_hsv(*(int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)))
    return 5 <= h * 360 <= 48 and 0.14 < sat < 0.8 and v > 0.45


async def offline(a: Client, b: Client) -> dict:
    print("Disconnect, replaced window, body at home")
    await a.tp("poi_plaza")
    a2 = Client(a.http, a.key)
    await a2.login()
    check(a2.pid == a.pid, "same account")
    w = await a2.connect()
    check(w["resumed"] and dist(w["self"]["pos"], a.pos) < 0.5, "second window continues where the player stood", w["self"]["pos"])
    check(await a.wait("replaced"), "first window is told about it")
    await a2.close()
    await asyncio.sleep(0.4)
    m = await a.ask("dev", "dev_state", cmd="state")
    check(m, "first window becomes active again")
    await b.tp(step_out(front(home_of(a)), 1.0 if CITY else 3.0))
    st = await a.where()
    await a.close()
    bed = SLOTS.interact(a.home["bed"])
    ok = await b.until(lambda: b.ent.get(a.id, {}).get("anim") == "sleep" and dist(b.ent[a.id]["pos"], [bed["x"], 0, bed["z"]]) < 3, 8)
    check(ok, "after disconnect the body sleeps in its own bed", b.ent.get(a.id) and [b.ent[a.id].get(k) for k in ("anim", "pos")] + [bed["x"], bed["z"]])
    return st


async def main() -> int:
    tmp = Path(tempfile.mkdtemp(prefix="town_test_"))
    src = ROOT / "backend" / "town.db"
    v2 = None
    if src.exists():
        for f in ("town.db", "town.db-wal", "town.db-shm"):
            if (src.parent / f).exists():
                shutil.copy2(src.parent / f, tmp / f)
        with contextlib.closing(sqlite3.connect(tmp / "town.db")) as c:
            v2 = {t: c.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in ("users", "families", "chat_messages", "direct_messages")}
            orphans = c.execute("SELECT (SELECT COUNT(*) FROM chat_messages WHERE sender_id NOT IN (SELECT telegram_id FROM users)) + (SELECT COUNT(*) FROM families WHERE owner_id NOT IN (SELECT telegram_id FROM users))").fetchone()[0]
    srv = Server(tmp)
    srv.start()
    try:
        async with aiohttp.ClientSession() as http:
            print("server:", (await srv.ready(http))["status"], tmp)
            if v2:
                with contextlib.closing(sqlite3.connect(tmp / "town.db")) as c:
                    now = {t: c.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in v2}
                    looks = c.execute("SELECT COUNT(*) FROM users WHERE look_json IS NULL").fetchone()[0]
                    rows = c.execute("SELECT telegram_id, no, created FROM users ORDER BY created_at").fetchall()
                    bad = c.execute("SELECT (SELECT COUNT(*) FROM chat_messages WHERE sender_id NOT IN (SELECT no FROM users)) + (SELECT COUNT(*) FROM families WHERE owner_id NOT IN (SELECT no FROM users))").fetchone()[0]
                check(now == v2 and looks == 0, "v2 database migrated without losses", (v2, now, looks))
                check(len({x[1] for x in rows}) == len(rows) and all(x[1] for x in rows) and not any(x[2] for x in rows), "old players have town IDs and pass the creation once", len(rows))
                check(bad <= orphans, "chat and families belong to the same people", (bad, orphans))
                SECRET_IDS.update(str(x[0]) for x in rows)
            a, b = await Client(http, "alice").login(), await Client(http, "bob").login()
            w = await a.connect("Проверка")
            need = {"self", "entities", "clock", "weather", "doors", "objects", "quests", "events", "recentChat", "online", "vitals", "home", "campaign"}
            check(need <= set(w), "welcome is complete", need - set(w))
            print("          welcome", len(json.dumps(w, ensure_ascii=False).encode()) // 1024, "KB,", len(w["entities"]), "entities")
            await b.connect()
            check(await a.until(lambda: b.id in a.ent), "the other player appears")
            await a.set_hour(11)
            await rest_checks(http, a)
            for part in (movement(a, b), tired(a), doors_and_homes(a, b), sitting(a, b), social(a, b), friendship(http, a, b), shopping(a), people_and_quests(a), work_and_life(http, a), mayor(http, a, b), creation(http, a, b), free_house(http, a), defence(http, a), own_home(http), away(http)):
                try:
                    await part
                except Exception as e:           # a crashed section is a failure, the rest still runs
                    check(False, f"section crashed: {type(e).__name__}: {e}")
            st = await offline(a, b)
            left_at = time.time() - 0.5
            await asyncio.sleep(0.5)
            async with http.get(BASE + "/api/health") as r:
                health = await r.json()
            print("          tick:", health["tick"], health["parts"])
            clock0 = health["clock"]["absHours"]
            check(health["tick"]["avg_ms"] < 20, "average tick under 20 ms", health["tick"])
            seen_a = b.ent.get(a.id) or {}
            code = await asyncio.to_thread(srv.stop)
            check(code == 0, "graceful stop", code)
            print("Restart")
            srv.start()
            await srv.ready(http)
            await a.login()
            w = await a.connect()
            check(w["clock"]["absHours"] >= clock0 - 0.01, "clock goes on", (clock0, w["clock"]["absHours"]))
            # a task finished in the meantime may be paid at the login: then the books say so, to the coin
            with contextlib.closing(sqlite3.connect(tmp / "town.db")) as c:
                new = [e for (j,) in c.execute("SELECT batch_json FROM operations WHERE at > ?", (left_at,)) for e in json.loads(j).get("entries", [])]
            paid = sum(e[2] for e in new if e[1] == f"p:{a.pid}") - sum(e[2] for e in new if e[0] == f"p:{a.pid}")
            check(w["self"]["money"] == st["money"] + paid, "money kept", (st["money"], paid, w["self"]["money"]))
            check(all(w["self"]["items"].get(i, 0) >= n for i, n in st["items"].items()) and (paid or w["self"]["items"] == st["items"]), "things kept", (st["items"], w["self"]["items"]))
            check(w["self"]["name"] == "Проверка" and w["home"]["buildingId"] == a.home["buildingId"], "name and home kept")
            check(w["home"]["chest"]["money"] == 50, "chest kept", w["home"].get("chest"))
            check(any(m["text"] == "Привет, всем!" for m in w["recentChat"]), "chat history kept")
            check(w["board"]["title"] == "С Новым годом", "announcement kept", w["board"])
            st = {x["id"]: x["state"] for x in w["buildingStates"]}
            check(st.get("house_43") in ("construction", "built"), "building site kept", st)
            check(w["signs"] is not None, "signs of what is for sale", w.get("signs"))
            bed = SLOTS.interact(w["home"]["bed"])
            check(dist(w["self"]["pos"], [bed["x"], 0, bed["z"]]) < 2.5, "wakes up at home", (w["self"]["pos"], seen_a.get("pos")))
            e = next((e for e in w["entities"] if e["id"] == b.id), None)
            if CITY:                             # the first player has built a house and moved, the other lives out of sight
                await a.tp(step_out(front(home_of(b))))
                e = await a.until(lambda: a.ent.get(b.id))
            check(e and e["anim"] == "sleep", "the other player sleeps at home after the restart", e and (e["anim"], e["pos"]))
            inside = [e for e in w["entities"] if e["id"].startswith("n:")]
            # 41 or 42 = a guest of the town stays at the inn
            check((await a.where())["residents"] >= 40 and len(inside) >= 10, "40 residents after the restart, those in sight are sent", (len(inside), (await a.where())["residents"]))
            bad = [(e["id"], e["anim"], e["pos"]) for e in inside if not (e["anim"] in ("sit", "sleep") or PHYS.locate(*e["pos"])[0]
                                                                          or PHYS.ground(e["pos"][0], e["pos"][2], e["pos"][1] + 0.3) is not None)]
            check(not bad, "residents stand in valid places", bad)
            await a.close()
            await kill_test(srv, http)
            with contextlib.closing(sqlite3.connect(srv.db)) as c:
                ids = {str(x[0]) for x in c.execute("SELECT telegram_id FROM users")}
            leaks = [m for x in CLIENTS for m in x.msgs if any(i in json.dumps(m) for i in ids)] + LEAKS
            check(not leaks, f"no Telegram id in any of {sum(x.heard for x in CLIENTS)} messages", leaks[:2])
            await damaged(srv, http)
    finally:
        if srv.proc.poll() is None:
            srv.proc.kill()
            srv.proc.wait()
    log = srv.log.read_text("utf-8", "replace")
    errs = log.count("Traceback")
    check(errs == 0, "no exceptions in the server log", f"{errs}, {srv.log}")
    if errs:
        i = log.index("Traceback")
        print(log[max(0, i - 300): i + 1800])
    bad = [n for ok, n in results if not ok]
    print(f"\n{len(results) - len(bad)} of {len(results)} checks passed" + (": FAILED " + "; ".join(bad) if bad else ""))
    if "--keep-log" not in sys.argv and not bad:
        shutil.rmtree(tmp, ignore_errors=True)
    else:
        print("kept:", tmp)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(asyncio.run(main()))
