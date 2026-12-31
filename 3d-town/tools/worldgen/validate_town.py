"""python tools/worldgen/validate_town.py [world.json] [--png out.png] [--crop x0,z0,x1,z1] [--scale px]
Independent check of shared/world.json: re-derives walkability from supports/colliders/forbid only."""
import json
import math
import os
import sys
from collections import Counter, deque

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
RES = 0.125
X0, Z0, X1, Z1 = -146.0, -122.0, 158.0, 134.0
BODY_R, STEP_UP, BODY_H = 0.25, 0.42, 1.5


def l2w(X, Z, r, lx, lz):
    c, s = math.cos(r), math.sin(r)
    return X + lx * c + lz * s, Z - lx * s + lz * c


class Raster:
    def __init__(self, res=RES):
        self.res = res
        self.nx, self.nz = int((X1 - X0) / res), int((Z1 - Z0) / res)

    def win(self, x0, z0, x1, z1):
        r = self.res
        i0, i1 = max(0, int((x0 - X0) / r)), min(self.nx, int((x1 - X0) / r) + 2)
        j0, j1 = max(0, int((z0 - Z0) / r)), min(self.nz, int((z1 - Z0) / r) + 2)
        i1, j1 = max(i1, i0 + 1), max(j1, j0 + 1)
        return (slice(j0, j1), slice(i0, i1)), X0 + (np.arange(i0, i1) + .5) * r, (Z0 + (np.arange(j0, j1) + .5) * r)[:, None]

    def poly(self, P, grow=0):
        xs, zs = [p[0] for p in P], [p[1] for p in P]
        sl, X, Z = self.win(min(xs), min(zs), max(xs), max(zs))
        m = np.zeros(np.broadcast(X, Z).shape, bool)
        for (xi, zi), (xj, zj) in zip(P, P[-1:] + P[:-1]):
            if zi != zj:
                m ^= ((zi > Z) != (zj > Z)) & (X < (xj - xi) * (Z - zi) / (zj - zi) + xi)
        return sl, m

    def circle(self, x, z, r):
        sl, X, Z = self.win(x - r, z - r, x + r, z + r)
        return sl, (X - x) ** 2 + (Z - z) ** 2 < r * r

    def obb(self, x, z, hw, hd, rot, grow=0.0):
        """grow>0: exact rounded-box distance (circle body vs OBB)"""
        R = math.hypot(hw, hd) + grow
        sl, X, Z = self.win(x - R, z - R, x + R, z + R)
        c, s = math.cos(rot), math.sin(rot)
        dx, dz = X - x, Z - z
        lx, lz = dx * c - dz * s, dx * s + dz * c
        if not grow:
            return sl, (np.abs(lx) <= hw) & (np.abs(lz) <= hd), lx, lz
        qx, qz = np.maximum(np.abs(lx) - hw, 0), np.maximum(np.abs(lz) - hd, 0)
        return sl, qx * qx + qz * qz < grow * grow, lx, lz

    def seg(self, a, b, r):
        sl, X, Z = self.win(min(a[0], b[0]) - r, min(a[1], b[1]) - r, max(a[0], b[0]) + r, max(a[1], b[1]) + r)
        dx, dz = b[0] - a[0], b[1] - a[1]
        t = np.clip(((X - a[0]) * dx + (Z - a[1]) * dz) / (dx * dx + dz * dz or 1e-9), 0, 1)
        return sl, (a[0] + dx * t - X) ** 2 + (a[1] + dz * t - Z) ** 2 <= r * r

    def ij(self, x, z):
        return int((z - Z0) / self.res), int((x - X0) / self.res)


def world_items(w, key):
    for q in w[key]:
        yield q, None
    for b in w['buildings']:
        for q in b.get(key, ()):
            q = dict(q)
            q['x'], q['z'] = l2w(b['x'], b['z'], b['rotY'], q['x'], q['z'])
            q['rotY'] = q.get('rotY', 0) + b['rotY']
            yield q, b['id']


def validate(w, verbose=True):
    err, warn = [], []
    R = Raster()
    shape = (R.nz, R.nx)
    E = err.append
    # ---- ids, enums
    seen = Counter()
    for k in ('zones', 'roads', 'plazas', 'bridges', 'piers', 'fences', 'gates', 'trees', 'bushes', 'beds', 'rocks', 'props', 'supports', 'colliders', 'forbid', 'interact', 'pois', 'buildings'):
        for q in w[k]:
            seen[q['id']] += 1
    for i, n in seen.items():
        if n > 1:
            E(f'duplicate id {i} x{n}')
    cat = json.load(open(os.path.join(HERE, '..', '..', 'shared', 'catalog.json'), encoding='utf8'))['props']
    for p in w['props']:
        if p['kind'] not in cat:
            E(f'prop kind {p["kind"]} not in catalogue')
    need = {f'house_{i:02d}' for i in range(1, 49)} | {f'pub_{k}' for k in 'shop cafe bakery clinic school garage police post farm flowers hall inn'.split()}
    have = {b['id'] for b in w['buildings']}
    if need - have:
        E(f'missing buildings {sorted(need - have)}')
    pn = {f'poi_{k}' for k in 'plaza park playground lake pier site field garden forest beach busstop_1 busstop_2 busstop_3 parking viewpoint chess memorial'.split()}
    if pn - {p['id'] for p in w['pois']}:
        E(f'missing POIs {pn - {p["id"] for p in w["pois"]}}')

    if not any(p['id'] == 'board_hall' and p['kind'] == 'notice_board_out' for p in w['props']) or not any(q['ref'] == 'board_hall' and q['kind'] == 'board' for q in w['interact']):
        E('board_hall missing')
    plots = {b['id'] for b in w['buildings'] if b.get('initial') == 'plot'}
    if plots != {f'house_{k}' for k in range(43, 49)}:
        E(f'wrong plots {sorted(plots)}')
    ftn = next(p for p in w['props'] if p['kind'] == 'fountain_main')
    for c in w['colliders']:
        if c.get('ref') != ftn['id'] and math.hypot(c['x'] - ftn['x'], c['z'] - ftn['z']) < 4.0:
            E(f'{c["ref"]} stands in the New Year tree circle')
    beds = sum(q['kind'] == 'garden' and not q.get('b') for q in w['interact'])
    site = sum(q['kind'] == 'work' and 'site' in q['tags'] and not q.get('b') for q in w['interact'])
    if beds < 10 or site < 4:
        E(f'too few public beds ({beds}) or site stations ({site})')

    # ---- masks
    land = np.zeros(shape, bool)
    sl, m = R.poly(w['edge'])
    land[sl] |= m
    water = np.zeros(shape, bool)
    forb = np.zeros(shape, bool)
    for b in w['water']['bodies']:
        sl, m = R.poly(b['poly'])
        water[sl] |= m
    for f in w['forbid']:
        if f['shape'] == 'poly':
            sl, m = R.poly(f['poly'])
        elif f['shape'] == 'circle':
            sl, m = R.circle(f['x'], f['z'], f['r'])
        else:
            sl, m, *_ = R.obb(f['x'], f['z'], f['w'] / 2, f['d'] / 2, f['rotY'])
        forb[sl] |= m
    if (water & land & ~forb).any():
        E('water without a forbid zone')
    foot = np.zeros(shape, bool)
    for b in w['buildings']:
        sl, m, *_ = R.obb(b['x'], b['z'], b['w'] / 2, b['d'] / 2, b['rotY'])
        if foot[sl][m].any():
            E(f'{b["id"]} overlaps another building')
        if water[sl][m].any():
            E(f'{b["id"]} stands in water')
        if not land[sl][m].all():
            E(f'{b["id"]} hangs off the island')
        foot[sl] |= m
    # ---- ground height, single outdoor layer
    NOG = -99.0
    ter = np.zeros(shape, np.float32)
    for h in w['hills']:
        sl, X, Z = R.win(h['x'] - h['r'], h['z'] - h['r'], h['x'] + h['r'], h['z'] + h['r'])
        q = ((X - h['x']) ** 2 + (Z - h['z']) ** 2) / h['r'] ** 2
        ter[sl] += np.where(q < 1, h['h'] * (1 - q) ** 2, 0)
    hill = ter > 0.03
    H = np.where(land & ~forb & ~foot, ter, NOG).astype(np.float32)
    sup = np.zeros(shape, bool)
    for s, bid in world_items(w, 'supports'):
        if min(s['y'], s.get('y1', s['y'])) > 1.6:
            continue
        sl, m, lx, lz = R.obb(s['x'], s['z'], s['hw'], s['hd'], s['rotY'])
        if s['kind'] == 'flat':
            y = np.full(m.shape, s['y'])
        elif s['kind'] == 'ramp':
            y = s['y'] + (s['y1'] - s['y']) * (lz + s['hd']) / (2 * s['hd'])
        else:
            y = s['y'] + s['rise'] * (1 - (lz / s['hd']) ** 2)
        ok = m & (y < 1.7)
        H[sl] = np.where(ok, np.maximum(H[sl], y), H[sl])
        if bid is None:
            sup[sl] |= ok
    # ---- blocked by colliders
    blk = np.zeros(shape, bool)
    cols = []
    for c, bid in world_items(w, 'colliders'):
        if c['y0'] > 3.0:
            continue
        cols.append(c)
        if c['t'] == 'c':
            sl, m = R.circle(c['x'], c['z'], c['r'] + BODY_R)
        else:
            sl, m, *_ = R.obb(c['x'], c['z'], c['hw'], c['hd'], c['rotY'], BODY_R)
        h = H[sl]
        blk[sl] |= m & (c['y1'] > h + STEP_UP * .7) & (c['y0'] < h + BODY_H)
    free = (H > NOG + 1) & ~blk
    # ---- flood
    j0, i0 = R.ij(w['spawn']['x'], w['spawn']['z'])
    if not free[j0, i0]:
        E('spawn is not free')
    nx = R.nx
    right = np.zeros(shape, bool)
    right[:, :-1] = free[:, :-1] & free[:, 1:] & (np.abs(H[:, :-1] - H[:, 1:]) <= STEP_UP)
    down = np.zeros(shape, bool)
    down[:-1] = free[:-1] & free[1:] & (np.abs(H[:-1] - H[1:]) <= STEP_UP)
    rb, db = right.tobytes(), down.tobytes()
    seen_b = bytearray(R.nx * R.nz)
    st = [j0 * nx + i0]
    seen_b[st[0]] = 1
    pop, push = st.pop, st.append
    while st:
        k = pop()
        if rb[k] and not seen_b[k + 1]:
            seen_b[k + 1] = 1
            push(k + 1)
        if rb[k - 1] and not seen_b[k - 1]:
            seen_b[k - 1] = 1
            push(k - 1)
        if db[k] and not seen_b[k + nx]:
            seen_b[k + nx] = 1
            push(k + nx)
        if db[k - nx] and not seen_b[k - nx]:
            seen_b[k - nx] = 1
            push(k - nx)
    reach = np.frombuffer(bytes(seen_b), np.uint8).reshape(shape).astype(bool)
    wet = reach & water & ~sup
    if wet.any():
        E(f'{int(wet.sum())} water cells are walkable')
    # decks: every free deck cell above water may not touch open water without a rail
    openw = (water | ~land) & ~sup
    deckw = reach & (water | ~land) & sup
    for ax, d in ((0, 1), (0, -1), (1, 1), (1, -1)):
        bad = deckw & np.roll(openw, d, ax)
        if bad.any():
            j, i = np.argwhere(bad)[0]
            E(f'deck open to water or the void at {X0 + i * RES:.1f},{Z0 + j * RES:.1f}')

    def near(mask, x, z, r=0.13):
        j, i = R.ij(x, z)
        k = max(1, int(round(r / RES)))
        return mask[max(0, j - k):j + k + 1, max(0, i - k):i + k + 1].any()

    bins = {}
    for c in cols:
        rr = (c['r'] if c['t'] == 'c' else math.hypot(c['hw'], c['hd'])) + .5
        for a in range(int((c['x'] - rr) // 8), int((c['x'] + rr) // 8) + 1):
            for b in range(int((c['z'] - rr) // 8), int((c['z'] + rr) // 8) + 1):
                bins.setdefault((a, b), []).append(c)

    def clear(x, z, y):
        """exact clearance; returns offending collider or None"""
        for c in bins.get((int(x // 8), int(z // 8)), ()):
            if not (c['y1'] > y + STEP_UP * .7 and c['y0'] < y + BODY_H):
                continue
            dx, dz = x - c['x'], z - c['z']
            if c['t'] == 'c':
                d = math.hypot(dx, dz) - c['r']
            else:
                co, si = math.cos(c['rotY']), math.sin(c['rotY'])
                d = math.hypot(max(abs(dx * co - dz * si) - c['hw'], 0), max(abs(dx * si + dz * co) - c['hd'], 0))
            if d < BODY_R + 2e-3:
                return c
        return None

    def check(tag, x, z, y=None, r=0.13):
        j, i = R.ij(x, z)
        h = float(H[j, i])
        if h < -50:
            return E(f'{tag}: no ground at {x:.2f},{z:.2f}')
        c = clear(x, z, h)
        if c:
            return E(f'{tag}: {x:.2f},{z:.2f} blocked by {c["tag"]} {c.get("ref", c["id"])}')
        if y is not None and abs(y - h) > 0.25:
            E(f'{tag}: y {y} but ground {h:.2f}')
        if not near(reach, x, z, r):
            E(f'{tag}: {x:.2f},{z:.2f} unreachable from spawn')

    for q in w['interact']:
        check(f'interact {q["id"]} ({q["kind"]})', q['x'], q['z'], q['y'])
        for k, s in enumerate(q['slots']):
            if 'ax' in s:
                check(f'interact {q["id"]} slot {k}', s['ax'], s['az'])
            ax, az = s.get('ax', q['x']), s.get('az', q['z'])
            if math.hypot(s['x'] - ax, s['z'] - az) > 2.2:
                E(f'interact {q["id"]} slot {k} is {math.hypot(s["x"] - ax, s["z"] - az):.1f} m from its approach')
            if s['pose'] == 'sit' and q['kind'] in ('bench', 'cafe', 'garden_set', 'picnic', 'chess', 'log', 'busstop') and abs(s['y'] - q['y'] - .45) > .2:
                warn.append(f'interact {q["id"]} seat height {s["y"]}')
    for p in w['pois']:
        check(f'poi {p["id"]}', p['x'], p['z'])
    for b in w['buildings']:
        for d in b['doors']:
            if d['kind'] not in ('entry', 'back'):
                continue
            x, z = l2w(b['x'], b['z'], b['rotY'], d['x'] + math.sin(d['rotY']) * .75, d['z'] + math.cos(d['rotY']) * .75)
            check(f'{b["id"]} {d["kind"]} door', x, z, r=0.26)
            x, z = l2w(b['x'], b['z'], b['rotY'], d['x'] - math.sin(d['rotY']) * .7, d['z'] - math.cos(d['rotY']) * .7)
            if not near(reach, x, z, .3):
                E(f'{b["id"]}: inside of {d["kind"]} door not reachable')
    for g in w['gates']:
        if g['width'] < 1.8:
            E(f'{g["id"]} narrower than 1.8 m')
        check(f'{g["id"]}', g['x'], g['z'])
    # ---- layout overlaps
    road = np.zeros(shape, bool)
    path = np.zeros(shape, bool)
    for r in w['roads']:
        P = r['points'] + ([r['points'][0]] if r['closed'] else [])
        half = r['width'] / 2 + r.get('sidewalk', 0)
        car = r['kind'] != 'path'
        for a, b in zip(P, P[1:]):
            sl, m = R.seg(a, b, half)
            (road if car else path)[sl] |= m
            sl, m = R.seg(a, b, r['width'] / 2 - .1)
            if (water[sl] & m & ~sup[sl]).any():
                E(f'road {r["id"]} crosses water without a bridge near {a}')
        L = 0
        for a, b in zip(P, P[1:]):  # centre line must be walkable
            n = max(1, int(math.dist(a, b) / 0.5))
            for k in range(n):
                x, z = a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n
                j, i = R.ij(x, z)
                if not reach[j, i] and not foot[j, i]:
                    L += 1
                    c = clear(x, z, float(H[j, i])) if H[j, i] > -50 else None
                    at = (round(x, 1), round(z, 1), c and c.get('ref', c['id']))
        if L > (1 if r['kind'] == 'path' else 0) * 2:
            E(f'road {r["id"]}: {L} centre points blocked, e.g. {at}')
    lot = np.zeros(shape, bool)
    for q in w.get('lots', ()):
        sl, m = R.poly(q['poly'])
        n = int((lot[sl] & m).sum())
        if n > 60:
            E(f'{q["id"]} overlaps another lot ({n * RES * RES:.1f} m2)')
        for nm, k in (('road', road), ('water', water)):
            n = int((k[sl] & m).sum())
            if n > 6:
                E(f'{q["id"]} overlaps {nm} ({n * RES * RES:.1f} m2)')
        if (m & ~land[sl]).any():
            E(f'{q["id"]} hangs off the island')
        b = next(b for b in w['buildings'] if b['id'] == q['houseId'])
        fs, fm, *_ = R.obb(b['x'], b['z'], b['w'] / 2 + .2, b['d'] / 2 + .2, b['rotY'])
        only = np.zeros(shape, bool)
        only[sl] = m
        if (fm & ~only[fs]).any():
            E(f'{b["id"]} sticks out of its lot')
        lot[sl] |= m
    for b in w['buildings']:  # nobody else's fence or lot may touch a building
        sl, m, *_ = R.obb(b['x'], b['z'], b['w'] / 2 + .15, b['d'] / 2 + .15, b['rotY'])
        if b['id'].startswith('pub_') and (lot[sl] & m).any():
            E(f'{b["id"]} intrudes into a lot')
        for f in w['fences']:
            n = max(1, int(math.hypot(f['bx'] - f['ax'], f['bz'] - f['az']) / .3))
            for k in range(n + 1):
                dx, dz = f['ax'] + (f['bx'] - f['ax']) * k / n - b['x'], f['az'] + (f['bz'] - f['az']) * k / n - b['z']
                if abs(dx) + abs(dz) < 24 and abs(dx * math.cos(b['rotY']) - dz * math.sin(b['rotY'])) < b['w'] / 2 + .1 and abs(dx * math.sin(b['rotY']) + dz * math.cos(b['rotY'])) < b['d'] / 2 + .1:
                    E(f'{f["id"]} cuts into {b["id"]}')
                    break
    if (road & foot).any() or (path & foot & ~lot).sum() > 400:
        n = int((road & foot).sum())
        if n:
            E(f'roads run through buildings ({n} cells)')
    for t in w['trees'] + w['rocks'] + w['bushes']:
        j, i = R.ij(t['x'], t['z'])
        if t['id'].startswith('tree') and water[j, i]:
            E(f'{t["id"]} in water')
        for nm, k in (('road', road), ('building', foot)):
            sl, m = R.circle(t['x'], t['z'], max(.1, t['r'] - .1))
            if (k[sl] & m).any():
                E(f'{t["id"]} on a {nm} at {t["x"]},{t["z"]}')
        if not land[j, i]:
            E(f'{t["id"]} outside the island')
    if (hill & (road | path | water | foot)).any():
        n = hill & (road | path | water | foot)
        j, i = np.argwhere(n)[0]
        E(f'hill under road/water/building at {X0 + i * RES:.1f},{Z0 + j * RES:.1f}')
    # bus sweep
    rt = w['bus']['route']
    for k, (x, z) in enumerate(rt):
        for c in bins.get((int(x // 8), int(z // 8)), ()):
            if c['tag'] in ('rail',) or c['y0'] > 2.8:
                continue
            dx, dz = x - c['x'], z - c['z']
            d = math.hypot(dx, dz) - c['r'] if c['t'] == 'c' else math.hypot(max(abs(dx * math.cos(c['rotY']) - dz * math.sin(c['rotY'])) - c['hw'], 0), max(abs(dx * math.sin(c['rotY']) + dz * math.cos(c['rotY'])) - c['hd'], 0))
            if d < 1.45:
                E(f'bus route point {k} hits {c["tag"]} {c.get("ref")}')
    cnt = {k: len(w[k]) for k in ('roads', 'bridges', 'piers', 'fences', 'gates', 'trees', 'bushes', 'beds', 'rocks', 'props', 'hills', 'supports', 'colliders', 'forbid', 'interact', 'pois', 'buildings')}
    cnt['walkable_m2'] = int(reach.sum() * RES * RES)
    cnt['cut_off_m2'] = int((free & ~reach & ~foot).sum() * RES * RES)
    cnt['lamps'] = sum(p['kind'].startswith('lamp_') for p in w['props'])
    cnt['benches'] = sum(p['kind'].startswith('bench') for p in w['props'])
    return err, warn, cnt, dict(reach=reach, free=free, H=H, R=R)


TREEC = dict(oak='#5d8f3a', maple='#7aa03c', birch='#8db84f', pine='#2f6b45', spruce='#25593f', willow='#86ab4e', apple='#9a4f3c', cherry='#e3a0b4', linden='#6fa046', sapling='#a8cc6a')
CROWN = dict(oak=2.7, maple=2.3, birch=1.7, pine=1.9, spruce=1.8, willow=2.7, apple=1.7, cherry=1.7, linden=2.2, sapling=0.8)


def render(w, path, crop=None, S=6, reach=None):
    from PIL import Image, ImageDraw, ImageFont
    x0, z0, x1, z1 = crop or (-138, -116, 152, 130)
    SS = 2
    k = S * SS
    im = Image.new('RGB', (int((x1 - x0) * k), int((z1 - z0) * k)), '#dfeaf2')
    d = ImageDraw.Draw(im, 'RGBA')
    T = lambda p: ((p[0] - x0) * k, (p[1] - z0) * k)
    pg = lambda P, f, o=None, wd=1: d.polygon([T(p) for p in P], fill=f, outline=o, width=wd)
    circ = lambda x, z, r, f, o=None: d.ellipse([*T((x - r, z - r)), *T((x + r, z + r))], fill=f, outline=o)
    box = lambda x, z, hw, hd, r: [l2w(x, z, r, a, b) for a, b in ((-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd))]
    try:
        font = ImageFont.truetype('arial.ttf', int(1.5 * k))
        small = ImageFont.truetype('arial.ttf', int(1.1 * k))
    except OSError:
        font = small = ImageFont.load_default()
    pg(w['edge'], '#a9c878', '#7d6a50', 4)
    zc = dict(beach='#ecd9a0', forest='#86ad63', farm='#c3c27c', site='#cdb98e', park='#a3c96f', garden='#a9cf78', playground='#c9d08a')
    for z in w['zones']:
        if z['type'] in zc:
            pg(z['poly'], zc[z['type']])
    for h in w['hills']:
        for q in (1, .75, .5, .25):
            circ(h['x'], h['z'], h['r'] * q, (120, 150, 80, 60))
    for q in w.get('lots', ()):
        pg(q['poly'], (176, 214, 120, 255))
    for b in w['water']['bodies']:
        pg(b['poly'], '#4fa3bf')
    sc = dict(asphalt='#6f7276', cobble='#cdb89c', slab='#d8cbb4', gravel='#d9c79c', dirt='#b99a6b')
    order = sorted(w['roads'], key=lambda r: (r['kind'] != 'path', r['surface'] != 'cobble'))

    def stroke(r, wd, col):
        P = r['points'] + ([r['points'][0]] if r['closed'] else [])
        d.line([T(p) for p in P], fill=col, width=int(wd * k), joint='curve')
        for p in P:
            circ(p[0], p[1], wd / 2, col)
    for r in order:
        if r.get('sidewalk'):
            stroke(r, r['width'] + 2 * r['sidewalk'], '#dcd3c3')
    for p in w['plazas']:
        c = sc[p['surface']]
        pg(p['poly'], c) if p['shape'] == 'poly' else circ(p['x'], p['z'], p['r'], c)
    for r in order:
        stroke(r, r['width'], sc[r['surface']])
    for c in w.get('crossings', ()):
        for i in range(6):
            t = (i - 2.5) / 6 * c['length']
            x, z = l2w(c['x'], c['z'], c['rotY'], 0, t)
            pg(box(x, z, c['width'] / 2, .28, c['rotY']), '#f4f1ea')
    for q in w.get('parkings', ()):
        pg(box(q['x'], q['z'], q['w'] / 2, q['d'] / 2, q['rotY']), None, '#f4f1ea', 2)
    for b in w['bridges'] + w['piers']:
        pg(box(b['x'], b['z'], b['width'] / 2, b['length'] / 2, b['rotY']), '#9b6b3e' if b.get('material') != 'stone' else (150, 145, 135, 160), '#5c3c20', 2)
    pal = dict(spring='#f0d24a', warm='#e8803a', cool='#7d7fd0', rose='#dc5a7c', mixed='#d977b8')
    for b in w['beds']:
        circ(b['x'], b['z'], b['r'], pal[b['palette']], '#8b7a63') if b['shape'] == 'circle' else pg(box(b['x'], b['z'], b['w'] / 2, b['d'] / 2, b['rotY']), pal[b['palette']], '#8b7a63', 1)
    fc = dict(picket='#ffffff', wood='#8a5a30', stone='#8d8a83', hedge='#3f7a34', iron='#33363a')
    for f in w['fences']:
        d.line([T((f['ax'], f['az'])), T((f['bx'], f['bz']))], fill=fc[f['kind']], width=max(2, int((.55 if f['kind'] == 'hedge' else .28) * k)))
    for q in w['rocks']:
        circ(q['x'], q['z'], q['r'], '#9a968e', '#6e6a62')
    for q in w['bushes']:
        circ(q['x'], q['z'], q['r'], dict(flowering='#d98fae', berry='#5c7a3a').get(q['kind'], '#5b9140'))
    cat = json.load(open(os.path.join(HERE, '..', '..', 'shared', 'catalog.json'), encoding='utf8'))['props']
    for p in w['props']:
        s = cat[p['kind']]
        if p['kind'].startswith('lamp'):
            circ(p['x'], p['z'], .45, '#ffe27a', '#4a3b20')
            continue
        col = '#b06a35' if 'bench' in p['kind'] else p.get('params', {}).get('color', '#8f5b3a')
        hw, hd = (.15, .15) if p['kind'] in ('street_sign', 'road_sign', 'signpost', 'clock_post') else (s['w'] / 2, s['d'] / 2)
        pg(box(p['x'], p['z'], hw, hd, p['rotY']), col, '#3a2a1c', 1)
    for b in w['buildings']:
        pg(box(b['x'], b['z'], b['w'] / 2 + .4, b['d'] / 2 + .4, b['rotY']), b['style']['roofColor'], '#3a2a1c', 3)
        for f in b.get('features', ()):
            if 'x' in f and 'w' in f and 'd' in f and f['kind'] in ('porch', 'veranda', 'terrace', 'wing', 'annex', 'bay', 'garagebox', 'pergola', 'tower'):
                x, z = l2w(b['x'], b['z'], b['rotY'], f['x'], f['z'])
                pg(box(x, z, f['w'] / 2, f['d'] / 2, b['rotY']), (210, 170, 120, 200), '#3a2a1c', 2)
        e = l2w(b['x'], b['z'], b['rotY'], 0, b['d'] / 2 - 1.2)
        d.text(T((b['x'], b['z'])), b['id'].replace('house_', '').replace('pub_', ''), fill='#fff', font=font, anchor='mm')
        for dr in b['doors']:
            if dr['kind'] == 'entry':
                x, z = l2w(b['x'], b['z'], b['rotY'], dr['x'], dr['z'])
                circ(x, z, .5, '#ffdf3a', '#000')
    for t in w['trees']:
        c = TREEC[t['species']]
        circ(t['x'], t['z'], CROWN[t['species']] * t['scale'], tuple(int(c[i:i + 2], 16) for i in (1, 3, 5)) + (205,), (40, 60, 30, 160))
    for s in w['bus']['stops']:
        pg(box(s['x'], s['z'], 1.7, .75, s['rotY']), '#2f6fd0', '#fff', 2)
    if crop:
        for q in w['interact']:
            circ(q['x'], q['z'], .16, '#ff2030')
            for s in q['slots']:
                circ(s['x'], s['z'], .1, '#2030ff')
    for p in w['pois']:
        circ(p['x'], p['z'], .7, '#d020d0', '#fff')
        d.text(T((p['x'], p['z'] - 1.4)), p['id'][4:], fill='#4a0050', font=small, anchor='mm')
    im = im.resize((im.width // SS, im.height // SS), Image.LANCZOS)
    im.save(path)


def main():
    a = sys.argv[1:]
    opt = lambda k: a[a.index(k) + 1] if k in a else None
    f = next((x for i, x in enumerate(a) if not x.startswith('--') and (i == 0 or a[i - 1] not in ('--png', '--crop', '--scale'))), os.path.join(HERE, '..', '..', 'shared', 'world.json'))
    w = json.load(open(f, encoding='utf8'))
    if opt('--png'):
        render(w, opt('--png'), tuple(float(v) for v in opt('--crop').split(',')) if opt('--crop') else None, int(opt('--scale') or 6))
    if '--nocheck' in a:
        return 0
    err, warn, cnt, _ = validate(w)
    for m in warn[:40]:
        print('warn:', m)
    for m in err[:int(opt('--max') or 80)]:
        print('ERROR:', m)
    print('counts:', ', '.join(f'{k} {v}' for k, v in cnt.items()))
    print(f'size {os.path.getsize(f) / 1e6:.2f} MB, errors {len(err)}, warnings {len(warn)}')
    return 1 if err else 0


if __name__ == '__main__':
    sys.exit(main())
