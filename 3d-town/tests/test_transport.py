"""Trams of the big city: python -X utf8 tests/test_transport.py"""
from __future__ import annotations

import json
import math
import os
import pathlib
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
from sim import tramline, transport as TR         # noqa: E402
from sim.sim import PlayerBody, Sim               # noqa: E402
from world.nav import Nav                         # noqa: E402
from world.physics import Physics                 # noqa: E402

ANN, BOB = 901, 902


class Clock:
    """time.monotonic of the module runs with the simulated seconds."""
    def __init__(self) -> None:
        self.t = 1000.0

    def monotonic(self) -> float:
        return self.t

    def time(self) -> float:
        return 1_800_000_000.0 + self.t


class Trams(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        solid, town = cityworld.load(os.path.join(ROOT, "shared", "world"))
        ph = Physics(solid)
        cls.clock = TR.time = Clock()
        cls.sim = Sim(town, ph, Nav(solid, ph), PEOPLE, None)
        cls.T, cls.eco = cls.sim.transport, cls.sim.economy
        cls.out: list = []
        push = cls.sim.bus.push
        cls.sim.bus.push = lambda who, msg: (cls.out.append((who, msg)), push(who, msg))[1]

    def setUp(self) -> None:
        self.out.clear()
        for w in list(self.T.rides):
            self.T._release(self.T.rides[w])
        for p, n in ((ANN, "Анна"), (BOB, "Борис")):
            b = self.sim.players[p] = PlayerBody(p, 0.0, 0.0, 0.0, name=n)
            b.online = True
            if self.eco.balance(f"p:{p}") < 500:
                self.eco.transfer("world", f"p:{p}", 500, "проверка")
        for c in self.T.cars:
            c.tau, c.rate, c.wait, c.free = c.phase, 1.0, 0.0, 99.0
        self.T.store.t["tickets"].clear()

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

    def at_stop(self, line: int = 0, stop: int = 3):
        """A car that has just opened its doors at the stop."""
        ln = self.T.lines[line]
        q = next(c for c in ln.calls if c.stop == stop and c.dir == 0)
        car = min((c for c in self.T.cars if c.line is ln), key=lambda c: (q.arr - c.tau) % ln.period)
        self.step((q.arr - car.tau) % ln.period + TR.OPEN_IN + 0.2)
        self.assertTrue(car.open_side(), "doors are open")
        car.place()
        return car

    def stand_at(self, pid: int, car, door: int = 1):
        b = self.sim.players[pid]
        b.x, b.y, b.z = self.T._exit(car, car.open_side(), TR.DOORS[door])
        return b

    def aboard(self, pid: int = ANN, **k):
        car = self.at_stop(**k)
        b = self.stand_at(pid, car)
        ans = self.say(pid, "board", car=car.no, door=1)
        self.assertEqual(ans[0].get("cmd"), "ride", ans)
        return car, b

    # -- timetable
    def test_01_timetable(self) -> None:
        self.assertEqual(len(self.T.lines), 3)
        for ln in self.T.lines:
            self.assertEqual(ln.period % tramline.HEADWAY, 0)
            self.assertEqual(len([c for c in ln.calls if c.dir == 0]), len(ln.stops))
            for c in ln.calls:
                self.assertAlmostEqual(ln.s_at(c.arr + 1.0), c.s, delta=0.25)
                self.assertGreaterEqual(c.dep - c.arr, 6.0)
            v = max(ln.v_at(i * 0.5) for i in range(int(ln.period * 2)))
            self.assertLess(v, tramline.VMAX + 0.1)
            self.assertLess(abs(ln.s_at(ln.period - 0.01) - ln.s_at(0)), 0.1)
            for end in (ln.calls[0], next(c for c in ln.calls if c.stop == len(ln.stops) - 1)):
                self.assertEqual(end.side, ln.stops[end.stop]["side"], "the doors open to the shelter of the last stop")

    def test_02_cars_never_meet(self) -> None:
        d, who = tramline.nearest_pass(self.T.lines, [0.0, 40.0, 80.0], 0.5)
        self.assertGreater(d, 2.6, who)

    def test_03_bends(self) -> None:
        for ln in self.T.lines:
            for dir_ in (0, 1):
                p = [ln.point(dir_, i) for i in range(int(ln.track.len))]
                for a, b, c in zip(p, p[3:], p[6:]):
                    u, v = math.atan2(b[0] - a[0], b[2] - a[2]), math.atan2(c[0] - b[0], c[2] - b[2])
                    self.assertLess(abs(math.remainder(v - u, math.tau)), 3 / 5.0, (ln.id, dir_, b))

    def test_04_same_place_for_all(self) -> None:
        self.step(7.3)
        net = next(m for m in self.say(ANN, "hello") if m.get("cmd") == "net")
        import json
        size = len(json.dumps(net, separators=(",", ":"), ensure_ascii=False))
        print("net message", size // 1024, "KB")
        self.assertLess(size, 64_000)
        for row, c in zip(net["c"], self.T.cars):
            ln, k = net["lines"][net["cars"][c.no][1]], row[1] / 500
            run = [0]
            for d in ln["run"]:
                run.append(run[-1] + d)
            run = run[1:]
            i = int(k)
            s = run[i] + (run[(i + 1) % len(run)] - run[i]) * (k - i)
            self.assertAlmostEqual(s / 100, c.line.s_at(c.tau), delta=0.25)

    # -- rides
    def test_10_ride(self) -> None:
        before = self.eco.balance(f"p:{ANN}")
        car, b = self.aboard()
        self.assertEqual(self.eco.balance(f"p:{ANN}"), before - self.T.fare())
        self.assertTrue(self.T.take(ANN, "move", {"p": [0.2, 0, 1.0], "r": 1.0, "a": "walk", "car": car.no}))
        self.T.take(ANN, "move", {"p": [50, 0, 99], "r": 0, "a": "walk", "car": car.no})
        r = self.T.rides[f"p:{ANN}"]
        self.assertLess(abs(r.x), 1.2)
        self.assertLess(abs(r.z), 6.0)
        far = [0.0]

        def inside() -> None:
            lx, lz = car.local(b.x, b.z)
            self.assertLess(abs(lx), TR.WIDTH)
            self.assertLess(abs(lz), 7.0)
            far[0] = max(far[0], car.v)
        self.step(14, inside)
        self.assertGreater(far[0], 8.0)
        self.assertEqual(self.say(ANN, "off")[0]["type"], "toast", "the doors are shut on the way")
        q = car.call[0]
        while not car.open_side():
            self.step(0.1, inside)
        self.T.rides[f"p:{ANN}"].z = 0.5
        off = self.say(ANN, "off", door=1)[0]
        self.assertEqual(off["cmd"], "off")
        self.assertIsNone(b.tramcar)
        self.assertTrue(self.sim.physics.can_stand(b.x, b.z, b.y))
        self.assertGreater(abs(car.local(b.x, b.z)[0]), TR.WIDTH + 0.3)
        self.assertGreater(-q.side * car.local(b.x, b.z)[0], 0, "out on the side of the open doors")

    def test_11_ticket_is_paid_once(self) -> None:
        car, b = self.aboard()
        n = self.eco.balance(f"p:{ANN}")
        self.say(ANN, "board", car=car.no, door=1)
        self.say(ANN, "off", door=1)
        self.stand_at(ANN, car)
        self.assertEqual(self.say(ANN, "board", car=car.no, door=1)[0]["paid"], 0)
        self.assertEqual(self.eco.balance(f"p:{ANN}"), n)

    def test_12_no_coins(self) -> None:
        self.eco.transfer(f"p:{BOB}", "treasury", self.eco.balance(f"p:{BOB}") - 2, "проверка")
        car = self.at_stop(line=1, stop=6)
        self.stand_at(BOB, car)
        self.assertIn("Билет", self.say(BOB, "board", car=car.no, door=1)[0]["text"])
        self.assertEqual(self.eco.balance(f"p:{BOB}"), 2)
        self.assertNotIn(f"p:{BOB}", self.T.rides)
        self.eco.transfer("world", f"p:{BOB}", 500, "проверка")

    def test_13_far_away(self) -> None:
        car = self.at_stop()
        b = self.stand_at(ANN, car)
        b.x += 30
        self.assertEqual(self.say(ANN, "board", car=car.no)[0]["type"], "toast")
        self.assertEqual(self.T.rides, {})

    def test_14_seat(self) -> None:
        car, b = self.aboard()
        r = self.T.rides[f"p:{ANN}"]
        r.x, r.z = 0.3, 1.0
        self.assertEqual(self.say(ANN, "sit", seat=9)[0]["seat"], 9)
        self.assertEqual(b.anim, "sit")
        self.T.take(ANN, "move", {"p": [0, 0, 0], "r": 0, "a": "walk", "car": car.no})
        self.assertEqual(r.z, TR.SEATS[9][1], "who sits does not walk")
        self.assertTrue(self.T.take(ANN, "stand", {}))
        self.assertIsNone(r.seat)
        self.assertEqual(car.seats, {})

    def test_15_offline_and_moved(self) -> None:
        car, b = self.aboard()
        self.step(12)
        b.online = False
        self.step(0.2)
        self.assertEqual(self.T.rides, {})
        self.assertTrue(self.sim.physics.can_stand(b.x, b.z, b.y), "left beside the rails")
        car, b = self.aboard(BOB, line=2, stop=8)
        self.step(5)
        b.x, b.z = 0.0, 0.0                                # a new life at home
        self.step(0.1)
        self.assertEqual(self.T.rides, {})
        self.assertEqual((b.x, b.z), (0.0, 0.0))

    def test_16_death(self) -> None:
        """The body stays in the car until the new life; a driver's car goes on with the bot."""
        car, b = self.aboard()
        self.say(ANN, "sit", seat=0)
        b.anim = "sleep"
        self.sim.bus.emit("died", who=f"p:{ANN}", cause="thirst", summary={})
        self.step(14)
        self.assertEqual(b.anim, "sleep")
        self.assertEqual(car.seats, {})
        self.assertLess(math.hypot(b.x - car.x, b.z - car.z), 8.0)
        b.x, b.z = 0.0, 0.0
        self.step(0.1)
        self.assertEqual(self.T.rides, {})

    def test_17_same_rails_in_the_browser(self) -> None:
        """path.js and tramline.py must put a car at the same point."""
        node = shutil.which("node")
        if not node:
            self.skipTest("no node")
        net = self.T.net()
        want = [[ln.track.len, [[*ln.point(ln.dir_at(t), ln.s_at(t)), ln.s_at(t)] for t in range(0, int(ln.period), 7)]] for ln in self.T.lines]
        js = pathlib.Path(ROOT, "frontend/js/transport/path.js").as_uri()
        code = ("import{Line}from'%s';import fs from'fs';const[L,P]=JSON.parse(fs.readFileSync(0,'utf8'));"
                "console.log(JSON.stringify(L.map(d=>{const l=new Line(d,P[d.id]),r=[];for(let t=0;t<Math.floor(l.period);t+=7){const s=l.sAt(t);r.push([...l.point(l.dirAt(t),s,[0,0,0]),s])}return[l.len,r]})))") % js
        paths = {t["id"]: t["path"] for t in json.loads(pathlib.Path(ROOT, "shared/world/index.json").read_text("utf8"))["transit"] if t.get("path")}
        out = subprocess.run([node, "--input-type=module", "-e", code], input=json.dumps([net["lines"], paths]), capture_output=True, text=True, encoding="utf8", timeout=60)
        self.assertEqual(out.returncode, 0, out.stderr[-400:])
        worst = 0.0
        for (a, p), (b, q) in zip(want, json.loads(out.stdout)):
            self.assertAlmostEqual(a, b, 3)
            self.assertEqual(len(p), len(q))
            worst = max(worst, *(math.hypot(u[0] - v[0], u[2] - v[2]) for u, v in zip(p, q)))
        print("server and browser differ by at most %.3f m" % worst)
        self.assertLess(worst, 0.06)

    # -- people on the rails
    def test_20_brakes(self) -> None:
        for line, stop, ahead in ((0, 7, 45.0), (1, 8, 60.0), (2, 9, 30.0)):
            car = self.at_stop(line, stop)
            b = self.sim.players[ANN]
            x, y, z = car.line.point(car.dir, car.s + ahead * (1 if car.dir == 0 else -1))
            b.x, b.y, b.z = x, self.sim.physics.ground(x, z, y + 0.3), z
            self.step(3)
            near = [99.0]

            def look() -> None:
                near[0] = min(near[0], math.hypot(*[a - c for a, c in zip((b.x, b.z), car.world(0.0, tramline.HALF)[::2])]))
            self.step(16, look)
            self.assertLess(car.v, 0.1)
            self.assertGreater(near[0], 0.9)
            self.assertLess(near[0], 4.0)
            self.step(14)
            lx, _ = car.local(b.x, b.z)
            self.assertGreater(abs(lx), 1.5, "led aside after a while")
            self.assertGreater(car.late(), 5.0)
            late = car.late()
            b.x, b.z = car.x + 40, car.z + 40
            self.step(150)
            self.assertLess(car.late(), max(1.0, late - 12), "the delay is caught up")

    def test_21_sudden(self) -> None:
        """Steps in front of a car in full run: nobody is run over."""
        car = self.at_stop(0, 7)
        b = self.sim.players[ANN]
        b.x, b.y, b.z = car.x + 15, car.y, car.z + 15
        self.step(13)
        up = 1 if car.dir == 0 else -1
        self.assertGreater(car.v, 7.0)
        x, y, z = car.line.point(car.dir, car.s + 12.0 * up)
        b.x, b.y, b.z = x, self.sim.physics.ground(x, z, y + 0.3), z

        def out() -> None:
            lx, lz = car.local(b.x, b.z)
            self.assertFalse(abs(lx) < 1.0 and abs(lz) < 6.5, (lx, lz))
        self.step(5, out)

    # -- residents
    def test_25_residents(self) -> None:
        F, b = self.sim.folk, self.sim.players[ANN]
        F.tick_n = 0
        clock = self.sim.clock
        clock.abs_hours = 24 * 20 + 8.3 if hasattr(clock, "abs_hours") else 0
        ln = self.T.lines[0]
        q = ln.stops[6]
        b.x, b.z = q["x"] + 1.0, q["z"] + 1.0
        b.y = self.sim.physics.ground(b.x, b.z, 20.0)
        got, off, seen = set(), 0, 0
        for _ in range(2400):
            self.clock.t += 0.1
            self.sim.tick(0.1)
            now = {w for w in self.T.rides if w.startswith("n:")}
            off += len(got - now & got) and 0
            got |= now
            seen = max(seen, len(now))
            for w in now:
                r = self.T.rides[w]
                lx, lz = r.car.local(r.body.x, r.body.z)
                self.assertLess(abs(lx), 1.2)
        print("residents aboard in 4 minutes:", len(got), "at once", seen, "on their way now:", sum(m.dep is not None for m in F._list), "bodies", len(F.active))
        self.assertGreater(len(got), 0)
        for m in F._list:
            if m.body is not None and getattr(m.body, "tramcar", None) is None:
                self.assertNotIn(m.eid, self.T.rides)

    # -- driver
    def test_30_shift(self) -> None:
        car, b = self.aboard(line=0, stop=6)
        self.T.rides[f"p:{ANN}"].z = 5.0
        vit = self.sim.careers.tired
        self.sim.careers.tired = lambda w: 1.0
        try:
            self.assertEqual(self.say(ANN, "drive")[0]["cmd"], "ride")
            d = car.driver
            self.assertIsNotNone(d)
            self.step(4.5)
            for _ in range(3):
                goal = car.line.stops[d.goal]["s"]
                for _ in range(900):
                    left = (goal - car.s) * (1 if car.dir == 0 else -1)
                    want = 1 if left > car.v ** 2 / (2 * 1.6) + 1.0 else -1
                    self.say(ANN, "ctl", t=want if left > 0.5 or car.v > 0.2 else 0)
                    self.step(0.1)
                    if abs(left) < 2.5 and car.v < 0.05:
                        break
                self.assertEqual(self.say(ANN, "doors")[-1].get("what"), "stop", (car.s, goal, car.v))
                self.step(5)
            self.assertEqual(len(d.marks), 3)
            n = self.eco.balance(f"p:{ANN}")
            end = [m for m in self.say(ANN, "leave") if m.get("cmd") == "shift_end"][0]
            self.assertGreater(end["net"], 0, end)
            self.assertGreaterEqual(self.eco.balance(f"p:{ANN}"), n + end["net"])
            print("shift", end)
            self.assertIsNone(car.driver)
            s = car.s
            self.step(0.2)
            self.assertLess(abs(car.s - s), 0.5, "the bot goes on from the same place")
        finally:
            self.sim.careers.tired = vit

    def test_31_driver_goes_offline(self) -> None:
        car, b = self.aboard(line=1, stop=6)
        self.T.rides[f"p:{ANN}"].z = 5.0
        self.sim.careers.tired = lambda w: 1.0
        self.say(ANN, "drive")
        self.step(4.5)
        self.say(ANN, "ctl", t=1)
        self.step(5)
        self.assertGreater(car.v, 4)
        s = car.s
        b.online = False
        self.step(0.2)
        self.assertIsNone(car.driver)
        self.assertLess(abs(car.s - s), 3.0)
        self.step(60)
        self.assertGreater(abs(car.s - s), 50, "the bot has taken over")

    def test_40_cost(self) -> None:
        ln = self.T.lines[0]
        for i in range(20):
            b = self.sim.players[1000 + i] = PlayerBody(1000 + i, 0.0, 0.0, 0.0, name="x")
            b.online = True
            p = ln.point(0, 60 + i * 85)
            b.x, b.y, b.z = p[0] + 9, p[1], p[2] + 9
        self.step(2)
        t, L = 0.0, []
        for _ in range(600):
            self.clock.t += 0.1
            self.sim._rehash()
            q = time.perf_counter()
            self.T.tick(0.1)
            L.append(time.perf_counter() - q)
        t, L = sum(L), sorted(L)
        print(f"median {L[300] * 1000:.3f} p95 {L[570] * 1000:.3f} max {L[-1] * 1000:.2f} ms")
        for i in range(20):
            del self.sim.players[1000 + i]
        print(f"tick with 20 players along the line: {t / 600 * 1000:.3f} ms, {sum(c.seen for c in self.T.cars)} cars seen")
        self.assertLess(L[300], 0.0008)


if __name__ == "__main__":
    unittest.main(verbosity=1)
