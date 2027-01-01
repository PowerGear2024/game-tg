"""Cuts a world into square areas, so that nobody has to load or rebuild all of it (docs/CONTRACT.md, section 19).

    index, parts = split(world, 64)

index: `edge` and the water polygons plus everything that is no list of placed things; small, always loaded.
parts: {'0:-1': {id, rect: [x0, z0, x1, z1], buildings, colliders, supports, forbid, hills, ...}}. The square ix:iz covers
[ix * size, (ix + 1) * size). A thing belongs to the square of its centre and is in that part only; whatever is tagged
'b:<id>' goes with its building; hills are repeated in every square that they reach. Physics.add_area takes the parts.

    save(world, folder, templates, archetypes)     index.json, c_<ix>_<iz>.json, templates.json, arch/<id>.json
    world = load(folder)                           the whole world; compact houses answer like full ones (arch.py)
"""
import json
import os
from math import floor

from .arch import unpack
from .physics import owner_of

PLACED = ('buildings', 'colliders', 'supports', 'forbid', 'fences', 'gates', 'trees', 'bushes', 'beds', 'rocks', 'props',
          'interact', 'crossings', 'parkings', 'lots')


def area_of(x, z, size=64):
    return f'{floor(x / size)}:{floor(z / size)}'


def _centre(o):
    if 'x' in o:
        return o['x'], o['z']
    if 'ax' in o:
        return (o['ax'] + o['bx']) / 2, (o['az'] + o['bz']) / 2
    pts = o.get('poly') or o.get('points')
    if pts:
        return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
    return None


def split(world, size=64):
    index = {k: v for k, v in world.items() if k not in PLACED}
    index['area'] = size
    index['forbid'] = [f for f in world.get('forbid') or () if f.get('shape') == 'poly']
    index.pop('hills', None)
    home = {b['id']: area_of(b['x'], b['z'], size) for b in world.get('buildings') or ()}
    parts = {}

    def part(a):
        p = parts.get(a)
        if p is None:
            ix, iz = (int(v) for v in a.split(':'))
            p = parts[a] = {'id': a, 'rect': [ix * size, iz * size, (ix + 1) * size, (iz + 1) * size]}
        return p

    edge = world.get('edge') or ()
    if edge:                     # empty ground is an area as well
        for ix in range(floor(min(p[0] for p in edge) / size), floor(max(p[0] for p in edge) / size) + 1):
            for iz in range(floor(min(p[1] for p in edge) / size), floor(max(p[1] for p in edge) / size) + 1):
                part(f'{ix}:{iz}')
    for k in PLACED:
        for o in world.get(k) or ():
            if k == 'forbid' and o.get('shape') == 'poly':
                continue
            c = _centre(o) if isinstance(o, dict) else None
            if c is None:
                index.setdefault(k, []).append(o)
                continue
            a = home.get(owner_of(o)) or area_of(*c, size)
            part(a).setdefault(k, []).append(o)
    for h in world.get('hills') or ():
        for ix in range(floor((h['x'] - h['r']) / size), floor((h['x'] + h['r']) / size) + 1):
            for iz in range(floor((h['z'] - h['r']) / size), floor((h['z'] + h['r']) / size) + 1):
                if f'{ix}:{iz}' in parts:
                    parts[f'{ix}:{iz}'].setdefault('hills', []).append(h)
    return index, parts


def save(world, folder, templates=None, arch=None, size=64):
    """Writes the files of a world. Files of areas that are gone are removed. -> {file name: bytes}"""
    index, parts = split(world, size)
    index['chunks'], index['arch'] = sorted(parts), sorted(arch or ())
    files = {'index.json': index, 'templates.json': templates or {}}
    files.update((f"c_{a.replace(':', '_')}.json", p) for a, p in parts.items())
    files.update((f'arch/{k}.json', v) for k, v in (arch or {}).items())
    os.makedirs(os.path.join(folder, 'arch'), exist_ok=True)
    for sub, head in ((folder, 'c_'), (os.path.join(folder, 'arch'), '')):
        for n in os.listdir(sub):
            if n.startswith(head) and n.endswith('.json') and (n if head else f'arch/{n}') not in files:
                os.remove(os.path.join(sub, n))
    out = {}
    for n, v in files.items():
        data = json.dumps(v, ensure_ascii=False, separators=(',', ':')).encode('utf8')
        out[n] = len(data)
        with open(os.path.join(folder, n), 'wb') as f:
            f.write(data)
    return out


def load(folder, only=None):
    """The town of shared/world as one world dict; its houses are lazy (arch.House). only: ids of the chunks to take"""
    def read(*n):
        with open(os.path.join(folder, *n), 'rb') as f:
            return json.load(f)
    world = read('index.json')
    hills = {}
    for a in world.pop('chunks'):
        if only is not None and a not in only:
            continue
        part = read(f"c_{a.replace(':', '_')}.json")
        for k, v in part.items():
            if k not in ('id', 'rect', 'hills'):
                world.setdefault(k, []).extend(v)
        for h in part.get('hills') or ():        # repeated in every area that they reach
            hills[h['x'], h['z'], h['r']] = h
    if hills:
        world['hills'] = list(hills.values())
    world.pop('area', None)
    names = world.pop('arch', ())
    return unpack(world, read('templates.json') if os.path.exists(os.path.join(folder, 'templates.json')) else {},
                  {n: read('arch', n + '.json') for n in names})
