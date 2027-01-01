"""Residents in the trams. Owner: TRANSPORT. Only near players, and only people who really are on their way (townsfolk.py):

    meet(car)     the car comes into sight: who walks across the town just now and has a stop of the line near both ends of his way is in it already
    stop(car)     the doors open: who stands or walks near the stop and would save a good walk gets on
    tick()        who has reached his stop gets off and walks the rest
    _driver(car)  the townspeople whose trade is "водитель" sit in the cabs of the cars in sight; a player at the controls comes first (CONTRACT §26)

A passenger is an ordinary `Folk` body with the act "ride"; out of everybody's sight he turns back into his timetable from the place where he is.
"""
from __future__ import annotations

import math
from typing import Any, Iterator, Optional

from .npc import ActFail

NEAR = 260.0                      # m from a stop to the beginning and the end of a way: farther people walk
SAVES = 90.0                     # m of walking a ride must save
ABOARD = 9                        # residents in one car
AT_STOP = 16.0
LIVE = 6                          # bodies made for one car
CHANCE = 0.75
CROWD = 40                        # bodies around one player from which on no passengers are added (PER_PLAYER of townsfolk.py)


class Passengers:
    def __init__(self, t: Any) -> None:
        self.t, self.sim = t, t.sim
        self.to: dict[str, tuple] = {}                    # rider -> (car, stop where he gets off)
        self.door: dict[int, int] = {}                    # car -> stop where its doors have been handled
        self.met: set[int] = set()
        self._crew: Optional[list] = None
        self.drivers: dict[int, str] = {}                  # car -> entity id

    @property
    def folk(self) -> Any:
        return getattr(self.sim, "folk", None)

    def tick(self, c: Any) -> None:
        if self.folk is None:
            return
        if c.seen and c.no not in self.met:
            self.met.add(c.no)
            self.meet(c)
        elif not c.seen:
            self.met.discard(c.no)
            return
        self._driver(c)
        side = c.open_side()
        if not side:
            self.door.pop(c.no, None)
            return
        stop = c.call[0].stop
        if self.door.get(c.no) != stop:
            self.door[c.no] = stop
            self.stop(c, stop)
        for w in [w for w, r in c.riders.items() if w in self.to and self.to[w][1] == stop]:
            r = c.riders[w]
            if r.t <= self.t.now:                          # one after the other
                if self.t._step_out(r, None, "stop"):
                    self.to.pop(w, None)
                for q in c.riders.values():
                    if q.who in self.to:
                        q.t = self.t.now + 0.6
                break

    def _driver(self, c: Any) -> None:
        w, t = self.drivers.get(c.no), self.t
        r = c.riders.get(w) if w else None
        if w and r is None:
            self.drivers.pop(c.no)
            w = None
        if c.driver is not None:
            if r is not None:                                   # makes room for the player and gets off at the next stop
                self.drivers.pop(c.no)
                r.x, r.z = -0.15, math.copysign(4.9, r.z)
                r.body.label = "Сдал смену"
                self.to[w] = (c.no, c.driver.goal)
            return
        if r is None:
            if self.t._n % 30 < 3 and len(self.folk.active) < 145:
                busy = set(self.drivers.values())
                m = next((m for m in self._pool() if m.body is None and m.eid not in busy and (m.dep is None or m.data.get("job") == "водитель")), None)
                near = m and self.folk._near(c.x, c.z, 130.0)
                if near:
                    if m.day == -999:
                        self.folk._follow(m)
                    p = c.world(0.0, t.CAB * self._end(c))
                    self.folk._enter(m, (p[0], p[1], p[2], 0.0), near)
                    n = m.body
                    n.act = self._ride(n, "Ведёт троллейбус" if c.line.kind == "trolley" else "Ведёт трамвай", "work")
                    r = t.take_in(n, c, (0.0, t.CAB * self._end(c), 0.0))
                    self.drivers[c.no] = r.who
            return
        e = t.CAB * self._end(c)
        d = e - r.z                                             # at the end of the line he walks through the car to the other cab
        step = 1.7 * 0.3
        r.z = e if abs(d) <= step else r.z + math.copysign(step, d)
        r.r = 0.0 if (d if abs(d) > step else e) > 0 else math.pi
        r.seat = -1 if r.z == e else None

    def _pool(self) -> list:
        if self._crew is None:
            L = [m for m in self.folk._list if not m.work and 25 <= m.age < 60]      # the trade first, then others without a workplace
            self._crew = sorted(L, key=lambda m: not str(m.data.get("job", "")).startswith("водител"))[:40]
        return self._crew

    @staticmethod
    def _end(c: Any) -> int:
        call, here = c.call
        last = len(c.line.stops) - 1
        return -1 if here and call.stop == last else 1 if here and call.stop == 0 else 1 if c.dir == 0 else -1

    # -- who wants to go where
    def _leg(self, c: Any, a: tuple, b: tuple, at: int, dir_: int) -> Optional[int]:
        """The stop where somebody at `a` on the way to `b` gets off, if the ride from stop `at` is worth it."""
        L, best = c.line.stops, None
        walk = math.hypot(a[0] - b[0], a[2] - b[2])
        for i in range(len(L)):
            if (i - at) * (1 if dir_ == 0 else -1) <= 0:
                continue
            d = math.hypot(L[i]["x"] - b[0], L[i]["z"] - b[2])
            if d < NEAR and walk - d > SAVES and (best is None or d < best[0]):
                best = (d, i)
        return best and best[1]

    def meet(self, c: Any) -> None:
        call, _ = c.call
        up = 1 if c.dir == 0 else -1
        room, L = LIVE - len(c.riders), c.line.stops
        for m in self.folk._list:
            if room <= 0 or len(self.folk.active) >= 140:
                return
            if m.dep is None or m.body is not None or m.i + 1 >= len(m.stays):
                continue
            a, b = m.stays[m.i].p, m.stays[m.i + 1].p
            i = min(range(len(L)), key=lambda k: (L[k]["x"] - a[0]) ** 2 + (L[k]["z"] - a[2]) ** 2)
            if (call.stop - i) * up <= 0 or math.hypot(L[i]["x"] - a[0], L[i]["z"] - a[2]) > NEAR:
                continue                                   # he would have got on behind us
            to = self._leg(c, a, b, call.stop - up, c.dir)
            if to is None:
                continue
            near = self.folk._near(c.x, c.z, 130.0)
            if near is None or self.folk.crowd[near[1]] >= CROWD:
                return                                     # there are enough people around this player
            p = c.world(0.0, 0.0)
            self.folk._enter(m, (p[0], p[1], p[2], 0.0), near)
            n = m.body
            n.near_pid = near[1]
            self.folk.crowd[near[1]] += 1
            n.act = self._ride(n, self._going(c))
            if self._in(n, c, to):
                room -= 1

    def stop(self, c: Any, stop: int) -> None:
        q, L = c.line.stops[stop], c.line.stops
        room = ABOARD - len(c.riders)
        for n in list(self.folk.active.values()):
            if room <= 0:
                return
            if abs(n.x - q["x"]) > AT_STOP or abs(n.z - q["z"]) > AT_STOP or n.seated or n.task is not None or n.dialog_pid is not None or getattr(n, "tramcar", None) is not None or n.act_name == "ride":
                continue
            m = n.person
            if m.i + 1 >= len(m.stays) or n.rng.random() > CHANCE or not (m.dep is not None or m.stays[m.i].act == "wait"):
                continue
            to = self._leg(c, (n.x, n.y, n.z), m.stays[m.i + 1].p, stop, 1 if stop == len(L) - 1 else 0 if stop == 0 else c.dir)
            if to is not None:
                n._drop()
                n.act = self._board(n, c, stop, to)
                room -= 1

    # -- acts
    @staticmethod
    def _going(c: Any) -> str:
        return "Едет на троллейбусе" if c.line.kind == "trolley" else "Едет на трамвае"

    def _ride(self, n: Any, label: str = "Едет на трамвае", kind: str = "go") -> Iterator[None]:
        n.act_name, n.label, n.kind_out, n.prop = "ride", label, kind, None
        while getattr(n, "tramcar", None) is not None:
            yield

    def _board(self, n: Any, c: Any, stop: int, to: int) -> Iterator[None]:
        n.act_name, n.label, n.kind_out = "ride", "Спешит на троллейбус" if c.line.kind == "trolley" else "Спешит на трамвай", "go"
        side = c.open_side()
        doors = [p for p in (self.t._exit(c, side, d) for d in self.t.DOORS) if p]
        if not doors:
            raise ActFail()
        p = min(doors, key=lambda p: (p[0] - n.x) ** 2 + (p[2] - n.z) ** 2)
        yield from n.goto(*p, n.person.v * 1.5, 0.7)
        if c.open_side() and c.call[0].stop == stop and math.hypot(n.x - p[0], n.z - p[2]) < 1.0 and self._in(n, c, to):
            m = n.person
            if m.dep is None:                               # he has waited for it
                m.dep = self.sim.clock.abs_hours
            yield from self._ride(n, self._going(c))

    def _in(self, n: Any, c: Any, to: int) -> bool:
        r = self.t.take_in(n, c)
        if r is None:
            return False
        n.stop()
        n.speed = 0.0
        r.t = self.t.now + n.rng.random()
        self.to[r.who] = (c.no, to)
        return True

    def gone(self, who: str) -> None:
        self.to.pop(who, None)
