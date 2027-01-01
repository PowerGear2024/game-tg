"""Furnishing engine: places catalog furniture into compiled rooms and proves that every object can be reached.

Each room owns a 0.1 m clearance field. An item (or a rigid group of items) is accepted only when it does not
touch walls, furniture, door swings, passages or windows and when all doorways and approach points of the room
stay connected for a walking body.
"""
import json
import math
import os
import random

import numpy as np

from plans import (CLEAR_H, EXT, FLOOR, PI, aabb, fwd, loc2w, norm_ang, overlap, r3)

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CAT = json.load(open(os.path.join(ROOT, 'shared', 'catalog.json'), encoding='utf8'))['furniture']
CELL = 0.1
R_WALK, R_REACH, R_POINT = 0.36, 0.30, 0.275
BLOCK_Y = 0.294 + 0.02     # anything lower is stepped over by the physics

FLAT = {'rug', 'picture', 'mirror', 'curtains', 'clock_wall', 'towel_rail', 'kitchen_wall', 'hood', 'pendant', 'chandelier', 'ceiling_lamp', 'blackboard',
        'notice_board', 'route_board', 'tv', 'table_lamp', 'computer', 'plant_small', 'coffee_machine', 'globe', 'aquarium_top'}
NO_COLLIDE = FLAT | {'pet_bowl', 'toys', 'pet_bed', 'jail_bars_open'}
SURF = {'fabric': ('sofa', 'sofa_corner', 'armchair', 'bed_double', 'bed_single', 'bunk_bed', 'hospital_bed', 'exam_table', 'laundry_basket', 'feed_sack', 'hay_bale'),
        'metal': ('fridge', 'stove', 'oven_tall', 'washing_machine', 'treadmill', 'weights', 'locker', 'jail_bars', 'car_lift', 'tram_cab', 'tool_cabinet', 'shop_fridge', 'vending',
                  'bakery_oven', 'anvil', 'iv_stand', 'towel_rail', 'bird_cage', 'tire_stack'),
        'stone': ('fireplace', 'toilet', 'bath_sink', 'bathtub', 'sink_utility', 'statue_small'), 'glass': ('shower', 'aquarium', 'display_case'),
        'foliage': ('plant_big', 'flower_bucket', 'flower_shelf', 'planter_table')}
SURF_OF = {k: s for s, ks in SURF.items() for k in ks}

SEAT = dict(sofa=.42, sofa_corner=.42, armchair=.42, chair=.46, stool=.6, bar_stool=.75, office_chair=.48, bench_indoor=.45, toilet=.42, highchair=.6)
# kind -> (interact kind, label, tags)
ACT = dict(
    sofa=('sit', 'Сесть', []), sofa_corner=('sit', 'Сесть', []), armchair=('sit', 'Сесть', []), chair=('sit', 'Сесть', []), stool=('sit', 'Сесть', []),
    bar_stool=('sit', 'Сесть', []), office_chair=('sit', 'Сесть', []), bench_indoor=('sit', 'Сесть', []),
    bed_double=('lie', 'Лечь', ['bed', 'own']), bed_single=('lie', 'Лечь', ['bed', 'own']), hospital_bed=('lie', 'Прилечь', ['patient']),
    fridge=('fridge', 'Открыть холодильник', ['own', 'food']), stove=('stove', 'Готовить', ['cook']), oven_tall=('stove', 'Духовка', ['cook']),
    kitchen_sink=('sink', 'Попить воды', ['drink']), bath_sink=('sink', 'Умыться', ['drink', 'wash']), sink_utility=('sink', 'Помыть руки', ['drink', 'wash']),
    tv=('tv', 'Телевизор', []), computer=('computer', 'Компьютер', []), wardrobe=('wardrobe', 'Переодеться', ['own']),
    shower=('shower', 'Принять душ', ['own', 'wash']), bathtub=('shower', 'Принять ванну', ['own', 'wash']), toilet=('toilet', 'Туалет', []),
    bookshelf=('bookshelf', 'Почитать', ['read']), library_shelf=('bookshelf', 'Взять книгу', ['read']), chest=('chest', 'Сундук', ['own', 'storage']),
    fireplace=('fireplace', 'Камин', []), piano=('piano', 'Сыграть на пианино', ['music']), guitar_stand=('guitar', 'Сыграть на гитаре', ['music']),
    easel=('easel', 'Рисовать', ['paint']), telescope=('telescope', 'Смотреть в телескоп', []), chess_table=('chess', 'Сыграть в шахматы', ['chess']),
    washing_machine=('washing', 'Стирка', []), aquarium=('aquarium', 'Покормить рыбок', []), bird_cage=('bird_cage', 'Попугай', ['pet']),
    treadmill=('treadmill', 'Тренировка', ['sport']), weights=('weights', 'Гантели', ['sport']), sewing_table=('sew', 'Шить', []),
    toy_chest=('toys', 'Игрушки', ['kids']), vending=('vending', 'Автомат с напитками', ['drink', 'shop']), pet_bowl=('pet_bowl', 'Миска питомца', ['pet']))


SEATS = {'chair', 'stool', 'bar_stool', 'office_chair'}
TABLES = {'dining_table', 'round_table', 'desk', 'teacher_desk', 'school_desk', 'kitchen_island', 'counter', 'reading_table', 'work_table', 'piano', 'sewing_table', 'chess_table', 'cash_desk', 'reception_desk',
          'vanity'}


def corner_parts(mirror):
    """local footprint of the L-shaped sofa: (x, z, w, d) of the back row and of the long arm"""
    s = -1 if mirror else 1
    return [(0, -.5, 2.4, .9), (s * .75, .45, .9, 1.0)]


class Item:
    __slots__ = ('kind', 'x', 'z', 'rot', 'y', 'w', 'd', 'h', 'variant', 'color', 'color2', 'opts', 'id', 'room', 'level', 'mirror')

    def __init__(s, kind, x, z, rot=0.0, **o):
        c = CAT[kind]
        s.kind, s.x, s.z, s.rot, s.y = kind, x, z, rot, o.pop('y', 0.0)
        s.w, s.d, s.h = o.pop('w', c['w']), o.pop('d', c['d']), o.pop('h', c['h'])
        s.variant, s.color, s.color2, s.mirror = o.pop('variant', None), o.pop('color', None), o.pop('color2', None), o.pop('mirror', False)
        s.opts, s.id = o, o.pop('id', None)
        s.room, s.level = None, 0

    def rect(s, pad=0.0):
        return aabb(s.x, s.z, s.w / 2 + pad, s.d / 2 + pad, s.rot)

    def rects(s):
        if s.kind == 'round_table':
            return [(s.x - a, s.z - b, s.x + a, s.z + b) for a, b in ((.53, .28), (.28, .53), (.41, .41))]
        if s.kind != 'sofa_corner':
            return [s.rect()]
        out = []
        for lx, lz, w, d in corner_parts(s.mirror):
            x, z = loc2w(s.x, s.z, s.rot, lx, lz)
            out.append(aabb(x, z, w / 2, d / 2, s.rot))
        return out

    def hits(s, q, eps=1e-4):
        return any(overlap(r, q, eps) for r in s.rects())

    @property
    def flat(s):
        return s.opts.get('flat', s.kind in FLAT)

    @property
    def solid(s):
        return s.opts.get('solid', not s.flat and s.kind not in NO_COLLIDE)


def I(kind, x, z, rot=0.0, **o):
    return Item(kind, x, z, rot, **o)


class Room:
    def __init__(s, F, rm):
        s.F, s.key, s.level, s.type, s.rects = F, rm['key'], rm['level'], rm['type'], rm['rects']
        ctx = F.ctx
        L = s.level
        s.y = FLOOR[L]
        x0, z0 = min(r[0] for r in s.rects), min(r[1] for r in s.rects)
        x1, z1 = max(r[2] for r in s.rects), max(r[3] for r in s.rects)
        s.box = (x0, z0, x1, z1)
        s.ox, s.oz = x0 - .05, z0 - .05
        s.nx, s.nz = int(math.ceil((x1 - x0) / CELL)) + 2, int(math.ceil((z1 - z0) / CELL)) + 2
        s.X = s.ox + CELL * np.arange(s.nx)[:, None]
        s.Z = s.oz + CELL * np.arange(s.nz)[None, :]
        dom = np.zeros((s.nx, s.nz), bool)
        for r in s.rects:
            dom |= (s.X >= r[0] - .051) & (s.X <= r[2] + .051) & (s.Z >= r[1] - .051) & (s.Z <= r[3] + .051)
        s.D = np.full((s.nx, s.nz), 9.0)
        s.D[~dom] = -1
        near = (x0 - .6, z0 - .6, x1 + .6, z1 + .6)
        s.solids = [q for q in ctx.solid[L] if overlap(q[:4], near)]
        for q in s.solids:
            s.add_solid(q)
        # flat obstacles (rugs may overlap nothing but walls and stairs)
        s.keep = [q for q in ctx.keep[L] + ctx.swing[L] if overlap(q, near)]
        s.swings = [q for q in ctx.swing[L] if overlap(q, near)]
        s.items, s.flats = [], []
        s.fronts = []            # zones that have to stay free
        s.links = [(x, z, w) for keys, x, z, w in ctx.points[L] if s.key in keys]
        s.sides = s.wall_sides()
        s.acts = []

    def add_solid(s, q, D=None):
        D = s.D if D is None else D
        dx = np.maximum(np.maximum(q[0] - s.X, s.X - q[2]), 0)
        dz = np.maximum(np.maximum(q[1] - s.Z, s.Z - q[3]), 0)
        np.minimum(D, np.sqrt(dx * dx + dz * dz), out=D)

    def wall_sides(s):
        out = []
        for w in s.F.ctx.walls[s.level]:
            if s.key not in (w['lo'], w['hi']):
                continue
            n = 1 if w['hi'] == s.key else -1
            face = w['c'] + n * w['th'] / 2
            nv = (n, 0) if w['axis'] == 0 else (0, n)
            # clip by perpendicular walls
            lo, hi = w['s0'], w['s1']
            for q in s.solids:
                if q[4] != 'wall':
                    continue
                a, b = (q[1], q[3]) if w['axis'] == 0 else (q[0], q[2])
                p0, p1 = (q[0], q[2]) if w['axis'] == 0 else (q[1], q[3])
                if p0 < face + n * .1 < p1:
                    if a <= lo + .01 and b > lo and b < hi:
                        lo = b
                    elif b >= hi - .01 and a < hi and a > lo:
                        hi = a
            wins = [(o['s'] - o['w'] / 2, o['s'] + o['w'] / 2, o['sill'], o['h']) for o in w['openings'] if o['kind'] == 'window']
            doors = [(o['s'] - o['w'] / 2, o['s'] + o['w'] / 2) for o in w['openings'] if o['kind'] != 'window']
            out.append(dict(axis=w['axis'], face=face, n=nv, lo=lo, hi=hi, wins=wins, doors=doors, ext=w['ext'], rot=math.atan2(nv[0], nv[1])))
        # neighbours behind the wall do not matter inside: join collinear pieces
        out.sort(key=lambda d: (d['axis'], d['face'], d['n'], d['lo']))
        res = []
        for d in out:
            q = res[-1] if res else None
            if q and (q['axis'], q['n']) == (d['axis'], d['n']) and abs(q['face'] - d['face']) < .01 and abs(q['hi'] - d['lo']) < .02:
                q['hi'], q['wins'], q['doors'], q['ext'] = d['hi'], q['wins'] + d['wins'], q['doors'] + d['doors'], q['ext'] and d['ext']
            else:
                res.append(d)
        return res

    def is_corner(s, sd, end):
        """the wall side ends at a wall that turns into the room"""
        t = sd['lo'] - .2 if end == 0 else sd['hi'] + .2
        x, z = (sd['face'] + sd['n'][0] * .3, t) if sd['axis'] == 0 else (t, sd['face'] + sd['n'][1] * .3)
        return not any(r[0] < x < r[2] and r[1] < z < r[3] for r in s.rects)

    # ---- checks
    def inside(s, q):
        area = 0.0
        for r in s.rects:
            a, b = min(q[2], r[2]) - max(q[0], r[0]), min(q[3], r[3]) - max(q[1], r[1])
            if a > 0 and b > 0:
                area += a * b
        return area >= (q[2] - q[0]) * (q[3] - q[1]) - 1e-3

    def windows_hit(s, it):
        if it.kind in ('curtains', 'computer', 'table_lamp', 'plant_small', 'globe'):
            return False
        top, bot = it.y + it.h, it.y
        q = it.rect()
        for sd in s.sides:
            if not sd['wins']:
                continue
            f = sd['face']
            a, b = (q[0], q[2]) if sd['axis'] == 0 else (q[1], q[3])
            if min(abs(a - f), abs(b - f)) > .45:
                continue
            u, v = (q[1], q[3]) if sd['axis'] == 0 else (q[0], q[2])
            for w0, w1, sill, h in sd['wins']:
                if u < w1 + .04 and v > w0 - .04 and top > sill + .16 and bot < sill + h:
                    return True
        return False

    def fits(s, items, zones=()):
        for it in items:
            q = it.rect()
            if not s.inside(q):
                return False
            if it.kind == 'rug':
                if any(overlap(q, w[:4], .03) for w in s.solids if w[4] in ('wall', 'stair', 'hole', 'rail')) or any(overlap(q, o.rect()) for o in s.flats if o.kind == 'rug'):
                    return False
                continue
            if it.opts.get('on') is not None:
                if s.windows_hit(it):
                    return False
                continue
            if it.flat:                       # wall / ceiling things
                if it.y > 2.2:
                    continue
                if any(overlap(q, w[:4], .035) for w in s.solids if w[4] in ('wall', 'leaf', 'stair')) or s.windows_hit(it):
                    return False
                # thin leaf clearance and other wall items
                for o in s.flats:
                    if o.kind != 'rug' and o.opts.get('on') is None and o.y < 2.2 and overlap(q, o.rect(.03)) and it.y < o.y + o.h and o.y < it.y + it.h:
                        if not (it.kind == 'curtains' or o.kind == 'curtains'):
                            return False
                for o in s.items:
                    if o.y + o.h > it.y + .02 and overlap(q, o.rect()):
                        return False
                for sd in s.sides:
                    f = sd['face']
                    a, b = (q[0], q[2]) if sd['axis'] == 0 else (q[1], q[3])
                    if min(abs(a - f), abs(b - f)) < .3:
                        u, v = (q[1], q[3]) if sd['axis'] == 0 else (q[0], q[2])
                        if any(u < d1 + .08 and v > d0 - .08 for d0, d1 in sd['doors']) and it.y < 2.2:
                            return False
                continue
            if any(overlap(q, w[:4], .004) for w in s.solids):
                return False
            if any(overlap(q, w) for w in s.keep):
                return False
            if any(overlap(q, w) for w in s.fronts):
                return False
            for o in s.items:
                if any(o.hits(k, .004) for k in it.rects()):
                    return False
            for o in items:
                if o is it:
                    break
                if o.solid and 'round_table' not in (o.kind, it.kind) and any(o.hits(k, .12 if (o.kind in SEATS) != (it.kind in SEATS) and (o.kind in TABLES or it.kind in TABLES) else .004) for k in it.rects()) and it.opts.get('on') is None \
                        and o.opts.get('on') is None:
                    return False
            for o in s.flats:
                if o.kind != 'rug' and o.opts.get('on') is None and o.y < it.y + it.h and o.y + o.h > it.y and o.y < 2.2 and overlap(q, o.rect(), .004) and o.kind != 'curtains':
                    return False
            if s.windows_hit(it):
                return False
        for z in zones:
            if not s.inside(z) or any(o.hits(z, .01) for o in s.items) or any(overlap(z, w[:4], .02) for w in s.solids):
                return False
        return True

    def flood(s, mask, seeds):
        nx, nz = s.nx, s.nz
        m = np.zeros((nx + 2, nz + 2), bool)
        m[1:-1, 1:-1] = mask
        flat = bytearray(m.ravel().tobytes())
        W = nz + 2
        st = []
        for i, j in seeds:
            p = (i + 1) * W + j + 1
            if flat[p]:
                flat[p] = 0
                st.append(p)
        seen = list(st)
        while st:
            p = st.pop()
            for q in (p - 1, p + 1, p - W, p + W):
                if flat[q]:
                    flat[q] = 0
                    st.append(q)
                    seen.append(q)
        out = np.zeros((nx + 2) * W, bool)
        if seen:
            out[seen] = True
        return out.reshape(nx + 2, W)[1:-1, 1:-1]

    def cells_near(s, x, z, r, mask):
        i0, i1 = max(0, int((x - r - s.ox) / CELL)), min(s.nx - 1, int((x + r - s.ox) / CELL) + 1)
        j0, j1 = max(0, int((z - r - s.oz) / CELL)), min(s.nz - 1, int((z + r - s.oz) / CELL) + 1)
        sub = mask[i0:i1 + 1, j0:j1 + 1]
        dx, dz = s.X[i0:i1 + 1] - x, s.Z[:, j0:j1 + 1] - z
        k = np.argwhere(sub & (dx * dx + dz * dz <= r * r))
        return [(i0 + a, j0 + b) for a, b in k]

    def dist_at(s, D, x, z):
        i, j = int(round((x - s.ox) / CELL)), int(round((z - s.oz) / CELL))
        return D[i, j] if 0 <= i < s.nx and 0 <= j < s.nz else -1

    def approaches(s, it, extra=()):
        """candidate standing points for an object, best first"""
        w, d = it.w / 2, it.d / 2
        g = .32
        k = it.kind
        c = []
        if k in ('chair', 'stool', 'bar_stool', 'office_chair'):
            c = [(0, d + g), (-(w + g), 0), (w + g, 0), (0, -(d + g)), (-(w + g), -.2), (w + g, -.2), (-(w + g - .06), -(d + g - .08)), (w + g - .06, -(d + g - .08)),
                 (-(w + g), .3), (w + g, .3)]
        elif k in ('sofa', 'sofa_corner', 'bench_indoor', 'armchair'):
            c = [(0, d + g), (-w * .5, d + g), (w * .5, d + g), (-w * .9, d + g), (w * .9, d + g), (-(w + g), .2), (w + g, .2), (-(w + g), d), (w + g, d), (-w * .5, d + g + .1),
                 (w * .5, d + g + .1)]
        elif k in ('bed_double', 'bed_single', 'hospital_bed'):
            for z in (0.0, .2, .4, .6, -.2, -.4, .8):
                c += [(-(w + g), z), (w + g, z)]
            c += [(0, d + g), (-.3, d + g), (.3, d + g)]
        else:
            for x in (0, .15, -.15, .3, -.3, w * .8, -w * .8):
                c.append((x, d + g))
            for x in (0, .2, -.2):
                c.append((x, d + g + .1))
            if it.opts.get('around'):
                c += [(-(w + g), 0), (w + g, 0), (0, -(d + g))]
        if it.opts.get('ap'):
            c = list(it.opts['ap']) + c
        out = []
        for lx, lz in c:
            x, z = loc2w(it.x, it.z, it.rot, lx, lz)
            out.append((x, z, lx, lz))
        return out

    def slot_defs(s, it):
        """local slots of an object: (x, z, y, rot offset, pose)"""
        k = it.kind
        if k == 'sofa':
            n = 3 if it.w >= 1.9 else 2
            xs = (-.55, 0, .55) if n == 3 else (-.3, .3)
            return [(x, .06, SEAT[k], 0, 'sit') for x in xs]
        if k == 'sofa_corner':
            sg = -1 if it.mirror else 1
            return [(-.75 * sg, -.45, SEAT[k], 0, 'sit'), (-.15 * sg, -.45, SEAT[k], 0, 'sit'), (.72 * sg, .45, SEAT[k], -sg * PI / 2, 'sit')]
        if k == 'bench_indoor':
            return [(-.4, .02, SEAT[k], 0, 'sit'), (.4, .02, SEAT[k], 0, 'sit')]
        if k in SEAT:
            return [(0, .03, SEAT[k], 0, 'sit')]
        if k == 'bed_double':
            return [(-.38, .08, .52, 0, 'lie'), (.38, .08, .52, 0, 'lie')]
        if k in ('bed_single', 'hospital_bed'):
            return [(0, .08, .5 if k == 'bed_single' else .72, 0, 'lie')]
        if k == 'shower':
            return [(0, 0, .06, 0, 'stand')]
        if k == 'bathtub':
            return [(-.2, 0, .18, PI / 2, 'sit')]
        return []

    def acts_for(s, its):
        """interact stubs for a list of new items"""
        out = []
        by = {id(i): i for i in its}
        for it in its:
            a = it.opts.get('act', ACT.get(it.kind))
            if a is None or it.opts.get('seat_of') is not None:
                continue
            seats = [q for q in its if q.opts.get('seat_of') is it or (q.opts.get('seat_of') is not None and q.opts.get('seat_of') == it.opts.get('gid'))]
            out.append(dict(it=it, act=a, seats=seats, on=it.opts.get('on')))
        return out

    def solve(s, items, acts):
        """connectivity + approach points with the given extra items; None when something becomes unreachable"""
        D = s.D
        sol = [i for i in items if i.solid]
        if sol:
            D = D.copy()
            for it in sol:
                for q in it.rects():
                    s.add_solid(q, D)
        if not s.links:
            return D, {}
        walk = D >= R_WALK
        x, z, w = s.links[0]
        seeds = s.cells_near(x, z, .3, walk)
        comp = s.flood(walk, seeds)
        for x, z, w in s.links:
            if not s.cells_near(x, z, .3, comp):
                return None
        if len(s.rects) > 1:            # no wing or alcove may be cut off by furniture (one that a bed fills completely is fine)
            allit = s.items + sol
            for q in s.rects:
                a, b = q[2] - q[0], q[3] - q[1]
                if min(a, b) <= .75 or a * b <= 1.2:
                    continue
                m = (s.X > q[0]) & (s.X < q[2]) & (s.Z > q[1]) & (s.Z < q[3])
                if (comp & m).sum() < 12:
                    filled = sum(max(0, min(q[2], c[2]) - max(q[0], c[0])) * max(0, min(q[3], c[3]) - max(q[1], c[1])) for i in allit for c in i.rects())
                    if filled < .4 * a * b:
                        return None
        reach = s.flood(D >= R_REACH, [tuple(v) for v in np.argwhere(comp)[::7]] or seeds)
        res = {}
        boxes = [q[:4] for q in s.solids] + [q for i in s.items + sol if i.solid for q in i.rects()]

        def exact(x, z):
            for q in boxes:
                dx, dz = max(q[0] - x, x - q[2], 0), max(q[1] - z, z - q[3], 0)
                if dx * dx + dz * dz < .0686:      # 0.262 m
                    return False
            return True
        for a in s.acts + acts:
            targets = [q for q in a['seats']] or [a['on'] or a['it']]
            pts = []
            for t in targets:
                slots = s.slot_defs(t)
                got = None
                cand = s.approaches(t)
                if t.opts.get('at'):
                    cand = [loc2w(t.x, t.z, t.rot, *t.opts['at']) + tuple(t.opts['at'])]
                per = []
                for x, z, lx, lz in cand:
                    if s.dist_at(D, x, z) < R_POINT or any(q[0] < x < q[2] and q[1] < z < q[3] for q in s.swings):
                        continue
                    if any(math.hypot(x - lx_, z - lz_) < .45 for lx_, lz_, _ in s.links):
                        continue
                    if not exact(x, z) or not s.cells_near(x, z, .16, reach):
                        continue
                    per.append((x, z, lx, lz))
                    if len(slots) < 2:
                        break
                if not per:
                    return None
                for sl in slots if len(slots) > 1 else ():
                    if min(math.hypot(p[2] - sl[0], p[3] - sl[1]) for p in per) > 1.55:
                        return None
                pts.append((t, slots, per))
            res[id(a['it'])] = (a, pts)
        return D, res

    def snap(s):
        return (s.D, list(s.items), list(s.flats), list(s.acts), list(s.fronts), dict(getattr(s, 'res', {})))

    def restore(s, q):
        s.D, s.items, s.flats, s.acts, s.fronts, s.res = q[0], list(q[1]), list(q[2]), list(q[3]), list(q[4]), dict(q[5])

    def commit(s, items, zones, sol, acts):
        D, res = sol
        s.D = D
        for it in items:
            it.room, it.level = s.key, s.level
            (s.items if not it.flat else s.flats).append(it)
        s.acts += acts
        s.fronts += zones
        s.res = res

    def try_put(s, items, zones=(), heavy=True):
        for it in items:
            it.x, it.z = r3(it.x), r3(it.z)
        if not s.fits(items, zones):
            return False
        acts = s.acts_for(items)
        sol = s.solve(items, acts)
        if sol is None:
            return False
        s.commit(items, list(zones), sol, acts)
        return True

    # ---- placement helpers
    def group_at(s, build, x, z, rot):
        items, zones = build
        out = []
        m = {}
        for it in items:
            n = Item.__new__(Item)
            for a in Item.__slots__:
                setattr(n, a, getattr(it, a))
            n.opts = dict(it.opts)
            n.x, n.z = loc2w(x, z, rot, it.x, it.z)
            n.rot = norm_ang(it.rot + rot)
            m[id(it)] = n
            out.append(n)
        for n in out:
            for key in ('on', 'seat_of'):
                if n.opts.get(key) is not None:
                    n.opts[key] = m[id(n.opts[key])]
        zs = []
        for a, b, c, d in zones:
            p, q = loc2w(x, z, rot, a, b), loc2w(x, z, rot, c, d)
            zs.append((min(p[0], q[0]), min(p[1], q[1]), max(p[0], q[0]), max(p[1], q[1])))
        return out, zs

    def wall(s, build, prefer='any', sides=None, gap=.02, ext=None, tries=14, near=None, avoid=None, jitter=.6):
        """put a group (origin = wall face, +z into the room) against a wall"""
        items, zones = build
        solid = [i for i in items if i.kind != 'rug' and (i.opts.get('on') is None)] or items
        x0 = min(aabb(i.x, i.z, i.w / 2, i.d / 2, i.rot)[0] for i in solid)
        x1 = max(aabb(i.x, i.z, i.w / 2, i.d / 2, i.rot)[2] for i in solid)
        rng = s.F.rng
        cands = []
        for k, sd in enumerate(s.sides):
            if ext is not None and sd['ext'] != ext:
                continue
            if sides and not sides(sd):
                continue
            L = sd['hi'] - sd['lo']
            if L < x1 - x0 - 1e-6:
                continue
            sj = rng.random() * jitter
            # local x axis along the wall: (cos r, -sin r)
            sg = math.cos(sd['rot']) if sd['axis'] == 1 else -math.sin(sd['rot'])
            sg = 1 if sg > 0 else -1
            a, b = (x0, x1) if sg > 0 else (-x1, -x0)
            lo, hi = sd['lo'] - a + .015, sd['hi'] - b - .015
            n = max(1, int((hi - lo) / .1) + 1)
            for i in range(n + 1):
                t = lo + (hi - lo) * i / n if hi > lo else (lo + hi) / 2
                px, pz = (sd['face'] + sd['n'][0] * gap, t) if sd['axis'] == 0 else (t, sd['face'] + sd['n'][1] * gap)
                edge = min(t + a - sd['lo'], sd['hi'] - t - b)
                sc = sj
                if prefer == 'center':
                    sc += abs(t + (a + b) / 2 - (sd['lo'] + sd['hi']) / 2) * .8 - min(L, 5) * .1
                elif prefer == 'corner':
                    sc += edge * 1.2
                elif prefer == 'clear':         # keep away from windows and doors, tuck to the corner
                    sc += edge * .5
                else:
                    sc += rng.random() * .8
                if near:
                    sc += math.hypot(px - near[0], pz - near[1]) * .8
                if avoid:
                    sc -= min(3, math.hypot(px - avoid[0], pz - avoid[1])) * .6
                cands.append((sc, k, i, px, pz, sd['rot']))
        cands.sort()
        n = 0
        for sc, _, _, px, pz, rot in cands:
            its, zs = s.group_at(build, px, pz, rot)
            for it in its:
                it.x, it.z = r3(it.x), r3(it.z)
            if not s.fits(its, zs):
                continue
            acts = s.acts_for(its)
            sol = s.solve(its, acts)
            if sol is not None:
                s.commit(its, zs, sol, acts)
                return its
            n += 1
            if n >= tries:
                break
        return None

    def free(s, build, target=None, rots=(0, PI / 2), tries=12, step=.15):
        """put a group (origin = its centre) somewhere in the open, close to the target"""
        x0, z0, x1, z1 = s.box
        tx, tz = target or ((x0 + x1) / 2, (z0 + z1) / 2)
        c = []
        for rot in rots:
            for i in range(int((x1 - x0) / step) + 1):
                for j in range(int((z1 - z0) / step) + 1):
                    x, z = x0 + i * step, z0 + j * step
                    c.append((math.hypot(x - tx, z - tz) + (0 if rot == rots[0] else .12), x, z, rot))
        c.sort()
        n = 0
        for _, x, z, rot in c:
            its, zs = s.group_at(build, x, z, rot)
            for it in its:
                it.x, it.z = r3(it.x), r3(it.z)
            if not s.fits(its, zs):
                continue
            acts = s.acts_for(its)
            sol = s.solve(its, acts)
            if sol is not None:
                s.commit(its, zs, sol, acts)
                return its
            n += 1
            if n >= tries:
                return None
        return None

    def put(s, kind, x, z, rot=0.0, **o):
        """explicit placement (public buildings); raises when it does not fit"""
        zones = o.pop('zones', ())
        its = [Item(kind, x, z, rot, **o)] if isinstance(kind, str) else kind
        if not s.try_put(its, zones):
            s.F.fail(f'{s.key}: {[i.kind for i in its]} at {its[0].x:.2f},{its[0].z:.2f} rejected: {s.why(its, zones)}')
            return None
        return its

    def why(s, its, zones=()):
        for it in its:
            if not s.fits([it]):
                q = it.rect()
                b = [w[4] for w in s.solids if overlap(q, w[:4], .004)] + ['item:' + o.kind for o in s.items if overlap(q, o.rect(), .004)]
                b += ['keep' for w in s.keep if overlap(q, w)] + ['front' for w in s.fronts if overlap(q, w)] + (['window'] if s.windows_hit(it) else [])
                return f'{it.kind} {b or "outside"}'
        return 'unreachable' if s.fits(its, zones) else 'zone'


# ---- no empty rooms: share of the free floor covered by furniture, and the largest bare circle (radius, m) allowed per room type
DENSITY = dict(living=(.18, 1.45), bedroom_main=(.19, 1.4), bedroom_2=(.19, 1.4), kitchen=(.2, 1.4), dining=(.2, 1.4), bath=(.13, 1.35), hall=(.055, 1.4), corridor=(.08, 1.4), study=(.18, 1.4),
               storage=(.17, 1.4), lobby=(.12, 1.6), office=(.16, 1.5), shop_floor=(.15, 1.7), library=(.17, 1.6), classroom=(.15, 1.7), ward=(.16, 1.6), workshop=(.16, 2.1), barn=(.13, 2.0),
               guest_room=(.2, 1.4), greenhouse=(.24, 1.4), cafe_hall=(.2, 1.5))
FILL = dict(living='bookshelf plant_big armchair dresser console', bedroom_main='armchair dresser bookshelf plant_big vanity wardrobe', bedroom_2='bookshelf dresser armchair plant_big',
            kitchen='wine_rack dresser barrel plant_big crate', dining='dresser wine_rack plant_big armchair', bath='laundry_basket plant_big dresser', hall='bench_indoor console plant_big bookshelf armchair umbrella_stand shoe_rack clock_grandfather',
            corridor='bookshelf console bench_indoor plant_big armchair clock_grandfather', study='bookshelf armchair plant_big dresser', storage='parcel_shelf crate barrel wardrobe', lobby='bench_indoor plant_big armchair console bookshelf statue_small',
            office='bookshelf plant_big armchair dresser', shop_floor='plant_big shop_shelf crate barrel', library='library_shelf armchair plant_big bookshelf', classroom='bookshelf plant_big dresser',
            ward='bench_indoor plant_big dresser', workshop='tool_cabinet crate barrel tire_stack', barn='hay_bale crate barrel feed_sack', guest_room='armchair plant_big dresser bookshelf', greenhouse='flower_bucket planter_table',
            cafe_hall='plant_big bench_indoor')
FILL_AT = {'pub_flowers/floor': 'flower_shelf flower_bucket planter_table', 'pub_flowers/work': 'planter_table flower_bucket crate', 'pub_school/art': 'easel bookshelf plant_big dresser', 'house_21/atelier': 'easel bookshelf plant_big',
           'pub_bakery/floor': 'plant_big bench_indoor crate barrel', 'pub_post/floor': 'bench_indoor plant_big console', 'pub_police/cell': 'bench_indoor stool crate laundry_basket bookshelf', 'pub_clinic/ward': 'medicine_cabinet plant_big bench_indoor',
           'pub_clinic/isolation': 'medicine_cabinet plant_big bench_indoor', 'pub_clinic/exam': 'medicine_cabinet plant_big bench_indoor', 'pub_bakery/kitchen': 'feed_sack crate bread_rack barrel'}


def islands(rtype, key, rng):
    """free-standing groups for a bare middle of a room, best first"""
    a = CAT['armchair']['d'] / 2
    lounge = g([I('coffee_table', 0, 0), I('armchair', -1.3, 0, PI / 2), I('armchair', 1.3, 0, -PI / 2), I('rug', 0, 0)])
    pair = g([I('coffee_table', 0, 0, w=.8, d=.55), I('armchair', 0, -.8 - a, 0), I('rug', 0, -.3)])
    rug, small = g([I('rug', 0, 0)]), g([I('rug', 0, 0, w=1.8, d=1.2)])
    if rtype == 'barn':
        return [g([I('hay_bale', -.5, 0), I('hay_bale', .52, 0), I('feed_sack', 0, .52)]), g([I('hay_bale', 0, 0), I('crate', .85, 0)]), g([I('hay_bale', 0, 0)])]
    if key.startswith('pub_flowers') and rtype != 'bath':
        return [g([I('flower_shelf', 0, -.29, PI), I('flower_shelf', 0, .29, 0)]), g([I('planter_table', 0, 0)]), g([I('flower_bucket', -.21, 0), I('flower_bucket', .21, 0)])]
    if rtype == 'shop_floor':
        return [g([I('crate', -.31, 0), I('crate', .31, 0), I('barrel', 0, .58)]), g([I('crate', -.31, 0), I('crate', .31, 0)]), g([I('plant_big', 0, 0)])]
    if rtype == 'workshop':
        return [g([I('crate', -.31, 0), I('crate', .31, 0)]), g([I('tire_stack', 0, 0)])]
    if rtype in ('kitchen', 'storage'):
        return [g([I('round_table', 0, 0), I('stool', -.78, 0, PI / 2), I('stool', .78, 0, -PI / 2)]), g([I('crate', -.31, 0), I('crate', .31, 0)]), rug, small]
    if rtype in ('bath', 'classroom', 'ward'):
        return [small, rug]
    chess = g([I('chess_table', 0, 0), I('chair', -.66, 0, PI / 2), I('chair', .66, 0, -PI / 2), I('rug', 0, 0)])
    bench = g([I('bench_indoor', 0, -.45), I('rug', 0, .2)])
    tea = g([I('round_table', 0, 0, act=None), I('armchair', -1.1, 0, PI / 2), I('armchair', 1.1, 0, -PI / 2), I('rug', 0, 0)])
    if rtype in ('office', 'study', 'library', 'lobby', 'living', 'guest_room'):
        first = [lounge, chess, tea] if rtype in ('living', 'study') or (rtype == 'library' and 'archive' not in key) else [lounge, tea]
    else:
        first = [pair, bench, lounge] if rtype in ('hall', 'corridor', 'bedroom_main') else [pair, chess, bench]
    rng.shuffle(first)
    return first + [pair, bench, rug, small, g([I('plant_big', 0, 0)])]


def counts_as_furniture(kind):
    return kind not in FLAT


class Furnisher:
    def __init__(s, ctx, theme, seed=0, strict=True):
        s.ctx, s.B, s.bid = ctx, ctx.B, ctx.bid
        s.rng = random.Random(f'{ctx.bid}/furn/{seed}')
        s.th = theme
        s.errors, s.strict = [], strict
        s.rooms = {k: Room(s, rm) for (k, L), rm in ctx.rooms.items()}

    def fail(s, msg):
        s.errors.append(f'{s.bid}: {msg}')

    def density(s, r):
        area = sum((q[2] - q[0]) * (q[3] - q[1]) for q in r.rects)
        for w in r.solids:
            if w[4] in ('stair', 'hole'):
                area -= sum(max(0, min(q[2], w[2]) - max(q[0], w[0])) * max(0, min(q[3], w[3]) - max(q[1], w[1])) for q in r.rects)
        cov = sum(i.w * i.d for i in r.items if counts_as_furniture(i.kind) and i.opts.get('on') is None) / max(area, 1)
        V = r.D.copy()
        for i in r.items + [f for f in r.flats if f.kind == 'rug']:
            r.add_solid(i.rect(), V)
        k = np.unravel_index(int(np.argmax(V)), V.shape)
        return cov, float(V[k]), (r.ox + CELL * k[0], r.oz + CELL * k[1])

    def topup(s):
        """furnish the rooms that came out too bare; every piece goes through the usual checks"""
        for r in s.rooms.values():
            if r.type not in DENSITY:
                continue
            need, void = DENSITY[r.type]
            key = f'{s.bid}/{r.key}'
            for _ in range(5):
                cov, v, at = s.density(r)
                if v <= void - .12:
                    break
                if not any(r.free(b, at, tries=10) for b in islands(r.type, key, s.rng)):
                    break
            kinds = FILL_AT.get(key, FILL[r.type]).split()
            dead = set()
            for n in range(24):
                cov, v, at = s.density(r)
                if (cov >= need + .015 and v <= void - .12) or len(dead) >= len(kinds):
                    break
                k = kinds[n % len(kinds)]
                have = sum(i.kind == k for i in r.items)
                if k in dead or have >= (6 if r.type in ('barn', 'storage', 'greenhouse', 'shop_floor', 'workshop') else 4 if k in ('bookshelf', 'library_shelf', 'plant_big') else 2):
                    dead.add(k)
                    continue
                b = single(k, .5 if k in ACT or 'shelf' in k else .3)
                if k == 'console':
                    c = I('console', 0, .16)
                    b = g([c, on_top('table_lamp', c)], [(-.45, .32, .45, .7)])
                if not r.wall(b, 'any' if k != 'plant_big' else 'corner', tries=30, near=at if v > void - .12 else None):
                    dead.add(k)

    # ---- output
    def finish(s):
        s.topup()
        B, bid, th = s.B, s.bid, s.th
        count = {}
        order = []
        for r in s.rooms.values():
            sol = r.solve([], [])
            if sol is None:
                s.fail(f'{r.key}: final solve failed')
                continue
            r.res = sol[1]
            for it in r.items + r.flats:
                order.append((r, it))
        for r, it in order:
            if it.id is None:
                count[it.kind] = count.get(it.kind, 0) + 1
                it.id = f'{bid}/{it.kind}_{count[it.kind]}'
            elif '/' not in it.id:
                it.id = f'{bid}/{it.id}'
            c1, c2 = th.colors(it, s.rng)
            y = r.y + it.y
            rec = dict(id=it.id, kind=it.kind, room=f'{bid}/{r.key}', level=r.level, x=r3(it.x), y=r3(y), z=r3(it.z), rotY=r3(it.rot), w=r3(it.w), d=r3(it.d), h=r3(it.h),
                       variant=it.variant if it.variant is not None else th.variant(it, s.rng), color=it.color or c1, color2=it.color2 or c2)
            if it.mirror:
                rec['mirror'] = True
            B['furniture'].append(rec)
            if it.kind == 'sofa_corner':
                for n, q in enumerate(it.rects()):
                    B['colliders'].append(dict(id=f'{it.id}#c{n}', t='b', x=r3((q[0] + q[2]) / 2), z=r3((q[1] + q[3]) / 2), hw=r3((q[2] - q[0]) / 2 - .01), hd=r3((q[3] - q[1]) / 2 - .01), rotY=0, y0=r3(y),
                                               y1=r3(y + it.h), tag=it.kind, surf='fabric', mass=0))
            elif it.kind == 'round_table':
                B['colliders'].append(dict(id=f'{it.id}#c', t='c', x=r3(it.x), z=r3(it.z), r=.52, rotY=0, y0=r3(y), y1=r3(y + it.h), tag=it.kind, surf='wood', mass=0))
            elif it.solid:
                hw, hd = it.w / 2 - .015, it.d / 2 - .015
                q90 = abs(math.sin(2 * it.rot)) < 1e-3
                if q90 and abs(math.sin(it.rot)) > .5:
                    hw, hd = hd, hw
                B['colliders'].append(dict(id=f'{it.id}#c', t='b', x=r3(it.x), z=r3(it.z), hw=r3(hw), hd=r3(hd), rotY=0 if q90 else r3(it.rot), y0=r3(y), y1=r3(y + it.h),
                                           tag=it.kind, surf=SURF_OF.get(it.kind, 'wood'), mass=0))
            if it.kind in ('ceiling_lamp', 'pendant', 'chandelier', 'floor_lamp', 'table_lamp'):
                lk = dict(ceiling_lamp='ceiling', chandelier='ceiling', pendant='pendant', floor_lamp='floor', table_lamp='table')[it.kind]
                ly = y + (it.h * .85 if lk in ('floor', 'table') else 0.0) - (.05 if lk in ('ceiling', 'pendant') else 0)
                B['lights'].append(dict(id=f'{bid}/light_{len(B["lights"]) + 1}', room=f'{bid}/{r.key}', level=r.level, x=r3(it.x), y=r3(ly), z=r3(it.z), kind=lk, ref=it.id))
        for r in s.rooms.values():
            for a, pts in getattr(r, 'res', {}).values():
                it, (kind, label, tags) = a['it'], a['act']
                slots, main = [], None
                for t, sl, per in pts:
                    x, z, lx, lz = per[0]
                    if main is None:
                        rot = math.atan2(t.x - x, t.z - z)
                        # stand square to the front of flat objects
                        if abs(lz - t.d / 2) < .6 and lz > t.d / 2 and abs(lx) < t.w / 2:
                            rot = t.rot + PI
                        if t.opts.get('face') is not None:
                            rot = t.rot + t.opts['face']
                        main = (x, z, norm_ang(rot))
                    for sx, sz, sy, sr, pose in sl:
                        wx, wz = loc2w(t.x, t.z, t.rot, sx, sz)
                        bx, bz = min(((p[0], p[1]) for p in per), key=lambda p: (p[0] - wx) ** 2 + (p[1] - wz) ** 2)
                        sd = dict(x=r3(wx), y=r3(r.y + sy), z=r3(wz), rotY=r3(norm_ang(t.rot + sr)), pose=pose)
                        if (r3(bx), r3(bz)) != (r3(main[0]), r3(main[1])):
                            sd['ax'], sd['az'] = r3(bx), r3(bz)
                        slots.append(sd)
                if not slots:
                    slots = [dict(x=r3(main[0]), y=r.y, z=r3(main[1]), rotY=r3(main[2]), pose='stand')]
                tags = list(tags) + list(it.opts.get('tags', []))
                if s.th.public and 'own' in tags and not it.opts.get('own'):
                    tags.remove('own')
                B['interact'].append(dict(id=it.id, kind=kind, label=label, b=bid, level=r.level, room=f'{bid}/{r.key}', x=r3(main[0]), y=r.y, z=r3(main[1]), rotY=r3(main[2]), ref=it.id,
                                          slots=slots, tags=tags))


# ------------------------------------------------------------------ groups (origin = wall face centre or group centre)
WALL_Y = 1.45


def g(items, zones=()):
    return items, list(zones)


def single(kind, front=0.0, **o):
    c = CAT[kind]
    w, d = o.get('w', c['w']), o.get('d', c['d'])
    return g([I(kind, 0, d / 2, **o)], [(-w / 2, d, w / 2, d + front)] if front else [])


def on_top(kind, base, dx=0.0, dz=0.0, rot=None, **o):
    return I(kind, base.x + dx, base.z + dz, base.rot if rot is None else rot, y=base.y + base.h, on=base, **o)


def bed_group(double, left=True, right=True, lamp=True, rug=True, bid='bed_main', pic=True, ns=True):
    k = 'bed_double' if double else 'bed_single'
    b = I(k, 0, CAT[k]['d'] / 2 + .01, id=bid)
    its = [b]
    off = b.w / 2 + .03 + CAT['nightstand']['w'] / 2
    if ns:
        for sgn, on in ((-1, left), (1, right)):
            if on:
                n = I('nightstand', sgn * off, CAT['nightstand']['d'] / 2)
                its.append(n)
                if lamp:
                    its.append(on_top('table_lamp', n))
    if rug:
        its.append(I('rug', 0, 1.55, w=2.6 if double else 1.7, d=1.6 if double else 1.3))
    if pic:
        its.append(I('picture', 0, .03, y=1.45))
    return g(its)


def desk_group(comp=True, lamp=True, side=1, chair='office_chair'):
    d = I('desk', 0, CAT['desk']['d'] / 2)
    its = [d]
    if comp:
        c = on_top('computer', d, 0.0, -.1)
        its.append(c)
        its.append(I(chair, 0, d.d + .28, PI, seat_of=c))
    else:
        its.append(I('chair', 0, d.d + .2, PI))
    if lamp:
        its.append(on_top('table_lamp', d, side * .48, -.12))
    return g(its)


def tv_sofa_group(total, corner=False, chairs=2, rug=True, sofa='sofa', tv=True, fire=False, lamp=0, side_plant=0):
    """media wall at z=0, sofa facing it with its back at z=total"""
    its = []
    if fire:
        its.append(I('fireplace', 0, CAT['fireplace']['d'] / 2))
        front = CAT['fireplace']['d']
    elif tv:
        st = I('tv_stand', 0, .21)
        its += [st, on_top('tv', st, 0, -.05)]
        front = .42
    s = I(sofa, 0, total - CAT[sofa]['d'] / 2, PI)
    its.append(s)
    ct_z = total - CAT[sofa]['d'] - .62 - .3
    if sofa == 'sofa_corner':
        ct_z = total - .9 - .62 - .3
        ct = I('coffee_table', .5, ct_z)
    else:
        ct = I('coffee_table', 0, ct_z)
    its.append(ct)
    if ct_z - .3 - front < .55:
        return None
    if rug:
        its.append(I('rug', 0, min(ct_z + .25, total - 1.0)))
    for i in range(chairs):
        sg = -1 if i == 0 else 1
        if sofa == 'sofa_corner':
            its.append(I('armchair', 1.95, ct_z - .1, -PI / 2))
        else:
            its.append(I('armchair', sg * 1.55, ct_z - .1, -sg * PI / 2))
    if lamp:
        its.append(I('floor_lamp', (1.45 if sofa == 'sofa_corner' else lamp * 1.28), total - .3))
    return g(its, [(-.7, front, .7, front + .55)])


def table_group(kind='dining_table', n=4, pend=True, rug=True):
    c = CAT[kind]
    its = [I(kind, 0, 0)]
    off = c['d'] / 2 + .17
    if kind == 'round_table':
        for i in range(n):
            a = i * 2 * PI / n
            its.append(I('chair', math.sin(a) * (c['w'] / 2 + .14), math.cos(a) * (c['w'] / 2 + .14), norm_ang(a + PI)))
    elif n == 2:
        its += [I('chair', 0, off, PI), I('chair', 0, -off, 0)]
    else:
        for sx in (-.38, .38):
            its += [I('chair', sx, off, PI), I('chair', sx, -off, 0)]
        if n >= 6:
            its += [I('chair', -(c['w'] / 2 + .17), 0, PI / 2), I('chair', c['w'] / 2 + .17, 0, -PI / 2)]
    if pend:
        its.append(I('pendant', 0, 0, y=CLEAR_H - CAT['pendant']['h'] - .25))
    if rug:
        its.append(I('rug', 0, 0, w=2.6 if kind != 'round_table' else 2.2, d=2.1))
    return g(its)


def kitchen_run(seq, uppers=True, hood=True):
    """straight run of modules along a wall"""
    ws = [CAT[k]['w'] for k in seq]
    x = -sum(ws) / 2
    its, fr = [], None
    n = 0
    for k, w in zip(seq, ws):
        it = I(k, x + w / 2, CAT[k]['d'] / 2, **({'variant': n % 3} if k == 'kitchen_base' else {}))
        its.append(it)
        n += 1
        if uppers and k == 'kitchen_base':
            its.append(I('kitchen_wall', x + w / 2, .17, y=WALL_Y, opt=1))
        if hood and k == 'stove':
            its.append(I('hood', x + w / 2, .225, y=1.55, opt=1))
        x += w
    t = sum(ws) / 2
    return g(its, [(-t, .7, t, 1.38)])


def kitchen_L(seqA, seqB, mir=False):
    """corner run: seqA along the wall, seqB along the left wall; origin in the corner"""
    c = CAT['kitchen_corner']['w']
    its = [I('kitchen_corner', c / 2, c / 2, mirror=mir)]
    x = c
    for k in seqA:
        w, d = CAT[k]['w'], CAT[k]['d']
        its.append(I(k, x + w / 2, d / 2))
        if k == 'kitchen_base':
            its.append(I('kitchen_wall', x + w / 2, .17, y=WALL_Y, opt=1))
        if k == 'stove':
            its.append(I('hood', x + w / 2, .225, y=1.55, opt=1))
        x += w
    xa = x
    z = c
    for k in seqB:
        w, d = CAT[k]['w'], CAT[k]['d']
        its.append(I(k, d / 2, z + w / 2, PI / 2))
        if k == 'kitchen_base':
            its.append(I('kitchen_wall', .17, z + w / 2, PI / 2, y=WALL_Y, opt=1))
        if k == 'stove':
            its.append(I('hood', .225, z + w / 2, PI / 2, y=1.55, opt=1))
        z += w
    zones = [(.95, .7, max(xa, 1.0), 1.36), (.7, .95, 1.36, max(z, 1.0))]
    if mir:
        for it in its:
            it.x = -it.x
            it.rot = norm_ang(-it.rot)
        zones = [(-b, a_, -a, d) for a, a_, b, d in zones]
    return g(its, zones)


# ------------------------------------------------------------------ rooms of a home

class Home:
    """furnishes a private house according to its profile"""

    def __init__(s, F, prof):
        s.F, s.p, s.rng = F, prof, F.rng

    def need(s, ok, room, what):
        if not ok:
            s.F.fail(f'{room.key}: could not place {what}')
        return ok

    def ceiling(s, r, kind='ceiling_lamp'):
        c = CAT[kind]
        for q in r.rects:
            if (q[2] - q[0]) * (q[3] - q[1]) < 2.5 and len(r.rects) > 1:
                continue
            x, z = (q[0] + q[2]) / 2, (q[1] + q[3]) / 2
            holes = [w for w in r.solids if w[4] in ('hole', 'stair')]
            best = None
            for dx in np.arange(q[0] + .6, q[2] - .5, .2):
                for dz in np.arange(q[1] + .6, q[3] - .5, .2):
                    if any(h[0] - .3 < dx < h[2] + .3 and h[1] - .3 < dz < h[3] + .3 for h in holes):
                        continue
                    d = math.hypot(dx - x, dz - z)
                    if best is None or d < best[0]:
                        best = (d, float(dx), float(dz))
            if best:
                it = I(kind, r3(best[1]), r3(best[2]), y=CLEAR_H - c['h'])
                it.room, it.level = r.key, r.level
                r.flats.append(it)

    def curtains(s, r):
        for sd in r.sides:
            for w0, w1, sill, h in sd['wins']:
                w = w1 - w0
                if w < .75 or sill > 1.2:
                    continue
                t = (w0 + w1) / 2
                x, z = (sd['face'] + sd['n'][0] * .07, t) if sd['axis'] == 0 else (t, sd['face'] + sd['n'][1] * .07)
                it = I('curtains', r3(x), r3(z), sd['rot'], y=.35, w=r3(w + .4))
                q = it.rect()
                if any(overlap(q, o.rect(), .01) and o.h + o.y > .9 for o in r.items):
                    continue
                r.flats.append(it)

    def pictures(s, r, n):
        for _ in range(n):
            w = s.rng.choice((.8, .6, .5, 1.0))
            r.wall(g([I('picture', 0, .025, y=s.rng.choice((1.35, 1.45, 1.5)), w=w, h=s.rng.choice((.6, .5, .7)))]), 'center', gap=.005, jitter=1.6, tries=4)

    def some(s, r, builds, **kw):
        for b in builds:
            if b is None:
                continue
            q = r.wall(b, **kw)
            if q:
                return q
        return None

    # -- rooms
    def hall(s, r):
        rng, p = s.rng, s.p
        if not r.wall(single('wardrobe', .6, act=None) if rng.random() < .35 else single('coat_rack', .35), 'corner'):
            s.need(r.wall(single('coat_rack', .3), 'any'), r, 'coat rack')
        s.need(r.wall(single('shoe_rack', .3), 'any'), r, 'shoe rack')
        r.wall(g([I('mirror', 0, .03, y=.35)]), 'any', gap=.0)
        if rng.random() < .7:
            c = I('console', 0, .16)
            r.wall(g([c, on_top(rng.choice(('plant_small', 'table_lamp')), c, rng.choice((-.2, .2)))]), 'any')
        r.wall(single('umbrella_stand'), 'corner')
        if rng.random() < .6:
            r.wall(single('plant_big'), 'corner')
        if (r.box[2] - r.box[0]) * (r.box[3] - r.box[1]) > 22:
            r.wall(single(rng.choice(('bench_indoor', 'armchair')), .4), 'any', tries=8)
            r.wall(single('plant_big'), 'corner')
        if p.get('grandclock'):
            r.wall(single('clock_grandfather', .3), 'any')
        s.pictures(r, 2)
        r.free(g([I('rug', 0, 0, w=1.6, d=1.0)]), target=(s.F.ctx.entries[0]['x'], s.F.ctx.entries[0]['z'] - 1.2), rots=(0,), tries=1)
        s.ceiling(r, 'ceiling_lamp')

    def living(s, r):
        rng, p = s.rng, s.p
        fire = p.get('fireplace')
        style = p.get('living', 'any')
        done = None
        if fire:
            at = p.get('fire_at')
            # cosy layout: the sofa looks at the fire, the TV stands on another wall
            st_ = I('tv_stand', 0, .21)
            tv = g([st_, on_top('tv', st_, 0, -.05)], [(-.6, .42, .6, 1.0)])
            state = r.snap()
            for ch in (2, 1, 0):
                for tot in (3.9, 3.55, 3.25, 3.15):
                    b = None if done else tv_sofa_group(tot, chairs=ch, tv=False, fire=True)
                    if b and r.wall(b, 'center' if not at else 'any', near=at, jitter=.3 if not at else 0, tries=6):
                        done = r.wall(tv, 'center', tries=20) or r.wall(g(tv[0]), 'any', tries=40)
                        if not done:
                            r.restore(state)
            if not done:
                s.need((at and (r.wall(single('fireplace', .6), 'any', near=at, jitter=0, tries=25))) or r.wall(single('fireplace', .6), 'center', tries=25), r, 'fireplace')
        opts = []
        for sofa in (('sofa_corner', 'sofa') if style == 'corner' else ('sofa',)):
            for ch in ((2, 1, 0) if sofa == 'sofa' else (1, 0)):
                for tot in ((3.9, 3.6, 3.35, 3.2) if sofa == 'sofa' else (4.2, 3.9, 3.7)):
                    for lp in (rng.choice((-1, 1)), 0):
                        opts.append((sofa, ch, tot, lp))
        # sofa against the opposite wall when the room is about that deep
        for sofa, ch, tot, lp in ([] if done else opts):
            b = tv_sofa_group(tot, chairs=ch, sofa=sofa, lamp=lp if ch < 2 or lp else 0)
            if b is None:
                continue
            done = r.wall(b, 'center', tries=5, avoid=(s.F.ctx.entries[0]['x'], s.F.ctx.entries[0]['z']))
            if done:
                break
        s.need(done, r, 'sofa group')
        for k in p.get('living_items', []):
            s.special(r, k)
        if rng.random() < .75 and not p.get('nobooks'):
            r.wall(single('bookshelf', .5), 'clear')
        if not any(i.kind == 'floor_lamp' for i in r.items):
            r.wall(single('floor_lamp'), 'corner')
        if not any(i.kind == 'armchair' for i in r.items):
            r.wall(single('armchair', .5), 'corner')
        for _ in range(2 + (p.get('plants', 0) > 1)):
            r.wall(single('plant_big'), 'corner')
        if rng.random() < .5:
            d = I('dresser', 0, .24)
            r.wall(g([d, on_top('plant_small', d, .3), on_top('table_lamp', d, -.35)], [(-.5, .5, .5, 1.0)]), 'any')
        s.pictures(r, 3)
        r.wall(g([I('clock_wall', 0, .03, y=1.75)]), 'center', gap=0)
        s.curtains(r)
        s.ceiling(r, 'chandelier' if p.get('chandelier') else 'ceiling_lamp')

    def kitchen(s, r):
        rng, p = s.rng, s.p
        B, S, T, F_, O = 'kitchen_base', 'kitchen_sink', 'stove', 'fridge', 'oven_tall'
        straight = [[F_, B, S, B, T, B, O], [F_, B, S, B, T, B], [O, B, T, B, S, B, F_], [F_, B, S, T, B], [B, T, B, S, F_], [F_, S, B, T], [T, B, S, F_], [F_, S, T]]
        ells = [([S, B, F_], [T, B]), ([S, B], [B, T, B, F_]), ([S], [B, T, B, F_]), ([S, B, F_], [B, T, B]), ([B, T, B, F_], [S, B]), ([S, B], [B, T, B, F_]), ([T, B, F_], [B, S]), ([B, S, F_], [T, B]), ([S, F_], [T, B]), ([T, F_], [S, B]), ([S], [T, F_])]
        done = None

        ells = [([S, B, F_], [T, B]), ([S, B], [T, B, F_]), ([B, S], [B, T, F_]), ([S], [B, T, B, F_])] + ells
        rng.shuffle(ells)
        ells.sort(key=lambda q: -len(q[0]) - len(q[1]))
        shape = p.get('kitchen') or rng.choice(('L', 'I', 'L'))
        order = [('L', q) for q in ells] + [('I', q) for q in straight] if shape == 'L' else [('I', q) for q in straight[:3]] + [('L', q) for q in ells] + [('I', q) for q in straight[3:]]
        # small kitchens: the fridge stands on its own by another wall
        order += [('S', q) for q in (([S, B], [B, T, B]), ([S], [B, T, B]), ([S, B], [B, T]), ([S], [T, B]), ([S], [B, T]), ([B, T], [S]), ([T, B], [S]))]
        order += [('D', q) for q in ([B, T, B], [T, B], [B, T])]
        state = r.snap()
        for strict in (True, False):
            for sh, q in order:
                if sh == 'L':
                    for mir in rng.sample((False, True), 2):
                        done = done or s.put_kitchen(r, kitchen_L(q[0], q[1], mir), True, strict)
                elif sh == 'S':
                    for mir in rng.sample((False, True), 2):
                        if not done and s.put_kitchen(r, kitchen_L(q[0], q[1], mir), True, strict):
                            done = r.wall(single('fridge', .7), 'corner', tries=30)
                            if not done:
                                r.restore(state)
                elif sh == 'D':
                    if s.put_kitchen(r, kitchen_run(q), False, strict):
                        done = r.wall(single('kitchen_sink', .6), 'any', tries=40) and r.wall(single('fridge', .7), 'corner', tries=30)
                        if not done:
                            r.restore(state)
                else:
                    done = s.put_kitchen(r, kitchen_run(q), False, strict)
                if done:
                    break
            if done:
                break
        s.need(done, r, 'kitchen units')
        big = (r.box[2] - r.box[0]) * (r.box[3] - r.box[1])
        if big > 13 and p.get('island', True):
            its = [I('kitchen_island', 0, 0), I('bar_stool', -.4, .62, PI), I('bar_stool', .4, .62, PI), I('pendant', 0, 0, y=CLEAR_H - .8)]
            r.free(g(its), rots=(0, PI / 2, PI, -PI / 2), tries=8)
        else:
            r.wall(g([I('round_table', 0, .56), I('stool', -.75, .56, PI / 2)]), 'corner', tries=4) if big > 11 else None
        r.wall(single('plant_big'), 'corner', tries=4)
        if p.get('winerack'):
            r.wall(single('wine_rack'), 'any', tries=6)
        r.wall(g([I('clock_wall', 0, .03, y=1.8)]), 'center', gap=0, tries=3)
        s.ceiling(r)

    def put_kitchen(s, r, b, corner=False, strict=True):
        """tries a run at each wall; the hood and one wall unit are obligatory, the rest hangs where no window is"""
        its, zones = b
        base = [i for i in its if not i.opts.get('opt')]
        tops = [i for i in its if i.opts.get('opt')]
        hoods, ups = [i for i in tops if i.kind == 'hood'], [i for i in tops if i.kind == 'kitchen_wall']
        if strict and not ups:
            return None
        sets = [hoods + [u] for u in ups]
        if not strict:
            sets = [hoods, []]
        best = None
        for extra in sets:
            if corner:
                for sd in s.F.rng.sample(r.sides, len(r.sides)):
                    for end in (0, 1):
                        if not r.is_corner(sd, end):
                            continue
                        t = sd['lo'] + .012 if end == 0 else sd['hi'] - .012
                        sg = math.cos(sd['rot']) if sd['axis'] == 1 else -math.sin(sd['rot'])
                        # local +x must point into the wall range
                        if ((sg > 0) == (end == 1)) != base[0].mirror:
                            continue
                        px, pz = (sd['face'] + sd['n'][0] * .012, t) if sd['axis'] == 0 else (t, sd['face'] + sd['n'][1] * .012)
                        if r.try_put(*r.group_at((base + extra, zones), px, pz, sd['rot'])):
                            best = (px, pz, sd['rot'])
                            break
                    if best:
                        break
            else:
                q = r.wall((base + extra, zones), 'corner', gap=.012, tries=8)
                if q:
                    rot = q[0].rot
                    dx, dz = loc2w(0, 0, rot, base[0].x, base[0].z)
                    best = (q[0].x - dx, q[0].z - dz, rot)
            if best:
                tops = [t for t in tops if t not in extra]
                break
        if not best:
            return None
        for t in tops:
            gi, _ = r.group_at(([t], []), *best)
            r.try_put(gi)
        # small things on the worktop
        bases = [i for i in r.items if i.kind in ('kitchen_base', 'kitchen_corner')]
        if bases:
            b0 = s.F.rng.choice(bases)
            r.try_put([on_top('coffee_machine', b0, 0, 0)])
            rest = [b for b in bases if b is not b0]
            if rest:
                r.try_put([on_top('plant_small', s.F.rng.choice(rest), 0, 0)])
        return True

    def dining(s, r):
        rng, p = s.rng, s.p
        kinds = [('dining_table', 6), ('dining_table', 4), ('round_table', 4), ('round_table', 3), ('dining_table', 2), ('round_table', 2)]
        if p.get('round'):
            kinds = kinds[2:4] + kinds
        done = None
        for k, n in kinds:
            done = r.free(table_group(k, n, rug=rng.random() < .6 or k == 'round_table'), tries=10) or r.free(table_group(k, n, rug=False), tries=6)
            if done:
                break
        s.need(done, r, 'dining table')
        d = I('dresser', 0, .24)
        r.wall(g([d, on_top('plant_small', d, .3), on_top('table_lamp', d, -.35)]), 'center', tries=6)
        for k in p.get('dining_items', []):
            s.special(r, k)
        for _ in range(2):
            r.wall(single('plant_big'), 'corner', tries=5)
        if p.get('kids'):
            r.wall(single('highchair'), 'corner', tries=3) if p['kids'] == 'small' else None
        s.pictures(r, 2)
        s.curtains(r)

    def bath(s, r, main):
        rng = s.rng
        tub = main == (s.p.get('tub', 'up') == 'up')
        ok = None
        big = [single('bathtub', .45), single('shower', .5)] if tub else [single('shower', .5), single('bathtub', .45)]
        for b in big:
            ok = r.wall(b, 'corner', tries=30)
            if ok:
                break
        s.need(ok, r, 'shower/tub')
        s.need(r.wall(single('toilet', .5), 'any', tries=40), r, 'toilet')
        s.need(r.wall(g([I('bath_sink', 0, .24), I('mirror', 0, .03, y=1.1, h=.9)], [(-.3, .5, .3, 1.0)]), 'any', tries=30)
               or r.wall(g([I('bath_sink', 0, .24)]), 'any', tries=40), r, 'bath sink')
        if not main or rng.random() < .3:
            r.wall(single('washing_machine', .45), 'corner', tries=20)
        r.wall(single('laundry_basket'), 'corner', tries=8)
        r.wall(g([I('towel_rail', 0, .06, y=.9)]), 'any', gap=0, tries=6)
        r.wall(single('plant_big'), 'corner', tries=3) if (r.box[2] - r.box[0]) * (r.box[3] - r.box[1]) > 9 else None
        s.ceiling(r)

    def bedroom_main(s, r):
        rng, p = s.rng, s.p
        sides = [(True, True), (True, False), (False, True)]
        ok = None
        for l, rr in sides:
            ok = r.wall(bed_group(True, l, rr), 'center', tries=16) or r.wall(bed_group(True, l, rr, pic=False), 'center', tries=16)
            if ok:
                break
        s.need(ok or r.wall(bed_group(True, False, False, pic=False, rug=False), 'any', tries=60), r, 'double bed')
        s.need(r.wall(single('wardrobe', .6), 'clear', tries=30), r, 'wardrobe')
        s.special(r, 'chest')
        if r.wall(single('wardrobe', .5, act=None), 'clear', tries=3) is None or rng.random() < .8:
            d = I('dresser', 0, .24)
            r.wall(g([d, I('mirror', 0, .03, y=1.0, h=1.1, w=.8), on_top('plant_small', d, .4)], [(-.5, .5, .5, 1.0)]), 'any', tries=6) or r.wall(single('dresser', .45), 'any', tries=8)
        for k in p.get('main_items', []):
            s.special(r, k)
        if p.get('vanity', rng.random() < .5):
            r.wall(single('vanity', .5), 'any', tries=6)
        if rng.random() < .8:
            r.wall(single('armchair', .3), 'corner', tries=5)
        r.wall(single('plant_big'), 'corner', tries=5)
        r.wall(single('mirror', y=.3, d=.06), 'any', gap=0, tries=4)
        s.pictures(r, 2)
        s.curtains(r)
        s.ceiling(r)

    def bedroom_2(s, r):
        rng, p = s.rng, s.p
        kid = p.get('kids')
        ok = r.wall(bed_group(False, True, False, bid='bed_2'), 'corner', tries=20) or r.wall(bed_group(False, False, True, bid='bed_2'), 'corner', tries=20) \
            or r.wall(bed_group(False, False, False, pic=False, rug=False, bid='bed_2'), 'any', tries=60)
        s.need(ok, r, 'second bed')
        s.need(r.wall(single('wardrobe', .6, act=ACT['wardrobe'] if True else None), 'clear', tries=30), r, 'wardrobe')
        if kid or not s.has_study:
            s.need(r.wall(desk_group(True), 'any', tries=20), r, 'desk')
        if kid:
            r.wall(single('toy_chest', .4), 'any', tries=8)
            r.free(g([I('toys', 0, 0)]), tries=6)
        for k in p.get('second_items', []):
            s.special(r, k)
        if rng.random() < .8:
            r.wall(single('bookshelf', .5), 'clear', tries=6)
        else:
            r.wall(single('dresser', .45), 'any', tries=6)
        if not any(i.kind == 'dresser' for q in s.F.rooms.values() for i in q.items):
            r.wall(single('dresser', .4), 'any', tries=30)
        r.wall(single('plant_big'), 'corner', tries=4)
        s.pictures(r, 2)
        s.curtains(r)
        s.ceiling(r)

    def study(s, r):
        rng, p = s.rng, s.p
        s.need(r.wall(desk_group(True), 'center', tries=20) or r.wall(desk_group(True, lamp=False), 'any', tries=40), r, 'desk')
        for k in p.get('study_items', []):
            s.special(r, k)
        p['study_items'] = []
        r.wall(single('bookshelf', .5), 'clear', tries=8)
        if rng.random() < .6:
            r.wall(single('bookshelf', .5), 'clear', tries=5)
        r.wall(single('armchair', .3), 'corner', tries=6)
        r.wall(single('plant_big'), 'corner', tries=5)
        s.pictures(r, 2)
        s.curtains(r)
        s.ceiling(r)

    def storage(s, r):
        rng, p = s.rng, s.p
        r.wall(single('wardrobe', .5), 'clear', tries=10)
        for k in p.get('hobby', ['sewing_table', 'dresser']):
            s.special(r, k)
        r.wall(single('chest' if False else 'crate'), 'corner', tries=5)
        r.wall(single('laundry_basket'), 'corner', tries=5)
        r.wall(single('mirror', y=.3), 'any', gap=0, tries=4)
        s.pictures(r, 1)
        s.ceiling(r)

    def corridor(s, r):
        rng = s.rng
        if rng.random() < .6:
            r.wall(single('bookshelf', .45), 'any', tries=8)
        c = I('console', 0, .16)
        r.wall(g([c, on_top('plant_small', c, .2), on_top('table_lamp', c, -.25)]), 'any', tries=8)
        r.wall(single('armchair', .35), 'corner', tries=6)
        for _ in range(2):
            r.wall(single('plant_big'), 'corner', tries=6)
        s.pictures(r, 3)
        s.curtains(r)
        s.ceiling(r)

    def special(s, r, k):
        """profession and hobby objects; `k` may be a kind or a named set"""
        front = {'piano': 0, 'easel': .4, 'telescope': 0, 'chest': .5, 'aquarium': .4, 'treadmill': .4, 'wardrobe': .5, 'dresser': .4, 'bookshelf': .45, 'chess_table': 0}
        if k == 'piano':
            p = I('piano', 0, .3)
            b = [g([p, I('stool', 0, .85, PI, seat_of=p)])]
            pref = 'center'
        elif k == 'sewing_table':
            t = I('sewing_table', 0, .25)
            b, pref = [g([t, I('stool', 0, .68, PI, seat_of=t)])], 'any'
        elif k == 'chess_table':
            t = I('chess_table', 0, 0, act=ACT['chess_table'])
            b = g([t, I('chair', 0, .6, PI, seat_of=t), I('chair', 0, -.6, 0, seat_of=t)])
            if not r.free(b, tries=10, rots=(PI / 2, 0)):
                s.F.fail(f'{r.key}: could not place chess table')
            return
        elif k in ('easel', 'telescope'):
            b, pref = [single(k, .5)], 'any'
        elif k == 'desk':
            b, pref = [desk_group(True), desk_group(True, lamp=False)], 'any'
        else:
            b, pref = [single(k, front.get(k, .25 if CAT[k]['h'] > .5 else 0))], 'any'
        got = None
        for q in b:
            got = r.wall(q, pref, tries=30)
            if got:
                break
        if not got and k in ('piano', 'chest', 'easel', 'guitar_stand', 'telescope', 'bird_cage', 'desk', 'aquarium', 'pet_bed', 'pet_bowl'):
            got = r.wall(g(b[0][0]), 'any', tries=80)
            if not got:
                s.F.fail(f'{r.key}: could not place {k}')

    def run(s):
        rooms = s.F.rooms
        types = {}
        for r in rooms.values():
            types.setdefault(r.type, []).append(r)
        s.has_study = 'study' in types
        p = s.p
        # objects assigned to rooms by the profile: {'room type': [kinds]}
        put = {k: list(v) for k, v in p.get('put', {}).items()}
        for t, tgt in (('living', 'living_items'), ('dining', 'dining_items'), ('bedroom_main', 'main_items'), ('bedroom_2', 'second_items'), ('study', 'study_items'),
                       ('storage', 'hobby')):
            if t in put and (t in types or t == 'living'):
                p[tgt] = list(p.get(tgt, [])) + put.pop(t)
        if 'study' not in types and p.get('study_items'):
            p['living_items'] = p.get('living_items', []) + p['study_items']
        if 'storage' not in types and p.get('hobby'):
            p['second_items'] = p.get('second_items', []) + p['hobby']
        n = 0
        for r in rooms.values():
            if r.type == 'bath':
                s.bath(r, r.level == 1)
            elif r.type == 'greenhouse':
                s.greenhouse(r)
            elif r.type == 'workshop':
                s.workshop(r)
            else:
                getattr(s, r.type)(r)
        for t, ks in put.items():
            for r in types.get(t, []):
                for k in ks:
                    s.special(r, k)
                break

    def greenhouse(s, r):
        for k in ('planter_table', 'flower_shelf', 'planter_table', 'flower_bucket', 'flower_bucket', 'flower_shelf'):
            r.wall(single(k, .3 if k != 'flower_bucket' else 0), 'any', tries=6)
        r.wall(single('armchair', .3), 'corner', tries=6)
        for _ in range(3):
            r.wall(single('plant_big'), 'corner', tries=6)
        s.ceiling(r)

    def workshop(s, r):
        for k in ('workbench', 'tool_cabinet', 'crate', 'barrel', 'crate'):
            r.wall(single(k, .5 if CAT[k]['w'] > 1 else 0), 'any', tries=8)
        for k in s.p.get('workshop_items', []):
            s.special(r, k)
        s.ceiling(r)


# ------------------------------------------------------------------ colours

class Theme:
    """palette of an interior: wood, fabric, accent"""
    WHITE = ('#f4f1ea', '#e4e2dc')

    def __init__(s, wood='#a9713f', wood2='#7d4f2b', fabric='#8a6f5a', fabric2='#d9b36c', accent='#c9553d', kitchen='#e8dcc2', top='#8b6a4a', leaf='#4f8a3f', appliance='#e9e6df',
                 rug=None, curtain=None, bed=None, public=False, vshift=0):
        s.__dict__.update(wood=wood, wood2=wood2, fabric=fabric, fabric2=fabric2, accent=accent, kitchen=kitchen, top=top, leaf=leaf, appliance=appliance, rug=rug or accent,
                          curtain=curtain or fabric2, bed=bed or accent, public=public, vshift=vshift)

    def variant(s, it, rng):
        return (s.vshift + rng.randrange(3)) % 4

    def colors(s, it, rng):
        k = it.kind
        if k in ('sofa', 'sofa_corner', 'armchair'):
            return s.fabric, s.fabric2
        if k == 'office_chair':
            return '#3d4350', s.accent
        if k in ('kitchen_base', 'kitchen_sink', 'kitchen_corner', 'kitchen_wall', 'kitchen_island'):
            return s.kitchen, s.top
        if k in ('fridge', 'stove', 'oven_tall', 'hood', 'washing_machine', 'coffee_machine'):
            return s.appliance, '#4a4d52'
        if k in ('toilet', 'bath_sink', 'bathtub', 'shower', 'sink_utility'):
            return '#f7f7f4', '#9fc6d4'
        if k in ('bed_double', 'bed_single', 'bunk_bed', 'crib'):
            return s.wood, (s.bed if it.room != 'bedroom_2' else s.fabric2)
        if k == 'rug':
            return s.rug, s.fabric2
        if k in ('curtains', 'towel_rail'):
            return s.curtain, s.accent
        if k in ('plant_big', 'plant_small'):
            return s.leaf, rng.choice(('#c0693f', '#e8e2d6', '#6f8fa8', s.accent))
        if k == 'picture':
            return s.wood2, rng.choice(('#7fb0c9', '#e0a458', '#8fb27a', '#c9736b', '#a593c9'))
        if k in ('floor_lamp', 'table_lamp', 'pendant', 'chandelier', 'ceiling_lamp'):
            return s.wood2, '#ffe2a6'
        if k in ('mirror', 'clock_wall'):
            return s.wood2, '#dfeaf0'
        if k in ('tv', 'computer'):
            return '#23262c', '#6fb7e6'
        if k == 'fireplace':
            return '#9a948a', s.wood2
        if k in ('toys', 'toy_chest'):
            return '#e85d5d', '#4aa3df'
        return s.wood, s.wood2
