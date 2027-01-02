"""2.5D character controller of the town (docs/CONTRACT.md, section 3).

frontend/js/physics.js is a line-by-line mirror: change both files together, tests/test_physics.py compares them.

A body is a vertical cylinder of radius r standing at (x, y, z). Everything static is converted to world space
once and stored in 1 m hash cells; a collider is registered in every cell it could touch from, so one lookup is enough.

Conventions other modules rely on
* door leaf: closed = across the opening; hinge -1/+1 = jamb at local x = -w/2 / +w/2 of the door;
  swing +1/-1 = opens towards local +z / -z; full angle 100 deg; style 'double' = two leaves of half width.
* bodies: (x, y, z, r[, h]) circles, (x, y, z, hw, hd, rotY[, h]) boxes, or dicts/objects with the same names.
* set_building(id, False) turns a house into plain terrain together with the outdoor colliders, supports and forbid
  zones tagged 'b:<id>'; buildings with initial == 'plot' start absent.
  A body never pushes: overlap that already exists is tolerated, it only may not grow.
* all heights are absolute. relief = {x0, z0, step, nx, nz, h: [cm, rows along x]}: the land between the nodes is bilinear.
* big worlds: Physics(index) with only `edge` and the water polygons, then add_area(part) / drop_area(id) for every
  area (backend/world/areas.py cuts a world into them; the client streams them); any order gives the same result.
  part = {id, rect: [x0, z0, x1, z1] whole metres of ground that come with it, hills, forbid, colliders, supports,
  buildings}. Without rect it adds things to existing ground, e.g. a house that a player has built.
* houses: only the shell of the ground floor always stands. A storey (of a block: of one section) is unpacked by ground() when a body comes to it and
  packed again by sweep() (call it every tick) when nobody walked there for a while; copies of one house share the packs.
  physics.doors hangs doors on demand: ask by id, do not iterate. lazy=False: everything stands, for tests.
* jumping: one Jump per body, step() instead of move(). (x, y, z) stays the point on the ground, jump.h is the height
  of the feet above it. Collisions always use the ground point, so a jump opens no way that walking does not have:
  nothing taller than a kerb is ever crossed and no roof reached. Draw the body at y + jump.h, never pass that to move().
"""
import marshal
import zlib
from array import array
from collections import OrderedDict
from itertools import islice
from math import sqrt, sin, cos, floor, pi

from .arch import HALF as _HALF, STOREY, TYPES, House, bare, block_level, block_list, flat_of, kind_of, middle_of, parts_of, place_of

BODY_R = 0.25
BODY_H = 1.5
STEP_UP = 0.42
MAX_DROP = 0.6
LIFT = STEP_UP * 0.7          # colliders lower than this above the feet are stepped over
SUBSTEP = 0.1
CHUNK = 0.3                   # one candidate list serves this much travel
INFLATE = 0.85                # collider registration margin: CHUNK + radius up to 0.5 + slack
DOOR_OPEN = 0.6
DOOR_ANGLE = 100.0 * pi / 180.0
LEAF_HALF = 0.03
SEAM = 0.002                  # supports overlap by this much, so seams have no holes
EPS = 1e-4
JUMP_V = 3.15                 # take-off speed: 0.45 m high, 0.57 s in the air
JUMP_G = 11.0
JUMP_BUFFER = 0.14            # a press this long before landing still counts
JUMP_COYOTE = 0.12            # so does one this long after walking off an edge
JUMP_REST = 0.28
JUMP_COST = 0.4               # energy for one jump, charged by the caller
AIR_ACC = 3.5                 # m/s2, the only steering there is in the air
FALL_MIN = 0.22               # a lower edge is a step, a higher one is a fall
HEAD = 1.75                   # head top above the feet, for ceilings
SLAB = 0.25
SPREAD = 1.5                  # m/s, bodies standing in each other drift apart
TOOK_OFF = 1
LANDED = 2
_KEY = 4096

# directions tried when a step is refused: rotation by +-30, +-60 deg, shortened by the cosine
_TURNS = ((0.75, 0.4330127018922193), (0.75, -0.4330127018922193),
          (0.25, 0.4330127018922193), (0.25, -0.4330127018922193))


def cell_key(x, z):
    return floor(x) * _KEY + floor(z)


def point_in_poly(x, z, poly):
    inside = False
    x1, z1 = poly[-1][0], poly[-1][1]
    for p in poly:
        x0, z0 = p[0], p[1]
        if (z0 > z) != (z1 > z) and x < (x1 - x0) * (z - z0) / (z1 - z0) + x0:
            inside = not inside
        x1, z1 = x0, z0
    return inside


def _rows(poly):
    """Polygon edges by the 1 m rows they touch: row -> [(x0, z0, x1, z1)]"""
    out = {}
    x1, z1 = poly[-1][0], poly[-1][1]
    for p in poly:
        x0, z0 = p[0], p[1]
        for iz in range(floor(min(z0, z1)), floor(max(z0, z1)) + 1):
            out.setdefault(iz, []).append((x0, z0, x1, z1))
        x1, z1 = x0, z0
    return out


def _odd(x, z, segs):
    """point_in_poly on the edges that matter for one cell"""
    inside = False
    for x0, z0, x1, z1 in segs:
        if (z0 > z) != (z1 > z) and x < (x1 - x0) * (z - z0) / (z1 - z0) + x0:
            inside = not inside
    return inside


def _box(x, z, hw, hd, c, s, y0, y1):
    # 0:x 1:z 2:hw 3:hd 4:cos 5:sin 6:y0 7:y1 8:bounding radius; circles have hw = -1 and hd = radius
    return (x, z, hw, hd, c, s, y0, y1, sqrt(hw * hw + hd * hd))


def _circle(x, z, r, y0, y1):
    return (x, z, -1.0, r, 1.0, 0.0, y0, y1, r)


def _dist(q, x, z):
    """Signed distance from a point to a collider outline (negative inside)."""
    dx = x - q[0]
    dz = z - q[1]
    if q[2] < 0:
        return sqrt(dx * dx + dz * dz) - q[3]
    c = q[4]
    s = q[5]
    ax = abs(dx * c - dz * s) - q[2]
    az = abs(dx * s + dz * c) - q[3]
    if ax <= 0:
        return az if az > ax else ax
    if az <= 0:
        return ax
    return sqrt(ax * ax + az * az)


def _push(q, x, z, r):
    """Moves a point out of a collider to distance r (the point is outside of the outline)."""
    dx = x - q[0]
    dz = z - q[1]
    if q[2] < 0:
        d = sqrt(dx * dx + dz * dz)
        if d < 1e-9:
            return x + q[3] + r, z
        k = (q[3] + r) / d
        return q[0] + dx * k, q[1] + dz * k
    c = q[4]
    s = q[5]
    lx = dx * c - dz * s
    lz = dx * s + dz * c
    ax = abs(lx) - q[2]
    az = abs(lz) - q[3]
    if ax > 0 and az > 0:
        k = r / sqrt(ax * ax + az * az)
        ax = q[2] + ax * k
        az = q[3] + az * k
        lx = ax if lx > 0 else -ax
        lz = az if lz > 0 else -az
    elif ax > az:
        lx = q[2] + r if lx > 0 else -q[2] - r
    else:
        lz = q[3] + r if lz > 0 else -q[3] - r
    return q[0] + lx * c + lz * s, q[1] - lx * s + lz * c


def body_shape(b):
    """Any accepted body notation -> collider tuple."""
    if isinstance(b, dict):
        g = b.get
    elif isinstance(b, (tuple, list)):
        n = len(b)
        y = b[1]
        if n <= 5:
            return _circle(b[0], b[2], b[3], y, y + (b[4] if n == 5 else BODY_H))
        return _box(b[0], b[2], b[3], b[4], cos(b[5]), sin(b[5]), y, y + (b[6] if n == 7 else BODY_H))
    else:
        def g(name, default=None):
            return getattr(b, name, default)
    y = g('y') or 0.0
    h = g('h') or BODY_H
    if g('hw') is not None:
        rot = g('rotY') or g('rot') or 0.0
        return _box(g('x'), g('z'), g('hw'), g('hd'), cos(rot), sin(rot), y, y + h)
    return _circle(g('x'), g('z'), g('r') or BODY_R, y, y + h)


def owner_of(item):
    """Building id of an outdoor record tagged 'b:<id>', else None."""
    for k in ('tag', 'ref'):
        t = item.get(k)
        if isinstance(t, str) and t.startswith('b:'):
            return t[2:]
    return None


class Door:
    __slots__ = ('id', 'b', 'level', 'kind', 'style', 'x', 'y', 'z', 'c', 's', 'rot', 'w', 'h', 'open',
                 'solid', 'closed', 'leaves')


class Jump:
    """Air state of one body. ask() on the jump button, reset() when it sits down, lies, dies or is teleported."""
    __slots__ = ('h', 'v', 'vx', 'vz', 'want', 'coyote', 'rest', 'impact')

    def __init__(self):
        self.reset()

    def reset(self):
        self.h = 0.0             # feet above the ground point
        self.v = 0.0
        self.vx = 0.0
        self.vz = 0.0
        self.want = 0.0
        self.coyote = 0.0
        self.rest = 0.0
        self.impact = 0.0        # speed of the last landing

    def ask(self):
        self.want = JUMP_BUFFER

    @property
    def airborne(self):
        return self.h > 0 or self.v > 0


class Doors(dict):
    """door id -> Door. The doors of a house are hung when somebody asks for one of them."""
    hang = None

    def __missing__(self, key):
        if type(key) is str and self.hang(key.partition('/')[0]):
            return self[key]
        raise KeyError(key)

    def __contains__(self, key):
        return self.get(key) is not None

    def get(self, key, default=None):
        try:
            return self[key]
        except KeyError:
            return default


class Kit:
    """What all copies of a house have in common, in the frame of the house, heights above its base."""
    __slots__ = ('shell', 'packs', 'spans', 'levels', 'box', 'doors', 'common')


class Shell:
    """A house that stands: which of its storeys are unpacked. No look at them is needed while a body stays at heights
    lo..hi and at local x west..east."""
    __slots__ = ('b', 'kit', 'X', 'Y', 'Z', 'C', 'S', 'rot', 'lo', 'hi', 'west', 'east', 'awake', 'used', 'doors', 'box')


class Physics:
    def __init__(self, world, lazy=True):
        self.world = world
        self.lazy = lazy
        self.kits = {}           # what a copy is made of -> Kit
        self._same = {}          # packs of block sections, common to all kits
        self.shells = {}         # building id -> Shell
        self.awake = OrderedDict()   # (building id, storey) -> [(cell table, item, keys)]
        self.quiet = False       # True: ground() opens nothing (the outdoor grid is being measured)
        self.cells = {}          # key -> [collider]
        self.sup_cells = {}      # key -> [support]
        self.tiles = {}          # 64 m square -> a byte per cell: 0 no ground, 1 plain ground, 2 look into land
        self.land = {}           # key -> (tests, hills) of the cells that are not plain
        self._ones = {}          # id(test) -> land value of a cell that has only this test
        self.marks = {}          # key -> tests of forbid zones and houses, kept for ground that is not loaded yet
        self.b_cells = {}        # key -> [building index]
        self.doors = Doors()
        self.doors.hang = self._hang
        self.door_cells = {}
        self.packing = None          # (key, parts, number of those already packed): a storey that sweep() is at
        self.opening = {}            # key -> [items to come, parts that stand]: storeys that open_steps() are at
        self.buildings = []      # (id, X, Z, cos, sin, levels, building), None = a free place
        self.b_index = {}
        self.absent = set()
        self.areas = {}          # area id -> (building ids, rectangle of its ground)
        self._parts = {}         # building id or '@area' -> [(cell table, item, keys)], everything that goes with it
        self._land_of = {}       # building id or '@area' -> [(test, keys)]
        self.relief = _relief(world.get('relief'))
        self.real_zone = _real_zone(world.get('realZone'))
        self._polys = {}         # id(polygon) -> (rim cells, edges by rows)
        self._add_marks(world, None)
        if world.get('edge'):
            self._lay_land(None, world.get('hills') or ())
        self._add_things(world, None)

    # ---------------------------------------------------------------- houses
    def _kit(self, b):
        """Sorts the things of a house into the shell and the packs of its storeys."""
        kind = b.get('arch') if isinstance(b, House) else None       # a plain record is taken as it is
        key = ('block', b['type'], b['entrances'], b['floors'], repr(b.get('shops'))) if kind == 'block' else kind or ('own', b['id'])
        kit = self.kits.get(key)
        if kit is not None:
            return kit
        if kind == 'block':
            kit = self.kits[key] = self._block_kit(b)
            return kit
        Y = b.get('y') or 0.0
        n = len(b['id'])
        kit = Kit()
        levels = sorted(b.get('levels') or (), key=lambda lv: lv['level'])
        ys = [lv['y'] - Y for lv in levels]
        kit.levels = []
        for lv, y in zip(levels, ys):
            rooms = []
            for r in lv.get('rooms') or ():
                i = r['id']
                for q in r['rects']:
                    rooms.append((i[n:] if i.startswith(b['id'] + '/') else i, min(q[0], q[2]), min(q[1], q[3]),
                                  max(q[0], q[2]), max(q[1], q[3])))
            outline = [tuple(p) for p in lv.get('outline') or ()]
            kit.levels.append((lv['level'], y, outline, rooms, y + (lv.get('h') or 2.8)))
        outline = kit.levels[0][2] if kit.levels else None
        kit.shell = []
        packs = [[] for _ in ys] or [kit.shell]
        x1, z1 = b['w'] / 2, b['d'] / 2
        x0, z0 = -x1, -z1
        for _, _, o, _, _ in kit.levels:
            for p in o:
                x0, x1, z0, z1 = min(x0, p[0]), max(x1, p[0]), min(z0, p[1]), max(z1, p[1])
        walls = b.get('colliders') or ()
        if 'arch' in b and not walls and not levels:       # a compact record that nobody has unpacked: a solid block
            walls = [dict(t='b', x=0.0, z=0.0, hw=x1, hd=z1, y0=Y - 1.0, y1=Y + 0.6 + STOREY * (b.get('floors') or 1))]
        for table, things in enumerate((walls, b.get('supports') or ())):
            for q in things:
                top = q['y'] if table else q['y1']
                y = (q['y'] if table else q['y0']) - Y
                f = max((i for i, v in enumerate(ys) if v - 0.5 <= y), default=0)
                if not outline or f == 0 and not _within(q, outline, 0.4 if table and q.get('kind', 'flat') == 'flat' else 0.32) \
                        or f + 2 < len(ys) and top - Y > ys[f + 2]:
                    kit.shell.append(_local(q, table, Y))
                    continue
                packs[f].append(_local(q, table, Y + ys[f]))
                if table:                # balconies hang outside of the outline
                    c, s = abs(cos(q.get('rotY') or 0.0)), abs(sin(q.get('rotY') or 0.0))
                    ex, ez = q['hw'] * c + q['hd'] * s, q['hw'] * s + q['hd'] * c
                    x0, x1, z0, z1 = min(x0, q['x'] - ex), max(x1, q['x'] + ex), min(z0, q['z'] - ez), max(z1, q['z'] + ez)
        kit.doors = {}               # storey -> doors, None = those that are always hung
        for d in b.get('doors') or ():
            f = next((i for i, lv in enumerate(kit.levels) if lv[0] == (d.get('level') or 0)), 0)
            f = None if not outline or f == 0 and d.get('kind') in ('entry', 'back') else f
            kit.doors.setdefault(f, []).append({**d, 'id': d['id'][n:] if d['id'].startswith(b['id'] + '/') else d['id'], 'y': d['y'] - Y})
        kit.packs = [(zlib.compress(marshal.dumps(p), 1), y) for p, y in zip(packs, ys)] if outline else []
        kit.spans = _spans_of(ys)
        kit.box = ((x0 + x1) / 2, (z0 + z1) / 2, (x1 - x0) / 2, (z1 - z0) / 2)
        self.kits[key] = kit
        return kit

    def _block_kit(self, b):
        """An apartment house: only its lowest, second and highest storeys are different. Flats as they were built."""
        b = bare(b)
        Y = b.get('y') or 0.0
        top = b['floors'] - 1
        kit = Kit()
        w, d = b['w'] / 2, _HALF
        outline = [(-w, -d), (w, -d), (w, d), (-w, d)]
        ys = [0.2 + f * STOREY for f in range(top + 1)]
        kit.levels = [(f, y, outline, None, y + 2.8) for f, y in enumerate(ys)]
        kit.box = (0.0, 0.0, w, d)
        kit.shell = []
        kit.doors = {None: []}
        kit.packs, kit.spans = [], []
        n = len(b['id'])
        lib = b.lib['templates']
        w = TYPES[b['type']][0]
        for f, (lo, hi, _, _) in enumerate(_spans_of(ys)):
            for e in range(b['entrances']):
                x = middle_of(b, e)
                key = (kind_of(b, f), b['type'], x, f == 0 and b['entrances'], *[t for _, t in parts_of(b, f, e)])     # end walls belong to the shell
                if key not in self._same or f == 0:
                    mine = self._section(b, f, e, Y, kit.shell)
                    self._same.setdefault(key, mine)
                kit.doors[len(kit.packs)] = (f, e)
                kit.packs.append((self._same[key], ys[f]))
                kit.spans.append((lo, hi, x - w / 2 - 1.2 if e else -1e9, x + w / 2 + 1.2 if e < b['entrances'] - 1 else 1e9))
        for d in block_list(b, 'doors', lib, (0,)):
            if d['kind'] in ('entry', 'back'):
                kit.doors[None].append({**d, 'id': d['id'][n:], 'y': d['y'] - Y})
        return kit

    @staticmethod
    def _section(b, f, e, Y, shell):
        """Pack of a storey of an entrance. What can be felt from the street goes into the shell."""
        w = b['w'] / 2
        outline = [(-w, -_HALF), (w, -_HALF), (w, _HALF), (-w, _HALF)]
        floor_y = Y + 0.2 + f * STOREY
        mine = []
        for table, k in enumerate(('colliders', 'supports')):
            for q in block_list(b, k, b.lib['templates'], (f,), e):
                if f == 0 and not _within(q, outline, 0.4 if table and q.get('kind', 'flat') == 'flat' else 0.32) \
                        and (table or q['tag'].startswith('wall') or flat_of(q['id']) is None):
                    shell.append(_local(q, table, Y))
                else:
                    mine.append(_local(q, table, floor_y))
        return zlib.compress(marshal.dumps(mine), 1)

    def refit(self, building_id, number):
        """The `over` of a block has a new entry for this flat, or has lost it: the storey of its entrance gets a pack
        of its own, made when somebody comes near. Doors and bodies stay as they are. Nav.refit() calls it."""
        h = self.shells.get(building_id)
        if h is None or not isinstance(h.b, House) or h.b['arch'] != 'block':
            return False
        b = h.b
        e, f = place_of(b, number)
        if int(number) < 1 or e >= b['entrances']:
            return False
        kit = h.kit
        if getattr(kit, 'common', None) is None:
            own = Kit()
            own.shell, own.spans, own.levels, own.box, own.doors = kit.shell, kit.spans, kit.levels, kit.box, kit.doors
            own.packs, own.common = list(kit.packs), kit
            kit = h.kit = own
        n = f * b['entrances'] + e
        over = b.get('over') or ()
        changed = any(str(k) in over for k, _ in parts_of(b, f, e))
        kit.packs[n] = (None, kit.packs[n][1]) if changed else kit.common.packs[n]
        key = (building_id, n)
        if self.packing and self.packing[0] == key:
            for p in self.packing[1][self.packing[2]:]:
                _take(*p)
            self.packing = None
        half = self.opening.pop(key, None)
        for p in half[1] if half else ():
            _take(*p)
        if h.awake >> n & 1:
            doors = []
            for p in self.awake[key]:
                if p[0] is self.door_cells:
                    doors.append(p)
                else:
                    _take(*p)
            items, mine = self._open(h, n)
            for item in items:
                p = self._put_up(h, item, kit.packs[n][1])
                _give(*p)
                mine.append(p)
            self.awake[key] = mine + doors
        return True

    def _put_up(self, h, item, floor_y=0.0):
        """An item of a kit at its place in the world -> (cell table, item, keys)."""
        up = h.Y + floor_y
        if item[0] == 0:
            _, x, z, hw, hd, rot, y0, y1 = item
            X = h.X + x * h.C + z * h.S
            Z = h.Z - x * h.S + z * h.C
            if hw < 0:
                q = _circle(X, Z, hd, y0 + up, y1 + up)
            else:
                a = rot + h.rot
                q = _box(X, Z, hw, hd, cos(a), sin(a), y0 + up, y1 + up)
            return self.cells, q, _reach_keys(q)
        _, x, z, hw, hd, rot, kind, y, v = item
        a = rot + h.rot
        q = (h.X + x * h.C + z * h.S, h.Z - x * h.S + z * h.C, hw, hd, cos(a), sin(a), kind, y + up, v)
        return self.sup_cells, q, _sup_keys(q)

    def _look(self, h, y, x):
        """A body is in a house at height y, x to the side of its middle: unpacks what is there. -> True: something new"""
        if self.quiet or not h.kit.packs:
            return False
        y -= h.Y
        lo, hi, west, east = -1e9, 1e9, -1e9, 1e9
        new = False
        for f, (a, b, c, d) in enumerate(h.kit.spans):
            for e in (a, b):
                if e <= y:
                    lo = max(lo, e)
                else:
                    hi = min(hi, e)
            for e in (c, d):
                if e <= x:
                    west = max(west, e)
                else:
                    east = min(east, e)
            if a <= y < b and c <= x < d:
                h.used |= 1 << f
                if not h.awake >> f & 1:
                    self._unpack(h, f)
                    new = True
        h.lo, h.hi, h.west, h.east = lo + h.Y, hi + h.Y, west, east
        return new

    def _unpack(self, h, f):
        """Puts up a storey at once, also one that open_steps() or sweep() are in the middle of."""
        key = (h.b['id'], f)
        h.awake |= 1 << f
        if self.packing and self.packing[0] == key:
            _, parts, n = self.packing
            self.packing = None
            for p in parts[:n]:
                _give(*p)
            self.awake[key] = parts
            return
        half = self.opening.pop(key, None) or self._open(h, f)
        mine = self.awake[key] = half[1]
        floor_y = h.kit.packs[f][1]
        for item in half[0]:
            p = self._put_up(h, item, floor_y)
            _give(*p)
            mine.append(p)
        for o in self._hung(h, f):
            q = _circle(o.x, o.z, o.w * 1.12 + LEAF_HALF, o.y, o.y + o.h)
            keys = _reach_keys(q)
            _give(self.door_cells, o, keys)
            mine.append((self.door_cells, o, keys))

    def _open(self, h, f):
        pack, y = h.kit.packs[f]
        if pack is None:                 # a flat was furnished anew
            pack = self._section(h.b, *h.kit.doors[f], h.Y, [])
            h.kit.packs[f] = (pack, y)
        return [iter(marshal.loads(zlib.decompress(pack))), []]

    def open_steps(self, x, y, z):
        """Unpacks the storey around a point in small steps (a generator)."""
        for i in self.b_cells.get(floor(x) * _KEY + floor(z), ()):
            b = self.buildings[i]
            h = self.shells.get(b[0])
            if h is None or not h.kit.packs:
                continue
            lx = (x - h.X) * h.C - (z - h.Z) * h.S
            for f, (lo, hi, west, east) in enumerate(h.kit.spans):
                if not (lo <= y - h.Y < hi and west <= lx < east) or h.awake >> f & 1 or b[0] in self.absent:
                    continue
                key = (b[0], f)
                if self.packing and self.packing[0] == key:
                    continue
                half = self.opening.get(key)
                if half is None:
                    half = self.opening[key] = self._open(h, f)
                    yield
                floor_y = h.kit.packs[f][1]
                while self.opening.get(key) is half:
                    some = list(islice(half[0], 24))
                    for item in some:
                        p = self._put_up(h, item, floor_y)
                        _give(*p)
                        half[1].append(p)
                    if len(some) < 24:
                        self._unpack(h, f)
                    yield

    def _half(self, building_id):
        """Finishes what is under way in a house."""
        if self.packing and self.packing[0][0] == building_id:
            for p in self.packing[1][self.packing[2]:]:
                _take(*p)
            self.packing = None
        for key in [k for k in self.opening if k[0] == building_id]:
            self._unpack(self.shells[building_id], key[1])

    def wake(self, building_id):
        """Unpacks a house. -> True when there was something to do."""
        h = self.shells.get(building_id)
        if h is None or building_id in self.absent:
            return False
        todo = [f for f in range(len(h.kit.packs)) if not h.awake >> f & 1]
        for f in todo:
            self._unpack(h, f)
        return bool(todo)

    def wake_near(self, building_id, storey, sections):
        """Unpacks a storey of a block in steps: these entrances and their neighbours."""
        h = self.shells[building_id]
        n = h.b['entrances']
        for e in sorted({k for e in sections for k in (e - 1, e, e + 1) if 0 <= k < n}):
            f = storey * n + e
            if building_id not in self.absent and not h.awake >> f & 1:
                self._unpack(h, f)
                yield

    def sleep(self, building_id, storey=None):
        """Packs a house or one of its storeys. Its doors stay as they are."""
        h = self.shells.get(building_id)
        if h is None:
            return
        self._half(building_id)
        for f in range(len(h.kit.packs)) if storey is None else (storey,):
            if h.awake >> f & 1:
                h.awake &= ~(1 << f)
                h.lo, h.hi = 1.0, 0.0
                for p in self.awake.pop((building_id, f)):
                    _take(*p)

    def sweep(self, spare=200):
        """Packs the storeys that nobody walks in, a bit at every call. Costs nothing while less than `spare` are unpacked."""
        if self.packing:
            key, parts, n = self.packing
            e = n + (40 if len(self.awake) < spare + 100 else 100)
            for p in parts[n:e]:
                _take(*p)
            self.packing = (key, parts, e) if e < len(parts) else None
            return
        if len(self.awake) <= spare or not self.lazy:
            return
        (bid, f), parts = self.awake.popitem(last=False)
        self.awake[(bid, f)] = parts
        h = self.shells[bid]
        if h.used >> f & 1:              # somebody was here since the last look
            h.used &= ~(1 << f)
            h.lo, h.hi = 1.0, 0.0
        else:
            h.awake &= ~(1 << f)
            h.lo, h.hi = 1.0, 0.0
            self.packing = ((bid, f), self.awake.pop((bid, f)), 0)

    def _hung(self, h, f):
        """Doors of a storey, hung on the first need."""
        have = h.doors.get(f)
        if have is None:
            have = h.doors[f] = []
            doors = h.kit.doors.get(f, ())
            if doors and type(doors) is tuple:     # a storey of a section of a block
                n, y = len(h.b['id']), h.Y
                doors = [{**d, 'id': d['id'][n:], 'y': d['y'] - y}
                         for d in block_list(h.b, 'doors', h.b.lib['templates'], (doors[0],), doors[1])
                         if doors[0] or d['kind'] not in ('entry', 'back')]
            for d in doors:
                o = self._door({**d, 'id': h.b['id'] + d['id'] if d['id'][:1] == '/' else d['id'], 'y': d['y'] + h.Y},
                               h.b['id'], h.X, h.Z, h.C, h.S, h.rot)
                have.append(o)
                if h.b['id'] not in self.absent:
                    self.doors[o.id] = o
        return have

    def _hang(self, building_id):
        """All doors of a house. -> True when there are new ones."""
        h = self.shells.get(building_id)
        if h is None or building_id in self.absent:
            return False
        n = len(self.doors)
        for f in h.kit.doors:
            self._hung(h, f)
        return len(self.doors) > n

    def _rooms(self, i, lv):
        """Rooms of a storey with their full ids."""
        bid = self.buildings[i][0]
        for src in self.shells[bid].kit.levels:
            if src[0] == lv[0] and src[3] is None:
                h = self.shells[bid]
                lv[3] = [(r['id'], *q) for r in block_level(h.b, lv[0], h.b.lib['templates'])['rooms'] for q in r['rects']]
            elif src[0] == lv[0]:
                lv[3] = [(bid + r[0] if r[0][:1] == '/' else r[0], *r[1:]) for r in src[3]]
        return lv[3]

    # ---------------------------------------------------------------- build
    @property
    def colliders(self):
        """Every collider that stands now. Slow: for tests and tools."""
        return list({id(q): q for cell in self.cells.values() for q in cell}.values())

    @colliders.setter
    def colliders(self, _):
        pass                     # derived from the cells

    def _add_marks(self, part, area):
        for f in part.get('forbid') or ():
            if f.get('shape') == 'poly':
                continue
            if f.get('shape') == 'circle':
                r = f['r']
                t = (2, f['x'], f['z'], r * r)
            else:
                rot = f.get('rotY') or 0.0
                t = (3, f['x'], f['z'], cos(rot), sin(rot), f['w'] / 2, f['d'] / 2)
            self._mark(t, _keys(f['x'], f['z'], r) if t[0] == 2 else _rect_keys(t), owner_of(f) or area)
        for b in part.get('buildings') or ():
            rot = b.get('rotY') or 0.0
            t = (3, b['x'], b['z'], cos(rot), sin(rot), b['w'] / 2, b['d'] / 2)
            self._mark(t, _rect_keys(t), b['id'])

    def _mark(self, t, keys, owner=None, on=True):
        if owner:
            self._land_of.setdefault(owner, []).append((t, keys))
        marks, land = self.marks, self.land
        one = (t,)
        for k in keys:
            m = marks.get(k)
            if on:
                m = one if m is None else m + one
            else:
                m = tuple(q for q in m or () if q is not t)
            if m:
                marks[k] = m
            else:
                marks.pop(k, None)
            if self._has(k):
                tests, hills = land.get(k) or ((), ())
                self._cell(k, (tests + one if tests else one) if on else tuple(q for q in tests if q is not t), hills)

    def _has(self, k):
        """Is there ground in the cell?"""
        iz = (k + _KEY // 2) % _KEY - _KEY // 2
        ix = (k - iz) // _KEY
        t = self.tiles.get((ix >> 6) * _KEY + (iz >> 6))
        return t is not None and t[(ix & 63) << 6 | iz & 63] > 0

    def _cell(self, k, tests, hills):
        iz = (k + _KEY // 2) % _KEY - _KEY // 2
        ix = (k - iz) // _KEY
        c = (ix >> 6) * _KEY + (iz >> 6)
        t = self.tiles.get(c)
        if t is None:
            t = self.tiles[c] = bytearray(4096)
        if tests or hills:
            v = (tests, hills)
            if len(tests) == 1 and not hills:        # most of them: keep one value for all cells of a house
                v = self._ones.setdefault(id(tests[0]), v)
                if v[0][0] is not tests[0]:
                    v = self._ones[id(tests[0])] = (tests, hills)
            self.land[k] = v
            t[(ix & 63) << 6 | iz & 63] = 2
        else:
            self.land.pop(k, None)
            t[(ix & 63) << 6 | iz & 63] = 1

    def _outline(self, poly):
        c = self._polys.get(id(poly))
        if c is None:
            rim = {}                 # by 64 m squares
            for k in _outline_cells(poly):
                iz = (k + _KEY // 2) % _KEY - _KEY // 2
                rim.setdefault(((k - iz) // _KEY >> 6, iz >> 6), []).append(k)
            c = self._polys[id(poly)] = (rim, _rows(poly), min(p[0] for p in poly) - 2, min(p[1] for p in poly) - 2,
                                         max(p[0] for p in poly) + 2, max(p[1] for p in poly) + 2)
        return c

    def _lay_land(self, rect, hill_list):
        """Ground inside of the island outline and outside of water, all of it or the cells of a rectangle."""
        edge = self.world.get('edge')
        if not edge:
            return
        if not rect:
            rect = (floor(min(p[0] for p in edge)) - 1, floor(min(p[1] for p in edge)) - 1,
                    floor(max(p[0] for p in edge)) + 2, floor(max(p[1] for p in edge)) + 2)
        x0, z0, x1, z1 = rect
        width = z1 - z0
        state = [bytearray(width) for _ in range(x1 - x0)]       # a column for every ix
        tests = {}
        for poly in [edge] + [f['poly'] for f in self.world.get('forbid') or () if f.get('shape') == 'poly']:
            rims, rows, bx0, bz0, bx1, bz1 = self._outline(poly)
            if bx0 >= x1 or bx1 <= x0 or bz0 >= z1 or bz1 <= z0:
                continue
            land = poly is edge
            keep = []                # what the outline comes near keeps its state and gets an exact test
            for sx in range(x0 >> 6, (x1 - 1 >> 6) + 1):
                for sz in range(z0 >> 6, (z1 - 1 >> 6) + 1):
                    for k in rims.get((sx, sz), ()):
                        iz = (k + _KEY // 2) % _KEY - _KEY // 2
                        ix = (k - iz) // _KEY
                        if x0 <= ix < x1 and z0 <= iz < z1:
                            keep.append((ix - x0, iz - z0, 1 if land else state[ix - x0][iz - z0]))
                            tests.setdefault(k, []).append((0 if land else 1,
                                                            tuple(e for e in rows.get(iz, ()) if max(e[0], e[2]) >= ix)))
            _spans(poly, state, x0, z0, width, b'\1' if land else b'\0')
            for a, b, v in keep:
                state[a][b] = v
        hills = {}
        for h in hill_list:
            v = (h['x'], h['z'], h['r'] * h['r'], h['h'])
            for k in _keys(h['x'], h['z'], h['r']):
                hills[k] = hills.get(k, ()) + (v,)
        for ix in range(x0, x1):
            col = state[ix - x0]
            iz = z0
            while iz < z1:           # pieces of 64 m squares
                n = min(z1, (iz >> 6) + 1 << 6) - iz
                piece = col[iz - z0:iz - z0 + n]
                if any(piece):
                    c = (ix >> 6) * _KEY + (iz >> 6)
                    t = self.tiles.get(c)
                    if t is None:
                        t = self.tiles[c] = bytearray(4096)
                    a = (ix & 63) << 6 | iz & 63
                    t[a:a + n] = piece
                iz += n
        marks = self.marks
        if len(marks) > (x1 - x0) * width:
            keys = [k for k in (ix * _KEY + iz for ix in range(x0, x1) for iz in range(z0, z1)) if k in marks]
        else:
            keys = list(marks)
        for k in {*keys, *tests, *hills}:
            iz = (k + _KEY // 2) % _KEY - _KEY // 2
            ix = (k - iz) // _KEY
            if x0 <= ix < x1 and z0 <= iz < z1 and state[ix - x0][iz - z0]:
                t = tests.get(k)
                m = marks.get(k, ())
                self._cell(k, tuple(t) + m if t else m, hills.get(k, ()))

    def _wipe(self, rect):
        """The ground of an area is forgotten."""
        x0, z0, x1, z1 = rect
        for sx in range(x0 >> 6, (x1 - 1 >> 6) + 1):
            for sz in range(z0 >> 6, (z1 - 1 >> 6) + 1):
                t = self.tiles.get(sx * _KEY + sz)
                if t is None:
                    continue
                for ix in range(max(x0, sx << 6), min(x1, sx + 1 << 6)):
                    for iz in range(max(z0, sz << 6), min(z1, sz + 1 << 6)):
                        i = (ix & 63) << 6 | iz & 63
                        if t[i] == 2:
                            self.land.pop(ix * _KEY + iz, None)
                        t[i] = 0
                if not any(t):
                    del self.tiles[sx * _KEY + sz]

    def _add_things(self, part, area):
        for c in part.get('colliders') or ():
            self._add_collider(c, 0.0, 0.0, 1.0, 0.0, 0.0, owner_of(c) or area)
        for s in part.get('supports') or ():
            self._add_support(s, 0.0, 0.0, 1.0, 0.0, 0.0, owner_of(s) or area)
        for b in part.get('buildings') or ():
            self._add_building(b)
        for b in part.get('buildings') or ():
            if b.get('initial') == 'plot':
                self.set_building(b['id'], False)

    def add_area(self, part):
        """Loads an area -> False when it is already here."""
        a = part['id']
        if a in self.areas:
            return False
        self._add_marks(part, '@' + a)
        if part.get('rect'):
            hills = {(h['x'], h['z'], h['r']): h for h in (*(self.world.get('hills') or ()), *(part.get('hills') or ()))}
            self._lay_land(part['rect'], hills.values())
        self._add_things(part, '@' + a)
        self.areas[a] = ([b['id'] for b in part.get('buildings') or ()], part.get('rect'))
        return True

    def drop_area(self, area):
        """Forgets an area with its ground, houses and things, or a single building of the world."""
        if area not in self.areas and area not in self.b_index:
            return False
        ids, rect = self.areas.pop(area, None) or ([area], None)
        for o in (*ids, '@' + area):
            self.set_building(o, False)
            self.absent.discard(o)
            self._parts.pop(o, None)
            self.shells.pop(o, None)
            self.kits.pop(('own', o), None)
            self._land_of.pop(o, None)
            i = self.b_index.pop(o, None)
            if i is not None:
                self.buildings[i] = None
        if rect:
            self._wipe(rect)
        if len(self._ones) > 5000:
            self._ones = {}
        return True

    def _add_collider(self, c, X, Z, C, S, rot, owner=None):
        x = X + c['x'] * C + c['z'] * S
        z = Z - c['x'] * S + c['z'] * C
        if c.get('t') == 'c':
            q = _circle(x, z, c['r'], c['y0'], c['y1'])
        else:
            a = (c.get('rotY') or 0.0) + rot
            q = _box(x, z, c['hw'], c['hd'], cos(a), sin(a), c['y0'], c['y1'])
        self._put(self.cells, q, _reach_keys(q), owner)

    def _put(self, cells, item, keys, owner):
        _give(cells, item, keys)
        if owner:
            self._parts.setdefault(owner, []).append((cells, item, keys))

    def set_building(self, building_id, present):
        """Puts a building on its lot or clears the lot. -> True when something changed."""
        if building_id not in self.b_index and building_id not in self._parts and building_id not in self._land_of \
                or present == (building_id not in self.absent):
            return False
        self.sleep(building_id)
        for cells, item, keys in self._parts.get(building_id, ()):
            if not present:
                _take(cells, item, keys)
                continue
            _give(cells, item, keys)
        h = self.shells.get(building_id)
        for o in [o for f in h.doors.values() for o in f] if h else ():
            if present:
                o.open = 0.0
                o.solid = True
                self.doors[o.id] = o
            else:
                self.doors.pop(o.id, None)
        for t, keys in self._land_of.get(building_id, ()):
            self._mark(t, keys, None, present)
        if present:
            self.absent.discard(building_id)
            if not self.lazy:
                self.wake(building_id)
        else:
            self.absent.add(building_id)
        return True

    def _add_support(self, s, X, Z, C, S, rot, owner=None):
        _, sx, sz, hw, hd, a, k, y, v = _local(s, 1, 0.0)
        a += rot
        # 0:x 1:z 2:hw 3:hd 4:cos 5:sin 6:kind 7:y 8:delta
        q = (X + sx * C + sz * S, Z - sx * S + sz * C, hw, hd, cos(a), sin(a), k, y, v)
        self._put(self.sup_cells, q, _sup_keys(q), owner)

    def _add_building(self, b):
        kit = self._kit(b)
        h = Shell()
        h.b = b
        h.kit = kit
        h.X, h.Y, h.Z = b['x'], b.get('y') or 0.0, b['z']
        h.rot = b.get('rotY') or 0.0
        h.C, h.S = cos(h.rot), sin(h.rot)
        h.lo, h.hi, h.west, h.east = 1.0, 0.0, 0.0, 0.0
        h.awake = h.used = 0
        h.doors = {}
        bid = b['id']
        self.shells[bid] = h
        for item in kit.shell:
            self._put(*self._put_up(h, item), bid)
        h.box = None
        if kit.packs:                # seen only by ground(): somebody comes in
            x, z, hw, hd = kit.box
            h.box = (h.X + x * h.C + z * h.S, h.Z - x * h.S + z * h.C, hw, hd, h.C, h.S, 9, 0.0, h)
            self._put(self.sup_cells, h.box, _sup_keys(h.box), bid)
        levels = [[lv[0], lv[1] + h.Y, lv[2], None, lv[4] + h.Y] for lv in kit.levels]
        i = next((k for k, q in enumerate(self.buildings) if q is None), len(self.buildings))
        self.buildings[i:i + 1] = [(bid, h.X, h.Z, h.C, h.S, levels, b)]
        self.b_index[bid] = i
        x, z, hw, hd = kit.box
        t = (3, h.X + x * h.C + z * h.S, h.Z - x * h.S + z * h.C, h.C, h.S, hw + 0.3, hd + 0.3)
        self._put(self.b_cells, i, _rect_keys(t), bid)
        for o in self._hung(h, None):
            q = _circle(o.x, o.z, o.w * 1.12 + LEAF_HALF, o.y, o.y + o.h)
            self._put(self.door_cells, o, _reach_keys(q), bid)
        if not self.lazy:
            self.wake(bid)

    @staticmethod
    def _door(d, bid, X, Z, C, S, rot):
        o = Door()
        o.id = d['id']
        o.b = bid
        o.level = d.get('level') or 0
        o.kind = d.get('kind') or 'room'
        o.style = d.get('style') or 'panel'
        o.x = X + d['x'] * C + d['z'] * S
        o.z = Z - d['x'] * S + d['z'] * C
        o.y = d['y']
        o.rot = (d.get('rotY') or 0.0) + rot
        o.c = c = cos(o.rot)
        o.s = s = sin(o.rot)
        o.w = w = d['w']
        o.h = d['h']
        o.open = 0.0
        o.solid = True
        y0 = o.y
        y1 = o.y + o.h
        o.closed = (_box(o.x, o.z, w / 2, LEAF_HALF, c, s, y0, y1),)
        hinge = -1 if (d.get('hinge') or -1) < 0 else 1
        swing = -1 if (d.get('swing') or 1) < 0 else 1
        leaves = []
        for h, lw in (((-1, w / 2), (1, w / 2)) if o.style == 'double' else ((hinge, w),)):
            # leaf direction from the hinge, door space
            ux = -h * cos(DOOR_ANGLE)
            uz = swing * sin(DOOR_ANGLE)
            lx = h * w / 2 + ux * lw / 2
            lz = uz * lw / 2
            leaves.append(_box(o.x + lx * c + lz * s, o.z - lx * s + lz * c, lw / 2, LEAF_HALF,
                               ux * c + uz * s, ux * s - uz * c, y0, y1))
        o.leaves = tuple(leaves)
        return o

    # ---------------------------------------------------------------- queries
    def height(self, x, z):
        """Relief of the land: bilinear between the nodes of the height grid."""
        x0, z0, step, nx, nz, h = self.relief
        u = (x - x0) / step
        v = (z - z0) / step
        i = min(max(floor(u), 0), nx - 2)
        j = min(max(floor(v), 0), nz - 2)
        k = j * nx + i
        a = h[k]
        b = h[k + 1]
        c = h[k + nx]
        d = h[k + nx + 1]
        if a == b == c == d:
            return a * 0.01
        u = min(max(u - i, 0.0), 1.0)
        v = min(max(v - j, 0.0), 1.0)
        return ((a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v) * 0.01

    def set_real_zone(self, rz):
        self.real_zone = _real_zone(rz)

    def terrain(self, x, z):
        """Height of walkable terrain, None in water, under houses and outside of the island."""
        ix = floor(x)
        iz = floor(z)
        t = self.land.get(ix * _KEY + iz)
        if t is None:
            t = self.tiles.get((ix >> 6) * _KEY + (iz >> 6))
            if t is None or not t[(ix & 63) << 6 | iz & 63]:
                rz = self.real_zone
                if rz is not None and rz[0] <= x <= rz[2] and rz[1] <= z <= rz[3]:
                    return rz[4]
                return None
            return self.height(x, z) if self.relief else 0.0
        for q in t[0]:
            k = q[0]
            if k == 0:
                if not _odd(x, z, q[1]):
                    return None
            elif k == 1:
                if _odd(x, z, q[1]):
                    return None
            elif k == 2:
                dx = x - q[1]
                dz = z - q[2]
                if dx * dx + dz * dz < q[3]:
                    return None
            else:
                dx = x - q[1]
                dz = z - q[2]
                if abs(dx * q[3] - dz * q[4]) < q[5] and abs(dx * q[4] + dz * q[3]) < q[6]:
                    return None
        y = self.height(x, z) if self.relief else 0.0
        for q in t[1]:
            dx = x - q[0]
            dz = z - q[1]
            k = 1 - (dx * dx + dz * dz) / q[2]
            if k > 0:
                y += q[3] * k * k
        return y

    def ground(self, x, z, y):
        """Height of the highest surface reachable by a step from height y, or None."""
        top = y + STEP_UP
        best = None
        for q in self.sup_cells.get(floor(x) * _KEY + floor(z), ()):
            dx = x - q[0]
            dz = z - q[1]
            lx = dx * q[4] - dz * q[5]
            if lx > q[2] + SEAM or lx < -q[2] - SEAM:
                continue
            lz = dx * q[5] + dz * q[4]
            hd = q[3]
            if lz > hd + SEAM or lz < -hd - SEAM:
                continue
            h = q[7]
            k = q[6]
            if k == 9:                       # somebody walks in a house
                k = q[8]
                if (y < k.lo or y >= k.hi or lx < k.west or lx >= k.east) and self._look(k, y, lx):
                    return self.ground(x, z, y)
                continue
            if k:
                lz = -1.0 if lz < -hd else 1.0 if lz > hd else lz / hd
                h += q[8] * (lz + 1) / 2 if k == 1 else q[8] * (1 - lz * lz)
            if h <= top and (best is None or h > best):
                best = h
        t = self.terrain(x, z)
        if t is not None and t <= top and (best is None or t > best):
            best = t
        return best

    def _near(self, x, z, r):
        """Colliders and door leaves that can matter within CHUNK of the point."""
        key = floor(x) * _KEY + floor(z)
        m = r + CHUNK + 0.3
        out = []
        for q in self.cells.get(key, ()):
            dx = x - q[0]
            dz = z - q[1]
            k = q[8] + m
            if dx * dx + dz * dz < k * k:
                out.append(q)
        for o in self.door_cells.get(key, ()):
            out.extend(o.closed if o.solid else o.leaves)
        return out

    def can_stand(self, x, z, y, r=BODY_R):
        g = self.ground(x, z, y)
        if g is None or y - g > MAX_DROP:
            return False
        lo = g + LIFT
        hi = g + BODY_H
        for q in self._near(x, z, r):
            if q[7] > lo and q[6] < hi and _dist(q, x, z) < r - EPS:
                return False
        return True

    def locate(self, x, y, z):
        """(building_id | None, level, room_id | None). A storey reaches up to half a metre below the next floor: whoever is
        on the stairs or on a table is still on the lower one. The last storey has no end above."""
        best = (0, None, 0)          # (2 inside of the outline | 1 on a balcony, building, level)
        for i in self.b_cells.get(floor(x) * _KEY + floor(z), ()):
            bid, X, Z, C, S, levels, _ = self.buildings[i]
            dx = x - X
            dz = z - Z
            lx = dx * C - dz * S
            lz = dx * S + dz * C
            cur = None
            for lv in levels:
                if cur is None or y >= lv[1] - 0.5 and y >= (cur[1] + lv[1]) / 2:
                    cur = lv
            if cur is None or y < cur[1] - 0.5:          # below the house
                continue
            for r in cur[3] if cur[3] is not None else self._rooms(i, cur):
                if r[1] <= lx <= r[3] and r[2] <= lz <= r[4]:
                    return bid, cur[0], r[0]
            # balconies and roof terraces belong to the house, porches do not
            if cur[2] and point_in_poly(lx, lz, cur[2]):
                k = 2
            elif cur is not levels[0] and self._hangs(cur[2], lx, lz, x, y, z):
                k = 1
            else:
                continue
            if k > best[0] or k == best[0] and bid < best[1]:       # houses that stand wall to wall
                best = k, bid, cur[0]
        return best[1], best[2], None

    def _hangs(self, outline, lx, lz, x, y, z):
        """A place near the walls and high above the street."""
        if outline and not (min(p[0] for p in outline) - 3.5 < lx < max(p[0] for p in outline) + 3.5
                            and min(p[1] for p in outline) - 3.5 < lz < max(p[1] for p in outline) + 3.5):
            return False
        t = self.terrain(x, z)
        return t is None or y > t + 1.0

    def to_world(self, building_id, lx, lz, rot=0.0):
        _, X, Z, C, S, _, b = self.buildings[self.b_index[building_id]]
        return X + lx * C + lz * S, Z - lx * S + lz * C, rot + (b.get('rotY') or 0.0)

    def set_door(self, door_id, open01):
        o = self.doors.get(door_id)
        if o is not None:
            o.open = open01
            o.solid = open01 < DOOR_OPEN

    def doors_near(self, x, y, z, r):
        """Door ids within r metres on the same storey, nearest first."""
        self.ground(x, z, y)             # the storey may be packed
        out = []
        for ix in range(floor(x - r), floor(x + r) + 1):
            for iz in range(floor(z - r), floor(z + r) + 1):
                for o in self.door_cells.get(ix * _KEY + iz, ()):
                    # a door is listed in many cells: count it only in its own
                    if floor(o.x) == ix and floor(o.z) == iz and abs(o.y - y) < 1.2:
                        dx = o.x - x
                        dz = o.z - z
                        d = sqrt(dx * dx + dz * dz)
                        if d <= r:
                            out.append((d, o.id))
        out.sort()
        return [i for _, i in out]

    def line_clear(self, x0, y0, z0, x1, y1, z1, r=0.0, doors=True):
        """True when the straight 3D segment (thickened by r <= 0.5 in plan) hits no collider or closed door."""
        dx = x1 - x0
        dz = z1 - z0
        dy = y1 - y0
        n = floor(sqrt(dx * dx + dz * dz) / 0.5) + 1
        self.ground(x0, z0, y0)
        self.ground(x1, z1, y1)
        prev = None
        for i in range(n + 1):
            t = i / n
            key = floor(x0 + dx * t) * _KEY + floor(z0 + dz * t)
            if key == prev:
                continue
            prev = key
            for q in self.cells.get(key, ()):
                if _segment_hits(q, x0, y0, z0, dx, dy, dz, r):
                    return False
            if doors:
                for o in self.door_cells.get(key, ()):
                    for q in o.closed if o.solid else o.leaves:
                        if _segment_hits(q, x0, y0, z0, dx, dy, dz, r):
                            return False
        return True

    # ---------------------------------------------------------------- movement
    def headroom(self, x, y, z, r=BODY_R):
        """How high the feet may rise above y before the head meets a beam, a lintel, a floor or the ceiling."""
        top = y + 9.0 + HEAD
        lo = y + BODY_H
        for q in self._near(x, z, r):
            if lo <= q[6] < top and _dist(q, x, z) < r - 0.02:
                top = q[6]
        key = floor(x) * _KEY + floor(z)
        for q in self.sup_cells.get(key, ()):
            if q[6] == 9:
                continue
            if q[7] + max(q[8], 0.0) - SLAB < lo:
                continue
            dx = x - q[0]
            dz = z - q[1]
            lx = dx * q[4] - dz * q[5]
            lz = dx * q[5] + dz * q[4]
            if abs(lx) > q[2] or abs(lz) > q[3]:
                continue
            h = q[7] - SLAB
            if q[6]:
                lz /= q[3]
                h += q[8] * (lz + 1) / 2 if q[6] == 1 else q[8] * (1 - lz * lz)
            if lo <= h < top:
                top = h
        for i in self.b_cells.get(key, ()):
            _, X, Z, C, S, levels, _ = self.buildings[i]
            if not levels:
                continue
            lv = levels[-1]
            dx = x - X
            dz = z - Z
            if lv[4] < top and lv[2] and point_in_poly(dx * C - dz * S, dx * S + dz * C, lv[2]):
                top = lv[4]
        return max(0.0, top - y - HEAD)

    def step(self, j, x, y, z, vx, vz, dt, r=BODY_R, bodies=(), can=True):
        """One frame of walking and jumping with the wished velocity -> (x, y, z, hit, TOOK_OFF | LANDED flags)."""
        ev = 0
        air = j.h > 0 or j.v > 0
        if air:
            j.coyote -= dt
        else:
            j.coyote = JUMP_COYOTE
            j.vx = vx
            j.vz = vz
        if j.want > 0 and j.rest <= 0 and j.coyote > 0 and can:
            j.want = 0.0
            j.coyote = 0.0
            j.v = JUMP_V
            air = True
            ev = TOOK_OFF
        j.want -= dt
        j.rest -= dt
        if air:
            ax = vx - j.vx
            az = vz - j.vz
            a = sqrt(ax * ax + az * az)
            k = AIR_ACC * dt
            k = 1.0 if a <= k else k / a
            j.vx += ax * k
            j.vz += az * k
        nx, ny, nz, hit = self.move(x, y, z, j.vx * dt, j.vz * dt, r, bodies)
        if not air:
            if y - ny > FALL_MIN:
                j.h = y - ny
                j.v = 0.0
            return nx, ny, nz, hit, ev
        if hit and dt > 0:               # a wall takes the speed that was not used
            j.vx = (nx - x) / dt
            j.vz = (nz - z) / dt
        j.h += y - ny + j.v * dt - JUMP_G * dt * dt / 2
        j.v -= JUMP_G * dt
        if j.h > 0:
            room = self.headroom(nx, ny, nz, r)
            if j.h > room:
                j.h = room
                j.v = min(j.v, 0.0)
        if j.h <= 0:
            j.h = 0.0
            if j.v <= 0:
                j.impact = -j.v
                j.v = 0.0
                j.rest = JUMP_REST
                ev |= LANDED
        return nx, ny, nz, hit, ev

    def spread(self, x, y, z, dt, r=BODY_R, bodies=()):
        """Standing in somebody else: drift apart softly, never through walls -> (x, y, z)."""
        px = pz = 0.0
        for b in bodies:
            q = body_shape(b)
            if q[7] <= y + LIFT or q[6] >= y + BODY_H:
                continue
            d = r - _dist(q, x, z)
            if d <= 0.01:
                continue
            ax, az = _push(q, x, z, r)
            ax -= x
            az -= z
            a = sqrt(ax * ax + az * az)
            if a > 1e-9:
                k = min(d, 0.3) / a
                px += ax * k
                pz += az * k
        a = sqrt(px * px + pz * pz)
        if a < 1e-9:
            return x, y, z
        k = min(a * min(1.0, 8.0 * dt), SPREAD * dt) / a
        p = self.move(x, y, z, px * k, pz * k, r)
        return p[0], p[1], p[2]

    def move(self, x, y, z, dx, dz, r=BODY_R, bodies=()):
        """Walks by (dx, dz) with sliding -> (x, y, z, hit)."""
        g = self.ground(x, z, y)
        lost = g is None                 # teleported into nowhere: let it walk out
        if not lost:
            y = g
        length = sqrt(dx * dx + dz * dz)
        if length < 1e-9:
            return x, y, z, False
        n = int(length / SUBSTEP - 1e-9) + 1
        sx = dx / n
        sz = dz / n
        hit = False
        extra = [body_shape(b) for b in bodies] if bodies else None
        near = ()
        left = 0
        for _ in range(n):
            if left == 0:
                near = self._near(x, z, r)
                if extra:
                    m = r + CHUNK + 0.3
                    for q in extra:
                        ax = x - q[0]
                        az = z - q[1]
                        k = q[8] + m
                        if ax * ax + az * az < k * k:
                            near.append(q)
                left = 3
            left -= 1
            p = self._step(x, y, z, sx, sz, r, near, lost)
            if p is None:
                hit = True
                for c, s in _TURNS:
                    p = self._step(x, y, z, sx * c - sz * s, sx * s + sz * c, r, near, lost)
                    if p is not None:
                        break
                else:
                    break
            elif abs(p[0] - x - sx) + abs(p[2] - z - sz) > 1e-6:
                hit = True
            x, y, z, lost = p
        return x, y, z, hit

    def _step(self, x, y, z, dx, dz, r, near, lost):
        nx = x + dx
        nz = z + dz
        lo = y + LIFT
        hi = y + BODY_H
        reach = r + 0.35
        act = None
        for q in near:
            if q[7] <= lo or q[6] >= hi:
                continue
            d = _dist(q, x, z)
            if d >= reach or d <= 0:     # centre inside: any way out is good
                continue
            if act is None:
                act = []
            act.append((d, q, r if d >= r - 0.001 else d))
        if act:
            if len(act) > 1:
                act.sort()               # nearest first: the result does not depend on the order of loading
            for _ in range(5):
                moved = False
                for _, q, e in act:
                    if _dist(q, nx, nz) < e - 1e-9:
                        nx, nz = _push(q, nx, nz, e)
                        moved = True
                if not moved:
                    break
            else:
                for _, q, e in act:
                    if _dist(q, nx, nz) < e - EPS:
                        return None
            ax = nx - x
            az = nz - z
            # never thrown away from the way it goes, never backwards
            if ax * ax + az * az > 0.0225 or ax * dx + az * dz < -1e-9:
                return None
        g = self.ground(nx, nz, y)
        if g is None:
            return (nx, y, nz, True) if lost else None
        if y - g > MAX_DROP:
            return None
        if g != y:
            # another height may meet other colliders (rails, beams)
            nlo = g + LIFT
            nhi = g + BODY_H
            for q in near:
                if q[7] > nlo and q[6] < nhi and (q[7] <= lo or q[6] >= hi):
                    d = _dist(q, nx, nz)
                    if d < r - 0.001 and d < _dist(q, x, z) - EPS:
                        return None
        return nx, g, nz, False


def _spans_of(ys):
    """Heights of a body that needs each storey unpacked, stairs from below and the ceiling included."""
    return [(y - 2.7 if i else -1e9, ys[i + 1] + 0.5 if i + 1 < len(ys) else 1e9, -1e9, 1e9) for i, y in enumerate(ys)]


def _local(q, table, Y):
    """A collider (0, x, z, hw | -1, hd | r, rot, y0, y1) or a support (1, x, z, hw, hd, rot, kind, y, delta), y above Y."""
    if table == 0:
        if q.get('t') == 'c':
            return 0, q['x'], q['z'], -1.0, q['r'], 0.0, q['y0'] - Y, q['y1'] - Y
        return 0, q['x'], q['z'], q['hw'], q['hd'], q.get('rotY') or 0.0, q['y0'] - Y, q['y1'] - Y
    kind = q.get('kind') or 'flat'
    k, v = (1, q['y1'] - q['y']) if kind == 'ramp' else (2, q.get('rise') or 0.0) if kind == 'arch' else (0, 0.0)
    return 1, q['x'], q['z'], q['hw'], q['hd'], q.get('rotY') or 0.0, k, q['y'] - Y, v


def _give(cells, item, keys):
    """Adds an item to a cell table. Cells hold tuples: the same one for all cells where the item is alone."""
    one = (item,)
    for k in keys:
        c = cells.get(k)
        cells[k] = one if c is None else c + one


def _take(cells, item, keys):
    """Removes an item from a cell table."""
    number = type(item) is int
    for k in keys:
        if len(cells[k]) == 1:
            del cells[k]
            continue
        left = tuple(q for q in cells[k] if (q != item if number else q is not item))
        if left:
            cells[k] = left
        else:
            del cells[k]


def _reach_keys(q):
    """Hash cells that a collider can be felt from."""
    if q[2] < 0:
        ex = ez = q[3] + INFLATE
    else:
        ex = abs(q[2] * q[4]) + abs(q[3] * q[5]) + INFLATE
        ez = abs(q[2] * q[5]) + abs(q[3] * q[4]) + INFLATE
    zs = range(floor(q[1] - ez), floor(q[1] + ez) + 1)
    if abs(q[4] * q[5]) < 0.05 or q[8] < 0.5:         # nothing to win by looking at every cell
        return array('i', [k + iz for k in range(floor(q[0] - ex) * _KEY, floor(q[0] + ex) * _KEY + 1, _KEY) for iz in zs])
    return array('i', [ix * _KEY + iz for ix in range(floor(q[0] - ex), floor(q[0] + ex) + 1) for iz in zs
                       if _dist(q, ix + 0.5, iz + 0.5) <= INFLATE + 0.7072])


def _sup_keys(q):
    ex = abs(q[2] * q[4]) + abs(q[3] * q[5]) + SEAM
    ez = abs(q[2] * q[5]) + abs(q[3] * q[4]) + SEAM
    return array('i', [ix * _KEY + iz for ix in range(floor(q[0] - ex), floor(q[0] + ex) + 1)
                       for iz in range(floor(q[1] - ez), floor(q[1] + ez) + 1) if _dist(q, ix + 0.5, iz + 0.5) <= 0.72])


def _within(q, poly, pad):
    """Is a box or a support completely inside of the outline, at least pad away from it (at eight points)?"""
    c, s = cos(q.get('rotY') or 0.0), sin(q.get('rotY') or 0.0)
    hw, hd = (q['r'], q['r']) if q.get('t') == 'c' else (q['hw'], q['hd'])
    hw += pad
    hd += pad
    return all(point_in_poly(q['x'] + a * hw * c + b * hd * s, q['z'] - a * hw * s + b * hd * c, poly)
               for a in (-1, 0, 1) for b in (-1, 0, 1))


def _real_zone(rz):
    if not rz:
        return None
    if isinstance(rz, dict):
        b = rz.get('bounds')
        if not b or len(b) < 4:
            return None
        return (float(b[0]), float(b[1]), float(b[2]), float(b[3]), float(rz.get('y', 0.0)))
    if len(rz) >= 5:
        return (float(rz[0]), float(rz[1]), float(rz[2]), float(rz[3]), float(rz[4]))
    return None


def _relief(r):
    """{x0, z0, step, nx, nz, h: [centimetres, rows along x]} -> tuple, None when the land is flat."""
    if not r or not any(r['h']):
        return None
    return r['x0'], r['z0'], r['step'], r['nx'], r['nz'], array('h', r['h'])


def _keys(x, z, r):
    """Cells of the square around a point."""
    return array('i', [ix * _KEY + iz for ix in range(floor(x - r), floor(x + r) + 1)
                       for iz in range(floor(z - r), floor(z + r) + 1)])


def _rect_keys(t):
    """Cells that a rectangular test (3, x, z, cos, sin, hw, hd) can matter in."""
    q = (t[1], t[2], t[5], t[6], t[3], t[4])
    ex = abs(q[2] * q[4]) + abs(q[3] * q[5])
    ez = abs(q[2] * q[5]) + abs(q[3] * q[4])
    return array('i', [ix * _KEY + iz for ix in range(floor(q[0] - ex), floor(q[0] + ex) + 1)
                       for iz in range(floor(q[1] - ez), floor(q[1] + ez) + 1) if _dist(q, ix + 0.5, iz + 0.5) <= 0.7072])


def _outline_cells(poly):
    line = set()
    x1, z1 = poly[-1][0], poly[-1][1]
    for p in poly:
        x0, z0 = p[0], p[1]
        n = int(max(abs(x1 - x0), abs(z1 - z0)) / 0.5) + 1
        for i in range(n + 1):
            line.add(floor(x0 + (x1 - x0) * i / n) * _KEY + floor(z0 + (z1 - z0) * i / n))
        x1, z1 = x0, z0
    return {k + a + b for k in line for a in (-_KEY, 0, _KEY) for b in (-1, 0, 1)}


def _spans(poly, state, x0, z0, width, v):
    """Writes v into the cells whose centre is inside of the polygon. state: columns of a rectangle at x0, z0."""
    cross = [[] for _ in state]
    n = len(state)
    bx, bz = poly[-1][0], poly[-1][1]
    for p in poly:
        ax, az = p[0], p[1]
        lo, hi = (ax, bx) if ax < bx else (bx, ax)
        for i in range(max(0, floor(lo - 0.5) - x0), min(n - 1, floor(hi + 0.5) - x0) + 1):
            x = x0 + i + 0.5
            if (ax > x) != (bx > x):
                cross[i].append((bz - az) * (x - ax) / (bx - ax) + az)
        bx, bz = ax, az
    for i, zs in enumerate(cross):
        zs.sort()
        for j in range(0, len(zs) - 1, 2):
            a = max(0, floor(zs[j] + 0.5) - z0)            # first centre behind the crossing
            b = min(width, floor(zs[j + 1] + 0.5) - z0)
            if b > a:
                state[i][a:b] = v * (b - a)


def _segment_hits(q, x0, y0, z0, dx, dy, dz, r):
    ox = x0 - q[0]
    oz = z0 - q[1]
    if q[2] < 0:
        rad = q[3] + r
        a = dx * dx + dz * dz
        c = ox * ox + oz * oz - rad * rad
        if a < 1e-12:
            if c >= 0:
                return False
            t0 = 0.0
            t1 = 1.0
        else:
            b = ox * dx + oz * dz
            k = b * b - a * c
            if k <= 0:
                return False
            k = sqrt(k)
            t0 = (-b - k) / a
            t1 = (-b + k) / a
    else:
        c = q[4]
        s = q[5]
        t0 = 0.0
        t1 = 1.0
        for o, d, h in ((ox * c - oz * s, dx * c - dz * s, q[2] + r), (ox * s + oz * c, dx * s + dz * c, q[3] + r)):
            if abs(d) < 1e-12:
                if abs(o) >= h:
                    return False
                continue
            a = (-h - o) / d
            b = (h - o) / d
            if a > b:
                a, b = b, a
            if a > t0:
                t0 = a
            if b < t1:
                t1 = b
    if t0 < 0:
        t0 = 0.0
    if t1 > 1:
        t1 = 1.0
    if t0 >= t1:
        return False
    a = y0 + dy * t0
    b = y0 + dy * t1
    if a > b:
        a, b = b, a
    return b > q[6] and a < q[7]
