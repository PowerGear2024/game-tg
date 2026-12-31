"""Proves that every generated building works for a walking body.

    python tools/worldgen/validate_buildings.py [ids...]

Rasterises each building at 0.1 m with the movement rules of CONTRACT §3 (body radius 0.25, step 0.42, drop 0.6) and floods it
from the street: entry, all rooms on all levels, the stairs both ways, balconies and all approach points have to be reached.
"""
import math
import os
import sys
import time

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import houses  # noqa: E402
from furnish import DENSITY, SEATS, TABLES, corner_parts, counts_as_furniture  # noqa: E402
from plans import BODY_H, BODY_R, FLOOR, STEP_UP, aabb, fwd, loc2w, overlap  # noqa: E402

C, DROP = 0.1, 0.6
WALLISH = {'picture', 'mirror', 'curtains', 'clock_wall', 'towel_rail', 'kitchen_wall', 'hood', 'blackboard', 'notice_board', 'pendant', 'chandelier', 'ceiling_lamp', 'rug', 'tv', 'table_lamp',
           'computer', 'plant_small', 'coffee_machine', 'globe'}
NEED_HOUSE = [('sofa', 'sofa_corner'), ('armchair',), ('coffee_table',), ('tv',), ('tv_stand',), ('rug',), ('floor_lamp',), ('picture',), ('plant_big',), ('kitchen_sink',), ('stove',), ('hood',), ('fridge',),
              ('kitchen_base', 'kitchen_corner'), ('kitchen_wall',), ('dining_table', 'round_table'), ('chair',), ('pendant',), ('wardrobe',), ('coat_rack', 'wardrobe'), ('shoe_rack',), ('mirror',), ('toilet',), ('bath_sink',),
              ('shower', 'bathtub'), ('washing_machine',), ('bed_double',), ('bed_single',), ('nightstand',), ('dresser',), ('desk',), ('computer',), ('chest',), ('curtains',), ('ceiling_lamp', 'chandelier')]
STAFF = dict(pub_shop=1, pub_cafe=2, pub_bakery=2, pub_clinic=2, pub_school=1, pub_garage=3, pub_police=2, pub_post=2, pub_farm=2, pub_flowers=1, pub_hall=2, pub_inn=1)


def in_box(X, Z, o, pad=0.0):
    c, s = math.cos(o['rotY']), math.sin(o['rotY'])
    dx, dz = X - o['x'], Z - o['z']
    return np.abs(dx * c - dz * s) <= o['hw'] + pad, np.abs(dx * s + dz * c) <= o['hd'] + pad, dx * s + dz * c


class Raster:
    def __init__(s, B):
        s.B = B
        x0 = min([c['x'] - max(c.get('hw', 0), c.get('hd', 0), c.get('r', 0)) for c in B['colliders']] + [q['x'] - max(q['hw'], q['hd']) for q in B['supports']]) - 1.2
        x1 = max([c['x'] + max(c.get('hw', 0), c.get('hd', 0), c.get('r', 0)) for c in B['colliders']] + [q['x'] + max(q['hw'], q['hd']) for q in B['supports']]) + 1.2
        z0 = min([c['z'] - max(c.get('hw', 0), c.get('hd', 0), c.get('r', 0)) for c in B['colliders']] + [q['z'] - max(q['hw'], q['hd']) for q in B['supports']]) - 1.2
        z1 = max([c['z'] + max(c.get('hw', 0), c.get('hd', 0), c.get('r', 0)) for c in B['colliders']] + [q['z'] + max(q['hw'], q['hd']) for q in B['supports']]) + 1.2
        s.x0, s.z0 = round(x0, 1) + .003, round(z0, 1) + .007
        s.nx, s.nz = int((x1 - x0) / C) + 1, int((z1 - z0) / C) + 1
        X, Z = s.x0 + C * np.arange(s.nx)[:, None], s.z0 + C * np.arange(s.nz)[None, :]
        cols = list(B['colliders'])
        for d in B['doors']:
            n = [(d['hinge'], d['w'])] if d['style'] != 'double' else [(-1, d['w'] / 2), (1, d['w'] / 2)]
            for h, lw in n:
                a = math.radians(100)
                ux, uz = -h * math.cos(a), d['swing'] * math.sin(a)
                cx, cz = h * d['w'] / 2 + ux * lw / 2, uz * lw / 2
                wx, wz = loc2w(d['x'], d['z'], d['rotY'], cx, cz)
                dx, dz = loc2w(0, 0, d['rotY'], ux, uz)
                cols.append(dict(t='b', x=wx, z=wz, hw=lw / 2, hd=.03, rotY=math.atan2(-dz, dx), y0=d['y'], y1=d['y'] + d['h']))
        s.cols = cols
        L = []
        w2, d2 = B['w'] / 2, B['d'] / 2
        terr = ~((np.abs(X) < w2) & (np.abs(Z) < d2))
        L.append((np.where(terr, 0.0, -99.0), 'terrain'))
        for q in B['supports']:
            a, b, lz = in_box(X, Z, q)
            y = np.full((s.nx, s.nz), q['y'], float) if q['kind'] == 'flat' else q['y'] + (q['y1'] - q['y']) * (lz + q['hd']) / (2 * q['hd'])
            L.append((np.where(a & b, y, -99.0), q['tag']))
        s.H = np.stack([l[0] for l in L])
        s.tags = [l[1] for l in L]
        free = s.H > -50
        for c in cols:
            e = (c['r'] if c['t'] == 'c' else math.hypot(c['hw'], c['hd'])) + BODY_R + C
            i0, i1 = max(0, int((c['x'] - e - s.x0) / C)), max(0, int((c['x'] + e - s.x0) / C) + 2)
            j0, j1 = max(0, int((c['z'] - e - s.z0) / C)), max(0, int((c['z'] + e - s.z0) / C) + 2)
            dx, dz = X[i0:i1] - c['x'], Z[:, j0:j1] - c['z']
            if c['t'] == 'c':
                near = dx * dx + dz * dz < (c['r'] + BODY_R) ** 2
            else:
                cs, sn = math.cos(c['rotY']), math.sin(c['rotY'])
                ax = np.maximum(np.abs(dx * cs - dz * sn) - c['hw'], 0)
                az = np.maximum(np.abs(dx * sn + dz * cs) - c['hd'], 0)
                near = ax * ax + az * az < (BODY_R - 1e-6) ** 2
            H = s.H[:, i0:i1, j0:j1]
            free[:, i0:i1, j0:j1] &= ~(near[None] & (c['y0'] < H + BODY_H) & (c['y1'] > H + STEP_UP * .7))
        s.free = free
        order = np.argsort(-s.H, axis=0)
        s.order = order
        s.Hs = np.take_along_axis(s.H, order, 0)
        s.Fs = np.take_along_axis(free, order, 0)

    def flood(s, x, z, y=0.0):
        nk, nx, nz = s.H.shape
        Hs, Fs = s.Hs.tolist(), s.Fs.tolist()
        cnt = (s.Hs > -50).sum(0).tolist()

        def ground(i, j, y):
            for k in range(cnt[i][j]):
                h = Hs[k][i][j]
                if h <= y + STEP_UP:
                    return (k, h) if h >= y - DROP else None
            return None
        i, j = int(round((x - s.x0) / C)), int(round((z - s.z0) / C))
        g = ground(i, j, y)
        seen = {}
        if not g or not Fs[g[0]][i][j]:
            return seen
        seen[i, j, round(g[1], 2)] = 1
        st = [(i, j, g[1])]
        while st:
            i, j, y = st.pop()
            for a, b in ((i + 1, j), (i - 1, j), (i, j + 1), (i, j - 1)):
                if a < 0 or b < 0 or a >= nx or b >= nz:
                    continue
                g = ground(a, b, y)
                if not g:
                    continue
                k = (a, b, round(g[1], 2))
                if k in seen or not Fs[g[0]][a][b]:
                    continue
                seen[k] = 1
                st.append((a, b, g[1]))
        return seen


def rect_of(f, pad=0.0):
    return aabb(f['x'], f['z'], f['w'] / 2 + pad, f['d'] / 2 + pad, f['rotY'])


def parts_of(f):
    """collision footprint: a corner sofa is an L"""
    if f['kind'] == 'round_table':
        return [dict(f, w=.76, d=.76, rotY=f['rotY'] + a) for a in (0, math.pi / 4)]
    if f['kind'] != 'sofa_corner':
        return [f]
    out = []
    for lx, lz, w, d in corner_parts(f.get('mirror')):
        x, z = loc2w(f['x'], f['z'], f['rotY'], lx, lz)
        out.append(dict(f, x=x, z=z, w=w, d=d))
    return out


def tucked(a, b):
    """seats may stand up to 12 cm under a table top"""
    s, t = (a, b) if a['kind'] in SEATS else (b, a)
    return s['kind'] in SEATS and t['kind'] in TABLES


def corners(f):
    return [loc2w(f['x'], f['z'], f['rotY'], a * f['w'] / 2, b * f['d'] / 2) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]


def obb_overlap(a, b, eps=.012):
    if not overlap(rect_of(a), rect_of(b), eps):
        return False
    ca, cb = corners(a), corners(b)
    for r in (a['rotY'], a['rotY'] + math.pi / 2, b['rotY'], b['rotY'] + math.pi / 2):
        ux, uz = math.sin(r), math.cos(r)
        pa, pb = [x * ux + z * uz for x, z in ca], [x * ux + z * uz for x, z in cb]
        if max(pa) - eps <= min(pb) or max(pb) - eps <= min(pa):
            return False
    return True


def room_density(B):
    """[(room id, type, net area, share of floor covered by standing furniture, radius of the largest bare circle, limits)]"""
    out = []
    for L in B['levels']:
        y = FLOOR[L['level']]
        blocks = []
        if L['level'] == 0:
            for st in B['stairs']:
                blocks += [aabb(p['x'], p['z'], p['hw'], p['hd'], p.get('rotY', 0)) for p in st['parts']]
        blocks += [h[:4] for h in L.get('holes', [])]
        for r in L['rooms']:
            fs = [f for f in B['furniture'] if f['room'] == r['id'] and abs(f['y'] - y) < .05 and (counts_as_furniture(f['kind']) or f['kind'] == 'rug')]
            x0, z0 = min(q[0] for q in r['rects']), min(q[1] for q in r['rects'])
            x1, z1 = max(q[2] for q in r['rects']), max(q[3] for q in r['rects'])
            gx, gz = np.meshgrid(np.arange(x0 + .05, x1, .1), np.arange(z0 + .05, z1, .1), indexing='ij')
            dom = np.zeros(gx.shape, bool)
            for q in r['rects']:
                dom |= (gx > q[0]) & (gx < q[2]) & (gz > q[1]) & (gz < q[3])
            for q in blocks:
                dom &= ~((gx > q[0]) & (gx < q[2]) & (gz > q[1]) & (gz < q[3]))
            V = np.where(dom, 9.0, 0.0)
            edge = list(blocks) + [rect_of(f) for f in fs]
            for w in L['walls']:
                edge.append((min(w['ax'], w['bx']) - .06, min(w['az'], w['bz']) - .06, max(w['ax'], w['bx']) + .06, max(w['az'], w['bz']) + .06))
            for q in edge:
                dx, dz = np.maximum(np.maximum(q[0] - gx, gx - q[2]), 0), np.maximum(np.maximum(q[1] - gz, gz - q[3]), 0)
                V = np.minimum(V, np.hypot(dx, dz))
            area = max(1.0, dom.sum() * .01)
            cov = sum(f['w'] * f['d'] for f in fs if f['kind'] != 'rug') / area
            out.append((r['id'], r['type'], area, cov, float(V.max()), DENSITY.get(r['type'])))
    return out


def sparse_rooms(B):
    err = []
    for rid, t, area, cov, void, lim in room_density(B):
        if lim is None:
            err.append(f'{rid}: no density rule for room type {t}')
        elif (cov < lim[0] and (void > 1.0 or t not in ('hall', 'corridor'))) or void > lim[1] + .1:      # a mere passage beside the stairs is not an empty hall
            err.append(f'{rid} ({t}, {area:.0f} m2) looks empty: furniture on {cov:.0%} of the floor (min {lim[0]:.0%}), bare circle r={void:.2f} m (max {lim[1] + .1:.2f})')
    return err


def validate(B, verbose=False):
    err = []
    bid = B['id']
    house = B['kind'] == 'house'
    # ---- static checks
    ids = [o['id'] for k in ('furniture', 'doors', 'stairs', 'supports', 'colliders') for o in B[k]] + [r['id'] for l in B['levels'] for r in l['rooms']]
    ids += [w['id'] for l in B['levels'] for w in l['walls']] + [o['id'] for l in B['levels'] for w in l['walls'] for o in w['openings']]
    if len(ids) != len(set(ids)):
        err.append('duplicate ids: ' + str([i for i in set(ids) if ids.count(i) > 1][:4]))
    iids = [i['id'] for i in B['interact']]
    if len(iids) != len(set(iids)):
        err.append('duplicate interact ids')
    rooms = {r['id']: (l['level'], r) for l in B['levels'] for r in l['rooms']}
    walls = [[c for c in B['colliders'] if c['tag'] in ('wall', 'wall_ext') and abs(c['y0'] - (0 if lv == 0 else FLOOR[1])) < .01] for lv in range(len(B['levels']))]
    F = B['furniture']
    colided = {c['id'].split('#')[0] for c in B['colliders'] if '#' in c['id']}
    for f in F:
        if f['room'] not in rooms or rooms[f['room']][0] != f['level']:
            err.append(f"{f['id']}: wrong room")
            continue
        q = rect_of(f)
        area = sum(max(0, min(q[2], r[2]) - max(q[0], r[0])) * max(0, min(q[3], r[3]) - max(q[1], r[1])) for r in rooms[f['room']][1]['rects'])
        if area < (q[2] - q[0]) * (q[3] - q[1]) - 2e-3:
            err.append(f"{f['id']}: outside of its room")
        if f['kind'] != 'curtains' and f['y'] < FLOOR[f['level']] + 2.2 and any(overlap(q, (w['x'] - w['hw'], w['z'] - w['hd'], w['x'] + w['hw'], w['z'] + w['hd']), .035 if f['kind'] in WALLISH else .006) for w in walls[f['level']]):
            err.append(f"{f['id']}: inside a wall")
        if f['kind'] not in WALLISH and f['kind'] not in ('pet_bowl', 'pet_bed', 'toys') and f['id'] not in colided:
            err.append(f"{f['id']}: has no collider")
    solid = [f for f in F if f['kind'] not in WALLISH]
    for i, a in enumerate(solid):
        for b in solid[i + 1:]:
            if a['level'] == b['level'] and a['y'] < b['y'] + b['h'] - .01 and b['y'] < a['y'] + a['h'] - .01 and overlap(rect_of(a), rect_of(b), .01) \
                    and any(obb_overlap(p, q, .12 if tucked(a, b) else .012) for p in parts_of(a) for q in parts_of(b)):
                err.append(f"{a['id']} overlaps {b['id']}")
    for d in B['doors']:
        n = [(d['hinge'], d['w'])] if d['style'] != 'double' else [(-1, d['w'] / 2), (1, d['w'] / 2)]
        for h, lw in n:
            hx, hz = loc2w(d['x'], d['z'], d['rotY'], h * d['w'] / 2, 0)
            for f in solid:
                if f['level'] != d['level'] or f['y'] > d['y'] + d['h']:
                    continue
                q = rect_of(f)
                if math.hypot(f['x'] - hx, f['z'] - hz) > lw + 1.8:
                    continue
                # sample the quarter disc swept by the leaf
                hit = False
                for a in range(4, 101, 6):
                    a = math.radians(a)
                    for t in (.35, .7, 1.0):
                        lx, lz = h * d['w'] / 2 - h * math.cos(a) * lw * t, d['swing'] * math.sin(a) * lw * t
                        px, pz = loc2w(d['x'], d['z'], d['rotY'], lx, lz)
                        if q[0] < px < q[2] and q[1] < pz < q[3]:
                            hit = True
                if hit:
                    err.append(f"{f['id']} stands in the swing of {d['id']}")
    for l in B['levels']:
        for w in l['walls']:
            ln = math.hypot(w['bx'] - w['ax'], w['bz'] - w['az'])
            ax = 0 if abs(w['bx'] - w['ax']) < 1e-6 else 1
            prev = 0
            for o in sorted(w['openings'], key=lambda o: o['t']):
                if o['t'] - o['w'] / 2 < prev - 1e-6 or o['t'] + o['w'] / 2 > ln + 1e-6:
                    err.append(f"{o['id']}: outside of the wall or overlaps a neighbour")
                prev = o['t'] + o['w'] / 2
                if o['kind'] != 'window':
                    continue
                s0 = (w['az'] if ax == 0 else w['ax']) + o['t'] - o['w'] / 2
                s1 = s0 + o['w']
                c = w['ax'] if ax == 0 else w['az']
                for v in l['walls']:      # inner walls that would cut the window
                    if v is w or (abs(v['bx'] - v['ax']) < 1e-6) == (ax == 0):
                        continue
                    vc = v['az'] if ax == 0 else v['ax']
                    e0, e1 = (v['ax'], v['bx']) if ax == 0 else (v['az'], v['bz'])
                    if s0 < vc + .05 and vc - .05 < s1 and min(abs(e0 - c), abs(e1 - c)) < .2:
                        err.append(f"{o['id']}: window cut by {v['id']}")
                for f in F:
                    if f['level'] != l['level'] or f['kind'] in ('curtains', 'computer', 'table_lamp', 'plant_small', 'globe', 'rug') or f['y'] + f['h'] <= l['y'] + o['sill'] + .165 or f['y'] >= l['y'] + o['sill'] + o['h']:
                        continue
                    q = rect_of(f)
                    a0, a1, b0, b1 = (q[1], q[3], q[0], q[2]) if ax == 0 else (q[0], q[2], q[1], q[3])
                    if a0 < s1 and a1 > s0 and min(abs(b0 - c), abs(b1 - c)) < .45:
                        err.append(f"{f['id']} blocks window {o['id']}")
    # stairs: slab must not be too low above the steps
    for st in B['stairs']:
        for p in st['parts']:
            for i in range(11):
                t = -1 + i * .2
                x, z = loc2w(p['x'], p['z'], p['rotY'], 0, p['hd'] * t)
                h = p['y'] + (p['y1'] - p['y']) * (t + 1) / 2
                if h + 1.75 > FLOOR[1] - .2 and h < FLOOR[1] - .25 and not any(q[0] - .01 <= x <= q[2] + .01 and q[1] - .01 <= z <= q[3] + .01 for q in B['levels'][1]['holes']):
                    err.append(f'low headroom on the stairs at {h:.2f}')
                    break
        if st['w'] < 1.1:
            err.append('stairs too narrow')
    # outside pieces
    solid_f = [f for f in B['features'] if f['kind'] in ('garagebox', 'annex', 'cellarhatch', 'bay') or f['kind'] == 'chimney' and f['mode'] == 'wall']
    decks = [f for f in B['features'] if f['kind'] in ('porch', 'veranda', 'pergola')] + [dict(kind='steps', **{k: f['steps'][k] for k in 'xzwd'}) for f in B['features'] if f['kind'] in ('porch', 'veranda')]
    wings = [f for f in B['features'] if f['kind'] in ('wing', 'tower') and f.get('base') != 'roof']
    bx = lambda f: (f['x'] - f['w'] / 2, f['z'] - f['d'] / 2, f['x'] + f['w'] / 2, f['z'] + f['d'] / 2)
    for i, a in enumerate(solid_f):
        for b in solid_f[i + 1:] + decks + wings:
            if overlap(bx(a), bx(b), .02) and not (a['kind'] == 'chimney' and b['kind'] == 'wing') and not (a['kind'] == 'bay' and b['kind'] == 'pergola'):
                err.append(f"feature {a['kind']} overlaps {b['kind']}")
        if overlap(bx(a), (-B['w'] / 2, -B['d'] / 2, B['w'] / 2, B['d'] / 2), .02):
            err.append(f"feature {a['kind']} inside the main block")
    for a in decks:
        for b in wings:
            if overlap(bx(a), bx(b), .02):
                err.append(f"feature {a['kind']} overlaps {b['kind']}")
    # ---- walking
    R = Raster(B)
    entry = next(d for d in B['doors'] if d['kind'] == 'entry')
    fx, fz = fwd(entry['rotY'])
    dp = next(f for f in B['features'] if f['kind'] in ('porch', 'veranda') and f['door'] == entry['id'])
    dist = (dp['d'] if abs(fz) > .5 else dp['w']) + .36 + .11 + .55
    sx, sz = entry['x'] + fx * dist, entry['z'] + fz * dist
    seen = R.flood(sx, sz)
    if not seen:
        return err + ['start point in front of the porch is blocked'], 0
    by = {}
    for (i, j, h) in seen:
        by.setdefault((i, j), []).append(h)

    def reached(x, z, y, r=.13):
        i0, j0 = (x - R.x0) / C, (z - R.z0) / C
        for i in range(int(i0) - 1, int(i0) + 3):
            for j in range(int(j0) - 1, int(j0) + 3):
                if math.hypot(i - i0, j - j0) * C <= r and any(abs(h - y) < .06 for h in by.get((i, j), ())):
                    return True
        return False

    def clear(x, z, y, r=BODY_R):
        for c in R.cols:
            if not (c['y0'] < y + BODY_H and c['y1'] > y + STEP_UP * .7):
                continue
            if c['t'] == 'c':
                if math.hypot(x - c['x'], z - c['z']) < c['r'] + r - 1e-3:
                    return c.get('id', 'door leaf')
                continue
            cs, sn = math.cos(c['rotY']), math.sin(c['rotY'])
            dx, dz = x - c['x'], z - c['z']
            ax, az = max(abs(dx * cs - dz * sn) - c['hw'], 0), max(abs(dx * sn + dz * cs) - c['hd'], 0)
            if math.hypot(ax, az) < r - 1e-3:
                return c.get('id', 'door leaf')
        return None
    nroom = 0
    for rid, (lv, r) in rooms.items():
        y = FLOOR[lv]
        n = 0
        for q in r['rects']:
            n0 = n
            for i in range(int((q[0] - R.x0) / C) + 1, int((q[2] - R.x0) / C) + 1):
                for j in range(int((q[1] - R.z0) / C) + 1, int((q[3] - R.z0) / C) + 1):
                    if any(abs(h - y) < .06 for h in by.get((i, j), ())):
                        n += 1
            filled = sum(max(0, min(q[2], c[2]) - max(q[0], c[0])) * max(0, min(q[3], c[3]) - max(q[1], c[1])) for f in F if f['room'] == rid and f['kind'] != 'rug' for c in [rect_of(f)])
            if n - n0 < 12 and filled < .35 * (q[2] - q[0]) * (q[3] - q[1]) and min(q[2] - q[0], q[3] - q[1]) > .75 and (q[2] - q[0]) * (q[3] - q[1]) > 1.2:
                err.append(f'room {rid}: part {q} not reachable')
        if n < 40:
            err.append(f'room {rid}: only {n * C * C:.2f} m2 reachable')
        else:
            nroom += 1
    for d in B['doors']:
        if not reached(d['x'], d['z'], d['y'], .16):
            err.append(f"{d['id']}: cannot walk through")
    for f in B['features']:
        if f['kind'] in ('balcony', 'terrace') and not reached(f['x'], f['z'], f['y'], .16):
            err.append(f"{f['kind']} not reachable")
    for it in B['interact']:
        pts = [(it['x'], it['z'], 'approach')] + [(s['ax'], s['az'], 'slot approach') for s in it['slots'] if 'ax' in s]
        for x, z, what in pts:
            b = clear(x, z, it['y'])
            if b:
                err.append(f"{it['id']}: {what} blocked by {b}")
            elif not reached(x, z, it['y']):
                err.append(f"{it['id']}: {what} not reachable")
        for s in it['slots']:
            if math.hypot(s['x'] - s.get('ax', it['x']), s['z'] - s.get('az', it['z'])) > 1.75:
                err.append(f"{it['id']}: slot too far from its approach point")
    err += sparse_rooms(B)
    # ---- content
    kinds = {}
    for f in F:
        kinds[f['kind']] = kinds.get(f['kind'], 0) + 1
    if house:
        for alt in NEED_HOUSE:
            if not any(k in kinds for k in alt):
                err.append('missing ' + '/'.join(alt))
        if len(B['levels']) != 2:
            err.append('a house needs 2 levels')
        for bed, n in (('bed_main', 2), ('bed_2', 1)):
            it = next((i for i in B['interact'] if i['id'] == f'{bid}/{bed}'), None)
            if not it or len(it['slots']) != n or 'own' not in it['tags']:
                err.append(f'{bed} wrong')
        fids = {f['id'] for f in F}
        for bed in ('bed_main', 'bed_2'):
            if f'{bid}/{bed}' not in fids:
                err.append(f'{bed}: no furniture record')
        if not any(i['kind'] == 'chest' and 'own' in i['tags'] and i['slots'] for i in B['interact']):
            err.append('home chest missing')
        have = {i['kind'] for i in B['interact']}
        for k in ('sit', 'lie', 'fridge', 'stove', 'sink', 'tv', 'computer', 'wardrobe', 'shower', 'toilet', 'chest'):
            if k not in have:
                err.append(f'no interact {k}')
        types = {r['type'] for _, r in rooms.values()}
        for t in ('hall', 'living', 'kitchen', 'dining', 'bath', 'corridor', 'bedroom_main', 'bedroom_2'):
            if t not in types:
                err.append(f'no room {t}')
    else:
        nw = sum(1 for i in B['interact'] if i['kind'] in ('work', 'stove') or 'work' in i['tags'])
        if nw < 2 * STAFF[bid]:
            err.append(f'only {nw} work stations')
        if bid == 'pub_inn' and {f'pub_inn/bed_{i}' for i in range(1, 9)} - set(iids):
            err.append('inn beds missing')
        if bid == 'pub_school' and sum('pupil' in i['tags'] for i in B['interact']) < 9:
            err.append('fewer than 9 school desks')
    return err, nroom


def main():
    ids = sys.argv[1:] or houses.ALL_IDS
    bad = 0
    sig = {}
    for bid in ids:
        t = time.time()
        try:
            B = houses.generate_building(bid)
            err, n = validate(B)
            err = houses.build_errors(bid) + err
        except Exception as e:
            import traceback
            traceback.print_exc(limit=-3)
            print(bid, 'FAILED', e)
            bad += 1
            continue
        else:
            sig.setdefault((B['w'], B['d'], B['style']['roof'], B['style']['roofColor'], B['style']['wallColor']), []).append(bid)
        bad += bool(err)
        s = f"{bid:12s} {'OK ' if not err else 'BAD'} rooms {n:2d} furniture {len(B['furniture']):3d} interact {len(B['interact']):3d} colliders {len(B['colliders']):3d}  {time.time() - t:.1f}s"
        print(s, flush=True)
        for e in err[:12]:
            print('     -', e)
    for v in sig.values():
        if len(v) > 1:
            bad += 1
            print('look the same:', v)
    print(f'{len(ids) - bad}/{len(ids)} buildings valid')
    return bad


if __name__ == '__main__':
    sys.exit(1 if main() else 0)
