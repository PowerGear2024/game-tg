"""The metro. Owner: TRANSPORT. Used by transport.py (`Transport.metro`); the halls are drawn by frontend/js/transport/metro.js and hall.js.

Places   Every prop `metro_entrance` of the world is the way down to a station. Stairs, vestibule, platform and passages are made here by code from one
         plan (`plan`) in the frame of the pavilion: x to the left of whoever looks out of its door, z out of the door, y from the pavement. Both sides add the same solids to their
         physics (`add_area`), so walking, the camera and the server's checks need nothing special. Nothing in shared/world knows about it.
Trains   Six ways (three lines, two directions) from a dark siding before the first station to one behind the last. A train is a pure function of time.monotonic():
         nothing can stop it and no message is needed; the browser computes the same from `net`.
Aboard   Each of the three cars is a `Car` for transport.py (number from 100): doors, seats, walking about and other passengers work as in the tram.
Money    economy.json prices.services.metro_ride at the turnstile; the way out is free.
C->S     transport {cmd: metro, do: gate}
S->C     transport {cmd: metro, what: gate {pos, rot, paid, in}}; `net` holds `metro` = Metro.net()
"""
from __future__ import annotations

import itertools
import math
import random
import time
from typing import Any, Iterator, Optional

from .ledger import Result, fail, money_text, norm, ok, player_body, price_of
from .tramline import Call

SERVICE = "metro_ride"
# plan of a station, metres
UP, SLOPE, W_ST = 0.9, 0.6, 1.7                 # the stairs begin here (z), rise per metre, half width
DEEP, ROOM, GATE, LOW = 4.6, 9.0, 4.2, 2.7      # vestibule below the pavement, its length, metres from its door to the turnstiles, height
HALL_H, HALF_P, TRACK, WALL = 4.6, 4.3, 5.55, 7.1     # height of the hall, half of the platform, rails and wall from the middle
LEN, SHAFT = 48.0, 3.9                          # platform; the stairs run so far before they reach the hall
ASIDE = 24.0                                    # the second hall of a change
W_ROOM = 4.2
RAIL = 0.36                                     # floor of the cars above `rail` (transport.FLOOR): the rails lie so much below the platform
# trains
CARS, PITCH = 3, 15.0
VMAX, ACC, DWELL, HEADWAY = 20.0, 1.1, 16.0, 80.0
SIDING, STRAIGHT, BEND = 75.0, 32.0, 48         # m before the first and behind the last station; straight piece each way from the middle of a hall; steps of a curve
NO = 100
# lines: prop text, name of the hall, order (all 30 Kharkiv Metro halls across 3 lines)
LINES = [
    (1, [
        ("Холодная Гора", "Холодная Гора"), ("Вокзальная", "Вокзальная"), ("Центральный рынок", "Центральный рынок"),
        ("Площадь Конституции", "Площадь Конституции"), ("Левада", "Левада"), ("Спортивная", "Спортивная"),
        ("Заводська", "Заводська"), ("Турбоатом", "Турбоатом"), ("Палац спорту", "Палац спорту"),
        ("Армійська", "Армійська"), ("Імені О. С. Масельського", "Імені О. С. Масельського"),
        ("Тракторний завод", "Тракторний завод"), ("Індустріальна", "Індустріальна"),
    ]),
    (2, [
        ("Площадь Конституции", "Исторический музей"), ("Университет", "Университет"), ("Ярослава Мудрого", "Ярослава Мудрого"),
        ("Київська", "Київська"), ("Академика Барабашова", "Академика Барабашова"),
        ("Академіка Павлова", "Академіка Павлова"), ("Студентська", "Студентська"), ("Салтовская", "Салтовская"),
    ]),
    (3, [
        ("Перемога", "Перемога"), ("Олексіївська", "Олексіївська"), ("23 Серпня", "23 Серпня"),
        ("Ботанический сад", "Ботанический сад"), ("Научная", "Научная"), ("Университет", "Госпром"),
        ("Архітектора Бекетова", "Архітектора Бекетова"), ("Захисників України", "Захисників України"),
        ("Спортивная", "Метростроителей"),
    ]),
]
COLORS = {1: "#c8402f", 2: "#2f6fb0", 3: "#3f8f4f"}

# 15 additional underground Kharkiv Metro entrances synthesized when not present as chunk props
# (x, z, rotY) — oriented so underground halls stay inside world bounds and clear of neighboring stations
EXTRA_ENTRANCES: list[tuple[str, str, float, float, float]] = [
    ("m_zavodska", "Заводська", 974.8, 494.0, 0.91),
    ("m_turboatom", "Турбоатом", 1039.5, 468.3, 0.99),
    ("m_palats", "Палац спорту", 1112.2, 504.7, 1.01),
    ("m_armiiska", "Армійська", 1153.5, 498.7, -1.57),
    ("m_maselskoho", "Імені О. С. Масельського", 1178.9, 493.7, 1.04),
    ("m_htz", "Тракторний завод", 1192.0, 528.0, 1.05),
    ("m_industrialna", "Індустріальна", 1192.0, 578.0, 1.04),
    ("m_kyivska", "Київська", 914.7, 72.9, 1.63),
    ("m_pavlova", "Академіка Павлова", 1130.4, 11.2, 1.7),
    ("m_stud", "Студентська", 1146.0, -61.6, 1.81),
    ("m_peremoha", "Перемога", 240.6, -575.0, -1.83),
    ("m_oleksiivska", "Олексіївська", 252.5, -544.2, -2.82),
    ("m_23serpnia", "23 Серпня", 338.2, -503.3, -1.83),
    ("m_beketova", "Архітектора Бекетова", 630.1, 52.7, 1.86),
    ("m_zakhysnykiv", "Захисників України", 891.9, 318.4, 1.09),
]

NO_COLUMNS = {"Салтовская", "Ботанический сад", "Перемога", "Олексіївська", "Студентська", "Академіка Павлова", "Індустріальна"}  # one vault from wall to wall


def _c(v: float, nd: int = 2) -> int | float:
    """Compact float for JSON: drop trailing .0 when whole."""
    r = round(float(v), nd)
    return int(r) if r.is_integer() else r


def plan(deep: float, twin: bool, columns: tuple = (True,)) -> dict:
    """Solids of a station in the frame of the pavilion. b = [x, z, hw, hd, y0, y1], s = [x, z, hw, hd, y, y1 (-z end … +z end)], and the marks the drawing needs."""
    b: list[list[float]] = []
    s: list[list[float]] = []
    V = -deep
    z1 = UP - deep / SLOPE                       # foot of the stairs = door of the vestibule
    z2 = z1 - ROOM
    P = V - DEEP
    zh = z2 - SHAFT                              # front wall of the hall
    z3 = z2 - DEEP / SLOPE                       # foot of the second stairs
    zb = zh - LEN
    gate = z1 - GATE

    def box(x0: float, x1: float, za: float, zb_: float, y0: float, y1: float) -> None:
        b.append([_c((x0 + x1) / 2), _c((za + zb_) / 2), _c(abs(x1 - x0) / 2), _c(abs(zb_ - za) / 2), _c(y0), _c(y1)])

    def floor(x0: float, x1: float, za: float, zb_: float, y: float, y1: Optional[float] = None) -> None:
        lo, hi = min(za, zb_), max(za, zb_)
        s.append([_c((x0 + x1) / 2), _c((lo + hi) / 2), _c(abs(x1 - x0) / 2), _c((hi - lo) / 2), _c(y), _c(y if y1 is None else y1)])

    # down from the street: walls up to the pavement, a ceiling in steps where there is earth above
    floor(-W_ST, W_ST, UP, z1, V, 0.0)
    for k in (-1, 1):
        box(k * W_ST, k * (W_ST + 0.3), UP + 0.25, z1, V - 1, -0.02)
    z = -3.35
    while z > z1:
        e = max(z1, z - 1.2)
        y = (z - UP) * SLOPE + LOW
        if y < -0.3:
            box(-W_ST, W_ST, z, e, y, max(y + 0.1, min(y + 2.0, -0.05)))
        z = e

    box(-2.1, 2.1, -3.5, -3.2, -0.12, 3.1)       # back wall of the pavilion, above the heads of those on the stairs
    cols: list[list] = []
    halls = [(0.0, True)] + ([(ASIDE, False)] if twin else [])
    for hx, street in halls:
        cols.append([])
        za = z1 if street else gate - 0.4        # the second vestibule is only the paid part
        floor(hx - W_ROOM, hx + W_ROOM, za, z2, V)
        box(hx - W_ROOM - 0.3, hx + W_ROOM + 0.3, za + 0.3, z2 - 0.3, V + LOW, V + LOW + 1.7)
        for k in (-1, 1):
            if street:
                box(hx + k * W_ST, hx + k * (W_ROOM + 0.3), za, za + 0.3, V - 0.5, V + LOW)
            box(hx + k * W_ST, hx + k * (W_ROOM + 0.3), z2, z2 - 0.3, V - 0.5, V + LOW)
            hole = twin and (k > 0) == street     # door of the passage
            if hole:
                box(hx + k * W_ROOM, hx + k * (W_ROOM + 0.3), za, gate - 1.4, V - 0.5, V + LOW)
                box(hx + k * W_ROOM, hx + k * (W_ROOM + 0.3), gate - 4.2, z2, V - 0.5, V + LOW)
            else:
                box(hx + k * W_ROOM, hx + k * (W_ROOM + 0.3), za, z2, V - 0.5, V + LOW)
        if not street:
            box(hx - W_ROOM - 0.3, hx + W_ROOM + 0.3, za, za + 0.3, V - 0.5, V + LOW)
        # second stairs, the shaft above them, a parapet beside them in the hall
        floor(hx - W_ST, hx + W_ST, z2, z3, P, V)
        for k in (-1, 1):
            box(hx + k * W_ST, hx + k * (W_ST + 0.2), z2, zh, P - 0.5, V + LOW)
            z = zh
            while z > z3 + 0.01:
                e = max(z3, z - 1.0)
                box(hx + k * W_ST, hx + k * (W_ST + 0.15), z, e, P - 0.2, V + (z - z2) * SLOPE + 1.0)
                z = e
            box(hx + k * W_ST, hx + k * (HALF_P + 0.3), zh, zh + 0.3, P - 0.5, P + HALL_H)
            box(hx + k * (HALF_P - 0.25), hx + k * (HALF_P - 0.15), zh, zb, P - 0.3, P + 1.25)      # nobody gets down to the rails
            box(hx + k * WALL, hx + k * (WALL + 0.4), zh + 1, zb - 1, P - 1.5, P + HALL_H)
        box(hx - W_ST, hx + W_ST, z2, zh, V + LOW, V + LOW + 1.5)
        box(hx - HALF_P, hx + HALF_P, zb, zb - 0.3, P - 0.5, P + HALL_H)
        box(hx - WALL - 0.4, hx + WALL + 0.4, zh + 0.3, zb - 0.3, P + HALL_H, P + HALL_H + 1.8)
        floor(hx - HALF_P, hx + HALF_P, zh, zb, P)
        if columns[len(cols) - 1]:
            for i in range(7):
                for k in (-1, 1):
                    zc = zh - 7.0 - 6.0 * i
                    box(hx + k * 2.25, hx + k * 2.95, zc - 0.4, zc + 0.4, P, P + HALL_H)
                    cols[-1].append([_c(k * 2.6), _c(zc)])
    box(-W_ROOM, W_ROOM, gate - 0.16, gate + 0.16, V - 0.1, V + 1.1)        # turnstiles
    if twin:
        a, c, x0, x1 = gate - 1.4, gate - 4.2, W_ROOM, ASIDE - W_ROOM
        floor(x0 - 0.1, x1 + 0.1, a, c, V)
        box(x0, x1, a, a + 0.3, V - 0.5, V + LOW)
        box(x0, x1, c, c - 0.3, V - 0.5, V + LOW)
        box(x0, x1, a, c, V + LOW - 0.2, V + LOW + 1.5)
    r = {"V": V, "P": P, "z1": z1, "z2": z2, "z3": z3, "zh": zh, "zb": zb, "gate": gate, "up": UP, "twin": twin}
    return {"b": b, "s": s, "cols": cols, **{k: _c(v) if isinstance(v, float) else v for k, v in r.items()}}


class Hall:
    """One platform."""

    def __init__(self, st: "Station", name: str, line: int, hx: float) -> None:
        self.st, self.name, self.line, self.hx = st, name, line, hx
        self.y = st.y + st.plan["P"]
        self.zm = (st.plan["zh"] + st.plan["zb"]) / 2
        self.id = f"metro:{line}:{name}"
        self.x, _, self.z = st.world(hx, 0.0, self.zm)

    def spot(self, k: float = 0.0) -> tuple[float, float, float]:
        """A place on the platform, k metres from its middle."""
        return self.st.world(self.hx + 0.9, self.st.plan["P"], self.zm + k)


class Station:
    def __init__(self, prop: dict, twin: bool, extra: float) -> None:
        self.name = (prop.get("params") or {}).get("text") or prop["id"]
        self.ref = prop["id"]
        self.x, self.y, self.z, self.rot = prop["x"], float(prop.get("y") or 0.0), prop["z"], float(prop.get("rotY") or 0.0)
        self.c, self.s = math.cos(self.rot), math.sin(self.rot)
        self.deep = DEEP + extra
        self.twin = twin
        names = [b for _, L in LINES for a, b in L if a == self.name]
        self.columns = tuple(n not in NO_COLUMNS for n in names) or (True,)
        self.plan = plan(self.deep, twin, self.columns)
        self.halls: list[Hall] = []
        self.r2 = (90.0) ** 2

    def world(self, x: float, y: float, z: float) -> tuple[float, float, float]:
        return self.x + x * self.c + z * self.s, self.y + y, self.z - x * self.s + z * self.c

    def local(self, x: float, z: float) -> tuple[float, float]:
        dx, dz = x - self.x, z - self.z
        return dx * self.c - dz * self.s, dx * self.s + dz * self.c

    def part(self) -> dict:
        """For physics.add_area, in the world."""
        p = self.plan
        hole = self.world(0.0, 0.0, (UP - 3.35) / 2)
        cols = []
        for x, z, hw, hd, y0, y1 in p["b"]:
            X, _, Z = self.world(x, 0.0, z)
            cols.append({"t": "b", "x": X, "z": Z, "hw": hw, "hd": hd, "rotY": self.rot, "y0": y0 + self.y, "y1": y1 + self.y, "surf": "stone"})
        sup = []
        for x, z, hw, hd, y0, y1 in p["s"]:
            X, _, Z = self.world(x, 0.0, z)
            q = {"x": X, "z": Z, "hw": hw, "hd": hd, "rotY": self.rot, "y": y0 + self.y, "surf": "stone"}
            sup.append({**q, "kind": "ramp", "y1": y1 + self.y} if y0 != y1 else {**q, "kind": "flat"})
        return {"id": f"metro:{self.ref}", "colliders": cols, "supports": sup, "forbid": [{"x": hole[0], "z": hole[2], "w": 2 * W_ST, "d": UP + 3.35, "rotY": self.rot}]}


def bezier(a: list, n: int = BEND) -> list[tuple[float, float, float]]:
    out = []
    for i in range(1, n + 1):
        t = i / n
        r = 1 - t
        w = (r * r * r, 3 * r * r * t, 3 * r * t * t, t * t * t)
        out.append(tuple(sum(w[k] * a[k][j] for k in range(4)) for j in range(3)))
    return out


class Way:
    """One direction of a line; for transport.Car it looks like a tram line."""

    def __init__(self, number: int, name: str, dir_: int, halls: list[Hall], signs: list[int], phase: float) -> None:
        self.id, self.number, self.name, self.color, self.way = f"metro{number}", number, name, COLORS[number], dir_
        self.halls = halls
        self.sign = signs                                   # +1 = the train runs towards +z of the station
        pts: list[list[float]] = []                         # every three more points make a curve; straight pieces are curves too
        ends = []
        for h, g in zip(halls, signs):
            st, tx, y = h.st, h.hx - TRACK * g, st_y(h)
            a, c = st.world(tx, 0.0, h.zm - g * STRAIGHT), st.world(tx, 0.0, h.zm + g * STRAIGHT)
            ends.append(([a[0], y, a[2]], [c[0], y, c[2]], (st.s * g, st.c * g)))
        u = ends[0][2]
        a = ends[0][0]
        pts.append([a[0] - u[0] * SIDING, a[1], a[2] - u[1] * SIDING])
        for i, (a, c, u) in enumerate(ends):
            if i == 0:
                pts += _straight(pts[-1], a)
            pts += _straight(a, c)
            if i + 1 < len(ends):
                n, v = ends[i + 1][0], ends[i + 1][2]
                h = 0.4 * math.hypot(n[0] - c[0], n[2] - c[2])
                pts += [[c[0] + u[0] * h, c[1], c[2] + u[1] * h], [n[0] - v[0] * h, n[1], n[2] - v[1] * h], n]
            else:
                pts += _straight(c, [c[0] + u[0] * SIDING, c[1], c[2] + u[1] * SIDING])
        self.pts = [[_c(v, 1) for v in p] for p in pts]
        L = [tuple(self.pts[0])]
        for i in range(0, len(self.pts) - 1, 3):
            L += bezier(self.pts[i:i + 4])
        self.line = L
        self.sum = [0.0]
        for p, q in zip(L, L[1:]):
            self.sum.append(self.sum[-1] + math.dist(p, q))
        self.len = self.sum[-1]
        # stations along the way: halls are straight, so their middles are known exactly
        k = BEND                                            # curves: siding, hall, tunnel, hall, tunnel, …, hall, siding
        at = [(self.sum[k * (1 + 2 * i)] + self.sum[k * (2 + 2 * i)]) / 2 for i in range(len(halls))]
        self.stops = [{"id": h.id, "name": h.name, "s": s, "x": h.x, "z": h.z} for h, s in zip(halls, at)]
        half = (CARS - 1) / 2 * PITCH + 7.5
        self.runs: list[tuple[float, float, float]] = []    # (start, from, to)
        self.calls: list[Call] = []
        t, s = 0.0, half
        for i, q in enumerate(at):
            self.runs.append((t, s, q))
            t += leg_time(q - s)
            self.calls.append(Call(round(t, 3), round(t + DWELL, 3), i, 0, -1, q))
            t, s = round(t + DWELL, 3), q
        self.runs.append((t, s, self.len - half))
        self.end = t + leg_time(self.len - half - s)
        self.count = math.ceil(self.end / HEADWAY)
        self.period = self.count * HEADWAY
        self.phase = phase
        self._i = 0

    def s_at(self, tau: float) -> float:
        t = tau % self.period
        for t0, a, b in reversed(self.runs):
            if t >= t0:
                return a + leg_at(b - a, t - t0)
        return self.runs[0][1]

    def call_at(self, tau: float) -> tuple[Call, bool]:
        """The stop where a train stands or that comes next (the last one when there is none)."""
        t = tau % self.period
        for c in self.calls:
            if t < c.dep:
                return c, t >= c.arr
        return self.calls[-1], False

    def point(self, s: float) -> tuple[float, float, float]:
        S, L = self.sum, self.line
        s = max(0.0, min(self.len - 1e-6, s))
        lo, hi = 0, len(S) - 1
        while hi - lo > 1:
            m = (lo + hi) // 2
            lo, hi = (m, hi) if S[m] <= s else (lo, m)
        a, b = L[lo], L[hi]
        k = (s - S[lo]) / (S[hi] - S[lo])
        return a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k

    def joints(self, dir_: int, s: float) -> list[tuple[float, float, float]]:
        from .tramline import JOINTS
        return [self.point(s + j) for j in JOINTS]


def st_y(h: Hall) -> float:
    return h.y - RAIL


def _straight(a: Any, b: Any) -> list[list[float]]:
    return [[a[j] + (b[j] - a[j]) / 3 for j in range(3)], [a[j] + (b[j] - a[j]) * 2 / 3 for j in range(3)], list(b)]


def leg_time(d: float) -> float:
    return d / VMAX + VMAX / ACC if d >= VMAX * VMAX / ACC else 2 * math.sqrt(d / ACC)


def leg_at(d: float, t: float) -> float:
    """Metres after t seconds of a way of d metres from standstill to standstill."""
    v = min(VMAX, math.sqrt(d * ACC))
    T, up = d / v + v / ACC, v / ACC
    if t >= T:
        return d
    if t < up:
        return ACC * t * t / 2
    if t > T - up:
        return d - ACC * (T - t) ** 2 / 2
    return v * (t - up / 2)


def turns(halls: list[Hall]) -> list[int]:
    """Which way the trains run through each hall so that the tunnels bend least (O(N) DP)."""
    if not halls:
        return []
    if len(halls) == 1:
        return [1]
    # Each station's sign only couples with its immediate neighbor in the sum
    dp: list[dict[int, tuple[float, int]]] = [{1: (0.0, 1), -1: (0.0, -1)}]
    for i in range(1, len(halls)):
        a, b = halls[i - 1], halls[i]
        dx, dz = b.x - a.x, b.z - a.z
        l = math.hypot(dx, dz) or 1e-6
        cur: dict[int, tuple[float, int]] = {}
        for q in (1, -1):
            best_cost, best_prev = float("inf"), 1
            bq = math.acos(max(-1.0, min(1.0, (b.st.s * dx + b.st.c * dz) * q / l))) ** 2
            for p in (1, -1):
                ap = math.acos(max(-1.0, min(1.0, (a.st.s * dx + a.st.c * dz) * p / l))) ** 2
                cost = dp[i - 1][p][0] + ap + bq
                if cost < best_cost:
                    best_cost, best_prev = cost, p
            cur[q] = (best_cost, best_prev)
        dp.append(cur)
    last = 1 if dp[-1][1][0] <= dp[-1][-1][0] else -1
    res = [last]
    for i in range(len(halls) - 1, 0, -1):
        last = dp[i][last][1]
        res.append(last)
    res.reverse()
    return res


class Passers:
    """Residents in the metro, only near players: first people whose way across the town goes past two stations of a line (townsfolk.py),
    then, by day, some who are free and at home just now and go for a visit."""
    WAIT, ABOARD, NEAR, SAVES = 6, 2, 450.0, 250.0

    def __init__(self, m: "Metro") -> None:
        self.m, self.sim = m, m.sim
        self.to: dict[str, Hall] = {}                       # rider -> where he gets off
        self.seen: dict[int, float] = {}                    # hall -> when a player was there last
        self.met: dict[tuple, float] = {}                   # train at a hall: people aboard have been looked for
        self.done: list[tuple] = []                         # have gone up the stairs
        self._rng = random.Random(7)

    def _pick(self, way: Way, lo: int, hi: int, n: int) -> list[tuple[Any, Hall]]:
        """People who get on at a stop lo … hi of the way and ride beyond hi."""
        folk, out = self.sim.folk, []
        L = folk._list
        if not L or len(folk.active) > 130:
            return out
        k = self._rng.randrange(len(L))
        for i in range(len(L)):
            m = L[(k + i) % len(L)]
            if m.body is not None or m.dep is None or m.i + 1 >= len(m.stays) or m.age < 12:
                continue
            a, b = m.stays[m.i].p, m.stays[m.i + 1].p
            walk = math.hypot(a[0] - b[0], a[2] - b[2])
            if walk < self.SAVES:
                continue
            A = min(way.halls[:-1], key=lambda h: (h.x - a[0]) ** 2 + (h.z - a[2]) ** 2)
            B = min(way.halls, key=lambda h: (h.x - b[0]) ** 2 + (h.z - b[2]) ** 2)
            i0, i1 = way.halls.index(A), way.halls.index(B)
            if not lo <= i0 <= hi < i1:
                continue
            da, db = math.hypot(A.x - a[0], A.z - a[2]), math.hypot(B.x - b[0], B.z - b[2])
            if da < self.NEAR and db < self.NEAR and da + db + self.SAVES < walk:
                out.append((m, B))
                if len(out) >= n:
                    return out
        if 7.5 < self.sim.clock.abs_hours % 24 < 22.5:
            for i in range(0, len(L), 7):
                if len(out) >= n:
                    break
                m = L[(k + i) % len(L)]
                if m.body is None and m.dep is None and m.age >= 14 and m.stays and m.stays[m.i].act == "home" and m.eid not in self.to and all(m is not q for q, _ in out):
                    out.append((m, way.halls[self._rng.randrange(hi + 1, len(way.halls))]))
        return out

    def _body(self, m: Any, at: tuple) -> Any:
        folk = self.sim.folk
        near = folk._near(at[0], at[2], 110.0)
        if near is None:
            return None
        folk._enter(m, (*at, 0.0), near)
        n = m.body
        if n is not None:
            n.x, n.y, n.z = at
            if m.dep is None:
                n.task = {"metro": True}                    # not at home while he is here
        return n

    def tick(self, now: float) -> None:
        folk = getattr(self.sim, "folk", None)
        if folk is None or not getattr(folk, "_list", None):
            return
        for n, st in self.done:
            if n.person.body is n:
                n.task = None
                n.x, n.y, n.z = st.world(0.0, 0.0, 4.5)
                folk._leave(n)
        self.done.clear()
        here = set()
        for b in self.sim._pl:
            h = self.m.hall_of(b.x, b.y, b.z) if getattr(b, "tramcar", None) is None else None
            if h is not None:
                here.add(self.m.halls.index(h))
        for i in here:
            h = self.m.halls[i]
            if now - self.seen.get(i, -99.0) > 40.0:        # somebody comes in: a few people are there already
                for w in self.m.ways:
                    if h in w.halls[:-1]:
                        k = w.halls.index(h)
                        for m, B in self._pick(w, k, k, self._rng.randint(1, self.WAIT // 2)):
                            self._wait(h, w, m, B)
            self.seen[i] = now
            for c in self.m.cars:
                if h in c.line.halls and c.nth == 0:
                    t, k = (now + c.phase) % c.line.period, c.line.halls.index(h)
                    left = c.line.calls[k].arr - t
                    if 1.0 < left < 9.0 and k > 0 and self.met.get((c.no, i), -99.0) < now - 30.0:
                        self.met[c.no, i] = now
                        for q in self.m.cars[c.no - NO:c.no - NO + CARS]:
                            if not q.riders:
                                q.sync(now)
                                for m, B in self._pick(c.line, 0, k - 1, self.ABOARD):
                                    n = self._body(m, q.world(0.0, 0.0)[:3])
                                    if n is not None:
                                        n.act = self._ride(n)
                                        self._in(n, q, B)
        for c in self.m.cars:                               # who is there gets off
            if c.riders and c.open_side():
                h = self.m.hall_for(c)
                for w in [w for w in c.riders if self.to.get(w) is h]:
                    r = c.riders[w]
                    if self.m.t._step_out(r, None, "stop"):
                        self.to.pop(w, None)
                        r.body._drop()
                        r.body.act = self._out(r.body, h)
                        break

    def _in(self, n: Any, c: Any, B: Hall) -> bool:
        r = self.m.t.take_in(n, c)
        if r is None:
            return False
        n.stop()
        n.speed = 0.0
        self.to[r.who] = B
        return True

    # -- acts, in the frame of the platform: between the columns and the edge the way along is free
    def _wait(self, h: Hall, w: Way, m: Any, B: Hall) -> None:
        g = w.sign[w.halls.index(h)]
        p = h.st.plan
        z = self._rng.uniform(p["zb"] + 4, p["z3"] - 6)
        at = h.st.world(h.hx - g * 3.4, p["P"], z)
        if any(abs(o.x - at[0]) < 0.8 and abs(o.z - at[2]) < 0.8 for o in self.sim.bodies_near(at[0], at[2])):
            return
        n = self._body(m, at)
        if n is not None:
            n.rot = math.remainder(h.st.rot - g * math.pi / 2 + self._rng.uniform(-0.5, 0.5), 2 * math.pi)
            n.act = self._stand(n, h, w, B, -g)

    def _go(self, n: Any, h: Hall, x: float, z: float, v: float = 1.35) -> Iterator[None]:
        while True:
            X, _, Z = h.st.world(x, 0.0, z)
            dx, dz = X - n.x, Z - n.z
            d = math.hypot(dx, dz)
            k = v * n.dt
            if d <= max(k, 0.05):
                n.x, n.z, n.speed, n.anim = X, Z, 0.0, "idle"
                return
            n.rot, n.speed, n.anim = math.atan2(dx, dz), v, "walk"
            n.x, n.z = n.x + dx / d * k, n.z + dz / d * k
            g = self.sim.physics.ground(n.x, n.z, n.y + 0.3)
            n.y = n.y if g is None else g
            yield

    def _stand(self, n: Any, h: Hall, w: Way, B: Hall, s: int) -> Iterator[None]:
        n.act_name, n.label, n.kind_out, n.prop, n.anim = "ride", "Ждёт поезд", "go", None, "idle"
        k = w.halls.index(h)
        while True:
            yield
            now = self.m.clock()
            j = next((j for j in range(w.count) if w.calls[k].arr + 1.0 < (now + w.phase + j * HEADWAY) % w.period < w.calls[k].dep - 5.0), None)
            if j is None:
                continue
            cars = [c for c in self.m.cars if c.line is w and c.phase == w.phase + j * HEADWAY]
            best = None
            for c in cars:
                c.sync(now)
                for d in self.m.t.DOORS:
                    x, _, z, _ = c.world(1.95, d)
                    l = math.hypot(x - n.x, z - n.z)
                    if best is None or l < best[0]:
                        best = (l, c, h.st.local(x, z))
            yield from self._go(n, h, *best[2], 1.7)
            c = best[1]
            c.sync(self.m.clock())
            if c.open_side() and self.m.hall_for(c) is h and self._in(n, c, B):
                yield from self._ride(n)
                return

    def _ride(self, n: Any) -> Iterator[None]:
        n.act_name, n.label, n.kind_out, n.prop = "ride", "Едет в метро", "go", None
        while getattr(n, "tramcar", None) is not None:
            yield

    def _out(self, n: Any, h: Hall) -> Iterator[None]:
        """Up the stairs; out of sight he goes on in the street by his timetable."""
        n.act_name, n.label, n.kind_out = "ride", "Выходит из метро", "go"
        p = h.st.plan
        x, z = h.st.local(n.x, n.z)
        side = math.copysign(3.4, x - h.hx)
        yield from self._go(n, h, h.hx + side, z)
        yield from self._go(n, h, h.hx + side, p["z3"] - 1.3)
        yield from self._go(n, h, h.hx + math.copysign(0.9, side), p["z3"] - 1.0)
        yield from self._go(n, h, h.hx + math.copysign(0.9, side), p["z2"] + 1.5)
        self.done.append((n, h.st))
        while True:
            yield


class Metro:
    def __init__(self, t: Any) -> None:
        self.t, self.sim, self.bus = t, t.sim, t.bus
        self.clock = time.monotonic
        self.stations: list[Station] = []
        self.halls: list[Hall] = []
        self.ways: list[Way] = []
        self.cars: list[Any] = []
        self.busy: dict[str, float] = {}                    # who has just gone through a turnstile, until when
        self._n = 0
        self._net: Optional[dict] = None
        self.folk = Passers(self)
        ph, props = self.sim.physics, [p for p in self.sim.world.get("props") or () if p.get("kind") == "metro_entrance"]
        if ph is None or not props or not getattr(ph, "relief", None):
            return
        by = {(p.get("params") or {}).get("text"): p for p in props}
        # Synthesize the remaining 15 Kharkiv Metro entrances so all 30 halls have full underground stations & trains
        for eid, ename, ex, ez, erot in EXTRA_ENTRANCES:
            if ename not in by:
                by[ename] = {"id": eid, "kind": "metro_entrance", "x": ex, "y": round(float(ph.height(ex, ez)), 3), "z": ez, "rotY": erot, "params": {"text": ename}}
        uses: dict[str, int] = {}
        lines = [(n, [(a, b) for a, b in L if a in by]) for n, L in LINES]
        lines = [(n, L) for n, L in lines if len(L) > 1]
        for _, L in lines:
            for a, _b in L:
                uses[a] = uses.get(a, 0) + 1
        st = {}
        for name, n in uses.items():
            s = st[name] = Station(by[name], n > 1, self._extra(by[name], n > 1))
            self.stations.append(s)
            self._open(s)
        names = {q["n"]: q["name"] for w in self.sim.world.get("transit") or () if w.get("kind") == "metro" for q in w.get("lines") or ()}
        for n, L in lines:
            H = []
            for a, b in L:
                h = Hall(st[a], b, n, ASIDE if st[a].halls else 0.0)
                st[a].halls.append(h)
                self.halls.append(h)
                H.append(h)
            g = turns(H)
            self.ways.append(Way(n, names.get(n, ""), 0, H, g, n * 23.0))
            self.ways.append(Way(n, names.get(n, ""), 1, H[::-1], [-q for q in reversed(g)], n * 23.0 + HEADWAY * 0.3))
        from .transport import Car
        wagon = type("Wagon", (Car,), {"metro": True, "sync": _sync, "active": property(lambda c: c.tau % c.line.period < c.line.end)})
        for w in self.ways:
            for j in range(w.count):
                for i in range(CARS):
                    c = wagon(NO + len(self.cars), w, 0.0)
                    c.phase = w.phase + j * HEADWAY
                    c.off = ((CARS - 1) / 2 - i) * PITCH
                    c.nth = i
                    self.cars.append(c)

    # -- the station in the world
    def _extra(self, prop: dict, twin: bool) -> float:
        """Metres to go deeper because the land falls behind the entrance (2 m buckets to deduplicate plan templates)."""
        s, ph = Station(prop, twin, 0.0), self.sim.physics
        low = min(ph.height(*s.world(x, 0.0, z)[::2]) for z in range(-8, -72, -4) for x in range(-8, 33 if twin else 9, 4))
        return math.ceil(max(0.0, s.y - low - 0.5) / 2.0) * 2.0

    def _open(self, s: Station) -> None:
        """The solid block inside of the pavilion makes room for the stairs."""
        ph = self.sim.physics
        for c in self.sim.world.get("colliders") or ():
            if c.get("tag") == "metro_entrance" and c.get("t") != "c" and c["hw"] > 1.0 and math.hypot(c["x"] - s.x, c["z"] - s.z) < 2.5:
                q = next((q for q in ph.cells.get(_key(c["x"], c["z"]), ()) if q[2] > 1.0 and abs(q[0] - c["x"]) < 0.01 and abs(q[1] - c["z"]) < 0.01), None)
                if q is not None:
                    for k in _around(c["x"], c["z"], 5):
                        L = ph.cells.get(k)
                        if L and q in L:
                            L = tuple(o for o in L if o is not q)
                            if L:
                                ph.cells[k] = L
                            else:
                                del ph.cells[k]
        ph.add_area(s.part())

    def at(self, x: float, y: float, z: float) -> Optional[Station]:
        """The station under whose pavement the point lies."""
        for s in self.stations:
            if (x - s.x) ** 2 + (z - s.z) ** 2 < s.r2 and y < s.y - 1.2:
                lx, lz = s.local(x, z)
                if lz < UP and abs(lx - (ASIDE / 2 if s.twin else 0.0)) < (ASIDE / 2 if s.twin else 0.0) + WALL + 0.5 and lz > s.plan["zb"] - 1:
                    return s
        return None

    def below(self, x: float, y: float, z: float) -> bool:
        return self.at(x, y, z) is not None

    def hall_of(self, x: float, y: float, z: float) -> Optional[Hall]:
        s = self.at(x, y, z)
        if s is None or abs(y - s.y - s.plan["P"]) > 1.5:
            return None
        lx, lz = s.local(x, z)
        return next((h for h in s.halls if abs(lx - h.hx) < HALF_P + 0.1 and lz < s.plan["zh"]), None)

    def refuge(self, hall: Hall) -> tuple[float, float, float]:
        """A free place on the platform."""
        ph = self.sim.physics
        for k in (0.0, 1.5, -1.5, 3.0, -3.0, 5.0, -5.0, 8.0, -8.0):
            x, y, z = hall.spot(k)
            if ph.can_stand(x, z, y) and not any(abs(o.x - x) < 0.5 and abs(o.z - z) < 0.5 and abs(o.y - y) < 2 for o in self.sim.bodies_near(x, z)):
                break
        return x, y, z

    # -- trains
    def car(self, no: int) -> Any:
        i = no - NO
        if not 0 <= i < len(self.cars):
            return None
        c = self.cars[i]
        c.sync(self.clock())
        return c

    def hall_for(self, c: Any) -> Hall:
        """Where a car stands or goes."""
        return c.line.halls[c.call[0].stop]

    def tick(self) -> None:
        """Before transport.py carries the riders."""
        self._n += 1
        now = None
        for c in self.cars:
            if not c.riders:
                continue
            now = now or self.clock()
            c.sync(now)
            call = c.call[0]
            t = c.tau % c.line.period
            if call.stop == len(c.line.stops) - 1 and t > call.dep - 2.3:       # the last station: nobody rides into the siding
                for r in list(c.riders.values()):
                    self.t._step_out(r, None, "end")
        if self._n % 5 == 0 and self.cars:
            self.folk.tick(self.clock())
        if self._n % 10 == 0:
            self._rescue()

    def _rescue(self) -> None:
        """Nobody stays in a tunnel: after a restart of the server the body lies where the train was."""
        ph = self.sim.physics
        for b in list(self.sim._pl):
            if getattr(b, "tramcar", None) is not None or not self.stations or getattr(b, "slot", None):
                continue
            if b.y > ph.height(b.x, b.z) - 2.5 or ph.ground(b.x, b.z, b.y) is not None:
                continue
            h = min(self.halls, key=lambda q: (q.x - b.x) ** 2 + (q.z - b.z) ** 2)
            b.x, b.y, b.z = self.refuge(h)
            b.location = (None, 0, None)
            self.bus.push(("player", b.pid), {"type": "transport", "cmd": "off", "pos": [round(v, 3) for v in (b.x, b.y, b.z)], "rot": round(b.rot, 3), "why": "rescue"})

    # -- turnstile
    def handle(self, pid: Any, d: dict) -> None:
        if d.get("do") == "down":                           # he walks himself, this only says where the vestibule is
            b = player_body(self.sim, pid)
            s = b and min(self.stations, key=lambda q: (q.x - b.x) ** 2 + (q.z - b.z) ** 2, default=None)
            if s and math.hypot(s.x - b.x, s.z - b.z) < 18:
                self.bus.push(("player", b.pid), {"type": "transport", "cmd": "metro", "what": "down", "pos": [round(v, 2) for v in s.world(0.0, s.plan["V"], s.plan["gate"] + 1.1)]})
        elif d.get("do") == "gate":
            self.t._answer(pid, self.gate(pid))

    def gate(self, pid: Any) -> str:
        w, b = norm(pid), player_body(self.sim, pid)
        now = time.monotonic()
        if b is None or w in self.t.rides or self.busy.get(w, 0.0) > now:
            return ""
        s = self.at(b.x, b.y, b.z)
        if s is None or abs(b.y - s.y - s.plan["V"]) > 0.6:
            return "Подойдите к турникету"
        g = s.plan["gate"]
        lx, lz = s.local(b.x, b.z)
        if abs(lx) > W_ROOM or abs(lz - g) > 2.0:
            return "Подойдите к турникету"
        inside = lz < g
        paid = 0
        if not inside:
            r = self._pay(w)
            if not r:
                return str(r["error"])
            paid = r.get("price", 0)
        if len(self.busy) > 200:
            self.busy = {k: v for k, v in self.busy.items() if v > now}
        self.busy[w] = now + 1.5
        lane = max(-2.8, min(2.8, round(lx / 1.4) * 1.4))
        x, y, z = s.world(lane, s.plan["V"], g + (0.75 if inside else -0.75))
        b.x, b.y, b.z, b.speed = x, y, z, 0.0
        b.rot = math.remainder(s.rot + (0.0 if inside else math.pi), 2 * math.pi)
        self.bus.push(("player", pid), {"type": "transport", "cmd": "metro", "what": "gate", "pos": [round(v, 3) for v in (x, y, z)], "rot": round(b.rot, 3), "paid": paid, "in": not inside})
        if not inside:
            self.bus.emit("metro_entered", who=w, station=s.name)
        return ""

    def _pay(self, w: str) -> Result:
        eco, n = self.sim.economy, price_of(SERVICE)

        def go() -> Result:
            if not eco.transfer(w, "treasury", n, "проезд в метро"):
                return fail(f"Проезд стоит {money_text(n, 'a')}, у вас не хватает")
            return ok(price=n)
        return eco.run(f"metro:{w}:{int(time.time() * 1000)}", "service", w, go)

    # -- for the browsers
    def net(self) -> Optional[dict]:
        if not self.cars:
            return None
        if self._net is None:
            specs: list[dict] = []
            st_specs: list[int] = []
            for s in self.stations:
                spec = {"deep": _c(s.deep, 2), "twin": s.twin, "cols": [int(c) for c in s.columns]}
                if spec not in specs:
                    specs.append(spec)
                st_specs.append(specs.index(spec))
            self._net = {
                "fare": price_of(SERVICE), "plans": specs,
                "stations": [{"name": s.name, "ref": s.ref, "x": _c(s.x, 1), "y": _c(s.y, 1), "z": _c(s.z, 1), "rot": _c(s.rot, 4), "plan": st_specs[i], "halls": [self.halls.index(h) for h in s.halls]} for i, s in enumerate(self.stations)],
                "halls": [{"id": h.id, "name": h.name, "line": h.line, "hx": _c(h.hx, 1), "st": self.stations.index(h.st)} for h in self.halls],
                "ways": [{"id": w.id, "n": w.number, "name": w.name, "color": w.color, "dir": w.way, "pts": w.pts, "period": _c(w.period, 1), "end": _c(w.end, 1), "phase": _c(w.phase, 1), "count": w.count,
                          "runs": [[_c(v, 1) for v in r] for r in w.runs], "calls": [[_c(c.arr, 1), _c(c.dep, 1), c.stop] for c in w.calls], "halls": [self.halls.index(h) for h in w.halls], "sign": w.sign} for w in self.ways],
                "cars": CARS, "pitch": PITCH, "headway": HEADWAY, "bend": BEND, "v": VMAX, "a": ACC, "no": NO}
        return self._net


def _sync(self: Any, now: float) -> None:
    """Place at this moment."""
    self.tau = now + self.phase
    self.s = self.line.s_at(self.tau) + self.off
    self.place()


def _key(x: float, z: float) -> int:
    from world.physics import _KEY
    return math.floor(x) * _KEY + math.floor(z)


def _around(x: float, z: float, r: int) -> list[int]:
    return [_key(x + i, z + j) for i in range(-r, r + 1) for j in range(-r, r + 1)]
