"""Cars of the town in the real centre (world["traffic"] = [x0, z0, x1, z1]). Owner: TRANSPORT.

They are ordinary `v:*` vehicles and drive like a taxi without a caller (taxi.py): lanes, lights, people, trams, other cars. A car exists only while somebody is
near enough to see it: it comes and goes out of sight, and wanders from street to street in between."""
from __future__ import annotations

import math
import random
import time
from typing import Any, Optional

from .taxi import Taxi, overlap

EACH, MOST = 8, 40                 # cars around one player / in the whole town
NEAR, FAR, LOST = 75.0, 230.0, 290.0      # m from a player: where cars appear, and where they are forgotten
WIDE = 6.0                         # m: nobody drives through the yards for fun
CELL = 128
MODELS = ("sedan", "sedan", "hatch", "hatch", "pickup")


class Car(Taxi):
    PLEASE = "Вы стоите на дороге. Пропустите машину"

    def __init__(self, t: "Traffic", no: int, edge: int, k: int) -> None:
        super().__init__(t, no, edge, k)
        self.id, self.species, self.name = f"v:car{no}", MODELS[no * 7 % len(MODELS)], "Машина"
        self.side, self.gone = 0.0, False
        self.place()

    def full(self) -> dict:
        d = super().full()
        d.update(species=self.species, model=self.species)
        d.pop("color", None)
        d.pop("look", None)
        return d

    def _home_unseen(self) -> bool:
        if self.t.seen(self.x, self.z, 60.0):
            return False
        self.gone = True
        return True


class Traffic:
    def __init__(self, t: Any) -> None:
        self.tr, self.sim, self.bus = t, t.sim, t.sim.bus
        self.net = t.taxis.net
        self.cars: dict[str, Car] = {}
        self.rides: dict = {}
        self.no, self._next = 0, 0.0
        self.rng = random.Random(5)
        self.box = self.sim.world.get("traffic") if self.net is not None else None
        self.cells: dict[tuple, list[tuple[int, int]]] = {}
        if not self.box:
            return
        x0, z0, x1, z1 = self.box
        for e in self.net.edges:
            if e.w < WIDE or e.a not in self.net.used:
                continue
            for k in range(e.trim[0] + 4, len(e.pts) - e.trim[1] - 5, 12):
                x, z = e.pts[k]
                if x0 < x < x1 and z0 < z < z1 and not any(abs(k - q) < 9 for q in e.bad):
                    self.cells.setdefault((int(x // CELL), int(z // CELL)), []).append((e.id, k))

    # -- what a car asks of its fleet
    def aside(self, c: Car, b: Any) -> None:
        self.tr.taxis.aside(c, b)

    def arrived(self, c: Car) -> None:
        c.edge, c.k = self.net.where(c.route, c.s)
        if not self._on(c):
            c.gone = True

    def seen(self, x: float, z: float, r: float) -> bool:
        return any(math.hypot(a - x, b - z) < r for a, b in self._eyes())

    def _eyes(self) -> list[tuple[float, float]]:
        x0, z0, x1, z1 = self.box
        return [(b.x, b.z) for b in self.sim.players.values() if b.online and x0 - FAR < b.x < x1 + FAR and z0 - FAR < b.z < z1 + FAR]

    # -- ways
    def chain(self, edge: int, k: int, metres: float = 420.0) -> Optional[Any]:
        """From street to street, mostly straight on and on the bigger ones; never back unless the street ends."""
        E, ids, m = self.net.edges, [edge], E_len(self.net.edges[edge], k)
        while m < metres:
            e = E[ids[-1]]
            a, b = e.pts[-2], e.pts[-1]
            hx, hz = b[0] - a[0], b[1] - a[1]
            o = []
            for j in self.net.out[e.b]:
                f = E[j]
                if j == e.back or f.w < WIDE or f.bad or len(self.net.out[f.b]) < 2 or j in ids:
                    continue
                u, v = f.pts[0], f.pts[min(4, len(f.pts) - 1)]
                l = math.hypot(v[0] - u[0], v[1] - u[1]) * math.hypot(hx, hz) or 1.0
                c = ((v[0] - u[0]) * hx + (v[1] - u[1]) * hz) / l
                if c > -0.6:
                    o.append((j, f.w * (2.5 if c > 0.8 else 1.0)))
            if not o:
                break
            ids.append(self.rng.choices([j for j, _ in o], [w for _, w in o])[0])
            m += E[ids[-1]].len
        last = len(E[ids[-1]].pts) - 1 - E[ids[-1]].trim[1] - 2
        if len(ids) == 1 and last < k + 8 or last <= E[ids[-1]].trim[0]:
            return None
        return self.net.lay(ids, k, last)

    def _on(self, c: Car) -> bool:
        v = c.v
        if not c.go([], "back", self.chain):
            return False
        c.v = v
        return True

    # -- every tick
    def tick(self, dt: float) -> None:
        if not self.box:
            return
        now = time.monotonic()
        for c in list(self.cars.values()):
            if c.route is not None and c.left < 45 and c.v > 1.0 and not c.gone and c.left > 15:
                self._on(c)                                # the next streets before the last one ends
        if now < self._next:
            return
        self._next = now + 0.4
        eyes = self._eyes()
        for c in list(self.cars.values()):
            d = min((math.hypot(x - c.x, z - c.z) for x, z in eyes), default=1e9)
            if d > LOST or d > 60 and (c.gone or c.blocked > 25) or c.gone and c.route is None:
                self.sim.vehicles.pop(c.id, None)
                del self.cars[c.id]
        if len(self.cars) >= MOST:
            return
        h = self.sim.clock.hour
        each = EACH if 7 <= h < 21 else EACH // 2 if 6 <= h < 23 else 2
        self.rng.shuffle(eyes)
        for x, z in eyes:
            if sum(math.hypot(x - c.x, z - c.z) < FAR for c in self.cars.values()) < each:
                if self._new(x, z, eyes):
                    return                                 # one at a time

    def _new(self, x: float, z: float, eyes: list) -> bool:
        i, j, n = int(x // CELL), int(z // CELL), int(FAR // CELL) + 1
        L = [q for u in range(i - n, i + n + 1) for v in range(j - n, j + n + 1) for q in self.cells.get((u, v), ())]
        for e, k in self.rng.sample(L, min(12, len(L))):
            a = self.net.edges[e].pts[k]
            if not NEAR < math.hypot(a[0] - x, a[1] - z) < FAR or any(math.hypot(a[0] - p, a[1] - q) < NEAR for p, q in eyes):
                continue
            if any(math.hypot(a[0] - c.x, a[1] - c.z) < 16 for c in (*self.sim.vehicles.values(), *self.tr.cars)):
                continue
            c = Car(self, self.no + 1, e, k)
            if any(overlap(c, o, 1.0) > 0 for o in self.sim.vehicles.values()) or not self._on(c):
                continue
            c.v = min(6.0, c.route.limit(c.s))
            self.no += 1
            self.cars[c.id] = self.sim.vehicles[c.id] = c
            return True
        return False


def E_len(e: Any, k: int) -> float:
    return max(0.0, e.len - k)
