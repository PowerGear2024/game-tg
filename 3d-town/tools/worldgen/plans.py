"""Floor plans -> geometry: walls, openings, doors, stairs, supports, colliders, features.

A `Spec` describes a building as rooms made of centre-line rectangles; `compile_spec` turns it
into the Building record of docs/CONTRACT.md §2 (local coordinates, front = +z).
"""
import math
import random

EXT, INN = 0.22, 0.12
FLOOR = (0.20, 3.20)
CLEAR_H = 2.8
STEP_UP, BODY_R, BODY_H = 0.42, 0.25, 1.5
SW, SG, RUN = 1.12, 0.10, 2.25           # stair width, U-gap, run of a half flight
UW, UL = 2 * SW + SG, RUN + SW           # footprint of a U staircase
LL_RUN1, LL_RUN2 = 0.84, 3.60            # "short + long" staircase
DOOR_W, DOOR_H = 0.95, 2.1
PI = math.pi

ROOM_NAMES = dict(hall='Прихожая', living='Гостиная', kitchen='Кухня', dining='Столовая', bath='Ванная',
                  corridor='Коридор', bedroom_main='Спальня', bedroom_2='Вторая спальня', study='Кабинет',
                  storage='Кладовая', office='Кабинет', shop_floor='Торговый зал', ward='Палата',
                  classroom='Класс', workshop='Мастерская', cafe_hall='Зал кафе', lobby='Холл',
                  guest_room='Номер', library='Библиотека', greenhouse='Оранжерея', barn='Амбар')


def r3(v):
    v = round(v, 3)
    return 0.0 if v == 0 else v


def norm_ang(a):
    a = (a + PI) % (2 * PI) - PI
    return PI if a < -PI + 1e-6 else a


def fwd(r):
    return math.sin(r), math.cos(r)


def loc2w(x, z, r, lx, lz):
    return x + lx * math.cos(r) + lz * math.sin(r), z - lx * math.sin(r) + lz * math.cos(r)


def aabb(x, z, hw, hd, r):
    c, s = abs(math.cos(r)), abs(math.sin(r))
    ex, ez = hw * c + hd * s, hw * s + hd * c
    return (x - ex, z - ez, x + ex, z + ez)


def overlap(a, b, eps=1e-4):
    return a[0] < b[2] - eps and b[0] < a[2] - eps and a[1] < b[3] - eps and b[1] < a[3] - eps


def subtract(rect, hole):
    """rect minus hole -> list of rects"""
    if not overlap(rect, hole):
        return [rect]
    x0, z0, x1, z1 = rect
    a0, b0, a1, b1 = hole
    out = []
    if b0 > z0:
        out.append((x0, z0, x1, b0))
    if b1 < z1:
        out.append((x0, b1, x1, z1))
    m0, m1 = max(z0, b0), min(z1, b1)
    if a0 > x0:
        out.append((x0, m0, a0, m1))
    if a1 < x1:
        out.append((a1, m0, x1, m1))
    return [r for r in out if r[2] - r[0] > 1e-3 and r[3] - r[1] > 1e-3]


def union_edges(rects):
    """Directed boundary edges of a union of rects (interior on the left when walking a->b)."""
    xs = sorted({r3(v) for r in rects for v in (r[0], r[2])})
    zs = sorted({r3(v) for r in rects for v in (r[1], r[3])})

    def inside(i, j):
        if i < 0 or j < 0 or i >= len(xs) - 1 or j >= len(zs) - 1:
            return False
        cx, cz = (xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2
        return any(r[0] < cx < r[2] and r[1] < cz < r[3] for r in rects)
    e = []
    for i in range(len(xs) - 1):
        for j in range(len(zs) - 1):
            if not inside(i, j):
                continue
            x0, x1, z0, z1 = xs[i], xs[i + 1], zs[j], zs[j + 1]
            if not inside(i, j - 1):
                e.append(((x0, z0), (x1, z0)))
            if not inside(i + 1, j):
                e.append(((x1, z0), (x1, z1)))
            if not inside(i, j + 1):
                e.append(((x1, z1), (x0, z1)))
            if not inside(i - 1, j):
                e.append(((x0, z1), (x0, z0)))
    return e


def loops(rects):
    edges = {}
    for a, b in union_edges(rects):
        edges.setdefault(a, []).append(b)
    out = []
    while edges:
        start = min(edges)
        p, loop = start, []
        while True:
            loop.append(p)
            nx = edges[p]
            q = nx.pop()
            if not nx:
                del edges[p]
            p = q
            if p == start:
                break
        simp = []
        n = len(loop)
        for i in range(n):
            a, b, c = loop[i - 1], loop[i], loop[(i + 1) % n]
            if abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 1e-9:
                simp.append(b)
        out.append(simp)
    out.sort(key=lambda l: -abs(sum(l[i - 1][0] * l[i][1] - l[i][0] * l[i - 1][1] for i in range(len(l)))))
    return out


# ------------------------------------------------------------------ stairs

def stair_parts(kind, ox, oz, rot=0, mir=False):
    """Canonical frame: the first flight climbs towards -z starting at z=0, x in [0, SW].
    U: returns towards +z at x in [SW+G, 2SW+G]. L: second flight climbs +x. LL: short + long."""
    def T(x, z):
        if mir:
            x = -x
        c, s = round(math.cos(rot * PI / 2)), round(math.sin(rot * PI / 2))
        return ox + x * c + z * s, oz - x * s + z * c

    def P(k, x0, z0, x1, z1, d, y, y1):
        a, b = T(x0, z0), T(x1, z1)
        o, q = T(0, 0), T(*d) if d else T(0, 0)
        return dict(kind=k, rect=(min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1])),
                    dir=(round(q[0] - o[0]), round(q[1] - o[1])) if d else None, y=y, y1=y1)
    y0, y2 = FLOOR
    ym = (y0 + y2) / 2
    if kind == 'U':
        parts = [P('flight', 0, -RUN, SW, 0, (0, -1), y0, ym),
                 P('landing', 0, -RUN - SW, UW, -RUN, None, ym, ym),
                 P('flight', SW + SG, -RUN, UW, 0, (0, 1), ym, y2)]
        holes = [P('', 0, -UL, UW, 0, None, 0, 0)['rect']]
        steps = 16
    elif kind == 'L':
        parts = [P('flight', 0, -RUN, SW, 0, (0, -1), y0, ym),
                 P('landing', 0, -RUN - SW, SW, -RUN, None, ym, ym),
                 P('flight', SW, -RUN - SW, SW + RUN, -RUN, (1, 0), ym, y2)]
        holes = [P('', 0, -RUN - SW, SW, -1.0, None, 0, 0)['rect'],
                 P('', SW, -RUN - SW, SW + RUN, -RUN, None, 0, 0)['rect']]
        steps = 16
    else:
        yl = y0 + 0.56
        parts = [P('flight', 0, -LL_RUN1, SW, 0, (0, -1), y0, yl),
                 P('landing', 0, -LL_RUN1 - SW, SW, -LL_RUN1, None, yl, yl),
                 P('flight', SW, -LL_RUN1 - SW, SW + LL_RUN2, -LL_RUN1, (1, 0), yl, y2)]
        holes = [P('', SW + 0.3, -LL_RUN1 - SW, SW + LL_RUN2, -LL_RUN1, None, 0, 0)['rect']]
        steps = 16
    f0, f1 = parts[0], parts[-1]

    def mid(r, d, s):
        cx, cz = (r[0] + r[2]) / 2, (r[1] + r[3]) / 2
        hx, hz = (r[2] - r[0]) / 2, (r[3] - r[1]) / 2
        return cx + d[0] * s * hx, cz + d[1] * s * hz
    b = mid(f0['rect'], f0['dir'], -1)
    t = mid(f1['rect'], f1['dir'], 1)
    return dict(type=kind, parts=parts, holes=holes, steps=steps, bottom=(b, f0['dir']), top=(t, f1['dir']))


def ramp_h(part, x, z):
    r, d = part['rect'], part['dir']
    if not d:
        return part['y']
    if d[0]:
        s = (x - r[0]) / (r[2] - r[0])
        s = s if d[0] > 0 else 1 - s
    else:
        s = (z - r[1]) / (r[3] - r[1])
        s = s if d[1] > 0 else 1 - s
    return part['y'] + (part['y1'] - part['y']) * min(1, max(0, s))


# ------------------------------------------------------------------ house templates (unmirrored)
# every template returns dict(rooms0, rooms1, stair, doors0, doors1, entry_x, balconies)
# rooms: {key: (type, [rects])};  doors: (roomA, roomB, kind, w, hint coordinate along the wall, swing into)

def t_central(W, D, o):
    hx, hz = W / 2 - EXT / 2, D / 2 - EXT / 2
    s = o.get('shift', 0)
    a, b = -1.75 + s, 1.75 + s
    zb = -hz + min(2.3, max(2.05, D - 6.75))
    zl, zk = -hz + 3.05 + o.get('zl', 0), -hz + D * 0.47 + o.get('zk', 0)
    zc, z2 = -hz + 3.1, -hz + D * 0.49
    zs = zb + INN / 2 + UL
    zf = hz - 1.35
    r0 = dict(hall=('hall', [(a, zb, b, hz)]), bath=('bath', [(a, -hz, b, zb)]),
              living=('living', [(-hx, zl, a, hz)]), study=('study', [(-hx, -hz, a, zl)]),
              dining=('dining', [(b, zk, hx, hz)]), kitchen=('kitchen', [(b, -hz, hx, zk)]))
    r1 = dict(corridor=('corridor', [(a, -hz, b, hz)]), bath_2=('bath', [(-hx, -hz, a, zc)]),
              bedroom_main=('bedroom_main', [(-hx, zc, a, hz)]), bedroom_2=('bedroom_2', [(b, -hz, hx, z2)]),
              study_2=('study', [(b, z2, hx, hz)]))
    st = stair_parts('U', a + INN / 2, zs)
    d0 = [('hall', 'living', 'arch', 1.5, zf, None), ('hall', 'dining', 'arch', 1.5, zf, None),
          ('dining', 'kitchen', 'arch', 1.7, (b + hx) / 2, None), ('hall', 'kitchen', 'door', .95, zb + 0.75, 'kitchen'),
          ('hall', 'bath', 'door', .9, b - 0.6, 'bath'), ('living', 'study', 'door', .95, a - 0.75, 'study')]
    d1 = [('corridor', 'bedroom_main', 'door', .95, zf + .2, 'bedroom_main'), ('corridor', 'study_2', 'door', .95, zf + .2, 'study_2'),
          ('corridor', 'bath_2', 'door', .9, -hz + 1.1, 'bath_2'), ('corridor', 'bedroom_2', 'door', .95, -hz + 1.1, 'bedroom_2')]
    return dict(rooms=(r0, r1), stair=st, doors=(d0, d1), entry=('hall', s), balc=('corridor', s))


def t_side(W, D, o):
    hx, hz = W / 2 - EXT / 2, D / 2 - EXT / 2
    b = hx - 3.52
    zb = -hz + min(2.35, max(2.05, D - 6.6))
    zm = -hz + D * 0.45 + o.get('zm', 0)
    c = (-hx + b) / 2 + o.get('c', 0)
    zs0 = -hz + D * 0.41
    zs1 = zs0 + 1.35
    e = -hx + (2.35 if W > 10.6 else 2.0)
    m, c2 = max(b - 2.95, e + 1.5), -hx + 4.15
    r0 = dict(hall=('hall', [(b, zb, hx, hz)]), bath=('bath', [(b, -hz, hx, zb)]),
              living=('living', [(-hx, zm, b, hz)]), kitchen=('kitchen', [(c, -hz, b, zm)]), dining=('dining', [(-hx, -hz, c, zm)]))
    r1 = dict(corridor=('corridor', [(b, zb, hx, hz), (e, zs0, b, zs1)]), bath_2=('bath', [(b, -hz, hx, zb)]),
              bedroom_main=('bedroom_main', [(-hx, zs1, m, hz), (-hx, zs0, e, zs1)]), study=('study', [(m, zs1, b, hz)]),
              bedroom_2=('bedroom_2', [(-hx, -hz, c2, zs0)]), storage=('storage', [(c2, -hz, b, zs0)]))
    st = stair_parts('U', hx - EXT / 2 - UW, zb + INN / 2 + UL)
    zf = hz - 1.3
    d0 = [('hall', 'living', 'arch', 1.5, zf, None), ('living', 'dining', 'arch', 1.9, (-hx + c) / 2, None),
          ('dining', 'kitchen', 'arch', 1.2, zm - 1.0, None), ('hall', 'kitchen', 'door', .95, zm - .75, 'kitchen'),
          ('hall', 'bath', 'door', .9, b + 0.6, 'bath')]
    d1 = [('corridor', 'bedroom_main', 'door', .95, (e + m) / 2, 'bedroom_main'), ('corridor', 'study', 'door', .95, b - .8, 'study'),
          ('corridor', 'bedroom_2', 'door', .95, (e + c2) / 2 + .1, 'bedroom_2'), ('corridor', 'storage', 'door', .95, b - .8, 'storage'),
          ('corridor', 'bath_2', 'door', .9, b + 0.6, 'bath_2')]
    return dict(rooms=(r0, r1), stair=st, doors=(d0, d1), entry=('hall', b + 1.0), balc=('bedroom_main', (-hx + m) / 2))


def t_corner(W, D, o):
    hx, hz = W / 2 - EXT / 2, D / 2 - EXT / 2
    x1 = -hx + 4.65
    zv = -hz + min(5.25, D - 3.0)
    bw = 2.25
    zm = -hz + D * 0.45 + o.get('zm', 0)
    k = x1 + (hx - x1) * o.get('k', 0.535)
    zv1, zm1 = -hz + 4.8, -hz + 3.35
    r0 = dict(hall=('hall', [(-hx, -hz, x1, zv), (-hx + bw, zv, x1, hz)]), bath=('bath', [(-hx, zv, -hx + bw, hz)]),
              living=('living', [(x1, zm, hx, hz)]), kitchen=('kitchen', [(x1, -hz, k, zm)]), dining=('dining', [(k, -hz, hx, zm)]))
    r1 = dict(corridor=('corridor', [(-hx, -hz, x1, zv1)]), bedroom_2=('bedroom_2', [(-hx, zv1, x1, hz)]),
              bedroom_main=('bedroom_main', [(x1, zm1, hx, hz)]), bath_2=('bath', [(x1, -hz, x1 + 2.75, zm1)]),
              study=('study', [(x1 + 2.75, -hz, hx, zm1)]))
    st = stair_parts('L', -hx + EXT / 2, -hz + EXT / 2 + RUN + SW)
    d0 = [('hall', 'living', 'arch', 1.5, max(zm + 1.0, zv - .5), None), ('hall', 'kitchen', 'door', .95, -hz + 2.0, 'kitchen'),
          ('hall', 'bath', 'door', .9, -hx + 1.55, 'bath'), ('living', 'dining', 'arch', 1.8, (k + hx) / 2, None),
          ('dining', 'kitchen', 'arch', 1.2, zm - 1.0, None)]
    d1 = [('corridor', 'bedroom_2', 'door', .95, x1 - .8, 'bedroom_2'), ('corridor', 'bedroom_main', 'door', .95, (zm1 + zv1) / 2, 'bedroom_main'),
          ('corridor', 'bath_2', 'door', .9, -hz + 2.1, 'bath_2'), ('bedroom_main', 'study', 'door', .95, hx - 1.0, 'study')]
    return dict(rooms=(r0, r1), stair=st, doors=(d0, d1), entry=('hall', -hx + bw + (4.65 - bw) / 2), balc=('bedroom_main', (x1 + hx) / 2))


def t_wide(W, D, o):
    hx, hz = W / 2 - EXT / 2, D / 2 - EXT / 2
    x1 = hx - 5.05
    zh = hz - min(4.95, D - 3.55)
    d2, d1x = hx - 2.65, -hx + (W - 2.9) * 0.46
    s1 = x1 - 1.75
    r0 = dict(hall=('hall', [(x1, zh, hx, hz)]), living=('living', [(-hx, zh, x1, hz)]), dining=('dining', [(-hx, -hz, d1x, zh)]),
              kitchen=('kitchen', [(d1x, -hz, d2, zh)]), bath=('bath', [(d2, -hz, hx, zh)]))
    r1 = dict(corridor=('corridor', [(x1, zh, hx, hz)]), bedroom_main=('bedroom_main', [(-hx, zh, x1, hz)]),
              bedroom_2=('bedroom_2', [(s1, -hz, d2, zh)]), study=('study', [(-hx, -hz, s1, zh)]), bath_2=('bath', [(d2, -hz, hx, zh)]))
    # first flight climbs +x on the inner side, the second returns along the front wall
    st = stair_parts('U', hx - EXT / 2 - UL, hz - EXT / 2 - UW, rot=3, mir=False)
    dA = [('hall', 'living', 'arch', 1.5, zh + 1.15, None), ('hall', 'kitchen', 'door', .95, x1 + .75, 'kitchen'),
          ('hall', 'bath', 'door', .9, d2 + .85, 'bath'), ('living', 'dining', 'arch', 1.9, (-hx + d1x) / 2, None),
          ('dining', 'kitchen', 'arch', 1.2, zh - 1.0, None)]
    dB = [('corridor', 'bedroom_main', 'door', .95, zh + .8, 'bedroom_main'), ('corridor', 'bedroom_2', 'door', .95, x1 + 1.3, 'bedroom_2'),
          ('corridor', 'bath_2', 'door', .9, d2 + .85, 'bath_2'), ('bedroom_main', 'study', 'door', .95, s1 - .8, 'study')]
    return dict(rooms=(r0, r1), stair=st, doors=(dA, dB), entry=('hall', x1 + .06 + .75), balc=('bedroom_main', (-hx + x1) / 2))


def t_cross(W, D, o):
    hx, hz = W / 2 - EXT / 2, D / 2 - EXT / 2
    xb = hx - 2.3
    c1 = xb - .12 - SW - LL_RUN2 - .02
    v = c1 + 2.45
    zb = -hz + 3.4
    zk = -hz + D * 0.52
    r0 = dict(hall=('hall', [(c1, -hz, xb, zb), (c1, zb, v, hz)]), bath=('bath', [(xb, -hz, hx, zb)]),
              living=('living', [(v, zb, hx, hz)]), kitchen=('kitchen', [(-hx, -hz, c1, zk)]), dining=('dining', [(-hx, zk, c1, hz)]))
    r1 = dict(corridor=('corridor', [(c1, -hz, hx, zb), (c1, zb, c1 + 1.45, hz)]), bedroom_main=('bedroom_main', [(c1 + 1.45, zb, hx, hz)]),
              bedroom_2=('bedroom_2', [(-hx, -hz, c1, zk)]), bath_2=('bath', [(-hx, zk, c1, hz)]))
    st = stair_parts('LL', c1 + INN / 2, -hz + EXT / 2 + LL_RUN1 + SW)
    d0 = [('hall', 'living', 'arch', 1.6, hz - 2.4, None), ('hall', 'dining', 'arch', 1.5, hz - 1.9, None),
          ('dining', 'kitchen', 'arch', 1.7, (-hx + c1) / 2, None), ('hall', 'kitchen', 'door', .95, -hz + 2.9, 'kitchen'),
          ('hall', 'bath', 'door', .9, zb - .85, 'bath')]
    d1 = [('corridor', 'bedroom_2', 'door', .95, -hz + 2.9, 'bedroom_2'), ('corridor', 'bath_2', 'door', .9, zk + .9, 'bath_2'),
          ('corridor', 'bedroom_main', 'door', .95, hz - 2.5, 'bedroom_main')]
    return dict(rooms=(r0, r1), stair=st, doors=(d0, d1), entry=('hall', c1 + 1.2), balc=('corridor', c1 + .72))


TEMPLATES = dict(central=t_central, side=t_side, corner=t_corner, wide=t_wide, cross=t_cross)


# ------------------------------------------------------------------ compile

WINDOWS = {  # style -> (w, h, sill)
    'cross': (1.1, 1.25, .95), 'grid': (1.25, 1.3, .95), 'plain': (1.3, 1.4, .9), 'arched': (1.0, 1.55, .85), 'panorama': (1.9, 1.75, .6)}


class Ctx:
    """Everything furnish.py needs about a compiled building."""
    pass


def side_of(n):
    return {(0, 1): 'front', (0, -1): 'back', (1, 0): 'right', (-1, 0): 'left'}[n]


def compile_spec(sp):
    """sp: dict(id, W, D, rooms=(r0[,r1]), doors, stair|None, entries=[..], windows opts, features=[..], balconies=[..], style)"""
    rng = random.Random(sp['id'] + '/plan')
    bid = sp['id']
    W, D = sp['W'], sp['D']
    nlev = len(sp['rooms'])
    B = dict(id=bid, w=W, d=D, levels=[], doors=[], stairs=[], features=[], furniture=[], lights=[], supports=[], colliders=[], interact=[])
    ctx = Ctx()
    ctx.B, ctx.sp, ctx.rooms, ctx.walls, ctx.bid = B, sp, {}, [[] for _ in range(nlev)], bid
    ctx.solid = [[] for _ in range(nlev)]      # AABB obstacles per level (walls, rails, stairs, open leaves)
    ctx.keep = [[] for _ in range(nlev)]       # keep-out zones for furniture (door swings, passages, stair ends)
    ctx.swing = [[] for _ in range(nlev)]      # door swing squares
    ctx.points = [[] for _ in range(nlev)]     # (roomkeys, x, z) that must stay connected
    ctx.balcony_points = []
    cid = [0]

    def col(rect, y0, y1, tag, surf='stone', cap=None):
        cid[0] += 1
        B['colliders'].append(dict(id=f'{bid}/c{cid[0]}', t='b', x=r3((rect[0] + rect[2]) / 2), z=r3((rect[1] + rect[3]) / 2),
                                   hw=r3((rect[2] - rect[0]) / 2), hd=r3((rect[3] - rect[1]) / 2), rotY=0, y0=r3(y0), y1=r3(y1), tag=tag, surf=surf, mass=0))

    def circ(x, z, r, y0, y1, tag, surf='wood'):
        cid[0] += 1
        B['colliders'].append(dict(id=f'{bid}/c{cid[0]}', t='c', x=r3(x), z=r3(z), r=r, rotY=0, y0=r3(y0), y1=r3(y1), tag=tag, surf=surf, mass=0))
    sid = [0]

    def sup(rect, y, tag, level):
        sid[0] += 1
        B['supports'].append(dict(id=f'{bid}/s{sid[0]}', x=r3((rect[0] + rect[2]) / 2), z=r3((rect[1] + rect[3]) / 2), hw=r3((rect[2] - rect[0]) / 2),
                                  hd=r3((rect[3] - rect[1]) / 2), rotY=0, kind='flat', y=r3(y), tag=tag, level=level))

    def ramp(rect, d, y, y1, tag, level):
        sid[0] += 1
        ex, ez = (rect[2] - rect[0]) / 2, (rect[3] - rect[1]) / 2
        hw, hd = (ez, ex) if d[0] else (ex, ez)
        B['supports'].append(dict(id=f'{bid}/s{sid[0]}', x=r3((rect[0] + rect[2]) / 2), z=r3((rect[1] + rect[3]) / 2), hw=r3(hw), hd=r3(hd),
                                  rotY=r3(math.atan2(d[0], d[1])), kind='ramp', y=r3(y), y1=r3(y1), tag=tag, level=level))
    ctx.col, ctx.circ, ctx.sup, ctx.ramp = col, circ, sup, ramp

    stair = sp.get('stair')
    # --- walls
    feats = [dict(f) for f in sp.get('features', [])]
    for L in range(nlev):
        rooms = sp['rooms'][L]
        rects = {k: [tuple(r3(v) for v in r) for r in rs] for k, (t, rs) in rooms.items()}
        xs = sorted({v for rs in rects.values() for r in rs for v in (r[0], r[2])})
        zs = sorted({v for rs in rects.values() for r in rs for v in (r[1], r[3])})
        cell = {}
        for i in range(len(xs) - 1):
            for j in range(len(zs) - 1):
                cx, cz = (xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2
                hit = [k for k, rs in rects.items() if any(r[0] < cx < r[2] and r[1] < cz < r[3] for r in rs)]
                if len(hit) > 1:
                    raise ValueError(f'{bid} L{L}: rooms overlap {hit}')
                cell[i, j] = hit[0] if hit else None
        W_ = ctx.walls[L]
        for axis in (0, 1):
            A, Bv = (xs, zs) if axis == 0 else (zs, xs)
            for i, c in enumerate(A):
                run = None
                for j in range(len(Bv)):
                    if j < len(Bv) - 1:
                        lo = cell.get((i - 1, j) if axis == 0 else (j, i - 1))
                        hi = cell.get((i, j) if axis == 0 else (j, i))
                        pair = (lo, hi) if lo != hi else None
                    else:
                        pair = None
                    if run and pair != run[0]:
                        W_.append(dict(axis=axis, c=c, s0=run[1], s1=Bv[j], lo=run[0][0], hi=run[0][1], ext=None in run[0], openings=[]))
                        run = None
                    if pair and not run:
                        run = (pair, Bv[j])
        for n, w in enumerate(W_):
            w['id'] = f'{bid}/w{L}_{n}'
            w['th'] = EXT if w['ext'] else INN
        for k, (t, rs) in rooms.items():
            ctx.rooms[k, L] = dict(key=k, level=L, type=t, id=f'{bid}/{k}', rects=rects[k])

    def find_wall(L, a, b, hint, side=None):
        best = None
        for w in ctx.walls[L]:
            if {w['lo'], w['hi']} != {a, b}:
                continue
            if side and side_of(outward(w)) != side:
                continue
            d = 0 if w['s0'] + .3 <= hint <= w['s1'] - .3 else min(abs(hint - w['s0']), abs(hint - w['s1']))
            if best is None or (d, -(w['s1'] - w['s0'])) < best[0]:
                best = ((d, -(w['s1'] - w['s0'])), w)
        if not best:
            raise ValueError(f'{bid} L{L}: no wall between {a} and {b} {side or ""}')
        return best[1]

    def outward(w):
        s = 1 if w['hi'] is None else -1
        return (s, 0) if w['axis'] == 0 else (0, s)
    ctx.outward = outward

    def ends(w):
        """clear range along the wall"""
        return w['s0'] + EXT / 2, w['s1'] - EXT / 2

    def add_door(L, a, b, kind, width, hint, into, did, dkind='room', style='panel', color=None, side=None, h=DOOR_H):
        w = find_wall(L, a, b, hint, side)
        e0, e1 = ends(w)
        m = .06 if kind == 'door' else .02
        if e1 - e0 < width + 2 * m:
            raise ValueError(f'{bid} L{L}: wall {a}-{b} too short for {kind} ({e1 - e0:.2f})')
        s = min(max(hint, e0 + width / 2 + m), e1 - width / 2 - m)
        for o in w['openings']:
            if abs(o['s'] - s) < (o['w'] + width) / 2 + .1:
                raise ValueError(f'{bid} L{L}: openings collide in wall {a}-{b}')
        op = dict(id=f"{w['id']}_o{len(w['openings'])}", kind=kind, s=s, w=width, h=h, sill=0)
        w['openings'].append(op)
        x, z = (w['c'], s) if w['axis'] == 0 else (s, w['c'])
        keys = [k for k in (a, b) if k]
        ctx.points[L].append((keys, x, z, width))
        nx, nz = (1, 0) if w['axis'] == 0 else (0, 1)
        half = w['th'] / 2
        # keep a free strip on both sides of any passage
        dep = .75 if kind == 'door' else .5
        hw = width / 2
        ctx.keep[L].append((x - dep - half, z - hw, x + dep + half, z + hw) if w['axis'] == 0 else (x - hw, z - dep - half, x + hw, z + dep + half))
        if kind != 'door':
            return w, op
        op['door'] = did
        rot = PI / 2 if w['axis'] == 0 else 0.0
        if dkind in ('entry', 'back', 'balcony'):
            o = outward(w)
            rot = math.atan2(o[0], o[1])
        f = fwd(rot)
        side_into = w['hi'] if (nx * f[0] + nz * f[1]) > 0 else w['lo']
        swing = 1 if side_into == into else -1
        # hinge at the end closest to a perpendicular wall
        lx = (math.cos(rot), -math.sin(rot))
        al = lx[1] if w['axis'] == 0 else lx[0]
        near_hi = (e1 - s) < (s - e0)
        hinge = (1 if al > 0 else -1) * (1 if near_hi else -1)
        d = dict(id=did, kind=dkind, level=L, x=r3(x), y=FLOOR[L], z=r3(z), rotY=r3(rot), w=width, h=h, hinge=hinge, swing=swing, style=style,
                 color=color or sp.get('innerDoor', '#b98a5a'))
        B['doors'].append(d)
        # swing squares and the resting poses of the open leaves (100 deg)
        for hg, lw in ([(-1, width / 2), (1, width / 2)] if style == 'double' else [(hinge, width)]):
            px, pz = loc2w(x, z, rot, hg * width / 2, swing * half)
            qx, qz = loc2w(x, z, rot, hg * (width / 2 - lw), swing * (half + lw))
            ctx.swing[L].append((min(px, qx), min(pz, qz), max(px, qx), max(pz, qz)))
            hx_, hz_ = loc2w(x, z, rot, hg * width / 2, 0)
            a100 = math.radians(100)
            tx, tz = loc2w(x, z, rot, hg * width / 2 - hg * math.cos(a100) * lw, swing * math.sin(a100) * lw)
            ctx.solid[L].append((min(hx_, tx) - .025, min(hz_, tz) - .025, max(hx_, tx) + .025, max(hz_, tz) + .025, 'leaf'))
        return w, op

    ctx.entries = []
    for i, e in enumerate(sp['entries']):
        did = f'{bid}/door_entry' if i == 0 else f'{bid}/door_{e.get("name", "back" + str(i))}'
        w, op = add_door(0, e['room'], None, 'door', e.get('w', 1.05), e['x'], e['room'], did, e.get('kind', 'entry' if i == 0 else 'back'),
                         e.get('style', 'plank'), e.get('color', sp['style']['doorColor']), e.get('side', 'front'), 2.2)
        o = outward(w)
        ctx.entries.append(dict(door=did, x=(w['c'] if w['axis'] == 0 else op['s']), z=(op['s'] if w['axis'] == 0 else w['c']), n=o, w=op['w'], spec=e))
    for L in range(nlev):
        for i, (a, b, kind, width, hint, into) in enumerate(sp['doors'][L]):
            add_door(L, a, b, kind, width, hint, into, f'{bid}/door_{into or a}' + ('' if L == 0 or into not in sp['rooms'][0] else '_1'))
    for i, bl in enumerate(sp.get('balconies', [])):
        w, op = add_door(1, bl['room'], None, 'door', bl.get('dw', .95), bl['s'], bl['room'], f'{bid}/door_balcony' + (str(i + 1) if i else ''), 'balcony',
                         'glass', sp['style']['trimColor'], bl.get('side', 'front'))
        o = outward(w)
        bl['_w'], bl['_s'], bl['_n'] = w, op['s'], o

    # --- features that touch walls -> window blockers
    blockers = [[], []]
    hx, hz = W / 2, D / 2
    for f in feats:
        k = f['kind']
        if k == 'chimney' and f.get('mode') == 'wall':
            blockers[0].append((f['x'] - f['w'] / 2 - .15, f['z'] - f['d'] / 2 - .15, f['x'] + f['w'] / 2 + .15, f['z'] + f['d'] / 2 + .15))
            blockers[1].append(blockers[0][-1])
        elif k in ('garagebox', 'annex'):
            blockers[0].append((f['x'] - f['w'] / 2, f['z'] - f['d'] / 2, f['x'] + f['w'] / 2, f['z'] + f['d'] / 2))
        elif k in ('wing', 'tower') and f.get('levels', 1) == 1:
            blockers[1].append((f['x'] - f['w'] / 2, f['z'] - f['d'] / 2, f['x'] + f['w'] / 2, f['z'] + f['d'] / 2))
        elif k == 'cellarhatch':
            pass
    if stair:
        for p in stair['parts']:
            blockers[0].append(p['rect'])
    # --- windows
    ws = WINDOWS[sp['style'].get('windowStyle', 'cross')]
    for L in range(nlev):
        small_done, kitchen_done = {}, {}
        walls = [w for w in ctx.walls[L] if w['ext']]
        walls.sort(key=lambda w: (sp.get('winorder', ['back', 'front', 'left', 'right']).index(side_of(outward(w))), -(w['s1'] - w['s0'])))
        for w in walls:
            rk = w['lo'] or w['hi']
            rt = sp['rooms'][L][rk][0]
            o = outward(w)
            side = side_of(o)
            over = sp.get('win', {}).get((rk, L, side), sp.get('win', {}).get((rk, L)))
            if over == 0:
                continue
            ww, wh, sill = ws
            gap, cap = (1.0, 2) if side == 'front' else ((1.5, 2) if side == 'back' else (2.2, 1))
            e0, e1 = ends(w)
            ln = e1 - e0
            if ln > 5.6:
                cap += 1
            if rt == 'bath':
                ww, wh, sill, cap = .7, .75, 1.35, 1
            elif rt == 'kitchen':
                ww, wh, sill, cap = min(ww, 1.25), 1.05, 1.12, 1
            elif rt in ('hall', 'corridor'):
                ww = min(ww, .95)
            elif rt in ('storage', 'barn'):
                ww, wh, sill = .85, .8, 1.25
            elif rt in ('living', 'cafe_hall', 'shop_floor', 'lobby') and side == 'front' and L == 0:
                ww, gap = max(ww, 1.3), .7
            if isinstance(over, dict):
                ww, wh, sill, cap = over.get('w', ww), over.get('h', wh), over.get('sill', sill), over.get('n', cap)
            if rt == 'bath' and rk in small_done or rt == 'kitchen' and rk in kitchen_done and over is None:
                continue
            free = [(e0 + .22, e1 - .22)]

            def cut(a, b):
                nonlocal free
                nf = []
                for p, q in free:
                    if b <= p or a >= q:
                        nf.append((p, q))
                    else:
                        if a > p:
                            nf.append((p, a))
                        if b < q:
                            nf.append((b, q))
                free = nf
            for op in w['openings']:
                cut(op['s'] - op['w'] / 2 - .28, op['s'] + op['w'] / 2 + .28)
            for br in blockers[L]:
                lo, hi = (br[1], br[3]) if w['axis'] == 0 else (br[0], br[2])
                p, q = (br[0], br[2]) if w['axis'] == 0 else (br[1], br[3])
                if p - .35 < w['c'] < q + .35:
                    cut(lo - .1, hi + .1)
            placed = 0
            for p, q in sorted(free, key=lambda t: t[0] - t[1]):
                ln = q - p
                n = min(cap - placed, int((ln + gap) / (ww + gap)))
                if n == 0 and placed == 0 and ln >= .75 and rt not in ('storage',):
                    n, ww = 1, min(ww, max(.7, ln - .1))
                if n <= 0 or ln < ww:
                    continue
                for i in range(n):
                    s = p + ln * (i + .5) / n
                    w['openings'].append(dict(id=f"{w['id']}_o{len(w['openings'])}", kind='window', s=s, w=r3(ww), h=wh, sill=sill))
                    placed += 1
            if placed:
                if rt == 'bath':
                    small_done[rk] = 1
                if rt == 'kitchen':
                    kitchen_done[rk] = 1

    # --- levels output, wall colliders, floors
    pal = sp['pal']
    for L in range(nlev):
        y = FLOOR[L]
        allr = [r for (t, rs) in sp['rooms'][L].values() for r in rs]
        h_ = EXT / 2
        exp = [(r[0] - h_, r[1] - h_, r[2] + h_, r[3] + h_) for r in allr]
        outline = loops(exp)[0]
        holes = stair['holes'] if stair and L == 1 else []
        lev = dict(level=L, y=y, h=CLEAR_H, outline=[[r3(a), r3(b)] for a, b in outline], rooms=[], walls=[], holes=[[r3(v) for v in h] for h in holes])
        names = sp.get('names', {})
        for k, (t, rs) in sp['rooms'][L].items():
            fm, fc, wc = pal['room'](t, k, L)
            room = ctx.rooms[k, L]
            if L == 1 and (k, 0) in ctx.rooms:
                raise ValueError(f'{bid}: room key {k} used on both levels')
            room['name'] = names.get(k, ROOM_NAMES[t])
            lev['rooms'].append(dict(id=f'{bid}/{k}', type=t, name=room['name'], rects=[[r3(v) for v in r] for r in rs], floorMat=fm, floorColor=fc, wallColor=wc))
        for w in ctx.walls[L]:
            ax, az, bx, bz = (w['c'], w['s0'], w['c'], w['s1']) if w['axis'] == 0 else (w['s0'], w['c'], w['s1'], w['c'])
            w['openings'].sort(key=lambda o: o['s'])
            rec = dict(id=w['id'], ax=r3(ax), az=r3(az), bx=r3(bx), bz=r3(bz), ext=w['ext'], th=w['th'], room=f"{bid}/{w['lo'] or w['hi']}",
                       openings=[dict(id=o['id'], kind=o['kind'], t=r3(o['s'] - w['s0']), w=o['w'], h=o['h'], sill=o['sill'], **({'door': o['door']} if 'door' in o else {}))
                                 for o in w['openings']])
            if w['ext']:
                n = outward(w)
                rec['side'] = side_of(n)
                rec['nx'], rec['nz'] = n
            else:
                rec['room2'] = f"{bid}/{w['hi']}"
            lev['walls'].append(rec)
            ht = w['th'] / 2
            # end extension closes the corners
            cur = w['s0'] - ht
            segs = []
            for o in w['openings']:
                if o['kind'] == 'window':
                    continue
                segs.append((cur, o['s'] - o['w'] / 2))
                cur = o['s'] + o['w'] / 2
            segs.append((cur, w['s1'] + ht))
            for p, q in segs:
                if q - p < .01:
                    continue
                rect = (w['c'] - ht, p, w['c'] + ht, q) if w['axis'] == 0 else (p, w['c'] - ht, q, w['c'] + ht)
                col(rect, y if L else 0.0, y + CLEAR_H, 'wall_ext' if w['ext'] else 'wall', 'stone' if w['ext'] else 'wood')
                ctx.solid[L].append(rect + ('wall',))
        B['levels'].append(lev)
        for r in exp:
            parts = [r]
            for h in holes:
                parts = [q for p in parts for q in subtract(p, h)]
            for q in parts:
                sup(q, y, 'floor', L)
    # --- stairs
    if stair:
        emit_stairs(ctx, stair)
    # --- features
    ctx.extent = [-hx, -hz, hx, hz]

    def grow(rect):
        e = ctx.extent
        e[0], e[1], e[2], e[3] = min(e[0], rect[0]), min(e[1], rect[1]), max(e[2], rect[2]), max(e[3], rect[3])
    ctx.grow = grow
    for lev in B['levels']:
        for p in lev['outline']:
            grow((p[0], p[1], p[0], p[1]))
    for i, bl in enumerate(sp.get('balconies', [])):
        feats.append(balcony_feature(ctx, bl, i))
    for i, e in enumerate(ctx.entries):
        pf = porch_feature(ctx, e, e['spec'])
        if pf:
            feats.append(pf)
    for f in feats:
        emit_feature(ctx, f)
    # flower boxes under windows
    fb = sp.get('flowerboxes', 0)
    if fb:
        for L in range(nlev):
            for w in ctx.walls[L]:
                if not w['ext'] or side_of(outward(w)) != 'front' and fb < 2:
                    continue
                for o in w['openings']:
                    if o['kind'] != 'window' or o['sill'] < .7 or o['w'] < .7:
                        continue
                    n = outward(w)
                    x, z = (w['c'], o['s']) if w['axis'] == 0 else (o['s'], w['c'])
                    B['features'].append(dict(kind='flowerbox', x=r3(x + n[0] * (EXT / 2 + .12)), y=r3(FLOOR[L] + o['sill'] - .12), z=r3(z + n[1] * (EXT / 2 + .12)),
                                              rotY=r3(math.atan2(*n)), w=r3(o['w'] + .1), window=o['id']))
    return ctx


def emit_stairs(ctx, st):
    B, bid = ctx.B, ctx.bid
    out = dict(id=f'{bid}/stairs', **{'from': 0, 'to': 1}, type=st['type'], w=SW, parts=[], rails=[], steps=st['steps'])
    walls0 = [s for s in ctx.solid[0] if s[4] == 'wall']
    walls1 = [s for s in ctx.solid[1] if s[4] == 'wall']

    def near_wall(ax, az, bx, bz, walls):
        mx, mz = (ax + bx) / 2, (az + bz) / 2
        return any(w[0] - .09 < mx < w[2] + .09 and w[1] - .09 < mz < w[3] + .09 for w in walls)
    P = st['parts']
    for p in P:
        r, d = p['rect'], p['dir']
        cx, cz, ex, ez = (r[0] + r[2]) / 2, (r[1] + r[3]) / 2, (r[2] - r[0]) / 2, (r[3] - r[1]) / 2
        rot = math.atan2(*d) if d else 0
        hw, hd = (ez, ex) if d and d[0] else (ex, ez)
        out['parts'].append(dict(kind=p['kind'], x=r3(cx), z=r3(cz), hw=r3(hw), hd=r3(hd), rotY=r3(rot), y=r3(p['y']), y1=r3(p['y1'])))
        ctx.solid[0].append(tuple(r) + ('stair',))
        if not d:
            ctx.sup(r, p['y'], 'landing', 0)
            ctx.col(r, FLOOR[0], p['y'], 'stair', 'wood')
        else:
            ctx.ramp(r, d, p['y'], p['y1'], 'stair', 0)
            ln = 2 * hd
            n = math.ceil(ln / .28)
            for i in range(n):
                s0, s1 = i / n, (i + 1) / n
                top = p['y'] + (p['y1'] - p['y']) * s0
                if top - FLOOR[0] < .05:
                    continue
                a0, a1 = (s0, s1) if (d[0] + d[1]) > 0 else (1 - s1, 1 - s0)
                q = (r[0] + (r[2] - r[0]) * a0, r[1], r[0] + (r[2] - r[0]) * a1, r[3]) if d[0] else (r[0], r[1] + (r[3] - r[1]) * a0, r[2], r[1] + (r[3] - r[1]) * a1)
                ctx.col(q, FLOOR[0], top, 'stair', 'wood')
    # rails along every open side of flights and landings
    allr = [p['rect'] for p in P]

    def interior(x, z, skip):
        return any(r is not skip and r[0] + .001 < x < r[2] - .001 and r[1] + .001 < z < r[3] - .001 for r in allr)
    for p in P:
        r, d = p['rect'], p['dir']
        edges = [(r[0], r[1], r[2], r[1], 0, -1), (r[0], r[3], r[2], r[3], 0, 1), (r[0], r[1], r[0], r[3], -1, 0), (r[2], r[1], r[2], r[3], 1, 0)]
        for ax, az, bx, bz, nx, nz in edges:
            if d and abs(nx * d[0] + nz * d[1]) > .5:
                continue                               # ends of a flight
            if near_wall(ax, az, bx, bz, walls0):
                continue
            # cut the parts that touch another stair part
            pieces = [(0.0, 1.0)]
            for q in ([] if d else allr):
                if q is r:
                    continue
                L_ = math.hypot(bx - ax, bz - az)
                if nx:
                    if not q[0] - .02 <= ax <= q[2] + .02:
                        continue
                    lo, hi = (q[1] - az) / L_, (q[3] - az) / L_
                else:
                    if not q[1] - .02 <= az <= q[3] + .02:
                        continue
                    lo, hi = (q[0] - ax) / L_, (q[2] - ax) / L_
                pieces = [(u, v) for a_, b_ in pieces for u, v in ((a_, min(b_, lo)), (max(a_, hi), b_)) if v - u > .08]
            for t0, t1 in pieces:
                x0, z0, x1, z1 = ax + (bx - ax) * t0, az + (bz - az) * t0, ax + (bx - ax) * t1, az + (bz - az) * t1
                # sloped rail follows the ramp, a bit inside of the edge
                x0, x1, z0, z1 = x0 - nx * .04, x1 - nx * .04, z0 - nz * .04, z1 - nz * .04
                ya, yb = ramp_h(p, x0, z0), ramp_h(p, x1, z1)
                out['rails'].append(dict(ax=r3(x0), az=r3(z0), ay=r3(ya), bx=r3(x1), bz=r3(z1), by=r3(yb)))
                n = 1 if not d else 5
                for i in range(n):
                    a, b = i / n, (i + 1) / n
                    h0, h1 = ya + (yb - ya) * a, ya + (yb - ya) * b
                    if min(h0, h1) - FLOOR[0] < .12 and d:
                        continue
                    xa, xb = sorted((x0 + (x1 - x0) * a, x0 + (x1 - x0) * b))
                    za, zb = sorted((z0 + (z1 - z0) * a, z0 + (z1 - z0) * b))
                    ctx.col((xa - (.03 if nx else 0), za - (.03 if nz else 0), xb + (.03 if nx else 0), zb + (.03 if nz else 0)),
                            min(h0, h1), max(h0, h1) + .9, 'rail', 'wood')
    # guard rail around the stairwell on the upper level
    y = FLOOR[1]
    (tx, tz), td = st['top']
    for (ax, az), (bx, bz) in merge_edges(union_edges(st['holes'])):
        segs = [(ax, az, bx, bz)]
        horiz = abs(az - bz) < 1e-6
        if (td[0] == 0) == horiz and abs((tz - az) if horiz else (tx - ax)) < .02:
            c = tx if horiz else tz
            p, q = sorted((ax, bx) if horiz else (az, bz))
            segs = []
            for u, v in ((p, c - SW / 2), (c + SW / 2, q)):
                if v - u > .08:
                    segs.append((u, az, v, az) if horiz else (ax, u, ax, v))
        for x0, z0, x1, z1 in segs:
            if near_wall(x0, z0, x1, z1, walls1):
                continue
            # rail stands just outside of the hole; interior of the hole is on the left of a->b
            dx, dz = bx - ax, bz - az
            ln = math.hypot(dx, dz)
            nx, nz = dz / ln * .04, -dx / ln * .04
            r = (min(x0, x1) + nx - .03, min(z0, z1) + nz - .03, max(x0, x1) + nx + .03, max(z0, z1) + nz + .03)
            out['rails'].append(dict(ax=r3(x0 + nx), az=r3(z0 + nz), ay=y, bx=r3(x1 + nx), bz=r3(z1 + nz), by=y))
            ctx.col(r, y, y + .95, 'rail', 'wood')
            ctx.solid[1].append(r + ('rail',))
    for h in st['holes']:
        ctx.solid[1].append(tuple(h) + ('hole',))
    # free zones and connection points at both ends
    for L, ((x, z), d), s in ((0, st['bottom'], -1), (1, st['top'], 1)):
        dx, dz = d[0] * s, d[1] * s
        far = .85
        q = (x + dx * far, z + dz * far)
        px, pz = (SW / 2, 0) if d[1] else (0, SW / 2)
        ctx.keep[L].append((min(x, q[0]) - px, min(z, q[1]) - pz, max(x, q[0]) + px, max(z, q[1]) + pz))
        cx, cz = x + dx * .42, z + dz * .42
        ctx.points[L].append(([k for (k, l), rm in ctx.rooms.items() if l == L and any(r[0] < cx < r[2] and r[1] < cz < r[3] for r in rm['rects'])], cx, cz, SW))
    st['bottom_pt'] = st['bottom']
    B['stairs'].append(out)


def merge_edges(edges):
    nxt = {a: b for a, b in edges}
    out, seen = [], set()
    for a, b in edges:
        prev = [p for p, q in edges if q == a]
        if prev and any((p[0] == a[0] == b[0]) or (p[1] == a[1] == b[1]) for p in prev):
            continue
        e = b
        while e in nxt and ((nxt[e][0] == e[0] == a[0]) or (nxt[e][1] == e[1] == a[1])):
            e = nxt[e]
        if (a, e) not in seen:
            seen.add((a, e))
            out.append((a, e))
    return out


def out_rect(c, s, n, w, d):
    """rect of size w (along the wall) x d (outwards) standing on the wall face c, centred at s"""
    if n[1]:
        z0, z1 = sorted((c, c + n[1] * d))
        return (s - w / 2, z0, s + w / 2, z1)
    x0, x1 = sorted((c, c + n[0] * d))
    return (x0, s - w / 2, x1, s + w / 2)


def rail_sides(rect, n, gap=None, inset=.06):
    """rail segments on the three free sides; gap=(s, width) is left open on the outer side"""
    x0, z0, x1, z1 = rect
    i = inset
    if n[1]:
        zi, zo = (z0, z1 - i) if n[1] > 0 else (z1, z0 + i)
        segs = [(x0 + i, zi, x0 + i, zo), (x1 - i, zi, x1 - i, zo)]
        outer = (x0 + i, x1 - i)
        mk = lambda a, b: (a, zo, b, zo)
    else:
        xi, xo = (x0, x1 - i) if n[0] > 0 else (x1, x0 + i)
        segs = [(xi, z0 + i, xo, z0 + i), (xi, z1 - i, xo, z1 - i)]
        outer = (z0 + i, z1 - i)
        mk = lambda a, b: (xo, a, xo, b)
    if gap:
        for a, b in ((outer[0], gap[0] - gap[1] / 2), (gap[0] + gap[1] / 2, outer[1])):
            if b - a > .15:
                segs.append(mk(a, b))
    else:
        segs.append(mk(*outer))
    return segs


def emit_rails(ctx, segs, y, h=.95, surf='wood'):
    for a in segs:
        ctx.col((min(a[0], a[2]) - .04, min(a[1], a[3]) - .04, max(a[0], a[2]) + .04, max(a[1], a[3]) + .04), y, y + h, 'rail', surf)


def balcony_feature(ctx, bl, i):
    w, s, n = bl['_w'], bl['_s'], bl['_n']
    c = w['c'] + (n[0] or n[1]) * EXT / 2
    bw, bd = bl.get('w', 2.6), bl.get('d', 1.3)
    ctr = bl.get('c', s)
    r = out_rect(c, ctr, n, bw, bd)
    y = FLOOR[1]
    segs = rail_sides(r, n)
    ctx.sup(r, y, 'balcony', 1)
    emit_rails(ctx, segs, y, .95, 'metal' if bl.get('mat') == 'iron' else 'glass' if bl.get('mat') == 'glass' else 'wood')
    posts = []
    if bl.get('posts'):
        for sx in (r[0] + .12, r[2] - .12):
            for sz in (r[1] + .12, r[3] - .12):
                if (n[1] and abs(sz - c) < .3) or (n[0] and abs(sx - c) < .3):
                    continue
                posts.append([r3(sx), r3(sz)])
                ctx.circ(sx, sz, .1, 0, y, 'post')
    ctx.balcony_points.append((((r[0] + r[2]) / 2, (r[1] + r[3]) / 2), r))
    if bl.get('chairs', True) and bd >= 1.25 and bw >= 2.4:
        bl['_rect'] = r
    kind = bl.get('kind', 'balcony')
    return dict(kind=kind, level=1, x=r3((r[0] + r[2]) / 2), z=r3((r[1] + r[3]) / 2), w=r3(r[2] - r[0]), d=r3(r[3] - r[1]), y=y, rotY=r3(math.atan2(*n)),
                rails=[[r3(v) for v in q] for q in segs], posts=posts, mat=bl.get('mat', 'wood'), flowers=bl.get('flowers', False), door=f'{ctx.bid}/door_balcony' + (str(i + 1) if i else ''),
                room=f"{ctx.bid}/{bl['room']}")


def porch_feature(ctx, e, sp):
    """porch / veranda in front of an entry"""
    n = e['n']
    along = e['x'] if n[1] else e['z']
    c = (e['z'] if n[1] else e['x']) + (n[0] or n[1]) * EXT / 2
    p = dict(sp.get('porch') or dict(w=1.9, d=1.1, roof='none'))
    pw, pd = p.get('w', 2.4), p.get('d', 1.5)
    ctr = p.get('c', along)
    r = out_rect(c, ctr, n, pw, pd)
    for s in ctx.solid[0]:
        if s[4] == 'wall' and overlap((r[0] + .02, r[1] + .02, r[2] - .02, r[3] - .02), s, .13):
            raise ValueError(f'{ctx.bid}: porch overlaps a wall')
    y = FLOOR[0]
    ctx.sup(r, y, 'porch', 0)
    sw = p.get('stepW', max(1.3, e['w'] + .35))
    outer = c + (n[0] or n[1]) * pd
    st = out_rect(outer, along, n, sw, .36)
    ctx.ramp(st, (-n[0], -n[1]), 0.02, y, 'step', 0)
    segs = rail_sides(r, n, (along, sw)) if p.get('rails') else []
    emit_rails(ctx, segs, y, .9)
    posts = []
    if p.get('roof', 'none') != 'none' or p.get('posts'):
        np_ = p.get('np', 2)
        for i in range(np_):
            t = i / (np_ - 1)
            a = (r[0] + .13 + (r[2] - r[0] - .26) * t) if n[1] else (r[1] + .13 + (r[3] - r[1] - .26) * t)
            o = outer - (n[0] or n[1]) * .13
            if abs(a - along) < e['w'] / 2 + .32 and np_ > 2:
                a = along + math.copysign(e['w'] / 2 + .4, a - along)
            px, pz = (a, o) if n[1] else (o, a)
            posts.append([r3(px), r3(pz)])
            ctx.circ(px, pz, .1, 0, p.get('h', 2.75) + y, 'post')
    ctx.keep_porch = r
    kind = 'veranda' if pw > 4.2 else 'porch'
    f = dict(kind=kind, x=r3((r[0] + r[2]) / 2), z=r3((r[1] + r[3]) / 2), w=r3(r[2] - r[0]), d=r3(r[3] - r[1]), y=y, rotY=r3(math.atan2(*n)), roof=p.get('roof', 'none'),
             roofY=r3(y + p.get('h', 2.75)), posts=posts, rails=[[r3(v) for v in q] for q in segs],
             steps=dict(x=r3((st[0] + st[2]) / 2), z=r3((st[1] + st[3]) / 2), w=r3(sw), d=.36, rotY=r3(math.atan2(*n))), mat=p.get('mat', 'wood'), door=e['door'])
    ctx.grow(st)
    return f


def emit_feature(ctx, f):
    B = ctx.B
    k = f['kind']
    g = {kk: (r3(v) if isinstance(v, float) else v) for kk, v in f.items() if not kk.startswith('_')}
    B['features'].append(g)
    if 'w' in f and 'd' in f and k not in ('dormer', 'solar'):
        r = (f['x'] - f['w'] / 2, f['z'] - f['d'] / 2, f['x'] + f['w'] / 2, f['z'] + f['d'] / 2)
        if k in ('garagebox', 'annex'):
            ctx.col(r, 0, f['h'], k, 'wood')
            ctx.grow(r)
        elif k == 'chimney' and f.get('mode') == 'wall':
            ctx.col(r, 0, 6.0, k, 'stone')
            ctx.grow(r)
        elif k == 'bay':
            ctx.col(r, 0, f.get('y0', .5) + f['h'], k, 'stone')
            ctx.grow(r)
        elif k == 'cellarhatch':
            ctx.col(r, 0, .5, k, 'wood')
            ctx.grow(r)
        elif k in ('porch', 'veranda'):
            ctx.grow(r)
        elif k == 'pergola':
            for px, pz in f['posts']:
                ctx.circ(px, pz, .09, 0, f['h'], 'post')
            ctx.grow(r)


# ------------------------------------------------------------------ mirrored / extended house spec

def mirror_x(tp):
    fr = lambda r: (-r[2], r[1], -r[0], r[3])
    rooms = tuple({k: (t, [fr(r) for r in rs]) for k, (t, rs) in lv.items()} for lv in tp['rooms'])
    st = tp['stair']
    parts = [dict(p, rect=fr(p['rect']), dir=(-p['dir'][0], p['dir'][1]) if p['dir'] else None) for p in st['parts']]
    mp = lambda e: ((-e[0][0], e[0][1]), (-e[1][0], e[1][1]))
    stm = dict(st, parts=parts, holes=[fr(h) for h in st['holes']], bottom=mp(st['bottom']), top=mp(st['top']))

    def md(L, d):
        a, b, k, w, h, into = d
        # a hint is an x coordinate when the shared wall runs along x
        ra, rb = tp['rooms'][L][a][1], tp['rooms'][L][b][1]
        along_x = any(abs(p[3] - q[1]) < 1e-3 or abs(p[1] - q[3]) < 1e-3 for p in ra for q in rb
                      if min(p[2], q[2]) - max(p[0], q[0]) > .5 and min(p[2], q[2]) + .3 > h > max(p[0], q[0]) - .3)
        return (a, b, k, w, -h if along_x else h, into)
    return dict(rooms=rooms, stair=stm, doors=tuple([md(L, d) for d in tp['doors'][L]] for L in range(2)),
                entry=(tp['entry'][0], -tp['entry'][1]), balc=(tp['balc'][0], -tp['balc'][1]))


def room_side(rooms, key, side, W, D):
    """outer rect of a room that touches the given facade -> (line coordinate, lo, hi)"""
    hx, hz = W / 2 - EXT / 2, D / 2 - EXT / 2
    for r in rooms[key][1]:
        if side == 'front' and abs(r[3] - hz) < .01:
            return hz, r[0], r[2]
        if side == 'back' and abs(r[1] + hz) < .01:
            return -hz, r[0], r[2]
        if side == 'left' and abs(r[0] + hx) < .01:
            return -hx, r[1], r[3]
        if side == 'right' and abs(r[2] - hx) < .01:
            return hx, r[1], r[3]
    raise ValueError(f'{key} does not touch {side}')


NV = dict(front=(0, 1), back=(0, -1), left=(-1, 0), right=(1, 0))


def ext_rect(c, side, lo, hi, depth):
    n = NV[side]
    if n[1]:
        a, b = sorted((c, c + n[1] * depth))
        return (lo, a, hi, b)
    a, b = sorted((c, c + n[0] * depth))
    return (a, lo, b, hi)
