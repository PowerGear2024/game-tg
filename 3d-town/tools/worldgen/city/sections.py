"""Apartment houses are put together from repeated parts; this file makes the parts and joins them.

A block house has equal sections (= entrances) of one type, depth 11 m, front (+z) with the entrance:
  A: 12 m, staircase at the side + one flat "three" a floor      B: 18 m, staircase + two flats "two"      C: 12 m, staircase + two flats "one"
templates() -> {'coreA_ground', 'coreB_mid', ..., 'FA', 'FBL', 'FBR', 'FCL', 'FCR' (flats), 'UA_cafe', 'UBL_cafe', ... (premises)}.
expand(building, templates, archetypes) -> an ordinary building record of docs/BUILDINGS.md (the reference for the runtime).
Units (flats and premises) are numbered as in real life: entrance by entrance, floor by floor (docs/ECONOMY.md, register_block).
Inner ids: flat 17 of b_012: b_012/17/bed_main; premises 1: b_012/cash_desk_1~1; staircase of entrance 2, floor 3: b_012/stairs~e2f3.
"""
import copy
import json
import math
import os

PI = math.pi
D2 = 5.5
WIN = 5.39            # centre line of the outer walls
STO = 3.0             # storey height
USES = ('grocery', 'clothes', 'cafe', 'salon', 'bakery', 'flowers', 'furniture', 'workshop', 'cinema')     # kinds of economy.json business
WIDE = ('workshop', 'cinema')        # only in the 8.9 m wide premises of type A
USE_NAME = dict(grocery='Продукты', clothes='Одежда', cafe='Кофейня', salon='Парикмахерская', bakery='Булочная', flowers='Цветы', furniture='Мебель', workshop='Мастерская', cinema='Кинотеатр')
USE_JOBS = dict(grocery=['shop_assistant'], clothes=['shop_assistant'], cafe=['barista', 'waiter'], salon=['hairdresser'], bakery=['baker'], flowers=['florist'], furniture=['shop_assistant'], workshop=['mechanic'], cinema=['cinema_worker'])
CAT = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'shared', 'catalog.json'), encoding='utf8'))['furniture']
FLAT = {'mirror', 'picture', 'rug', 'tv', 'computer', 'ceiling_lamp', 'coffee_machine', 'curtains'}
SURF = dict(sofa='fabric', armchair='fabric', bed_double='fabric', bed_single='fabric', toilet='stone', bath_sink='stone', shower='glass', stove='metal', fridge='metal', washing_machine='metal', plant_big='foliage', shop_fridge='metal')
LAB = dict(sit='Сесть', lie='Лечь', stove='Готовить', fridge='Открыть холодильник', sink='Умыться', toilet='Туалет', shower='Принять душ', washing='Стирка', tv='Телевизор', computer='Компьютер', wardrobe='Переодеться', chest='Сундук', bookshelf='Почитать', shop='Купить', work='Работать')
R = lambda v: round(v + 0.0, 3)


class Part:
    """collects one part; heights are relative to the floor of its storey"""

    def __init__(s, sg=1, ox=0.0):
        s.sg, s.ox, s.n = sg, ox, {}
        s.o = dict(rooms=[], walls=[], doors=[], furniture=[], lights=[], supports=[], colliders=[], interact=[], stairs=[], holes=[])

    def X(s, u):
        return s.ox + s.sg * u

    def nid(s, k):
        s.n[k] = s.n.get(k, 0) + 1
        return f'{k}_{s.n[k]}'

    def room(s, i, typ, name, rects, mat, col, wall):
        s.o['rooms'].append(dict(id=i, type=typ, name=name, rects=[[R(min(s.X(a), s.X(c))), R(b), R(max(s.X(a), s.X(c))), R(d)] for a, b, c, d in rects], floorMat=mat, floorColor=col, wallColor=wall))

    def box(s, x0, z0, x1, z1, y0, y1, tag, surf='stone'):
        s.o['colliders'].append(dict(id=s.nid('c'), t='b', x=R((x0 + x1) / 2), z=R((z0 + z1) / 2), hw=R(abs(x1 - x0) / 2), hd=R(abs(z1 - z0) / 2), rotY=0, y0=R(y0), y1=R(y1), tag=tag, surf=surf, mass=0))

    def wall(s, u0, z0, u1, z1, room, ext=None, room2=None, op=()):
        """op: (t, w, kind, extra), t measured from (u0,z0)"""
        a, b = (s.X(u0), z0), (s.X(u1), z1)
        L = math.dist(a, b)
        flip = (b[0] - a[0]) + (b[1] - a[1]) < 0
        if flip:
            a, b = b, a
        th = .22 if ext else .12
        w = dict(id=s.nid('w'), ax=R(a[0]), az=R(a[1]), bx=R(b[0]), bz=R(b[1]), ext=bool(ext), th=th, room=room, openings=[])
        if ext:
            w.update(side=ext, nx=dict(left=-1, right=1).get(ext, 0), nz=dict(front=1, back=-1).get(ext, 0))
        if room2:
            w['room2'] = room2
        cuts, along = [], abs(b[0] - a[0]) > 1e-6
        for k, (t, ow, kind, e) in enumerate(op):
            t = L - t if flip else t
            q = dict(id=f"{w['id']}_o{k}", kind=kind, t=R(t), w=ow, h=e.get('h', 1.35 if kind == 'window' else 2.1), sill=e.get('sill', .9 if kind == 'window' else 0))
            if kind != 'window':
                cuts.append((t - ow / 2, t + ow / 2))
            if kind == 'door':
                x, z = (a[0] + t, a[1]) if along else (a[0], a[1] + t)
                q['door'] = e['id']
                rot = (PI if ext == 'back' else 0) if along else PI / 2
                s.o['doors'].append(dict(id=e['id'], kind='entry' if ext else 'room', x=R(x), y=0, z=R(z), rotY=R(rot), w=ow, h=q['h'], hinge=e.get('hinge', -1), swing=e.get('swing', 1), style=e.get('style', 'panel'), color=e.get('color', '#8a5a38')))
            w['openings'].append(q)
        s.o['walls'].append(w)
        p = -th / 2
        for c0, c1 in sorted(cuts) + [(L + th / 2, 0)]:
            if c0 - p > .02:
                if along:
                    s.box(a[0] + p, a[1] - th / 2, a[0] + c0, a[1] + th / 2, -.2, 2.8, 'wall_ext' if ext else 'wall')
                else:
                    s.box(a[0] - th / 2, a[1] + p, a[0] + th / 2, a[1] + c0, -.2, 2.8, 'wall_ext' if ext else 'wall')
            p = c1

    def put(s, kind, u, z, d, room, act=None, y=0.0, col=None, col2=None, i=None, side=None, tags=(), label=None, slot=None, staff=None):
        """d = facing: 'f' +z, 'b' -z, 'o' away from the door wall (+u), 'i' towards it. staff = tags of a work spot behind it"""
        rot = dict(f=0, b=PI, o=s.sg * PI / 2, i=-s.sg * PI / 2)[d]
        w, dp, h = (CAT[kind][k] for k in 'wdh')
        i = i or s.nid(kind)
        x = s.X(u)
        s.o['furniture'].append(dict(id=i, kind=kind, room=room, x=R(x), y=R(y), z=R(z), rotY=R(rot), w=w, d=dp, h=h, variant=(len(s.o['furniture']) * 7) % 4, color=col or '#a9713f', color2=col2 or '#e9e3d6'))
        hx, hz = (w / 2, dp / 2) if d in 'fb' else (dp / 2, w / 2)
        if kind == 'round_table':
            s.o['colliders'].append(dict(id=i + '#c', t='c', x=R(x), z=R(z), r=R(w / 2 - .02), hw=R(w / 2), hd=R(w / 2), rotY=0, y0=R(y), y1=R(y + h), tag=kind, surf='wood', mass=0))
        elif kind not in FLAT:
            s.o['colliders'].append(dict(id=i + '#c', t='b', x=R(x), z=R(z), hw=R(hx - .015), hd=R(hz - .015), rotY=0, y0=R(y), y1=R(y + h), tag=kind, surf=SURF.get(kind, 'wood'), mass=0))
        fx, fz = math.sin(rot), math.cos(rot)

        def add(iid, act, label, tags, slots, ax, az, face):
            s.o['interact'].append(dict(id=iid, kind=act, label=label or LAB.get(act, 'Использовать'), room=room, x=R(ax), y=0, z=R(az), rotY=R(face), ref=i, slots=slots, tags=list(tags)))
        if act:
            ax, az, face = x + fx * (dp / 2 + .32), z + fz * (dp / 2 + .32), rot + PI
            slots = [dict(x=R(ax), y=0, z=R(az), rotY=R(face), pose='stand')]
            if act == 'sit':
                n = 3 if kind == 'sofa' else 1
                yy = .42 if kind in ('sofa', 'armchair') else .46
                slots = [dict(x=R(x + (k - (n - 1) / 2) * .55 * math.cos(rot)), y=yy, z=R(z - (k - (n - 1) / 2) * .55 * math.sin(rot)), rotY=R(rot), pose='sit') for k in range(n)]
                if side:
                    ax, az = x + side * math.cos(rot) * (w / 2 + .32), z - side * math.sin(rot) * (w / 2 + .32)
                    face = math.atan2(x - ax, z - az)
            if kind == 'shower':                              # under the water, not in front of the cabin
                slots = [dict(x=R(x), y=.06, z=R(z), rotY=R(rot), pose='stand')]
            if kind == 'toilet':
                slots = [dict(x=R(x + fx * .03), y=.42, z=R(z + fz * .03), rotY=R(rot), pose='sit')]
            if act == 'lie':
                lx, lz, off = math.cos(rot), -math.sin(rot), w / 2 + .3
                ax, az = x + lx * off * (side or 1), z + lz * off * (side or 1)
                face = math.atan2(x - ax, z - az)
                slots = [dict(x=R(x + lx * o), y=.52, z=R(z + lz * o), rotY=R(rot), pose='lie', **(dict(ax=R(x + lx * off * math.copysign(1, o)), az=R(z + lz * off * math.copysign(1, o))) if o else {})) for o in ((.38, -.38) if kind == 'bed_double' else (0,))]
            if slot:
                ax, az = s.X(slot[3]), slot[4]
                face = math.atan2(x - ax, z - az)
                slots = [dict(x=R(s.X(slot[0])), y=slot[2], z=R(slot[1]), rotY=R(rot + PI if slot[2] else math.atan2(x - ax, z - az)), pose='sit' if slot[2] else 'stand')]
            add(s.nid('shop') if act == 'shop' else i, act, label, tags, slots, ax, az, face)
        if staff is not None:
            ax, az = x - fx * (dp / 2 + .32), z - fz * (dp / 2 + .32)
            add(i, 'work', 'Работать', ('work',) + tuple(staff), [dict(x=R(ax), y=0, z=R(az), rotY=R(rot), pose='stand')], ax, az, rot)
        return i

    def lamp(s, u, z, room):
        i = s.put('ceiling_lamp', u, z, 'f', room, y=2.55)
        s.o['lights'].append(dict(id=s.nid('light'), room=room, x=R(s.X(u)), y=2.5, z=R(z), kind='ceiling', ref=i))


def core(xs, kind):
    """staircase, 2.78 m wide, centre xs. The flight on the left goes up, the one on the right comes from below"""
    p, r = Part(1, xs), 'stair'
    p.room(r, 'corridor', 'Подъезд', [[-1.45, .2, 1.45, WIN]], 'tile', '#b9b2a4', '#cfd6c4')
    if kind == 'ground':
        p.wall(-1.45, WIN, 1.45, WIN, r, 'front', op=[(1.45, 1.1, 'door', dict(id='door_entry', h=2.2, color='#4f5b52'))])
        p.box(xs + .06, .26, xs + 1.39, 3.66, 0, 1.4, 'stair')      # closed cupboard under the stairs
    else:
        p.wall(-1.45, WIN, 1.45, WIN, r, 'front', op=[(1.45, 1.2, 'window', dict(h=1.3, sill=.9))])
        p.o['supports'].append(dict(id='s_land', x=xs, z=4.6, hw=1.45, hd=.9, rotY=0, kind='flat', y=0, tag='floor'))
        p.o['holes'].append([R(xs - 1.39), .26, R(xs + 1.39), 3.7])
    p.wall(-1.45, .2, 1.45, .2, r)
    if kind != 'top':
        parts = [dict(kind='flight', x=R(xs - .72), z=2.58, hw=.67, hd=1.12, rotY=R(PI), y=0, y1=1.5), dict(kind='landing', x=xs, z=.86, hw=1.39, hd=.6, rotY=0, y=1.5, y1=1.5),
                 dict(kind='flight', x=R(xs + .72), z=2.58, hw=.67, hd=1.12, rotY=0, y=1.5, y1=STO)]
        p.o['stairs'].append(dict(id='stairs', type='U', w=1.34, parts=parts, steps=16, rails=[dict(ax=R(xs - .05), az=1.46, ay=1.5, bx=R(xs - .05), bz=3.7, by=0), dict(ax=R(xs + .05), az=1.46, ay=1.5, bx=R(xs + .05), bz=3.7, by=STO)]))
        for k, q in enumerate(parts):
            fl = q['kind'] == 'flight'
            p.o['supports'].append(dict(id=f's_st{k}', x=q['x'], z=q['z'], hw=q['hw'], hd=q['hd'], rotY=q['rotY'], kind='ramp' if fl else 'flat', y=q['y'], **({'y1': q['y1']} if fl else {}), tag='stairs'))
        p.box(xs - .05, 1.46, xs + .05, 3.7, 0, STO, 'rail', 'metal')
    else:
        p.box(xs - 1.39, 3.62, xs - .02, 3.7, 0, 1.0, 'rail', 'metal')
    p.lamp(0, 4.6, r)
    return p.o


def flat(sg, xd, W, strip, big):
    """one flat; u grows from the door wall. big = with two bedrooms"""
    p = Part(sg, xd)
    ud, wc, out = 4.6 if big else 3.0, '#ece2cf', 'right' if sg > 0 else 'left'
    hg = 1 if sg > 0 else -1
    p.room('hall', 'hall', 'Прихожая', [[0, .2, 2.1, WIN]], 'tile', '#b8a488', '#e6d9c0')
    p.room('bath', 'bath', 'Ванная', [[2.1, 2.9, 4.2, WIN]], 'tile', '#cfdadb', '#d9e6e6')
    p.room('kitchen', 'kitchen', 'Кухня-столовая', [[2.1, .2, W, 2.9], [4.2, 2.9, W, WIN]], 'checker', '#d8cbb2', '#f0e4c8')
    p.room('living', 'living', 'Гостиная', [[ud, -WIN, W, .2]], 'parquet', '#b98a58', wc)
    p.wall(0, .2, 0, WIN, 'hall', room2='stair', op=[(4.3, .92, 'door', dict(id='door_flat', color='#6b4630', hinge=hg, swing=sg))])
    p.wall(0, WIN, 2.1, WIN, 'hall', 'front', op=[(1.05, .8, 'window', {})])
    p.wall(2.1, WIN, 4.2, WIN, 'bath', 'front', op=[(1.05, .6, 'window', dict(h=.7, sill=1.5))])
    p.wall(4.2, WIN, W, WIN, 'kitchen', 'front', op=[((W - 4.2) / 2, 1.5, 'window', {})])
    p.wall(W, .2, W, WIN, 'kitchen', out)
    p.wall(W, -WIN, W, .2, 'living', out)
    p.wall(2.1, .2, 2.1, 2.9, 'hall', room2='kitchen', op=[(1.3, 1.1, 'arch', {})])
    p.wall(2.1, 2.9, 2.1, WIN, 'hall', room2='bath', op=[(.75, .82, 'door', dict(id='door_bath', hinge=hg, swing=-sg))])
    p.wall(2.1, 2.9, 4.2, 2.9, 'bath', room2='kitchen')
    p.wall(4.2, 2.9, 4.2, WIN, 'bath', room2='kitchen')
    uk = 6.3 if big else 5.0
    p.wall(ud, .2, W, .2, 'living', room2='kitchen', op=[(uk - ud, 1.2, 'arch', {})])
    p.wall(ud, -WIN, W, -WIN, 'living', 'back', op=[((W - ud) / 2, 1.8, 'window', {})])
    if big:
        p.room('bedroom', 'bedroom_main', 'Спальня', [[.9, -WIN, ud, .2]], 'wood', '#a9794b', '#dfe3ea')
        p.room('bedroom2', 'bedroom_2', 'Вторая комната', [[-strip, -WIN, .9, .2]], 'wood', '#b08552', '#e9e0c4')
        p.wall(0, .2, .9, .2, 'hall', room2='bedroom2', op=[(.47, .76, 'door', dict(id='door_bedroom2', hinge=-1))])
        p.wall(.9, .2, 2.1, .2, 'hall', room2='bedroom', op=[(.62, .82, 'door', dict(id='door_bedroom', hinge=1))])
        p.wall(2.1, .2, ud, .2, 'bedroom', room2='kitchen')
        p.wall(-strip, .2, 0, .2, 'bedroom2', room2='stair')
        p.wall(.9, -WIN, .9, .2, 'bedroom', room2='bedroom2')
        p.wall(ud, -WIN, ud, .2, 'bedroom', room2='living')
        p.wall(-strip, -WIN, .9, -WIN, 'bedroom2', 'back', op=[((strip + .9) / 2, 1.5, 'window', {})])
        p.wall(.9, -WIN, ud, -WIN, 'bedroom', 'back', op=[((ud - .9) / 2, 1.5, 'window', {})])
        p.wall(-strip, -WIN, -strip, .2, 'bedroom2', 'left' if sg > 0 else 'right')
        b0 = .96
    else:
        p.room('bedroom', 'bedroom_main', 'Спальня', [[-strip, -WIN, ud, .2]], 'wood', '#a9794b', '#dfe3ea')
        p.wall(0, .2, 2.1, .2, 'hall', room2='bedroom', op=[(1.05, .86, 'door', dict(id='door_bedroom', hinge=1))])
        p.wall(2.1, .2, ud, .2, 'bedroom', room2='kitchen')
        p.wall(-strip, .2, 0, .2, 'bedroom', room2='stair')
        p.wall(ud, -WIN, ud, .2, 'bedroom', room2='living')
        p.wall(-strip, -WIN, ud, -WIN, 'bedroom', 'back', op=[((ud + strip) / 2, 1.6, 'window', {})])
        if sg > 0:
            p.wall(-strip, -WIN, -strip, .2, 'bedroom')
        b0 = -strip + .06
    p.put('coat_rack', 1.55, 5.12, 'b', 'hall')
    p.put('shoe_rack', 1.87, 4.56, 'i', 'hall')
    p.put('mirror', .1, 2.4, 'o', 'hall')
    p.lamp(1.05, 2.8, 'hall')
    p.put('toilet', 2.5, 4.94, 'b', 'bath', 'toilet', col='#f7f7f4')
    p.put('washing_machine', 3.82, 4.98, 'b', 'bath', 'washing', col='#f2f2ee')
    p.put('bath_sink', 3.16, 5.05, 'b', 'bath', 'sink', col='#f7f7f4', tags=('drink', 'wash'))
    p.put('shower', 3.68, 3.42, 'i', 'bath', 'shower', col='#cfe0e4', tags=('own', 'wash'))
    p.lamp(3.0, 4.1, 'bath')
    e, z = W - .11, .28
    for k, act, tg in (('fridge', 'fridge', ('own', 'food')), ('kitchen_base', None, ()), ('kitchen_sink', 'sink', ('drink',)), ('stove', 'stove', ('cook',)), ('kitchen_base', None, ())):
        w = CAT[k]['w']
        p.put(k, e - CAT[k]['d'] / 2, z + w / 2, 'i', 'kitchen', act, tags=tg, label='Попить воды' if k == 'kitchen_sink' else None, col='#e6dcc6' if 'kitchen' in k else '#eceae4', col2='#7d8f7a')
        z += w + .02
    ut = 6.2 if big else 5.62
    if not big:
        p.put('round_table', 5.5, 4.35, 'f', 'kitchen', col='#9c6b3f')
        for du, dr in ((-.74, 'o'), (.74, 'i')):
            p.put('chair', 5.5 + du, 4.35, dr, 'kitchen', 'sit', side=(1 if dr == 'o' else -1) * sg, col='#9c6b3f')
    else:
        p.put('dining_table', ut, 4.12, 'f', 'kitchen', col='#9c6b3f')
    for du in (-.36, .36) if big else ():
        p.put('chair', ut + du, 4.78, 'b', 'kitchen', 'sit', col='#9c6b3f', side=-sg if du > 0 else sg)
        p.put('chair', ut + du, 3.46, 'f', 'kitchen', 'sit', col='#9c6b3f', side=sg if du > 0 else -sg)
    p.lamp(ut, 2.6, 'kitchen')
    zc = -3.0
    p.put('tv_stand', ud + .28, zc, 'o', 'living', col='#7a5638')
    p.put('tv', ud + .26, zc, 'o', 'living', 'tv', y=.5, col='#22262b', slot=(ud + .95, zc + 1.4, 0, ud + .95, zc + 1.4))
    p.put('sofa', e - .47, zc, 'i', 'living', 'sit', col='#5f7f8f', col2='#e2b765')
    p.put('rug', (ud + e) / 2 - .15, zc, 'o', 'living', col='#b5533c', col2='#e9d2a0')
    p.put('coffee_table', (ud + e) / 2 - .1, zc, 'o', 'living', col='#8a5a38')
    p.put('bookshelf', e - .19, -.95, 'i', 'living', 'bookshelf', col='#8a5a38', tags=('read',))
    p.put('plant_big', ud + .36, -4.95, 'o', 'living')
    p.put('floor_lamp', e - .28, -4.95, 'i', 'living')
    p.lamp((ud + e) / 2, zc, 'living')
    p.put('bed_double', b0 + 1.04, -3.1, 'o', 'bedroom', 'lie', i='bed_main', col='#a9713f', col2='#6f8fae', side=-sg, tags=('bed', 'own'))
    p.put('nightstand', b0 + .22, -4.16, 'o', 'bedroom')
    p.put('nightstand', b0 + .22, -2.04, 'o', 'bedroom')
    p.put('wardrobe', ud - .37, -1.3, 'i', 'bedroom', 'wardrobe', col='#9c6b3f', tags=('own',))
    p.put('chest', ud - .32, -4.5, 'i', 'bedroom', 'chest', col='#7a5638', tags=('own', 'storage'))
    p.lamp((b0 + ud) / 2, -2.6, 'bedroom')
    if big:
        f = -strip + .11
        p.put('bed_single', f + 1.01, -4.3, 'o', 'bedroom2', 'lie', i='bed_2', col='#a9713f', col2='#b8503b', side=-sg, tags=('bed', 'own'))
        p.put('desk', f + .34, -1.9, 'o', 'bedroom2', col='#a9713f')
        p.put('office_chair', f + .95, -1.9, 'i', 'bedroom2')
        p.put('computer', f + .24, -1.9, 'o', 'bedroom2', 'computer', y=.75, slot=(f + .95, -1.9, .48, f + 1.6, -1.9))
        p.put('bookshelf', .84 - .19, -2.4, 'i', 'bedroom2', 'bookshelf', tags=('read',))
        p.lamp((f + .9) / 2, -2.6, 'bedroom2')
    return p.o


def flat1(sg, xd, W, strip):
    """one-room flat"""
    p = Part(sg, xd)
    out, hg = 'right' if sg > 0 else 'left', 1 if sg > 0 else -1
    p.room('hall', 'hall', 'Прихожая', [[0, .2, 1.7, WIN]], 'tile', '#b8a488', '#e6d9c0')
    p.room('bath', 'bath', 'Ванная', [[1.7, .2, W, 2.4]], 'tile', '#cfdadb', '#d9e6e6')
    p.room('kitchen', 'kitchen', 'Кухня', [[1.7, 2.4, W, WIN]], 'checker', '#d8cbb2', '#f0e4c8')
    p.room('living', 'living', 'Комната', [[-strip, -WIN, W, .2]], 'parquet', '#b98a58', '#ece2cf')
    p.wall(0, .2, 0, WIN, 'hall', room2='stair', op=[(4.3, .92, 'door', dict(id='door_flat', color='#6b4630', hinge=hg, swing=sg))])
    p.wall(0, WIN, 1.7, WIN, 'hall', 'front')
    p.wall(1.7, WIN, W, WIN, 'kitchen', 'front', op=[((W - 1.7) / 2, 1.5, 'window', {})])
    p.wall(W, .2, W, 2.4, 'bath', out)
    p.wall(W, 2.4, W, WIN, 'kitchen', out)
    p.wall(W, -WIN, W, .2, 'living', out)
    p.wall(1.7, .2, 1.7, 2.4, 'hall', room2='bath', op=[(1.15, .82, 'door', dict(id='door_bath', hinge=hg, swing=-sg))])
    p.wall(1.7, 2.4, 1.7, WIN, 'hall', room2='kitchen', op=[(.68, .95, 'arch', {})])
    p.wall(1.7, 2.4, W, 2.4, 'bath', room2='kitchen')
    p.wall(0, .2, 1.7, .2, 'hall', room2='living', op=[(.85, .86, 'door', dict(id='door_living', hinge=1))])
    p.wall(1.7, .2, W, .2, 'living', room2='bath')
    p.wall(-strip, .2, 0, .2, 'living', room2='stair')
    p.wall(-strip, -WIN, W, -WIN, 'living', 'back', op=[(strip + 1.0, 1.8, 'window', {}), (strip + 3.3, .9, 'window', {})])
    if sg > 0:
        p.wall(-strip, -WIN, -strip, .2, 'living')
    e, b0, zb = W - .11, -strip + .06, -WIN + .11
    p.put('coat_rack', .85, 5.12, 'b', 'hall')
    p.put('mirror', 1.6, 4.5, 'i', 'hall')
    p.lamp(.85, 2.6, 'hall')
    p.put('washing_machine', 2.12, .58, 'f', 'bath', 'washing', col='#f2f2ee')
    p.put('bath_sink', 2.71, .53, 'f', 'bath', 'sink', col='#f7f7f4', tags=('drink', 'wash'))
    p.put('toilet', e - .35, .62, 'i', 'bath', 'toilet', col='#f7f7f4')
    p.put('shower', e - .47, 1.85, 'i', 'bath', 'shower', col='#cfe0e4', tags=('own', 'wash'))
    p.lamp(3.0, 1.4, 'bath')
    z = 2.48
    for k, act, tg in (('fridge', 'fridge', ('own', 'food')), ('kitchen_sink', 'sink', ('drink',)), ('stove', 'stove', ('cook',))):
        w = CAT[k]['w']
        p.put(k, e - CAT[k]['d'] / 2, z + w / 2, 'i', 'kitchen', act, tags=tg, label='Попить воды' if k == 'kitchen_sink' else None, col='#e6dcc6' if 'kitchen' in k else '#eceae4', col2='#7d8f7a')
        z += w + .02
    p.put('round_table', 2.32, 4.72, 'f', 'kitchen', col='#9c6b3f')
    p.put('chair', 2.32 + .7, 4.78, 'i', 'kitchen', 'sit', side=-sg, col='#9c6b3f')
    p.lamp(2.8, 3.6, 'kitchen')
    p.put('bed_double', b0 + 1.04, -3.6, 'o', 'living', 'lie', i='bed_main', col='#a9713f', col2='#6f8fae', side=-sg, tags=('bed', 'own'))
    p.put('nightstand', b0 + .22, -2.54, 'o', 'living')
    p.put('wardrobe', b0 + .64, -.2, 'b', 'living', 'wardrobe', col='#9c6b3f', tags=('own',))
    p.put('tv_stand', 3.3, zb + .24, 'f', 'living', col='#7a5638')
    p.put('tv', 3.3, zb + .22, 'f', 'living', 'tv', y=.5, col='#22262b', slot=(1.75, -4.3, 0, 1.75, -4.3))
    p.put('sofa', 3.2, -2.3, 'b', 'living', 'sit', col='#5f7f8f', col2='#e2b765')
    p.put('rug', 3.2, -3.5, 'b', 'living', col='#b5533c', col2='#e9d2a0')
    p.put('desk', 3.3, -.2, 'b', 'living', col='#a9713f')
    p.put('office_chair', 3.3, -.8, 'f', 'living')
    p.put('computer', 3.3, -.1, 'b', 'living', 'computer', y=.75, slot=(3.3, -.8, .48, 2.55, -1.0))
    p.put('chest', 1.72, -.18, 'b', 'living', 'chest', col='#7a5638', tags=('own', 'storage'))
    p.lamp(1.5, -2.6, 'living')
    return p.o


def unit(sg, xd, W, strip, use):
    """premises on the ground floor with an own door to the street"""
    p = Part(sg, xd)
    zm, m, out = -1.2, W / 2, 'right' if sg > 0 else 'left'
    food, zh = use in ('cafe', 'bakery'), 2.2 if use == 'cinema' else zm
    p.room('sales', dict(cafe='cafe_hall', workshop='workshop', cinema='lobby').get(use, 'shop_floor'), 'Фойе' if use == 'cinema' else USE_NAME[use], [[0, zh, W, WIN]], 'stone' if use == 'workshop' else 'wood' if use in ('cafe', 'furniture') else 'tile', '#c9b796', '#efe4cb')
    if use == 'cinema':
        p.room('hall', 'cafe_hall', 'Кинозал', [[0, zm, W, zh]], 'carpet', '#5b2a35', '#6e3a44')
        p.wall(0, zh, W, zh, 'sales', room2='hall', op=[(1.0, 1.0, 'door', dict(id='door_hall', color='#7a2f3a'))])
        p.wall(0, zm, 0, zh, 'hall', room2='stair')
        p.wall(W, zm, W, zh, 'hall', out)
    p.room('store', 'kitchen' if food else 'storage', 'Кухня' if food else 'Подсобка', [[-strip, -WIN, W, zm], [-strip, zm, 0, .2]], 'stone', '#a8a296', '#d8d2c4')
    big_w = dict(h=1.75, sill=.45)
    p.wall(0, WIN, W, WIN, 'sales', 'front', op=[(m - 2.1, 1.8, 'window', big_w), (m, 1.15, 'door', dict(id='door_shop', h=2.2, style='glass', color='#3f5148')), (m + 2.1, 1.8, 'window', big_w)])
    p.wall(0, zh, 0, WIN, 'sales', room2='stair')
    p.wall(W, zh, W, WIN, 'sales', out)
    p.wall(W, -WIN, W, zm, 'store', out)
    p.wall(0, zm, W, zm, 'hall' if use == 'cinema' else 'sales', room2='store', op=[(.75, .9, 'door', dict(id='door_store', swing=-1))])
    p.wall(-strip, -WIN, W, -WIN, 'store', 'back', op=[((W + strip) / 2, 1.2, 'window', dict(h=.8, sill=1.4))])
    p.wall(-strip, .2, 0, .2, 'store', room2='stair')
    if strip > 2:
        p.wall(-strip, -WIN, -strip, .2, 'store', 'left' if sg > 0 else 'right')
    elif sg > 0:
        p.wall(-strip, -WIN, -strip, .2, 'store')
    e, b = W - .11, zm + .06
    wood = dict(col='#9c6b3f')
    job = ('job:seller', 'anim:sell')
    work = dict(act='work', tags=('work', 'job:seller', 'anim:pickup'), label='Раскладывать товар')
    till = lambda kind, u, z, d, i=None, lab='Купить': p.put(kind, u, z, d, 'sales', 'shop', tags=('shop',), label=lab, staff=job, i=i, **wood)
    if use == 'grocery':
        till('cash_desk', 1.4, 3.2, 'o')
        for u in (3.0, 4.65):
            p.put('shop_shelf', u, b + .27, 'f', 'sales', **work, **wood)
        for z in (.55, 2.0):
            p.put('shop_fridge', e - .37, z, 'i', 'sales', 'work', tags=work['tags'], label='Пополнить холодильник')
        p.put('shop_shelf', 3.7, 1.95, 'f', 'sales', **work, **wood)
        p.put('shop_shelf', 3.7, 1.43, 'b', 'sales', **wood)
        p.put('plant_big', .4, 5.0, 'o', 'sales')
    elif use == 'clothes':
        till('cash_desk', 1.4, 2.4, 'o')
        for z in (.3, 1.7, 3.1):
            p.put('wardrobe', e - .32, z, 'i', 'sales', 'shop', tags=('shop', 'clothes'), label='Примерить одежду', **wood)
        p.put('display_case', 3.7, 1.9, 'f', 'sales', 'shop', tags=('shop',), **wood)
        p.put('shop_shelf', 3.0, b + .27, 'f', 'sales', **work, **wood)
        p.put('armchair', 5.0, b + .46, 'f', 'sales', 'sit')
        p.put('plant_big', .4, 5.0, 'o', 'sales')
    elif use == 'cafe':
        till('counter', 3.0, .75, 'f', lab='Заказать')
        p.put('display_case', 4.62, .75, 'f', 'sales', 'shop', tags=('shop', 'food'), label='Выбрать пирожное', staff=job, **wood)
        p.put('coffee_machine', 3.4, .75, 'b', 'sales', y=1.05)
        for u, z in ((1.35, 3.2), (W - 1.35, 3.2)):
            p.put('round_table', u, z, 'f', 'sales', **wood)
            for du, dr in ((-.74, 'o'), (.74, 'i')):
                p.put('chair', u + du, z, dr, 'sales', 'sit', side=(1 if dr == 'o' else -1) * sg, tags=('cafe',), **wood)
        p.put('plant_big', .4, 5.0, 'o', 'sales')
    elif use == 'bakery':
        till('cash_desk', 3.0, .75, 'f')
        p.put('display_case', 4.7, .75, 'f', 'sales', 'shop', tags=('shop', 'food'), label='Выбрать выпечку', staff=('job:baker', 'anim:sell'), **wood)
        for z in (.6, 2.0):
            p.put('bread_rack', e - .27, z + .3, 'i', 'sales', 'work', tags=('work', 'job:baker', 'anim:pickup'), label='Раскладывать хлеб', **wood)
        p.put('bench_indoor', .36, 2.6, 'o', 'sales', 'sit')
        p.put('plant_big', .4, 5.0, 'o', 'sales')
    elif use == 'flowers':
        flo = lambda kind, u, z, d, lab, a='water': p.put(kind, u, z, d, 'sales', 'work', tags=('work', 'job:florist', 'anim:' + a), label=lab, **wood)
        till('cash_desk', 1.4, 2.4, 'o')
        for u in (2.9, 4.6):
            flo('flower_shelf', u, b + .29, 'f', 'Расставлять букеты', 'sell')
        for z in (.2, 1.0, 1.8, 2.6):
            flo('flower_bucket', e - .22, z, 'i', 'Менять воду')
        flo('planter_table', 3.7, 2.0, 'f', 'Поливать цветы')
        p.put('plant_big', .4, 5.0, 'o', 'sales')
    elif use == 'furniture':
        till('cash_desk', 1.4, 3.0, 'o')
        p.put('bed_single', 2.9, b + 1.02, 'f', 'sales', col='#8a5a38', col2='#b9c7d2')
        p.put('chest', 4.2, b + .27, 'f', 'sales', col='#8a5a38')
        p.put('sofa', e - .47, 1.3, 'i', 'sales', 'sit', col='#7d5a6b')
        p.put('bookshelf', 5.4, b + .19, 'f', 'sales', col='#8a5a38')
        p.put('dining_table', 3.6, 2.6, 'f', 'sales', **wood)
        p.put('armchair', e - .45, 3.2, 'i', 'sales', 'sit', col='#4f7a72')
        p.put('plant_big', .4, 5.0, 'o', 'sales')
    elif use == 'workshop':
        fix = lambda kind, u, z, d, lab: p.put(kind, u, z, d, 'sales', 'work', tags=('work', 'job:mechanic', 'anim:repair'), label=lab, **wood)
        till('counter', 1.4, 3.2, 'o', lab='Заказать ремонт')
        fix('workbench', 2.6, b + .39, 'f', 'Работать за верстаком')
        fix('tool_cabinet', 4.2, b + .26, 'f', 'Взять инструменты')
        p.put('car_lift', 7.1, 1.6, 'f', 'sales', 'work', tags=('work', 'job:mechanic', 'anim:repair'), label='Поднять машину', slot=(5.55, 2.4, 0, 5.55, 2.4), col='#c0392b')
        fix('tire_stack', e - .37, 4.75, 'i', 'Выбрать шину')
    elif use == 'cinema':
        job = ('job:cinema_worker', 'anim:sell')
        p.put('reception_desk', 7.2, 3.6, 'i', 'sales', 'shop', i='ticket_desk_1', tags=('shop', 'cinema'), label='Купить билет', staff=job, col='#7a2f3a')
        p.put('vending', 2.3, zh + .47, 'f', 'sales', 'work', i='popcorn_machine_1', tags=('work', 'food', 'job:cinema_worker', 'anim:cook'), label='Приготовить попкорн', col='#c0392b')
        p.put('notice_board', 4.2, zh + .1, 'f', 'sales', 'work', i='poster_1', y=.9, tags=('work', 'job:cinema_worker', 'anim:examine'), label='Посмотреть афишу')
        p.put('plant_big', .4, 5.0, 'o', 'sales')
        for r in range(4):
            for q, z in enumerate((-.62, .32)):
                p.put('armchair', 2.35 + r * 1.55, z, 'o', 'hall', 'sit', i=p.nid('cinema_seat'), tags=('cinema', 'watch'), col='#8f2430')
        p.put('tv', e - .06, -.1, 'i', 'hall', 'tv', i='screen_1', y=1.1, tags=('cinema', 'watch'), col='#e9e9ee', slot=(7.9, 1.4, 0, 7.9, 1.4))
        p.lamp(4.4, 1.5, 'hall')
    else:
        till('reception_desk', 1.4, 3.0, 'o', lab='Записаться')
        for z in (.2, 1.75, 3.3):
            p.put('mirror', e - .05, z, 'i', 'sales', 'work', tags=('work', 'hair'), label='Причесать', slot=(e - .6, z, 0, e - .6, z))
            p.put('armchair', e - 1.6, z, 'o', 'sales', 'sit', i=p.nid('salon_chair'), side=sg, tags=('hair',), col='#3f4a52')
        p.put('bath_sink', 2.6, b + .25, 'f', 'sales', 'work', i='wash_basin_1', tags=('work', 'hair', 'wash'), label='Вымыть голову', col='#f7f7f4')
        p.put('tool_cabinet', 3.8, b + .26, 'f', 'sales', 'work', i='cabinet_1', tags=('work', 'hair'), label='Взять инструменты')
        p.put('plant_big', .4, 5.0, 'o', 'sales')
    p.lamp(m, 3.6 if use == 'cinema' else 2.4, 'sales')
    zb = -WIN + .11
    if use == 'cafe':
        p.put('stove', 2.4, zb + .31, 'f', 'store', 'stove', tags=('cook', 'work'))
        p.put('kitchen_sink', 3.15, zb + .31, 'f', 'store', 'sink', tags=('wash', 'work'))
        p.put('fridge', 4.2, zb + .35, 'f', 'store', 'fridge', tags=('food', 'work'))
        p.put('kitchen_island', 3.4, -3.0, 'f', 'store', 'work', tags=('work', 'cook'), label='Готовить блюдо')
        p.put('bakery_oven', 5.6, zb + .56, 'f', 'store', 'work', tags=('work', 'bake'), label='Печь')
    elif use == 'bakery':
        p.put('bakery_oven', 2.7, zb + .56, 'f', 'store', 'work', tags=('work', 'bake', 'job:baker', 'anim:cook'), label='Печь хлеб')
        p.put('bakery_oven', 4.4, zb + .56, 'f', 'store', 'work', tags=('work', 'bake', 'job:baker', 'anim:cook'), label='Печь хлеб')
        p.put('kitchen_sink', 5.7, zb + .31, 'f', 'store', 'sink', tags=('drink', 'work'), label='Попить воды')
        p.put('work_table', 3.6, zm - .47, 'b', 'store', 'work', tags=('work', 'job:baker', 'anim:cook'), label='Месить тесто')
        p.put('fridge', 5.2, zm - .41, 'b', 'store', 'fridge', tags=('food', 'work'))
    else:
        p.put('parcel_shelf', 2.6, zb + .26, 'f', 'store', 'work', tags=('work', 'job:seller', 'anim:pickup'), label='Разобрать товар')
        p.put('work_table', 4.6, zb + .41, 'f', 'store', 'work', tags=('work',), label='Упаковать')
        p.put('crate', 6.0, zb + .27, 'f', 'store', 'work', tags=('work', 'anim:pickup'), label='Принести ящик')
        p.put('desk', 4.6, zm - .4, 'b', 'store')
        p.put('computer', 4.6, zm - .3, 'b', 'store', 'work' if use == 'cinema' else 'computer', i='projector_1' if use == 'cinema' else None, label='Запустить проектор' if use == 'cinema' else None, y=.75, tags=('work',), slot=(4.6, zm - 1.05, 0, 4.6, zm - 1.05))
    p.put('sink_utility', e - .28, -3.2, 'i', 'store', 'sink', tags=('wash',))
    p.lamp(m, -3.2, 'store')
    return p.o


TYPES = dict(A=dict(w=12, xs=-4.44, flats=('FA',), kinds=('three',)), B=dict(w=18, xs=0.0, flats=('FBL', 'FBR'), kinds=('two', 'two')), C=dict(w=12, xs=0.0, flats=('FCL', 'FCR'), kinds=('one', 'one')))
SIDE = dict(A=(1, -2.99, 8.88, 2.9), BL=(-1, -1.45, 7.44, 1.45), BR=(1, 1.45, 7.44, 1.45), CL=(-1, -1.45, 4.44, 1.45), CR=(1, 1.45, 4.44, 1.45))


def templates():
    t = {}
    for k, q in TYPES.items():
        for f in ('ground', 'mid', 'top'):
            t[f'core{k}_{f}'] = core(q['xs'], f)
    for k, a in SIDE.items():
        t['F' + k] = flat1(*a) if k[0] == 'C' else flat(*a, k == 'A')
        if k[0] != 'C':
            for u in USES:
                if u in WIDE and k != 'A':
                    continue
                t[f'U{k}_{u}'] = unit(*a, u)
    return t


def door_x(k):
    """local x of the street door of premises on side k ('A', 'BL', 'BR')"""
    sg, xd, W, _ = SIDE[k]
    return xd + sg * W / 2


def units(b):
    """[(number, entrance, floor, part name)] of a compact block house, numbered entrance by entrance, floor by floor"""
    fl = TYPES[b['type']]['flats']
    shop = b.get('shops') or {}
    n, out = 0, []
    for e in range(b['entrances']):
        for f in range(b['floors']):
            for t in fl:
                n += 1
                out.append((n, e, f, 'U' + t[1:] + '_' + shop[str(n)] if str(n) in shop else t))
    return out


def flats_of(b):
    return [f"{b['id']}/{n}" for n, _, _, t in units(b) if t[0] == 'F']


def _move(o, bid, tag, core_tag, dx, y, lvl):
    """one part -> global ids, section offset, storey height"""
    q = copy.deepcopy(o)

    def P(i, t=tag):
        a, _, c = i.partition('#')
        return (f'{bid}/{t[1:]}/{a}' if t[0] == 'F' else f'{bid}/{a}~{t.lstrip("U")}') + ('#' + c if c else '')
    for r in q['rooms']:
        r['id'], r['rects'] = P(r['id']), [[R(a + dx), b, R(c + dx), d] for a, b, c, d in r['rects']]
    for w in q['walls']:
        w.update(id=P(w['id']), ax=R(w['ax'] + dx), bx=R(w['bx'] + dx), room=P(w['room']))
        if 'room2' in w:
            w['room2'] = P(w['room2'], core_tag) if w['room2'] == 'stair' else P(w['room2'])
        for p in w['openings']:
            p['id'] = P(p['id'])
            if 'door' in p:
                p['door'] = P(p['door'])
    for k in ('doors', 'furniture', 'lights', 'interact', 'supports', 'colliders'):
        for e in q[k]:
            e.update(id=P(e['id']), x=R(e['x'] + dx), level=lvl)
            for f in ('y0', 'y1', 'y'):
                if f in e:
                    e[f] = R(e[f] + y)
            if lvl == 0 and e.get('tag', '').startswith('wall'):
                e['y0'] = R(e['y0'] - .4)
            for f in ('room', 'ref'):
                if f in e:
                    e[f] = P(e[f])
            for s in e.get('slots', ()):
                s['x'], s['y'] = R(s['x'] + dx), R(s['y'] + y)
                if 'ax' in s:
                    s['ax'] = R(s['ax'] + dx)
    for s in q['stairs']:
        s.update({'id': P(s['id']), 'from': lvl, 'to': lvl + 1})
        for p in s['parts']:
            p.update(x=R(p['x'] + dx), y=R(p['y'] + y), y1=R(p['y1'] + y))
        for p in s['rails']:
            p.update(ax=R(p['ax'] + dx), bx=R(p['bx'] + dx), ay=R(p['ay'] + y), by=R(p['by'] + y))
    q['holes'] = [[R(a + dx), b, R(c + dx), d] for a, b, c, d in q['holes']]
    return q


LISTS = ('doors', 'furniture', 'lights', 'supports', 'colliders', 'interact', 'stairs')


def expand(b, tpl, arch=None, full=99):
    """compact building -> full record. arch 'block': entrances x floors of parts; another arch: a copy of that building.
    full = number of storeys with interiors; the ones above get outer walls only (far view, test worlds)"""
    by = b.get('y', 0)
    if 'arch' not in b:
        return b
    if b['arch'] != 'block':
        src = json.loads(json.dumps(arch[b['arch']]).replace('"' + b['arch'] + '/', '"' + b['id'] + '/'))
        lift = lambda e, *ks: e.update({k: R(e[k] + by) for k in ks if k in e})
        for l in src['levels']:
            lift(l, 'y')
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
    out = dict(b)
    out.update({k: [] for k in LISTS}, levels=[], features=b.get('features', []))
    W, n, T = b['w'], b['floors'], TYPES[b['type']]
    by_place = {}
    for no, e, f, name in units(b):
        by_place.setdefault((e, f), []).append((name[0] + str(no), name))
    for f in range(n):
        y = by + .2 + f * STO
        lv = dict(level=f, y=R(y), h=2.8, outline=[[-W / 2, -D2], [W / 2, -D2], [W / 2, D2], [-W / 2, D2]], rooms=[], walls=[], holes=[])
        for e in range(b['entrances']):
            w = T['w']
            dx, ct = -W / 2 + w * (e + .5), f'e{e + 1}f{f}'
            for tag, name in [(ct, f"core{b['type']}_" + ('ground' if f == 0 else 'top' if f == n - 1 else 'mid'))] + by_place[e, f]:
                part = tpl[name]
                if f >= full or full < n and f == full - 1 and name[:4] == 'core':
                    part = dict(part, stairs=[], supports=[], colliders=[c for c in part['colliders'] if c['tag'] != 'rail'])
                if f >= full:
                    part = dict({k: [] for k in part}, walls=[{k: v for k, v in w.items() if k != 'room2'} for w in part['walls'] if w['ext']], rooms=part['rooms'], colliders=[])
                q = _move(part, b['id'], tag, ct, dx, y, f)
                for k in ('rooms', 'walls', 'holes'):
                    lv[k] += q[k]
                for k in LISTS:
                    out[k] += q[k]
            xs = dx + T['xs']
            rects = [(dx - w / 2, -D2, dx + w / 2, D2)] if f == 0 else [(dx - w / 2, -D2, xs - 1.42, D2), (xs + 1.42, -D2, dx + w / 2, D2), (xs - 1.45, -D2, xs + 1.45, .24)]
            for k, (x0, z0, x1, z1) in enumerate(rects):       # slab: whole on the ground, around the staircase above
                if x1 - x0 > .05 and f < full:
                    out['supports'].append(dict(id=f"{b['id']}/fl{k}~{ct}", x=R((x0 + x1) / 2), z=R((z0 + z1) / 2), hw=R((x1 - x0) / 2), hd=R((z1 - z0) / 2), rotY=0, kind='flat', y=R(y), tag='floor', level=f))
        out['levels'].append(lv)
    for e in out['interact']:
        e['b'] = b['id']
    return out


def check(tpl):
    """furniture may not overlap; every approach point is free and reachable from the door (0.05 m raster)"""
    import numpy as np
    bad = []
    for n, o in tpl.items():
        if n.startswith('core'):
            continue
        fur = [c for c in o['colliders'] if c['id'].endswith('#c')]
        walls = [c for c in o['colliders'] if c['tag'].startswith('wall')]
        for i, a in enumerate(fur):
            for b in fur[i + 1:] + walls:
                if {a['tag'], b['tag']} & {'chair', 'office_chair'} and {a['tag'], b['tag']} & {'dining_table', 'round_table', 'desk'}:
                    continue
                if abs(a['x'] - b['x']) < a['hw'] + b['hw'] - .005 and abs(a['z'] - b['z']) < a['hd'] + b['hd'] - .005 and a['y0'] < b['y1'] and b['y0'] < a['y1']:
                    bad.append((n, 'overlap', a['id'], b['id'], b['tag']))
        X, Z = np.arange(-9.4, 9.4, .05), np.arange(-6.4, 6.4, .05)[:, None]
        free = np.ones((len(Z), len(X)), bool)
        for c in o['colliders']:
            if c['y0'] <= 1.6 and c['y1'] >= .3:
                dx, dz = np.maximum(np.abs(X - c['x']) - c['hw'], 0), np.maximum(np.abs(Z - c['z']) - c['hd'], 0)
                if c['t'] == 'c':
                    dx, dz = np.maximum(np.hypot(X - c['x'], Z - c['z']) - c['r'], 0), 0
                free &= dx * dx + dz * dz >= .25 ** 2
        door = next(d for d in o['doors'] if d['id'] in ('door_flat', 'door_shop'))
        seen = np.zeros_like(free)
        ix = lambda x, z: (round((z + 6.4) / .05), round((x + 9.4) / .05))
        st = [ix(door['x'], door['z'])]
        while st:
            j, i = st.pop()
            if 0 <= j < free.shape[0] and 0 <= i < free.shape[1] and free[j, i] and not seen[j, i]:
                seen[j, i] = True
                st += [(j + 1, i), (j - 1, i), (j, i + 1), (j, i - 1)]
        for q in o['interact']:
            for x, z in [(q['x'], q['z'])] + [(s['ax'], s['az']) for s in q['slots'] if 'ax' in s]:
                if not seen[ix(x, z)]:
                    bad.append((n, 'approach', q['id'], x, z))
    return bad


if __name__ == '__main__':
    t = templates()
    for b in check(t):
        print(b)
    print({k: len(json.dumps(v)) for k, v in t.items()})
