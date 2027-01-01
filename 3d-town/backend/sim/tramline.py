"""Geometry and timetable of the tram lines: world["transit"] -> rails, stops, a run table. Owner: TRANSPORT.

The rails lie 1.5 m to both sides of `path`; trams keep to the right. Sharp street corners are widened to arcs (`rail`), frontend/js/transport/path.js
does exactly the same, so the picture, the terrain and the server agree. A car has a cab at both ends and never turns round: direction 0 goes
along the path, direction 1 back, its body always looks along the path. Both ends of a line have one platform:
  start: cars come in and leave on the left rails (-1.5), behind the platform they change over to the right ones
  end:   cars arrive on the right rails (+1.5) and change over on the way back
`Line.s_at(tau)` is the whole timetable: the place of a car `tau` seconds after the beginning of its round; a round lasts `period` seconds.
"""
from __future__ import annotations

import bisect
import math
from typing import Any, Optional

OFF = 1.5                         # m, middle of the rails from the middle of the street
JOINTS = (-6.9, -2.1, 2.1, 6.9)   # ends and couplings of a car along the track
HALF = JOINTS[-1]
SWITCH = 18.0                     # length of a change of rails
GAP = 1.5                         # from a standing car to the change of rails
VMAX, ACC, BRAKE, LATERAL, VMIN = 14.0, 1.7, 1.8, 2.0, 3.6
DWELL, START, TERMINUS = 8.5, 16.0, 13.0   # s at a stop, at the first one, at least at the last one
HEADWAY = 120.0                   # s between cars of one line
STEP = 0.5                        # s between the entries of the run table
TIGHT, WIDE = 9.0, 20.0           # radius of street corners, of slight bends


def _walk(p: list, s: list, at: float) -> tuple[float, float]:
    at = max(0.0, min(s[-1], at))
    i = min(len(p) - 2, max(0, bisect.bisect_right(s, at) - 1))
    l = s[i + 1] - s[i]
    k = (at - s[i]) / l if l > 1e-9 else 0.0
    return p[i][0] + (p[i + 1][0] - p[i][0]) * k, p[i][1] + (p[i + 1][1] - p[i][1]) * k


def _sums(p: list) -> list:
    s = [0.0]
    for a, b in zip(p, p[1:]):
        s.append(s[-1] + math.sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2))
    return s


def _unit(a: tuple, b: tuple) -> tuple[float, float]:
    x, z = b[0] - a[0], b[1] - a[1]
    l = math.sqrt(x * x + z * z) or 1.0
    return x / l, z / l


def rail(path: list) -> list:
    """Middle line of the tracks: the path of the street with its corners as arcs. The same as `rail` in path.js."""
    p = [(float(path[0][0]), float(path[0][1]))]
    for q in path[1:]:
        if math.sqrt((q[0] - p[-1][0]) ** 2 + (q[1] - p[-1][1]) ** 2) >= 0.05:
            p.append((float(q[0]), float(q[1])))
    s = _sums(p)
    bends = []
    for i in range(1, len(p) - 1):
        a, b = _unit(_walk(p, s, s[i] - 4.0), p[i]), _unit(p[i], _walk(p, s, s[i] + 4.0))
        t = math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1])
        if abs(t) > 0.17:
            bends.append((abs(t), s[i]))
    bends.sort(key=lambda b: (-b[0], b[1]))
    corners: list = []
    for t, at in bends:
        if all(abs(at - c[1]) > 9.0 for c in corners):
            corners.append((t, at))
    corners.sort(key=lambda c: c[1])
    out, done = [], 0.0
    i = 0
    for n, (t, at) in enumerate(corners):
        lo = corners[n - 1][1] if n else 0.0
        hi = corners[n + 1][1] if n + 1 < len(corners) else s[-1]
        d = min((TIGHT if t > 0.75 else WIDE) * math.tan(min(t, 2.4) / 2), 0.48 * (at - lo), 0.48 * (hi - at))
        a, b = _walk(p, s, at - d), _walk(p, s, at + d)
        u, v = _unit(_walk(p, s, at - d - 2.0), a), _unit(b, _walk(p, s, at + d + 2.0))
        while i < len(p) and s[i] < at - d - 0.05:
            out.append(p[i])
            i += 1
        turn = math.acos(max(-1.0, min(1.0, u[0] * v[0] + u[1] * v[1])))
        chord = math.sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2)
        h = chord / (2 * math.sin(turn / 2)) * 4 / 3 * math.tan(turn / 4) if turn > 0.02 else chord / 3
        c0, c1 = (a[0] + u[0] * h, a[1] + u[1] * h), (b[0] - v[0] * h, b[1] - v[1] * h)
        for k in range(13):
            q = k / 12
            r = 1 - q
            w = (r * r * r, 3 * r * r * q, 3 * r * q * q, q * q * q)
            out.append((a[0] * w[0] + c0[0] * w[1] + c1[0] * w[2] + b[0] * w[3], a[1] * w[0] + c0[1] * w[1] + c1[1] * w[2] + b[1] * w[3]))
        done = at + d
        while i < len(p) and s[i] < done + 0.05:
            i += 1
    out += p[i:]
    return out


class Track:
    """The middle line in steps of about 1 m: points and normals to the right."""

    def __init__(self, path: list) -> None:
        p = rail(path)
        s = _sums(p)
        self.len = s[-1]
        self.n = n = max(2, math.ceil(self.len))
        self.step = self.len / n
        self.x, self.z = [], []
        for i in range(n + 1):
            x, z = _walk(p, s, i * self.step)
            self.x.append(x)
            self.z.append(z)
        self.nx, self.nz = [], []
        for i in range(n + 1):
            a, b = max(0, i - 1), min(n, i + 1)
            ux, uz = _unit((self.x[a], self.z[a]), (self.x[b], self.z[b]))
            self.nx.append(-uz)
            self.nz.append(ux)
        self.y = [0.0] * (n + 1)

    def at(self, s: float, off: float) -> tuple[float, float, float]:
        f = max(0.0, min(self.n - 1e-6, s / self.step))
        i = int(f)
        k = f - i
        j = i + 1
        q = 1 - k
        return (self.x[i] * q + self.x[j] * k + (self.nx[i] * q + self.nx[j] * k) * off, self.y[i] * q + self.y[j] * k,
                self.z[i] * q + self.z[j] * k + (self.nz[i] * q + self.nz[j] * k) * off)

    def nearest(self, x: float, z: float) -> tuple[float, float]:
        """(place along the track, metres to the right of it)"""
        i = min(range(self.n + 1), key=lambda k: (self.x[k] - x) ** 2 + (self.z[k] - z) ** 2)
        dx, dz = x - self.x[i], z - self.z[i]
        return max(0.0, min(self.len, i * self.step + dx * self.nz[i] - dz * self.nx[i])), dx * self.nx[i] + dz * self.nz[i]


def _ease(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


class Call:
    """One stop of a round: the car stands from `arr` to `dep`, its doors are open on `side` (1 = right of the path)."""
    __slots__ = ("arr", "dep", "stop", "dir", "side", "s", "last")

    def __init__(self, arr: float, dep: float, stop: int, dir_: int, side: int, s: float) -> None:
        self.arr, self.dep, self.stop, self.dir, self.side, self.s, self.last = arr, dep, stop, dir_, side, s, False


class Line:
    def __init__(self, data: dict) -> None:
        self.id, self.name = data["id"], data["name"]
        self.number = self.name.rsplit(" ", 1)[-1]
        self.color = data.get("color") or "#c8402f"
        self.track = t = Track(data["path"])
        self.stops = []
        for q in data["stops"]:
            s, side = t.nearest(q["x"], q["z"])
            self.stops.append({"id": q["id"], "name": q["name"].split(" — ")[-1], "s": max(HALF + 0.4, min(t.len - HALF - 0.4, s)), "side": 1 if side > 0 else -1, "x": q["x"], "z": q["z"]})
        self.stops.sort(key=lambda q: q["s"])
        a, b = self.stops[0]["s"], self.stops[-1]["s"]
        self.a0 = max(a + HALF + GAP, 47.0)                  # the left rails at the station square stand free of its bollards up to here
        self.b1 = b - HALF - GAP
        self.calls: list[Call] = []
        self.run: list[float] = []
        self.period = 0.0
        self.turn = 0.0                                       # second of the round at which the way back begins

    def off(self, dir_: int, s: float) -> float:
        if dir_ == 0:
            return OFF * (2 * _ease((s - self.a0) / SWITCH) - 1)
        return OFF * (2 * _ease((s - self.b1 + SWITCH) / SWITCH) - 1)

    def point(self, dir_: int, s: float) -> tuple[float, float, float]:
        return self.track.at(s, self.off(dir_, s))

    def joints(self, dir_: int, s: float) -> list[tuple[float, float, float]]:
        return [self.track.at(s + j, self.off(dir_, s + j)) for j in JOINTS]

    # -- timetable
    def _limits(self, dir_: int) -> list[float]:
        """Speed allowed at every half metre, from the bends of the rails."""
        n, out = int(self.track.len * 2), []
        pts = [self.point(dir_, i / 2) for i in range(n + 1)]
        for i in range(n + 1):
            a, b, c = pts[max(0, i - 6)], pts[i], pts[min(n, i + 6)]
            u, v = _unit((a[0], a[2]), (b[0], b[2])), _unit((b[0], b[2]), (c[0], c[2]))
            t = abs(math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])) / 3.0
            out.append(VMAX if t < 1e-4 or i < 6 or i > n - 6 else max(VMIN, min(VMAX, math.sqrt(LATERAL / t))))
        # the whole car is slow as long as any part of it is in the bend
        return [min(out[max(0, i - 12):i + 13]) for i in range(n + 1)]

    def _leg(self, lim: list[float], a: float, b: float) -> list[tuple[float, float]]:
        """(seconds, metres) every half metre from stop a to stop b."""
        up = b > a
        g = [a + (0.5 if up else -0.5) * i for i in range(int(abs(b - a) * 2) + 1)]
        if abs(g[-1] - b) > 1e-6:
            g.append(b)
        v = [min(lim[int(round(s * 2))], VMAX) for s in g]
        v[0] = v[-1] = 0.0
        for i in range(1, len(g)):
            v[i] = min(v[i], math.sqrt(v[i - 1] ** 2 + 2 * ACC * abs(g[i] - g[i - 1])))
        for i in range(len(g) - 2, -1, -1):
            v[i] = min(v[i], math.sqrt(v[i + 1] ** 2 + 2 * BRAKE * abs(g[i] - g[i + 1])))
        out, t = [(0.0, g[0])], 0.0
        for i in range(1, len(g)):
            t += 2 * abs(g[i] - g[i - 1]) / max(0.05, v[i] + v[i - 1])
            out.append((t, g[i]))
        return out

    def schedule(self, start_dwell: float = START) -> None:
        knots: list[tuple[float, float]] = []
        calls, t = [], 0.0
        n = len(self.stops)

        def stand(stop: int, dir_: int, side: int, sec: float) -> None:
            nonlocal t
            calls.append(Call(t, t + sec, stop, dir_, side, self.stops[stop]["s"]))
            knots.append((t, self.stops[stop]["s"]))
            t += sec
            knots.append((t, self.stops[stop]["s"]))

        def go(lim: list[float], a: int, b: int) -> None:
            nonlocal t
            leg = self._leg(lim, self.stops[a]["s"], self.stops[b]["s"])
            knots.extend((t + q, s) for q, s in leg[1:-1])
            t += leg[-1][0]

        lim = self._limits(0)
        stand(0, 0, self.stops[0]["side"], start_dwell)
        for i in range(1, n):
            go(lim, i - 1, i)
            if i < n - 1:
                stand(i, 0, 1, DWELL)
        end = t
        lim = self._limits(1)
        back, t = [], 0.0
        for i in range(n - 2, -1, -1):                        # the way back is known before the rest at the end is
            leg = self._leg(lim, self.stops[i + 1]["s"], self.stops[i]["s"])
            back.append(leg[-1][0])
        total = end + sum(back) + DWELL * (n - 2)
        self.period = HEADWAY * math.ceil((total + TERMINUS) / HEADWAY)
        t = end
        stand(n - 1, 0, 1, self.period - total)
        self.turn = t
        for i in range(n - 2, -1, -1):
            go(lim, i + 1, i)
            if i:
                stand(i, 1, -1, DWELL)
        knots.append((self.period, self.stops[0]["s"]))
        self.calls = calls
        self.run, k = [], 0
        m = int(round(self.period / STEP))
        for i in range(m):
            q = i * STEP
            while k + 2 < len(knots) and knots[k + 1][0] <= q:
                k += 1
            (ta, a), (tb, b) = knots[k], knots[k + 1]
            self.run.append(a + (b - a) * (q - ta) / (tb - ta) if tb > ta else b)
        self.arrs = [c.arr for c in calls]

    def s_at(self, tau: float) -> float:
        """Smooth between the entries (Catmull-Rom), as in the client."""
        f = (tau % self.period) / STEP
        i = int(f)
        k = f - i
        r, m = self.run, len(self.run)
        i %= m
        a, b, c, d = r[i - 1], r[i], r[(i + 1) % m], r[(i + 2) % m]
        return b + 0.5 * k * (c - a + k * (2 * a - 5 * b + 4 * c - d + k * (3 * (b - c) + d - a)))

    def v_at(self, tau: float) -> float:
        """Metres per second of the timetable (without sign)."""
        f = (tau % self.period) / STEP
        i = int(f) % len(self.run)
        return abs(self.run[(i + 1) % len(self.run)] - self.run[i]) / STEP

    def dir_at(self, tau: float) -> int:
        return 0 if tau % self.period < self.turn else 1

    def call_at(self, tau: float) -> tuple[Call, bool]:
        """(the stop where the car stands or the next one, does it stand there)"""
        tau %= self.period
        i = bisect.bisect_right(self.arrs, tau) - 1
        c = self.calls[i]
        return (c, True) if tau < c.dep else (self.calls[(i + 1) % len(self.calls)], False)


def lines_of(world: dict, ground: Any = None) -> list[Line]:
    """All tram lines; `ground(x, z)` gives the height of the street."""
    out = [Line(t) for t in world.get("transit") or () if t.get("kind") == "tram" and len(t.get("path") or ()) > 2]
    for ln in out:
        t = ln.track
        if ground is not None:
            raw, last = [], 0.0
            for i in range(t.n + 1):
                g = ground(t.x[i], t.z[i], last)
                last = last if g is None else g
                raw.append(last)
            t.y = [sum(raw[max(0, i - 2):i + 3]) / len(raw[max(0, i - 2):i + 3]) for i in range(t.n + 1)]
        ln.schedule()
    return out


def nearest_pass(lines: list[Line], phase: list[float], step: float = 0.5, span: Optional[float] = None) -> tuple[float, tuple]:
    """Closest approach of any two cars that keep the timetable: (metres between the middle lines, who and when)."""
    span = span or HEADWAY
    best = (1e9, ())
    for k in range(int(span / step)):
        cars = []
        for i, ln in enumerate(lines):
            for j in range(int(round(ln.period / HEADWAY))):
                tau = k * step + j * HEADWAY + phase[i]
                s, d = ln.s_at(tau), ln.dir_at(tau)
                cars.append((ln.id, j, [(ln.point(d, s + o)) for o in (-6, -4, -2, 0, 2, 4, 6)]))
        for a in range(len(cars)):
            for b in range(a):
                A, B = cars[a][2], cars[b][2]
                if abs(A[3][0] - B[3][0]) + abs(A[3][2] - B[3][2]) > 24:
                    continue
                d = min(math.hypot(p[0] - q[0], p[2] - q[2]) for p in A for q in B)
                if d < best[0]:
                    best = (d, (cars[a][:2], cars[b][:2], k * step, A[3], B[3]))
    return best
