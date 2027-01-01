"""Residents: body (movement, doors, seats) and activities.

An activity is a generator: every `yield` gives the tick back. `yield from self.goto(...)`, `self.sit(...)`, `self.pause(...)` are its
building blocks; a failed precondition raises ActFail and the planner picks something else (the failed act is avoided for a while).
Movement rules: only along nav paths through `Physics.move`, doors are opened through `sim.doors` and waited for, a seat is entered
from its approach point and left back to it.
"""
from __future__ import annotations

import math
import random
from typing import Any, Generator, Iterable, Optional

from world.physics import JUMP_COST, TOOK_OFF, Jump

from .needs import Needs, illness_risk
from .schedule import (BEDS, BENCHES, JOB_STATIONS, OUTDOOR_JOBS, PLAYGROUND, SOFT_SEATS, STATIONS, TABLE_SEATS, Option, ahead,
                       make_effects, within)

Act = Generator[None, None, None]
WALK, FAST, RUN = 1.9, 2.6, 4.6
ACCEL, BRAKE = 4.5, 9.0
TURN = 7.0                    # rad/s
R = 0.25
PI2 = 2 * math.pi


class ActFail(Exception):
    pass


def adiff(a: float, b: float) -> float:
    """Shortest turn from b to a."""
    return (a - b + math.pi) % PI2 - math.pi


class Mover:
    """A body that follows nav paths. Shared by residents and pets."""

    r = R
    reach = 0.55              # comfortable distance to other bodies, centre to centre
    door_opener = True

    def __init__(self, sim: Any, eid: str) -> None:
        self.sim, self.eid = sim, eid
        self.x = self.y = self.z = 0.0
        self.rot = 0.0
        self.speed = 0.0
        self.pace = WALK
        self.path: list = []
        self.pi = 0
        self.nav_error = ""
        self.anim, self.emo, self.prop = "idle", "neutral", None
        self.look_at: Any = None
        self.talk = False
        self.seated: Optional[str] = None          # interact id while in a slot
        self.jump = Jump()
        self._job: Optional[tuple] = None          # (search in the queue, pace)
        self.lod = 1                                # 1 watched, 3 far, 5 very far: steps between two decisions
        self._exit: Optional[tuple] = None         # where a body getting up is heading
        self.near_player = True
        self.building: Optional[str] = None
        self.level = 0
        self.room: Optional[str] = None
        self.face: Optional[float] = None          # rotation to turn to while standing
        self.dt = 0.1
        self.acc = self.sec = 0.0                  # time owed to tick / slow_tick
        self._block_t = 0.0
        self._best = 1e9
        self._rest: list[float] = []
        self._best_t = 0.0
        self._ghost = 0.0
        self._side = 1.0
        self._replans = 0
        self.stats = {"ghost": 0, "replan": 0, "max_block": 0.0, "dist": 0.0}

    # -- path ---------------------------------------------------------------
    def set_path(self, path: Optional[list], pace: float = WALK) -> None:
        self._drop_job()
        self.path = list(path or ())
        self.pi = 0
        self.pace = pace
        self.nav_error = ""
        self._best, self._best_t, self._block_t, self._replans = 1e9, 0.0, 0.0, 0
        self._rest = [0.0] * len(self.path)          # metres from every node to the end
        for i in range(len(self.path) - 2, -1, -1):
            a, b = self.path[i], self.path[i + 1]
            self._rest[i] = self._rest[i + 1] + math.hypot(a[0] - b[0], a[2] - b[2])
        if self.path and math.hypot(self.path[0][0] - self.x, self.path[0][2] - self.z) < 0.3 and not self._door_at(0) and (len(self.path) < 2 or self._free_leg(self.path[1])):
            self.pi = 1

    def _free_leg(self, p: Any) -> bool:
        """The first metre towards p touches no corner (the way was measured from its own first node, not from the body)."""
        dx, dz, ph = p[0] - self.x, p[2] - self.z, self.sim.physics
        d = math.hypot(dx, dz) or 1.0
        return all(ph.can_stand(self.x + dx / d * k * 0.12, self.z + dz / d * k * 0.12, self.y, self.r * 0.8) for k in range(1, int(min(d, 1.0) / 0.12) + 1))

    def _moved_off(self, job: Any) -> bool:
        """The body was led away while the search waited in the queue (a talk): the way does not start here any more."""
        a = job.start
        return math.hypot(a[0] - self.x, a[2] - self.z) > 0.1 and bool(job.path) and not self.straight(*job.path[0][:3])

    def ask_path(self, goal: Any, pace: float) -> None:
        """A new way to the same goal. The search waits in the queue of the navigator, the old way is used until then."""
        self._drop_job()
        self._job = (self.sim.request_path(self, tuple(goal[:3])), pace)

    def _drop_job(self) -> None:
        if self._job is not None:
            if not self._job[0].done:
                self._job[0].cancel()
            self._job = None

    def _take_job(self) -> None:
        job, pace = self._job
        if not job.done:
            return
        self._job = None
        if job.path and not self.near_player and self._moved_off(job):
            self.path, self.pi = [], 0
            self.ask_path(job.path[-1], pace)
        elif job.path:
            n, bt = self._replans, self._block_t
            self.set_path(job.path, pace)
            self._replans, self._block_t = n, bt
            p = self.path[min(self.pi, len(self.path) - 1)]
            self._best = math.hypot(p[0] - self.x, p[2] - self.z) + self._rest[min(self.pi, len(self.path) - 1)]      # a new way is not yet progress
        elif self.pi >= len(self.path):
            self.nav_error = "no_path"

    def _door_at(self, i: int) -> Optional[str]:
        p = self.path[i]
        return p[3] if len(p) > 3 else None

    @property
    def moving(self) -> bool:
        return self.pi < len(self.path) or self._job is not None

    def stop(self) -> None:
        self._drop_job()
        self.path, self.pi, self.speed = [], 0, 0.0

    def _doors(self) -> bool:
        """Opens the doors just ahead. True = must wait for a leaf."""
        d, x, z = 0.0, self.x, self.z
        for i in range(self.pi, min(self.pi + 4, len(self.path))):
            p = self.path[i]
            d += math.hypot(p[0] - x, p[2] - z)
            x, z = p[0], p[2]
            did = self._door_at(i)
            if did and d < 2.4:
                door = self.sim.physics.doors.get(did) if hasattr(self.sim.physics, "doors") else None
                st = self.sim.doors.state(did)
                if not st["target"] or d < 1.4:
                    if not self.sim.doors.open(did, self.eid):
                        self.nav_error = "locked"
                        self.stop()
                        return True
                if (door.solid if door is not None else st["open01"] < 0.6) and d < 1.15:
                    return True
            if d > 2.4:
                break
        return False

    def _closed(self, did: str) -> bool:
        door = self.sim.physics.doors.get(did)
        return door.solid if door is not None else self.sim.doors.state(did)["open01"] < 0.6

    def hop(self) -> None:
        """A small jump by the same physics as the players'. Nobody looks: nothing happens."""
        if self.near_player and not self.seated and (self.pace < 3.5 or self.pi >= len(self.path)):        # `pace` stays from the last run, also while a way is searched
            self.jump.ask()

    def _air(self, dt: float, vx: float = 0.0, vz: float = 0.0, near: Any = ()) -> None:
        j = self.jump
        j.rest = max(j.rest, 0.0)
        self.x, self.y, self.z, _, ev = self.sim.physics.step(j, self.x, self.y, self.z, vx, vz, dt, self.r, near)
        if ev & TOOK_OFF and "energy" in self.needs:
            self.needs["energy"] = max(0.0, self.needs["energy"] - JUMP_COST)

    def _jumping(self) -> bool:
        j = self.jump
        if self.seated or not self.near_player:
            if j.h or j.v or j.want > 0:
                j.reset()
            return False
        return j.h > 0 or j.v > 0 or j.want > 0

    def advance(self, dt: float) -> None:
        """One movement step along the path."""
        if self.jump.rest > 0 and not self._jumping():
            self.jump.rest -= dt                        # the pause after a landing ends also when nobody jumps: else every second hop was refused
        if self._job is not None:
            self._take_job()
        if self.pi >= len(self.path):
            if self._jumping():
                self._air(dt)
            self.speed = max(0.0, self.speed - BRAKE * dt)
            if self.face is not None:
                self._turn(self.face, dt)
            return
        if self._doors():
            self.speed = 0.0
            if self.moving:
                self._block_t += dt
                if self._block_t > 6.0:
                    self.nav_error = "door"
                    self.stop()
            return
        if self.near_player:
            self._walk_near(dt)
        else:
            self._walk_far(dt)

    def _leaf_ahead(self, did: str, p: Any) -> bool:
        """The node before the door is behind the body, the leaf itself still lies between it and the next node."""
        d = self.sim.doors.doors[did]
        ux, uz, vx, vz = p[0] - self.x, p[2] - self.z, d["x"] - self.x, d["z"] - self.z
        n = ux * ux + uz * uz
        return 0.0 < ux * vx + uz * vz <= n and vx * vx + vz * vz < 2.0

    def _walk_far(self, dt: float) -> None:
        """Nobody watches: the same path, the same doors, without collision queries."""
        left = self.pace * dt
        self.speed = self.pace
        while left > 1e-6 and self.pi < len(self.path):
            p = self.path[self.pi]
            dx, dz = p[0] - self.x, p[2] - self.z
            d = math.hypot(dx, dz)
            if d > 1e-4:
                self.rot = math.atan2(dx, dz)
            back = self._door_at(self.pi - 1) if self.pi else None
            if back and self._closed(back) and self._leaf_ahead(back, p):
                # stood in front of the leaf so long (a talk, a far slow step) that it has closed again
                if not self.sim.doors.open(back, self.eid):
                    self.nav_error = "locked"
                    self.stop()
                return
            did = self._door_at(self.pi)
            if did and d < left + 0.9:              # the node lies in front of the leaf: stop there until it is open
                wait = self._doors()
                if not self.moving:
                    return
                if wait or self._closed(did):
                    if d > 1e-4:
                        self._slide(p, min(1.0, left / d))
                    return
            if d <= left:
                self.x, self.y, self.z = p[0], p[1], p[2]
                left -= d
                self.pi += 1
            else:
                self._slide(p, left / d)
                left = 0.0
        self._block_t = 0.0

    def _slide(self, p: Any, k: float) -> None:
        self.x += (p[0] - self.x) * k
        self.z += (p[2] - self.z) * k
        y, ph = self.y + (p[1] - self.y) * k, self.sim.physics
        g = ph.ground(self.x, self.z, max(y, self.y) + 0.15)
        if g is None:                              # the deck of an arched bridge is higher than both banks
            g = ph.ground(self.x, self.z, self.y + 1.0)
        self.y = g if g is not None and abs(g - self.y) < 1.5 else y

    def _walk_near(self, dt: float) -> None:
        last = self.pi == len(self.path) - 1
        p = self.path[self.pi]
        dx, dz = p[0] - self.x, p[2] - self.z
        d = math.hypot(dx, dz)
        while d < (0.05 if last else 0.16) or (not last and self._passed(dx, dz, d)):
            self.pi += 1
            if last:
                self.speed *= 0.3
                return
            last = self.pi == len(self.path) - 1
            p = self.path[self.pi]
            dx, dz = p[0] - self.x, p[2] - self.z
            d = math.hypot(dx, dz)
        ux, uz = dx / d, dz / d
        want = self.pace
        if last:
            want = min(want, math.sqrt(2 * 3.0 * d) + 0.12)
        want *= max(0.35, math.cos(min(1.4, abs(adiff(math.atan2(ux, uz), self.rot)))))
        near = []
        if self._ghost > 0:
            self._ghost -= dt
        else:
            ux, uz, want, near = self._avoid(ux, uz, want, d, last)
        self.speed += max(-BRAKE * dt, min(ACCEL * dt, want - self.speed))
        step = min(self.speed * dt, d) if not near else self.speed * dt
        self._turn(math.atan2(ux, uz), dt)
        if step > 1e-5:
            ox, oz = self.x, self.z
            if self._jumping():
                self._air(dt, ux * step / dt, uz * step / dt, near)
            else:
                self.x, self.y, self.z, _ = self.sim.physics.move(self.x, self.y, self.z, ux * step, uz * step, self.r, near)
            self.stats["dist"] += math.hypot(self.x - ox, self.z - oz)
        self._watch(p, dt)

    def _passed(self, dx: float, dz: float, d: float) -> bool:
        """The waypoint is already behind and the next one is directly reachable."""
        if d > 0.45 or self._door_at(self.pi):
            return False
        q, p = self.path[self.pi + 1], self.path[self.pi]
        return dx * (q[0] - p[0]) + dz * (q[2] - p[2]) < 0

    def _avoid(self, ux: float, uz: float, want: float, d: float, last: bool) -> tuple[float, float, float, list]:
        ax = az = 0.0
        solid = []
        for o in self.sim.bodies_near(self.x, self.z):
            if o is self or abs(o.y - self.y) > 1.2 or getattr(o, "seated", None) or getattr(o, "slot", None):
                continue
            ox, oz = o.x - self.x, o.z - self.z
            q = ox * ox + oz * oz
            rr = self.r + getattr(o, "r", R)
            if q > (rr + 1.3) ** 2:
                continue
            q = math.sqrt(q) or 1e-3
            if q < rr + 0.35:
                solid.append((o.x, o.y, o.z, getattr(o, "r", R)))
            fwd = ox * ux + oz * uz
            lat = ox * -uz + oz * ux              # positive = the other is on the left... of (ux,uz) rotated
            if q < rr + 0.12:                     # too close: spread out
                k = (rr + 0.12 - q) / 0.12
                ax -= ox / q * k * 0.9
                az -= oz / q * k * 0.9
            if fwd > 0 and abs(lat) < rr + 0.12:
                k = (1.0 - max(0.0, q - rr) / 1.3) * 1.15
                s = self._side if abs(lat) < 0.12 else (-1.0 if lat > 0 else 1.0)
                ax += -uz * s * k
                az += ux * s * k
                same = math.sin(o.rot) * ux + math.cos(o.rot) * uz > 0.5 and getattr(o, "speed", 0) > 0.4
                if same and q < rr + 0.7:         # do not run into the back of a slower walker
                    want = min(want, max(0.5, o.speed * 0.95))
                elif q < rr + 0.3:
                    want *= 0.55
                if last and d < rr + 0.25 and q < rr + d:   # somebody stands exactly on the goal
                    self._block_t += self.dt * 2
        if ax or az:
            vx, vz = ux + ax, uz + az
            v = math.hypot(vx, vz)
            if v > 1e-3:
                ux, uz = vx / v, vz / v
        return ux, uz, want, solid

    def _watch(self, p: Any, dt: float) -> None:
        """Progress watchdog: sidestep the other way -> new path -> pass through people (never through walls) -> fail."""
        d = math.hypot(p[0] - self.x, p[2] - self.z) + self._rest[self.pi]      # the whole way left: swaying between two nodes is not progress
        if d < self._best - 0.12:
            self._best, self._best_t = d, 0.0
            self._block_t = max(0.0, self._block_t - 0.5)
            return
        self._best_t += dt
        if self._best_t < 1.2:
            return
        self._best_t, self._best = 0.0, d
        self._block_t += 1.2
        self._side = -self._side
        self.stats["max_block"] = max(self.stats["max_block"], self._block_t)
        if self._block_t >= 2.4 and self._replans < 4:
            self._replans += 1
            self.stats["replan"] += 1
            self.ask_path(self.path[-1], self.pace)
        if self._block_t >= 3.6 and self._ghost <= 0:
            self._ghost = 1.6
            self.stats["ghost"] += 1
        if self._block_t > 12.0:
            self.nav_error = "stuck"
            self.stop()

    def _turn(self, to: float, dt: float) -> None:
        d = adiff(to, self.rot)
        m = TURN * dt
        self.rot = (to if abs(d) <= m else self.rot + math.copysign(m, d)) % PI2

    def face_to(self, x: float, z: float) -> None:
        if abs(x - self.x) + abs(z - self.z) > 0.05:
            self.face = math.atan2(x - self.x, z - self.z)

    def locate(self) -> None:
        self.building, self.level, self.room = self.sim.where(self.x, self.y, self.z)

    # -- generator blocks -----------------------------------------------------
    def straight(self, x: float, y: float, z: float) -> bool:
        """A few free steps in the open or inside one room need no path search."""
        dx, dz, ph = x - self.x, z - self.z, self.sim.physics
        d = math.hypot(dx, dz)
        if d > 6.0 or abs(y - self.y) > 0.25 or not ph.line_clear(self.x, self.y + 0.35, self.z, x, y + 0.35, z, self.r + 0.03):
            return False
        n = int(d / 0.12) + 1                       # fine enough for the corner of a flower bed
        # never through a doorway: a path of the navigator knows the door and opens it
        if ph.doors_near(self.x, self.y, self.z, 0.7) or any(ph.doors_near(self.x + dx * i / n, y, self.z + dz * i / n, 0.7) for i in range(4, n + 1, 4)) or ph.doors_near(x, y, z, 0.7):
            return False
        return all(ph.can_stand(self.x + dx * i / n, self.z + dz * i / n, self.y + (y - self.y) * i / n, self.r) for i in range(1, n + 1))

    def goto(self, x: float, y: float, z: float, pace: float = WALK, tol: float = 0.2) -> Act:
        """Walks to a point. Raises ActFail when there is no way."""
        attempt = again = 0
        while attempt < 3:
            if abs(y - self.y) < 0.6 and (x - self.x) ** 2 + (z - self.z) ** 2 < tol * tol:
                self.stop()
                return
            if attempt == 0 and self.straight(x, y, z):
                path = [(x, y, z, None)]
            else:
                job = self.sim.request_path(self, (x, y, z))
                t = 0.0
                try:
                    while not job.done:
                        yield
                        t += self.dt
                        if t > 20:
                            raise ActFail("nav_timeout")
                finally:
                    if not job.done:                # changed the mind: do not burden the queue
                        job.cancel()
                if self._moved_off(job) and again < 4:
                    again += 1
                    continue
                path = job.path
            attempt += 1
            if not path and attempt < 3 and self.off_stairs(y):
                while self.moving:
                    yield
                continue
            if not path:
                near = self.sim.nav.nearest_free(x, y, z) if attempt == 1 else None
                if near and math.hypot(near[0] - x, near[2] - z) < 1.5:
                    x, y, z = near
                    continue
                raise ActFail("no_path")
            self.set_path(path, pace)
            self.face = None
            while self.moving:
                yield
                g = self.path[-1] if self.path else None
                # a crowd around the goal: close enough is fine
                if g and self._block_t > 1.5 and self.pi == len(self.path) - 1 and math.hypot(g[0] - self.x, g[2] - self.z) < 0.9:
                    self.stop()
                    return
            if not self.nav_error:
                return
            if self.nav_error == "locked":
                raise ActFail("locked")
        raise ActFail(self.nav_error or "stuck")

    def off_stairs(self, y: float) -> bool:
        """No search can start in the middle of a flight of stairs: go straight to its end, the one closer to height y."""
        ph, nav, best = self.sim.physics, self.sim.nav, None
        if nav.nearest_free(self.x, self.y, self.z, 0.6) is not None:
            return False
        for k in range(32):
            a, h = k * PI2 / 32, self.y
            for i in range(1, 32):
                d = i * 0.15
                x, z = self.x + math.sin(a) * d, self.z + math.cos(a) * d
                g = ph.ground(x, z, h)
                if g is None or abs(g - h) > 0.3 or not ph.can_stand(x, z, g, self.r * 0.8):
                    break
                h = g
                p = nav.nearest_free(x, h, z, 0.3)
                if p is not None and abs(p[1] - h) < 0.1:
                    c = abs(h - y) * 3 + d
                    if best is None or c < best[0]:
                        best = (c, (x, h, z, None))
                    break
        if best is None:
            return False
        self.set_path([best[1]], WALK)
        return True

    def pause(self, sec: float) -> Act:
        t = 0.0
        while t < sec:
            yield
            t += self.dt

    def glide(self, x: float, y: float, z: float, rot: float, sec: float = 0.45) -> Act:
        """Short interpolation between an approach point and a slot."""
        x0, y0, z0, r0, d, t = self.x, self.y, self.z, self.rot, adiff(rot, self.rot), 0.0
        while t < sec:
            yield
            t += self.dt
            k = min(1.0, t / sec)
            k = k * k * (3 - 2 * k)
            self.x, self.y, self.z = x0 + (x - x0) * k, y0 + (y - y0) * k, z0 + (z - z0) * k
            self.rot = (r0 + d * k) % PI2
        self.x, self.y, self.z, self.rot = x, y, z, rot % PI2

    def take_slot(self, it: dict, slot: int, pace: float = WALK) -> Act:
        """Walk to the approach point, take the slot, move into it."""
        s = it["slots"][slot]
        yield from self.goto(s["ax"], s["ay"], s["az"], pace)
        if not self.sim.slots.take(it["id"], slot, self.eid):
            raise ActFail("busy")
        self.seated, self._exit = it["id"], None
        self.anim = "idle"
        same = math.hypot(s["x"] - s["ax"], s["z"] - s["az"]) < 0.05
        yield from self.glide(s["x"], s["y"], s["z"], s["rotY"], 0.25 if same else 0.5)

    def leave_slot(self) -> Act:
        """Always back to the approach point. An interrupted exit is finished by the next call."""
        if not self.seated:
            return
        got = self.sim.slots.release(self.eid)
        if got:
            self._exit = got["pos"]
        if self._exit:
            x, y, z = self._exit
            self.anim = "idle"
            yield from self.glide(x, y, z, self.rot, 0.4)
            g = self.sim.physics.ground(self.x, self.z, self.y)
            if g is not None:
                self.y = g
        self.seated, self._exit = None, None


class Npc(Mover):
    def __init__(self, sim: Any, data: dict, table: dict) -> None:
        super().__init__(sim, "n:" + data["id"])
        self.data = data
        self.id, self.n, self.name = data["id"], data["n"], data["name"]
        self.age, self.g, self.job, self.work = data["age"], data["gender"], data["job"], data.get("work")
        self.child, self.minor = self.age < 13, self.age < 18
        h = data["house"]
        self.house = h if isinstance(h, str) else "house_%02d" % h
        self.bed, self.bed_slot = data.get("bed") or self.house + "/bed_main", data.get("bedSlot", 0)
        self.traits, self.eff = data["character"], make_effects(data["character"], table)
        self.friendliness, self.interests = data["friendliness"], data["interests"]
        self.fav_places, self.voice, self.sched = data["favPlaces"], data["voice"], data["schedule"]
        self.look = data["look"]
        self.height = self.look["height"]
        self.dogs = [p for p in data.get("pets", ()) if sim.pet_species(p) == "dog"]
        self.rng = random.Random(sim.seed * 31 + self.n)
        self.money = data["money"]
        self.needs = Needs(**{k: self.rng.uniform(62, 95) for k in ("hunger", "sleep", "energy", "social", "rest", "fun")})
        self.r = 0.2 if self.child else R
        self.outfit = "home"
        self.ill = False
        self.soaked = 0.0
        self.umbrella = False
        # planning
        self.plan: list[dict] = []
        self.plan_day = -1
        self.today: dict = {"meals": [], "places": [], "dressed": False, "washed": False, "works": False, "talks": 0}
        self.sleep_shift = self.wake_shift = 0.0
        self.invites: list[dict] = []
        self.avoid: dict[str, float] = {}
        self.act: Optional[Act] = None
        self.act_name, self.act_place, self.act_args = "", "", {}
        self.act_score, self.act_until, self.act_hard = 0.0, 0.0, False
        self.label = "Дома"
        self.kind_out = "home"
        # social
        self.convo: Any = None
        self.dialog_pid: Optional[str] = None
        self.dialog_t = 0.0
        self.companion: Optional[str] = None       # who I follow
        self.no_talk = 0.0
        self.overlay: Optional[tuple[str, str]] = None
        self.overlay_t = 0.0
        self.look_t = 0.0
        self._think = self.rng.random() * 4
        self._hist: dict = {"places": {}, "fails": {}}
        self.coarse = ""
        self.visitor = False
        self.sec = self.rng.random()

    # -- facts ----------------------------------------------------------------
    @property
    def pid_ref(self) -> str:
        return self.eid

    @property
    def location(self) -> str:
        return self.room or self.building or self.sim.poi_at(self.x, self.z) or "town"

    @property
    def outdoors(self) -> bool:
        return self.building is None

    @property
    def asleep(self) -> bool:
        return self.anim == "sleep"

    @property
    def activity(self) -> dict:
        """`kind` starts with work/shop/eat only while the person really does it at the place (economy counts wages by it)."""
        return {"kind": self.kind_out, "label": self.label, "until": round(self.act_until, 2) or None, "place": self.act_place}

    @property
    def place_id(self) -> Optional[str]:
        return self.building or self.sim.poi_at(self.x, self.z)

    @property
    def bedtime(self) -> float:
        return (self.sched["sleep"] + self.sleep_shift) % 24

    @property
    def waketime(self) -> float:
        return (self.sched["wake"] + self.wake_shift) % 24

    @property
    def lunch_time(self) -> float:
        return 11.8 + (self.n * 7 % 5) * 0.3 if not self.child else 11.4 + (self.n % 3) * 0.2

    def meal_times(self) -> list[tuple[str, float]]:
        b = self.waketime + 0.25
        return [("breakfast", b), ("lunch", max(self.lunch_time + 0.6, b + 3)), ("supper", self.sched.get("supper", 19.0))]

    def dist_to(self, place: str) -> float:
        p = self.sim.places.point_of(place)
        return math.hypot(p[0] - self.x, p[1] - self.z) if p else 0.0

    def whim(self, key: str) -> float:
        """0..1, stable for one day: the mood of the day for a certain thing."""
        h = 2166136261
        for ch in f"{self.id}|{self.plan_day}|{key}":
            h = ((h ^ ord(ch)) * 16777619) & 0xFFFFFFFF
        return (h >> 7) % 1000 / 1000.0

    def failed(self, act: str) -> bool:
        return self.avoid.get(act, 0.0) > self.sim.clock.abs_hours

    def say(self, text: str, sec: float = 3.2, emo: Optional[str] = None) -> None:
        self.sim.npc_say(self.id, text, sec, emo)

    def line(self, kind: str) -> str:
        return self.rng.choice(self.voice[kind])

    def do_overlay(self, anim: str, emo: str, sec: float) -> None:
        self.overlay, self.overlay_t = (anim, emo), sec

    # -- tick -------------------------------------------------------------------
    def tick(self, dt: float) -> None:
        sim = self.sim
        self.dt = dt
        if self.overlay_t > 0:
            self.overlay_t -= dt
            if self.overlay_t <= 0:
                self.overlay = None
        if self.look_t > 0:
            self.look_t -= dt
            if self.look_t <= 0:
                self.look_at = None
        if self.no_talk > 0:
            self.no_talk -= dt
        if self.convo is not None or self.dialog_pid is not None:
            if self.dialog_pid is not None:
                sim.social.tick_dialog(self, dt)
            self.speed = 0.0
            if self._jumping():                     # an interrupted jump still lands
                self._air(dt)
            if self.face is not None and not self.seated:
                self._turn(self.face, dt)
            return
        self._think -= dt
        if self._think <= 0:
            self._think = (3.0 + self.rng.random() * 2) * self.lod
            self._reconsider()
        if self.act is None:
            if not sim.may_think():                 # a whole crowd got free at once (an event is over): one after another
                return
            self._start(sim.planner.choose(self))
        self.advance(dt)
        try:
            next(self.act)
        except StopIteration:
            self._finish()
        except ActFail as e:
            self._fail(str(e))

    def _reconsider(self) -> None:
        if self.act_name in ("sleep_bed",) or self.act is None:
            return
        opts = self.sim.planner.hard_options(self)
        if not opts:
            return
        o = max(opts, key=lambda o: o.score)
        if o.act == self.act_name and (o.place == self.act_place or not o.place):
            return
        if self.act_name in ("dress",) or o.score <= self.act_score + (4 if not self.act_hard else 9):
            return
        self._start(o)

    def _start(self, o: Option) -> None:
        if self.act is not None:
            self.act.close()
            self._cleanup()
        self.act_name, self.act_place, self.act_args = o.act, o.place, o.args
        self.act_score, self.act_until, self.act_hard, self.label = o.score, o.until, o.hard, o.label
        self.kind_out = "go"
        fn = getattr(self, "act_" + o.act, None) or self.act_home
        self.act = self._wrap(fn)
        if o.place and o.place not in self.today["places"] and o.place != self.house:
            self.today["places"].append(o.place)
        if o.args.get("inv"):
            self.invites = [i for i in self.invites if i["who"] != o.args.get("who") or i["act"] != o.act]

    def _wrap(self, fn: Any) -> Act:
        self.stop()
        if self.seated and self.act_name != "sleep":
            yield from self.leave_slot()
        elif self.seated and self.seated != self._bed_id():
            yield from self.leave_slot()
        yield from fn()

    def _cleanup(self) -> None:
        self.stop()
        self.companion = None
        if self.prop != "bag":
            self.prop = None
        self.anim = "idle" if not self.seated else self.anim
        self.look_at = None
        self.face = None
        if self.emo in ("sleepy", "laugh"):
            self.emo = "neutral"
        self.sim.on_act_end(self)

    def _finish(self) -> None:
        self.sim.bus.emit("npc_action", npc=self.id, action=self.act_name, place=self.act_place)
        self._cleanup()
        self.act = None

    def _fail(self, why: str) -> None:
        key = self.act_name
        self._hist["fails"][f"{key}:{why}"] = self._hist["fails"].get(f"{key}:{why}", 0) + 1
        t = self.sim.clock.abs_hours
        self.avoid[key + ":" + self.act_place] = t + 1.0
        self.avoid[key] = t + (0.25 if key in ("work", "sleep", "dress") else 0.45)
        if len(self.avoid) > 30:
            self.avoid = {k: v for k, v in self.avoid.items() if v > t}
        self._cleanup()
        self.act = None
        self._start(Option(5, "hesitate", "Раздумывает", args={"why": why}))

    def slow_tick(self, h: float) -> None:
        """Once a second (real time): needs, health, clothes in the rain, umbrella, locations."""
        sim, w = self.sim, self.sim.weather
        self.locate()
        self.needs.tick(h, self.kind_out if self.kind_out != "go" else "", self.convo is not None or self.dialog_pid is not None, self.eff)
        out = self.outdoors
        wet = out and w.kind in ("rain", "storm") and w.intensity > 0.25
        self.umbrella = wet and not self.seated and self.kind_out not in ("work_out", "jog") and not self.child
        self.soaked = min(1.0, self.soaked + h * (0.5 if self.umbrella or self.outfit == "rain" else 2.2)) if wet else max(0.0, self.soaked - h * 1.2)
        if not self.ill and self.rng.random() < illness_risk(self, self.soaked, out and w.temp < -3 and self.outfit != "winter") * h:
            self.ill = True
            self.emo = "worried"
            sim.bus.emit("npc_ill", npc=self.id)
        elif self.ill and self.asleep and self.rng.random() < 0.025 * h:
            self.ill = False
        t = sim.clock.abs_hours
        if self.invites:
            self.invites = [i for i in self.invites if i["at"] + 1.0 > t]
        # a new waking day begins shortly before getting up
        d = int((t - self.sched["wake"] + 3.0) // 24)
        if d != self.plan_day and (self.asleep or self.plan_day < 0 or d > self.plan_day):
            sim.planner.make_day(self, d)
        if not self.overlay and not self.convo:
            self.emo = self._mood_emo()

    def _mood_emo(self) -> str:
        if self.asleep:
            return "sleepy"
        if self.ill:
            return "worried"
        m = self.needs.mood()
        if self.needs["sleep"] < 18:
            return "sleepy"
        if m < 0.42:
            return "sad"
        if self.kind_out.split("_")[0] in ("play", "event", "music", "beach", "visit", "host", "fish") and m > 0.55:
            return "happy"
        return "happy" if m > 0.8 + 0.12 * (1 - self.friendliness) else "neutral"

    def out_anim(self) -> str:
        """Animation shown to clients: overlay > movement > activity."""
        if self.jump.airborne:
            return "jump"
        if self.speed > 0.25 and not self.seated:
            if self.overlay and self.overlay[0] == "wave":
                return "wave"
            if self.prop in ("box", "basket") or (self.prop == "bag" and self.speed < 2.2):
                return "carry_walk"
            if self.umbrella:
                return "umbrella_walk"
            return "run" if self.speed > 3.4 else "fastwalk" if self.speed > 2.25 else "walk"
        if self.overlay:
            return self.overlay[0]
        if self.umbrella and self.anim == "idle":
            return "idle"
        return self.anim

    # -- building blocks ---------------------------------------------------------
    def _bed_id(self) -> Optional[str]:
        b = self.sim.places.bed_of(self.bed, self.bed_slot)
        return b[0]["id"] if b else None

    def hurry(self) -> float:
        """Late, rain or just the temperament."""
        w = self.sim.weather
        if self.outdoors and w.raining and not self.umbrella:
            return RUN if w.kind == "storm" and self.age < 60 else FAST
        b = self.sim.planner.work_block(self)
        if self.act_name == "work" and b and self.sim.clock.abs_hours > b["a"] + 0.05:
            return (RUN if self.age < 45 and self.sim.clock.abs_hours > b["a"] + 0.4 else FAST)
        return WALK * (0.82 if self.age >= 64 else 1.12 if self.child else 1.0)

    def go_building(self, b: str) -> Act:
        """Through the front door into the building."""
        self.locate()
        if self.building == b:
            return
        e = self.sim.places.entry.get(b)
        if e is None:
            raise ActFail("no_door")
        p = self.sim.inner_point(b)
        yield from self.goto(p[0], p[1], p[2], self.hurry(), 0.4)
        self.locate()
        self.sim.bus.emit("npc_arrived", npc=self.id, place=b)

    def go_poi(self, poi: str, pace: Optional[float] = None) -> Act:
        p = self.sim.places.pois.get(poi)
        if p is None:
            raise ActFail("no_place")
        r = float(p.get("r", 6))
        if math.hypot(p["x"] - self.x, p["z"] - self.z) < r:
            return
        x, y, z = self.sim.random_point(p["x"], 0.0, p["z"], r * 0.7)
        yield from self.goto(x, y, z, pace or self.hurry(), 0.5)
        self.sim.bus.emit("npc_arrived", npc=self.id, place=poi)

    def at(self, it: dict, anim: str, sec: float, prop: Optional[str] = None, slot: Optional[int] = None) -> Act:
        """Use an object standing in front of it."""
        free = self.sim.slots.free(it["id"])
        if slot is None:
            slot = next((i for i in free if it["slots"][i]["pose"] == "stand"), None)
        if slot is None:
            if not free:
                raise ActFail("busy")
            yield from self.goto(it["x"], it["y"], it["z"], self.hurry())
            self.face = it["rotY"]
        else:
            yield from self.take_slot(it, slot, self.hurry())
        old = self.prop
        if prop:
            self.prop = prop
        self.anim = anim
        yield from self.pause(sec)
        if prop:
            self.prop = old
        self.anim = "idle"
        yield from self.leave_slot()

    def sit_at(self, items: Iterable[dict], own: bool = True, near: Optional[tuple[float, float]] = None, prefer: Optional[str] = None) -> Act:
        """Sits down on the best free seat. Raises ActFail('no_seat')."""
        seats = self.sim.places.seats(items, own)
        if not seats:
            raise ActFail("no_seat")
        ox, oz = near or (self.x, self.z)
        def cost(s: tuple[dict, int]) -> float:
            q = s[0]["slots"][s[1]]
            c = math.hypot(q["ax"] - ox, q["az"] - oz) + abs(q["ay"] - self.y) * 4 + self.rng.random() * 2.5
            others = [h for h in (self.sim.slots.holder(s[0]["id"], i) for i in range(len(s[0]["slots"]))) if h]
            for h in others:                         # sit next to friends, avoid foes
                c -= self.sim.relations.value(self.eid, h) * 0.05 * (2 if h == prefer else 1)
            return c
        seats.sort(key=cost)
        err = "no_seat"
        for it, i in seats[:4]:
            if i not in self.sim.slots.free(it["id"]):
                continue
            try:
                yield from self.take_slot(it, i, self.hurry())
                return
            except ActFail as e:
                err = str(e)
        raise ActFail(err)

    def vary(self, anims: Iterable[str]) -> str:
        """A random pose, but never the one the body is in already (when there is a choice)."""
        c = [a for a in anims if a != self.anim]
        return self.rng.choice(c or [self.anim])

    def micro(self, hours: float = 0.0, sec: float = 0.0, anims: tuple[str, ...] = (), prop: Optional[str] = None) -> Act:
        """Spend time alive: glance around, shift, stretch, check the phone."""
        sim = self.sim
        end = sim.clock.abs_hours + hours + sec / sim.clock.hour_seconds * sim.clock.speed
        end = min(end, self.act_until) if self.act_until and hours else end
        base = "sit" if self.seated else "idle"
        rot0, same, spare = self.rot, 0, "rest" if self.seated else "stretch"
        while sim.clock.abs_hours < end:
            u = self.rng.random()
            self.look_at = None
            if anims and u < 0.68 and same < 3:
                same += 1
                self.anim = self.vary(anims) if len(set(anims)) > 1 else anims[0]
                self.prop = prop if prop else self.prop
                yield from self.pause(self.rng.uniform(5, 11))
            elif u < 0.8:
                self.anim, same = base if self.anim != base else spare, 0
                o = sim.interesting(self)
                if o:
                    self.look_at = o
                elif not self.seated:
                    self.face = rot0 + self.rng.uniform(-0.8, 0.8)
                yield from self.pause(self.rng.uniform(2, 4.5))
            elif u < 0.88 and self.age >= 12:
                keep, self.prop = self.prop, "phone"
                self.anim = "sit_phone" if self.seated else "phone"
                yield from self.pause(self.rng.uniform(4, 8))
                self.prop = keep
            elif u < 0.95 and not self.seated:
                self.anim = "stretch"
                yield from self.pause(2.4)
            else:
                self.anim, same = base if self.anim != base else spare, 0
                yield from self.pause(self.rng.uniform(2, 4))
        self.anim = base

    def in_house(self, kinds: Iterable[str]) -> list[dict]:
        return self.sim.places.inside(self.house, kinds)

    def pick(self, items: list[dict], anywhere: bool = False) -> Optional[dict]:
        """A near free object."""
        c = [i for i in items if self.sim.slots.free(i["id"])]
        if not c:
            return None
        if anywhere:
            return self.rng.choice(c)
        return min(c, key=lambda i: math.hypot(i["x"] - self.x, i["z"] - self.z) + abs(i["y"] - self.y) * 4)

    def try_at(self, kinds: Iterable[str], anim: str, sec: float, prop: Optional[str] = None) -> Act:
        """Optional step at home: skipped when there is no such object or somebody uses it."""
        it = self.pick(self.in_house(kinds))
        if it:
            try:
                yield from self.at(it, anim, sec, prop)
            except ActFail:
                yield from self.leave_slot()

    # -- home life ----------------------------------------------------------------
    def wanted_outfit(self) -> str:
        w, s = self.sim.weather, self.sim.clock.season
        of = self.look["outfits"]
        if self.today.get("works") and self.work in OUTDOOR_JOBS and "work" in of and not self.today.get("worked") and not (s == "winter" and self.work == "poi_plaza"):
            return "work"
        if w.kind in ("rain", "storm") and s != "winter" and "rain" in of:
            return "rain"
        if s != "winter" and w.temp < 0:
            return "winter"
        return s

    def set_outfit(self, key: str) -> None:
        if key in self.look["outfits"] and key != self.outfit:
            self.outfit = key
            self.sim.bus.push("all", {"type": "outfit", "id": self.eid, "outfit": self.look["outfits"][key]})

    def change(self, key: str) -> Act:
        if self.outfit == key:
            return
        yield from self.go_building(self.house)
        it = self.pick(self.in_house(("wardrobe", "dresser", "vanity", "coat_rack")))
        if it:
            try:
                yield from self.at(it, "gesture", 3.0)
            except ActFail:
                yield from self.leave_slot()
        else:
            self.anim = "stretch"
            yield from self.pause(2.0)
        self.set_outfit(key)

    def act_hesitate(self) -> Act:
        why = self.act_args.get("why")
        self.anim = "idle"
        if why in ("locked", "no_seat", "closed", "nobody") and self.sim.near_players(self, 25):
            self.say({"locked": "Хм, закрыто.", "closed": "Закрыто… жаль.", "no_seat": "Все места заняты.", "nobody": "Никого нет дома."}[why])
        r = self.rot
        self.face = r + self.rng.uniform(0.5, 1.1)
        yield from self.pause(1.0)
        self.face = r - self.rng.uniform(0.3, 0.9)
        yield from self.pause(1.0 + self.rng.random())

    def act_dress(self) -> Act:
        self.kind_out = "home"
        yield from self.go_building(self.house)
        if not self.today["washed"]:
            self.label = "Умывается"
            yield from self.try_at(("bath_sink",), "wash", 4.0)
            self.today["washed"] = True
        self.label = "Одевается"
        yield from self.change(self.wanted_outfit())
        self.today["dressed"] = True

    def act_sleep(self) -> Act:
        sim = self.sim
        found = sim.places.bed_of(self.bed, self.bed_slot)
        if found is None:
            raise ActFail("no_bed")
        bed, slot = found
        if self.seated != bed["id"]:
            self.label = "Идёт спать"
            yield from self.go_building(self.house)
            self.kind_out = "home"
            if not self.child:
                yield from self.try_at(("bath_sink",), "wash", 3.5)
            yield from self.change("sleep")
            if self.rng.random() < 0.5 and self.sim.near_players(self, 20):
                self.say(self.line("night"), 3.0, "sleepy")
            if slot not in sim.slots.free(bed["id"]) and sim.slots.holder(bed["id"], slot) != self.eid:
                other = [i for i in sim.slots.free(bed["id"]) if bed["slots"][i]["pose"] == "lie"]
                if not other:
                    raise ActFail("busy")
                slot = other[0]
            yield from self.take_slot(bed, slot)
        self.label, self.kind_out, self.anim = "Спит", "sleep", "sleep"
        t0 = sim.clock.abs_hours
        while True:
            yield from self.pause(3.0)
            h = sim.clock.hour
            night = within(h, self.bedtime, self.waketime)
            if self.needs["sleep"] > 99 and not night and sim.clock.abs_hours - t0 > 0.6:
                break
            if not night and sim.clock.abs_hours - t0 > 1.6:
                break
        self.today["slept_in"] = bed["id"]
        sim.bus.emit("npc_slept", npc=self.id, bed=bed["id"])
        if self.plan_day < int((sim.clock.abs_hours - self.sched["wake"] + 3.0) // 24):
            sim.planner.make_day(self, int((sim.clock.abs_hours - self.sched["wake"] + 3.0) // 24))
        self.label, self.anim, self.kind_out = "Просыпается", "wake", "home"
        yield from self.pause(2.5)
        yield from self.leave_slot()
        self.anim = "stretch"
        yield from self.pause(2.5)

    def act_eat_home(self) -> Act:
        meal = self.act_args.get("meal", "snack")
        sim = self.sim
        yield from self.go_building(self.house)
        self.kind_out = "home"
        family = [n for n in sim.npcs.values() if n.house == self.house and n is not self and n.building == self.house and not n.asleep]
        cooked = sim.house_meal.get(self.house, 0.0) > sim.clock.abs_hours
        adult = any(not n.minor for n in family)
        if not cooked and not (self.child and adult):
            self.label = "Готовит" if not self.child else "Делает бутерброд"
            fridge = self.pick(self.in_house(("fridge",)))
            if fridge:
                try:
                    sim.objects.set(fridge.get("ref") or fridge["id"], open=True)
                    yield from self.at(fridge, "pickup", 2.5)
                except ActFail:
                    yield from self.leave_slot()
                finally:
                    sim.objects.set(fridge.get("ref") or fridge["id"], open=False)
            stove = self.pick(self.in_house(("stove", "kitchen_island", "kitchen_base", "oven_tall")))
            if stove and not self.child:
                ref = stove.get("ref") or stove["id"]
                try:
                    sim.objects.set(ref, on=True)
                    yield from self.at(stove, "cook", self.rng.uniform(8, 14))
                    sim.house_meal[self.house] = sim.clock.abs_hours + 0.8
                except ActFail:
                    yield from self.leave_slot()
                finally:
                    sim.objects.set(ref, on=False)
        self.label = {"breakfast": "Завтракает", "lunch": "Обедает", "supper": "Ужинает"}.get(meal, "Перекусывает")
        try:
            yield from self.sit_at(self.in_house(TABLE_SEATS), near=None)
        except ActFail:
            if self.pick(self.in_house(SOFT_SEATS)):
                yield from self.sit_at(self.in_house(SOFT_SEATS))
        self.kind_out = "eat_home"
        self.anim, self.prop = ("sit_eat" if self.seated else "eat"), "plate"
        yield from self.pause(self.rng.uniform(14, 24))
        self.needs.add("hunger", 62)
        self.today["meals"].append(meal)
        if meal == "lunch" and self.today["works"]:
            pass
        self.prop = "cup"
        self.anim = "drink"
        yield from self.pause(4.0)
        self.prop = None
        yield from self.leave_slot()
        self.kind_out = "home"
        if not self.child and self.rng.random() < 0.6:
            yield from self.try_at(("kitchen_sink",), "wash", 4.0)

    def act_eat_cafe(self) -> Act:
        sim = self.sim
        cafe = "pub_cafe"
        if not sim.is_open(cafe):
            raise ActFail("closed")
        yield from self.go_building(cafe)
        self.label = "Делает заказ"
        c = self.pick(sim.places.inside(cafe, ("counter", "cash_desk", "display_case", "coffee_machine")))
        if c:
            yield from self.goto(c["x"], c["y"], c["z"], self.hurry(), 0.7)
            self.face_to(c["slots"][0]["x"] if c["slots"][0]["x"] != c["x"] else c["x"] + math.sin(c["rotY"]), c["z"] + math.cos(c["rotY"]))
            self.anim = "talk"
            self.say(self.rng.choice(["Мне, пожалуйста, обед.", "Чай и что-нибудь вкусное!", "Мне как обычно.", "Что сегодня свежее?"]), 2.6)
            yield from self.pause(3.5)
        self.act_until = self.act_until or sim.clock.abs_hours + 0.8
        self.kind_out = "eat_cafe"
        sim.pay_meal(self)
        nice = not sim.weather.precipitation and sim.weather.temp > 8
        seats = [i for i in sim.places.inside(cafe, TABLE_SEATS | {"cafe", "bench"}) if nice or not i.get("_out")]
        seats = [i for i in seats if sim.places.kind(i) not in ("counter",)]
        yield from self.sit_at(seats)
        self.label = "Обедает в кафе" if sim.clock.hour < 17 else "Ужинает в кафе"
        self.anim, self.prop = "sit_eat", "plate"
        yield from self.pause(self.rng.uniform(18, 30))
        self.needs.add("hunger", 66)
        self.needs.add("fun", 10)
        meal = self.act_args.get("meal")
        if meal:
            self.today["meals"].append(meal)
        self.prop = "cup"
        yield from self.micro(sec=self.rng.uniform(10, 35), anims=("drink", "sit_talk"), prop="cup")
        self.prop = None

    def act_lunch_bench(self) -> Act:
        self.label = "Обедает на скамейке"
        items = self.sim.places.near(self.x, self.z, BENCHES, 60)
        if not items:
            raise ActFail("no_seat")
        yield from self.sit_at(items[:8])
        self.kind_out = "eat_out"
        self.anim, self.prop = "sit_eat", "plate"
        yield from self.pause(self.rng.uniform(16, 26))
        self.needs.add("hunger", 48)
        self.today["meals"].append("lunch")
        self.prop = None
        yield from self.micro(sec=self.rng.uniform(8, 24))

    def act_eat_work(self) -> Act:
        self.label = "Перекусывает на работе"
        if self.work and self.work.startswith("pub_"):
            yield from self.go_building(self.work)
            seats = [i for i in self.sim.places.inside(self.work, TABLE_SEATS | SOFT_SEATS | {"office_chair", "bench_indoor", "school_desk"})]
        else:
            seats = self.sim.places.near(self.x, self.z, BENCHES, 45)[:6]
        self.kind_out = "work_lunch"
        try:
            yield from self.sit_at(seats, own=False)
        except ActFail:
            pass
        self.anim, self.prop = ("sit_eat" if self.seated else "eat"), "plate"
        yield from self.pause(self.rng.uniform(14, 24))
        self.needs.add("hunger", 48)
        self.today["meals"].append("lunch")
        self.prop = None

    def act_tv(self) -> Act:
        yield from self.go_building(self.house)
        self.kind_out = "home"
        yield from self.change("home")
        tv = next(iter(self.in_house(("tv", "tv_stand"))), None)
        near = (tv["x"], tv["z"]) if tv else None
        yield from self.sit_at(self.in_house(SOFT_SEATS), near=near)
        ref = (tv.get("ref") or tv["id"]) if tv else None
        if ref:
            self.sim.objects.set(ref, on=True)
        self.kind_out, self.label = "tv", "Смотрит телевизор"
        yield from self.micro(hours=1.5, anims=("sit", "sit", "rest", "laugh"))
        if ref and not any(n.act_name == "tv" and n is not self and n.house == self.house for n in self.sim.npcs.values()):
            self.sim.objects.set(ref, on=False)

    def act_read(self) -> Act:
        yield from self.go_building(self.house)
        self.kind_out = "home"
        shelf = self.pick(self.in_house(("bookshelf",)))
        if shelf:
            yield from self.at(shelf, "pickup", 2.5)
        yield from self.sit_at(self.in_house(SOFT_SEATS | {"chair", "office_chair"}))
        self.kind_out, self.label, self.prop = "read", "Читает книгу", "book"
        yield from self.micro(hours=1.4, anims=("sit_read",), prop="book")
        self.prop = None

    def act_home(self) -> Act:
        yield from self.go_building(self.house)
        self.kind_out, self.label = "home", "Хлопочет по дому"
        end = self.act_until or self.sim.clock.abs_hours + 0.6
        chores = [("plant_big", "water", "wateringcan"), ("bookshelf", "examine", None), ("kitchen_sink", "wash", None), ("washing_machine", "pickup", "basket"),
                  ("aquarium", "examine", None), ("fireplace", "dig", None), ("piano", "type", None), ("desk", "type", None), ("computer", "type", None), ("mirror", "gesture", None)]
        while self.sim.clock.abs_hours < end:
            kind, anim, prop = self.rng.choice(chores)
            it = self.pick(self.in_house((kind,)))
            if it and not self.child:
                try:
                    yield from self.at(it, anim, self.rng.uniform(6, 14), prop)
                    continue
                except ActFail:
                    yield from self.leave_slot()
            if self.rng.random() < 0.6 and self.pick(self.in_house(SOFT_SEATS)):
                self.label = "Отдыхает дома"
                try:
                    yield from self.sit_at(self.in_house(SOFT_SEATS))
                except ActFail:
                    pass
                yield from self.micro(sec=self.rng.uniform(15, 40), anims=("rest", "sit_phone") if not self.child else ("sit", "rest"))
                yield from self.leave_slot()
            else:                                           # every time in another corner: with no free seat this is all there is to do
                q = self.sim.random_in(self.house)
                try:
                    yield from self.goto(q[0], q[1], q[2], WALK * 0.7, 0.5)
                except ActFail:
                    yield from self.pause(1.0)
                self.anim, self.prop = ("sweep", "broom") if not self.child else (self.vary(("play", "play", "dance", "laugh")), None)
                yield from self.pause(self.rng.uniform(8, 14))
                self.prop = None

    def act_draw(self) -> Act:
        yield from self.go_building(self.house)
        self.kind_out, self.label = "draw", "Рисует дома"
        easel = self.pick(self.in_house(("easel",)))
        if easel:
            yield from self.at(easel, "paint", 60 + self.rng.random() * 60, "brush")
        else:
            yield from self.sit_at(self.in_house(TABLE_SEATS | {"office_chair"}))
            yield from self.micro(hours=1.0, anims=("sit_read", "sit_read", "sit"))

    def act_garden(self) -> Act:
        if self.dist_to(self.house) > 30:
            yield from self.go_building(self.house)
        beds = self.sim.places.inside(self.house, ("garden_bed", "garden", "planter", "crop_row")) or self.sim.places.near(*self.sim.places.point_of(self.house), ("garden_bed", "clothesline", "woodpile"), 16)
        if not beds:
            raise ActFail("no_garden")
        self.kind_out = "garden"
        end = self.act_until or self.sim.clock.abs_hours + 1.0
        while self.sim.clock.abs_hours < end:
            it = self.pick(beds, anywhere=True)
            if it is None:
                yield from self.pause(4)
                continue
            anim, prop, lab = self.rng.choice([("water", "wateringcan", "Поливает грядки"), ("dig", None, "Копает грядки"), ("pickup", "basket", "Собирает урожай")])
            k = self.sim.places.kind(it)
            if k == "clothesline":
                anim, prop, lab = "pickup", "basket", "Развешивает бельё"
            elif k == "woodpile":
                anim, prop, lab = "saw", None, "Заготавливает дрова"
            self.label = lab
            yield from self.at(it, anim, self.rng.uniform(12, 26), prop)
            if anim == "water":
                self.sim.objects.set(it.get("ref") or it["id"], watered=round(self.sim.clock.abs_hours, 1))
            if self.rng.random() < 0.3:
                self.anim = "stretch"
                yield from self.pause(2.5)

    # -- work and school -------------------------------------------------------------
    def act_work(self) -> Act:
        if self.minor:
            yield from self._school()
            return
        w, sim = self.work, self.sim
        if w.startswith("pub_"):
            self.label = "Идёт на работу"
            yield from self.go_building(w)
            if "work" in self.look["outfits"]:
                it = self.pick(sim.places.inside(w, ("locker", "coat_rack", "wardrobe")))
                if it and self.outfit != "work":
                    try:
                        yield from self.at(it, "gesture", 2.2)
                    except ActFail:
                        yield from self.leave_slot()
                self.set_outfit("work")
        else:
            self.label = "Идёт на работу"
            yield from self.go_poi(w)
        self.umbrella = False
        self.kind_out = "work" if w.startswith("pub_") else "work_out"
        sim.bus.emit("npc_action", npc=self.id, action="work_start", place=w)
        if w == "poi_site":
            site = sim.building_site()
            if site:
                yield from self._build(site)
        if self.rng.random() < 0.3 * self.eff.get("talk", 1.0):
            self.say(self.line("work"))
        table = {"maxim": self._busk, "ulyana": self._paint_work, "mikhail": self._fish_work, "khariton": self._park_work}
        yield from table.get(self.id, self._stations)()
        # home clothes for the way back
        if self.outfit == "work" and w.startswith("pub_"):
            self.set_outfit(self._street_outfit())
        self.today["worked"] = True

    def _street_outfit(self) -> str:
        w, s = self.sim.weather, self.sim.clock.season
        return "rain" if w.raining and s != "winter" else "winter" if w.temp < 0 else s

    def _working(self) -> bool:
        return self.sim.clock.abs_hours < self.act_until

    def _stations(self) -> Act:
        sim, w = self.sim, self.work
        spec = STATIONS.get(w, {})
        pub = w.startswith("pub_")
        items = [i for i in (sim.places.inside(w, spec) if pub else sim.places.around(w, spec)) if "own" not in i["tags"]]
        if w == "pub_farm":
            items += [i for i in sim.places.around("poi_field", spec)]
        mine = JOB_STATIONS.get(self.id)
        first = [i for i in items if mine and sim.places.kind(i) in mine]
        last = None
        while self._working():
            pool = first if first and self.rng.random() < 0.85 else items
            c = [i for i in pool if i is not last and sim.slots.free(i["id"])]
            it = self.rng.choice(c) if c else None
            if it is None:
                yield from self._tidy(w, pub)
                last = None
                continue
            anim, prop, lab = spec.get(sim.places.kind(it)) or ("examine", None, "Работает")
            last = it
            self.label = lab
            try:
                sec = self.rng.uniform(22, 60) * self.eff.get("work", 1.0) ** 0.5
                sit = next((i for i in sim.slots.free(it["id"]) if it["slots"][i]["pose"] == "sit"), None) if anim == "type" else None
                if sit is not None:
                    yield from self.take_slot(it, sit, self.hurry())
                    self.anim = "type"
                    yield from self.pause(sec)
                    yield from self.leave_slot()
                else:
                    ref = it.get("ref") or it["id"]
                    hot = sim.places.kind(it) in ("stove", "bakery_oven", "computer")
                    if hot:
                        sim.objects.set(ref, on=True)
                    yield from self.at(it, anim, sec, prop)
                    if hot:
                        sim.objects.set(ref, on=False)
            except ActFail:
                yield from self.leave_slot()
                yield from self.pause(1.0)
            if self.rng.random() < 0.18 * self.eff.get("idle", 1.0):      # a breather between tasks
                self.label = "Переводит дух"
                yield from self.micro(sec=self.rng.uniform(5, 14))
            elif self.rng.random() < 0.1 * self.eff.get("talk", 1.0) and sim.near_players(self, 25):
                self.say(self.line("work"))

    def _build(self, b: str) -> Act:
        """A house is being built or taken down: the builders work around that lot."""
        sim, e = self.sim, self.sim.places.entry[b]
        self.kind_out = "go"
        q = sim.buildings[b]
        while self._working() and sim.building_site() == b:
            a, d = self.rng.random() * 6.28, max(q["w"], q["d"]) / 2 + 1.6
            p = sim.nav.nearest_free(q["x"] + math.sin(a) * d, e["y"], q["z"] + math.cos(a) * d, 3.0)
            if p is None or sim.on_road(p[0], p[2]):
                p = self._outside(b)
            try:
                yield from self.goto(p[0], p[1], p[2], self.hurry(), 0.6)
            except ActFail:
                yield from self.pause(2.0)
                continue
            self.face_to(q["x"], q["z"])
            self.kind_out = "work_out"
            self.anim, self.prop, self.label = self.rng.choice([("hammer", "hammer", "Строит дом"), ("saw", None, "Пилит доски"), ("carry", "box", "Подносит кирпичи"), ("dig", None, "Копает")])
            t = self.rng.uniform(25, 50)
            yield from self.pause(t)
            sim.bus.emit("site_work", building=b, who=self.eid, hours=t / sim.clock.hour_seconds * sim.clock.speed)
            self.prop, self.anim = None, "idle"

    def _tidy(self, w: str, pub: bool) -> Act:
        """No free station: sweep somewhere at the workplace."""
        p = self.sim.random_in(w) if pub else None
        if p is None and not pub:
            q = self.sim.places.pois[w]
            p = self.sim.random_point(q["x"], 0.0, q["z"], float(q.get("r", 6)) * 0.8)
        if p:
            try:
                yield from self.goto(p[0], p[1], p[2], WALK * 0.8, 0.4)
            except ActFail:
                pass
        self.label, self.anim, self.prop = "Наводит порядок", "sweep", "broom"
        yield from self.pause(self.rng.uniform(12, 25))
        self.prop, self.anim = None, "idle"

    def _busk(self) -> Act:
        sim = self.sim
        while self._working():
            stage = self.pick(sim.places.around(self.work, ("bandstand", "stage")))
            q = sim.places.pois[self.work]
            if stage is not None and self.rng.random() < 0.7:
                yield from self.take_slot(stage, sim.slots.free(stage["id"])[0])
            else:
                x, y, z = sim.random_point(q["x"], 0.0, q["z"], float(q.get("r", 8)) * 0.75)
                yield from self.goto(x, y, z)
                self.face_to(q["x"], q["z"])
            self.label, self.anim, self.prop = "Играет на гитаре", "guitar", "guitar"
            sim.stage[self.work] = self.eid
            for _ in range(self.rng.randint(3, 6)):
                yield from self.pause(self.rng.uniform(14, 24))
                if self.rng.random() < 0.4:
                    self.say("♪ " + self.rng.choice(["Река помнит всех, кто пел…", "Огни над крышей, ветер стих…", "Ля-ля, мой город на краю…", "А фонарь качает тень мою…"]), 4.0, "love")
                if not self._working():
                    break
            sim.stage.pop(self.work, None)
            self.prop, self.anim = None, "idle"
            yield from self.leave_slot()
            self.label = "Настраивает гитару"
            try:
                yield from self.sit_at(sim.places.around(self.work, BENCHES | {"fountain", "fountain_main"}))
            except ActFail:
                pass
            yield from self.micro(sec=self.rng.uniform(20, 40), anims=("rest", "drink") if not self.seated else ("rest", "sit"))
            yield from self.leave_slot()

    def _paint_work(self) -> Act:
        sim = self.sim
        q = sim.places.pois[self.work]
        while self._working():
            x, y, z = sim.random_point(q["x"], 0.0, q["z"], float(q.get("r", 8)) * 0.8)
            yield from self.goto(x, y, z)
            self.face_to(q["x"], q["z"])
            self.label = "Пишет картину на площади"
            for _ in range(self.rng.randint(2, 4)):
                self.anim, self.prop = "paint", "brush"
                yield from self.pause(self.rng.uniform(18, 32))
                self.prop, self.anim = None, "idle"
                self.look_at = sim.interesting(self)
                yield from self.pause(3.0)
                if not self._working():
                    return
            self.look_at = None

    def _fish_work(self) -> Act:
        yield from self._fishing(self.work, work=True)

    def _park_work(self) -> Act:
        sim = self.sim
        q = sim.places.pois[self.work]
        while self._working():
            x, y, z = sim.random_point(q["x"], 0.0, q["z"], float(q.get("r", 12)))
            try:
                yield from self.goto(x, y, z)
            except ActFail:
                yield from self.pause(1.0)
                continue
            season = sim.clock.season
            jobs = {"autumn": [("sweep", "broom", "Сгребает листья")] * 3, "winter": [("dig", None, "Расчищает снег")] * 4}.get(season, []) + [
                ("water", "wateringcan", "Поливает клумбы"), ("dig", None, "Окапывает деревья"), ("sweep", "broom", "Подметает дорожки"), ("examine", None, "Осматривает деревья")]
            self.anim, self.prop, self.label = self.rng.choice(jobs)
            yield from self.pause(self.rng.uniform(18, 40))
            self.prop, self.anim = None, "idle"
            if self.rng.random() < 0.25:
                self.anim = "stretch"
                yield from self.pause(2.5)

    def _school(self) -> Act:
        sim = self.sim
        self.label = "Идёт в школу"
        yield from self.go_building("pub_school")
        self.set_outfit("work")
        self.kind_out = "school"
        desks = sim.places.inside("pub_school", ("school_desk",)) or sim.places.inside("pub_school", TABLE_SEATS)
        while self._working():
            self.label = "На уроке"
            try:
                yield from self.sit_at(desks, own=False)
            except ActFail:
                self.anim = "idle"
            t = 0.0
            lesson = self.rng.uniform(80, 110)
            while t < lesson and self._working():
                self.anim = self.vary(("sit_read", "type", "sit", "sit_talk")) if self.seated else self.vary(("read", "idle", "gesture"))
                d = self.rng.uniform(6, 13)
                if self.rng.random() < 0.05:
                    self.say(self.line("work"))
                yield from self.pause(d)
                t += d
            yield from self.leave_slot()
            if not self._working():
                break
            self.label = "На перемене"
            e = sim.places.entry.get("pub_school")
            good = not sim.weather.precipitation and sim.weather.temp > 2
            p = sim.random_point(e["x"] + e["nx"] * 6, 0.0, e["z"] + e["nz"] * 6, 4.0) if e and good and self.rng.random() < 0.6 else sim.random_in("pub_school")
            if p:
                try:
                    yield from self.goto(p[0], p[1], p[2], RUN * 0.75 if self.child else WALK, 0.5)
                except ActFail:
                    pass
            self.anim = "play" if self.child else "phone"
            yield from self.micro(sec=self.rng.uniform(12, 24), anims=("play", "cheer", "laugh") if self.child else ("phone", "stretch", "laugh"))
            yield from self.go_building("pub_school")
        self.today["worked"] = True

    # -- going out ----------------------------------------------------------------------
    def act_walk(self) -> Act:
        sim, place = self.sim, self.act_place
        p = sim.places.pois.get(place)
        if p is None:
            raise ActFail("no_place")
        yield from self.go_poi(place)
        self.kind_out = "walk"
        end = self.act_until or sim.clock.abs_hours + 1.0
        while sim.clock.abs_hours < end:
            x, y, z = sim.random_point(p["x"], 0.0, p["z"], float(p.get("r", 10)) + 5)
            yield from self.goto(x, y, z, WALK * self.rng.uniform(0.72, 0.95), 0.4)
            u = self.rng.random()
            if u < 0.3:
                looks = sim.places.near(self.x, self.z, ("statue", "viewpoint_scope", "scope", "notice_board_out", "board", "flower_cart", "flowers", "fountain_small"), 14)
                it = self.pick(looks)
                if it:
                    try:
                        yield from self.at(it, "examine", self.rng.uniform(5, 9))
                    except ActFail:
                        yield from self.leave_slot()
            elif u < 0.55:
                yield from self.micro(sec=self.rng.uniform(4, 10))
            elif u < 0.7 and self.rng.random() < self.eff.get("rest", 1.0) * 0.6:
                benches = sim.places.near(self.x, self.z, BENCHES, 16)
                try:
                    yield from self.sit_at(benches[:5])
                    yield from self.micro(sec=self.rng.uniform(12, 30))
                    yield from self.leave_slot()
                except ActFail:
                    pass

    def act_park(self) -> Act:
        yield from self.act_walk()

    def act_plaza(self) -> Act:
        yield from self.act_walk()

    def act_jog(self) -> Act:
        sim, p = self.sim, self.sim.places.pois.get(self.act_place)
        if p is None or sim.weather.kind == "storm":
            raise ActFail("no_place")
        yield from self.go_poi(self.act_place, FAST)
        self.kind_out = "jog"
        end = min(self.act_until or 1e18, sim.clock.abs_hours + 1.0)
        while sim.clock.abs_hours < end and self.needs["energy"] > 15:
            x, y, z = sim.random_point(p["x"], 0.0, p["z"], float(p.get("r", 10)) + 14)
            yield from self.goto(x, y, z, RUN * 0.8, 0.6)
            if self.rng.random() < 0.3:
                self.anim = "stretch"
                yield from self.pause(4.0)

    def act_bench(self) -> Act:
        sim, place = self.sim, self.act_place
        near = sim.places.around(place, BENCHES | {"fountain"}) or []
        p = sim.places.point_of(place)
        if not near and p:
            near = sim.places.near(p[0], p[1], BENCHES, 40)[:6]
        yield from self.sit_at([i for i in near if not i["b"]])
        self.kind_out = "bench"
        self.label = "Отдыхает на скамейке"
        hobby = ("sit_read", "book") if "книги" in self.interests or "история" in self.interests or self.age >= 60 else ("rest", None)
        yield from self.micro(hours=1.2, anims=(hobby[0], "rest", "sit"), prop=hobby[1] if self.rng.random() < 0.6 else None)
        self.prop = None

    def act_beach(self) -> Act:
        if self.rng.random() < 0.6 and self.sim.places.around("poi_beach", BENCHES):
            self.act_place = self.act_place or "poi_beach"
            yield from self.act_bench()
        else:
            yield from self.act_walk()

    def act_play(self) -> Act:
        sim, place = self.sim, self.act_place or "poi_playground"
        yield from self.go_poi(place, FAST if self.child else None)
        self.kind_out = "play"
        end = self.act_until or sim.clock.abs_hours + 1.0
        toys = sim.places.around(place, PLAYGROUND)
        if not self.child:                                  # parents watch from a bench
            self.label = "Присматривает за детьми"
            yield from self.act_bench()
            return
        while sim.clock.abs_hours < end:
            it = self.pick(toys, anywhere=True)
            if it is None or self.rng.random() < 0.2:
                p = sim.places.pois[place]
                x, y, z = sim.random_point(p["x"], 0.0, p["z"], float(p.get("r", 8)))
                self.label = "Бегает на площадке"
                try:
                    yield from self.goto(x, y, z, RUN * 0.72, 0.5)
                except ActFail:
                    yield from self.pause(1)
                self.anim = self.rng.choice(("cheer", "play", "laugh"))
                for _ in range(self.rng.randint(1, 3)):
                    self.hop()
                    yield from self.pause(self.rng.uniform(1.2, 2.6))
                continue
            kind = sim.places.kind(it)
            anim = PLAYGROUND.get(kind, "play")
            self.label = {"swing": "Катается на качелях", "slide": "Катается с горки"}.get(anim, "Играет на площадке")
            try:
                yield from self.take_slot(it, self.rng.choice(sim.slots.free(it["id"])), FAST)
                self.anim = anim
                yield from self.pause(self.rng.uniform(3, 5) if anim == "slide" else self.rng.uniform(12, 26))
                if self.rng.random() < 0.15:
                    self.say(self.rng.choice(["Ух ты-ы-ы!", "Ещё! Ещё!", "Смотри, как высоко!", "Чур, я следующий!" if self.g == "m" else "Чур, я следующая!"]), 2.5, "laugh")
                yield from self.leave_slot()
            except ActFail:
                yield from self.leave_slot()

    def act_fish(self) -> Act:
        yield from self._fishing(self.act_place)
        self.today["fished"] = True

    def _fishing(self, place: str, work: bool = False) -> Act:
        sim = self.sim
        self.label = "Идёт рыбачить"
        yield from self.go_poi(place)
        if not work:
            self.kind_out = "fish"
        spots = sim.places.around(place, ("fishing_spot", "fish"), 12)
        end = self.act_until or sim.clock.abs_hours + 1.5
        if not spots:
            spots = [i for i in sim.places.inside(None, ("fishing_spot", "fish")) if self.dist_xz(i) < 60]
        if not spots:
            raise ActFail("no_spot")
        while sim.clock.abs_hours < end:
            it = self.pick(spots)
            if it is None:
                if not work:
                    raise ActFail("busy")
                yield from self.micro(sec=15)
                continue
            yield from self.take_slot(it, sim.slots.free(it["id"])[0])
            self.label, self.anim, self.prop = "Рыбачит", "fish", "rod"
            for _ in range(self.rng.randint(3, 7)):
                yield from self.pause(self.rng.uniform(16, 34))
                if self.rng.random() < 0.3:
                    self.do_overlay("cheer", "happy", 2.5)
                    if sim.near_players(self, 25):
                        self.say(self.rng.choice(["Клюёт!", "Есть! Хороша!", "Попалась, красавица!", "Ого, вот это окунь!"]), 2.5, "happy")
                    sim.bus.emit("npc_action", npc=self.id, action="fish_caught", place=place)
                    self.needs.add("fun", 5)
                if sim.clock.abs_hours >= end:
                    break
            self.prop, self.anim = None, "idle"
            yield from self.leave_slot()
            yield from self.micro(sec=self.rng.uniform(5, 12))

    def dist_xz(self, o: Any) -> float:
        x, z = (o["x"], o["z"]) if isinstance(o, dict) else (o.x, o.z)
        return math.hypot(x - self.x, z - self.z)

    def act_paint(self) -> Act:
        yield from self.go_poi(self.act_place)
        self.kind_out, self.label = "paint", "Рисует с натуры"
        yield from self.micro(hours=1.6, anims=("paint",), prop="brush")
        self.prop = None

    def act_music(self) -> Act:
        """Listen to the musician if he plays, otherwise simply enjoy the place."""
        sim = self.sim
        place = self.act_place or "poi_plaza"
        yield from self.go_poi(place)
        who = sim.stage.get(place)
        star = sim.npcs.get(who[2:]) if who else None
        if star is None:
            yield from self.act_walk()
            return
        self.kind_out, self.label = "music", "Слушает музыку"
        a = self.rng.uniform(-1.1, 1.1) + star.rot
        d = self.rng.uniform(2.6, 4.2)
        p = sim.nav.nearest_free(star.x + math.sin(a) * d, sim.places.pois[place].get("y", 0.0), star.z + math.cos(a) * d)
        if p:
            yield from self.goto(p[0], p[1], p[2])
        end = self.act_until or sim.clock.abs_hours + 0.8
        while sim.clock.abs_hours < end and sim.stage.get(place) == star.eid:
            self.face_to(star.x, star.z)
            self.look_at = star.eid
            self.anim = self.rng.choice(("dance", "cheer", "idle", "idle"))
            yield from self.pause(self.rng.uniform(5, 10))
        self.look_at = None

    def act_chess(self) -> Act:
        sim = self.sim
        place = self.act_place or "poi_chess"
        tables = sim.places.around(place, ("chess_table_out", "chess", "chess_table"))
        if not tables:
            raise ActFail("no_spot")
        seats = sim.places.seats(tables)
        if not seats:
            raise ActFail("no_seat")
        # join a waiting player first
        seats.sort(key=lambda s: (-sum(1 for i in range(len(s[0]["slots"])) if sim.slots.holder(s[0]["id"], i)), self.dist_xz(s[0])))
        yield from self.take_slot(seats[0][0], seats[0][1])
        it = seats[0][0]
        self.kind_out, self.label = "chess", "Играет в шахматы"
        end = self.act_until or sim.clock.abs_hours + 1.5
        while sim.clock.abs_hours < end:
            foe = next((h for h in (sim.slots.holder(it["id"], i) for i in range(len(it["slots"]))) if h and h != self.eid), None)
            if foe:
                self.look_at = foe if self.rng.random() < 0.2 else None
                self.anim = "chess"
                if self.rng.random() < 0.12:
                    self.say(self.rng.choice(["Шах.", "Так-так-так…", "А если конём?", "Сдаётесь?", "Интересный ход."]), 2.4)
                yield from self.pause(self.rng.uniform(8, 16))
            else:
                self.anim = self.vary(("chess", "sit", "rest"))
                yield from self.pause(self.rng.uniform(7, 14))
        self.look_at = None

    def act_shop(self) -> Act:
        sim, shop = self.sim, self.act_place
        if not sim.is_open(shop):
            raise ActFail("closed")
        yield from self.go_building(shop)
        if not sim.is_open(shop):
            raise ActFail("closed")
        self.label = "Выбирает покупки"
        shelves = [i for i in sim.places.inside(shop, ("shop_shelf", "shop_fridge", "display_case", "bread_rack", "flower_shelf", "flower_bucket", "crate", "feed_sack", "hay_bale", "parcel_shelf"))]
        for _ in range(self.rng.randint(1, 3)):
            it = self.pick(shelves, anywhere=True)
            if it:
                try:
                    yield from self.at(it, self.rng.choice(("examine", "pickup")), self.rng.uniform(4, 8), "basket")
                except ActFail:
                    yield from self.leave_slot()
        till = self.pick(sim.places.inside(shop, ("cash_desk", "counter", "display_case")))
        if till:
            yield from self.goto(till["x"], till["y"], till["z"], WALK, 0.8)
            self.face_to(till["slots"][0]["x"], till["slots"][0]["z"])
        self.kind_out, self.label = "shop", "Расплачивается"        # economy makes the real purchase here
        self.anim = "gesture"
        got = sim.purchase(self, shop)
        yield from self.pause(4.0)
        if got:
            self.prop = "bag"
        self.today["shopped"] = True
        self.sim.last_shop[self.house] = sim.clock.abs_hours
        yield from self.goto(*self._outside(shop), WALK, 0.6)
        if got and self.house != shop and self.next_soon(0.6):
            self.label = "Несёт покупки домой"
            self.kind_out = "go"
            yield from self.go_building(self.house)
            self.prop = None
            yield from self.try_at(("fridge", "kitchen_base"), "pickup", 3.0)
        self.prop = None

    def next_soon(self, h: float) -> bool:
        return self.sim.planner.next_fixed(self) - self.sim.clock.abs_hours > h

    def _outside(self, b: str) -> tuple[float, float, float]:
        e = self.sim.places.entry[b]
        return self.sim.nav.nearest_free(e["x"] + e["nx"] * 2.2, e["y"], e["z"] + e["nz"] * 2.2, 3) or (e["x"] + e["nx"] * 2, 0.0, e["z"] + e["nz"] * 2)

    def act_shelter(self) -> Act:
        """Bad weather outside: the nearest roof that lets me in."""
        sim = self.sim
        if not self.outdoors:
            return
        self.set_emo_overlay("worried")
        c = [b for b in sim.places.entry if (b == self.house or (b.startswith("pub_") and sim.is_open(b)))]
        c.sort(key=self.dist_to)
        best = c[0] if c else self.house
        if self.dist_to(self.house) < self.dist_to(best) + 35:
            best = self.house
        if self.rng.random() < 0.4:
            self.say(self.line("bad"), 3.0, "worried")
        yield from self.go_building(best)
        self.kind_out = "home"
        self.act_place = best
        if best != self.house:
            for _ in range(12):
                yield from self.micro(sec=12)
                if not sim.weather.precipitation:
                    break
        else:
            yield from self.micro(sec=10)

    def set_emo_overlay(self, emo: str) -> None:
        self.emo = emo

    # -- people ---------------------------------------------------------------------------
    def act_visit(self) -> Act:
        """Knock, wait for an answer, sit and talk, say goodbye."""
        sim, host_id = self.sim, self.act_args.get("who") or self.act_place
        host = sim.npcs.get(host_id)
        if host is None:
            raise ActFail("nobody")
        self.label = "Идёт в гости: " + host.name
        h = host.house
        if host.house == self.house:
            raise ActFail("nobody")
        x, y, z = self._outside(h)
        yield from self.goto(x, y, z, self.hurry(), 0.5)
        e = sim.places.entry[h]
        self.face_to(e["x"], e["z"])
        yield from self.pause(0.6)
        for _ in range(2):
            self.anim = "knock"
            self.say(self.rng.choice(["Тук-тук!", "Есть кто дома?", "Хозяева, встречайте!"]), 2.4)
            sim.bus.emit("door_knock", who=self.eid, building=h)
            yield from self.pause(3.0)
            self.anim = "idle"
            host = sim.social.answer_door(self, h)
            if host:
                break
            yield from self.pause(2.0)
        if not host:
            sim.relations.remember(self.id, "n:" + host_id, "away", "Никого не застал" if self.g == "m" else "Никого не застала")
            raise ActFail("nobody")
        hours = max(0.5, (self.act_until or 0) - sim.clock.abs_hours)
        sim.doors.grant_guest(self.eid, h, sim.clock.abs_hours + hours + 1.0, host.eid)
        try:
            yield from self.go_building(h)
            self.kind_out, self.label = "visit", "В гостях: " + host.name
            self.today["places"].append(h)
            p = (host.x, host.z)
            try:
                yield from self.sit_at([i for i in sim.places.inside(h, SOFT_SEATS | TABLE_SEATS) if i["level"] == 0], own=False, near=p, prefer=host.eid)
            except ActFail:
                pass
            end = self.act_until or sim.clock.abs_hours + 1.2
            sim.relations.change(self.eid, host.eid, 3, "визит")
            sim.relations.remember(self.id, host.eid, "visit", "Был в гостях у соседа" if self.g == "m" else "Была в гостях у соседа")
            sim.relations.remember(host.id, self.eid, "visit", "Принимал гостей" if host.g == "m" else "Принимала гостей")
            while sim.clock.abs_hours < end and host.building == h and not host.asleep:
                if self.convo is None:
                    sim.social.try_talk(self, host, force=True)
                yield from self.micro(sec=self.rng.uniform(8, 18), anims=("drink", "sit_talk", "sit"), prop="cup")
                self.prop = None
            self.say(self.line("bye"), 2.8, "happy")
            yield from self.leave_slot()
            yield from self.goto(*self._outside(h), WALK, 0.6)
        finally:
            sim.pending_revoke.append((self.eid, h))

    def act_host(self) -> Act:
        """At home, waiting for guests or entertaining them."""
        sim = self.sim
        yield from self.go_building(self.house)
        self.kind_out, self.label = "host", "Ждёт гостей"
        end = self.act_until or sim.clock.abs_hours + 1.5
        yield from self.try_at(("stove",), "cook", 8.0)
        while sim.clock.abs_hours < end:
            guests = sim.social.guests_in(self.house, self)
            if guests:
                self.label = "Принимает гостей"
                if not self.seated:
                    try:
                        yield from self.sit_at([i for i in sim.places.inside(self.house, SOFT_SEATS | TABLE_SEATS) if i["level"] == 0], near=(guests[0].x, guests[0].z))
                    except ActFail:
                        pass
                yield from self.micro(sec=self.rng.uniform(6, 14), anims=("sit_talk", "drink", "sit") if self.seated else ("gesture",), prop=None)
            elif sim.clock.abs_hours > end - 0.8 and not guests:
                break
            else:
                yield from self.micro(sec=self.rng.uniform(8, 16))

    def act_walk_with(self) -> Act:
        """Side by side with a friend (or a player) who leads."""
        sim, lead = self.sim, self.sim.body_of(self.act_args["who"])
        if lead is None:
            raise ActFail("nobody")
        self.companion = self.act_args["who"]
        self.kind_out, self.label = "walk", "Гуляет вместе: " + (getattr(lead, "name", None) or "друг")
        end = self.act_until or sim.clock.abs_hours + 0.8
        yield from self.follow(lead, lambda: sim.clock.abs_hours < end and sim.body_of(self.companion or "") is lead and getattr(lead, "act_name", "walk") in ("walk", "park", "plaza", "beach", "dog", "bench"))
        self.companion = None

    def follow(self, lead: Any, keep: Any, dist: float = 0.85) -> Act:
        """Keeps beside `lead`; straight steps when the way is clear, nav otherwise."""
        side = 1.0 if self.rng.random() < 0.5 else -1.0
        t_path, still, turn = 0.0, 0.0, 5.0
        while keep():
            still = 0.0 if self.moving else still + self.dt
            turn = turn if still else 5.0
            a = lead.rot + side * 1.45
            tx, tz = lead.x + math.sin(a) * dist, lead.z + math.cos(a) * dist
            d = math.hypot(tx - self.x, tz - self.z)
            if getattr(lead, "speed", 0.0) < 0.3 and (d < 0.45 or d < 1.2 and still > 2):
                self.stop()
                if self.anim in ("walk", "run") or still < 5:
                    self.anim = "idle"
                    self.face_to(lead.x, lead.z)
                elif still >= turn:                         # the leader rests: do not stand like a post
                    turn = still + self.rng.uniform(4, 9)
                    self.anim = self.vary(("idle", "stretch", "gesture", "phone") if self.age >= 12 else ("idle", "stretch", "play"))
                yield from self.pause(0.6)
                still += 0.6
                continue
            if self.moving and self.anim != "idle":
                self.anim = "idle"
            if d > 0.3 and t_path <= 0:
                t_path = 0.5
                if d < 5 and self.straight(tx, lead.y, tz):
                    self.set_path([(tx, lead.y, tz, None)], min(RUN, max(1.2, (getattr(lead, "speed", 0) or 1.0) + (d - 0.3) * 1.2)))
                elif d > 1.2:
                    job = self.sim.request_path(self, (lead.x, lead.y, lead.z))
                    try:
                        while not job.done:
                            yield
                    finally:
                        if not job.done:
                            job.cancel()
                    if not job.path and self.off_stairs(lead.y):
                        t_path = 1.6
                    if job.path:                    # one point = a straight way, just as good
                        self.set_path(job.path, FAST if d < 8 else RUN * 0.8)
                        t_path = 1.6
            t_path -= self.dt
            yield

    def act_dog(self) -> Act:
        """Walk with the dog on a leash."""
        sim = self.sim
        dogs = [sim.pets[p] for p in self.dogs if p in sim.pets]
        if not dogs:
            raise ActFail("no_dog")
        yield from self.go_building(self.house)
        dog = dogs[0]
        dog.come(self)
        t = 0.0
        while dog.dist_xz(self) > 2.5 and t < 20:
            yield from self.pause(1.0)
            t += 1.0
        dog.leash(self)
        self.prop, self.label = "leash", "Выгуливает собаку"
        try:
            p = sim.places.pois.get(self.act_place) or sim.places.pois.get("poi_park")
            if p is None:
                raise ActFail("no_place")
            yield from self.go_poi(p["id"], WALK * 0.9)
            self.kind_out = "dog"
            end = self.act_until or sim.clock.abs_hours + 1.0
            while sim.clock.abs_hours < end:
                x, y, z = sim.random_point(p["x"], 0.0, p["z"], float(p.get("r", 10)) + 6)
                yield from self.goto(x, y, z, WALK * 0.85, 0.5)
                self.prop = "leash"
                if self.rng.random() < 0.35:
                    dog.trick = self.rng.uniform(4, 8)
                    self.anim = "pet"
                    self.face_to(dog.x, dog.z)
                    yield from self.pause(3.5)
                    self.anim = "idle"
                yield from self.micro(sec=self.rng.uniform(4, 9))
                self.prop = "leash"
            self.today["dog"] = True
            self.label = "Ведёт собаку домой"
            yield from self.go_building(self.house)
        finally:
            dog.unleash()
        self.prop = None

    def act_follow(self) -> Act:
        """Led by a player (quests)."""
        sim, who = self.sim, self.act_args["who"]
        self.kind_out = "walk"
        while sim.clock.abs_hours < self.act_until:
            lead = sim.body_of(who)
            if lead is None or not getattr(lead, "online", True):
                break
            try:
                yield from self.follow(lead, lambda: sim.clock.abs_hours < self.act_until and sim.body_of(who) is lead and getattr(lead, "online", True))
            except ActFail:
                yield from self.pause(2.0)

    def act_order(self) -> Act:
        """Sent to a place on business (repairs, a meeting) and busy there until the time is up."""
        a = self.act_args
        yield from self.goto(a["x"], a["y"], a["z"], FAST, 0.6)
        self.kind_out = "busy"
        anim = a.get("anim")
        while self.sim.clock.abs_hours < self.act_until:
            if anim:
                self.prop = {"hammer": "hammer", "repair": "wrench", "sweep": "broom"}.get(anim)
                self.anim = anim
                yield from self.pause(self.rng.uniform(8, 16))
                self.prop = None
            yield from self.micro(sec=self.rng.uniform(4, 8))

    def act_aside(self) -> Act:
        p = self.sim.random_point(self.x, self.y, self.z, 6.0)
        yield from self.goto(p[0], p[1], p[2], FAST, 0.4)

    def end_act(self) -> None:
        """Stops the current activity; the planner decides anew on the next tick."""
        if self.act is not None:
            self.act.close()
            self._cleanup()
            self.act = None

    def act_clinic(self) -> Act:
        sim = self.sim
        self.label = "Идёт к врачу"
        yield from self.go_building("pub_clinic")
        self.kind_out, self.label = "clinic", "Ждёт приёма"
        try:
            yield from self.sit_at(sim.places.inside("pub_clinic", TABLE_SEATS | SOFT_SEATS | {"bench_indoor", "exam_table"}), own=False)
        except ActFail:
            pass
        t, doc = 0.0, None
        while t < 60 and doc is None:
            t0 = sim.clock.abs_hours
            yield from self.micro(sec=self.rng.uniform(3, 6), anims=("sit_phone", "sit_read", "rest") if self.seated else ("phone", "stretch"))
            self.prop = None
            t += (sim.clock.abs_hours - t0) * sim.clock.hour_seconds / sim.clock.speed
            doc = next((n for n in sim.npcs.values() if n is not self and n.work == "pub_clinic" and n.building == "pub_clinic" and n.act_name == "work" and not n.convo), None)
        if doc is None and t >= 60:
            raise ActFail("closed")
        self.label = "На приёме у врача"
        doc.say(self.rng.choice(["Дышите. Не дышите.", "Покажите горло.", "Постельный режим и чай."]), 3.0)
        self.anim = "sit_talk" if self.seated else "talk"
        yield from self.pause(12)
        self.ill = False
        self.emo = "happy"
        self.say("Спасибо, доктор! Мне лучше.", 3.0, "happy")
        sim.relations.change(self.eid, doc.eid, 4, "лечение")
        sim.relations.remember(self.id, doc.eid, "help", "Вылечили в клинике")

    def act_event(self) -> Act:
        """Take part in a town event."""
        sim = self.sim
        ev = sim.events_now().get(self.act_args.get("event"))
        if ev is None:
            raise ActFail("over")
        x, y, z = ev["x"], ev.get("y") or 0.0, ev["z"]
        r = ev.get("r") or 7.0
        if self.outfit in ("sleep", "home") and self.building == self.house:
            yield from self.change(self.wanted_outfit())
            self.today["dressed"] = True
        if math.hypot(x - self.x, z - self.z) > r or ev.get("inside"):
            q = sim.party_point(ev)
            yield from self.goto(q[0], q[1], q[2], self.hurry(), 0.5)
        self.kind_out, self.label = "event", "На празднике: " + ev["title"]
        came = self.today.setdefault("events", {})
        came[ev["id"]] = came.get(ev["id"], 0) + 1
        end = self.act_until or sim.clock.abs_hours + 1.0
        while sim.clock.abs_hours < end and self.act_args["event"] in sim.events_now():
            self.face_to(x, z)
            for _ in range(self.rng.randint(2, 4)):
                self.anim = self.rng.choice(ev.get("anims") or ("dance", "cheer", "laugh", "gesture", "idle"))
                if self.anim == "cheer" and self.age < 60:
                    self.hop()
                yield from self.pause(self.rng.uniform(4, 9))
            q = sim.party_point(ev) if ev.get("inside") else sim.random_point(x, y, z, r)
            yield from self.goto(q[0], q[1], q[2], WALK * 0.8, 0.5)

    def act_visit_player(self) -> Act:
        """Invited by a player to their own home."""
        sim, who = self.sim, self.act_args["who"]
        b = self.act_place
        host = sim.body_of(who)
        if host is None:
            raise ActFail("nobody")
        self.label = "Идёт в гости: " + (getattr(host, "name", None) or "сосед")
        yield from self.goto(*self._outside(b), self.hurry(), 0.5)
        e = sim.places.entry[b]
        self.face_to(e["x"], e["z"])
        self.anim = "knock"
        self.say("Тук-тук! Это %s." % self.name, 3.0)
        sim.bus.emit("door_knock", who=self.eid, building=b)
        yield from self.pause(3.0)
        self.anim = "idle"
        if sim.building_of(host) != b:
            t = 0.0
            while t < 40 and sim.building_of(host) != b:
                yield from self.pause(2)
                t += 2
            if t >= 40:
                self.say("Никого… Загляну в другой раз.", 3.0, "sad")
                sim.relations.change(self.eid, who, -2, "не дождались")
                return
        sim.doors.grant_guest(self.eid, b, sim.clock.abs_hours + 2.0, who)
        try:
            yield from self.go_building(b)
            self.kind_out, self.label = "visit", "В гостях"
            self.say(self.rng.choice(["Как у вас уютно!", "Ого, какой дом!", "Спасибо, что позвали!"]), 3.0, "happy")
            try:
                yield from self.sit_at([i for i in sim.places.inside(b, SOFT_SEATS | TABLE_SEATS) if i["level"] == 0], own=False)
            except ActFail:
                pass
            sim.relations.change(self.eid, who, 5, "визит")
            sim.relations.remember(self.id, who, "visit", "Был в гостях" if self.g == "m" else "Была в гостях")
            yield from self.micro(hours=0.8, anims=("sit_talk", "drink", "laugh"), prop="cup")
            self.prop = None
            self.say(self.line("bye"), 3.0, "happy")
            yield from self.leave_slot()
            yield from self.goto(*self._outside(b), WALK, 0.6)
        finally:
            sim.pending_revoke.append((self.eid, b))

    # -- network and save ----------------------------------------------------------------------
    def flags(self) -> int:
        return (1 if self.talk else 0) | (2 if self.building else 0) | (4 if self.umbrella else 0)

    def out_prop(self) -> Optional[str]:
        return "umbrella" if self.umbrella and not self.prop else self.prop

    def out_emo(self) -> str:
        return self.overlay[1] if self.overlay else self.emo

    def full(self) -> dict:
        return {"id": self.eid, "kind": "npc", "name": self.name, "look": self.look, "outfit": self.look["outfits"].get(self.outfit), "outfitKey": self.outfit, "job": self.job, "age": self.age,
                "pos": [round(self.x, 3), round(self.y, 3), round(self.z, 3)], "rot": round(self.rot, 3), "anim": self.out_anim(), "emo": self.out_emo(),
                "prop": self.out_prop(), "talk": self.talk, "house": self.house}

    def to_state(self) -> dict:
        pos, held = [self.x, self.y, self.z], self.sim.slots.of(self.eid)
        if self._exit:
            pos = list(self._exit)
        elif held:                                  # a chair is not a place to stand: save the point in front of it
            q = self.sim.slots.items[held[0]]["slots"][held[1]]
            pos = [q["ax"], q["ay"], q["az"]]
        return {"home": [self.house, self.bed, self.bed_slot], "pos": pos, "rot": self.rot, "needs": dict(self.needs), "money": self.money, "outfit": self.outfit, "ill": self.ill, "plan": self.plan,
                "plan_day": self.plan_day, "today": self.today, "invites": self.invites, "shifts": [self.sleep_shift, self.wake_shift], "asleep": self.asleep,
                "act": {"act": self.act_name, "place": self.act_place, "args": self.act_args, "until": self.act_until, "score": self.act_score, "hard": self.act_hard, "label": self.label}}

    def load_state(self, st: dict) -> None:
        self.x, self.y, self.z = st["pos"]
        if st.get("home") and st["home"][0] != self.house:
            self.sim.rehouse(self.id, *st["home"])
        self.rot = st.get("rot", 0.0)
        self.needs.update(st.get("needs", {}))
        self.money = st.get("money", self.money)
        self.outfit, self.ill = st.get("outfit", self.outfit), st.get("ill", False)
        self.plan, self.plan_day, self.today = st.get("plan", []), st.get("plan_day", -1), {**self.today, **st.get("today", {})}
        self.invites = st.get("invites", [])
        self.sleep_shift, self.wake_shift = st.get("shifts", [0.0, 0.0])
        a = st.get("act") or {}
        if a.get("act") and a["act"] not in ("hesitate", "walk_with", "sleep", "aside") and hasattr(self, "act_" + a["act"]):
            self._start(Option(a["score"], a["act"], a["label"], a["until"], a["place"], a["args"], a["hard"]))
