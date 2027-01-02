"""Ways on foot in the real-scale districts: a graph of pavements, paths and crossings (walk.json, made and tried by tools/worldgen/real/walk.py).

The old city has a grid of half a metre with every room in it (nav.py). Ten square kilometres of the real Kharkiv would need gigabytes that way, and nobody
enters the houses there yet, so residents follow the pavements. CityNav answers the same questions as Nav and picks the right one by the place."""
from __future__ import annotations

import heapq
import math
from typing import Any, Iterator, Optional

from .nav import Nav

CELL = 16.0
REACH = 22.0                     # m from a door, a bench or a player to the closest pavement
SLICE = 250                      # nodes in one step of a search


class Streets:
    def __init__(self, doc: dict, world: dict, physics: Any) -> None:
        self.ph, self.box = physics, tuple(doc["box"])
        n, e = doc["n"], doc["e"]
        self.x, self.z, self.y = [v / 100 for v in n[0::3]], [v / 100 for v in n[1::3]], [v / 100 for v in n[2::3]]
        self.near: list[list] = [[] for _ in self.x]                   # node -> [other, price in m, ...]
        for a, b, c in zip(e[0::3], e[1::3], e[2::3]):
            self.near[a] += (b, c / 10)
            self.near[b] += (a, c / 10)
        self.grid: dict[tuple, list] = {}
        for k, (x, z) in enumerate(zip(self.x, self.z)):
            self.grid.setdefault((int(x // CELL), int(z // CELL)), []).append(k)
        self.cars: dict[tuple, list] = {}
        x0, z0, x1, z1 = self.box
        for r in world.get("roads") or ():
            if r["kind"] not in ("road", "street"):
                continue
            h = float(r["width"]) / 2
            for a, b in zip(r["points"], r["points"][1:]):
                if not (x0 - 30 < a[0] < x1 + 30 and z0 - 30 < a[1] < z1 + 30):
                    continue
                m = int(math.dist(a, b) // 8) + 1
                seg = (a[0], a[1], b[0] - a[0], b[1] - a[1], h * h)
                for c in {(int((a[0] + (b[0] - a[0]) * i / m + u) // CELL), int((a[1] + (b[1] - a[1]) * i / m + v) // CELL)) for i in range(m + 1) for u in (-h, 0, h) for v in (-h, 0, h)}:
                    self.cars.setdefault(c, []).append(seg)
        self.stats = {"found": 0, "none": 0, "nodes": 0}

    def covers(self, x: float, z: float) -> bool:
        a, b, c, d = self.box
        return a <= x <= c and b <= z <= d

    def on_road(self, x: float, z: float) -> bool:
        for ax, az, ux, uz, h2 in self.cars.get((int(x // CELL), int(z // CELL)), ()):
            t = min(1.0, max(0.0, ((x - ax) * ux + (z - az) * uz) / (ux * ux + uz * uz or 1.0)))
            if (ax + ux * t - x) ** 2 + (az + uz * t - z) ** 2 < h2:
                return True
        return False

    def around(self, x: float, z: float, r: float) -> list[tuple[float, int]]:
        n, i, j, X, Z = int(r // CELL) + 1, int(x // CELL), int(z // CELL), self.x, self.z
        out = []
        for a in range(i - n, i + n + 1):
            for b in range(j - n, j + n + 1):
                for k in self.grid.get((a, b), ()):
                    d = math.hypot(X[k] - x, Z[k] - z)
                    if d <= r:
                        out.append((d, k))
        out.sort()
        return out

    def _free(self, x: float, y: float, z: float, k: int) -> bool:
        """Straight from here to the node k on foot."""
        dx, dz = self.x[k] - x, self.z[k] - z
        n = max(1, math.ceil(math.hypot(dx, dz) / 0.45))
        for i in range(1, n + 1):
            g = self.ph.ground(x + dx * i / n, z + dz * i / n, y)
            if g is None or abs(g - y) > 1.0 or not self.ph.can_stand(x + dx * i / n, z + dz * i / n, g, 0.24):
                return False
            y = g
        return abs(y - self.y[k]) < 0.8

    def doors(self, p: tuple, most: int = 3) -> list[tuple[float, int]]:
        """The nodes one can walk to from a place, the closest first. Without a clear way: the closest one all the same, physics slides along the wall."""
        L = self.around(p[0], p[2], REACH)
        out = []
        for d, k in L[:14]:
            if self._free(p[0], p[1], p[2], k):
                out.append((d, k))
                if len(out) == most:
                    break
        return out

    def solve(self, start: tuple, goal: tuple) -> Iterator[None]:
        """Generator like Nav._solve -> (path, reason, cost)."""
        if math.hypot(start[0] - goal[0], start[2] - goal[2]) < 0.05:
            return [(*goal, None)], None, 0.0
        A, B = self.doors(start), self.doors(goal)
        yield
        if not A or not B:
            self.stats["none"] += 1
            return None, "off_the_pavement", 0.0
        X, Z, near, gx, gz = self.x, self.z, self.near, goal[0], goal[2]
        end = {k: d for d, k in B}
        cost, back, done, heap = {}, {}, set(), []
        for d, k in A:
            cost[k] = d
            heapq.heappush(heap, (d + math.hypot(X[k] - gx, Z[k] - gz), k))
        best, last, n = 1e18, None, 0
        while heap:
            f, k = heapq.heappop(heap)
            if f >= best:
                break
            if k in done:
                continue
            done.add(k)
            n += 1
            if n % SLICE == 0:
                yield
            c = cost[k]
            if k in end and c + end[k] < best:
                best, last = c + end[k], k
            L = near[k]
            for i in range(0, len(L), 2):
                q, w = L[i], c + L[i + 1]
                if w < cost.get(q, 1e18):
                    cost[q], back[q] = w, k
                    heapq.heappush(heap, (w + math.hypot(X[q] - gx, Z[q] - gz), q))
        self.stats["nodes"] += n
        if last is None:
            self.stats["none"] += 1
            return None, "no_path", 0.0
        way = [last]
        while way[-1] in back:
            way.append(back[way[-1]])
        path = [(X[k], self.y[k], Z[k], None) for k in reversed(way)]
        path.append((goal[0], goal[1], goal[2], None))
        self.stats["found"] += 1
        return path, None, best

    def nearest_free(self, x: float, y: float, z: float, r: float) -> Optional[tuple]:
        g = self.ph.ground(x, z, y + 0.5)
        if g is not None and abs(g - y) < 1.5 and self.ph.can_stand(x, z, g, 0.3):
            return x, g, z
        for d, k in self.around(x, z, r):
            if abs(self.y[k] - y) < 3.0:
                return self.x[k], self.y[k], self.z[k]
        for i in range(1, int(r / 0.5) + 1):
            for a in range(12):
                px, pz = x + math.sin(a * 0.5236) * i * 0.5, z + math.cos(a * 0.5236) * i * 0.5
                g = self.ph.ground(px, pz, y + 0.5)
                if g is not None and abs(g - y) < 1.5 and self.ph.can_stand(px, pz, g, 0.3):
                    return px, g, pz
        return None


class CityNav(Nav):
    """Nav for the lived-in city and, where the world has them, the pavements of the real-scale districts."""

    def __init__(self, world: dict, physics: Any, whole: Optional[dict] = None, doc: Optional[dict] = None, **k: Any) -> None:
        super().__init__(world, physics, **k)
        self.streets = Streets(doc, whole or world, physics) if doc else None

    def paved(self, p: tuple) -> bool:
        return self.streets is not None and self.streets.covers(p[0], p[2])

    def _solve(self, job: Any) -> Iterator[None]:
        if self.paved(job.start) or self.paved(job.goal):
            return self.streets.solve(job.start, job.goal)
        return super()._solve(job)

    def nearest_free(self, x: float, y: float, z: float, maxr: float = 2.0) -> Optional[tuple]:
        return self.streets.nearest_free(x, y, z, maxr) if self.paved((x, y, z)) else super().nearest_free(x, y, z, maxr)

    def random_point(self, near: tuple, r: float) -> tuple:
        if not self.paved(near):
            return super().random_point(near, r)
        for _ in range(12):
            d, a = r * math.sqrt(self.rng.random()), self.rng.random() * 6.283
            x, z = near[0] + d * math.sin(a), near[2] + d * math.cos(a)
            g = self.ph.ground(x, z, near[1] + 0.5)
            if g is not None and abs(g - near[1]) < 1.5 and self.ph.can_stand(x, z, g, 0.3) and not self.streets.on_road(x, z):
                return x, g, z
        return tuple(near[:3])
