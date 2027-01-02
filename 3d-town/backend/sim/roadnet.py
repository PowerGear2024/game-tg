"""Streets as a network for cars: right-hand lanes, turns, routes, traffic lights. Owner: TRANSPORT. Built once from world["roads"]; no state.

An edge is a piece of a street between two crossings, in one direction. A route = the lanes of its edges, joined by smooth turns, as points about a metre apart
with the speed that is allowed there."""
from __future__ import annotations

import bisect
import heapq
import math
import time
from typing import Any, Callable, Optional

from .tramline import signal  # noqa: F401  one clock of the lights for trams and cars

STEP = 1.0                         # m between the points of a lane
CAR = 0.95                         # half of a car with a little air
SIDE, DECEL = 2.3, 2.0             # m/s² in bends / usual braking
Pt = tuple[float, float]


def _sums(p: list[Pt]) -> list[float]:
    s = [0.0]
    for a, b in zip(p, p[1:]):
        s.append(s[-1] + math.dist(a, b))
    return s


def _at(p: list[Pt], s: list[float], v: float) -> Pt:
    i = min(max(bisect.bisect_right(s, v) - 1, 0), len(p) - 2)
    k = (v - s[i]) / max(1e-9, s[i + 1] - s[i])
    return p[i][0] + (p[i + 1][0] - p[i][0]) * k, p[i][1] + (p[i + 1][1] - p[i][1]) * k


def _cut(p: list[Pt], s: list[float], a: float, b: float) -> list[Pt]:
    return [_at(p, s, a)] + [q for q, v in zip(p, s) if a + 0.05 < v < b - 0.05] + [_at(p, s, b)]


def _cross(a: Pt, b: Pt, c: Pt, d: Pt) -> Optional[tuple[float, float]]:
    rx, rz, sx, sz = b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]
    q = rx * sz - rz * sx
    if abs(q) < 1e-9:
        return None
    t, u = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / q, ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / q
    return (t, u) if -1e-6 <= t <= 1 + 1e-6 and -1e-6 <= u <= 1 + 1e-6 else None


def _foot(p: list[Pt], s: list[float], q: Pt) -> tuple[float, float]:
    """(arc length, distance) of the closest point."""
    best = (0.0, 1e9)
    for i, (a, b) in enumerate(zip(p, p[1:])):
        dx, dz = b[0] - a[0], b[1] - a[1]
        l = dx * dx + dz * dz or 1e-9
        k = max(0.0, min(1.0, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dz) / l))
        d = math.hypot(a[0] + dx * k - q[0], a[1] + dz * k - q[1])
        if d < best[1]:
            best = (s[i] + math.sqrt(l) * k, d)
    return best


class Edge:
    __slots__ = ("id", "a", "b", "name", "w", "off", "pts", "len", "vmax", "back", "x0", "x1", "z0", "z1", "trim", "cost", "rails", "bad")

    def __init__(self, i: int, a: int, b: int, name: str, w: float, off: float, mid: list[Pt], vmax: float) -> None:
        self.id, self.a, self.b, self.name, self.w, self.off, self.vmax = i, a, b, name, w, off, vmax
        s = _sums(mid)
        n = max(2, int(math.ceil(s[-1] / STEP)))
        c = [_at(mid, s, s[-1] * k / n) for k in range(n + 1)]
        self.pts = []
        for k, q in enumerate(c):                          # the lane lies to the right of the middle
            u, v = c[max(0, k - 2)], c[min(n, k + 2)]
            l = math.dist(u, v) or 1.0
            self.pts.append((q[0] - (v[1] - u[1]) / l * off, q[1] + (v[0] - u[0]) / l * off))
        self.len = s[-1]
        self.back = -1
        self.trim = [0, 0]                                 # points given to the turns at both ends
        self.cost = self.len / vmax
        self.rails: list[bool] = []                        # a car at the kerb would stand in the way of a tram
        self.bad: list[int] = []
        xs, zs = [q[0] for q in self.pts], [q[1] for q in self.pts]
        self.x0, self.x1, self.z0, self.z1 = min(xs), max(xs), min(zs), max(zs)


class Route:
    """pts, s (arc length), v (allowed speed), lights [(s, rotation of the lamp)], name(s)."""
    __slots__ = ("pts", "s", "v", "lights", "edges", "len", "names")

    def at(self, s: float) -> Pt:
        return _at(self.pts, self.s, min(max(s, 0.0), self.len))

    def limit(self, s: float) -> float:
        return self.v[min(len(self.v) - 1, max(0, bisect.bisect_right(self.s, s) - 1))]

    def name(self, s: float) -> str:
        return self.names[max(0, bisect.bisect_right([q[0] for q in self.names], s) - 1)][1]


class RoadNet:
    def __init__(self, world: dict, lamps: list[dict] = (), free: Optional[Callable[[float, float], bool]] = None) -> None:
        roads = [r for r in world.get("roads") or () if r["kind"] in ("road", "street") and len(r["points"]) > 1]
        rails = [(q["path"], _sums([tuple(p) for p in q["path"]])) for q in world.get("transit") or () if q.get("kind") == "tram" and q.get("path")]
        boxes = [(q, [0.0, math.dist(*q)], min(q[0][0], q[1][0]), max(q[0][0], q[1][0]), min(q[0][1], q[1][1]), max(q[0][1], q[1][1])) for p, _ in rails for q in ([tuple(a), tuple(b)] for a, b in zip(p, p[1:])) if q[0] != q[1]]
        by: dict[tuple, list] = {}
        for q in boxes:
            for u in range(int((q[2] - 5) // 16), int((q[3] + 5) // 16) + 1):
                for v in range(int((q[4] - 5) // 16), int((q[5] + 5) // 16) + 1):
                    by.setdefault((u, v), []).append(q)
        P = []
        for r in roads:
            p = [(float(a), float(b)) for a, b in r["points"]]
            if r.get("closed") and p[0] != p[-1]:
                p.append(p[0])
            p = [q for i, q in enumerate(p) if not i or math.dist(q, p[i - 1]) > 0.01]
            P.append((r, p, _sums(p)))
        self.nodes: list[Pt] = []
        self._grid: dict[tuple, list[int]] = {}
        B = [(min(q[0] for q in p), max(q[0] for q in p), min(q[1] for q in p), max(q[1] for q in p)) for _, p, _ in P]
        cells: dict[tuple, list[int]] = {}
        for i, (x0, x1, z0, z1) in enumerate(B):            # streets that can meet at all, in their old order
            for u in range(int(x0 // 64), int(x1 // 64) + 1):
                for v in range(int(z0 // 64), int(z1 // 64) + 1):
                    cells.setdefault((u, v), []).append(i)

        def close(i: int) -> list[int]:
            x0, x1, z0, z1 = B[i]
            L = {j for u in range(int((x0 - 9) // 64), int((x1 + 9) // 64) + 1) for v in range(int((z0 - 9) // 64), int((z1 + 9) // 64) + 1) for j in cells.get((u, v), ())}
            return sorted(j for j in L if B[j][0] < x1 + 9 and B[j][1] > x0 - 9 and B[j][2] < z1 + 9 and B[j][3] > z0 - 9)
        cuts: list[dict[float, int]] = [{} for _ in P]
        for i, (_, p, s) in enumerate(P):
            for v in (0.0, s[-1]):
                cuts[i][v] = self._node(p[0] if v == 0 else p[-1])
        for i, (ri, p, s) in enumerate(P):
            box = B[i]
            for j in close(i):
                if i == j:
                    continue
                _, q, t = P[j]
                for e, v in ((q[0], 0.0), (q[-1], t[-1])):  # the end of a street at the side of another one
                    if box[0] - 9 < e[0] < box[1] + 9 and box[2] - 9 < e[1] < box[3] + 9:
                        u, d = _foot(p, s, e)
                        if d < ri["width"] / 2 + 3.0:
                            n = cuts[j][v]
                            if not any(m == n for m in cuts[i].values()):
                                cuts[i][u] = n
                if j > i:
                    for a in range(len(p) - 1):
                        ax, bx, az, bz = sorted((p[a][0], p[a + 1][0])) + sorted((p[a][1], p[a + 1][1]))
                        for b in range(len(q) - 1):
                            if max(q[b][0], q[b + 1][0]) < ax or min(q[b][0], q[b + 1][0]) > bx or max(q[b][1], q[b + 1][1]) < az or min(q[b][1], q[b + 1][1]) > bz:
                                continue
                            h = _cross(p[a], p[a + 1], q[b], q[b + 1])
                            if h:
                                x = (p[a][0] + (p[a + 1][0] - p[a][0]) * h[0], p[a][1] + (p[a + 1][1] - p[a][1]) * h[0])
                                n = self._node(x, 5.0)
                                for k, u in ((i, s[a] + math.dist(p[a], x)), (j, t[b] + math.dist(q[b], x))):
                                    if n not in cuts[k].values():
                                        cuts[k][u] = n
        self.edges: list[Edge] = []
        self.out: list[list[int]] = [[] for _ in self.nodes]
        for (r, p, s), c in zip(P, cuts):
            L = sorted(c.items())
            w = float(r["width"])
            for (u, a), (v, b) in zip(L, L[1:]):
                if v - u < 4.0 and a != b and len(L) > 2:
                    pass
                if v - u < 0.5:
                    continue
                mid = _cut(p, s, u, v)
                m = _at(p, s, (u + v) / 2)
                tram = any(x0 - 3 < m[0] < x1 + 3 and z0 - 3 < m[1] < z1 + 3 and _foot(q, t, m)[1] < 2.5 for q, t, x0, x1, z0, z1 in by.get((int(m[0] // 16), int(m[1] // 16)), ()))
                off = min(w / 2 - 1.1, max(w / 4, 3.75 if tram else 0.0))
                vmax = 12.5 if w >= 9 else 11.0 if r["kind"] == "road" else 8.5 if w >= 6 else 7.0
                e, f = Edge(len(self.edges), a, b, r.get("name", ""), w, off, mid, vmax), Edge(len(self.edges) + 1, b, a, r.get("name", ""), w, off, mid[::-1], vmax)
                e.back, f.back = f.id, e.id
                for g in (e, f):
                    kerb = w / 2 - 1.05 - off
                    for k2, q2 in enumerate(g.pts):
                        u2, v2 = g.pts[max(0, k2 - 1)], g.pts[min(len(g.pts) - 1, k2 + 1)]
                        l2 = math.dist(u2, v2) or 1.0
                        q3 = (q2[0] - (v2[1] - u2[1]) / l2 * kerb, q2[1] + (v2[0] - u2[0]) / l2 * kerb)
                        g.rails.append(any(x0 - 5 < q3[0] < x1 + 5 and z0 - 5 < q3[1] < z1 + 5 and _foot(q, t, q3)[1] < 3.75 for q, t, x0, x1, z0, z1 in by.get((int(q3[0] // 16), int(q3[1] // 16)), ())))
                self.edges += (e, f)
                self.out[a].append(e.id)
                self.out[b].append(f.id)
        if free:
            self._close(free)
        self._main()
        wide = [max([self.edges[i].w for i in o] or [6.0]) for o in self.out]
        for e in self.edges:                               # room for the turns
            n = len(e.pts) - 1
            for k, q in ((0, e.a), (1, e.b)):
                end = len(self.out[q]) < 2
                e.trim[k] = min(int(n * 0.42), 1 if end else int(wide[q] / 2 + 2.5))
        self._turns: dict[tuple[int, int], list[Pt]] = {}
        self.lamps = [(float(q["x"]), float(q["z"]), float(q.get("rotY", 0.0))) for q in lamps]
        self._lights: dict[int, list[tuple[float, float]]] = {}
        for x, z, rot in self.lamps:
            best = None
            for e in self.edges:
                if not (e.x0 - 9 < x < e.x1 + 9 and e.z0 - 9 < z < e.z1 + 9):
                    continue
                for k in range(0, len(e.pts) - 1):
                    a, b = e.pts[k], e.pts[k + 1]
                    l = math.dist(a, b) or 1.0
                    hx, hz = (b[0] - a[0]) / l, (b[1] - a[1]) / l
                    if hx * math.sin(rot) + hz * math.cos(rot) > -0.8:
                        continue                           # the lamp looks at those who come towards it
                    d = math.dist(a, (x, z))
                    if d < 9 and (best is None or d < best[0]):
                        best = (d, e.id, k)
            if best:
                e = self.edges[best[1]]
                self._lights.setdefault(e.id, []).append((min(best[2], len(e.pts) - 1 - e.trim[1]), rot))

    def _node(self, p: Pt, r: float = 1.5) -> int:
        c, k = (int(p[0] // 8), int(p[1] // 8)), 1 + int(r // 8)
        near = [i for u in range(-k, k + 1) for v in range(-k, k + 1) for i in self._grid.get((c[0] + u, c[1] + v), ()) if math.dist(p, self.nodes[i]) < r]
        if near:
            return min(near)
        self.nodes.append(p)
        self._grid.setdefault(c, []).append(len(self.nodes) - 1)
        return len(self.nodes) - 1

    def _close(self, free: Callable[[float, float], bool]) -> None:
        """Nobody drives where a wall, a fountain or a post stands in the lane."""
        self.shut: list[tuple] = []
        for e in self.edges:
            e.bad = [k for k, q in enumerate(e.pts) if 2 <= k < len(e.pts) - 2 and not free(*q)]
            bad = [e.pts[k] for k in e.bad]
            if bad:
                self.shut.append((e.id, e.name, len(bad), bad[0]))
                e.cost += 60.0 + 20 * len(bad)

    def _main(self) -> None:
        """Only the largest connected part of the streets is used."""
        seen, best = set(), []
        for a in range(len(self.nodes)):
            if a in seen:
                continue
            L, todo = [a], [a]
            seen.add(a)
            while todo:
                for i in self.out[todo.pop()]:
                    b = self.edges[i].b
                    if b not in seen:
                        seen.add(b)
                        L.append(b)
                        todo.append(b)
            if len(L) > len(best):
                best = L
        self.used = set(best)
        self.parts = len(seen) - len(best)

    # -- places
    def near(self, x: float, z: float, n: int = 2, reach: float = 120.0, clear: Optional[Callable[[float, float], bool]] = None) -> list[tuple[float, int, int]]:
        """[(distance, edge, index)]: the best places to stop for a door at x, z; the right side of the street first."""
        out = []
        for e in self.edges:
            if e.a not in self.used or not (e.x0 - reach < x < e.x1 + reach and e.z0 - reach < z < e.z1 + reach):
                continue
            a, b = e.trim[0] + 3, len(e.pts) - 1 - e.trim[1] - 4
            if b <= a:
                continue
            L = [(math.dist(e.pts[k], (x, z)) + (30.0 if e.rails[k] else 0.0), k) for k in range(a, b + 1, 2) if not e.bad or min(abs(k - q) for q in e.bad) > 7]
            if not L:
                continue
            d, k = min(L)
            if d < reach:
                out.append((d, e.id, k))
        out.sort()
        return out[:n]

    # -- routes
    def _turn(self, i: int, j: int) -> list[Pt]:
        q = self._turns.get((i, j))
        if q is None:
            e, f = self.edges[i], self.edges[j]
            a, b = len(e.pts) - 1 - e.trim[1], f.trim[0]
            p0, p3 = e.pts[a], f.pts[b]
            u, v = e.pts[max(0, a - 2)], f.pts[min(len(f.pts) - 1, b + 2)]
            l, m = math.dist(u, p0) or 1.0, math.dist(v, p3) or 1.0
            d = math.dist(p0, p3)
            k = max(d * 0.42, 3.4) if j == e.back else d * 0.4
            p1 = (p0[0] + (p0[0] - u[0]) / l * k, p0[1] + (p0[1] - u[1]) / l * k)
            p2 = (p3[0] - (v[0] - p3[0]) / m * k, p3[1] - (v[1] - p3[1]) / m * k)
            n = max(2, int((d + k) / STEP))
            q = []
            for c in range(1, n):
                t = c / n
                w = ((1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3)
                q.append((sum(g * h[0] for g, h in zip(w, (p0, p1, p2, p3))), sum(g * h[1] for g, h in zip(w, (p0, p1, p2, p3)))))
            self._turns[i, j] = q
        return q

    def find(self, edge: int, k: int, goals: list[tuple[float, int, int]]) -> Optional[tuple[list[int], int]]:
        """Shortest way in time from point k of an edge to one of the goals [(walk, edge, index)] → (edges, index on the last one)."""
        want = {}
        for d, e, i in goals:
            if e not in want or d < want[e][0]:
                want[e] = (d, i)
        E = self.edges
        if edge in want and want[edge][1] >= k + 4:
            return [edge], want[edge][1]
        tx, tz = E[goals[0][1]].pts[goals[0][2]]
        h = lambda n: math.hypot(self.nodes[n][0] - tx, self.nodes[n][1] - tz) / 14.0
        g = {edge: E[edge].cost * (1 - k / len(E[edge].pts))}
        came: dict[int, int] = {}
        heap = [(g[edge] + h(E[edge].b), edge)]
        end: Optional[tuple[float, int]] = None
        done = set()
        while heap:
            f, i = heapq.heappop(heap)
            if end and f >= end[0]:
                break
            if i in done:
                continue
            done.add(i)
            o = self.out[E[i].b]
            for j in o:
                c = g[i] + 1.2
                if j == E[i].back:
                    c += 1.0 if len(o) < 2 else 25.0       # turns round at the end of a street; elsewhere only if it saves a long way
                if j in want:
                    t = c + E[j].cost * want[j][1] / len(E[j].pts) + want[j][0] * 0.5
                    if end is None or t < end[0]:
                        end = (t, j)
                        came[-1] = i
                n = c + E[j].cost
                if n < g.get(j, 1e9) and j != edge:
                    g[j], came[j] = n, i
                    heapq.heappush(heap, (n + h(E[j].b), j))
        if end is None:
            return None
        L, i = [end[1]], came[-1]
        while i != edge:
            L.append(i)
            i = came[i]
        return [edge] + L[::-1], want[end[1]][1]

    def route(self, edge: int, k: int, goals: list[tuple[float, int, int]], v0: float = 0.0) -> Optional[Route]:
        way = self.find(edge, k, goals)
        if way is None:
            return None
        return self.lay(way[0], k, way[1])

    def lay(self, ids: list[int], k: int, last: int) -> Route:
        """The way along these edges, from point k of the first to point `last` of the last one."""
        pts: list[Pt] = []
        v: list[float] = []
        marks, lights, names = [], [], []
        for n, i in enumerate(ids):
            e = self.edges[i]
            a = k if n == 0 else e.trim[0]
            b = last if n == len(ids) - 1 else max(a, len(e.pts) - 1 - e.trim[1])
            marks.append((len(pts), i, a))
            for q, rot in self._lights.get(i, ()):
                if a + 2 < q <= b:
                    lights.append((len(pts) + q - a, rot))
            if not names or names[-1][1] != e.name:
                names.append((len(pts), e.name))
            pts += e.pts[a:b + 1]
            v += [e.vmax] * (b + 1 - a)
            if n < len(ids) - 1:
                t = self._turn(i, ids[n + 1])
                pts += t
                v += [7.5] * len(t)
        r = Route()
        r.pts, r.s = pts, _sums(pts)
        r.len = r.s[-1]
        m = len(pts)
        for i in range(2, m - 2):                          # bends
            ax, az, bx, bz = pts[i][0] - pts[i - 2][0], pts[i][1] - pts[i - 2][1], pts[i + 2][0] - pts[i][0], pts[i + 2][1] - pts[i][1]
            t = abs(math.atan2(ax * bz - az * bx, ax * bx + az * bz))
            if t > 0.03:
                v[i] = min(v[i], max(2.4, math.sqrt(SIDE * (math.hypot(ax, az) + math.hypot(bx, bz)) / 2 / t)))
        for i in range(m - 2, -1, -1):
            d = r.s[i + 1] - r.s[i]
            q = math.sqrt(v[i + 1] * v[i + 1] + 2 * DECEL * d)
            if q < v[i]:
                v[i] = q
        r.v = v
        r.edges = marks
        r.lights = [(r.s[min(i, m - 1)], rot) for i, rot in lights]
        r.names = [(r.s[i], q) for i, q in names]
        return r

    def stop_after(self, r: Route, s: float) -> Optional[int]:
        """Index of the first point behind s that is not inside of a turn."""
        for p, e, a in r.edges:
            q = p + len(self.edges[e].pts) - 1 - self.edges[e].trim[1] - a
            i = max(p, bisect.bisect_left(r.s, s))
            if i <= min(q, len(r.pts) - 1):
                return i
        return None

    def where(self, r: Route, s: float) -> tuple[int, int]:
        """(edge, index) of a place on a route, to start the next one from; inside of a turn: the edge behind it."""
        i = bisect.bisect_right(r.s, s) - 1
        n = max(0, bisect.bisect_right([q[0] for q in r.edges], i) - 1)
        p, e, a = r.edges[n]
        if i <= p:
            return e, a
        k = a + i - p
        top = len(self.edges[e].pts) - 1 - self.edges[e].trim[1]
        if k > top and n + 1 < len(r.edges):
            return r.edges[n + 1][1], r.edges[n + 1][2]
        return e, min(k, len(self.edges[e].pts) - 1)
