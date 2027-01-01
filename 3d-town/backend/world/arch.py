"""Compact houses of the big city (made by tools/worldgen/city/sections.py) and their full records.

{id, arch: 'house_07', x, z, rotY, y, style?}      a copy of the archetype: inner ids get its prefix, heights + y
{id, arch: 'block', type: 'A' | 'B' | 'C', entrances, floors, shops: {'1': 'cafe'}, x, z, rotY, y, w, d}
                                                   an apartment house: equal entrances side by side, a storey is 3 m
Flats and premises are numbered entrance by entrance, floor by floor: flat b_012/17 has b_012/17/bed_main, premises 1
have b_012/cash_desk_1~1, the staircase of entrance 2, floor 3 has b_012/stairs~e2f3.
House(record) is a dict that holds the compact record and works out the heavy fields (furniture, colliders, levels ...)
when somebody asks; only the latest ones are kept, so do not change them in place. A storey alone: things(b, key, f).

A flat that its owner has furnished anew: block['over'] = {'17': {
    rooms: {'kitchen': {wallMat, wallColor, floorMat, floorColor}}, gone: [furniture ids], goneI: [interact ids],
    furniture, colliders, lights, interact: [whole records with full ids: b_012/17/own_3, b_012/17/own_3#c0]}}
Every list of the block then has it. After a change call nav.refit('b_012', 17).
"""
import json
from collections import OrderedDict

LISTS = ('doors', 'furniture', 'lights', 'supports', 'colliders', 'interact', 'stairs')
HEAVY = frozenset(LISTS + ('levels', 'features'))
STOREY = 3.0
HALF = 5.5                   # half of the depth of a block
# entrance: width, middle of the staircase, parts of a landing
TYPES = {'A': (12, -4.44, ('FA',)), 'B': (18, 0.0, ('FBL', 'FBR')), 'C': (12, 0.0, ('FCL', 'FCR'))}
_KEEP = 48                   # full houses kept unpacked


def _r(v):
    return round(v + 0.0, 3)


def floors_of(b):
    return b['floors'] if b.get('arch') == 'block' else len(b['levels'])


def kind_of(b, f):
    return 'ground' if f == 0 else 'top' if f == b['floors'] - 1 else 'mid'


def parts_of(b, f, e):
    """[(number, template name)] of the flats and premises on a landing; e: entrance from 0."""
    shops = b.get('shops') or {}
    fl = TYPES[b['type']][2]
    n = (e * b['floors'] + f) * len(fl) + 1
    return [(n + i, f'U{t[1:]}_{shops[str(n + i)]}' if str(n + i) in shops else t) for i, t in enumerate(fl)]


def middle_of(b, e):
    """Local x of the middle of an entrance section."""
    return -b['w'] / 2 + TYPES[b['type']][0] * (e + 0.5)


def place_of(b, number):
    """(entrance, storey) of a flat or premises, both from 0."""
    k = (int(number) - 1) // len(TYPES[b['type']][2])
    return k // b['floors'], k % b['floors']


def bare(b):
    """A block as it was built, without the changes of its owners."""
    return House({k: v for k, v in b.items() if k != 'over'}, b.lib) if b.get('over') else b


def _lived_in(items, key, o):
    """Things of a flat after its owner has changed them (the same rules as in the building bureau and in the browser)."""
    gone = o.get('gone') or ()
    if key == 'furniture':
        items = [e for e in items if e['id'] not in gone]
    elif key == 'colliders':
        items = [e for e in items if e['id'].split('#')[0] not in gone]
    elif key == 'lights':
        items = [e for e in items if e.get('ref') not in gone]
    elif key == 'interact':
        also = o.get('goneI') or ()
        items = [e for e in items if e['id'] not in gone and e['id'] not in also and e.get('ref') not in gone and e.get('ref') not in also]
    else:
        return items
    return items + list(o.get(key) or ())


def _names(b, f, section=None):
    """[(tag, tag of the staircase, section offset, template name)] of a floor, None = the slab of the section."""
    out = []
    for e in range(b['entrances']) if section is None else (section,):
        ct, dx = f'e{e + 1}f{f}', middle_of(b, e)
        out.append((ct, ct, dx, f"core{b['type']}_{kind_of(b, f)}"))
        out += [(t[0] + str(n), ct, dx, t) for n, t in parts_of(b, f, e)]
        out.append((None, ct, dx, None))
    return out


def _slab(b, dx, ct, f, y):
    w, xs = TYPES[b['type']][0], dx + TYPES[b['type']][1]
    if f == 0:
        rects = [(dx - w / 2, -HALF, dx + w / 2, HALF)]
    else:
        rects = [(dx - w / 2, -HALF, xs - 1.42, HALF), (xs + 1.42, -HALF, dx + w / 2, HALF), (xs - 1.45, -HALF, xs + 1.45, .24)]
    return [dict(id=f"{b['id']}/fl{k}~{ct}", x=_r((x0 + x1) / 2), z=_r((z0 + z1) / 2), hw=_r((x1 - x0) / 2),
                 hd=_r((z1 - z0) / 2), rotY=0, kind='flat', y=_r(y), tag='floor', level=f)
            for k, (x0, z0, x1, z1) in enumerate(rects) if x1 - x0 > .05]


def _named(bid, i, tag):
    a, _, c = i.partition('#')
    i = f'{bid}/{tag[1:]}/{a}' if tag[0] == 'F' else f'{bid}/{a}~{tag.lstrip("U")}'
    return f'{i}#{c}' if c else i


def _moved(e, key, bid, tag, dx, y, f):
    """One item of a template at its place."""
    e = dict(e)
    e['id'] = _named(bid, e['id'], tag)
    if key == 'stairs':
        e['from'], e['to'] = f, f + 1
        e['parts'] = [{**p, 'x': _r(p['x'] + dx), 'y': _r(p['y'] + y), 'y1': _r(p['y1'] + y)} for p in e['parts']]
        e['rails'] = [{**p, 'ax': _r(p['ax'] + dx), 'bx': _r(p['bx'] + dx), 'ay': _r(p['ay'] + y), 'by': _r(p['by'] + y)}
                      for p in e['rails']]
        return e
    e['x'] = _r(e['x'] + dx)
    e['level'] = f
    for k in ('y0', 'y1', 'y'):
        if k in e:
            e[k] = _r(e[k] + y)
    if f == 0 and e.get('tag', '').startswith('wall'):
        e['y0'] = _r(e['y0'] - .4)
    for k in ('room', 'ref'):
        if k in e:
            e[k] = _named(bid, e[k], tag)
    if 'slots' in e:
        e['slots'] = [{**s, 'x': _r(s['x'] + dx), 'y': _r(s['y'] + y), **({'ax': _r(s['ax'] + dx)} if 'ax' in s else {})}
                      for s in e['slots']]
    if key == 'interact':
        e['b'] = bid
    return e


def block_list(b, key, tpl, floors=None, section=None):
    """A heavy list of a block, of all storeys or the given ones, of all sections or one."""
    out = []
    bid = b['id']
    over = b.get('over')
    for f in range(b['floors']) if floors is None else floors:
        y = b.get('y', 0) + .2 + f * STOREY
        for tag, ct, dx, name in _names(b, f, section):
            if tag is not None:
                some = [_moved(e, key, bid, tag, dx, y, f) for e in tpl[name][key]]
                if over and tag[0] == 'F' and tag[1:] in over:
                    some = _lived_in(some, key, over[tag[1:]])
                out += some
            elif key == 'supports':
                out += _slab(b, dx, ct, f, y)
    return out


def block_level(b, f, tpl):
    bid, w = b['id'], b['w'] / 2
    over = b.get('over') or ()
    lv = {'level': f, 'y': _r(b.get('y', 0) + .2 + f * STOREY), 'h': 2.8,
          'outline': [[-w, -HALF], [w, -HALF], [w, HALF], [-w, HALF]], 'rooms': [], 'walls': [], 'holes': []}
    for tag, ct, dx, name in _names(b, f):
        if tag is None:
            continue
        q = tpl[name]
        look = over[tag[1:]].get('rooms') or {} if tag[0] == 'F' and tag[1:] in over else {}
        for r in q['rooms']:
            lv['rooms'].append({**r, 'id': _named(bid, r['id'], tag),
                                'rects': [[_r(a + dx), z0, _r(c + dx), z1] for a, z0, c, z1 in r['rects']], **look.get(r['id'], {})})
        for o in q['walls']:
            o = {**o, 'id': _named(bid, o['id'], tag), 'ax': _r(o['ax'] + dx), 'bx': _r(o['bx'] + dx), 'room': _named(bid, o['room'], tag)}
            if 'room2' in o:
                o['room2'] = _named(bid, o['room2'], ct if o['room2'] == 'stair' else tag)
            o['openings'] = [{**p, 'id': _named(bid, p['id'], tag), **({'door': _named(bid, p['door'], tag)} if 'door' in p else {})}
                             for p in o['openings']]
            lv['walls'].append(o)
        lv['holes'] += [[_r(a + dx), z0, _r(c + dx), z1] for a, z0, c, z1 in q['holes']]
    return lv


def copy_of(b, src):
    """Full record of a copy of an archetype."""
    by = b.get('y', 0)
    src = json.loads(json.dumps(src).replace('"' + b['arch'] + '/', '"' + b['id'] + '/'))

    def lift(e, *ks):
        for k in ks:
            if k in e:
                e[k] = _r(e[k] + by)
    for lv in src['levels']:
        lift(lv, 'y')
    for k in LISTS[:-1]:
        for e in src[k]:
            lift(e, 'y', 'y0', 'y1')
            for s in e.get('slots', ()):
                lift(s, 'y')
            if e.get('b'):
                e['b'] = b['id']
    for s in src['stairs']:
        for p in s['parts'] + s['rails']:
            lift(p, 'y', 'y1', 'ay', 'by')
    for f in src['features']:
        lift(f, 'y', 'y0', 'y1', 'roofY')
    style = dict(src['style'], **b.get('style', {}))
    src.update({k: v for k, v in b.items() if k not in ('style', 'arch')})
    src['style'] = style
    return src


class House(dict):
    """Compact record that answers like the full one."""
    __slots__ = ('lib',)
    kept = OrderedDict()

    def __init__(self, b, lib):
        super().__init__(b)
        self.lib = lib
        if b['arch'] != 'block':     # what is light stays at hand
            src = lib['arch'][b['arch']]
            light = json.dumps({k: v for k, v in src.items() if k not in HEAVY}).replace('"' + b['arch'] + '/', '"' + b['id'] + '/')
            light = json.loads(light)
            style = {**light.get('style', {}), **b.get('style', {})}
            for k, v in light.items():
                self.setdefault(k, v)
            self['id'], self['style'] = b['id'], style
        else:
            self.setdefault('features', [])

    def __missing__(self, key):
        if key not in HEAVY:
            raise KeyError(key)
        kept = self.kept
        if self['arch'] != 'block':
            k = (id(self.lib), self['id'])
            full = kept.get(k)
            if full is None:
                full = kept[k] = copy_of(self, self.lib['arch'][self['arch']])
            v = full[key]
        else:
            k = (id(self.lib), self['id'], key)
            v = None if self.get('over') else kept.get(k)
            if v is None:
                tpl = self.lib['templates']
                v = [block_level(self, f, tpl) for f in range(self['floors'])] if key == 'levels' else block_list(self, key, tpl)
                if self.get('over'):     # it can change any moment
                    return v
                kept[k] = v
        kept.move_to_end(k)
        if len(kept) > _KEEP:
            kept.popitem(last=False)
        return v

    def get(self, key, default=None):
        return self[key] if key in self else default

    def __contains__(self, key):
        return dict.__contains__(self, key) or key in HEAVY

    def __reduce__(self):
        return dict, (dict(self),)


def unpack(world, templates=None, arch=None):
    """Gives every compact house of a world (or of an area) its full fields -> the same world."""
    lib = {'templates': templates or {}, 'arch': arch or {}}
    world['buildings'] = [House(b, lib) if 'arch' in b and not isinstance(b, House) else b for b in world.get('buildings') or ()]
    return world


def flats_of(b):
    """Ids of all flats of a block."""
    return [f"{b['id']}/{n}" for e in range(b['entrances']) for f in range(b['floors']) for n, t in parts_of(b, f, e) if t[0] == 'F']


def flat_of(i):
    """Flat that a thing or a room belongs to, None: a staircase, premises or an ordinary house."""
    a = i.split('/') if i else ()
    return f'{a[0]}/{a[1]}' if len(a) == 3 and a[1].isdigit() else None


def things(b, key, f=None):
    """A heavy list of a house as it matters on storey f: of a block only the neighbour storeys are worked out."""
    if f is None or b.get('arch') != 'block' or not isinstance(b, House):
        return b.get(key) or ()
    if key == 'levels':
        return block_level(b, f, b.lib['templates'])
    return block_list(b, key, b.lib['templates'], range(max(0, f - 1), min(b['floors'], f + 2)))
