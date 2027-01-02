"""TOWN_WORLD=city: the whole city on the server (CONTRACT §24). Own server, own port, own database.
    python tests/test_world_city.py            the first run builds the navigation cache (1-2 minutes)
"""
import asyncio
import gzip
import json
import math
import os
import subprocess
import sys
import tempfile
import time
import types
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
import center  # noqa: E402

FOLDER = Path(center.folder(str(ROOT / "shared"), str(ROOT / "backend" / ".cache" / "center")))        # where the server plays: TOWN_CENTER=1 adds the real centre
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf8")

import aiohttp  # noqa: E402
from yarl import URL  # noqa: E402

PORT = int(os.environ.get("TEST_PORT", "8378"))
BASE = f"http://127.0.0.1:{PORT}"
bad = []


def check(ok, name, info=""):
    print(("  ok   " if ok else "  FAIL ") + name + (f"   [{info}]" if not ok else ""), flush=True)
    if not ok:
        bad.append(name)
    return bool(ok)


def guard_tests():
    """A broken module costs its own turn only."""
    print("Guard")
    from sim.bus import EventBus
    from sim.guard import Guard
    from sim.sim import Sim
    import logging
    logging.disable(logging.CRITICAL)
    calls = []

    def broken(*_):
        raise ValueError("x")

    class Part:
        def tick(self, dt):
            calls.append(dt)

    class Broken:
        tick = broken

    s = types.SimpleNamespace(guard=Guard(), _n=0, _sec=1.0, nav_budget=0.0, npcs={}, _systems=[Broken(), Part()],
                              clock=types.SimpleNamespace(tick=lambda dt: None, hours=lambda x: x), pets=type("P", (dict,), {"tick": lambda self, dt: calls.append(dt)})())
    for k in ("weather", "doors", "objects", "nav", "vehicles"):
        setattr(s, k, Part())
    s.social, s.parties = Broken(), types.SimpleNamespace(tick=broken)
    for k in ("_watch_players", "_lights", "_revokes", "_follow_homes", "_follow_holiday"):
        setattr(s, k, lambda *a: None)
    s._rehash = lambda: None
    for _ in range(3):
        Sim._step(s, 0.1)
    e = s.guard.errors
    check(e["social"] == 3 and e["broken"] == 3 and e["parties"] == 1 and set(e) == {"social", "broken", "parties"}, "errors are counted by name", dict(e))
    check(len(calls) == 3 * 6 + 1, "everything after the broken part had its turn", len(calls))
    check(len(s.guard._seen) == 3, "one full report for each place")
    bus = EventBus()
    bus.on("a", broken)
    bus.on("a", lambda **_: calls.append("bus"))
    bus.emit("a")
    check(calls[-1] == "bus" and bus.guard.errors["event a"] == 1, "a broken handler does not stop the others")
    logging.disable(logging.NOTSET)


class Client:
    def __init__(self, http, key):
        self.http, self.key, self.msgs, self.ent = http, key, [], {}

    async def open(self):
        async with self.http.post(BASE + "/api/auth/session", json={"devKey": self.key}) as r:
            token = (await r.json())["token"]
        self.ws = await self.http.ws_connect(URL(f"{BASE.replace('http', 'ws')}/ws?token={quote(token, safe='')}", encoded=True), max_msg_size=0)
        self.reader = asyncio.create_task(self._read())
        m = await self.wait(lambda m: m["type"] in ("create", "welcome"))
        if m["type"] == "create":
            await self.send(type="create", cmd="finish", name="Город " + self.key)
            m = await self.wait(lambda m: m["type"] == "welcome")
        self.w, self.pos = m, m["self"]["pos"]
        self.ent = {e["id"]: e["pos"] for e in m["entities"]}
        return m

    async def _read(self):
        async for m in self.ws:
            if m.type is aiohttp.WSMsgType.TEXT:
                d = json.loads(m.data)
                self.msgs.append(d)
                if d["type"] == "correct":
                    self.pos = d["pos"]
                elif d["type"] == "enter":
                    self.ent[d["entity"]["id"]] = d["entity"]["pos"]
                elif d["type"] == "leave":
                    self.ent.pop(d["id"], None)

    async def send(self, **m):
        await self.ws.send_str(json.dumps(m))

    async def wait(self, ok, sec=10.0, since=0):
        end = time.time() + sec
        while time.time() < end:
            for m in self.msgs[since:]:
                if ok(m):
                    return m
            await asyncio.sleep(0.03)
        return None

    async def ask(self, ok, **m):
        n = len(self.msgs)
        await self.send(**m)
        return await self.wait(ok, since=n)

    async def tp(self, to):
        await self.ask(lambda m: m["type"] == "correct", type="dev", cmd="tp", id=to)
        await asyncio.sleep(1.6)

    async def close(self):
        await self.ws.close()
        self.reader.cancel()


class Server:
    def __init__(self, db, world):
        env = {**os.environ, "DEV_MODE": "1", "TELEGRAM_BOT_TOKEN": "", "HOST": "127.0.0.1", "PORT": str(PORT), "TOWN_DB_PATH": str(db), "TOWN_WORLD": world,
               "DISCONNECT_GRACE": "0.5", "PYTHONIOENCODING": "utf-8"}
        self.log = open(str(db) + ".log", "ab")
        self.proc = subprocess.Popen([sys.executable, "server.py"], cwd=ROOT / "backend", env=env, stdout=self.log, stderr=subprocess.STDOUT)

    async def ready(self, http, sec=300):
        end = time.time() + sec
        while time.time() < end and self.proc.poll() is None:
            try:
                async with http.get(BASE + "/api/health") as r:
                    d = await r.json()
                    assert d["pid"] == self.proc.pid, "the port belongs to another server"
                    return d
            except aiohttp.ClientError:
                await asyncio.sleep(0.3)
        raise SystemExit("the server does not start, see " + self.log.name)

    async def stop(self, http):
        """Like a power cut after an autosave: what counts was written at once."""
        self.proc.kill()
        self.proc.wait()


async def files(http, health):
    print("Files")
    async with http.get(BASE + "/world/index.json") as r:
        index = await r.json()
        check(r.status == 200 and index["rev"] == health["worldHash"] and r.headers["Cache-Control"].endswith("no-cache"), "index with the hash of the city")
    name = "c_" + index["chunks"][len(index["chunks"]) // 2].replace(":", "_") + ".json"
    raw = (FOLDER / name).read_bytes()
    async with aiohttp.ClientSession(auto_decompress=False) as plain:
        async with plain.get(f"{BASE}/world/{name}?v={index['rev']}", headers={"Accept-Encoding": "gzip"}) as r:
            tag = r.headers["ETag"]
            check(gzip.decompress(await r.read()) == raw and "immutable" in r.headers["Cache-Control"], "a chunk is packed and kept for a year with the right v")
        async with plain.get(f"{BASE}/world/{name}?v=old", headers={"Accept-Encoding": "identity"}) as r:
            check(await r.read() == raw and "immutable" not in r.headers["Cache-Control"], "without gzip, with an old v: asks again")
        async with plain.get(f"{BASE}/world/{name}", headers={"If-None-Match": tag}) as r:
            check(r.status == 304, "304 when nothing changed")
        codes = []
        for u in ("../economy.json", "%2e%2e/economy.json", "arch/..%2f..%2fresidents.json", "area_svobody.json", "c_99_99.json", "arch/nobody.json"):
            async with plain.get(URL(f"{BASE}/world/{u}", encoded=True)) as r:
                codes.append(r.status)
        check(set(codes) == {404}, "nothing else is served", codes)


async def city(http, db):
    srv = Server(db, "city")
    try:
        health = await srv.ready(http)
        check(health["world"] == "city", "TOWN_WORLD=city starts")
        await files(http, health)
        print("Life in the city")
        a, b = Client(http, "citya"), Client(http, "cityb")
        w = await a.open()
        await b.open()
        home = w["home"]
        check(home["unit"].startswith("b_") and home["unit"] != b.w["home"]["unit"], "newcomers get different flats in real blocks", (home.get("unit"), b.w["home"].get("unit")))
        check(home["address"] and "кв." in home["address"], "address with the number of the flat", home["address"])
        await a.tp(home["bed"])
        d = await a.ask(lambda m: m["type"] == "dev_state", type="dev", cmd="state")
        check(d["location"][0] == home["buildingId"] and d["location"][2].startswith(home["unit"] + "/"), "stands in the own flat", d["location"])
        await b.tp(home["unit"] + "/door_flat")
        door = home["unit"] + "/door_flat"
        r = await b.ask(lambda m: m["type"] == "toast" or m["type"] == "door" and m["id"] == door, type="door", id=door)
        check(r and r["type"] == "toast", "a stranger cannot open the flat", r)
        await a.tp(door)
        r = await a.ask(lambda m: m["type"] == "door" and m["id"] == door, type="door", id=door)
        check(r and r["open"] == 1, "the owner opens his door", r)
        await a.tp("poi_sq_svobody")
        check(a.pos[1] > 4 and math.hypot(a.pos[0] - 496, a.pos[2] + 100) < 30, "Freedom Square lies on the hill", a.pos)
        await b.tp("poi_sq_svobody")
        me, other = f"p:{a.w['self']['id'].split(':')[-1]}", f"p:{b.w['self']['id'].split(':')[-1]}"
        check(other in a.ent and me in b.ent, "two players on the square see each other", (list(a.ent)[:5], other))
        await b.tp("poi_plaza")
        await asyncio.sleep(1.5)
        far = [i for i, p in a.ent.items() if math.hypot(p[0] - a.pos[0], p[2] - a.pos[2]) > 170]
        check(other not in a.ent and not far, "nobody further than 120 m is sent", far)
        async with http.get(BASE + "/api/health") as r:
            h = await r.json()
        check(not h["errors"], "no errors in the subsystems", h["errors"])
        await a.close()
        await b.close()
        await asyncio.sleep(1.5)
        await srv.stop(http)

        print("The same town as the quarter and back")
        srv = Server(db, "quarter")
        await srv.ready(http)
        a = Client(http, "citya")
        w2 = await a.open()
        check(w2["self"]["id"] == w["self"]["id"], "quarter: the owner of a flat of the city can enter")
        c = Client(http, "cityc")
        old = (await c.open())["home"]
        check(old["buildingId"].startswith(("house_", "pub_")), "quarter: a newcomer lives in the quarter", old["buildingId"])
        async with http.get(BASE + "/api/health") as r:
            h = await r.json()
        check(not h["errors"] and h["world"] == "quarter", "quarter: no errors", h["errors"])
        await a.close()
        await c.close()
        await asyncio.sleep(1.5)
        await srv.stop(http)
        srv = Server(db, "city")
        await srv.ready(http)
        a, c = Client(http, "citya"), Client(http, "cityc")
        again = (await a.open())["home"]
        check(again["unit"] == home["unit"], "city: the flat is still his", (home["unit"], again.get("unit")))
        check((await c.open())["home"]["bed"] == old["bed"], "city: who lived in the quarter keeps the home")
        await a.close()
        await c.close()
    finally:
        srv.proc.kill()


async def main():
    guard_tests()
    if (FOLDER / "index.json").exists():
        with tempfile.TemporaryDirectory(prefix="city_", ignore_cleanup_errors=True) as tmp:
            async with aiohttp.ClientSession() as http:
                await city(http, Path(tmp) / "town.db")
    else:
        print("no shared/world: only the guard was tested")
    print(f"{len(bad)} failed" if bad else "all passed")
    return bool(bad)


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
