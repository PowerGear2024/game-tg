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
        assert ARCH[b['id']] == b, b['id']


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
        if b['id'] in {q['id'] for q in OLD['buildings']} or b['id'] == 'lm_foma' or 'foot' in b:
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


def test_version_5():
    assert W['version'] == 7
    ids = {q[-1] for q in W['far']}
    at = {b['id']: b for b in W['buildings']}
    assert all(b[k] == at[b['id']][k] for b in W['blocks'] for k in ('x', 'y', 'z', 'rotY', 'w', 'type', 'style', 'floors', 'entrances'))
    assert ids == {b['id'] for b in W['buildings'] + W['landmarks']} and all(len(q) == 10 for q in W['far'])
    ring = [o['id'] for k in ('props', 'trees', 'bushes', 'beds') for o in W[k] if 'x' in o and math.hypot(o['x'] - 428, o['z'] + 138) < 51 and not o['id'].startswith(('lm_svobody', 'wire_pole'))]
    assert not ring, ring[:9]
    use = [p['use'] for b in W['buildings'] for p in b.get('premises', ())]
    kinds = json.load(open(os.path.join(ROOT, 'shared', 'economy.json'), encoding='utf8'))['business']
    assert {kinds['uses'].get(u, u) for u in use} <= set(kinds['premises'])
    assert 2 <= use.count('cinema') <= 4 and all(use.count(u) >= 10 for u in ('bakery', 'workshop', 'furniture'))
    cat = json.load(open(os.path.join(ROOT, 'shared', 'catalog.json'), encoding='utf8'))['props']
    assert not {p['kind'] for p in W['props']} - set(cat), 'prop kinds without a catalog entry'


def test_steps():
    r = W['relief']
    t = sorted((s for s in W['supports'] if s.get('tag') == 'steps_kaskad'), key=lambda s: s['y'])
    assert len(t) > 30 and t[0]['rise'] <= .17
    assert all(abs(b['y'] - a['y'] - .15) < .006 and b['rise'] == .15 for a, b in zip(t, t[1:-1])) and 0 < t[-1]['rise'] <= .17
    for s in t:
        c, q = math.cos(s['rotY']), math.sin(s['rotY'])
        for lx in (-3, -1.5, 0, 1.5, 3):
            for lz in (-s['hd'], 0, s['hd'] - .1):
                assert area.height(r, s['x'] + lx * c + lz * q, s['z'] - lx * q + lz * c) < s['y'], s['id']
    line = next(q for q in W['roads'] if q['id'] == 'pa_kaskad')['points']
    for k in ('props', 'trees', 'bushes'):
        for o in W[k]:
            if 290 < o['x'] < 380 and -5 < o['z'] < 35:
                for a, b in zip(line, line[1:]):
                    L2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2
                    u = min(1, max(0, ((o['x'] - a[0]) * (b[0] - a[0]) + (o['z'] - a[1]) * (b[1] - a[1])) / L2))
                    assert math.hypot(a[0] + (b[0] - a[0]) * u - o['x'], a[1] + (b[1] - a[1]) * u - o['z']) >= 3.75, o['id']


def test_houses_apart():
    from world import overlap
    old = {b['id'] for b in OLD['buildings']}
    B = [(b['id'], (b['x'], b['z'], s['w'] / 2, s['d'] / 2, b['rotY'])) for b in W['buildings'] for s in [dict(ARCH[b['arch']], **b) if b.get('arch') in ARCH else b]]
    B += [(q['ref'], (q['x'], q['z'], q['hw'], q['hd'], q['rotY'])) for q in W['colliders'] if q['tag'] == 'landmark' and q['t'] == 'b' and q['y1'] - q['y0'] > 2]
    n, fixed = len(W['buildings']), lambda i: i in old or i[:3] == 'lm_' or i[:4] == 'shed'
    bad = [(i, j) for k, (i, a) in enumerate(B[:n]) for j, b in B[k + 1:] if not (fixed(i) and fixed(j)) and abs(a[0] - b[0]) + abs(a[1] - b[1]) < 90 and overlap(a, b)[0] > .01]
    assert not bad, bad[:9]


def test_depot_and_landmark_stairs():
    d = next(b for b in W['buildings'] if b['id'] == 'pub_tramdepot')
    assert d['jobs'] == ['transport_driver'] and d['address'] and 'pub_tramdepot' in ARCH
    data = json.load(open(os.path.join(CITY, 'landmark_data.json'), encoding='utf8'))
    have = {s['id']: s for s in W['supports']}
    y = {l['id']: l['y'] for l in W['landmarks']}
    for k, v in data.items():
        for s in v.get('supports', ()) if k != 'layout' else ():
            assert abs(have[s['id']]['y'] - s['y'] - y.get(k, 6.0)) < .011, s['id']
            assert have[s['id']]['ref'] == k
            from world import gap_to
            for kind in ('props', 'trees', 'bushes'):
                for o in W[kind]:
                    if k != 'lm_svobody' and abs(o['x'] - s['x']) + abs(o['z'] - s['z']) < 50:
                        assert gap_to((s['x'], s['z'], s['hw'], s['hd'], s['rotY']), o['x'], o['z']) > .5, (s['id'], o['id'])


def test_nothing_in_houses():
    from world import gap_to
    src = [dict(ARCH[b['arch']], **b) if b.get('arch') in ARCH else b for b in W['buildings']]
    old = {o['id'] for k in ('bushes', 'trees', 'props') for o in OLD[k]}
    bad = [(o['id'], b['id']) for k in ('bushes', 'trees') for o in W[k] if o['id'] not in old for b in src if abs(b['x'] - o['x']) + abs(b['z'] - o['z']) < 60 and gap_to((b['x'], b['z'], b['w'] / 2, b['d'] / 2, b['rotY']), o['x'], o['z']) < o['r']]
    assert not bad, (len(bad), bad[:9])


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
