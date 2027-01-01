"""Run: python tests/test_nav.py [--full]   (--full walks to every interact of shared/world.json)"""
import json
import math
import os
import random
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_physics import CITY, WORLD, Physics, STEP_UP, fixture_world  # noqa: E402
from world.areas import load, split  # noqa: E402
from world.arch import LISTS, bare, parts_of, place_of, things  # noqa: E402
from world.nav import Nav  # noqa: E402


def follow(ph, start, path, speed=0.19, limit=None):
    """A body with ordinary physics walks along the path, opening the doors it names. -> (reached, position, where stuck)"""
    x, y, z = start
    opened = None
    try:
        for k, (tx, ty, tz, door) in enumerate(path):
            slow = 0
            best = 1e9
            while True:
                dx, dz = tx - x, tz - z
                d = math.hypot(dx, dz)
                if d < 0.06:
                    break
                v = min(1.0, speed / d)
                x, ny, z, _ = ph.move(x, y, z, dx * v, dz * v)
                assert abs(ny - y) <= STEP_UP * 2 + 1e-6, ('y jump', y, ny, (x, z))
                y = ny
                nd = math.hypot(tx - x, tz - z)
                if nd < best - 0.005:
                    best = nd
                    slow = 0
                else:
                    slow += 1
                    if slow > 12:
                        return False, (x, y, z), (k, path[k], d)
            if abs(y - ty) > 0.45:
                return False, (x, y, z), (k, path[k], 'height', y)
            if opened and opened != door:
                o = ph.doors[opened]
                if math.hypot(o.x - x, o.z - z) > 1.0:
                    ph.set_door(opened, 0.0)
                    opened = None
            if door:
                if opened:
                    ph.set_door(opened, 0.0)
                ph.set_door(door, 1.0)
                opened = door
        return True, (x, y, z), None
    finally:
        if opened:
            ph.set_door(opened, 0.0)


def w3(ph, bid, x, y, z):
    a, b, _ = ph.to_world(bid, x, z)
    return a, y, b


def check(ph, nav, a, b, access=None):
    p = nav.find(a, b, access)
    assert p, ('no path', a, b, nav.last.reason)
    ok, pos, why = follow(ph, a, p)
    assert ok, ('stuck', a, b, why, p)
    assert math.hypot(pos[0] - b[0], pos[2] - b[2]) < 0.1 and abs(pos[1] - b[1]) < 0.3, (pos, b, p)
    return p


def test_routes(ph, nav):
    assert not nav.defects, nav.defects
    bed = w3(ph, 'house_01', 2.0, 3.2, -2.6)
    p = check(ph, nav, (-40, 0, -30), bed)
    doors = [q[3] for q in p if q[3]]
    assert doors == ['house_01/door_entry', 'house_01/door_bed'], doors
    ys = [q[1] for q in p]
    assert 1.7 in ys and ys[0] == 0 and abs(ys[-1] - 3.2) < 1e-6
    # from one bedroom to another, over the river and down/up two stairs
    p = check(ph, nav, bed, w3(ph, 'house_02', 2.0, 3.2, -2.6))
    assert p[0][3] or p[1][3]
    check(ph, nav, bed, w3(ph, 'house_01', 3.0, 0.2, -2.0))
    check(ph, nav, bed, w3(ph, 'house_01', -2.0, 3.2, 4.6))
    # start on the stairs
    st = w3(ph, 'house_01', -3.72, 0.0, -1.5)
    st = (st[0], ph.ground(st[0], st[2], 1.0), st[2])
    assert 0.8 < st[1] < 1.1, st
    check(ph, nav, st, bed)
    check(ph, nav, st, (0.0, 0.0, 20.0))
    # goal on the stairs
    p = nav.find((0, 0, 20), st)
    assert p and follow(ph, (0, 0, 20), p)[0]
    # start from the sofa slot, goal inside of the table
    check(ph, nav, w3(ph, 'house_01', 2.0, 0.2, 3.35), (0.0, 0.0, 20.0))
    p = nav.find((0, 0, 20), w3(ph, 'house_01', 2.5, 0.2, 1.2))
    assert p and follow(ph, (0, 0, 20), p)[0]


def test_random_pairs(ph, nav, n=150):
    rng = random.Random(4)
    nav.rng.seed(4)
    spots = []
    for _ in range(80):
        p = nav.random_point(rng.choice([(0, 0, 20), (0, 0, -20), (30, 0, 25), w3(ph, 'house_01', 2, 3.2, 0),
                                         w3(ph, 'house_02', 2, .2, 2.0), w3(ph, 'house_02', -2, 3.2, 2.0)]), 25)
        assert ph.can_stand(p[0], p[2], p[1]) or ph.doors_near(*p, 1.6), p     # a closed leaf may touch it
        spots.append(p)
    for _ in range(n):
        a, b = rng.sample(spots, 2)
        check(ph, nav, a, b)


def test_hierarchy(ph, nav, n=60):
    """Portals must find a way wherever the plain grid does, at nearly the same price."""
    def run(g):
        try:
            while True:
                next(g)
        except StopIteration as e:
            return e.value
    rng = random.Random(9)
    la = nav.layers[0]
    cells = [i for i in range(len(la.cost)) if la.cost[i]]
    for _ in range(n):
        a, b = rng.sample(cells, 2)
        if la.comp[a] != la.comp[b]:
            continue
        c1, g1 = run(nav._outdoor(a, b))
        c2, g2 = run(nav._astar(0, a, b, frozenset()))
        assert c1 and c2, ('hierarchy lost the way', la.point(a), la.point(b))
        assert g1 <= g2 * 1.35 + 3, (g1, g2)


def same_grid(a, b, exact=True):
    """Outdoor grids are equal: surface, clearances, joints and the partition into connected areas.
    exact=False: narrow passages opened earlier for another state of the town may differ."""
    a.settle()
    b.settle()
    a, b = a.layers[0], b.layers[0]
    assert (a.nx, a.nz) == (b.nx, b.nz)
    if not exact:
        skip = set(a.shift) | set(b.shift)
        for i in range(len(a.cost)):
            if i not in skip:
                assert (a.cost[i], a.h[i], a.wide[i]) == (b.cost[i], b.h[i], b.wide[i]), a.point(i)
        pairs = {(a.comp[i], b.comp[i]) for i in range(len(a.cost)) if i not in skip}
        odd = len(pairs) - len({p[0] for p in pairs}) + len(pairs) - len({p[1] for p in pairs})
        assert not odd, (odd, [(p, a.sizes[p[0]], b.sizes[p[1]]) for p in pairs])
        return
    for name in ('cost', 'h', 'wide', 'nb'):
        u, v = getattr(a, name), getattr(b, name)
        if u != v:
            i = next(i for i in range(len(u)) if u[i] != v[i])
            raise AssertionError((name, a.point(i), u[i], v[i], sum(x != y for x, y in zip(u, v))))
    pairs = set(zip(a.comp, b.comp))
    assert len(pairs) == len({p[0] for p in pairs}) == len({p[1] for p in pairs}), sorted(pairs)


def without(world, ids):
    w = dict(world)
    w['buildings'] = [{**b, 'initial': 'built'} for b in world['buildings'] if b['id'] not in ids]
    for k in ('colliders', 'supports', 'forbid'):
        w[k] = [c for c in world[k] if not any(c.get(t) == 'b:' + i for i in ids for t in ('tag', 'ref'))]
    return w


def test_building(ph, nav):
    world = fixture_world()
    # the yard fence belongs to the house; the open gate is closed by another thing, so the yard is a pocket at first
    for c in world['colliders']:
        if c['tag'] == 'fence':
            c['tag'] = 'b:house_01'
    world['colliders'].append(dict(id='plug', t='b', x=21, z=32, hw=1.2, hd=0.1, rotY=0, y0=0, y1=2, tag='plug'))
    ph = Physics(world)
    nav = Nav(world, ph, cache=False, seed=1)
    bed, lawn, street = w3(ph, 'house_01', 2.0, 3.2, -2.6), (20.0, 0.0, 14.0), (0.0, 0.0, 20.0)
    assert nav.find(street, lawn) is None
    job = nav.request(street, lawn)
    t = time.perf_counter()
    assert nav.set_building('house_01', False) and not nav.set_building('house_01', False)
    t = time.perf_counter() - t
    same_grid(nav, Nav(without(world, ['house_01']), cache=False))
    while not job.done:
        nav.tick()
    assert job.path, 'a queued job must see the new lot'
    p = check(ph, nav, (16, 0, 12), (16, 0, 30))
    assert len(p) == 1, ('must walk straight over the lot', p)
    assert nav.find(street, bed) is None and nav.layer_of(20, 0.2, 20) == 0
    check(ph, nav, street, w3(ph, 'house_02', 2.0, 3.2, -2.6))
    test_hierarchy(ph, nav, 30)
    # back again: everything is as it was, the yard is a pocket, the walls are solid
    assert nav.set_building('house_01', True)
    same_grid(nav, Nav(world, cache=False))
    assert nav.find(street, lawn) is None and nav.find((20, 0, 14), bed)
    test_hierarchy(ph, nav, 30)
    # a town that starts with an empty lot, with and without the cache file
    world['buildings'][1]['initial'] = 'plot'
    with tempfile.TemporaryDirectory() as tmp:
        for k in range(2):
            n = Nav(world, Physics(world), cache=tmp)
            assert n.from_cache == bool(k) and n.absent == {'house_02'}
            same_grid(n, Nav(without(world, ['house_02']), cache=False))
            assert n.set_building('house_02', True) and n.find((0, 0, -20), w3(ph, 'house_02', 2.0, 3.2, -2.6))
    print(f'  set_building took {t * 1000:.1f} ms')


def test_access_and_locks(ph, nav):
    inside = w3(ph, 'house_01', 2.0, 3.2, -2.6)
    out = (0.0, 0.0, 20.0)
    assert nav.find(out, inside, {'house_02'}) is None and nav.last.reason == 'locked'
    assert nav.find(out, inside, {'house_01'})
    assert nav.find(inside, out, set()), 'leaving is always allowed'
    nav.set_locked('house_01/door_entry', hard=True)
    p = nav.find(out, inside)
    assert p and 'house_01/door_back' in [q[3] for q in p], 'alternative door is not used'
    assert follow(ph, out, p)[0]
    nav.set_locked('house_01/door_back', hard=True)
    assert nav.find(out, inside) is None and nav.last.reason == 'locked'
    nav.set_locked('house_01/door_back', False)
    nav.set_locked('house_01/door_entry', False)
    nav.set_locked('house_01/door_bed')
    assert nav.find(out, inside, {'house_01'})
    nav.set_locked('house_01/door_bed', hard=True)
    assert nav.find(out, inside, {'house_01'}) is None and nav.last.reason == 'locked'
    nav.set_locked('house_01/door_bed', False)
    assert nav.find(out, (500, 0, 500)) is None and nav.last.reason == 'no_path'
    assert nav.find(out, (30, 0, 0)) is None and nav.last.reason == 'no_path'


def test_obstacles(ph, nav):
    a, b = (0.0, 0.0, 30.0), (0.0, 0.0, 8.0)
    base = nav.find(a, b)
    nav.block('crowd', 0, 19, 1.5)
    p = nav.find(a, b)
    pts = [a] + [q[:3] for q in p]
    for u, v in zip(pts, pts[1:]):
        for k in range(50):
            x, z = u[0] + (v[0] - u[0]) * k / 50, u[2] + (v[2] - u[2]) * k / 50
            assert math.hypot(x, z - 19) > 1.4, ('through the obstacle', x, z)
    assert follow(ph, a, p)[0]
    # the only bridge is closed: no way, then it opens again
    nav.block('repair', 0, 0, 1.6)
    assert nav.find(a, (0, 0, -20)) is None and nav.last.reason == 'no_path'
    nav.unblock('repair')
    assert nav.find(a, (0, 0, -20))
    nav.unblock('crowd')
    assert nav.find(a, b) == base
    d = ph.doors['house_01/door_living']
    nav.block('box', *w3(ph, 'house_01', 1.0, .2, 1.5)[::2], 0.3, y=0.2)
    goal = w3(ph, 'house_01', 3.6, .2, 2.2)
    p = nav.find((0, 0, 20), goal)
    assert p, d.id
    nav.unblock('box')
    assert not nav.dyn and not any(nav.dyn_cells.values())


def test_points(ph, nav):
    p = nav.nearest_free(*w3(ph, 'house_01', 2.5, 0.2, 3.3))
    assert p and ph.can_stand(p[0], p[2], p[1]) and ph.locate(*p)[2] == 'house_01/living'
    p = nav.nearest_free(0, 0, 5)
    assert p == (0, ph.ground(0, 5, 0), 5)
    p = nav.nearest_free(-5, 0, 12)
    assert math.hypot(p[0] + 5, p[2] - 12) > 1.2
    assert nav.nearest_free(400, 0, 0) is None


def test_jobs(ph, nav):
    got = []
    nav.cache.clear()
    rng = random.Random(8)
    js = [nav.request((rng.uniform(-10, 10), 0, 25), w3(ph, 'house_02', 2.0, 3.2, -2.6), cb=got.append) for _ in range(30)]
    gone = nav.request((0, 0, 20), (0, 0, -20))
    gone.cancel()
    worst = 0
    for _ in range(2000):
        if not nav.jobs:
            break
        t = time.perf_counter()
        nav.tick(0.004)
        worst = max(worst, time.perf_counter() - t)
    assert len(got) == 30 and all(j.done and j.path and j.reason is None for j in js) and gone.reason == 'cancelled'
    print(f'  30 jobs, longest tick {worst * 1000:.1f} ms')


def test_cache(world, ph):
    with tempfile.TemporaryDirectory() as tmp:
        a = Nav(world, ph, cache=tmp)
        b = Nav(world, ph, cache=tmp)
        assert not a.from_cache and b.from_cache
        q = ((-40, 0, -30), w3(ph, 'house_01', 2.0, 3.2, -2.6))
        assert a.find(*q) == b.find(*q)


def same_nav(a, b):
    """The same grids, storeys, passages and portal prices, whatever way they were made."""
    same_grid(a, b)
    key = lambda n: {(la.b, la.level): (bytes(la.cost), la.h, bytes(la.nb), la.shift, la.door_at) for la in n.layers[1:] if la is not None}
    assert key(a) == key(b), 'storeys differ'
    end = lambda n, lk: sorted((n.layers[k].b or '', n.layers[k].level, i) for k, i in zip(lk.layer, lk.cell))
    links = [sorted((lk.kind, lk.b, lk.door or '', end(n, lk), round(lk.cost, 6)) for lk in n.links.values()) for n in (a, b)]
    assert links[0] == links[1], 'passages differ'
    for n in (a, b):
        for c in list(n.stale):
            n._fresh(c)
    assert sorted(a.defects) == sorted(b.defects)
    assert {c: v for c, v in a.nodes.items() if v} == {c: v for c, v in b.nodes.items() if v}
    a, b = ({i: v for c, q in n.nodes.items() if q for i, v in n._inner_edges(c).items()} for n in (a, b))
    assert a.keys() == b.keys()
    for i, v in a.items():
        u, w = ({(j, round(p, 6)) for j, p, _ in e} for e in (v, b[i]))
        assert u == w, ('portal', i, u ^ w)


def test_changed_world(world, ph):
    """A start with another world takes the unchanged tiles from the last cache file: the result is the same as from zero."""
    with tempfile.TemporaryDirectory() as tmp:
        assert not Nav(world, ph, cache=tmp).reused
        w = json.loads(json.dumps(world))
        w['colliders'].append(dict(id='new', t='b', x=-20, z=20, hw=2, hd=0.2, rotY=0.3, y0=0, y1=1, tag='new'))
        w['colliders'][3]['x'] += 0.7
        a = Nav(w, cache=tmp)
        assert a.reused and not a.from_cache
        same_nav(a, Nav(w, cache=False))
        w['edge'] = [[-90, -40], [50, -40], [50, 40], [-90, 40]]          # the town grows to the west
        w['roads'] = [*(w.get('roads') or ()), dict(id='west', points=[[-85, 20], [-40, 20]], width=4, surface='asphalt', sidewalk=1)]
        w['buildings'] = w['buildings'][1:]
        b = Nav(w, cache=tmp)
        assert b.reused
        same_nav(b, Nav(w, cache=False))


def test_add_area(world, ph):
    """Houses are built and pulled down while the game runs."""
    world = json.loads(json.dumps(world))
    for c in world['colliders']:
        if c['tag'] == 'fence':
            c['tag'] = 'b:house_01'
    rest = without(world, ['house_01'])
    part = {'id': 'lot', 'buildings': [b for b in world['buildings'] if b['id'] == 'house_01'],
            'colliders': [c for c in world['colliders'] if c['tag'] == 'b:house_01']}
    nav = Nav(rest, cache=False, seed=1)
    full, empty = Nav(world, cache=False), Nav(rest, cache=False)
    bed = w3(full.ph, 'house_01', 2.0, 3.2, -2.6)
    for now in (True, False):
        job = nav.request((0, 0, 20), (0, 0, -20))
        assert nav.add_area(part, now) and not nav.add_area(part)
        assert nav.ph.locate(20, 0.2, 20)[0] == 'house_01', 'bodies meet the house at once'
        worst = n = 0
        while not nav.ready('lot') or not job.done:
            t = time.perf_counter()
            nav.tick(0.004)
            worst = max(worst, time.perf_counter() - t)
            n += 1
        same_nav(nav, full)
        assert job.path and nav.find((0, 0, 20), bed)
        test_routes(nav.ph, nav)
        assert nav.drop_area('lot') and not nav.drop_area('lot')
        same_nav(nav, empty)
        assert nav.find((0, 0, 20), bed) is None or nav.layer_of(*bed) == 0
        check(nav.ph, nav, (16, 0, 12), (16, 0, 30))
    print(f'  a house was added in {n} ticks, the longest {worst * 1000:.1f} ms')
    assert full.drop_area('house_01')                    # a house of the first world, not of an area
    same_nav(full, empty)
    # an empty lot, then the house
    part['buildings'][0]['initial'] = 'plot'
    assert nav.add_area(part) and nav.absent == {'house_01'}
    assert nav.set_building('house_01', True)
    del part['buildings'][0]['initial']
    same_nav(nav, Nav(world, cache=False))
    # the owner rebuilds: the same id with one inner door less and a wardrobe more
    changed = json.loads(json.dumps(world))
    b = next(b for b in changed['buildings'] if b['id'] == 'house_01')
    gone = next(d for d in b['doors'] if d.get('kind') not in ('entry', 'back'))
    b['doors'].remove(gone)
    b['colliders'].append({'id': 'house_01/new', 't': 'b', 'x': gone['x'], 'z': gone['z'], 'hw': 0.6, 'hd': 0.6, 'rotY': 0,
                           'y0': gone['y'], 'y1': gone['y'] + 2, 'tag': 'furniture'})
    nav, kept = Nav(world, cache=False), None
    for _ in range(3):                                   # again and again: nothing may pile up
        assert nav.drop_area('house_01')
        assert nav.add_area({'id': 'house_01', 'buildings': [b], 'colliders': part['colliders']})
        nav.settle()
        kept = kept or (len(nav.packs), len(nav.ways))
        assert (len(nav.packs), len(nav.ways)) == kept
    same_nav(nav, Nav(changed, cache=False))
    # a district on ground that was only reserved
    w = {**rest, 'edge': [[-50, -40], [90, -40], [90, 40], [-50, 40]]}
    index, parts = split(w, 32)
    late = [p for k, p in parts.items() if k.startswith(('1:', '2:'))]
    n = Nav(index, Physics(index), cache=False)
    for p in parts.values():
        n.add_area(p)
    same_nav(n, Nav(w, cache=False))
    for p in late:
        n.drop_area(p['id'])
    assert n.find((-40, 0, -30), (70, 0, 20)) is None
    for p in late[::-1]:
        n.add_area(p)
    same_nav(n, Nav(w, cache=False))
    check(n.ph, n, (-40, 0, -30), (70, 0, 20))


# ------------------------------------------------------------------ the real town
def all_interacts(world, ph):
    for it in world.get('interact') or ():
        yield it['id'], None, (it['x'], it.get('y') or 0.0, it['z'])
    for b in world['buildings']:
        for it in b.get('interact') or ():
            x, z, _ = ph.to_world(b['id'], it['x'], it['z'])
            yield it['id'], b['id'], (x, it.get('y') or 0.0, z)


def furnish(rng, b, number):
    """Somebody moves in: a few things less, a few boxes more."""
    e, f = place_of(b, number)
    head = f"{b['id']}/{number}/"
    plain = bare(b)
    own = [q['id'] for q in things(plain, 'furniture', f) if q['id'].startswith(head)]
    rooms = [r for r in things(plain, 'levels', f)['rooms'] if r['id'].startswith(head)]
    o = {'rooms': {rooms[0]['id'][len(head):]: {'wallColor': 7}}, 'gone': rng.sample(own, rng.randrange(len(own) + 1)), 'goneI': [],
         'furniture': [], 'colliders': [], 'lights': [], 'interact': []}
    y = b.get('y', 0) + 0.2 + 3 * f
    for k in range(rng.randrange(7)):
        x0, z0, x1, z1 = rng.choice(rng.choice(rooms)['rects'])
        i = f'{head}own_{k}'
        at = {'x': round(rng.uniform(x0 + .3, x1 - .3), 3), 'z': round(rng.uniform(z0 + .3, z1 - .3), 3), 'rotY': rng.choice((0, 0.5, math.pi / 2))}
        o['furniture'].append({'id': i, 'kind': 'chest', **at, 'y': y, 'level': f})
        o['colliders'].append({'id': i + '#c0', 't': 'b', **at, 'hw': rng.uniform(.1, .9), 'hd': rng.uniform(.1, .4), 'y0': y,
                               'y1': y + rng.choice((.1, .5, 2)), 'tag': 'chest', 'level': f})
        o['interact'].append({'id': i + '_use', 'ref': i, **at, 'y': y, 'level': f, 'b': b['id']})
    return o


def merged(b):
    """The full plain record of a block, its flats changed by the rules of the building bureau."""
    plain = bare(b)
    rec = {k: v for k, v in plain.items() if k != 'arch'}
    rec.update({k: list(plain[k]) for k in LISTS}, levels=plain['levels'])
    for n, o in (b.get('over') or {}).items():
        gone, gi = set(o['gone']), set(o['gone']) | set(o['goneI'])
        rec['furniture'] = [q for q in rec['furniture'] if q['id'] not in gone] + o['furniture']
        rec['colliders'] = [q for q in rec['colliders'] if q['id'].split('#')[0] not in gone] + o['colliders']
        rec['lights'] = [q for q in rec['lights'] if q.get('ref') not in gone] + o['lights']
        rec['interact'] = [q for q in rec['interact'] if q['id'] not in gi and q.get('ref') not in gi] + o['interact']
    return rec


def same_storey(nav, bid, f):
    """The patched grid of a storey against one that is worked out from nothing."""
    b = nav.ph.shells[bid].b
    la = nav.layers[nav.house_layers[bid][f]]
    lv = things(b, 'levels', f)
    steps = nav._level_steps(b, lv, f, nav._foreign(b, lv))
    while True:
        try:
            next(steps)
        except StopIteration as e:
            t = e.value[0]
            break
    assert bytes(la.cost) == bytes(t.cost), (bid, f, [(la.point(i), la.cost[i], t.cost[i]) for i in range(len(t.cost)) if la.cost[i] != t.cost[i]][:4])
    assert bytes(la.nb) == bytes(t.nb), (bid, f, [(la.point(i), la.nb[i], t.nb[i]) for i in range(len(t.nb)) if la.nb[i] != t.nb[i]][:4])
    assert dict(la.shift) == dict(t.shift) and la.door_at == t.door_at
    assert all(abs(u - v) < 1e-4 for u, v, c in zip(la.h, t.h, t.cost) if c)
    pairs = set(zip(la.comp, t.comp))
    assert len(pairs) == len({a for a, _ in pairs}) == len({c for _, c in pairs}) == len(t.sizes), 'areas'
    assert all(la.sizes[a] == t.sizes[c] for a, c in pairs if c)
    for k, side in la.ends:
        lk = nav.links[k]
        assert lk.comp[side] == la.comp[lk.cell[side]] > 0
    la.close()


def test_flats(rounds=40):
    """Flats furnished by their owners: whatever is patched equals what would be built from nothing."""
    if not os.path.exists(os.path.join(CITY, 'index.json')):
        print('  no city yet, skipped')
        return
    rng = random.Random(3)
    world = load(CITY)
    by = {}
    for b in world['buildings']:
        if b.get('arch') == 'block':
            by.setdefault(b['type'], []).append(b)
    some = [min((b for b in v if b['entrances'] > 1), key=lambda b: (b['floors'] * b['entrances'], b['id'])) for v in by.values()]
    for k, b in enumerate(some):             # side by side on the meadow
        b.update(x=-32.0 + 32 * k, z=20.0, y=0.0, rotY=0.1 * k)
    world = {**fixture_world(), 'buildings': some, 'colliders': [], 'supports': []}
    ph = Physics(world)
    nav = Nav(world, ph, cache=False, seed=1)
    shared = dict(nav.packs)
    flats = [(b, n) for b in some for e in range(b['entrances']) for f in range(b['floors']) for n, t in parts_of(b, f, e) if t[0] == 'F']
    took, paths = [], 0
    for k in range(rounds):
        b, n = rng.choice(flats) if k % 3 else rng.choice([q for q in flats if q[0].get('over')] or flats)
        over = b.setdefault('over', {})
        if str(n) in over and rng.random() < 0.3:
            del over[str(n)]
        else:
            over[str(n)] = furnish(rng, b, n)
        e, f = place_of(b, n)
        x, z, _ = ph.to_world(b['id'], 0, 4.5)
        if rng.random() < 0.5:
            ph.ground(x, z, 0.2 + 3 * f)      # the storey is in use
        doors = [ph.doors[d['id']] for d in things(b, 'doors', f)]
        doors[0].open = 0.5
        t = time.perf_counter()
        assert nav.refit(b['id'], n)
        u = time.perf_counter()
        if rng.random() < 0.5:
            while nav.fits:
                nav.tick()
        nav.layers[nav.house_layers[b['id']][f]].cost
        took.append((u - t, time.perf_counter() - u))
        assert doors[0] is ph.doors[doors[0].id] and doors[0].open == 0.5
        same_storey(nav, b['id'], f)
        rec = merged(b)
        for key in LISTS:
            a, c = ({json.dumps(q, sort_keys=True) for q in r[key]} for r in (b, rec))
            assert a == c and len(b[key]) == len(rec[key]), (key, len(a), len(c))
        # bodies feel the same as in a house with such a plan
        true = Physics({**world, 'buildings': [rec]})
        for _ in range(60):
            lx, lz = rng.uniform(-b['w'] / 2, b['w'] / 2), rng.uniform(-5.4, 5.4)
            x, z, _ = ph.to_world(b['id'], lx, lz)
            y = 0.2 + 3 * f
            assert ph.ground(x, z, y) == true.ground(x, z, y)
            assert ph.can_stand(x, z, y) == true.can_stand(x, z, y), (b['id'], n, lx, lz)
            for p in (ph, true):
                p.was = p.move(x, y, z, 0.15, 0.1)
            assert all(abs(p - q) < 1e-9 for p, q in zip(ph.was[:3], true.was[:3])), (b['id'], n, lx, lz)
        # from the street to the flat
        head = f"{b['id']}/{n}/"
        room = next(r for r in things(b, 'levels', f)['rooms'] if r['id'].startswith(head))
        x0, z0, x1, z1 = room['rects'][0]
        x, z, _ = ph.to_world(b['id'], (x0 + x1) / 2, (z0 + z1) / 2)
        goal = nav.nearest_free(x, 0.2 + 3 * f, z, 1.0)
        if goal:
            paths += nav.find((b['x'] + 2, 0, b['z'] + 11), goal) is not None
            nav.refit(b['id'], n)            # asked for right after a change: the same way, and never half a grid
            jobs = [nav.request((b['x'] + 2, 0, b['z'] + 11), goal) for _ in range(3)]
            while nav.busy:
                nav.tick(0.0005)
            assert all(j.path == nav.find((b['x'] + 2, 0, b['z'] + 11), goal) for j in jobs)
    assert paths > rounds * 0.7, paths
    for b in some:                           # everybody moves out again
        for n in list(b['over']):
            del b['over'][n]
            assert nav.refit(b['id'], n)
        for f, li in enumerate(nav.house_layers[b['id']]):
            nav.layers[li].cost
            assert nav.layers[li].pack is nav.packs[nav.kept_keys[b['id']][f]][1]
            same_storey(nav, b['id'], f)
    assert nav.packs == shared and not nav.refit(some[0]['id'], 99999) and not nav.refit('nobody', 1)
    # the overlays are there from the start
    b, n = flats[0]
    b['over'] = {str(n): furnish(rng, b, n)}
    nav = Nav(world, cache=False, seed=1)
    same_storey(nav, b['id'], place_of(b, n)[1])
    assert nav.packs == shared
    a, c = (sorted(v) for v in zip(*took))
    print(f'  refit: median {a[len(a) // 2] * 1000:.2f} ms, max {a[-1] * 1000:.1f}; the grid {c[len(c) // 2] * 1000:.0f} ms, max {c[-1] * 1000:.0f}; {paths} walks')


def real_world(full):
    if not os.path.exists(WORLD):
        print('shared/world.json is absent, skipped')
        return
    with open(WORLD, encoding='utf8') as f:
        world = json.load(f)
    ph = Physics(world)
    nav = Nav(world, ph, cache=False, seed=1)
    print(f'  nav built in {nav.build_time:.2f} s, {len(nav.layers)} layers, {len(nav.links)} links, '
          f'{len(nav.edges)} portals; world problems: {len(nav.defects)}')
    for d in nav.defects[:40]:
        print('   !', d)
    test_hierarchy(ph, nav, 25)
    took = []
    ids = [b['id'] for b in world['buildings'] if b['id'].startswith('house_')]
    for bid in ids if full else ids[::6] + ids[-1:]:
        was = bid not in nav.absent
        for present in (not was, was):
            t = time.perf_counter()
            nav.set_building(bid, present)
            took.append(time.perf_counter() - t)
        if bid == ids[-1]:
            nav.set_building(bid, True)
            nav.set_building(ids[0], False)
            test_hierarchy(ph, nav, 15)
            same_grid(nav, Nav(without(world, nav.absent), cache=False), False)
            nav.set_building(ids[0], True)
            nav.set_building(bid, was)
    took.sort()
    print(f'  set_building: median {took[len(took) // 2] * 1000:.1f} ms, max {took[-1] * 1000:.1f} ms')
    if full:
        with tempfile.TemporaryDirectory() as tmp:
            Nav(world, cache=tmp)
            rng = random.Random(3)
            for k in range(3):                       # a start after the map was edited: only the edited places are rebuilt
                w = json.loads(json.dumps(world))
                for c in rng.sample(w['colliders'], 5):
                    c['x'] += rng.uniform(-1, 1)
                b = rng.choice(w['buildings'][:40])
                b['colliders'] = [c for c in b['colliders'] if c['tag'] not in ('chair', 'sofa', 'fence')]
                n = Nav(w, cache=tmp)
                assert n.reused
                same_nav(n, Nav(w, cache=False))
                print(f'  changed map: built in {n.build_time:.1f} s, {n.reused} of {len(n.tiles)} tiles taken')
    s = world['spawn']
    spawn = (s['x'], s['y'], s['z'])
    items = list(all_interacts(world, ph))
    rng = random.Random(2)
    if not full:
        items = rng.sample(items, min(250, len(items)))
    lost, stuck, times = [], [], []
    items = [q for q in items if q[1] not in nav.absent]
    here = spawn
    for iid, bid, p in items:
        t = time.perf_counter()
        path = nav.find(here, p)
        times.append(time.perf_counter() - t)
        if not path:
            lost.append((iid, nav.last.reason))
            continue
        ok, pos, why = follow(ph, here, path)
        if not ok:
            stuck.append((iid, why))
            here = spawn
        else:
            if math.hypot(pos[0] - p[0], pos[2] - p[2]) > 0.3:
                lost.append((iid, f'ends {math.hypot(pos[0] - p[0], pos[2] - p[2]):.2f} m away'))
            here = pos
    times.sort()
    print(f'  {len(items)} trips: median {times[len(times) // 2] * 1000:.1f} ms, max {times[-1] * 1000:.1f} ms; '
          f'unreachable {len(lost)}, stuck {len(stuck)}')
    for x in lost[:30]:
        print('   lost', x)
    for x in stuck[:30]:
        print('   stuck', x)
    nav.cache.clear()
    worst = []
    for _ in range(60):
        a = nav.random_point(spawn, 120)
        b = rng.choice(items)[2]
        nav.request(a, b)
    ticks = 0
    while nav.jobs:
        t = time.perf_counter()
        nav.tick(0.004)
        worst.append(time.perf_counter() - t)
        ticks += 1
    worst.sort()
    print(f'  60 jobs in {ticks} ticks, tick p99 {worst[int(len(worst) * .99)] * 1000:.1f} ms, max {worst[-1] * 1000:.1f} ms')
    assert len(stuck) <= len(items) * 0.01, 'walkers get stuck on their own paths'


def main():
    world = fixture_world()
    ph = Physics(world)
    nav = Nav(world, ph, cache=False, seed=1)
    for name, fn in list(globals().items()):
        if name.startswith('test_') and name not in ('test_cache', 'test_changed_world', 'test_add_area', 'test_flats'):
            fn(ph, nav)
            print('ok', name)
    for fn in (test_cache, test_changed_world, test_add_area):
        fn(world, ph)
        print('ok', fn.__name__)
    test_flats()
    print('ok test_flats')
    real_world('--full' in sys.argv)
    print('ALL OK')


if __name__ == '__main__':
    main()
