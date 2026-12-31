"""Hierarchical navigation over the seamless town (docs/CONTRACT.md, section 3).

Layers: one outdoor grid (0.5 m, clustered for HPA*) and one 0.2 m grid per building level.
Links join layers: outer doors, open arches, stairs. A request is solved top-down: places -> layer segments -> cells,
then pulled straight; every shortcut is checked with the real physics. Jobs are generators, tick() slices them.

Path format: [(x, y, z, door_id | None), ...] without the start point, the last item is the goal.
A node with a door_id is the spot in FRONT of that door: arrive, open the door, wait until it is open, go on.

Nothing is rebuilt as a whole. The ground is worked out in tiles of 32 m, houses one by one; a start with a changed
world takes everything that did not change from the last cache file (so put the houses that players built into `world`).
While the game runs: set_building(id, present), add_area(part) for a new house or district, drop_area(id).
"""
import hashlib
import json
import marshal
import os
import random
import time
from array import array
from collections import OrderedDict, deque
from heapq import heappop, heappush
from math import atan2, ceil, cos, floor, sin, sqrt

from .physics import (BODY_H, BODY_R, LIFT, MAX_DROP, STEP_UP, Physics, _dist, owner_of, point_in_poly)

OUT_CS = 0.5
IN_CS = 0.2
K = 16                      # cluster side in outdoor cells
TILE = 32                   # metres, whole clusters: what is compared with the last cache file
COMFORT = 0.36              # clearance below this is allowed but not liked
WIDE = 0.62                 # clearance that needs no physics check on shortcuts
STEP_NAV = 0.40
C_PATH, C_LAWN, C_JUNCTION, C_ROAD = 10, 16, 18, 32
HARD_SOFT = 25.0            # cost factor of an occupied cell when the walker already stands in it
MAX_PULL = 26.0
INF = float('inf')
HALF = tuple(c / 20.0 for c in range(256))
CACHE_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), '.cache')

_DIRS = ((1, 0), (0, 1), (-1, 0), (0, -1), (1, 1), (-1, 1), (-1, -1), (1, -1))
_GAPS = ((0.14, 0), (-0.14, 0), (0, 0.14), (0, -0.14), (0.14, 0.14), (-0.14, 0.14), (0.14, -0.14), (-0.14, -0.14),
         (0.23, 0), (-0.23, 0), (0, 0.23), (0, -0.23))
_BACK = bytes((2, 3, 0, 1, 6, 7, 4, 5)) + bytes(248)       # opposite directions
_OFFS = ((0.08, 0), (-0.08, 0), (0, 0.08), (0, -0.08), (0.07, 0.07), (-0.07, 0.07), (0.07, -0.07), (-0.07, -0.07))


_MOVES = {}                  # (cells per row, cell side) -> neighbour tables, the same for all layers of a width


class Layer:
    """Grid in its own frame. cost 0 = blocked, else tenths of the price per metre."""

    def __init__(self, bid, level, ox, oz, nx, nz, cs, X=0.0, Z=0.0, C=1.0, S=0.0):
        self.b, self.level = bid, level
        self.ox, self.oz, self.nx, self.nz, self.cs = ox, oz, nx, nz, cs
        self.X, self.Z, self.C, self.S = X, Z, C, S
        n = nx * nz
        self.h = array('f', bytes(4 * n))
        self.cost = bytearray(n)
        self.wide = bytearray(n)
        self.nb = bytearray(n)
        self.comp = array('i', bytes(4 * n))
        self.base = None         # outdoors: price of the surface without obstacles
        self.tight = {}          # outdoors: blocked cell -> its price without obstacles
        self.raw = {}            # outdoors: height of shifted cells before the shift
        self.shift = {}          # cell -> (x, z) world point when the centre is not usable
        self.door_at = {}        # cell -> door id (doors inside of this layer)
        self.ends = []           # (link index, side)
        self.finish()

    def finish(self):
        nx = self.nx
        cs = self.cs
        if (nx, cs) not in _MOVES:
            step = [(a + b * nx, cs * sqrt(a * a + b * b), k) for k, (a, b) in enumerate(_DIRS)]
            _MOVES[(nx, cs)] = (tuple(o for o, _, _ in step),
                                tuple(tuple(step[k] for k in range(8) if m >> k & 1) for m in range(256)))
        self.off, self.moves = _MOVES[(nx, cs)]

    def half(self):
        """Cost halves as floats: price of a step = length * (half[a] + half[b])."""
        self.ch = [HALF[c] for c in self.cost]

    def point(self, i):
        p = self.shift.get(i)
        if p is not None:
            return p
        lx = self.ox + (i % self.nx + 0.5) * self.cs
        lz = self.oz + (i // self.nx + 0.5) * self.cs
        return self.X + lx * self.C + lz * self.S, self.Z - lx * self.S + lz * self.C

    def cell(self, x, z):
        dx = x - self.X
        dz = z - self.Z
        ix = floor((dx * self.C - dz * self.S - self.ox) / self.cs)
        iz = floor((dx * self.S + dz * self.C - self.oz) / self.cs)
        if 0 <= ix < self.nx and 0 <= iz < self.nz:
            return iz * self.nx + ix
        return -1

    def around(self, x, z, r):
        """Cells within r of a world point as (distance, cell), nearest first."""
        dx = x - self.X
        dz = z - self.Z
        fx = (dx * self.C - dz * self.S - self.ox) / self.cs - 0.5
        fz = (dx * self.S + dz * self.C - self.oz) / self.cs - 0.5
        q = r / self.cs
        out = []
        for iz in range(max(0, ceil(fz - q)), min(self.nz - 1, floor(fz + q)) + 1):
            for ix in range(max(0, ceil(fx - q)), min(self.nx - 1, floor(fx + q)) + 1):
                d = sqrt((ix - fx) ** 2 + (iz - fz) ** 2)
                if d <= q:
                    out.append((d * self.cs, iz * self.nx + ix))
        out.sort()
        return out

    def connect(self, box=None, solid=None):
        """Neighbour masks; `solid`: cells that are joined separately (narrow gaps)."""
        nx, nz, cost, h, nb = self.nx, self.nz, self.cost, self.h, self.nb
        off = self.off
        x0, z0, x1, z1 = box or (0, 0, nx - 1, nz - 1)
        if solid:
            cost = bytearray(cost)
            for i in solid:
                cost[i] = 0
        for iz in range(z0, z1 + 1):
            row = iz * nx
            edge_z = iz == 0 or iz == nz - 1
            for ix in range(x0, x1 + 1):
                i = row + ix
                if not cost[i]:
                    nb[i] = 0
                    continue
                if edge_z or ix == 0 or ix == nx - 1:
                    ok = [0 <= ix + a < nx and 0 <= iz + b < nz and cost[i + a + b * nx]
                          and abs(h[i + a + b * nx] - h[i]) <= STEP_NAV for a, b in _DIRS]
                else:
                    y = h[i]
                    ok = [cost[i + o] and -STEP_NAV <= h[i + o] - y <= STEP_NAV for o in off]
                m = 0
                if ok[0]:
                    m = 1
                if ok[1]:
                    m |= 2
                if ok[2]:
                    m |= 4
                if ok[3]:
                    m |= 8
                # diagonals only when both sides are free: no corner cutting, no slipping through thin fences
                if ok[4] and m & 3 == 3:
                    m |= 16
                if ok[5] and m & 6 == 6:
                    m |= 32
                if ok[6] and m & 12 == 12:
                    m |= 64
                if ok[7] and m & 9 == 9:
                    m |= 128
                nb[i] = m

    def label(self):
        nb, comp = self.nb, self.comp
        o0, o1, o2, o3 = self.off[:4]
        for i in range(len(comp)):
            comp[i] = 0
        self.sizes = [0]
        for s in range(len(comp)):
            if comp[s] or not self.cost[s]:
                continue
            c = len(self.sizes)
            comp[s] = c
            stack = [s]
            n = 0
            while stack:
                i = stack.pop()
                n += 1
                m = nb[i]
                if m & 1 and not comp[i + o0]:
                    comp[i + o0] = c
                    stack.append(i + o0)
                if m & 2 and not comp[i + o1]:
                    comp[i + o1] = c
                    stack.append(i + o1)
                if m & 4 and not comp[i + o2]:
                    comp[i + o2] = c
                    stack.append(i + o2)
                if m & 8 and not comp[i + o3]:
                    comp[i + o3] = c
                    stack.append(i + o3)
            self.sizes.append(n)

    _RAW = ('h', 'cost', 'wide', 'nb', 'comp')

    def dump(self):
        d = {k: getattr(self, k).tobytes() if isinstance(getattr(self, k), array) else bytes(getattr(self, k))
             for k in self._RAW}
        d['head'] = (self.b, self.level, self.ox, self.oz, self.nx, self.nz, self.cs, self.X, self.Z, self.C, self.S)
        d['shift'], d['door_at'], d['sizes'] = self.shift, self.door_at, self.sizes
        d['base'], d['tight'], d['raw'] = self.base, self.tight, self.raw
        return d

    @classmethod
    def load(cls, d):
        o = cls(*d['head'])
        for k in cls._RAW:
            v = getattr(o, k)
            if isinstance(v, array):
                a = array(v.typecode)
                a.frombytes(d[k])
                setattr(o, k, a)
            else:
                setattr(o, k, bytearray(d[k]))
        o.shift, o.door_at, o.sizes, o.base, o.tight = d['shift'], d['door_at'], d['sizes'], d['base'], d['tight']
        o.raw = d['raw']
        o.half()
        return o


class Link:
    """Passage between two layers. pts: world points (x, y, z) from side 0 to side 1, both ends included."""
    __slots__ = ('kind', 'b', 'door', 'layer', 'cell', 'pts', 'cost', 'len')

    def __init__(self, kind, b, door, layers, cells, pts, extra=0.0):
        self.kind, self.b, self.door, self.layer, self.cell, self.pts = kind, b, door, layers, cells, pts
        n = 0.0
        for p, q in zip(pts, pts[1:]):
            n += sqrt((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2)
        self.len = n
        self.cost = n * 1.2 + extra

    def dump(self):
        return self.kind, self.b, self.door, self.layer, self.cell, self.pts, self.cost - self.len * 1.2


class Job:
    """done; path (list) or None; reason None | 'locked' | 'no_path' | 'cancelled'."""
    __slots__ = ('start', 'goal', 'access', 'cb', 'done', 'path', 'reason', 'gen', 'cost')

    def __init__(self, start, goal, access, cb):
        self.start, self.goal, self.access, self.cb = start, goal, access, cb
        self.done = False
        self.path = self.reason = self.gen = None
        self.cost = 0.0

    def cancel(self):
        if not self.done:
            self.done = True
            self.reason = 'cancelled'


class Nav:
    def __init__(self, world, physics=None, cache=True, seed=None):
        t = time.perf_counter()
        self.world = world
        self.ph = physics or Physics(world)
        self.rng = random.Random(seed)
        self.defects = []            # human readable problems found in the world data
        self.locked = {}             # door id -> hard
        self.dyn = {}                # obstacle id -> ((x, z, r, y), [(layer index, cells)])
        self.dyn_cells = {}          # layer index -> {cell: count}
        self.dyn_ver = 0
        self.dyn_edges = {}          # cluster -> recomputed edges
        self.jobs = deque()
        self.cache = OrderedDict()
        self.absent = set()          # demolished or not built yet
        self.stale = set()           # clusters whose inner distances must be recomputed
        self.version = 0             # grows when buildings change: older paths may be wrong
        self.stats = {'jobs': 0, 'failed': 0, 'cache_hits': 0}
        self.from_cache = False
        self.reused = 0              # tiles taken from an older cache file
        self.pending = deque()       # areas that are being added by tick(): (id, steps)
        self.wcols = {}              # 16 m square -> outdoor collider records
        self.area_cols = {}          # area -> its outdoor collider records
        self._note_colliders(world.get('colliders') or (), True)
        path = old = d = None
        self.tiles = self._digests() if cache else {}
        if cache:
            folder = cache if isinstance(cache, str) else CACHE_DIR
            code = hashlib.blake2b(digest_size=5)
            here = os.path.dirname(os.path.abspath(__file__))
            for name in ('physics.py', 'nav.py'):
                with open(os.path.join(here, name), 'rb') as f:
                    code.update(f.read())
            whole = hashlib.blake2b(repr([b['id'] for b in world.get('buildings') or ()]).encode(), digest_size=10)
            for k in sorted(self.tiles):
                whole.update(repr(k).encode() + self.tiles[k])
            path = os.path.join(folder, f'nav_{code.hexdigest()}_{whole.hexdigest()}.bin')
            d = self._read(path)
            if d:
                self.layers = [Layer.load(x) for x in d['layers']]
                self.links = [Link(*x) for x in d['links']]
                self.nodes, self.edges, self.borders, self.defects = d['nodes'], d['edges'], d['borders'], d['defects']
                self.from_cache = True
            else:
                old = self._last(folder, f'nav_{code.hexdigest()}_')
        want = sorted(self.ph.absent)
        if not self.from_cache:
            for b in want:           # the stored grid always has every building in place
                self.ph.set_building(b, True)
            self._build(old)
            for b in want:
                self.ph.set_building(b, False)
            if path:
                self._save(path)
        del old, d
        self._index()
        for b in want:
            self.set_building(b, False)
        self.build_time = time.perf_counter() - t

    # ================================================================ cache file
    def _digests(self):
        """Tile -> digest of everything that its cells and the houses on it can feel."""
        w = self.world
        acc = {}

        def add(x0, z0, x1, z1, data, m=1.5):
            for tx in range(floor((x0 - m) / TILE), floor((x1 + m) / TILE) + 1):
                for tz in range(floor((z0 - m) / TILE), floor((z1 + m) / TILE) + 1):
                    acc.setdefault((tx, tz), []).append(data)

        def put(o, r, keys=None):
            data = json.dumps(o if keys is None else {k: o.get(k) for k in keys}, separators=(',', ':'))
            add(o['x'] - r, o['z'] - r, o['x'] + r, o['z'] + r, data)

        def segments(pts, half, head, closed):
            for k in range(0 if closed else 1, len(pts)):
                (ax, az), (bx, bz) = pts[k - 1][:2], pts[k][:2]
                add(min(ax, bx) - half, min(az, bz) - half, max(ax, bx) + half, max(az, bz) + half,
                    f'{head}{ax},{az},{bx},{bz}')

        for r in w.get('roads') or ():
            segments(r['points'], r['width'] / 2 + (r.get('sidewalk') or 0),
                     f"r{r.get('surface')},{r['width']},{r.get('sidewalk')}", bool(r.get('closed')))
        polys = [('e', w['edge'])] if w.get('edge') else []
        polys += [('w', f['poly']) for f in w.get('forbid') or () if f.get('shape') == 'poly']
        polys += [('p', p['poly']) for p in w.get('plazas') or () if p.get('shape') != 'circle' and p.get('poly')]
        for head, poly in polys:
            segments(poly, 0, head, True)
        for p in w.get('plazas') or ():
            if p.get('shape') == 'circle':
                put(p, p['r'], ('x', 'z', 'r'))
        for f in w.get('forbid') or ():
            if f.get('shape') != 'poly':
                put(f, f['r'] if f.get('shape') == 'circle' else f['w'] + f['d'])
        for h in w.get('hills') or ():
            put(h, h['r'])
        for c in w.get('crossings') or ():
            put(c, c['width'] + c['length'], ('x', 'z', 'rotY', 'width', 'length'))
        for c in (*(w.get('colliders') or ()), *(w.get('supports') or ())):
            put(c, c['r'] if c.get('t') == 'c' else c['hw'] + c['hd'])
        for b in w.get('buildings') or ():
            put(b, self._reach(b), ('id', 'x', 'z', 'rotY', 'w', 'd', 'levels', 'doors', 'stairs', 'supports', 'colliders'))
        out = {}
        for (tx, tz), items in acc.items():
            x, z = (tx + 0.5) * TILE, (tz + 0.5) * TILE
            h = hashlib.blake2b(digest_size=12)
            for t in items:
                h.update(t.encode() + b'|')
            h.update(repr([k for k, p in polys if point_in_poly(x, z, p)]).encode())
            out[(tx, tz)] = h.digest()
        return out

    @staticmethod
    def _reach(b):
        r = sqrt(b['w'] ** 2 + b['d'] ** 2) / 2 + 4
        for s in b.get('supports') or ():
            r = max(r, sqrt(s['x'] ** 2 + s['z'] ** 2) + s['hw'] + s['hd'])
        return r

    def _tiles_of(self, b):
        r = self._reach(b)
        return [(tx, tz) for tx in range(floor((b['x'] - r) / TILE), floor((b['x'] + r) / TILE) + 1)
                for tz in range(floor((b['z'] - r) / TILE), floor((b['z'] + r) / TILE) + 1)]

    @staticmethod
    def _read(path):
        try:
            with open(path, 'rb') as f:
                d = marshal.load(f)
            os.utime(path)
            return d if d['layers'] and 'tiles' in d else None
        except (OSError, EOFError, ValueError, TypeError, KeyError):
            return None

    def _last(self, folder, head):
        """The newest cache file of this code that has enough in common with the world."""
        try:
            names = sorted((os.path.join(folder, n) for n in os.listdir(folder) if n.startswith(head) and n.endswith('.bin')),
                           key=os.path.getmtime, reverse=True)
        except OSError:
            return None
        for n in names[:2]:
            d = self._read(n)
            if d:
                d['good'] = {k for k, v in self.tiles.items() if d['tiles'].get(k) == v}
                if len(d['good']) * 5 > len(self.tiles):
                    self.reused = len(d['good'])
                    return d
        return None

    def _save(self, path):
        try:
            folder = os.path.dirname(path)
            os.makedirs(folder, exist_ok=True)
            tmp = f'{path}.{os.getpid()}.tmp'
            with open(tmp, 'wb') as f:
                marshal.dump({'layers': [x.dump() for x in self.layers], 'links': [x.dump() for x in self.links],
                              'nodes': self.nodes, 'edges': self.edges, 'borders': self.borders, 'defects': self.defects,
                              'tiles': self.tiles}, f)
            os.replace(tmp, path)
            size = 0
            files = [os.path.join(folder, n) for n in os.listdir(folder) if n.startswith('nav_') and n.endswith('.bin')]
            for k, n in enumerate(sorted(files, key=os.path.getmtime, reverse=True)):
                size += os.path.getsize(n)
                if k > 3 or (k and size > 2e8):
                    os.remove(n)
        except OSError:
            pass

    # ================================================================ build
    def _build(self, old=None):
        self.layers = []
        self.links = []
        self._build_outdoor(old)
        index = {}
        have, had, same = {}, {}, set()
        if old:
            have = {tuple(x['head'][:2]): x for x in old['layers'][1:]}
            for x in old['links']:
                had.setdefault(x[1], []).append(x)
        for b in self.world.get('buildings') or ():
            if old and old['good'].issuperset(self._tiles_of(b)) and all((b['id'], lv['level']) in have for lv in b['levels']):
                same.add(b['id'])
            for lv in b.get('levels') or ():
                key = (b['id'], lv['level'])
                index[key] = len(self.layers)
                self.layers.append(Layer.load(have[key]) if b['id'] in same else self._build_level(b, lv))
        for b in self.world.get('buildings') or ():
            if b['id'] in same and self._old_links(had.get(b['id'], ()), old, index):
                self.defects += [t for t in old['defects'] if t.startswith((b['id'] + '/', b['id'] + ':'))]
            else:
                self._build_links(b, index)
        self._build_clusters(old)

    def _old_links(self, links, old, index):
        """Takes the passages of an unchanged house over -> False when the ground in front of a door is different."""
        out = []
        for kind, b, door, layers, cells, pts, extra in links:
            heads = [old['layers'][k]['head'] for k in layers]
            cells = tuple(i if k else self._moved(old, i) for k, i in zip(layers, cells))
            layers = tuple(index[(h[0], h[1])] if k else 0 for k, h in zip(layers, heads))
            if not all(self.layers[k].cost[i] and self._big(self.layers[k], i) for k, i in zip(layers, cells)):
                return False
            out.append(Link(kind, b, door, layers, cells, pts, extra))
        self.links += out
        return True

    def _moved(self, old, i):
        """Index of an old outdoor cell in the new grid."""
        la = self.layers[0]
        _, _, ox, oz, nx = old['layers'][0]['head'][:5]
        return (i // nx + (oz - la.oz) * 2) * la.nx + i % nx + (ox - la.ox) * 2

    def _index(self):
        out = self.layers[0]
        self.kx = (out.nx + K - 1) // K
        self.inner = bytearray(out.nb)
        self._inner_masks((0, 0, out.nx - 1, out.nz - 1))
        self._attach()

    def _attach(self):
        """Lists of usable links per layer."""
        self.by_level = {}
        self.stairs = {}
        for i, la in enumerate(self.layers):
            if la is None:           # the house is gone
                continue
            la.ends = []
            if i and la.b not in self.absent:
                self.by_level[(la.b, la.level)] = i
        for i, lk in enumerate(self.links):
            if lk.b in self.absent:
                continue
            comps = [self.layers[lk.layer[s]].comp[lk.cell[s]] for s in (0, 1)]
            if 0 in comps:
                continue
            for s in (0, 1):
                self.layers[lk.layer[s]].ends.append((i, s, comps[s]))
            if lk.kind == 'stairs':
                self.stairs.setdefault(lk.b, []).append(i)

    def _note_colliders(self, colliders, on):
        for c in colliders:
            r = c['r'] if c.get('t') == 'c' else c['hw'] + c['hd']
            for a in range(floor((c['x'] - r) / 16), floor((c['x'] + r) / 16) + 1):
                for b in range(floor((c['z'] - r) / 16), floor((c['z'] + r) / 16) + 1):
                    if on:
                        self.wcols.setdefault((a, b), []).append(c)
                    else:
                        self.wcols[(a, b)] = [q for q in self.wcols[(a, b)] if q is not c]

    # ---------------------------------------------------------------- outdoors
    def _build_outdoor(self, old=None):
        w, ph = self.world, self.ph
        edge = w.get('edge') or [[-1, -1], [1, -1], [1, 1], [-1, 1]]
        xs = [p[0] for p in edge]
        zs = [p[1] for p in edge]
        for s in w.get('supports') or ():       # piers may stick out of the land outline
            r = sqrt(s['hw'] ** 2 + s['hd'] ** 2)
            xs += (s['x'] - r, s['x'] + r)
            zs += (s['z'] - r, s['z'] + r)
        if w.get('bounds'):                     # room for districts that come later: [x0, z0, x1, z1]
            xs += w['bounds'][0::2]
            zs += w['bounds'][1::2]
        ox = floor((min(xs) - 1) / TILE) * TILE     # tiles keep their place when the town grows
        oz = floor((min(zs) - 1) / TILE) * TILE
        nx = ceil((max(xs) + 1 - ox) / TILE) * TILE * 2
        nz = ceil((max(zs) + 1 - oz) / TILE) * TILE * 2
        la = Layer(None, 0, ox, oz, nx, nz, OUT_CS)
        self.layers.append(la)
        self._paint_roads(la)
        if old:
            self._take_tiles(la, old)
        else:
            self._raster_box(la, (0, 0, nx - 1, nz - 1))
            la.connect()
        la.label()
        fresh = self._open_gaps(la)
        if fresh:
            root = list(range(len(la.sizes) + len(fresh)))

            def find(c):
                while root[c] != c:
                    c = root[c]
                return c
            comp = la.comp
            for i in fresh:
                comp[i] = len(la.sizes)
                la.sizes.append(1)
            for i, j in self._gap_edges(la, fresh):
                a, b = find(comp[i]), find(comp[j])
                if a != b:
                    root[max(a, b)] = min(a, b)
            root = [find(c) for c in range(len(root))]
            for c, a in enumerate(root):
                if a != c:
                    la.sizes[a] += la.sizes[c]
            la.comp = array('i', [root[c] for c in comp])
        la.half()

    def _take_tiles(self, la, old):
        """Unchanged tiles as they were before the narrow gaps were opened, the others from the world."""
        d, good = old['layers'][0], old['good']
        nx, side = la.nx, TILE * 2
        _, _, ox, oz, onx, onz = d['head'][:6]
        h = array('f')
        h.frombytes(d['h'])
        todo = []
        for tz in range(la.nz // side):
            for tx in range(nx // side):
                x0, z0 = tx * side, tz * side
                gx, gz = x0 + (la.ox - ox) * 2, z0 + (la.oz - oz) * 2         # the same corner in the old grid
                key = (tx + la.ox // TILE, tz + la.oz // TILE)
                if key not in good or not (0 <= gx < onx and 0 <= gz < onz):
                    if key in self.tiles:
                        self._raster_box(la, (x0, z0, x0 + side - 1, z0 + side - 1), False)
                        todo.append((x0 - 1, z0 - 1, x0 + side, z0 + side))
                    continue
                for k in range(side):
                    a, b = (z0 + k) * nx + x0, (gz + k) * onx + gx
                    la.h[a:a + side] = h[b:b + side]
                    for name in ('cost', 'wide', 'nb'):
                        getattr(la, name)[a:a + side] = d[name][b:b + side]
        for i, c in d['tight'].items():
            if ((i % onx // 2 + ox) // TILE, (i // onx // 2 + oz) // TILE) in good:
                j = self._moved(old, i)
                la.tight[j] = c
                if i in d['shift']:
                    la.cost[j] = 0
                    la.h[j] = d['raw'][i]
                    todo.append((j % nx - 1, j // nx - 1, j % nx + 1, j // nx + 1))
        for x0, z0, x1, z1 in todo:
            la.connect((max(0, x0), max(0, z0), min(nx - 1, x1), min(la.nz - 1, z1)))

    def _indoor_cells(self, la, box):
        """Floors of the houses that stand now: they are other layers."""
        x0, z0 = la.ox + box[0] * la.cs, la.oz + box[1] * la.cs
        x1, z1 = la.ox + (box[2] + 1) * la.cs, la.oz + (box[3] + 1) * la.cs
        inner = set()
        cells = self.ph.b_cells
        if (x1 - x0) * (z1 - z0) < 4 * len(cells):
            seen = {i for ix in range(floor(x0), ceil(x1)) for iz in range(floor(z0), ceil(z1))
                    for i in cells.get(ix * 4096 + iz, ())}
        else:
            seen = {i for c in cells.values() for i in c}
        for k in seen:
            b = self.ph.buildings[k][6]
            C, S = cos(b.get('rotY') or 0.0), sin(b.get('rotY') or 0.0)
            polys = [lv['outline'] for lv in (b.get('levels') or ())[:1] if lv.get('outline')]
            polys.append([[-b['w'] / 2, -b['d'] / 2], [b['w'] / 2, -b['d'] / 2],
                          [b['w'] / 2, b['d'] / 2], [-b['w'] / 2, b['d'] / 2]])
            for poly in polys:
                pts = [(b['x'] + p[0] * C + p[1] * S, b['z'] - p[0] * S + p[1] * C) for p in poly]
                if min(p[0] for p in pts) > x1 or max(p[0] for p in pts) < x0 \
                        or min(p[1] for p in pts) > z1 or max(p[1] for p in pts) < z0:
                    continue
                for i, x, z in self._raster(la, pts):
                    dx, dz = x - b['x'], z - b['z']
                    if i not in inner and point_in_poly(dx * C - dz * S, dx * S + dz * C, poly):
                        inner.add(i)
        return inner

    def _raster_box(self, la, box, clean=True):
        """Heights, prices and clearances of the outdoor cells of a box (cell indices, even start, odd end)."""
        ph = self.ph
        nx = la.nx
        x0, z0, x1, z1 = box
        h, cost, wide, base = la.h, la.cost, la.wide, la.base
        width = x1 - x0 + 1
        for iz in range(z0, z1 + 1):
            i = iz * nx + x0
            cost[i:i + width] = bytes(width)
            wide[i:i + width] = bytes(width)
            h[i:i + width] = array('f', bytes(4 * width))
        tight = la.tight
        for d in (la.shift, tight) if clean else ():
            for iz in range(z0, z1 + 1):
                for i in range(iz * nx + x0, iz * nx + x1 + 1):
                    d.pop(i, None)
        inner = self._indoor_cells(la, box)
        land, sup = ph.land, ph.sup_cells
        ground, terrain = ph.ground, ph.terrain
        for cx in range(la.ox + x0 // 2, la.ox + x1 // 2 + 1):
            for cz in range(la.oz + z0 // 2, la.oz + z1 // 2 + 1):
                key = cx * 4096 + cz
                t = land.get(key, 0)
                s = sup.get(key)
                if t == 0 and not s:
                    continue
                first = (cz - la.oz) * 2 * nx + (cx - la.ox) * 2
                for k in range(4):
                    i = first + (k & 1) + (k >> 1) * nx
                    if i in inner:
                        continue
                    if t is None and not s:
                        cost[i] = base[i]
                        wide[i] = 1
                        continue
                    x = cx + 0.25 + 0.5 * (k & 1)
                    z = cz + 0.25 + 0.5 * (k >> 1)
                    y = terrain(x, z)
                    if s:
                        y = ground(x, z, 2.6 if y is None else y + 0.8)
                    if y is None:
                        continue
                    if s or t[0]:
                        # keep a hand's breadth from water, beds and unprotected edges
                        for a, b in ((0.2, 0), (-0.2, 0), (0, 0.2), (0, -0.2)):
                            g = ground(x + a, z + b, y)
                            if g is None or y - g > MAX_DROP:
                                break
                        else:
                            cost[i] = base[i]
                            h[i] = y
                    else:
                        cost[i] = base[i]
                        h[i] = y
                    wide[i] = cost[i] > 0 and y == 0.0      # slopes and steps always need the exact check
        narrow = set()
        near = {}                # colliders are listed in every hash cell that they can be felt from
        for cx in range(la.ox + x0 // 2, la.ox + x1 // 2 + 1):
            for cz in range(la.oz + z0 // 2, la.oz + z1 // 2 + 1):
                for q in ph.cells.get(cx * 4096 + cz, ()):
                    near[id(q)] = q
        for q in near.values():
            y0, y1 = q[6], q[7]
            if y0 > 6:
                continue
            for i, x, z in self._collider_cells(la, q, WIDE, box):
                if cost[i]:
                    y = h[i]
                    if y1 > y + LIFT and y0 < y + BODY_H:
                        d = _dist(q, x, z)
                        if d < BODY_R:
                            tight[i] = cost[i]
                            cost[i] = wide[i] = 0
                        elif d < WIDE:
                            wide[i] = 0
                            if d < COMFORT:
                                narrow.add(i)
        for i in narrow:
            if cost[i]:
                cost[i] = min(250, cost[i] + 8)

    def _open_gaps(self, la, near=None):
        """Passages narrower than the grid can see: blocked cells with a free spot off the centre. The spots may lie
        on different sides of a fence, so every step to and from them is walked.
        near: look only at the pockets that these cells belong to."""
        cost, h, shift = la.cost, la.h, la.shift
        fresh = []
        off = la.off
        comp = la.comp
        last = len(cost) - la.nx - 1
        main = max(range(len(la.sizes)), key=la.sizes.__getitem__)       # sizes[0] is never counted
        tight = la.tight
        # grow from the pockets through blocked cells that have a free spot
        if near is None:
            front = [i for i in tight if la.nx < i < last
                     and any(comp[i + o] and comp[i + o] != main for o in off[:4])]
        else:
            stack = [i for i in near if comp[i] != main and comp[i]]
            seen = set(stack)
            front = set()
            while stack:
                i = stack.pop()
                m = la.nb[i]
                for k in range(4):
                    j = i + off[k]
                    if m >> k & 1:
                        if j not in seen:
                            seen.add(j)
                            stack.append(j)
                    elif la.nx < j < last and j in tight and not cost[j]:
                        front.add(j)
            front = sorted(front)
        seen = set(front)
        for _ in range(14):
            grown = []
            for i in front:
                x, z = la.point(i)
                for a, b in _GAPS:
                    if self._free(x + a, z + b, h[i]):
                        shift[i] = (x + a, z + b)
                        la.raw[i] = h[i]
                        h[i] = self.ph.ground(x + a, z + b, h[i])
                        fresh.append((i, tight[i]))
                        for o in off[:4]:
                            j = i + o
                            if j in tight and j not in seen and not cost[j] and la.nx < j < last:
                                seen.add(j)
                                grown.append(j)
                        break
            front = grown
            if not front:
                break
        for i, c in fresh:
            cost[i] = min(250, c + 12)
        return [i for i, _ in fresh]

    def _gap_edges(self, la, cells):
        """Joins shifted cells with their neighbours where a body can really pass -> joined pairs."""
        cost, h, nb, shift = la.cost, la.h, la.nb, la.shift
        out = []
        for i in cells:
            x, z = shift[i]
            for k in range(4):
                j = i + la.off[k]
                if not 0 <= j < len(cost) or not cost[j] or nb[i] >> k & 1:
                    continue
                px, pz = la.point(j)
                if (px - x) ** 2 + (pz - z) ** 2 > 1 or abs(h[i] - h[j]) > STEP_NAV:
                    continue                       # the other end of the row, or a ledge
                if self._line_ok(x, h[i], z, px, pz, False, BODY_R) is not None:
                    nb[i] |= 1 << k
                    nb[j] |= 1 << (k + 2 & 3)
                    out.append((i, j))
        return out

    def _raster(self, la, poly):
        xs = [p[0] for p in poly]
        zs = [p[1] for p in poly]
        for iz in range(max(0, floor((min(zs) - la.oz) / la.cs)), min(la.nz, ceil((max(zs) - la.oz) / la.cs) + 1)):
            z = la.oz + (iz + 0.5) * la.cs
            for ix in range(max(0, floor((min(xs) - la.ox) / la.cs)), min(la.nx, ceil((max(xs) - la.ox) / la.cs) + 1)):
                yield iz * la.nx + ix, la.ox + (ix + 0.5) * la.cs, z

    @staticmethod
    def _collider_cells(la, q, pad, box=None):
        """Cells (in the frame of the layer, q in the same frame) whose centre may be closer than pad."""
        if q[2] < 0:
            ex = ez = q[3] + pad
        else:
            ex = abs(q[2] * q[4]) + abs(q[3] * q[5]) + pad
            ez = abs(q[2] * q[5]) + abs(q[3] * q[4]) + pad
        cs = la.cs
        bx0, bz0, bx1, bz1 = box or (0, 0, la.nx - 1, la.nz - 1)
        x0 = max(bx0, ceil((q[0] - ex - la.ox) / cs - 0.5))
        x1 = min(bx1, floor((q[0] + ex - la.ox) / cs - 0.5))
        for iz in range(max(bz0, ceil((q[1] - ez - la.oz) / cs - 0.5)),
                        min(bz1, floor((q[1] + ez - la.oz) / cs - 0.5)) + 1):
            z = la.oz + (iz + 0.5) * cs
            row = iz * la.nx
            for ix in range(x0, x1 + 1):
                yield row + ix, la.ox + (ix + 0.5) * cs, z

    def _paint_roads(self, la):
        cost = la.base = bytearray([C_LAWN]) * (la.nx * la.nz)
        walk, asphalt, lanes = set(), {}, set()

        def strip(points, half, closed):
            """Cells closer than half to the polyline -> (cell)"""
            pts = list(points)
            if closed and pts[0] != pts[-1]:
                pts.append(pts[0])
            for (ax, az), (bx, bz) in zip(pts, pts[1:]):
                ux, uz = bx - ax, bz - az
                n = ux * ux + uz * uz
                if n < 1e-9:
                    continue
                x0 = max(0, floor((min(ax, bx) - half - la.ox) / la.cs))
                x1 = min(la.nx - 1, floor((max(ax, bx) + half - la.ox) / la.cs))
                h2 = half * half
                for iz in range(max(0, floor((min(az, bz) - half - la.oz) / la.cs)),
                                min(la.nz - 1, floor((max(az, bz) + half - la.oz) / la.cs)) + 1):
                    pz = la.oz + (iz + 0.5) * la.cs - az
                    row = iz * la.nx
                    for ix in range(x0, x1 + 1):
                        px = la.ox + (ix + 0.5) * la.cs - ax
                        t = (px * ux + pz * uz) / n
                        t = 0.0 if t < 0 else 1.0 if t > 1 else t
                        dx, dz = px - ux * t, pz - uz * t
                        if dx * dx + dz * dz <= h2:
                            yield row + ix

        for r in self.world.get('roads') or ():
            half = r['width'] / 2
            closed = bool(r.get('closed'))
            if r.get('surface') == 'asphalt':
                side = r.get('sidewalk') or 0
                own = set(strip(r['points'], half, closed))
                asphalt[r['id']] = own
                if side:
                    lanes.update(set(strip(r['points'], half + side, closed)) - own)
            else:
                walk.update(strip(r['points'], half, closed))
        for p in self.world.get('plazas') or ():
            if p.get('shape') == 'circle':
                r = p['r']
                for i, x, z in self._raster(la, [(p['x'] - r, p['z'] - r), (p['x'] + r, p['z'] + r)]):
                    if (x - p['x']) ** 2 + (z - p['z']) ** 2 <= r * r:
                        walk.add(i)
            elif p.get('poly'):
                for i, x, z in self._raster(la, p['poly']):
                    if point_in_poly(x, z, p['poly']):
                        walk.add(i)
        for i in walk | lanes:
            cost[i] = C_PATH
        for own in asphalt.values():
            for i in own:
                # a path or a pavement that goes on over the road is where people cross it
                cost[i] = 13 if i in walk else C_JUNCTION if i in lanes else C_ROAD
        good = [(s, s['hw'], s['hd']) for s in self.world.get('supports') or ()]
        good += [(c, c['width'] / 2, c['length'] / 2) for c in self.world.get('crossings') or ()]   # length is across the road
        for s, hw, hd in good:
            q = (s['x'], s['z'], hw, hd, cos(s.get('rotY') or 0.0), sin(s.get('rotY') or 0.0))
            for i, x, z in self._collider_cells(la, q, 0.0):
                if _dist(q, x, z) <= 0:
                    cost[i] = C_PATH

    # ---------------------------------------------------------------- one storey
    def _build_level(self, b, lv):
        steps = self._level_steps(b, lv)
        while True:
            try:
                next(steps)
            except StopIteration as e:
                return e.value

    def _level_steps(self, b, lv):
        """Builds the grid of a storey in small slices."""
        ph = self.ph
        y = lv['y']
        rot = b.get('rotY') or 0.0
        C, S = cos(rot), sin(rot)
        poly = [tuple(p) for p in lv.get('outline') or ()]
        if not poly:
            poly = [(-b['w'] / 2, -b['d'] / 2), (b['w'] / 2, -b['d'] / 2),
                    (b['w'] / 2, b['d'] / 2), (-b['w'] / 2, b['d'] / 2)]
        xs = [p[0] for p in poly]
        zs = [p[1] for p in poly]
        if y > 1.5:             # balconies and terraces hang outside of the outline
            for s in b.get('supports') or ():
                if s.get('kind', 'flat') == 'flat' and abs(s['y'] - y) < 0.3:
                    c, sn = cos(s.get('rotY') or 0.0), sin(s.get('rotY') or 0.0)
                    ex = abs(s['hw'] * c) + abs(s['hd'] * sn)
                    ez = abs(s['hw'] * sn) + abs(s['hd'] * c)
                    xs += (s['x'] - ex, s['x'] + ex)
                    zs += (s['z'] - ez, s['z'] + ez)
        ox, oz = min(xs), min(zs)
        nx, nz = ceil((max(xs) - ox) / IN_CS), ceil((max(zs) - oz) / IN_CS)
        la = Layer(b['id'], lv['level'], ox, oz, nx, nz, IN_CS, b['x'], b['z'], C, S)
        parts = [(p, cos(p.get('rotY') or 0.0), sin(p.get('rotY') or 0.0))
                 for st in b.get('stairs') or () for p in st['parts']]
        cost, h = la.cost, la.h
        for iz in range(nz):
            if iz % 3 == 0:
                yield
            lz = oz + (iz + 0.5) * IN_CS
            for ix in range(nx):
                lx = ox + (ix + 0.5) * IN_CS
                if y <= 1.5 and not point_in_poly(lx, lz, poly):
                    continue
                on_stairs = False
                for p, c, s in parts:
                    dx, dz = lx - p['x'], lz - p['z']
                    pz = dx * s + dz * c
                    if abs(dx * c - dz * s) <= p['hw'] and abs(pz) <= p['hd']:
                        y1 = p.get('y1')
                        py = p['y'] + ((p['y'] if y1 is None else y1) - p['y']) * (pz / p['hd'] + 1) / 2
                        if 0.05 < abs(py - y) and y - 0.75 < py < y + 1.6:
                            on_stairs = True
                            break
                if on_stairs:
                    continue
                g = ph.ground(b['x'] + lx * C + lz * S, b['z'] - lx * S + lz * C, y)
                if g is not None and y - g <= 0.45:
                    i = iz * nx + ix
                    cost[i] = 10
                    h[i] = g
        # colliders of the house in its own frame
        near = {}
        cols = [(q, q['x'], q['z'], q.get('rotY') or 0.0) for q in b.get('colliders') or ()]
        reach = sqrt(b['w'] ** 2 + b['d'] ** 2) / 2 + 4
        out = {id(q): q for i in range(floor((b['x'] - reach) / 16), floor((b['x'] + reach) / 16) + 1)
               for j in range(floor((b['z'] - reach) / 16), floor((b['z'] + reach) / 16) + 1)
               for q in self.wcols.get((i, j), ())}
        for q in out.values():        # a fence or a lamp may stand too close
            dx, dz = q['x'] - b['x'], q['z'] - b['z']
            r = reach + (q['r'] if q.get('t') == 'c' else q['hw'] + q['hd'])
            if dx * dx + dz * dz < r * r:
                cols.append((q, dx * C - dz * S, dx * S + dz * C, (q.get('rotY') or 0.0) - rot))
        own = len(b.get('colliders') or ())
        for k, (q, qx, qz, a) in enumerate(cols):
            if k % 12 == 0:
                yield
            if q['y1'] <= y - 0.45 + LIFT or q['y0'] >= y + BODY_H + 0.42:
                continue
            qid = q.get('id')
            if q.get('t') == 'c':
                q = (qx, qz, -1.0, q['r'], 1.0, 0.0, q['y0'], q['y1'])
            else:
                q = (qx, qz, q['hw'], q['hd'], cos(a), sin(a), q['y0'], q['y1'])
            foreign = False
            for i, x, z in self._collider_cells(la, q, COMFORT):
                if cost[i] and q[7] > h[i] + LIFT and q[6] < h[i] + BODY_H:
                    d = _dist(q, x, z)
                    if d < near.get(i, COMFORT):
                        near[i] = d
                        foreign = foreign or (k >= own and d < 0.1)
            if foreign and y <= 1.5:
                self.defects.append(f"{b['id']}: outdoor collider {qid} is inside of the house")
        for n, (i, d) in enumerate(near.items()):
            if n % 60 == 0:
                yield
            if d >= BODY_R:
                cost[i] = 14
                continue
            cost[i] = 0
            if d > BODY_R - 0.11:
                x, z = la.point(i)
                for a, c in _OFFS:
                    if self._free(x + a, z + c, h[i]):
                        la.shift[i] = (x + a, z + c)
                        cost[i] = 18
                        break
        for d in b.get('doors') or ():
            o = ph.doors[d['id']]
            if o.level != lv['level']:
                continue
            for _, i in la.around(o.x, o.z, o.w * 1.15 + 0.4):
                if not cost[i]:
                    continue
                x, z = la.point(i)
                dx, dz = x - o.x, z - o.z
                if abs(dx * o.c - dz * o.s) < o.w / 2 and abs(dx * o.s + dz * o.c) < 0.26:
                    la.door_at[i] = o.id
                else:                      # the open leaf hangs here: go round its end if there is any room
                    leaf = min(_dist(q, x, z) for q in o.leaves)
                    if leaf < BODY_R:
                        cost[i] = 250 if leaf < 0.13 else max(cost[i], 40)
        yield
        la.connect()
        yield
        for i in la.shift:           # both ends moved off the centre: make sure the step is still possible
            x, z = la.point(i)
            for k in range(4):
                if la.nb[i] >> k & 1:
                    j = i + la.off[k]
                    px, pz = la.point(j)
                    if self._line_ok(x, h[i], z, px, pz, False, BODY_R - 0.01) is None:
                        la.nb[i] &= 255 ^ (1 << k)
                        la.nb[j] &= 255 ^ (1 << (k + 2 & 3))
        la.label()
        la.half()
        return la

    def _free(self, x, z, y, r=BODY_R, leaves=False):
        """Static clearance without doors (or with all doors open)."""
        ph = self.ph
        g = ph.ground(x, z, y)
        if g is None or y - g > MAX_DROP:
            return False
        lo = g + LIFT
        hi = g + BODY_H
        key = floor(x) * 4096 + floor(z)
        for q in ph.cells.get(key, ()):
            if q[7] > lo and q[6] < hi:
                dx = x - q[0]
                dz = z - q[1]
                m = q[8] + r
                if dx * dx + dz * dz < m * m and _dist(q, x, z) < r - 1e-4:
                    return False
        if leaves:
            for o in ph.door_cells.get(key, ()):
                for q in o.leaves:
                    if q[7] > lo and q[6] < hi and _dist(q, x, z) < r - 1e-4:
                        return False
        return True

    def _line_ok(self, x0, y0, z0, x1, z1, leaves=True, r=BODY_R + 0.01):
        """Straight walk without touching anything -> height at the end, or None."""
        ph = self.ph
        dx = x1 - x0
        dz = z1 - z0
        n = int(sqrt(dx * dx + dz * dz) / 0.12) + 1
        y = y0
        ground, cells, door_cells = ph.ground, ph.cells, ph.door_cells
        r -= 1e-4
        for k in range(n + 1):
            t = k / n
            x = x0 + dx * t
            z = z0 + dz * t
            g = ground(x, z, y)
            if g is None or y - g > STEP_UP:
                return None
            y = g
            lo = y + LIFT
            hi = y + BODY_H
            key = floor(x) * 4096 + floor(z)
            for q in cells.get(key, ()):
                if q[7] > lo and q[6] < hi:
                    ax = x - q[0]
                    az = z - q[1]
                    m = q[8] + r
                    if ax * ax + az * az < m * m and _dist(q, x, z) < r:
                        return None
            if leaves:
                for o in door_cells.get(key, ()):
                    for q in o.leaves:
                        if q[7] > lo and q[6] < hi and _dist(q, x, z) < r:
                            return None
        return y

    # ---------------------------------------------------------------- links
    def _snap(self, li, x, y, z, maxr=1.2, strict=False, comp=0):
        """Walkable cell of the layer that is reachable from the point by a straight walk (else simply near) or -1."""
        la = self.layers[li]
        rest = small = -1
        tries = 0
        for d, i in la.around(x, z, maxr):
            if not la.cost[i] or abs(la.h[i] - y) > 0.8 or (comp and la.comp[i] != comp):
                continue
            if rest < 0:
                rest = i
            px, pz = la.point(i)
            if self._line_ok(x, y, z, px, pz, False, BODY_R - 0.02) is not None:
                if self._big(la, i):
                    return i
                if small < 0:            # a pocket of the grid: look for something better around
                    small = i
            tries += 1
            if tries > 40:
                break
        return small if small >= 0 or strict else rest

    def _side(self, o, sign, li):
        """Free point in front of a door on one side -> (point, cell) or None."""
        for off in (0.55, 0.6, 0.5, 0.65, 0.45, 0.7, 0.4, 0.8, 0.35, 0.9, 1.0):
            x = o.x + o.s * off * sign
            z = o.z + o.c * off * sign
            y = self.ph.ground(x, z, o.y)
            if y is None or o.y - y > MAX_DROP or not self._free(x, z, y):
                continue
            i = self._snap(li, x, y, z, 1.3, strict=True)
            if i >= 0:
                return (x, y, z), i
        return None

    def _build_links(self, b, index):
        ph = self.ph
        bid = b['id']
        for d in b.get('doors') or ():
            o = ph.doors[d['id']]
            li = index.get((bid, o.level))
            if li is None:
                self.defects.append(f'{o.id}: no level {o.level}')
                continue
            la = self.layers[li]
            where = []
            for sign in (-1, 1):
                x, z = o.x + o.s * 0.5 * sign, o.z + o.c * 0.5 * sign
                i = la.cell(x, z)
                inside = i >= 0 and (o.level > 0 or self._inside(b, o.level, x, z))
                where.append(li if inside else 0)
            if where[0] == where[1] == li:
                for sign in (-1, 1):
                    if not self._side(o, sign, li):
                        self.defects.append(f'{o.id}: side {sign:+d} is blocked')
                continue
            if where[0] == where[1]:
                self.defects.append(f'{o.id}: both sides are outdoors')
                continue
            self._link_door(o, bid, where, o.id, 6.0 if o.kind == 'back' else 0.0)
        for lv in (b.get('levels') or ())[:1]:
            rot = b.get('rotY') or 0.0
            for w in lv.get('walls') or ():
                for op in w.get('openings') or ():
                    if not w.get('ext') or op.get('door') or op['kind'] == 'window':
                        continue
                    ln = sqrt((w['bx'] - w['ax']) ** 2 + (w['bz'] - w['az']) ** 2)
                    ux, uz = (w['bx'] - w['ax']) / ln, (w['bz'] - w['az']) / ln
                    x, z, a = ph.to_world(bid, w['ax'] + ux * op['t'], w['az'] + uz * op['t'], atan2(-uz, ux))
                    o = _Opening(f"{bid}:{op.get('id')}", x, lv['y'], z, cos(a), sin(a))
                    li = index[(bid, lv['level'])]
                    where = [li if self._inside(b, lv['level'], x + o.s * 0.5 * s, z + o.c * 0.5 * s) else 0
                             for s in (-1, 1)]
                    if where[0] != where[1]:
                        self._link_door(o, bid, where, None, 0.0)
        for st in b.get('stairs') or ():
            self._link_stairs(b, st, index)

    def _inside(self, b, level, x, z):
        dx, dz = x - b['x'], z - b['z']
        C, S = cos(b.get('rotY') or 0.0), sin(b.get('rotY') or 0.0)
        lx, lz = dx * C - dz * S, dx * S + dz * C
        for lv in b['levels']:
            if lv['level'] == level:
                if lv.get('outline'):
                    return point_in_poly(lx, lz, lv['outline'])
        return abs(lx) < b['w'] / 2 and abs(lz) < b['d'] / 2

    def _link_door(self, o, bid, where, door, extra):
        sides = [self._side(o, sign, where[k]) for k, sign in enumerate((-1, 1))]
        if not sides[0] or not sides[1]:
            self.defects.append(f'{o.id}: {"outer" if not sides[where.index(0)] else "inner"} side is blocked')
            return
        k = where.index(0)       # side 0 of the link is outdoors
        a, c = sides[k], sides[1 - k]
        self.links.append(Link('door', bid, door, (0, where[1 - k]), (a[1], c[1]), [a[0], c[0]], extra))

    def _link_stairs(self, b, st, index):
        l0, l1 = index.get((b['id'], st['from'])), index.get((b['id'], st['to']))
        if l0 is None or l1 is None:
            self.defects.append(f"{st['id']}: joins unknown levels")
            return
        parts = st['parts']
        if parts and parts[0]['y'] > (parts[-1].get('y1') or parts[-1]['y']):
            parts = parts[::-1]
        way = []             # local (x, y, z)
        flights = []
        for p in parts:
            c, s = cos(p.get('rotY') or 0.0), sin(p.get('rotY') or 0.0)
            y0, y1 = p['y'], p.get('y1')
            y1 = y0 if y1 is None else y1
            if p['kind'] == 'flight':
                a = (p['x'] - s * p['hd'], y0, p['z'] - c * p['hd'])
                e = (p['x'] + s * p['hd'], y1, p['z'] + c * p['hd'])
                if y1 < y0:
                    a, e, s, c = e, a, -s, -c
                flights.append((a, e, s, c))
        for k, (a, e, s, c) in enumerate(flights):
            if k:
                # the turn on the landing: where the axes of both flights meet the middle of it
                pa, pe, ps, pc = flights[k - 1]
                det = ps * c - pc * s
                if abs(det) > 0.2:
                    t = ((a[0] - pe[0]) * c - (a[2] - pe[2]) * s) / det
                    if 0 < t < 2.5:
                        way.append((pe[0] + ps * t, pe[1], pe[2] + pc * t))
                else:
                    gap = 0.45
                    if ps * s + pc * c < 0:
                        way.append((pe[0] + ps * gap, pe[1], pe[2] + pc * gap))
                        way.append((a[0] - s * gap, a[1], a[2] - c * gap))
            way += [a, e]
        if not flights:
            self.defects.append(f"{st['id']}: has no flights")
            return
        a, _, s0, c0 = flights[0]
        _, e, s1, c1 = flights[-1]

        def world(p):
            x, z, _ = self.ph.to_world(b['id'], p[0], p[2])
            return x, p[1], z

        best = None
        for off in (0.35, 0.3, 0.45, 0.25, 0.2, 0.55, 0.12):
            p = world((a[0] - s0 * off, a[1], a[2] - c0 * off))
            i = self._snap(l0, *p, 1.0, strict=True) if self._free(p[0], p[2], p[1]) else -1
            if i >= 0:
                best = (p, i)
                break
        top = None
        for off in (0.35, 0.3, 0.45, 0.25, 0.2, 0.55, 0.12):
            p = world((e[0] + s1 * off, e[1], e[2] + c1 * off))
            i = self._snap(l1, *p, 1.0, strict=True) if self._free(p[0], p[2], p[1]) else -1
            if i >= 0:
                top = (p, i)
                break
        if best and top:
            pts = [best[0]] + [world(p) for p in way] + [top[0]]
            if self._walkable(pts) and self._walkable(pts[::-1]):
                self.links.append(Link('stairs', b['id'], None, (l0, l1), (best[1], top[1]), pts, 1.5))
                return
        found = self._explore_stairs(l0, l1, [world(p) for p in way])
        if found:
            self.links.append(Link('stairs', b['id'], None, (l0, l1), found[0], found[1], 1.5))
            return
        self.defects.append(f"{st['id']}: cannot be walked ({'bottom' if not best else 'top' if not top else 'flights'})")

    def _walkable(self, pts):
        """A real body follows the polyline."""
        x, y, z = pts[0]
        for tx, ty, tz in pts[1:]:
            for _ in range(200):
                dx, dz = tx - x, tz - z
                d = sqrt(dx * dx + dz * dz)
                if d < 0.03:
                    break
                k = min(1.0, 0.1 / d)
                nx, y, nz, _h = self.ph.move(x, y, z, dx * k, dz * k)
                if abs(nx - x) + abs(nz - z) < 1e-4:
                    return False
                x, z = nx, nz
            else:
                return False
            if abs(y - ty) > 0.3:
                return False
        return True

    def _explore_stairs(self, l0, l1, way):
        """Odd stairs: flood with the real physics from the foot until the upper floor is reached."""
        move = self.ph.move
        a, e = way[0], way[-1]
        start = self._snap(l0, *a, 1.5)
        if start < 0:
            return None
        la, lb = self.layers[l0], self.layers[l1]
        x, z = la.point(start)
        first = (x, la.h[start], z)
        q = 0.2
        seen = {(0, 0, round(first[1] / 0.3)): (first, None)}
        heap = [(0.0, (0, 0, round(first[1] / 0.3)))]
        dist = {heap[0][1]: 0.0}
        while heap and len(seen) < 3000:
            g, key = heappop(heap)
            if g > dist[key]:
                continue
            p = seen[key][0]
            if abs(p[1] - lb.h[lb.cell(p[0], p[2])]) < 0.02 and lb.cost[lb.cell(p[0], p[2])] and p[1] > first[1] + 1:
                pts = []
                k = key
                while k is not None:
                    pts.append(seen[k][0])
                    k = seen[k][1]
                pts.reverse()
                short = [pts[0]]
                for i in range(1, len(pts) - 1):       # drop collinear points
                    u, v, w = short[-1], pts[i], pts[i + 1]
                    if abs((v[0] - u[0]) * (w[2] - v[2]) - (v[2] - u[2]) * (w[0] - v[0])) > 1e-3:
                        short.append(v)
                short.append(pts[-1])
                if self._walkable(short) and self._walkable(short[::-1]):
                    return (start, lb.cell(p[0], p[2])), short
                return None
            for ix, iz in _DIRS:
                dx, dz = ix * q, iz * q
                nx, ny, nz, hit = move(p[0], p[1], p[2], dx, dz)
                if hit or (nx - e[0]) ** 2 + (nz - e[2]) ** 2 > 100:
                    continue
                k = (key[0] + ix, key[1] + iz, round(ny / 0.3))
                c = g + sqrt(dx * dx + dz * dz)
                if c < dist.get(k, INF):
                    dist[k] = c
                    seen[k] = ((nx, ny, nz), key)
                    heappush(heap, (c, k))
        return None

    # ---------------------------------------------------------------- clusters of the outdoor grid
    def _build_clusters(self, old=None):
        la = self.layers[0]
        self.kx = kx = (la.nx + K - 1) // K
        kz = (la.nz + K - 1) // K
        self.inner = bytearray(la.nb)
        self._inner_masks((0, 0, la.nx - 1, la.nz - 1))
        self.borders = {}        # (cluster, axis) -> portal cells on the border with the next cluster along x (0) or z (1)
        for c in range(kx * kz):
            for axis in (0, 1):
                self.borders[(c, axis)] = self._border(c, axis)
        self.nodes = {}          # cluster -> portal cells
        self.edges = {}
        for c in range(kx * kz):
            cells, cross = self._portals_of(c)
            if cells:
                self.nodes[c] = cells
                self.edges.update(old and self._old_edges(old, c, cells, cross) or self._cluster_edges(cells, cross))

    def _old_edges(self, old, c, cells, cross):
        """Inner distances of a cluster whose cells and portals are the same as in the old grid, else None."""
        la, d = self.layers[0], old['layers'][0]
        nx, onx = la.nx, d['head'][4]
        x0, z0 = c % self.kx * K, c // self.kx * K
        gx, gz = x0 + (la.ox - d['head'][2]) * 2, z0 + (la.oz - d['head'][3]) * 2
        if not (0 <= gx < onx and 0 <= gz < d['head'][5]):
            return None
        for k in range(K):
            a, b = (z0 + k) * nx + x0, (gz + k) * onx + gx
            if la.cost[a:a + K] != d['cost'][b:b + K] or la.nb[a:a + K] != d['nb'][b:b + K]:
                return None
        was = old['nodes'].get(gz // K * ((onx + K - 1) // K) + gx // K, ())
        if [self._moved(old, i) for i in was] != cells:
            return None
        there = dict(zip(was, cells))
        return {a: [(b, la.cs * (la.ch[a] + la.ch[b]), None) for b in cross.get(a, ())]
                + [(there[j], w, m) for j, w, m in old['edges'][i] if m is not None] for i, a in there.items()}

    def _border(self, c, axis):
        la = self.layers[0]
        nx, nz, nb, cost = la.nx, la.nz, la.nb, la.cost
        x0, z0 = c % self.kx * K, c // self.kx * K
        if axis:
            line, step, bit, way = z0 + K - 1, nx, 2, 1
            if line >= nz - 1:
                return []
            cells = [line * nx + t for t in range(x0, min(x0 + K, nx))]
        else:
            line, step, bit, way = x0 + K - 1, 1, 1, 2
            if line >= nx - 1:
                return []
            cells = [t * nx + line for t in range(z0, min(z0 + K, nz))]
        out = []
        run = []
        for i in cells + [-1]:
            # neighbours along the border must also be joined on both sides of it
            if run and (i < 0 or not nb[i] & bit or not nb[run[-1]] & nb[run[-1] + step] & way):
                mid = (len(run) - 1) / 2
                out.append(min(run, key=lambda a: (cost[a] + cost[a + step], abs(run.index(a) - mid))))
                run = []
            if i >= 0 and nb[i] & bit:
                run.append(i)
        return out

    def _portals_of(self, c):
        """(portal cells of a cluster, {cell: [cells across the border]})"""
        cross = {}
        nx = self.layers[0].nx
        for key, step, shift in (((c, 0), 1, 0), ((c, 1), nx, 0),
                                 ((c - 1 if c % self.kx else -1, 0), 1, 1), ((c - self.kx, 1), nx, nx)):
            for a in self.borders.get(key, ()):
                cross.setdefault(a + shift, []).append(a + step - shift)
        return list(cross), cross

    def _inner_masks(self, box):
        """Neighbour masks that never leave the cluster."""
        la = self.layers[0]
        m, nb = self.inner, la.nb
        nx = la.nx
        x0, z0, x1, z1 = box
        for iz in range(z0, z1 + 1):
            row = iz * nx
            m[row + x0:row + x1 + 1] = nb[row + x0:row + x1 + 1]
            for ix in range(x0 // K * K + K - 1, x1 + 1, K):
                m[row + ix] &= 255 ^ (1 | 16 | 128)
            for ix in range((x0 + K - 1) // K * K, x1 + 1, K):
                m[row + ix] &= 255 ^ (4 | 32 | 64)
            if iz % K == K - 1:
                for i in range(row + x0, row + x1 + 1):
                    m[i] &= 255 ^ (2 | 16 | 32)
            elif iz % K == 0:
                for i in range(row + x0, row + x1 + 1):
                    m[i] &= 255 ^ (8 | 64 | 128)

    def _cluster_edges(self, cells, cross, blocked=None):
        """node -> [(node, price, moves as bytes | None for a step into the next cluster)]"""
        la = self.layers[0]
        ch, off = la.ch, la.off
        out = {}
        for a in cells:
            shut = blocked and a in blocked
            out[a] = [] if shut else [(b, la.cs * (ch[a] + ch[b]), None) for b in cross.get(a, ())]
        for k, a in enumerate(cells):
            rest = {b for b in cells[k + 1:] if la.comp[b] == la.comp[a] and not (blocked and b in blocked)}
            if not rest or (blocked and a in blocked):
                continue
            dist, prev = self._flood(a, blocked, False, set(rest))
            for b in rest:
                if b in dist:            # prices are symmetric: the way back is the same way
                    m = _moves(prev, a, b, off)
                    out[a].append((b, dist[b], m))
                    out[b].append((a, dist[b], m[::-1].translate(_BACK)))
        return out

    def _flood(self, a, blocked=None, soft=False, want=None):
        """Dijkstra inside of one cluster; stops when every cell of the set `want` is settled."""
        la = self.layers[0]
        inner, moves, ch = self.inner, la.moves, la.ch
        dist = {a: 0.0}
        prev = {}
        heap = [(0.0, a)]
        while heap:
            g, i = heappop(heap)
            if g > dist[i]:
                continue
            if want and i in want:
                want.discard(i)
                if not want:
                    break
            c = ch[i]
            for o, ln, k in moves[inner[i]]:
                j = i + o
                n = g + ln * (c + ch[j])
                if blocked and j in blocked:
                    if not soft:
                        continue
                    n += ln * HARD_SOFT
                if n < dist.get(j, INF):
                    dist[j] = n
                    prev[j] = k
                    heappush(heap, (n, j))
        return dist, prev

    def _fresh(self, c):
        """Recomputes the inner distances of a cluster changed by set_building."""
        if c in self.stale:
            self.stale.discard(c)
            cells, cross = self._portals_of(c)
            self.edges.update(self._cluster_edges(cells, cross))
            self.worked = True

    worked = False

    def _edges_of(self, i):
        """Abstract neighbours of a portal cell with temporary obstacles applied."""
        blocked = self.dyn_cells.get(0)
        if not blocked and not self.stale:
            return self.edges[i]
        nx = self.layers[0].nx
        c = (i // nx) // K * self.kx + (i % nx) // K
        self._fresh(c)
        if not blocked or c not in self.dyn_clusters:
            return self.edges[i]
        d = self.dyn_edges.get(c)
        if d is None:
            cells, cross = self._portals_of(c)
            d = self.dyn_edges[c] = self._cluster_edges(cells, cross, blocked)
            self.worked = True
        return d[i]

    # ---------------------------------------------------------------- buildings that come and go
    def set_building(self, building_id, present):
        """Removes a building (its lot becomes plain terrain) or puts it back. Re-rasterizes only its surroundings and
        restarts queued jobs; `version` grows, so walkers know that a path found earlier may be wrong."""
        self.ph.set_building(building_id, present)
        if building_id not in self.ph.b_index or present == (building_id not in self.absent):
            return False
        if present:
            self.absent.discard(building_id)
        else:
            self.absent.add(building_id)
        self._reshape(self._box_of([building_id]))
        return True

    def add_area(self, part, now=True):
        """A new house or a whole district (see Physics.add_area) -> False when it is here already. The ground must lie
        inside of the grid: `edge` or `bounds` of the world. Bodies collide with it at once. now=False: tick() works the
        storeys out bit by bit, paths lead inside when all is ready(id)."""
        if not self.ph.add_area(part):
            return False
        self.area_cols[part['id']] = part.get('colliders') or ()
        self._note_colliders(part.get('colliders') or (), True)
        self.pending.append((part['id'], self._adding(part)))
        while now and not self.ready(part['id']):
            self._grow()
        return True

    def ready(self, area):
        return area in self.ph.areas and all(a != area for a, _ in self.pending)

    def _grow(self):
        try:
            next(self.pending[0][1])
        except StopIteration:
            self.pending.popleft()

    def _adding(self, part):
        ph = self.ph
        houses = part.get('buildings') or ()
        done = []
        for b in houses:
            for lv in b.get('levels') or ():
                if b['id'] in ph.absent:             # an empty lot: its house stands only while it is measured
                    ph.set_building(b['id'], True)
                    la = self._build_level(b, lv)
                    ph.set_building(b['id'], False)
                else:
                    la = yield from self._level_steps(b, lv)
                done.append(la)
                yield
        plots = [b['id'] for b in houses if b['id'] in ph.absent]
        self.absent.difference_update(plots)
        for b in plots:
            ph.set_building(b, True)
        index = {}
        free = [i for i, la in enumerate(self.layers) if la is None]
        for la in done:
            i = free.pop() if free else len(self.layers)
            self.layers[i:i + 1] = [la]
            index[(la.b, la.level)] = i
        box = self._box_of([b['id'] for b in houses] + ['@' + part['id']], part.get('rect'))
        self._reshape(box, lambda: [self._build_links(b, index) for b in houses])
        for b in plots:
            self.set_building(b, False)

    def drop_area(self, area):
        """Forgets an area, or a single building of the world, with everything that belongs to it."""
        ph = self.ph
        if area not in ph.areas and area not in ph.b_index:
            return False
        self.pending = deque(p for p in self.pending if p[0] != area)
        ids, ground = ph.areas.get(area, ([area], ()))
        box = self._box_of([*ids, '@' + area], None, ground)
        ph.drop_area(area)
        self.absent.difference_update(ids)
        self.layers = [None if la is not None and la.b in ids else la for la in self.layers]
        self.links = [lk for lk in self.links if lk.b not in ids]
        cols = self.area_cols.pop(area, None)
        if cols is None:
            cols = {id(c): c for q in self.wcols.values() for c in q if owner_of(c) == area}.values()
        self._note_colliders(list(cols), False)
        self._reshape(box)
        return True

    def _reshape(self, box, links=None):
        """Works the ground of a box out again and repairs everything that is built on it."""
        la = self.layers[0]
        nx, nz = la.nx, la.nz
        x0, z0, x1, z1 = box
        comp, cost, sizes = la.comp, la.cost, la.sizes
        for iz in range(z0, z1 + 1):
            for i in range(iz * nx + x0, iz * nx + x1 + 1):
                sizes[comp[i]] -= 1
                comp[i] = 0
        self._raster_box(la, box)
        near = (max(0, x0 - 1), max(0, z0 - 1), min(nx - 1, x1 + 1), min(nz - 1, z1 + 1))
        far = (max(0, x0 - 2), max(0, z0 - 2), min(nx - 1, x1 + 2), min(nz - 1, z1 + 2))
        la.connect(near, la.shift)
        gaps = [i for i in la.shift if far[0] <= i % nx <= far[2] and far[1] <= i // nx <= far[3]]
        self._gap_edges(la, gaps)
        self._relabel(la, far)
        ch = la.ch
        fresh = self._open_gaps(la, [i for iz in range(far[1], far[3] + 1)
                                     for i in range(iz * nx + far[0], iz * nx + far[2] + 1)])
        if fresh:
            self._gap_edges(la, fresh)
            for i in fresh:
                ch[i] = HALF[cost[i]]
            xs, zs = [i % nx for i in fresh], [i // nx for i in fresh]     # a pocket may open far from the lot
            far = (max(0, min(far[0], min(xs) - 1)), max(0, min(far[1], min(zs) - 1)),
                   min(nx - 1, max(far[2], max(xs) + 1)), min(nz - 1, max(far[3], max(zs) + 1)))
            self._relabel(la, far)
        for iz in range(z0, z1 + 1):
            for i in range(iz * nx + x0, iz * nx + x1 + 1):
                ch[i] = HALF[cost[i]]
        # clusters: portals now, inner distances when somebody needs them
        self._inner_masks(far)
        kx = self.kx
        cx0, cz0, cx1, cz1 = far[0] // K, far[1] // K, far[2] // K, far[3] // K
        hot = {cz * kx + cx for cz in range(cz0, cz1 + 1) for cx in range(cx0, cx1 + 1)}
        old = {}
        for cz in range(max(0, cz0 - 1), min((nz - 1) // K, cz1 + 1) + 1):
            for cx in range(max(0, cx0 - 1), min(kx - 1, cx1 + 1) + 1):
                old[cz * kx + cx] = self._portals_of(cz * kx + cx)
        for c in old:
            for axis in (0, 1):
                self.borders[(c, axis)] = self._border(c, axis)
        for c, was in old.items():
            now = self._portals_of(c)
            if c in hot or now != was:
                for i in was[0]:
                    self.edges.pop(i, None)
                self.nodes[c] = now[0]
                self.stale.add(c)
                self.dyn_edges.pop(c, None)
        if links:
            links()
        # doors of the neighbours may open onto changed cells
        for lk in self.links:
            c = lk.cell[0]
            if lk.layer[0] == 0 and lk.b not in self.absent and near[0] <= c % nx <= near[2] and near[1] <= c // nx <= near[3]:
                c = self._snap(0, *lk.pts[0], 1.3, strict=True)
                if c >= 0:
                    lk.cell = (c, lk.cell[1])
        self._attach()
        self.version += 1
        self.cache.clear()
        for k, (args, _) in list(self.dyn.items()):
            self.block(k, *args)
        for job in self.jobs:
            if not job.done:
                job.gen = self._solve(job)

    def _box_of(self, owners, rect=None, ground=()):
        """Outdoor cells that can feel the buildings or areas, aligned to whole metres."""
        ph, la = self.ph, self.layers[0]
        xs, zs = [], []
        if rect:
            xs += rect[0::2]
            zs += rect[1::2]
        for o in owners:
            for cells, q, _ in ph._parts.get(o, ()):
                if cells is ph.cells or cells is ph.sup_cells:
                    hw, hd = (q[3], q[3]) if q[2] < 0 else (q[2], q[3])
                    ex, ez = abs(hw * q[4]) + abs(hd * q[5]), abs(hw * q[5]) + abs(hd * q[4])
                    xs += (q[0] - ex, q[0] + ex)
                    zs += (q[1] - ez, q[1] + ez)
        for keys in [ground] + [keys for o in owners for _, keys in ph._land_of.get(o, ())]:
            for k in keys:
                cz = (k + 2048) % 4096 - 2048
                cx = (k - cz) // 4096
                xs += (cx, cx + 1)
                zs += (cz, cz + 1)
        if not xs:
            xs, zs = [la.ox], [la.oz]
        m = WIDE + 0.3
        x0, z0 = floor(min(xs) - m) - la.ox, floor(min(zs) - m) - la.oz
        x1, z1 = ceil(max(xs) + m) - la.ox, ceil(max(zs) + m) - la.oz
        return max(0, x0) * 2, max(0, z0) * 2, min(la.nx, x1 * 2) - 1, min(la.nz, z1 * 2) - 1

    def _relabel(self, la, box):
        """Repairs component labels after a change inside of the box: floods from every separate piece of the box at
        once and stops as soon as it is clear which pieces still belong together."""
        nx, comp, nb, cost, moves, sizes = la.nx, la.comp, la.nb, la.cost, la.moves, la.sizes
        x0, z0, x1, z1 = box
        group = {}               # cell -> group
        most = (x1 - x0 + 1) * (z1 - z0 + 1) + 3000
        for iz in range(z0, z1 + 1):
            for i in range(iz * nx + x0, iz * nx + x1 + 1):
                if cost[i]:
                    group[i] = -1
        cells, front, labels = [], [], []
        for s in [i for i in group]:
            if group[s] >= 0:
                continue
            g = len(cells)
            group[s] = g
            stack, mine = [s], [s]
            while stack:
                i = stack.pop()
                for o, _, k in moves[nb[i] & 15]:
                    j = i + o
                    if group.get(j) == -1:
                        group[j] = g
                        stack.append(j)
                        mine.append(j)
            cells.append(mine)
            front.append([i for i in mine if i % nx in (x0, x1) or i // nx in (z0, z1)])
            labels.append({comp[i] for i in mine} - {0})
        live = set(range(len(cells)))

        def join(a, b):
            if len(cells[a]) < len(cells[b]):
                a, b = b, a
            for i in cells[b]:
                group[i] = a
            cells[a] += cells[b]
            front[a] += front[b]
            labels[a] |= labels[b]
            live.discard(b)
            return a

        closed = []
        while len(live) > 1:
            count = {}
            for g in live:
                for c in labels[g]:
                    count[c] = count.get(c, 0) + 1
            # pieces of different old areas need no proof; far detours are taken for granted
            if not any(n > 1 for n in count.values()) and all(labels[g] or not front[g] for g in live) or len(group) > most:
                break
            for g in sorted(live):
                if g not in live:
                    continue
                now, front[g] = front[g], []
                nxt = []
                for i in now:
                    for o, _, k in moves[nb[i] & 15]:
                        j = i + o
                        a = group.get(j)
                        if a is None:
                            group[j] = g
                            cells[g].append(j)
                            if comp[j]:
                                labels[g].add(comp[j])
                            nxt.append(j)
                        elif a != g:
                            g = join(a, g)
                front[g] += nxt
                if not front[g]:
                    live.discard(g)
                    closed.append(g)
        for g in closed:
            self._paint(la, cells[g], len(sizes))
        for g in live:
            if not labels[g]:
                self._paint(la, cells[g], len(sizes))
                continue
            main = max(labels[g], key=sizes.__getitem__)
            for i in list(cells[g]):
                c = comp[i]
                if c != main and c:             # a whole area became a part of the bigger one
                    stack = [i]
                    comp[i] = main
                    while stack:
                        a = stack.pop()
                        sizes[c] -= 1
                        sizes[main] += 1
                        for o, _, k in moves[nb[a] & 15]:
                            if comp[a + o] == c:
                                comp[a + o] = main
                                stack.append(a + o)
            self._paint(la, [i for i in cells[g] if not comp[i]], main)

    @staticmethod
    def _paint(la, cells, label):
        comp, sizes = la.comp, la.sizes
        if label == len(sizes):
            sizes.append(0)
        for i in cells:
            sizes[comp[i]] -= 1
            comp[i] = label
        sizes[label] += len(cells)

    # ================================================================ public API
    def request(self, start, goal, access=None, cb=None):
        job = Job(tuple(start[:3]), tuple(goal[:3]), None if access is None else frozenset(access), cb)
        job.gen = self._solve(job)
        self.jobs.append(job)
        return job

    def tick(self, budget_s=0.004):
        """Works on the queue for about budget_s, returns the number of finished jobs."""
        clock = time.perf_counter
        end = clock() + budget_s * 0.85      # a slice may overrun a little
        while self.pending and clock() < end - budget_s * 0.4 * bool(self.jobs):
            self._grow()
        finished = 0
        turn = 0
        while self.jobs:
            job = self.jobs[0]
            if job.done or self._advance(job):
                self.jobs.popleft()
                turn = 0
                finished += 1
                if job.cb and job.reason != 'cancelled':
                    job.cb(job)
            else:
                turn += 1
                if turn >= 24:               # long trips do not hold up short ones
                    self.jobs.rotate(-1)
                    turn = 0
            if clock() >= end:
                break
        return finished

    def _advance(self, job):
        try:
            next(job.gen)
            return False
        except StopIteration as e:
            job.path, job.reason, job.cost = e.value
            job.done = True
            job.gen = None
            self.stats['jobs'] += 1
            self.stats['failed'] += job.path is None
            return True

    def find(self, start, goal, access=None):
        job = Job(tuple(start[:3]), tuple(goal[:3]), None if access is None else frozenset(access), None)
        job.gen = self._solve(job)
        while not self._advance(job):
            pass
        self.last = job
        return job.path

    def set_locked(self, door_id, locked=True, hard=False):
        """A locked door lets through only walkers whose `access` names the building (they have the key) and walkers
        without restrictions (access None). hard=True: nobody passes (broken, bricked up)."""
        if locked:
            self.locked[door_id] = hard
        else:
            self.locked.pop(door_id, None)
        self.cache.clear()

    def block(self, id, x, z, r, y=None):
        """Temporary round obstacle on every storey (or only near height y)."""
        self.unblock(id)
        mine = []
        for li, la in enumerate(self.layers):
            if li and (y is not None and abs(la.h[0] - y) > 5 or (x - la.X) ** 2 + (z - la.Z) ** 2 > 900):
                continue
            cells = [i for d, i in la.around(x, z, r + BODY_R) if la.cost[i] and (y is None or abs(la.h[i] - y) < 1.5)]
            if cells:
                mine.append((li, cells))
                cnt = self.dyn_cells.setdefault(li, {})
                for i in cells:
                    cnt[i] = cnt.get(i, 0) + 1
        self.dyn[id] = ((x, z, r, y), mine)
        self._dyn_changed(mine)

    def unblock(self, id):
        mine = self.dyn.pop(id, ((), ()))[1]
        if not mine:
            return
        for li, cells in mine:
            cnt = self.dyn_cells[li]
            for i in cells:
                if cnt[i] == 1:
                    del cnt[i]
                else:
                    cnt[i] -= 1
        self._dyn_changed(mine)

    def _dyn_changed(self, mine):
        self.dyn_ver += 1
        nx = self.layers[0].nx
        cluster = lambda i: (i // nx) // K * self.kx + (i % nx) // K
        for li, cells in mine:
            if li == 0:
                for c in {cluster(i) for i in cells}:
                    self.dyn_edges.pop(c, None)
        self.dyn_clusters = {cluster(i) for i in self.dyn_cells.get(0, ())}

    dyn_clusters = frozenset()

    def layer_of(self, x, y, z):
        """Layer index for a standing point."""
        bid, level, _ = self.ph.locate(x, y, z)
        if bid is not None:
            li = self.by_level.get((bid, level))
            if li is not None:
                return li
        return 0

    def nearest_free(self, x, y, z, maxr=2.0):
        """Closest standable point (prefers the same room and the main walkable area) or None."""
        li = self.layer_of(x, y, z)
        dyn = self.dyn_cells.get(li, ())
        la = self.layers[li]
        i = la.cell(x, z)
        if self._free(x, z, y) and i not in dyn and i >= 0 and la.cost[i] and self._big(la, i):
            return x, self.ph.ground(x, z, y), z
        rest = None
        tries = 0
        for d, i in la.around(x, z, maxr):
            if not la.cost[i] or i in dyn or i in la.door_at or not self._big(la, i) or abs(la.h[i] - y) > 1.0:
                continue
            px, pz = la.point(i)
            p = (px, la.h[i], pz)
            if rest is None:
                rest = p
            # not behind a wall: low furniture between the points is fine
            if self.ph.line_clear(x, y + 1.4, z, px, p[1] + 1.4, pz):
                return p
            tries += 1
            if tries > 60:
                break
        return rest

    @staticmethod
    def _big(la, i):
        return la.sizes[la.comp[i]] >= 12

    def random_point(self, near, r):
        """Random reachable point around `near` on the same storey; keeps off the roadway and doorways."""
        x, y, z = near[:3]
        li = self.layer_of(x, y, z)
        la = self.layers[li]
        c = self._snap(li, x, y, z, 2.0)
        if c < 0:
            p = self.nearest_free(x, y, z, 3.0)
            return p or (x, y, z)
        comp = la.comp[c]
        dyn = self.dyn_cells.get(li, ())
        rnd = self.rng.random
        for _ in range(60):
            d = r * sqrt(rnd())
            a = rnd() * 6.283185307179586
            i = la.cell(x + cos(a) * d, z + sin(a) * d)
            if i >= 0 and la.comp[i] == comp and la.cost[i] < C_JUNCTION and i not in dyn and i not in la.door_at:
                px, pz = la.point(i)
                return px, la.h[i], pz
        px, pz = la.point(c)
        return px, la.h[c], pz

    # ================================================================ solving
    def _solve(self, job):
        start, goal, access = job.start, job.goal, job.access
        s = self._endpoint(start)
        yield
        t = self._endpoint(goal)
        yield
        if s is None or t is None:
            return None, 'no_path', 0.0
        # a goal inside of furniture is replaced by the closest standable point
        gx, gy, gz = goal
        if s[0] == t[0] and (gx - start[0]) ** 2 + (gz - start[2]) ** 2 < 0.0025 and abs(gy - start[1]) < 0.3:
            return [(gx, gy, gz, None)], None, 0.0
        banned = set()
        locked = False
        for _ in range(8):
            route = self._route(s, t, access, banned)
            yield
            if route is None:
                break
            pts, cost, bad = yield from self._follow(s, t, route, start, goal, access)
            if bad is None:
                return pts, None, cost
            banned.add(bad[0])
            locked = locked or bad[1]
        if not locked:
            locked = self._route(s, t, None, set(), True) is not None and self._route(s, t, access, set()) is None
        return None, 'locked' if locked else 'no_path', 0.0

    def _endpoint(self, p):
        """(layer, cell, component, building, stair link or None, position on it)"""
        x, y, z = p
        li = self.layer_of(x, y, z)
        la = self.layers[li]
        if li:
            for k in self.stairs.get(la.b, ()):
                at = self._on_stairs(self.links[k], x, y, z)
                if at is not None:
                    lk = self.links[k]
                    side = 0 if abs(y - lk.pts[0][1]) < abs(y - lk.pts[-1][1]) else 1
                    l2 = self.layers[lk.layer[side]]
                    return lk.layer[side], lk.cell[side], l2.comp[lk.cell[side]], la.b, k, at
        c = self._snap(li, x, y, z, 1.3)
        if c < 0 and li:                     # porch or doorstep counted to the house
            c = self._snap(0, x, y, z, 1.3, strict=True)
            if c >= 0:
                li, la = 0, self.layers[0]
        elif c < 0:
            for (b, lv), k in self.by_level.items():
                if (x - self.layers[k].X) ** 2 + (z - self.layers[k].Z) ** 2 < 200:
                    c = self._snap(k, x, y, z, 1.3, strict=True)
                    if c >= 0:
                        li, la = k, self.layers[k]
                        break
        if c < 0:
            return None
        return li, c, la.comp[c], la.b, None, 0

    @staticmethod
    def _on_stairs(lk, x, y, z):
        """Index of the polyline segment under a body that stands on the flights, None when it is on a floor."""
        y0, y1 = lk.pts[0][1], lk.pts[-1][1]
        if not min(y0, y1) + 0.15 < y < max(y0, y1) - 0.02:
            return None
        best = None
        for k, (a, b) in enumerate(zip(lk.pts, lk.pts[1:])):
            ux, uz = b[0] - a[0], b[2] - a[2]
            n = ux * ux + uz * uz
            if n < 1e-6:
                continue
            t = min(1.0, max(0.0, ((x - a[0]) * ux + (z - a[2]) * uz) / n))
            d = (x - a[0] - ux * t) ** 2 + (z - a[2] - uz * t) ** 2 + (y - a[1] - (b[1] - a[1]) * t) ** 2
            if d < 0.8 and (best is None or d < best[0]):
                best = (d, k)
        return None if best is None else best[1]

    def _may_cross(self, lk, side, access, start_b):
        """side = where the walker comes from."""
        if lk.kind == 'stairs':
            return True
        hard = self.locked.get(lk.door)       # None = not locked
        if hard:
            return False
        if access is None or side != 0 or lk.b == start_b or lk.b in access:
            return True                       # leaving is always allowed
        return hard is None and lk.b.startswith('pub_')

    def _route(self, s, t, access, banned, free=False):
        # through a foreign house only when there is no other way
        r = self._route_in(s, t, access, banned, free, (s[3], t[3]))
        return self._route_in(s, t, access, banned, free, None) if r is None else r

    def _route_in(self, s, t, access, banned, free, only):
        """Sequence of (link, side entered) from start to goal, cheapest by straight distances."""
        layers, links = self.layers, self.links
        sp = self._pos(s)
        tp = self._pos(t)
        heap = []
        n = 0
        best = {}
        came = {}

        def expand(g, li, comp, pos, state):
            nonlocal n
            direct = li == t[0] and comp == t[2] and (state, 'goal') not in banned
            if direct:
                n += 1
                heappush(heap, (g + _d3(pos, tp), n, 'goal', state))
                if li == 0 and not layers[t[0]].b:
                    return                       # both outdoors: no shortcuts through houses
            for k, side, c in layers[li].ends:
                if c != comp or (state, (k, side)) in banned or (state and state[0] == k):
                    continue
                lk = links[k]
                if only and lk.b not in only:
                    continue
                if not free and not self._may_cross(lk, side, access, s[3]):
                    continue
                f = g + _d3(pos, lk.pts[-side]) + lk.cost
                key = (k, side)
                if f < best.get(key, INF):
                    best[key] = f
                    came[key] = state
                    n += 1
                    heappush(heap, (f, n, key, state))

        expand(0.0, s[0], s[2], sp, None)
        while heap:
            g, _, key, state = heappop(heap)
            if key == 'goal':
                out = []
                while state is not None:
                    out.append(state)
                    state = came[state]
                out.reverse()
                return out
            if g > best[key]:
                continue
            lk = links[key[0]]
            other = 1 - key[1]
            la = layers[lk.layer[other]]
            expand(g, lk.layer[other], la.comp[lk.cell[other]], lk.pts[-other], key)
        return None

    def _pos(self, e):
        la = self.layers[e[0]]
        x, z = la.point(e[1])
        return x, la.h[e[1]], z

    def _follow(self, s, t, route, start, goal, access):
        """Solves every segment of a route -> (path, cost, None) or (None, 0, (banned pair, because of a lock))."""
        out = []
        cost = 0.0
        li, cell, pos = s[0], s[1], start
        state = None
        if s[4] is not None:
            # standing on a flight: first leave it towards the side we need
            lk = self.links[s[4]]
            up = lk.layer[1] == s[0]
            if route and route[0][0] == s[4]:
                up = route[0][1] == 0
                state = route[0]
                route = route[1:]
            side = 1 if up else 0
            pts = lk.pts[s[5] + 1:] if up else lk.pts[:s[5] + 1][::-1]
            out += [(p[0], p[1], p[2], None) for p in pts]
            li, cell, pos = lk.layer[side], lk.cell[side], lk.pts[-side]
        for key in route + ['goal']:
            if key == 'goal':
                target, end = t[1], goal
                if t[4] is not None:
                    end = self.links[t[4]].pts[-(t[0] == self.links[t[4]].layer[1])]
            else:
                lk = self.links[key[0]]
                target, end = lk.cell[key[1]], lk.pts[-key[1]]
            seg = yield from self._segment(li, cell, target, pos, end, access, key == 'goal')
            if seg[0] is None:
                return None, 0.0, ((state, key), seg[1])
            out += seg[0]
            cost += seg[1]
            if key == 'goal':
                break
            # step through the link
            pts = lk.pts if key[1] == 0 else lk.pts[::-1]
            if lk.door is not None and out:
                out[-1] = out[-1][:3] + (lk.door,)
            elif lk.door is not None:
                out.append(tuple(pos) + (lk.door,))
            out += [(p[0], p[1], p[2], None) for p in pts[1:]]
            cost += lk.cost
            other = 1 - key[1]
            li, cell, pos = lk.layer[other], lk.cell[other], pts[-1]
            state = key
        if t[4] is not None:
            lk = self.links[t[4]]
            up = t[0] == lk.layer[0]
            pts = lk.pts[1:t[5] + 1] if up else lk.pts[t[5] + 1:-1][::-1]
            out += [(p[0], p[1], p[2], None) for p in pts] + [(goal[0], goal[1], goal[2], None)]
        return out, cost, None

    def _segment(self, li, a, b, pos, end, access, final):
        """Path inside of one layer -> (nodes after pos ... end, cost) | (None, locked)."""
        la = self.layers[li]
        shut = frozenset()
        if li and self.locked:
            shut = frozenset(d for d in set(la.door_at.values()) if d in self.locked
                             and (self.locked[d] or not (access is None or la.b in access)))
        key = (li, a, b, shut, self.dyn_ver if li in self.dyn_cells and self.dyn_cells[li] else 0)
        hit = self.cache.get(key)
        if hit is not None:
            self.cache.move_to_end(key)
            self.stats['cache_hits'] += 1
            cells, cost = hit
        else:
            if a == b:
                cells, cost = [a], 0.0
            elif li == 0:
                cells, cost = yield from self._outdoor(a, b)
            else:
                cells, cost = yield from self._astar(li, a, b, shut)
                if cells is None and shut:
                    free, _ = yield from self._astar(li, a, b, frozenset())
                    return None, free is not None
            if cells is None:
                return None, False
            self.cache[key] = (cells, cost)
            if len(self.cache) > 1500:
                self.cache.popitem(last=False)
        yield
        # exact end: the goal itself when a body fits there, else the closest cell
        y = self.ph.ground(end[0], end[2], end[1])
        if final and (y is None or not self._free(end[0], end[2], end[1])):
            x, z = la.point(b)
            end = (x, la.h[b], z)
        elif y is not None:
            end = (end[0], y, end[2])
        out = []
        for part, door, after in self._split_doors(la, cells, pos, end):
            pts = yield from self._pull(la, part, li == 0)
            if door is not None:
                if pts:
                    pts[-1] = pts[-1][:3] + (door,)
                else:
                    pts = [part[-1] + (door,)]
                pts.append(after + (None,))
            out += pts
        return out, cost

    def _split_doors(self, la, cells, pos, end):
        """Cuts a cell path at inner doors: (points, door id, point behind the door)."""
        cur = [(pos[0], pos[1], pos[2])]
        n = len(cells)
        k = 0
        while k < n:
            i = cells[k]
            d = la.door_at.get(i) if la.door_at else None
            if d is not None:
                j = k
                while j < n and la.door_at.get(cells[j]) == d:
                    j += 1
                o = self.ph.doors[d]
                before = cur[-1] if k == 0 else self._cell3(la, cells[k - 1])
                behind = self._cell3(la, cells[j]) if j < n else end
                s0 = (before[0] - o.x) * o.s + (before[2] - o.z) * o.c
                s1 = (behind[0] - o.x) * o.s + (behind[2] - o.z) * o.c
                if s0 * s1 < 0:
                    a = self._beside(o, 1 if s0 > 0 else -1)
                    b = self._beside(o, 1 if s1 > 0 else -1)
                    if a and b:
                        # cells between the door and the spots in front of it would make the walker go back
                        while len(cur) > 1 and _between(o, cur[-1], a):
                            cur.pop()
                        while j < n and _between(o, self._cell3(la, cells[j]), b) \
                                and la.door_at.get(cells[j]) in (None, d):
                            j += 1
                        cur.append(a)
                        yield cur, d, b
                        cur = [b]
                        k = j
                        continue
                    yield cur + [before], d, behind
                    cur = [behind]
                    k = j + 1
                    continue
                cur += [self._cell3(la, c) for c in cells[k:j]]
                k = j
                continue
            cur.append(self._cell3(la, i))
            k += 1
        cur.append((end[0], end[1], end[2]))
        yield cur, None, None

    def _beside(self, o, sign):
        for off in (0.5, 0.45, 0.55, 0.4, 0.35, 0.6, 0.3):
            x, z = o.x + o.s * off * sign, o.z + o.c * off * sign
            if self._free(x, z, o.y):
                return x, self.ph.ground(x, z, o.y), z
        return None

    @staticmethod
    def _cell3(la, i):
        x, z = la.point(i)
        return x, la.h[i], z

    def _pull(self, la, pts, outdoor):
        """String pulling; every shortcut is walked by the physics first."""
        out = []
        i = 0
        n = len(pts)
        if n > 60:
            yield
        if outdoor:
            # price of the road so far: a shortcut may not leave the pavement for free
            pre = [0.0] * n
            ch = la.ch
            for k in range(1, n):
                p, q = pts[k - 1], pts[k]
                a, b = la.cell(p[0], p[2]), la.cell(q[0], q[2])
                pre[k] = pre[k - 1] + sqrt((p[0] - q[0]) ** 2 + (p[2] - q[2]) ** 2) * (
                    (ch[a] or 1.6) + (ch[b] or 1.6))
                if k % 200 == 0:
                    yield
        while i < n - 1:
            good = i + 1
            bad = n
            step = 2
            while True:
                j = min(i + step, n - 1)
                if j <= good:
                    break
                if self._shortcut(la, pts[i], pts[j], pre[j] - pre[i] if outdoor else INF, outdoor):
                    good = j
                    step *= 2
                else:
                    bad = j
                    break
                yield
            yield
            while bad - good > 1 and bad < n:
                j = (good + bad) // 2
                if self._shortcut(la, pts[i], pts[j], pre[j] - pre[i] if outdoor else INF, outdoor):
                    good = j
                else:
                    bad = j
                yield
            p, q = pts[i], pts[good]
            if (p[0] - q[0]) ** 2 + (p[2] - q[2]) ** 2 > 1e-4:
                out.append((q[0], q[1], q[2], None))
            i = good
        return out

    def _shortcut(self, la, p, q, price, outdoor):
        dx, dz = q[0] - p[0], q[2] - p[2]
        ln = sqrt(dx * dx + dz * dz)
        if ln > MAX_PULL:
            return False
        if outdoor:
            n = int(ln / 0.3) + 1
            total = 0.0
            wide = True
            ch, wd, cell = la.ch, la.wide, la.cell
            dyn = self.dyn_cells.get(0)
            for k in range(n + 1):
                i = cell(p[0] + dx * k / n, p[2] + dz * k / n)
                c = ch[i]
                if c == 0.0 and 0 < k < n:
                    return False
                if dyn and i in dyn and 0 < k < n:
                    return False
                total += c if 0 < k < n else c / 2
                if not wd[i]:
                    wide = False
            if total * 2 * ln / n > price * 1.04 + 0.05:
                return False
            if wide:
                return True
        elif self.dyn_cells:
            dyn = self.dyn_cells.get(self.by_level[(la.b, la.level)])
            if dyn:
                n = int(ln / 0.15) + 1
                for k in range(1, n):
                    if la.cell(p[0] + dx * k / n, p[2] + dz * k / n) in dyn:
                        return False
        if not outdoor and la.door_at:
            # crossing a doorway sideways is not a shortcut
            n = int(ln / 0.15) + 1
            for k in range(1, n):
                if la.door_at.get(la.cell(p[0] + dx * k / n, p[2] + dz * k / n)):
                    return False
        y = self._line_ok(p[0], p[1], p[2], q[0], q[2])
        return y is not None and abs(y - q[1]) < 0.25

    # ---------------------------------------------------------------- searches
    def _astar(self, li, a, b, shut, limit=1 << 30):
        """Plain A* on a grid -> (cells, cost) | (None, 0). Used indoors and as the outdoor fallback."""
        la = self.layers[li]
        nb, moves, ch, nx, cs = la.nb, la.moves, la.ch, la.nx, la.cs
        dyn = self.dyn_cells.get(li) or ()
        doors = la.door_at if shut else None
        soft = a in dyn or b in dyn
        bx, bz = b % nx, b // nx
        dist = {a: 0.0}
        prev = {}
        heap = [(0.0, 0.0, a)]
        n = 0
        while heap:
            _, g, i = heappop(heap)
            if i == b:
                cells = [b]
                off = la.off
                while i != a:
                    i -= off[prev[i]]
                    cells.append(i)
                cells.reverse()
                return cells, g
            if g > dist[i]:
                continue
            n += 1
            if n % 80 == 0:
                if n > limit:
                    break
                yield
            c = ch[i]
            for o, ln, k in moves[nb[i]]:
                j = i + o
                f = g + ln * (c + ch[j])
                if dyn and j in dyn:
                    if not soft:
                        continue
                    f += ln * HARD_SOFT
                if doors and doors.get(j) in shut:
                    continue
                if f < dist.get(j, INF):
                    dist[j] = f
                    prev[j] = k
                    dx = abs(j % nx - bx)
                    dz = abs(j // nx - bz)
                    heappush(heap, (f + (dx + dz - 0.5858 * (dx if dx < dz else dz)) * cs, f, j))
        return None, 0.0

    def _outdoor(self, a, b):
        """HPA*: search over portals, then stitch the stored moves together."""
        la = self.layers[0]
        if la.comp[a] != la.comp[b]:
            return None, 0.0
        nx, cs, off = la.nx, la.cs, la.off
        if max(abs(a % nx - b % nx), abs(a // nx - b // nx)) < 40:
            near = yield from self._astar(0, a, b, frozenset(), 2000)     # short trips deserve the exact answer
            if near[0]:
                return near
        blocked = self.dyn_cells.get(0) or None
        soft = bool(blocked) and (a in blocked or b in blocked)
        cl = lambda i: (i // nx) // K * self.kx + (i % nx) // K
        ca, cb = cl(a), cl(b)
        self._fresh(ca)
        yield
        self._fresh(cb)
        yield
        da, pa = self._flood(a, blocked, soft)
        yield
        db, pb = self._flood(b, blocked, soft)
        yield
        first = {i: da[i] for i in self.nodes.get(ca, ()) if i in da}
        last = {i: db[i] for i in self.nodes.get(cb, ()) if i in db}
        bx, bz = b % nx, b // nx
        dist = {a: 0.0}
        prev = {}
        heap = [(0.0, 0.0, a)]
        found = False
        n = 0
        while heap:
            _, g, i = heappop(heap)
            if i == b:
                found = True
                break
            if g > dist[i]:
                continue
            n += 1
            if n % 40 == 0:
                yield
            if i == a:
                lst = [(j, d, 0) for j, d in first.items()]
                if ca == cb and b in da:
                    lst.append((b, da[b], 0))
                if a in self.edges:
                    lst += [e for e in self.edges[a] if e[2] is None and not (blocked and e[0] in blocked)]
            else:
                lst = self._edges_of(i)
                if i in last:
                    lst = lst + [(b, last[i], 1)]
            if self.worked:
                self.worked = False
                yield
            for j, w, m in lst:
                f = g + w
                if f < dist.get(j, INF):
                    dist[j] = f
                    prev[j] = (i, m)
                    dx = abs(j % nx - bx)
                    dz = abs(j // nx - bz)
                    heappush(heap, (f + (dx + dz - 0.5858 * (dx if dx < dz else dz)) * cs, f, j))
        if not found:
            # portals may all be occupied while the gap between them is not
            if blocked:
                return (yield from self._astar(0, a, b, frozenset()))
            return None, 0.0
        yield
        cost = dist[b]
        legs = []
        i = b
        while i != a:
            j, m = prev[i]
            legs.append((j, i, m))
            i = j
        cells = [a]
        for i, j, m in reversed(legs):
            if m is None:
                cells.append(j)
            elif m == 0:
                c = i
                for k in _moves(pa, a, j, off):
                    c += off[k]
                    cells.append(c)
            elif m == 1:                  # tree of the goal, walked backwards
                c = i
                while c != b:
                    c -= off[pb[c]]
                    cells.append(c)
            else:
                c = i
                for k in m:
                    c += off[k]
                    cells.append(c)
        return cells, cost


class _Opening:
    __slots__ = ('id', 'x', 'y', 'z', 'c', 's')

    def __init__(self, id, x, y, z, c, s):
        self.id, self.x, self.y, self.z, self.c, self.s = id, x, y, z, c, s


def _moves(prev, a, b, off):
    out = bytearray()
    while b != a:
        k = prev[b]
        out.append(k)
        b -= off[k]
    out.reverse()
    return bytes(out)


def _between(o, p, front):
    """Point p is in the doorway or between it and the spot in front of the door."""
    dx, dz = p[0] - o.x, p[2] - o.z
    far = abs((front[0] - o.x) * o.s + (front[2] - o.z) * o.c)
    return abs(dx * o.s + dz * o.c) < far + 0.02 and abs(dx * o.c - dz * o.s) < o.w / 2


def _d3(a, b):
    return sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2)
