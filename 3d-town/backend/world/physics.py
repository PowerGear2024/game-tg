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
* jumping: one Jump per body, step() instead of move(). (x, y, z) stays the point on the ground, jump.h is the height
  of the feet above it. Collisions always use the ground point, so a jump opens no way that walking does not have:
  nothing taller than a kerb is ever crossed and no roof reached. Draw the body at y + jump.h, never pass that to move().
"""
from math import sqrt, sin, cos, floor, pi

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


class Physics:
    def __init__(self, world):
        self.world = world
        self.colliders = []      # every static collider, world space
        self.cells = {}          # key -> [collider]
        self.sup_cells = {}      # key -> [support]
        self.land = {}           # key -> None (plain flat land) | (tests, hills)
        self.b_cells = {}        # key -> [building index]
        self.doors = {}
        self.door_cells = {}
        self.buildings = []      # (id, X, Z, cos, sin, levels, building)
        self.b_index = {}
        self.absent = set()
        self._parts = {}         # building id -> [(cell table, item, keys)], everything that goes with it
        self._doors = {}         # building id -> [Door]
        self._land_of = {}       # building id -> [(test, keys)]
        self._build_land()
        for c in world.get('colliders') or ():
            self._add_collider(c, 0.0, 0.0, 1.0, 0.0, 0.0, owner_of(c))
        for s in world.get('supports') or ():
            self._add_support(s, 0.0, 0.0, 1.0, 0.0, 0.0, owner_of(s))
        for b in world.get('buildings') or ():
            self._add_building(b)
        for b in world.get('buildings') or ():
            if b.get('initial') == 'plot':
                self.set_building(b['id'], False)

    # ---------------------------------------------------------------- build
    def _build_land(self):
        w = self.world
        edge = w.get('edge')
        land = self.land
        if not edge:
            return
        tests = {}

        def outline_cells(poly):
            out = set()
            x1, z1 = poly[-1][0], poly[-1][1]
            for p in poly:
                x0, z0 = p[0], p[1]
                n = int(max(abs(x1 - x0), abs(z1 - z0)) / 0.5) + 1
                for i in range(n + 1):
                    fx = floor(x0 + (x1 - x0) * i / n)
                    fz = floor(z0 + (z1 - z0) * i / n)
                    for ix in (fx - 1, fx, fx + 1):
                        for iz in (fz - 1, fz, fz + 1):
                            out.add((ix, iz))
                x1, z1 = x0, z0
            return out

        def fill(poly):
            """(cells entirely inside, cells touched by the outline)"""
            rim = outline_cells(poly)
            full = []
            zs = [p[1] for p in poly]
            n = len(poly)
            for iz in range(floor(min(zs)), floor(max(zs)) + 1):
                z = iz + 0.5
                xs = []
                for i in range(n):
                    x0, z0 = poly[i][0], poly[i][1]
                    x1, z1 = poly[i - 1][0], poly[i - 1][1]
                    if (z0 > z) != (z1 > z):
                        xs.append((x1 - x0) * (z - z0) / (z1 - z0) + x0)
                xs.sort()
                for i in range(0, len(xs) - 1, 2):
                    for ix in range(floor(xs[i]), floor(xs[i + 1]) + 1):
                        if xs[i] <= ix + 0.5 <= xs[i + 1] and (ix, iz) not in rim:
                            full.append((ix, iz))
            return full, rim

        full, rim = fill(edge)
        inside = set(full)
        inside.update(rim)
        rows = _rows(edge)
        for c in rim:
            tests[c] = [(0, [e for e in rows.get(c[1], ()) if max(e[0], e[2]) >= c[0]])]

        for f in w.get('forbid') or ():
            shape = f.get('shape')
            if shape == 'poly':
                gone, rim = fill(f['poly'])
                inside.difference_update(gone)
                rows = _rows(f['poly'])
                for c in rim:            # polygons (water) never belong to a building
                    tests.setdefault(c, []).append((1, [e for e in rows.get(c[1], ()) if max(e[0], e[2]) >= c[0]]))
                continue
            if shape == 'circle':
                r = f['r']
                t = (2, f['x'], f['z'], r * r)
            else:
                rot = f.get('rotY') or 0.0
                t = (3, f['x'], f['z'], cos(rot), sin(rot), f['w'] / 2, f['d'] / 2)
                r = sqrt(t[5] * t[5] + t[6] * t[6])
            keys = _aabb_cells(f['x'], f['z'], r)
            for c in keys:
                tests.setdefault(c, []).append(t)
            if owner_of(f):
                self._land_of.setdefault(owner_of(f), []).append((t, keys))
        for b in w.get('buildings') or ():
            rot = b.get('rotY') or 0.0
            t = (3, b['x'], b['z'], cos(rot), sin(rot), b['w'] / 2, b['d'] / 2)
            keys = _aabb_cells(b['x'], b['z'], sqrt(t[5] * t[5] + t[6] * t[6]))
            for c in keys:
                tests.setdefault(c, []).append(t)
            self._land_of.setdefault(b['id'], []).append((t, keys))
        hills = {}
        for h in w.get('hills') or ():
            for c in _aabb_cells(h['x'], h['z'], h['r']):
                hills.setdefault(c, []).append((h['x'], h['z'], h['r'] * h['r'], h['h']))
        for c in inside:
            t = tests.get(c)
            h = hills.get(c)
            land[c[0] * _KEY + c[1]] = None if t is None and h is None else (tuple(t or ()), tuple(h or ()))

    def _add_collider(self, c, X, Z, C, S, rot, owner=None):
        x = X + c['x'] * C + c['z'] * S
        z = Z - c['x'] * S + c['z'] * C
        if c.get('t') == 'c':
            q = _circle(x, z, c['r'], c['y0'], c['y1'])
        else:
            a = (c.get('rotY') or 0.0) + rot
            q = _box(x, z, c['hw'], c['hd'], cos(a), sin(a), c['y0'], c['y1'])
        self.colliders.append(q)
        self._register(self.cells, q, q, owner)

    def _register(self, cells, q, item, owner=None):
        if q[2] < 0:
            ex = ez = q[3] + INFLATE
        else:
            ex = abs(q[2] * q[4]) + abs(q[3] * q[5]) + INFLATE
            ez = abs(q[2] * q[5]) + abs(q[3] * q[4]) + INFLATE
        keys = [ix * _KEY + iz for ix in range(floor(q[0] - ex), floor(q[0] + ex) + 1)
                for iz in range(floor(q[1] - ez), floor(q[1] + ez) + 1)
                if _dist(q, ix + 0.5, iz + 0.5) <= INFLATE + 0.7072]
        self._put(cells, item, keys, owner)

    def _put(self, cells, item, keys, owner):
        for k in keys:
            cells.setdefault(k, []).append(item)
        if owner:
            self._parts.setdefault(owner, []).append((cells, item, keys))

    def set_building(self, building_id, present):
        """Puts a building on its lot or clears the lot. -> True when something changed."""
        if building_id not in self.b_index or present == (building_id not in self.absent):
            return False
        parts = self._parts.get(building_id, ())
        if present:
            self.absent.discard(building_id)
            for cells, item, keys in parts:
                for k in keys:
                    cells.setdefault(k, []).append(item)
                if cells is self.cells:
                    self.colliders.append(item)
            for o in self._doors.get(building_id, ()):
                o.open = 0.0
                o.solid = True
                self.doors[o.id] = o
        else:
            self.absent.add(building_id)
            gone = set()
            for cells, item, keys in parts:
                for k in keys:
                    cells[k] = [q for q in cells[k] if q is not item]     # indices are small ints, shared by CPython
                if cells is self.cells:
                    gone.add(id(item))
            self.colliders = [q for q in self.colliders if id(q) not in gone]
            for o in self._doors.get(building_id, ()):
                self.doors.pop(o.id, None)
        for t, cells in self._land_of.get(building_id, ()):
            for c in cells:
                k = c[0] * _KEY + c[1]
                if k not in self.land:
                    continue
                tests, hills = self.land[k] or ((), ())
                tests = tests + (t,) if present else tuple(q for q in tests if q is not t)
                self.land[k] = (tests, hills) if tests or hills else None
        return True

    def _add_support(self, s, X, Z, C, S, rot, owner=None):
        a = (s.get('rotY') or 0.0) + rot
        c = cos(a)
        sn = sin(a)
        x = X + s['x'] * C + s['z'] * S
        z = Z - s['x'] * S + s['z'] * C
        hw = s['hw']
        hd = s['hd']
        kind = s.get('kind') or 'flat'
        y = s['y']
        if kind == 'ramp':
            k = 1
            v = s['y1'] - y
        elif kind == 'arch':
            k = 2
            v = s.get('rise') or 0.0
        else:
            k = 0
            v = 0.0
        # 0:x 1:z 2:hw 3:hd 4:cos 5:sin 6:kind 7:y 8:delta
        q = (x, z, hw, hd, c, sn, k, y, v)
        ex = abs(hw * c) + abs(hd * sn) + SEAM
        ez = abs(hw * sn) + abs(hd * c) + SEAM
        self._put(self.sup_cells, q, [ix * _KEY + iz for ix in range(floor(x - ex), floor(x + ex) + 1)
                                      for iz in range(floor(z - ez), floor(z + ez) + 1)], owner)

    def _add_building(self, b):
        X = b['x']
        Z = b['z']
        rot = b.get('rotY') or 0.0
        C = cos(rot)
        S = sin(rot)
        for c in b.get('colliders') or ():
            self._add_collider(c, X, Z, C, S, rot, b['id'])
        for s in b.get('supports') or ():
            self._add_support(s, X, Z, C, S, rot, b['id'])
        levels = []
        reach = sqrt(b['w'] * b['w'] + b['d'] * b['d']) / 2
        for lv in b.get('levels') or ():
            rooms = []
            for r in lv.get('rooms') or ():
                for q in r['rects']:
                    rooms.append((r['id'], min(q[0], q[2]), min(q[1], q[3]), max(q[0], q[2]), max(q[1], q[3])))
            outline = [tuple(p) for p in lv.get('outline') or ()]
            for p in outline:
                reach = max(reach, sqrt(p[0] * p[0] + p[1] * p[1]))
            levels.append((lv['level'], lv['y'], outline, rooms, lv['y'] + (lv.get('h') or 2.8)))
        levels.sort()
        i = len(self.buildings)
        self.buildings.append((b['id'], X, Z, C, S, levels, b))
        self.b_index[b['id']] = i
        self._put(self.b_cells, i, [ix * _KEY + iz for ix, iz in _aabb_cells(X, Z, reach)], b['id'])
        for d in b.get('doors') or ():
            self._add_door(d, b['id'], X, Z, C, S, rot)

    def _add_door(self, d, bid, X, Z, C, S, rot):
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
        self.doors[o.id] = o
        self._doors.setdefault(bid, []).append(o)
        self._register(self.door_cells, _circle(o.x, o.z, w * 1.12 + LEAF_HALF, y0, y1), o, bid)

    # ---------------------------------------------------------------- queries
    def terrain(self, x, z):
        """Height of walkable terrain, None in water, under houses and outside of the island."""
        t = self.land.get(floor(x) * _KEY + floor(z), 0)
        if t is None:
            return 0.0
        if t == 0:
            return None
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
        y = 0.0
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
        """(building_id | None, level, room_id | None). On stairs the level switches half way up."""
        for i in self.b_cells.get(floor(x) * _KEY + floor(z), ()):
            bid, X, Z, C, S, levels, _ = self.buildings[i]
            dx = x - X
            dz = z - Z
            lx = dx * C - dz * S
            lz = dx * S + dz * C
            cur = None
            for lv in levels:
                if cur is None or y >= (cur[1] + lv[1]) / 2:
                    cur = lv
            if cur is None or y < cur[1] - 0.5:
                continue
            for r in cur[3]:
                if r[1] <= lx <= r[3] and r[2] <= lz <= r[4]:
                    return bid, cur[0], r[0]
            # balconies and roof terraces belong to the house, porches do not
            if (cur[2] and point_in_poly(lx, lz, cur[2])) or cur[1] > 1.5:
                return bid, cur[0], None
        return None, 0, None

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
            act.append((q, r if d >= r - 0.001 else d))
        if act:
            for _ in range(5):
                moved = False
                for q, e in act:
                    if _dist(q, nx, nz) < e - 1e-9:
                        nx, nz = _push(q, nx, nz, e)
                        moved = True
                if not moved:
                    break
            else:
                for q, e in act:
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


def _aabb_cells(x, z, r):
    return [(ix, iz) for ix in range(floor(x - r), floor(x + r) + 1)
            for iz in range(floor(z - r), floor(z + r) + 1)]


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
