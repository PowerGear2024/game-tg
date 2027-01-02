"""Taxis of the big city. Owner: TRANSPORT. Streets and routes: roadnet.py.

Seven cars stand at their stands. A call: price first, then the coins, then a real car drives along the streets to the kerb next to the caller, waits for him, brings
him to the kerb next to the address and goes back. Cars are ordinary `v:*` vehicles (sim.vehicles), so everybody sees them; whoever rides is carried like in a tram.
Without a player at the wheel a bot drives (CONTRACT §26). A player at the wheel gets the calls of players first, then those of residents who are really on their way.

C->S  transport {cmd:"taxi", do: quote {to:{x,z,name?}|{place}} | order {id} | cancel | board {car} | out | shift {car} | places}
      aboard also: off (= out), ctl {t}, bell, leave (end of the shift)
S->C  transport {cmd:"taxi", what: quote {id, price, start, per100, m, eta, from, to} | state {state: none|coming|here|ride, car, eta, left, to, meet, price} | no {error} | job {...} | done {...}}
      transport {cmd:"ride", taxi:"v:taxi1", ...} | {cmd:"riders", taxi, r} | {cmd:"off"}     like the tram
Money: prices.services.taxi + taxi_100m per 100 m of the way, to the city, in one operation with the order; every order that does not reach its end because of the
car, the server or the caller's change of mind in time is paid back with an operation of its own, so nothing is paid back twice."""
from __future__ import annotations

import math
import secrets
import time
from typing import Any, Optional

from .ledger import Result, Store, fail, money_text, norm, ok, player_body, price_of
from .roadnet import RoadNet, Route, signal

COLOR = "#f2c230"
SIZE = (1.68, 3.86)
FRONT = 2.05                       # m from the middle to the bumper
SEATS = ((-0.36, -0.52, 0.0), (0.36, -0.52, 0.0), (-0.36, 0.06, 0.0))      # behind right, behind left, next to the driver; x to the left
WHEEL = (0.36, 0.06, 0.0)          # the driver sits on the left
FLOOR = 0.10
FLEET = ((23.0, -5.0), (40.0, 372.0), (480.0, 352.0), (560.0, -40.0), (400.0, 424.0), (1046.0, 200.0), (470.0, -150.0))       # the old square, station, Constitution sq., Freedom sq., Pavlivska sq., Saltivka, Nauky av.
GAS, BRAKE = 2.0, 2.6
HOLD, GONE = 90.0, 45.0            # s the car waits for the caller / an idle player driver loses the wheel
QUOTE = 90.0
PER_100 = 3
RANKS = ("Стажёр за рулём", "Таксист", "Знаток улиц", "Водитель первого класса", "Легенда таксопарка")


AIR = 0.12                         # m two cars keep between their hulls, whatever happens


def overlap(a: Any, b: Any, air: float = AIR) -> float:
    """How deep the hulls of two cars are in each other, metres; 0 = apart."""
    dx, dz = b.x - a.x, b.z - a.z
    if dx * dx + dz * dz > (math.hypot(a.w, a.d) / 2 + math.hypot(b.w, b.d) / 2 + air) ** 2:
        return 0.0
    deep, t = 9.0, a.rot - b.rot
    c, s = abs(math.cos(t)), abs(math.sin(t))
    for rot, l, w, l2, w2 in ((a.rot, a.d, a.w, b.d, b.w), (b.rot, b.d, b.w, a.d, a.w)):
        sn, cs = math.sin(rot), math.cos(rot)
        f, o = abs(dx * sn + dz * cs), abs(dx * cs - dz * sn)
        deep = min(deep, l / 2 + (l2 * c + w2 * s) / 2 - f, w / 2 + (l2 * s + w2 * c) / 2 - o)
    return max(0.0, deep + air)


class Hull:
    """One circle of a car for the walkers."""
    __slots__ = ("x", "y", "z", "r", "rot", "speed", "car")

    def __init__(self, car: "Taxi") -> None:
        self.x = self.y = self.z = self.rot = self.speed = 0.0
        self.r, self.car = SIZE[0] / 2, car


class Order:
    __slots__ = ("id", "who", "pid", "body", "price", "m", "to", "name", "goals", "meet", "car", "state", "t", "resident")

    def __init__(self, oid: str, who: str, pid: Any, price: int, m: int, to: tuple, name: str, goals: list, resident: Any = None) -> None:
        self.id, self.who, self.pid, self.price, self.m, self.to, self.name, self.goals = oid, who, pid, price, m, to, name, goals
        self.meet: Optional[tuple] = None
        self.car: Optional["Taxi"] = None
        self.state, self.t, self.resident = "coming", time.monotonic(), resident
        self.body: Any = None


class Wheel:
    """A player at the wheel."""
    def __init__(self, who: str, pid: Any, now: float, rank: int) -> None:
        self.who, self.pid, self.rank, self.t0, self.at = who, pid, rank, now, now
        self.throttle = 0
        self.marks: list[float] = []
        self.busy = 0.0                                    # s on the way with or to somebody
        self.hard = self.red = 0
        self.hard_on = False
        self.told = 0.0


class Ride:
    __slots__ = ("who", "body", "car", "seat", "at", "x", "z", "r")

    def __init__(self, who: str, body: Any, car: "Taxi", seat: int) -> None:
        self.who, self.body, self.car, self.seat = who, body, car, seat
        self.x, self.z, self.r = WHEEL if seat < 0 else SEATS[seat]
        self.at: Optional[tuple[float, float]] = None


class Taxi:
    """Has everything sim.vehicles expects of a vehicle."""
    PLEASE = "Вы стоите на дороге. Пропустите такси"

    def __init__(self, t: "Taxis", no: int, edge: int, k: int) -> None:
        self.t, self.sim, self.no, self.id = t, t.sim, no, f"v:taxi{no}"
        self.species, self.name = "taxi", f"Такси {no}"
        self.w, self.d = SIZE
        self.parts = [Hull(self), Hull(self)]
        self.stops: list = []
        self.served: dict = {}
        self.next = None
        self.home = (edge, k)
        self.met: tuple = (None, 0)                     # a parked car in the way, and how often it has been tried to pass it
        self.edge, self.k = edge, k
        self.route: Optional[Route] = None
        self.s = self.v = self.wait = self.blocked = 0.0
        self.x = self.y = self.z = self.rot = 0.0
        self.side = self.pull = 0.0                        # m to the right of the lane: at the kerb / past a standing car
        self.state = "idle"                                # idle | to | here | ride | out | back
        self.order: Optional[Order] = None
        self.riders: dict[str, Ride] = {}
        self.driver: Optional[Wheel] = None
        self.since = time.monotonic()
        self.honked = 0.0
        self.free = 99.0
        self.hit: Any = None
        self.past: tuple = (None, 0.0)                     # a tram that waits for this car, until when the car may drive by
        self.told: list = []
        self.told_at = 0.0
        self.back = 0.0                                    # m it still drives backwards to get room for going round
        self.round: tuple = (None, 0.0)                    # the car it goes round, until when
        self.tries = 0
        self.begin = 0.0                                   # s of the first point of the way that belongs to the street net
        self.side = self._kerb()
        self.place()

    # -- what sim.vehicles calls
    def pick_next(self) -> None:
        pass

    def full(self) -> dict:
        return {"id": self.id, "kind": "car", "name": self.name, "species": "taxi", "model": "taxi", "color": COLOR, "look": {"color": COLOR},
                "pos": [round(self.x, 3), round(self.y, 3), round(self.z, 3)], "rot": round(self.rot, 3), "anim": "idle" if self.v < 0.05 else "drive",
                "emo": "neutral", "flags": 0, "prop": None, "lookAt": None}

    def _kerb(self) -> float:
        e = self.t.net.edges[self.edge]
        return max(0.0, e.w / 2 - 1.05 - e.off)

    def at(self, s: float) -> tuple[float, float]:
        if self.route is not None:
            return self.route.at(s)
        p = self.t.net.edges[self.edge].pts
        i = min(max(self.k + s, 0.0), len(p) - 1.001)
        a, b, q = p[int(i)], p[int(i) + 1], i - int(i)
        return a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q

    def place(self) -> None:
        h = self.d * 0.32
        s = self.s if self.route is not None else 0.0
        (fx, fz), (bx, bz) = self.at(s + h), self.at(s - h)
        dx, dz = fx - bx, fz - bz
        l = math.hypot(dx, dz)
        if l > 0.2:
            want = math.atan2(dx, dz) - math.atan2(self.side - self.pull, 9.0) * 0
            self.rot = want
        ux, uz = math.sin(self.rot), math.cos(self.rot)
        self.x, self.z = (fx + bx) / 2 - uz * self.side, (fz + bz) / 2 + ux * self.side
        g = self.sim.physics.ground(self.x, self.z, (self.y or 99.0) + 0.5)
        self.y = g if g is not None else self.y
        for p, o in zip(self.parts, (-1.05, 1.05)):
            p.x, p.y, p.z, p.rot, p.speed = self.x + ux * o, self.y, self.z + uz * o, self.rot, self.v

    def world(self, lx: float, lz: float) -> tuple[float, float, float]:
        ux, uz = math.sin(self.rot), math.cos(self.rot)
        return self.x + ux * lz + uz * lx, self.y + FLOOR, self.z + uz * lz - ux * lx

    # -- driving
    def go(self, goals: list, state: str, way: Any = None) -> bool:
        """`way(edge, index)` = a route of its own instead of the shortest one to the goals."""
        net = self.t.net
        e, k = net.where(self.route, max(self.s, self.begin)) if self.route is not None else (self.edge, self.k)
        r = way(e, k) if way is not None else net.route(e, k, goals)
        if r is None:
            return False
        if self.route is not None and math.dist(r.pts[0], self.route.at(self.s)) > 1.5:    # inside of a turn: finish it first
            i = next(i for i, q in enumerate(self.route.s) if q >= self.s)
            j = next((n for n in range(i, len(self.route.pts)) if math.dist(self.route.pts[n], r.pts[0]) < 0.6), None)
            if j is None:
                return False
            pre, base = self.route.pts[i:j], self.route
            r.pts = pre + r.pts
            r.v = base.v[i:j] + r.v
            s = [0.0]
            for a, b in zip(r.pts, r.pts[1:]):
                s.append(s[-1] + math.dist(a, b))
            add = s[len(pre)]
            r.s, r.len = s, s[-1]
            r.lights = [(q + add, rot) for q, rot in r.lights]
            r.names = [(q + add if q else 0.0, n) for q, n in r.names]
            r.edges = [(p + len(pre), e_, a) for p, e_, a in r.edges]
        s = self._from_here(r)
        self.route, self.s, self.state, self.since, self.blocked = r, s, state, time.monotonic(), 0.0
        return True

    def _from_here(self, r: Any) -> float:
        """The way begins exactly where the car stands now, not at the nearest point of the street: no jump into a neighbour. Returns s of the car."""
        h, ux, uz = self.d * 0.32, math.sin(self.rot), math.cos(self.rot)
        x, z = self.x + uz * self.side, self.z - ux * self.side      # on the line of the lane
        n, self.begin = 0, 0.0
        while n < len(r.pts) - 2 and r.s[n] < 6.0 and (r.pts[n][0] - x) * ux + (r.pts[n][1] - z) * uz < h + 0.4:
            n += 1
        q = (r.pts[n][0] - x) * ux + (r.pts[n][1] - z) * uz
        if q < h + 0.1:                                    # the way begins beside or behind the car: as it was
            return 0.0
        old = r.s[n]
        r.pts = [(x - ux * (h + 0.1), z - uz * (h + 0.1)), (x, z), (x + ux * h, z + uz * h)] + r.pts[n:]
        r.v = [r.v[n]] * 3 + r.v[n:]
        s = [0.0]
        for a, b in zip(r.pts, r.pts[1:]):
            s.append(s[-1] + math.dist(a, b))
        add = s[3] - old
        r.s, r.len = s, s[-1]
        r.lights = [(v + add, rot) for v, rot in r.lights]
        r.names = [(v + add if i else 0.0, name) for i, (v, name) in enumerate(r.names)]
        first = max(i for i, e in enumerate(r.edges) if not i or e[0] <= n)
        r.edges = [(p - n + 3, e, a) for p, e, a in r.edges[first:]]      # the first may lie behind the car
        self.begin = s[3]
        return s[1]

    @property
    def left(self) -> float:
        return self.route.len - self.s if self.route is not None else 0.0

    def eta(self) -> float:
        return self.left / 7.0

    def _ahead(self) -> None:
        """Free metres in front of the bumper, and who is there."""
        grid, reach = self.sim._hash, 5.0 + self.v * self.v / (2 * 2.2) + self.v * 0.4
        free, hit, seen = 99.0, None, set()
        for i in range(int((reach + FRONT) // 2) + 2):
            s = self.s + 1.0 + i * 2.0
            if s > self.route.len + 3:
                break
            x, z = self.at(s)
            a = self.at(s + 1.0) if s + 1 < self.route.len else self.at(s - 1.0)
            dx, dz = (a[0] - x, a[1] - z) if s + 1 < self.route.len else (x - a[0], z - a[1])
            l = math.hypot(dx, dz) or 1.0
            ux, uz = dx / l, dz / l
            x, z = x - uz * self.side, z + ux * self.side
            cx, cz = int(x // 2), int(z // 2)
            for p in (cx - 1, cx, cx + 1):
                for q in (cz - 1, cz, cz + 1):
                    for b in grid.get((p, q), ()):
                        if id(b) in seen:
                            continue
                        if getattr(b, "of", None) is not None and b.of is self.past[0] and time.monotonic() < self.past[1]:
                            continue
                        if b is self.parts[0] or b is self.parts[1] or getattr(b, "tramcar", None) is not None or getattr(b, "building", None) or abs(getattr(b, "y", self.y) - self.y) > 2.5:
                            continue
                        ox, oz, r = b.x - x, b.z - z, getattr(b, "r", 0.25)
                        if abs(ox * uz - oz * ux) < 0.84 + r + 0.2 and abs(ox * ux + oz * uz) < 1.6 + r:
                            d = s - self.s + ox * ux + oz * uz - FRONT - r
                            if d < -FRONT - r:
                                continue
                            seen.add(id(b))
                            if d < free:
                                free, hit = d, b
            if free < 90:
                break
        d, b = self.t.tr.guard.ahead(self.x, self.z, self.y, self.rot, FRONT, self.v, 0.84 + 0.2, reach + 4.0)
        self.free, self.hit = (d, b) if d < free else (free, hit)

    def _red(self) -> float:
        """Metres to a red light."""
        t = time.time()
        for s, rot in self.route.lights:
            d = s - self.s - FRONT - 0.6
            if d < -0.8:
                continue
            if d > 45:
                break
            c = signal(rot, t)
            if c == "red" or c == "yellow" and d > self.v * self.v / (2 * 3.0):
                return max(0.0, d)
            break
        return 99.0

    def tick(self, dt: float) -> None:
        if self.route is None or dt >= 1.0:
            return
        r, d = self.route, self.driver
        if self.state in ("here", "out", "idle"):
            self.v = 0.0
            self._slide(self._kerb(), dt)
            self.place()
            return
        self._ahead()
        red = self._red()
        left = self.left
        gap = max(0.0, self.free - 1.1)
        cap = min(r.limit(self.s), math.sqrt(2 * 1.7 * max(0.0, left)) + (0.25 if left > 0.15 else 0.0))
        if d is None:
            want = min(cap, math.sqrt(2 * BRAKE * gap), math.sqrt(2 * 2.2 * red))
            self.v += max(-6.5 * dt, min(GAS * dt, want - self.v))
        else:
            acc = GAS if d.throttle > 0 else -BRAKE if d.throttle < 0 else -0.35
            want = self.v + acc * dt
            d.hard_on = self._help(d, want > cap * 1.25 + 0.5 or want > math.sqrt(2 * 4.0 * gap) + 0.1)
            if red < 0.6 and self.v > 1.5 and time.monotonic() - d.told > 4:
                d.red += 1
                d.told = time.monotonic()
                self.sim.economy.toast(d.pid, "Проезд на красный: оценка за поездку ниже", "warn")
            want = min(want, cap * 1.25 + 0.5, math.sqrt(2 * 4.0 * gap), math.sqrt(2 * 3.5 * max(0.0, left)) + 0.2)
            self.v = max(self.v - 7.0 * dt, want)
            if d.throttle:
                d.at = time.monotonic()
            if self.order is not None:
                d.busy += dt
        self.v = max(0.0, self.v)
        if gap <= 0.02:
            self.v = 0.0
        self.blocked = self.blocked + dt if self.v < 0.05 and self.free < 4 else 0.0
        if self.v > 3.0:
            self.tries = 0
        if self.blocked > 3.0:
            self._clear()
            if self.route is None:                         # taken out of the jam
                return
        other = getattr(self.hit, "car", None) if self.free < 14 else None
        near = self.left < 14 or self.s < 5 and self.state != "back"
        now, was = time.monotonic(), (self.s, self.side, self.x, self.z, self.y, self.rot)
        if self.round[0] is not None and (now > self.round[1] or not self._beside(self.round[0])):
            self.round = (None, 0.0)
        if other is not None and other.v < 0.1 and other.state in ("idle", "here", "out") and self.round[0] is None:
            self.round = (other, now + 12.0)
        if self.back > 0:
            self._backwards(dt)
            return
        if self.round[0] is not None:
            self._slide(self._way_round(self.round[0]), dt)
        elif near:
            self._slide(self._kerb_ahead(), dt)
        elif self.free > 12 or self.side > 0:
            self._slide(0.0, dt)
        if self.v > 0.2:
            self.v = min(self.v, self.t.tr.guard.before(self.x, self.y, self.z, self.rot, FRONT, 0.86, self.v, dt) / dt)
        self.s = min(r.len, self.s + self.v * dt)
        self.place()
        if (self.x, self.z) != was[2:4] and self._into(was):
            self.v = 0.0
            self.blocked = max(self.blocked, 0.1) + dt
        if self.left < (0.35 if d is None else 2.6) and self.v < 0.5 or self.left < 5 and self.free < 1.6 and self.v < 0.3:      # there, or as near as people let it
            self.v = 0.0
            self.edge, self.k = self.t.net.where(r, self.s)
            self.t.arrived(self)

    def _help(self, d: Wheel, on: bool) -> bool:
        if on and not d.hard_on and self.v > 2:
            d.hard += 1
        return on

    def _kerb_ahead(self) -> float:
        e = self.t.net.edges[self.route.edges[-1][1] if self.left < 14 else self.edge]
        return max(0.0, e.w / 2 - 1.05 - e.off)

    # -- other cars: never into one another
    def _into(self, was: tuple) -> bool:
        """The last step has brought the hull into another car: undo it, or keep only the part of it that is free. True = the car stands."""
        cars = [c for c in self.sim.vehicles.values() if c is not self and abs(c.x - self.x) + abs(c.z - self.z) < 12]
        if not cars:
            return False
        s, side = self.s, self.side
        old = type("Was", (), {"x": was[2], "z": was[3], "rot": was[5], "w": self.w, "d": self.d})
        room = [overlap(old, c) for c in cars]
        for s1, side1 in ((s, side), (s, was[1]), (was[0], side), was[:2]):
            self.s, self.side = s1, side1
            self.place()
            deep = [overlap(self, c) for c in cars]
            if all(d <= 0 or d < o - 1e-6 for d, o in zip(deep, room)):
                return s1 == was[0] and s != was[0]
            self.hit = next(c for c, d, o in zip(cars, deep, room) if d > 0 and d >= o - 1e-6)
            self.hit = getattr(self.hit, "parts")[0]
        return True

    def _beside(self, o: Any) -> bool:
        """It is still in front of the car or next to it."""
        f = (o.x - self.x) * math.sin(self.rot) + (o.z - self.z) * math.cos(self.rot)
        return -4.6 < f < 18 and math.hypot(o.x - self.x, o.z - self.z) < 20

    def _way_round(self, o: Any) -> float:
        """Where in the lane (m to the right) the car gets past the other one: on the left if the street is wide enough, else on the right."""
        e = self.t.net.edges[self.t.net.where(self.route, self.s)[0]]
        i = min(range(0, 20), key=lambda k: math.dist(self.at(min(self.s + k, self.route.len)), (o.x, o.z)))
        q, a = self.at(min(self.s + i, self.route.len)), self.at(min(self.s + i + 1.0, self.route.len))
        b = self.at(max(0.0, min(self.s + i, self.route.len) - 1.0))
        rot = math.atan2(a[0] - b[0], a[1] - b[1])
        lat = (o.z - q[1]) * math.sin(rot) - (o.x - q[0]) * math.cos(rot)
        t = abs(math.sin(rot - o.rot))
        need = self.w / 2 + (o.w * (1 - t) + o.d * t) / 2 + AIR + 0.25
        left, right = lat - need, lat + need
        lo, hi = -(e.off + e.w / 2 - 1.0), max(0.0, e.w / 2 - 1.0 - e.off)
        if left >= lo - 0.3 or right > hi + 0.3:
            return min(0.0, max(lo - 0.3, left))
        return max(0.0, right)

    def _backwards(self, dt: float) -> None:
        was = (self.s, self.side, self.x, self.z, self.y, self.rot)
        k = min(self.back, 1.5 * dt, self.s)
        self.s -= k
        self.back -= k
        self.v = 0.0
        ux, uz = math.sin(self.rot), math.cos(self.rot)
        behind = any(-FRONT - 1.0 < (b.x - self.x) * ux + (b.z - self.z) * uz < -1.0 and abs((b.x - self.x) * uz - (b.z - self.z) * ux) < 1.2
                     for b in self.t.tr.guard.people({(int((self.x - ux * o) // 2) + i, int((self.z - uz * o) // 2) + j) for o in (1.5, 3.0) for i in (-1, 0, 1) for j in (-1, 0, 1)}))
        if k > 0 and not behind:
            self.place()
            if not self._into(was):
                return
        self.s, self.side = was[:2]
        self.place()
        self.back = 0.0

    def _home_unseen(self) -> bool:
        """The last way out of a jam: an empty car nobody looks at stands at its stand again."""
        if self.riders or self.driver is not None or self.order is not None or any(math.hypot(b.x - self.x, b.z - self.z) < 70 for b in self.sim.players.values() if b.online):
            return False
        keep = (self.route, self.s, self.edge, self.k, self.side)
        for e, k in [self.home] + [c.home for c in self.t.cars.values()]:
            self.route, self.s, self.edge, self.k = None, 0.0, e, k
            self.side = self._kerb()
            self.place()
            if not any(overlap(self, c, 1.0) for c in self.sim.vehicles.values() if c is not self):
                self.state, self.v, self.blocked, self.back, self.tries, self.round = "idle", 0.0, 0.0, 0.0, 0, (None, 0.0)
                return True
        self.route, self.s, self.edge, self.k, self.side = keep
        self.place()
        return False

    def _slide(self, want: float, dt: float) -> None:
        k = max(0.12, min(1.1, self.v * (0.5 if self.round[0] is not None else 0.22))) * dt if self.v > 0.2 else 0.0
        self.side += max(-k, min(k, want - self.side))

    def let_go(self, tram: Any) -> None:
        """A tram rings because this car stands on the rails: if both wait for each other the car drives on."""
        if getattr(self.hit, "of", None) is not None or self.blocked > 3.0:
            self.past = (getattr(self.hit, "of", None) or tram, time.monotonic() + 12.0)

    def _clear(self) -> None:
        """Somebody is in the way: the horn, then he is led aside; two cars that wait for each other: one goes first."""
        now, b = time.monotonic(), self.hit
        if now - self.honked > 4.0 and (self.driver is None):
            self.honked = now
            if getattr(b, "car", None) is None and not getattr(b, "tram", False):
                self.sim.honk(self)
                if hasattr(b, "pid"):
                    self.sim.economy.toast(b.pid, self.PLEASE, "warn")
        tram = getattr(b, "of", None)
        if tram is not None and self.blocked > 8 and tram.v < 0.05 and not tram.open_side():
            self.past = (tram, now + 12.0)                 # it waits for another tram, and that one for this car: drive out of the ring
            return
        o = getattr(b, "car", None)
        if o is not None:
            if o.v > 0.1 or o.back > 0:
                return
            if o.state == "idle" and o.order is None and o.driver is None and not o.riders and self.t.cars.get(o.id) is o and self.t.cars.get(self.id) is self:
                self.met = (o, self.met[1] + 1 if self.met[0] is o else 1)
                if self.met[1] > 2:                        # a parked car in a street too narrow to pass: it leaves for the stand of this one, which is free
                    self.met = (None, 0)
                    was = o.home
                    o.home = self.home
                    if o.go([(0.0, *o.home)], "back"):
                        self.home = was
                        return
                    o.home = was
            jam = o.route is not None and o.state in ("to", "ride", "back") and o.blocked > 1      # both wait for each other: the higher number gives way
            if jam and self.no < o.no and self.blocked < 9 + 6 * (self.tries + 1):
                if self.blocked > 5:
                    self.v = max(self.v, 1.2)              # on, as far as there is room
                return
            self.tries += 1
            if self.tries > 4 and (self._home_unseen() or o._home_unseen()):
                return
            self.back, self.round = 3.0 + 2.0 * (self.tries % 4), (o, now + 16.0)
            self.blocked = 1.0
            return
        if b is not None and o is None and not getattr(b, "tram", False) and self.blocked > 12 and (hasattr(b, "pid") or hasattr(b, "stop")):
            self.t.aside(self, b)
            self.blocked = 9.0 if hasattr(b, "pid") else 0.0     # his own figure walks; three seconds later it is done here


class Taxis:
    def __init__(self, t: Any) -> None:
        self.tr, self.sim, self.bus = t, t.sim, t.sim.bus
        self.cars: dict[str, Taxi] = {}
        self.rides: dict[str, Ride] = {}
        self.orders: dict[str, Order] = {}
        self.quotes: dict[str, dict] = {}
        self.store: Optional[Store] = None
        self.net: Optional[RoadNet] = None
        self._told = 0.0
        self._calls = 0.0
        self._fresh = True
        self._names: Optional[dict] = None
        self.back: set[str] = set()                        # who got coins back after a restart and has not heard of it
        eco, ph, w = self.sim.economy, self.sim.physics, self.sim.world
        if ph is None or not w.get("relief"):
            return
        if eco is not None:
            self.store = Store(eco, "taxi", ("orders",))
            table = eco.wages["playerJobs"] if hasattr(eco, "wages") else self.sim.careers.wages["playerJobs"] if getattr(self.sim, "careers", None) else {}
            self.job = "taxi_driver" if "taxi_driver" in table else "transport_driver"

        def free(x: float, z: float) -> bool:
            y = ph.ground(x, z, 99.0)
            return all(ph.can_stand(x + a, z + b, (y or 0.0) + 0.1) for a in (-0.7, 0.7) for b in (-0.7, 0.7))
        self.net = RoadNet(w, [q for q in _props(w) if q.get("kind") == "traffic_light"], free)
        for x, z in (*FLEET, *(w.get("taxis") or ())):
            g = [q for q in self.net.near(x, z, 12, 90.0) if not any(q[1] == c.edge and abs(q[2] - c.k) < 9 for c in self.cars.values())]
            g = [q for q in g if not self.net.edges[q[1]].rails[q[2]]]
            if g:
                c = Taxi(self, len(self.cars) + 1, g[0][1], g[0][2])
                self.cars[c.id] = c
        self.sim.vehicles.update(self.cars)

    # -- helpers
    def say(self, pid: Any, what: str, **k: Any) -> None:
        self.bus.push(("player", pid), {"type": "transport", "cmd": "taxi", "what": what, **k})

    def no(self, pid: Any, error: str) -> None:
        self.say(pid, "no", error=error)

    @staticmethod
    def price(m: float) -> int:
        return price_of("taxi") + per_100() * math.ceil(m / 100.0)

    def label(self, x: float, z: float) -> str:
        g = self.net.near(x, z, 1)
        return self.net.edges[g[0][1]].name if g else ""

    def _house(self, bid: str) -> str:
        """Name of the house as it is, without a case: «Клиника», or its address."""
        if self._names is None:
            self._names = {b["id"]: str(b.get("name") or b.get("address") or "Дом") for b in self.sim.world.get("buildings") or () if b.get("id")}
        return self._names.get(bid, "Дом")

    def board_row(self, w: str, careers: Any) -> Optional[dict]:
        """Line of the job board: the work has no house, the way leads to the nearest free car."""
        b = player_body(self.sim, w)
        if b is None or not self.cars:  # the quarter alone has no taxis
            return None
        L = [c for c in self.cars.values() if c.state == "idle" and c.driver is None and c.order is None]
        c = min(L, key=lambda q: math.hypot(q.x - b.x, q.z - b.z), default=None)
        r, n, m, need = careers.rank(w, self.job), careers.rec.get(w, {}).get(self.job, {}), careers.wages["playerJobs"][self.job], careers.wages["rankXpShifts"]
        street = self.label(c.x, c.z) if c else ""
        return {"id": "taxi_driver", "title": "Таксист", "icon": "taxi", "place": "taxi", "placeName": street or "Свободная машина", "places": len(L),
                "x": round(c.x if c else b.x, 1), "z": round(c.z if c else b.z, 1), "car": c.id if c else None, "shut": None if c else "Все машины заняты, загляните позже",
                "does": "Садитесь за руль свободного такси, забираете пассажиров и везёте их по адресу. Машина держит дорогу сама, вам остаются газ и тормоз.", "rank": r, "rankTitle": RANKS[r - 1], "ranks": list(RANKS),
                "shifts": n.get("n", 0), "next": need[r] if r < len(need) else None, "best": n.get("best", 0), "perHour": round(m["perHour"] * careers.wages["ranks"][r - 1] * careers.demand(self.job)),
                "shiftPay": careers.shift_pay(self.job, w), "tips": m["tips"] > 0, "demand": careers.demand(self.job), "hours": [0, 24], "open": c is not None,
                "here": c is not None and math.hypot(c.x - b.x, c.z - b.z) <= 4.5, "service": m["payer"] == "city", "easy": False, "worker": None,
                "tasks": [{"title": t, "rank": 1} for t in ("Подъехать к пассажиру", "Отвезти его по адресу", "Тормозить плавно, не пугать людей на дороге")]}

    def _free_car(self, x: float, z: float) -> Optional[Taxi]:
        L = [c for c in self.cars.values() if c.order is None and c.state in ("idle", "back") and not c.riders.keys() - ({c.driver.who} if c.driver else set())]
        return min(L, key=lambda c: math.hypot(c.x - x, c.z - z) * (0.6 if c.driver else 1.0), default=None)

    def _target(self, to: Any) -> Optional[tuple[float, float, str]]:
        if not isinstance(to, dict):
            return None
        place = to.get("place")
        if isinstance(place, str):
            e = self.sim.places.entry.get(place)
            return (e["x"], e["z"], self._house(place)) if e else None
        x, z = to.get("x"), to.get("z")
        if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in (x, z)):
            return None
        n = to.get("name")
        return float(x), float(z), n.strip()[:60] if isinstance(n, str) and n.strip() else self.label(x, z)

    def places(self, pid: Any) -> None:
        """Where people usually go: home, the metro squares, the hospital, the town hall..."""
        b = self.sim.players.get(pid)
        if b is None:
            return
        L, seen = [], set()
        home = self.sim.homes.home_of(pid) if getattr(self.sim, "homes", None) else None
        e = self.sim.places.entry.get(home.get("building")) if home else None
        if e:
            L.append({"name": "Домой", "x": e["x"], "z": e["z"]})
        for p in ("pub_clinic", "pub_hall", "pub_shop", "pub_post", "pub_tramdepot"):
            q = self.sim.places.entry.get(p)
            if q:
                L.append({"name": self._house(p), "place": p, "x": q["x"], "z": q["z"]})
        for q in self.sim.world.get("pois") or ():
            if q.get("kind") in ("metro", "station") and q["name"] not in seen:
                seen.add(q["name"])
                L.append({"name": q["name"], "x": q["x"], "z": q["z"]})
        for q in L:
            q["d"] = round(math.hypot(q["x"] - b.x, q["z"] - b.z))
        L = [q for q in L if q["d"] > 80]
        car = next((c.id for c in self.cars.values() if c.state == "idle" and c.driver is None and c.order is None and math.hypot(c.x - b.x, c.z - b.z) < 4.5), None)
        self.say(pid, "places", list=L[:1] + sorted(L[1:], key=lambda q: q["d"]), shift=car)

    # -- a call
    def quote(self, pid: Any, to: Any) -> None:
        w = norm(pid)
        b = self.sim.players.get(pid) or getattr(self.sim, "players", {}).get(int(w[2:]) if w[2:].isdigit() else w)
        t = self._target(to)
        if b is None or t is None:
            return self.no(pid, "Выберите место на карте")
        if w in self.orders:
            return self.no(pid, "Вы уже вызвали такси")
        if getattr(b, "tramcar", None) is not None:
            return self.no(pid, "Сначала выйдите")
        here, there = self.net.near(b.x, b.z, 6), self.net.near(t[0], t[1], 6)
        if not here:
            return self.no(pid, "Сюда машина не проедет. Подойдите к улице")
        if not there:
            return self.no(pid, "Туда машина не проедет")
        car = self._free_car(b.x, b.z)
        if car is None:
            return self.no(pid, "Все машины заняты. Попробуйте через минуту")
        way = self.net.find(here[0][1], here[0][2], there)
        r = self.net.route(here[0][1], here[0][2], there)
        come = self.net.route(*(self.net.where(car.route, car.s) if car.route else (car.edge, car.k)), here)
        if way is None or r is None or come is None:
            return self.no(pid, "Туда машина не проедет")
        if r.len < 60:
            return self.no(pid, "Это совсем рядом, быстрее дойти")
        q = self.quotes[w] = {"id": f"{w[2:]}-{int(time.time() * 1000)}-{secrets.token_hex(3)}", "t": time.monotonic(), "price": self.price(r.len), "m": round(r.len), "to": t, "goals": there, "at": (b.x, b.z)}
        self.say(pid, "quote", id=q["id"], price=q["price"], start=price_of("taxi"), per100=per_100(), m=q["m"], eta=round(come.len / 7.0) + 5, ride=round(r.len / 7.5), to={"x": t[0], "z": t[1], "name": t[2]})

    def order(self, pid: Any, qid: Any) -> None:
        w, eco = norm(pid), self.sim.economy
        q = self.quotes.pop(w, None)
        b = self.sim.players.get(pid)
        if q is None or q["id"] != qid or time.monotonic() - q["t"] > QUOTE or b is None:
            return self.no(pid, "Цена устарела, спросите ещё раз")
        if w in self.orders:
            return self.no(pid, "Вы уже вызвали такси")
        if math.hypot(b.x - q["at"][0], b.z - q["at"][1]) > 60:
            return self.no(pid, "Вы ушли далеко, спросите цену ещё раз")
        here = self.net.near(b.x, b.z, 6)
        car = self._free_car(b.x, b.z)
        if car is None or not here:
            return self.no(pid, "Все машины заняты. Попробуйте через минуту")

        def go() -> Result:
            if not eco.transfer(w, "treasury", q["price"], "поездка на такси"):
                return fail(f"Поездка стоит {money_text(q['price'], 'a')}, у вас не хватает")
            self.store.put("orders", q["id"], {"who": w, "price": q["price"]})
            return ok(price=q["price"])
        r = eco.run(f"taxi:{q['id']}", "service", w, go)
        if not r:
            return self.no(pid, r["error"])
        o = Order(q["id"], w, pid, q["price"], q["m"], q["to"][:2], q["to"][2], q["goals"])
        o.body = b
        self._send(o, car, here)

    def _send(self, o: Order, car: Taxi, here: list) -> bool:
        if not car.go(here, "to"):
            if o.resident is None:
                self._refund(o, "Машина не смогла выехать")
            return False
        o.car, car.order, o.state = car, o, "coming"
        o.meet = car.route.pts[-1]
        self.orders[o.who] = o
        self.tell(o)
        if car.driver:
            self._job(car, "call")
        return True

    def _refund(self, o: Order, why: str, keep: int = 0) -> None:
        """Once for an order: the row of the order is the proof that it has not been paid back."""
        eco = self.sim.economy
        if o.resident is None and self.store.get("orders", o.id) is not None:
            n = max(0, o.price - keep)

            def go() -> Result:
                if n and not eco.transfer("treasury", o.who, n, "возврат за такси") and not eco.transfer("world", o.who, n, "возврат за такси"):
                    return fail("Касса пуста")
                self.store.drop("orders", o.id)
                return ok(back=n)
            eco.run(f"taxi-back:{o.id}", "service", o.who, go)
            self.say(o.pid, "done", how="back", back=n, why=why)
        self._over(o)

    def _over(self, o: Order) -> None:
        self.orders.pop(o.who, None)
        if o.resident is None and self.store.get("orders", o.id) is not None:
            self.store.drop("orders", o.id)
        c = o.car
        if c is not None and c.order is o:
            c.order = None
            if not c.riders.keys() - ({c.driver.who} if c.driver else set()):
                self._leave(c)
        if o.resident is None:
            self.say(o.pid, "state", state="none")

    def _leave(self, c: Taxi) -> None:
        if c.driver is not None:
            c.state, c.v = "idle", 0.0 if c.v < 0.5 else c.v
            c.edge, c.k = self.net.where(c.route, c.s) if c.route else (c.edge, c.k)
            self._job(c, "free")
            return
        if not c.go([(0.0, *c.home)], "back"):
            c.state = "idle"

    def cancel(self, pid: Any) -> None:
        o = self.orders.get(norm(pid))
        if o is None or o.state not in ("coming", "here"):           # who has been driven to the place has nothing to cancel
            return
        late = o.state == "here"
        self._refund(o, "Вы отменили вызов", price_of("taxi") if late else 0)

    def tell(self, o: Order) -> None:
        if o.resident is not None:
            return
        c = o.car
        self.say(o.pid, "state", state=o.state, car=c.id, no=c.no, eta=round(c.eta()), left=round(c.left), to={"x": o.to[0], "z": o.to[1], "name": o.name},
                 meet=[round(v, 1) for v in o.meet], price=o.price, driver=c.driver is not None, pos=[round(c.x, 1), round(c.z, 1), round(c.rot, 2)], hold=round(max(0.0, HOLD - (time.monotonic() - o.t))) if o.state == "here" else 0)

    # -- the car has come to the end of its way
    def arrived(self, c: Taxi) -> None:
        o = c.order
        now = time.monotonic()
        if c.state == "to" and o is not None:
            c.state, c.since, o.state, o.t = "here", now, "here", now
            self.tell(o)
            if o.resident is None:
                self.sim.honk(c)
            elif not self._resident_in(c, o):
                self._over(o)
            self._job(c, "here")
        elif c.state == "ride" and o is not None:
            c.state, c.since, o.state, o.t = "out", now, "there", now
            self._mark(c, o)
            r = self.rides.get(o.who)
            if o.resident is None:
                self.tell(o)
                self.bus.push(("player", o.pid), {"type": "toast", "text": f"Приехали: {o.name}", "kind": "success"})
            elif r is not None:
                self.out(r, "stop")
        else:
            c.state, c.route = "idle", None
            c.edge, c.k = c.home if c.driver is None and c.state == "back" else (c.edge, c.k)

    def _mark(self, c: Taxi, o: Order) -> None:
        d = c.driver
        if d is None:
            return
        m = max(0.3, 1.0 - 0.12 * d.hard - 0.25 * d.red - min(0.3, abs(c.left) * 0.08))
        d.marks.append(m)
        d.hard = d.red = 0
        self._job(c, "there", mark=round(m, 2))

    # -- people aboard
    def board(self, pid: Any, cid: Any) -> str:
        w = norm(pid)
        o, b = self.orders.get(w), self.sim.players.get(pid)
        if o is None or b is None or o.car.id != cid or o.state != "here":
            return "Эта машина ждёт не вас"
        c = o.car
        if math.hypot(b.x - c.x, b.z - c.z) > 4.5:
            return "Подойдите к машине"
        if getattr(b, "building", None) or getattr(b, "slot", None):
            return "Сначала выйдите на улицу"
        self._seat(w, b, c, 0)
        o.state = "ride"
        if not c.go(o.goals, "ride"):
            self._refund(o, "Машина не смогла проехать")             # first the money: getting out closes the order
            self.out(self.rides[w], "stop")
            self._leave(c)
            return ""
        o.m = round(c.route.len)
        self.tell(o)
        self._job(c, "ride")
        return ""

    def _seat(self, w: str, b: Any, c: Taxi, seat: int) -> Ride:
        r = self.rides[w] = c.riders[w] = Ride(w, b, c, seat)
        b.tramcar = c.id
        b.anim = "sit"
        self._carry(r)
        if hasattr(b, "pid"):
            self.bus.push(("player", b.pid), self.ride_msg(r))
        return r

    def ride_msg(self, r: Ride) -> dict:
        d = r.car.driver
        return {"type": "transport", "cmd": "ride", "taxi": r.car.id, "p": [r.x, r.z], "r": r.r, "seat": max(0, r.seat), "taken": [], "ticket": 0, "driver": d is not None and d.who == r.who}

    def _carry(self, r: Ride) -> bool:
        b, c = r.body, r.car
        if r.at is not None and math.hypot(b.x - r.at[0], b.z - r.at[1]) > 0.05:
            self.release(r, "moved")                       # hospital, home, the governor: somebody else has moved him
            return False
        if hasattr(b, "pid"):
            if not b.online:
                self.out(r, "offline")
                return False
            b.location = (None, 0, None)
        elif b.person.body is not b:
            self.release(r, "gone")
            return False
        b.x, b.y, b.z = c.world(r.x, r.z)
        b.rot, b.speed = math.remainder(c.rot + r.r, 2 * math.pi), 0.0
        r.at = (b.x, b.z)
        if b.anim in ("idle", "walk", "run", "stand"):
            b.anim = "sit"
        return True

    def release(self, r: Ride, why: str) -> None:
        c, w = r.car, r.who
        self.rides.pop(w, None)
        c.riders.pop(w, None)
        r.body.tramcar = None
        if hasattr(r.body, "pid") and why == "moved":
            b = r.body
            self.bus.push(("player", b.pid), {"type": "transport", "cmd": "off", "pos": [round(b.x, 3), round(b.y, 3), round(b.z, 3)], "rot": round(b.rot, 3), "why": why})
        if c.driver is not None and c.driver.who == w:
            self._end_shift(c, "left")
            return
        o = self.orders.get(w)
        if o is not None:
            self._over(o)

    def spot(self, c: Taxi, left: bool = False) -> Optional[tuple]:
        ph = self.sim.physics
        for sd in ((1, -1) if left else (-1, 1)):
            for out in (1.25, 1.6, 2.1, 2.7):
                for lz in (-0.5, 0.6, -1.5, 1.6):
                    x, y, z = c.world(sd * out, lz)
                    g = ph.ground(x, z, y + 0.4)
                    if g is not None and ph.can_stand(x, z, g + 0.05) and not any(math.hypot(o.x - x, o.z - z) < 0.4 for o in self.sim.bodies_near(x, z) if getattr(o, "tramcar", None) is None):
                        return x, g, z
        return None

    def out(self, r: Ride, why: str) -> bool:
        c, b = r.car, r.body
        p = self.spot(c, r.seat < 0)
        if p is None:
            return False
        r.at = None
        b.x, b.y, b.z = p
        b.rot = math.remainder(c.rot - math.pi / 2, 2 * math.pi)
        b.anim = "idle"
        if hasattr(b, "pid"):
            b.location = self.sim.physics.locate(*p)
            self.bus.push(("player", b.pid), {"type": "transport", "cmd": "off", "pos": [round(v, 3) for v in p], "rot": round(b.rot, 3), "why": why})
        self.release(r, why)
        return True

    def ask_out(self, pid: Any) -> str:
        """Get out: at once where the car stands, otherwise it stops at the next place by the kerb."""
        r = self.rides.get(norm(pid))
        if r is None:
            return ""
        c = r.car
        if r.seat < 0:
            return self.end(pid)
        if c.v < 0.3 and (c.state == "out" or c.free > 3 or c.blocked > 2):
            return "" if self.out(r, "stop") else "Здесь не выйти, машина сейчас проедет дальше"
        need = c.s + c.v * c.v / (2 * 1.5) + 6
        i = self.net.stop_after(c.route, need) if c.route is not None and need < c.route.len else None
        if i is not None:
            rt = c.route
            rt.pts, rt.s, rt.v = rt.pts[:i + 1], rt.s[:i + 1], rt.v[:i + 1]
            rt.len = rt.s[-1]
            rt.edges = [q for q in rt.edges if q[0] <= i]
            if c.order:
                c.order.name = self.label(*rt.pts[-1]) or c.order.name
        return ""

    def aside(self, c: Taxi, b: Any) -> None:
        """Who does not leave the street finds himself beside it: clear of the whole way in front, not only of the car's own line (in a bend he stayed in the lane for ever)."""
        ph, ux, uz = self.sim.physics, math.sin(c.rot), math.cos(c.rot)
        lx = (b.x - c.x) * uz - (b.z - c.z) * ux
        lz = (b.x - c.x) * ux + (b.z - c.z) * uz
        way = [c.at(min(c.s + k, c.route.len)) for k in range(int(lz) + 9)] if c.route is not None else []
        near = (1, -1) if lx >= 0 else (-1, 1)
        for strict in (True, False):                       # no such place: at least out of the car's own line
            for m, sd in [(m, sd) for sd in near for m in (1.5, 2.1, 2.9)] + [(m, sd) for m in (3.7, 4.6) for sd in near]:
                x, z = c.x + ux * lz + uz * m * sd, c.z + uz * lz - ux * m * sd
                g = ph.ground(x, z, b.y + 0.3)
                if strict and any(math.hypot(px - x, pz - z) < 1.45 for px, pz in way):
                    continue
                if g is not None and ph.can_stand(x, z, b.y + 0.3) and not self.tr.on_rails(x, z):
                    if hasattr(b, "pid") and self.tr.ask(b, (x, g, z)):
                        return
                    b.x, b.y, b.z = x, g, z
                    if hasattr(b, "pid"):
                        self.tr._correct(b)
                    elif hasattr(b, "stop"):
                        b.stop()
                    return

    # -- work
    def shift(self, pid: Any, cid: Any) -> str:
        w, eco, careers = norm(pid), self.sim.economy, getattr(self.sim, "careers", None)
        c, b = self.cars.get(cid) if isinstance(cid, str) else None, self.sim.players.get(pid)
        if c is None or b is None or careers is None:
            return ""
        if c.driver is not None or c.order is not None or c.state != "idle":
            return "Эта машина занята"
        if w in self.orders or getattr(b, "tramcar", None) is not None:
            return "Сначала закончите поездку"
        if math.hypot(b.x - c.x, b.z - c.z) > 4.5:
            return "Подойдите к машине"
        if w in careers.runs or w in eco.shifts:
            return "Сначала закончите другую смену"
        if careers.today(w) >= careers.wages["maxGameMinutesPerDay"]:
            return "На сегодня хватит: вы отработали полный день. Следующая смена завтра"
        if careers.tired(w) <= 0.62:
            return careers.sim.vitals.weary(w[2:], "садитесь за руль")
        c.driver = Wheel(w, pid, time.monotonic(), careers.rank(w, self.job))
        self._seat(w, b, c, -1)
        eco.bus.emit("work_started", who=w, building="pub_garage", station=self.job)
        self._job(c, "start")
        self._calls = time.monotonic() + 3.0
        return ""

    def end(self, pid: Any) -> str:
        r = self.rides.get(norm(pid))
        if r is None or r.seat >= 0:
            return ""
        c = r.car
        if c.v > 0.5:
            return "Сначала остановитесь"
        if c.order is not None and c.order.state in ("ride", "there"):
            return "Сначала довезите пассажира"
        return "" if self.out(r, "stop") else "Здесь не выйти, проедьте немного вперёд"

    def _end_shift(self, c: Taxi, reason: str) -> None:
        d, c.driver = c.driver, None
        self._settle(c, d, reason)
        o = c.order
        if o is None:
            self._leave(c)
        else:
            c.since = time.monotonic()                     # the bot goes on with the same call

    def _settle(self, c: Taxi, d: Wheel, reason: str) -> None:
        careers, eco = self.sim.careers, self.sim.economy
        real = time.monotonic() - d.t0
        minutes = real / careers.hour_sec * 60.0
        out: dict = {"reason": reason, "trips": len(d.marks), "minutes": round(minutes), "net": 0}
        if d.marks:
            acc = sum(d.marks) / len(d.marks)
            minutes = min(minutes, (d.busy + 20.0 * (len(d.marks) + 1)) / careers.hour_sec * 60.0)
            p = eco.pay_shift(d.who, self.job, minutes=minutes, quality=careers.quality(acc, 1.0, False), rank=d.rank, demand=careers.demand(self.job), tired=careers.tired(d.who), tip=acc,
                              op=f"cab:{d.who}:{int(d.t0 * 1000)}:{c.no}")
            out["accuracy"] = round(acc, 2)
            if p:
                out.update(net=p["net"], tax=p["tax"], pay=p["pay"], tips=p.get("tips", 0), debt=p.get("debt", 0))
                rec = careers.rec.setdefault(d.who, {}).setdefault(self.job, {"n": 0, "best": 0})
                if acc >= 0.5 and real > 150:
                    rec["n"] += 1
                rec["best"] = max(rec["best"], p["net"])
                xp = int(real / 60 * careers.xp_min * min(1.0, acc))
                if xp > 0:
                    eco.reward(d.who, xp=xp, why="опыт за смену", op=f"cab:{d.who}:{int(d.t0 * 1000)}:{c.no}:xp")
            else:
                out["error"] = p["error"]
        else:
            out["error"] = "Ни одной поездки, платить не за что"
        self.bus.emit("worked", who=d.who, building="pub_garage", station=self.job, minutes=round(minutes, 1), pay=0, net=out["net"], final=True)
        self.say(d.pid, "pay", **out)

    def _job(self, c: Taxi, event: str, **k: Any) -> None:
        d, o = c.driver, c.order
        if d is None:
            return
        self.say(d.pid, "job", event=event, state=c.state, left=round(c.left, 1), total=round(c.route.len if c.route else 0, 1), v=round(c.v, 2), street=c.route.name(c.s) if c.route else self.net.edges[c.edge].name,
                 order=None if o is None else {"name": o.name, "who": self.sim.economy.name_of(o.who) if o.resident is None else o.resident.name, "state": o.state}, trips=len(d.marks), **k)

    def _resident_call(self, c: Taxi) -> bool:
        """A townsperson who is on his way now takes a taxi instead of walking."""
        folk = self.sim.folk
        if folk is None or len(folk.active) >= 140:
            return False
        best = None
        for m in folk._list:
            if m.dep is None or m.body is not None or m.i + 1 >= len(m.stays) or getattr(m, "work", None) is None and m.age < 16:
                continue
            a, b = m.stays[m.i].p, m.stays[m.i + 1].p
            d, l = math.hypot(a[0] - c.x, a[2] - c.z), math.hypot(a[0] - b[0], a[2] - b[2])
            if l < 220 or d > 420:
                continue
            if best is None or d < best[0]:
                best = (d, m, a, b)
        if best is None:
            return False
        _, m, a, b = best
        here, there = self.net.near(a[0], a[2], 4), self.net.near(b[0], b[2], 4)
        if not here or not there:
            return False
        o = Order(f"r{m.eid}-{int(time.time() * 1000)}", m.eid, None, 0, 0, (b[0], b[2]), self.label(b[0], b[2]), there, resident=m)
        return self._send(o, c, here)

    def _resident_in(self, c: Taxi, o: Order) -> bool:
        m, folk = o.resident, self.sim.folk
        if m.body is None:
            p, near = self.spot(c), folk._near(c.x, c.z, 130.0)
            if p is None or near is None:
                return False
            folk._enter(m, (*p, 0.0), near)
        n = m.body
        if n is None:
            return False
        n._drop()
        n.act = self._ride_act(n)
        o.body, o.t = n, time.monotonic()
        return True

    def _ride_act(self, n: Any) -> Any:
        n.act_name, n.label, n.kind_out, n.prop = "ride", "Едет на такси", "go", None
        t0 = time.monotonic()
        while getattr(n, "tramcar", None) is not None or time.monotonic() - t0 < 4.0:
            yield

    # -- every tick
    def tick(self, dt: float) -> None:
        if self.net is None:
            return
        now = time.monotonic()
        if self._fresh:
            self._fresh = False
            self._after_restart()
        for r in list(self.rides.values()):
            self._carry(r)
        for c in self.cars.values():
            o = c.order
            if o is not None:
                self._watch(c, o, now)
            elif c.driver is not None and now > self._calls and c.state == "idle" and now - c.since > 2:
                self._calls = now + 4.0
                self._resident_call(c)
            d = c.driver
            if d is not None and now - d.at > GONE and c.state in ("to", "ride"):
                r = self.rides.get(d.who)
                self.sim.economy.toast(d.pid, "Вы долго стоите. Дальше поедет другой водитель", "warn")
                if r is not None and not self.out(r, "stop"):
                    self.release(r, "left")
            elif d is not None and c.state not in ("to", "ride"):
                d.at = now
            if c.riders or c.told:
                L = [[r.who, r.x, r.z, r.r] for r in c.riders.values()]
                if L != c.told or now - c.told_at > 1.0:
                    c.told, c.told_at = L, now
                    self.bus.push(("near", c.x, c.z, 150.0), {"type": "transport", "cmd": "riders", "taxi": c.id, "r": L})
        if now - self._told > 1.0:
            self._told = now
            for o in self.orders.values():
                self.tell(o)
        if int(now * 5) != int((now - dt) * 5):
            for c in self.cars.values():
                if c.driver:
                    self._job(c, "state")

    def _watch(self, c: Taxi, o: Order, now: float) -> None:
        b = o.body
        if o.resident is None:
            if o.state in ("coming", "here") and (b is None or not b.online):
                self._refund(o, "Вы вышли из игры")
            elif o.state == "here" and now - o.t > HOLD:
                self._refund(o, "Машина не дождалась вас", price_of("taxi"))
            elif o.state == "coming" and c.blocked > 60:
                self._refund(o, "Машина не смогла проехать")
            elif o.state == "there" and now - o.t > 15 and o.who in self.rides:
                self.out(self.rides[o.who], "stop")
        elif o.state == "here" and now - o.t > 1.5:
            n = o.resident.body
            if n is None:
                self._over(o)
                return
            n.stop()
            self._seat(o.who, n, c, 0)
            o.state = "ride"
            if c.go(o.goals, "ride"):
                self._job(c, "ride")
            else:
                self.out(self.rides[o.who], "stop")

    def _after_restart(self) -> None:
        eco = self.sim.economy
        running = {o.id for o in self.orders.values()}          # called after the start, before the first tick
        for oid, row in list(self.store.t["orders"].items()):
            if oid in running:
                continue

            def go(row: dict = row, oid: str = oid) -> Result:
                if not eco.transfer("treasury", row["who"], row["price"], "возврат за такси") and not eco.transfer("world", row["who"], row["price"], "возврат за такси"):
                    return fail("Касса пуста")
                self.store.drop("orders", oid)
                return ok()
            if eco.run(f"taxi-back:{oid}", "service", row["who"], go):
                self.back.add(row["who"])

    # -- messages
    def handle(self, pid: Any, d: dict) -> None:
        do, err = d.get("do"), ""
        if self.net is None:
            return
        if do == "quote":
            self.quote(pid, d.get("to"))
        elif do == "places":
            self.places(pid)
        elif do == "order":
            self.order(pid, d.get("id"))
        elif do == "cancel":
            self.cancel(pid)
        elif do == "board":
            err = self.board(pid, d.get("car"))
        elif do == "out":
            err = self.ask_out(pid)
        elif do == "shift":
            err = self.shift(pid, d.get("car"))
        if err:
            self.bus.push(("player", pid), {"type": "toast", "text": err, "kind": "warn"})

    def aboard(self, pid: Any, d: dict) -> bool:
        """Messages of the tram's kind from somebody in a taxi. True = done here."""
        r = self.rides.get(norm(pid))
        if r is None:
            return False
        cmd, c, err = d.get("cmd"), r.car, ""
        if cmd == "off":
            err = self.ask_out(pid)
        elif cmd == "leave":
            err = self.end(pid)
        elif cmd == "ctl" and c.driver is not None and c.driver.who == r.who:
            t = d.get("t")
            c.driver.throttle = t if t in (-1, 0, 1) and not isinstance(t, bool) else 0
        elif cmd == "bell" and c.driver is not None and c.driver.who == r.who and time.monotonic() - c.honked > 1.0:
            c.honked = time.monotonic()
            self.sim.honk(c)
        elif cmd not in ("sit", "stand", "ctl", "doors", "bell", "board", "drive"):
            return False
        if err:
            self.bus.push(("player", pid), {"type": "toast", "text": err, "kind": "warn"})
        return True

    def hello(self, pid: Any) -> None:
        w = norm(pid)
        self.say(pid, "fleet", cars=list(self.cars), start=price_of("taxi"), per100=per_100(), pos=[[round(c.x, 1), round(c.z, 1), round(c.rot, 2)] for c in self.cars.values()])
        if w in self.back:
            self.back.discard(w)
            self.say(pid, "done", how="back", back=0, why="Город перезапускался. Монеты за такси вернулись")
        r, o = self.rides.get(w), self.orders.get(w)
        if r is not None:
            self.bus.push(("player", pid), self.ride_msg(r))
        if o is not None:
            self.tell(o)

    def died(self, who: Any) -> None:
        r = self.rides.get(norm(who))
        if r is not None and r.seat < 0:
            c = r.car
            self._end_shift(c, "left")
            r.seat = 2
            r.x, r.z, r.r = SEATS[2]
            r.body.anim = "sleep"


def per_100() -> int:
    try:
        return int(price_of("taxi_100m")) or PER_100
    except (KeyError, TypeError, ValueError):
        return PER_100


def _props(world: dict) -> list[dict]:
    L = world.get("props")
    return L if isinstance(L, list) else []
