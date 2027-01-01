"""Real transport of the big city. Stage 1: trams on the rails of world["transit"]. Owner: TRANSPORT. Geometry and timetable: tramline.py.

Every car follows the timetable with its own clock `tau`. Nobody on the rails -> the place of a car is a pure function of the time, all players get it
from the same few numbers and a tick costs next to nothing. A person ahead slows `rate` down to zero; the delay is caught up at the next stops.
A car driven by a player has a place and a speed of its own and comes back to the timetable when he leaves the cab.

Passengers stand in the coordinates of the car: lx (left +, right -), lz along the track, 0 = middle of the car; the body never turns round.
C->S  transport {cmd: hello | board {car, door} | off {door} | sit {seat} | stand | drive | ctl {t: -1|0|1} | doors | bell | leave | stop {id}}
      move {p: [lx, 0, lz], r, a, car}      while aboard: place and direction inside of the car
S->C  transport {cmd: net {t, fare, ticket, lines, cars, c: [row]} | cars {t, c: [row]} | riders {car, r: [[entity, lx, lz, r]]} | ride {...} | off {pos, rot, why} | drive {...}
      | shift_end {...} | bell {car} | stop {id, next}}
      row = [no, tau ms, rate ‰, delay s]    or, driven by a player, [no, -1, s cm, v cm/s, dir, door side, pid]
Money: one ticket = economy.json prices.services.tram_ride to the city budget, in one operation with the ticket itself; valid for five minutes, also
for changing lines. Without a player at the controls a bot drives (CONTRACT §26).
"""
from __future__ import annotations

import math
import time
from typing import Any, Iterable, Optional

from .ledger import Result, Store, fail, norm, ok, player_body, price_of
from .taxi import Taxis
from .tramfolk import Passengers
from .tramline import HALF, HEADWAY, JOINTS, TERMINUS, VMAX, Call, Line, lines_of, signal

SERVICE = "tram_ride"
TICKET = 300.0                    # s, real time
FLOOR = 0.36                      # m above the rails
WIDTH = 1.2                       # half of the car
DOORS = (-4.35, 0.0, 4.35)        # middle of the doors along the car, on both sides
DOOR_W = 0.6                      # half of an open door
OPEN_IN, SHUT_IN = 0.5, 1.3       # s after the arrival / before the departure
AISLE, BAY, FAR_END = 0.42, 0.85, 5.2
SEATS = [(x * 0.82, z, 0.0 if x < 0 else math.pi) for z in (-3.3, -2.65, -1.55, -0.95, 0.95, 1.55, 2.65, 3.3) for x in (-1, 1)]
STANDS = [(0.0, -0.3), (0.15, 3.0), (-0.1, -3.0), (0.1, 1.2), (-0.15, -1.3), (0.2, 4.9), (-0.2, -4.9)]      # where residents stand when the seats are taken
CAB = 6.0                         # the driver sits here, at the front end
LOOK = 1.55                       # half width of the strip that has to be free of people
CELL = 2.0                        # cells of sim._hash
SEEN = 125.0                      # m: cars closer than this to a player look out for people
SOFT, HARD = 2.0, 6.0             # m/s², usual and emergency braking
CATCH_UP, HURRY = 0.12, 1.6       # faster than the timetable on the way / while standing
RESYNC = 4.0
MOVES = {"idle", "walk", "run", "jump"}
PUSH = 1.75                       # m from the middle of the rails: nobody stands closer to a moving car


class Part:
    """One circle of the hull for the walkers (sim._rehash)."""
    __slots__ = ("x", "y", "z", "r", "rot", "speed", "tram")

    def __init__(self) -> None:
        self.x = self.y = self.z = self.rot = self.speed = 0.0
        self.r, self.tram = WIDTH, True


class Ride:
    """A person aboard. x, z, r: place and direction in the car."""
    __slots__ = ("who", "body", "car", "x", "z", "r", "seat", "t", "budget", "at", "since")

    def __init__(self, who: str, body: Any, car: "Car", x: float, z: float, r: float) -> None:
        self.who, self.body, self.car, self.x, self.z, self.r = who, body, car, x, z, r
        self.seat: Optional[int] = None
        self.t, self.budget = time.monotonic(), 1.0
        self.at: Optional[tuple[float, float]] = None     # where the last tick has put the body: somewhere else = somebody has moved it
        self.since = time.monotonic()


class Car:
    def __init__(self, no: int, line: Line, tau: float) -> None:
        self.no, self.line = no, line
        self.phase = tau                                   # tau = now + phase on time
        self.tau, self.rate = tau, 1.0
        self.s, self.dir, self.v = 0.0, 0, 0.0
        self.free = 99.0
        self.wait = 0.0                                    # s standing because of somebody on the rails
        self.rang = 0.0
        self.sent: tuple = ()
        self.seen = False
        self.frames: list[tuple] = []
        self.parts = [Part() for _ in range(7)]
        self.riders: dict[str, Ride] = {}
        self.seats: dict[int, str] = {}
        self.driver: Optional["Shift"] = None
        self.told: list = []                               # who is where, as the clients know it
        self.told_at = 0.0
        self.x = self.z = self.y = 0.0

    # -- timetable
    @property
    def call(self) -> tuple[Call, bool]:
        return self.line.call_at(self.tau)

    def open_side(self) -> int:
        """Side of the open doors now (1 right, -1 left of the path), 0 = shut."""
        if self.driver is not None:
            return self.driver.open
        c, here = self.call
        t = self.tau % self.line.period
        return c.side if here and c.arr + OPEN_IN <= t <= c.dep - SHUT_IN else 0

    def place(self) -> None:
        """Frames of the three sections from the couplings on the rails."""
        q = self.line.joints(self.dir, self.s)
        self.frames = []
        for a, b in zip(q, q[1:]):
            dx, dz = b[0] - a[0], b[2] - a[2]
            l = math.hypot(dx, dz) or 1.0
            self.frames.append(((a[0] + b[0]) / 2, (a[2] + b[2]) / 2, dx / l, dz / l, a[1], b[1], math.atan2(dx, dz)))
        m = self.frames[1]
        self.x, self.z, self.y = m[0], m[1], (m[4] + m[5]) / 2

    def world(self, lx: float, lz: float, floor: float = FLOOR) -> tuple[float, float, float, float]:
        i = 0 if lz < JOINTS[1] else 1 if lz <= JOINTS[2] else 2
        x, z, ux, uz, y0, y1, rot = self.frames[i]
        a, b = JOINTS[i], JOINTS[i + 1]
        o, k = lz - (a + b) / 2, (lz - a) / (b - a)
        return x + ux * o + uz * lx, y0 + (y1 - y0) * k + floor, z + uz * o - ux * lx, rot

    def local(self, x: float, z: float) -> tuple[float, float]:
        """The opposite of `world`: the section that lies closest."""
        best = (1e9, 0.0, 0.0)
        for i, (X, Z, ux, uz, *_rest) in enumerate(self.frames):
            dx, dz = x - X, z - Z
            o, lx = dx * ux + dz * uz, dx * uz - dz * ux
            h = (JOINTS[i + 1] - JOINTS[i]) / 2
            over = max(0.0, abs(o) - h)
            if over < best[0]:
                best = (over, lx, (JOINTS[i] + JOINTS[i + 1]) / 2 + o)
        return best[1], best[2]

    def put_parts(self) -> None:
        for i, p in enumerate(self.parts):
            p.x, p.y, p.z, p.rot = self.world(0.0, -6.0 + 2.0 * i, 0.0)
            p.speed = self.v

    def front(self) -> float:
        return self.s + HALF if self.dir == 0 else self.s - HALF

    def row(self) -> list:
        d = self.driver
        if d is not None:
            return [self.no, -1, round(self.s * 100), round(self.v * 100), self.dir, d.open, d.pid]
        return [self.no, round(self.tau % self.line.period * 1000), round(self.rate * 1000), max(0, round(self.late()))]

    def late(self) -> float:
        return self.phase - self.tau

    def sits_at(self, lz: float) -> bool:
        return self.frames[0] is not None and abs(lz) <= FAR_END


class Shift:
    """A player at the controls."""

    def __init__(self, who: str, pid: Any, car: Car, now: float, rank: int) -> None:
        self.who, self.pid, self.car, self.rank = who, pid, car, rank
        self.t0, self.at = now, now
        self.throttle = 0
        self.open = 0
        self.opened = 0.0
        self.marks: list[float] = []
        self.goal: Optional[int] = None
        self.hard = 0                                      # times the automatic brake had to help
        self.hard_on = False
        self.told = 0.0


class Desk:
    """Receives the messages of the clients like the other parts of the economy do."""
    MSG = "transport"

    def __init__(self, t: "Transport") -> None:
        self.t = t

    def handle(self, pid: Any, msg: dict) -> None:
        self.t.handle(pid, msg)

    def tick(self, dh: float) -> None:
        pass


class Transport:
    DOORS, CAB = DOORS, CAB

    def __init__(self, sim: Any, **_: Any) -> None:
        self.sim, self.bus = sim, sim.bus
        self.now = time.time() % 86400.0                   # goes on evenly over a restart of the server
        self.lines: list[Line] = []
        self.cars: list[Car] = []
        self.rides: dict[str, Ride] = {}
        self.strips: dict[tuple[str, int], list] = {}
        self._k = self._sync = 0.0
        self._n = 0
        self._net: Optional[dict] = None
        self._parts: list[Part] = []
        self.store: Optional[Store] = None
        self.folk = Passengers(self)
        self.bus.on("died", self._died)
        eco = sim.economy
        if eco is not None:
            self.store = Store(eco, "transport", ("tickets",))
            eco.modules = (*eco.modules, Desk(self))
        ph = sim.physics
        if (sim.world.get("transit") or ()) and ph is not None:
            def ground(x: float, z: float, last: float) -> Optional[float]:
                return ph.ground(x, z, last) if last else ph.ground(x, z, 99.0)
            self.lines = lines_of(sim.world, ground)
        for i, ln in enumerate(self.lines):
            for d in (0, 1):
                self.strips[ln.id, d] = self._strip(ln, d)
            for j in range(int(round(ln.period / HEADWAY))):
                self.cars.append(Car(len(self.cars), ln, self.now + j * HEADWAY + i * HEADWAY / max(1, len(self.lines))))
        for c in self.cars:
            c.phase = c.tau
            self._follow(c)
            c.place()
        self.taxis = Taxis(self)

    @staticmethod
    def _strip(ln: Line, dir_: int) -> list[tuple]:
        """For every 2 m of the rails: the cells to look into, the point and the direction of travel."""
        out = []
        for i in range(int(ln.track.len // 2) + 1):
            x, _, z = ln.point(dir_, i * 2.0)
            a, b = ln.point(dir_, i * 2.0 - 1), ln.point(dir_, i * 2.0 + 1)
            l = math.hypot(b[0] - a[0], b[2] - a[2]) or 1.0
            ux, uz = (b[0] - a[0]) / l, (b[2] - a[2]) / l
            cells = {(int((x + ux * o - uz * w) // CELL), int((z + uz * o + ux * w) // CELL)) for o in (-1.0, 0.0, 1.0) for w in (-LOOK, -LOOK / 2, 0.0, LOOK / 2, LOOK)}
            out.append((tuple(cells), x, z, ux, uz))
        return out

    # -- motion
    def _follow(self, c: Car) -> None:
        """Place from the timetable."""
        c.s, c.dir = c.line.s_at(c.tau), c.line.dir_at(c.tau)

    def tick(self, dt: float) -> None:
        if not self.cars or dt <= 0 or dt >= 1.0:              # big steps = hours skipped after a pause of the server (sim.advance)
            return
        self._n += 1
        dt *= 1.0 + max(-0.015, min(0.015, 0.05 * math.remainder(time.time() - self.now, 24.0)))      # keeps pace with the clock of the traffic lights
        now = self.now = self.now + dt
        pl = self.sim._pl
        slow = [c for c in self.cars if c.driver is not None or c.phase - c.tau > 1.5]
        for c in self.cars:
            c.phase += dt
            if (self._n + c.no) % 5 == 0:
                c.seen = any((p.x - c.x) ** 2 + (p.z - c.z) ** 2 < SEEN * SEEN for p in pl)
            near = self._beside(c, slow) if slow else ()
            if c.driver is not None:
                self._look(c, near)
                self._hand(c, dt)
            elif c.seen or near or c.rate != 1.0 or c.phase - c.tau > 0.05:
                if (self._n + c.no) % 2 == 0 or c.free < 15:
                    self._look(c, near)
                self._bot(c, dt)
            else:
                c.tau += dt
                c.v = c.line.v_at(c.tau)
            if c.seen or c.riders:
                if c.driver is None:
                    self._follow(c)
                c.place()
            elif (self._n + c.no) % 5 == 0:
                if c.driver is None:
                    self._follow(c)
                c.place()
        parts: list[Part] = []
        for c in self.cars:
            if c.seen:
                c.put_parts()
                parts += c.parts
        self._parts = parts
        for r in list(self.rides.values()):
            self._carry(r)
        for c in self.cars:
            if (self._n + c.no) % 3 == 0:
                self.folk.tick(c)
                if c.riders or c.told:
                    self._tell_riders(c)
        self._tell(now)
        self.taxis.tick(dt)

    def parts(self) -> list[Part]:
        """Hulls of the cars near players, for everybody who walks."""
        return self._parts

    def _beside(self, c: Car, slow: list[Car]) -> list[Car]:
        """Cars that may stand in the way: on time nobody meets anybody, so one of the two has to be late."""
        return [o for o in (self.cars if c in slow else slow) if o is not c and abs(o.x - c.x) + abs(o.z - c.z) < 110.0]

    def _look(self, c: Car, near: Iterable[Car]) -> None:
        """Free metres of the rails ahead: people, and cars that do not keep the timetable."""
        v = c.v
        look = 6.0 + v * v / (2 * SOFT) * 1.15 + v * 0.3
        free, hit = 99.0, None
        strip, grid = self.strips[c.line.id, c.dir], self.sim._hash
        step = 1 if c.dir == 0 else -1
        f = c.front()
        i = int(round(f / 2.0))
        if c.seen:
            for k in range(int(look // 2) + 2):
                j = i + k * step
                if not 0 <= j < len(strip):
                    break
                cells, x, z, ux, uz = strip[j]
                for q in cells:
                    L = grid.get(q)
                    if L:
                        for b in L:
                            if getattr(b, "tram", False) or getattr(b, "tramcar", None) is not None or getattr(b, "building", None):
                                continue
                            dx, dz = b.x - x, b.z - z
                            r = getattr(b, "r", 0.25)
                            if abs(dx * uz - dz * ux) < WIDTH + 0.15 + r and abs(getattr(b, "y", 0.0) - c.y) < 2.5:
                                d = (j * 2.0 - f) * step + (dx * ux + dz * uz) * step - r
                                if -1.0 < d < free:
                                    free, hit = d, b
                if free < 99:
                    break
        if near:
            for o in near:
                if abs(o.x - c.x) + abs(o.z - c.z) > look * 1.5 + 30:
                    continue
                if c.wait > 8 and o.wait > 8 and c.no < o.no:
                    continue                                  # both wait for each other: one of them goes first
                for lz in (-6.0, -3.0, 0.0, 3.0, 6.0):
                    x, _, z, _ = o.world(0.0, lz)
                    for k in range(0, int(look // 2) + 3):
                        j = i + k * step
                        if not 0 <= j < len(strip):
                            break
                        _, px, pz, ux, uz = strip[j]
                        dx, dz = x - px, z - pz
                        if abs(dx) > 3.2 or abs(dz) > 3.2:
                            continue
                        if abs(dx * uz - dz * ux) < 2.3:
                            d = (j * 2.0 - f) * step + (dx * ux + dz * uz) * step - 2.5
                            if d < free:
                                free, hit = d, None
                            break
        c.free = free
        if hit is not None and free < 5:
            self._warn(c, hit, free)

    def _warn(self, c: Car, b: Any, free: float) -> None:
        """Somebody stands on the rails: the bell, and after a while he is led aside."""
        now = time.monotonic()
        if now - c.rang > 3.0:
            c.rang = now
            self.bus.push(("near", c.x, c.z, 70.0), {"type": "transport", "cmd": "bell", "car": c.no})
            if c.wait > 3 and hasattr(b, "aside"):
                b.aside()
            elif c.wait > 3 and hasattr(b, "pid"):
                self.bus.push(("player", b.pid), {"type": "toast", "text": "Вы стоите на путях. Пропустите трамвай", "kind": "warn"})
        if c.wait > 14 or free < 0.25 and c.v > 1.0:
            self._shove(c, b)

    def _shove(self, c: Car, b: Any) -> None:
        """Nobody is run over: who is in the way at the last moment finds himself beside the rails."""
        s, _ = c.line.track.nearest(b.x, b.z)
        x, _, z = c.line.point(c.dir, s)
        a, e = c.line.point(c.dir, s - 1), c.line.point(c.dir, s + 1)
        l = math.hypot(e[0] - a[0], e[2] - a[2]) or 1.0
        nx, nz = -(e[2] - a[2]) / l, (e[0] - a[0]) / l
        side = 1 if (b.x - x) * nx + (b.z - z) * nz >= 0 else -1
        ph = self.sim.physics
        for sd in (side, -side):
            for m in (PUSH, PUSH + 0.6, PUSH + 1.2):
                X, Z = x + nx * m * sd, z + nz * m * sd
                if ph.can_stand(X, Z, b.y + 0.3):
                    b.x, b.z = X, Z
                    b.y = ph.ground(X, Z, b.y + 0.3)
                    if hasattr(b, "pid"):
                        self._correct(b)
                    elif hasattr(b, "stop"):
                        b.stop()
                    return

    def _correct(self, b: Any) -> None:
        b.location = self.sim.physics.locate(b.x, b.y, b.z)
        self.bus.push(("player", b.pid), {"type": "correct", "pos": [round(b.x, 3), round(b.y, 3), round(b.z, 3)], "rot": round(b.rot, 3)})

    def _bot(self, c: Car, dt: float) -> None:
        ln, late = c.line, c.phase - c.tau
        vt = ln.v_at(c.tau)
        call, here = ln.call_at(c.tau)
        t = c.tau % ln.period
        want = 1.0
        if late > 0.05:
            want = 1.0 + min(CATCH_UP, late / 25.0) if not here else HURRY if t < call.dep - 3.0 else 1.0
        if here:
            if t >= call.dep - 0.35 and c.free < 7.0:
                want = 0.0
            elif t >= call.dep - SHUT_IN - 0.15 and t < call.dep - SHUT_IN and c.wait < 4.0 and self._runner(c, call):
                want = 0.0                                 # the driver sees somebody running to the door
            c.rate = want
        else:
            red = self._red(c) if late > 0.3 else 99.0     # a car on time never meets a red light: the timetable knows them
            if vt < 0.05 and late > 0.6:
                self._skip(c)
            free = min(c.free, red + 1.4)
            can = math.sqrt(2 * SOFT * max(0.0, free - 1.4)) if free < 90 else 99.0
            if vt > 0.3:
                want = min(want, can / vt)
            elif c.free < 2.0 or red < 17.0:
                want = 0.0
            m = max(vt, 1.5)
            if want < c.rate:
                c.rate = max(want, c.rate - HARD * dt / m)
            else:
                c.rate = min(want, c.rate + 1.6 * dt / m)
        if late < 0.02 and c.rate > 1.0:
            c.rate = 1.0
        step = c.rate * dt
        if c.tau + step > c.phase:                         # never ahead of the timetable
            step = max(0.0, c.phase - c.tau)
        c.wait = c.wait + dt if c.rate < 0.05 else 0.0
        c.v = vt * c.rate
        c.tau += step

    def _skip(self, c: Car) -> None:
        """The timetable waits for a green light here; a late car looks at the light itself instead."""
        t, ln = c.tau, c.line
        while t + 0.5 < c.phase and ln.v_at(t + 0.5) < 0.05 and not ln.call_at(t + 0.5)[1]:
            t += 0.5
        if t > c.tau:
            c.tau = t
            self._broadcast([c])

    @staticmethod
    def _red(c: Car) -> float:
        """Metres to a light that will not be green when the car gets there (a tram cannot stop within two seconds of yellow), 99 = none."""
        up = 1 if c.dir == 0 else -1
        for q, rot in c.line.lights[c.dir]:
            d = (q - c.s) * up
            if -0.6 < d < 75.0:
                t = c.phase - c.line.offset + max(0.0, d) / max(c.v, 3.5)
                if signal(rot, t) != "green" or d > 3 and signal(rot, t + 1.5) == "red":
                    return max(0.0, d)
        return 99.0

    def _runner(self, c: Car, call: Call) -> bool:
        for p in self.sim._pl:
            if p.speed > 0.7 and getattr(p, "tramcar", None) is None and abs(p.x - c.x) < 14 and abs(p.z - c.z) < 14:
                for d in DOORS:
                    x, _, z, _ = c.world(-call.side * WIDTH, d)
                    dx, dz = x - p.x, z - p.z
                    l = math.hypot(dx, dz)
                    if l < 6 and (dx * math.sin(p.rot) + dz * math.cos(p.rot)) > 0.7 * l:
                        return True
        return False

    # -- people aboard
    def _carry(self, r: Ride) -> None:
        b, c = r.body, r.car
        if r.at is not None and (abs(b.x - r.at[0]) > 0.05 or abs(b.z - r.at[1]) > 0.05):
            self._release(r)                               # home, a new life, the governor's order: somebody else has moved him
            self._say_off(r, None, "moved")
            return
        if not hasattr(b, "pid"):
            if b.person.body is not b:                     # out of everybody's sight
                self._release(r)
                return
            x, y, z, rot = c.world(r.x, r.z)
            b.x, b.y, b.z, b.rot, b.speed = x, y, z, math.remainder(rot + r.r, 2 * math.pi), 0.0
            b.anim = "sit" if r.seat is not None else "walk" if r.who == self.folk.drivers.get(c.no) else "idle"
            r.at = (x, z)
            return
        if not b.online:
            self._step_out(r, None, "offline")
            return
        x, y, z, rot = c.world(r.x, r.z)
        b.x, b.y, b.z, b.rot = x, y, z, math.remainder(rot + r.r, 2 * math.pi)
        r.at = (x, z)
        b.location = (None, 0, None)
        if r.seat is not None and b.anim in ("idle", "walk", "run", "stand"):
            b.anim = "sit"

    def _release(self, r: Ride) -> None:
        c = r.car
        if c.driver is not None and c.driver.who == r.who:
            self._end_shift(c, "left")
        c.riders.pop(r.who, None)
        if r.seat is not None:
            c.seats.pop(r.seat, None)
        self.rides.pop(r.who, None)
        r.body.tramcar = None
        self.folk.gone(r.who)

    def _say_off(self, r: Ride, pos: Optional[tuple], why: str) -> None:
        b = r.body
        pos = pos or (b.x, b.y, b.z)
        if hasattr(b, "pid"):
            self.bus.push(("player", b.pid), {"type": "transport", "cmd": "off", "pos": [round(v, 3) for v in pos], "rot": round(b.rot, 3), "why": why})

    def _exit(self, c: Car, side: int, door: float) -> Optional[tuple]:
        """A free place on the street beside a door."""
        ph = self.sim.physics
        for out in (0.65, 1.0, 1.5):
            for dz in (0.0, 0.7, -0.7, 1.4, -1.4):
                x, y, z, _ = c.world(-side * (WIDTH + out), door + dz, 0.0)
                if ph.can_stand(x, z, y + 0.3) and not any(abs(o.x - x) < 0.45 and abs(o.z - z) < 0.45 and not getattr(o, "tram", False) for o in self.sim.bodies_near(x, z) if getattr(o, "tramcar", None) is None):
                    return x, ph.ground(x, z, y + 0.3), z
        x, y, z, _ = c.world(-side * (WIDTH + 1.0), door, 0.0)
        return self.sim.nav.nearest_free(x, y, z, 6.0) if self.sim.nav is not None else None

    def _step_out(self, r: Ride, door: Optional[int], why: str) -> bool:
        c, b = r.car, r.body
        side = c.open_side() or self._kerb(c)
        d = DOORS[door] if door is not None else min(DOORS, key=lambda q: abs(q - r.z))
        p = self._exit(c, side, d)
        if p is None:
            return False
        self._release(r)
        _, _, _, rot = c.world(0.0, d)
        b.x, b.y, b.z = p[:3]
        b.rot = math.remainder(rot - side * math.pi / 2, 2 * math.pi)
        b.anim = "idle"
        if hasattr(b, "pid"):
            b.location = self.sim.physics.locate(b.x, b.y, b.z)
        self._say_off(r, p[:3], why)
        return True

    @staticmethod
    def _kerb(c: Car) -> int:
        return 1 if c.dir == 0 else -1

    @staticmethod
    def inside(x: float, z: float) -> tuple[float, float]:
        """The nearest place where a passenger can stand."""
        z = max(-FAR_END, min(FAR_END, z))
        w = BAY if any(abs(z - d) < DOOR_W - 0.05 for d in DOORS) else AISLE
        return max(-w, min(w, x)), z

    def fare(self) -> int:
        return price_of(SERVICE)

    def ticket(self, w: str) -> float:
        """Seconds the ticket is still good for."""
        t = self.store.get("tickets", w) if self.store is not None else None
        return max(0.0, float(t["until"]) - time.time()) if t else 0.0

    def _pay(self, w: str, c: Car) -> Result:
        if self.ticket(w) > 0:
            return ok(price=0)
        eco, n = self.sim.economy, self.fare()

        def go() -> Result:
            if not eco.transfer(w, "treasury", n, "билет на трамвай"):
                return fail(f"Билет стоит {n} монет, у вас не хватает")
            self.store.put("tickets", w, {"until": time.time() + TICKET})
            return ok(price=n)
        return eco.run(f"tram:{w}:{int(time.time() * 1000)}", "service", w, go)

    def board(self, pid: Any, no: Any, door: Any) -> str:
        w, b = norm(pid), player_body(self.sim, pid)
        c = self._car(no)
        if b is None or c is None or w in self.rides:
            return ""
        side = c.open_side()
        if not side:
            return "Двери закрыты, дождитесь остановки"
        if getattr(b, "slot", None):
            return "Сначала встаньте"
        lx, lz = c.local(b.x, b.z)
        k = door if isinstance(door, int) and not isinstance(door, bool) and 0 <= door < len(DOORS) else min(range(len(DOORS)), key=lambda i: abs(DOORS[i] - lz))
        if not (-side * lx > WIDTH - 0.3 and math.hypot(lz - DOORS[k], -side * lx - WIDTH) < 2.4 and abs(b.y - c.y) < 1.2):
            return "Подойдите к открытой двери"
        if len(c.riders) >= 46:
            return "В вагоне нет места, подождите следующий"
        r = self._pay(w, c)
        if not r:
            return str(r["error"])
        ride = self.rides[w] = c.riders[w] = Ride(w, b, c, -side * BAY, DOORS[k], -side * -math.pi / 2)
        b.tramcar = c.no
        b.speed = 0.0
        self._carry(ride)
        b.anim = "idle"
        self.bus.push(("player", pid), {**self._ride_msg(ride), "paid": r.get("price", 0), "from": [round(lx, 2), round(lz, 2)]})
        self.bus.emit("transport_boarded", who=w, line=c.line.id, stop=c.line.stops[c.call[0].stop]["id"])
        return ""

    def take_in(self, n: Any, c: Car, at: Optional[tuple] = None) -> Optional[Ride]:
        """A resident gets on and takes a free seat or stands; `at` = the place of the driver."""
        free = [i for i in range(len(SEATS)) if i not in c.seats]
        r = Ride(n.eid, n, c, 0.0, 0.0, 0.0)
        if at is not None:
            (r.x, r.z, r.r), r.seat = at, -1
        elif len(free) > 4:
            r.seat = n.rng.choice(free)
            r.x, r.z, r.r = SEATS[r.seat]
            c.seats[r.seat] = r.who
        else:
            spot = next(((x, z) for x, z in STANDS if not any(abs(q.x - x) < 0.5 and abs(q.z - z) < 0.5 for q in c.riders.values())), None)
            if spot is None:
                return None
            r.x, r.z, r.r = *spot, n.rng.random() * 6.283
        self.rides[r.who] = c.riders[r.who] = r
        n.tramcar = c.no
        return r

    def _tell_riders(self, c: Car) -> None:
        """Places inside of the car: the clients draw the riders from these, not from the town's snapshots."""
        now = [[r.who, round(r.x, 2), round(r.z, 2), round(r.r, 2)] for r in c.riders.values()]
        if now != c.told or self.now - c.told_at > 1.0:
            c.told, c.told_at = now, self.now
            self.bus.push(("near", c.x, c.z, 150.0), {"type": "transport", "cmd": "riders", "car": c.no, "r": now})

    def _ride_msg(self, r: Ride) -> dict:
        d = r.car.driver
        return {"type": "transport", "cmd": "ride", "car": r.car.no, "p": [round(r.x, 2), round(r.z, 2)], "r": round(r.r, 3), "seat": r.seat, "taken": sorted(r.car.seats),
                "ticket": round(self.ticket(r.who)), "driver": d is not None and d.who == r.who}

    def off(self, pid: Any, door: Any) -> str:
        r = self.rides.get(norm(pid))
        if r is None:
            return ""
        c = r.car
        if c.driver is not None and c.driver.who == r.who:
            self._end_shift(c, "left")
        if not c.open_side():
            return "Двери откроются на остановке"
        k = door if isinstance(door, int) and not isinstance(door, bool) and 0 <= door < len(DOORS) else min(range(len(DOORS)), key=lambda i: abs(DOORS[i] - r.z))
        if r.seat is None and abs(DOORS[k] - r.z) > 2.4:
            return "Подойдите к двери"
        ln, stop = c.line, c.call[0].stop
        if not self._step_out(r, k, "stop"):
            return "Здесь не выйти, снаружи тесно"
        self.bus.emit("transport_left", who=r.who, line=ln.id, stop=ln.stops[stop]["id"])
        return ""

    def sit(self, pid: Any, seat: Any) -> str:
        r = self.rides.get(norm(pid))
        if r is None or not isinstance(seat, int) or isinstance(seat, bool) or not 0 <= seat < len(SEATS) or r.seat is not None or self._drives(r):
            return ""
        x, z, rot = SEATS[seat]
        if seat in r.car.seats:
            return "Место занято"
        if math.hypot(x - r.x, z - r.z) > 1.8:
            return "Подойдите ближе"
        r.car.seats[seat] = r.who
        r.seat, r.x, r.z, r.r = seat, x, z, rot
        r.body.anim = "sit"
        self.bus.push(("player", pid), self._ride_msg(r))
        return ""

    def stand(self, pid: Any) -> str:
        r = self.rides.get(norm(pid))
        if r is not None and r.seat is not None:
            r.car.seats.pop(r.seat, None)
            r.seat = None
            r.x = math.copysign(AISLE, r.x)
            r.body.anim = "idle"
            self.bus.push(("player", pid), self._ride_msg(r))
        return ""

    def _died(self, who: Any) -> None:
        """The body stays aboard until the new life begins (then _carry lets it go); the bot takes over the controls."""
        self.taxis.died(who)
        r = self.rides.get(norm(who))
        if r is None:
            return
        if self._drives(r):
            self._end_shift(r.car, "left")
        self.stand(who)
        r.body.anim = "sleep"

    def move(self, pid: Any, d: dict) -> None:
        r, p = self.rides.get(norm(pid)), d.get("p")
        if r is None or r.seat is not None or self._drives(r) or d.get("car") != r.car.no:
            return
        if not isinstance(p, list) or len(p) != 3 or not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in p):
            return
        now = time.monotonic()
        speed = 4.0
        r.budget = min(speed * 0.8, r.budget + (now - r.t) * speed)
        r.t = now
        x, z = self.inside(float(p[0]), float(p[2]))
        l = math.hypot(x - r.x, z - r.z)
        if l > r.budget + 0.25:
            self.bus.push(("player", pid), self._ride_msg(r))
            return
        r.budget -= l
        r.x, r.z = x, z
        rot = d.get("r")
        if isinstance(rot, (int, float)) and not isinstance(rot, bool) and math.isfinite(rot):
            r.r = math.remainder(float(rot), 2 * math.pi)
        a = d.get("a")
        if r.body.anim in MOVES or l > 0.03:
            r.body.anim = a if a in ("walk", "run") and l > 0.004 else "idle"

    # -- a player drives
    def _drives(self, r: Ride) -> bool:
        return r.car.driver is not None and r.car.driver.who == r.who

    def drive(self, pid: Any) -> str:
        w = norm(pid)
        r, careers, eco = self.rides.get(w), getattr(self.sim, "careers", None), self.sim.economy
        if r is None or careers is None:
            return ""
        c = r.car
        call, here = c.call
        if c.driver is not None:
            return "За пультом уже другой водитель"
        if not here or not c.open_side():
            return "Сменить водителя можно только на остановке"
        if abs(r.z) < 4.0:
            return "Подойдите к кабине водителя"
        if w in careers.runs or w in eco.shifts:
            return "Сначала закончите другую смену"
        if careers.today(w) >= careers.wages["maxGameMinutesPerDay"]:
            return "На сегодня хватит: вы отработали полный день"
        if careers.tired(w) <= 0.62:
            return "Вам нужно поесть, попить и отдохнуть, а потом вести трамвай"
        if r.seat is not None:
            c.seats.pop(r.seat, None)
            r.seat = None
        now = time.monotonic()
        d = c.driver = Shift(w, pid, c, now, careers.rank(w, "transport_driver"))
        d.open, d.opened = call.side, now
        d.goal = self._next_stop(c, call.stop, leaving=True)[0]
        c.dir = self._next_stop(c, call.stop, leaving=True)[1]
        c.v, c.rate = 0.0, 1.0
        self._seat_driver(c, r)
        self._send_drive(c, "start")
        self._broadcast([c])
        eco.bus.emit("work_started", who=w, building="pub_tramdepot", station="transport_driver")
        return ""

    def _seat_driver(self, c: Car, r: Ride) -> None:
        e = 1 if c.dir == 0 else -1
        r.x, r.z, r.r = 0.0, CAB * e, 0.0 if e > 0 else math.pi
        r.body.anim = "sit"
        self.bus.push(("player", r.body.pid), self._ride_msg(r))

    @staticmethod
    def _next_stop(c: Car, stop: int, leaving: bool) -> tuple[int, int]:
        """(index of the next stop, direction) after `stop`; at the ends the way back begins."""
        n, d = len(c.line.stops), c.dir
        if stop == n - 1:
            d = 1
        elif stop == 0:
            d = 0
        return (stop + 1 if d == 0 else stop - 1), d

    def ctl(self, pid: Any, t: Any) -> None:
        r = self.rides.get(norm(pid))
        if r is not None and self._drives(r) and t in (-1, 0, 1) and not isinstance(t, bool):
            r.car.driver.throttle = t
            r.car.driver.at = time.monotonic()

    def doors(self, pid: Any) -> str:
        r = self.rides.get(norm(pid))
        if r is None or not self._drives(r):
            return ""
        c, d, now = r.car, r.car.driver, time.monotonic()
        if d.open:
            if now - d.opened < 4.0:
                return "Пассажиры ещё выходят"
            d.open = 0
            self._send_drive(c, "shut")
            return ""
        if c.v > 0.8:
            return "Сначала остановитесь"
        c.v = 0.0
        q = c.line.stops[d.goal]
        off = (c.s - q["s"]) * (1 if c.dir == 0 else -1)
        if abs(off) > 3.0:
            return f"До остановки ещё {abs(off):.0f} м" if off < 0 else "Вы проехали остановку"
        late = max(0.0, self._hand_late(c))
        d.marks.append(max(0.2, 1.0 - max(0.0, abs(off) - 0.4) / 3.5 - min(0.3, late / 200.0) - 0.15 * d.hard))
        d.hard = 0
        stop = d.goal
        d.open, d.opened = self._side(c, stop), now
        d.goal, c.dir = self._next_stop(c, stop, True)
        self._rejoin(c, stop)
        if (stop in (0, len(c.line.stops) - 1)):
            self._seat_driver(c, r)                        # the cab at the other end
        self._send_drive(c, "stop", stop=c.line.stops[stop]["name"], mark=round(d.marks[-1], 2), off=round(off, 1))
        self._broadcast([c])
        return ""

    @staticmethod
    def _side(c: Car, stop: int) -> int:
        q = next(x for x in c.line.calls if x.stop == stop and (x.dir == c.dir or stop in (0, len(c.line.stops) - 1)))
        return q.side

    def _rejoin(self, c: Car, stop: int) -> None:
        """Own clock of the car at the moment when the timetable stands at this stop, on this round."""
        ln = c.line
        t = c.tau % ln.period
        i = min((k for k, q in enumerate(ln.calls) if q.stop == stop), key=lambda k: abs(math.remainder(ln.calls[k].arr - t, ln.period)))
        c.tau += math.remainder(ln.calls[i].arr + OPEN_IN + 0.1 - t, ln.period)

    def _hand_late(self, c: Car) -> float:
        """Seconds behind the timetable at the stop ahead (or here)."""
        d, ln = c.driver, c.line
        q = next((x for x in ln.calls if x.stop == d.goal and (x.dir == c.dir or d.goal in (0, len(ln.stops) - 1))), None)
        return 0.0 if q is None else math.remainder(c.phase - q.arr, ln.period)

    def _hand(self, c: Car, dt: float) -> None:
        d, ln = c.driver, c.line
        now = time.monotonic()
        up = 1 if c.dir == 0 else -1
        if now - d.at > 6.0 and d.throttle > 0:
            d.throttle = 0                                 # the hand is off the lever
        if d.open:
            c.v = 0.0
            if d.throttle > 0 and now - d.opened > 4.0:
                d.open = 0
                self._send_drive(c, "shut")
            return
        q = ln.stops[d.goal]
        left = (q["s"] - c.s) * up
        lim = ln._lims[c.dir] if hasattr(ln, "_lims") else None
        if lim is None:
            ln._lims = [ln._limits(0), ln._limits(1)]
            lim = ln._lims[c.dir]
        top = VMAX
        for k in range(0, int(4 + c.v * c.v / (2 * SOFT)), 2):       # bends ahead
            i = int(round((c.s + up * k) * 2))
            if 0 <= i < len(lim):
                top = min(top, math.sqrt(lim[i] ** 2 + 2 * SOFT * k))
        safe = math.sqrt(2 * 2.4 * max(0.0, left + 2.5))             # nobody passes a stop: the automatic brake holds there
        block = math.sqrt(2 * SOFT * max(0.0, c.free - 1.4)) if c.free < 90 else 99.0
        a = 1.5 * (1 - c.v / (VMAX + 4)) if d.throttle > 0 else -2.2 if d.throttle < 0 else -0.12
        v = max(0.0, c.v + a * dt)
        cap = min(top, safe, block)
        if v > cap + 0.05 and cap < c.v:
            if safe < top and not d.hard_on and left < 3 and c.v > 2:
                d.hard_on = True
                d.hard += 1
            v = max(cap, c.v - HARD * dt)
        else:
            d.hard_on = False
            v = min(v, max(cap, 0.0))
        c.v = v
        was, c.s = c.s, max(HALF, min(ln.track.len - HALF, c.s + up * v * dt))
        for s, rot in ln.lights[c.dir]:
            if (s + up - was) * up > 0 >= (s + up - c.s) * up and signal(rot, c.phase - ln.offset) == "red":
                d.hard += 2
                self.sim.economy.toast(d.pid, "Проезд на красный: оценка за остановку ниже", "warn")
        c.wait = c.wait + dt if c.free < 2 and v < 0.05 else 0.0
        if now - d.told > 1.0:
            d.told = now
            self._send_drive(c, "state")
        if now - d.t0 > self.sim.careers.wages["shiftRealMinutes"][1] * 60.0:
            self._end_shift(c, "time")

    def _send_drive(self, c: Car, what: str, **k: Any) -> None:
        d = c.driver
        q = c.line.stops[d.goal]
        self.bus.push(("player", d.pid), {"type": "transport", "cmd": "drive", "what": what, "car": c.no, "next": q["name"], "s": round(q["s"], 1), "open": d.open, "late": round(self._hand_late(c)),
                                          "marks": [round(m, 2) for m in d.marks[-6:]], "stops": len(d.marks), **k})

    def _end_shift(self, c: Car, reason: str) -> None:
        """Pay, and the bot takes the controls: the car goes on from where it is."""
        d, c.driver = c.driver, None
        if d is None:
            return
        ln = c.line
        r = self.rides.get(d.who)
        t = c.tau % ln.period
        best = (1e9, c.tau)                                 # the moment of the timetable at which a car passes this place in this direction
        for k in range(-240, 241):
            q = c.tau + k * 0.5
            if ln.dir_at(q) == c.dir and abs(k) * 0.5 < ln.period / 2:
                e = abs(ln.s_at(q) - c.s) * 10 + abs(k) * 0.01
                if e < best[0]:
                    best = (e, q)
        c.tau = best[1]
        if d.open:
            call, here = ln.call_at(c.tau)
            if here:
                c.tau += max(0.0, call.dep - 2.2 - c.tau % ln.period)
        c.phase = c.tau + max(0.0, math.remainder(c.phase - c.tau, ln.period))
        vt = ln.v_at(c.tau)
        c.rate = min(1.0, c.v / vt) if vt > 0.3 else 1.0
        if r is not None:
            e = 1 if r.z > 0 else -1
            r.x, r.z = 0.0, 4.9 * e
            r.body.anim = "idle"
            self.bus.push(("player", d.pid), self._ride_msg(r))
        self._broadcast([c])
        self._settle(d, reason)

    def _settle(self, d: Shift, reason: str) -> None:
        careers, eco = self.sim.careers, self.sim.economy
        real = time.monotonic() - d.t0
        minutes = real / careers.hour_sec * 60.0
        out: dict = {"type": "transport", "cmd": "shift_end", "reason": reason, "stops": len(d.marks), "minutes": round(minutes), "net": 0}
        if d.marks:
            acc = sum(d.marks) / len(d.marks)
            minutes = min(minutes, len(d.marks) * 32.0 / careers.hour_sec * 60.0)        # standing about earns nothing
            p = eco.pay_shift(d.who, "transport_driver", minutes=minutes, quality=careers.quality(acc, 1.0, False), rank=d.rank,
                              demand=careers.demand("transport_driver"), tired=careers.tired(d.who), op=f"drive:{d.who}:{int(d.t0 * 1000)}:{d.car.no}")
            out["accuracy"] = round(acc, 2)
            if p:
                out.update(net=p["net"], tax=p["tax"], pay=p["pay"], debt=p.get("debt", 0))
                rec = careers.rec.setdefault(d.who, {}).setdefault("transport_driver", {"n": 0, "best": 0})
                if acc >= 0.5 and real > 150:
                    rec["n"] += 1
                rec["best"] = max(rec["best"], p["net"])
                xp = int(real / 60 * careers.xp_min * min(1.0, acc))
                if xp > 0:
                    eco.reward(d.who, xp=xp, why="опыт за смену", op=f"drive:{d.who}:{int(d.t0 * 1000)}:{d.car.no}:xp")
            else:
                out["error"] = p["error"]
        else:
            out["error"] = "Ни одной остановки, платить не за что"
        self.bus.emit("worked", who=d.who, building="pub_tramdepot", station="transport_driver", minutes=round(minutes, 1), pay=0, net=out["net"], final=True)
        self.bus.push(("player", d.pid), out)

    # -- messages
    def _car(self, no: Any) -> Optional[Car]:
        return self.cars[no] if isinstance(no, int) and not isinstance(no, bool) and 0 <= no < len(self.cars) else None

    def take(self, pid: Any, kind: str, d: dict) -> bool:
        """actions.handle asks first while somebody is aboard. True = done here."""
        if norm(pid) in self.taxis.rides:
            if kind in ("use", "door", "knock", "light", "work", "pickup", "drop"):
                self._answer(pid, "Сначала выйдите из машины")
                return True
            return kind in ("move", "stand", "jump")
        if kind == "move":
            self.move(pid, d)
            return True
        if kind == "stand":
            self._answer(pid, self.stand(pid))
            return True
        if kind in ("use", "door", "knock", "light", "jump", "work", "pickup", "drop"):
            if kind != "jump" and not (kind == "use" and str(d.get("id", "")).startswith("a:")):
                self._answer(pid, "Сначала выйдите из трамвая")
            return True
        return False

    def _answer(self, pid: Any, err: str) -> None:
        if err:
            self.bus.push(("player", pid), {"type": "toast", "text": err, "kind": "warn"})

    def handle(self, pid: Any, d: dict) -> None:
        cmd = d.get("cmd")
        if cmd == "taxi":
            self.taxis.handle(pid, d)
            return
        if cmd != "hello" and self.taxis.aboard(pid, d):
            return
        if cmd == "hello":
            self.hello(pid)
        elif cmd == "board":
            self._answer(pid, self.board(pid, d.get("car"), d.get("door")))
        elif cmd == "off":
            self._answer(pid, self.off(pid, d.get("door")))
        elif cmd == "sit":
            self._answer(pid, self.sit(pid, d.get("seat")))
        elif cmd == "stand":
            self._answer(pid, self.stand(pid))
        elif cmd == "drive":
            self._answer(pid, self.drive(pid))
        elif cmd == "ctl":
            self.ctl(pid, d.get("t"))
        elif cmd == "doors":
            self._answer(pid, self.doors(pid))
        elif cmd == "leave":
            r = self.rides.get(norm(pid))
            if r is not None and self._drives(r):
                if r.car.v > 0.3 or not r.car.driver.open and not r.car.driver.marks:
                    self._answer(pid, "Остановитесь на остановке и откройте двери")
                else:
                    self._end_shift(r.car, "left")
        elif cmd == "bell":
            r = self.rides.get(norm(pid))
            if r is not None and self._drives(r) and time.monotonic() - r.car.rang > 1.0:
                r.car.rang = time.monotonic()
                self.bus.push(("near", r.car.x, r.car.z, 90.0), {"type": "transport", "cmd": "bell", "car": r.car.no})
        elif cmd == "stop":
            self.bus.push(("player", pid), {"type": "transport", "cmd": "stop", "id": d.get("id"), "next": self.arrivals(d.get("id"))})

    def arrivals(self, stop: Any, n: int = 6) -> list[dict]:
        """The next cars at a stop: [{line, name, to, sec}]. `to` = end of the way."""
        out = []
        for c in self.cars:
            ln = c.line
            for q in ln.calls:
                if ln.stops[q.stop]["id"] == stop:
                    sec = (q.arr - c.tau) % ln.period
                    if sec > ln.period - (q.dep - q.arr):
                        sec = 0.0
                    end = ln.stops[-1 if q.dir == 0 and q.stop < len(ln.stops) - 1 else 0]
                    out.append({"line": ln.number, "name": ln.name, "color": ln.color, "to": end["name"], "sec": round(sec), "car": c.no})
        out.sort(key=lambda a: a["sec"])
        return out[:n]

    def net(self) -> dict:
        if self._net is None:
            self._net = {"v": 1, "floor": FLOOR, "headway": HEADWAY, "lines": [{
                "id": ln.id, "n": ln.number, "name": ln.name, "color": ln.color, "period": ln.period, "turn": round(ln.turn, 2), "a0": round(ln.a0, 3), "b1": round(ln.b1, 3),
                "stops": [{"id": q["id"], "name": q["name"], "s": round(q["s"], 2), "x": q["x"], "z": q["z"]} for q in ln.stops],
                "calls": [[round(c.arr, 2), round(c.dep, 2), c.stop, c.dir, c.side] for c in ln.calls],
                "y": [round(v * 100) for v in ln.track.y[::2]],
                "run": _deltas([round(v * 100) for v in ln.run])} for ln in self.lines],
                "cars": [[c.no, next(i for i, ln in enumerate(self.lines) if ln is c.line)] for c in self.cars]}
        return self._net

    def hello(self, pid: Any) -> None:
        w = norm(pid)
        self.bus.push(("player", pid), {"type": "transport", "cmd": "net", "fare": self.fare(), "ticket": round(self.ticket(w)), "t": time.monotonic() * 1000, **self.net(), "c": [c.row() for c in self.cars]})
        self.taxis.hello(pid)
        r = self.rides.get(w)
        if r is not None:                                  # came back within the grace time: still on the way
            self.bus.push(("player", pid), self._ride_msg(r))

    def _tell(self, now: float) -> None:
        self._sync += 1
        if now - self._k >= RESYNC or now < self._k:
            self._k = now
            if self.sim._pl:
                self.bus.push("all", {"type": "transport", "cmd": "cars", "t": round(time.monotonic() * 1000), "c": [c.row() for c in self.cars]})
            for c in self.cars:
                c.sent = (c.rate, c.driver is not None)
            return
        ch = [c for c in self.cars if c.seen and (c.driver is not None and self._n % 2 == 0 or c.driver is None and (c.sent == () or abs(c.sent[0] - c.rate) > 0.015 or c.sent[1]))]
        if ch:
            self._broadcast(ch)

    def _broadcast(self, cars: list[Car]) -> None:
        t = round(time.monotonic() * 1000)
        for c in cars:
            c.sent = (c.rate, c.driver is not None)
            self.bus.push(("near", c.x, c.z, 260.0), {"type": "transport", "cmd": "cars", "t": t, "c": [c.row()]})


def _deltas(v: list[int]) -> list[int]:
    return [v[0]] + [b - a for a, b in zip(v, v[1:])]
