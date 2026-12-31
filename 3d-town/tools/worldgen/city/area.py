"""A part of the city as one ordinary world file (format of shared/world.json + relief ...), for tests of the running game.

    python tools/worldgen/city/area.py svobody        -> shared/world/area_svobody.json and area_svobody_flat.json (without relief)
Old quarter + everything between it and the area. Houses inside `inner` have a walkable ground floor, the others are closed shells.
"""
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
sys.path.insert(0, ROOT)
sys.path.insert(0, HERE)
import sections  # noqa: E402

AREAS = dict(svobody=dict(rect=(-134, -330, 640, 131), inner=(320, -260, 620, 70), spawn=(505, -92, 0.6), name='Площадь Свободы'))
PLACED = ('buildings', 'landmarks', 'colliders', 'supports', 'forbid', 'hills', 'fences', 'gates', 'trees', 'bushes', 'beds', 'rocks', 'props', 'interact', 'crossings', 'rail_crossings', 'parkings', 'lots', 'yards')


def load(folder):
    """all chunks of a world folder as one dict (compact buildings)"""
    def R(n):
        with open(os.path.join(folder, n), encoding='utf8') as f:
            return json.load(f)
    w = R('index.json')
    hills = set()
    for k in PLACED:
        w[k] = w.get(k, [])
    for a in w['chunks']:
        p = R('c_' + a.replace(':', '_') + '.json')
        for k in PLACED:
            for o in p.get(k, ()):
                if k == 'hills':
                    q = (o['x'], o['z'], o['r'], o['h'])
                    if q in hills:
                        continue
                    hills.add(q)
                w[k].append(o)
    return w, R('templates.json'), {i: R(f'arch/{i}.json') for i in w['arch']}


def height(r, x, z):
    """ground of the relief (without the old hills)"""
    fx, fz = (x - r['x0']) / r['step'], (z - r['z0']) / r['step']
    i, j = min(max(int(fx), 0), r['nx'] - 2), min(max(int(fz), 0), r['nz'] - 2)
    u, v, h, n = min(max(fx - i, 0), 1), min(max(fz - j, 0), 1), r['h'], r['nx']
    return ((h[j * n + i] * (1 - u) + h[j * n + i + 1] * u) * (1 - v) + (h[(j + 1) * n + i] * (1 - u) + h[(j + 1) * n + i + 1] * u) * v) / 100


def centre(o):
    if 'x' in o:
        return o['x'], o['z']
    if 'ax' in o:
        return (o['ax'] + o['bx']) / 2, (o['az'] + o['bz']) / 2
    return tuple(sum(p[i] for p in o['poly']) / len(o['poly']) for i in (0, 1))


def flatten(w):
    """the same world without the relief: every height minus the ground below it (for programs that do not know `relief` yet)"""
    r = w['relief']
    low = lambda o, x, z, *ks: [o.__setitem__(k, round(o[k] - height(r, x, z), 3)) for k in ks if k in o]
    for b in w['buildings'] + w['landmarks']:
        b['y'] = 0
    for k in ('props', 'supports', 'colliders', 'bridges', 'lots'):
        for o in w[k]:
            if 'x' not in o:                               # old lots and long pieces: the old quarter is flat
                continue
            low(o, o['x'], o['z'], 'y', 'y0', 'y1')
    for o in w['interact']:
        for s in o['slots']:
            low(s, o['x'], o['z'], 'y')
        low(o, o['x'], o['z'], 'y')
    for t in w['transit']:
        for s in t['stops']:
            s['y'] = 0
    return w


def cut(w, tpl, arch, rect, inner, flat=False):
    x0, z0, x1, z1 = rect

    def into(x, z, q=rect, m=0):
        return q[0] - m <= x <= q[2] + m and q[1] - m <= z <= q[3] + m

    def any_in(ps, m=0):
        return any(into(*p, m=m) for p in ps)
    out = {k: w[k] for k in ('version', 'seed', 'quarter', 'bus', 'memorial', 'spawn', 'districts')}
    out['bounds'] = list(rect)
    c = [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]
    out['edge'] = [[round(a[0] + (b[0] - a[0]) * i / 80, 2), round(a[1] + (b[1] - a[1]) * i / 80, 2)] for a, b in zip(c, c[1:] + c[:1]) for i in range(80)]
    for k in PLACED:
        out[k] = [o for o in w[k] if (any_in(o['poly'], 12) if k == 'forbid' and o.get('shape') == 'poly' else into(*centre(o)))]
    full = []
    for b in out['buildings']:
        b = dict(b, y=0) if flat and 'y' in b else b
        closed = b.get('arch') == 'block' and not into(b['x'], b['z'], inner)
        q = sections.expand(b, tpl, arch, 0 if closed else 1)
        if closed:
            q['colliders'] = [dict(id=b['id'] + '/shell', t='b', x=0, z=0, hw=b['w'] / 2, hd=b['d'] / 2, rotY=0, y0=b['y'] - 1, y1=round(b['y'] + .2 + 3 * b['floors'], 2), tag='wall_ext', surf='stone', mass=0, level=0)]
        full.append(q)
    out['buildings'] = full
    out['roads'] = []
    for r in w['roads']:                                   # lines are cut at the border
        parts, cur = [], []
        for p in r['points']:
            if into(*p, m=6):
                cur.append(p)
            elif cur:
                parts.append(cur)
                cur = []
        parts.append(cur)
        for i, q in enumerate(q for q in parts if len(q) > 1):
            out['roads'].append(dict(r, points=q, **({'id': f"{r['id']}_{i}"} if i else {})))
    out['plazas'] = [p for p in w['plazas'] if (into(p['x'], p['z']) if 'x' in p else any_in(p['poly']))]
    out['water'] = dict(w['water'], bodies=[b for b in w['water']['bodies'] if any_in(b['poly'], 10)])
    out['bridges'] = [b for b in w['bridges'] if into(b['x'], b['z'])]
    out['piers'] = w['piers']
    out['embankments'] = [dict(e, points=q) for e in w['embankments'] for q in [[p for p in e['points'] if into(*p)]] if len(q) > 1]
    out['railways'] = []
    out['zones'] = [z for z in w['zones'] if any_in(z['poly'])]
    out['pois'] = [p for p in w['pois'] if into(p['x'], p['z'])]
    out['transit'] = []
    for t in w['transit']:
        keep = [i for i, s in enumerate(t['stops']) if into(s['x'], s['z'])]
        if len(keep) > 1:
            legs = [[keep.index(q[0]), keep.index(q[1]), *q[2:]] for q in t['legs'] if q[0] in keep and q[1] in keep]
            out['transit'].append(dict(t, stops=[t['stops'][i] for i in keep], legs=legs, **({'path': [p for p in t['path'] if into(*p)]} if 'path' in t else {})))
    ids = {b['id'] for b in full}
    out['blocks'] = [b for b in w['blocks'] if b['id'] in ids]
    pl = {q.get('plot') for q in out['lots']}
    out['plots'] = [p for p in w['plots'] if p['id'] in pl]
    r = w['relief']
    s = r['step']
    i0, i1 = max(0, math.floor((x0 - 64 - r['x0']) / s)), min(r['nx'], math.ceil((x1 + 64 - r['x0']) / s) + 1)
    j0, j1 = max(0, math.floor((z0 - 64 - r['z0']) / s)), min(r['nz'], math.ceil((z1 + 64 - r['z0']) / s) + 1)
    out['relief'] = dict(x0=r['x0'] + i0 * s, z0=r['z0'] + j0 * s, step=s, nx=i1 - i0, nz=j1 - j0, h=[v for j in range(j0, j1) for v in r['h'][j * r['nx'] + i0:j * r['nx'] + i1]])
    return flatten(out) if flat else out


def main():
    name = sys.argv[1] if len(sys.argv) > 1 else 'svobody'
    folder = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'shared', 'world')
    a = AREAS[name]
    for flat in (False, True):
        w = cut(*load(folder), a['rect'], a['inner'], flat)
        x, z, r = a['spawn']
        w['area_spawn'] = dict(x=x, y=0 if flat else round(height(w['relief'], x, z), 2), z=z, rotY=r, name=a['name'])
        if flat:
            del w['relief']
        b = json.dumps(w, ensure_ascii=False, separators=(',', ':')).encode()
        f = os.path.join(folder, f'area_{name}{"_flat" * flat}.json')
        with open(f + '.tmp', 'wb') as o:
            o.write(b)
        os.replace(f + '.tmp', f)
        print(f, f'{len(b) / 1e6:.1f} MB', {k: len(v) for k, v in w.items() if isinstance(v, list)}, w['area_spawn'])


if __name__ == '__main__':
    main()
