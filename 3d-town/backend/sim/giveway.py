"""Drivers and people in the way. Who walks or runs towards the lane of a tram, a taxi or the bus is seen before he is in it: `meet` compares when he
is in the lane with when the vehicle is there. Who jumps in closer than any braking distance is led out of the lane to the side, and the vehicle
waits for these tenths of a second (`Guard.before`): nobody is driven through. Owner: TRANSPORT. The client does the same for its own player
without the delay of the network (frontend/js/transport/guard.js)."""
from __future__ import annotations

import math
import time
from typing import Any, Iterable, Optional

RUN, WALK = 5.2, 3.0
LATE = 0.15                       # s: a player is this much further than his last message
PUSH = 6.5                        # m/s sideways, out of the lane
LEAD = 0.35                       # s of the way in front of the bumper that is cleared
SIDE = 0.05                       # m between the body and the hull


class Mover:
    """Somebody on his feet who is moving, as a driver sees him."""
    __slots__ = ("b", "x", "y", "z", "vx", "vz", "v", "r", "player")

    def __init__(self, b: Any, v: float, player: bool) -> None:
        self.b, self.v, self.player = b, v, player
        self.vx, self.vz = math.sin(b.rot) * v, math.cos(b.rot) * v
        k = LATE if player else 0.0
        self.x, self.y, self.z, self.r = b.x + self.vx * k, b.y, b.z + self.vz * k, getattr(b, "r", 0.25)


def meet(lat: float, along: float, vlat: float, vlong: float, v: float, half: float, length: float) -> Optional[float]:
    """Metres from the bumper to the place where a person crosses the lane, if the vehicle and he want to be there at the same time.
    lat, along: where he is (to the side of the middle, in front of the bumper); half: half of the lane with his body; v, length: the vehicle."""
    side = abs(lat) - half
    if side <= 0.0:                                        # he is in it: running towards the vehicle he takes a part of the braking distance
        return along + min(0.0, vlong) * (0.3 + v / 4.0) if along > -0.5 else None
    near = -vlat if lat > 0 else vlat
    if near < 0.4 or side > 9.0:
        return None
    t0, t1 = side / near, (side + 2 * half) / near
    at = along + vlong * t0
    if t0 > 3.0 or at < -0.5:
        return None
    v = max(v, 2.0)
    if at / v > t1 + 0.5 or at / v + 0.35 < t0:            # he is across long before, or runs against the side: that one is a wall
        return None
    return at


class Guard:
    def __init__(self, sim: Any) -> None:
        self.sim = sim
        self.movers: list[Mover] = []
        self._at = -1.0
        self._frame = -1
        self._cached_frame = -2
        self.now = 0.0                                     # the clock of the transport, the same one `tick` gets
        self.led: dict[Any, list] = {}                     # players led aside: [last time, x, z] until their own client has answered

    def begin(self, frame: int, now: float) -> None:
        """Start a new transport tick so `look()` runs once per tick instead of once per car."""
        self._frame, self.now = frame, now

    def look(self) -> list[Mover]:
        """Once per tick: everybody who is moving outside of the houses."""
        if self._frame >= 0:
            if self._frame == self._cached_frame:
                return self.movers
            self._cached_frame = self._frame
        else:
            now = time.monotonic()
            if now == self._at:
                return self.movers
            self._at = now
        out = []
        for p in self.sim._pl:
            v = getattr(p, "speed", 0.0)
            if v > 0.5 and not getattr(p, "building", None) and getattr(p, "tramcar", None) is None and not getattr(p, "slot", None):
                a = getattr(p, "anim", "")
                out.append(Mover(p, RUN if a in ("run", "jump") and v > 2.0 else WALK if a == "walk" and v > 1.0 else min(v, RUN), True))
        for src in (self.sim.townspeople(), self.sim.npcs.values()):
            for n in src:
                if n.speed > 0.5 and not n.building and getattr(n, "tramcar", None) is None:
                    out.append(Mover(n, n.speed, False))
        self.movers = out
        return out

    def ahead(self, x: float, z: float, y: float, rot: float, front: float, v: float, half: float, reach: float) -> tuple[float, Any]:
        """For a car without rails: free metres in front of the bumper because of somebody who is on his way into the lane."""
        s, c = math.sin(rot), math.cos(rot)
        free, hit = 99.0, None
        for m in self.look():
            dx, dz = m.x - x, m.z - z
            if abs(dx) > reach + 12 or abs(dz) > reach + 12 or abs(m.y - y) > 2.5:
                continue
            d = meet(dx * c - dz * s, dx * s + dz * c - front, m.vx * c - m.vz * s, m.vx * s + m.vz * c, v, half + m.r, 2 * front)
            if d is not None and d - m.r < free and d < reach:
                free, hit = d - m.r, m.b
        return free, hit

    def lead(self, b: Any, nx: float, nz: float, off: float, half: float, dt: float) -> bool:
        """One step sideways out of the lane. off: his distance from the middle along (nx, nz). True = he is out."""
        need = half + getattr(b, "r", 0.25) + SIDE
        if abs(off) >= need - 0.01:
            return True
        ph = self.sim.physics
        near = math.sin(b.rot) * nx + math.cos(b.rot) * nz     # he is nearly across: on in his own direction
        side = (1 if near > 0 else -1) if abs(off) < 0.5 and getattr(b, "speed", 0.0) > 0.5 and abs(near) > 0.3 else 1 if off >= 0 else -1
        for sd in (side, -side) if abs(off) < 0.6 else (side,):           # a wall beside him: the other way only from the middle
            k = min(need - off * sd, PUSH * dt) * sd
            x, y, z, _ = ph.move(b.x, b.y, b.z, nx * k, nz * k)
            got = ((x - b.x) * nx + (z - b.z) * nz) * sd
            if got > 0.3 * abs(k):
                b.x, b.y, b.z = x, y, z
                if hasattr(b, "pid"):
                    b.location = ph.locate(x, y, z)
                    self.led[b.pid] = [self.now, x, z]
                    b.pushed = getattr(b, "pushed", 0.0) + 2 * abs(got)        # not at the cost of his own steps (actions.on_move)
                return abs(off + got * sd) >= need - 0.01
        return False

    def people(self, cells: Iterable[tuple]) -> list[Any]:
        grid, out = self.sim._hash, []
        for q in cells:
            for b in grid.get(q, ()):
                if hasattr(b, "eid") and getattr(b, "tramcar", None) is None and not getattr(b, "building", None) and not getattr(b, "slot", None) and b not in out:
                    out.append(b)
        return out

    def before(self, x: float, y: float, z: float, rot: float, front: float, half: float, v: float, dt: float) -> float:
        """Clears the way of a car right before it moves. Returns the metres it may drive now."""
        s, c, go = math.sin(rot), math.cos(rot), 99.0
        r = front + v * LEAD + 1.0
        cells = {(int((x + s * o + c * w) // 2), int((z + c * o - s * w) // 2)) for o in [i * 1.0 for i in range(-int(front) - 1, int(r) + 2)] for w in (-1.4, 0.0, 1.4)}
        for b in self.people(cells):
            dx, dz = b.x - x, b.z - z
            f, o = dx * s + dz * c, dx * c - dz * s
            if abs(b.y - y) > 2.0 or not -front - 0.3 < f < front + 0.55 + v * LEAD or abs(o) >= half + 0.3:
                continue
            if not self.lead(b, c, -s, o, half, dt) and f > front - 0.3:
                go = min(go, max(0.0, f - front - getattr(b, "r", 0.25) - 0.02))
        return go

    def tick(self, now: float, correct: Any) -> None:
        """A client that has not moved its player by itself (a sleeping tab) hears where he is."""
        for pid, q in list(self.led.items()):
            if now - q[0] > 1.5:
                del self.led[pid]
                b = self.sim.player(pid)
                if b is not None and b.online and abs(b.x - q[1]) + abs(b.z - q[2]) < 1e-6:
                    correct(b)
