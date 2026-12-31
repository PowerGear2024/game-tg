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
from sim.objects import Slots, to_world          # noqa: E402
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
WORLD = json.loads((ROOT / "shared" / "world.json").read_text(encoding="utf-8"))
SLOTS = Slots(WORLD)
PHYS = Physics(WORLD)
BUILDINGS = {b["id"]: b for b in WORLD["buildings"]}
results: list[tuple[bool, str]] = []


def check(ok: Any, name: str, info: Any = "") -> bool:
    results.append((bool(ok), name))
    print(("  ok   " if ok else "  FAIL ") + name + (f"   [{info}]" if info != "" and not ok else ""), flush=True)
    return bool(ok)


class Server:
    def __init__(self, tmp: Path) -> None:
        self.db = tmp / "town.db"
        self.log = tmp / "server.log"
        self.proc: Optional[subprocess.Popen] = None

    def start(self) -> None:
        env = {**os.environ, "DEV_MODE": "1", "PORT": str(PORT), "HOST": "127.0.0.1", "TOWN_DB_PATH": str(self.db), "DISCONNECT_GRACE": "1.5",
               "SAVE_EVERY": "5", "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1", "SESSION_SECRET": ""}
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
        self.ent: dict[str, dict] = {}
        self.last_row: dict[str, list] = {}
        self.pos = [0.0, 0.0, 0.0]
        self.rot = 0.0

    async def login(self) -> "Client":
        async with self.http.post(BASE + "/api/auth/session", json={"initData": "", "devKey": self.key}) as r:
            d = await r.json()
        self.token, self.user = d["token"], d["user"]
        self.pid = self.user["telegramId"]
        self.id = f"p:{self.pid}"
        return self

    async def connect(self) -> dict:
        self.msgs.clear()
        self.ws = await self.http.ws_connect(URL(f"{BASE.replace('http', 'ws')}/ws?token={quote(self.token, safe='')}", encoded=True), max_msg_size=0)
        self.reader = asyncio.create_task(self._read())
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
            if t == "snap":
                for i, x, y, z, rot, anim, emo, flags, prop, look in d["e"]:
                    self.last_row[i] = [i, x, y, z, rot, anim, emo, flags, prop, look]
                    self.ent.setdefault(i, {"id": i}).update(pos=[x, y, z], rot=rot, anim=anim, emo=emo, flags=flags)
            elif t == "enter":
                self.ent[d["entity"]["id"]] = d["entity"]
            elif t == "leave":
                self.ent.pop(d["id"], None)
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

    async def ask(self, kind: str, answer: str, pred: Callable[[dict], bool] = lambda m: True, timeout: float = 4, /, **data: Any) -> Optional[dict]:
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


def find(kind: str, building: Optional[str] = None, **kw: Any) -> Optional[dict]:
    for i in SLOTS.items.values():
        if i["kind"] == kind and (building is None or i["b"] == building) and all(i.get(k) == v for k, v in kw.items()):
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
    for path in ("/", "/style.css", "/js/network.js", "/dev/serve.py"):
        async with http.get(BASE + path) as r:
            check(r.status == 200, f"GET {path}", r.status)
    for path in ("/js/..%2f..%2fbackend%2ftown.db", "/shared/../backend/auth.py", "/js/%2e%2e/%2e%2e/backend/auth.py"):
        async with http.get(URL(BASE + path, encoded=True)) as r:
            check(r.status == 404, f"traversal {path} -> 404", r.status)


async def movement(a: Client, b: Client) -> None:
    print("Movement")
    await a.tp("poi_plaza")
    await b.tp([a.pos[0] + 6, 0, a.pos[2]])
    d = free_dir(a.pos)
    p0 = list(a.pos)
    ok = await a.walk(d[0] * 2, d[1] * 2)
    seen = await b.until(lambda: dist(b.ent[a.id]["pos"], a.pos) < 0.15)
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
    bodies = {i: SimpleNamespace(hidden=i == 1, location=None, carry=None) for i in (1, 2)}
    fake = SimpleNamespace(sim=SimpleNamespace(entity_list=list, players=bodies), public=lambda i: {"id": f"p:{i}"})
    check([e["id"] for e in Actions.entities(fake)] == ["p:2"], "hidden bodies are not sent")


async def doors_and_homes(a: Client, b: Client) -> None:
    print("Doors, homes, beds")
    ha, hb = a.home["buildingId"], b.home["buildingId"]
    check(ha != hb and ha.startswith("house_3"), "two players got different player houses", (ha, hb))
    st = await a.where()
    await a.tp(ha)
    entry = next(d for d in BUILDINGS[ha]["doors"] if d["kind"] == "entry")
    m = await a.ask("door", "door", lambda m: m["id"] == entry["id"] and m["open"] == 1, id=entry["id"])
    check(m, "own door opens")
    m = await b.wait("door", lambda m: m["id"] == entry["id"] and m["open"] == 1)
    check(m, "the other client sees the door open")
    PHYS.set_door(entry["id"], 1.0)
    await asyncio.sleep(0.5)
    x, z, rot = to_world(BUILDINGS[ha], entry["x"], entry["z"], entry.get("rotY", 0))
    ok = await a.walk((x - math.sin(rot) * 1.3) - a.pos[0], (z - math.cos(rot) * 1.3) - a.pos[2], speed=2.0)
    st = await a.where()
    check(ok and st["location"][0] == ha, "walks into the own house through the door", (ok, st["location"], st["pos"]))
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
    m = await a.ask("use", "slot", lambda m: m["who"] == a.id, id=own)
    check(m and m["pose"] == "lie", "own bed allowed", m)
    check(await b.until(lambda: b.ent[a.id].get("anim") == "sleep", 3), "seen sleeping by the other client", b.ent[a.id].get("anim"))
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
    for bench in [i for i in SLOTS.items.values() if i["kind"] in ("bench", "busstop")][::9][:6]:
        await a.tp(bench["id"])
        m = await a.ask("use", "slot", lambda m: m["who"] == a.id, id=bench["id"], slot=0)
        if not m:
            continue
        tried += 1
        anim = await b.until(lambda: b.ent[a.id].get("anim") in ("sit", "sit_talk"), 3)
        taken = None
        if tried == 1:
            await b.tp(bench["id"])
            taken = await b.ask("use", "slot", lambda m: m["who"] == b.id, id=bench["id"], slot=0)
            check(taken is None or taken["slot"] != 0, "a taken place is not given twice", taken)
            await b.send("stand")
            await b.tp([b.pos[0], 0, b.pos[2]])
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
    await a.tp([a.pos[0] + 9, 0, a.pos[2]])
    m = await a.ask("use", "toast", id=bench["id"])
    check(m, "a bench cannot be used from afar", m)


async def social(a: Client, b: Client) -> None:
    print("Chat, DM, emotes, avatar")
    await a.tp("poi_plaza")
    await b.tp([a.pos[0] + 4, 0, a.pos[2]])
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
    look["hair"]["color"], look["skin"], look["outfits"]["spring"]["top"] = "#ff0000", "<script>", "bomb"
    n = len(b.msgs)
    await a.send("update_avatar", avatar=look, nickname="Проверка")
    m = await b.wait("player_updated", since=n)
    lk = m and m["player"]["look"]
    check(lk and lk["hair"]["color"] == "#ff0000" and lk["skin"][0] == "#" and lk["outfits"]["spring"]["top"] != "bomb" and m["player"]["name"] == "Проверка",
          "avatar update sanitised", lk)
    m = await a.ask("family_create", "family_update", name="Тестовы")
    check(m and m["family"]["name"] == "Тестовы", "family created", m)
    m = await b.ask("family_respond", "toast", familyId=m["family"]["id"], accept=True)
    check(m, "joining a family without an invitation refused", m)
    await a.send("family_invite", targetId=b.pid)
    inv = await b.wait("family_invite_received")
    m = await b.ask("family_respond", "family_update", familyId=inv and inv["familyId"], accept=True)
    check(m and len(m["family"]["members"]) == 2, "family invitation accepted", m)
    h = await b.wait("home", lambda m: m["buildingId"] == a.home["buildingId"], timeout=2)
    check(h, "family member moves into the family house", b.home)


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
    stove = find("stove", a.home["buildingId"])
    if check(stove, "a stove at home"):
        await a.tp(stove["id"])
        m = await a.ask("use", "cook", id=stove["id"])
        check(m and any(r["id"] == "omelette" and r["can"] for r in m["recipes"]), "stove offers recipes", m)
        m = await a.ask("cook", "inventory", lambda m: m["items"].get("omelette"), timeout=26, id=stove["id"], recipe="omelette")
        check(m and not m["items"].get("egg"), "omelette cooked from ingredients", m)
    sink = next(i for i in SLOTS.items.values() if i["b"] == a.home["buildingId"] and i["kind"] == "sink" and "wash" not in i["tags"])
    await a.tp(sink["id"])
    await a.ask("dev", "vitals", cmd="vitals", thirst=30)
    m = await a.ask("use", "vitals", lambda m: m["thirst"] > 60, id=sink["id"], timeout=5)
    check(m, "drinking from the tap", m)
    chest = find("chest", a.home["buildingId"]) or find("fridge", a.home["buildingId"])
    await a.tp(chest["id"])
    m = await a.ask("use", "chest", id=chest["id"])
    check(m, "own chest opens", m)
    m = await a.ask("chest", "chest", lambda m: m["money"] == 50, action="put", money=50)
    check(m, "money goes into the chest", m)


async def people_and_quests(a: Client) -> None:
    print("Residents and quests")
    check(sum(i.startswith("n:") for i in a.ent) == 40, "40 residents present", sum(i.startswith("n:") for i in a.ent))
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


async def work_and_life(http: aiohttp.ClientSession, a: Client) -> None:
    print("Work, guests, death")
    await a.set_hour(12)
    desk = next((i for i in SLOTS.items.values() if i["b"] == "pub_shop" and "anim:pickup" in i["tags"]), None)
    if check(desk, "a work place in the shop"):
        await a.tp(desk["id"])
        m0 = (await a.where())["money"]
        m = await a.ask("use", "act", lambda m: m["loop"], id=desk["id"])
        check(m, "shift started", [x for x in a.msgs[-8:] if x["type"] in ("toast", "act")])
        await a.send("dev", cmd="speed", x=20)
        await asyncio.sleep(6)
        await a.send("dev", cmd="speed", x=1)
        await a.send("stand")
        await asyncio.sleep(0.5)
        m1 = (await a.where())["money"]
        check(m1 > m0, "wage paid for the time at work", (m0, m1))
    tree = next((i for i in SLOTS.items.values() if i["kind"] == "wood"), None)
    await a.tp(tree["id"])
    m = await a.ask("use", "inventory", lambda m: m["items"].get("wood"), timeout=7, id=tree["id"])
    check(m, "gathering gives things", m)

    c = await Client(http, "carol").login()
    await c.connect()
    house = a.home["buildingId"]
    await a.tp(a.home["bed"])
    await c.tp(house)
    entry = next(d for d in BUILDINGS[house]["doors"] if d["kind"] == "entry")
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
    await c.ask("dev", "vitals", cmd="vitals", health=0.01, hunger=0, thirst=0)
    m = await c.wait("death", timeout=25)
    check(m and m["summary"], "no food and water -> death", m)
    p0 = list(c.pos)
    await c.send("move", p=[p0[0] + 0.3, p0[1], p0[2]], r=0, a="walk")
    m = await c.ask("use", "toast", id=a.home["bed"])
    check(m, "the dead do nothing", m)
    m = await c.ask("respawn", "respawned")
    bed = SLOTS.interact(c.home["bed"])
    check(m and dist(m["pos"], [bed["x"], 0, bed["z"]]) < 3, "a new life starts at home", m)
    await c.close()


PRODUCTION = """
import hashlib, hmac, json, sys, time, urllib.parse
sys.path.insert(0, "backend")
import auth
from sim.mayor import MAYOR_TG_ID, Mayor
is_mayor = lambda i: Mayor.is_mayor(None, i)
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
        check((await r.json())["user"]["telegramId"] == a.pid, "forged login fields change nothing")
    body, sig = a.token.rsplit(".", 1)
    bad = quote(body.replace(str(a.pid), str(boss_id)) + "." + sig, safe="")
    async with http.get(URL(f"{BASE}/ws?token={bad}", encoded=True)) as r:
        check(r.status == 401, "a token with the id replaced is refused", r.status)
    me = {"mayor": True, "pid": boss_id, "telegramId": boss_id, "who": f"p:{boss_id}", "from": boss_id, "id": 1, "role": "mayor"}
    await a.tp("w/board_hall")
    for cmd, extra in (("announce", {"title": "Взлом", "text": "Я мэр"}), ("approve", {}), ("reject", {}), ("build", {"buildingId": "house_43"}),
                       ("demolish", {"buildingId": "house_12"}), ("repaint", {"buildingId": "house_12", "style": {"wallColor": "#4f86a8"}}), ("unannounce", {}), ("list", {})):
        n = len(a.msgs)
        m = await a.ask("mayor", "toast", **{**me, "cmd": cmd, **extra})
        await asyncio.sleep(0.3)
        got = [x for x in a.msgs[n:] if x["type"] in ("mayor", "board", "building_state")]
        check(m and m["kind"] == "warn" and not got, f"forged mayor command refused: {cmd}", (m, got))
    look = {**a.welcome["self"]["look"], "mayor": True}
    n = len(b.msgs)
    await a.send("update_avatar", avatar=look, nickname="Проверка", mayor=True)
    m = await b.wait("player_updated", lambda m: m["player"]["id"] == a.id, since=n)
    check(m and "mayor" not in json.dumps(m), "no role through the profile", m)
    check("mayor" not in a.welcome["self"] and not a.welcome.get("mayor"), "no role in the welcome")

    boss = await Client(http, "mayor").login()
    w = await boss.connect()
    check(w["self"].get("mayor") is True, "the mayor has the flag")
    check(await b.until(lambda: b.ent.get(boss.id, {}).get("mayor") is True), "others see the flag")
    states = {x["id"]: x["state"] for x in w["buildingStates"]}
    check(states.get("house_43") == "plot", "empty plots are in the welcome", states)
    n, nb = len(b.msgs), len(boss.msgs)
    text = "Ёлка на площади <b>ждёт</b> всех!"
    await boss.send("mayor", cmd="announce", title="С Новым годом", text=text)
    m = await b.wait("board", since=n)
    check(m and m["title"] == "С Новым годом" and "ждёт" in m["text"], "the announcement reaches everybody", m)
    await a.send("dev", cmd="money", n=5000)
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
    await boss.close()


async def own_home(http: aiohttp.ClientSession) -> None:
    """Everything in a player's home answers from its approach point, on both floors."""
    print("Every thing at home, umbrella")
    check(not any(near_skin(o[k]) for i in range(30) for key, o in default_look(i)["outfits"].items() for k in ("topColor", "bottomColor")), "default clothes do not look like skin")
    c = None
    for key in ("dave", "erin", "frank", "gina", "hugo", "ivy", "jack", "kate", "liam", "mona", "nick"):
        c = await Client(http, key).login()
        await c.connect()
        if c.home["buildingId"] == "house_31":
            break
        await c.close()
        if c.home["buildingId"] > "house_31" and key == "nick":
            break
    house = c.home["buildingId"]
    if c.ws.closed:
        await c.connect()
    things = [i for i in SLOTS.items.values() if i["b"] == house and PHYS.locate(i["x"], i["y"] + 0.05, i["z"])[0] == house]
    far = []
    for i in things:
        await c.send("dev", cmd="vitals", energy=80, hunger=60, thirst=60, hygiene=60, warmth=80, health=100)
        await c.tp([i["x"], i["y"], i["z"]])
        n = len(c.msgs)
        await c.send("use", id=i["id"])
        end = time.time() + 2.5
        ok = None
        while time.time() < end and ok is None:
            for m in c.msgs[n:]:
                if m["type"] == "toast" and m["text"] in ("Подойдите ближе", "Здесь ничего нет"):
                    ok = False
                elif m["type"] in ("act", "slot", "chest", "cook", "wardrobe", "object", "shop") or m["type"] == "toast":
                    ok = True
            await asyncio.sleep(0.03)
        if not ok or abs(c.pos[1] - i["y"]) > 1.2:
            far.append((i["id"], i["level"], ok, c.pos, [m.get("text") for m in c.msgs[n:] if m["type"] == "toast"]))
        await c.send("stand")
        await asyncio.sleep(0.1)
    check(not far, f"{house}: all {len(things)} things usable, floors {sorted({i['level'] for i in things})}", far)
    w = await Client(http, "watcher").login()
    await w.connect()
    await c.tp("poi_plaza")
    await w.tp([c.pos[0] + 4, 0, c.pos[2]])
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
    await b.tp("poi_beach")
    st = await a.where()
    await a.close()
    bed = SLOTS.interact(a.home["bed"])
    ok = await b.until(lambda: b.ent.get(a.id, {}).get("anim") == "sleep" and dist(b.ent[a.id]["pos"], [bed["x"], 0, bed["z"]]) < 3, 8)
    check(ok, "after disconnect the body sleeps in its own bed", b.ent.get(a.id))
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
    srv = Server(tmp)
    srv.start()
    try:
        async with aiohttp.ClientSession() as http:
            print("server:", (await srv.ready(http))["status"], tmp)
            if v2:
                with contextlib.closing(sqlite3.connect(tmp / "town.db")) as c:
                    now = {t: c.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in v2}
                    looks = c.execute("SELECT COUNT(*) FROM users WHERE look_json IS NULL").fetchone()[0]
                check(now == v2 and looks == 0, "v2 database migrated without losses", (v2, now, looks))
            a, b = await Client(http, "alice").login(), await Client(http, "bob").login()
            w = await a.connect()
            need = {"self", "entities", "clock", "weather", "doors", "objects", "quests", "events", "recentChat", "online", "vitals", "home", "campaign"}
            check(need <= set(w), "welcome is complete", need - set(w))
            print("          welcome", len(json.dumps(w, ensure_ascii=False).encode()) // 1024, "KB,", len(w["entities"]), "entities")
            await b.connect()
            check(await a.until(lambda: b.id in a.ent), "the other player appears")
            await a.set_hour(11)
            await rest_checks(http, a)
            for part in (movement(a, b), tired(a), doors_and_homes(a, b), sitting(a, b), social(a, b), shopping(a), people_and_quests(a), work_and_life(http, a), mayor(http, a, b), own_home(http)):
                try:
                    await part
                except Exception as e:           # a crashed section is a failure, the rest still runs
                    check(False, f"section crashed: {type(e).__name__}: {e}")
            st = await offline(a, b)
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
            check(w["self"]["money"] == st["money"], "money kept", (st["money"], w["self"]["money"]))
            check(w["self"]["items"] == st["items"], "things kept", (st["items"], w["self"]["items"]))
            check(w["self"]["name"] == "Проверка" and w["home"]["buildingId"] == a.home["buildingId"], "name and home kept")
            check(w["home"]["chest"]["money"] == 50, "chest kept", w["home"].get("chest"))
            check(any(m["text"] == "Привет, всем!" for m in w["recentChat"]), "chat history kept")
            check(w["board"]["title"] == "С Новым годом", "announcement kept", w["board"])
            st = {x["id"]: x["state"] for x in w["buildingStates"]}
            check(st.get("house_43") in ("construction", "built"), "building site kept", st)
            bed = SLOTS.interact(w["home"]["bed"])
            check(dist(w["self"]["pos"], [bed["x"], 0, bed["z"]]) < 2.5, "wakes up at home", (w["self"]["pos"], seen_a.get("pos")))
            e = next((e for e in w["entities"] if e["id"] == b.id), None)
            check(e and e["anim"] == "sleep", "the other player sleeps at home after the restart", e and (e["anim"], e["pos"]))
            inside = [e for e in w["entities"] if e["id"].startswith("n:")]
            check(len(inside) == 40, "40 residents after the restart", len(inside))
            bad = [(e["id"], e["anim"], e["pos"]) for e in inside if not (e["anim"] in ("sit", "sleep") or PHYS.locate(*e["pos"])[0]
                                                                          or PHYS.ground(e["pos"][0], e["pos"][2], e["pos"][1] + 0.3) is not None)]
            check(not bad, "residents stand in valid places", bad)
            await a.close()
            check(await asyncio.to_thread(srv.stop) == 0, "graceful stop again")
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
