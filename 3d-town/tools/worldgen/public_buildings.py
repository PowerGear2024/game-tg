"""12 public buildings with purpose-built interiors and work stations."""
import math
import random

from furnish import (ACT, CAT, Furnisher, Home, I, Theme, desk_group, g, kitchen_run, on_top, single, table_group)
from plans import CLEAR_H, EXT, FLOOR, PI, compile_spec, r3, stair_parts, RUN, SW, UL, UW

R, LFT, BK = PI / 2, -PI / 2, PI      # facing +x, -x, -z


def paint(floor='wood', fc='#a5713f', wall='#efdcb6', **over):
    def f(t, key, L):
        if key in over:
            return over[key]
        if t == 'bath':
            return 'tile', '#dfe7e8', '#cfe3e6'
        if t == 'kitchen':
            return 'tile', '#d9d2c2', '#f1e6cc'
        if t in ('storage', 'workshop', 'barn', 'greenhouse'):
            return 'stone', '#a79f90', '#d8c8a8'
        return floor, fc, wall
    return f


def style(family, wall, base, wc, tc, roof, ridge, pitch, mat, rc, door, win, shut=None, over=.5, **k):
    return dict(family=family, wall=wall, wallBase=base, wallColor=wc, trimColor=tc, roof=roof, roofRidge=ridge, roofPitch=pitch, roofMat=mat, roofColor=rc, overhang=over, doorColor=door,
                shutters=bool(shut), shutterColor=shut or tc, windowStyle=win, **k)


def work(label, job, anim, *more):
    return ('work', label, ['work', 'job:' + job, 'anim:' + anim, *more])


class Pub:
    def __init__(s, bid, W, D, rooms, doors, st, stair=None, entry=None, extra=(), names=None, pal=None, feats=(), balc=(), win=None, theme=None, seed=0, flowers=0):
        s.hx, s.hz = W / 2 - EXT / 2, D / 2 - EXT / 2
        sp = dict(id=bid, W=W, D=D, rooms=rooms, doors=doors if len(doors) == len(rooms) else tuple(list(doors) + [[]] * (len(rooms) - len(doors))), stair=stair, style=st,
                  pal=dict(room=pal or paint()), names=names or {}, features=[dict(f) for f in feats], balconies=[dict(b) for b in balc], entries=[entry, *extra], win=win or {},
                  flowerboxes=flowers, innerDoor='#a9713f')
        s.ctx = compile_spec(sp)
        s.F = Furnisher(s.ctx, Theme(public=True, **(theme or {})), seed)
        s.H = Home(s.F, {})
        s.r = s.F.rooms
        s.bid = bid
        s.customer = []

    def row(s, r, kinds, x, z, rot=0.0, **o):
        """a row of pieces side by side along local x, starting at (x,z) = left end, back or centre line as is"""
        out = []
        for k in kinds:
            oo = dict(o)
            if isinstance(k, tuple):
                k, e = k
                oo.update(e)
            w = CAT[k]['w']
            c, sn = math.cos(rot), math.sin(rot)
            out.append(r.put(k, x + w / 2 * c, z - w / 2 * sn, rot, **oo))
            x, z = x + w * c, z - w * sn
        return out

    def desk(s, r, x, z, rot, job, label='Работать за столом', comp=True, lamp=True, item='desk', id=None, zones=()):
        d = I(item, x, z, rot, act=work(label, job, 'type'), id=id)
        its = [d]
        sn, c = math.sin(rot), math.cos(rot)
        dep = CAT[item]['d'] / 2
        if comp:
            its.append(I('computer', x - sn * .1, z - c * .1, rot, y=d.h, on=d, act=None))
        if lamp:
            its.append(I('table_lamp', x + c * .48 - sn * .12, z - sn * .48 - c * .12, rot, y=d.h, on=d))
        its.append(I('office_chair', x + sn * (dep + .28), z + c * (dep + .28), rot + PI if rot <= 0 else rot - PI, seat_of=d))
        return r.put(its, None, None)

    def till(s, r, kind, x, z, rot, job, label='Работать за кассой', shop=True, zc=.72, anim='sell', **o):
        """counter with the clerk behind (local -z) and customers in front"""
        d = CAT[kind]['d'] / 2
        got = r.put(kind, x, z, rot, act=work(label, job, anim), at=(o.pop('ax', 0), -(d + .34)), **o)
        if got and shop:
            s.customer.append((r, got[0], shop if isinstance(shop, str) else 'Купить'))
        return got

    def plants(s, r, n, kind='plant_big'):
        for _ in range(n):
            r.wall(single(kind), 'corner', tries=6)

    def lamps(s, r, nx=2, nz=1, kind='ceiling_lamp'):
        x0, z0, x1, z1 = r.box
        for i in range(nx):
            for j in range(nz):
                x, z = x0 + (x1 - x0) * (i + .5) / nx, z0 + (z1 - z0) * (j + .5) / nz
                if any(w[4] in ('hole', 'stair') and w[0] - .3 < x < w[2] + .3 and w[1] - .3 < z < w[3] + .3 for w in r.solids):
                    continue
                if not any(q[0] + .4 < x < q[2] - .4 and q[1] + .4 < z < q[3] - .4 for q in r.rects):
                    continue
                it = I(kind, r3(x), r3(z), y=CLEAR_H - CAT[kind]['h'])
                r.flats.append(it)

    def wc(s, r, shower=False):
        if shower:
            r.wall(single('shower', .5, own=True), 'corner', tries=30) or s.F.fail(f'{r.key}: shower')
        r.wall(single('toilet', .5), 'corner', tries=40) or s.F.fail(f'{r.key}: toilet')
        r.wall(g([I('bath_sink', 0, .24), I('mirror', 0, .03, y=1.1, h=.9)], [(-.3, .5, .3, 1.0)]), 'any', tries=30) or r.wall(single('bath_sink'), 'any', tries=60) or s.F.fail(f'{r.key}: sink')
        r.wall(g([I('towel_rail', 0, .06, y=.9)]), 'any', gap=0, tries=5)
        s.H.ceiling(r)

    def deco(s, r, pics=2, plants=1, curtains=True, lamp=(1, 1), clock=False, kind='ceiling_lamp'):
        s.plants(r, plants)
        if clock:
            r.wall(g([I('clock_wall', 0, .03, y=1.85)]), 'center', gap=0)
        s.H.pictures(r, pics)
        if curtains:
            s.H.curtains(r)
        if lamp:
            s.lamps(r, *lamp, kind)

    def dining_set(s, r, kind, x, z, n, rot=0.0, tags=('cafe',), rug=False, pend=True):
        its, _ = r.group_at(table_group(kind, n, pend, rug), x, z, rot)
        for i in its:
            if i.kind == 'chair':
                i.opts['tags'] = list(tags)
        return r.put(its, None, None)

    def done(s, name, kind, comfort=4):
        F, ctx = s.F, s.ctx
        F.finish()
        B = ctx.B
        import houses
        houses.exterior_lights(ctx)
        n = 0
        for r, it, label in s.customer:
            n += 1
            cand = []
            d = it.d / 2
            sol = r.solve([], [])
            for dx in (0, .3, -.3, .6, -.6, .8, -.8):
                from plans import loc2w
                x, z = loc2w(it.x, it.z, it.rot, dx, d + .36)
                if r.dist_at(r.D, x, z) >= .275:
                    cand.append((x, z))
            if not cand:
                F.fail(f'{r.key}: no customer place at {it.id}')
                continue
            x, z = cand[0]
            iid = f'{s.bid}/shop_{n}'
            rot = r3(it.rot + PI if it.rot <= 0 else it.rot - PI)
            B['interact'].append(dict(id=iid, kind='shop', label=label, b=s.bid, level=r.level, room=f'{s.bid}/{r.key}', x=r3(x), y=r.y, z=r3(z), rotY=rot, ref=iid,
                                      slots=[dict(x=r3(x), y=r.y, z=r3(z), rotY=rot, pose='stand')], tags=['shop', 'shop:' + s.bid]))
        out = dict(id=s.bid, number=0, address=name, name=name, kind=kind, access='public', owners=[], x=0, z=0, rotY=0, w=B['w'], d=B['d'], comfort=comfort,
                   rooms_count=sum(len(l['rooms']) for l in B['levels']), floors_count=len(B['levels']), condition=random.Random(s.bid).randrange(80, 100), style=ctx.sp['style'])
        out.update({k: B[k] for k in ('levels', 'doors', 'stairs', 'features', 'furniture', 'lights', 'supports', 'colliders', 'interact')})
        return out, ctx, F


def sign(text, D, x=0.0, y=2.95, w=3.0, h=.62):
    return dict(kind='signboard', x=x, y=y, z=D / 2 + .1, rotY=0.0, w=w, h=h, text=text)


def canopy(x, w, D, d=1.1, y=2.55):
    return dict(kind='canopy', x=x, z=D / 2 + d / 2, w=w, d=d, y=y, side='front')


# ---------------------------------------------------------------- shop

def pub_shop(seed):
    W, D = 13.0, 10.0
    hx, hz, zb = W / 2 - .11, D / 2 - .11, -1.9
    rooms = (dict(floor=('shop_floor', [(-hx, zb, hx, hz)]), storage=('storage', [(-hx, -hz, .4, zb)]), office=('office', [(.4, -hz, 4.0, zb)]), bath=('bath', [(4.0, -hz, hx, zb)])),)
    doors = ([('floor', 'storage', 'door', .95, -3.0, 'storage'), ('floor', 'office', 'door', .95, 2.0, 'office'), ('office', 'bath', 'door', .9, -2.7, 'bath')],)
    p = Pub('pub_shop', W, D, rooms, doors, style('country', 'timber', 'stone', '#f2dfb5', '#6f4426', 'hip', 'x', 40, 'tile', '#b9452e', '#7a4a28', 'grid', None, .6, awning=dict(color='#c93f36', color2='#fbf3e0'),
                                                   sign='МАГАЗИН'),
            entry=dict(room='floor', x=0, side='front', w=1.4, style='double', porch=dict(w=3.0, d=1.3, roof='none', mat='stone')),
            extra=[dict(room='storage', x=-5.0, side='back', w=1.0, name='back', style='plank', porch=dict(w=1.6, d=.9))], names=dict(floor='Торговый зал', storage='Склад', office='Комната продавца'),
            pal=paint('wood', '#b07a45', '#f0dfba'), feats=[sign('МАГАЗИН', D), canopy(-3.9, 3.9, D), canopy(3.9, 3.9, D), dict(kind='chimney', mode='roof', x=3.5, z=-2.0, w=.8, d=.8, h=.9, mat='brick')],
            win={('floor', 0, 'front'): dict(w=1.7, h=1.6, sill=.6, n=4)}, theme=dict(wood='#b07a45', wood2='#6f4426', accent='#c93f36'), seed=seed)
    f, st, of = p.r['floor'], p.r['storage'], p.r['office']
    p.till(f, 'cash_desk', 4.5, 2.5, LFT, 'seller', 'Работать на кассе')
    sell = work('Раскладывать товар', 'seller', 'pickup')
    for x in (-5.45, -1.55, .1):
        f.put('shop_shelf', x, zb + .06 + .27, 0.0, act=sell)
    for x in (3.75, 5.2):
        f.put('shop_fridge', x, zb + .06 + .37, 0.0, act=work('Заполнить холодильник', 'seller', 'pickup'))
    for z in (.45, 2.75):
        for x in (-4.3, -2.7):
            f.put('shop_shelf', x, z + .255, 0.0, act=sell)
            f.put('shop_shelf', x, z - .255, PI, act=sell)
    for x, z in ((-5.99, 1.2), (-5.99, 1.85), (-5.99, 2.5)):
        f.put('crate', x, z, R, variant=1)
    for _ in range(2):
        f.wall(single('barrel'), 'corner', tries=20)
    f.wall(single('plant_big'), 'corner', tries=20)
    p.deco(f, 1, 0, False, (3, 2), clock=True)
    car = work('Разбирать ящики', 'seller', 'carry')
    for x in (-5.0 + 1.35, -1.95):
        st.wall(single('parcel_shelf', .5), 'any', tries=20)
    st.put('work_table', -2.0, -3.4, 0.0, act=car)
    for k in ('crate', 'crate', 'crate', 'barrel', 'feed_sack'):
        st.wall(single(k, 0, act=car) if k == 'crate' else single(k), 'corner', tries=20)
    p.lamps(st, 2, 1)
    of.wall(desk_group(True), 'center', tries=20)
    of.wall(single('locker', .5), 'corner')
    of.wall(single('kitchen_sink', .5), 'corner')
    p.deco(of, 1, 1)
    p.wc(p.r['bath'])
    return p.done('Магазин', 'shop')


# ---------------------------------------------------------------- cafe

def pub_cafe(seed):
    W, D = 13.0, 10.4
    hx, hz, zk = W / 2 - .11, D / 2 - .11, -1.6
    rooms = (dict(cafe=('cafe_hall', [(-hx, zk, hx, hz)]), kitchen=('kitchen', [(0.0, -hz, hx, zk)]), storage=('storage', [(-3.3, -hz, 0.0, zk)]), bath=('bath', [(-hx, -hz, -3.3, zk)])),)
    doors = ([('cafe', 'kitchen', 'door', .95, 3.9, 'kitchen'), ('kitchen', 'storage', 'door', .95, -2.6, 'storage'), ('cafe', 'bath', 'door', .95, -4.4, 'bath')],)
    p = Pub('pub_cafe', W, D, rooms, doors, style('european', 'timber', 'stone', '#f6e3bd', '#6b3f22', 'crossgable', 'x', 44, 'tile', '#c4472f', '#3f6f5a', 'grid', '#3f6f5a', .55,
                                                   awning=dict(color='#3f7f5f', color2='#fdf6e4'), sign='КАФЕ «У ФОНТАНА»'),
            entry=dict(room='cafe', x=0, side='front', w=1.4, style='double', porch=dict(w=3.4, d=1.5, roof='gable', mat='stone')),
            extra=[dict(room='kitchen', x=5.6, side='back', w=.95, name='back', style='plank', porch=dict(w=1.6, d=.9))], names=dict(cafe='Зал кафе', kitchen='Кухня кафе', storage='Кладовая'),
            pal=paint('parquet', '#a06a3c', '#f2d9a8', cafe=('parquet', '#a06a3c', '#e9c98f')), feats=[sign('КАФЕ «У ФОНТАНА»', D, w=4.2, y=3.35), canopy(-4.1, 3.9, D), canopy(4.1, 3.9, D),
                                                                                                          dict(kind='chimney', mode='roof', x=3.2, z=-3.4, w=.9, d=.9, h=1.0, mat='brick')],
            win={('cafe', 0, 'front'): dict(w=1.8, h=1.7, sill=.5, n=4)}, theme=dict(wood='#9a6234', wood2='#5c3a22', fabric='#3f6f5a', fabric2='#e9c46a', accent='#c4472f', kitchen='#dfe5e2', top='#8d9296'),
            seed=seed, flowers=1)
    c, k, st = p.r['cafe'], p.r['kitchen'], p.r['storage']
    zc = zk + 1.95
    # bar line, staff behind it
    c.put('display_case', .1, zc, 0.0, act=work('Выставить пирожные', 'waiter', 'sell'), at=(0, -.7))
    q = p.till(c, 'counter', 1.68, zc, 0.0, 'waiter', 'Стоять за стойкой', shop=False)
    p.till(c, 'counter', 3.3, zc, 0.0, 'waiter', 'Стоять за стойкой', shop=False)
    p.till(c, 'cash_desk', 4.92, zc, 0.0, 'waiter', 'Рассчитать гостей', shop='Заказать еду')
    if q:
        c.put([I('coffee_machine', 1.45, zc - .05, PI, y=q[0].h, on=q[0])], None, None)
    for x in (1.2, 2.0, 2.8, 3.6):
        c.put('bar_stool', x, zc + .52, PI, tags=['cafe'])
    c.put('wine_rack', 1.3, zk + .06 + .19)
    c.put('fridge', 2.4, zk + .06 + .36, 0.0, act=None)
    c.put('kitchen_base', .1, zk + .06 + .31)
    p.dining_set(c, 'round_table', -4.95, 3.4, 3)
    p.dining_set(c, 'round_table', -2.65, 3.3, 3, rot=PI)
    p.dining_set(c, 'round_table', 2.7, 3.3, 3, rot=PI)
    p.dining_set(c, 'round_table', 5.0, 3.45, 3)
    p.dining_set(c, 'dining_table', -4.2, .75, 4)
    p.dining_set(c, 'round_table', -1.55, 1.0, 2, rot=R)
    p.deco(c, 5, 4, True, (3, 1), clock=True, kind='chandelier')
    cook = lambda l, a='cook': work(l, 'cook', a)
    x = .1
    its, zones = kitchen_run(['fridge', 'kitchen_base', 'kitchen_sink', 'kitchen_base', 'stove', 'stove', 'kitchen_base'])
    q = p.H.put_kitchen(k, (its, zones))
    if not q:
        p.F.fail('kitchen run')
    k.put('kitchen_island', 2.0, -2.95, 0.0, act=cook('Резать овощи'), around=True)
    k.wall(single('oven_tall', .4), 'any', tries=20)
    k.wall(single('sink_utility', .4), 'any', tries=20)
    p.lamps(k, 2, 1)
    for a in ('parcel_shelf', 'crate', 'crate', 'barrel', 'feed_sack', 'shop_fridge'):
        st.wall(single(a, .4 if a[0] in 'ps' else 0, act=None), 'corner', tries=20)
    p.lamps(st, 1, 1)
    p.wc(p.r['bath'])
    p.plants(p.r['bath'], 1)
    return p.done('Кафе «У фонтана»', 'cafe', 5)


# ---------------------------------------------------------------- bakery

def pub_bakery(seed):
    W, D = 11.8, 9.8
    hx, hz, zk, xs = W / 2 - .11, D / 2 - .11, .35, 2.7
    rooms = (dict(floor=('shop_floor', [(-hx, zk, hx, hz)]), kitchen=('kitchen', [(-hx, -hz, xs, zk)]), storage=('storage', [(xs, -2.2, hx, zk)]), bath=('bath', [(xs, -hz, hx, -2.2)])),)
    doors = ([('floor', 'kitchen', 'door', .95, -.35, 'kitchen'), ('kitchen', 'storage', 'door', .95, -.9, 'storage'), ('kitchen', 'bath', 'door', .9, -3.4, 'bath')],)
    p = Pub('pub_bakery', W, D, rooms, doors, style('european', 'plaster', 'brick', '#f3cf9a', '#7a4526', 'halfhip', 'x', 48, 'tile', '#9e4a2e', '#8a4a26', 'arched', '#a8522f', .55,
                                                     awning=dict(color='#e0a23c', color2='#fff6e2'), sign='ПЕКАРНЯ'),
            entry=dict(room='floor', x=2.4, side='front', w=1.3, style='double', porch=dict(w=2.6, d=1.3, roof='arched', mat='stone')),
            extra=[dict(room='kitchen', x=1.4, side='back', w=.95, name='back', style='plank', porch=dict(w=1.6, d=.9))], names=dict(floor='Булочная', kitchen='Пекарня', storage='Мучной склад'),
            pal=paint('checker', '#e2c79a', '#f7e2ba'), feats=[sign('ПЕКАРНЯ', D, x=-1.6), canopy(-2.6, 4.4, D), dict(kind='chimney', mode='wall', x=-4.0, z=-D / 2 - .35, w=1.5, d=.7, h=1.2, mat='brick', side='back'),
                                                                 dict(kind='dormer', x=0.0, z=D / 2 - 1.4, rotY=0.0, w=1.5, h=1.2, roof='gable', window='cross')],
            win={('floor', 0, 'front'): dict(w=1.6, h=1.6, sill=.6, n=3)}, theme=dict(wood='#a86a38', wood2='#6b3f22', accent='#e0a23c', kitchen='#efe2c8'), seed=seed, flowers=1)
    f, k, st = p.r['floor'], p.r['kitchen'], p.r['storage']
    zc = zk + 1.95
    f.put('display_case', -3.0, zc, 0.0, act=work('Продавать выпечку', 'baker', 'sell'), at=(0, -.7))
    f.put('display_case', -1.48, zc, 0.0, act=work('Продавать выпечку', 'baker', 'sell'), at=(0, -.7))
    p.till(f, 'cash_desk', .09, zc, 0.0, 'baker', 'Стоять за прилавком')
    for x in (-3.3, -1.95):
        f.put('bread_rack', x, zk + .06 + .27, 0.0, act=work('Раскладывать хлеб', 'baker', 'pickup'))
    f.put('bread_rack', 1.1, zk + .06 + .27, 0.0, act=work('Раскладывать хлеб', 'baker', 'pickup'))
    p.dining_set(f, 'round_table', 4.2, 2.0, 2, rot=R)
    f.wall(single('bench_indoor', .4), 'any', tries=20)
    p.deco(f, 3, 2, True, (3, 1), clock=True, kind='pendant')
    for x in (-4.55, -2.7):
        k.put('bakery_oven', x, -hz + .11 + .57, 0.0, act=work('Печь хлеб', 'baker', 'cook'))
    for x in (-3.9, -2.2):
        k.put('work_table', x, -1.7, 0.0, act=work('Месить тесто', 'baker', 'cook'), around=True)
    k.wall(kitchen_run(['fridge', 'kitchen_sink', 'kitchen_base'], uppers=False), 'any', tries=30) or k.wall(single('kitchen_sink', .5), 'any', tries=30) or p.F.fail('bakery sink')
    k.wall(single('bread_rack', .4, act=work('Раскладывать хлеб', 'baker', 'pickup')), 'any', tries=20)
    p.lamps(k, 2, 1)
    for a in ('feed_sack', 'feed_sack', 'feed_sack', 'parcel_shelf', 'crate', 'barrel'):
        st.wall(single(a, .3 if a[0] == 'p' else 0), 'corner', tries=20)
    p.lamps(st, 1, 1)
    p.wc(p.r['bath'])
    return p.done('Пекарня', 'bakery')


# ---------------------------------------------------------------- clinic

def pub_clinic(seed):
    W, D = 14.4, 10.6
    hx, hz = W / 2 - .11, D / 2 - .11
    a, b, zb = -2.5, 2.7, -1.5
    rooms = (dict(lobby=('lobby', [(a, zb, b, hz)]), ward=('ward', [(-hx, zb, a, hz)]), isolation=('ward', [(-hx, -hz, a, zb)]), office=('office', [(b, .1, hx, hz)]), exam=('office', [(b, -hz, hx, .1)]),
                  storage=('storage', [(a, -hz, .3, zb)]), bath=('bath', [(.3, -hz, b, zb)])),)
    doors = ([('lobby', 'ward', 'door', 1.05, 1.6, 'ward'), ('ward', 'isolation', 'door', 1.0, a - .9, 'isolation'), ('lobby', 'office', 'door', 1.0, 2.2, 'office'), ('lobby', 'exam', 'door', 1.0, -.75, 'exam'),
              ('lobby', 'storage', 'door', .9, -1.7, 'storage'), ('lobby', 'bath', 'door', .9, 1.2, 'bath')],)
    p = Pub('pub_clinic', W, D, rooms, doors, style('family', 'plaster', 'stone', '#f5f3ea', '#5f8f8a', 'hip', 'x', 34, 'tile', '#3f7f86', '#3f8f8a', 'grid', None, .55, sign='КЛИНИКА'),
            entry=dict(room='lobby', x=.1, side='front', w=1.5, style='double', porch=dict(w=3.6, d=1.8, roof='gable', mat='stone')),
            names=dict(lobby='Приёмная', ward='Палата', isolation='Изолятор', office='Кабинет врача', exam='Процедурная', storage='Аптечный склад'),
            pal=paint('tile', '#dfe6e2', '#e4efe9', ward=('tile', '#dbe6ea', '#dcebf0'), office=('tile', '#e3e2d6', '#eae6d2')),
            feats=[sign('КЛИНИКА', D, y=3.3, w=3.0), dict(kind='flag', x=-4.6, y=3.4, z=D / 2 + .15, rotY=0.0, color='#d84a4a'), dict(kind='solar', x=0.0, z=-2.6, count=6)],
            theme=dict(wood='#d9c6a2', wood2='#8d9a94', fabric='#5f9a94', fabric2='#e8efe9', accent='#d85a52', bed='#a9d0cf', curtain='#bfe0dc'), seed=seed, flowers=1)
    l, w, iso, of, ex = (p.r[k] for k in ('lobby', 'ward', 'isolation', 'office', 'exam'))
    p.till(l, 'reception_desk', .1, 1.0, 0.0, 'nurse', 'Вести запись', shop='Обратиться к врачу', anim='type')
    p.customer.clear()
    l.put('bench_indoor', b - .06 - .24, 4.2, LFT)
    l.put('bench_indoor', a + .06 + .24, 3.9, R)
    l.wall(single('vending', .5), 'any', tries=20)
    l.wall(g([I('notice_board', 0, .05, y=1.1)]), 'any', gap=0)
    p.deco(l, 2, 2, True, (1, 2), clock=True)
    for i, z in enumerate((-.65, 1.3, 3.25)):
        w.put('hospital_bed', -hx + .11 + 1.04, z + .15, R, own=True)
        w.put('nightstand', -hx + .11 + .21, z + .95, R)
    for z in (.32, 2.27):
        pass
    w.wall(single('iv_stand', 0, act=work('Ставить капельницу', 'nurse', 'examine')), 'corner', tries=30) or p.F.fail('iv stand')
    w.wall(single('medicine_cabinet', .5, act=work('Проверить лекарства', 'nurse', 'examine')), 'any', tries=20)
    p.deco(w, 1, 1, True, (1, 2))
    iso.wall(single('hospital_bed', .3, own=True), 'corner', tries=20) or p.F.fail('isolation bed')
    iso.wall(single('medicine_cabinet', .4, act=None), 'any')
    iso.wall(single('sink_utility', .4), 'any')
    p.deco(iso, 1, 1, True)
    p.desk(of, 5.2, hz - .11 - .345, PI, 'doctor', 'Писать назначения')
    of.wall(single('exam_table', .4, act=work('Вести приём', 'doctor', 'examine', 'patient_place')), 'corner', tries=30) or p.F.fail('exam table')
    of.wall(single('medicine_cabinet', .5, act=work('Проверить лекарства', 'doctor', 'examine')), 'any', tries=20)
    of.wall(single('chair', .3), 'any', tries=20)
    of.wall(single('sink_utility', .4), 'any', tries=20)
    p.deco(of, 2, 1)
    ex.wall(single('exam_table', .4, act=work('Вести приём', 'doctor', 'examine')), 'corner', tries=30) or p.F.fail('exam table 2')
    ex.wall(single('medicine_cabinet', .5, act=work('Подготовить лекарства', 'nurse', 'examine')), 'any', tries=20)
    ex.wall(single('sink_utility', .4), 'any', tries=20)
    ex.wall(single('iv_stand', 0, act=None), 'corner', tries=20)
    ex.wall(single('chair', .3), 'any', tries=20)
    p.deco(ex, 1, 1)
    for k in ('parcel_shelf', 'medicine_cabinet', 'crate'):
        p.r['storage'].wall(single(k, .4 if k != 'crate' else 0, act=None), 'any', tries=20)
    p.lamps(p.r['storage'], 1, 1)
    p.wc(p.r['bath'])
    return p.done('Клиника', 'clinic', 4)


# ---------------------------------------------------------------- school

def pub_school(seed):
    W, D = 14.4, 11.2
    hx, hz, zb, xh = W / 2 - .11, D / 2 - .11, -1.7, 2.1
    r0 = dict(hall=('hall', [(xh, zb, hx, hz)]), classroom=('classroom', [(-hx, zb, xh, hz)]), teachers=('office', [(-hx, -hz, -2.55, zb)]), canteen=('dining', [(-2.55, -hz, 3.1, zb)]), bath=('bath', [(3.1, -hz, hx, zb)]))
    r1 = dict(corridor=('corridor', [(xh, zb, hx, hz)]), library=('library', [(-hx, zb, xh, hz)]), art=('workshop', [(-hx, -hz, -.2, zb)]), science=('classroom', [(-.2, -hz, hx, zb)]))
    st = stair_parts('U', hx - .11 - UW, zb + .06 + UL)
    d0 = [('hall', 'classroom', 'door', 1.05, 3.9, 'classroom'), ('classroom', 'teachers', 'door', .95, -3.2, 'teachers'), ('classroom', 'canteen', 'door', .95, .45, 'canteen'), ('hall', 'bath', 'door', .9, 3.8, 'bath')]
    d1 = [('corridor', 'library', 'arch', 1.5, 3.6, None), ('library', 'art', 'door', .95, -1.1, 'art'), ('corridor', 'science', 'door', .95, 3.3, 'science')]
    p = Pub('pub_school', W, D, (r0, r1), (d0, d1), style('family', 'brick', 'stone', '#c06a48', '#fbf1dc', 'hip', 'x', 36, 'tile', '#6d4038', '#2f5f7a', 'grid', None, .5, sign='ШКОЛА'), stair=st,
            entry=dict(room='hall', x=xh + 1.25, side='front', w=1.5, style='double', porch=dict(w=3.4, d=1.9, roof='gable', mat='stone', c=xh + 1.4)),
            names=dict(hall='Вестибюль', classroom='Класс', teachers='Учительская', canteen='Столовая', library='Библиотека', art='Кружок рисования', science='Класс природы', corridor='Рекреация'),
            pal=paint('parquet', '#b98450', '#e9e2bf', classroom=('parquet', '#b98450', '#cfe0c4'), science=('parquet', '#b98450', '#c9dbe6'), art=('wood', '#b98450', '#f2d8bd'), library=('parquet', '#a8713f', '#ead6ac')),
            feats=[sign('ШКОЛА', D, x=xh + 1.4, y=3.45, w=2.6), dict(kind='belltower', x=0.0, z=0.0, w=1.8, d=1.8, h=2.2, roof='pyramid', clock=False), dict(kind='flag', x=-6.2, y=4.2, z=D / 2 + .15, rotY=0.0, color='#3f7fc0')],
            win={('classroom', 0, 'front'): dict(w=1.5, h=1.6, sill=.9, n=4), ('library', 1, 'front'): dict(w=1.5, h=1.5, sill=.9, n=4), ('classroom', 0, 'left'): 0, ('science', 1, 'right'): 0}, theme=dict(wood='#c08a50', wood2='#7a5230', fabric='#4f7fa5', fabric2='#f0c65a', accent='#d8553f'), seed=seed, flowers=1)
    h, c, t, cn = p.r['hall'], p.r['classroom'], p.r['teachers'], p.r['canteen']
    c.put('blackboard', -hx + .11 + .05, 2.95, R, y=.85, act=work('Вести урок у доски', 'teacher', 'teach'), at=(-.7, .42))
    p.desk(c, -5.3, .45, LFT, 'teacher', 'Проверять тетради', comp=False, lamp=False, item='teacher_desk')
    td = next((i for i in c.items if i.kind == 'teacher_desk'), None)
    if td:
        c.put([I('globe', td.x, td.z - .5, R, y=td.h, on=td, act=None)], None, None)
    for x in (-3.6, -1.75, .1):
        for z in (.0, 1.8, 3.6):
            d = I('school_desk', x, z, R, act=('sit', 'Сесть за парту', ['pupil']))
            c.put([d, I('chair', x + .5, z, LFT, seat_of=d)], None, None)
    c.wall(single('bookshelf', .4), 'clear', tries=20)
    c.wall(g([I('notice_board', 0, .05, y=1.1)]), 'any', gap=0, tries=10)
    p.deco(c, 3, 1, True, (3, 2), clock=True)
    for x in (2.6, 3.1):
        pass
    for k in ('locker', 'locker', 'locker', 'locker', 'coat_rack', 'bench_indoor'):
        h.wall(single(k, .3, act=None) if k == 'locker' else single(k, .3), 'any', tries=20, near=(3.4, 4.8))
    p.deco(h, 2, 1, True, (2, 2))
    p.desk(t, -hx + .11 + .345, -3.7, R, 'teacher', 'Готовить уроки')
    for k in ('bookshelf', 'bookshelf', 'armchair', 'dresser'):
        t.wall(single(k, .4), 'any', tries=20)
    p.deco(t, 2, 1)
    p.dining_set(cn, 'dining_table', -1.0, -3.85, 4, rot=R, tags=('canteen',), pend=False)
    p.dining_set(cn, 'round_table', 1.9, -4.2, 2, rot=R, tags=('canteen',), pend=False)
    p.deco(cn, 2, 1, True, (2, 1))
    p.wc(p.r['bath'])
    lib, art, sci, co = p.r['library'], p.r['art'], p.r['science'], p.r['corridor']
    for x in (-5.0, -2.6):
        t_ = I('reading_table', x, 2.6, 0.0)
        lib.put([t_] + [I('chair', x + dx, 2.6 + dz, r_) for dx in (-.45, .45) for dz, r_ in ((.68, PI), (-.68, 0.0))], None, None)
    for x in (-5.9, -4.25, .2):
        lib.put('library_shelf', x, zb + .06 + .22, 0.0)
    for z in (0.4,):
        lib.put('library_shelf', -4.2, z + .205, 0.0)
        lib.put('library_shelf', -4.2, z - .205, PI)
    lib.wall(single('armchair', .3), 'corner', tries=10)
    lib.wall(single('sofa', .5), 'any', tries=20)
    p.deco(lib, 2, 2, True, (3, 2))
    for k in ('easel', 'easel', 'easel'):
        art.wall(single(k, .4), 'any', tries=20)
    t_ = I('work_table', -4.0, -3.8, 0.0)
    art.put([t_, I('stool', -4.4, -3.12, PI), I('stool', -3.6, -3.12, PI)], None, None)
    art.wall(single('dresser', .4), 'any')
    p.deco(art, 3, 1, True, (2, 1))
    sci.put('blackboard', hx - .11 - .05, -3.7, LFT, y=.85, act=work('Рассказывать о природе', 'teacher', 'teach'), at=(-.6, .42))
    for x in (1.25, 3.05, 4.85):
        d = I('school_desk', x, -4.55, LFT, act=('sit', 'Сесть за парту', ['pupil']))
        sci.put([d, I('chair', x - .5, -4.55, R, seat_of=d)], None, None)
    sci.wall(single('aquarium', .4), 'any', tries=10)
    sci.wall(single('telescope', .3), 'corner', tries=10)
    p.deco(sci, 1, 1, True, (2, 1))
    co.wall(single('bench_indoor', .4), 'any', tries=10)
    p.deco(co, 2, 2, True, (1, 1))
    return p.done('Школа', 'school', 4)


# ---------------------------------------------------------------- garage

def pub_garage(seed):
    W, D = 14.6, 10.8
    hx, hz, xo = W / 2 - .11, D / 2 - .11, 3.2
    rooms = (dict(shop=('workshop', [(-hx, -hz, xo, hz)]), office=('office', [(xo, .7, hx, hz)]), storage=('storage', [(xo, -2.6, hx, .7)]), bath=('bath', [(xo, -hz, hx, -2.6)])),)
    doors = ([('shop', 'office', 'door', .95, 1.7, 'office'), ('shop', 'storage', 'door', 1.0, -1.2, 'storage'), ('shop', 'bath', 'door', .9, -3.5, 'bath')],)
    p = Pub('pub_garage', W, D, rooms, doors, style('terrace', 'brick', 'none', '#a85a42', '#e9ddc4', 'shed', 'z', 12, 'metal', '#4a5560', '#d8932e', 'plain', None, .45, sign='АВТОСЕРВИС'),
            entry=dict(room='office', x=5.2, side='front', w=1.05, style='glass', porch=dict(w=2.2, d=1.2, roof='flat', mat='stone')),
            extra=[dict(room='shop', x=-2.1, side='front', w=2.6, name='gate', style='double', porch=dict(w=3.6, d=1.4, roof='none', mat='stone', stepW=3.2))],
            names=dict(shop='Ремонтный цех', office='Контора', storage='Склад запчастей'), pal=paint('tile', '#b9b4a8', '#dfd3b8', shop=('stone', '#9d978b', '#cdbf9f')),
            feats=[sign('АВТОСЕРВИС', D, x=-2.1, y=3.25, w=4.4), dict(kind='solar', x=-2.0, z=-1.5, count=8), dict(kind='annex', x=-W / 2 - .8, z=-2.0, w=1.6, d=3.0, h=2.2, side='left', roof='shed', mat='metal')],
            theme=dict(wood='#8d6a45', wood2='#4b4f55', fabric='#5a6570', accent='#e0932e'), seed=seed)
    s, of, st = p.r['shop'], p.r['office'], p.r['storage']
    fix = work('Чинить машину', 'mechanic', 'repair')
    s.put('car_lift', -4.9, -.7, 0.0, act=fix, around=True, ap=[(1.55, .6), (1.55, -.6)])
    s.put('car_lift', .35, -.7, 0.0, act=fix, around=True, ap=[(-1.55, .6), (-1.55, -.6)])
    s.put('workbench', -5.2, -hz + .11 + .395, 0.0, act=work('Работать за верстаком', 'mechanic', 'hammer'))
    s.put('workbench', -2.2, -hz + .11 + .395, 0.0, act=work('Работать за верстаком', 'mechanic', 'hammer'))
    s.put('tool_cabinet', -3.72, -hz + .11 + .27, 0.0, act=work('Искать инструмент', 'mechanic', 'pickup'))
    s.put('tool_cabinet', -.4, -hz + .11 + .27, 0.0, act=work('Искать инструмент', 'mechanic', 'pickup'))
    s.put('tire_stack', -6.7, 4.8, PI, act=work('Переложить шины', 'driver', 'carry'))
    s.put('tire_stack', -5.95, 4.8, PI, act=work('Переложить шины', 'driver', 'carry'))
    s.put('tire_stack', 2.7, 4.8, PI, act=work('Переложить шины', 'driver', 'carry'))
    s.wall(single('barrel'), 'corner', tries=20)
    s.wall(single('sink_utility', .4), 'any', tries=20)
    s.wall(single('anvil', .3), 'any', tries=20)
    p.deco(s, 1, 0, False, (3, 2), clock=True)
    d = p.till(of, 'counter', 5.2, 2.75, 0.0, 'mechanic', 'Принять заказ', shop='Заказать ремонт')
    p.desk(of, 6.7, 1.55, LFT, 'driver', 'Заполнить путевой лист')
    of.wall(single('bench_indoor', .4), 'any', tries=20)
    of.wall(single('vending', .5), 'any', tries=20)
    p.deco(of, 2, 1, True, clock=True)
    for k in ('parcel_shelf', 'parcel_shelf', 'tire_stack', 'crate', 'crate'):
        st.wall(single(k, .4 if k[0] == 'p' else 0, act=None), 'any', tries=20)
    p.lamps(st, 1, 1)
    p.wc(p.r['bath'], True)
    return p.done('Автосервис', 'garage', 3)


# ---------------------------------------------------------------- tram depot (big city only: not part of the old quarter)


def pub_tramdepot(seed):
    W, D = 16.4, 12.4
    hx, hz, xo = W / 2 - .11, D / 2 - .11, 3.0
    rooms = (dict(shop=('workshop', [(-hx, -hz, xo, hz)]), office=('office', [(xo, .9, hx, hz)]), storage=('storage', [(xo, -3.2, hx, .9)]), bath=('bath', [(xo, -hz, hx, -3.2)])),)
    doors = ([('shop', 'office', 'door', .95, 2.2, 'office'), ('shop', 'storage', 'door', 1.0, -1.6, 'storage'), ('shop', 'bath', 'door', .9, -4.4, 'bath')],)
    p = Pub('pub_tramdepot', W, D, rooms, doors, style('terrace', 'brick', 'none', '#9c5140', '#efe3cb', 'shed', 'z', 10, 'metal', '#3f4d57', '#2f5f4a', 'plain', None, .45, sign='ТРАМВАЙНОЕ ДЕПО'),
            entry=dict(room='office', x=5.6, side='front', w=1.05, style='glass', porch=dict(w=2.2, d=1.2, roof='flat', mat='stone')),
            extra=[dict(room='shop', x=-2.6, side='front', w=3.0, name='gate', style='double', porch=dict(w=4.2, d=1.4, roof='none', mat='stone', stepW=3.6))],
            names=dict(shop='Вагонный зал', office='Диспетчерская', storage='Склад запчастей'), pal=paint('tile', '#b9b4a8', '#dfd3b8', shop=('stone', '#9d978b', '#cdbf9f')),
            feats=[sign('ТРАМВАЙНОЕ ДЕПО', D, x=-2.6, y=3.25, w=5.2), dict(kind='solar', x=-2.0, z=-2.0, count=8)],
            theme=dict(wood='#8d6a45', wood2='#4b4f55', fabric='#4f6672', accent='#c23a2c'), seed=seed)
    s, of, st, job = p.r['shop'], p.r['office'], p.r['storage'], 'transport_driver'
    s.put('tram_cab', -2.6, -.55, 0.0, act=work('Готовить вагон', job, 'examine'), around=True, ap=[(-1.5, 2.3), (1.5, 2.3), (-1.5, -1.8), (1.5, -1.8), (0, 3.9)])
    s.put('workbench', -7.3 + .11 + .395 - .25, -2.0, R, act=work('Работать за верстаком', job, 'hammer'))
    s.put('tool_cabinet', -hx + .11 + .27, -.2, R, act=work('Искать инструмент', job, 'pickup'))
    s.put('workbench', .7, -hz + .11 + .395, 0.0, act=work('Работать за верстаком', job, 'hammer'))
    s.put('tool_cabinet', 2.25, -hz + .11 + .27, 0.0, act=work('Искать инструмент', job, 'pickup'))
    s.wall(single('locker', .4), 'any', tries=20)
    s.wall(single('locker', .4), 'any', tries=20)
    s.wall(single('sink_utility', .4), 'any', tries=20)
    s.wall(single('bench_indoor', .4), 'any', tries=20)
    s.wall(single('barrel'), 'corner', tries=20)
    p.deco(s, 1, 0, False, (3, 3), clock=True)
    of.put('route_board', 5.6, .9 + .06 + .05, 0.0, y=1.15, act=work('Сверить расписание', job, 'examine'), at=(0, .9))
    p.till(of, 'counter', 5.6, 3.3, 0.0, job, 'Выдать путевой лист', shop=False)
    p.desk(of, 7.45, 2.1, LFT, job, 'Заполнить путевой лист')
    of.wall(single('bench_indoor', .4), 'any', tries=20)
    p.deco(of, 1, 1, True, clock=True)
    for k in ('parcel_shelf', 'parcel_shelf', 'crate', 'crate', 'barrel'):
        st.wall(single(k, .4 if k[0] == 'p' else 0, act=None), 'any', tries=20)
    p.lamps(st, 1, 1)
    p.wc(p.r['bath'], True)
    return p.done('Трамвайное депо', 'depot', 3)


# ---------------------------------------------------------------- police

def pub_police(seed):
    W, D = 12.6, 9.8
    hx, hz = W / 2 - .11, D / 2 - .11
    zb, xo = -.3, 2.0
    rooms = (dict(lobby=('lobby', [(-hx, zb, xo, hz)]), office=('office', [(xo, -1.3, hx, hz)]), cell=('ward', [(-hx, -hz, -2.0, zb)]), lockers=('storage', [(-2.0, -hz, xo, zb)]), bath=('bath', [(xo, -hz, hx, -1.3)])),)
    doors = ([('lobby', 'office', 'door', 1.0, 1.0, 'office'), ('lobby', 'cell', 'door', 1.0, -2.8, 'cell'), ('lobby', 'lockers', 'door', .95, 1.1, 'lockers'), ('lockers', 'bath', 'door', .9, -3.0, 'bath')],)
    p = Pub('pub_police', W, D, rooms, doors, style('european', 'stone', 'stone', '#b9b3a4', '#2f4a66', 'hip', 'x', 34, 'slate', '#34506e', '#27405c', 'grid', None, .5, sign='ПОЛИЦИЯ'),
            entry=dict(room='lobby', x=-1.2, side='front', w=1.4, style='double', porch=dict(w=3.0, d=1.6, roof='flat', mat='stone')),
            names=dict(lobby='Дежурная часть', office='Кабинет', cell='Камера', lockers='Раздевалка'),
            pal=paint('tile', '#cfc9b8', '#d3dbe0', cell=('stone', '#9d988c', '#b9b7ae'), office=('wood', '#9a6b42', '#c9d4da')),
            feats=[sign('ПОЛИЦИЯ', D, x=-1.2, y=3.3), dict(kind='flag', x=4.8, y=3.4, z=D / 2 + .15, rotY=0.0, color='#2f5fa8')],
            win={('cell', 0, 'back'): dict(w=.7, h=.5, sill=1.8, n=1), ('cell', 0, 'left'): 0, ('lobby', 0, 'left'): 0}, theme=dict(wood='#8a5f3c', wood2='#3c4a5a', fabric='#3a5878', fabric2='#c9d2d8', accent='#d8b03a'), seed=seed)
    l, of, ce, lo = p.r['lobby'], p.r['office'], p.r['cell'], p.r['lockers']
    p.till(l, 'reception_desk', -.6, 1.35, 0.0, 'police', 'Дежурить за стойкой', shop=False, anim='type')
    l.put('bench_indoor', -hx + .11 + .25, 3.6, R)
    l.put('bench_indoor', -hx + .11 + .25, 1.8, R)
    l.put('notice_board', -hx + .11 + .04, 2.7, R, y=1.15, act=work('Изучить доску', 'police', 'examine'), at=(0, .95))
    p.deco(l, 2, 2, True, (2, 1), clock=True)
    p.desk(of, hx - .11 - .345, 3.2, LFT, 'police', 'Писать рапорт')
    p.desk(of, hx - .11 - .345, .9, LFT, 'police', 'Писать рапорт')
    of.wall(single('bookshelf', .4), 'any', tries=20)
    of.wall(single('chair', .3), 'any', tries=20)
    of.wall(g([I('notice_board', 0, .05, y=1.1, act=None)]), 'any', gap=0, tries=20)
    p.deco(of, 1, 2)
    ce.put('jail_bars', -hx + .11 + 1.21, -2.15, 0.0, act=None)
    ce.put('bench_indoor', -hx + .11 + .25, -3.5, R)
    ce.wall(single('stool'), 'any', tries=20, near=(-2.4, -4.5))
    p.lamps(ce, 1, 2)
    for i in range(5):
        lo.wall(single('locker', .5, act=work('Открыть шкафчик', 'police', 'pickup')), 'corner', tries=20, near=(-1.9, -4.6))
    lo.wall(single('bench_indoor', .4), 'any', tries=20)
    lo.wall(single('weights', .3), 'any', tries=20)
    p.lamps(lo, 1, 1)
    p.wc(p.r['bath'], True)
    return p.done('Полиция', 'police', 3)


# ---------------------------------------------------------------- post

def pub_post(seed):
    W, D = 12.0, 9.8
    hx, hz, zb = W / 2 - .11, D / 2 - .11, .2
    rooms = (dict(floor=('shop_floor', [(-hx, zb, hx, hz)]), sorting=('storage', [(-hx, -hz, 1.6, zb)]), office=('office', [(1.6, -2.3, hx, zb)]), bath=('bath', [(1.6, -hz, hx, -2.3)])),)
    doors = ([('floor', 'sorting', 'door', 1.0, -1.0, 'sorting'), ('sorting', 'office', 'door', .95, -1.0, 'office'), ('sorting', 'bath', 'door', .9, -3.3, 'bath')],)
    p = Pub('pub_post', W, D, rooms, doors, style('european', 'plaster', 'stone', '#f0c84e', '#3f5f8a', 'gable', 'z', 44, 'slate', '#3f5f8a', '#3f5f8a', 'arched', '#3f5f8a', .5, awning=dict(color='#3f5f8a', color2='#fdf6e4'),
                                                   sign='ПОЧТА'),
            entry=dict(room='floor', x=1.8, side='front', w=1.4, style='double', porch=dict(w=2.8, d=1.4, roof='gable', mat='stone')),
            extra=[dict(room='sorting', x=-4.3, side='back', w=1.1, name='back', style='plank', porch=dict(w=2.0, d=1.1))], names=dict(floor='Почтовый зал', sorting='Сортировка', office='Кабинет почты'),
            pal=paint('checker', '#d9c79a', '#f3e3b4', sorting=('wood', '#a97a48', '#e3d3ac')), feats=[sign('ПОЧТА', D, x=-1.8, y=3.0), dict(kind='chimney', mode='roof', x=-2.5, z=-1.5, w=.75, d=.75, h=.9, mat='brick')],
            win={('floor', 0, 'front'): dict(n=3), ('sorting', 0, 'back'): 0}, theme=dict(wood='#a87440', wood2='#5c3f26', fabric='#3f5f8a', accent='#e0b43a'), seed=seed, flowers=1)
    f, so, of = p.r['floor'], p.r['sorting'], p.r['office']
    zc = zb + 1.85
    p.till(f, 'counter', -4.1, zc, 0.0, 'postman', 'Обслуживать клиентов', shop=False)
    p.till(f, 'counter', -2.48, zc, 0.0, 'postman', 'Обслуживать клиентов', shop=False)
    p.till(f, 'cash_desk', -.86, zc, 0.0, 'postman', 'Обслуживать клиентов', shop='Почтовые услуги')
    f.put('parcel_shelf', -3.0, zb + .06 + .27, 0.0, act=work('Разложить посылки', 'courier', 'pickup'))
    f.put('parcel_shelf', -4.7, zb + .06 + .27, 0.0, act=work('Разложить посылки', 'courier', 'pickup'))
    f.put('bench_indoor', hx - .11 - .25, 2.6, LFT)
    p.dining_set(f, 'round_table', 3.9, 1.5, 2, rot=R, tags=('writing',), pend=False)
    f.wall(g([I('notice_board', 0, .05, y=1.1)]), 'any', gap=0, tries=20)
    p.deco(f, 2, 2, True, (3, 1), clock=True)
    for x in (-4.0, -1.7):
        so.put('sorting_table', x, -2.35, 0.0, act=work('Сортировать письма', 'postman', 'sell'), around=True)
    for x in (-2.55, -.75):
        so.put('parcel_shelf', x, -hz + .11 + .27, 0.0, act=work('Разложить посылки', 'courier', 'pickup'))
    so.wall(single('parcel_shelf', .5, act=work('Разложить посылки', 'courier', 'pickup')), 'any', tries=30)
    for k in ('crate', 'crate', 'feed_sack'):
        so.wall(single(k), 'corner', tries=20)
    p.lamps(so, 2, 1)
    p.desk(of, hx - .11 - .345, -1.0, LFT, 'courier', 'Оформить накладные')
    of.wall(single('bookshelf', .4), 'any', tries=20)
    of.wall(single('coat_rack', .3), 'any', tries=20)
    p.deco(of, 1, 1)
    p.wc(p.r['bath'])
    return p.done('Почта', 'post', 3)


# ---------------------------------------------------------------- farm

def pub_farm(seed):
    W, D = 14.4, 11.0
    hx, hz, xo = W / 2 - .11, D / 2 - .11, 2.9
    rooms = (dict(barn=('barn', [(-hx, -hz, xo, hz)]), kitchen=('kitchen', [(xo, .3, hx, hz)]), storage=('storage', [(xo, -3.0, hx, .3)]), bath=('bath', [(xo, -hz, hx, -3.0)])),)
    doors = ([('barn', 'kitchen', 'door', 1.0, 1.4, 'kitchen'), ('barn', 'storage', 'door', 1.0, -1.4, 'storage'), ('barn', 'bath', 'door', .9, -4.0, 'bath')],)
    p = Pub('pub_farm', W, D, rooms, doors, style('country', 'siding', 'stone', '#b0382b', '#fbf1dd', 'gambrel', 'z', 60, 'shingle', '#5a4a40', '#8a2f25', 'cross', '#fbf1dd', .6, sign='ФЕРМА'),
            entry=dict(room='barn', x=-2.0, side='front', w=2.2, style='double', porch=dict(w=3.6, d=1.3, roof='none', mat='stone', stepW=3.0)),
            extra=[dict(room='kitchen', x=5.0, side='front', w=1.0, name='shop', kind='back', style='plank', porch=dict(w=2.4, d=1.3, roof='shed')),
                   dict(room='barn', x=-4.8, side='back', w=1.2, name='back', style='plank', porch=dict(w=2.0, d=1.0))],
            names=dict(barn='Амбар', kitchen='Молочная', storage='Погреб'), pal=paint('wood', '#8f6238', '#e6cfa0', barn=('dirt' if False else 'wood', '#8a6238', '#b5834e')),
            feats=[sign('ФЕРМА', D, x=-2.0, y=3.2, w=2.6), dict(kind='vane', x=0.0, z=2.0), dict(kind='dormer', x=0.0, z=D / 2 - .3, rotY=0.0, w=1.8, h=1.6, roof='gable', window='hayloft')],
            theme=dict(wood='#a46c38', wood2='#6b4525', accent='#c9553d', kitchen='#d9b27a'), seed=seed)
    b, k, st = p.r['barn'], p.r['kitchen'], p.r['storage']
    hay = work('Носить сено', 'farmer', 'carry')
    feed = work('Насыпать корм', 'farmer', 'pickup')
    for x, z in ((-6.6, -3.9), (-6.6, -2.85)):
        b.put('hay_bale', x + .1, z, R, act=hay)
    for x in (-3.2, -2.15, -1.1):
        b.put('hay_bale', x, -hz + .11 + .32, 0.0, act=hay)
        b.put([I('hay_bale', x, -hz + .11 + .32, 0.0, y=.6, on=b.items[-1], act=None)], None, None) if x != -1.1 and b.items and b.items[-1].kind == 'hay_bale' else None
    for z in (-1.7, -1.08, -.46):
        b.put('feed_sack', -hx + .11 + .22, z, R, act=feed)
    b.put('work_table', -.9, -1.0, 0.0, act=work('Чинить инструмент', 'farmer', 'repair'), around=True)
    for z in (1.6, 3.6):
        b.put('planter_table', -hx + .11 + .37, z, R, act=work('Поливать рассаду', 'farmer', 'water'))
    b.put('crate', .6, -hz + .11 + .27, 0.0, act=work('Сложить урожай', 'farmer', 'carry'))
    b.put('crate', 1.3, -hz + .11 + .27, 0.0, act=work('Сложить урожай', 'farmer', 'carry'))
    b.put('barrel', 2.45, 4.9)
    b.put('barrel', 1.75, 4.95)
    b.put('tool_cabinet', 2.84 - .27, 3.1, LFT, act=work('Взять инструмент', 'farmer', 'pickup'))
    b.wall(single('sink_utility', .4), 'any', tries=20)
    p.lamps(b, 2, 2, 'pendant')
    p.till(k, 'counter', 5.9, 2.5, 0.0, 'farmer', 'Продавать молоко', shop='Купить на ферме')
    k.wall(kitchen_run(['fridge', 'kitchen_sink', 'stove'], uppers=False), 'any', tries=40, near=(5, .5)) or p.F.fail('farm kitchen')
    k.wall(single('round_table', .2), 'any', tries=10)
    k.wall(single('bench_indoor', .3), 'any', tries=10)
    p.deco(k, 1, 1, True)
    for q in ('shop_shelf', 'barrel', 'barrel', 'crate', 'crate', 'feed_sack', 'feed_sack'):
        st.wall(single(q, .4 if q[0] == 's' else 0, act=None), 'any', tries=20)
    p.lamps(st, 1, 1)
    p.wc(p.r['bath'], True)
    return p.done('Ферма', 'farm', 3)


# ---------------------------------------------------------------- flowers

def pub_flowers(seed):
    W, D = 10.8, 9.2
    hx, hz, zb = W / 2 - .11, D / 2 - .11, -1.2
    gx = hx + 3.4
    rooms = (dict(floor=('shop_floor', [(-hx, zb, hx, hz)]), green=('greenhouse', [(hx, -2.6, gx, 3.6)]), work=('workshop', [(-hx, -hz, 1.6, zb)]), bath=('bath', [(1.6, -hz, hx, zb)])),)
    doors = ([('floor', 'green', 'arch', 1.7, 1.2, None), ('floor', 'work', 'door', .95, -1.2, 'work'), ('work', 'bath', 'door', .9, -2.6, 'bath')],)
    p = Pub('pub_flowers', W, D, rooms, doors, style('cottage', 'plaster', 'stone', '#f5cfd8', '#5f8f5a', 'crossgable', 'x', 50, 'tile', '#5f8f6a', '#c9527a', 'arched', '#5f8f5a', .55,
                                                      awning=dict(color='#d8628a', color2='#fff5f4'), sign='ЦВЕТЫ'),
            entry=dict(room='floor', x=-.4, side='front', w=1.3, style='double', porch=dict(w=2.8, d=1.3, roof='arched', mat='stone')),
            names=dict(floor='Цветочный салон', green='Оранжерея', work='Мастерская букетов'), pal=paint('tile', '#d9c9a8', '#f6e6d8', green=('stone', '#b0a894', '#dfe9cf')),
            feats=[sign('ЦВЕТЫ', D, x=-.4, y=3.25, w=2.6), canopy(-3.6, 2.8, D), canopy(3.4, 2.8, D),
                   dict(kind='wing', x=(hx + gx) / 2, z=.5, w=gx - hx + .22, d=6.42, side='right', levels=1, roof='glass', roofRidge='z', pitch=30, y0=0.0, y1=3.0, room='pub_flowers/green')],
            win={('green', 0): dict(w=1.5, h=1.45, sill=.8, n=3), ('floor', 0, 'left'): 0, ('floor', 0, 'front'): dict(w=1.5, h=1.6, sill=.6, n=3)}, theme=dict(wood='#c9a06a', wood2='#5f7f4a', accent='#d8628a', leaf='#4f9a4a'), seed=seed, flowers=2)
    f, gr, wk = p.r['floor'], p.r['green'], p.r['work']
    p.till(f, 'cash_desk', 1.9, zb + 1.75, 0.0, 'florist', 'Обслуживать покупателей')
    fl = work('Расставлять букеты', 'florist', 'sell')
    wt = work('Менять воду', 'florist', 'water')
    for z in (.7, 2.4):
        f.put('flower_shelf', -hx + .11 + .295, z, R, act=fl)
    f.put('flower_shelf', -3.9, zb + .06 + .295, 0.0, act=fl)
    f.put('flower_shelf', .4, zb + .06 + .295, 0.0, act=fl)
    for x in (-3.2, -2.75, -2.3):
        f.put('flower_bucket', x, 2.2, 0.0, act=wt, around=True)
        f.put('flower_bucket', x, 1.78, PI, act=None)
    for x in (2.9, 3.35, 3.8):
        f.put('flower_bucket', x, 4.1, PI, act=wt)
    p.deco(f, 2, 2, False, (2, 1), clock=True, kind='pendant')
    for z in (-1.0, 1.2):
        gr.put('planter_table', gx - .11 - .37, z + .2, LFT, act=work('Поливать цветы', 'florist', 'water'))
    gr.put('planter_table', hx + 1.75, -2.6 + .11 + .37, 0.0, act=work('Поливать цветы', 'florist', 'water'))
    gr.wall(single('flower_shelf', .4, act=fl), 'any', tries=20)
    gr.wall(single('bench_indoor', .3), 'any', tries=20)
    p.plants(gr, 4)
    for _ in range(3):
        gr.wall(single('flower_bucket', 0, act=None), 'corner', tries=10)
    p.lamps(gr, 1, 2, 'pendant')
    wk.put('work_table', -3.0, -2.9, 0.0, act=work('Собирать букет', 'florist', 'sell'), around=True)
    wk.wall(single('sink_utility', .4), 'any', tries=20)
    for k in ('parcel_shelf', 'flower_bucket', 'flower_bucket', 'crate', 'feed_sack'):
        wk.wall(single(k, .4 if k[0] == 'p' else 0, act=None), 'any', tries=20)
    p.lamps(wk, 2, 1)
    p.wc(p.r['bath'])
    return p.done('Цветочный магазин', 'flowers', 4)


# ---------------------------------------------------------------- town hall

def pub_hall(seed):
    W, D = 15.2, 11.8
    hx, hz, a, zb = W / 2 - .11, D / 2 - .11, 2.9, -3.3
    r0 = dict(lobby=('lobby', [(-a, zb, a, hz)]), library=('library', [(-hx, -hz, -a, hz)]), office=('office', [(a, .2, hx, hz)]), passport=('office', [(a, -hz, hx, .2)]), bath=('bath', [(-a, -hz, .2, zb)]), storage=('storage', [(.2, -hz, a, zb)]))
    r1 = dict(gallery=('corridor', [(-a, zb, a, hz)]), assembly=('lobby', [(-hx, -hz, -a, hz)]), mayor=('office', [(a, -.6, hx, hz)]), archive=('library', [(a, -hz, hx, -.6)]), rest=('storage', [(-a, -hz, a, zb)]))
    st = stair_parts('U', -UW / 2, zb + .06 + UL)
    d0 = [('lobby', 'library', 'arch', 1.7, 2.6, None), ('lobby', 'office', 'door', 1.0, 2.6, 'office'), ('lobby', 'passport', 'door', 1.0, -1.6, 'passport'), ('lobby', 'bath', 'door', .9, -2.0, 'bath'), ('lobby', 'storage', 'door', .9, 2.0, 'storage')]
    d1 = [('gallery', 'assembly', 'arch', 1.7, 2.6, None), ('gallery', 'mayor', 'door', 1.0, 2.6, 'mayor'), ('gallery', 'archive', 'door', 1.0, -1.9, 'archive'), ('gallery', 'rest', 'door', .95, 2.0, 'rest')]
    p = Pub('pub_hall', W, D, (r0, r1), (d0, d1), style('european', 'stone', 'stone', '#d9c8a2', '#7a5636', 'hip', 'x', 42, 'slate', '#3f5f86', '#6a4326', 'arched', None, .55, sign='РАТУША'), stair=st,
            entry=dict(room='lobby', x=0, side='front', w=1.6, style='double', porch=dict(w=4.0, d=2.0, roof='none', mat='stone', posts=1)),
            balc=[dict(room='gallery', side='front', s=0, w=4.0, d=2.0, mat='iron', flowers=True, dw=1.2)],
            names=dict(lobby='Холл ратуши', library='Библиотека', office='Приёмная', passport='Стол справок', gallery='Галерея', assembly='Зал собраний', mayor='Кабинет главы', archive='Архив', rest='Служебная'),
            pal=paint('parquet', '#93623a', '#e8d3a3', library=('parquet', '#8a5a34', '#cdb98a'), mayor=('carpet', '#7a3f3a', '#b9c4a4'), assembly=('parquet', '#93623a', '#e3c9a0')),
            feats=[sign('РАТУША', D, y=6.35, w=2.8), dict(kind='belltower', x=0.0, z=2.2, w=2.6, d=2.6, h=4.2, roof='pyramid', clock=True), dict(kind='flag', x=-5.2, y=4.4, z=D / 2 + .15, rotY=0.0, color='#c9443a'),
                   dict(kind='flag', x=5.2, y=4.4, z=D / 2 + .15, rotY=0.0, color='#3f6fb0'), dict(kind='chimney', mode='roof', x=5.0, z=-3.0, w=.9, d=.9, h=1.0, mat='stone')],
            win={('library', 0, 'left'): dict(n=2), ('assembly', 1, 'left'): dict(n=3)}, theme=dict(wood='#8f5d34', wood2='#54341f', fabric='#7a2f3a', fabric2='#d6a94f', accent='#8f2f2f', rug='#8f2f2f', curtain='#8f3a3a'), seed=seed, flowers=1)
    l, lib, of, pa = p.r['lobby'], p.r['library'], p.r['office'], p.r['passport']
    l.wall(single('bench_indoor', .4), 'any', tries=20)
    l.wall(single('bench_indoor', .4), 'any', tries=20)
    l.wall(single('statue_small', .3), 'any', tries=20)
    l.wall(single('statue_small', .3), 'any', tries=20)
    l.wall(g([I('notice_board', 0, .05, y=1.1)]), 'any', gap=0, tries=20)
    l.free(g([I('rug', 0, 0, w=2.0, d=2.6)]), target=(0, 3.4), rots=(0,))
    p.deco(l, 2, 2, True, (1, 1), clock=True, kind='chandelier')
    bk = work('Расставлять книги', 'librarian', 'read', 'read')
    for z in (-4.6, -3.0, -1.4):
        for x in (-6.0, -4.4):
            lib.put('library_shelf', x + .1, z + .205, 0.0, act=ACT['library_shelf'])
            lib.put('library_shelf', x + .1, z - .205, PI, act=ACT['library_shelf'])
    for z in (1.0, 3.4):
        t = I('reading_table', -5.6, z, 0.0)
        lib.put([t] + [I('chair', -5.6 + dx, z + dz, r_) for dx in (-.45, .45) for dz, r_ in ((.68, PI), (-.68, 0.0))], None, None)
    p.desk(lib, -3.75, 4.75, PI, 'librarian', 'Вести картотеку')
    lib.wall(single('bookshelf', .4, act=bk), 'any', tries=20)
    lib.wall(single('bookshelf', .4, act=bk), 'any', tries=20)
    lib.wall(single('armchair', .3), 'corner', tries=20)
    p.deco(lib, 1, 2, True, (1, 4))
    p.till(of, 'reception_desk', 4.9, 2.7, LFT, 'clerk', 'Принимать посетителей', shop=False, anim='type')
    of.wall(single('bookshelf', .4), 'any', tries=20)
    of.wall(single('sofa', .5), 'any', tries=20)
    p.deco(of, 2, 2)
    p.desk(pa, hx - .11 - .345, -1.6, LFT, 'clerk', 'Работать с бумагами')
    p.desk(pa, hx - .11 - .345, -4.0, LFT, 'clerk', 'Работать с бумагами')
    pa.wall(single('bookshelf', .4), 'any', tries=20)
    pa.wall(single('chair', .3), 'any', tries=20)
    p.deco(pa, 2, 1, True, (1, 2))
    p.wc(p.r['bath'])
    for k in ('parcel_shelf', 'crate', 'crate'):
        p.r['storage'].wall(single(k, .3 if k[0] == 'p' else 0), 'any', tries=20)
    p.lamps(p.r['storage'], 1, 1)
    ga, as_, ma, ar, re_ = (p.r[k] for k in ('gallery', 'assembly', 'mayor', 'archive', 'rest'))
    p.deco(ga, 3, 3, True, (1, 1), kind='chandelier')
    ga.wall(single('statue_small', .3), 'any', tries=10)
    as_.put('podium', -5.1, -4.4, 0.0, act=work('Готовить выступление', 'entrepreneur', 'gesture'), at=(0, -.58))
    for z in (-2.2, -1.1, 0.0, 1.1):
        for x in (-6.35, -4.55):
            as_.put('bench_indoor', x, z, PI, tags=['meeting'])
    as_.wall(single('plant_big'), 'corner', tries=10)
    as_.wall(single('statue_small'), 'corner', tries=10)
    p.deco(as_, 3, 1, True, (1, 3), kind='chandelier')
    p.desk(ma, 5.2, 4.2, PI, 'entrepreneur', 'Работать с бумагами', id='mayor_desk')
    ma.wall(single('fireplace', .5), 'any', tries=30)
    ma.wall(single('sofa', .5), 'any', tries=30)
    ma.wall(single('bookshelf', .4), 'any', tries=20)
    ma.wall(single('globe', 0) if False else single('clock_grandfather', .3), 'any', tries=20)
    p.deco(ma, 2, 2, True, kind='chandelier')
    for i in range(3):
        ar.wall(single('library_shelf', .5), 'any', tries=20)
    ar.wall(desk_group(True), 'any', tries=20)
    p.deco(ar, 1, 1, True)
    re_.wall(kitchen_run(['fridge', 'kitchen_sink', 'kitchen_base'], uppers=False), 'any', tries=20)
    re_.wall(single('locker', .4, act=None), 'any', tries=20)
    re_.wall(single('locker', .4, act=None), 'any', tries=20)
    re_.wall(single('sofa', .4), 'any', tries=20)
    p.lamps(re_, 2, 1)
    return p.done('Ратуша и библиотека', 'hall', 5)


# ---------------------------------------------------------------- inn

def pub_inn(seed):
    W, D = 15.2, 11.8
    hx, hz, xl, zb = W / 2 - .11, D / 2 - .11, 1.6, -2.5
    zd = -.5
    r0 = dict(lobby=('lobby', [(xl, zb, hx, hz)]), dining=('dining', [(-hx, zd, xl, hz)]), kitchen=('kitchen', [(-hx, -hz, -3.2, zd)]), laundry=('storage', [(-3.2, -hz, -.9, zd)]),
              room_1=('guest_room', [(-.9, -hz, 3.3, zb), (-.9, zb, xl, zd)]), bath=('bath', [(3.3, -hz, hx, zb)]))
    s0, s1, e = -.85, .6, -4.5
    r1 = dict(corridor=('corridor', [(xl, zb, hx, hz), (e, s0, xl, s1)]), room_2=('guest_room', [(-hx, s1, -2.9, hz)]), room_3=('guest_room', [(-2.9, s1, xl, hz)]),
              room_4=('guest_room', [(-hx, -hz, -2.9, s0), (-hx, s0, e, s1)]), room_5=('guest_room', [(-2.9, -hz, xl, s0)]), bath_2=('bath', [(xl, -hz, hx, zb)]))
    st = stair_parts('U', hx - .11 - UW, zb + .06 + UL)
    d0 = [('lobby', 'dining', 'arch', 1.8, 3.6, None), ('dining', 'kitchen', 'door', .95, -5.4, 'kitchen'), ('kitchen', 'laundry', 'door', .9, -1.6, 'laundry'), ('lobby', 'room_1', 'door', .95, 2.3, 'room_1'), ('lobby', 'bath', 'door', .9, 4.1, 'bath')]
    d1 = [('corridor', 'room_2', 'door', .95, -3.7, 'room_2'), ('corridor', 'room_3', 'door', .95, .8, 'room_3'), ('corridor', 'room_4', 'door', .95, -3.7, 'room_4'), ('corridor', 'room_5', 'door', .95, .8, 'room_5'),
          ('corridor', 'bath_2', 'door', .95, 2.4, 'bath_2')]
    p = Pub('pub_inn', W, D, (r0, r1), (d0, d1), style('balcony', 'timber', 'stone', '#f1dcb0', '#5f3a20', 'halfhip', 'x', 46, 'tile', '#a8402c', '#5f3a20', 'cross', '#4f6f42', .75, sign='ГОСТИНИЦА'), stair=st,
            entry=dict(room='lobby', x=3.1, side='front', w=1.4, style='double', porch=dict(w=3.6, d=1.9, roof='none', mat='stone', c=3.1)),
            balc=[dict(room='corridor', side='front', s=3.1, w=3.6, d=1.7, mat='wood', posts=1, flowers=True), dict(room='room_3', side='front', s=-.65, w=3.0, d=1.2, mat='wood', flowers=True)],
            names=dict(lobby='Холл гостиницы', dining='Ресторан', laundry='Прачечная', room_1='Номер 1', room_2='Номер 2', room_3='Номер 3', room_4='Номер 4', room_5='Номер 5', bath='Ванная', bath_2='Ванная второго этажа'),
            pal=paint('wood', '#9c683a', '#ecd3a0', room_1=('carpet', '#b98a6a', '#dfe3c4'), room_2=('carpet', '#a86f5a', '#ecd2bd'), room_3=('carpet', '#6f8aa0', '#cfdde4'), room_4=('carpet', '#8a9a6a', '#dbe3c2'),
                      room_5=('carpet', '#a07a9a', '#e6d6e4')),
            feats=[sign('ГОСТИНИЦА', D, x=3.1, y=6.3, w=3.2), dict(kind='dormer', x=-3.6, z=D / 2 - 1.5, rotY=0.0, w=1.6, h=1.3, roof='gable', window='cross'), dict(kind='dormer', x=-.4, z=D / 2 - 1.5, rotY=0.0, w=1.6, h=1.3, roof='gable', window='cross'),
                   dict(kind='chimney', mode='wall', x=-W / 2 - .33, z=3.6, w=.66, d=1.4, h=1.1, mat='stone', side='left')],
            win={('room_4', 1, 'back'): dict(n=1)}, theme=dict(wood='#9a6234', wood2='#5f3a20', fabric='#8a4a3a', fabric2='#e2b765', accent='#a8402c', bed='#b8503b', kitchen='#dcc597'), seed=seed, flowers=1)
    l, di, k, la = p.r['lobby'], p.r['dining'], p.r['kitchen'], p.r['laundry']
    p.till(l, 'reception_desk', 3.1, .55, 0.0, 'innkeeper', 'Встречать гостей', shop='Обратиться к хозяйке', anim='type')
    p.customer.clear()
    l.wall(single('sofa', .6), 'any', tries=20, near=(6.5, 4.5))
    l.wall(single('armchair', .4), 'corner', tries=20)
    p.deco(l, 3, 2, True, (1, 1), clock=True, kind='chandelier')
    di.put('fireplace', -hx + .11 + .285, 3.6, R)
    p.dining_set(di, 'dining_table', -4.7, 1.3, 4, tags=('cafe',))
    p.dining_set(di, 'dining_table', -4.4, 4.0, 4, tags=('cafe',))
    p.dining_set(di, 'dining_table', -1.2, 4.0, 4, tags=('cafe',))
    p.till(di, 'counter', -.9, zd + 1.7, 0.0, 'innkeeper', 'Разливать чай', shop='Заказать еду')
    di.put('wine_rack', -1.6, zd + .06 + .19)
    di.wall(single('armchair', .3), 'corner', tries=10)
    p.deco(di, 3, 2, True, (2, 1), kind='chandelier')
    p.H.p = dict(island=False)
    p.H.kitchen(k)
    la.wall(single('washing_machine', .45), 'any', tries=20)
    la.wall(single('washing_machine', .45, act=None), 'any', tries=20)
    la.wall(single('sink_utility', .4), 'any', tries=20)
    la.wall(single('laundry_basket'), 'corner', tries=20)
    la.wall(single('parcel_shelf', .4), 'any', tries=20)
    p.lamps(la, 1, 1)
    n = 0
    from furnish import bed_group
    for key, beds in (('room_1', 2), ('room_2', 2), ('room_3', 2), ('room_4', 1), ('room_5', 1)):
        r = p.r[key]
        for i in range(beds):
            n += 1
            ok = None
            for lft, rg in ((True, False), (False, True), (False, False)):
                b = bed_group(False, lft, rg, bid=f'bed_{n}', rug=(lft or rg), pic=(lft or rg))
                b[0][0].opts.update(own=True, tags=['guest'])
                ok = r.wall(b, 'any' if beds == 2 else 'corner', tries=40, jitter=.3)
                if ok:
                    break
            if not ok:
                p.F.fail(f'{key}: bed_{n}')
        r.wall(single('wardrobe', .6, own=True, tags=['guest']), 'clear', tries=30) or p.F.fail(f'{key}: wardrobe')
        r.wall(desk_group(True), 'any', tries=10)
        r.wall(single('armchair', .3), 'corner', tries=8)
        r.wall(single('dresser', .4), 'any', tries=8)
        p.deco(r, 2, 1)
    for key in ('bath', 'bath_2'):
        r = p.r[key]
        p.wc(r, True)
        if key == 'bath_2':
            r.wall(single('bathtub', .4, own=True), 'corner', tries=20)
            r.wall(single('toilet', .4), 'any', tries=20)
            p.plants(r, 1)
    co = p.r['corridor']
    c = I('console', 0, .16)
    co.wall(g([c, on_top('plant_small', c, .2), on_top('table_lamp', c, -.25)]), 'any', tries=10)
    co.wall(single('bookshelf', .4), 'any', tries=10)
    co.wall(single('sofa', .5), 'any', tries=20)
    p.deco(co, 3, 2, True, (2, 1))
    p.lamps(co, 1, 1)
    return p.done('Гостиница', 'inn', 5)


BUILDERS = dict(pub_shop=pub_shop, pub_cafe=pub_cafe, pub_bakery=pub_bakery, pub_clinic=pub_clinic, pub_school=pub_school, pub_garage=pub_garage, pub_police=pub_police, pub_post=pub_post,
                pub_farm=pub_farm, pub_flowers=pub_flowers, pub_hall=pub_hall, pub_inn=pub_inn,
                pub_tramdepot=pub_tramdepot)


def build(bid, attempts=8):
    best = None
    for seed in range(attempts):
        res = BUILDERS[bid](seed)
        if best is None or len(res[2].errors) < len(best[2].errors):
            best = res
        if not res[2].errors:
            break
    return best
