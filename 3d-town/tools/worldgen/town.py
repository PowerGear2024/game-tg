"""Outdoor world of the town: streets, lots, water, vegetation, street furniture.

`generate(provider)` returns the whole world dict. All numbers are metres, +z is
south on the map, rotY as in three.js (forward = local +z).
"""
import json
import math
import os
import random

import numpy as np

SEED = 20261231
HERE = os.path.dirname(os.path.abspath(__file__))
CATALOG = json.load(open(os.path.join(HERE, '..', '..', 'shared', 'catalog.json'), encoding='utf8'))
PSIZE = CATALOG['props']
PI = math.pi
BODY = 0.25


# ------------------------------------------------------------------ geometry
def l2w(X, Z, r, lx, lz):
    c, s = math.cos(r), math.sin(r)
    return X + lx * c + lz * s, Z - lx * s + lz * c


def norm_a(a):
    a = math.fmod(a + PI, 2 * PI)
    return a + PI if a < 0 else a - PI


def rot_to(x0, z0, x1, z1):
    return math.atan2(x1 - x0, z1 - z0)


def dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def lerp(a, b, t):
    return a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t


def catmull(pts, closed=False, step=2.0):
    n = len(pts)
    out = []
    segs = n if closed else n - 1
    for i in range(segs):
        if closed:
            p0, p1, p2, p3 = pts[i - 1], pts[i], pts[(i + 1) % n], pts[(i + 2) % n]
        else:
            p0, p1, p2, p3 = pts[max(i - 1, 0)], pts[i], pts[i + 1], pts[min(i + 2, n - 1)]
        k = max(2, int(dist(p1, p2) / step))
        for j in range(k):
            t = j / k
            out.append(tuple(0.5 * (2 * p1[a] + (p2[a] - p0[a]) * t + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t * t
                                    + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * t ** 3) for a in (0, 1)))
    if not closed:
        out.append(tuple(pts[-1]))
    return out


def fillet(verts, closed=False, step=2.5):
    """verts: (x,z,radius). Rounds every vertex with an arc of that radius."""
    n = len(verts)
    out = []
    for i, (x, z, r) in enumerate(verts):
        if not closed and i in (0, n - 1):
            out.append((x, z))
            continue
        a, b = verts[i - 1], verts[(i + 1) % n]
        ua = (a[0] - x, a[1] - z)
        ub = (b[0] - x, b[1] - z)
        la, lb = math.hypot(*ua), math.hypot(*ub)
        ua = (ua[0] / la, ua[1] / la)
        ub = (ub[0] / lb, ub[1] / lb)
        cosv = max(-1, min(1, ua[0] * ub[0] + ua[1] * ub[1]))
        ang = math.acos(cosv)
        if PI - ang < 0.01:
            out.append((x, z))
            continue
        t = min(r / math.tan(ang / 2), la * 0.48, lb * 0.48)
        rr = t * math.tan(ang / 2)
        p0 = (x + ua[0] * t, z + ua[1] * t)
        p1 = (x + ub[0] * t, z + ub[1] * t)
        bis = (ua[0] + ub[0], ua[1] + ub[1])
        lb2 = math.hypot(*bis)
        cd = rr / math.sin(ang / 2)
        c = (x + bis[0] / lb2 * cd, z + bis[1] / lb2 * cd)
        a0 = math.atan2(p0[1] - c[1], p0[0] - c[0])
        a1 = math.atan2(p1[1] - c[1], p1[0] - c[0])
        da = norm_a(a1 - a0)
        k = max(2, int(abs(da) * rr / step))
        for j in range(k + 1):
            aa = a0 + da * j / k
            out.append((c[0] + math.cos(aa) * rr, c[1] + math.sin(aa) * rr))
    return out


class Line:
    """Polyline with arc-length access. right normal of (tx,tz) is (-tz,tx)."""

    def __init__(self, pts, closed=False):
        self.pts = [tuple(p) for p in pts]
        self.closed = closed
        q = self.pts + ([self.pts[0]] if closed else [])
        self.q = q
        self.s = [0.0]
        for a, b in zip(q, q[1:]):
            self.s.append(self.s[-1] + dist(a, b))
        self.len = self.s[-1]

    def _seg(self, s):
        if self.closed:
            s %= self.len
        s = max(0, min(self.len - 1e-6, s))
        lo, hi = 0, len(self.s) - 1
        while hi - lo > 1:
            m = (lo + hi) // 2
            if self.s[m] <= s:
                lo = m
            else:
                hi = m
        return lo, s

    def at(self, s):
        i, s = self._seg(s)
        t = (s - self.s[i]) / max(1e-9, self.s[i + 1] - self.s[i])
        return lerp(self.q[i], self.q[i + 1], t)

    def tan(self, s, w=1.5):
        if self.closed:
            a, b = self.at(s - w), self.at(s + w)
        else:
            a, b = self.at(max(0, s - w)), self.at(min(self.len, s + w))
        d = dist(a, b) or 1
        return (b[0] - a[0]) / d, (b[1] - a[1]) / d

    def off(self, s, d, w=1.5):
        x, z = self.at(s)
        tx, tz = self.tan(s, w)
        return x - tz * d, z + tx * d

    def near(self, x, z):
        best = (1e9, 0)
        for i, (a, b) in enumerate(zip(self.q, self.q[1:])):
            dx, dz = b[0] - a[0], b[1] - a[1]
            L2 = dx * dx + dz * dz or 1e-9
            t = max(0, min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2))
            d = math.hypot(a[0] + dx * t - x, a[1] + dz * t - z)
            if d < best[0]:
                best = (d, self.s[i] + math.sqrt(L2) * t)
        return best  # (distance, s)

    def offset(self, d, step=2.0, s0=None, s1=None):
        s0 = 0 if s0 is None else s0
        s1 = self.len if s1 is None else s1
        n = max(1, int(abs(s1 - s0) / step))
        return [self.off(s0 + (s1 - s0) * i / n, d(s0 + (s1 - s0) * i / n) if callable(d) else d) for i in range(n + 1)]


def area(poly):
    return 0.5 * sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(poly, poly[1:] + poly[:1]))


def ccw(poly):
    return poly if area(poly) > 0 else poly[::-1]


def in_poly(x, z, poly):
    c = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, zi = poly[i]
        xj, zj = poly[j]
        if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / (zj - zi) + xi:
            c = not c
        j = i
    return c


def rect_poly(x, z, hw, hd, r):
    return [l2w(x, z, r, a, b) for a, b in ((-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd))]


def blob(x, z, rx, rz, seed, k=11, amp=0.16, step=1.6):
    rnd = random.Random(seed)
    pts = []
    for i in range(k):
        a = 2 * PI * i / k
        q = 1 + rnd.uniform(-amp, amp)
        pts.append((x + math.cos(a) * rx * q, z + math.sin(a) * rz * q))
    return catmull(pts, True, step)


class Grid:
    RES = 0.25
    X0, Z0, X1, Z1 = -146.0, -122.0, 158.0, 134.0

    def __init__(self):
        self.nx = int((self.X1 - self.X0) / self.RES)
        self.nz = int((self.Z1 - self.Z0) / self.RES)
        self.L = {}

    def layer(self, name):
        if name not in self.L:
            self.L[name] = np.zeros((self.nz, self.nx), bool)
        return self.L[name]

    def _win(self, x0, z0, x1, z1):
        i0 = max(0, int((x0 - self.X0) / self.RES))
        i1 = min(self.nx, int((x1 - self.X0) / self.RES) + 2)
        j0 = max(0, int((z0 - self.Z0) / self.RES))
        j1 = min(self.nz, int((z1 - self.Z0) / self.RES) + 2)
        i1, j1 = max(i1, i0 + 1), max(j1, j0 + 1)
        X = self.X0 + (np.arange(i0, i1) + 0.5) * self.RES
        Z = (self.Z0 + (np.arange(j0, j1) + 0.5) * self.RES)[:, None]
        return (slice(j0, j1), slice(i0, i1)), X, Z

    def circle(self, x, z, r):
        sl, X, Z = self._win(x - r, z - r, x + r, z + r)
        return sl, (X - x) ** 2 + (Z - z) ** 2 <= r * r

    def obb(self, x, z, hw, hd, rot):
        R = math.hypot(hw, hd)
        sl, X, Z = self._win(x - R, z - R, x + R, z + R)
        c, s = math.cos(rot), math.sin(rot)
        dx, dz = X - x, Z - z
        return sl, (np.abs(dx * c - dz * s) <= hw) & (np.abs(dx * s + dz * c) <= hd)

    def poly(self, poly):
        xs, zs = [p[0] for p in poly], [p[1] for p in poly]
        sl, X, Z = self._win(min(xs), min(zs), max(xs), max(zs))
        m = np.zeros(np.broadcast(X, Z).shape, bool)
        j = len(poly) - 1
        for i in range(len(poly)):
            (xi, zi), (xj, zj) = poly[i], poly[j]
            if zi != zj:
                cross = ((zi > Z) != (zj > Z)) & (X < (xj - xi) * (Z - zi) / (zj - zi) + xi)
                m ^= cross
            j = i
        return sl, m

    def seg(self, a, b, r):
        sl, X, Z = self._win(min(a[0], b[0]) - r, min(a[1], b[1]) - r, max(a[0], b[0]) + r, max(a[1], b[1]) + r)
        dx, dz = b[0] - a[0], b[1] - a[1]
        L2 = dx * dx + dz * dz or 1e-9
        t = np.clip(((X - a[0]) * dx + (Z - a[1]) * dz) / L2, 0, 1)
        return sl, (a[0] + dx * t - X) ** 2 + (a[1] + dz * t - Z) ** 2 <= r * r

    def mark(self, name, cells, v=True):
        sl, m = cells
        self.layer(name)[sl][m] = v

    def line(self, name, pts, r, closed=False):
        q = list(pts) + ([pts[0]] if closed else [])
        for a, b in zip(q, q[1:]):
            self.mark(name, self.seg(a, b, r))

    def hit(self, cells, names):
        sl, m = cells
        for n in names:
            if n in self.L and self.L[n][sl][m].any():
                return n
        return None

    def at(self, name, x, z):
        i, j = int((x - self.X0) / self.RES), int((z - self.Z0) / self.RES)
        if not (0 <= i < self.nx and 0 <= j < self.nz):
            return False
        return bool(self.layer(name)[j, i])


def dilate(m, r, res):
    """Euclidean-ish dilation by r metres (numpy only)."""
    k = int(math.ceil(r / res))
    out = m.copy()
    for dj in range(-k, k + 1):
        for di in range(-k, k + 1):
            if (dj or di) and (dj * dj + di * di) * res * res <= r * r + 1e-9:
                a = np.zeros_like(m)
                a[max(dj, 0):m.shape[0] + min(dj, 0), max(di, 0):m.shape[1] + min(di, 0)] = \
                    m[max(-dj, 0):m.shape[0] + min(-dj, 0), max(-di, 0):m.shape[1] + min(-di, 0)]
                out |= a
    return out


# ------------------------------------------------------------------ prop behaviour
# colliders: ('b',lx,lz,hw,hd,y0,y1,surf) | ('c',lx,lz,r,y0,y1,surf)
def box(kind, surf, pad=0.0, h=None):
    s = PSIZE[kind]
    return [('b', 0, 0, s['w'] / 2 + pad, s['d'] / 2 + pad, 0, h or s['h'], surf)]


def cyl(r, h, surf):
    return [('c', 0, 0, r, 0, h, surf)]


def face(ax, az, tx=0.0, tz=0.0):
    return math.atan2(tx - ax, tz - az)


def I(kind, label, ax, az, slots, tags, rot=None):
    return dict(kind=kind, label=label, ax=ax, az=az, rot=face(ax, az) if rot is None else rot, slots=slots, tags=tags)


def bench_i(w, z=0.0, n=2, app=0.78):
    xs = [(-0.42 + 0.84 * i / (n - 1)) if n > 1 else 0 for i in range(n)]
    return [I('bench', 'Сесть', 0, app, [dict(x=x, y=0.45, z=z, r=0, pose='sit', ax=x, az=app) for x in xs], ['sit', 'rest', 'talk'], PI)]


def around(r_slot, r_app, angs, y=0.45, pose='sit', inward=True):
    out = []
    for a in angs:
        out.append(dict(x=math.sin(a) * r_slot, z=math.cos(a) * r_slot, y=y, r=a + (PI if inward else 0), pose=pose,
                        ax=math.sin(a) * r_app, az=math.cos(a) * r_app))
    return out


def stand(ax, az, y=0.0, tx=0.0, tz=0.0):
    return dict(x=ax, y=y, z=az, r=face(ax, az, tx, tz), pose='stand')


CAR_LABEL = 'Осмотреть машину'
SPEC = {
    'lamp_street': dict(c=cyl(0.17, 3.4, 'metal')),
    'lamp_park': dict(c=cyl(0.17, 2.6, 'metal')),
    'bench': dict(c=[('b', 0, -0.02, 0.85, 0.31, 0, 0.9, 'wood')], i=bench_i(1.7, 0.02)),
    'bench_stone': dict(c=box('bench_stone', 'stone'), i=bench_i(1.6, 0.0, app=0.72)),
    'bin': dict(c=cyl(0.24, 0.8, 'metal')),
    'signpost': dict(c=cyl(0.13, 2.2, 'wood')),
    'street_sign': dict(c=cyl(0.08, 2.4, 'metal')),
    'road_sign': dict(c=cyl(0.08, 2.4, 'metal')),
    'mailbox': dict(c=[('b', 0, 0, 0.17, 0.2, 0, 1.15, 'wood')]),
    'house_number': dict(c=[]),
    'bus_stop': dict(c=[('b', 0, -0.68, 1.7, 0.07, 0, 2.6, 'glass'), ('b', -1.65, -0.2, 0.05, 0.5, 0, 2.6, 'glass'),
                        ('b', 1.65, -0.2, 0.05, 0.5, 0, 2.6, 'glass'), ('b', 0, -0.4, 1.25, 0.2, 0, 0.47, 'wood')],
                     i=[I('busstop', 'Ждать автобус', 0, 0.28,
                          [dict(x=x, y=0.45, z=-0.38, r=0, pose='sit', ax=x, az=0.28) for x in (-0.8, 0, 0.8)], ['sit', 'bus', 'wait'], PI)]),
    'bicycle': dict(c=[('b', 0, 0, 0.2, 0.8, 0, 1.0, 'metal')]),
    'bike_rack': dict(c=box('bike_rack', 'metal')),
    'fountain_main': dict(c=cyl(3.2, 4.2, 'stone'),
                          i=[I('fountain', 'Присесть у фонтана', math.sin(a) * 3.85, math.cos(a) * 3.85,
                               [dict(x=math.sin(a + o) * 3.05, z=math.cos(a + o) * 3.05, y=0.5, r=a, pose='sit',
                                     ax=math.sin(a + o) * 3.8, az=math.cos(a + o) * 3.8) for o in (-0.14, 0.14)],
                               ['sit', 'rest', 'water', 'drink', 'coin']) for a in (0, PI / 2, PI, -PI / 2)]),
    'fountain_small': dict(c=cyl(1.1, 1.6, 'stone'), i=[I('fountain', 'Попить из фонтанчика', 0, 1.6, [stand(0, 1.6), stand(1.6, 0), stand(-1.6, 0)], ['drink', 'water'])]),
    'statue': dict(c=box('statue', 'stone'), i=[I('statue', 'Рассмотреть памятник', 0, 1.35, [stand(0, 1.35)], ['look', 'read'])]),
    'well': dict(c=cyl(0.85, 2.4, 'stone'), i=[I('well', 'Набрать воды', 0, 1.35, [stand(0, 1.35)], ['drink', 'water', 'wash'])]),
    'windmill': dict(c=cyl(2.4, 13, 'stone')),
    'gazebo': dict(c=[('c', math.sin(PI / 6 + k * PI / 3) * 2.3, math.cos(PI / 6 + k * PI / 3) * 2.3, 0.12, 0, 3.2, 'wood') for k in range(6)]
                   + [('b', math.sin(k * PI / 3) * 1.99, math.cos(k * PI / 3) * 1.99, 1.05, 0.06, 0, 1.1, 'wood', k * PI / 3) for k in (1, 2, 4, 5, 3)],
                   s=[('flat', 0, 0, 1.75, 2.0, 0.15)], params=dict(floor=0.15, open='front')),
    'bandstand': dict(c=[('c', math.sin(PI / 8 + k * PI / 4) * 2.75, math.cos(PI / 8 + k * PI / 4) * 2.75, 0.12, 0, 4, 'wood') for k in range(8)]
                      + [('b', math.sin(k * PI / 4) * 2.54, math.cos(k * PI / 4) * 2.54, 0.98, 0.06, 0, 1.3, 'wood', k * PI / 4) for k in (2, 3, 4, 5, 6)],
                      s=[('flat', 0, 0.0, 2.1, 2.7, 0.35)], params=dict(floor=0.35, open='front'),
                      i=[I('stage', 'Выступить на сцене', 0, 1.2, [dict(x=0, y=0.35, z=0, r=0, pose='stand'), dict(x=-1.1, y=0.35, z=-0.4, r=0, pose='stand'), dict(x=1.1, y=0.35, z=-0.4, r=0, pose='stand')],
                           ['music', 'play', 'fun'], PI)], iy=0.35),
    'swing_set': dict(c=[('b', -1.55, 0, 0.08, 0.75, 0, 2.3, 'wood'), ('b', 1.55, 0, 0.08, 0.75, 0, 2.3, 'wood')],
                      i=[I('swing', 'Качаться', sx, 0.95, [dict(x=sx, y=0.5, z=0, r=0, pose='sit')], ['play', 'swing', 'fun'], PI) for sx in (-0.7, 0.7)]),
    'slide': dict(c=box('slide', 'metal', -0.03), i=[I('slide', 'Скатиться с горки', 0, -2.1, [dict(x=0, y=1.5, z=-1.0, r=0, pose='sit')], ['play', 'slide', 'fun'], 0)]),
    'seesaw': dict(c=box('seesaw', 'wood', -0.03), i=[I('seesaw', 'Качели-балансир', 0, 0.75, [dict(x=-1.15, y=0.5, z=0, r=PI / 2, pose='sit', ax=-1.15, az=0.75), dict(x=1.15, y=0.5, z=0, r=-PI / 2, pose='sit', ax=1.15, az=0.75)], ['play', 'swing', 'fun'], PI)]),
    'sandbox': dict(c=[], s=[('flat', 0, 0, 1.3, 1.3, 0.12)], i=[I('sandbox', 'Играть в песочнице', 0, 1.7, [dict(x=x, y=0.15, z=z, r=face(x, z), pose='sit', ax=x * 2.85, az=z * 2.45 if z > 0 else -1.72) for x, z in ((0, 0.7), (-0.6, 0.0), (0.6, 0.0), (0, -0.7))], ['play', 'fun', 'kids'])]),
    'carousel': dict(c=cyl(1.2, 1.1, 'metal'), i=[I('carousel', 'Покататься на карусели', 0, 1.65, around(0.8, 1.65, [0, PI / 2, PI, -PI / 2], 0.5), ['play', 'swing', 'fun'])]),
    'climber': dict(c=box('climber', 'metal', -0.05), i=[I('climber', 'Полазить', 0, 1.65, [stand(0, 1.65), stand(1.65, 0), stand(-1.65, 0)], ['play', 'fun'])]),
    'spring_horse': dict(c=box('spring_horse', 'wood'), i=[I('swing', 'Покачаться на лошадке', 0.75, 0, [dict(x=0, y=0.5, z=0, r=0, pose='sit')], ['play', 'swing', 'kids'])]),
    'picnic_table': dict(c=box('picnic_table', 'wood'), i=[I('picnic', 'Сесть за стол', 0, 1.25,
                         [dict(x=x, y=0.45, z=z, r=0 if z < 0 else PI, pose='sit', ax=x, az=1.25 if z > 0 else -1.25) for x in (-0.42, 0.42) for z in (0.6, -0.6)], ['sit', 'eat', 'talk'])]),
    'chess_table_out': dict(c=box('chess_table_out', 'stone'), i=[I('chess', 'Сыграть в шахматы', 1.25, 0,
                            [dict(x=x, y=0.45, z=0, r=-PI / 2 if x > 0 else PI / 2, pose='sit', ax=1.25 if x > 0 else -1.25, az=0) for x in (0.6, -0.6)], ['sit', 'chess', 'play', 'talk'])]),
    'market_stall': dict(c=box('market_stall', 'wood'), i=[I('stall', 'Торговый прилавок', 0, 1.35, [stand(x, 1.35, 0, x, 0) for x in (0, -0.75, 0.75)], ['shop', 'buy', 'food'], PI)]),
    'kiosk': dict(c=box('kiosk', 'wood'), i=[I('kiosk', 'Киоск', 0, 1.5, [stand(0, 1.5), stand(0.8, 1.5, 0, 0.8, 0)], ['shop', 'buy'], PI)]),
    'cafe_table': dict(c=cyl(0.48, 0.75, 'wood')),
    'cafe_chair': dict(c=[('b', 0, 0, 0.21, 0.22, 0, 0.9, 'wood')]),
    'parasol': dict(c=cyl(0.09, 2.6, 'metal')),
    'flower_cart': dict(c=box('flower_cart', 'wood'), i=[I('flowers', 'Понюхать цветы', 0, 0.95, [stand(0, 0.95)], ['look', 'flowers'], PI)]),
    'hand_cart': dict(c=box('hand_cart', 'wood')),
    'barrel': dict(c=cyl(0.32, 0.9, 'wood')),
    'crate': dict(c=box('crate', 'wood')),
    'crate_stack': dict(c=box('crate_stack', 'wood')),
    'sacks': dict(c=box('sacks', 'fabric')),
    'planter': dict(c=cyl(0.45, 0.7, 'stone')),
    'flower_pot': dict(c=cyl(0.25, 0.7, 'stone')),
    'boat': dict(c=[]),
    'fishing_spot': dict(c=cyl(0.24, 1.4, 'wood'), i=[I('fish', 'Рыбачить', 0.62, 0, [dict(x=0.62, y=0, z=0, r=0, pose='stand')], ['fish', 'rest'], 0)]),
    'bucket': dict(c=cyl(0.17, 0.4, 'metal')),
    'hydrant': dict(c=cyl(0.17, 0.8, 'metal')),
    'post_box': dict(c=box('post_box', 'metal'), i=[I('mail', 'Почтовый ящик', 0, 0.7, [stand(0, 0.7)], ['mail'], PI)]),
    'notice_board_out': dict(c=[('b', 0, 0, 0.8, 0.12, 0, 2.0, 'wood')], i=[I('board', 'Доска объявлений', 0, 0.8, [stand(x, 0.8, 0, x, 0) for x in (0, -0.6, 0.6)], ['read', 'news'], PI)]),
    'phone_booth': dict(c=box('phone_booth', 'glass')),
    'clock_post': dict(c=cyl(0.22, 3.6, 'metal')),
    'scarecrow': dict(c=cyl(0.15, 1.8, 'wood')),
    'hay_stack': dict(c=cyl(1.05, 1.8, 'foliage')),
    'greenhouse': dict(c=box('greenhouse', 'glass')),
    'crop_row': dict(c=[], f='crop'),
    'tractor': dict(c=box('tractor', 'metal')),
    'chicken_coop': dict(c=box('chicken_coop', 'wood'), i=[I('coop', 'Собрать яйца', 0, 1.45, [stand(0, 1.45)], ['work', 'farm', 'eggs'], PI)]),
    'beehive': dict(c=box('beehive', 'wood')),
    'scaffold': dict(c=box('scaffold', 'metal'), i=[I('work', 'Работать на лесах', 0, 1.2, [stand(0, 1.2)], ['work', 'site', 'hammer', 'build'], PI)]),
    'house_frame': dict(c=box('house_frame', 'wood'), i=[I('work', 'Сколачивать каркас', x, 3.45, [stand(x, 3.45, 0, x, 0)], ['work', 'site', 'hammer', 'build'], PI) for x in (-1.6, 1.6)]),
    'crane': dict(c=box('crane', 'metal')),
    'brick_pile': dict(c=box('brick_pile', 'stone'), i=[I('work', 'Носить кирпичи', 0, 0.95, [stand(0, 0.95)], ['work', 'site', 'carry'], PI)]),
    'plank_pile': dict(c=box('plank_pile', 'wood'), i=[I('work', 'Пилить доски', 0, 0.95, [stand(0, 0.95)], ['work', 'site', 'saw'], PI)]),
    'sand_pile': dict(c=cyl(1.15, 1.0, 'stone'), i=[I('work', 'Копать песок', 0, 1.6, [stand(0, 1.6)], ['work', 'site', 'dig'], PI)]),
    'cement_mixer': dict(c=box('cement_mixer', 'metal'), i=[I('work', 'Мешать раствор', 0, 1.2, [stand(0, 1.2)], ['work', 'site', 'repair'], PI)]),
    'site_fence': dict(c=[('b', 0, 0, 1.0, 0.1, 0, 1.2, 'metal')]),
    'traffic_cone': dict(c=cyl(0.17, 0.55, 'fabric')),
    'garden_bed': dict(c=box('garden_bed', 'wood'), i=[I('garden', 'Ухаживать за грядкой', 0, 0.95, [stand(0, 0.95)], ['garden', 'water', 'harvest'], PI)]),
    'doghouse': dict(c=box('doghouse', 'wood')),
    'birdhouse': dict(c=cyl(0.1, 2.4, 'wood')),
    'birdbath': dict(c=cyl(0.36, 1.0, 'stone')),
    'clothesline': dict(c=[('b', 0, 0, 1.5, 0.1, 0, 1.9, 'fabric')], i=[I('laundry', 'Развесить бельё', 0, 0.65, [stand(0, 0.65)], ['chores'], PI)]),
    'bbq': dict(c=box('bbq', 'metal'), i=[I('grill', 'Готовить на гриле', 0, 0.75, [stand(0, 0.75)], ['cook', 'grill'], PI)]),
    'garden_table': dict(c=cyl(0.56, 0.75, 'wood')),
    'garden_chair': dict(c=[('b', 0, 0, 0.26, 0.26, 0, 0.9, 'wood')]),
    'gnome': dict(c=cyl(0.12, 0.5, 'stone')),
    'woodpile': dict(c=box('woodpile', 'wood'), i=[I('wood', 'Наколоть дров', 0, 0.8, [stand(0, 0.8)], ['chores', 'wood'], PI)]),
    'swing_bench': dict(c=[('b', 0, -0.05, 0.95, 0.5, 0, 2.1, 'wood')], i=bench_i(1.9, 0.0, app=0.95)),
    'trampoline': dict(c=cyl(1.28, 0.9, 'fabric'), i=[I('trampoline', 'Прыгать на батуте', 0, 1.75, [dict(x=0, y=0.75, z=0, r=0, pose='stand')], ['play', 'fun'], PI)]),
    'memorial_stone': dict(c=box('memorial_stone', 'stone'), i=[I('memorial', 'Почтить память', 0, 0.75, [stand(0, 0.75)], ['read', 'memorial'], PI)]),
    'arch_gate': dict(c=[('c', -1.08, 0, 0.14, 0, 2.9, 'wood'), ('c', 1.08, 0, 0.14, 0, 2.9, 'wood')]),
    'pergola_out': dict(c=[('c', sx * 1.85, sz * 1.05, 0.12, 0, 2.7, 'wood') for sx in (-1, 1) for sz in (-1, 1)]),
    'log': dict(c=box('log', 'wood'), i=[I('log', 'Сесть на бревно', 0, 0.72, [dict(x=x, y=0.45, z=0, r=0, pose='sit', ax=x, az=0.72) for x in (-0.42, 0.42)], ['sit', 'rest', 'talk'], PI)]),
    'campfire': dict(c=cyl(0.55, 0.5, 'stone'), i=[I('campfire', 'Погреться у костра', 0, 1.15, [stand(0, 1.15), stand(1.15, 0), stand(-1.15, 0)], ['warm', 'cook', 'rest'])]),
    'tent': dict(c=box('tent', 'fabric')),
    'viewpoint_scope': dict(c=cyl(0.2, 1.5, 'metal'), i=[I('scope', 'Посмотреть вдаль', 0, -0.62, [stand(0, -0.62)], ['look', 'view'], 0)]),
    'flag_pole': dict(c=cyl(0.12, 6.0, 'metal')),
}
for _k in ('car_sedan', 'car_hatch', 'car_pickup', 'van'):
    SPEC[_k] = dict(c=box(_k, 'metal'))

ROUND = {'fountain_main', 'fountain_small', 'well', 'sandbox', 'carousel', 'cafe_table', 'barrel', 'planter', 'flower_pot', 'hay_stack',
         'sand_pile', 'garden_table', 'trampoline', 'campfire', 'gazebo', 'bandstand', 'birdbath', 'bin', 'bucket', 'traffic_cone', 'windmill'}
# what the prop occupies for placement when it differs from the catalogue box (thin posts)
THIN = {'lamp_street': 0.2, 'lamp_park': 0.2, 'signpost': 0.2, 'street_sign': 0.12, 'road_sign': 0.12, 'clock_post': 0.25, 'flag_pole': 0.15,
        'windmill': 2.6, 'birdhouse': 0.15, 'parasol': 0.1}

CROWN = {'oak': 2.7, 'maple': 2.3, 'birch': 1.7, 'pine': 1.9, 'spruce': 1.8, 'willow': 2.7, 'apple': 1.7, 'cherry': 1.7, 'linden': 2.2, 'sapling': 0.8}
TRUNK = {'oak': 0.34, 'maple': 0.26, 'birch': 0.17, 'pine': 0.24, 'spruce': 0.25, 'willow': 0.32, 'apple': 0.2, 'cherry': 0.2, 'linden': 0.26, 'sapling': 0.08}
BUSH_R = {'round': 0.6, 'flowering': 0.6, 'berry': 0.6, 'juniper': 0.5, 'topiary': 0.5}


# ------------------------------------------------------------------ builder core
PLOTS = {f'house_{k}' for k in range(43, 49)}  # empty lots: the house appears once the mayor permits it
BLOCK = ('solid', 'keep', 'path', 'road', 'water', 'bld', 'fence', 'bed')
HARD = ('solid', 'water', 'bld', 'fence', 'bed', 'off')
R3 = lambda v: round(v, 3)


class Core:
    def __init__(self):
        self.g = Grid()
        self.rng = random.Random(SEED)
        self.n = {}
        self.w = dict(version=3, seed=SEED, edge=[], hills=[], zones=[], roads=[], plazas=[], water=dict(level=-0.45, bodies=[], falls=[]),
                      bridges=[], piers=[], fences=[], gates=[], trees=[], bushes=[], beds=[], rocks=[], props=[], supports=[], colliders=[],
                      forbid=[], interact=[], pois=[], bus={}, spawn={}, crossings=[], parkings=[], buildings=[])
        self.warn = []
        self.owner_b = None
        self.lotid = np.zeros((self.g.nz, self.g.nx), np.int16)
        self.lines = {}
        self.trees_pos = []

    def nid(self, p):
        self.n[p] = self.n.get(p, 0) + 1
        return f'{p}_{self.n[p]}'

    # -- primitives
    def collider(self, t, x, z, a, b, rot, y0, y1, surf, tag, ref):
        d = dict(id=self.nid('col'), t=t, x=R3(x), z=R3(z))
        if t == 'c':
            d['r'] = R3(a)
        else:
            d.update(hw=R3(a), hd=R3(b), rotY=R3(norm_a(rot)))
        d.update(y0=R3(y0), y1=R3(y1), tag=tag, surf=surf, mass=0, ref=ref)
        if self.owner_b and tag in PSIZE:
            d['b'] = self.owner_b
        self.w['colliders'].append(d)

    def support(self, x, z, hw, hd, rot, kind, y, tag, **kw):
        d = dict(id=self.nid('sup'), x=R3(x), z=R3(z), hw=R3(hw), hd=R3(hd), rotY=R3(norm_a(rot)), kind=kind, y=R3(y))
        d.update({k: R3(v) for k, v in kw.items()})
        d['tag'] = tag
        if self.owner_b and str(tag).rsplit('_', 1)[0] in PSIZE:
            d['b'] = self.owner_b
        self.w['supports'].append(d)

    def interact(self, kind, label, x, z, rot, ref, slots, tags, b=None, y=0.0, id=None):
        d = dict(id='', kind=kind, label=label, x=R3(x), y=R3(y), z=R3(z), rotY=R3(norm_a(rot)), ref=ref, slots=slots, tags=tags)
        base = f'w/{id or ref}'
        self.n[base] = self.n.get(base, 0) + 1
        d['id'] = base if self.n[base] == 1 else f'{base}_{self.n[base]}'
        if b:
            d['b'] = b
        self.w['interact'].append(d)
        self.g.mark('keep', self.g.circle(x, z, 0.36))
        for s in slots:
            if 'ax' in s:
                self.g.mark('keep', self.g.circle(s['ax'], s['az'], 0.36))

    def forbid(self, kind, shape, **kw):
        d = dict(id=self.nid('forb'), kind=kind, shape=shape)
        d.update({k: (R3(v) if isinstance(v, float) else v) for k, v in kw.items()})
        self.w['forbid'].append(d)

    # -- props
    def foot(self, kind, x, z, rot, m=0.0):
        s = PSIZE[kind]
        if kind in THIN:
            return self.g.circle(x, z, THIN[kind] + m)
        if kind in ROUND:
            return self.g.circle(x, z, max(s['w'], s['d']) / 2 + m)
        return self.g.obb(x, z, s['w'] / 2 + m, s['d'] / 2 + m, rot)

    def can(self, kind, x, z, rot, lot=None, m=0.15, block=BLOCK, inner=None):
        f = self.foot(kind, x, z, rot, m)
        if self.g.hit(f, block) or self.g.hit(f, ('off',)):
            return False
        if lot is not None and not (self.lotid[f[0]][f[1]] == lot).all():
            return False
        for it in SPEC[kind].get('i', ()):
            pts = [(it['ax'], it['az'])] + [(s['ax'], s['az']) for s in it['slots'] if 'ax' in s]
            for ax, az in pts:
                wx, wz = l2w(x, z, rot, ax, az)
                c = self.g.circle(wx, wz, 0.43)
                if self.g.hit(c, HARD):
                    return False
                if lot is not None and not (self.lotid[c[0]][c[1]] == lot).all():
                    return False
        return True

    def prop(self, kind, x, z, rot=0.0, y=0.0, params=None, b=None, force=True, lot=None, m=0.15, block=BLOCK, tags=(), label=None, scale=None, noint=False, id=None):
        if not force and not self.can(kind, x, z, rot, lot, m, block):
            return None
        if force:
            h = self.g.hit(self.foot(kind, x, z, rot, -0.05), ('solid', 'bld', 'water', 'keep') if y < 0.02 else ('solid',))
            if h and kind not in ('house_number', 'boat', 'parasol', 'fishing_spot', 'bucket', 'site_fence'):
                self.warn.append(f'{kind} at {x:.1f},{z:.1f} hits {h}')
        spec = SPEC[kind]
        pid = id or self.nid(kind)
        d = dict(id=pid, kind=kind, x=R3(x), z=R3(z), rotY=R3(norm_a(rot)))
        if abs(y) > 1e-6:
            d['y'] = R3(y)
        if scale:
            d['scale'] = scale
        pr = dict(spec.get('params', {}))
        pr.update(params or {})
        if b:
            pr['b'] = b
        if pr:
            d['params'] = pr
        if b:
            d['b'] = b
        self.w['props'].append(d)
        self.owner_b = b
        for c in spec['c']:
            wx, wz = l2w(x, z, rot, c[1], c[2])
            if c[0] == 'c':
                self.collider('c', wx, wz, c[3], 0, 0, y + c[4], y + c[5], c[6], kind, pid)
            else:
                self.collider('b', wx, wz, c[3], c[4], rot + (c[8] if len(c) > 8 else 0), y + c[5], y + c[6], c[7], kind, pid)
        for s in spec.get('s', ()):
            wx, wz = l2w(x, z, rot, s[1], s[2])
            self.support(wx, wz, s[3], s[4], rot, 'flat', y + s[5], pid)
        if kind not in ('house_number', 'boat', 'parasol'):
            if kind == 'gazebo' or kind == 'bandstand':
                self.g.mark('keep', self.foot(kind, x, z, rot))
            else:
                self.g.mark('solid', self.foot(kind, x, z, rot))
        if spec.get('f'):
            s = PSIZE[kind]
            self.forbid(spec['f'], 'rect', x=float(x), z=float(z), w=float(s['w']), d=float(s['d']), rotY=float(rot))
        if not noint:
            for it in spec.get('i', ()):
                ax, az = l2w(x, z, rot, it['ax'], it['az'])
                sl = []
                for q in it['slots']:
                    sx, sz = l2w(x, z, rot, q['x'], q['z'])
                    e = dict(x=R3(sx), y=R3(y + q['y']), z=R3(sz), rotY=R3(norm_a(rot + q['r'])), pose=q['pose'])
                    if 'ax' in q:
                        e['ax'], e['az'] = (R3(v) for v in l2w(x, z, rot, q['ax'], q['az']))
                    elif q['pose'] == 'stand' and len(it['slots']) > 1 and spec.get('iy') is None and kind != 'trampoline':
                        e['ax'], e['az'] = e['x'], e['z']
                    sl.append(e)
                self.interact(it['kind'], label or it['label'], ax, az, rot + it['rot'], pid, sl, it['tags'] + list(tags), b, y + spec.get('iy', 0))
        return pid

    def table_set(self, x, z, rot, n=4, table='cafe_table', chair='cafe_chair', parasol=None, force=True, lot=None, b=None, kind='cafe', label='Сесть за столик', y=0.0):
        """round table with chairs; every chair is a slot of one interact"""
        rc, ra = (0.86, 1.5) if table == 'cafe_table' else (1.0, 1.62)
        angs = [rot + 2 * PI * k / n for k in range(n)]
        if not force:
            if self.g.hit(self.g.circle(x, z, rc + 0.45), BLOCK + ('off',)):
                return None
            for a in angs:
                c = self.g.circle(x + math.sin(a) * ra, z + math.cos(a) * ra, 0.43)
                if self.g.hit(c, HARD) or (lot is not None and not (self.lotid[c[0]][c[1]] == lot).all()):
                    return None
            c = self.g.circle(x, z, rc + 0.3)
            if lot is not None and not (self.lotid[c[0]][c[1]] == lot).all():
                return None
        pid = self.prop(table, x, z, rot, b=b, y=y)
        slots = []
        for a in angs:
            cx, cz = x + math.sin(a) * rc, z + math.cos(a) * rc
            self.prop(chair, cx, cz, a + PI, b=b, y=y)
            slots.append(dict(x=R3(cx), y=R3(y + 0.45), z=R3(cz), rotY=R3(norm_a(a + PI)), pose='sit', ax=R3(x + math.sin(a) * ra), az=R3(z + math.cos(a) * ra)))
        a = angs[0]
        self.interact(kind, label, x + math.sin(a) * ra, z + math.cos(a) * ra, a + PI, pid, slots, ['sit', 'eat', 'talk'], b, y)
        if parasol:
            self.prop('parasol', x, z, 0, params=dict(color=parasol[0], color2=parasol[1]), y=y)
        return pid

    # -- nature
    def bed(self, x, z, palette, r=None, w=None, d=None, rot=0.0, border='stone', force=True, lot=None, m=0.1):
        cells = self.g.circle(x, z, r + m) if r else self.g.obb(x, z, w / 2 + m, d / 2 + m, rot)
        if self.g.hit(cells, ('solid', 'keep', 'bld', 'water', 'fence', 'bed', 'off') + (() if force else ('path', 'road'))):
            if force:
                self.warn.append(f'bed at {x:.1f},{z:.1f} hits {self.g.hit(cells, BLOCK + ("off",))}')
            return None
        if lot is not None and not (self.lotid[cells[0]][cells[1]] == lot).all():
            return None
        o = dict(id=self.nid('bed'), shape='circle' if r else 'rect', x=R3(x), z=R3(z))
        if r:
            o['r'] = R3(r)
            self.forbid('bed', 'circle', x=float(x), z=float(z), r=float(r))
        else:
            o['w'], o['d'] = R3(w), R3(d)
            self.forbid('bed', 'rect', x=float(x), z=float(z), w=float(w), d=float(d), rotY=float(rot))
        o.update(rotY=R3(norm_a(rot)), palette=palette, border=border)
        self.w['beds'].append(o)
        self.g.mark('bed', self.g.circle(x, z, r) if r else self.g.obb(x, z, w / 2, d / 2, rot))
        return o['id']

    def room(self, x, z, r=0.3):
        """exact distance to thin round colliders (posts, trunks) that the 0.25 m raster can miss"""
        return all(c['t'] != 'c' or math.hypot(x - c['x'], z - c['z']) - c['r'] >= r for c in self.w['colliders'])

    def tree(self, sp, x, z, scale=1.0, force=False, lot=None, tight=0.8, crown_bld=0.85, block=BLOCK, inbed=False, pick=True):
        cr, tr = CROWN[sp] * scale, TRUNK[sp] * scale
        if not force:
            if inbed:
                block = tuple(k for k in block if k != 'bed')
            t = self.g.circle(x, z, tr + 0.3)
            if self.g.hit(t, block + ('off',)):
                return None
            if self.g.hit(self.g.circle(x, z, cr * crown_bld), ('bld', 'tall')):
                return None
            if lot is not None and not (self.lotid[t[0]][t[1]] == lot).all():
                return None
            for ox, oz, oc in self.trees_pos:
                if abs(ox - x) < 6 and (ox - x) ** 2 + (oz - z) ** 2 < ((oc + cr) * tight) ** 2:
                    return None
        tid = self.nid('tree')
        self.w['trees'].append(dict(id=tid, species=sp, x=R3(x), z=R3(z), scale=R3(scale), rotY=R3(self.rng.uniform(0, 6.28)), r=R3(tr)))
        self.collider('c', x, z, tr, 0, 0, 0, 5.0, 'wood', 'tree', tid)
        self.trees_pos.append((x, z, cr))
        self.g.mark('solid', self.g.circle(x, z, tr + 0.1))
        if pick and sp in ('apple', 'cherry') and scale > 0.75:
            for k in range(12):
                a = self.rng.uniform(0, 6.28)
                ax, az = x + math.sin(a) * (tr + 0.6), z + math.cos(a) * (tr + 0.6)
                c = self.g.circle(ax, az, 0.43)
                if not self.g.hit(c, HARD) and self.room(ax, az) and (lot is None or (self.lotid[c[0]][c[1]] == lot).all()):
                    self.interact('pick', 'Собрать яблоки' if sp == 'apple' else 'Собрать вишню', ax, az, a + PI, tid,
                                  [dict(x=R3(ax), y=0, z=R3(az), rotY=R3(norm_a(a + PI)), pose='stand')], ['pick', 'food', sp], self.lot_bid(ax, az), id=f'{sp}_{tid}')
                    break
        return tid

    def lot_bid(self, x, z):
        i, j = int((x - self.g.X0) / self.g.RES), int((z - self.g.Z0) / self.g.RES)
        k = int(self.lotid[j, i])
        return self.lots[k - 1]['bid'] if k > 0 else None

    def bush(self, kind, x, z, scale=1.0, force=False, lot=None, block=BLOCK, gap=0.05):
        r = BUSH_R[kind] * scale
        if lot is not None and self.g.hit(self.g.circle(x, z, r + 0.68), ('bld', 'solid')):
            return None
        c = self.g.circle(x, z, r + gap)
        if not force and (self.g.hit(c, block + ('off',)) or (lot is not None and not (self.lotid[c[0]][c[1]] == lot).all())):
            return None
        bid = self.nid('bush')
        self.w['bushes'].append(dict(id=bid, kind=kind, x=R3(x), z=R3(z), scale=R3(scale), r=R3(r)))
        self.collider('c', x, z, r * 0.8, 0, 0, 0, 1.3 * scale, 'foliage', 'bush', bid)
        self.g.mark('solid', self.g.circle(x, z, r))
        if kind == 'berry' and lot is None and self.rng.random() < 0.6:
            for k in range(8):
                a = self.rng.uniform(0, 6.28)
                ax, az = x + math.sin(a) * (r + 0.4), z + math.cos(a) * (r + 0.4)
                if not self.g.hit(self.g.circle(ax, az, 0.43), HARD):
                    self.interact('pick', 'Собрать ягоды', ax, az, a + PI, bid, [dict(x=R3(ax), y=0, z=R3(az), rotY=R3(norm_a(a + PI)), pose='stand')], ['pick', 'food', 'berry'], id=f'berry_{bid}')
                    break
        return bid

    def rock(self, x, z, scale, force=False, block=BLOCK, water_ok=False):
        if not in_poly(x, z, self.edge):
            return None
        r = 0.55 * scale
        c = self.g.circle(x, z, r)
        blk = tuple(b for b in block if not (water_ok and b == 'water')) + (() if water_ok else ('off',))
        if not force and self.g.hit(c, blk):
            return None
        i = self.nid('rock')
        self.w['rocks'].append(dict(id=i, x=R3(x), z=R3(z), scale=R3(scale), rotY=R3(self.rng.uniform(0, 6.28)), r=R3(r)))
        self.collider('c', x, z, r * 0.92, 0, 0, -0.5, 0.9 * scale, 'stone', 'rock', i)
        self.g.mark('solid', c)
        return i

    def fence(self, kind, a, b, h, th=None):
        L = dist(a, b)
        if L < 0.25:
            return
        th = th or {'picket': 0.08, 'wood': 0.12, 'stone': 0.34, 'hedge': 0.55, 'iron': 0.08}[kind]
        i = self.nid('fence')
        self.w['fences'].append(dict(id=i, kind=kind, ax=R3(a[0]), az=R3(a[1]), bx=R3(b[0]), bz=R3(b[1]), h=h))
        rot = rot_to(a[0], a[1], b[0], b[1])
        surf = {'picket': 'wood', 'wood': 'wood', 'stone': 'stone', 'hedge': 'foliage', 'iron': 'metal'}[kind]
        self.collider('b', (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, th / 2, L / 2, rot, -0.5, h, surf, 'fence', i)
        self.g.mark('fence', self.g.seg(a, b, th / 2 + 0.12))

    def road(self, id, kind, surface, width, pts, name='', closed=False, sidewalk=0.0, layer=None):
        ln = Line(pts, closed)
        self.lines[id] = ln
        d = dict(id=id, kind=kind, surface=surface, width=width, points=[[round(p[0], 2), round(p[1], 2)] for p in ln.pts], closed=closed, name=name)
        if sidewalk:
            d['sidewalk'] = sidewalk
        self.w['roads'].append(d)
        self.g.line(layer or ('road' if kind != 'path' else 'path'), ln.pts, width / 2 + sidewalk, closed)
        if kind != 'path':
            self.g.line('carriage', ln.pts, width / 2, closed)
        return ln

    def rail(self, a, b, y1, tag):
        L = dist(a, b)
        self.collider('b', (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0.06, L / 2, rot_to(*a, *b), -0.6, y1, 'wood' if 'stone' not in tag else 'stone', 'rail', tag)
        self.g.mark('fence', self.g.seg(a, b, 0.12))

    def bridge(self, id, x, z, rot, width, length, rise, material):
        hw = width / 2 - 0.1
        rails = []
        for s in (-1, 1):
            a, b = l2w(x, z, rot, s * hw, -length / 2), l2w(x, z, rot, s * hw, length / 2)
            self.rail(a, b, 0.05 + rise + 1.0, id if material == 'wood' else id + '_stone')
            rails.append(dict(ax=R3(a[0]), az=R3(a[1]), bx=R3(b[0]), bz=R3(b[1])))
        self.w['bridges'].append(dict(id=id, x=R3(x), z=R3(z), rotY=R3(norm_a(rot)), width=width, length=R3(length), rise=rise, material=material, rails=rails))
        self.support(x, z, width / 2, length / 2, rot, 'arch', 0.05, id, rise=rise)
        self.g.mark('path', self.g.obb(x, z, width / 2, length / 2 + 0.6, rot))
        self.g.mark('deck', self.g.obb(x, z, width / 2, length / 2, rot))

    def pier(self, id, x, z, rot, width, length, y, land=1.6):
        """local +z = water end; the first `land` metres have no side rails"""
        hw, hl = width / 2 - 0.08, length / 2
        p = [l2w(x, z, rot, -hw, -hl + land), l2w(x, z, rot, -hw, hl - 0.08), l2w(x, z, rot, hw, hl - 0.08), l2w(x, z, rot, hw, -hl + land)]
        rails = []
        for a, b in zip(p, p[1:]):
            self.rail(a, b, y + 1.0, id)
            rails.append(dict(ax=R3(a[0]), az=R3(a[1]), bx=R3(b[0]), bz=R3(b[1])))
        self.w['piers'].append(dict(id=id, x=R3(x), z=R3(z), rotY=R3(norm_a(rot)), width=width, length=length, y=y, land=land, rails=rails))
        self.support(x, z, width / 2, length / 2, rot, 'flat', y, id)
        self.g.mark('deck', self.g.obb(x, z, width / 2, length / 2, rot))
        self.g.mark('path', self.g.obb(x, z, width / 2, length / 2 + 0.6, rot))

    def poi(self, id, kind, name, x, z, r, cap):
        self.w['pois'].append(dict(id=id, kind=kind, name=name, x=R3(x), z=R3(z), r=r, capacity=cap))
        self.g.mark('keep', self.g.circle(x, z, 0.7))

    def zone(self, id, type, name, poly):
        self.w['zones'].append(dict(id=id, type=type, name=name, poly=[[round(a, 1), round(b, 1)] for a, b in ccw(list(poly))]))

    def water(self, id, kind, poly, flow, shape_flow=None):
        poly = ccw([(round(a, 2), round(b, 2)) for a, b in poly])
        self.w['water']['bodies'].append(dict(id=id, kind=kind, poly=[list(p) for p in poly], flow=list(flow)))
        self.forbid('water', 'poly', poly=[list(p) for p in poly])
        self.g.mark('water', self.g.poly(poly))

    def scatter(self, poly, spacing, fn, tries=None, seed=0):
        """blue-noise-ish scatter: jittered grid inside a polygon"""
        rnd = random.Random(SEED + seed)
        xs, zs = [p[0] for p in poly], [p[1] for p in poly]
        z = min(zs)
        row = 0
        while z < max(zs):
            x = min(xs) + (spacing / 2 if row % 2 else 0)
            while x < max(xs):
                px, pz = x + rnd.uniform(-.42, .42) * spacing, z + rnd.uniform(-.42, .42) * spacing
                if in_poly(px, pz, poly):
                    fn(px, pz, rnd)
                x += spacing
            z += spacing * 0.87
            row += 1


# ------------------------------------------------------------------ the town

class Town(Core):
    PLAZA = (0.0, -1.0)
    FOREST = [(-125, -41), (-120.5, -56), (-102, -83), (-73, -99.8), (-46, -105), (-46, -97), (-55, -94.6), (-55, -79.5), (-78, -78.5), (-78, -61.5), (-113, -61.5), (-114, -41)]

    def __init__(self, provider):
        super().__init__()
        self.P = provider
        self.lots = []
        self.bld = {}
        self.numbers = {}

    # ---- 1. island and water
    def make_land(self):
        edge = [(-133, 30), (-129, 5), (-129, -25), (-119, -56), (-101, -84), (-72, -101), (-35, -107), (0, -107), (30, -111), (62, -113), (97, -107),
                (118, -91), (127.5, -66), (126, -40), (133, -14), (130, 12), (135.5, 33), (138, 43), (146.5, 52), (148, 78), (147, 108), (139, 124), (118, 130.5), (99, 126), (83, 109.5), (62, 104), (22, 99), (-15, 102.5),
                (-52, 100.5), (-84, 101.5), (-112, 97), (-127, 76), (-131.5, 52)]
        e = catmull(edge, True, 3.0)
        rnd = random.Random(5)
        e2 = []
        for i, p in enumerate(e):  # small natural irregularity
            q = 0.5 * math.sin(i * 1.7) + rnd.uniform(-.35, .35)
            L = math.hypot(*p)
            e2.append((p[0] * (1 + q / L), p[1] * (1 + q / L)))
        self.edge = ccw([(round(a, 2), round(b, 2)) for a, b in e2])
        self.w['edge'] = [list(p) for p in self.edge]
        off = self.g.layer('off')
        off[:] = True
        self.g.mark('off', self.g.poly(self.edge), False)
        off |= dilate(off, 1.0, self.g.RES)

    HWX = [-88, -78, -50, -20, 0, 18, 45, 76, 104, 136]
    HWV = [6.0, 4.6, 4.3, 4.8, 5.7, 4.7, 4.2, 4.6, 5.0, 6.5]

    def make_water(self):
        rc = [(-90, 28.5), (-76, 28.5), (-55, 30.5), (-34, 28.4), (-15, 26.6), (2, 27), (20, 28), (44, 30.4), (74, 29.5), (92, 30.5), (112, 32.6), (136, 33)]
        self.river = Line(catmull(rc, False, 2.0))
        self.hw = lambda s: float(np.interp(self.river.at(s)[0], self.HWX, self.HWV)) + 0.35 * math.sin(s * 0.23) * (1 if abs(self.river.at(s)[0]) > 24 else 0.2)
        rs = [i * self.river.len / 110 for i in range(111)]
        left = [self.river.off(s, -self.hw(s)) for s in rs]
        right = [self.river.off(s, self.hw(s)) for s in rs]
        self.lake = catmull([(-86, 28), (-87.6, 38), (-94.5, 45.5), (-103, 50), (-112.5, 50.6), (-119.5, 45), (-121.6, 37.5), (-124.8, 30), (-121, 21.5), (-113, 19.6), (-105.5, 15.8), (-97, 15.2), (-90, 19.6)], True, 2.2)
        self.water('lake', 'lake', self.lake, (0.15, 0.0))
        self.water('river', 'river', left + right[::-1], (1.0, 0.05))
        out = Line(catmull([(-119, 31), (-127, 30.5), (-136, 30)], False, 2))
        n = 8
        a = [out.off(out.len * i / n, -(5 - 1.4 * i / n)) for i in range(n + 1)]
        b = [out.off(out.len * i / n, 5 - 1.4 * i / n) for i in range(n + 1)]
        self.water('river_west', 'river', a + b[::-1], (-1.0, 0.0))
        self.w['water']['falls'] = [dict(x=R3(self.edge_x(30.2, -1)), z=30.2, rotY=R3(-PI / 2), width=7.4), dict(x=R3(self.edge_x(33.0, 1)), z=33.0, rotY=R3(PI / 2), width=12.4)]
        pond = catmull([(-41, -81), (-38.5, -87), (-33.5, -87), (-29.2, -83.8), (-24.5, -86.4), (-19.5, -85), (-17.8, -80.5), (-20.5, -76.3), (-25, -76.2), (-29, -78.4), (-34, -75.6), (-39, -76.2)], True, 1.2)
        self.pond = pond
        self.water('pond', 'pond', pond, (0, 0))

    def edge_x(self, z, side):
        xs = []
        for a, b in zip(self.edge, self.edge[1:] + self.edge[:1]):
            if (a[1] > z) != (b[1] > z):
                xs.append(a[0] + (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]))
        return max(xs) if side > 0 else min(xs)

    # ---- 2. streets
    def make_streets(self):
        ring = fillet([(73, -47, 15), (8, -51, 80), (-74, -46, 15), (-77, -4, 80), (-73, 69.5, 14), (-2, 71.5, 90), (72, 68, 15), (77, 12, 80)], True, 2.6)
        self.ring = self.road('ring', 'road', 'asphalt', 6.6, ring, 'Кольцевая улица', True, 1.9)
        self.lesnaya = self.road('lesnaya', 'street', 'asphalt', 5.2, catmull([(-77, -33), (-86, -34.5), (-100, -35.5), (-113, -34)]), 'Лесная улица', False, 1.5)
        self.sadovaya = self.road('sadovaya', 'street', 'asphalt', 5.2, fillet([(22, -51.5, 0), (22, -82, 10), (62, -84, 90), (102.5, -80, 14), (104.5, -40, 9), (75, -38, 0)]), 'Садовая улица', False, 1.5)
        self.novaya = self.road('novaya', 'street', 'asphalt', 5.2, catmull([(74, 61), (84, 62.5), (98, 63.5), (110, 63), (121, 63)]), 'Новая улица', False, 1.5)
        self.kedrovaya = self.road('kedrovaya', 'street', 'asphalt', 5.2, catmull([(121, 49.0), (121.2, 63), (120.6, 82), (120.8, 100), (121.4, 120.8)]), 'Кедровая улица', False, 1.5)
        self.plyazhnaya = self.road('plyazhnaya', 'street', 'asphalt', 5.2, catmull([(-75, 62.5), (-86, 64), (-98, 65.2), (-117.6, 65)]), 'Пляжная улица', False, 1.5)
        self.staraya = self.road('staraya', 'street', 'cobble', 5.0, catmull([(-17, -3.5), (-34, -4.2), (-54, -3.8), (-74, -5)]), 'Старая улица')
        self.torg = self.road('torgovaya', 'street', 'cobble', 6.0, catmull([(17, -3.5), (38, -4), (56, -3.6), (74, -4)]), 'Торговая улица')
        # embankments follow the river
        rv = self.river
        s0, s1 = rv.near(-73, 29)[1], rv.near(75.5, 29)[1]
        self.bank_n = lambda s: -(self.hw(s) + 4.1)
        self.bank_s = lambda s: self.hw(s) + 4.4
        self.emb_n = self.road('embankment_n', 'path', 'slab', 3.0, rv.offset(self.bank_n, 2.4, s0, s1), 'Речная набережная')
        self.emb_s = self.road('embankment_s', 'street', 'cobble', 3.6, rv.offset(self.bank_s, 2.4, s0, s1), 'Набережная улица')
        for id, x, z, r in (('turn_lesnaya', -115.5, -33.8, 5.6),):
            self.w['plazas'].append(dict(id=id, surface='asphalt', shape='circle', x=x, z=z, r=r))
            self.g.mark('road', self.g.circle(x, z, r + 1))
        # central plaza: soft polygon that touches the facades around it
        poly = catmull([(0, -21.2), (9, -21), (19.5, -20.5), (22, -12), (21.5, -2), (21.6, 6), (20.5, 13.5), (12, 18), (0, 18.6), (-12, 18), (-20.5, 13.5), (-21.6, 6), (-21.5, -2), (-22, -12), (-19.5, -20.5), (-9, -21)], True, 2.0)
        self.plaza_poly = poly
        self.w['plazas'].append(dict(id='plaza', surface='cobble', shape='poly', x=0, z=-1, r=20, poly=[[round(a, 2), round(b, 2)] for a, b in poly]))
        self.g.mark('path', self.g.poly(poly))

    def plaza_area(self, id, surface, poly=None, c=None, r=None, layer='path'):
        if c:
            self.w['plazas'].append(dict(id=id, surface=surface, shape='circle', x=c[0], z=c[1], r=r))
            self.g.mark(layer, self.g.circle(c[0], c[1], r))
        else:
            self.w['plazas'].append(dict(id=id, surface=surface, shape='poly', x=R3(sum(p[0] for p in poly) / len(poly)), z=R3(sum(p[1] for p in poly) / len(poly)), r=1,
                                         poly=[[round(a, 2), round(b, 2)] for a, b in poly]))
            self.g.mark(layer, self.g.poly(poly))

    def path(self, id, pts, width=2.0, surface='gravel', name='', closed=False, smooth=True):
        return self.road(id, 'path', surface, width, catmull(pts, closed, 1.8) if smooth else pts, name, closed)

    # ---- 3. bridges and piers
    def river_bridge(self, id, x, width, rise, material, extra=3.2):
        d, s = self.river.near(x, 28)
        px, pz = self.river.at(s)
        tx, tz = self.river.tan(s, 3)
        rot = math.atan2(-tz, tx)
        L = 2 * self.hw(s) + extra
        self.bridge(id, px, pz, rot, width, L, rise, material)
        # aprons joining the embankments
        for k, sgn in (('n', -1), ('s', 1)):
            a = l2w(px, pz, rot, 0, sgn * (L / 2 - 0.7))
            b = l2w(px, pz, rot, 0, sgn * (self.hw(s) + 4.2))
            self.road(f'{id}_{k}', 'path', 'cobble' if k == 's' or abs(x) < 30 else 'slab', width + 0.4, [a, b])
        return px, pz, rot, L

    def make_bridges(self):
        self.b1 = self.river_bridge('bridge_west_hero', -15.5, 3.2, 1.15, 'wood')
        self.b2 = self.river_bridge('bridge_east_hero', 16.5, 3.2, 1.15, 'wood')
        self.b3 = self.river_bridge('bridge_old', -45, 2.6, 0.9, 'stone')
        self.b4 = self.river_bridge('bridge_new', 46, 2.6, 0.9, 'wood')
        for id, x in (('bridge_road_west', -76), ('bridge_road_east', 76)):
            _, s = self.ring.near(x, 29)
            best = min((abs(self.river.near(*self.ring.at(s + d * 0.25))[0]), s + d * 0.25) for d in range(-60, 60))[1]
            px, pz = self.ring.at(best)
            t = self.ring.tan(best, 4)
            rot = math.atan2(*t)
            rs = self.river.near(px, pz)[1]
            self.bridge(id, px, pz, rot, 11.2, 2 * self.hw(rs) + 4.6, 0.5, 'stone')
        self.bridge('bridge_pond', -29, -81.1, 0, 2.2, 8.6, 0.7, 'wood')
        # hero pier on the south bank between the two bridges
        s = self.river.near(-3, 27)[1]
        px, pz = self.river.off(s, self.hw(s))
        self.pier('pier_town', px, pz - 1.0, PI, 4.4, 6.4, 0.12, land=1.9)
        self.pier_town = (px, pz - 1.0)
        a, b = (-90.5, 50.2), (-101.5, 35.5)
        rot = rot_to(*a, *b)
        L = 17.0
        cx, cz = a[0] + math.sin(rot) * (L / 2 - 1.0), a[1] + math.cos(rot) * (L / 2 - 1.0)
        self.pier('pier_lake', cx, cz, rot, 3.2, L, 0.12, land=3.4)
        self.pier_lake = (cx, cz, rot, L)

    # ---- 4. buildings
    def place_building(self, bid, x, z, rot, address, number):
        b = self.P.generate(bid)
        b = json.loads(json.dumps(b))
        b.update(x=R3(x), z=R3(z), rotY=R3(norm_a(rot)), address=address, number=number,
                 initial='plot' if bid in PLOTS else 'built')
        self.w['buildings'].append(b)
        s = self.P.site(bid)
        c = s['clear']
        cx, cz = l2w(x, z, rot, (c['right'] - c['left']) / 2, (c['front'] - c['back']) / 2)
        env = (cx, cz, (s['w'] + c['left'] + c['right']) / 2, (s['d'] + c['front'] + c['back']) / 2)
        self.g.mark('bld', self.g.obb(*env, rot))
        self.g.mark('tall', self.g.obb(x, z, s['w'] / 2 + 0.5, s['d'] / 2 + 0.5, rot))
        d = next((q for q in b['doors'] if q['kind'] == 'entry'), None)
        self.bld[bid] = dict(x=x, z=z, rot=rot, site=s, env=env, door=(d['x'], d['z'], d.get('rotY', 0)) if d else (0, s['d'] / 2, 0), b=b)
        return self.bld[bid]

    def door_out(self, bid, extra=0.0):
        """point in front of the entry on the envelope front line"""
        q = self.bld[bid]
        return l2w(q['x'], q['z'], q['rot'], q['door'][0], q['site']['d'] / 2 + q['site']['clear']['front'] + extra)

    def door_pt(self, bid):
        q = self.bld[bid]
        return l2w(q['x'], q['z'], q['rot'], q['door'][0], q['door'][1] + 0.35)

    def number(self, road, side):
        k = (road, side)
        self.numbers[k] = self.numbers.get(k, 0 if side > 0 else -1) + 2
        return self.numbers[k]

    def row(self, road, side, p0, p1, ids, front, depth, style, reverse_num=False, jitter=0.035, setback=(1.6, 4.0), margin=1.2, surface='slab', lean=0.25, axis=None):
        """Tile a row of lots along a street. p0,p1: points projected onto it. `front`: distance from the
        centre line to the front fence; depth: number or f(s)."""
        ln = self.lines[road]
        s0, s1 = sorted((ln.near(*p0)[1], ln.near(*p1)[1]))
        if ids and ln.near(*p0)[1] > ln.near(*p1)[1]:
            ids = ids[::-1]
        need = []
        for bid in ids:
            q = self.P.site(bid)
            need.append(q['w'] + q['clear']['left'] + q['clear']['right'] + 2 * margin)
        extra = (s1 - s0) - sum(need)
        if extra < 0:
            self.warn.append(f'row {road}/{side} {ids}: short by {-extra:.1f} m')
        rnd = random.Random(SEED + int(s0 * 7) + side)
        wts = [rnd.uniform(0.75, 1.25) for _ in ids]
        cuts = [s0]
        for nd, wt in zip(need, wts):
            cuts.append(cuts[-1] + nd + extra * wt / sum(wts))
        dep = depth if callable(depth) else (lambda s: depth)
        W = 7.0
        F = [ln.off(s, side * front, W) for s in cuts]
        # side fences lean towards the common direction of the row, so back yards keep their width on bends
        nn = [(-side * ln.tan(s, W)[1], side * ln.tan(s, W)[0]) for s in cuts]
        mn = (sum(p[0] for p in nn), sum(p[1] for p in nn))
        if axis:  # explicit direction of the side fences
            mn, lean = axis, 0.0
        ml = math.hypot(*mn)
        B = []
        for s, f, q in zip(cuts, F, nn):
            v = (q[0] * lean + mn[0] / ml * (1 - lean), q[1] * lean + mn[1] / ml * (1 - lean))
            k = dep(s) / math.hypot(*v)
            B.append((f[0] + v[0] * k, f[1] + v[1] * k))
        for i, bid in enumerate(ids):
            sm = (cuts[i] + cuts[i + 1]) / 2
            f0, f1, b1, b0 = F[i], F[i + 1], B[i + 1], B[i]
            fr = ((f0[0] + f1[0]) / 2, (f0[1] + f1[1]) / 2)
            ex, ez = f1[0] - f0[0], f1[1] - f0[1]
            L = math.hypot(ex, ez)
            nx, nz = -ez / L * side, ex / L * side  # from street into the lot
            jit = rnd.uniform(-jitter, jitter)
            rot = math.atan2(-nx, -nz) + jit
            q = self.P.site(bid)
            c = q['clear']
            depth_here = min(dist(f0, b0), dist(f1, b1))
            room = depth_here - (q['d'] + c['front'] + c['back'])
            if room < 2.4:
                self.warn.append(f'{bid}: lot depth {depth_here:.1f} leaves only {room:.1f} m')
            sb = max(min(setback[0], room * 0.45), min(setback[1], rnd.uniform(setback[0], max(setback[0], room * 0.5))))
            dd = sb + c['front'] + q['d'] / 2
            lat = (c['left'] - c['right']) / 2  # centre the envelope between the side fences
            px, pz = fr[0] + nx * dd, fr[1] + nz * dd
            side_t = []
            for p, e in ((f0, b0), (f1, b1)):
                den = ex * (e[1] - p[1]) - ez * (e[0] - p[0])
                side_t.append(((p[0] - px) * (e[1] - p[1]) - (p[1] - pz) * (e[0] - p[0])) / den)
            px, pz = px + ex * sum(side_t) / 2, pz + ez * sum(side_t) / 2
            if (side_t[1] - side_t[0]) * L < q['w'] + c['left'] + c['right'] + 1.5:
                self.warn.append(f'{bid}: side gaps only {((side_t[1] - side_t[0]) * L - q["w"] - c["left"] - c["right"]) / 2:.2f} m')
            px, pz = l2w(px, pz, rot, lat, 0)
            num = self.number(road, side)
            poly = [f0, f1, b1, b0]
            self.lots.append(dict(bid=bid, poly=poly, i=len(self.lots) + 1, road=road, side=side, style=style))
            lot = self.lots[-1]
            sl, m = self.g.poly(poly)
            self.lotid[sl][m] = lot['i']
            self.g.mark('lot', (sl, m))
            self.place_building(bid, px, pz, rot, f'{self.road_name(road)}, {num}', str(num))
            # gate in front of the door
            gx, gz = self.door_out(bid)
            fx, fz = math.sin(rot), math.cos(rot)
            det = ex * -fz + fx * ez
            t = ((gx - f0[0]) * -fz + fx * (gz - f0[1])) / det
            gw = 2.0
            t = max((gw / 2 + 1.0) / L, min(1 - (gw / 2 + 1.0) / L, t))
            G = (f0[0] + ex * t, f0[1] + ez * t)
            ux, uz = ex / L, ez / L
            g0, g1 = (G[0] - ux * gw / 2, G[1] - uz * gw / 2), (G[0] + ux * gw / 2, G[1] + uz * gw / 2)
            st = style
            self.fence(st['front'][0], f0, g0, st['front'][1])
            self.fence(st['front'][0], g1, f1, st['front'][1])
            grot = math.atan2(-nx, -nz)
            self.w['gates'].append(dict(id=f'gate_{bid}', x=R3(G[0]), z=R3(G[1]), rotY=R3(grot), width=gw, houseId=bid))
            if i == 0:
                self.fence(st['side'][0], f0, b0, st['side'][1])
            self.fence(st['side'][0], f1, b1, st['side'][1])
            self.fence(st['back'][0], b0, b1, st['back'][1])
            lot.update(gate=G, grot=grot, n=(nx, nz), u=(ux, uz), rot=rot, front=fr)
            # path: carriage/sidewalk edge -> gate -> door
            hw = next(r for r in self.w['roads'] if r['id'] == road)
            reach = front - hw['width'] / 2 - hw.get('sidewalk', 0) + 0.15
            out = (G[0] - nx * reach, G[1] - nz * reach)
            door = self.door_out(bid, -0.2)
            self.road(f'path_{bid}', 'path', surface, 1.5, [out, G, (G[0] + nx * 0.6, G[1] + nz * 0.6), door, self.door_pt(bid)])
            # mailbox and number plate at the gate
            sgn = 1 if rnd.random() < 0.5 else -1
            mx, mz = G[0] + ux * sgn * (gw / 2 + 0.55) - nx * 0.38, G[1] + uz * sgn * (gw / 2 + 0.55) - nz * 0.38
            self.prop('mailbox', mx, mz, grot, params=dict(text=str(num)), b=bid)
            hx, hz = G[0] - ux * sgn * (gw / 2 + 0.45) - nx * 0.22, G[1] - uz * sgn * (gw / 2 + 0.45) - nz * 0.22
            self.prop('house_number', hx, hz, grot, y=0.72, params=dict(text=str(num)), b=bid)

    def road_name(self, id):
        return next(r['name'] for r in self.w['roads'] if r['id'] == id)

    def make_rows(self):
        old = dict(front=('stone', 0.95), side=('wood', 1.1), back=('hedge', 1.3))
        wood = dict(front=('wood', 1.0), side=('wood', 1.0), back=('wood', 1.1))
        garden = dict(front=('hedge', 1.0), side=('picket', 1.0), back=('hedge', 1.4))
        lake = dict(front=('picket', 0.95), side=('picket', 0.95), back=('hedge', 1.3))
        new = dict(front=('picket', 0.95), side=('wood', 1.0), back=('wood', 1.1))
        iron = dict(front=('iron', 1.1), side=('hedge', 1.2), back=('hedge', 1.4))
        RF, SF = 3.3 + 1.9 + 1.5, 2.6 + 1.5 + 1.4
        H = lambda *n: [f'house_{k:02d}' for k in n]
        rs = lambda gap: (lambda s: gap)
        # old town
        self.row('staraya', 1, (-33.7, -4), (-69.6, -4), H(14, 30), 3.3, 16.7, old, axis=(0.0, -1), surface='cobble')
        self.row('ring', -1, (-30.15, -50), (-66.75, -47), H(2, 6), RF, 16.2, iron, surface='cobble')
        self.row('staraya', -1, (-36.4, -4), (-69.3, -4), H(25, 5), 3.3, 19.4, old, surface='cobble')
        # forest edge
        self.row('lesnaya', 1, (-80.4, -34), (-111, -34), H(19, 23), SF, 19, wood, surface='gravel')
        self.row('lesnaya', -1, (-80.6, -34), (-111.5, -34), H(26, 13), SF, 18.4, wood, surface='gravel')
        self.row('ring', 1, (-78, -9.0), (-78, 8.6), H(20), RF, 18.0, wood, surface='gravel', margin=1.0)
        self.row('ring', 1, (-48.8, -48), (-69.2, -47), H(4), RF, 18.5, wood, surface='gravel')
        # garden quarter
        self.row('ring', 1, (58.4, -48), (27.9, -50), H(9, 16), RF, 19.4, garden, axis=(0.02, -1))
        self.row('sadovaya', 1, (62.2, -83), (95.6, -82), H(3, 24), SF, 19.0, garden, axis=(0.01, 1), jitter=0.015)
        self.row('sadovaya', -1, (25, -83), (97, -82), H(12, 22, 29, 11), SF, 18.4, garden)
        self.row('sadovaya', -1, (104, -76), (104, -44), H(27, 28), SF, 16.8, garden)
        # lakeside
        west = self.lines['embankment_s'].near(-66, 38)[1]
        self.row('embankment_s', 1, (-66, 38), (-19.5, 37), H(8, 1, 17), 2.7, lambda s: 17.4 + min(1, (s - west) / 9) * 3.4, lake, surface='gravel')
        self.row('ring', 1, (-66, 70), (-13, 71), H(21, 18, 10), RF, 19.5, lake)
        self.row('plyazhnaya', -1, (-82.6, 64), (-117.5, 65), H(7, 15), SF, 18.5, lake, margin=0.9)
        # new quarter
        self.row('ring', -1, (18.4, 70), (64.6, 67.5), H(31, 32, 33), RF, 19.6, new, axis=(0.0, -1))
        self.row('ring', 1, (-11.5, 71), (66, 68), H(34, 35, 36, 37, 38), RF, 19.0, new)
        self.row('novaya', -1, (82, 62), (113.4, 62), H(39, 40), SF, 18.0, new)
        self.row('novaya', 1, (82.2, 62), (114.4, 62), H(41, 42), SF, 19.0, new)
        self.row('kedrovaya', -1, (126, 48.0), (126, 110.5), H(43, 44, 45, 46), SF, 17.6, new, axis=(1, 0))
        self.row('kedrovaya', 1, (116, 89.8), (116, 120.8), H(47, 48), SF, 17.8, new, axis=(-1, 0))

    PUBS = [('pub_hall', 0, -22.0, 0, 'plaza'), ('pub_inn', -16.35, -16.75, PI / 4, 'plaza'), ('pub_cafe', 17.6, -18.6, -PI / 4, 'plaza'),
            ('pub_bakery', 23.2, 7.5, -PI / 2, 'plaza'), ('pub_flowers', -23.2, 7.5, PI / 2, 'plaza'),
            ('pub_shop', 42, -9.4, 0, 'torg'), ('pub_post', 60, -9.4, 0, 'torg'), ('pub_clinic', 44, 1.8, PI, 'torg'), ('pub_police', 61, 1.8, PI, 'torg'),
            ('pub_garage', 58.7, -37, PI, 'ring'), ('pub_school', 88, -20, -PI / 2, 'ring'), ('pub_farm', 88, 4.5, -PI / 2, 'ring')]

    def make_pubs(self):
        names = dict(plaza='Центральная площадь', torg='Торговая улица', ring='Кольцевая улица')
        k = dict(plaza=0, torg=0, ring=100)
        for bid, fx, fz, rot, where in self.PUBS:
            q = self.P.site(bid)
            dd = q['clear']['front'] + q['d'] / 2
            x, z = fx - math.sin(rot) * dd, fz - math.cos(rot) * dd
            lat = (q['clear']['left'] - q['clear']['right']) / 2
            x, z = l2w(x, z, rot, lat, 0)
            env = self.g.obb(*l2w(x, z, rot, -lat, (q['clear']['front'] - q['clear']['back']) / 2), (q['w'] + q['clear']['left'] + q['clear']['right']) / 2, (q['d'] + q['clear']['front'] + q['clear']['back']) / 2 - 0.1, rot)
            h = self.g.hit(env, ('road', 'path', 'water', 'lot', 'bld'))
            if h:
                self.warn.append(f'{bid} envelope hits {h}')
            k[where] += 1
            self.place_building(bid, x, z, rot, f'{names[where]}, {k[where]}', str(k[where]))
            a, d = self.door_out(bid, -0.2), self.door_pt(bid)
            to = {'plaza': None, 'torg': self.torg, 'ring': self.ring}[where]
            fw = (math.sin(rot), math.cos(rot))
            if to is None:
                self.road(f'path_{bid}', 'path', 'cobble', 2.4, [(a[0] + fw[0] * 2.4, a[1] + fw[1] * 2.4), a, d])
            else:
                dd, s = to.near(*a)
                n = dd - (2.9 if where == 'torg' else 5.1)
                self.road(f'path_{bid}', 'path', 'cobble' if where == 'torg' else 'slab', 2.4, [(a[0] + fw[0] * n, a[1] + fw[1] * n), a, d])

    # ---- 5. public places
    def lamp(self, x, z, kind='lamp_park', rot=0.0):
        return self.prop(kind, x, z, rot, force=False, m=0.05)

    def make_plaza(self):
        cx, cz = self.PLAZA
        P = lambda r, deg: (cx + math.sin(math.radians(deg)) * r, cz + math.cos(math.radians(deg)) * r)
        self.prop('fountain_main', cx, cz, 0)
        for k in range(8):  # flower ring with openings on the axes and diagonals
            deg = 22.5 + 45 * k
            x, z = P(4.9, deg)
            self.tend(x, z, 0.55, math.radians(deg), False, self.bed(x, z, ('mixed', 'rose', 'warm', 'spring')[k % 4], w=2.1, d=1.0, rot=math.radians(deg)))
        for deg, pal in ((38, 'mixed'), (-38, 'spring')):  # raised round beds towards the river
            x, z = P(12.6, deg)
            self.tend(x, z, 2.0, math.radians(deg + 180), False, self.bed(x, z, pal, r=2.0))
            self.bush('flowering', x, z, 1.1, force=True)
        for deg in (62, -62, 118, -118):
            x, z = P(11.2, deg)
            self.prop('bench', x, z, math.radians(deg + 180))
        for deg in (12, -12):
            x, z = P(15.2, deg)
            self.prop('bench', x, z, math.radians(deg))  # facing the river
        for deg in (28, -28, 74, -74, 106, -106, 152, -152):
            x, z = P(14.6, deg)
            self.prop('lamp_street', x, z, math.radians(deg + 180))
        for deg, sp in ((135, 'linden'), (-135, 'linden'), (47, 'maple'), (-47, 'maple')):  # trees in round planters
            x, z = P(17.6 if abs(deg) < 90 else 14.8, deg)
            self.bed(x, z, 'spring', r=1.15)
            self.tree(sp, x, z, 0.95, force=True)
        self.prop('market_stall', *P(16.8, -77), math.radians(-77 + 180), params=dict(goods='vegetables', color='#c8402f', color2='#f6ead2'))
        self.prop('crate_stack', *P(19.0, -87), PI / 2)
        self.prop('barrel', *P(17.6, -70.5))
        self.prop('flower_cart', *P(16.8, -58), math.radians(-60 + 180))
        self.prop('kiosk', *P(17.0, 66), math.radians(66 + 180), params=dict(goods='icecream', color='#3f7f8c', color2='#f6ead2'))
        q = self.bld['pub_hall']
        zf = q['site']['d'] / 2 + q['site']['clear']['front']
        self.prop('notice_board_out', *l2w(q['x'], q['z'], q['rot'], q['door'][0] + 3.1, zf + 0.15), q['rot'], id='board_hall', params=dict(text='Объявления губернатора'), label='Прочитать объявления')
        self.prop('clock_post', *P(15.6, 197), 0)
        self.prop('signpost', *P(12.8, 90), 0, params=dict(arms=['Торговая ул.', 'Парк', 'Озеро', 'Ферма']))
        self.prop('post_box', *l2w(q['x'], q['z'], q['rot'], q['door'][0] - 3.1, zf + 0.2), q['rot'])
        self.prop('hand_cart', *P(17.6, 54), math.radians(54 + 90), params=dict(load='flowers'))
        self.prop('barrel', *P(17.8, 79.5))
        self.prop('barrel', *P(17.0, 77.5))
        for deg in (146, -146):
            self.prop('planter', *P(17.4, deg))
        self.prop('bin', *P(13.0, 66))
        self.prop('bin', *P(13.0, -66))
        self.prop('fountain_small', *P(12.6, -150))
        # cafe terrace
        for lx in (-5.9, -2.5, 2.5, 5.9):
            self.cafe_spot('pub_cafe', lx, ('#b8412e', '#f4e7cd'))
        for lx in (-5.4, -1.6, 6.9):
            self.cafe_spot('pub_inn', lx, ('#3d6b8c', '#f4e7cd'))

    def try_path(self, id, pts, width, surface, name=''):
        ln = Line(catmull(pts, False, 1.8))
        for i in range(int(ln.len / 0.5)):
            if self.g.hit(self.g.circle(*ln.at(i * 0.5), width / 2 + 0.25), ('bld', 'lot', 'solid', 'fence', 'water')):
                self.warn.append(f'{id} skipped')
                return
        self.path(id, pts, width, surface, name)

    def make_shortcuts(self):
        self.plaza_area('torg_north', 'cobble', poly=[(34.5, -9.6), (70.6, -9.4), (70.6, -6.4), (34.5, -6.7)])
        self.plaza_area('torg_south', 'cobble', poly=[(37.0, -1.3), (70.6, -1.0), (70.6, 1.9), (37.0, 1.9)])
        self.try_path('hall_west', [(-12.5, -46.0), (-12.2, -40), (-10.6, -32), (-9.5, -25), (-9.4, -20.6)], 1.6, 'cobble', 'Ратушный переулок')
        self.try_path('hall_east', [(11.6, -36.6), (11.8, -31), (10.5, -25), (9.6, -20.4)], 2.0, 'cobble', 'Ратушный переулок')
        self.try_path('bakery_lane', [(36.2, -1), (36.2, 6), (36.1, 13), (35.4, 19.8)], 1.7, 'cobble', 'Пекарский переулок')

    def cafe_spot(self, bid, lx, par):
        q = self.bld[bid]
        if abs(lx - q['door'][0]) < 1.9:
            return
        for dz in (1.75, 2.2, 2.7, 3.2):
            x, z = l2w(q['x'], q['z'], q['rot'], lx, q['site']['d'] / 2 + q['site']['clear']['front'] + dz)
            blk = tuple(k for k in BLOCK if k != 'path')
            if self.g.hit(self.g.circle(x, z, 1.45), blk):
                continue
            if self.table_set(x, z, q['rot'] + PI / 4, 4, parasol=par, force=True):
                return

    def make_river(self):
        rv = self.river
        rnd = random.Random(77)
        # rails, flowers and boulders on both banks
        s = 0.0
        while s < rv.len:
            x, _ = rv.at(s)
            for sd in (-1, 1):
                if -74 < x < 75 or rnd.random() < 0.5:
                    d = self.hw(s) + rnd.uniform(-0.5, 0.0)
                    p = rv.off(s + rnd.uniform(-.4, .4), sd * d)
                    self.rock(*p, rnd.uniform(0.75, 1.4), water_ok=True)
            s += rnd.uniform(1.7, 2.9)
        for sd, sa, sb in ((-1, -62, 66), (1, -62, 66)):  # low wooden rail between embankment and bank, broken at bridges
            s = rv.near(sa, 29)[1]
            send = rv.near(sb, 29)[1]
            while s < send:
                L = 4.2
                a, b = rv.off(s, sd * (self.hw(s) + 1.75)), rv.off(s + L, sd * (self.hw(s + L) + 1.75))
                if not self.g.hit(self.g.seg(a, b, 0.7), ('deck', 'solid')) and not self.g.hit(self.g.seg(a, b, 0.35), ('path', 'road')):
                    self.fence('wood', a, b, 0.9)
                s += L + (0.35 if rnd.random() < 0.7 else 1.6)
        s = rv.near(-70, 29)[1]
        k = 0
        while rv.at(s)[0] < 72:  # flowers along the rails
            for sd in (-1, 1):
                p = rv.off(s, sd * (self.hw(s) + 1.12))
                t = rv.tan(s)
                rot = math.atan2(-t[1], t[0])
                if k % 2 == (sd > 0):
                    self.bed(*p, ('mixed', 'spring', 'warm', 'rose')[k % 4], w=2.4, d=0.6, rot=rot, force=False, m=0.02)
                else:
                    self.bush(('flowering', 'round')[k % 2], *p, rnd.uniform(0.75, 1.0))
            k += 1
            s += 3.1
        # promenade furniture
        s = rv.near(-68, 29)[1]
        k = 0
        while rv.at(s)[0] < 72:
            n = rv.tan(s)
            rn = math.atan2(-n[1], n[0])  # towards south bank
            x = rv.at(s)[0]
            if k % 2 == 0:
                q = rv.off(s, -(self.hw(s) + 5.95 if abs(x) > 22 else self.hw(s) + 2.2))
                self.prop('lamp_park', *q, rn, force=False, m=0.02, block=tuple(b for b in BLOCK if b not in ('path',)))
                q = rv.off(s + 4, self.hw(s + 4) + 2.35)
                self.prop('lamp_park', *q, rn + PI, force=False, m=0.02, block=tuple(b for b in BLOCK if b not in ('path', 'road')))
            elif abs(x) > 22:
                q = rv.off(s, -(self.hw(s) + 6.05))
                self.prop('bench', *q, rn, force=False, m=0.0, block=tuple(b for b in BLOCK if b not in ('path',)))
            if k % 5 == 3:
                q = rv.off(s + 2, -(self.hw(s) + 5.9))
                self.prop('bin', *q, 0, force=False)
            s += 6.2
            k += 1
        px, pz = self.pier_town
        self.prop('fishing_spot', px - 1.15, pz - 2.55, PI, y=0.12)
        self.prop('fishing_spot', px + 0.6, pz - 2.55, PI, y=0.12)
        self.prop('bucket', px - 1.7, pz - 1.5, 0, y=0.12)
        self.prop('crate_stack', px + 1.35, pz + 0.2, PI / 2, y=0.12)
        self.prop('boat', px + 3.7, pz - 0.6, 0.12, y=-0.4)

    def make_square(self):
        """little riverside garden south of the hero bridges"""
        for id, x in (('bridge_path_w', -15.5), ('bridge_path_e', 16.5)):
            z0 = self.river.off(self.river.near(x, 28)[1], self.hw(self.river.near(x, 28)[1]) + 4.5)[1]
            self.path(id, [(x, z0), (x * 0.985, 46), (x * 0.96, 56), (x * 0.98, 64.8)], 2.4, 'cobble', 'Речной сквер')
        self.plaza_area('square_court', 'cobble', c=(0, 53.0), r=5.6)
        self.path('square_a', [(-15.2, 53), (-9, 52.2), (-4, 53)], 2.0, 'cobble')
        self.path('square_b', [(15.8, 53), (9, 53.8), (4, 53)], 2.0, 'cobble')
        self.path('square_c', [(0, 49), (0.6, 43), (0, 38.2)], 2.0, 'cobble')
        self.prop('bandstand', 0, 59.6, PI, params=dict(use='music'))
        for a in (-1, 1):
            self.prop('bench', a * 4.6, 50.0, math.atan2(-a * 4.6, 9.6))
            self.prop('bench', a * 4.95, 54.6, math.atan2(-a * 4.95, 5.0))
            self.tend(a * 7.6, 47.4, 1.7, 0, False, self.bed(a * 7.6, 47.4, 'rose', r=1.7))
            self.tend(a * 8.2, 58.8, 1.5, PI, False, self.bed(a * 8.2, 58.8, 'mixed', r=1.5))
            self.lamp(a * 2.0, 46.8)
            self.lamp(a * 6.3, 53.0 + a * 1.6)
        self.bed(-6.6, 42, 'spring', w=5.5, d=1.6)
        self.bed(7.0, 42, 'warm', w=5.5, d=1.6)
        self.tree('willow', -10.6, 43.6, 0.95)
        self.tree('cherry', 11.4, 44.4, 1.05)
        self.tree('cherry', -11.0, 57.5, 1.0)
        self.tree('linden', 11.6, 57.9, 1.0)
        self.prop('statue', 9.8, 49.6, -PI / 2, params=dict(text='Основателям города'), force=False)

    def make_park(self):
        self.path('park_loop', [(-14, -62.6), (-27, -64.2), (-42, -68), (-48.6, -79), (-43, -92), (-29, -97), (-11, -95.4), (-3.5, -85), (-5.5, -71)], 2.4, 'gravel', 'Парковая аллея', closed=True)
        self.path('park_gate', [(-14, -56.2), (-14, -62.6)], 3.2, 'slab', 'Вход в парк')
        self.path('park_pondwalk', [(-27.5, -64.2), (-29, -70), (-29, -76)], 1.8, 'gravel')
        self.path('park_pondwalk2', [(-29, -86), (-29, -91), (-29, -97)], 1.8, 'gravel')
        self.path('park_gazebo', [(-6, -71), (-12.5, -73.5), (-13.6, -80), (-12, -88), (-8.6, -92)], 1.8, 'gravel')
        self.prop('arch_gate', -14, -58.6, 0, params=dict(text='Парк'))
        for a in (-1, 1):
            self.fence('hedge', (-14 + a * 1.75, -58.6), (-14 + a * 12, -58.8), 1.0)
            self.prop('bench', -14 + a * 2.6, -60.0 if a < 0 else -60.0, -a * PI / 2, force=False)
        self.prop('gazebo', -9.0, -80.6, -PI / 2)
        self.path('gazebo_in', [(-13.4, -80.6), (-11.4, -80.6)], 1.6, 'gravel')
        for a in (-1, 1):
            self.prop('bench', -8.6, -80.6 + a * 1.35, 0 if a < 0 else PI, y=0.15)
        # chess court
        self.plaza_area('chess_court', 'slab', c=(-38.4, -72.6), r=3.6)
        for x, z, r in ((-39.8, -73.9, 0.5), (-36.6, -72.3, -0.6), (-39.2, -70.6, 0.1)):
            self.prop('chess_table_out', x, z, r)
        self.prop('bench', -43.6, -72.4, 1.1, force=False)
        # formal garden behind the playground
        self.plaza_area('rose_court', 'slab', c=(7.2, -92), r=3.3)
        self.path('rose_a', [(-6.0, -89), (0.5, -91), (4.5, -92)], 1.8, 'slab')
        self.path('rose_b', [(7.2, -89), (7.2, -84), (5, -79)], 1.8, 'slab')
        self.prop('statue', 7.2, -92, 0, params=dict(text='Садовнику'))
        for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            self.bed(7.2 + a * 4.3, -92 + b * 4.2, 'rose' if a * b > 0 else 'cool', w=3.0, d=3.0)
            self.bush('topiary', 7.2 + a * 2.05, -92 + b * 3.6, 1.0)
            self.bush('topiary', 7.2 + a * 3.7, -92 + b * 1.85, 1.0)
        self.fence('hedge', (13.6, -99.2), (13.6, -85.0), 1.2)
        self.fence('hedge', (0.6, -99.2), (13.6, -99.2), 1.2)
        self.prop('bench', 11.9, -92, -PI / 2)
        self.prop('bench', 7.2, -97.2, 0)
        for x, z, rr, pal in ((-18.4, -69.6, 1.4, 'spring'), (-9.0, -61.2, 1.4, 'rose'), (-20.2, -61.2, 1.4, 'mixed'), (-23.6, -68.8, 1.2, 'warm')):
            self.tend(x, z, rr, 0.4, True, self.bed(x, z, pal, r=rr, force=False))
        # playground
        self.fence('picket', (-0.6, -77.8), (3.9, -77.8), 0.9)
        self.fence('picket', (6.1, -77.8), (15.6, -77.8), 0.9)
        self.fence('picket', (15.6, -77.8), (15.6, -59.4), 0.9)
        self.fence('picket', (15.6, -59.4), (6.4, -59.4), 0.9)
        self.fence('picket', (4.2, -59.4), (-0.6, -59.4), 0.9)
        self.fence('picket', (-0.6, -59.4), (-0.6, -67.6), 0.9)
        self.fence('picket', (-0.6, -70.0), (-0.6, -77.8), 0.9)
        self.path('play_in', [(-5.4, -69.5), (-2.5, -68.9), (1.0, -68.8)], 2.0, 'slab')
        self.path('play_in2', [(5.3, -56.4), (5.3, -59.4), (5.2, -62)], 2.0, 'slab')
        self.path('play_in3', [(5, -79), (5, -77.5), (5, -75.5)], 1.8, 'slab')
        self.prop('swing_set', 3.0, -72.6, 0)
        self.prop('slide', 13.2, -65.4, 0)
        self.prop('climber', 9.6, -74.4, 0)
        self.prop('sandbox', 9.4, -63.2, 0)
        self.prop('carousel', 8.0, -69.0, 0)
        self.prop('seesaw', 3.0, -65.0, 0.2)
        self.prop('spring_horse', 13.4, -70.4, 0.5)
        self.prop('spring_horse', 13.2, -73.2, -0.4)
        self.prop('bench', 1.6, -61.0, 0)
        self.prop('bench', 12.6, -61.0, 0)
        self.prop('bin', 3.6, -60.4)
        self.lamp(0.6, -67.0), self.lamp(14.6, -68.2), self.lamp(6.8, -60.4), self.lamp(6.9, -76.8)
        # picnic lawn at the back
        for x, z, r in ((-36.5, -92.4, 0.3), (-21.4, -91.6, -0.2)):
            self.prop('picnic_table', x, z, r, force=False)
        self.prop('bench', -31.6, -73.6, PI, force=False, m=0)
        self.prop('bench', -26.4, -73.8, PI, force=False, m=0)
        self.prop('bench', -31.8, -89.2, 0, force=False, m=0)
        self.prop('birdhouse', -46, -63.6), self.prop('birdhouse', -17.5, -90.0)
        # benches and lamps along the loop
        ln = self.lines['park_loop']
        for k in range(12):
            s = ln.len * (k + 0.4) / 12
            t = ln.tan(s)
            x, z = ln.off(s, 1.55)
            self.lamp(x, z, 'lamp_park')
            if k % 2:
                x, z = ln.off(s + 4.0, 1.75)
                self.prop('bench', x, z, math.atan2(t[1], -t[0]), force=False, m=0, block=tuple(b for b in BLOCK if b != 'path'))
        for x, z in ((-12, -76.2), (-15.2, -84.6), (-27.2, -68.5), (-30.8, -93.5), (-15.9, -57.4), (3, -88.6), (-34.6, -69.4)):
            self.lamp(x, z)

    def tend(self, x, z, r, rot=0.0, work=False, bid=None):
        """care spot at a public flower bed; `work` makes it a gardener station of the park"""
        if not bid:
            return
        for k in range(16):
            a = rot + ((k + 1) // 2) * (PI / 8) * (1 if k % 2 else -1)
            ax, az = x + math.sin(a) * (r + 0.5), z + math.cos(a) * (r + 0.5)
            if not self.g.hit(self.g.circle(ax, az, 0.43), HARD):
                self.interact('garden', 'Ухаживать за клумбой', ax, az, a + PI, bid, [dict(x=R3(ax), y=0, z=R3(az), rotY=R3(norm_a(a + PI)), pose='stand')], (['work'] if work else []) + ['garden', 'water', 'flowers'])
                return

    def make_memorial(self):
        cx, cz = -62.0, -88.0
        self.path('memorial_path', [(-45.6, -89), (-50, -88.6), (-55.5, -88), (-58.5, -88)], 1.8, 'gravel', 'Сад памяти')
        self.plaza_area('memorial_court', 'gravel', poly=[(-68.4, -93.0), (-56.4, -93.0), (-56.4, -83.0), (-68.4, -83.0)])
        self.fence('hedge', (-69, -93.6), (-55.8, -93.6), 1.0)
        self.fence('hedge', (-69, -82.4), (-55.8, -82.4), 1.0)
        self.fence('hedge', (-69, -93.6), (-69, -82.4), 1.0)
        self.fence('hedge', (-55.8, -93.6), (-55.8, -89.5), 1.0)
        self.fence('hedge', (-55.8, -86.5), (-55.8, -82.4), 1.0)
        self.prop('arch_gate', -55.8, -88, PI / 2, params=dict(text='Сад памяти'))
        self.memorial_slots = []
        k = 0
        for row in range(3):
            for i in range(5):
                x, z = -67.6 + row * 2.6, -91.6 + i * 1.8 + (0 if i < 2 else 0)
                if k < 4 and row == 0:
                    self.prop('memorial_stone', x, z, PI / 2, params=dict(text=('Основателям острова', 'Мастеру мостов', 'Старому смотрителю', 'Всем, кто был с нами')[k]))
                    k += 1
                else:
                    self.memorial_slots.append(dict(x=R3(x), z=R3(z), rotY=R3(PI / 2)))
                    self.g.mark('keep', self.g.circle(x, z, 0.5))
        self.prop('bench', -58.0, -91.6, -PI / 2)
        self.prop('bench', -58.0, -84.4, -PI / 2)
        self.lamp(-57.2, -90.0), self.lamp(-57.2, -86.0)
        self.w['memorial'] = dict(poi='poi_memorial', slots=self.memorial_slots)

    def make_pockets(self):
        # old orchard between the garden quarter and the ring
        self.path('orchard', [(70.5, -55.2), (78, -50.8), (88, -49.0), (97.5, -45.2)], 1.7, 'gravel', 'Старый сад')
        for i, (x, z) in enumerate(((70, -58.4), (74.5, -57.0), (79, -55.6), (84, -54.8), (89, -54.0), (94, -53.0), (98.4, -51.2), (82, -46.6), (87.4, -45.2), (76, -48.2), (98.2, -57.4), (93.6, -57.4))):
            self.tree(('apple', 'cherry')[i % 2], x, z, 0.95 + 0.05 * (i % 3), block=BLOCK + ('lot',))
        self.prop('well', 80.6, -52.6, 0, force=False)
        self.prop('bench', 86.0, -51.2, 0.1, force=False)
        self.prop('bench', 91.8, -45.9, PI + 0.3, force=False)
        self.prop('beehive', 96.4, -55.0, PI, force=False), self.prop('beehive', 94.8, -55.4, PI, force=False)
        self.lamp(75.4, -54.2), self.lamp(90.4, -50.2)
        # corner garden of the new quarter
        self.path('corner_se', [(70.8, 46.0), (68.4, 50.5), (69.6, 56.5)], 1.5, 'slab')
        self.prop('bench', 66.9, 49.4, PI / 2, force=False)
        self.prop('fountain_small', 66.6, 53.2, PI / 2, force=False)
        self.bed(66.4, 45.0, 'mixed', r=1.3, force=False)
        # meadow by the west grove
        self.prop('picnic_table', -112.4, 1.4, 0.4, force=False)
        self.prop('bench', -114.6, -6.4, -PI / 2, force=False)
        self.prop('picnic_table', -107.2, 5.6, -0.3, force=False)
        self.prop('birdhouse', -110.4, -4.0, force=False)

    def make_forest(self):
        self.trail = self.path('trail', [(-117.8, -39.2), (-119.6, -47), (-117.4, -57), (-111.4, -66), (-101, -72.5), (-92, -74), (-83, -70.5), (-76, -75), (-72, -80), (-72, -87), (-71, -96.4), (-60, -97.2), (-49, -95), (-42, -93.2)], 1.6, 'dirt', 'Лесная тропа')
        self.path('trail_view', [(-111.4, -66), (-108.6, -71), (-104.8, -75.2)], 1.6, 'dirt')
        self.path('trail_camp', [(-92, -74), (-90, -79), (-88, -82.5)], 1.6, 'dirt')
        self.plaza_area('viewpoint', 'slab', c=(-103.6, -76.4), r=3.4)
        # timber overlook reaching past the cliff edge
        va = rot_to(-103.6, -76.4, -106.6, -79.8)
        vx, vz, vl = -103.6 + math.sin(va) * 4.0, -76.4 + math.cos(va) * 4.0, 7.0
        self.pier('pier_view', vx, vz, va, 3.6, vl, 0.12, land=0.8)
        self.view = (vx, vz, va)
        self.prop('viewpoint_scope', *l2w(vx, vz, va, 0.9, vl / 2 - 0.55), va, y=0.12)
        self.prop('bench', *l2w(vx, vz, va, -1.3, 0.6), va + PI / 2, y=0.12)
        self.prop('bench', -101.6, -74.4, va, force=False, m=0, block=tuple(b for b in BLOCK if b != 'path'))
        self.prop('signpost', -108.6, -65.0, 0.6, params=dict(arms=['Смотровая площадка', 'Парк', 'Лесная ул.']))
        self.plaza_area('camp', 'dirt', c=(-87.4, -84.8), r=3.4)
        self.prop('campfire', -87.4, -84.8)
        for a in (60, 180, 270):
            r = math.radians(a)
            self.prop('log', -87.4 + math.sin(r) * 2.6, -84.8 + math.cos(r) * 2.6, r + PI)
        self.prop('tent', -83.0, -88.4, -0.7, params=dict(color='#5b7f4a'))
        self.prop('woodpile', -92.2, -87.2, 0.9, force=False)
        for s in (20, 48, 72, 100):
            x, z = self.trail.off(s, 1.35)
            self.lamp(x, z)
        self.prop('birdhouse', -97, -69.6), self.prop('birdhouse', -78.6, -84)
        self.prop('bench', *self.trail.off(58, -1.5), math.atan2(self.trail.tan(58)[1] * -1, self.trail.tan(58)[0]) , force=False)

    def make_forage(self):
        # mushrooms on fallen logs and wild herbs near the forest paths; ids carry the crop name
        rnd = random.Random(616)
        ln = self.trail
        blk = BLOCK + ('lot',)
        need = {'mushroom': 6, 'herb': 5}
        for t in range(600):
            k = 'mushroom' if need['mushroom'] else 'herb'
            if not need[k]:
                break
            s = rnd.uniform(14, ln.len - 14)
            x, z = ln.off(s, rnd.choice((-1, 1)) * rnd.uniform(2.6, 6.0))
            if any(abs(x - a) < 6 and abs(z - b) < 6 for a, b in getattr(self, 'forage', [])):
                continue
            px, pz = ln.at(ln.near(x, z)[1])
            rot = rot_to(x, z, px, pz)
            ax, az = x + math.sin(rot) * (0.72 if k == 'mushroom' else 1.05), z + math.cos(rot) * (0.72 if k == 'mushroom' else 1.05)
            if self.g.hit(self.g.circle(ax, az, 0.43), HARD):
                continue
            if k == 'mushroom':
                ref = self.can('log', x, z, rot, block=blk) and self.prop('log', x, z, rot, params=dict(mushrooms=True), noint=True)
            else:
                ref = self.bush('flowering', x, z, 0.95, block=blk)
            if not ref:
                continue
            self.forage = getattr(self, 'forage', []) + [(x, z)]
            need[k] -= 1
            self.interact('pick', 'Собрать грибы' if k == 'mushroom' else 'Собрать травы', ax, az, rot + PI, ref, [dict(x=R3(ax), y=0, z=R3(az), rotY=R3(norm_a(rot + PI)), pose='stand')],
                          ['pick', 'food', k], id=f'{k}_{ref}')

    def make_lake(self):
        # shore walk: ring -> north shore -> forest edge
        self.path('shore_n', [(-81.0, 11.6), (-90, 11.8), (-100, 11.8), (-111, 12.4), (-117.5, 5), (-118.2, -10), (-117.2, -28.6)], 1.7, 'gravel', 'Озёрная тропа')
        self.path('shore_e', [(-81.4, 37.5), (-83.0, 44), (-88.3, 51.4), (-93.0, 56.5), (-97, 61.5)], 1.9, 'slab', 'Озёрная тропа')
        self.path('shore_pier', [(-88.3, 51.4), (-90.2, 50.7)], 2.6, 'slab')
        cx, cz, rot, L = self.pier_lake
        for lx, lz, r in ((0.55, L / 2 - 0.6, 0), (-0.95, L / 2 - 0.6, 0), (-1.05, 2.0, -PI / 2), (1.05, -0.6, PI / 2)):
            x, z = l2w(cx, cz, rot, lx, lz)
            self.prop('fishing_spot', x, z, rot + r, y=0.12)
        x, z = l2w(cx, cz, rot, -1.0, -1.4)
        self.prop('bench', *l2w(cx, cz, rot, 1.12, 3.4), rot - PI / 2, y=0.12)
        self.prop('bucket', *l2w(cx, cz, rot, -1.3, 3.0), 0, y=0.12)
        self.prop('crate', *l2w(cx, cz, rot, -1.15, -1.9), rot, y=0.12)
        self.prop('boat', *l2w(cx, cz, rot, 2.7, 1.0), rot + 0.1, y=-0.4)
        self.prop('boat', *l2w(cx, cz, rot, -2.8, 5.2), rot + PI - 0.15, y=-0.4)
        # beach
        for x, z, c1 in ((-101, 54.6, '#d8553c'), (-106.5, 54.4, '#3f7fa8'), (-112, 53.6, '#e0a93b')):
            self.prop('parasol', x, z, 0, params=dict(color=c1, color2='#fbf3df'))
            self.prop('bench', x + 1.5, z + 0.9, PI + 0.1, force=False)
        self.prop('picnic_table', -114.4, 58.0, 0.2, force=False)
        self.prop('kiosk', -103.4, 59.2, PI, params=dict(goods='drinks', color='#d8553c', color2='#fbf3df'), force=False)
        self.prop('bbq', -95.0, 58.0, 0.8, force=False)
        self.prop('bin', -99.6, 57.4, force=False)
        self.prop('fountain_small', -95.6, 53.4, force=False)
        # lookouts on the north shore
        for x, z, r in ((-94.5, 13.6, 0.0), (-103.6, 13.7, 0.1)):
            self.prop('bench', x, z, r, force=False, m=0)
        for x, z in ((-84.5, 13.0), (-99.4, 12.4), (-110, 12.7), (-116.2, 1), (-119.6, -14), (-85.2, 41.8), (-90.2, 56.6), (-95.6, 59.8), (-108.8, 57.6)):
            self.lamp(x, z)
        self.prop('hydrant', -83.4, 58.2, force=False)

    def make_parking(self):
        def stalls(id, x0, z0, n, dx, rot, cars, w=2.6, d=5.0):
            for i in range(n):
                x, z = x0 + i * dx, z0
                self.w['parkings'].append(dict(id=f'{id}_{i + 1}', x=R3(x), z=R3(z), rotY=R3(rot), w=w, d=d))
                if i in cars:
                    k, col = cars[i]
                    self.prop(k, x, z, rot + (PI if i % 3 == 1 else 0), params=dict(color=col))
        # central parking between the hall and the ring
        self.plaza_area('parking_center', 'asphalt', poly=[(9, -45.0), (31, -45.0), (31, -35.6), (24, -34.4), (9, -34.4)], layer='road')
        stalls('park_c', 16.2, -37.0, 5, 2.75, PI, {0: ('car_sedan', '#a33c32'), 1: ('car_hatch', '#e8e1d2'), 3: ('car_pickup', '#3f6b57')})
        self.plaza_area('parking_beach', 'asphalt', poly=[(-105, 56.8), (-121, 56.8), (-121.5, 68.2), (-105, 68.2)], layer='road')
        stalls('park_b', -108, 59.4, 4, -2.8, 0, {1: ('car_hatch', '#4d86a8'), 3: ('van', '#d9b04c')})
        self.plaza_area('garage_yard', 'asphalt', poly=[(52, -44.9), (69.4, -44.9), (69.4, -37.2), (52, -37.2)], layer='path')

    def make_site(self):
        x0, x1, z0, z1 = 33.5, 50.2, -43.2, -27.2
        gx = 41.4
        for a, b in (((x0, z0), (gx - 1.8, z0)), ((gx + 1.8, z0), (x1, z0)), ((x1, z0), (x1, z1)), ((x1, z1), (x0, z1)), ((x0, z1), (x0, z0))):
            n = max(1, round(dist(a, b) / 2.0))
            for i in range(n):
                c = lerp(a, b, (i + 0.5) / n)
                self.prop('site_fence', *c, math.atan2(-(b[1] - a[1]), b[0] - a[0]), scale=None)
            self.collider('b', (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0.08, dist(a, b) / 2, rot_to(*a, *b), 0, 1.2, 'metal', 'fence', 'site_fence')
            self.g.mark('fence', self.g.seg(a, b, 0.15))
        self.path('site_in', [(gx, -46.0), (gx, -43.2), (gx, -39.4)], 3.2, 'dirt', 'Стройка')
        self.prop('house_frame', 40.6, -31.2, 0)
        self.prop('scaffold', 46.6, -32.0, PI / 2)
        self.prop('crane', 35.6, -40.0, 0.4)
        self.prop('brick_pile', 46.6, -38.6, 0.1)
        self.prop('plank_pile', 46.8, -41.6, PI)
        self.prop('sand_pile', 35.6, -35.6, 1.57, force=False)
        self.prop('cement_mixer', 38.6, -41.2, 0.2, force=False)
        for x, z in ((gx - 2.3, -44.1), (gx + 2.3, -44.1)):
            self.prop('traffic_cone', x, z)

    def make_school(self):
        q = self.bld['pub_school']
        a, b, c, d = 83.9, 125.4, -32.6, -8.2
        door = self.door_out('pub_school')
        gz = door[1]
        self.fence('iron', (a, c), (a, gz - 1.7), 1.1), self.fence('iron', (a, gz + 1.7), (a, d), 1.1)
        self.fence('iron', (a, c), (b - 1.5, c), 1.1)
        self.fence('hedge', (a, d), (b, d), 1.2), self.fence('hedge', (b, d), (b - 1.5, c), 1.2)
        self.w['gates'].append(dict(id='gate_school', x=a, z=R3(gz), rotY=R3(-PI / 2), width=3.4, houseId='pub_school'))
        x0 = q['env'][0] + q['env'][3] + 1.8
        self.plaza_area('school_yard', 'slab', poly=[(x0 + 0.5, -29.5), (x0 + 9, -29.5), (x0 + 9, -12.5), (x0 + 0.5, -12.5)])
        side = q['env'][1] + q['env'][2] + 1.3
        self.path('school_walk', [(86.0, gz + 1.0), (86, side), (x0 - 1, side), (x0 + 1.5, side - 0.6)], 1.8, 'slab', smooth=False)
        yx = x0 + 4.8
        nb = tuple(k for k in BLOCK if k != 'path')
        for kind, x, z, rot in (('climber', yx + 2.2, -27.0, 0), ('swing_set', yx - 2.0, -27.8, 0), ('seesaw', yx + 1.8, -22.6, 0.3), ('bench', yx - 3.5, -23.0, PI / 2), ('bench', yx - 3.5, -17.0, PI / 2),
                                ('picnic_table', yx + 2.4, -16.4, 0), ('fountain_small', yx - 1.8, -13.9, 0), ('flag_pole', 85.4, gz - 3.2, 0), ('bike_rack', 85.6, gz - 6.0, PI / 2), ('notice_board_out', 85.2, gz - 9.0, PI / 2),
                                ('bench', yx + 9.6, -24.6, -PI / 2), ('bench', yx + 9.6, -15.0, -PI / 2), ('climber', yx + 8.4, -29.4, 0)):
            self.prop(kind, x, z, rot, force=False, block=nb, m=0.05)
        for x, z, sp in ((yx + 7.6, -20.0, 'oak'), (yx + 11.2, -28.2, 'maple'), (yx + 11.0, -11.4, 'linden'), (yx + 6.4, -10.8, 'birch'), (91.5, -30.4, 'linden'), (100.2, -30.3, 'maple'), (yx + 12.4, -20.4, 'birch')):
            self.tree(sp, x, z, 0.95)
        for x, z in ((85.0, gz - 2.2), (85.0, gz + 2.2), (yx + 5.0, -20.0), (yx - 4.2, -25.4), (yx + 4.4, -11.9)):
            self.lamp(x, z)
        self.school_yard = (yx, -19.5)

    def make_farm(self):
        q = self.bld['pub_farm']
        gz = self.door_out('pub_farm')[1]
        ex1 = q['env'][0] + q['env'][3]
        a, b, c, d = 83.9, 126.6, -6.8, 23.6
        side = q['env'][1] + q['env'][2] + 2.0
        self.fence('wood', (a, c), (a, gz - 1.6), 1.0), self.fence('wood', (a, gz + 1.6), (a, side - 1.8), 1.0), self.fence('wood', (a, side + 1.8), (a, d - 2), 1.0)
        self.fence('wood', (a, c), (b, c), 1.0)
        self.fence('wood', (a, d - 2), (104, d), 1.0), self.fence('wood', (104, d), (b, d), 1.0), self.fence('wood', (b, d), (b, c), 1.0)
        self.w['gates'].append(dict(id='gate_farm', x=a, z=R3(gz), rotY=R3(-PI / 2), width=3.2, houseId='pub_farm'))
        self.w['gates'].append(dict(id='gate_farm_lane', x=a, z=R3(side), rotY=R3(-PI / 2), width=3.6, houseId='pub_farm'))
        self.path('farm_lane', [(81.6, side), (a, side), (92, side), (ex1 + 3, side - 0.4), (ex1 + 6.0, 6), (ex1 + 6.2, -1.6), (113, -3.8), (117.2, -3.6)], 2.6, 'dirt', 'Фермерский двор')
        fx = ex1 + 9.5
        self.fields = []
        for i in range(5):
            for j in range(2):
                x, z = fx + i * 2.2, 3.4 + j * 7.4
                crop = ('wheat', 'cabbage', 'carrot', 'corn', 'pumpkin')[i]
                self.prop('crop_row', x, z, 0, params=dict(crop=crop))
                self.fields.append((x, z))
                self.interact('field', 'Работать в поле', x + 1.1, z, -PI / 2, self.w['props'][-1]['id'], [dict(x=R3(x + 1.1), y=0, z=R3(z), rotY=R3(-PI / 2), pose='stand')], ['work', 'farm', 'water', 'harvest'])
        self.fence('wood', (fx - 1.4, 18.6), (fx + 8.6, 18.6), 0.9)
        self.prop('scarecrow', fx + 5.4, 7.2 - 0.1)
        self.prop('windmill', 122.6, -2.2, -2.3)
        # animal pen south-west of the fields
        px, pz = ex1 - 1.5, side + 5.0
        pw, pd = 5.2, 2.9
        P = [(px - pw, pz - pd), (px + pw, pz - pd), (px + pw, pz + pd), (px - pw, pz + pd)]
        self.pen = (px, pz)
        self.fence('wood', P[0], (px - 1.1, pz - pd), 0.9), self.fence('wood', (px + 1.1, pz - pd), P[1], 0.9)
        self.fence('wood', P[1], P[2], 0.9), self.fence('wood', P[2], P[3], 0.9), self.fence('wood', P[3], P[0], 0.9)
        self.w['gates'].append(dict(id='gate_pen', x=R3(px), z=R3(pz - pd), rotY=R3(PI), width=2.2, houseId='pub_farm'))
        self.prop('chicken_coop', px + 3.6, pz + 0.6, PI, force=False)
        self.prop('hay_stack', px - 3.6, pz + 1.2, 0, force=False)
        self.prop('barrel', px - 1.8, pz + 2.1, force=False)
        self.prop('tractor', ex1 + 2.6, 0.6, 0.1, force=False)
        self.prop('hay_stack', ex1 + 2.4, -4.4, force=False)
        self.prop('sacks', ex1 + 1.2, 4.2, PI / 2, force=False)
        self.prop('hand_cart', ex1 + 2.6, 8.0, 0.3, force=False)
        self.prop('greenhouse', 122.4, 18.9, 0.0)
        for z in (7.0, 9.4, 11.8):
            self.prop('beehive', 125.4, z, -PI / 2, force=False)
        self.prop('well', ex1 + 8.4, -5.0 + 0.4, 0, force=False)
        self.prop('scarecrow', fx - 1.6, 14.0, force=False)
        for x, z in ((ex1 + 3.9, 4.6), (85.0, side - 2.2), (ex1 + 7.9, 9.4), (117.0, -5.2)):
            self.lamp(x, z)

    def make_bus(self):
        """route: whole ring, right-hand lane, in driving order; stops on the outer side"""
        ln = self.ring
        n = int(ln.len / 3.5)
        self.w['bus']['route'] = [[round(v, 2) for v in ln.off(ln.len * i / n, 1.65)] for i in range(n)]
        self.w['bus']['stops'] = []
        for id, x, z, name in (('busstop_1', -25.5, -50, 'Парк'), ('busstop_2', -77, 47, 'Озеро'), ('busstop_3', 77, -7.4, 'Школа — ферма')):
            s = ln.near(x, z)[1]
            px, pz = ln.off(s, 5.2 + 0.85)
            t = ln.tan(s)
            rot = math.atan2(t[1], -t[0])
            self.prop('bus_stop', px, pz, rot, params=dict(name=name))
            ax, az = ln.off(s + 2.6, 5.75)
            self.prop('bin', *ln.off(s - 2.2, 5.9), 0, force=False)
            self.w['bus']['stops'].append(dict(id=id, x=R3(px), z=R3(pz), rotY=R3(norm_a(rot)), poi=f'poi_{id}', name=name))
            self.poi(f'poi_{id}', 'busstop', f'Остановка «{name}»', *ln.off(s, 4.55), 2.5, 6)

    def make_crossings(self):
        ln = self.ring
        for k, (x, z) in enumerate(((-14, -50), (24.5, -50), (77, -1.2), (-77, -4), (-15.2, 71), (16, 71), (46, -49), (-77, 36.6), (77, 38.6), (-52, 71), (52, 69.5))):
            s = ln.near(x, z)[1]
            px, pz = ln.at(s)
            t = ln.tan(s)
            self.w['crossings'].append(dict(id=f'cross_{k + 1}', x=R3(px), z=R3(pz), rotY=R3(math.atan2(-t[1], t[0])), width=3.0, length=6.6))
            for sd in (-1, 1):
                q = ln.off(s - sd * -2.0 if sd < 0 else s - 2.0, sd * 4.95)
                self.prop('road_sign', *q, math.atan2(-t[0] * sd, -t[1] * sd) if sd > 0 else math.atan2(t[0], t[1]), params=dict(sign='crossing'), force=False, m=0, block=('solid', 'keep', 'bld', 'fence', 'path'))

    # ---- 6. street furniture
    def make_street_furniture(self):
        rnd = random.Random(99)
        # name plates at junctions
        for road, x, z, r in (('ring', -80.2, -38.6, 0.4), ('lesnaya', -81.0, -29.2, 1.2), ('sadovaya', 17.2, -57.0, 0), ('novaya', 82.0, 57.4, -0.5), ('kedrovaya', 115.6, 58.2, -0.4), ('plyazhnaya', -80.6, 58.4, 0.5), ('staraya', -67.6, -8.0, 0.8),
                              ('torgovaya', 70.6, -7.6, -0.8), ('ring', 80.6, -9.2 + 2.6, -1.2), ('embankment_s', -17.6, 38.3, 0), ('torgovaya', 23.4, -7.6, 0), ('staraya', -23.2, -7.8, 0)):
            self.prop('street_sign', x, z, r, params=dict(text=self.road_name(road)), force=False, m=0.02)
        for id, kind, gap in (('ring', 'lamp_street', 17.0), ('lesnaya', 'lamp_street', 14.5), ('sadovaya', 'lamp_street', 16.0), ('novaya', 'lamp_street', 14.0), ('kedrovaya', 'lamp_street', 14.0), ('plyazhnaya', 'lamp_street', 14.0),
                              ('staraya', 'lamp_street', 12.0), ('torgovaya', 'lamp_street', 12.0)):
            ln = self.lines[id]
            r = next(q for q in self.w['roads'] if q['id'] == id)
            off = r['width'] / 2 + r.get('sidewalk', 0) + (0.32 if r.get('sidewalk') else 0.45)
            n = max(2, round(ln.len / gap))
            for i in range(n):
                sd = 1 if i % 2 else -1
                for ds in (0, 1, -1, 2, -2, 3.5, -3.5):
                    s = ln.len * (i + 0.5) / n + ds
                    x, z = ln.off(s, sd * off)
                    t = ln.tan(s)
                    if self.prop(kind, x, z, math.atan2(t[1] * sd, -t[0] * sd), force=False, m=0.03):
                        break
        for x, z in ((14.9, -53.6 - 3.8), (-26.5, -45.0), (68.6, 42.2), (-70.6, 20.8), (77.6 + 5.4, 58)):
            self.prop('hydrant', x, z, force=False)
        # kerb-side cars in quiet streets
        for id, s, sd, k, col in (('sadovaya', 52, 1, 'car_hatch', '#5d8f9e'), ('sadovaya', 78, 1, 'car_sedan', '#c9b27a'), ('lesnaya', 24, 1, 'car_pickup', '#7a4a35'), ('novaya', 24, -1, 'car_sedan', '#5b7d5a'), ('plyazhnaya', 20, -1, 'car_sedan', '#b9b3a6')):
            ln = self.lines[id]
            x, z = ln.off(s, sd * 1.65)
            t = ln.tan(s)
            self.g.mark('carkeep', self.g.circle(x, z, 0.1))
            self.prop(k, x, z, math.atan2(*t) + (0 if sd > 0 else PI), params=dict(color=col))
        for x, z in ((35.5, -8.6), (53.2, -8.6), (53.0, 1.2), (-35.0, -8.0)):
            self.prop('bench', x, z, 0 if z < -4 else PI, force=False)
        for bid, dx in (('pub_shop', 3.4), ('pub_bakery', 3.2), ('pub_flowers', -3.0), ('pub_post', 3.2), ('pub_clinic', 3.0), ('pub_police', -3.0), ('pub_hall', 6.2), ('pub_hall', -6.2), ('pub_inn', 2.6)):
            q = self.bld[bid]
            for lx in (q['door'][0] + dx, q['door'][0] + dx * 0.75, q['door'][0] - dx):
                x, z = l2w(q['x'], q['z'], q['rot'], lx, q['site']['d'] / 2 + q['site']['clear']['front'] + 0.55)
                blk = tuple(b for b in BLOCK if b != 'path')
                kind = dict(pub_shop='crate_stack', pub_flowers='flower_cart', pub_bakery='bench', pub_post='bike_rack', pub_clinic='bench', pub_police='planter', pub_hall='planter', pub_inn='barrel', pub_cafe='planter')[bid]
                if self.prop(kind, x, z, q['rot'], force=False, block=blk, m=0.05):
                    break
        q = self.bld['pub_garage']
        for lx, k, c in ((-6.6, 'van', '#c7cbd0'), (6.6, 'car_hatch', '#8d3b34')):
            x, z = l2w(q['x'], q['z'], q['rot'], lx, q['site']['d'] / 2 + q['site']['clear']['front'] + 3.4)
            self.prop(k, x, z, q['rot'], params=dict(color=c), force=False, block=tuple(b for b in BLOCK if b != 'path'))

    # ---- 7. yards
    def yard_try(self, lot, kind, where, rnd, tries=420, m=0.4, rotmode='in', **kw):
        """find a free place in the yard. where: back|front|side|any; hug: along the fences"""
        q = self.bld[lot['bid']]
        poly = lot['poly']
        for t in range(tries):
            if rotmode == 'fence':
                i = rnd.choice((1, 2, 3) if where != 'front' else (0,))
                a, b = poly[i], poly[(i + 1) % 4]
                L = dist(a, b)
                hd = PSIZE[kind]['d'] / 2 + 0.42
                u = rnd.uniform(1.0, L - 1.0)
                ux, uz = (b[0] - a[0]) / L, (b[1] - a[1]) / L
                nx, nz = -uz, ux
                cx, cz = sum(p[0] for p in poly) / 4, sum(p[1] for p in poly) / 4
                if (cx - a[0]) * nx + (cz - a[1]) * nz < 0:
                    nx, nz = -nx, -nz
                x, z = a[0] + ux * u + nx * hd, a[1] + uz * u + nz * hd
                rot = math.atan2(nx, nz)
                mm = 0.12
                if self.g.hit(self.foot(kind, x, z, rot, 0.66), ('bld', 'solid')):
                    continue
            else:
                u, v = rnd.random(), rnd.random()
                f = lerp(poly[0], poly[1], u)
                k = lerp(poly[3], poly[2], u)
                x, z = lerp(f, k, v)
                rot = {'in': lot['rot'] + rnd.choice((0, PI / 2, -PI / 2, PI)) + rnd.uniform(-.12, .12), 'front': lot['rot'], 'face': math.atan2(q['x'] - x, q['z'] - z)}[rotmode]
                mm = m
            dx, dz = x - q['x'], z - q['z']
            lz = dx * math.sin(q['rot']) + dz * math.cos(q['rot'])
            hd = q['site']['d'] / 2
            if where == 'back' and lz > -hd + 0.5 or where == 'front' and lz < hd * 0.6 or where == 'side' and abs(lz) > hd + 1.5:
                continue
            if kind == 'table':
                r = self.table_set(x, z, rot, 4 if t < 260 else 2, 'garden_table', 'garden_chair', force=False, lot=lot['i'], b=lot['bid'], kind='garden_set', label='Сесть за садовый стол', **kw)
            else:
                r = self.prop(kind, x, z, rot, force=False, lot=lot['i'], b=lot['bid'], m=mm, **kw)
            if r:
                return r
        return None

    PETS = {'house_19': 'Бим', 'house_02': 'Рекс', 'house_13': 'Шарик', 'house_29': 'Жужа'}
    KIDS = {'house_03': ('swing_set', 'sandbox'), 'house_08': ('trampoline',), 'house_18': ('sandbox', 'swing_bench'), 'house_26': ('seesaw',), 'house_04': ('swing_set',), 'house_10': ('trampoline',), 'house_14': ('swing_set',), 'house_13': ('swing_bench',), 'house_01': ('swing_bench',)}
    YARD = {1: ['table', 'clothesline', 'birdbath'], 2: ['bbq', 'garden_bed', 'woodpile'], 3: ['clothesline', 'garden_bed'], 4: ['woodpile', 'plank_pile', 'bbq'], 5: ['table', 'garden_bed', 'clothesline'],
            6: ['bbq', 'bench'], 7: ['bbq', 'crate_stack', 'bench'], 8: ['barrel', 'crate_stack', 'clothesline'], 9: ['garden_bed', 'garden_bed', 'bench', 'gnome'], 10: ['table', 'bbq', 'fountain_small'],
            11: ['bicycle', 'garden_bed', 'table'], 12: ['garden_bed', 'garden_bed', 'garden_bed', 'table'], 13: ['garden_bed', 'garden_bed', 'woodpile', 'beehive'], 14: ['garden_bed', 'clothesline', 'swing_bench'],
            15: ['bbq', 'clothesline', 'garden_bed'], 16: ['garden_bed', 'garden_bed', 'pergola_out', 'birdbath'], 17: ['bbq', 'table'], 18: ['clothesline', 'garden_bed'], 19: ['bench', 'garden_bed', 'woodpile', 'birdhouse'],
            20: ['bbq', 'woodpile', 'bicycle'], 21: ['table', 'birdbath', 'bench'], 22: ['garden_bed', 'bench', 'chess_table_out'], 23: ['garden_bed', 'garden_bed', 'pergola_out', 'hand_cart'], 24: ['bench', 'birdbath', 'garden_bed'],
            25: ['pergola_out', 'table', 'garden_bed'], 26: ['garden_bed', 'chicken_coop', 'garden_bed'], 27: ['bicycle', 'bbq', 'garden_bed'], 28: ['bbq', 'crate_stack', 'bicycle'], 29: ['garden_bed', 'clothesline', 'gnome'], 30: ['bench', 'swing_bench', 'garden_bed']}

    def make_yards(self):
        fence_kinds = {'seesaw', 'clothesline', 'woodpile', 'garden_bed', 'bbq', 'bench', 'crate_stack', 'barrel', 'plank_pile', 'hand_cart', 'beehive', 'bicycle', 'swing_bench', 'fountain_small', 'birdhouse', 'doghouse', 'chicken_coop'}
        for lot in self.lots:
            n = int(lot['bid'][-2:])
            rnd = random.Random(SEED * 3 + n)
            items = []
            for k in self.KIDS.get(lot['bid'], ()):
                items.append(k)
            if lot['bid'] in self.PETS:
                items.append('doghouse')
            if n > 30:
                items += ['garden_bed', 'garden_bed', rnd.choice(['table', 'swing_bench', 'bench'])] + rnd.sample(['bbq', 'clothesline', 'birdbath', 'woodpile', 'gnome', 'birdhouse', 'bicycle'], 3)
            else:
                items += self.YARD[n]
            size = lambda k: PSIZE['garden_table' if k == 'table' else k]
            items.sort(key=lambda k: -(size(k)['w'] * size(k)['d'] + (3 if k == 'table' else 0)))
            for k in items:
                kw = {}
                if k == 'doghouse':
                    kw['params'] = dict(text=self.PETS[lot['bid']])
                if k == 'garden_bed':
                    kw['tags'] = ('own',)
                    kw['params'] = dict(crop=rnd.choice(['tomato', 'cabbage', 'carrot', 'strawberry', 'herbs', 'pumpkin']))
                mode = 'fence' if k in fence_kinds else 'in'
                wh = 'front' if k in ('gnome', 'birdbath') else 'back'
                r = self.yard_try(lot, k, wh, rnd, rotmode=mode, **kw) or self.yard_try(lot, k, 'any', rnd, rotmode=mode, **kw) or self.yard_try(lot, k, 'any', rnd, rotmode='in', m=0.3, **kw)
                if not r:
                    self.warn.append(f'{lot["bid"]}: no room for {k}')
            # flower beds and shrubs along the front
            q = self.bld[lot['bid']]
            c = q['site']['clear']
            hz = q['site']['d'] / 2
            for sgn in (-1, 1) if lot['bid'] not in PLOTS else ():
                for lx0, w in ((q['site']['w'] / 2 - 1.2, 2.2), (q['site']['w'] / 2 - 0.9, 1.5)):
                    x, z = l2w(q['x'], q['z'], q['rot'], sgn * lx0, hz + c['front'] + 0.6)
                    if self.bed(x, z, rnd.choice(['mixed', 'spring', 'warm', 'cool', 'rose']), w=w, d=0.8, rot=q['rot'], force=False, lot=lot['i'], border=rnd.choice(['stone', 'wood'])):
                        break
            nx, nz = lot['n']
            ux, uz = lot['u']
            f0, f1 = lot['poly'][0], lot['poly'][1]
            L = dist(f0, f1)
            for t in range(9):
                p = lerp(f0, f1, (t + 0.5) / 9)
                if rnd.random() < 0.72:
                    self.bush(rnd.choice(['flowering', 'round', 'flowering', 'juniper']), p[0] + nx * 0.95, p[1] + nz * 0.95, rnd.uniform(0.75, 1.05), lot=lot['i'])
            # trees in the corners: fruit at the back, a shade tree in front
            tries = 0
            want = 2 + (rnd.random() < 0.6)
            sp = ['apple', 'cherry'] if n == 12 else ['birch', 'maple', 'linden'] if lot['bid'] in PLOTS else ['apple', 'cherry', 'apple', 'birch', 'maple', 'linden']
            while want and tries < 140:
                tries += 1
                u, v = rnd.random(), 1 - rnd.random() ** 1.5
                x, z = lerp(lerp(lot['poly'][0], lot['poly'][1], u), lerp(lot['poly'][3], lot['poly'][2], u), v)
                if self.tree(rnd.choice(sp), x, z, rnd.uniform(0.72, 1.0), lot=lot['i'], tight=0.72, crown_bld=0.9):
                    want -= 1
            poly = lot['poly']
            for i in (1, 2, 3):
                for t in range(7):
                    if rnd.random() < 0.3:
                        p = lerp(poly[i], poly[(i + 1) % 4], (t + rnd.random()) / 7)
                        cx, cz = q['x'], q['z']
                        d = dist(p, (cx, cz))
                        self.bush(rnd.choice(['round', 'flowering', 'juniper'] if lot['bid'] in PLOTS else ['round', 'flowering', 'berry', 'juniper']), p[0] + (cx - p[0]) / d, p[1] + (cz - p[1]) / d, rnd.uniform(0.7, 1.05), lot=lot['i'])

    # ---- 8. vegetation outside the lots
    def make_green(self):
        rnd = random.Random(4242)
        blk = BLOCK + ('lot',)
        # street trees in the verge
        for id, gap, sp in (('ring', 13.0, ('linden', 'maple')), ('sadovaya', 11.0, ('cherry', 'cherry')), ('novaya', 11.0, ('birch', 'sapling')), ('kedrovaya', 11.0, ('birch', 'maple')), ('lesnaya', 12.0, ('birch', 'pine')), ('plyazhnaya', 12.0, ('willow', 'linden'))):
            ln = self.lines[id]
            r = next(q for q in self.w['roads'] if q['id'] == id)
            off = r['width'] / 2 + r['sidewalk'] + 0.72
            for i in range(int(ln.len / gap)):
                for sd in (-1, 1):
                    s = (i + 0.5 + sd * 0.22) * gap
                    x, z = ln.off(s, sd * off)
                    self.tree(sp[(i + sd) % 2], x, z, rnd.uniform(0.62, 0.85), crown_bld=0.7, tight=0.85, block=('solid', 'keep', 'path', 'road', 'water', 'bld'), pick=False)
        # river banks and lake shore: willows and shrubs
        for x, z in ((-67, 21.3), (-58, 40.2), (58, 21.0), (66, 38.5), (-84.2, 53), (-92, 9.0), (-122.5, 14), (-126.0, 24), (-125.4, 40), (-121.6, 50.4), (88, 38.6), (101, 39.6), (112, 40.6), (120, 42.0), (92, 24.6), (125, 26.6), (113, 26.6)):
            self.tree('willow', x, z, rnd.uniform(0.85, 1.1), block=blk)
        cl = Line(self.lake, True)
        inward = 1 if in_poly(*cl.off(5, 1.0), self.lake) else -1
        for i in range(int(cl.len / 2.6)):
            s = i * 2.6 + rnd.uniform(-.8, .8)
            p = cl.off(s, -inward * 0.2)
            beach = -117 < p[0] < -96 and p[1] > 47
            if not beach and rnd.random() < 0.75:
                self.rock(*p, rnd.uniform(0.7, 1.5), water_ok=True)
            elif not beach:
                p = cl.off(s, -inward * 1.2)
                self.bush(rnd.choice(['round', 'juniper']), *p, rnd.uniform(.8, 1.1), block=blk)
        pl = Line(self.pond, True)
        inward = 1 if in_poly(*pl.off(5, 1.0), self.pond) else -1
        for i in range(int(pl.len / 2.2)):
            s = i * 2.2
            if i % 3 != 1:
                self.rock(*pl.off(s, -inward * 0.25), rnd.uniform(0.6, 1.1), water_ok=True)
            else:
                self.bush(rnd.choice(['flowering', 'round']), *pl.off(s, -inward * 1.1), rnd.uniform(.7, .95), block=blk)
        # park: named groves, not noise
        for sp, cx, cz, r, n in (('oak', -33, -69.6, 5, 2), ('linden', -20.5, -70.0, 4, 3), ('birch', -49.0, -69, 4, 4), ('maple', -43.6, -84, 3, 2), ('oak', -20, -92.6, 4, 2), ('birch', -36, -101.4, 9, 6), ('maple', -12, -100.8, 8, 5), ('spruce', -49.5, -99.6, 5, 4),
                                 ('willow', -40.6, -90.4, 2.5, 1), ('willow', -17.6, -73.6, 2.5, 1), ('cherry', -20, -60.0, 6, 3), ('cherry', -8, -65, 3, 2), ('linden', -36, -59.4, 7, 4), ('oak', -52.6, -61, 3, 2), ('cherry', 1.8, -84.0, 3, 2), ('linden', 11, -82.0, 3, 2), ('maple', 6, -103, 7, 4), ('birch', -6.4, -88.0, 2.5, 2)):
            k = 0
            for _ in range(80):
                if k >= n:
                    break
                a, q = rnd.uniform(0, 6.28), r * math.sqrt(rnd.random())
                if self.tree(sp, cx + math.cos(a) * q, cz + math.sin(a) * q, rnd.uniform(0.85, 1.2), block=blk):
                    k += 1
        for bx, bz, br, pal in ((-34.6, -62.0, 1.5, 'mixed'), (-46.0, -75.4, 1.3, 'cool'), (-45.6, -87.0, 1.3, 'warm'), (-15.8, -92.6, 1.3, 'mixed'), (-1.6, -80.8, 1.3, 'spring')):
            self.bed(bx, bz, pal, r=br, force=False)
        # forest: dense stands leaving clearings around the trail, camp and viewpoint
        forest = self.FOREST

        def ft(x, z, r):
            n = math.sin(x * 0.13 + 1.3) + math.sin(z * 0.17 + 0.4)
            pool = ('spruce', 'pine', 'spruce') if n > 0.35 else ('birch', 'birch', 'spruce') if n > -0.5 else ('oak', 'maple', 'birch')
            self.tree(r.choice(pool), x, z, r.uniform(0.85, 1.35), tight=0.62, block=blk)
        self.scatter(forest, 3.6, ft, seed=1)
        self.scatter([(-123, -40), (-127.6, -25), (-128, 8), (-119.5, 9), (-120, -26)], 4.6, ft, seed=2)
        self.scatter(forest, 3.2, lambda x, z, r: r.random() < 0.42 and (self.bush(r.choice(['berry', 'juniper', 'round', 'berry']), x, z, r.uniform(.7, 1.15), block=blk) or r.random() < 0.4 and self.rock(x, z, r.uniform(.6, 1.6), block=blk)), seed=3)
        # rim of the island: mixed trees, shrubs, boulders
        rim = Line(self.edge, True)
        inside = 1 if in_poly(*rim.off(5, 2.0), self.edge) else -1
        for i in range(int(rim.len / 3.4)):
            s = i * 3.4 + rnd.uniform(-1, 1)
            d = rnd.uniform(1.6, 5.2)
            x, z = rim.off(s, inside * d)
            u = rnd.random()
            west = x < -70 and z < 5
            if u < 0.52:
                self.tree(rnd.choice(('spruce', 'pine', 'birch') if west or z < -90 else ('oak', 'birch', 'maple', 'pine', 'spruce')), x, z, rnd.uniform(.75, 1.15), tight=0.72, block=blk)
            elif u < 0.8:
                self.bush(rnd.choice(['round', 'juniper', 'berry', 'flowering']), x, z, rnd.uniform(.8, 1.3), block=blk)
            elif in_poly(x, z, self.edge):
                self.rock(x, z, rnd.uniform(.8, 1.9), block=blk)
        # leftover greens between the quarters
        greens = [([(-30, -43), (-9, -43), (-9, -33.6), (-24, -31.5), (-31, -28)], 5.2, ('linden', 'maple', 'cherry')), ([(9, -33.8), (31, -34), (31, -25), (20, -24)], 5.0, ('linden', 'birch')),
                  ([(33, -26.5), (70, -26.5), (70, -21), (33, -21)], 4.6, ('birch', 'linden', 'cherry')), ([(33, 14), (70, 14), (70, 20), (33, 20)], 5.0, ('cherry', 'linden', 'maple')),
                  ([(-14, 38), (14, 38), (14, 64), (-14, 64)], 7.0, ('cherry', 'birch')), ([(78, 34), (128, 38), (126, 45), (80, 44)], 5.2, ('birch', 'willow', 'oak')), ([(80, 24), (124, 25), (124, 29), (80, 27)], 5.0, ('willow', 'birch')),
                  ([(118, -30), (127, -30), (129, -9), (124, -9)], 4.4, ('oak', 'maple', 'pine')), ([(78, -36), (100, -35), (100, -33), (80, -33)], 4, ('birch', 'maple')), ([(118, 46), (131, 50), (127, 72), (116, 80)], 4.6, ('oak', 'maple', 'birch', 'pine')),
                  ([(100, 72), (118, 74), (110, 96), (98, 98)], 4.8, ('pine', 'oak', 'birch')), ([(-103, 73), (-122, 72), (-110, 90), (-82, 100), (-84, 92)], 4.4, ('oak', 'pine', 'birch', 'maple')), ([(-128, 46), (-119, 50), (-121, 70), (-127, 66)], 4.4, ('pine', 'birch')),
                  ([(-80, 9), (-86, 9), (-86, 22), (-80, 23)], 4.6, ('willow', 'birch')), ([(105.5, -98), (112, -94), (124, -70), (125, -42), (108, -36), (106, -36)], 4.6, ('maple', 'cherry', 'birch')), ([(-31, 1), (-24, 1), (-24, 2.4), (-31, 2.4)], 3, ('cherry',)),
                  ([(-36, 16), (-20, 16), (-20, 20), (-36, 20)], 4.6, ('cherry', 'linden')), ([(18, 15.5), (34, 15.5), (34, 20), (18, 20)], 4.6, ('cherry', 'linden')), ([(-74, 92), (0, 93), (0, 101), (-74, 101)], 5.0, ('oak', 'maple', 'birch', 'pine')), ([(0, 92), (75, 90), (75, 102), (0, 100)], 5.0, ('oak', 'maple', 'birch', 'pine')),
                  ([(18, -105), (98, -104), (98, -112), (18, -110)], 4.6, ('birch', 'spruce', 'maple')), ([(-82, 24.5), (-80, 36), (-84, 48), (-80.5, 57)], 4.5, ('willow',))]
        for i, (poly, gap, sp) in enumerate(greens):
            self.scatter(poly, gap, lambda x, z, r: self.tree(r.choice(sp), x, z, r.uniform(.75, 1.1), tight=0.75, block=blk), seed=20 + i)
            self.scatter(poly, gap * 0.62, lambda x, z, r: r.random() < 0.4 and self.bush(r.choice(['round', 'flowering', 'berry', 'juniper']), x, z, r.uniform(.7, 1.15), block=blk), seed=60 + i)
        # verge shrubs along pub back yards and hedged street corners
        ln = self.ring
        for i in range(int(ln.len / 4)):
            for sd in (-1, 1):
                if rnd.random() < 0.35:
                    x, z = ln.off(i * 4 + rnd.uniform(-1, 1), sd * (5.2 + 0.75))
                    self.bush(rnd.choice(['round', 'flowering', 'juniper']), x, z, rnd.uniform(.6, .8), block=('solid', 'keep', 'path', 'road', 'water', 'bld', 'fence', 'bed'), gap=0.0)
        park = [(-54, -58), (16, -58), (16, -104), (-54, -104)]
        self.scatter(park, 5.4, lambda x, z, r: r.random() < 0.33 and self.bush(r.choice(['round', 'flowering', 'berry', 'topiary']), x, z, r.uniform(.75, 1.15), block=blk), seed=9)
        self.scatter([(-126, 5), (-80, 5), (-80, 62), (-126, 62)], 6.5, lambda x, z, r: r.random() < 0.3 and self.bush(r.choice(['round', 'juniper']), x, z, r.uniform(.7, 1.1), block=blk), seed=10)

    def make_hills(self):
        """rounded knolls strictly away from paths, roads, water, lots and buildings"""
        g = self.g
        bad = np.zeros((g.nz, g.nx), bool)
        for k in ('off', 'path', 'road', 'water', 'bld', 'lot', 'fence', 'keep', 'bed', 'deck'):
            bad |= g.layer(k)
        for p in self.w['props']:
            sl, m = self.foot(p['kind'], p['x'], p['z'], p['rotY'], 0.3)
            bad[sl][m] = True
        bz, bx = np.nonzero(bad)
        BX, BZ = g.X0 + (bx + .5) * g.RES, g.Z0 + (bz + .5) * g.RES
        done = []
        rnd = random.Random(31)
        cand = []
        rim = np.array(self.edge)
        for _ in range(1500):
            x, z = rnd.uniform(-130, 146), rnd.uniform(-110, 124)
            if not (x < -48 and z < -58 or x < -119 and z < 5 or z > 90 or z < -98 or x > 78 and z > 92 or x < -84 and z > 72):
                continue
            if not in_poly(x, z, self.edge):
                continue
            d = float(np.sqrt(((BX - x) ** 2 + (BZ - z) ** 2).min())) - 0.45
            d = min(d, float(np.sqrt(((rim - (x, z)) ** 2).sum(1).min())) - 0.6)
            if d > 2.7:
                cand.append((d, x, z))
        cand.sort(reverse=True)
        for d, x, z in cand:
            if all(math.hypot(x - a, z - b) > (d + r) * 0.62 for a, b, r in done):
                done.append((x, z, d))
                self.w['hills'].append(dict(x=R3(x), z=R3(z), r=R3(d), h=R3(min(2.6, d * 0.24))))
            if len(done) >= 26:
                break
        for h in self.w['hills']:  # trunks on a knoll start higher
            for c in self.w['colliders']:
                dd = math.hypot(c['x'] - h['x'], c['z'] - h['z'])
                if dd < h['r'] and c['tag'] in ('tree', 'bush', 'rock'):
                    up = h['h'] * (1 - (dd / h['r']) ** 2) ** 2
                    c['y1'] = R3(c['y1'] + up)

    # ---- 9. semantic layer
    def make_semantics(self):
        P = self.poi
        P('poi_plaza', 'plaza', 'Центральная площадь', 0, 9.4, 12, 24)
        P('poi_park', 'park', 'Парк', -14, -66.5, 14, 14)
        P('poi_playground', 'playground', 'Детская площадка', 5.6, -67.0, 8, 10)
        P('poi_lake', 'lake', 'Озеро', -98.8, 11.8, 8, 8)
        P('poi_pier', 'pier', 'Рыбацкий причал', *l2w(*self.pier_lake[:3], 0.2, 5.0), 3, 5)
        P('poi_site', 'work', 'Стройка', 42.3, -37.2, 5, 5)
        P('poi_field', 'work', 'Поле', self.fields[0][0] + 3.3, 11.0 - 0.0, 6, 5)
        P('poi_garden', 'garden', 'Розарий', 7.2, -89.4, 5, 6)
        P('poi_forest', 'forest', 'Лес', *self.trail.at(62), 10, 6)
        P('poi_beach', 'beach', 'Пляж', -104.0, 56.8, 9, 12)
        P('poi_parking', 'parking', 'Центральная парковка', 20.5, -42.4, 8, 6)
        P('poi_viewpoint', 'viewpoint', 'Смотровая площадка', *l2w(*self.view, 0.3, 1.6), 3.4, 5)
        P('poi_chess', 'chess', 'Шахматный уголок', -38.2, -74.8, 3.5, 6)
        P('poi_memorial', 'memorial', 'Сад памяти', -60.2, -88, 4, 6)
        P('poi_square', 'square', 'Речной сквер', 0, 52.0, 6, 12)
        P('poi_embankment', 'embankment', 'Набережная', *self.river.off(self.river.near(-30, 28)[1], -(self.hw(self.river.near(-30, 28)[1]) + 4)), 8, 10)
        P('poi_schoolyard', 'school', 'Школьный двор', self.school_yard[0] - 0.4, -19.8, 7, 14)
        P('poi_farmyard', 'farm', 'Двор фермы', self.pen[0] , self.pen[1] - 4.6, 6, 5)
        P('poi_camp', 'camp', 'Костровая поляна', -89.4, -83.2, 3, 5)
        Z = self.zone
        Z('z_plaza', 'plaza', 'Центральная площадь', self.plaza_poly)
        Z('z_commercial', 'commercial', 'Торговая улица', [(22, -26), (71, -26), (71, 19), (24, 19)])
        Z('z_garage', 'commercial', 'Автосервис', [(51, -45), (71, -45), (71, -26), (51, -26)])
        Z('z_site', 'site', 'Стройка', [(33, -44), (51, -44), (51, -27), (33, -27)])
        Z('z_parking', 'parking', 'Центральная парковка', [(9, -45), (31, -45), (31, -34.4), (9, -34.4)])
        Z('z_parking_beach', 'parking', 'Парковка у пляжа', [(-105, 56.8), (-121, 56.8), (-121.5, 68.2), (-105, 68.2)])
        Z('z_old', 'residential', 'Старый город', [(-71, -45), (-30, -45), (-30, 20), (-71, 20)])
        Z('z_lake_q', 'residential', 'Озёрный квартал', [(-71, 37), (-18, 37), (-18, 66), (0, 77), (0, 97), (-66, 96), (-100, 91), (-100, 70), (-71, 70)])
        Z('z_garden_q', 'residential', 'Садовый квартал', [(17, -106), (100, -105), (124, -74), (124, -40), (80, -40), (72, -56), (17, -56)])
        Z('z_forest_q', 'residential', 'Лесная окраина', [(-113, -61), (-80, -62), (-55, -77), (-55, -56), (-80, -40), (-80, 10), (-101, 9), (-101, -10), (-113, -10)])
        Z('z_new', 'residential', 'Новый квартал', [(18, 41), (116, 43), (145, 48), (146, 112), (100, 121), (97, 92), (84, 92), (72, 96), (2, 97), (2, 77), (18, 66)])
        Z('z_park', 'park', 'Городской парк', [(-54, -57), (-1, -57), (-1, -78), (16, -78), (16, -103), (-54, -103)])
        Z('z_playground', 'playground', 'Детская площадка', [(-0.6, -77.8), (15.6, -77.8), (15.6, -59.4), (-0.6, -59.4)])
        Z('z_rose', 'garden', 'Розарий', [(0.6, -99.2), (13.6, -99.2), (13.6, -85), (0.6, -85)])
        Z('z_memorial', 'garden', 'Сад памяти', [(-69, -93.6), (-55.8, -93.6), (-55.8, -82.4), (-69, -82.4)])
        Z('z_square', 'garden', 'Речной сквер', [(-14, 38), (14.6, 38), (14.6, 64), (-14, 64)])
        Z('z_forest', 'forest', 'Лес', self.FOREST)
        Z('z_forest_w', 'forest', 'Западная роща', [(-123, -40), (-127.6, -25), (-128, 8), (-119.5, 9), (-120, -26)])
        sh = [p for p in self.lake if -117.5 < p[0] < -95 and p[1] > 45]
        sh.sort(key=lambda p: p[0])
        Z('z_beach', 'beach', 'Пляж', sh + [(-93.8, 53.8), (-95.6, 59.2), (-119, 59.6), (-119.4, 51)])
        Z('z_school', 'commercial', 'Школа', [(82.2, -32.6), (123, -32.6), (124.6, -8.2), (82.2, -8.2)])
        Z('z_farm', 'farm', 'Ферма', [(82.2, -6.8), (126.6, -6.8), (126.6, 23.6), (104, 23.6), (82.2, 21.6)])
        self.w['spawn'] = dict(x=0.0, y=0.0, z=11.6, rotY=R3(PI))
        self.g.mark('keep', self.g.circle(0, 11.6, 1.2))

    def generate(self):
        self.make_land()
        self.make_water()
        self.make_streets()
        self.make_bridges()
        self.make_rows()
        self.make_pubs()
        self.make_shortcuts()
        self.make_plaza()
        self.make_square()
        self.make_park()
        self.make_memorial()
        self.make_pockets()
        self.make_forest()
        self.make_forage()
        self.make_lake()
        self.make_parking()
        self.make_site()
        self.make_school()
        self.make_farm()
        self.make_bus()
        self.make_crossings()
        self.make_semantics()
        self.make_river()
        self.make_street_furniture()
        self.make_yards()
        self.make_green()
        self.make_hills()
        self.w['lots'] = [dict(id=f"lot_{q['bid']}", houseId=q['bid'], road=q['road'], poly=[[R3(a), R3(b)] for a, b in ccw(q['poly'])]) for q in self.lots]
        self.w['pois'].sort(key=lambda p: p['id'])
        return self.w


def generate(provider):
    t = Town(provider)
    return t.generate(), t.warn
