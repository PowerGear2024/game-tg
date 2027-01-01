"""Run: python tests/test_physics.py   (uses node for the JS parity part when it is installed)"""
import json
import math
import os
import random
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'backend'))
from world.arch import things  # noqa: E402
from world.areas import load as load_areas, split  # noqa: E402
from world.physics import (Physics, Jump, BODY_R, STEP_UP, MAX_DROP, LIFT, HEAD, JUMP_COYOTE, JUMP_REST,  # noqa: E402
                           TOOK_OFF, LANDED, _dist, _segment_hits)

WORLD = os.environ.get('WORLD_JSON') or os.path.join(ROOT, 'shared', 'world.json')


# ------------------------------------------------------------------ fixture
def box(cid, x, z, hw, hd, y0, y1, rot=0.0, tag='', surf='wood'):
    return dict(id=cid, t='b', x=x, z=z, hw=hw, hd=hd, rotY=rot, y0=y0, y1=y1, tag=tag, surf=surf, mass=0)


def flat(sid, x0, z0, x1, z1, y, tag='floor'):
    return dict(id=sid, x=(x0 + x1) / 2, z=(z0 + z1) / 2, hw=(x1 - x0) / 2, hd=(z1 - z0) / 2, rotY=0.0,
                kind='flat', y=y, tag=tag)


def fixture_house(hid, X, Z, rot, access='private'):
    walls = {0: [], 1: []}
    cols = []
    doors = []

    def wall(level, ax, az, bx, bz, ext, openings=()):
        y0 = 0.2 + 3 * level
        th = 0.22 if ext else 0.12
        ln = math.hypot(bx - ax, bz - az)
        ux, uz = (bx - ax) / ln, (bz - az) / ln
        rotY = math.atan2(-uz, ux)
        wid = f'{hid}/w{level}_{len(walls[level])}'
        ops = []
        t0 = 0.0
        for kind, t, w, door in sorted(openings, key=lambda o: o[1]):
            ops.append(dict(id=f'{wid}_o{len(ops)}', kind=kind, t=t, w=w, h=2.1, sill=0, door=door))
            if kind == 'window':
                continue
            cols.append(box(f'{wid}_{len(ops)}', ax + ux * (t0 + t - w / 2) / 2, az + uz * (t0 + t - w / 2) / 2,
                            (t - w / 2 - t0) / 2, th / 2, y0, y0 + 2.8, rotY, 'wall', 'stone'))
            t0 = t + w / 2
        cols.append(box(f'{wid}_z', ax + ux * (t0 + ln) / 2, az + uz * (t0 + ln) / 2, (ln - t0) / 2, th / 2,
                        y0, y0 + 2.8, rotY, 'wall', 'stone'))
        walls[level].append(dict(id=wid, ax=ax, az=az, bx=bx, bz=bz, ext=ext, th=th, openings=ops))

    def door(name, kind, level, x, z, rotY, w=0.95, hinge=-1, swing=-1):
        doors.append(dict(id=f'{hid}/{name}', kind=kind, level=level, x=x, y=0.2 + 3 * level, z=z, rotY=rotY,
                          w=w, h=2.1, hinge=hinge, swing=swing, style='panel', color='#864'))
        return f'{hid}/{name}'

    W, D = 4.39, 3.89
    e = door('door_entry', 'entry', 0, -2.0, D, 0.0)
    b = door('door_back', 'back', 0, 3.0, -D, math.pi)
    r0 = door('door_living', 'room', 0, 0.0, 1.5, math.pi / 2, 0.9)
    r1 = door('door_bed', 'room', 1, 0.5, 0.0, math.pi / 2, 0.9)
    bl = door('door_balcony', 'balcony', 1, -2.0, D, 0.0)
    wall(0, -W, D, W, D, True, [('door', W - 2.0, 0.95, e), ('window', W + 2, 1.2, None)])
    wall(0, -W, -D, W, -D, True, [('door', W + 3.0, 0.95, b)])
    wall(0, -W, -D, -W, D, True)
    wall(0, W, -D, W, D, True)
    wall(0, 0, -D, 0, D, False, [('door', D + 1.5, 0.9, r0)])
    wall(1, -W, D, W, D, True, [('door', W - 2.0, 0.95, bl)])
    wall(1, -W, -D, W, -D, True)
    wall(1, -W, -D, -W, D, True)
    wall(1, W, -D, W, D, True)
    wall(1, 0.5, -D, 0.5, D, False, [('door', D, 0.9, r1)])

    sup = [flat(f'{hid}/f0', -4.5, -4, 4.5, 4, 0.2),
           flat(f'{hid}/porch', -3.2, 4, -0.8, 5.2, 0.2, 'porch'),
           flat(f'{hid}/backstep', 2.2, -4.8, 3.8, -4, 0.2, 'porch'),
           flat(f'{hid}/f1a', -4.5, -0.3, 4.5, 4, 3.2),
           flat(f'{hid}/f1b', -0.8, -4, 4.5, -0.3, 3.2),
           flat(f'{hid}/f1c', -3.2, -2.7, -0.8, -0.3, 3.2),
           flat(f'{hid}/balcony', -3.4, 4, -0.6, 5.3, 3.2, 'balcony'),
           # flight A goes to -z (y grows towards local +z, so it is turned by pi), flight B to +x
           dict(id=f'{hid}/st_a', x=-3.72, z=-1.5, hw=0.52, hd=1.2, rotY=math.pi, kind='ramp', y=0.2, y1=1.7, tag='stairs'),
           flat(f'{hid}/st_l', -4.24, -3.74, -3.2, -2.7, 1.7, 'stairs'),
           dict(id=f'{hid}/st_b', x=-2.0, z=-3.22, hw=0.52, hd=1.2, rotY=math.pi / 2, kind='ramp', y=1.7, y1=3.2, tag='stairs')]
    stairs = [dict(id=f'{hid}/stairs', **{'from': 0}, to=1, w=1.04, steps=16, rails=[], parts=[
        dict(kind='flight', x=-3.72, z=-1.5, hw=0.52, hd=1.2, rotY=math.pi, y=0.2, y1=1.7),
        dict(kind='landing', x=-3.72, z=-3.22, hw=0.52, hd=0.52, rotY=0, y=1.7, y1=1.7),
        dict(kind='flight', x=-2.0, z=-3.22, hw=0.52, hd=1.2, rotY=math.pi / 2, y=1.7, y1=3.2)])]
    cols += [box(f'{hid}/rail_a', -3.17, -1.5, 0.03, 1.2, 0.2, 4.2, tag='rail'),
             box(f'{hid}/rail_b', -2.0, -2.67, 1.2, 0.03, 0.2, 4.2, tag='rail'),
             box(f'{hid}/rail_top', -3.72, -0.27, 0.55, 0.03, 3.2, 4.2, tag='rail'),
             box(f'{hid}/under_b', -1.9, -3.25, 1.05, 0.5, 0.2, 1.6, tag='stairs'),
             box(f'{hid}/bal_f', -2.0, 5.27, 1.4, 0.03, 3.2, 4.2, tag='rail'),
             box(f'{hid}/bal_l', -3.37, 4.65, 0.03, 0.65, 3.2, 4.2, tag='rail'),
             box(f'{hid}/bal_r', -0.63, 4.65, 0.03, 0.65, 3.2, 4.2, tag='rail'),
             box(f'{hid}/sofa', 2.5, 3.3, 1.0, 0.45, 0.2, 1.05, math.pi, 'sofa', 'fabric'),
             box(f'{hid}/table', 2.5, 1.2, 0.8, 0.45, 0.2, 0.96, 0, 'dining_table'),
             box(f'{hid}/fridge', 4.0, -3.2, 0.3, 0.34, 0.2, 2.05, -math.pi / 2, 'fridge', 'metal'),
             box(f'{hid}/bed', 3.2, -2.6, 0.8, 1.02, 3.2, 3.8, 0, 'bed_double', 'fabric')]
    interact = [dict(id=f'{hid}/sofa_1', kind='sit', label='Сесть', level=0, x=2.5, y=0.2, z=2.45, rotY=0, ref='',
                     slots=[dict(x=2.0, y=0.2, z=3.35, rotY=math.pi, pose='sit'),
                            dict(x=3.0, y=0.2, z=3.35, rotY=math.pi, pose='sit')], tags=[]),
                dict(id=f'{hid}/bed_main', kind='bed', label='Лечь', level=1, x=2.0, y=3.2, z=-2.6, rotY=1.57, ref='',
                     slots=[dict(x=3.2, y=3.2, z=-2.6, rotY=0, pose='lie')], tags=['own'])]
    levels = [dict(level=0, y=0.2, h=2.8, outline=[[-4.5, -4], [4.5, -4], [4.5, 4], [-4.5, 4]], walls=walls[0], holes=[],
                   rooms=[dict(id=f'{hid}/hall', type='hall', rects=[[-4.28, -3.78, -0.06, 3.78]]),
                          dict(id=f'{hid}/living', type='living', rects=[[0.06, -3.78, 4.28, 3.78]])]),
              dict(level=1, y=3.2, h=2.8, outline=[[-4.5, -4], [4.5, -4], [4.5, 4], [-4.5, 4]], walls=walls[1],
                   holes=[[-4.28, -3.78, -3.2, -0.3], [-3.2, -3.78, -0.8, -2.7]],
                   rooms=[dict(id=f'{hid}/corridor', type='corridor', rects=[[-4.28, -3.78, 0.44, 3.78]]),
                          dict(id=f'{hid}/bedroom_main', type='bedroom_main', rects=[[0.56, -3.78, 4.28, 3.78]])])]
    return dict(id=hid, kind='house', access=access, owners=[], x=X, z=Z, rotY=rot, w=9.0, d=8.0, levels=levels,
                doors=doors, stairs=stairs, supports=sup, colliders=cols, interact=interact, features=[], furniture=[])


def fixture_world():
    """100 x 80 m island: river along z = 0 with one bridge, two houses, a fenced yard with a gate, a flower bed."""
    cols = [box('br_l', 0 - 1.45, 0, 0.05, 4.5, -1, 1.3, tag='rail'),
            box('br_r', 1.45, 0, 0.05, 4.5, -1, 1.3, tag='rail'),
            dict(id='tree', t='c', x=6, z=12, r=0.35, y0=0, y1=4, tag='tree', surf='wood', mass=0),
            box('bench', -8, 12, 0.85, 0.32, 0, 0.9, 0.4, 'bench')]
    fences = []

    def fence(ax, az, bx, bz):
        i = len(fences)
        fences.append(dict(id=f'fence_{i}', kind='picket', ax=ax, az=az, bx=bx, bz=bz, h=1.0))
        cols.append(box(f'fence_{i}', (ax + bx) / 2, (az + bz) / 2, math.hypot(bx - ax, bz - az) / 2, 0.05, 0, 1.0,
                        math.atan2(-(bz - az), bx - ax), 'fence'))
    # yard of house_01 with a gate at x = 20..22 on the south side
    fence(8, 10, 8, 32)
    fence(32, 10, 32, 32)
    fence(8, 10, 32, 10)
    fence(8, 32, 20, 32)
    fence(22, 32, 32, 32)
    rng = random.Random(5)
    for i in range(60):
        cols.append(dict(id=f't{i}', t='c', x=rng.uniform(-45, -20), z=rng.uniform(6, 35), r=rng.uniform(0.2, 0.5),
                         y0=0, y1=4, tag='tree', surf='wood', mass=0))
    river = [[-60, -3], [60, -3], [60, 3], [-60, 3]]
    return dict(
        version=3, seed=1, edge=[[-50, -36], [-40, -40], [50, -40], [50, 40], [-50, 40]],
        hills=[dict(x=-30, z=-25, r=10, h=2.5)],
        zones=[], plazas=[dict(id='pl', surface='cobble', shape='circle', x=-5, z=20, r=6)],
        roads=[dict(id='r1', kind='street', surface='cobble', width=3, points=[[0, -38], [0, 38]], closed=False, name=''),
               dict(id='r2', kind='road', surface='asphalt', width=6, sidewalk=1.5, points=[[-48, -14], [48, -14]],
                    closed=False, name='')],
        water=dict(level=-0.45, bodies=[dict(id='river', kind='river', poly=river, flow=[1, 0])], falls=[]),
        bridges=[dict(id='bridge', x=0, z=0, rotY=0, width=3, length=9, rise=0.7, material='wood')],
        piers=[], fences=fences, gates=[dict(id='gate', x=21, z=32, rotY=0, width=2, houseId='house_01')],
        trees=[], bushes=[], beds=[], rocks=[], props=[],
        supports=[dict(id='deck', x=0, z=0, hw=1.5, hd=4.5, rotY=0, kind='arch', y=0.05, rise=0.7, tag='bridge')],
        colliders=cols,
        forbid=[dict(id='water', kind='water', shape='poly', poly=river),
                dict(id='bed', kind='bed', shape='circle', x=-5, z=12, r=1.2),
                dict(id='bed2', kind='bed', shape='rect', x=5, z=25, w=3, d=1.2, rotY=0.5)],
        interact=[], pois=[], spawn=dict(x=0, y=0, z=20, rotY=0),
        buildings=[fixture_house('house_01', 20, 20, 0.0), fixture_house('house_02', -15, -25, 0.7)])


# ------------------------------------------------------------------ helpers
def walk(ph, p, target, steps=400, speed=0.19, on=None):
    """Naive walker: straight to the target with sliding."""
    x, y, z = p
    for _ in range(steps):
        dx, dz = target[0] - x, target[1] - z
        d = math.hypot(dx, dz)
        if d < 0.05:
            break
        k = min(1, speed / d)
        x, ny, z, _h = ph.move(x, y, z, dx * k, dz * k)
        assert abs(ny - y) <= STEP_UP + 1e-6, ('y jump', y, ny, x, z)
        y = ny
        if on:
            on(x, y, z)
    return x, y, z


def h_local(ph, x, z, bid='house_01'):
    _, X, Z, C, S, _, _ = ph.buildings[ph.b_index[bid]]
    dx, dz = x - X, z - Z
    return dx * C - dz * S, dx * S + dz * C


def open_all(ph, v=1.0):
    for d in ph.doors:
        ph.set_door(d, v)


# ------------------------------------------------------------------ tests
def test_bridge(ph):
    for side in (-1, 1):
        x, y, z = 0.0, 0.0, -8.0
        seen = False
        for i in range(1000):
            dz = 0.12 if (i // 200) % 2 == 0 else -0.12
            x, y, z, _ = ph.move(x, y, z, side * 0.15, dz) if -4.4 < z < 4.4 else ph.move(x, y, z, 0, dz)
            if -4.3 < z < 4.3:
                seen = True
                assert abs(x) <= 1.4 - BODY_R + 1e-3, (x, y, z)
                assert abs(y - (0.05 + 0.7 * (1 - (z / 4.5) ** 2))) < 1e-6
        assert seen


def test_no_water_beds_edge(ph):
    rng = random.Random(1)
    for k in range(40):
        x, z = rng.uniform(-45, 45), rng.uniform(4, 38)
        if not ph.can_stand(x, z, 0):
            continue
        y, a = 0.0, rng.uniform(0, 6.28)
        for i in range(400):
            if i % 60 == 0:
                a = rng.uniform(0, 6.28)
            x, y, z, _ = ph.move(x, y, z, math.sin(a) * 0.5, math.cos(a) * 0.5)
            assert -50 <= x <= 50 and -40 <= z <= 40
            if abs(z) < 3 and not (abs(x) < 1.51 and abs(z) < 4.51):
                raise AssertionError(('in water', x, y, z))
            assert math.hypot(x + 5, z - 12) >= 1.2 - 1e-9, 'in the flower bed'


def test_furniture(ph):
    open_all(ph)
    bx, bz, _ = ph.to_world('house_01', 1.0, 1.2)
    x, y, z = walk(ph, (bx, 0.2, bz), ph.to_world('house_01', 4.0, 1.2)[:2], 80)
    assert h_local(ph, x, z)[0] < 1.7 - BODY_R + 1e-3, 'walked through the table'
    tx, tz, _ = ph.to_world('house_01', 4.0, 1.9)
    x, y, z = walk(ph, (x, y, z), (x, tz))
    x, y, z = walk(ph, (x, y, z), (tx, tz))
    assert math.hypot(x - tx, z - tz) < 0.1, 'cannot go around the table'
    open_all(ph, 0)


def test_doors(ph):
    d = ph.doors['house_01/door_entry']
    x, z, _ = ph.to_world('house_01', -2.0, 4.8)
    a = walk(ph, (x, 0.2, z), (d.x, d.z - 1.5), 60)
    assert h_local(ph, a[0], a[2])[1] > 3.89 + BODY_R - 0.01, 'passed a closed door'
    ph.set_door(d.id, 1.0)
    a = walk(ph, (x, 0.2, z), (d.x, d.z - 1.5), 60)
    assert h_local(ph, a[0], a[2])[1] < 2.6, 'open door blocks'
    assert ph.locate(*a) == ('house_01', 0, 'house_01/hall')
    # the leaf itself is solid: it hangs at local x < -2.4 inside of the house
    lx, lz, _ = ph.to_world('house_01', -2.0, 3.3)
    b = walk(ph, (lx, 0.2, lz), ph.to_world('house_01', -4.0, 3.3)[:2], 60)
    assert h_local(ph, b[0], b[2])[0] > -2.7, 'walked through the leaf'
    ph.set_door(d.id, 0.0)
    assert d.id in ph.doors_near(d.x, 0.2, d.z, 0.5)
    assert ph.doors_near(d.x, 3.2, d.z, 0.5) == ['house_01/door_balcony']


def test_stairs_and_drops(ph):
    for hid in ('house_01', 'house_02'):
        way = [(-3.72, 0.4), (-3.72, -3.2), (-0.3, -3.2)]
        w = [ph.to_world(hid, *p)[:2] for p in way]
        p = (w[0][0], 0.2, w[0][1])
        top = 0.0
        for t in w[1:]:
            p = walk(ph, p, t)
        assert abs(p[1] - 3.2) < 1e-6, ('did not climb', p)
        assert ph.locate(*p)[1] == 1
        # push into the stairwell rails and to the balcony edge from every side
        rng = random.Random(3)
        x, y, z = p
        ph.set_door(hid + '/door_balcony', 1)
        a = 0
        for i in range(3000):
            if i % 25 == 0:
                a = rng.uniform(0, 6.28)
            x, ny, z, _ = ph.move(x, y, z, math.sin(a) * 0.3, math.cos(a) * 0.3)
            assert abs(ny - y) <= STEP_UP + 1e-6
            y = ny
            lx, lz = h_local(ph, x, z, hid)
            if y < 3.19:   # only on the flights
                assert lx < -0.79 and lz < -0.2, ('dropped', lx, y, lz)
                x, y, z = p
        ph.set_door(hid + '/door_balcony', 0)
        for t in reversed(w[:-1]):
            p = walk(ph, p, t)
        assert abs(p[1] - 0.2) < 1e-6, ('did not go down', p)


def test_rescue(ph):
    """A body put into the sofa (seat slot) or the bench can always walk out, whatever direction it prefers."""
    for lx in (2.0, 3.0):
        sx, sz, _ = ph.to_world('house_01', lx, 3.35)
        x, y, z = walk(ph, (sx, 0.2, sz), ph.to_world('house_01', lx, 2.45)[:2], 60)
        assert abs(h_local(ph, x, z)[1] - 2.45) < 0.1
        for k in range(16):
            x, y, z = sx, 0.2, sz
            for i in range(60):
                a = k * math.pi / 8 + (i // 20) * 2.0
                x, y, z, _ = ph.move(x, y, z, math.sin(a) * 0.19, math.cos(a) * 0.19)
            x, y, z = walk(ph, (x, y, z), ph.to_world('house_01', 2.5, 2.2)[:2], 80)
            assert ph.can_stand(x, z, y), ('still inside', k, h_local(ph, x, z))
    x, y, z = -8, 0, 12
    for _ in range(12):
        x, y, z, _ = ph.move(x, y, z, 0.05, 0.19)
    assert ph.can_stand(x, z, y)
    # a body overlapped by another one is not locked, but cannot go deeper
    x, y, z, _ = ph.move(20, 0, 34, 0, 0.19, bodies=[(20, 0, 33.9, 0.25)])
    assert z > 34.18
    x, y, z, _ = ph.move(20, 0, 34.4, 0, -0.5, bodies=[(20, 0, 33.9, 0.25)])
    assert abs(z - 34.4) < 0.01


def test_misc(ph):
    assert ph.ground(20, 20, 0.0) == 0.2 and ph.ground(20, 20, 3.2) == 3.2
    assert ph.ground(0, 200, 0) is None and ph.ground(30, 0, 0) is None
    assert ph.ground(-30, -25, 2.4) == 2.5 and ph.ground(-30, -25, 0) is None
    assert not ph.line_clear(20, 1, 12, 20, 1, 30)
    assert ph.line_clear(0, 1, 10, 0, 1, 30)
    assert not ph.line_clear(5, 0.5, 12, 7, 0.5, 12) and ph.line_clear(5, 5, 12, 7, 5, 12)


def test_building_absent(ph):
    """A cleared lot is plain terrain, a rebuilt house is the same house."""
    world = fixture_world()
    world['colliders'].append(box('own_lamp', 25.5, 25.5, 0.1, 0.1, 0, 3, tag='b:house_01'))
    a, b = Physics(world), Physics(world)
    old = {k: list(v) for k, v in b.cells.items() if v}
    assert not a.can_stand(25.5, 25.5, 0)
    assert a.set_building('house_01', False) and not a.set_building('house_01', False)
    assert not a.set_building('nobody', False)
    assert a.ground(20, 20, 0) == 0.0 and a.ground(20, 20, 3.2) == 0.0
    assert a.locate(20, 0, 20) == (None, 0, None)
    assert a.can_stand(25.5, 25.5, 0) and not [d for d in a.doors if d.startswith('house_01/')]
    x, y, z = walk(a, (20, 0, 31), (20, 11))
    assert abs(z - 11) < 0.1 and y == 0.0, 'something is left on the lot'
    # a body upstairs when the house disappears comes down instead of hanging in the air
    x, y, z, _ = a.move(20, 3.2, 20, 0.1, 0)
    assert y == 0.0 and x > 20.05
    assert a.locate(*b.to_world('house_02', 2, 2)[:1], 0.2, b.to_world('house_02', 2, 2)[1])[0] == 'house_02'
    a.set_building('house_01', True)
    assert {k: len(v) for k, v in a.cells.items() if v} == {k: len(v) for k, v in old.items()}
    assert a.doors.keys() == b.doors.keys() and len(a.colliders) == len(b.colliders)
    test_doors(a)
    test_stairs_and_drops(a)
    world['buildings'][0]['initial'] = 'plot'
    assert Physics(world).absent == {'house_01'}


# ------------------------------------------------------------------ parity with JS
JS = """
import { readFileSync } from 'node:fs';
const [phys, worldFile, jobFile] = process.argv.slice(2);
const { Physics, Jump } = await import(phys);
const world = JSON.parse(readFileSync(worldFile, 'utf8'));
let t = performance.now();
let p = new Physics(world);
const build = performance.now() - t;
const [jobs, index, parts] = JSON.parse(readFileSync(jobFile, 'utf8'));
let area = 0;
if (parts) {                                        // the same questions to a world of areas, loaded in another order
  const whole = p;
  p = new Physics(index);
  for (const q of parts) p.addArea(q);
  for (let i = 0; i < parts.length; i += 3) p.dropArea(parts[i].id);
  for (let i = 0; i < parts.length; i += 3) {
    const t0 = performance.now();
    p.addArea(parts[i]);
    area = Math.max(area, performance.now() - t0);
  }
  for (const k of ['land', 'cells', 'supCells', 'bCells', 'doors']) if (p[k].size !== whole[k].size) throw new Error(`${k} differ`);
  const b = world.buildings[0];
  if (!whole.dropArea(b.id) || whole.dropArea(b.id) || whole.locate(b.x, 0.2, b.z)[0] || whole._parts.has(b.id)) throw new Error('drop');
}
const out = [], j = new Jump();
let n = 0;
t = performance.now();
for (const [x, y, z, dx, dz, r, bodies, door, v, b, present] of jobs) {
  if (b) p.setBuilding(b, present);
  if (door) p.setDoor(door, v);
  const row = [p.move(x, y, z, dx, dz, r, bodies), p.ground(x, z, y), p.canStand(x, z, y), p.locate(x, y, z),
    p.lineClear(x, y + 1, z, x + dx * 9, y + 1.2, z + dz * 9, 0.1), p.doorsNear(x, y, z, 2)];
  if (n % 20 === 0) j.reset();
  if (n++ % 3 === 0) j.ask();
  const k = p.step(j, x, y, z, dx * 20, dz * 20, 0.05, r, bodies);
  row.push([...k, j.h, j.v, j.vx, j.vz, j.want, j.rest, j.coyote], p.headroom(x, y, z, r), p.spread(x, y, z, 0.05, r, bodies));
  out.push(row);
}
process.stdout.write(JSON.stringify({ build, area, ms: performance.now() - t, out }));
"""


def jump_run(ph, x, y, z, ux, uz, target=None, speed=4.2, frames=36, dt=1 / 30, bodies=()):
    """Runs and jumps without a pause; the body must stand on something and outside everything on every frame."""
    j = Jump()
    top = 0.0
    free = ph.can_stand(x, z, y)
    for i in range(frames):
        j.ask()
        px, py, pz = x, y, z
        x, y, z, _, _ = ph.step(j, x, y, z, ux * speed, uz * speed, dt, bodies=bodies)
        top = max(top, j.h)
        g = ph.ground(x, z, y)
        assert g is not None and abs(g - y) < 1e-6, ('no ground', x, y, z, g)
        assert py - y < MAX_DROP * 2 + 1e-6 and y - py < STEP_UP * 2 + 1e-6, ('fell or climbed', px, py, pz, y)
        assert not free or ph.can_stand(x, z, y, BODY_R - 0.003), ('inside', x, y, z)
        assert j.h <= ph.headroom(x, y, z) + 1e-9, ('head in the ceiling', x, y, z, j.h)
        if target is not None:
            assert not _segment_hits(target, px, py + LIFT + 0.01, pz, x - px, y - py, z - pz, 0.0), ('crossed', x, y, z)
    return x, y, z, top


def barrier_runs(ph, q, dirs=12):
    """Runs at a rail or a fence from both sides, at several places and from many angles -> number of runs."""
    n = 0
    half = max(q[2], 0.0)
    if q[3] > half:
        half, wx, wz = q[3], q[5], q[4]
    else:
        wx, wz = q[4], -q[5]
    spots = (0.0,) if half < 0.6 else (-half + 0.3, 0.0, half - 0.3)
    for t in spots:
        cx, cz = q[0] + wx * t, q[1] + wz * t
        for i in range(dirs):
            a = 2 * math.pi * (i + 0.37) / dirs
            ux, uz = math.sin(a), math.cos(a)
            for y in {q[6] + 0.02, max(q[6], q[7] - 1.05)}:
                for back in (0.35, 0.6, 1.0):
                    x, z = cx - ux * back, cz - uz * back
                    g = ph.ground(x, z, y)
                    if g is None or not q[6] - 0.3 < g < q[7] - LIFT or not ph.can_stand(x, z, g):
                        continue
                    jump_run(ph, x, g, z, ux, uz, q)
                    n += 1
                    break
    return n


def barriers(world, ph):
    """World boxes of all fences and rails: yards, bridges, piers, balconies, stairs."""
    out = []
    for c in world['colliders']:
        if c.get('tag') in ('fence', 'site_fence', 'rail', 'post'):
            out.append((c['x'], c['z'], c['t'] == 'b' and c['hw'], c))
    for b in world['buildings']:
        for c in b['colliders']:
            if c.get('tag') in ('rail', 'post', 'fence') and b['id'] not in ph.absent:
                x, z, _ = ph.to_world(b['id'], c['x'], c['z'])
                out.append((x, z, 0, c))
    near = {}
    for q in ph.colliders:
        near.setdefault((round(q[0], 2), round(q[1], 2)), []).append(q)
    boxes = []
    for x, z, _, c in out:
        for q in near.get((round(x, 2), round(z, 2)), ()):
            if q[6] == c['y0'] and q[7] == c['y1']:
                boxes.append(q)
                break
    return boxes


def shore_runs(world, ph, rng, n):
    """Runs into water, flower beds and over the edge of the island."""
    polys = [world['edge']] + [f['poly'] for f in world.get('forbid') or () if f['shape'] == 'poly']
    done = 0
    for _ in range(n):
        poly = rng.choice(polys)
        i = rng.randrange(len(poly))
        (x0, z0), (x1, z1) = poly[i][:2], poly[i - 1][:2]
        t = rng.random()
        x, z = x0 + (x1 - x0) * t, z0 + (z1 - z0) * t
        for _ in range(12):
            a = rng.uniform(0, 6.283)
            sx, sz = x - math.sin(a) * 0.7, z - math.cos(a) * 0.7
            g = ph.ground(sx, sz, 1.0)
            if g is not None and ph.can_stand(sx, sz, g):
                jump_run(ph, sx, g, sz, math.sin(a), math.cos(a))
                done += 1
    return done


def test_jump(ph):
    dt = 1 / 60
    for dt in (1 / 120, 1 / 60, 1 / 20, 0.1):         # the same height and length at any frame rate
        j = Jump()
        x, y, z = -30.0, 0.0, 12.0
        j.ask()
        top = flight = 0.0
        ev = 0
        while not ev & LANDED:
            x, y, z, _, ev = ph.step(j, x, y, z, 0.0, 3.0, dt)
            top = max(top, j.h)
            flight += dt
            assert flight < 1, 'never lands'
        assert abs(top - 0.451) < 0.03 + dt * 0.25 and abs(flight - 0.573) <= dt + 1e-9, (dt, top, flight)
        assert abs(z - 12 - 3 * flight) < 1e-6 and y == 0 and 2.9 < j.impact < 4.3
    # rest after landing, buffer: a press shortly before the end of the rest counts, an early one is forgotten
    dt = 0.01
    j.ask()
    assert not ph.step(j, x, y, z, 0, 0, dt)[4]
    for _ in range(int(JUMP_REST / dt)):
        assert not ph.step(j, x, y, z, 0, 0, dt)[4]
    assert not ph.step(j, x, y, z, 0, 0, dt)[4]
    j.ask()
    assert not ph.step(j, x, y, z, 0, 0, dt, can=False)[4] and ph.step(j, x, y, z, 0, 0, dt)[4] == TOOK_OFF
    for _ in range(20):                              # no second jump in the air
        j.ask()
        assert ph.step(j, x, y, z, 0, 0, dt)[4] == 0
    # little control in the air: standing jump gains at most 3.5 m/s2, a running one cannot turn back
    j = Jump()
    j.ask()
    x, y, z, _, _ = ph.step(j, x, y, z, 0, 0, dt)
    x0 = x
    for _ in range(50):
        x, y, z, _, _ = ph.step(j, x, y, z, 4.0, 0, dt)
    assert 0.1 < x - x0 < 0.5 and j.h > 0, x - x0
    # a drop of 0.45 m is a fall, the jump button still works right after the edge
    w = dict(edge=[[-9, -9], [9, -9], [9, 9], [-9, 9]], supports=[flat('box', -2, -2, 2, 2, 0.45)])
    p2 = Physics(w)
    j = Jump()
    x, y, z = 0.0, 0.45, 0.0
    feet = []
    while x < 3:
        x, y, z, _, ev = p2.step(j, x, y, z, 2.0, 0, dt)
        feet.append(y + j.h)
    assert max(abs(a - b) for a, b in zip(feet, feet[1:])) < 0.05 and y == 0 and j.h == 0, 'the fall is not smooth'
    j = Jump()
    x, y, z = 1.9, 0.45, 0.0
    while not j.airborne:
        x, y, z, _, ev = p2.step(j, x, y, z, 2.0, 0, dt)
    for _ in range(int(JUMP_COYOTE / dt) - 4):
        p2.step(j, x, y, z, 0, 0, dt)
    j.ask()
    assert p2.step(j, x, y, z, 0, 0, dt)[4] & TOOK_OFF, 'no coyote time'
    # ceilings and stairs
    X, Y, Z, _ = (*ph.to_world('house_01', 2.0, 0.0)[:2], 0, 0)
    assert abs(ph.headroom(X, 0.2, Y) - (3.2 - 0.25 - 0.2 - HEAD)) < 1e-6
    assert abs(ph.headroom(X, 3.2, Y) - (6.0 - 3.2 - HEAD)) < 1e-6
    X, Z, _ = ph.to_world('house_01', -3.72, -1.5)
    assert ph.headroom(X, 0.95, Z) > 1.5, 'the stairwell is open'
    # a crowd: nobody is jumped over
    x, y, z, _ = jump_run(ph, -30.0, 0.0, 12.0, 0, 1, bodies=[(-30.0 + i * 0.4, 0.0, 14.0, 0.25) for i in range(-9, 10)])
    assert z < 14
    x, y, z = ph.spread(-30.0, 0.0, 12.0, 1 / 30, bodies=[(-30.1, 0.0, 12.0, 0.25)])
    assert 0 < x + 30.0 < 0.06 and z == 12.0
    for _ in range(200):
        x, y, z = ph.spread(x, y, z, 1 / 30, bodies=[(-30.1, 0.0, 12.0, 0.25)])
    assert 0.47 < x + 30.1 < 0.51
    n = sum(barrier_runs(ph, q, 24) for q in barriers(ph.world, ph))
    n += shore_runs(ph.world, ph, random.Random(5), 60)
    assert n > 400, n


def test_areas(ph, world=None, size=16, spots=3000):
    """A world put together from areas in any order is the same world; what is dropped leaves nothing behind."""
    world = world or ph.world
    whole = Physics(world)
    index, parts = split(world, size)
    assert sum(len(p.get('buildings', ())) for p in parts.values()) == len(world['buildings'])
    rng = random.Random(9)
    order = list(parts.values())
    rng.shuffle(order)
    a = Physics(index)
    for p in order:
        assert a.add_area(p) and not a.add_area(p)
    for p in rng.sample(order, len(order) // 3):            # walk away and come back
        assert a.drop_area(p['id']) and not a.drop_area(p['id'])
        a.add_area(p)
    assert a.tiles == whole.tiles and a.land.keys() == whole.land.keys() and a.cells.keys() == whole.cells.keys()
    assert a.doors.keys() == whole.doors.keys() and a.absent == whole.absent and len(a.colliders) == len(whole.colliders)
    keys = [ix * 4096 + iz for ix in range(-50, 51) for iz in range(-41, 41)] if size == 16 else list(whole.land)
    for _ in range(spots):
        k = rng.choice(keys)
        iz = (k + 2048) % 4096 - 2048
        x, z, y = (k - iz) // 4096 + rng.random(), iz + rng.random(), rng.choice((0.0, 0.3, 3.2))
        assert a.ground(x, z, y) == whole.ground(x, z, y) and a.can_stand(x, z, y) == whole.can_stand(x, z, y)
        assert a.locate(x, y, z) == whole.locate(x, y, z)
        m, n = a.move(x, y, z, 0.3, 0.2), whole.move(x, y, z, 0.3, 0.2)
        assert all(abs(p - q) < 1e-9 for p, q in zip(m, n)), (x, y, z, m, n)
    for p in order:
        a.drop_area(p['id'])
    assert not (a.tiles or a.land or a.cells or a.sup_cells or a.b_cells or a.doors or a.door_cells or a.marks or a._parts), 'leftovers'
    assert not (a.b_index or a.absent or a.areas or a._land_of or a.shells or a.kits or a.awake or any(a.buildings))
    # a house that a player builds on an empty lot
    c = Physics({k: v for k, v in world.items() if k != 'buildings'})
    b = world['buildings'][0]
    x, z, _ = whole.to_world(b['id'], 0.3, 0.2)
    if c.terrain(x, z) == 0:
        y = b['levels'][0]['y']
        c.add_area({'id': 'lot', 'buildings': [{**b, 'initial': 'built'}]})
        assert c.locate(x, y, z)[0] == b['id'] and c.terrain(x, z) is None and c.ground(x, z, y) == y
        c.drop_area('lot')
        assert c.locate(x, y, z)[0] is None and c.terrain(x, z) == 0


def seeds_of(world, ph, rng, n):
    """Interesting places to start from: doors, stairs, interacts, bridges, random land."""
    pts = [(d.x + rng.uniform(-1, 1), d.y, d.z + rng.uniform(-1, 1)) for d in ph.doors.values()]
    for b in world['buildings']:
        for it in b.get('interact', ()):
            x, z, _ = ph.to_world(b['id'], it['x'], it['z'])
            pts.append((x, it['y'], z))
            for s in it.get('slots') or ():
                x, z, _ = ph.to_world(b['id'], s['x'], s['z'])
                pts.append((x, s['y'], z))
        for st in b.get('stairs', ()):
            for q in st['parts']:
                x, z, _ = ph.to_world(b['id'], q['x'], q['z'])
                pts.append((x, (q['y'] + (q.get('y1') or q['y'])) / 2, z))
    for s in world['supports']:
        pts.append((s['x'], s['y'] + (s.get('rise') or 0), s['z']))
    for c in rng.sample(world['colliders'], min(400, len(world['colliders']))):
        pts.append((c['x'] + rng.uniform(-1, 1), 0.0, c['z'] + rng.uniform(-1, 1)))
    xs = [p[0] for p in world['edge']]
    zs = [p[1] for p in world['edge']]
    for _ in range(300):
        pts.append((rng.uniform(min(xs), max(xs)), 0.0, rng.uniform(min(zs), max(zs))))
    rng.shuffle(pts)
    return pts


def parity(world, world_file, moves=5000, size=0):
    node = shutil.which('node')
    if not node:
        print('  node not found, parity skipped')
        return
    ph = Physics(world)
    rng = random.Random(11)
    pts = seeds_of(world, ph, rng, moves)
    doors = sorted(ph.doors)
    names = [b['id'] for b in world['buildings']]
    jobs, want = [], []
    j = Jump()
    x = y = z = a = 0
    spent = 0.0
    for i in range(moves):
        if i % 20 == 0:
            x, y, z = pts[(i // 20) % len(pts)]
            a = rng.uniform(0, 6.28)
        a += rng.uniform(-0.3, 0.3)
        v = rng.choice((0.1, 0.19, 0.3, 0.52))
        dx, dz = math.sin(a) * v, math.cos(a) * v
        bodies = []
        if i % 3 == 0:
            bodies = [[x + rng.uniform(-1, 1), y, z + rng.uniform(-1, 1), 0.25] for _ in range(3)]
            bodies.append([x + 1.2, y, z, 0.4, 1.0, rng.uniform(0, 3), 1.5])
        door, op = None, 0
        if i % 10 == 0 and doors:
            door, op = rng.choice(doors), rng.choice((0.0, 0.5, 1.0))
            near = ph.doors_near(x, y, z, 3)
            if near:
                door = near[0]
            ph.set_door(door, op)
        r = 0.25 if i % 7 else 0.4
        b, present = None, True
        if i % 100 == 0:                     # houses come and go, mostly the one under the feet
            b = rng.choice(names)
            for q in ph.buildings:
                if math.hypot(q[1] - x, q[2] - z) < 9:
                    b = q[0]
            present = b in ph.absent
            ph.set_building(b, present)
        jobs.append([x, y, z, dx, dz, r, bodies, door, op, b, present])
        t = time.perf_counter()
        m = ph.move(x, y, z, dx, dz, r, bodies)
        spent += time.perf_counter() - t
        if i % 20 == 0:
            j.reset()
        want.append([m, ph.ground(x, z, y), ph.can_stand(x, z, y), ph.locate(x, y, z),
                     ph.line_clear(x, y + 1, z, x + dx * 9, y + 1.2, z + dz * 9, 0.1), ph.doors_near(x, y, z, 2)])
        if i % 3 == 0:
            j.ask()
        k = ph.step(j, x, y, z, dx * 20, dz * 20, 0.05, r, bodies)
        want[-1] += [[*k, j.h, j.v, j.vx, j.vz, j.want, j.rest, j.coyote], ph.headroom(x, y, z, r),
                     ph.spread(x, y, z, 0.05, r, bodies)]
        x, y, z = m[0], m[1], m[2]
    with tempfile.TemporaryDirectory() as tmp:
        js = os.path.join(tmp, 'run.mjs')
        jf = os.path.join(tmp, 'jobs.json')
        mod = os.path.join(tmp, 'physics.mjs')
        shutil.copyfile(os.path.join(ROOT, 'frontend', 'js', 'physics.js'), mod)
        if world_file is None:
            world_file = os.path.join(tmp, 'world.json')
            with open(world_file, 'w', encoding='utf8') as f:
                json.dump(world, f)
        with open(js, 'w', encoding='utf8') as f:
            f.write(JS)
        with open(jf, 'w') as f:
            index, parts = split(world, size) if size else (None, None)
            json.dump([jobs, index, parts and random.Random(3).sample(list(parts.values()), len(parts))], f)
        res = subprocess.run([node, js, 'file:///' + mod.replace('\\', '/'), world_file, jf],
                             capture_output=True, text=True, encoding='utf8', timeout=120)
        assert res.returncode == 0, res.stderr
        data = json.loads(res.stdout)
    bad = 0
    for i, (w, g) in enumerate(zip(want, data['out'])):
        ok = w[0][3] == g[0][3] and all(abs(w[0][k] - g[0][k]) < 1e-6 for k in range(3))
        ok = ok and (w[1] is None) == (g[1] is None) and (w[1] is None or abs(w[1] - g[1]) < 1e-6)
        ok = ok and w[2] == g[2] and list(w[3]) == g[3] and w[4] == g[4] and w[5] == g[5]
        ok = ok and all(abs(p - q) < 1e-6 for p, q in zip([*w[6], w[7], *w[8]], [*g[6], g[7], *g[8]]))
        if not ok:
            bad += 1
            if bad < 5:
                print('  DIFF', i, jobs[i], w, g)
    assert not bad, f'{bad} of {moves} differ'
    print(f'  parity ok: {moves} moves; python {spent / moves * 1000:.3f} ms/move, '
          f'js build {data["build"]:.0f} ms, js all queries {data["ms"] / moves:.4f} ms'
          + (f'; in {len(parts)} areas, the slowest came in {data["area"]:.1f} ms' if size else ''))


CITY_JS = """
import { readFileSync } from 'node:fs';
const [phys, exp, folder, jobFile] = process.argv.slice(2);
const { Physics } = await import(phys);
const { expand } = await import(exp);
const read = (n) => JSON.parse(readFileSync(folder + '/' + n, 'utf8'));
const index = read('index.json'), lib = { templates: read('templates.json'), arch: {} };
const { ids, jobs, storeys } = JSON.parse(readFileSync(jobFile, 'utf8'));
for (const n of index.arch) lib.arch[n] = read('arch/' + n + '.json');
const time = { start: 0, area: 0, step: 0, drop: 0 };
let t = performance.now();
const p = new Physics(index);
time.start = performance.now() - t;
const add = (part) => {
  const a = performance.now();
  let b = a, n = 0;
  for (const _ of p.addAreaSteps(part)) { const c = performance.now(); if (n++ >= 0) time.step = Math.max(time.step, c - b); b = c; }
  time.area = Math.max(time.area, performance.now() - a);
};
const compact = {};
const parts = ids.map((a) => read('c_' + a.replace(':', '_') + '.json'));
for (const q of parts) {
  q.buildings = (q.buildings || []).map((b) => { compact[b.id] = b; return expand(b, lib); });
}
for (const q of parts) add(q);
for (const q of parts) {
  t = performance.now();
  for (const _ of p.dropAreaSteps(q.id)) { const c = performance.now(); time.drop = Math.max(time.drop, c - t); t = c; }
}
for (const k of ['land', 'cells', 'supCells', 'bCells', 'doors', 'tiles', 'marks', '_parts', '_doors', '_landOf', '_inner', '_adding', 'areas', 'absent']) if (p[k].size) throw new Error(k + ' is not empty');
for (const q of parts) {                            // called off half way, then again
  const s = p.addAreaSteps(q);
  s.next(); s.next();
  p.dropArea(q.id);
  for (const _ of s);
  if (p.areas.has(q.id)) throw new Error('goes on after dropArea');
  add(q);
}
for (const [id, f] of storeys) {
  const shell = expand(compact[id], lib), full = expand(compact[id], lib, { storey: f });
  const part = { id: id + '@' + f, building: id, levels: full.levels };
  for (const k of ['colliders', 'supports', 'doors']) {
    const have = new Set(shell[k].map((q) => JSON.stringify(q)));
    part[k] = full[k].filter((q) => !have.has(JSON.stringify(q)));
  }
  add(part);
}
const out = jobs.map(([x, y, z, dx, dz]) => [p.ground(x, z, y), p.move(x, y, z, dx, dz), p.locate(x, y, z), p.canStand(x, z, y)]);
process.stdout.write(JSON.stringify({ time, out }));
"""
CITY = os.path.join(ROOT, 'shared', 'world')


def test_city(moves=6000):
    """The browser takes the chunks of the big town one by one, the server has lazy houses: the same ground and walls."""
    exp = os.path.join(ROOT, 'frontend', 'js', 'buildings', 'expand.js')
    node = shutil.which('node')
    if not node or not os.path.exists(exp) or not os.path.exists(os.path.join(CITY, 'index.json')):
        print('  no city yet, skipped')
        return
    rng = random.Random(5)
    with open(os.path.join(CITY, 'index.json'), encoding='utf8') as f:
        index = json.load(f)
    x0, z0, step, nx, nz, h = (index['relief'][k] for k in ('x0', 'z0', 'step', 'nx', 'nz', 'h'))
    k = max(range(len(h) - nx - 1), key=lambda k: abs(h[k + 1] - h[k]) + abs(h[k + nx] - h[k]))      # the steepest place
    spots = [(x0 + k % nx * step, z0 + k // nx * step), (index['spawn']['x'], index['spawn']['z'])]
    spots += [(b['x'], b['z']) for b in rng.sample(load_areas(CITY)['buildings'], 3)]
    jobs, want, ids, storeys = [], [], [], []
    for sx, sz in spots:
        c = [f'{math.floor(sx / 64) + i}:{math.floor(sz / 64) + j}' for i in (-1, 0, 1) for j in (-1, 0, 1)]
        ids += [a for a in c if a in index['chunks'] and a not in ids]
    ph = Physics(load_areas(CITY, set(ids)))
    seeds = []
    number = {b['id']: i for i, b in enumerate(ph.world['buildings'])}
    for b in ph.world['buildings']:
        f = rng.randrange(b['floors']) if b['arch'] == 'block' else 0
        if b['arch'] == 'block' and rng.random() < 0.7:
            storeys.append((b['id'], f))
            lv = things(b, 'levels', f)
        elif b['arch'] == 'block':
            continue
        else:
            lv = b['levels'][-1]
        for r in lv['rooms']:
            q = r['rects'][0]
            x, z, _ = ph.to_world(b['id'], (q[0] + q[2]) / 2, (q[1] + q[3]) / 2)
            seeds.append((x, lv['y'], z, b['id']))
    seeds = rng.sample(seeds, min(len(seeds), moves // 60))
    chunk = lambda v: math.floor(v / 64)
    for b in rng.sample(ph.world['buildings'], len(ph.world['buildings'])):      # every height between the floors
        mine = [f for i, f in storeys if i == b['id']] if b['arch'] == 'block' else range(len(b['levels']))
        for f in mine:
            lv = things(b, 'levels', f) if b['arch'] == 'block' else b['levels'][f]
            for r in rng.sample(lv['rooms'], min(4, len(lv['rooms']))):
                q = r['rects'][0]
                x, z, _ = ph.to_world(b['id'], rng.uniform(q[0], q[2]), rng.uniform(q[1], q[3]))
                y = lv['y'] + rng.uniform(0, 2.95)
                at, m = ph.locate(x, y, z), ph.move(x, y, z, 0.01, 0.01)
                if at[0] == b['id'] and at[1] in mine and y - m[1] < 1.0:
                    jobs.append((x, y, z, 0.01, 0.01))
                    want.append((ph.ground(x, z, y), m, at, ph.can_stand(x, z, y)))
    moves += len(jobs)
    while len(jobs) < moves:
        inside = rng.random() < 0.4 and seeds
        if inside:
            x, y, z, _ = seeds.pop()
        else:
            a, b = map(int, rng.choice(ids).split(':'))
            x, z = (a + rng.random()) * 64, (b + rng.random()) * 64
            y = ph.height(x, z)
        a = rng.uniform(0, 6.28)
        for _ in range(20):
            a += rng.uniform(-0.3, 0.3)
            dx, dz = math.sin(a) * 0.4, math.cos(a) * 0.4
            if not all(f'{chunk(x + i)}:{chunk(z + j)}' in ids for i in (-4, 4) for j in (-4, 4)):
                break                        # the browser has no ground behind its chunks
            b, f, _ = at = ph.locate(x, y, z)
            if b and ph.world['buildings'][number[b]]['arch'] == 'block' and (b, f) not in storeys:
                break                        # nor rooms on the storeys that it has not opened
            m = ph.move(x, y, z, dx, dz)
            if y - m[1] > 2.0:
                break                        # down the well of a staircase
            jobs.append((x, y, z, dx, dz))
            want.append((ph.ground(x, z, y), m, at, ph.can_stand(x, z, y)))
            x, y, z = m[:3]
    with tempfile.TemporaryDirectory() as tmp:
        for src, name in ((os.path.join(ROOT, 'frontend', 'js', 'physics.js'), 'physics.mjs'), (exp, 'expand.mjs')):
            shutil.copyfile(src, os.path.join(tmp, name))
        with open(os.path.join(tmp, 'run.mjs'), 'w', encoding='utf8') as f:
            f.write(CITY_JS)
        with open(os.path.join(tmp, 'jobs.json'), 'w') as f:
            json.dump({'ids': ids, 'jobs': jobs, 'storeys': storeys}, f)
        url = 'file:///' + tmp.replace('\\', '/')
        res = subprocess.run([node, os.path.join(tmp, 'run.mjs'), url + '/physics.mjs', url + '/expand.mjs', CITY, os.path.join(tmp, 'jobs.json')],
                             capture_output=True, text=True, encoding='utf8', timeout=120)
        assert res.returncode == 0, res.stderr
        data = json.loads(res.stdout)
    bad = 0
    for i, ((g, m, at, free), (g2, m2, at2, free2)) in enumerate(zip(want, data['out'])):
        ok = (g is None) == (g2 is None) and (g is None or abs(g - g2) < 1e-6) and all(abs(m[k] - m2[k]) < 1e-6 for k in range(3))
        if not (ok and m[3] == m2[3] and list(at) == at2 and free == free2):
            bad += 1
            if bad < 6:
                print('  DIFF', i, jobs[i], want[i], data['out'][i])
    assert not bad, f'{bad} of {len(jobs)} differ'
    print(f"  city ok: {len(jobs)} moves in {len(ids)} chunks and {len(storeys)} storeys, ms in js: "
          + ', '.join(f'{k} {v:.1f}' for k, v in data['time'].items()))


def storeys_are_closed(ph, b, step=0.05):
    """Inside of a house somebody is in it at every height: on the lower storey, then on the upper one."""
    block = b.get('arch') == 'block'
    if b['id'] in ph.absent:                 # an empty lot is the street until somebody builds there
        assert ph.locate(b['x'], (b.get('y') or 0.0) + 0.2, b['z'])[0] is None, b['id']
        ph.set_building(b['id'], True)
        try:
            return storeys_are_closed(ph, b, step)
        finally:
            ph.set_building(b['id'], False)
    n = b['floors'] if block else len(b['levels'])
    lvs = [things(b, 'levels', f) if block else b['levels'][f] for f in range(n)]
    rooms = 0
    for f, lv in enumerate(lvs):
        top = lvs[f + 1]['y'] if f + 1 < n else lv['y'] + 4.0        # above the last floor there is no street either
        for r in lv['rooms']:
            for x0, z0, x1, z1 in r['rects']:
                for u, v in ((.5, .5), (.1, .1), (.9, .1), (.1, .9), (.9, .9)):
                    lx, lz = x0 + (x1 - x0) * u, z0 + (z1 - z0) * v
                    x, z, _ = ph.to_world(b['id'], lx, lz)
                    own = ph.locate(x, lv['y'], z)
                    assert own[:2] == (b['id'], lv['level']) and own[2], (b['id'], r['id'], own)
                    rooms += 1
                    for k in range(1, int((top - lv['y']) / step)):
                        y = lv['y'] + k * step
                        at = ph.locate(x, y, z)
                        assert at[0] == b['id'], (b['id'], r['id'], y, at)
                        if f + 1 == n or y < top - 0.5 - 1e-6:
                            assert at == own, (b['id'], r['id'], y, at)
                        else:
                            assert at[1] == lvs[f + 1]['level'], (b['id'], r['id'], y, at)
    return rooms


def test_storeys(ph):
    assert sum(storeys_are_closed(ph, b) for b in ph.world['buildings']) > 20


def test_city_storeys():
    """All stairs of the blocks: who stands on a step is on the staircase, not in the street."""
    if not os.path.exists(os.path.join(CITY, 'index.json')):
        return
    rng = random.Random(6)
    world = load_areas(CITY)
    blocks = [b for b in world['buildings'] if b['arch'] == 'block']
    some = [next(b for b in blocks if b['id'] == 'b_007')] + [next(b for b in blocks if b['type'] == t) for t in 'ABC']
    houses = [b for b in world['buildings'] if b['arch'] != 'block']
    some += rng.sample(houses, 8) + [b for b in houses if b.get('initial') == 'plot'][:1]
    world['buildings'] = list({b['id']: b for b in some}.values())
    ph = Physics(world)
    rooms = sum(storeys_are_closed(ph, b, 0.25) for b in world['buildings'])
    steps = 0
    for b in world['buildings']:
        ph.set_building(b['id'], True)
        for st in b['stairs']:
            for p in st['parts']:
                if p['kind'] != 'flight':
                    continue
                for k in range(1, 20):       # up the middle of a flight
                    t = (k / 20 * 2 - 1) * p['hd']
                    x, z, _ = ph.to_world(b['id'], p['x'] + math.sin(p['rotY']) * t, p['z'] + math.cos(p['rotY']) * t)
                    y = ph.ground(x, z, p['y'] + (p['y1'] - p['y']) * k / 20 + 0.1)
                    at = ph.locate(x, y, z)
                    assert at[0] == b['id'] and at[1] in (st['from'], st['to']) and (at[2] or b['arch'] != 'block'), (b['id'], st['id'], y, at)
                    steps += 1
    print(f'  on the stairs ok: {rooms} places in rooms, {steps} on steps')


def test_lazy(world=None, houses=40, steps=2500):
    """Storeys are put up and packed in small steps: whoever asks in the middle gets the right answer."""
    if world is None:
        if not os.path.exists(os.path.join(CITY, 'index.json')):
            return
        rng = random.Random(8)
        world = load_areas(CITY)
        world['buildings'] = rng.sample(world['buildings'], houses)
    rng = random.Random(9)
    lazy, full = Physics(world), Physics(world, lazy=False)
    gens = []
    n = 0
    for _ in range(steps):
        b = rng.choice(world['buildings'][:12])
        lx, lz = rng.uniform(-b['w'] / 2 - 1, b['w'] / 2 + 1), rng.uniform(-b['d'] / 2 - 1, b['d'] / 2 + 1)
        x, z, _ = full.to_world(b['id'], lx, lz)
        y = (b.get('y') or 0.0) + 0.2 + 3.0 * rng.randrange(b['floors'] if b['arch'] == 'block' else len(b['levels']))
        k = rng.random()
        if k < 0.35:
            gens.append(lazy.open_steps(x, y, z))
        elif k < 0.38:
            for p in (lazy, full):
                p.set_building(b['id'], b['id'] in p.absent)
        elif k < 0.75:
            dx, dz = rng.uniform(-0.3, 0.3), rng.uniform(-0.3, 0.3)
            assert lazy.ground(x, z, y) == full.ground(x, z, y), (b['id'], x, y, z)
            assert lazy.can_stand(x, z, y) == full.can_stand(x, z, y), (b['id'], x, y, z)
            a, c = lazy.move(x, y, z, dx, dz), full.move(x, y, z, dx, dz)
            # nobody steps into the well of a staircase: a fall of several storeys meets walls one step later
            assert y - c[1] > 2.0 or max(abs(p - q) for p, q in zip(a, c)) < 1e-9, (b['id'], x, y, z, a, c)
            a, c = lazy.doors_near(x, y, z, 1.0), full.doors_near(x, y, z, 1.0)
            # from the street the inner doors behind the wall are not seen
            assert a == c or full.locate(x, y, z)[0] is None and set(a) < set(c), (b['id'], x, y, z, a, c)
            n += 1
        for _ in range(rng.randrange(6)):
            lazy.sweep(rng.choice((0, 3)))
            if gens:
                g = rng.choice(gens)
                if next(g, self_end) is self_end:
                    gens.remove(g)
    print(f'  lazy storeys ok: {n} places')


self_end = object()


def test_real_world():
    if not os.path.exists(WORLD):
        print('  shared/world.json is absent, skipped')
        return
    with open(WORLD, encoding='utf8') as f:
        world = json.load(f)
    t = time.perf_counter()
    ph = Physics(world)
    print(f'  real world: physics built in {time.perf_counter() - t:.2f} s, {len(ph.buildings)} buildings')
    s = world.get('spawn')
    if s:
        assert ph.can_stand(s['x'], s['z'], s['y']), 'spawn is not free'
    jumps(world, ph, random.randrange(40), 40)
    test_areas(ph, world, 64)
    print('  areas ok')
    parity(world, WORLD, size=64)


def jumps(world, ph, part, parts):
    """Jump runs at one part of all rails and fences and at the shores."""
    t = time.perf_counter()
    boxes = barriers(world, ph)
    skipped = n = 0
    bad = []
    for q in boxes[part::parts]:
        try:
            k = barrier_runs(ph, q)
        except AssertionError as e:
            bad.append((e.args, q))
            continue
        n += k
        skipped += k == 0
    shore = shore_runs(world, ph, random.Random(part), 2000 // parts)
    for b in bad[:12]:
        print('  BAD', b)
    assert not bad, f'{len(bad)} barriers fail'
    print(f'  jumps ok: {len(boxes[part::parts])} of {len(boxes)} rails and fences, {n} runs, {skipped} out of reach, '
          f'{shore} runs at the water and the edges, {time.perf_counter() - t:.1f} s')


def main():
    if len(sys.argv) > 1 and sys.argv[1] == '--jumps':       # python tests/test_physics.py --jumps 0/8
        part, parts = map(int, sys.argv[2].split('/'))
        with open(WORLD, encoding='utf8') as f:
            world = json.load(f)
        jumps(world, Physics(world), part, parts)
        return
    world = fixture_world()
    ph = Physics(world)
    for name, fn in list(globals().items()):
        if name.startswith('test_') and name not in ('test_real_world', 'test_city', 'test_city_storeys', 'test_lazy'):
            fn(ph)
            print('ok', name)
    parity(world, None)
    parity(world, None, 2000, 16)
    test_real_world()
    test_city_storeys()
    test_city()
    test_lazy()
    print('ALL OK')


if __name__ == '__main__':
    main()
