"""Raster, relief, streets and water of the city. Resolution 0.5 m; everything deterministic."""
import json
import math
import os
import random
import sys

import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.dirname(HERE))
import plan  # noqa: E402
from town import Line, blob, catmull, l2w, rect_poly, rot_to, in_poly, norm_a  # noqa: E402,F401

ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
PI = math.pi
RES = 0.5
X0, Z0, X1, Z1 = -384, -640, 1216, 704       # whole chunks
NX, NZ = int((X1 - X0) / RES), int((Z1 - Z0) / RES)
HS = 4                                        # spacing of the height grid


def poly_mask(polys, holes=()):
    im = Image.new('L', (NX, NZ), 0)
    d = ImageDraw.Draw(im)
    for p in polys:
        d.polygon([((x - X0) / RES, (z - Z0) / RES) for x, z in p], fill=1)
    for p in holes:
        d.polygon([((x - X0) / RES, (z - Z0) / RES) for x, z in p], fill=0)
    return np.array(im, bool)


def ribbon(pts, w):
    """polygon around a centre line; w = width or function(i)"""
    ln = Line(pts)
    a, b, s = [], [], 0.0
    n = max(2, int(ln.len / 2.5))
    for i in range(n + 1):
        s = ln.len * i / n
        hw = (w(s / ln.len) if callable(w) else w) / 2
        a.append(ln.off(s, hw))
        b.append(ln.off(s, -hw))
    return a + b[::-1]


def river(cl):
    pts = catmull([(p[0], p[1]) for p in cl], False, 4.0)
    ln = Line(pts)
    keys = sorted((ln.near(p[0], p[1])[1], p[2]) for p in cl)

    def w(t):
        s = t * ln.len
        for (s0, w0), (s1, w1) in zip(keys, keys[1:]):
            if s <= s1:
                return w0 + (w1 - w0) * max(0, (s - s0)) / max(1e-6, s1 - s0)
        return keys[-1][1]
    return ln, ribbon(pts, w)


def seg_dist(X, Z, pts, closed=False):
    """distance of every raster point to a polyline"""
    X, Z = np.asarray(X, 'float32'), np.asarray(Z, 'float32')
    best = np.full(np.broadcast(X, Z).shape, 1e9, 'float32')
    q = list(pts) + ([pts[0]] if closed else [])
    for (ax, az), (bx, bz) in zip(q, q[1:]):
        dx, dz = bx - ax, bz - az
        t = np.clip(((X - ax) * dx + (Z - az) * dz) / (dx * dx + dz * dz or 1e-9), 0, 1)
        np.minimum(best, (ax + dx * t - X) ** 2 + (az + dz * t - Z) ** 2, out=best)
    return np.sqrt(best)


class City:
    def __init__(self):
        self.rng = random.Random(20261231)
        self.old = json.load(open(os.path.join(ROOT, 'shared', 'world.json'), encoding='utf8'))
        self.L = {}
        self.edge = self.make_edge()
        self.water()
        self.streets()
        self.greens()
        self.relief()

    def make_edge(self):
        """natural outline: always inside forest, on a river bank or behind the railway"""
        x0, z0, x1, z1 = plan.BOUNDS
        r = random.Random(77)
        pts = []
        for ax, az, bx, bz in ((x0, z0, x1, z0), (x1, z0, x1, z1), (x1, z1, x0, z1), (x0, z1, x0, z0)):
            n = int(math.hypot(bx - ax, bz - az) / 34)
            for i in range(n):
                t = i / n
                d = r.uniform(5, 15)
                x, z = ax + (bx - ax) * t, az + (bz - az) * t
                pts.append((min(max(x, x0 + d), x1 - d), min(max(z, z0 + d), z1 - d)))
        return catmull(pts, True, 6.0)

    # ------------------------------------------------------------ raster helpers
    def layer(self, n):
        if n not in self.L:
            self.L[n] = np.zeros((NZ, NX), bool)
        return self.L[n]

    def add(self, n, polys):
        self.layer(n)
        self.L[n] |= poly_mask(polys)

    def win(self, x, z, R):
        i0, i1 = max(0, int((x - R - X0) / RES)), min(NX, int((x + R - X0) / RES) + 2)
        j0, j1 = max(0, int((z - R - Z0) / RES)), min(NZ, int((z + R - Z0) / RES) + 2)
        X = X0 + (np.arange(i0, max(i1, i0 + 1)) + .5) * RES
        Z = (Z0 + (np.arange(j0, max(j1, j0 + 1)) + .5) * RES)[:, None]
        return (slice(j0, max(j1, j0 + 1)), slice(i0, max(i1, i0 + 1))), X, Z

    def obb(self, x, z, hw, hd, r):
        sl, X, Z = self.win(x, z, math.hypot(hw, hd))
        c, s = math.cos(r), math.sin(r)
        dx, dz = X - x, Z - z
        return sl, (np.abs(dx * c - dz * s) <= hw) & (np.abs(dx * s + dz * c) <= hd)

    def circ(self, x, z, r):
        sl, X, Z = self.win(x, z, r)
        return sl, (X - x) ** 2 + (Z - z) ** 2 <= r * r

    def hit(self, cells, names):
        sl, m = cells
        for n in names:
            if n in self.L:
                a = self.L[n][sl]
                if a.shape == m.shape and a[m].any():
                    return n
        return None

    def mark(self, n, cells):
        sl, m = cells
        a = self.layer(n)[sl]
        if a.shape == m.shape:
            a[m] = True

    def at(self, n, x, z):
        i, j = int((x - X0) / RES), int((z - Z0) / RES)
        return n in self.L and 0 <= i < NX and 0 <= j < NZ and bool(self.L[n][j, i])

    # ------------------------------------------------------------ water
    def water(self):
        self.rivers = []
        for i, name, cl in (('lopan_n', 'Лопань', plan.LOPAN_N), ('lopan_s', 'Лопань', plan.LOPAN_S), ('kharkiv', 'Харьков', plan.KHARKIV), ('netech', 'Нетечь', plan.NETECH),
                            ('yar', 'Саржинский ручей', plan.YAR_STREAM), ('yar_out', 'Саржинский ручей', plan.YAR_OUT)):
            ln, poly = river(cl)
            self.rivers.append(dict(id=i, name=name, line=ln, poly=poly, stream=i.startswith('yar')))
        self.ponds = [dict(id=i, name=n, poly=blob(x, z, rx, rz, s, 13, .13, 3.0)) for i, n, x, z, rx, rz, s in plan.PONDS]
        self.quarter = [tuple(p) for p in self.old['edge']]
        self.add('water', [r['poly'] for r in self.rivers] + [p['poly'] for p in self.ponds])
        self.L['quarter'] = poly_mask([self.quarter])
        self.L['water'] &= ~self.L['quarter']
        old = poly_mask([b['poly'] for b in self.old['water']['bodies'] if b['id'] != 'pond'])
        self.L['water'] |= old & self.L['quarter']
        from veg import grow
        self.L['shore'] = grow(self.L['water'], 11)       # water + ~2.5 m

    # ------------------------------------------------------------ streets
    def streets(self):
        self.st = {}
        for s in plan.S:
            w, sw = plan.CLS[s['cls']]
            w = s.get('w', w)
            pts = catmull(s['pts'], False, 3.0) if len(s['pts']) > 2 else [tuple(p) for p in s['pts']]
            k = [p for p in pts if plan.BOUNDS[0] + 24 < p[0] < plan.BOUNDS[2] - 24 and plan.BOUNDS[1] + 24 < p[1] < plan.BOUNDS[3] - 24]
            self.st[s['id']] = dict(s, w=w, sw=sw, line=Line(k), exit=len(k) < len(pts))
        self.paths = {}
        for p in plan.W:
            pts = catmull(p['pts'], False, 2.5) if len(p['pts']) > 2 else [tuple(q) for q in p['pts']]
            self.paths[p['id']] = dict(p, line=Line(pts))
        nq = ~self.L['quarter']
        self.add('road', [ribbon(s['line'].pts, s['w']) for s in self.st.values()])
        self.add('pave', [ribbon(s['line'].pts, s['w'] + 2 * s['sw']) for s in self.st.values()])
        # round street ends and joints
        im = Image.fromarray(self.L['road'].astype('uint8'))
        ip = Image.fromarray(self.L['pave'].astype('uint8'))
        dr, dp = ImageDraw.Draw(im), ImageDraw.Draw(ip)
        for s in self.st.values():
            for x, z in (s['line'].pts[0], s['line'].pts[-1]):
                for d, r in ((dr, s['w'] / 2), (dp, s['w'] / 2 + s['sw'])):
                    d.ellipse([(x - r - X0) / RES, (z - r - Z0) / RES, (x + r - X0) / RES, (z + r - Z0) / RES], fill=1)
        self.L['road'], self.L['pave'] = np.array(im) > 0, np.array(ip) > 0
        self.L['road'] &= nq
        self.L['pave'] &= nq
        self.add('path', [ribbon(p['line'].pts, p['w']) for p in self.paths.values() if not p.get('over')])
        self.L['path'] &= nq
        self.sq = []
        for i, n, surf, g in plan.SQ:
            poly = [(g['c'][0] + math.cos(a * PI / 24) * g['r'], g['c'][1] + math.sin(a * PI / 24) * g['r']) for a in range(48)] if isinstance(g, dict) else g
            self.sq.append(dict(id=i, name=n, surface=surf, poly=poly))
        self.add('plaza', [q['poly'] for q in self.sq])
        self.rail = Line(catmull(plan.RAIL[0][1], False, 5.0))
        self.kids = Line(catmull(plan.KIDS_RAIL, False, 4.0))
        self.add('rail', [ribbon(self.rail.pts, plan.RAIL[0][2])])
        self.add('rail', [[(-74, 286), (-26, 286), (-26, 420), (-74, 420)]])
        self.add('kids', [ribbon(self.kids.pts, 3.0)])

    def greens(self):
        self.gr = [dict(id=i, name=n, type=t, poly=[tuple(round(v, 1) for v in q) for q in (catmull(p, True, 6.0) if len(p) > 5 or t == 'forest' else p)]) for i, n, t, p in plan.G]
        self.add('green', [g['poly'] for g in self.gr if g['type'] != 'forest'])
        self.add('forest', [g['poly'] for g in self.gr if g['type'] == 'forest'])

    # ------------------------------------------------------------ relief
    def relief(self):
        nx, nz = (X1 - X0) // HS + 1, (Z1 - Z0) // HS + 1
        X = X0 + np.arange(nx) * HS
        Z = (Z0 + np.arange(nz) * HS)[:, None]
        H = np.zeros((nz, nx))
        for lvl, poly, sl in plan.RELIEF:
            m = np.zeros((nz, nx), bool)
            j = len(poly) - 1
            for i in range(len(poly)):
                (xi, zi), (xj, zj) = poly[i], poly[j]
                if zi != zj:
                    m ^= ((zi > Z) != (zj > Z)) & (X < (xj - xi) * (Z - zi) / (zj - zi) + xi)
                j = i
            t = np.where(m, 1.0, np.clip(1 - seg_dist(X, Z, poly, True) / sl, 0, 1))
            H = np.maximum(H, lvl * t * t * (3 - 2 * t))
        for r in self.rivers:                      # valleys: the ground reaches the water level zone smoothly
            hw = max(p[2] for p in (plan.KHARKIV if r['id'] == 'kharkiv' else plan.LOPAN_S if r['id'].startswith('lopan') else plan.NETECH if r['id'] == 'netech' else plan.YAR_STREAM)) / 2
            d = seg_dist(X, Z, r['line'].pts[::3] + [r['line'].pts[-1]])
            H *= np.clip((d - hw - 4) / 14, 0, 1)
        for p in self.ponds:
            H *= np.clip((seg_dist(X, Z, p['poly'][::3], True) - 4) / 14, 0, 1) if p['id'] != 'sadlebed' else 1
        q = seg_dist(X, Z, self.quarter[::4], True)
        m = np.array(Image.fromarray(self.L['quarter'].astype('uint8')).resize((nx, nz), 0)) > 0
        H = np.where(m, 0, H * np.clip(q / 12 - .3, 0, 1))
        rail = seg_dist(X, Z, self.rail.pts[::3])
        H *= np.clip((rail - 5) / 16, 0, 1)
        for _ in range(60):                        # no slope steeper than 1:5.5
            P = np.pad(H, 1, mode='edge')
            H = np.minimum.reduce([H, P[:-2, 1:-1] + .72, P[2:, 1:-1] + .72, P[1:-1, :-2] + .72, P[1:-1, 2:] + .72])
        self.H = H
        self.gradient()

    def gradient(self):
        gz, gx = np.gradient(self.H, HS)
        self.slope = np.hypot(gx, gz)

    def h(self, x, z):
        fx, fz = (x - X0) / HS, (z - Z0) / HS
        i, j = min(max(int(fx), 0), self.H.shape[1] - 2), min(max(int(fz), 0), self.H.shape[0] - 2)
        u, v = min(max(fx - i, 0), 1), min(max(fz - j, 0), 1)
        H = self.H
        return float((H[j, i] * (1 - u) + H[j, i + 1] * u) * (1 - v) + (H[j + 1, i] * (1 - u) + H[j + 1, i + 1] * u) * v)

    def slope_at(self, x, z):
        i, j = int((x - X0) / HS + .5), int((z - Z0) / HS + .5)
        return float(self.slope[min(max(j, 0), self.H.shape[0] - 1), min(max(i, 0), self.H.shape[1] - 1)])
