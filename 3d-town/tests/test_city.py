"""Checks of the generated city (shared/world/, docs/CITY.md).   python -m pytest tests/test_city.py   or   python tests/test_city.py"""
import gzip
import json
import math
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CITY = os.path.join(ROOT, 'tools', 'worldgen', 'city')
sys.path[:0] = [ROOT, CITY]
import area  # noqa: E402
import sections  # noqa: E402

DIR = os.environ.get('CITY_DIR') or os.path.join(ROOT, 'shared', 'world')
W, TPL, ARCH = area.load(DIR)
OLD = json.load(open(os.path.join(ROOT, 'shared', 'world.json'), encoding='utf8'))


def test_ids_unique():
    for k, v in W.items():
        if isinstance(v, list) and v and isinstance(v[0], dict) and 'id' in v[0]:
            ids = [o['id'] for o in v]
            assert len(ids) == len(set(ids)), k


def test_old_quarter_kept():
    new = {o['id']: o for k in ('buildings', 'pois', 'roads', 'zones', 'bridges') for o in W[k]}
    for k in ('buildings', 'pois', 'roads', 'zones', 'bridges'):
        for o in OLD[k]:
            q = new[o['id']]
            assert all(q[f] == o[f] for f in ('x', 'z', 'rotY', 'points', 'poly') if f in o), o['id']
    left = {o['id'] for o in W['interact']}
    lost = [o['id'] for o in OLD['interact'] if o['id'] not in left]
    assert len(lost) <= 6, lost
    for b in OLD['buildings']:
        assert ARCH[b['id']] == b


def test_agreed_place_ids():
    ids = {p['id'] for p in W['pois']}
    assert ids >= {'poi_station', 'poi_opera', 'poi_mirror', 'poi_derzhprom', 'poi_shevchenko', 'poi_spring', 'poi_oda', 'poi_university_old'}
    assert {'lm_oda', 'lm_university_old', 'lm_derzhprom'} <= {l['id'] for l in W['landmarks']}


def test_chunk_size():
    for f in os.listdir(DIR):
        if f.startswith('c_'):
            assert len(gzip.compress(open(os.path.join(DIR, f), 'rb').read())) <= 60_000, f


def test_flats_and_plots():
    n = sum(len(sections.flats_of(b)) for b in W['buildings'] if b.get('arch') == 'block')
    assert n >= 500 and n == sum(b.get('flats', 0) for b in W['buildings'])
    small = sum(len(b['perLanding']) * b['entrances'] * b['floors'] * b['starter'] for b in W['blocks'] if b['perLanding'][0] == 'one')
    assert small >= 500, small
    assert len(W['plots']) >= 254
    lots = {l['houseId']: l for l in W['lots']}
    assert all(p['building'] in lots and p['address'] for p in W['plots'])


def test_templates_usable():
    assert sections.check(sections.templates()) == []
    assert json.loads(json.dumps(sections.templates())) == TPL, 'shared/world/templates.json is older than sections.py'
    for t in 'ABC':
        b = next(b for b in W['buildings'] if b.get('type') == t)
        full = sections.expand(b, TPL, ARCH)
        for k in sections.LISTS:                       # furniture and its interact share the id, as in the old houses
            own = [e['id'] for e in full[k]]
            assert len(own) == len(set(own)), (b['id'], k)
        ids = {e['id'] for k in sections.LISTS for e in full[k]}
        for f in sections.flats_of(b):
            assert f'{f}/bed_main' in ids and f'{f}/door_flat' in ids
        rooms = {r['id'] for l in full['levels'] for r in l['rooms']}
        doors = {d['id'] for d in full['doors']}
        for l in full['levels']:
            for q in l['walls']:
                assert q['room'] in rooms and q.get('room2', q['room']) in rooms
                assert all(o.get('door', o['id']) in doors or o['kind'] != 'door' for o in q['openings'])


def test_ground_level_under_buildings():
    r = W['relief']
    for b in W['buildings'] + W['landmarks']:
        if b['id'] in ARCH or b['id'] == 'lm_foma' or 'foot' in b:
            continue
        c, s = math.cos(b['rotY']), math.sin(b['rotY'])
        for lx in (-b['w'] / 2, 0, b['w'] / 2):
            for lz in (-b['d'] / 2, 0, b['d'] / 2):
                h = area.height(r, b['x'] + lx * c + lz * s, b['z'] - lx * s + lz * c)
                assert abs(h - b['y']) <= .05, (b['id'], h, b['y'])


def test_bridges_have_supports():
    s = {q['tag']: q for q in W['supports'] if q.get('kind') == 'arch'}
    for b in W['bridges']:
        assert b['id'] in s, b['id']
        assert s[b['id']]['rise'] == b['rise']


def test_transit():
    for t in W['transit']:
        n = len(t['stops'])
        assert n > 1 and all(0 <= a < n and 0 <= b < n and s > 0 for a, b, s, *_ in t['legs'])
        seen, st = set(), [0]
        while st:
            i = st.pop()
            if i not in seen:
                seen.add(i)
                st += [q for a, b, *_ in t['legs'] for q in (a, b) if i in (a, b)]
        assert len(seen) == n, t['id']


def test_doors_reachable():
    """0.5 m raster of all colliders and water, flood fill from the spawn of the old quarter"""
    import numpy as np
    x0, z0, x1, z1 = W['bounds']
    R = .5
    nx, nz = int((x1 - x0) / R), int((z1 - z0) / R)
    from PIL import Image, ImageDraw

    def poly(ps, base=0):
        im = Image.new('L', (nx, nz), base)
        d = ImageDraw.Draw(im)
        for p in ps:
            d.polygon([((x - x0) / R, (z - z0) / R) for x, z in p], fill=1 - base)
        return np.array(im, bool)
    free = poly([W['edge']]) & ~poly([f['poly'] for f in W['forbid'] if f['shape'] == 'poly'])

    def put(x, z, hw, hd, r, v, rad=None):
        q = math.hypot(hw, hd) if rad is None else rad
        i0, i1, j0, j1 = max(0, int((x - q - x0) / R)), min(nx, int((x + q - x0) / R) + 2), max(0, int((z - q - z0) / R)), min(nz, int((z + q - z0) / R) + 2)
        if i0 >= i1 or j0 >= j1:
            return
        X, Z = x0 + (np.arange(i0, i1) + .5) * R - x, (z0 + (np.arange(j0, j1) + .5) * R)[:, None] - z
        c, s = math.cos(r), math.sin(r)
        m = (np.abs(X * c - Z * s) <= hw) & (np.abs(X * s + Z * c) <= hd) if rad is None else X * X + Z * Z <= rad * rad
        free[j0:j1, i0:i1][m] = v
    for s in W['supports']:
        put(s['x'], s['z'], s['hw'], s['hd'], s['rotY'], True)
    for q in W['colliders']:
        g = area.height(W['relief'], q['x'], q['z'])
        if q['y0'] < g + 1.4 and q['y1'] > g + .3:
            put(q['x'], q['z'], q.get('hw', 0) + .25, q.get('hd', 0) + .25, q.get('rotY', 0), False, q['r'] + .25 if q['t'] == 'c' else None)
    for b in W['buildings']:
        put(b['x'], b['z'], b['w'] / 2 + .25, b['d'] / 2 + .25, b['rotY'], False)
    seen = np.zeros_like(free)
    at = lambda x, z: (min(max(int((z - z0) / R), 0), nz - 1), min(max(int((x - x0) / R), 0), nx - 1))
    seen[at(W['spawn']['x'], W['spawn']['z'])] = True
    st = [at(W['spawn']['x'], W['spawn']['z'])]
    seen[:] = False
    while st:
        j, i = st.pop()
        if seen[j, i] or not free[j, i]:
            continue
        a = b = i
        while a > 0 and free[j, a - 1] and not seen[j, a - 1]:
            a -= 1
        while b < nx - 1 and free[j, b + 1] and not seen[j, b + 1]:
            b += 1
        seen[j, a:b + 1] = True
        for k in (j - 1, j + 1):
            if 0 <= k < nz:
                m = free[k, a:b + 1] & ~seen[k, a:b + 1]
                st += [(k, a + int(q)) for q in np.nonzero(m & ~np.concatenate(([False], m[:-1])))[0]]

    def ok(x, z, r=1):
        j, i = at(x, z)
        return seen[max(0, j - r):j + r + 1, max(0, i - r):i + r + 1].any()
    from world import outside_doors
    old = {b['id'] for b in OLD['buildings']}
    bad = [(b['id'], n, round(x), round(z)) for b in W['buildings'] if b['id'] not in old for n, x, z in outside_doors(b, ARCH) if not ok(x, z)]
    bad += [('stop', s['id']) for t in W['transit'] for s in t['stops'] if not ok(s['x'], s['z'])]
    bad += [('poi', p['id']) for p in W['pois'] if not ok(p['x'], p['z'], 6)]
    bad += [('gate', g['id']) for g in W['gates'] if not ok(g['x'], g['z'])]
    bad += [('plot', l['id']) for l in W['lots'] if l.get('state') == 'plot' and not ok(l['x'], l['z'], 2)]
    bad += [('interact', q['id']) for q in W['interact'] if '_k' in q['id'] and not ok(q['x'], q['z'], 1)]
    assert not bad, (len(bad), bad[:40])


if __name__ == '__main__':
    n = 0
    for k, f in list(globals().items()):
        if k.startswith('test_'):
            try:
                f()
                print('ok  ', k)
            except AssertionError as e:
                n += 1
                print('FAIL', k, str(e)[:1500])
    sys.exit(bool(n))
