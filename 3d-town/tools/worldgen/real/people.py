"""Residents of a real-scale district: they live at real addresses, walk the pavements of walk.json, sit on the benches, go into the shops.

    python -X utf8 tools/worldgen/real/people.py DIR [--count 4200] [--seed 20270102]        (after build.py and walk.py; adds real_people.json)

{"places": {id: {x, z, r, name, [rotY]}}, "people": [...]}: the people are like those of shared/townspeople.json, with `door` = the point in front of their
house, `round` = [x, z, r] of everything they ever visit. act "in" = inside of a house or a shop, where nobody sees them (backend/sim/townsfolk.py)."""
import collections
import glob
import json
import math
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(HERE, '..', '..'), os.path.join(HERE, '..', '..', '..', 'backend')]
import townspeople as T                   # noqa: E402
from cityworld import load                # noqa: E402
from world.physics import Physics         # noqa: E402
from world.streets import Streets         # noqa: E402

DIR = sys.argv[1]
arg = lambda n, d: int(sys.argv[sys.argv.index(n) + 1]) if n in sys.argv else d
BAY = dict(center=2.55, center2=2.5, stalin=2.9, khru=2.9, panel=3.1, works=3)      # like `counters` in build.py
NAMES = dict(cafe='Кафе', grocery='Продукты', bakery='Пекарня', pharmacy='Аптека', bank='Банк', post='Почта', clinic='Клиника', clothes='Одежда', salon='Салон', flowers='Цветы', furniture='Мебель', books='Книги')
R2 = lambda v: round(v, 2)


def main():
    rng = random.Random(arg('--seed', 20270102))
    _, w = load(DIR)
    ph = Physics(w)
    S = Streets(json.load(open(os.path.join(DIR, 'walk.json'), encoding='utf8')), w, ph)
    chunks = [json.load(open(f, encoding='utf8')) for f in sorted(glob.glob(os.path.join(DIR, 'c_*.json')))]
    places, doors, shops = {}, [], []

    def outside(x, z, ux, uz, hint):
        """the point before a door, if one can walk from there to a pavement"""
        for d in (1.0, 1.4, .75, 1.9):
            px, pz = x - uz * d, z + ux * d
            g = ph.ground(px, pz, hint + .6)
            if g is not None and abs(g - hint) < 1.6 and ph.can_stand(px, pz, g, .3) and S.doors((px, g, pz), 1):
                return R2(px), R2(g), R2(pz)
        return None

    for c in chunks:
        for h in c.get('real') or ():
            first_door = None
            for o in ([h] if h.get('body') != 0 else []) + h.get('parts', []):
                if o.get('kind') == 'low' or o.get('mute') or h.get('sac') or 'style' not in o:
                    continue
                P, edges, use = o['poly'], o.get('edges', []), o.get('use') or []
                for i, (a, b) in enumerate(zip(P, P[1:] + P[:1])):
                    W = math.dist(a, b)
                    n = math.floor((W - .7) / BAY['works' if o.get('kind') == 'works' else o['style']['family']])
                    if (i and i not in edges) or n < 3 or i in o.get('blind', ()) or i in o.get('gone', ()) or i in o.get('hid', {}):
                        continue
                    step, first, ux, uz = W / n, [0, *filter(None, edges)].index(i), (b[0] - a[0]) / W, (b[1] - a[1]) / W
                    at = lambda k: (a[0] + ux * (k + .5) * step, a[1] + uz * (k + .5) * step, ux, uz, h['y'])
                    if first_door is None:
                        first_door = outside(*at(n - 1 if use else n // 2))
                    for s in range(4):
                        if s * 3 + 2 >= n - 1:
                            break
                        kind = use[s + first * 4] if s + first * 4 < len(use) else None
                        p = kind and outside(*at(s * 3 + 1))
                        if p:
                            shops.append((kind, p))
            if first_door and h.get('floors', 1) >= 2 and not h.get('sac') and h.get('kind') in (None, 'yes', 'apartments', 'residential', 'house', 'dormitory', 'detached'):      # not every house of the map has its number there
                doors.append((h['id'], h.get('address') or '', first_door, h['floors'] * max(1, abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(h['poly'], h['poly'][1:] + h['poly'][:1]))) / 300)))
    for k, (kind, p) in enumerate(shops):
        places[f'rd_{k}'] = dict(x=p[0], z=p[2], y=p[1], r=.5, name=NAMES.get(kind, 'Магазин'), use=kind)
    groups = collections.defaultdict(list)
    for c in chunks:
        for i in c.get('interact') or ():
            if i['kind'] == 'bench' and S.covers(i['x'], i['z']):
                groups[int(i['x'] // 45), int(i['z'] // 45)].append(i)
    for k, L in enumerate(groups[g] for g in sorted(groups)):
        x, z = sum(i['x'] for i in L) / len(L), sum(i['z'] for i in L) / len(L)
        near = S.around(x, z, 20)
        if near:
            q = near[0][1]
            places[f'rs_{k}'] = dict(x=R2(S.x[q]), z=R2(S.z[q]), y=R2(S.y[q]), r=9, name='Сквер', use='green')
    for k, p in enumerate(q for q in w['plazas'] if q['id'].startswith('pl_r') and q['surface'] != 'asphalt'):
        x, z = sum(a[0] for a in p['poly']) / len(p['poly']), sum(a[1] for a in p['poly']) / len(p['poly'])
        near = S.around(x, z, 25)
        if near and not S.on_road(S.x[near[0][1]], S.z[near[0][1]]):
            q = near[0][1]
            places[f'rp_{k}'] = dict(x=R2(S.x[q]), z=R2(S.z[q]), y=R2(S.y[q]), r=10, name='Площадь', use='square')
    n = 0
    for r in w['roads']:                  # the pavements of the big streets
        if r['id'].startswith('st_r') and r.get('cls') in ('avenue', 'street'):
            Q = r['points']
            for a, b in zip(Q, Q[1:]):
                for t in range(int(math.dist(a, b) // 70) + 1):
                    f = (t + .5) / (int(math.dist(a, b) // 70) + 1)
                    near = [q for d, q in S.around(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, r['width'] / 2 + 8) if not S.on_road(S.x[q], S.z[q])]
                    if near and not any(math.hypot(p['x'] - S.x[near[0]], p['z'] - S.z[near[0]]) < 45 for p in places.values() if p['use'] == 'street'):
                        q, n = rng.choice(near[:6]), n + 1
                        places[f'rw_{n}'] = dict(x=R2(S.x[q]), z=R2(S.z[q]), y=R2(S.y[q]), r=7, name=r.get('name') or 'Улица', use='street')
    grid = collections.defaultdict(list)
    for i, p in places.items():
        grid[int(p['x'] // 64), int(p['z'] // 64)].append((i, p))

    def near(kinds, at, r, k):
        n, out = int(r // 64) + 1, []
        for a in range(-n, n + 1):
            for b in range(-n, n + 1):
                for i, p in grid.get((int(at[0] // 64) + a, int(at[1] // 64) + b), ()):
                    d = math.hypot(p['x'] - at[0], p['z'] - at[1])
                    if d <= r and p['use'] in kinds:
                        out.append((d, i))
        return [i for d, i in sorted(out)[:k]]

    ALL = {p['use'] for p in places.values()}
    TRADE = ALL - {'green', 'square', 'street'}
    crowd = {d[0]: len(near(ALL, (d[2][0], d[2][2]), 130, 40)) for d in doors}          # who lives in a lively street is seen there
    weight = [(1 + crowd[d[0]]) ** 1.6 * min(12, d[3]) ** .5 for d in doors]
    people, names, called = [], set(), collections.defaultdict(collections.Counter)
    N = arg('--count', 4200)
    while len(people) < N:
        house, address, door, _ = rng.choices(doors, weight)[0]
        at = (door[0], door[2])
        f, role = rng.random() < .52, rng.choices(('retired', 'student', 'parent', 'office', 'street'), (20, 20, 12, 42, 6))[0]
        green, squares = near(('green',), at, 380, 5), near(('square', 'green', 'street'), at, 420, 9)
        goods, cafe, any_ = near(('grocery', 'bakery', 'pharmacy'), at, 380, 6), near(('cafe',), at, 420, 6), near(TRADE, at, 450, 14)
        if len(any_) < 2 and not squares:
            continue
        goods, cafe, green, squares = goods or any_ or squares, cafe or any_ or squares, green or squares or any_, squares or any_
        any_ = any_ or squares
        age = {'retired': rng.randint(63, 84), 'student': rng.randint(17, 24), 'parent': rng.randint(25, 42), 'office': rng.randint(24, 58), 'street': rng.randint(26, 60)}[role]
        cell, pool = (int(at[0] // 250), int(at[1] // 250)), T.WOMEN if f else T.MEN
        few = min(called[cell][q] for q in pool)
        name, s = rng.choice([q for q in pool if called[cell][q] == few]), T.sur(rng, f)
        if (name, s) in names:
            continue
        names.add((name, s))
        called[cell][name] += 1
        tr = rng.sample(T.TRAITS, 2)
        while T.AGAINST.get(tr[0]) == tr[1] or T.AGAINST.get(tr[1]) == tr[0]:
            tr = rng.sample(T.TRAITS, 2)
        u = lambda x, v: round(x + rng.uniform(-v, v), 2)
        go = lambda h, v, long, act, where, chance=.9: [u(h, v), u(h + long, .2), act, where, chance]
        out = lambda *k: rng.choice([(a, squares) for a in k])
        use = ''
        if role == 'retired':
            job = ('пенсионер', 'пенсионерка')[f]
            week = [go(7.6, .6, .7, 'in', goods), go(10, .6, 2, rng.choice(('sit', 'sit', 'feed', 'chat')), green), go(13.6, .6, .7, 'in', any_), go(16, .6, 1.8, rng.choice(('sit', 'chat', 'stroll')), green), go(19, .5, .7, 'in', goods, .6)]
            rest = week
        elif role == 'student':
            job = ('студент', 'студентка')[f]
            week = [go(8, .5, 1.2, 'in', any_), go(10.6, .5, .6, 'in', cafe), go(12.8, .5, 1, *out('chat', 'study', 'phone')), go(15.2, .5, .8, 'in', any_), go(17.4, .5, 1.4, *out('chat', 'stroll', 'sit')), go(20.4, .6, 1, 'in', cafe, .8), go(22.4, .4, .6, 'stroll', squares, .5)]
            rest = [go(11, .8, 1.4, *out('stroll', 'chat', 'jog')), go(14, .6, .8, 'in', cafe), go(16.4, .6, 1.4, *out('chat', 'photo')), go(19.4, .6, 1.4, 'in', cafe)]
        elif role == 'parent':
            job = ('молодой папа', 'молодая мама')[f]
            week = [go(8.6, .5, .6, 'in', goods), go(10.6, .5, 1.8, rng.choice(('sit', 'stroll')), green), go(13.8, .5, .6, 'in', any_), go(16.2, .6, 1.8, rng.choice(('sit', 'chat', 'stroll')), green), go(19.2, .5, .6, 'in', goods, .7)]
            rest = week
        elif role == 'office':
            job = rng.choice(T.JOBS)[f]
            place = [rng.choice(any_)]
            week = [go(8.2, .5, .4, 'in', cafe, .7), [u(9.4, .2), u(12.6, .2), 'in', place, 1.0], go(13.4, .3, .6, rng.choice(('in', 'sit', 'stroll')), rng.choice((cafe, squares))), [u(14.9, .2), u(17.2, .3), 'in', place, 1.0], go(18.4, .4, .6, 'in', goods, .85), go(20.3, .5, 1, *out('stroll', 'chat', 'sit')), go(22, .4, .5, 'in', cafe, .4)]
            rest = [go(10.5, .8, .8, 'in', any_), go(12.8, .5, 1.4, *out('stroll', 'sit', 'jog', 'photo')), go(15.6, .5, .8, 'in', cafe), go(17.8, .5, .8, 'in', any_), go(20, .5, 1.2, *out('stroll', 'chat'))]
        else:
            kind = rng.choice(('sweep', 'sweep', 'music', 'photo'))
            job = {'sweep': ('дворник', 'дворник'), 'music': ('уличный музыкант', 'уличная певица'), 'photo': ('фотограф', 'фотограф')}[kind][f]
            use, h = 'sweep' if kind == 'sweep' else '', 6.5 if kind == 'sweep' else 12
            week = [go(h, .3, 3, kind, squares, 1.0), go(h + 4.2, .2, .6, 'in', cafe), go(h + 6, .2, 3, kind, squares, 1.0), go(h + 10.6, .3, .6, 'in', goods, .6)]
            rest = week
        topics, fix = rng.sample(T.INTERESTS, 3), lambda s: s if '|' not in s else s.split('|')[f]
        i, week, rest = len(people) + 1, T.clean(week), T.clean(rest)
        seen = [places[p] for r in (*week, *rest) for p in r[3]]
        friendly = round(min(.95, max(.15, rng.gauss(.55, .15) + (.2 if 'дружелюбный' in tr else 0) - (.2 if 'ворчливый' in tr or 'замкнутый' in tr else 0))), 2)
        people.append(dict(id=f'r{i:04d}', n=5000 + i, name=name, surname=s, age=age, gender='f' if f else 'm', job=job, role=role, work=None, house=house, flat=f'{house}/0', bed=f'{house}/0/bed_main', address=address, door=list(door),
                           round=[round(at[0]), round(at[1]), round(max(math.hypot(p['x'] - at[0], p['z'] - at[1]) for p in seen) + 20)], district='real', character=tr, friendliness=friendly, interests=topics, favPlaces=[], favFoods=[], relations=[], pets=[],
                           money=rng.randint(150, 1400), pace=round(rng.uniform(1.0, 1.25) if age < 60 else rng.uniform(.75, .95), 2),
                           voice=dict(greet=([fix(q) for t in tr for q in T.GREET.get(t, ())] + rng.sample(T.GREET_ANY, 2))[:3], small=[dict(topic=t, text=rng.choice(T.SMALL[t])) for t in topics], argue=['Не мешайте мне!', 'Полегче на поворотах.'],
                                      work=T.WORKING.get(use, ['Работа не волк, но и не ждёт.']), bad=['Ну и погодка…'], night=['Поздно уже, пора домой.'], bye=rng.sample(T.BYE, 2), joke=[rng.choice(T.JOKES)]),
                           schedule=dict(wake=round(week[0][0] - 1.2, 2), sleep=u(23.2, .5), workDays=[1, 2, 3, 4, 5], work=[week[0][0], week[0][1]]), week=week, rest=rest, look=T.look(rng, f, age, use)))
    used = {p for m in people for r in (*m['week'], *m['rest']) for p in r[3]}
    doc = dict(version=1, places={k: v for k, v in places.items() if k in used}, people=people)
    f = os.path.join(DIR, 'real_people.json')
    open(f, 'w', encoding='utf8', newline='\n').write(json.dumps(doc, ensure_ascii=False, separators=(',', ':')).replace('{"id":"r', '\n{"id":"r') + '\n')
    print(len(people), 'people in', len({p['house'] for p in people}), 'houses of', len(doors), 'with doors;', len(used), 'of', len(places), 'places:', dict(collections.Counter(p['use'] for p in doc['places'].values())), os.path.getsize(f) // 1000, 'KB')


main()
