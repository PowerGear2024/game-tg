"""City plan -> one world dict in the format of shared/world.json (docs/CONTRACT.md 2, docs/CITY.md) -> shared/world/.

    python tools/worldgen/city/world.py [--out DIR] [--cache FILE]      (run from anywhere; about 2 minutes)
"""
import copy
import gzip
import json
import math
import os
import pickle
import random
import sys
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.dirname(HERE))
import plan  # noqa: E402
import sections  # noqa: E402
import town  # noqa: E402
import veg  # noqa: E402
from build_blocks import SITES, Blocks  # noqa: E402
from core import HS, NX, NZ, PI, RES, ROOT, X0, X1, Z0, Z1, Line, l2w, norm_a, poly_mask, rect_poly, ribbon, rot_to  # noqa: E402

R2 = lambda v: round(float(v) + 0.0, 2)
R3 = lambda v: round(float(v) + 0.0, 3)
KEEP_LISTS = ('hills', 'zones', 'roads', 'plazas', 'bridges', 'piers', 'fences', 'gates', 'trees', 'bushes', 'beds', 'rocks', 'props', 'supports', 'colliders', 'forbid', 'interact', 'pois', 'crossings', 'parkings', 'buildings', 'lots')
# kinds that PROPS has to add; `size` is the collider box
NEW = dict(metro_entrance=(4.2, 7.0, 3.4), garage_row=(20.0, 6.0, 2.7), garage_pair=(13.2, 6.0, 2.7), sale_sign=(0.6, 0.12, 1.3), city_sign=(1.9, 0.25, 2.6), goal=(3.0, 1.0, 2.0))
FAMILY = dict(
    center=dict(walls=('#e8d6a8', '#d9b98c', '#c98f6b', '#e3dcc8', '#b7c3b0', '#d8a48f', '#cfc3ad'), trim='#f6efdf', roof='hip', roofColor=('#7c4a3a', '#5f666b', '#6e4e40'), wall='plaster', shop=.8),
    center2=dict(walls=('#dcc79a', '#c79a77', '#a9654b', '#d9d0ba', '#b9b08f', '#cda27c'), trim='#f0e6d0', roof='hip', roofColor=('#7a4636', '#6b5a4c', '#5d6468'), wall='brick', shop=.45),
    stalin=dict(walls=('#e2cfa2', '#d8bd8e', '#cdb79b', '#e6d9bd', '#c9a98a'), trim='#fbf4e2', roof='hip', roofColor=('#5f666b', '#7a5143'), wall='plaster', shop=.4),
    khru=dict(walls=('#d9d5c8', '#cfc6b2', '#c4b8a6', '#d6cdb8', '#b98d74'), trim='#efece2', roof='flat', roofColor=('#6d7073',), wall='brick', shop=.12),
    panel=dict(walls=('#dcdcd6', '#cdd6da', '#d9cfc0', '#c9d3c4', '#d8c6b8'), trim='#f2f3f0', roof='flat', roofColor=('#6d7073',), wall='panel', shop=.12))
ZONE = dict(center='commercial', center2='residential', stalin='residential', khru='residential', panel='residential', industry='site', private='residential', park='park', garden='garden', forest='forest')
BASE = dict(center=5, center2=3, stalin=4, khru=3, panel=2, industry=1, private=2)      # class of the land price, 1..5


def thin(pts, tol=.06):
    """Douglas-Peucker"""
    if len(pts) < 3:
        return list(pts)
    (ax, az), (bx, bz) = pts[0], pts[-1]
    L = math.hypot(bx - ax, bz - az) or 1e-9
    k, best = 0, tol
    for i in range(1, len(pts) - 1):
        d = abs((pts[i][0] - ax) * (bz - az) - (pts[i][1] - az) * (bx - ax)) / L
        if d > best:
            k, best = i, d
    return thin(pts[:k + 1], tol)[:-1] + thin(pts[k:], tol) if k else [pts[0], pts[-1]]


class World:
    def __init__(self, c):
        self.c, self.rng, self.n, self.log = c, random.Random(41), {}, []
        self.old = {b['id']: b for b in c.old['buildings']}
        self.w = {k: copy.deepcopy(c.old[k]) for k in KEEP_LISTS}
        self.w.update(version=4, seed=c.old['seed'], bounds=list(plan.BOUNDS), edge=[[R2(x), R2(z)] for x, z in c.edge], quarter=c.old['edge'], bus=c.old['bus'], spawn=c.old['spawn'], memorial=c.old['memorial'],
                      water=dict(level=-.45, bodies=copy.deepcopy(c.old['water']['bodies']), falls=[]), landmarks=[], yards=[], districts=[], transit=[], railways=[], blocks=[], plots=[], embankments=[], rail_crossings=[])
        c.L['solid'] = np.zeros((NZ, NX), bool)
        c.L['door'] = np.zeros((NZ, NX), bool)
        for f in ('pads', 'links', 'water', 'roads', 'bridges', 'junctions', 'squares', 'houses', 'blocks', 'landmarks', 'numbers', 'transport', 'yards', 'street_furniture', 'parks', 'trees', 'zones', 'finish'):
            t = time.time()
            getattr(self, 'make_' + f)()
            self.log.append(f'{f} {time.time() - t:.1f}s')

    # ------------------------------------------------------------ helpers
    def nid(self, p):
        self.n[p] = self.n.get(p, 0) + 1
        return f'{p}_k{self.n[p]}'

    def h(self, x, z):
        v = self.c.h(x, z)
        return v if v > .004 else 0.0

    def col(self, t, x, z, a, b, rot, y0, y1, surf, tag, ref):
        d = dict(id=self.nid('col'), t=t, x=R2(x), z=R2(z))
        d.update(dict(r=R3(a)) if t == 'c' else dict(hw=R3(a), hd=R3(b), rotY=R3(norm_a(rot))))
        d.update(y0=R2(y0), y1=R2(y1), tag=tag, surf=surf, mass=0, ref=ref)
        self.w['colliders'].append(d)

    def foot(self, kind, x, z, rot, m=0.0):
        w, d = NEW[kind][:2] if kind in NEW else (town.PSIZE[kind]['w'], town.PSIZE[kind]['d'])
        if kind in town.THIN:
            return self.c.circ(x, z, max(.3, town.THIN[kind] + m))
        return self.c.obb(x, z, max(.26, w / 2 + m), max(.26, d / 2 + m), rot)

    NO = ('solid', 'bld', 'water', 'road', 'rail', 'kids', 'quarter', 'door', 'deck', 'lot')

    def fits(self, kind, x, z, rot, m=.3, no=NO):
        if self.c.hit(self.foot(kind, x, z, rot, m), no):
            return False
        for it in town.SPEC.get(kind, {}).get('i', ()):
            for ax, az in [(it['ax'], it['az'])] + [(s['ax'], s['az']) for s in it['slots'] if 'ax' in s]:
                if self.c.hit(self.c.circ(*l2w(x, z, rot, ax, az), .7), ('solid', 'bld', 'water', 'deck') + (('road',) if 'road' in no else ())):
                    return False
        return True

    def prop(self, kind, x, z, rot=0.0, params=None, m=.3, no=NO, force=False, label=None, tags=(), ref=None):
        """one prop with its colliders, supports and interacts; None if there is no room"""
        if not force and not self.fits(kind, x, z, rot, m, no):
            return None
        y, pid = self.h(x, z), ref or self.nid(kind)
        d = dict(id=pid, kind=kind, x=R2(x), z=R2(z), rotY=R3(norm_a(rot)))
        if y:
            d['y'] = R2(y)
        spec = town.SPEC.get(kind) or dict(c=[('b', 0, 0, NEW[kind][0] / 2, NEW[kind][1] / 2, 0, NEW[kind][2], 'stone')])
        if kind == 'metro_entrance':
            spec = dict(c=[('b', -1.95, 0, .15, 3.5, 0, 3.4, 'glass'), ('b', 1.95, 0, .15, 3.5, 0, 3.4, 'glass'), ('b', 0, -1.2, 1.95, 2.3, 0, 3.4, 'stone')],
                        i=[town.I('metro', 'Войти в метро', 0, 1.6, [town.stand(0, 1.6)], ['metro', 'transit'])])
        pr = dict(spec.get('params', {}), **(params or {}))
        if pr:
            d['params'] = pr
        self.w['props'].append(d)
        for q in spec['c']:
            wx, wz = l2w(x, z, rot, q[1], q[2])
            if q[0] == 'c':
                self.col('c', wx, wz, q[3], 0, 0, y + q[4], y + q[5], q[6], kind, pid)
            else:
                self.col('b', wx, wz, q[3], q[4], rot + (q[8] if len(q) > 8 else 0), y + q[5], y + q[6], q[7], kind, pid)
        for s in spec.get('s', ()):
            wx, wz = l2w(x, z, rot, s[1], s[2])
            self.w['supports'].append(dict(id=self.nid('sup'), x=R2(wx), z=R2(wz), hw=s[3], hd=s[4], rotY=R3(norm_a(rot)), kind='flat', y=R2(y + s[5]), tag=pid))
        for it in spec.get('i', ()):
            ax, az = l2w(x, z, rot, it['ax'], it['az'])
            sl = []
            for q in it['slots']:
                sx, sz = l2w(x, z, rot, q['x'], q['z'])
                e = dict(x=R3(sx), y=R2(y + q['y']), z=R3(sz), rotY=R3(norm_a(rot + q['r'])), pose=q['pose'])
                if 'ax' in q:
                    e['ax'], e['az'] = (R3(v) for v in l2w(x, z, rot, q['ax'], q['az']))
                sl.append(e)
            base = f'w/{pid}'
            self.n[base] = self.n.get(base, 0) + 1
            self.w['interact'].append(dict(id=base if self.n[base] == 1 else f'{base}_{self.n[base]}', kind=it['kind'], label=label or it['label'], x=R3(ax), y=R2(y + spec.get('iy', 0)), z=R3(az), rotY=R3(norm_a(rot + it['rot'])), ref=pid, slots=sl, tags=it['tags'] + list(tags)))
            self.c.mark('door', self.c.circ(ax, az, .6))
        if kind != 'metro_entrance':
            self.c.mark('solid', self.foot(kind, x, z, rot, .1))
        else:
            self.c.mark('solid', self.c.obb(*l2w(x, z, rot, 0, -1.2), 2.1, 2.4, rot))
        return pid

    def near(self, kind, x, z, rot=0.0, R=12, **kw):
        """the prop at the wished place or the nearest one where it fits"""
        r = 0.0
        while r <= R:
            n = max(1, int(r * 2.4))
            for k in range(n):
                a = 2 * PI * k / n
                p = self.prop(kind, x + math.cos(a) * r, z + math.sin(a) * r, rot, **kw)
                if p:
                    return self.w['props'][-1]
            r += 1.0
        self.log.append(f'no room: {kind} {x:.0f},{z:.0f}')

    def poi(self, i, kind, name, x, z, r=3.0, cap=6, **kw):
        self.w['pois'].append(dict(id=i, kind=kind, name=name, x=R2(x), z=R2(z), r=r, capacity=cap, **kw))

    def road(self, i, kind, surface, width, pts, name, **kw):
        self.w['roads'].append(dict(id=i, kind=kind, surface=surface, width=width, points=[[R2(x), R2(z)] for x, z in thin(pts)], closed=False, name=name, **kw))

    def fence(self, kind, a, b, h=.95):
        L = math.dist(a, b)
        if L < .3:
            return
        th = dict(picket=.08, wood=.12, stone=.34, hedge=.55, iron=.08)[kind]
        ys = [self.h(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) for t in (0, .5, 1)]
        i = self.nid('fence')
        self.w['fences'].append(dict(id=i, kind=kind, ax=R2(a[0]), az=R2(a[1]), bx=R2(b[0]), bz=R2(b[1]), h=h))
        rot = rot_to(*a, *b)
        self.col('b', (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, th / 2, L / 2, rot, min(ys) - .5, max(ys) + h, dict(stone='stone', hedge='foliage', iron='metal').get(kind, 'wood'), 'fence', i)
        self.c.mark('solid', self.c.obb((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, .3, L / 2, rot))

    # ------------------------------------------------------------ level ground under every building
    def make_pads(self):
        c, H = self.c, self.c.H
        items = []
        for b in c.buildings:
            e = b.get('ext') or (-b['w'] / 2, -b['d'] / 2, b['w'] / 2, b['d'] / 2)
            cx, cz = l2w(b['x'], b['z'], b['rotY'], (e[0] + e[2]) / 2, (e[1] + e[3]) / 2)
            items.append((b, cx, cz, (e[2] - e[0]) / 2 + 1.1, (e[3] - e[1]) / 2 + 1.1, b['rotY']))
        for l in c.landmarks:
            for f in l['foot']:
                xs, zs = [p[0] for p in f], [p[1] for p in f]
                if l.get('foot') and len(l['foot']) == 1 and not l.get('round') and len(f) == 4:
                    items.append((l, l['x'], l['z'], l['w'] / 2 + 1.5, l['d'] / 2 + 1.5, l['rotY']))
                else:
                    items.append((l, (min(xs) + max(xs)) / 2, (min(zs) + max(zs)) / 2, (max(xs) - min(xs)) / 2 + 1, (max(zs) - min(zs)) / 2 + 1, 0.0))
        for l in c.lots:
            items.append((l, *l2w(l['x'], l['z'], l['rotY'], 0, l['d'] / 2 - 11.4), 8.6, 8.2, l['rotY']))
        for y in c.yards:
            items.append((y, y['x'], y['z'], y['w'] / 2 + .5, y['d'] / 2 + .5, y['rotY']))
        own, up = {}, list(range(len(items)))

        def root(i):
            while up[i] != i:
                up[i] = up[up[i]]
                i = up[i]
            return i
        nodes = []
        for i, (o, x, z, hw, hd, r) in enumerate(items):
            R = math.hypot(hw, hd) + 3 * HS
            i0, i1 = max(0, int((x - R - X0) / HS)), min(H.shape[1], int((x + R - X0) / HS) + 2)
            j0, j1 = max(0, int((z - R - Z0) / HS)), min(H.shape[0], int((z + R - Z0) / HS) + 2)
            X, Z = X0 + np.arange(i0, i1) * HS - x, (Z0 + np.arange(j0, j1) * HS)[:, None] - z
            co, si = math.cos(r), math.sin(r)
            k = HS * (abs(co) + abs(si)) / 1.0          # every corner of a grid cell that the pad touches
            m = (np.abs(X * co - Z * si) <= hw + k * .72) & (np.abs(X * si + Z * co) <= hd + k * .72)
            js, is_ = np.nonzero(m)
            nn = [(j0 + int(j), i0 + int(q)) for j, q in zip(js, is_)]
            nodes.append(nn)
            for q in nn:
                if q in own:
                    a, b = root(own[q]), root(i)
                    if a != b:
                        up[a] = b
                else:
                    own[q] = i
        grp = {}
        for i, it in enumerate(items):
            grp.setdefault(root(i), []).append(i)
        self.pad_shift = 0
        for g in grp.values():
            wt = [len(nodes[i]) for i in g]
            y = sum(np.mean([H[q] for q in nodes[i]]) * k for i, k in zip(g, wt)) / sum(wt)
            y = round(float(y), 2) if y > .05 else 0.0
            for i in g:
                items[i][0]['y'] = y
                for q in nodes[i]:
                    if abs(H[q] - y) > self.pad_shift:
                        self.pad_shift, self.pad_who = abs(H[q] - y), items[i][0].get('id') or items[i][0].get('style')
            for i in g:
                for q in nodes[i]:
                    H[q] = y
        fix = np.zeros(H.shape, bool)
        for q in own:
            fix[q] = True
        for _ in range(40):                       # ground between the pads: as gentle as they allow
            P = np.pad(H, 1, mode='edge')
            nb = np.stack([P[:-2, 1:-1], P[2:, 1:-1], P[1:-1, :-2], P[1:-1, 2:]])
            lo, hi = nb.max(0) - .8, nb.min(0) + .8
            H[:] = np.where(fix, H, np.where(lo > hi, (lo + hi) / 2, np.clip(H, lo, hi)))
        c.H = np.round(H, 2)
        c.gradient()
        self.log.append(f'pads {len(items)}, groups {len(grp)}, largest group {max(len(g) for g in grp.values())}, largest earthwork {self.pad_shift:.2f} m ({self.pad_who}), steepest ground {float(c.slope.max()):.2f}')

    # ------------------------------------------------------------ openings from the old quarter
    def make_links(self):
        """plants and things of the old quarter that stand in the way of the new streets"""
        c, w = self.c, self.w
        lanes = [ribbon(s['line'].pts, s['w'] + 2 * s['sw'] + 1.0) for s in list(c.st.values()) + list(c.paths.values()) for s in [dict(s, sw=s.get('sw', 0))] if any(c.at('quarter', *p) for p in s['line'].pts)]
        m = poly_mask(lanes) & c.L['quarter']
        c.L['link'] = m
        gone = set()
        for k in ('trees', 'bushes', 'rocks', 'props', 'beds', 'fences'):
            for o in w[k]:
                pts = [(o['x'], o['z'])] if 'x' in o else [(o['ax'] + (o['bx'] - o['ax']) * t / 8, o['az'] + (o['bz'] - o['az']) * t / 8) for t in range(9)]
                if any(c.L['link'][sl][q].any() for p in pts for sl, q in [c.circ(*p, .8)]):
                    gone.add(o['id'])
        for k in ('trees', 'bushes', 'rocks', 'props', 'beds', 'fences'):
            w[k] = [o for o in w[k] if o['id'] not in gone]
        for k in ('colliders', 'interact'):
            w[k] = [o for o in w[k] if o.get('ref') not in gone]
        w['supports'] = [o for o in w['supports'] if o.get('tag') not in gone]
        w['forbid'] = [f for f in w['forbid'] if not (f['kind'] == 'bed' and c.at('link', f['x'], f['z']))]
        self.gone = sorted(gone)

    # ------------------------------------------------------------ water
    def make_water(self):
        c, w = self.c, self.w
        x0, z0, x1, z1 = plan.BOUNDS
        for r in c.rivers:
            q = r['poly']
            n = len(q) // 2
            a, b = q[:n][::2], q[n:][::-1][::2]
            ok = [x0 - 24 < (p[0] + s[0]) / 2 < x1 + 24 and z0 - 24 < (p[1] + s[1]) / 2 < z1 + 24 for p, s in zip(a, b)]
            a, b = [p for p, k in zip(a, ok) if k], [p for p, k in zip(b, ok) if k]
            f = (a[-1][0] - a[0][0], a[-1][1] - a[0][1])
            L = math.hypot(*f)
            w['water']['bodies'].append(dict(id='riv_' + r['id'], name=r['name'], kind='river', poly=[[R2(x), R2(z)] for x, z in a + b[::-1]], flow=[R3(f[0] / L), R3(f[1] / L)]))
            for i in range(0, len(a) - 1, 14):
                w['forbid'].append(dict(id=self.nid('forb'), kind='water', shape='poly', poly=[[R2(x), R2(z)] for x, z in a[i:i + 15] + b[i:i + 15][::-1]]))
        for p in c.ponds:
            poly = [[R2(x), R2(z)] for x, z in p['poly']]
            w['water']['bodies'].append(dict(id='pond_' + p['id'], name=p['name'], kind='pond', poly=poly, flow=[0, 0]))
            w['forbid'].append(dict(id=self.nid('forb'), kind='water', shape='poly', poly=poly))
        # embankments: parapet line along promenades
        for s in list(c.st.values()):
            if s.get('prom'):
                sd = -1 if s['prom'] == 'l' else 1
                pts = s['line'].offset(sd * (s['w'] / 2 + s['sw'] + .5), 4.0)
                w['embankments'].append(dict(id='emb_' + s['id'], name=s['name'], material='granite', points=[[R2(x), R2(z)] for x, z in pts]))

    def make_roads(self):
        for s in self.c.st.values():
            self.road('st_' + s['id'], 'road' if s['cls'] in ('avenue', 'street') else 'street', 'asphalt', s['w'], s['line'].pts, s['name'], sidewalk=s['sw'], cls=s['cls'])
        for p in self.c.paths.values():
            self.road('pa_' + p['id'], 'path', p.get('surf', 'slab'), p['w'], p['line'].pts, p['name'], **({'stairs': True} if p.get('stairs') else {}))
        self.w['railways'] = [dict(id='rail_main', kind='rail', name='Южная железная дорога', width=9.0, tracks=2, points=[[R2(x), R2(z)] for x, z in thin(self.c.rail.pts)]),
                              dict(id='rail_kids', kind='kids', name='Детская железная дорога', width=3.0, tracks=1, points=[[R2(x), R2(z)] for x, z in thin(self.c.kids.pts)])]
        for s in list(self.c.st.values()) + list(self.c.paths.values()):      # level crossings
            ln, on = s['line'], None
            for k in range(int(ln.len) + 1):
                p = ln.at(k)
                hit = self.c.at('rail', *p) or self.c.at('kids', *p)
                if hit and on is None:
                    on = k
                if (not hit or k == int(ln.len)) and on is not None:
                    x, z = ln.at((on + k) / 2)
                    self.w['rail_crossings'].append(dict(id=self.nid('railx'), x=R2(x), z=R2(z), rotY=R3(math.atan2(*ln.tan((on + k) / 2))), width=R2(s['w'] + 2 * s.get('sw', 0)), length=R2(k - on + 2), street=s['id']))
                    on = None

    # ------------------------------------------------------------ bridges
    def make_bridges(self):
        c, w = self.c, self.w
        wat = c.L['water'] & ~c.L['quarter']
        c.L['deck'] = np.zeros((NZ, NX), bool)
        self.bridge_of = {}
        inw = lambda x, z: bool(wat[min(max(int((z - Z0) / RES), 0), NZ - 1), min(max(int((x - X0) / RES), 0), NX - 1)])
        for s in list(c.st.values()) + list(c.paths.values()):
            ln, hw = s['line'], s['w'] / 2 + s.get('sw', 0)
            wet = [inw(*ln.at(k * .5)) for k in range(int(ln.len * 2) + 1)]
            runs, on = [], None
            for k, v in enumerate(wet + [False]):
                if v and on is None:
                    on = k
                if not v and on is not None:
                    if runs and on - runs[-1][1] < 14:
                        runs[-1][1] = k
                    else:
                        runs.append([on, k])
                    on = None
            for a, b in runs:
                a, b = a * .5, b * .5
                side = lambda t: any(inw(*ln.off(min(max(t, 0), ln.len), o)) for o in (-hw - .3, -hw / 2, 0, hw / 2, hw + .3))
                a0, b0 = a, b
                while side(a) and a0 - a < 14 and a > -3:
                    a -= .5
                while side(b) and b - b0 < 14 and b < ln.len + 3:
                    b += .5
                wa, wb = a, b
                a, b = max(a - 2.2, 0), min(b + 2.2, ln.len)
                p, q = ln.at(a), ln.at(b)
                L = math.dist(p, q)
                rot = rot_to(*p, *q)
                cx, cz = (p[0] + q[0]) / 2, (p[1] + q[1]) / 2
                dev = [(ln.at(a + (b - a) * i / 12)[0] - cx) * math.cos(rot) - (ln.at(a + (b - a) * i / 12)[1] - cz) * math.sin(rot) for i in range(13)]
                sh = (max(dev) + min(dev)) / 2
                cx, cz = l2w(cx, cz, rot, sh, 0)
                width = 2 * hw + (max(dev) - min(dev)) + .5
                rise = R2(min(1.3, .035 * L + .28)) if s.get('cls') else R2(min(1.25, .05 * L + .3))
                y = max(self.h(*p), self.h(*q))
                i = 'br_' + s['id'] + ('' if ('br_' + s['id']) not in self.bridge_of else f'_{len(self.bridge_of)}')
                self.bridge_of[i] = dict(street=s['id'], a=a, b=b, y=y, dy=abs(self.h(*p) - self.h(*q)), L=L)
                stone = bool(s.get('cls')) or s['w'] >= 5
                span = max(2.0, (wb - wa) + 1.4) / 2
                rails = []
                for k in (-1, 1):
                    e, f = l2w(cx, cz, rot, k * (width / 2 - .1), -span), l2w(cx, cz, rot, k * (width / 2 - .1), span)
                    self.col('b', (e[0] + f[0]) / 2, (e[1] + f[1]) / 2, .06, span, rot, -.6, y + rise + 1.05, 'stone' if stone else 'wood', 'rail', i)
                    rails.append(dict(ax=R2(e[0]), az=R2(e[1]), bx=R2(f[0]), bz=R2(f[1])))
                w['bridges'].append(dict(id=i, name=s['name'], x=R2(cx), z=R2(cz), rotY=R3(norm_a(rot)), width=R2(width), length=R2(L), rise=rise, material='stone' if stone else 'wood', rails=rails, **({'y': R2(y)} if y else {}), road=s['id']))
                w['supports'].append(dict(id='sup_' + i, x=R2(cx), z=R2(cz), hw=R2(width / 2), hd=R2(L / 2), rotY=R3(norm_a(rot)), kind='arch', y=R2(.05 + y), rise=rise, tag=i))
                c.mark('deck', c.obb(cx, cz, width / 2, L / 2, rot))
        wet = wat & ~c.L['deck']
        self.wet = {}
        for s in list(c.st.values()) + list(c.paths.values()):
            for k in range(int(s['line'].len) + 1):
                for o in (-1, 0, 1):
                    x, z = s['line'].off(k, o * s['w'] / 2)
                    i, j = int((x - X0) / RES), int((z - Z0) / RES)
                    if 0 <= i < NX and 0 <= j < NZ and wet[j, i]:
                        self.wet.setdefault(s['id'], (round(x), round(z)))
        self.log.append(f'streets in the water outside a bridge: {self.wet}')

    # ------------------------------------------------------------ junctions, zebra crossings
    def make_junctions(self):
        c = self.c
        st = list(c.st.values())
        A = []
        for s in st:
            p = np.array(s['line'].pts)
            A.append((s, p, p.min(0) - 8, p.max(0) + 8))
        self.joint = []
        for i, (s, p, lo, hi) in enumerate(A):
            for t, q, lo2, hi2 in A[i + 1:]:
                if (lo > hi2).any() or (lo2 > hi).any():
                    continue
                d = np.hypot(p[:, None, 0] - q[None, :, 0], p[:, None, 1] - q[None, :, 1])
                while True:
                    a, b = np.unravel_index(int(d.argmin()), d.shape)
                    if d[a, b] > 4.5:
                        break
                    x, z = (p[a] + q[b]) / 2
                    self.joint.append(dict(x=float(x), z=float(z), a=s, b=t, ta=s['line'].near(x, z)[1], tb=t['line'].near(x, z)[1]))
                    d[np.hypot(p[:, 0] - x, p[:, 1] - z) < 30] = 99
        zebra = []

        def put(s, t, w=3.4):
            if not 3 < t < s['line'].len - 3:
                return
            x, z = s['line'].at(t)
            if any(math.hypot(x - a, z - b) < 7.5 for a, b in zebra) or c.at('deck', x, z) or c.at('rail', x, z) or c.at('quarter', x, z) or c.at('plaza', x, z):
                return
            tx, tz = s['line'].tan(t)
            sides = [s['line'].off(t, k * (s['w'] / 2 + s['sw'] / 2)) for k in (-1, 1)]
            if any(not c.at('pave', *q) or c.at('road', *q) or c.at('water', *q) for q in sides):
                return
            zebra.append((x, z))
            self.w['crossings'].append(dict(id=self.nid('cross'), x=R2(x), z=R2(z), rotY=R3(norm_a(math.atan2(tx, tz) + PI / 2)), width=w, length=s['w'], street=s['id']))
            c.mark('door', c.obb(x, z, w / 2 + .4, s['w'] / 2 + s['sw'], math.atan2(tx, tz) + PI / 2))
        for q in self.joint:
            for s, t, o in ((q['a'], q['ta'], q['b']), (q['b'], q['tb'], q['a'])):
                if s['cls'] == 'drive' or o['cls'] == 'drive' and s['cls'] == 'lane':
                    continue
                for k in (-1, 1):
                    put(s, t + k * (o['w'] / 2 + o['sw'] + 2.2))
        for s in st:
            if s['cls'] in ('avenue', 'street'):
                t = 60.0
                while t < s['line'].len - 40:
                    x, z = s['line'].at(t)
                    if all(math.hypot(x - a, z - b) > 55 for a, b in zebra):
                        put(s, t)
                    t += 10
        for p in c.paths.values():
            for e in (0, p['line'].len):
                x, z = p['line'].at(e)
                for s in st:
                    d, t = s['line'].near(x, z)
                    if d < s['w'] / 2 + s['sw'] + 3:
                        put(s, t)

    def make_squares(self):
        c = self.c
        for q in c.sq:
            self.w['plazas'].append(dict(id='sq_' + q['id'], name=q['name'], surface=q['surface'], shape='poly', **({'pattern': 'radial'} if q['id'] in ('svobody_r', 'rozy') else {}), poly=[[R2(x), R2(z)] for x, z in q['poly']]))
        self.w['plazas'].append(dict(id='sq_peron', name='Перрон', surface='slab', shape='poly', poly=[[-34, 316], [-22.5, 316], [-22.5, 390], [-34, 390]]))
        for s in c.st.values():           # streets that leave the city: turning circle with a city sign
            if s.get('exit'):
                ends = [p for p in (s['line'].pts[0], s['line'].pts[-1]) if not (plan.BOUNDS[0] + 34 < p[0] < plan.BOUNDS[2] - 34 and plan.BOUNDS[1] + 34 < p[1] < plan.BOUNDS[3] - 34)]
                for x, z in ends:
                    self.w['plazas'].append(dict(id=self.nid('turn'), surface='asphalt', shape='circle', x=R2(x), z=R2(z), r=s['w'] / 2 + s['sw'] + 3))
                    t = s['line'].near(x, z)[1]
                    k = 14 if t < 1 else s['line'].len - 14
                    sx, sz = s['line'].off(k, (1 if t < 1 else -1) * (s['w'] / 2 + s['sw'] + 1.4))
                    self.near('city_sign', sx, sz, math.atan2(x - sx, z - sz), 6, params=dict(text='ХАРЬКОВ'))

    # ------------------------------------------------------------ private houses and building plots
    def make_houses(self):
        c, w = self.c, self.w
        order = sorted(range(len(c.lots)), key=lambda i: (c.lots[i]['district'], c.lots[i]['street'], c.lots[i]['x'], c.lots[i]['z']))
        want = {i for k, i in enumerate(order) if k % 7 == 2}            # every seventh lot has a finished house, the rest is for the players
        ids = [f'house_{k:02d}' for k in range(1, 49)]
        self.rng.shuffle(ids)
        done, nh, np_ = [], 100, 0
        for i in order:
            l = c.lots[i]
            x, z, r, W, D = l['x'], l['z'], l['rotY'], l['w'], l['d']
            corner = lambda a, b: l2w(x, z, r, a * (W / 2 - .05), b * (D / 2 - .05))
            arch = None
            if i in want:
                for k, a in enumerate(ids):
                    e = SITES[a]['extent']
                    if e[2] - e[0] < W - 3.2 and e[3] - e[1] < D - 7:
                        arch = ids.pop(k)
                        ids.append(arch)
                        break
            if arch:
                nh += 1
                bid = f'house_{nh}'
                e = SITES[arch]['extent']
                bx, bz = l2w(x, z, r, -(e[0] + e[2]) / 2, D / 2 - 3.6 - e[3])
                src = self.old[arch]
                dr = next(d for d in src['doors'] if d['kind'] == 'entry')
                l['b'] = dict(id=bid, arch=arch, kind='house', access='private', initial='built', free=True, x=R2(bx), z=R2(bz), rotY=R3(r), y=l['y'], w=src['w'], d=src['d'], lot='lot_' + bid, owners=[], name='Свободный дом')
                gx = -(e[0] + e[2]) / 2 + dr['x']
                self.c.mark('bld', c.obb(*l2w(bx, bz, r, (e[0] + e[2]) / 2, (e[1] + e[3]) / 2), (e[2] - e[0]) / 2, (e[3] - e[1]) / 2, r))
                w['buildings'].append(l['b'])
            else:
                np_ += 1
                bid = f'house_{200 + np_}'
                gx = 0.0
            gx = max(-W / 2 + 1.8, min(W / 2 - 1.8, gx))
            l['id'] = 'lot_' + bid
            rec = dict(id=l['id'], houseId=bid, road='st_' + l['street'], poly=[[R2(a), R2(b)] for a, b in (corner(1, 1), corner(-1, 1), corner(-1, -1), corner(1, -1))], x=x, z=z, rotY=R3(r), w=W, d=D, y=l['y'], district=l['district'], state='built' if arch else 'plot', base=BASE['private'])
            l['rec'] = rec
            w['lots'].append(rec)
            g = l2w(x, z, r, gx, D / 2 - .05)
            w['gates'].append(dict(id='gate_' + bid, x=R2(g[0]), z=R2(g[1]), rotY=R3(r), width=2.0, houseId=bid))
            c.mark('door', c.obb(*l2w(x, z, r, gx, D / 2 - .4), 1.2, 1.6, r))
            kind = self.rng.choice(('picket', 'wood', 'picket', 'hedge', 'stone')) if arch else 'wood'
            hh = 1.0 if arch else .7
            self.fence(kind, corner(1, 1), l2w(x, z, r, gx + 1.0, D / 2 - .05), hh)
            self.fence(kind, l2w(x, z, r, gx - 1.0, D / 2 - .05), corner(-1, 1), hh)
            for a, b in ((corner(-1, 1), corner(-1, -1)), (corner(-1, -1), corner(1, -1)), (corner(1, -1), corner(1, 1))):
                m = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
                if not any(math.dist(m, q) < 1.6 and abs(L0 - math.dist(a, b)) < 7 for q, L0 in done):      # one fence between neighbours
                    self.fence('wood', a, b, 1.0)
                    done.append((m, math.dist(a, b)))
            gx2 = min(gx + 1.5, W / 2 - .5)
            if arch:
                self.prop('mailbox', *l2w(x, z, r, gx2, D / 2 + .32), r, dict(b=bid), force=True)
                w['props'][-1]['b'] = bid
                e1 = l2w(x, z, r, gx, D / 2 + .3)
                e2 = l2w(x, z, r, gx, D / 2 - 3.4)
                self.road('yard_' + bid, 'path', self.rng.choice(('slab', 'gravel', 'cobble')), 1.6, [e1, e2], '')
                c.mark('door', c.obb(*l2w(x, z, r, gx, D / 2 - 2), .9, 2.2, r))
                back = -D / 2 + 1.6
                for kind2, lx, lz, rr in (('garden_bed', -W / 2 + 2.2, back + .6, 0), ('garden_bed', -W / 2 + 4.8, back + .6, 0), ('swing_bench', W / 2 - 2.0, back + .4, 0), ('clothesline', 0, back, 0), ('bench', -W / 2 + 1.6, D / 2 - 1.5, 0)):
                    self.prop(kind2, *l2w(x, z, r, lx, lz), r + rr, no=('solid', 'bld', 'water', 'road', 'door', 'deck'), m=.1)
            else:
                w['plots'].append(dict(id=f'plot_{np_:03d}', building=bid, address='', district='private', lot=round(W * D)))
                rec['plot'] = w['plots'][-1]['id']
                self.prop('sale_sign', *l2w(x, z, r, min(gx + 1.9, W / 2 - .8), D / 2 - .7), r, dict(text='Участок', b=bid), force=True)

    # ------------------------------------------------------------ apartment houses, public copies
    def make_blocks(self):
        c, w, rng = self.c, self.w, self.rng
        econ = json.load(open(os.path.join(ROOT, 'shared', 'economy.json'), encoding='utf8'))['wages']['playerJobs']
        jobs = {}
        for j, v in econ.items():
            jobs.setdefault(v['place'], []).append(j)
        uses = {}
        k = 0
        for b in c.buildings:
            if b['style'] == 'civic':
                a = b['arch']
                src = self.old[a]
                self.n[a] = self.n.get(a, 1) + 1
                o = dict(id=f'{a}_{self.n[a]}', arch=a, name=b['name'], kind=src['kind'], access='public', jobs=jobs.get(a, []), x=b['x'], z=b['z'], rotY=b['rotY'], y=b['y'], w=src['w'], d=src['d'], owners=[])
                w['buildings'].append(o)
                b['rec'] = o
                for d in src['doors']:
                    if d['kind'] in ('entry', 'back'):
                        f = 1 if d['z'] > 0 else -1
                        c.mark('door', c.circ(*l2w(b['x'], b['z'], b['rotY'], d['x'], d['z'] + f * 1.6), 1.6))
                continue
            if b['style'] == 'industry':
                b['rec'] = dict(id=self.nid('shed'), kind='shed', name='Цех', x=b['x'], z=b['z'], rotY=b['rotY'], y=b['y'], w=b['w'], d=b['d'], h=9.0, state='shell')
                w['landmarks'].append(b['rec'])
                self.col('b', b['x'], b['z'], b['w'] / 2, b['d'] / 2, b['rotY'], b['y'] - 1, b['y'] + 9, 'stone', 'landmark', b['rec']['id'])
                continue
            k += 1
            bid, fam = f'b_{k:03d}', FAMILY[b['style']]
            W, s = b['w'], b['style']
            t = 'B' if W in (18, 54) else 'A'
            if W % 36 == 0:
                t = 'C' if s in ('khru', 'panel') and rng.random() < .6 else 'A' if s == 'center' and rng.random() < .35 else 'B'
            elif t == 'A' and s != 'center' and rng.random() < dict(center2=.4, khru=.75, panel=.75).get(s, 0):
                t = 'C'
            T = sections.TYPES[t]
            shop = fam['shop'] if b.get('street') and not b.get('court') else 0
            prem = []
            wc = rng.choice(fam['walls'])
            o = dict(id=bid, arch='block', kind='flats', access='flats', x=b['x'], z=b['z'], rotY=b['rotY'], y=b['y'], w=W, d=11, type=t, floors=b['floors'], floors_count=b['floors'], entrances=W // T['w'], owners=[],
                     style=dict(family=b['style'], wall=fam['wall'], wallColor=wc, trimColor=fam['trim'], roof=fam['roof'], roofColor=rng.choice(fam['roofColor']), variant=rng.randrange(4), balcony=b['style'] in ('khru', 'panel', 'stalin')), district=(c.district(b['x'], b['z']) or [''])[0])
            for no, e, f, name in sections.units(o):
                if f == 0 and t != 'C' and rng.random() < shop:
                    u = min(sections.USES, key=lambda u: (uses.get(u, 0) + rng.random() * 3, u))
                    uses[u] = uses.get(u, 0) + 1
                    o.setdefault('shops', {})[str(no)] = u
                    prem.append(dict(id=f'{bid}/{no}', use=u, name=sections.USE_NAME[u], jobs=sections.USE_JOBS[u]))
            if prem:
                o['premises'] = prem
                o['jobs'] = sorted({j for p in prem for j in p['jobs']})
            o['flats'] = len(sections.flats_of(o))
            b['rec'] = o
            w['buildings'].append(o)
            for e in range(o['entrances']):
                dx = -W / 2 + T['w'] * (e + .5)
                for lx in [dx + T['xs']] + [dx + sections.door_x(q[1:]) for q in T['flats']]:
                    c.mark('door', c.circ(*l2w(b['x'], b['z'], b['rotY'], lx, 6.6), 1.1))

    # ------------------------------------------------------------ landmarks: site, name, solid shell
    def make_landmarks(self):
        c, w = self.c, self.w
        for l in c.landmarks:
            i, y = 'lm_' + l['id'], l['y']
            fr = l2w(l['x'], l['z'], l['rotY'], 0, l['d'] / 2 + 3)
            rec = dict(id=i, kind='landmark', name=l['name'], x=R2(l['x']), z=R2(l['z']), rotY=R3(l['rotY']), y=y, w=l['w'], d=l['d'], h=l['h'], front=[R2(fr[0]), R2(fr[1])], state='shell')
            if l.get('foot') and not (len(l['foot']) == 1 and len(l['foot'][0]) == 4):
                rec['foot'] = [[[R2(a), R2(b)] for a, b in f] for f in l['foot']]
            w['landmarks'].append(rec)
            top = y + l['h']
            solid = lambda lx, lz, hw, hd: self.col('b', *l2w(l['x'], l['z'], l['rotY'], lx, lz), hw, hd, l['rotY'], y - 1, top, 'stone', 'landmark', i)
            if l.get('market'):
                c.L['bld'][c.obb(l['x'], l['z'], l['w'] / 2, l['d'] / 2, l['rotY'])[0]] &= ~c.obb(l['x'], l['z'], l['w'] / 2, l['d'] / 2, l['rotY'])[1]
                w['plazas'].append(dict(id='sq_' + l['id'], name=l['name'], surface='slab', shape='poly', poly=[[R2(a), R2(b)] for a, b in rect_poly(l['x'], l['z'], l['w'] / 2, l['d'] / 2, l['rotY'])]))
                for row in range(-1, 2):
                    for q in range(-7, 8):
                        for f in (0, PI):
                            self.prop('market_stall', *l2w(l['x'], l['z'], l['rotY'], q * 4.0, row * 12 + (1.0 if f == 0 else -1.0)), l['rotY'] + f, no=('solid', 'bld', 'road', 'water'), m=0)
                rec['state'] = 'open'
            elif l['id'] == 'colonnade':
                for q in range(-6, 7):
                    if abs(q) > 0:
                        solid(q * 2.0, 0, .4, .4)
                rec['state'] = 'open'
            elif l['id'] == 'dynamo':
                for a, b, hw, hd in ((-l['w'] / 2 + 3, 0, 3, l['d'] / 2 - 6), (l['w'] / 2 - 3, 0, 3, l['d'] / 2 - 6)):
                    solid(a, b, hw, hd)
                rec['state'] = 'open'
            elif l['id'] == 'spring':
                solid(0, -2, 6, .5)
                rec['state'] = 'open'
            elif l['id'] == 'wheel':
                solid(0, 0, 3.2, 6)
            elif l.get('open'):
                self.col('c', l['x'], l['z'], l['w'] * .36, 0, 0, y - 1, top, 'stone', 'landmark', i)
            elif l.get('round'):
                for q in range(8):
                    a = q * PI / 8
                    k = math.sin(PI / 16)
                    self.col('b', l['x'], l['z'], l['w'] / 2 * math.cos(PI / 16), max(l['w'], l['d']) / 2 * k, l['rotY'] + a, y - 1, top, 'stone', 'landmark', i)
            elif l.get('foot') and not (len(l['foot']) == 1 and len(l['foot'][0]) == 4):
                for f in l['foot']:
                    n = len(f) // 2
                    out, inn = f[:n], f[n:][::-1]
                    for q in range(n - 1):
                        pts = [out[q], out[q + 1], inn[q], inn[q + 1]]
                        cx, cz = sum(p[0] for p in pts) / 4, sum(p[1] for p in pts) / 4
                        r = rot_to(*[(inn[q][k] + inn[q + 1][k]) / 2 for k in (0, 1)], *[(out[q][k] + out[q + 1][k]) / 2 for k in (0, 1)])
                        dd = math.dist([(inn[q][k] + inn[q + 1][k]) / 2 for k in (0, 1)], [(out[q][k] + out[q + 1][k]) / 2 for k in (0, 1)])
                        self.col('b', cx, cz, max(math.dist(out[q], out[q + 1]), math.dist(inn[q], inn[q + 1])) / 2, dd / 2, r, y - 1, top, 'stone', 'landmark', i)
            else:
                solid(0, 0, l['w'] / 2, l['d'] / 2)
            c.mark('door', c.circ(*l2w(l['x'], l['z'], l['rotY'], 0, l['d'] / 2 + 1.6), 1.9))
            self.poi('poi_' + l['id'], 'landmark', l['name'], *fr, 4.0, 10, ref=i)

    # ------------------------------------------------------------ house numbers: odd left, even right as in the city (Sumska: odd = west)
    def make_numbers(self):
        c = self.c
        side = {}
        for o in [dict(o=b['rec'], s=b['street'], x=b['x'], z=b['z']) for b in c.buildings if b.get('street')] + [dict(o=l.get('b') or l['rec'], s=l['street'], x=l['x'], z=l['z'], lot=l) for l in c.lots]:
            ln = c.st[o['s']]['line']
            _, t = ln.near(o['x'], o['z'])
            a, b = ln.off(t, 1), ln.at(t)
            left = (o['x'] - b[0]) * (a[0] - b[0]) + (o['z'] - b[1]) * (a[1] - b[1]) < 0
            if o['s'] == 'sumska':
                left = o['x'] < b[0]
            side.setdefault((o['s'], left), []).append((t, o))
        self.num = {}
        inv = {plan.SUMSKA_NO[k]: next(l for l in c.landmarks if l['id'] == k) for k in plan.SUMSKA_NO}
        for (sid, left), lst in side.items():
            lst.sort(key=lambda q: q[0])
            par, no = (1 if left else 0), None
            fix = sorted((c.st[sid]['line'].near(l['x'], l['z'])[1], n) for n, l in inv.items() if n % 2 == par) if sid == 'sumska' else []
            used = {n for _, n in fix}
            last, suf = (-1 if left else 0), 0
            for q, (t, o) in enumerate(lst):
                cap = min((n for ft, n in fix if ft > t), default=9999)
                low = max((n for ft, n in fix if ft <= t), default=last)
                n = max(last, low) + 2
                while n in used:
                    n += 2
                if n >= cap:
                    suf += 1
                    txt = f'{max(last, low)}{"абвгдежз"[min(suf, 8) - 1]}'
                else:
                    last, suf, txt = n, 0, str(n)
                name = c.st[sid]['name']
                o['o'].update(number=txt, address=f'{name}, {txt}')
                self.num.setdefault(sid, []).append((o['x'], o['z'], txt))
                if 'lot' in o:
                    o['lot']['rec'].update(number=txt, address=f'{name}, {txt}')
        cnt = {}
        for b in c.buildings:                      # houses inside the blocks: number of the nearest house with a building index
            if b.get('street') or 'rec' not in b:
                continue
            sid, (x, z, txt) = min(((s, q) for s, v in self.num.items() for q in v if c.st[s]['cls'] != 'drive'), key=lambda e: math.hypot(e[1][0] - b['x'], e[1][1] - b['z']))
            cnt[sid, txt] = cnt.get((sid, txt), 1) + 1
            b['rec'].update(number=f'{txt}к{cnt[sid, txt]}', address=f'{c.st[sid]["name"]}, {txt}, корпус {cnt[sid, txt]}')
        for b in c.buildings:
            if 'rec' in b and b['rec'].get('kind') == 'flats':
                b['rec']['name'] = b['rec']['address']
        for l in c.lots:
            if 'b' in l:
                l['b'].update(number=l['rec']['number'], address=l['rec']['address'])
                self.w['props'].append(dict(id=self.nid('house_number'), kind='house_number', x=l['b']['x'], z=l['b']['z'], rotY=l['b']['rotY'], params=dict(text=l['rec']['number'], b=l['b']['id']), b=l['b']['id'], at='door'))

    # ------------------------------------------------------------ tram, trolleybus, metro, cable car
    def route(self, via, last):
        ls = [Line([(411, -186), (430, -172), (470, -112), (510, -88), (544, -58)]) if i == 'svob' else self.c.st[i]['line'] for i in via]
        cut = []
        for a, b in zip(ls, ls[1:]):
            best = min(((b.near(*a.at(t))[0], t) for t in np.arange(0, a.len + .01, 3)), key=lambda q: q[0])
            cut.append((best[1], b.near(*a.at(best[1]))[1]))
        out = []
        for i, ln in enumerate(ls):
            s = cut[i - 1][1] if i else (0 if cut[0][0] > ln.len / 2 else ln.len)
            e = cut[i][0] if i < len(cut) else (ln.len if last == 'end' else 0)
            n = max(1, int(abs(e - s) / 4))
            out += [(ln.at(s + (e - s) * k / n), via[i], s + (e - s) * k / n) for k in range(n + 1)]
        return out

    def make_transport(self):
        c, w = self.c, self.w
        marks = [(l['x'], l['z'], plan.SHORT.get(l['id'], l['name']).split(' (')[0]) for l in c.landmarks]
        self.stops = []
        last = dict(t6='end', t20='end', t12='end', tb2='start')
        for t in plan.TRAMS + plan.TROLLEY:
            pts = self.route(t['via'], last[t['id']])
            cum = [0.0]
            for (p, *_), (q, *_) in zip(pts, pts[1:]):
                cum.append(cum[-1] + math.dist(p, q))
            stops, nxt = [], 6.0
            kind = 'tram' if t['id'][1].isdigit() else 'trolley'
            for k, (p, sid, s) in enumerate(pts):
                if cum[k] < nxt or sid == 'svob':
                    if not (k == len(pts) - 1 and cum[k] - stops[-1][1] > 60):
                        continue
                old = next((q for q in self.stops if q['street'] == sid and math.hypot(q['x'] - p[0], q['z'] - p[1]) < 34), None)
                if not old:
                    st = c.st[sid]
                    for ds in (0, 6, -6, 12, -12, 18):
                        for sd in (1, -1):
                            q = s + ds
                            if old or not 2 < q < st['line'].len - 2:
                                continue
                            off = sd * (st['w'] / 2 + st['sw'] - .7)
                            x, z = st['line'].off(q, off)
                            if c.hit(c.circ(x, z, .8), ('solid', 'bld', 'water', 'road', 'door', 'deck', 'rail')):
                                continue
                            near = min(marks, key=lambda m: math.hypot(m[0] - x, m[1] - z))
                            cross = [j['b'] if j['a']['id'] == sid else j['a'] for j in self.joint if sid in (j['a']['id'], j['b']['id']) and math.hypot(j['x'] - x, j['z'] - z) < 45]
                            name = near[2] if math.hypot(near[0] - x, near[1] - z) < 55 else next((e['name'] for e in cross if e['name'] != st['name']), st['name'])
                            if any(e['name'] == name for e in self.stops):
                                name = next((e['name'] for e in cross if e['name'] != st['name'] and not any(g['name'] == e['name'] for g in self.stops)), f'{name} — {st["name"]}')
                            face = math.atan2(st['line'].at(q)[0] - x, st['line'].at(q)[1] - z)
                            old = dict(id=self.nid('stop'), name=name, x=R2(x), z=R2(z), rotY=R3(face), street=sid, kinds=[])
                            bx, bz = l2w(x, z, face, 0, -.55)
                            pid = self.prop('bus_stop', bx, bz, face, dict(kind=kind + '_stop', text=name), m=0, no=('solid', 'bld', 'water', 'road', 'deck'), label='Ждать транспорт', tags=('transit',))
                            if pid:
                                old['x'], old['z'] = (R2(v) for v in l2w(bx, bz, face, 1.25, .45))
                            else:
                                self.prop('road_sign', *l2w(x, z, face, .9, .35), face, dict(kind='stop', text=name), force=True)
                            old['prop'] = pid
                            self.stops.append(old)
                            c.mark('door', c.circ(old['x'], old['z'], .7))
                if old:
                    if not any(q['id'] == old['id'] for q, _ in stops):
                        stops.append((old, cum[k]))
                        if kind not in old['kinds']:
                            old['kinds'].append(kind)
                    nxt = cum[k] + 125
            w['transit'].append(dict(id=t['id'], kind=kind, name=t['name'], to=t['to'], color=t['color'], wait=40, path=[[R2(p[0]), R2(p[1])] for p in thin([q[0] for q in pts], .15)], stops=[dict(id=q['id'], name=q['name'], x=q['x'], y=R2(self.h(q['x'], q['z'])), z=q['z']) for q, _ in stops],
                                     legs=[[i, i + 1, round((stops[i + 1][1] - stops[i][1]) / 8 + 6)] for i in range(len(stops) - 1)]))
        for q in self.stops:
            self.poi('poi_' + q['id'], 'busstop', 'Остановка «' + q['name'] + '»', q['x'], q['z'], 2.5, 6)
        ms = []
        for i, name, line, x, z, r in plan.METRO:
            p = self.near('metro_entrance', x, z, r, 26, m=.6, params=dict(text=name, line=line))
            if not p:
                continue
            fx, fz = l2w(p['x'], p['z'], p['rotY'], 0, 4.6)
            c.mark('door', c.obb(*l2w(p['x'], p['z'], p['rotY'], 0, 3), 1.9, 2.4, p['rotY']))
            ms.append(dict(id=i, name=name, line=line, x=R2(fx), y=R2(self.h(fx, fz)), z=R2(fz)))
            self.poi('poi_' + i, 'metro', 'Метро «' + name + '»', fx, fz, 3.0, 10, ref=p['id'])
        ix = {m['id']: k for k, m in enumerate(ms)}
        legs = [('m_vokzal', 'm_rynok', 14), ('m_rynok', 'm_konst', 12), ('m_konst', 'm_sport', 20), ('m_konst', 'm_univer', 16), ('m_univer', 'm_barab', 26), ('m_barab', 'm_salt', 16), ('m_univer', 'm_botsad', 18), ('m_univer', 'm_sport', 26)]
        w['transit'].append(dict(id='metro', kind='metro', name='Метро', wait=25, lines=[dict(n=1, name='Холодногорско-Заводская', color='#c8402f'), dict(n=2, name='Салтовская', color='#2f6fb0'), dict(n=3, name='Алексеевская', color='#3f8f4f')], stops=ms, legs=[[ix[a], ix[b], t] for a, b, t in legs if a in ix and b in ix]))
        a, b = (next(l for l in c.landmarks if l['id'] == k) for k in ('cable_p', 'cable_pp'))
        st = [dict(id='cab_' + l['id'], name=l['name'], x=R2(p[0]), y=R2(self.h(*p)), z=R2(p[1])) for l in (a, b) for p in [l2w(l['x'], l['z'], l['rotY'], 0, l['d'] / 2 + 1.6)]]
        L = sum(math.dist(p, q) for p, q in zip(plan.CABLE, plan.CABLE[1:]))
        w['transit'].append(dict(id='cable', kind='cable', name='Канатная дорога', to='Парк — Саржин Яр — Павлово Поле', color='#c8402f', wait=15, path=[list(p) for p in plan.CABLE], stops=st, legs=[[0, 1, round(L / 3.2)]]))

    # ------------------------------------------------------------ yards
    def make_yards(self):
        c, w, rng = self.c, self.w, self.rng
        no = ('solid', 'bld', 'water', 'road', 'door', 'deck')
        for k, y in enumerate(c.yards):
            i, x, z, r = f'yard_{k + 1}', y['x'], y['z'], y['rotY']
            P = lambda kind, lx, lz, rr=0.0, **kw: self.prop(kind, *l2w(x, z, r, lx, lz), r + rr, **dict(dict(no=no, m=.05), **kw))
            surf = dict(sport='dirt', play='dirt', garage='asphalt', parking='asphalt', shop='slab', garden='gravel', drying='dirt')[y['kind']]
            w['plazas'].append(dict(id='pl_' + i, surface=surf, shape='poly', poly=[[R2(a), R2(b)] for a, b in rect_poly(x, z, y['w'] / 2, y['d'] / 2, r)]))
            w['yards'].append(dict(id=i, kind=y['kind'], x=R2(x), z=R2(z), rotY=r, w=y['w'], d=y['d'], district=y['district']))
            K = y['kind']
            if K == 'sport':
                P('goal', -11.2, 0, PI / 2)
                P('goal', 11.2, 0, -PI / 2)
                P('bench', -4, 5.9, PI)
                P('bench', 4, 5.9, PI)
                self.poi('poi_' + i, 'sport', 'Спортивная площадка', x, z, 5, 10)
            elif K == 'play':
                P('swing_set', -3.8, -3.2)
                P(rng.choice(('slide', 'climber')), 1.0, -2.6)
                P(rng.choice(('sandbox', 'carousel')), 4.4, -2.8)
                P(rng.choice(('seesaw', 'spring_horse')), 4.2, 1.2)
                P('bench', -3.5, 3.9, PI)
                P('bench', .5, 3.9, PI)
                self.poi('poi_' + i, 'playground', 'Детская площадка', *l2w(x, z, r, -1, .9), 4, 8)
            elif K == 'garage':
                P('garage_row' if y['w'] > 15 else 'garage_pair', 0, 0, m=0)
            elif K == 'parking':
                for q in range(5):
                    lx, lz = -6 + q * 3.0, -2.6
                    gx, gz = l2w(x, z, r, lx, lz)
                    w['parkings'].append(dict(id=self.nid('park'), x=R2(gx), z=R2(gz), rotY=R3(r), w=2.6, d=5))
                    if rng.random() < .5:
                        P(rng.choice(('car_sedan', 'car_hatch', 'car_hatch', 'van')), lx, lz, rng.choice((0, PI)), params=dict(color=rng.choice(('#b8503b', '#4f7389', '#e6e2d6', '#3f4a52', '#c9a24b', '#6b8a63'))))
            elif K == 'shop':
                P('kiosk', 0, -1.6, params=dict(text='Киоск'))
                P('bench', 3.2, 1.2, -PI / 2)
                P('bin', -2.6, -.2)
            elif K == 'garden':
                self.bed(*l2w(x, z, r, -3.2, -2.4), 2.6, 1.2, r)
                self.bed(*l2w(x, z, r, 3.2, -2.4), 2.6, 1.2, r)
                P(rng.choice(('chess_table_out', 'picnic_table', 'garden_bed', 'birdbath')), 0, 1.4)
                P('bench', 0, -3.4)
                self.poi('poi_' + i, 'garden', 'Дворовый сад', *l2w(x, z, r, 0, -.9), 3, 5)
            elif K == 'drying':
                P('clothesline', -1.8, -1.6)
                P('clothesline', -1.8, 1.2)
                P('bench', 3.6, 0, -PI / 2)
            c.mark('yard', c.obb(x, z, y['w'] / 2 + .3, y['d'] / 2 + .3, r))

    def bed(self, x, z, w, d, rot, palette=None):
        if self.c.hit(self.c.obb(x, z, w / 2 + .15, d / 2 + .15, rot), ('solid', 'bld', 'water', 'road', 'door', 'deck')):
            return
        i = self.nid('bed')
        self.w['beds'].append(dict(id=i, shape='rect', x=R2(x), z=R2(z), w=w, d=d, rotY=R3(norm_a(rot)), palette=palette or self.rng.choice(('spring', 'warm', 'cool', 'rose', 'mixed')), border='stone'))
        self.w['forbid'].append(dict(id=self.nid('forb'), kind='bed', shape='rect', x=R2(x), z=R2(z), w=w, d=d, rotY=R3(norm_a(rot))))
        self.c.mark('solid', self.c.obb(x, z, w / 2, d / 2, rot))

    # ------------------------------------------------------------ lamps, benches, signs along streets
    def make_street_furniture(self):
        c = self.c
        no = ('solid', 'bld', 'water', 'road', 'door', 'deck', 'rail', 'kids', 'quarter')
        for s in c.st.values():
            ln = s['line']
            step, sd, t, k = (30 if s['cls'] == 'drive' else 26), 1, 7.0, 0
            while t < ln.len - 5:
                x, z = ln.off(t, sd * (s['w'] / 2 + .42))
                fc = math.atan2(ln.at(t)[0] - x, ln.at(t)[1] - z)
                if self.prop('lamp_street', x, z, fc, m=0, no=no):
                    k += 1
                    if k % 3 == 0 and s['cls'] != 'drive':
                        self.prop('bin', *ln.off(t + 1.1, sd * (s['w'] / 2 + .45)), fc, m=0, no=no)
                    if k % 11 == 5 and s['cls'] != 'drive':
                        self.prop('hydrant', *ln.off(t - 1.6, sd * (s['w'] / 2 + .4)), fc, m=0, no=no)
                if s['sw'] >= 2.6 and k % 2:
                    q = t + 13
                    if q < ln.len - 5:
                        self.prop('bench', *ln.off(q, sd * (s['w'] / 2 + s['sw'] - .45)), math.atan2(ln.at(q)[0] - ln.off(q, sd * 3)[0], ln.at(q)[1] - ln.off(q, sd * 3)[1]), m=0, no=no)
                sd, t = -sd, t + step
            for e in (6.5, ln.len - 6.5):
                if ln.len > 26:
                    for d in (1, -1):
                        x, z = ln.off(e, d * (s['w'] / 2 + s['sw'] - .25))
                        if self.prop('street_sign', x, z, math.atan2(*ln.tan(e)) + PI / 2, dict(text=s['name']), m=0, no=no):
                            break
        for q in self.w['crossings']:
            if q['id'].startswith('cross_k') and self.rng.random() < .5:
                s = c.st[q['street']]
                x, z = l2w(q['x'], q['z'], q['rotY'], q['width'] / 2 + .8, s['w'] / 2 + .4)
                self.prop('road_sign', x, z, q['rotY'], dict(kind='crossing'), m=0, no=('solid', 'bld', 'road', 'water', 'deck'))

    # ------------------------------------------------------------ parks, squares, jobs in the open
    def make_parks(self):
        c, rng = self.c, self.rng
        no = ('solid', 'bld', 'water', 'road', 'door', 'deck', 'path', 'rail', 'kids', 'quarter')
        for p in c.paths.values():
            ln = p['line']
            wild = p.get('surf') == 'dirt'
            t, sd, k = 6.0, 1, 0
            while t < ln.len - 4:
                off = p['w'] / 2 + .75
                x, z = ln.off(t, sd * off)
                fc = math.atan2(ln.at(t)[0] - x, ln.at(t)[1] - z)
                if k % 2 == 0:
                    self.prop('lamp_park', x, z, fc, m=0, no=no)
                elif not wild or k % 4 == 1:
                    if self.prop('bench', x, z, fc, m=0, no=no[:-4] + ('rail', 'kids', 'quarter')) and k % 4 == 1:
                        self.prop('bin', *ln.off(t + 1.5, sd * off), fc, m=0, no=no)
                t, k, sd = t + (16 if wild else 11), k + 1, -sd if k % 2 else sd
        items = [  # kind, x, z, turn, params
            ('fountain_main', 452, -30, 0), ('gazebo', 420, 30, 0), ('bandstand', 404, -22, 1.2), ('statue', 480, 32, 0), ('kiosk', 490, 5, 0), ('kiosk', 470, -24, 0), ('chess_table_out', 430, -20, 0), ('chess_table_out', 434, -24, 0), ('notice_board_out', 500, 30, 1.3), ('viewpoint_scope', 356, 30, -1.6), ('viewpoint_scope', 358, -20, -1.6),
            ('fountain_small', 516, 228, 0), ('fountain_small', 536, 90, 0), ('statue', 543, 96, -1.3), ('fountain_small', 468, 335, 0), ('notice_board_out', 455, 300, 1.4), ('flower_cart', 470, 262, 0), ('kiosk', 476, 322, -1.5), ('clock_post', 467, 345, 0), ('post_box', 452, 262, 0),
            ('fountain_main', 428, -138, 0), ('notice_board_out', 500, -84, 0), ('kiosk', 480, -108, 0), ('flower_cart', 520, -76, 0), ('statue', 470, -98, 0), ('post_box', 536, -66, 0),
            ('fountain_small', 12, 353, 0), ('kiosk', 14, 334, 0), ('kiosk', 14, 374, 0), ('clock_post', 8, 340, 0), ('notice_board_out', 8, 366, 1.57), ('statue', 19, 353, 1.57), ('flower_cart', 6, 328, 0),
            ('fountain_main', 300, 384, 0), ('kiosk', 320, 372, 0), ('flower_cart', 318, 396, 0), ('notice_board_out', 296, 402, 0), ('statue', 312, 366, 0),
            ('fountain_main', 676, -400, 0), ('kiosk', 660, -388, 0), ('kiosk', 690, -410, 0), ('carousel', 688, -448, 0), ('swing_set', 700, -478, 0), ('climber', 676, -470, 0), ('sandbox', 668, -480, 0), ('gazebo', 640, -462, 0), ('statue', 710, -384, 0), ('notice_board_out', 716, -396, 0), ('flower_cart', 700, -390, 0), ('bandstand', 650, -372, 0), ('picnic_table', 628, -480, 0), ('chess_table_out', 662, -350, 0), ('chess_table_out', 666, -345, 0),
            ('picnic_table', 470, -452, 0), ('gazebo', 480, -470, 0), ('fishing_spot', 1064, 468, 0), ('gazebo', 1100, 470, 0), ('swing_set', 1024, 520, 0), ('slide', 1032, 528, 0), ('kiosk', 1086, 440, 0), ('statue', 1088, 462, 0), ('notice_board_out', 1040, 470, 0),
            ('gazebo', 940, -120, 0), ('picnic_table', 884, -180, 0), ('fishing_spot', 916, -170, 0), ('kiosk', 878, -230, 0), ('swing_set', 960, -160, 0), ('statue', 950, -90, 0),
            ('gazebo', 60, -390, 0), ('picnic_table', 20, -420, 0), ('swing_set', 100, -410, 0), ('kiosk', 120, -380, 0), ('statue', 60, -430, 0), ('notice_board_out', 140, -400, 0),
            ('gazebo', 580, 550, 0), ('picnic_table', 556, 552, 0), ('statue', 392, 468, 0), ('gazebo', 404, 474, 0), ('campfire', -150, -260, 0), ('log', -148, -257, 0), ('campfire', 660, -574, 0), ('log', 663, -574, 0), ('campfire', -120, -520, 0),
            ('kiosk', 1070, 100, 0), ('kiosk', 1110, 98, 0), ('notice_board_out', 1090, 99, 0), ('fountain_small', 1100, 101, 0), ('kiosk', 862, 454, .7), ('statue', 872, 446, .7), ('notice_board_out', 850, 466, .7), ('fountain_small', 634, 98, 0),
            ('well', -40, 190, 0), ('statue', 1030, -160, 0), ('notice_board_out', 1040, -120, 0), ('statue', 20, -528, 0), ('notice_board_out', 60, -528, 0), ('notice_board_out', -190, 440, 0), ('notice_board_out', 850, -340, 0), ('notice_board_out', 1110, -350, 0), ('notice_board_out', 150, 540, 0)]
        for kind, x, z, r in items:
            self.near(kind, x, z, r, 16, no=no if kind not in ('fountain_main', 'statue') else no[:6] + ('rail', 'kids', 'quarter'))
        # building site in the industrial district: work for builders
        for k, (kind, dx, dz) in enumerate((('house_frame', 0, 0), ('scaffold', 0, 6), ('crane', 9, 0), ('brick_pile', -7, 3), ('plank_pile', -7, -2), ('sand_pile', 7, 6), ('cement_mixer', 5, -6), ('notice_board_out', -9, 7))):
            self.near(kind, 1040 + dx, 580 + dz, 0, 14, no=no)
        self.poi('poi_site_2', 'work', 'Стройка в Индустриальном районе', 1034, 588, 5, 12, jobs=['builder'])
        for g in c.gr:                                     # flower beds along the main alleys
            if g['type'] in ('park', 'garden') and len(g['poly']) > 3:
                xs, zs = [p[0] for p in g['poly']], [p[1] for p in g['poly']]
                for k in range(6 if g['type'] == 'garden' else 12):
                    x, z = rng.uniform(min(xs), max(xs)), rng.uniform(min(zs), max(zs))
                    if town.in_poly(x, z, g['poly']) and not c.hit(c.obb(x, z, 2.2, 1.6, 0), no):
                        self.bed(x, z, rng.choice((2.4, 3.0)), rng.choice((1.2, 1.6)), rng.choice((0, .8, 1.6, 2.4)))

    # ------------------------------------------------------------ trees and bushes
    def make_trees(self):
        c, w = self.c, self.w
        c.L['yard'] |= veg.grow(c.L['solid'] | c.L['door'], 5)
        c.rng = random.Random(9)
        self.n_tree = 0
        for t in veg.trees(c):
            i = self.nid('tree')
            r = town.TRUNK[t['species']] * t['scale']
            y = self.h(t['x'], t['z'])
            w['trees'].append(dict(id=i, **t, r=R3(r)))
            self.col('c', t['x'], t['z'], r, 0, 0, y - .3, y + 5, 'wood', 'tree', i)
        # hedges and bushes near houses
        near = veg.grow(c.L['bld'], 9) & ~c.L['bld'] & ~c.L['pave'] & ~c.L['path'] & ~c.L['yard'] & ~c.L['plaza'] & ~c.L['quarter'] & ~c.L['shore'] & ~c.L['road'] & ~c.L['lot'] & ~c.L['keep']
        js, is_ = np.nonzero(near[::7, ::7])
        rng = random.Random(5)
        for j, i in zip(js * 7, is_ * 7):
            if rng.random() < .3:
                x, z = X0 + (i + .5) * RES, Z0 + (j + .5) * RES
                k, sc = rng.choice(('round', 'flowering', 'juniper')), rng.uniform(.8, 1.15)
                r = town.BUSH_R[k] * sc
                b, y = self.nid('bush'), self.h(x, z)
                w['bushes'].append(dict(id=b, kind=k, x=R2(x), z=R2(z), scale=R2(sc), r=R3(r)))
                self.col('c', x, z, r * .8, 0, 0, y - .2, y + 1.3 * sc, 'foliage', 'bush', b)

    def make_zones(self):
        c, w = self.c, self.w
        adr = {l['houseId']: l.get('address', '') for l in w['lots']}
        for p in w['plots']:
            p['address'] = adr[p['building']]
        for b in w['buildings']:                          # docs/ECONOMY.md, register_block; skip = numbers that are premises, not flats
            if b.get('arch') == 'block':
                est = b['style']['family'] in ('khru', 'panel')
                w['blocks'].append(dict(id=b['id'], address=b['address'], district='estate' if est else 'center', entrances=b['entrances'], floors=b['floors'], perLanding=list(sections.TYPES[b['type']]['kinds']), starter=.5 if est else 0, **({'skip': [int(k) for k in b['shops']]} if b.get('shops') else {})))
        flats, plots = {}, {}
        for b in w['buildings']:
            if b.get('arch') == 'block':
                flats[b['district']] = flats.get(b['district'], 0) + b['flats']
        for l in w['lots']:
            if 'district' in l:
                q = plots.setdefault(l['district'], [0, 0])
                q[l['state'] == 'built'] += 1
        for i, name, typ, poly, *_ in plan.D:
            w['zones'].append(dict(id='d_' + i, type=ZONE[typ], name=name, poly=[list(p) for p in poly]))
            w['districts'].append(dict(id=i, name=name, type=typ, base=BASE[typ], flats=flats.get(i, 0), plots=plots.get(i, [0, 0])[0], houses=plots.get(i, [0, 0])[1], poly=[list(p) for p in poly]))
        w['districts'].insert(0, dict(id='old', name='Старый квартал', type='old', base=3, flats=0, plots=6, houses=42, poly=c.old['edge'][::4]))
        for g in c.gr:
            w['zones'].append(dict(id='g_' + g['id'], type=ZONE[g['type']], name=g['name'], poly=[[R2(a), R2(b)] for a, b in g['poly']]))
            x, z = sum(p[0] for p in g['poly']) / len(g['poly']), sum(p[1] for p in g['poly']) / len(g['poly'])
            self.poi('poi_g_' + g['id'], 'forest' if g['type'] == 'forest' else 'park', g['name'], x, z, 6, 14)
        for q in c.sq:
            x, z = sum(p[0] for p in q['poly']) / len(q['poly']), sum(p[1] for p in q['poly']) / len(q['poly'])
            self.poi('poi_sq_' + q['id'], 'square', q['name'], x, z, 6, 16, jobs=['musician', 'photographer', 'street_cleaner', 'bus_guide'])

    # ------------------------------------------------------------ walkability: raster of all colliders, flood fill, snapping of points
    def walk(self):
        c, w = self.c, self.w
        free = poly_mask([c.edge]) & (~poly_mask([f['poly'] for f in w['forbid'] if f['shape'] == 'poly']) | c.L['deck'] | self.old_deck())
        for f in w['forbid']:
            if f['shape'] == 'rect':
                sl, m = c.obb(f['x'], f['z'], f['w'] / 2, f['d'] / 2, f['rotY'])
                free[sl] &= ~m
            elif f['shape'] == 'circle':
                sl, m = c.circ(f['x'], f['z'], f['r'])
                free[sl] &= ~m
        for q in w['colliders']:
            y = self.h(q['x'], q['z'])
            if q['y0'] > y + 1.4 or q['y1'] < y + .3 or q.get('tag') == 'gate':
                continue
            sl, m = c.circ(q['x'], q['z'], q['r'] + .25) if q['t'] == 'c' else c.obb(q['x'], q['z'], q['hw'] + .25, q['hd'] + .25, q['rotY'])
            free[sl] &= ~m
        for b in w['buildings']:
            sl, m = c.obb(b['x'], b['z'], b['w'] / 2 + .25, b['d'] / 2 + .25, b['rotY'])
            free[sl] &= ~m
        seen = np.zeros_like(free)
        s = w['spawn']
        st = [(int((s['z'] - Z0) / RES), int((s['x'] - X0) / RES))]
        while st:                                          # scan-line flood fill
            j, i = st.pop()
            if seen[j, i] or not free[j, i]:
                continue
            row = free[j] & ~seen[j]
            a = i
            while a > 0 and row[a - 1]:
                a -= 1
            b = i
            while b < NX - 1 and row[b + 1]:
                b += 1
            seen[j, a:b + 1] = True
            for k in (j - 1, j + 1):
                if 0 <= k < NZ:
                    m = free[k, a:b + 1] & ~seen[k, a:b + 1]
                    on = np.nonzero(m & ~np.concatenate(([False], m[:-1])))[0]
                    st += [(k, a + int(q)) for q in on]
        self.free, self.seen = free, seen
        return seen

    def old_deck(self):
        c = self.c
        m = np.zeros((NZ, NX), bool)
        for s in c.old['supports']:
            sl, q = c.obb(s['x'], s['z'], s['hw'], s['hd'], s['rotY'])
            m[sl] |= q
        return m

    def reach(self, x, z, r=.75):
        sl, X, Z = self.c.win(x, z, r)
        m = ((X - x) ** 2 + (Z - z) ** 2 <= r * r) & self.seen[sl]
        if not m.any():
            return None
        d = np.where(m, (X - x) ** 2 + (Z - z) ** 2, 1e9)
        j, i = np.unravel_index(int(d.argmin()), d.shape)
        return float(X[i]), float(Z[j, 0])

    def make_finish(self):
        """things that nobody can reach are taken out, points of interest are moved to the nearest free ground"""
        w, c = self.w, self.c
        self.walk()
        drop = set()
        for q in w['interact']:
            if '_k' in q['id'] and not self.reach(q['x'], q['z'], .6):
                drop.add(q['ref'])
        for k in ('props', 'beds'):
            w[k] = [o for o in w[k] if o['id'] not in drop]
        w['interact'] = [q for q in w['interact'] if q.get('ref') not in drop]
        w['colliders'] = [q for q in w['colliders'] if q.get('ref') not in drop]
        w['supports'] = [q for q in w['supports'] if q.get('tag') not in drop]
        self.dropped = sorted(drop)
        self.walk()
        self.bad = []
        old = {p['id'] for p in c.old['pois']}
        for p in w['pois']:
            if p['id'] in old:
                continue
            q = self.reach(p['x'], p['z'], .4) or self.reach(p['x'], p['z'], 6) or self.reach(p["x"], p["z"], 60)
            if not q:
                self.bad.append(('poi', p['id'], p['x'], p['z']))
                continue
            if math.dist(q, (p['x'], p['z'])) > .5:
                p['x'], p['z'] = R2(q[0]), R2(q[1])
        for t in w['transit']:
            for s in t['stops']:
                q = self.reach(s['x'], s['z'], .3) or self.reach(s['x'], s['z'], 5)
                if not q:
                    self.bad.append(('stop', t['id'], s['id'], s['x'], s['z']))
                elif math.dist(q, (s['x'], s['z'])) > .36:
                    s['x'], s['z'] = R2(q[0]), R2(q[1])
                s['y'] = R2(self.h(s['x'], s['z']))
        H = self.c.H
        w['relief'] = dict(x0=X0, z0=Z0, step=HS, nx=H.shape[1], nz=H.shape[0], h=[int(round(v * 100)) for v in H.ravel()])


def outside_doors(b, arch):
    """world points one step in front of every street door"""
    if b.get('arch') == 'block':
        out = []
        T = sections.TYPES[b['type']]
        for n, e, f, name in sections.units(b):
            dx = -b['w'] / 2 + T['w'] * (e + .5)
            if f == 0:
                out.append(('entry', dx + T['xs'], 6.1))
                if name[0] == 'U':
                    out.append((name, dx + sections.door_x(name[1:].split('_')[0]), 6.1))
    else:
        src = arch[b['arch']] if 'arch' in b else b
        out = []
        for d in src['doors']:
            if d['kind'] == 'entry':
                r = d['rotY']
                f = (math.sin(r), math.cos(r))
                k = 1 if f[0] * d['x'] + f[1] * d['z'] > 0 else -1
                out.append(('entry', d['x'] + f[0] * k * .7, d['z'] + f[1] * k * .7))
    return [(n, *l2w(b['x'], b['z'], b['rotY'], lx, lz)) for n, lx, lz in out]


def save(w, tpl, arch, folder, size=64):
    """index.json, c_<ix>_<iz>.json, templates.json, arch/<id>.json; returns sizes"""
    sys.path.insert(0, ROOT)
    from backend.world import areas
    extra = ('landmarks', 'yards', 'rail_crossings')
    old = areas.PLACED
    areas.PLACED = tuple(old) + tuple(k for k in extra if k not in old)
    light = [b if b.get('arch') else dict({k: v for k, v in b.items() if k not in sections.LISTS + ('levels', 'features')}, arch=b['id']) for b in w['buildings']]
    try:
        index, parts = areas.split(dict(w, buildings=light), size)
    finally:
        areas.PLACED = old
    os.makedirs(os.path.join(folder, 'arch'), exist_ok=True)
    out = {}

    def put(name, o):
        b = json.dumps(o, ensure_ascii=False, separators=(',', ':')).encode()
        p = os.path.join(folder, name)
        with open(p + '.tmp', 'wb') as f:
            f.write(b)
        os.replace(p + '.tmp', p)
        out[name] = (len(b), len(gzip.compress(b, 6)))
    index['chunks'] = sorted(parts)
    index['arch'] = sorted(arch)
    names = {'c_' + a.replace(':', '_') + '.json': p for a, p in parts.items()}
    for f in os.listdir(folder):
        if f.startswith('c_') and f not in names:
            os.remove(os.path.join(folder, f))
    for n, p in names.items():
        put(n, p)
    put('templates.json', tpl)
    for i, b in arch.items():
        put(f'arch/{i}.json', b)
    put('index.json', index)
    return out


def generate(cache=None):
    if cache and os.path.exists(cache):
        c = pickle.load(open(cache, 'rb'))
    else:
        c = Blocks()
        if cache:
            pickle.dump(c, open(cache, 'wb'), 4)
    return World(c)


def main():
    a = sys.argv
    t = time.time()
    g = generate(a[a.index('--cache') + 1] if '--cache' in a else None)
    tpl = sections.templates()
    arch = {b['id']: b for b in g.c.old['buildings']}
    size = save(g.w, tpl, arch, a[a.index('--out') + 1] if '--out' in a else os.path.join(ROOT, 'shared', 'world'))
    ch = sorted(((v[1], k) for k, v in size.items() if k.startswith('c_')), reverse=True)
    print('\n'.join(g.log))
    print('unreachable points', g.bad, 'dropped', len(g.dropped), 'removed in the old quarter', len(g.gone))
    print({k: len(v) for k, v in g.w.items() if isinstance(v, list)})
    print('flats', sum(b.get('flats', 0) for b in g.w['buildings']), 'chunks', len(ch), 'largest', ch[:4], 'index', size['index.json'], 'total', [sum(v[i] for v in size.values()) for i in (0, 1)], f'{time.time() - t:.0f} s')
    return g


if __name__ == '__main__':
    main()
