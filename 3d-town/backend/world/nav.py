"""Hierarchical navigation over the seamless town (docs/CONTRACT.md, section 3).

Layers: one outdoor grid (0.5 m, clustered for HPA*) and one 0.2 m grid per building level.
Links join layers: outer doors, open arches, stairs. A request is solved top-down: places -> layer segments -> cells,
then pulled straight; every shortcut is checked with the real physics. Jobs are generators, tick() slices them.

Path format: [(x, y, z, door_id | None), ...] without the start point, the last item is the goal.
A node with a door_id is the spot in FRONT of that door: arrive, open the door, wait until it is open, go on.
With ride=True (long trips outdoors) the 4th item may also be 'ride:<line>:<stop>:<stop>': wait here for the tram or the
train, the next node is the stop where one gets off. Lines come from world['transit'], legs in seconds.

Three levels outdoors: cells of 0.5 m, clusters of 8 m with portals, squares of 64 m with gates (some of the portals).

Storeys of a house are worked out once for all of its copies (docs of arch.py), kept packed and unpacked when a path
leads there.

Nothing is rebuilt as a whole. The ground is worked out in tiles of 32 m, houses one by one; a start with a changed
world takes everything that did not change from the last cache file (so put the houses that players built into `world`).
While the game runs: set_building(id, present), add_area(part) for a new house or district, drop_area(id). Bodies feel
it at once, the grid follows in slices of tick(): ready(id) tells when. Whoever reads layers[0].comp or calls find() waits.
"""
import hashlib
import json
import marshal
import os
import random
import re
import time
import zlib
from array import array
from collections import OrderedDict, deque
from heapq import heappop, heappush
from math import atan2, ceil, cos, floor, sin, sqrt

from .arch import House, bare, block_list, flat_of, kind_of, middle_of, parts_of, place_of, things
from .physics import (BODY_H, BODY_R, LIFT, MAX_DROP, STEP_UP, Physics, _dist, owner_of, point_in_poly)

OUT_CS = 0.5
IN_CS = 0.2
K = 16                      # cluster side in outdoor cells
G = 8                       # square side in clusters
ACTIVE = 4                  # trips that are searched at the same time
FAR = 260                   # cells: longer trips are planned over the squares
PACE = 1.6                  # m/s, how riding compares with walking
TILE = 32                   # metres, whole clusters: what is compared with the last cache file
COMFORT = 0.36              # clearance below this is allowed but not liked
WIDE = 0.62                 # clearance that needs no physics check on shortcuts
LEAF_R = 0.36               # half a diagonal step: nearer to an open door leaf is dear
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
_NO_EAST, _NO_WEST = (bytes(m & 255 ^ m & q for m in range(256)) for q in (1 | 16 | 128, 4 | 32 | 64))
_NO_SOUTH, _NO_NORTH = (bytes(m & 255 ^ m & q for m in range(256)) for q in (2 | 16 | 32, 8 | 64 | 128))
_ONLY_1 = bytes([0, 255]) + bytes(254)
_ONE = bytes([0]) + bytes([1]) * 255
_RUNS = (re.compile(rb'[^\x00]+'),)
_BACK = bytes((2, 3, 0, 1, 6, 7, 4, 5)) + bytes(248)       # opposite directions
_OFFS = ((0.08, 0), (-0.08, 0), (0, 0.08), (0, -0.08), (0.07, 0.07), (-0.07, 0.07), (0.07, -0.07), (-0.07, -0.07))


_MOVES = {}                  # (cells per row, cell side) -> neighbour tables, the same for all layers of a width


class Layer:
    """Grid in its own frame. cost 0 = blocked, else tenths of the price per metre."""

    pack = None                  # storeys: everything that is the same for all copies, see seal()
    LAZY = frozenset(('h', 'cost', 'wide', 'nb', 'comp', 'shift', 'door_at', 'sizes'))
    opened = deque()             # storeys that are unpacked, the oldest first

    def __init__(self, bid, level, ox, oz, nx, nz, cs, X=0.0, Z=0.0, C=1.0, S=0.0, y=0.0, pack=None):
        self.b, self.level = bid, level
        self.ox, self.oz, self.nx, self.nz, self.cs = ox, oz, nx, nz, cs
        self.X, self.Z, self.C, self.S = X, Z, C, S
        self.y = y
        self.ends = []           # outdoors: {building: [(link, side)]}
        self.finish()
        if pack:
            self.pack = pack
            return
        n = nx * nz
        self.h = array('f', bytes(4 * n))
        self.cost = bytearray(n)
        self.wide = bytearray(n)
        self.nb = bytearray(n)
        self.comp = array('i', bytes(4 * n))
        self.base = None         # outdoors: price of the surface without obstacles
        self.tight = {}          # outdoors: blocked cell -> its price without obstacles
        self.raw = {}            # outdoors: height of shifted cells before the shift
        self.shift = {}          # cell -> (x, z) in the frame of the layer when the centre is not usable
        self.door_at = {}        # cell -> door id (doors inside of this layer)

    def __getattr__(self, name):
        if name not in self.LAZY or self.pack is None:
            raise AttributeError(name)
        self.open()
        return self.__dict__[name]

    fit = None                   # finishes the pack of a storey that is out of date

    def open(self):
        if self.fit:
            self.fit()
        d = marshal.loads(zlib.decompress(self.pack))
        y = self.y
        h = array('f', [y]) * (self.nx * self.nz)
        for i, v in d['h']:
            h[i] = y + v
        self.h = h
        self.cost, self.wide, self.nb = d['cost'], bytes(len(h)), d['nb']
        self.comp = array('H', d['comp'])
        self.shift, self.sizes = d['shift'], d['sizes']
        self.door_at = self.names(d['door_at'])
        self.opened.append(self)

    house = None                 # record of the house and number of the storey in it, for the ids of the doors
    storey = 0

    def names(self, at):
        """Doors are packed as their numbers on the storey."""
        if not at or self.house is None:
            return {}
        ids = self.doors_on(self.house, self.storey)
        return {i: ids[k] for i, k in at.items()}

    @staticmethod
    def doors_on(b, f):
        level = f if isinstance(b, House) and b['arch'] == 'block' else b['levels'][f]['level']
        return [d['id'] for d in things(b, 'doors', f) if (d.get('level') or 0) == level]

    def seal(self, b, f, effort=6):
        """Packs a storey that was just worked out."""
        y = self.y
        number = {d: k for k, d in enumerate(self.doors_on(b, f))} if self.door_at else {}
        d = {'h': [(i, v - y) for i, v in enumerate(self.h) if self.cost[i] and abs(v - y) > 1e-4],
             'cost': bytes(self.cost), 'nb': bytes(self.nb), 'comp': array('H', self.comp).tobytes(),
             'shift': self.shift, 'sizes': self.sizes,
             'door_at': {i: number[t] for i, t in self.door_at.items()}}
        self.pack = zlib.compress(marshal.dumps(d), effort)
        self.close()
        return (self.ox, self.oz, self.nx, self.nz), self.pack

    def close(self):
        for k in self.LAZY:
            self.__dict__.pop(k, None)

    def finish(self):
        nx = self.nx
        cs = self.cs
        if (nx, cs) not in _MOVES:
            step = [(a + b * nx, cs * sqrt(a * a + b * b), k) for k, (a, b) in enumerate(_DIRS)]
            _MOVES[(nx, cs)] = (tuple(o for o, _, _ in step),
                                tuple(tuple(step[k] for k in range(8) if m >> k & 1) for m in range(256)))
        self.off, self.moves = _MOVES[(nx, cs)]

    def point(self, i):
        p = self.shift.get(i)
        if p is not None:
            lx, lz = p
        else:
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

    def connect_rows(self, z0, z1, rough):
        """Neighbour masks of whole rows at once, every row is one long number. rough: cells with a step near them."""
        nx, cost, nb = self.nx, self.cost, self.nb
        free = [int.from_bytes(cost[r * nx:(r + 1) * nx].translate(_ONE), 'little') if 0 <= r < self.nz else 0
                for r in range(z0 - 1, z1 + 2)]
        for r in range(z0, z1 + 1):
            up, f, down = free[r - z0:r - z0 + 3]
            if not f:
                nb[r * nx:(r + 1) * nx] = bytes(nx)
                continue
            east, west, south, north = f & f >> 8, f & f << 8, f & down, f & up
            m = east | south << 1 | west << 2 | north << 3
            m |= (east & south & down >> 8) << 4 | (west & south & down << 8) << 5
            m |= (west & north & up << 8) << 6 | (east & north & up >> 8) << 7
            nb[r * nx:(r + 1) * nx] = m.to_bytes(nx + 1, 'little')[:nx]
        near = {i + o for i in rough for o in (0, *self.off) if z0 * nx <= i + o < (z1 + 1) * nx}
        for i in near:
            self.connect((i % nx, i // nx, i % nx, i // nx))

    def connect(self, box=None, solid=None):
        """Neighbour masks; `solid`: cells that are joined separately (narrow gaps)."""
        nx, nz, cost, h, nb = self.nx, self.nz, self.cost, self.h, self.nb
        off = self.off
        x0, z0, x1, z1 = box or (0, 0, nx - 1, nz - 1)
        if solid:
            solid = [(i, cost[i]) for i in solid if x0 - 1 <= i % nx <= x1 + 1 and z0 - 1 <= i // nx <= z1 + 1]
            for i, _ in solid:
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
        for i, c in solid or ():
            cost[i] = c

    def label(self):
        """Connected areas: runs of the rows are joined with the runs of the row above."""
        nx, nb, cost = self.nx, self.nb, self.cost
        comp = self.comp = array('i', bytes(4 * len(cost)))
        root = [0]
        runs = []

        def find(c):
            while root[c] != c:
                root[c] = c = root[root[c]]
            return c

        above = []
        for r in range(self.nz):
            row = r * nx
            here = []
            line = cost[row:row + nx]
            for m in _RUNS[0].finditer(line):
                a, b = m.span()
                s = a
                for q in range(a, b) if self.steps is None else self.steps.get(r, ()):
                    if s < q < b and not nb[row + q] & 4:
                        here.append((s, q))
                        s = q
                here.append((s, b))
            out = []
            k = 0
            for a, b in here:
                c = len(root)
                root.append(c)
                while k < len(above) and above[k][1] <= a:
                    k += 1
                j = k
                while j < len(above) and above[j][0] < b:
                    u, v, d = above[j]
                    lo, hi = max(a, u), min(b, v)
                    if nb[row + lo] & 8 or nb[row + hi - 1] & 8 or any(q & 8 for q in nb[row + lo:row + hi]):
                        x, y = find(c), find(d)
                        if x != y:
                            root[max(x, y)] = min(x, y)
                    j += 1
                out.append((a, b, c))
                runs.append((row + a, row + b, c))
            above = out
        self.sizes = [0]
        number = {}
        for a, b, c in runs:
            c = find(c)
            k = number.get(c)
            if k is None:
                k = number[c] = len(self.sizes)
                self.sizes.append(0)
            self.sizes[k] += b - a
            comp[a:b] = array('i', [k]) * (b - a)

    steps = None                 # cells that may be cut off from a free neighbour by a ledge, None: any cell

    _RAW = ('h', 'cost', 'wide', 'nb', 'comp', 'base')

    def dump(self):
        d = {k: zlib.compress(getattr(self, k), 1) for k in self._RAW}
        d['head'] = (self.b, self.level, self.ox, self.oz, self.nx, self.nz, self.cs)
        d['shift'], d['sizes'], d['tight'], d['raw'] = self.shift, self.sizes, self.tight, self.raw
        return d

    @classmethod
    def load(cls, d):
        o = cls(*d['head'])
        for k in cls._RAW:
            v = zlib.decompress(d[k])
            if k in ('h', 'comp'):
                a = array('f' if k == 'h' else 'i')
                a.frombytes(v)
                setattr(o, k, a)
            else:
                setattr(o, k, bytearray(v))
        o.shift, o.sizes, o.tight, o.raw = d['shift'], d['sizes'], d['tight'], d['raw']
        return o


class Ground(Layer):
    """The outdoor grid. Its component labels are whole only between two changes, so outsiders wait for them."""
    settle = None

    @property
    def comp(self):
        if self.settle is not None:
            self.settle()
        return self._comp

    @comp.setter
    def comp(self, v):
        self._comp = v


class Link:
    """Passage between two layers. pts: world points (x, y, z) from side 0 to side 1, both ends included.
    comp: component of the cell on a storey, None outdoors where it can change."""
    __slots__ = ('kind', 'b', 'door', 'layer', 'cell', 'pts', 'cost', 'len', 'comp')

    def __init__(self, kind, b, door, layers, cells, pts, extra, comp):
        self.kind, self.b, self.door, self.layer, self.cell, self.pts = kind, b, door, layers, cells, pts
        n = 0.0
        for p, q in zip(pts, pts[1:]):
            n += sqrt((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2)
        self.len = n
        self.cost = n * 1.2 + extra
        self.comp = comp

    def dump(self):
        return self.kind, self.b, self.door, self.layer, self.cell, self.pts, self.cost - self.len * 1.2, self.comp


class Job:
    """done; path (list) or None; reason None | 'locked' | 'no_path' | 'cancelled'."""
    __slots__ = ('start', 'goal', 'access', 'cb', 'done', 'path', 'reason', 'gen', 'cost', 'ride')

    def __init__(self, start, goal, access, cb, ride=0.0):
        self.start, self.goal, self.access, self.cb, self.ride = start, goal, access, cb, ride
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
        self.pending = deque()       # changes that tick() works out: (id, steps, urgent)
        self.torn = False            # the grid is in the middle of a change
        self.growing = False
        self.built = 0
        self.packs = {}              # storey key -> (head, pack), shared by all copies of a house
        self.ways = {}               # storey key(s) -> passages in the frame of the house, shared too
        self.sigs = {}               # digests of archetypes and templates
        self.fits = OrderedDict()    # layer index -> (layer, steps): storeys with flats that were furnished anew
        self.hot = OrderedDict()     # cluster -> its edges, unpacked
        self.out_links = {}          # building -> links between the street and it
        self.house_links = {}        # building -> all of its links
        self.house_layers = {}       # building -> layer indices by storey
        self.common = {b['id'] for b in world.get('buildings') or () if _open_to_all(b)}    # shops, staircases of blocks
        self.kept_keys = {}          # building -> storey keys
        Layer.opened = deque()
        self.wcols = {}              # 16 m square -> outdoor collider records
        self.area_cols = {}          # area -> its outdoor collider records
        self._note_colliders(world.get('colliders') or (), True)
        path = old = d = None
        self.tiles = self._digests() if cache else {}
        if cache:
            folder = cache if isinstance(cache, str) else CACHE_DIR
            code = hashlib.blake2b(digest_size=5)
            here = os.path.dirname(os.path.abspath(__file__))
            for name in ('physics.py', 'nav.py', 'arch.py'):
                with open(os.path.join(here, name), 'rb') as f:
                    code.update(f.read())
            whole = hashlib.blake2b(repr([b['id'] for b in world.get('buildings') or ()]).encode(), digest_size=10)
            for k in sorted(self.tiles):
                whole.update(repr(k).encode() + self.tiles[k])
            path = os.path.join(folder, f'nav_{code.hexdigest()}_{whole.hexdigest()}.bin')
            d = self._read(path)
            if d:
                self._load_ground(d)
                self.packs, self.ways, self.defects = d['packs'], d['ways'], d['defects']
                for b in world.get('buildings') or ():
                    self._take_house(b, d['houses'][b['id']])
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
        self.layers[0].settle = self.settle
        for b in want:
            self.set_building(b, False)
        self.settle()
        for b in world.get('buildings') or ():
            self._refit_all(b)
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
            put(c, c['r'] if c.get('t') == 'c' else c['hw'] + c['hd'], [k for k in c if k not in ('id', 'ref')])
        for b in w.get('buildings') or ():
            add(b['x'] - self._reach(b), b['z'] - self._reach(b), b['x'] + self._reach(b), b['z'] + self._reach(b),
                repr((b['id'], b['x'], b.get('y'), b['z'], b.get('rotY'), self._sig(b))))
        relief = self.ph.relief
        out = {}
        for (tx, tz), items in acc.items():
            x, z = (tx + 0.5) * TILE, (tz + 0.5) * TILE
            h = hashlib.blake2b(digest_size=12)
            for t in items:
                h.update(t.encode() + b'|')
            h.update(repr([k for k, p in polys if point_in_poly(x, z, p)]).encode())
            if relief:               # the nodes around the tile
                x0, z0, step, nx, nz, hs = relief
                i0 = min(max(floor((tx * TILE - 2 - x0) / step), 0), nx - 1)
                i1 = min(max(floor((tx * TILE + TILE + 2 - x0) / step) + 1, 0), nx - 1)
                for j in range(floor((tz * TILE - 2 - z0) / step), floor((tz * TILE + TILE + 2 - z0) / step) + 2):
                    j = min(max(j, 0), nz - 1)
                    h.update(hs[j * nx + i0:j * nx + i1 + 1].tobytes())
            out[(tx, tz)] = h.digest()
        return out

    _GEO = ('w', 'd', 'levels', 'doors', 'stairs', 'supports', 'colliders')

    def _sig(self, b):
        """Digest of the build of a house, the same for its copies."""
        kind = b.get('arch') if isinstance(b, House) else None
        dig = lambda v: hashlib.blake2b(json.dumps(v, separators=(',', ':')).encode(), digest_size=9).hexdigest()
        if kind is None:
            k = ('own', b['id'])
            if k not in self.sigs:
                self.sigs[k] = dig({q: b.get(q) for q in self._GEO})
            return self.sigs[k]
        if kind != 'block':
            if kind not in self.sigs:
                src = b.lib['arch'][kind]
                self.sigs[kind] = dig({q: src.get(q) for q in self._GEO})
            return self.sigs[kind]
        tpl = b.lib['templates']
        names = {f"core{b['type']}_{k}" for k in ('ground', 'mid', 'top')}
        rows = [[t for _, t in parts_of(b, f, e)] for f in range(b['floors']) for e in range(b['entrances'])]
        for n in names.union(*rows):
            if n not in self.sigs:
                self.sigs[n] = dig(tpl[n])
        return repr((b['type'], b['entrances'], b['floors'], sorted(self.sigs[n] for n in names), [[self.sigs[n] for n in r] for r in rows]))

    def _storey_key(self, b, f):
        """Copies of a house and equal storeys of a block have the same key."""
        if not isinstance(b, House) or b['arch'] != 'block':
            return self._sig(b), f
        self._sig(b)
        t = b['type']
        return repr((t, self.sigs[f'core{t}_ground'], self.sigs[f'core{t}_mid'], self.sigs[f'core{t}_top'], kind_of(b, f), f == 1, b['floors'] == 2,
                     [[self.sigs[n] for _, n in parts_of(b, f, e)] for e in range(b['entrances'])])), 'block'

    def _reach(self, b):
        r = sqrt(b['w'] ** 2 + b['d'] ** 2) / 2 + 4
        h = self.ph.shells.get(b['id'])
        return max(r, sqrt((abs(h.kit.box[0]) + h.kit.box[2]) ** 2 + (abs(h.kit.box[1]) + h.kit.box[3]) ** 2) + 1.5) if h else r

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
            return d if d['ground'] and 'tiles' in d else None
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
                self.packs, self.ways = d['packs'], d['ways']      # finished storeys are good for any world
        return None

    def _save(self, path):
        try:
            folder = os.path.dirname(path)
            os.makedirs(folder, exist_ok=True)
            tmp = f'{path}.{os.getpid()}.tmp'
            with open(tmp, 'wb') as f:
                marshal.dump({'ground': self.layers[0].dump(), 'nodes': self.nodes, 'edges': self.edges,
                              'borders': self.borders, 'marks': self.marks, 'squares': self.squares, 'defects': self.defects, 'tiles': self.tiles, 'packs': self.packs,
                              'ways': self.ways, 'houses': {b: self._give_house(b) for b in self.house_layers}}, f)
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
        self.links = {}
        self._build_outdoor(old)
        if old:
            self.packs, self.ways = old['packs'], old['ways']
        fresh = len(self.packs)
        for b in self.world.get('buildings') or ():
            h = old and old['good'].issuperset(self._tiles_of(b)) and old['houses'].get(b['id'])
            if h and self._take_house(b, h, old):
                self.defects += [t for t in old['defects'] if t.startswith((b['id'] + '/', b['id'] + ':'))]
            else:
                self._build_house(b)
        self.built = len(self.packs) - fresh        # storeys that had to be worked out
        used = {k for keys in self.kept_keys.values() for k in keys}
        self.packs = {k: v for k, v in self.packs.items() if k in used}
        self.ways = {k: v for k, v in self.ways.items() if k[0] in used and (len(k) < 2 or k[1] in used)}
        self._build_clusters(old)
        self._build_squares()
        for q in range(self.gx * ((self.layers[0].nz + K * G - 1) // (K * G))):
            for _ in self._far_edges(q):
                pass

    # ---------------------------------------------------------------- houses
    def _build_house(self, b):
        for _ in self._house_steps(b):
            pass

    def _house_steps(self, b):
        """Storeys and passages of a house: taken from an equal house or worked out in small slices."""
        b = bare(b)
        n = b['floors'] if isinstance(b, House) and b['arch'] == 'block' else len(b.get('levels') or ())
        keys = []
        todo = []
        for f in range(n):
            lv = self._level(b, f)
            key = self._storey_key(b, f)
            near = self._foreign(b, lv)
            for own in (False, True):
                if key not in self.packs:
                    la, defects = yield from self._level_steps(b, lv, f, near if own else ())
                    self.packs[key] = (*la.seal(b, f), defects)
                if own or not near or not self._touched(b, lv, key, near):
                    break
                key = ('own', repr(key), repr([q[1:3] for q in near]))     # something of the street reaches in: a storey of its own
            keys.append(key)
            todo.append(lv)
            yield
        index = self._put_layers(b, keys, todo)
        links = []
        for f, key in enumerate(keys):
            for k in ((key,), (key, keys[f + 1])) if f + 1 < n else ((key,),):
                if k not in self.ways:
                    self.ways[k] = self._ways_out(b, f, index) if len(k) == 1 else self._ways_up(b, f, index)
                    yield
                links += self._links_of(b, f, k, index)
            self.defects += [b['id'] + t for t in (*self.packs[key][2], *self.ways[(key,)][1],
                                                   *(self.ways[(key, keys[f + 1])][1] if f + 1 < n else ()))]
        self._add_links(b['id'], links)

    def _level(self, b, f):
        if isinstance(b, House) and b['arch'] == 'block':
            return things(b, 'levels', f)
        return b['levels'][f]

    def _put_layers(self, b, keys, levels):
        """Layers of a house -> their indices. levels: [(level, y)] or the levels themselves"""
        rot = b.get('rotY') or 0.0
        C, S = cos(rot), sin(rot)
        out = []
        for key, lv in zip(keys, levels):
            head, pack = self.packs[key][:2]
            no, y = lv if type(lv) is tuple else (lv['level'], lv['y'])
            la = Layer(b['id'], no, *head, IN_CS, b['x'], b['z'], C, S, y, pack)
            la.house, la.storey = b, len(out)
            i = self.free.pop() if self.free else len(self.layers)
            self.layers[i:i + 1] = [la]
            out.append(i)
        self.house_layers[b['id']] = out
        self.kept_keys[b['id']] = keys
        self._show(b['id'])
        return out

    free = ()
    by_level = None

    def _show(self, bid):
        for i in self.house_layers.get(bid, ()):
            la = self.layers[i]
            if bid in self.absent:
                self.by_level.pop((bid, la.level), None)
            else:
                self.by_level[(bid, la.level)] = i

    def _add_links(self, bid, links):
        mine = self.house_links[bid] = []
        for lk in links:
            k = self.link_no = self.link_no + 1
            self.links[k] = lk
            mine.append(k)
            for side in (0, 1):
                if lk.layer[side]:
                    self.layers[lk.layer[side]].ends.append((k, side))
                else:
                    self.out_links.setdefault(bid, []).append((k, side))

    link_no = 0

    def _drop_links(self, bid):
        for k in self.house_links.pop(bid, ()):
            del self.links[k]
        for i in self.house_layers.get(bid, ()):
            self.layers[i].ends = []
        self.out_links.pop(bid, None)

    def _give_house(self, bid):
        """What the cache file keeps of a house."""
        index = self.house_layers[bid]
        where = {i: f for f, i in enumerate(index)}
        where[0] = None
        return (self.kept_keys[bid], [(self.layers[i].level, self.layers[i].y) for i in index],
                [(*lk[:3], tuple(where[i] for i in lk[3]), *lk[4:]) for lk in (self.links[k].dump() for k in self.house_links[bid])])

    def _take_house(self, b, d, old=None):
        """An unchanged house from the cache file -> False when the ground in front of a door is different."""
        keys, levels, links = d
        links = [list(lk) for lk in links]
        if old:
            la = self.layers[0]
            for lk in links:
                if None in lk[3]:
                    i = self._moved(old, lk[4][lk[3].index(None)])
                    if not (la.cost[i] and self._big(la, i)):
                        return False
                    lk[4] = tuple(i if f is None else c for f, c in zip(lk[3], lk[4]))
        index = self._put_layers(b, keys, levels)
        for lk in links:
            lk[3] = tuple(0 if f is None else index[f] for f in lk[3])
        self._add_links(b['id'], [Link(*lk) for lk in links])
        return True

    def _moved(self, old, i):
        """Index of an old outdoor cell in the new grid."""
        la = self.layers[0]
        _, _, ox, oz, nx = old['ground']['head'][:5]
        return (i // nx + (oz - la.oz) * 2) * la.nx + i % nx + (ox - la.ox) * 2

    def _load_ground(self, d):
        la = Ground.load(d['ground'])
        self.layers, self.links, self.by_level = [la], {}, {}
        self.free = []
        self.nodes, self.edges, self.borders = d['nodes'], d['edges'], d['borders']
        self.kx = (la.nx + K - 1) // K
        self.inner = bytearray(la.nb)
        self._inner_masks((0, 0, la.nx - 1, la.nz - 1))
        self.defects = []
        self._build_squares(d['squares'])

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
        la = Ground(None, 0, ox, oz, nx, nz, OUT_CS)
        self.layers.append(la)
        self.by_level = {}
        self.free = []
        self._paint_roads(la)
        if old:
            self._take_tiles(la, old)
        else:
            self._raster_all(la, range(nz))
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

    def _take_tiles(self, la, old):
        """Unchanged tiles as they were before the narrow gaps were opened, the others from the world."""
        d, good = {**old['ground']}, old['good']
        nx, side = la.nx, TILE * 2
        _, _, ox, oz, onx, onz = d['head'][:6]
        for k in ('h', 'cost', 'wide', 'nb'):
            d[k] = zlib.decompress(d[k])
        old['cost'], old['nb'] = d['cost'], d['nb']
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
            polys = [lv[2] for lv in self.ph.buildings[k][5][:1] if lv[2]]
            polys.append([[-b['w'] / 2, -b['d'] / 2], [b['w'] / 2, -b['d'] / 2],
                          [b['w'] / 2, b['d'] / 2], [-b['w'] / 2, b['d'] / 2]])
            for poly in polys:
                pts = [(b['x'] + p[0] * C + p[1] * S, b['z'] - p[0] * S + p[1] * C) for p in poly]
                if min(p[0] for p in pts) > x1 or max(p[0] for p in pts) < x0 \
                        or min(p[1] for p in pts) > z1 or max(p[1] for p in pts) < z0:
                    continue
                for a, e in self._rows(la, pts):
                    inner.update(range(a, e))
        return inner

    def _raster_box(self, la, box, clean=True):
        for _ in self._raster_steps(la, box, clean):
            pass

    def _raster_all(self, la, rows):
        """The same as _raster_box and connect() for whole rows, much faster on open ground. rows: a range, even start."""
        ph = self.ph
        nx, r0, r1 = la.nx, rows.start, rows.stop
        width = nx // 2
        x0 = la.ox
        plain = []                   # for every metre row: 1 = open ground without anything special
        for cz in range(la.oz + r0 // 2, la.oz + (r1 + 1) // 2):
            row = bytearray(width)
            for sx in range(x0 >> 6, (x0 + width - 1 >> 6) + 1):
                t = ph.tiles.get(sx * 4096 + (cz >> 6))
                if t is not None:
                    line = t[cz & 63::64]
                    a = (sx << 6) - x0
                    lo, hi = max(0, a), min(width, a + 64)
                    row[lo:hi] = line[lo - a:hi - a]
            plain.append(row)
        odd = []                     # metre cells that need a closer look
        for k in ph.sup_cells:
            cz = (k + 2048) % 4096 - 2048
            cx = (k - cz) // 4096 - x0
            r = cz - la.oz - r0 // 2
            if 0 <= r < len(plain) and 0 <= cx < width:
                plain[r][cx] = 3
        inner = self._indoor_cells(la, (0, r0, nx - 1, r1 - 1))
        lists = {}
        for i in inner:
            lists.setdefault(i // nx, []).append(i % nx)
        base = la.base
        for r, row in enumerate(plain):
            mask = bytearray(nx)
            mask[0::2] = mask[1::2] = row.translate(_ONLY_1)
            for z in (r0 + 2 * r, r0 + 2 * r + 1):
                m = mask
                if z in lists:
                    m = bytearray(mask)
                    for x in lists[z]:
                        m[x] = 0
                a = z * nx
                la.cost[a:a + nx] = (int.from_bytes(m, 'little') & int.from_bytes(base[a:a + nx], 'little')).to_bytes(nx, 'little')
                la.wide[a:a + nx] = m.translate(_ONE)
            odd += [(x + x0, r + r0 // 2 + la.oz) for x, v in enumerate(row) if v > 1]
        steep = self._raster_relief(la, r0, r1) if ph.relief else []
        rough = self._raster_odd(la, odd, inner) + steep
        self._raster_colliders(la, (0, r0, nx - 1, r1 - 1), ph.cells.values() if len(rows) == la.nz else [
            c for k, c in ph.cells.items() if r0 // 2 <= (k + 2048) % 4096 - 2048 - la.oz <= r1 // 2])
        la.connect_rows(r0, r1 - 1, rough)
        steps = la.steps = {}
        for i in rough:
            for o in (0, *la.off):
                steps.setdefault((i + o) // nx, set()).add((i + o) % nx)
        la.steps = {r: sorted(v) for r, v in steps.items()}

    def _raster_relief(self, la, r0, r1):
        """Heights of the land. -> cells of slopes so steep that the way up may be a ledge"""
        steep = []
        x0, z0, step, rx, rz, hs = self.ph.relief
        nx = la.nx
        u = [min(max((la.ox + (i + 0.5) * OUT_CS - x0) / step, 0.0), rx - 1.0) for i in range(nx)]
        col = [min(int(v), rx - 2) for v in u]
        frac = [v - c for v, c in zip(u, col)]
        starts = [i for i in range(nx) if i == 0 or col[i] != col[i - 1]] + [nx]
        for r in range(r0, r1):
            v = min(max((la.oz + (r + 0.5) * OUT_CS - z0) / step, 0.0), rz - 1.0)
            j = min(int(v), rz - 2)
            v -= j
            a, b = hs[j * rx:(j + 1) * rx], hs[(j + 1) * rx:(j + 2) * rx]
            line = array('f', bytes(4 * nx))
            flat = None              # (from, height): patches of the same height are written together
            for p, q in zip(starts, starts[1:]):
                c = col[p]
                h = a[c]
                if h == a[c + 1] == b[c] == b[c + 1]:
                    if flat and flat[1] == h:
                        continue
                    if flat and flat[1]:
                        line[flat[0]:p] = array('f', [flat[1] * 0.01]) * (p - flat[0])
                    flat = (p, h)
                    continue
                if flat and flat[1]:
                    line[flat[0]:p] = array('f', [flat[1] * 0.01]) * (p - flat[0])
                flat = None
                if abs(a[c + 1] - h) + abs(b[c] - h) + abs(b[c + 1] - h) > 80 * step * STEP_NAV:
                    steep += range(r * nx + p, r * nx + q)
                h0, h1 = h * (1 - v) + b[c] * v, a[c + 1] * (1 - v) + b[c + 1] * v
                for i in range(p, q):
                    line[i] = (h0 + (h1 - h0) * frac[i]) * 0.01
            if flat and flat[1]:
                line[flat[0]:nx] = array('f', [flat[1] * 0.01]) * (nx - flat[0])
            la.h[r * nx:(r + 1) * nx] = line
        return steep

    def _raster_odd(self, la, cells, inner):
        """Metre cells with borders, houses, supports. -> grid cells that may have a ledge"""
        ph = self.ph
        nx = la.nx
        rough = []
        for n, _ in enumerate(self._odd_steps(la, cells, inner, rough)):
            pass
        return rough

    def _raster_steps(self, la, box, clean=True):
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
        yield
        inner = self._indoor_cells(la, box)
        yield
        ox, oz, tiles, sup = la.ox, la.oz, ph.tiles, ph.sup_cells
        cells = []
        for cz in range(oz + z0 // 2, oz + z1 // 2 + 1):
            for cx in range(ox + x0 // 2, ox + x1 // 2 + 1):
                t = tiles.get((cx >> 6) * 4096 + (cz >> 6))
                if t is not None and t[(cx & 63) << 6 | cz & 63] or cx * 4096 + cz in sup:
                    cells.append((cx, cz))
        yield
        yield from self._odd_steps(la, cells, inner, [])
        near = {}
        for cx in range(ox + x0 // 2, ox + x1 // 2 + 1):
            for cz in range(oz + z0 // 2, oz + z1 // 2 + 1):
                c = ph.cells.get(cx * 4096 + cz)
                if c:
                    near[cx, cz] = c
        yield
        yield from self._collider_steps(la, box, near.values())

    def _odd_steps(self, la, cells, inner, rough):
        """Looks at every quarter of the metre cells on its own."""
        ph = self.ph
        land, sup = ph.land, ph.sup_cells
        ground, terrain, relief = ph.ground, ph.terrain, ph.relief
        nx, h, cost, wide, base = la.nx, la.h, la.cost, la.wide, la.base
        ph.quiet = True
        for n, (cx, cz) in enumerate(cells):
            if n % 48 == 47:
                ph.quiet = False
                yield
                ph.quiet = True
            key = cx * 4096 + cz
            t = land.get(key)
            s = sup.get(key)
            first = (cz - la.oz) * 2 * nx + (cx - la.ox) * 2
            for k in range(4):
                i = first + (k & 1) + (k >> 1) * nx
                if i in inner:
                    continue
                if s:
                    rough.append(i)
                elif t is None and not relief:
                    cost[i] = base[i]
                    wide[i] = 1
                    continue
                x = cx + 0.25 + 0.5 * (k & 1)
                z = cz + 0.25 + 0.5 * (k >> 1)
                y = terrain(x, z)
                if s:
                    y = ground(x, z, 2.6 + (ph.height(x, z) if relief else 0.0) if y is None else y + 0.8)
                if y is None:
                    continue
                if s or t and t[0]:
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
                wide[i] = cost[i] > 0 and (y == 0.0 or not s and not (t and t[0]))      # steps need the exact check
        ph.quiet = False

    def _raster_colliders(self, la, box, lists):
        for _ in self._collider_steps(la, box, lists):
            pass

    def _collider_steps(self, la, box, lists):
        """Clearances. lists: colliders of the hash cells of the box; they stand in every cell that they can be felt from"""
        near = {id(q): q for c in lists for q in c}
        h, cost, wide, tight = la.h, la.cost, la.wide, la.tight
        nx, cs, ox, oz = la.nx, la.cs, la.ox, la.oz
        bx0, bz0, bx1, bz1 = box
        narrow = set()
        for k, q in enumerate(near.values()):
            if k % 24 == 0:
                yield
            qx, qz, hw, hd, c, s, y0, y1 = q[:8]
            if hw < 0:
                ex = ez = hd + WIDE
            else:
                ex = abs(hw * c) + abs(hd * s) + WIDE
                ez = abs(hw * s) + abs(hd * c) + WIDE
            x0 = max(bx0, ceil((qx - ex - ox) / cs - 0.5))
            x1 = min(bx1, floor((qx + ex - ox) / cs - 0.5))
            for iz in range(max(bz0, ceil((qz - ez - oz) / cs - 0.5)), min(bz1, floor((qz + ez - oz) / cs - 0.5)) + 1):
                dz = oz + (iz + 0.5) * cs - qz
                row = iz * nx
                if not any(cost[row + x0:row + x1 + 1]):
                    continue
                for i in range(row + x0, row + x1 + 1):
                    if not cost[i]:
                        continue
                    y = h[i]
                    if y1 <= y + LIFT or y0 >= y + BODY_H:
                        continue
                    dx = ox + (i - row + 0.5) * cs - qx
                    if hw < 0:
                        d = sqrt(dx * dx + dz * dz) - hd
                    else:
                        ax = abs(dx * c - dz * s) - hw
                        az = abs(dx * s + dz * c) - hd
                        d = (az if az > ax else ax) if ax <= 0 else ax if az <= 0 else sqrt(ax * ax + az * az)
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
        yield
        # open leaves of the outer doors swing over the pavement: nobody walks through them when there is room around
        for bid, house in self.ph.shells.items():
            if bid in self.ph.absent:
                continue
            for o in house.doors.get(None) or ():
                for q in o.leaves:
                    r = q[8] + WIDE
                    x0, x1 = max(bx0, ceil((q[0] - r - ox) / cs - 0.5)), min(bx1, floor((q[0] + r - ox) / cs - 0.5))
                    z0, z1 = max(bz0, ceil((q[1] - r - oz) / cs - 0.5)), min(bz1, floor((q[1] + r - oz) / cs - 0.5))
                    for iz in range(z0, z1 + 1):
                        for ix in range(x0, x1 + 1):
                            i = iz * nx + ix
                            if cost[i] and q[7] > h[i] + LIFT and q[6] < h[i] + BODY_H:
                                d = _dist(q, ox + (ix + 0.5) * cs, oz + (iz + 0.5) * cs)
                                if d < WIDE:
                                    wide[i] = 0
                                    if d < LEAF_R:                  # a diagonal step between two free cells may cut through the thin leaf
                                        cost[i] = max(cost[i], 200 if d < BODY_R else 120)

    def _open_gaps(self, la):
        steps = self._gap_steps(la)
        while True:
            try:
                next(steps)
            except StopIteration as e:
                return e.value

    def _gap_steps(self, la, near=None):
        """Passages narrower than the grid can see: blocked cells with a free spot off the centre. The spots may lie
        on different sides of a fence, so every step to and from them is walked.
        near: look only at the pockets that these cells belong to."""
        cost, h, shift = la.cost, la.h, la.shift
        fresh = []
        off = la.off
        comp = la._comp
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
            n = 0
            while stack:
                i = stack.pop()
                n += 1
                if n % 400 == 0:
                    yield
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
            for n, i in enumerate(front):
                if n % 30 == 29:
                    yield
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

    @staticmethod
    def _rows(la, poly):
        """Cells with the centre inside of a polygon as [start, end) pieces of rows."""
        nx, cs = la.nx, la.cs
        cross = {}
        bx, bz = poly[-1][0], poly[-1][1]
        for p in poly:
            ax, az = p[0], p[1]
            lo, hi = (az, bz) if az < bz else (bz, az)
            for iz in range(max(0, floor((lo - la.oz) / cs - 0.5)), min(la.nz - 1, floor((hi - la.oz) / cs + 0.5)) + 1):
                z = la.oz + (iz + 0.5) * cs
                if (az > z) != (bz > z):
                    cross.setdefault(iz, []).append((bx - ax) * (z - az) / (bz - az) + ax)
            bx, bz = ax, az
        for iz, xs in cross.items():
            xs.sort()
            for k in range(0, len(xs) - 1, 2):
                a = max(0, ceil((xs[k] - la.ox) / cs - 0.5))
                b = min(nx, ceil((xs[k + 1] - la.ox) / cs - 0.5))
                if b > a:
                    yield iz * nx + a, iz * nx + b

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
        n = la.nx * la.nz
        walk, lanes, asphalt = bytearray(n), bytearray(n), bytearray(n)

        def strip(points, half, closed):
            """Cells closer than half to the polyline as pieces of rows"""
            pts = [p[:2] for p in points]
            if closed and pts[0] != pts[-1]:
                pts.append(pts[0])
            h2 = half * half
            for (ax, az), (bx, bz) in zip(pts, pts[1:]):
                ux, uz = bx - ax, bz - az
                ln = sqrt(ux * ux + uz * uz)
                if ln < 1e-5:
                    continue
                ux /= ln
                uz /= ln
                for iz in range(max(0, floor((min(az, bz) - half - la.oz) / la.cs)),
                                min(la.nz - 1, floor((max(az, bz) + half - la.oz) / la.cs)) + 1):
                    z = la.oz + (iz + 0.5) * la.cs
                    lo, hi = INF, -INF
                    for cx, cz in ((ax, az), (bx, bz)):
                        d = h2 - (z - cz) * (z - cz)
                        if d >= 0:
                            d = sqrt(d)
                            lo, hi = min(lo, cx - d), max(hi, cx + d)
                    # between the ends: 0 <= x * ux + c <= ln, |x * uz - e| <= half (x from the first point)
                    c, e = (z - az) * uz, (z - az) * ux
                    a, b = -INF, INF
                    for k, p, q in ((ux, -c, ln - c), (uz, e - half, e + half)):
                        if abs(k) < 1e-9:
                            if p > 0 or q < 0:
                                b = -INF
                            continue
                        p, q = (p / k, q / k) if k > 0 else (q / k, p / k)
                        a, b = max(a, p), min(b, q)
                    if a <= b:
                        lo, hi = min(lo, ax + a), max(hi, ax + b)
                    if lo <= hi:
                        i0 = max(0, ceil((lo - la.ox) / la.cs - 0.5))
                        i1 = min(la.nx, floor((hi - la.ox) / la.cs - 0.5) + 1)
                        if i1 > i0:
                            yield iz * la.nx + i0, iz * la.nx + i1

        for r in self.world.get('roads') or ():
            half = r['width'] / 2
            closed = bool(r.get('closed'))
            if r.get('surface') == 'asphalt':
                side = r.get('sidewalk') or 0
                own = list(strip(r['points'], half, closed))
                keep = [(a, b, lanes[a:b]) for a, b in own] if side else ()
                for a, b in strip(r['points'], half + side, closed) if side else ():
                    lanes[a:b] = b'\2' * (b - a)
                for a, b, was in keep:       # the pavement does not cover its own road
                    lanes[a:b] = was
                for a, b in own:
                    asphalt[a:b] = b'\4' * (b - a)
            else:
                for a, b in strip(r['points'], half, closed):
                    walk[a:b] = b'\1' * (b - a)
        for p in self.world.get('plazas') or ():
            if p.get('shape') == 'circle':
                rows = strip([(p['x'] - 1e-3, p['z']), (p['x'] + 1e-3, p['z'])], p['r'], False)
            else:
                rows = self._rows(la, p['poly']) if p.get('poly') else ()
            for a, b in rows:
                walk[a:b] = b'\1' * (b - a)
        both = int.from_bytes(walk, 'little') | int.from_bytes(lanes, 'little') | int.from_bytes(asphalt, 'little')
        # a path or a pavement that goes on over the road is where people cross it
        table = bytes([C_LAWN, C_PATH, C_PATH, C_PATH, C_ROAD, 13, C_JUNCTION, 13]) + bytes(248)
        cost = la.base = bytearray(both.to_bytes(n, 'little').translate(table))
        good = [(s, s['hw'], s['hd']) for s in self.world.get('supports') or ()]
        good += [(c, c['width'] / 2, c['length'] / 2) for c in self.world.get('crossings') or ()]   # length is across the road
        for s, hw, hd in good:
            q = (s['x'], s['z'], hw, hd, cos(s.get('rotY') or 0.0), sin(s.get('rotY') or 0.0))
            for i, x, z in self._collider_cells(la, q, 0.0):
                if _dist(q, x, z) <= 0:
                    cost[i] = C_PATH

    # ---------------------------------------------------------------- one storey
    def _foreign(self, b, lv):
        """Outdoor things near the house that reach the height of a storey, in its frame: [(id, q, spots)]"""
        rot = b.get('rotY') or 0.0
        C, S = cos(rot), sin(rot)
        reach = self._reach(b)
        y = lv['y']
        out = []
        seen = {id(q): q for i in range(floor((b['x'] - reach) / 16), floor((b['x'] + reach) / 16) + 1)
                for j in range(floor((b['z'] - reach) / 16), floor((b['z'] + reach) / 16) + 1)
                for q in self.wcols.get((i, j), ())}
        for q in seen.values():
            if q['y1'] <= y - 0.45 + LIFT or q['y0'] >= y + BODY_H + 0.42:
                continue
            dx, dz = q['x'] - b['x'], q['z'] - b['z']
            r = reach + (q['r'] if q.get('t') == 'c' else q['hw'] + q['hd'])
            if dx * dx + dz * dz < r * r:
                x, z, a = dx * C - dz * S, dx * S + dz * C, (q.get('rotY') or 0.0) - rot
                if q.get('t') == 'c':
                    c = (x, z, -1.0, q['r'], 1.0, 0.0, q['y0'], q['y1'])
                else:
                    c = (x, z, q['hw'], q['hd'], cos(a), sin(a), q['y0'], q['y1'])
                out.append((q.get('id'), *[tuple(round(v, 4) for v in c)], y))
        return out

    def _touched(self, b, lv, key, near):
        """Do outdoor things take room on this storey?"""
        head, pack = self.packs[key][:2]
        la = Layer(None, 0, *head, IN_CS, y=lv['y'], pack=pack)
        for _, q, _ in near:
            for i, x, z in self._collider_cells(la, q, COMFORT):
                if la.cost[i] and q[7] > la.h[i] + LIFT and q[6] < la.h[i] + BODY_H and _dist(q, x, z) < COMFORT:
                    return True
        return False

    def _level_steps(self, b, lv, f=0, foreign=()):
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
        defects = []
        if f:                   # balconies and terraces hang outside of the outline
            for s in things(b, 'supports', f):
                if s.get('kind', 'flat') == 'flat' and abs(s['y'] - y) < 0.3:
                    c, sn = cos(s.get('rotY') or 0.0), sin(s.get('rotY') or 0.0)
                    ex = abs(s['hw'] * c) + abs(s['hd'] * sn)
                    ez = abs(s['hw'] * sn) + abs(s['hd'] * c)
                    xs += (s['x'] - ex, s['x'] + ex)
                    zs += (s['z'] - ez, s['z'] + ez)
        ox, oz = min(xs), min(zs)
        nx, nz = ceil((max(xs) - ox) / IN_CS), ceil((max(zs) - oz) / IN_CS)
        la = Layer(b['id'], lv['level'], ox, oz, nx, nz, IN_CS, b['x'], b['z'], C, S, y)
        parts = [(p, cos(p.get('rotY') or 0.0), sin(p.get('rotY') or 0.0))
                 for st in things(b, 'stairs', f) for p in st['parts']]
        cost, h = la.cost, la.h
        for iz in range(nz):
            if iz % 3 == 0:
                yield
            lz = oz + (iz + 0.5) * IN_CS
            for ix in range(nx):
                lx = ox + (ix + 0.5) * IN_CS
                if not f and not point_in_poly(lx, lz, poly):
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
        cols = []
        for q in things(b, 'colliders', f):
            if q['y1'] <= y - 0.45 + LIFT or q['y0'] >= y + BODY_H + 0.42:
                continue
            if q.get('t') == 'c':
                q = (q['x'], q['z'], -1.0, q['r'], 1.0, 0.0, q['y0'], q['y1'])
            else:
                a = q.get('rotY') or 0.0
                q = (q['x'], q['z'], q['hw'], q['hd'], cos(a), sin(a), q['y0'], q['y1'])
            cols.append((None, q))
        yield
        cols += [(qid or '?', q) for qid, q, _ in foreign]
        for k, (qid, q) in enumerate(cols):
            if k % 12 == 0:
                yield
            inside = False
            for i, x, z in self._collider_cells(la, q, COMFORT):
                if cost[i] and q[7] > h[i] + LIFT and q[6] < h[i] + BODY_H:
                    d = _dist(q, x, z)
                    if d < near.get(i, COMFORT):
                        near[i] = d
                        inside = inside or (qid is not None and d < 0.1)
            if inside and not f:
                defects.append(f': outdoor collider {qid} is inside of the house')
        for n, (i, d) in enumerate(near.items()):
            if n % 60 == 0:
                yield
            if d >= BODY_R:
                cost[i] = 14
                continue
            cost[i] = 0
            if d > BODY_R - 0.11:
                self._beside_cell(la, i)
        self._door_cells(la, [d['id'] for d in things(b, 'doors', f)])
        yield
        la.connect()
        yield
        self._trim(la, la.shift)
        la.label()
        return la, defects

    def _beside_cell(self, la, i):
        """Is there room right beside the centre of a cell?"""
        x, z = la.point(i)
        lx, lz = la.ox + (i % la.nx + 0.5) * IN_CS, la.oz + (i // la.nx + 0.5) * IN_CS
        for a, c in _OFFS:
            if self._free(x + a * la.C + c * la.S, z - a * la.S + c * la.C, la.h[i]):
                la.shift[i] = (lx + a, lz + c)
                la.cost[i] = 18
                break

    def _door_cells(self, la, ids, only=None):
        """Cells in the doors of a storey, and those where the open leaves hang."""
        cost = la.cost
        for name in ids:
            o = self.ph.doors[name]
            if o.level != la.level:
                continue
            for _, i in la.around(o.x, o.z, o.w * 1.15 + 0.4):
                if not cost[i] or only is not None and i not in only:
                    continue
                x, z = la.point(i)
                dx, dz = x - o.x, z - o.z
                if abs(dx * o.c - dz * o.s) < o.w / 2 and abs(dx * o.s + dz * o.c) < 0.26:
                    la.door_at[i] = o.id
                else:                      # the open leaf hangs here: go round its end if there is any room
                    leaf = min(_dist(q, x, z) for q in o.leaves)
                    if leaf < BODY_R:
                        cost[i] = 250 if leaf < 0.13 else max(cost[i], 40)

    def _trim(self, la, cells):
        """Both ends moved off the centre: makes sure that the step is still possible."""
        h = la.h
        for i in cells:
            x, z = la.point(i)
            for k in range(4):
                if la.nb[i] >> k & 1:
                    j = i + la.off[k]
                    px, pz = la.point(j)
                    if self._line_ok(x, h[i], z, px, pz, False, BODY_R - 0.01) is None:
                        la.nb[i] &= 255 ^ (1 << k)
                        la.nb[j] &= 255 ^ (1 << (k + 2 & 3))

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

    def _ways_out(self, b, f, index):
        """Doors and open arches between a storey and the street -> ([(door | opening, side of the street, extra,
        cell inside, point inside, component)], defects), in the frame of the house."""
        ph = self.ph
        bid = b['id']
        li = index[f]
        la = self.layers[li]
        out, defects = [], []
        n = len(bid)
        todo = []
        for d in things(b, 'doors', f):
            o = ph.doors[d['id']]
            if o.level == la.level:
                todo.append((o, True))
            elif not f and all(self.layers[i].level != o.level for i in index):
                defects.append(f'{o.id[n:]}: no level {o.level}')
        lv = self._level(b, f)
        for w in (lv.get('walls') or ()) if not f else ():
            for op in w.get('openings') or ():
                if not w.get('ext') or op.get('door') or op['kind'] == 'window':
                    continue
                ln = sqrt((w['bx'] - w['ax']) ** 2 + (w['bz'] - w['az']) ** 2)
                ux, uz = (w['bx'] - w['ax']) / ln, (w['bz'] - w['az']) / ln
                x, z, a = ph.to_world(bid, w['ax'] + ux * op['t'], w['az'] + uz * op['t'], atan2(-uz, ux))
                todo.append((_Opening(f"{bid}:{op.get('id')}", x, lv['y'], z, cos(a), sin(a)), False))
        number = {d: k for k, d in enumerate(Layer.doors_on(b, f))}
        for o, door in todo:
            where = []
            for sign in (-1, 1):
                x, z = o.x + o.s * 0.5 * sign, o.z + o.c * 0.5 * sign
                i = la.cell(x, z)
                where.append((i >= 0 or not door) and (f > 0 or self._inside(b, la.level, x, z)))
            if where[0] and where[1]:
                for sign in (-1, 1) if door else ():
                    if not self._side(o, sign, li):
                        defects.append(f'{o.id[n:]}: side {sign:+d} is blocked')
                continue
            if where[0] == where[1]:
                if door:
                    defects.append(f'{o.id[n:]}: both sides are outdoors')
                continue
            sign = -1 if where[1] else 1         # the side of the street
            side = self._side(o, -sign, li)
            if not side:
                defects.append(f'{o.id[n:]}: inner side is blocked')
                continue
            x, y, z = self._home(b, *side[0], la.y)
            rot = o.rot - (b.get('rotY') or 0.0) if door else atan2(o.s, o.c) - (b.get('rotY') or 0.0)
            ox, oy, oz = self._home(b, o.x, o.y, o.z, la.y)
            out.append((number[o.id] if door else o.id[n:], door, sign, 6.0 if door and o.kind == 'back' else 0.0, side[1], (x, y, z), la.comp[side[1]],
                        (ox, oy, oz, rot)))
        return out, defects

    @staticmethod
    def _home(b, x, y, z, floor_y):
        """World point -> frame of the house, height above the floor."""
        C, S = cos(b.get('rotY') or 0.0), sin(b.get('rotY') or 0.0)
        dx, dz = x - b['x'], z - b['z']
        return dx * C - dz * S, y - floor_y, dx * S + dz * C

    @staticmethod
    def _away(b, p, floor_y):
        C, S = cos(b.get('rotY') or 0.0), sin(b.get('rotY') or 0.0)
        return b['x'] + p[0] * C + p[2] * S, p[1] + floor_y, b['z'] - p[0] * S + p[2] * C

    def _links_of(self, b, f, key, index):
        """Passages of this very house out of the common ones."""
        bid, rot = b['id'], b.get('rotY') or 0.0
        out = []
        y = self.layers[index[f]].y
        if len(key) == 2:
            return [Link('stairs', bid, None, (index[f], index[f + 1]), cells, [self._away(b, p, y) for p in pts], 1.5, comps)
                    for cells, pts, comps in self.ways[key][0]]
        ways = self.ways[key][0]
        ids = Layer.doors_on(b, f) if any(w[1] for w in ways) else ()
        for name, door, sign, extra, cell, p, comp, (ox, oy, oz, a) in ways:
            name = ids[name] if door else bid + name
            x, oy, z = self._away(b, (ox, oy, oz), y)
            o = _Opening(name, x, oy, z, cos(a + rot), sin(a + rot))
            side = self._side(o, sign, 0)
            if not side:
                self.defects.append(f'{name}: outer side is blocked')
                continue
            out.append(Link('door', bid, name if door else None, (0, index[f]), (side[1], cell),
                            [side[0], self._away(b, p, y)], extra, (None, comp)))
        return out

    def _ways_up(self, b, f, index):
        """Stairs from a storey to the next one -> ([(cells, points, components)], defects)."""
        out, defects = [], []
        n = len(b['id'])
        lo, hi = self.layers[index[f]], self.layers[index[f + 1]]
        for st in things(b, 'stairs', f):
            if st['from'] == lo.level and st['to'] == hi.level:
                r = self._stairs(b, st, index[f], index[f + 1])
                if type(r) is str:
                    defects.append(f"{st['id'][n:]}: {r}")
                else:
                    cells, pts = r
                    out.append((cells, [self._home(b, *p, lo.y) for p in pts], (lo.comp[cells[0]], hi.comp[cells[1]])))
            elif st['from'] == lo.level and st['to'] not in [self.layers[i].level for i in index]:
                defects.append(f"{st['id'][n:]}: joins unknown levels")
        return out, defects

    def _inside(self, b, level, x, z):
        dx, dz = x - b['x'], z - b['z']
        C, S = cos(b.get('rotY') or 0.0), sin(b.get('rotY') or 0.0)
        lx, lz = dx * C - dz * S, dx * S + dz * C
        for lv in b['levels']:
            if lv['level'] == level:
                if lv.get('outline'):
                    return point_in_poly(lx, lz, lv['outline'])
        return abs(lx) < b['w'] / 2 and abs(lz) < b['d'] / 2

    def _stairs(self, b, st, l0, l1):
        """-> ((cell below, cell above), points) or what is wrong"""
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
            return 'has no flights'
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
                return (best[1], top[1]), pts
        found = self._explore_stairs(l0, l1, [world(p) for p in way])
        return found or f"cannot be walked ({'bottom' if not best else 'top' if not top else 'flights'})"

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
                b = self._border(c, axis)
                if b:
                    self.borders[(c, axis)] = b
        self.nodes = {}          # cluster -> portal cells
        self.marks = {}          # cluster -> digest of its cells
        self.alike = {m: old['edges'][c] for c, m in old['marks'].items()} if old else {}
        self.edges = {}          # cluster -> packed {portal: [(portal, price, moves)]}
        for c in range(kx * kz):
            cells, cross = self._portals_of(c)
            if cells:
                self.nodes[c] = cells
                self.edges[c] = self._pack_edges(c, cells)
        self.alike = None

    alike = None

    def _pack_edges(self, c, cells):
        """Prices and moves between the portals of a cluster, in its own cell numbers."""
        la = self.layers[0]
        nx = la.nx
        first = c // self.kx * K * nx + c % self.kx * K
        local = [(i - first) // nx * K + (i - first) % nx for i in cells]
        key = None
        if self.alike is not None:       # the whole town is being built: many clusters are equal
            key = hashlib.blake2b(bytes(local) + b''.join(
                la.cost[first + k * nx:first + k * nx + K] + self.inner[first + k * nx:first + k * nx + K] for k in range(K)), digest_size=9).digest()
            self.marks[c] = key
            if key in self.alike:
                return self.alike[key]
        number = dict(zip(cells, local))
        out = marshal.dumps({number[a]: [(number[b], w, m) for b, w, m in e] for a, e in self._cluster_edges(cells, {}).items()})
        if key is not None:
            self.alike[key] = out
        return out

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
            a = slice(row + x0 // K * K + K - 1, row + x1 + 1, K)
            m[a] = m[a].translate(_NO_EAST)
            a = slice(row + (x0 + K - 1) // K * K, row + x1 + 1, K)
            m[a] = m[a].translate(_NO_WEST)
            a = slice(row + x0, row + x1 + 1)
            if iz % K == K - 1:
                m[a] = m[a].translate(_NO_SOUTH)
            elif iz % K == 0:
                m[a] = m[a].translate(_NO_NORTH)

    def _cluster_edges(self, cells, cross, blocked=None):
        """node -> [(node, price, moves as bytes | None for a step into the next cluster)]"""
        la = self.layers[0]
        cost, off = la.cost, la.off
        comp = la._comp
        out = {}
        for a in cells:
            shut = blocked and a in blocked
            out[a] = [] if shut else [(b, la.cs * (HALF[cost[a]] + HALF[cost[b]]), None) for b in cross.get(a, ())]
        for k, a in enumerate(cells):
            rest = {b for b in cells[k + 1:] if comp[b] == comp[a] and not (blocked and b in blocked)}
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
        inner, moves, cost, half = self.inner, la.moves, la.cost, HALF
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
            c = half[cost[i]]
            for o, ln, k in moves[inner[i]]:
                j = i + o
                n = g + ln * (c + half[cost[j]])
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
            self.edges[c] = self._pack_edges(c, cells)
            self.hot.pop(c, None)
            self.worked = True

    def _inner_edges(self, c):
        """Edges of a cluster, unpacked."""
        self._fresh(c)
        d = self.hot.get(c)
        if d is None:
            la = self.layers[0]
            nx, cost = la.nx, la.cost
            first = c // self.kx * K * nx + c % self.kx * K
            cells, cross = self._portals_of(c)
            at = lambda i: first + i // K * nx + i % K
            d = self.hot[c] = {at(a): [(at(b), w, m) for b, w, m in e] for a, e in marshal.loads(self.edges[c]).items()}
            for a, over in cross.items():
                d[a] = [(b, OUT_CS * (HALF[cost[a]] + HALF[cost[b]]), None) for b in over] + d[a]
            if len(self.hot) > 3000:
                self.hot.popitem(last=False)
        return d

    worked = False

    # ---------------------------------------------------------------- flats furnished by their owners
    def refit(self, block_id, number):
        """The `over` record of a flat of a block is new, changed or gone (see arch.py). Bodies feel it at once. The grid of
        the storey is brought up to date when a path needs it or tick() has nothing else to do: in both cases only the
        cells near the changed things. -> False: there is no such flat"""
        if not self.ph.refit(block_id, number):
            return False
        index = self.house_layers.get(block_id)
        if not index:
            return True                      # still to be built: its storeys will be refitted then
        b = self.ph.shells[block_id].b
        f = place_of(b, number)[1]
        li = index[f]
        la = self.layers[li]
        la.close()
        steps = self._fit_steps(b, f, li, la)
        la.fit = lambda: deque(steps, 0)
        self.fits[li] = la, steps
        self.version += 1
        self.cache.clear()
        for job in self.jobs:
            if not job.done:
                job.gen = self._solve(job)
        return True

    def _refit_all(self, b):
        if b.get('over') and b.get('arch') == 'block':
            for number in list(b['over']):
                self.refit(b['id'], number)

    def _fit_steps(self, b, f, li, la):
        """The grid of a storey as it was built, with the changes of all its flats."""
        bid = b['id']
        base = self.packs[self.kept_keys[bid][f]][1]
        over = b.get('over') or {}
        flats = [(n, e, t, over[str(n)]) for e in range(b['entrances']) for n, t in parts_of(b, f, e) if str(n) in over]
        y = la.y
        w = Layer(bid, la.level, la.ox, la.oz, la.nx, la.nz, la.cs, la.X, la.Z, la.C, la.S, y, base)
        w.house, w.storey = la.house, f
        w.open()
        w.opened.pop()
        old = w.comp
        tpl = b.lib['templates']
        cost, h = w.cost, w.h = bytearray(w.cost), w.h
        w.nb = bytearray(w.nb)
        yield

        def shape(q):
            if q['y1'] <= y - 0.45 + LIFT or q['y0'] >= y + BODY_H + 0.42:
                return None
            if q.get('t') == 'c':
                return q['x'], q['z'], -1.0, q['r'], 1.0, 0.0, q['y0'], q['y1']
            a = q.get('rotY') or 0.0
            return q['x'], q['z'], q['hw'], q['hd'], cos(a), sin(a), q['y0'], q['y1']

        new = set()                          # cells near things that came or went
        for n, e, t, o in flats:
            dx = middle_of(b, e)
            rooms = [(r[0] + dx, r[1], r[2] + dx, r[3]) for q in tpl[t]['rooms'] for r in q['rects']]
            gone = set(o.get('gone') or ())
            was = [q for q in block_list(bare(b), 'colliders', tpl, (f,), e) if q['id'].split('#')[0] in gone] if gone else []
            for q in map(shape, (*was, *(o.get('colliders') or ()))):
                for i, x, z in self._collider_cells(w, q, COMFORT) if q else ():
                    if cost[i] or any(x0 <= x <= x1 and z0 <= z <= z1 for x0, z0, x1, z1 in rooms):
                        new.add(i)
            yield
        if new:
            nx = w.nx
            box = min(i % nx for i in new), min(new) // nx, max(i % nx for i in new), max(new) // nx
            near = {}
            for e in sorted({k for _, e, _, _ in flats for k in (e - 1, e, e + 1) if 0 <= k < b['entrances']}):
                cols = [shape(q) for q in block_list(b, 'colliders', tpl, (f - 1, f) if f else (f,), e)]
                if e == flats[0][1]:
                    cols += [q for _, q, _ in self._foreign(b, {'y': y})]
                yield
                for k, q in enumerate(cols):
                    if k % 12 == 11:
                        yield
                    for i, x, z in self._collider_cells(w, q, COMFORT, box) if q else ():
                        if i in new and q[7] > h[i] + LIFT and q[6] < h[i] + BODY_H:
                            d = _dist(q, x, z)
                            if d < near.get(i, COMFORT):
                                near[i] = d
            for _ in self.ph.wake_near(bid, f, [e for _, e, _, _ in flats]):
                yield
            for n, i in enumerate(new):
                w.shift.pop(i, None)
                w.door_at.pop(i, None)
                d = near.get(i)
                cost[i] = 10 if d is None else 14 if d >= BODY_R else 0
                if d is not None and BODY_R - 0.11 < d < BODY_R:
                    self._beside_cell(w, i)
                if n % 16 == 15:
                    yield
            self._door_cells(w, [d['id'] for _, e, _, _ in flats for d in block_list(b, 'doors', tpl, (f,), e)], new)
            yield
            x0, z0, x1, z1 = box = max(0, box[0] - 1), max(0, box[1] - 1), min(nx - 1, box[2] + 1), min(w.nz - 1, box[3] + 1)
            for z in range(z0, z1 + 1, 8):
                w.connect((x0, z, x1, min(z + 7, z1)))
                yield
            tight = [i for i in w.shift if x0 - 1 <= i % nx <= x1 + 1 and z0 - 1 <= i // nx <= z1 + 1]
            for k in range(0, len(tight), 8):
                self._trim(w, tight[k:k + 8])
                yield
            w.label()
            yield
            # the landing keeps its number, so the passages stay right
            number = {}
            ends = [(self.links[k], side) for k, side in la.ends]
            for lk, side in ends:
                i = lk.cell[side]
                if w.comp[i] and old[i] not in number.values():
                    number.setdefault(w.comp[i], old[i])
            taken = set(number.values())
            free = (k for k in range(1, len(w.sizes) + len(taken) + 1) if k not in taken)
            for c in range(1, len(w.sizes)):
                if c not in number:
                    number[c] = next(free)
            sizes = [0] * (max(number.values(), default=0) + 1)
            for c, k in number.items():
                sizes[k] = w.sizes[c]
            number[0] = 0
            w.sizes, w.comp = sizes, array('i', [number[c] for c in w.comp])
            comp = w.comp
            yield
            pack = w.seal(b, f, 1)[1]
            yield
        else:
            ends, comp, pack = [(self.links[k], side) for k, side in la.ends], old, base
        for lk, side in ends:
            c = comp[lk.cell[side]]
            if lk.comp[side] != c:
                lk.comp = (c, lk.comp[1]) if side == 0 else (lk.comp[0], c)
        la.pack = pack
        la.fit = None
        if self.fits.get(li, (None,))[0] is la:
            del self.fits[li]
        for k, (args, mine) in list(self.dyn.items()):
            if any(q[0] == li for q in mine):
                self.block(k, *args)

    def _edges_of(self, i):
        """Abstract neighbours of a portal cell with temporary obstacles applied."""
        blocked = self.dyn_cells.get(0)
        nx = self.layers[0].nx
        c = (i // nx) // K * self.kx + (i % nx) // K
        if not blocked or c not in self.dyn_clusters:
            return self._inner_edges(c)[i]
        d = self.dyn_edges.get(c)
        if d is None:
            cells, cross = self._portals_of(c)
            d = self.dyn_edges[c] = self._cluster_edges(cells, cross, blocked)
            self.worked = True
        return d[i]

    # ---------------------------------------------------------------- buildings that come and go
    def set_building(self, building_id, present):
        """Removes a building (its lot becomes plain terrain) or puts it back. Bodies feel it at once; tick() works its
        surroundings out again and restarts queued jobs, then `version` grows: a path found earlier may be wrong."""
        self.ph.set_building(building_id, present)
        if building_id not in self.ph.b_index or present == (building_id not in self.absent):
            return False
        if present:
            self.absent.discard(building_id)
        else:
            self.absent.add(building_id)
        if all(p[0] != building_id or p[3][0] for p in self.pending):        # not waiting already
            began = [False]
            self.pending.append((building_id, self._turning(building_id, began), True, began))
        return True

    def _turning(self, bid, began):
        began[0] = True
        yield from self._reshape(self._box_of([bid]), (bid,))

    def add_area(self, part, now=True):
        """A new house or a whole district (see Physics.add_area) -> False when it is here already. The ground must lie
        inside of the grid: `edge` or `bounds` of the world. Bodies collide with it at once. now=False: tick() works the
        storeys out bit by bit, paths lead inside when all is ready(id)."""
        if not self.ph.add_area(part):
            return False
        self.area_cols[part['id']] = part.get('colliders') or ()
        self.common.update(b['id'] for b in part.get('buildings') or () if _open_to_all(b))
        self._note_colliders(part.get('colliders') or (), True)
        self.pending.append((part['id'], self._adding(part), False, [True]))
        while now and not self.ready(part['id']):
            self._grow()
        return True

    def ready(self, area):
        """Is the grid up to date with this house or area?"""
        return (area in self.ph.areas or area in self.ph.b_index) and all(p[0] != area for p in self.pending)

    def settle(self):
        """Finishes the changes that are under way, except for new areas that can wait."""
        if self.growing:
            return
        while self.torn or any(p[2] for p in self.pending):
            self._grow()

    def _grow(self):
        self.growing = True
        try:
            next(self.pending[0][1])
        except StopIteration:
            self.pending.popleft()
        finally:
            self.growing = False

    def _adding(self, part):
        ph = self.ph
        houses = part.get('buildings') or ()
        plots = [b['id'] for b in houses if b['id'] in ph.absent]
        self.absent.update(plots)
        box = self._box_of([b['id'] for b in houses] + ['@' + part['id']], part.get('rect'))
        yield
        yield from self._reshape(box)
        for b in houses:
            if b['id'] not in ph.b_index:
                continue                     # dropped meanwhile
            if b['id'] not in plots:
                yield from self._house_steps(b)
                self._refit_all(b)
                self.version += 1
                continue
            # an empty lot: its house stands only while it is measured
            ph.set_building(b['id'], True)
            self.absent.discard(b['id'])
            for _ in self._reshape(self._box_of([b['id']])):
                pass
            self._build_house(b)
            self._refit_all(b)
            ph.set_building(b['id'], False)
            self.absent.add(b['id'])
            yield from self._reshape(self._box_of([b['id']]), (b['id'],))

    def drop_area(self, area):
        """Forgets an area, or a single building of the world, with everything that belongs to it."""
        ph = self.ph
        if area not in ph.areas and area not in ph.b_index:
            return False
        self.settle()
        ids, rect = ph.areas.get(area, ([area], None))
        gone = {area, *ids}
        self.pending = deque(p for p in self.pending if p[0] not in gone)
        self.torn = False
        box = self._box_of([*ids, '@' + area], rect)
        own = [b for b in ids if b in ph.b_index and not isinstance(ph.buildings[ph.b_index[b]][6], House)]
        ph.drop_area(area)
        self.absent.difference_update(ids)
        mine = {k for b in own for k in self.kept_keys.get(b, ())}
        for b in ids:
            self._drop_links(b)
            self.kept_keys.pop(b, None)
            self.sigs.pop(('own', b), None)      # it may come back with other walls
            for i in self.house_layers.pop(b, ()):
                self.by_level.pop((b, self.layers[i].level), None)
                self.dyn_cells.pop(i, None)
                self.layers[i] = None
                self.free.append(i)
        self._useless(mine)              # storeys of houses with a plan of their own
        cols = self.area_cols.pop(area, None)
        if cols is None:
            cols = {id(c): c for q in self.wcols.values() for c in q if owner_of(c) == area}.values()
        self._note_colliders(list(cols), False)
        self.pending.append(('-' + area, self._reshape(box), True, [True]))
        return True

    def _useless(self, keys):
        """Forgets those of the storeys that no house has any more."""
        keys = set(keys).difference(*self.kept_keys.values()) if keys else ()
        if keys:
            for k in keys:
                self.packs.pop(k, None)
            for k in [k for k in self.ways if not keys.isdisjoint(k)]:
                del self.ways[k]

    def _reshape(self, box, houses=()):
        """Works the ground of a box out again and repairs everything that is built on it, in slices. Meanwhile no
        path is searched."""
        self.torn = True
        la = self.layers[0]
        nx, nz = la.nx, la.nz
        x0, z0, x1, z1 = box
        comp, cost, sizes = la._comp, la.cost, la.sizes
        for iz in range(z0, z1 + 1):
            for i in range(iz * nx + x0, iz * nx + x1 + 1):
                sizes[comp[i]] -= 1
                comp[i] = 0
            if iz % 16 == 0:
                yield
        yield from self._raster_steps(la, box)
        near = (max(0, x0 - 1), max(0, z0 - 1), min(nx - 1, x1 + 1), min(nz - 1, z1 + 1))
        far = (max(0, x0 - 2), max(0, z0 - 2), min(nx - 1, x1 + 2), min(nz - 1, z1 + 2))
        few = max(1, 500 // (near[2] - near[0] + 1))
        for iz in range(near[1], near[3] + 1, few):
            la.connect((near[0], iz, near[2], min(iz + few - 1, near[3])), la.shift)
            yield
        gaps = [i for i in la.shift if far[0] <= i % nx <= far[2] and far[1] <= i // nx <= far[3]]
        for k in range(0, len(gaps), 8):
            self._gap_edges(la, gaps[k:k + 8])
            yield
        yield from self._relabel(la, far)
        fresh = yield from self._gap_steps(la, [i for iz in range(far[1], far[3] + 1)
                                                for i in range(iz * nx + far[0], iz * nx + far[2] + 1)])
        yield
        if fresh:
            for k in range(0, len(fresh), 8):
                self._gap_edges(la, fresh[k:k + 8])
                yield
            xs, zs = [i % nx for i in fresh], [i // nx for i in fresh]     # a pocket may open far from the lot
            far = (max(0, min(far[0], min(xs) - 1)), max(0, min(far[1], min(zs) - 1)),
                   min(nx - 1, max(far[2], max(xs) + 1)), min(nz - 1, max(far[3], max(zs) + 1)))
            yield from self._relabel(la, far)
        # clusters: portals now, inner distances when somebody needs them
        self._inner_masks(far)
        yield
        kx = self.kx
        cx0, cz0, cx1, cz1 = far[0] // K, far[1] // K, far[2] // K, far[3] // K
        hot = {cz * kx + cx for cz in range(cz0, cz1 + 1) for cx in range(cx0, cx1 + 1)}
        old = {}
        for cz in range(max(0, cz0 - 1), min((nz - 1) // K, cz1 + 1) + 1):
            for cx in range(max(0, cx0 - 1), min(kx - 1, cx1 + 1) + 1):
                old[cz * kx + cx] = self._portals_of(cz * kx + cx)
        for k, c in enumerate(old):
            for axis in (0, 1):
                b = self._border(c, axis)
                if b:
                    self.borders[(c, axis)] = b
                else:
                    self.borders.pop((c, axis), None)
            if k % 6 == 5:
                yield
        for c, was in old.items():
            now = self._portals_of(c)
            if c in hot or now != was:
                self.edges.pop(c, None)
                self.hot.pop(c, None)
                self.nodes[c] = now[0]
                self.stale.add(c)
                self.dyn_edges.pop(c, None)
        self._old_square(old)
        yield
        for b in houses:
            self._show(b)
        # doors of the neighbours may open onto changed cells
        n = 0
        for b, ks in list(self.out_links.items()):
            for k, side in ks if b not in self.absent else ():
                lk = self.links[k]
                c = lk.cell[side]
                n += 1
                if n % 300 == 0:
                    yield
                if near[0] <= c % nx <= near[2] and near[1] <= c // nx <= near[3]:
                    c = self._snap(0, *lk.pts[-side], 1.3, strict=True)
                    n += 60
                    if c >= 0:
                        lk.cell = (c, lk.cell[1]) if side == 0 else (lk.cell[0], c)
        self.version += 1
        self.cache.clear()
        for k, (args, _) in list(self.dyn.items()):
            self.block(k, *args)
        for job in self.jobs:
            if not job.done:
                job.gen = self._solve(job)
        self.torn = False

    def _box_of(self, owners, rect=None):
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
        for keys in [keys for o in owners for _, keys in ph._land_of.get(o, ())]:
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
        nx, comp, nb, cost, moves, sizes = la.nx, la._comp, la.nb, la.cost, la.moves, la.sizes
        x0, z0, x1, z1 = box
        group = {}               # cell -> group
        most = (x1 - x0 + 1) * (z1 - z0 + 1) + 3000
        for iz in range(z0, z1 + 1):
            for i in range(iz * nx + x0, iz * nx + x1 + 1):
                if cost[i]:
                    group[i] = -1
        yield
        n = 0
        cells, front, labels = [], [], []
        for s in [i for i in group]:
            if group[s] >= 0:
                continue
            g = len(cells)
            group[s] = g
            stack, mine = [s], [s]
            while stack:
                i = stack.pop()
                n += 1
                if n % 600 == 0:
                    yield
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
                n += len(now)
                if n > 400:
                    n = 0
                    yield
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
            yield
            for i in list(cells[g]):
                c = comp[i]
                if c != main and c:             # a whole area became a part of the bigger one
                    stack = [i]
                    comp[i] = main
                    while stack:
                        a = stack.pop()
                        n += 1
                        if n % 600 == 0:
                            yield
                        sizes[c] -= 1
                        sizes[main] += 1
                        for o, _, k in moves[nb[a] & 15]:
                            if comp[a + o] == c:
                                comp[a + o] = main
                                stack.append(a + o)
            self._paint(la, [i for i in cells[g] if not comp[i]], main)

    @staticmethod
    def _paint(la, cells, label):
        comp, sizes = la._comp, la.sizes
        if label == len(sizes):
            sizes.append(0)
        for i in cells:
            sizes[comp[i]] -= 1
            comp[i] = label
        sizes[label] += len(cells)

    # ================================================================ public API
    def request(self, start, goal, access=None, cb=None, ride=False):
        """ride: True or the walking speed in m/s = trams, metro and so on may be used when that is faster."""
        job = Job(tuple(start[:3]), tuple(goal[:3]), None if access is None else frozenset(access), cb,
                  PACE if ride is True else ride or 0.0)
        job.gen = self._solve(job)
        n = self.asked = (self.asked + 1) % 4
        if len(self.jobs) > ACTIVE and n and (start[0] - goal[0]) ** 2 + (start[2] - goal[2]) ** 2 < 3600:
            self.jobs.insert(ACTIVE, job)        # short trips go first, mostly
        else:
            self.jobs.append(job)
        return job

    asked = 0

    @property
    def busy(self):
        """There is work for tick(): a server with time to spare calls it again."""
        return bool(self.jobs or self.pending)

    def tick(self, budget_s=0.004):
        """Works on the queue for about budget_s, returns the number of finished jobs. With hundreds of players call it
        several times a second in the pauses: while nav.busy and there is time: nav.tick(0.004)."""
        clock = time.perf_counter
        end = clock() + budget_s * 0.85      # a slice may overrun a little
        while self.pending and (self.torn or clock() < end - budget_s * 0.4 * bool(self.jobs)):
            self._grow()
            if clock() >= end:
                break
        self.ph.sweep()
        opened = Layer.opened
        if len(opened) > 240:
            opened.popleft().close()
        if self.torn:
            return 0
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
                    self.jobs.popleft()
                    self.jobs.insert(ACTIVE - 1, job)
                    turn = 0
            if clock() >= end:
                break
        while self.fits and not self.jobs and not self.pending and clock() < end:
            li, (la, steps) = next(iter(self.fits.items()))
            if la.b in self.absent or next(steps, self) is self:
                self.fits.pop(li, None)      # an absent house: when somebody asks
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

    def find(self, start, goal, access=None, ride=False):
        job = Job(tuple(start[:3]), tuple(goal[:3]), None if access is None else frozenset(access), None,
                  PACE if ride is True else ride or 0.0)
        self.settle()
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
        near = [0]
        for k in self.ph.b_cells.get(floor(x) * 4096 + floor(z), ()):
            near += self.house_layers.get(self.ph.buildings[k][0], ())
        for li in near:
            la = self.layers[li]
            if li and y is not None and abs(la.y - y) > 2.5:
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
        if self.pending:
            b = self.ph.locate(x, y, z)[0]
            if b and not self.ready(b):          # the house has just been built
                self.settle()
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
        for p in (job.start, job.goal) if self.fits else ():
            fit = self.fits.get(self.layer_of(*p))           # a flat that was furnished a moment ago
            while fit and fit[0].fit and next(fit[1], self) is not self:
                yield
        start, goal, access = job.start, job.goal, job.access
        if access is not None:
            f = flat_of(self.ph.locate(*start)[2])      # who is in a flat may leave it
            if f:
                access = access | {f}
        yield from self.ph.open_steps(*start)
        s = self._endpoint(start)
        yield
        yield from self.ph.open_steps(*goal)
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
            pts, cost, bad = yield from self._follow(s, t, route, start, goal, access, job.ride)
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
            for k in self.house_links.get(la.b, ()):
                if self.links[k].kind != 'stairs':
                    continue
                at = self._on_stairs(self.links[k], x, y, z)
                if at is not None:
                    lk = self.links[k]
                    side = 0 if abs(y - lk.pts[0][1]) < abs(y - lk.pts[-1][1]) else 1
                    return lk.layer[side], lk.cell[side], lk.comp[side], la.b, k, at
        c = self._snap(li, x, y, z, 1.3)
        if c < 0 and li:                     # porch or doorstep counted to the house
            c = self._snap(0, x, y, z, 1.3, strict=True)
            if c >= 0:
                li, la = 0, self.layers[0]
        elif c < 0:
            for k in [k for q in self.ph.b_cells.get(floor(x) * 4096 + floor(z), ())
                      for k in self.house_layers.get(self.ph.buildings[q][0], ())]:
                if self.layers[k].b not in self.absent and abs(self.layers[k].y - y) < 1.5:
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
        return hard is None and lk.b in self.common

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
        outside = []
        for b in only or self.out_links if layers else ():
            if b is None or b in self.absent:
                continue
            for k, side in self.out_links.get(b, ()):
                p = links[k].pts[-side]
                # through houses that are not on the way nobody walks
                if only or min((p[0] - sp[0]) ** 2 + (p[2] - sp[2]) ** 2, (p[0] - tp[0]) ** 2 + (p[2] - tp[2]) ** 2) < 3600:
                    outside.append((k, side))
        ground = layers[0].comp

        def expand(g, li, comp, pos, state):
            nonlocal n
            direct = li == t[0] and comp == t[2] and (state, 'goal') not in banned
            if direct:
                n += 1
                heappush(heap, (g + _d3(pos, tp), n, 'goal', state))
                if li == 0 and not layers[t[0]].b:
                    return                       # both outdoors: no shortcuts through houses
            for k, side in layers[li].ends if li else outside:
                lk = links[k]
                if (lk.comp[side] if li else ground[lk.cell[side]]) != comp or (state, (k, side)) in banned or (state and state[0] == k):
                    continue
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
            li = lk.layer[other]
            expand(g, li, lk.comp[other] if li else ground[lk.cell[other]], lk.pts[-other], key)
        return None

    def _pos(self, e):
        la = self.layers[e[0]]
        x, z = la.point(e[1])
        return x, la.h[e[1]], z

    def _follow(self, s, t, route, start, goal, access, ride=0.0):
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
            seg = yield from self._segment(li, cell, target, pos, end, access, key == 'goal', ride)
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

    def _segment(self, li, a, b, pos, end, access, final, ride=0.0):
        """Path inside of one layer -> (nodes after pos ... end, cost) | (None, locked)."""
        la = self.layers[li]
        shut = frozenset()
        if li and (self.locked or la.b in self.common):
            shut = frozenset(d for d in set(la.door_at.values()) if self.locked.get(d) or access is not None and la.b not in access
                             and flat_of(d) not in access and (d in self.locked or d.endswith('/door_flat')))
        key = (li, a, b, shut, ride if li == 0 else 0, self.dyn_ver if li in self.dyn_cells and self.dyn_cells[li] else 0)
        hit = self.cache.get(key)
        if hit is not None:
            self.cache.move_to_end(key)
            self.stats['cache_hits'] += 1
            cells, cost = hit
        else:
            if a == b:
                cells, cost = [a], 0.0
            elif li == 0:
                cells, cost = yield from self._outdoor(a, b, ride)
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
        if li:
            yield from self.ph.open_steps(*pos)
            yield from self.ph.open_steps(*end)
        # exact end: the goal itself when a body fits there, else the closest cell
        y = self.ph.ground(end[0], end[2], end[1])
        if final and (y is None or not self._free(end[0], end[2], end[1])):
            x, z = la.point(b)
            end = (x, la.h[b], z)
        elif y is not None:
            end = (end[0], y, end[2])
        out = []
        for i in [i for i, c in enumerate(cells) if type(c) is tuple] if ride and li == 0 else ():
            stop = self._cell3(la, cells[i - 1])          # walk to the stop, get off at the next cell
            done = 0
            for k in range(i):
                if type(cells[k]) is tuple:
                    done = k + 1
            for part, _, _ in self._split_doors(la, cells[done:i], pos, stop):
                out += (yield from self._pull_far(la, part, cells[done:i]))
            if out and (out[-1][0] - stop[0]) ** 2 + (out[-1][2] - stop[2]) ** 2 < 0.01 and out[-1][3] is None:
                out.pop()
            out.append(stop + (cells[i][0],))
            pos = self._cell3(la, cells[i + 1])
            out.append(pos + (None,))
        if ride and li == 0:
            cells = cells[1 + max((i for i, c in enumerate(cells) if type(c) is tuple), default=-1):]
        for part, door, after in self._split_doors(la, cells, pos, end):
            pts = yield from (self._pull(la, part, False) if li else self._pull_far(la, part, cells))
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

    def _pull_far(self, la, pts, cells):
        """String pulling outdoors. The pieces between gates of the squares are the same for many trips: they are kept."""
        cuts = [k + 1 for k, c in enumerate(cells) if c in self.gate_cells] if len(pts) == len(cells) + 2 else ()
        if len(cuts) < 2:
            return (yield from self._pull(la, pts, True))
        keep = not self.dyn_cells.get(0)
        nodes = [(*pts[0][:3], None)]
        joints = set()
        last = 0
        for k in cuts:
            key = (cells[last - 1], cells[k - 1], k - last, hash(tuple(cells[last - 1:k]))) if last else None
            leg = self.smooth.get(key) if key and keep else None
            if leg is None:
                leg = yield from self._pull(la, pts[last:k + 1], True)
                if key and keep:
                    self.smooth[key] = leg
                    if len(self.smooth) > 6000:
                        self.smooth.popitem(last=False)
            nodes += leg
            joints.add(len(nodes) - 1)
            last = k
        yield
        nodes += yield from self._pull(la, pts[last:], True)
        out = [nodes[0]]
        for k in range(1, len(nodes)):           # no needless bends at the gates
            q = nodes[k]
            if k in joints and k + 1 < len(nodes):
                p, r = out[-1], nodes[k + 1]
                if self._shortcut(la, p, r, self._price(la, p, q) + self._price(la, q, r), True):
                    continue
                yield
            out.append(q)
        return out[1:]

    @staticmethod
    def _price(la, p, q):
        dx, dz = q[0] - p[0], q[2] - p[2]
        ln = sqrt(dx * dx + dz * dz)
        n = int(ln / 0.3) + 1
        c = [HALF[la.cost[la.cell(p[0] + dx * k / n, p[2] + dz * k / n)]] for k in range(n + 1)]
        return (sum(c) - (c[0] + c[-1]) / 2) * 2 * ln / n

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
            cost = la.cost
            for k in range(1, n):
                p, q = pts[k - 1], pts[k]
                a, b = la.cell(p[0], p[2]), la.cell(q[0], q[2])
                pre[k] = pre[k - 1] + sqrt((p[0] - q[0]) ** 2 + (p[2] - q[2]) ** 2) * (
                    (HALF[cost[a]] or 1.6) + (HALF[cost[b]] or 1.6))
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
            cost, wd, cell = la.cost, la.wide, la.cell
            dyn = self.dyn_cells.get(0)
            for k in range(n + 1):
                i = cell(p[0] + dx * k / n, p[2] + dz * k / n)
                c = HALF[cost[i]]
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
        nb, moves, cost, nx, cs, half = la.nb, la.moves, la.cost, la.nx, la.cs, HALF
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
            c = half[cost[i]]
            for o, ln, k in moves[nb[i]]:
                j = i + o
                f = g + ln * (c + half[cost[j]])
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

    def _outdoor(self, a, b, ride=0.0):
        """HPA*: search over portals, then stitch the stored moves together."""
        la = self.layers[0]
        nx, cs, off = la.nx, la.cs, la.off
        if max(abs(a % nx - b % nx), abs(a // nx - b // nx)) > FAR:
            far = yield from self._far(a, b, ride)
            if far[0]:
                return far
        if la.comp[a] != la.comp[b]:
            return None, 0.0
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
                if a in self.nodes.get(ca, ()):
                    lst += [e for e in self._inner_edges(ca)[a] if e[2] is None and not (blocked and e[0] in blocked)]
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
        legs.reverse()
        return self._stitch(a, b, legs, pa, pb), cost

    def _stitch(self, a, b, legs, pa, pb):
        """Cells of a chain of moves. pa, pb: trees of the floods from the start and from the goal."""
        off = self.layers[0].off
        cells = [a]
        for i, j, m in legs:
            if m is None or type(m) is str:
                if m:
                    cells.append((m,))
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
        return cells

    # ---------------------------------------------------------------- squares: the third level
    def _square(self, i):
        nx = self.layers[0].nx
        return i // nx // (K * G) * self.gx + i % nx // (K * G)

    def _gates(self, q, axis):
        """Portals that long trips use on the border with the next square along x (0) or z (1): one for every 16 m and
        connected area, the cheapest."""
        k = (q, axis)
        out = self.gates.get(k)
        if out is None:
            out = self.gates[k] = []
            la = self.layers[0]
            step = la.nx if axis else 1
            cx, cz = q % self.gx * G, q // self.gx * G
            for s in range(0, G, 2):
                best = {}
                for t in (s, s + 1):
                    x, z = (cx + t, cz + G - 1) if axis else (cx + G - 1, cz + t)
                    if x >= self.kx:
                        continue
                    for a in self.borders.get((z * self.kx + x, axis), ()):
                        p = la.cost[a] + la.cost[a + step]
                        c = la._comp[a]
                        if c not in best or p < best[c][0]:
                            best[c] = (p, a)
                out += [(a, a + step) for _, a in best.values()]
            for g in out:
                self.gate_cells.update(g)
        return out

    def _gates_of(self, q):
        """{gate cell of the square: cell across the border}, stops have None."""
        out = dict.fromkeys(self.stops_in.get(q, ()))
        for a, b in self._gates(q, 0) + self._gates(q, 1):
            out[a] = b
        for a, b in (self._gates(q - 1, 0) if q % self.gx else []) + (self._gates(q - self.gx, 1) if q >= self.gx else []):
            out[b] = a
        return out

    def _within(self, a, q, want=None, goal=None):
        """Dijkstra (A* when there is a goal) over the portals of one square from any cell -> (prices, {cell: (from, moves)})"""
        la = self.layers[0]
        nx, cs, kx = la.nx, la.cs, self.kx
        cluster = lambda i: i // nx // K * kx + i % nx // K
        home = cluster(a)
        dist, prev = {a: 0.0}, {}
        heap = [(0.0, 0.0, a)]
        blocked = self.dyn_cells.get(0) or None
        here = a in self.nodes.get(home, ())
        if not here:
            self._fresh(home)
            d, tree = self._flood(a, blocked, bool(blocked) and a in blocked)
            for j in self.nodes.get(home, ()):
                if j in d:
                    dist[j] = d[j]
                    prev[j] = (a, _moves(tree, a, j, la.off))
                    heappush(heap, (d[j], d[j], j))
            yield
        ends = {}                    # wanted cells that are no portals: stops
        for w in want or ():
            c = cluster(w)
            if w not in self.nodes.get(c, ()) and w != a:
                d, tree = self._flood(w, blocked, True)
                ends.setdefault(c, []).append((w, d, tree))
        left = set(want or ()) - {a}
        n = 0
        gx = goal % nx if goal is not None else 0
        gz = goal // nx if goal is not None else 0
        while heap:
            _, g, i = heappop(heap)
            if g > dist[i]:
                continue
            left.discard(i)
            if want is not None and not left:
                break
            n += 1
            if n % 15 == 0:
                yield
            c = cluster(i)
            if i in self.nodes.get(c, ()):
                lst = self._edges_of(i)
                if self.worked:
                    self.worked = False
                    yield
            else:
                lst = ()
            for w, d, tree in ends.get(c, ()):
                if i in d:
                    lst = [*lst, (w, d[i], (tree,))]
            for j, w, m in lst:
                f = g + w
                if f < dist.get(j, INF) and (m is not None or self._square(j) == q):
                    dist[j] = f
                    prev[j] = (i, m)
                    if goal is None:
                        heappush(heap, (f, f, j))
                    else:
                        dx, dz = abs(j % nx - gx), abs(j // nx - gz)
                        heappush(heap, (f + (dx + dz - 0.5858 * (dx if dx < dz else dz)) * cs, f, j))
        return dist, prev

    def _chain(self, prev, a, b):
        """Legs [(from, to, moves)] out of a search tree."""
        out = []
        off = self.layers[0].off
        while b != a:
            i, m = prev[b]
            if type(m) is tuple:         # down the tree that was flooded from a stop
                back, c, tree = bytearray(), i, m[0]
                while c != b:
                    back.append(_BACK[tree[c]])
                    c -= off[tree[c]]
                m = bytes(back)
            out.append((i, b, m))
            b = i
        out.reverse()
        return out

    def _far_edges(self, q):
        """{gate: [(gate, price)]} of a square."""
        d = self.squares.get(q)
        if d is None:
            gates = list(self._gates_of(q))
            out = {a: [] for a in gates}
            for k, a in enumerate(gates[:-1]):
                rest = gates[k + 1:]
                dist, _ = yield from self._within(a, q, rest)
                yield
                for b in rest:
                    if b in dist:
                        out[a].append((b, dist[b]))
                        out[b].append((a, dist[b]))
            d = self.squares[q] = marshal.dumps(out)
        return marshal.loads(d)

    def _old_square(self, clusters):
        """Forgets the squares that these clusters belong to."""
        qs = {c // self.kx // G * self.gx + c % self.kx // G for c in clusters}
        for q in qs:
            for k in ((q, 0), (q, 1), (q - 1, 0), (q - self.gx, 1)):
                self.gates.pop(k, None)
            for p in (q, q - 1, q + 1, q - self.gx, q + self.gx):
                self.squares.pop(p, None)
                self.wide.pop(p, None)
        self.legs.clear()
        self.smooth.clear()

    def _build_squares(self, old=None):
        la = self.layers[0]
        self.gx = (self.kx + G - 1) // G
        self.gates = {}
        self.gate_cells = set()
        self.legs = OrderedDict()    # (gate, gate) -> legs between them
        self.smooth = OrderedDict()  # pieces of trips between gates after string pulling
        self.wide = OrderedDict()    # square -> its edges, unpacked
        self.squares = old or {}
        self.stops_in = {}           # square -> cells of stops
        self.rides = {}              # cell of a stop -> [(cell, seconds with the wait, 'ride:line:from:to')]
        for q in range(self.gx * ((la.nz + K * G - 1) // (K * G))):
            self._gates(q, 0)
            self._gates(q, 1)
        at = {}
        for ln in self.world.get('transit') or ():
            stops = ln.get('stops') or ()
            for s in stops:
                if s['id'] not in at:
                    y = s.get('y') or 0.0
                    c = self._snap(0, s['x'], y, s['z'], 4.0)
                    if c < 0 or not self._big(la, c):
                        c = next((i for _, i in la.around(s['x'], s['z'], 6.0) if la.cost[i] and self._big(la, i)), -1)
                    at[s['id']] = c
                    if c < 0:
                        self.defects.append(f"stop {s['id']}: nobody can stand there")
                    elif c not in self.stops_in.setdefault(self._square(c), []):
                        self.stops_in[self._square(c)].append(c)
            n = len(stops)
            t = [[0.0 if i == j else INF for j in range(n)] for i in range(n)]
            for i, j, sec, *oneway in ln.get('legs') or ():
                t[i][j] = min(t[i][j], sec)
                if not (oneway and oneway[0]):
                    t[j][i] = min(t[j][i], sec)
            for k in range(n):
                for i in range(n):
                    for j in range(n):
                        t[i][j] = min(t[i][j], t[i][k] + t[k][j])
            for i in range(n):
                for j in range(n):
                    a, b = at[stops[i]['id']], at[stops[j]['id']]
                    if i != j and t[i][j] < INF and a >= 0 and b >= 0 and a != b:
                        self.rides.setdefault(a, []).append(
                            (b, t[i][j] + (ln.get('wait') or 0), f"ride:{ln['id']}:{stops[i]['id']}:{stops[j]['id']}"))

    def _far(self, a, b, ride=0.0):
        """A long trip: gates of the squares first, then the portals between them. -> (cells, price) | (None, 0)"""
        la = self.layers[0]
        nx, cs = la.nx, la.cs
        if not ride and la.comp[a] != la.comp[b]:
            return None, 0.0
        qa, qb = self._square(a), self._square(b)
        da, ta = yield from self._within(a, qa, self._gates_of(qa))
        db, tb = yield from self._within(b, qb, self._gates_of(qb))
        ga, gb = self._gates_of(qa), self._gates_of(qb)
        bx, bz = b % nx, b // nx
        dist, prev = {}, {}
        heap = []
        n = 0
        for j in ga:
            if j in da and j != a:
                dist[j] = da[j]
                prev[j] = (a, 0)
                heappush(heap, (da[j], da[j], j))
        if a in ga:
            dist[a] = 0.0
            heappush(heap, (0.0, 0.0, a))
        found = False
        while heap:
            _, g, i = heappop(heap)
            if i == b:
                found = True
                break
            if g > dist[i]:
                continue
            n += 1
            if n % 8 == 0:
                yield
            q = self._square(i)
            edges = self.wide.get(q)
            if edges is None:
                edges = yield from self._far_edges(q)
                self.wide[q] = edges = (edges, self._gates_of(q))
                if len(self.wide) > 700:
                    self.wide.popitem(last=False)
            lst = edges[0].get(i, ())
            over = edges[1].get(i)
            if over is not None:
                lst = [*lst, (over, cs * (HALF[la.cost[i]] + HALF[la.cost[over]]))]
            if q == qb and i in gb and i in db:
                lst = [*lst, (b, db[i])]
            for j, w in lst:
                f = g + w
                if f < dist.get(j, INF):
                    dist[j] = f
                    prev[j] = (i, 1)
                    dx, dz = abs(j % nx - bx), abs(j // nx - bz)
                    heappush(heap, (f if ride else f + (dx + dz - 0.5858 * (dx if dx < dz else dz)) * cs, f, j))
            if ride:
                for j, sec, name in self.rides.get(i, ()):
                    f = g + sec * ride
                    if f < dist.get(j, INF):
                        dist[j] = f
                        prev[j] = (i, name)
                        heappush(heap, (f, f, j))
        if not found:
            return None, 0.0
        way = []
        i = b
        while i != a:
            j, m = prev[i]
            way.append((j, i, m))
            i = j
        way.reverse()
        legs = []
        for i, j, m in way:
            q = self._square(i)
            if type(m) is str:
                legs.append((i, j, m))
            elif m == 0:
                legs += self._chain(ta, a, j)
            elif j == b and q == qb and (i in tb or i == b):
                legs += [(v, u, None if t is None else t[::-1].translate(_BACK)) for u, v, t in reversed(self._chain(tb, b, i))]
            elif self._square(j) != q:
                legs.append((i, j, None))
            else:
                k = (i, j)
                part = self.legs.get(k)
                if part is None:
                    d, tree = yield from self._within(i, q, (j,), j)
                    if j not in d:           # somebody stands in the way: the exact search will see to it
                        return None, 0.0
                    part = self._chain(tree, i, j)
                    if not self.dyn_cells.get(0):
                        self.legs[k] = part
                        if len(self.legs) > 8000:
                            self.legs.popitem(last=False)
                legs += part
            yield
        return self._stitch(a, b, legs, {}, {}), dist[b]


def _open_to_all(b):
    return b.get('access') in ('flats', 'public') or b.get('arch') == 'block' or b['id'].startswith('pub_')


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
