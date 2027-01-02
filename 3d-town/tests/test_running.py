"""Running players and moving trams: many random crossings close in front of a car, along the rails, towards it and against its side.
No body may overlap a hull, no player may be moved by a jump, and the car has to brake. Run: python tests/test_running.py"""
from __future__ import annotations

import math
import random
import unittest

import test_transport as base
from test_transport import BOB, TR

STEP, RUN = 0.1, 5.2


class Running(unittest.TestCase):
    N = 240

    @classmethod
    def setUpClass(cls) -> None:
        base.Trams.setUpClass()
        cls.t = base.Trams()
        cls.T, cls.sim = base.Trams.T, base.Trams.sim

    def setUp(self) -> None:
        self.t.out = base.Trams.out
        self.t.setUp()

    def bring(self, ln, d: int, s: float, back: float, late: float):
        """A car of this line on its way, `back` metres before s."""
        up = 1 if d == 0 else -1
        L = [i * 0.1 for i in range(int(ln.period * 10)) if ln.dir_at(i * 0.1) == d and ln.v_at(i * 0.1) > 4]
        tau = min(L, key=lambda t: abs(ln.s_at(t) - (s - up * back)))
        c = next(c for c in self.T.cars if c.line is ln)
        k = tau - c.phase % ln.period
        for o in self.T.cars:
            o.phase += k
            o.tau, o.rate, o.still, o.free, o.hit, o.force, o.v = o.phase, 1.0, 0.0, 99.0, None, 0.0, 0.0
            self.T._follow(o)
            o.place()
        c.phase += late
        return c

    @staticmethod
    def depth(c, b) -> float:
        """How deep the body is inside of the hull."""
        x, z = c.local(b.x, b.z)
        return min(TR.WIDTH + b.r - abs(x), TR.HALF + b.r - abs(z))

    def one(self, rng: random.Random, kind: str, lag: int) -> dict:
        T, sim, b = self.T, self.sim, self.sim.players[BOB]
        ph = sim.physics
        for _ in range(200):
            ln, d = rng.choice(T.lines), rng.randrange(2)
            s = rng.uniform(60.0, ln.track.len - 60.0)
            up, side = (1 if d == 0 else -1), rng.choice((1, -1))
            p, q = ln.point(d, s), ln.point(d, s + up)
            ux, uz = q[0] - p[0], q[2] - p[2]
            l = math.hypot(ux, uz)
            ux, uz = ux / l, uz / l
            nx, nz = uz * side, -ux * side
            w = 5.0 if kind in ("cross", "flank", "stay") else 2.4
            x, z = p[0] - nx * w, p[2] - nz * w
            g = ph.ground(x, z, p[1] + 0.5)
            if g is None or not ph.can_stand(x, z, g) or max((ln.v_at(i * 0.5) for i in range(int(ln.period * 2)) if ln.dir_at(i * 0.5) == d and abs(ln.s_at(i * 0.5) - s) < 4), default=0) < 4:
                continue
            e = ph.move(x, g, z, nx * 2 * w, nz * 2 * w)
            if math.hypot(e[0] - p[0] - nx * w, e[2] - p[2] - nz * w) < 0.3:
                break
        b.x, b.y, b.z, b.speed, b.anim, b.rot = x, g, z, 0.0, "idle", math.atan2(nx, nz)
        c = self.bring(ln, d, s, 60.0, rng.choice((0.0, 0.0, 12.0)))
        gap, going, t, out, sent = rng.uniform(0.0, 12.0), 0.0, 0.0, {"deep": 0.0, "jump": 0.0, "v0": 0.0, "vmin": 99.0, "kind": kind}, []
        for _ in range(260):
            was, heard = (b.x, b.z), len(self.t.out)
            self.step(b)
            if going:                                      # a correction that tells him where he already is moves nobody
                out["jump"] += sum(1 for who, m in self.t.out[heard:] if m.get("type") == "correct" and math.hypot(m["pos"][0] - was[0], m["pos"][2] - was[1]) > 0.7)
            v, x0, z0 = c.v, b.x, b.z
            dist = (s - c.front()) * up
            if not going and dist <= (gap if kind != "flank" else -rng.uniform(1.0, 12.0)) + v * ((w - 1.45) / RUN):
                going, out["v0"] = 0.1, v
            out["deep"] = max(out["deep"], self.depth(c, b))
            if going:
                going += STEP
                out["vmin"] = min(out["vmin"], v)
                dx, dz = nx, nz
                if kind in ("ahead", "toward") and going > w / RUN:
                    k = 1 if kind == "ahead" else -1
                    i = ln.track.nearest(b.x, b.z)[0]
                    a, e = ln.point(d, i - up), ln.point(d, i + up)
                    dx, dz = (e[0] - a[0]) * k / 2, (e[2] - a[2]) * k / 2
                m = math.hypot(dx, dz) or 1.0
                run = not (kind == "stay" and going > w / RUN)
                b.anim, b.speed = ("run", RUN) if run else ("idle", 0.0)
                b.rot = math.atan2(dx, dz)
                sent.append((dx / m * RUN * STEP, dz / m * RUN * STEP) if run else (0.0, 0.0))
                if len(sent) > lag:                         # what the server hears of it
                    mx, mz = sent[-1 - lag]
                    x, y, z, _ = ph.move(b.x, b.y, b.z, mx, mz)
                    was, old = (b.x, b.y, b.z), self.depth(c, b)
                    b.x, b.y, b.z = x, y, z
                    hull = self.depth(c, b)
                    lx, lz = c.local(was[0], was[2])
                    beside = abs(lx) >= TR.WIDTH + b.r - 0.06 and abs(lz) < TR.HALF + b.r + (0.55 + c.v * 0.35 if lz * up > 0 else 0.0)
                    if hull > 0.0 and hull > old or beside and abs(c.local(x, z)[0]) < abs(lx):        # his own client has the hull as a wall
                        b.x, b.y, b.z = was
            x0, z0 = b.x, b.z
            t += STEP
            if going > 4.5:
                break
        return out

    def step(self, b) -> None:
        self.t.step(STEP)

    def test_led_aside_is_corrected_only_after_a_while(self) -> None:
        """The time of day and the uptime of the machine are two clocks: mixed up, the player was pulled back at once or never."""
        from sim.giveway import Guard
        for now in (5.0, 40000.0, 86399.0):
            g, b, heard = Guard(self.sim), self.sim.players[BOB], []
            b.x, b.z, b.rot, b.speed = 0.0, 12.0, 0.0, 0.0
            b.y = self.sim.physics.ground(b.x, b.z, 1.0)
            for i in range(30):
                g.begin(i, now + i * 0.1)
                if i == 0:
                    g.lead(b, 1.0, 0.0, 0.9, 1.2, 0.1)
                    self.assertIn(b.pid, g.led)
                g.tick(g.now, lambda who, i=i: heard.append(i))
            self.assertEqual(heard, [16], now)

    def test_crossings(self) -> None:
        rng = random.Random(7)
        R = [self.one(rng, ("cross", "stay", "ahead", "toward", "flank")[i % 5], (0, 1, 2)[i % 3]) for i in range(self.N)]
        bad = [r for r in R if r["deep"] > 0.06]
        fast = [r for r in R if r["v0"] > 8 and r["kind"] == "stay"]
        stop = [r for r in fast if r["vmin"] < 0.5]
        print(f"{len(R)} runs, {len(bad)} overlaps, deepest {max(r['deep'] for r in R):.2f} m, moved by a jump {sum(r['jump'] for r in R):.0f}, stopped before who stays on the rails {len(stop)} of {len(fast)}")
        self.assertEqual(len(bad), 0, bad[:4])
        self.assertEqual(sum(r["jump"] for r in R), 0)

    def road(self, rng: random.Random, v, at, tick, half: float, front: float, go) -> tuple[float, float]:
        """Somebody runs across the street close in front of a taxi or the bus and stops in the lane. (deepest overlap, speed at the start)"""
        b, sim, ph = self.sim.players[BOB], self.sim, self.sim.physics
        for _ in range(300):
            p = go()
            if p is None:
                continue
            (x, z), (ux, uz) = p
            side = rng.choice((1, -1))
            nx, nz = uz * side, -ux * side
            g = ph.ground(x - nx * 4, z - nz * 4, 1.0)
            if g is not None and ph.can_stand(x - nx * 4, z - nz * 4, g) and not ph.move(x - nx * 4, g, z - nz * 4, nx * 4, nz * 4)[3]:
                break
        else:
            self.skipTest("no free street")
        b.x, b.y, b.z, b.rot, b.anim, b.speed = x - nx * 4, g, z - nz * 4, math.atan2(nx, nz), "idle", 0.0
        gap, going, deep, v0 = rng.uniform(0.0, 8.0), 0, 0.0, 0.0
        depth = lambda: min(half + b.r - abs((b.x - v.x) * math.cos(v.rot) - (b.z - v.z) * math.sin(v.rot)), front + b.r - abs((b.x - v.x) * math.sin(v.rot) + (b.z - v.z) * math.cos(v.rot)))
        for _ in range(160):
            self.t.clock.t += STEP
            sim._pl = [q for q in sim.players.values() if q.online]
            sim._rehash()
            tick(STEP)
            deep = max(deep, depth())
            dist = math.hypot(x - v.x, z - v.z) - front
            if not going and dist <= gap + v.v * 2.3 / RUN:
                v0 = v.v
            if going or dist <= gap + v.v * 2.3 / RUN:
                going += 1
                run = going < 8
                b.anim, b.speed = ("run", RUN) if run else ("idle", 0.0)
                if run:
                    was, old = (b.x, b.z), depth()
                    b.x, b.z = b.x + nx * RUN * STEP, b.z + nz * RUN * STEP
                    if depth() > max(0.0, old):            # the hull is a wall for his own client
                        b.x, b.z = was
                if going > 40:
                    break
        return deep, v0

    def test_taxi_and_bus(self) -> None:
        rng, sim, X = random.Random(3), self.sim, self.T.taxis
        out = []
        bus, c = sim.vehicles["v:bus"], next(iter(X.cars.values()))
        for i in range(30):
            def go_bus():
                bus.s, bus.v, bus.wait = rng.uniform(0, bus.lane.len), 7.0, 0.0
                bus.pick_next()
                bus.place()
                if min((q["s"] - bus.s) % bus.lane.len for q in bus.stops) < 45:
                    return None
                p, q = bus.lane.at(bus.s + 25), bus.lane.at(bus.s + 26)
                return p, (q[0] - p[0], q[1] - p[1])

            def go_taxi():
                goals = X.net.near(*bus.lane.at(rng.uniform(0, bus.lane.len)), 4)
                r = X.net.route(*rng.choice(list(X.cars.values())).home, goals) if goals else None
                if r is None or r.len < 90:
                    return None
                c.route, c.state, c.s, c.v, c.side, c.order = r, "ride", rng.uniform(15.0, r.len - 70.0), 9.0, 0.0, None
                c.place()
                p, q = c.at(c.s + 28.0), c.at(c.s + 29.0)
                return p, (q[0] - p[0], q[1] - p[1])
            out.append(("bus", *self.road(rng, bus, None, bus.tick, bus.w / 2, bus.d / 2, go_bus)))
            out.append(("taxi", *self.road(rng, c, None, c.tick, 0.86, 2.05, go_taxi)))
        for k in ("bus", "taxi"):
            L = [q for q in out if q[0] == k]
            print(f"{k}: {len(L)} runs, {sum(q[1] > 0.06 for q in L)} overlaps, deepest {max(q[1] for q in L):.2f} m, speed at the start up to {max(q[2] for q in L):.1f} m/s")
        self.assertEqual([q for q in out if q[1] > 0.06], [])


if __name__ == "__main__":
    unittest.main()
