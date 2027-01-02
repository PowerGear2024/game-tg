"""Trams of the big city: python -X utf8 tests/test_transport.py"""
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
from sim import taxi as TX, tramline, transport as TR         # noqa: E402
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
        cls.clock = TR.time = TX.time = Clock()
        cls.sim = Sim(town, ph, Nav(solid, ph), PEOPLE, None)
        cls.T, cls.eco = cls.sim.transport, cls.sim.economy
        cls.out: list = []
        push = cls.sim.bus.push
        cls.sim.bus.push = lambda who, msg: (cls.out.append((who, msg)), push(who, msg))[1]

    def setUp(self) -> None:
        self.out.clear()
        for w in list(self.T.rides):
            self.T._release(self.T.rides[w])
        X = self.T.taxis
        for o in list(X.orders.values()):
            X._over(o)
        for r in list(X.rides.values()):
            X.release(r, "test")
        for c in X.cars.values():
            c.route, c.order, c.state, c.v, c.driver = None, None, "idle", 0.0, None
            c.edge, c.k = c.home
            c.place()
        for p, n in ((ANN, "Анна"), (BOB, "Борис")):
            b = self.sim.players[p] = PlayerBody(p, 0.0, 0.0, 0.0, name=n)
            b.online = True
            if self.eco.balance(f"p:{p}") < 500:
                self.eco.transfer("world", f"p:{p}", 500, "проверка")
        for c in self.T.cars:
            c.tau, c.rate, c.wait, c.free = c.phase, 1.0, 0.0, 99.0
        self.T.store.t["tickets"].clear()
        for p in (ANN, BOB):                               # not the first ride of a newcomer, that one is a present
            self.T.store.put("tickets", f"p:{p}", {"until": 0})
        for z in self.T.zones:
            z.hold.clear()
        self.T.led.clear()
        self.T.stats.update(dict.fromkeys(self.T.stats, 0))
        for c in self.T.cars:
            c.still, c.force, c.tries, c.gate = 0.0, 0.0, 0, 99.0
            c.over.clear()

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
        self.assertEqual(len(self.T.lines), 4)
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
        phases = [ln.offset for ln in self.T.lines]
        d, who = tramline.nearest_pass(self.T.lines, phases, 0.5)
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
    def paying(self, *people: int) -> None:
        """Their first free ride is long over."""
        for p in people:
            self.T.store.put("tickets", f"p:{p}", {"until": 0})

    def test_09_first_ride_is_free(self) -> None:
        w = f"p:{ANN}"
        self.T.store.drop("tickets", w)
        before = self.eco.balance(w)
        self.assertEqual(self.T.fare(w), 0)
        self.aboard()
        self.assertGreaterEqual(self.eco.balance(w), before, "the first ride is a present")   # a task may pay meanwhile
        self.assertGreater(self.T.fare(w), 0, "only the first one")

    def test_10_ride(self) -> None:
        self.paying(ANN)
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
        self.paying(BOB)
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
            self.step(450 if car.line.lights[0] else 150)      # a late car also waits at red lights and catches up at the end of the line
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

    # -- taxi
    def cabs(self, sec: float, until=None) -> float:
        """The cars drive inside of sim.vehicles, before the systems."""
        for i in range(int(sec * 10)):
            self.clock.t += 0.1
            self.sim._pl = [b for b in self.sim.players.values() if b.online]
            self.sim._rehash()
            self.sim.vehicles.tick(0.1)
            self.T.tick(0.1)
            if until and until():
                return i / 10
        self.assertIsNone(until, "has not happened in %s s: %s" % (sec, [(c.id, c.state, round(c.s), round(c.left), round(c.v, 1), round(c.free, 1), type(c.hit).__name__, round(c.blocked), round(c.side, 1), (round(c.x), round(c.z)),
                                                                          c.route and round(c._red())) for c in self.T.taxis.cars.values() if c.state != "idle"]))
        return sec

    def cab(self, pid: int, do: str, **k) -> list[dict]:
        n = len(self.out)
        self.T.handle(pid, {"type": "transport", "cmd": "taxi", "do": do, **k})
        return [m for w, m in self.out[n:] if w == ("player", pid)]

    def call(self, pid: int = ANN, at=(806.0, 380.0), to=(1040.0, 230.0)) -> dict:
        b = self.sim.players[pid]
        b.x, b.z = at
        b.y = self.sim.physics.ground(b.x, b.z, 99.0)
        q = self.cab(pid, "quote", to={"x": to[0], "z": to[1], "name": "Дом"})[-1]
        self.assertEqual(q.get("what"), "quote", q)
        return q

    def test_50_taxi_ride(self) -> None:
        """Price first, paid once, the car comes along the streets without a jump and brings the caller to the address."""
        X, eco, b = self.T.taxis, self.eco, self.sim.players[ANN]
        m0 = eco.balance(f"p:{ANN}")
        q = self.call()
        self.assertEqual(eco.balance(f"p:{ANN}"), m0, "a question costs nothing")
        self.assertGreater(q["price"], 4 * 6)
        self.assertEqual(q["price"], q["start"] + q["per100"] * math.ceil(q["m"] / 100))
        self.cab(ANN, "order", id=q["id"])
        self.cab(ANN, "order", id=q["id"])
        self.assertEqual(eco.balance(f"p:{ANN}"), m0 - q["price"])
        o = X.orders[f"p:{ANN}"]
        c, last, far = o.car, None, [0.0]

        def watch() -> bool:
            nonlocal last
            if last:
                far[0] = max(far[0], math.hypot(c.x - last[0], c.z - last[1]))
            last = (c.x, c.z)
            return o.state == "here"
        t1 = self.cabs(240, watch)
        self.assertLess(far[0], 1.9, "no jumps")
        self.assertLess(math.hypot(c.x - b.x, c.z - b.z), 30)
        b.x += 9
        self.cab(ANN, "board", car=c.id)
        self.assertEqual(X.rides, {}, "too far away to get in")
        b.x, b.y, b.z = X.spot(c)
        self.cab(ANN, "board", car=c.id)
        self.assertIn(f"p:{ANN}", X.rides)
        t2 = self.cabs(240, lambda: watch() or o.state == "there")
        self.assertLess(far[0], 1.9, "no jumps")
        self.cabs(20, lambda: not X.rides)
        self.assertLess(math.hypot(b.x - 1040, b.z - 230), 45)
        self.assertTrue(self.sim.physics.can_stand(b.x, b.z, b.y + 0.05))
        self.assertEqual(eco.balance(f"p:{ANN}"), m0 - q["price"])
        self.assertEqual(X.store.t["orders"], {})
        self.assertIsNone(b.tramcar)
        self.cabs(300, lambda: c.state == "idle")
        print("taxi: %d m, %d coins, came in %.0f s, ride %.0f s" % (q["m"], q["price"], t1, t2))

    def test_51_taxi_money_back(self) -> None:
        X, eco, w = self.T.taxis, self.eco, f"p:{ANN}"
        m0 = eco.balance(w)
        q = self.call()
        self.cab(ANN, "order", id=q["id"])
        self.cabs(3)
        self.cab(ANN, "cancel")
        self.cab(ANN, "cancel")
        self.assertEqual(eco.balance(w), m0, "cancelled on the way: everything back, once")
        q = self.call()
        self.cab(ANN, "order", id=q["id"])
        self.cabs(240, lambda: X.orders[w].state == "here")
        self.cabs(TX.HOLD + 5, lambda: w not in X.orders)
        self.assertEqual(eco.balance(w), m0 - q["start"], "not come: the start is kept")
        q = self.call()
        self.cab(ANN, "order", id=q["id"])
        self.sim.players[ANN].online = False
        self.cabs(2)
        self.assertEqual(eco.balance(w), m0 - q["start"])
        self.sim.players[ANN].online = True
        q = self.call()
        self.cab(ANN, "order", id=q["id"])
        X.orders.clear()                                   # the server dies here: only the rows of the orders are left
        for c in X.cars.values():
            c.order = None
        X._fresh = True
        self.cabs(0.2)
        self.assertEqual(eco.balance(w), m0 - q["start"])
        X._fresh = True
        self.cabs(0.2)
        self.assertEqual(eco.balance(w), m0 - q["start"], "only once")

    def test_52_taxi_trouble(self) -> None:
        """Somebody on the street is not run over and cannot stop the car for ever; hospital and lost connection aboard; out on the way."""
        X, b, bob = self.T.taxis, self.sim.players[ANN], self.sim.players[BOB]
        q = self.call()
        self.cab(ANN, "order", id=q["id"])
        o = X.orders[f"p:{ANN}"]
        c = o.car
        self.cabs(60, lambda: c.v > 6)
        x, z = c.at(c.s + 32)
        bob.x, bob.z, bob.y = x, z, c.y
        near = [99.0]

        def watch() -> bool:
            near[0] = min(near[0], math.hypot(bob.x - c.x, bob.z - c.z))
            return math.hypot(bob.x - x, bob.z - z) > 0.5
        self.cabs(60, watch)
        self.assertGreater(near[0], 2.0)
        bob.x, bob.z = 0.0, 11.0
        self.cabs(240, lambda: o.state == "here")
        b.x, b.y, b.z = X.spot(c)
        self.cab(ANN, "board", car=c.id)
        self.cabs(60, lambda: c.v > 6)
        self.say(ANN, "off")
        self.cabs(20, lambda: o.state == "there")
        self.say(ANN, "off")
        self.assertEqual(X.rides, {})
        for how in ("offline", "moved"):
            q = self.call()
            self.cab(ANN, "order", id=q["id"])
            o = X.orders[f"p:{ANN}"]
            c = o.car
            self.cabs(300, lambda: o.state == "here")
            b.x, b.y, b.z = X.spot(c)
            self.cab(ANN, "board", car=c.id)
            self.cabs(60, lambda: c.v > 6)
            if how == "offline":
                b.online = False
                self.cabs(0.3)
                self.assertTrue(self.sim.physics.can_stand(b.x, b.z, b.y + 0.05))
                b.online = True
            else:
                b.x, b.z = 0.0, 11.0
                self.cabs(0.3)
                self.assertEqual((b.x, b.z), (0.0, 11.0))
            self.assertEqual((X.rides, X.orders), ({}, {}))

    def test_52b_led_out_of_the_way(self) -> None:
        """Whoever a taxi leads aside is out of its whole way, also in a bend, and never in a wall."""
        X = self.T.taxis
        q = self.call()
        self.cab(ANN, "order", id=q["id"])
        c, keep = X.orders[f"p:{ANN}"].car, None
        left = total = 0
        at = c.route.len * 0.02
        while at < c.route.len - 8:
            c.s = at
            c.place()
            b = type("Stander", (), {"r": 0.25, "stop": lambda self: None})()
            b.x, b.z = c.at(c.s + 3.4)
            b.y = c.y
            X.aside(c, b)
            total += 1
            left += min(math.dist((b.x, b.z), c.at(c.s + k / 2)) for k in range(24)) < 1.3
            self.assertTrue(self.sim.physics.can_stand(b.x, b.z, b.y + 0.3))
            at += 2.0
        print(f"led aside at {total} places, still in the way at {left}")
        self.cab(ANN, "cancel")
        self.assertLessEqual(left, total // 100)

    def test_53_red_light(self) -> None:
        X = self.T.taxis
        e, (k, rot) = next((e, L[0]) for e, L in X.net._lights.items() if L[0][0] > 45 and X.net.edges[e].a in X.net.used)
        c = X.cars["v:taxi1"]
        for off in range(24):
            c.edge, c.k, c.route = e, k - 40, None
            g = X.net.near(*X.net.nodes[X.net.edges[e].b], 3)
            j = next(j for j in X.net.out[X.net.edges[e].b] if j != X.net.edges[e].back)
            c.go([(0.0, j, X.net.edges[j].trim[0] + 8)], "back")
            s0 = c.route.lights[0][0]
            passed = []
            self.cabs(40, lambda: (c.s + TX.FRONT > s0 + 0.3 and not passed and passed.append(TX.signal(rot, self.clock.time()))) or c.route is None or c.s > s0 + 6)
            self.assertNotEqual(passed[0], "red", off)
            self.clock.t += 1.0
        self.assertTrue(g)

    def test_53b_cars_never_drive_through_each_other(self) -> None:
        """Seven taxis among a few busy corners for twenty minutes: hulls stay apart and nobody is stuck for good."""
        X, rng = self.T.taxis, random.Random(2)
        cars, now, wake, deep, trips, still, hop, jumps = list(X.cars.values()), 0.0, {}, [], 0, {}, {}, []
        for _ in range(12000):
            now += 0.1
            self.clock.t += 0.1
            self.sim._pl = []
            self.sim._rehash()
            self.sim.vehicles.tick(0.1)
            self.T.tick(0.1)
            for c in cars:
                hop[c.id], q = (c.x, c.z), hop.get(c.id, (c.x, c.z))
                jumps += [(c.id, round(math.dist(q, hop[c.id]), 2))] if c.state != "idle" and math.dist(q, hop[c.id]) > 1.5 else []     # an empty car nobody sees may be put back on its stand
                if c.state == "back":
                    wake[c.id] = now + rng.uniform(4, 30)
                    q = still.setdefault(c.id, [c.x, c.z, now])
                    if math.hypot(c.x - q[0], c.z - q[1]) > 1.0:
                        still[c.id] = [c.x, c.z, now]
                    self.assertLess(now - still[c.id][2], 150, [(k.id, k.state, round(k.x), round(k.z), round(k.s), round(k.left, 1), round(k.side, 1), round(k.free, 1), round(k.v, 1), type(k.hit).__name__, getattr(getattr(k.hit, "car", None), "id", None), round(k.blocked), k.tries, k.round[0] and k.round[0].id, k.route and round(k._red())) for k in cars if k is c or math.hypot(k.x - c.x, k.z - c.z) < 30])
                elif now > wake.get(c.id, 0.0):
                    still.pop(c.id, None)
                    h = rng.choice(((742, 412), (760, 395), (715, 415), (736, 450), (790, 375)))
                    g = X.net.near(h[0] + rng.uniform(-25, 25), h[1] + rng.uniform(-25, 25))
                    trips += bool(g and c.go(g, "back"))
            for i, a in enumerate(cars):
                for b in cars[i + 1:]:
                    d = TX.overlap(a, b, 0.0)
                    if d > 0.5:
                        deep.append((round(now), a.id, b.id, round(d, 2)))
        self.assertGreater(trips, 60)
        self.assertEqual(deep, [])
        self.assertEqual(jumps, [], "a car leaves from where it stands")
        for c in cars:                                     # back to their stands for the next test
            c.route, c.state, (c.edge, c.k), c.s, c.v, c.back, c.round = None, "idle", c.home, 0.0, 0.0, 0.0, (None, 0.0)
            c.side = c._kerb()
            c.place()

    def test_53c_a_parked_taxi_makes_way(self) -> None:
        """A street too narrow to pass: the free taxi that stands there leaves for the stand of the other one, and the other one gets through."""
        X = self.T.taxis
        a, b = X.cars["v:taxi1"], X.cars["v:taxi2"]
        homes, width = (a.home, b.home), {}
        i = b.home[0]
        e = X.net.edges[i]
        for j in (i, e.back):
            if j is not None and j >= 0:
                width[j] = X.net.edges[j].w, X.net.edges[j].off
                X.net.edges[j].w, X.net.edges[j].off = 3.2, 0.7     # as in the lane by the station
        try:
            for c, k in ((a, b.home[1] - 14), (b, b.home[1])):
                c.edge, c.k, c.route, c.state, c.side = i, k, None, "idle", 0.0
                c.place()
            goal = a.home
            self.assertTrue(a.go([(0.0, *goal)], "back"))
            at = (b.x, b.z)
            self.cabs(240, lambda: a.state == "idle" or math.dist((a.x, a.z), at) > 60)
            self.assertGreater(math.dist((b.x, b.z), at), 5, "the parked car has left")
            self.assertEqual(b.home, homes[0])
            self.assertEqual(a.home, homes[1], "and nobody has lost a stand")
        finally:
            for j, wo in width.items():
                X.net.edges[j].w, X.net.edges[j].off = wo
            for c, h in zip((a, b), homes):
                c.home = h
                c.route, c.state, (c.edge, c.k), c.s, c.v, c.back, c.round = None, "idle", h, 0.0, 0.0, 0.0, (None, 0.0)
                c.side = c._kerb()
                c.place()

    def test_54_taxi_shift(self) -> None:
        """A player at the wheel gets a player's call, drives by gas and brake, and is paid by the rules of a shift."""
        X, w = self.T.taxis, f"p:{BOB}"
        b = self.sim.players[BOB]
        q = self.call()
        c = X._free_car(806.0, 380.0)
        b.x, b.y, b.z = X.spot(c, True)
        self.cab(BOB, "shift", car=c.id)
        self.assertIsNotNone(c.driver)
        m0 = self.eco.balance(w)
        self.cab(ANN, "order", id=q["id"])
        o = X.orders[f"p:{ANN}"]
        self.assertIs(o.car, c)

        def drive() -> None:
            red = c._red() if c.route else 99
            stop = c.v * c.v / (2 * 2.2)
            t = -1 if c.route is None or c.left < stop + 1.2 or red < stop + 1.5 or c.v > c.route.limit(c.s) * 1.02 or c.free < stop + 3 else 1
            self.say(BOB, "ctl", t=t)
        self.cabs(300, lambda: drive() or o.state == "here")
        a = self.sim.players[ANN]
        a.x, a.y, a.z = X.spot(c)
        self.cab(ANN, "board", car=c.id)
        self.cabs(300, lambda: drive() or o.state == "there")
        self.say(ANN, "off")
        self.assertEqual(list(X.rides), [w])
        n = len(self.out)
        self.say(BOB, "leave")
        p = [m for to, m in self.out[n:] if m.get("what") == "pay"][-1]
        print("cab shift", p)
        self.assertEqual(p["trips"], 1)
        self.assertGreater(p["net"], 10)
        self.assertEqual(self.eco.balance(w), m0 + p["net"] - p.get("debt", 0))
        self.assertIsNone(c.driver)
        self.cabs(300, lambda: c.state == "idle")

    def test_55_trams_and_lights(self) -> None:
        """No car passes a red light: not by the timetable and not when it is late."""
        n = 0
        for ln in self.T.lines:
            for d in (0, 1):
                up = 1 if d == 0 else -1
                for q, rot in ln.lights[d]:
                    last = None
                    for i in range(int(ln.period * 10)):
                        tau = i * 0.1
                        s = (ln.s_at(tau) - q - up) * up if ln.dir_at(tau) == d else None
                        if s is not None and last is not None and last < 0 <= s:
                            n += 1
                            self.assertNotEqual(tramline.signal(rot, tau - ln.offset), "red", (ln.id, d, q, tau))
                        last = s
        self.assertGreaterEqual(n, 10)
        ln = self.T.lines[0]
        cars = [c for c in self.T.cars if c.line is ln]
        gap = math.remainder(self.clock.time() - self.T.now, 24.0)           # other checks have let the clock jump
        self.T.now += gap
        first: dict = {}
        for c in self.T.cars:                              # other checks have moved cars by hand
            j = first[c.line.id] = first.get(c.line.id, -1) + 1
            c.phase = c.tau = self.T.now + c.line.offset + j * tramline.HEADWAY
        now0 = self.T.now
        crossed = 0
        was: dict = {}
        for c in cars:
            c.tau = c.phase - 11.0                         # everybody is eleven seconds late
        for i in range(4000):
            self.step(0.1)
            if i < 20:
                continue                                   # set down at full speed, perhaps a metre before a red light: no brake helps there
            for c in cars:
                for d in (0, 1):
                    up = 1 if d == 0 else -1
                    for q, rot in ln.lights[d]:
                        s = (c.s - q - up) * up if c.dir == d else None
                        w = was.get((c.no, d, q))
                        if s is not None and w is not None and w < 0 <= s and s < 5:
                            crossed += 1
                            self.assertNotEqual(tramline.signal(rot, self.clock.time()), "red", (c.no, d, q, c.phase - c.tau))
                        was[c.no, d, q] = s
        self.assertGreater(crossed, 15)
        self.assertLess(max(c.phase - c.tau for c in cars), 0.2, "nobody stays late")
        self.assertGreater(self.T.now, now0)

    # -- cost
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
        self.assertLess(L[150], 0.0008)                    # the faster quarter: other programs of the PC disturb the rest


    # -- nothing may stop the trams for good
    def test_60_nobody_waits_on_the_rails(self) -> None:
        folk, T = self.sim.folk, self.T
        ln = T.lines[0]
        x, y, z = ln.point(0, 300.0)
        self.assertTrue(T.on_rails(x, z))
        self.assertEqual([s.p for m in folk._list for s in m.stays if s.p and not s.seat and T.on_rails(s.p[0], s.p[2])], [])
        rng = random.Random(4)
        for q in ln.stops:
            p = folk.beside(folk.free_near(rng, (q["x"], q["y"] if "y" in q else y, q["z"]), 6.0))
            self.assertFalse(T.on_rails(p[0], p[2]), q["name"])

    def stuck(self, body, ahead: float, sec: float) -> tuple:
        """Somebody stands `ahead` metres before a car that wants to leave its stop: how long does it stay? And where is he then?"""
        car = self.at_stop(stop=5)
        call = car.call[0]
        self.step(call.dep - car.tau % car.line.period - 1.0)
        p = car.line.point(0, car.front() + ahead)
        body.x, body.y, body.z = p
        t, s0 = 0.0, car.s
        while car.s - s0 < 4.0 and t < sec:
            self.step(0.1)
            t += 0.1
        return car, t

    def test_61_seven_metres(self) -> None:
        """The car needs 7 m to start: who stands between 5 and 7 m has to hear the bell too."""
        b = self.sim.players[BOB]
        car, t = self.stuck(b, 6.95, 60)
        self.assertLess(t, 15.0)
        self.assertTrue(any(m.get("cmd") == "bell" for _, m in self.out))
        self.assertGreater(abs(car.local(b.x, b.z)[0]), 1.5)

    def test_62_a_wreck(self) -> None:
        """Something that reacts to nothing at all: after a minute the tram goes all the same."""
        class Wreck:
            r, rot, speed = 1.0, 0.0, 0.0
        w = Wreck()
        rehash = self.sim._rehash

        def more() -> None:
            rehash()
            self.sim._hash.setdefault((int(w.x // 2), int(w.z // 2)), []).append(w)
        self.sim._rehash = more
        try:
            self.sim.players[BOB].x, _, self.sim.players[BOB].z = self.T.lines[0].point(0, self.T.lines[0].stops[5]["s"] + 30)
            self.sim.players[BOB].x += 12
            w.x, w.y, w.z = 0.0, 0.0, 0.0
            _, t = self.stuck(w, 5.0, 150)
        finally:
            self.sim._rehash = rehash
        self.assertGreater(t, 30.0)
        self.assertLess(t, 90.0)

    def test_63_one_broken_car(self) -> None:
        """A fault in one vehicle costs only its own turn; a taxi with no ground beside it finds no place instead of failing."""
        X, V = self.T.taxis, self.sim.vehicles
        L = list(V.values())
        seen = []

        def bad(dt: float) -> None:
            raise TypeError("test")
        L[0].tick, L[-1].tick = bad, lambda dt: seen.append(dt)
        try:
            V.tick(0.1)
        finally:
            del L[0].tick, L[-1].tick
        self.assertEqual(seen, [0.1])
        c = next(iter(X.cars.values()))
        ground = self.sim.physics.ground
        self.sim.physics.ground = lambda *a: None
        try:
            self.assertIsNone(X.spot(c))
        finally:
            self.sim.physics.ground = ground

    def test_64_late_at_the_station(self) -> None:
        """Three lines share one track at the station: late cars from both sides do not lock each other."""
        for i, c in enumerate(self.T.cars):
            c.phase += 20.0 + 9.0 * (i * 7 % 10)
        a = self.sim.players[ANN]
        p = self.T.lines[0].point(0, 80.0)
        a.x, a.y, a.z = p[0] + 9, p[1], p[2]
        worst = 0.0
        for _ in range(360):
            self.step(1.0)
            worst = max(worst, max(c.still for c in self.T.cars))
        self.assertLess(worst, 60.0)
        self.assertLess(max(c.late() for c in self.T.cars), 60.0)

    def fares(self, bots: list, rng: random.Random) -> int:
        """Players ride in taxis too, across the rails and along them. -> rides finished now"""
        X, done = self.T.taxis, 0
        for b in bots:
            w, o = f"p:{b.b.pid}", X.orders.get(f"p:{b.b.pid}")
            if o is None:
                if w not in X.rides and len(X.orders) < 5 and rng.random() < 0.02:
                    if self.eco.balance(w) < 200:
                        self.eco.transfer("world", w, 500, "проверка")
                    q = rng.choice(self.T.lines).stops
                    to = rng.choice(q)
                    for m in self.cab(b.b.pid, "quote", to={"x": to["x"], "z": to["z"], "name": "Дом"})[-1:]:
                        if m.get("what") == "quote":
                            self.cab(b.b.pid, "order", id=m["id"])
            elif o.state == "here" and o.car is not None:
                p = X.spot(o.car)
                if p:
                    b.b.x, b.b.y, b.b.z = p
                    b.at, b.to = (p[0], p[2]), p
                    self.cab(b.b.pid, "board", car=o.car.id)
            elif o.state == "there":
                self.say(b.b.pid, "off")
                done += w not in X.rides
        return done

    def test_64a_led_aside_in_mid_step(self) -> None:
        """Who is just stepping off a kerb on the rails is led aside like everybody else."""
        b, c = self.sim.players[BOB], self.T.cars[0]
        x, _, z = c.line.point(0, c.line.track.nearest(33.04, 411.1)[0])
        b.x, b.z = x, z
        b.y = self.sim.physics.ground(x, z, 1.0) + 0.36
        self.T._shove(c, b)
        self.assertGreater(math.hypot(b.x - x, b.z - z), 1.5)
        x, y, z = self.T.lines[0].point(1, 639.6 - 8.0)          # two tracks side by side: not from one on the other
        b.x, b.y, b.z = x, y, z
        self.T._shove(c, b)
        self.assertFalse(self.T.on_rails(b.x, b.z))

    def test_64b_ring_with_a_taxi(self) -> None:
        """A tram that waits for another tram stands at the side of a taxi: the taxi does not wait for it for ever."""
        c = next(c for c in self.T.taxis.cars.values())
        tram, old = self.T.cars[0], (c.hit, c.blocked, c.past)
        keep = tram.v
        try:
            tram.v, tram.open_side = 0.0, lambda: 0
            c.hit, c.past = tram.parts[0], (None, 0.0)
            c.blocked = 5.0
            c._clear()
            self.assertIsNone(c.past[0])
            c.blocked = 9.0
            c._clear()
            self.assertIs(c.past[0], tram)
            c.past, tram.open_side = (None, 0.0), lambda: 1  # at a stop he waits like everybody
            c._clear()
            self.assertIsNone(c.past[0])
        finally:
            (c.hit, c.blocked, c.past), tram.v = old, keep
            del tram.open_side

    def test_65_crowd_on_the_rails(self) -> None:
        """The whole town with 20 players who cross the rails and stand on them. TRAM_MINUTES=36 python tests/test_transport.py Trams.test_65_crowd_on_the_rails"""
        sim, T = self.sim, self.T
        mins = float(os.environ.get("TRAM_MINUTES", 3))    # 2 minutes = one hour of the town
        for p in (ANN, BOB):
            del sim.players[p]
        bots = [Walker(self, i, random.Random(i * 31 + int(os.environ.get("TRAM_SEED", 1)))) for i in range(20)]
        last: dict = {}
        top, held, trips, rng = 0.0, 0.0, 0, random.Random(7)
        for n in range(int(mins * 600)):
            self.clock.t += 0.1
            for b in bots:
                b.tick(0.1)
            if n % 10 == 0:
                trips += self.fares(bots[8:], rng)
            sim.tick(0.1)
            for c in T.taxis.cars.values():
                held = max(held, c.blocked)
            for c in T.cars:
                near = c.seen and any((p.x - c.x) ** 2 + (p.z - c.z) ** 2 < 100.0 ** 2 for p in sim._pl)
                if c.no in last and near:
                    self.assertLess(math.hypot(c.x - last[c.no][0], c.z - last[c.no][1]), 2.2, "no jump before the eyes of a player")
                if near:
                    last[c.no] = (c.x, c.z)
                else:
                    last.pop(c.no, None)
                top = max(top, c.still)
            if n % 3000 == 2999:
                print(f"{(n + 1) / 600:.0f} min, {(n + 1) / 10 / sim.clock.hour_seconds:.1f} h of the town, {len(sim.folk.active)} residents, late", sorted((round(c.late()) for c in T.cars), reverse=True), T.stats, flush=True)
        late = sorted((c.late() for c in T.cars), reverse=True)
        print(f"crowd: {mins:.0f} min, {len(sim.folk.active)} residents, latest {late[0]:.0f} s, longest stand without a reason {top:.0f} s, {trips} taxi rides, longest wait of a taxi {held:.0f} s", T.stats)
        for b in bots:
            del sim.players[b.b.pid]
        self.assertGreaterEqual(len(sim.folk.active), 40 if mins < 10 else 0)
        self.assertLess(late[0], 120.0)
        self.assertLess(top, 75.0)


class Walker:
    """A player near a stop: walks over the rails again and again, often stays on them; who is led aside waits a little or comes back at once. Eight of them never leave the two worst places."""
    HOT = ((916.0, 312.0), (25.0, 345.0))

    def __init__(self, t: Trams, i: int, rng: random.Random) -> None:
        self.t, self.i, self.rng, self.ph = t, i, rng, t.sim.physics
        b = self.b = t.sim.players[2000 + i] = PlayerBody(2000 + i, 0.0, 0.0, 0.0, name=f"Бот {i}")
        b.online = True
        self.stops = [(ln, d, q) for ln in t.T.lines for q in ln.stops for d in (0, 1)]
        self.new(True)
        b.location = (None, 0, None)

    def new(self, jump: bool = False) -> None:
        R = self.rng
        if jump or R.random() < 0.03:
            h = self.HOT[self.i % 2]
            self.near = min(self.stops, key=lambda q: math.hypot(q[2]["x"] - h[0], q[2]["z"] - h[1]) + R.random() * 3) if self.i < 8 else R.choice(self.stops)
            self.b.x, self.b.y, self.b.z = self.point()
        self.to, self.v, self.hold, self.at = self.point(), R.choice((1.4, 1.4, 3.0)), 0.0, (self.b.x, self.b.z)

    def point(self) -> tuple:
        ln, d, q = self.near
        R = self.rng
        for _ in range(30):
            s = max(8.0, min(ln.track.len - 8.0, q["s"] + R.uniform(-22, 22)))
            x, y, z = ln.point(d, s)
            a, e = ln.point(d, s - 1), ln.point(d, s + 1)
            l = math.hypot(e[0] - a[0], e[2] - a[2]) or 1.0
            off = R.uniform(-1.4, 1.4) if R.random() < 0.45 else R.choice((-1, 1)) * R.uniform(2.5, 7.0)
            x, z = x - (e[2] - a[2]) / l * off, z + (e[0] - a[0]) / l * off
            g = self.ph.ground(x, z, y + 0.5)
            if g is not None and self.ph.can_stand(x, z, g + 0.05):
                return x, g, z
        return x, y, z

    def tick(self, dt: float) -> None:
        b, R = self.b, self.rng
        if getattr(b, "tramcar", None) is not None:        # in a taxi
            self.at = (b.x, b.z)
            self.to = (b.x, b.y, b.z)
            return
        if math.hypot(b.x - self.at[0], b.z - self.at[1]) > 0.3:          # led aside
            self.to, self.hold = (b.x, b.y, b.z), 0.0 if R.random() < 0.3 else R.uniform(3, 40)
        dx, dz = self.to[0] - b.x, self.to[2] - b.z
        l = math.hypot(dx, dz)
        if l < 0.15:
            self.hold -= dt
            b.anim = "idle"
            if self.hold <= -1.0:
                self.hold = R.choice((3, 8, 20, 60, 150))
            elif self.hold <= 0.0:
                self.new()
        else:
            k = min(1.0, self.v * dt / l)
            x, z = b.x + dx * k, b.z + dz * k
            g = self.ph.ground(x, z, b.y + 0.5)
            if g is not None and self.ph.can_stand(x, z, b.y + 0.3):
                b.x, b.y, b.z, b.anim = x, g, z, "walk"
            else:
                self.new()
        self.at = (b.x, b.z)


if __name__ == "__main__":
    unittest.main(verbosity=1)
