"""The metro: python -X utf8 tests/test_metro.py"""
from __future__ import annotations

import json
import math
import os
import pathlib
import random
import shutil
import subprocess
import sys
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "backend"))
sys.path.insert(0, os.path.join(ROOT, "tests"))
import cityworld                                  # noqa: E402
from test_mayor import PEOPLE                     # noqa: E402
from sim import metro as M, taxi as TX, transport as TR         # noqa: E402
from sim.sim import PlayerBody, Sim               # noqa: E402
from world.nav import Nav                         # noqa: E402
from world.physics import Physics                 # noqa: E402

ANN, BOB = 901, 902


class Clock:
    def __init__(self) -> None:
        self.t = 1000.0

    def monotonic(self) -> float:
        return self.t

    def perf_counter(self) -> float:
        return time.perf_counter()

    def time(self) -> float:
        return 1_800_000_000.0 + self.t


class Metro(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        solid, town = cityworld.load(os.path.join(ROOT, "shared", "world"))
        ph = cls.ph = Physics(solid)
        cls.clock = TR.time = TX.time = M.time = Clock()
        cls.sim = Sim(town, ph, Nav(solid, ph), PEOPLE, None)
        cls.T, cls.eco, cls.M = cls.sim.transport, cls.sim.economy, cls.sim.transport.metro
        cls.out: list = []
        push = cls.sim.bus.push
        cls.sim.bus.push = lambda who, msg: (cls.out.append((who, msg)), push(who, msg))[1]

    def setUp(self) -> None:
        self.out.clear()
        for w in list(self.T.rides):
            self.T._release(self.T.rides[w])
        self.M.busy.clear()
        for p, n in ((ANN, "Анна"), (BOB, "Борис")):
            b = self.sim.players[p] = PlayerBody(p, 0.0, 0.0, 0.0, name=n)
            b.online = True
            if self.eco.balance(f"p:{p}") < 500:
                self.eco.transfer("world", f"p:{p}", 500, "проверка")

    # -- helpers
    def step(self, sec: float = 0.1, each=None) -> None:
        for _ in range(max(1, round(sec * 10))):
            self.clock.t += 0.1
            self.sim._pl = [b for b in self.sim.players.values() if b.online]
            self.sim._rehash()
            self.T.tick(0.1)
            if each:
                each()

    def say(self, pid: int, cmd: str, **k) -> list[dict]:
        n = len(self.out)
        self.T.handle(pid, {"type": "transport", "cmd": cmd, **k})
        return [m for w, m in self.out[n:] if w == ("player", pid)]

    def walk(self, b, st, x: float, z: float, step: float = 0.12) -> float:
        """Straight on to a place in the frame of the station -> metres that are missing."""
        for _ in range(900):
            X, _y, Z = st.world(x, 0, z)
            d = math.hypot(X - b.x, Z - b.z)
            if d < 0.15:
                break
            k = min(1.0, step / d)
            n = self.ph.move(b.x, b.y, b.z, (X - b.x) * k, (Z - b.z) * k)
            if math.hypot(n[0] - b.x, n[2] - b.z) < 1e-4:
                break
            b.x, b.y, b.z = n[:3]
        return math.hypot(X - b.x, Z - b.z)

    def put(self, b, hall, k: float = 0.0) -> None:
        b.x, b.y, b.z = hall.spot(k)
        b.tramcar = None

    def wait_train(self, hall, way=None):
        for _ in range(3000):
            self.step()
            for c in self.M.cars:
                if c.nth == 1 and (way is None or c.line is way) and hall in c.line.halls:
                    c.sync(self.M.clock())
                    if c.open_side() and self.M.hall_for(c) is hall:
                        return c
        self.fail("no train")

    def board(self, pid: int, c, door: int = 1) -> list[dict]:
        b = self.sim.players[pid]
        x, _, z, _ = c.world(1.9, TR.DOORS[door])
        b.x, b.z = x, z
        b.y = self.ph.ground(x, z, self.M.hall_for(c).y)
        return self.say(pid, "board", car=c.no, door=door)

    # -- the stations
    def test_01_all_there(self) -> None:
        self.assertEqual(len(self.M.stations), 8)
        self.assertEqual(len(self.M.halls), 11)
        self.assertEqual(len(self.M.ways), 6)
        for s in self.M.stations:
            print(f"  {s.name}: на {-s.plan['P']:.1f} м, залов {len(s.halls)}")
        for w in self.M.ways:
            print(f"  линия {w.number}/{w.way}: {w.len:.0f} м, {w.end:.0f} с, поездов {w.count}, знаки {w.sign}")

    def test_02_way_down(self) -> None:
        for s in self.M.stations:
            b = self.sim.players[ANN]
            p = s.plan
            b.x, y, b.z = s.world(0.3, 0, 4.6)
            b.y = self.ph.ground(b.x, b.z, y + 1.5)
            self.assertLess(self.walk(b, s, 0.3, p["gate"] + 0.6), 0.2, s.name)
            self.assertAlmostEqual(b.y - s.y, p["V"], delta=0.05)
            self.assertGreater(self.walk(b, s, 0.3, p["gate"] - 2), 1.5, s.name)       # the turnstile holds
            self.assertLess(self.walk(b, s, 0.3, p["gate"] + 0.6), 0.2, s.name)
            self.clock.t += 2
            had = self.eco.balance(f"p:{ANN}")
            m = self.say(ANN, "metro", do="gate")
            self.assertEqual(m[0]["cmd"], "metro", m)
            self.assertEqual(had - self.eco.balance(f"p:{ANN}"), 10)
            self.assertEqual(self.say(ANN, "metro", do="gate"), [])                     # a double tap does nothing
            for h in s.halls:
                if h.hx:
                    self.assertLess(self.walk(b, s, 0.0, p["gate"] - 2.8), 0.3, h.name)
                    self.assertLess(self.walk(b, s, h.hx, p["gate"] - 2.8), 0.3, h.name)
                self.assertLess(self.walk(b, s, h.hx, p["z2"] + 0.8), 0.3, h.name)
                self.assertLess(self.walk(b, s, h.hx, p["z3"] - 0.5), 0.3, h.name)
                self.assertAlmostEqual(b.y, h.y, delta=0.05)
                self.assertLess(self.walk(b, s, h.hx + 3, p["zb"] + 1), 0.3, h.name)
                self.assertIs(self.M.hall_of(b.x, b.y, b.z), h)
                # back up
                self.assertLess(self.walk(b, s, h.hx, p["z3"] - 1), 0.3)
                self.assertLess(self.walk(b, s, h.hx, p["z2"] + 0.8), 0.3)
                self.assertLess(self.walk(b, s, h.hx, p["gate"] - 2.8), 0.3)
            self.assertLess(self.walk(b, s, 0.3, p["gate"] - 0.8), 0.3)
            self.clock.t += 2
            had = self.eco.balance(f"p:{ANN}")
            m = self.say(ANN, "metro", do="gate")
            self.assertFalse(m[0]["in"])
            self.assertEqual(self.eco.balance(f"p:{ANN}"), had)                          # the way out costs nothing
            self.assertLess(self.walk(b, s, 0.3, 4.6), 0.3, s.name)
            self.assertAlmostEqual(b.y, self.ph.ground(b.x, b.z, s.y + 0.5), delta=0.05)

    def test_03_nobody_on_the_rails(self) -> None:
        R = random.Random(5)
        b = self.sim.players[ANN]
        for h in self.M.halls:
            s = h.st
            self.put(b, h)
            a = 0.0
            for i in range(1500):
                if i % 12 == 0:
                    a = R.random() * 6.283
                n = self.ph.move(b.x, b.y, b.z, math.sin(a) * 0.3, math.cos(a) * 0.3)
                b.x, b.y, b.z = n[:3]
                lx, lz = s.local(b.x, b.z)
                lx -= h.hx
                self.assertLess(abs(lx) if b.y < h.y + 2 else 0, M.HALF_P, h.name)
                self.assertGreaterEqual(b.y, h.y - 0.01)

    def test_04_street_is_whole(self) -> None:
        """Round the pavilion one walks on the pavement; a fall into the stairs from the side is not possible."""
        for s in self.M.stations:
            for x, z in ((3.0, -6), (-3.0, -6), (0, -8), (3, 2), (0, -20)):
                X, _, Z = s.world(x, 0, z)
                g = self.ph.ground(X, Z, self.ph.height(X, Z) + 1.5)
                if g is not None:
                    self.assertGreater(g, self.ph.height(X, Z) - 0.1, (s.name, x, z))

    # -- trains
    def test_10_timetable(self) -> None:
        for w in self.M.ways:
            self.assertGreaterEqual(w.period, w.end)
            last, v0 = None, 0.0
            for i in range(int(w.end * 20)):
                s = w.s_at(i / 20)
                if last is not None:
                    v = (s - last) * 20
                    self.assertGreaterEqual(v, -1e-6)
                    self.assertLess(v, M.VMAX + 0.1)
                    self.assertLess(abs(v - v0), 0.2)
                    v0 = v
                last = s
            for c, h in zip(w.calls, w.halls):
                x, y, z = w.point(c.s)
                lx, lz = h.st.local(x, z)
                self.assertAlmostEqual(abs(lx - h.hx), M.TRACK, delta=0.05)
                self.assertAlmostEqual(lz, h.zm, delta=0.05)
                self.assertAlmostEqual(y, h.y - TR.FLOOR, delta=0.02)
                for g in (w.s_at(c.arr + 0.01), w.s_at(c.dep - 0.01)):
                    self.assertAlmostEqual(g, c.s, delta=0.01)

    def test_11_faster_than_walking_and_tram(self) -> None:
        w = self.M.ways[2]
        t = w.calls[-1].arr - w.calls[0].dep
        d = w.calls[-1].s - w.calls[0].s
        print(f"  Исторический музей — Салтовская: {d:.0f} м за {t:.0f} с, {d / t * 3.6:.0f} км/ч вместе с остановками")
        self.assertGreater(d / t * 3.6, 30)

    def test_20_ride(self) -> None:
        h = self.M.halls[0]
        w = self.M.ways[0]
        b = self.sim.players[ANN]
        self.put(b, h)
        c = self.wait_train(h, w)
        m = self.board(ANN, c)
        self.assertEqual(m[0]["cmd"], "ride", m)
        self.assertEqual(m[0]["paid"], 0)
        self.assertEqual(b.tramcar, c.no)
        self.assertIn("Двери", self.say(ANN, "off")[0]["text"] if not c.open_side() else "Двери")
        self.step(25)
        self.assertEqual(self.say(ANN, "off", door=1)[0]["type"], "toast")
        self.assertTrue(b.y < 0)
        t0 = self.clock.t
        while True:
            self.step()
            self.assertLess(self.clock.t - t0, 120)
            if c.open_side() and self.M.hall_for(c) is w.halls[1]:
                break
        m = self.say(ANN, "off", door=1)
        self.assertEqual(m[0]["cmd"], "off", m)
        self.assertIs(self.M.hall_of(b.x, b.y, b.z), w.halls[1])
        self.assertIsNone(b.tramcar)

    def test_21_last_station(self) -> None:
        w = self.M.ways[5]
        c = self.wait_train(w.halls[-2], w)
        self.board(ANN, c)
        self.assertEqual(self.sim.players[ANN].tramcar, c.no)
        self.step(90, lambda: None)
        b = self.sim.players[ANN]
        self.assertIsNone(b.tramcar)
        self.assertIs(self.M.hall_of(b.x, b.y, b.z), w.halls[-1])
        c = self.wait_train(w.halls[-1], w)
        self.assertIn("дальше", self.board(ANN, c)[0]["text"])

    def test_22_too_far(self) -> None:
        h = self.M.halls[0]
        c = self.wait_train(h)
        b = self.sim.players[ANN]
        b.x, b.y, b.z = h.st.x, h.st.y, h.st.z
        self.assertEqual(self.say(ANN, "board", car=c.no, door=1)[0]["type"], "toast")
        self.assertIsNone(getattr(b, "tramcar", None))
        for bad in (99, 100 + len(self.M.cars), -5, None, "1", True, 1e9):
            self.say(ANN, "board", car=bad, door=1)
            self.assertIsNone(getattr(b, "tramcar", None))

    def test_30_lost_in_a_tunnel(self) -> None:
        w = self.M.ways[0]
        c = self.wait_train(w.halls[0], w)
        self.board(ANN, c)
        b = self.sim.players[ANN]
        self.step(26)
        self.assertIsNone(self.M.hall_of(b.x, b.y, b.z))
        b.online = False
        self.step(0.3)
        self.assertIsNone(b.tramcar)
        self.assertIs(self.M.hall_of(b.x, b.y, b.z), w.halls[1])
        b.online = True
        self.step(3)
        self.assertIs(self.M.hall_of(b.x, b.y, b.z), w.halls[1])

    def test_31_restart_in_a_tunnel(self) -> None:
        w = self.M.ways[0]
        x, y, z = w.point((w.calls[0].s + w.calls[1].s) / 2)
        b = self.sim.players[ANN]
        b.x, b.y, b.z = x, y + 0.36, z
        self.step(2)
        self.assertIsNotNone(self.M.hall_of(b.x, b.y, b.z))
        self.assertTrue(any(m.get("why") == "rescue" for _, m in self.out))

    def test_32_moved_by_others(self) -> None:
        w = self.M.ways[1]
        c = self.wait_train(w.halls[0], w)
        self.board(ANN, c)
        self.step(22)
        b = self.sim.players[ANN]
        self.T._died(f"p:{ANN}")
        b.x, b.y, b.z = 460.0, 6.0, 330.0                      # the hospital takes him
        self.step(0.3)
        self.assertIsNone(b.tramcar)
        self.assertEqual((b.x, b.z), (460.0, 330.0))

    def test_33_no_money(self) -> None:
        s = self.M.stations[0]
        b = self.sim.players[BOB]
        have = self.eco.balance(f"p:{BOB}")
        self.eco.transfer(f"p:{BOB}", "world", have, "проверка")
        b.x, b.y, b.z = s.world(0, s.plan["V"], s.plan["gate"] + 0.6)
        m = self.say(BOB, "metro", do="gate")
        self.assertIn("10 монет", m[0]["text"])
        self.assertGreater(s.local(b.x, b.z)[1], s.plan["gate"])

    def test_34_indoors(self) -> None:
        h = self.M.halls[1]
        b = self.sim.players[ANN]
        self.put(b, h)
        self.assertTrue(self.M.below(b.x, b.y, b.z))
        self.assertTrue(self.sim.vitals._indoors(b))
        b.x, b.y, b.z = h.st.world(0, 0, 5)
        self.assertFalse(self.sim.vitals._indoors(b))

    def test_35_residents(self) -> None:
        """Noon: people on their way wait on the platform, get on, ride and get off."""
        h, w, folk = self.M.halls[2], self.M.ways[0], self.sim.folk
        old = self.sim.clock.abs_hours
        b = self.sim.players[ANN]
        self.put(b, h)
        seen, rode, left = set(), set(), set()

        def look() -> None:
            folk.tick(0.1)
            for n in folk.active.values():
                if n.label in ("Ждёт поезд", "Едет в метро", "Выходит из метро"):
                    (rode if getattr(n, "tramcar", None) is not None else seen).add(n.eid)
                    if n.label == "Выходит из метро":
                        left.add(n.eid)
                    if getattr(n, "tramcar", None) is None:
                        q = self.M.at(n.x, n.y, n.z)
                        self.assertIsNotNone(q, n.label)
        self.sim.clock.abs_hours += (12 - old) % 24
        folk._close.clear()
        self.M.folk.seen.clear()
        self.step(230, look)
        print(f"  жители: ждали {len(seen)}, ехали {len(rode)}, вышли {len(left)}")
        self.assertTrue(seen)
        self.assertTrue(rode)
        self.assertTrue(left)
        for n in list(folk.active.values()):
            folk._leave(n)

    def test_40_cost(self) -> None:
        w = self.M.ways[0]
        c = self.wait_train(w.halls[0], w)
        self.board(ANN, c)
        t = []
        for _ in range(300):
            self.step()
            a = time.perf_counter()
            self.M.tick()
            t.append(time.perf_counter() - a)
        t.sort()
        print(f"  такт метро {1000 * t[len(t) // 2]:.3f} мс, сообщение {len(json.dumps(self.M.net(), ensure_ascii=False))} байт")
        self.assertLess(t[len(t) // 4], 0.0005)

    def test_50_browser_same(self) -> None:
        node = shutil.which("node")
        if not node:
            self.skipTest("node")
        js = pathlib.Path(ROOT, "frontend", "js", "transport", "ways.js").as_uri()
        ts = [3.3, 21.7, 44.0, 77.7, 130.1, 181.5, 900.25, 86400.5]
        code = f"import {{ Way }} from {json.dumps(js)}; let s=''; for await (const c of process.stdin) s+=c; const [n,T]=JSON.parse(s); console.log(JSON.stringify(n.ways.map((d)=>{{const w=new Way(d,n); return T.map((t)=>{{const q=w.sAt(t), o=[0,0,0]; w.point(0,q,o); const [c,h]=w.callAt(t); return [q,...o,c[2],h?1:0];}});}})));"
        r = subprocess.run([node, "--input-type=module", "-e", code], input=json.dumps([self.M.net(), ts]), capture_output=True, text=True, encoding="utf-8", timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr[-600:])
        for w, L in zip(self.M.ways, json.loads(r.stdout)):
            for t, q in zip(ts, L):
                s = w.s_at(t)
                c, here = w.call_at(t)
                for a, b in zip(q, (s, *w.point(s), c.stop, int(here))):
                    self.assertAlmostEqual(a, b, delta=0.02)


if __name__ == "__main__":
    unittest.main(verbosity=1)
