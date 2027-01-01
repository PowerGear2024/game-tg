"""Town bus and the courier van. Both drive the lane given by world.bus.route, stop at bus stops / near the shops they serve,
keep a distance to each other and brake for anybody on the road. At night they wait at a terminal stop."""
from __future__ import annotations

import bisect
import math
import random
from typing import Any, Optional


class Lane:
    """Closed polyline with arc-length lookup."""

    def __init__(self, pts: list) -> None:
        self.p = [(float(a), float(b)) for a, b in pts]
        if self.p[0] == self.p[-1]:
            self.p.pop()
        self.s = [0.0]
        for a, b in zip(self.p, self.p[1:] + self.p[:1]):
            self.s.append(self.s[-1] + math.dist(a, b))
        self.len = self.s[-1]

    def at(self, s: float) -> tuple[float, float]:
        s %= self.len
        i = bisect.bisect_right(self.s, s) - 1
        a, b = self.p[i % len(self.p)], self.p[(i + 1) % len(self.p)]
        k = (s - self.s[i]) / max(1e-6, self.s[i + 1] - self.s[i])
        return a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k

    def nearest(self, x: float, z: float) -> tuple[float, float]:
        """(arc length, distance)"""
        best = (0.0, 1e9)
        for i, a in enumerate(self.p):
            b = self.p[(i + 1) % len(self.p)]
            dx, dz = b[0] - a[0], b[1] - a[1]
            q = dx * dx + dz * dz or 1e-9
            k = max(0.0, min(1.0, ((x - a[0]) * dx + (z - a[1]) * dz) / q))
            d = math.hypot(a[0] + dx * k - x, a[1] + dz * k - z)
            if d < best[1]:
                best = (self.s[i] + math.sqrt(q) * k, d)
        return best


class Part:
    """One circle of the hull: residents walk around it like around any other body."""

    __slots__ = ("x", "y", "z", "r", "rot", "speed")

    def __init__(self, r: float) -> None:
        self.x = self.y = self.z = self.rot = self.speed = 0.0
        self.r = r


class Vehicle:
    def __init__(self, sim: Any, vid: str, species: str, name: str, lane: Lane, size: tuple[float, float], vmax: float, hours: tuple[float, float]) -> None:
        self.sim, self.id, self.species, self.name, self.lane = sim, vid, species, name, lane
        self.w, self.d, self.vmax, self.hours = size[0], size[1], vmax, hours
        self.s = self.v = 0.0
        self.x = self.y = self.z = self.rot = 0.0
        self.stops: list[dict] = []          # {s, name, dwell, place}
        self.next: Optional[dict] = None
        self.wait = 0.0
        self.blocked = 0.0
        n = max(2, round(size[1] / size[0]))
        self.parts = [Part(size[0] / 2) for _ in range(n)]
        self.served: dict[str, int] = {}

    @property
    def on_duty(self) -> bool:
        return self.hours[0] <= self.sim.clock.hour < self.hours[1]

    def place(self) -> None:
        h = self.d * 0.32                    # wheelbase: the body lies on the chord between the axles
        (fx, fz), (bx, bz) = self.lane.at(self.s + h), self.lane.at(self.s - h)
        self.x, self.z = (fx + bx) / 2, (fz + bz) / 2
        self.rot = math.atan2(fx - bx, fz - bz)
        g = self.sim.physics.ground(self.x, self.z, self.y + 0.5)
        self.y = g if g is not None else 0.0
        sn, cs, k = math.sin(self.rot), math.cos(self.rot), len(self.parts)
        for i, p in enumerate(self.parts):
            o = (i + 0.5) / k * self.d - self.d / 2
            p.x, p.y, p.z, p.rot, p.speed = self.x + sn * o, self.y, self.z + cs * o, self.rot, self.v

    def pick_next(self) -> None:
        c = [q for q in self.stops if q is not self.next]
        self.next = min(c, key=lambda q: (q["s"] - self.s - 0.5) % self.lane.len) if c else None

    def _ahead(self) -> float:
        """Free metres of the road in front of the bumper."""
        sim, free = self.sim, 40.0
        reach = 5.0 + self.v * self.v / 5.0
        for o in sim.road_bodies(self.x, self.z, reach + self.d):
            if o in self.parts:
                continue
            dx, dz = o.x - self.x, o.z - self.z
            f = dx * math.sin(self.rot) + dz * math.cos(self.rot)
            if f < self.d * 0.35 or f > reach + self.d / 2 + 2:
                continue
            # position of the lane there, so that a curve does not matter
            lx, lz = self.lane.at(self.s + f)
            if math.hypot(o.x - lx, o.z - lz) < self.w / 2 + getattr(o, "r", 0.25) + 0.35:
                free = min(free, f - self.d / 2 - getattr(o, "r", 0.25) - 1.2)
        t = getattr(sim, "transport", None)
        if t is not None:                                  # who is on his way into the lane
            free = min(free, t.guard.ahead(self.x, self.z, self.y, self.rot, self.d / 2, self.v, self.w / 2 + 0.2, reach + 4.0)[0] - 1.2)
        return free

    def tick(self, dt: float) -> None:
        if self.wait > 0:
            self.v = 0.0
            self.wait -= dt
            if self.wait <= 0:
                if not self.on_duty:
                    self.wait = 5.0
                else:
                    self.pick_next()
            self.place()
            return
        want = self.vmax
        # slow down in bends
        a0, a1 = self.lane.at(self.s), self.lane.at(self.s + 6)
        turn = abs((math.atan2(a1[0] - a0[0], a1[1] - a0[1]) - self.rot + math.pi) % (2 * math.pi) - math.pi)
        want *= max(0.45, 1.0 - turn * 1.1)
        if self.next:
            left = (self.next["s"] - self.s) % self.lane.len
            if left < 0.25 or left > self.lane.len - 1.0:
                self.v = 0.0
                self.wait = self.next["dwell"]
                self.served[self.next["name"]] = self.served.get(self.next["name"], 0) + 1
                self.sim.bus.emit("vehicle_stop", vehicle=self.id, stop=self.next["name"], place=self.next.get("place"))
                return
            want = min(want, math.sqrt(2 * 1.6 * left) + 0.15)
        free = self._ahead()
        if free < 14:
            want = min(want, math.sqrt(max(0.0, 2 * 2.4 * free)))
        self.v += max(-6.0 * dt, min(1.8 * dt, want - self.v))
        self.v = max(0.0, self.v)
        if free <= 0.05:
            self.v = 0.0
        self.blocked = self.blocked + dt if self.v < 0.05 else 0.0
        if self.blocked > 6.0:
            self.blocked = 0.0
            self.sim.honk(self)
        step = self.v * dt
        t = getattr(self.sim, "transport", None)
        if t is not None and self.v > 0.2:
            step = min(step, t.guard.before(self.x, self.y, self.z, self.rot, self.d / 2, self.w / 2, self.v, dt))
        if self.next:
            step = min(step, (self.next["s"] - self.s) % self.lane.len)
        self.s = (self.s + step) % self.lane.len
        self.place()

    def full(self) -> dict:
        return {"id": self.id, "kind": "car", "name": self.name, "species": self.species, "model": self.species, "pos": [round(self.x, 3), round(self.y, 3), round(self.z, 3)],
                "rot": round(self.rot, 3), "anim": "idle" if self.v < 0.05 else "drive", "emo": "neutral", "flags": 0, "prop": None, "lookAt": None}


class Vehicles(dict):
    def __init__(self, sim: Any, world: dict) -> None:
        super().__init__()
        self.sim = sim
        route = (world.get("bus") or {}).get("route") or ()
        if len(route) < 3:
            return
        lane = Lane(route)
        rng = random.Random(sim.seed + 3)
        bus = Vehicle(sim, "v:bus", "bus", "Автобус", lane, (2.4, 7.5), 7.0, (6.0, 22.0))
        for q in world["bus"].get("stops", ()):
            s, _ = lane.nearest(q["x"], q["z"])
            bus.stops.append({"s": s, "name": q["name"], "dwell": 12.0, "place": q.get("poi")})
        van = Vehicle(sim, "v:van", "van", "Почтовый фургон", lane, (1.9, 4.6), 7.5, (7.0, 20.0))
        for b in sorted(p for p in sim.places.entry if p.startswith("pub_")):
            e = sim.places.entry[b]
            s, d = lane.nearest(e["x"], e["z"])
            clear = all(min((s - q["s"]) % lane.len, (q["s"] - s) % lane.len) > 14 for q in bus.stops + van.stops)
            if d < 45 and clear:
                van.stops.append({"s": s, "name": sim.places.label(b), "dwell": 14.0, "place": b})
        for v in (bus, van):
            if v.stops:
                self[v.id] = v
        if bus.stops:
            bus.s = (bus.stops[0]["s"] - 30) % lane.len
            bus.pick_next()
        if van.stops:
            q = van.stops[rng.randrange(len(van.stops))]
            van.s = q["s"]
            van.wait = 6.0
        if len(self) == 2 and min((bus.s - van.s) % lane.len, (van.s - bus.s) % lane.len) < 25:
            van.s, van.wait = (bus.s + lane.len / 2) % lane.len, 0.0
            van.pick_next()
        for v in self.values():
            v.place()

    def parts(self) -> list[Part]:
        t = getattr(self.sim, "transport", None)
        return [p for v in self.values() for p in v.parts] + (t.parts() if t is not None else [])

    def tick(self, dt: float) -> None:
        run = self.sim.guard.run                           # a fault in one car costs its own turn only
        for v in list(self.values()):
            run(v.id, v.tick, dt)

    def to_state(self) -> dict:
        return {k: {"s": v.s, "wait": v.wait, "next": v.next["s"] if v.next else None} for k, v in self.items()}

    def load_state(self, st: Optional[dict]) -> None:
        for k, d in (st or {}).items():
            v = self.get(k)
            if v:
                v.s, v.wait = d["s"], d["wait"]
                v.next = next((q for q in v.stops if q["s"] == d["next"]), None)
                if v.next is None:
                    v.pick_next()
                v.place()
