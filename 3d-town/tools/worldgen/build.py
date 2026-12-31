"""python tools/worldgen/build.py [--stub] [--out FILE] [--cache FILE [--stale]] — writes shared/world.json atomically."""
import hashlib
import json
import math
import os
import pickle
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import town  # noqa: E402

PUB_KIND = dict(shop='shop', cafe='cafe', bakery='bakery', clinic='clinic', school='school', garage='garage', police='police', post='post', farm='farm', flowers='flowers', hall='hall', inn='inn')
PUB_NAME = dict(shop='Продукты', cafe='Кафе «У фонтана»', bakery='Пекарня', clinic='Клиника', school='Школа', garage='Автосервис', police='Полиция', post='Почта', farm='Ферма', flowers='Цветочная лавка', hall='Ратуша', inn='Гостиница')


class Stub:
    """Plain placeholder shells, used only while houses.py is missing (or with --stub)."""
    PUB = dict(hall=(15, 11), school=(16, 11), inn=(13, 10), farm=(13, 10), garage=(13, 9.5))

    def size(self, bid):
        if bid.startswith('pub_'):
            return self.PUB.get(bid[4:], (12, 9.5))
        n = int(bid[-2:])
        return 9.4 + (n * 7 % 5) * 0.5, 8.4 + (n * 3 % 4) * 0.4

    def site(self, bid):
        w, d = self.size(bid)
        return dict(w=w, d=d, clear=dict(front=1.6, back=0.6, left=0.6, right=0.6))

    def generate(self, bid):
        w, d = self.size(bid)
        hw, hd = w / 2, d / 2
        pub = bid.startswith('pub_')
        kind = PUB_KIND[bid[4:]] if pub else 'house'
        ids = lambda n: f'{bid}/{n}'
        rect = [[-hw + .22, -hd + .22, hw - .22, hd - .22]]
        P = [(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd)]
        dw = 1.05
        levels, col, sup = [], [], []
        for L, y in ((0, 0.2), (1, 3.2)):
            walls = []
            for i in range(4):
                a, b = P[i], P[(i + 1) % 4]
                front = i == 2
                op = [dict(id=ids(f'o{L}{i}'), kind='door', t=hw, w=dw, h=2.1, sill=0, door=ids('door_entry'))] if front and L == 0 else \
                    [dict(id=ids(f'o{L}{i}'), kind='window', t=math.dist(a, b) / 2, w=1.2, h=1.2, sill=0.9)]
                walls.append(dict(id=ids(f'w{L}{i}'), ax=a[0], az=a[1], bx=b[0], bz=b[1], ext=True, th=0.22, openings=op))
                segs = [(0, math.dist(a, b))] if not (front and L == 0) else [(0, hw - dw / 2), (hw + dw / 2, w)]
                ln = math.dist(a, b)
                for k, (s0, s1) in enumerate(segs):
                    m = (s0 + s1) / 2 / ln
                    nx, nz = (0, 1) if i == 0 else (-1, 0) if i == 1 else (0, -1) if i == 2 else (1, 0)
                    col.append(dict(id=ids(f'c{L}{i}{k}'), t='b', x=round(a[0] + (b[0] - a[0]) * m + nx * .11, 3), z=round(a[1] + (b[1] - a[1]) * m + nz * .11, 3),
                                    hw=round((s1 - s0) / 2, 3) if i % 2 == 0 else .11, hd=.11 if i % 2 == 0 else round((s1 - s0) / 2, 3), rotY=0, y0=y - .2, y1=y + 2.8, tag='wall', surf='wood', mass=0))
            room = dict(id=ids('living' if L == 0 else 'bedroom_main'), type='living' if L == 0 else 'bedroom_main', name='Гостиная' if L == 0 else 'Спальня', rects=rect, floorMat='wood', floorColor='#a9794b', wallColor='#efe3c8')
            levels.append(dict(level=L, y=y, h=2.8, outline=[list(p) for p in P], rooms=[room], walls=walls, holes=[[-hw + .3, -hd + .3, -hw + 1.4, hd - .6]] if L else []))
        sup.append(dict(id=ids('floor0'), x=0, z=0, hw=hw, hd=hd, rotY=0, kind='flat', y=0.2, tag='floor'))
        sup.append(dict(id=ids('step'), x=0, z=hd + .5, hw=1.0, hd=.5, rotY=0, kind='flat', y=0.1, tag='step'))
        zs0, zs1 = hd - 1.6, -hd + 1.0
        sup.append(dict(id=ids('stairs'), x=-hw + .85, z=(zs0 + zs1) / 2, hw=.55, hd=(zs0 - zs1) / 2, rotY=round(math.pi, 5), kind='ramp', y=.2, y1=3.2, tag='stairs'))
        sup.append(dict(id=ids('floor1'), x=.7, z=0, hw=hw - .7, hd=hd, rotY=0, kind='flat', y=3.2, tag='floor'))
        sup.append(dict(id=ids('floor1b'), x=-hw + .85, z=-hd + .5, hw=.6, hd=.5, rotY=0, kind='flat', y=3.2, tag='floor'))
        inter = []
        furn = []
        if not pub:
            for nm, x in (('bed_main', 1.2), ('bed_2', hw - 1.0)):
                furn.append(dict(id=ids(nm), kind='bed_double' if nm == 'bed_main' else 'bed_single', room=ids('bedroom_main'), level=1, x=x, y=3.2, z=-hd + 1.3, rotY=0, w=1.6 if nm == 'bed_main' else .95, d=2.05, h=.95, variant=0, color='#b5533c', color2='#efe3c8'))
                col.append(dict(id=ids('c' + nm), t='b', x=x, z=-hd + 1.3, hw=.8 if nm == 'bed_main' else .47, hd=1.0, rotY=0, y0=3.2, y1=3.8, tag=nm, surf='fabric', mass=0))
                inter.append(dict(id=ids(nm), kind='bed', label='Спать', b=bid, level=1, x=x, y=3.2, z=-hd + 2.8, rotY=round(math.pi, 4), ref=ids(nm), slots=[dict(x=x, y=3.75, z=-hd + 1.3, rotY=0, pose='lie')], tags=['own', 'sleep', 'lie']))
        n = int(bid[-2:]) if not pub else 0
        return dict(id=bid, number='', address='', name=PUB_NAME[bid[4:]] if pub else f'Дом {n}', kind=kind, access='public' if pub else 'private', owners=[], x=0, z=0, rotY=0, w=w, d=d, stub=True,
                    comfort=3, rooms_count=2, floors_count=2, condition=90, **({'playerHome': True} if n > 30 else {}),
                    style=dict(family='european', wall='timber', wallBase='stone', wallColor='#efe0c0', trimColor='#6b4a30', roof='gable', roofRidge='x', roofPitch=42, roofMat='tile', roofColor=['#b5452f', '#4f6f8f', '#a8502f'][n % 3], overhang=.6, doorColor='#7a4a2a', shutters=True, shutterColor='#5b7f5a', windowStyle='cross'),
                    levels=levels, doors=[dict(id=ids('door_entry'), kind='entry', level=0, x=0, y=.2, z=hd - .11, rotY=0, w=dw, h=2.1, hinge=-1, swing=-1, style='panel', color='#7a4a2a')],
                    stairs=[dict(id=ids('stairs'), **{'from': 0, 'to': 1}, w=1.1, parts=[dict(kind='flight', x=-hw + .85, z=(zs0 + zs1) / 2, hw=.55, hd=(zs0 - zs1) / 2, rotY=round(math.pi, 5), y=.2, y1=3.2)], rails=[], steps=16)],
                    features=[dict(kind='chimney', x=hw * .5, z=0)], furniture=furn, lights=[dict(id=ids(f'l{L}'), room=levels[L]['rooms'][0]['id'], level=L, x=0, y=y + 2.6, z=0, kind='ceiling') for L, y in ((0, .2), (1, 3.2))],
                    supports=sup, colliders=col, interact=inter)


class Houses:
    """Adapter over HOUSES' generator with caching."""

    def __init__(self, cache=None, stale=False):
        import houses
        self.h = houses
        self.c, self.s = {}, {}
        self.stub, self.bad = Stub(), {}
        self.cache = cache
        if cache:  # speeds up layout work: buildings are reused while their sources are unchanged
            src = ''.join(open(os.path.join(HERE, f), encoding='utf8').read() for f in sorted(os.listdir(HERE)) if f.endswith('.py') and f not in ('town.py', 'build.py', 'validate_town.py'))
            self.key = hashlib.md5(src.encode()).hexdigest()
            try:
                key, self.c, self.s, self.bad = pickle.load(open(cache, 'rb'))
                if key != self.key and not stale:
                    self.c, self.s, self.bad = {}, {}, {}
            except (OSError, pickle.PickleError, ValueError, EOFError):
                pass

    def save(self):
        if self.cache:
            pickle.dump((self.key, self.c, self.s, self.bad), open(self.cache, 'wb'))

    def _load(self, bid):
        if bid in self.c:
            return
        try:
            self.c[bid], self.s[bid] = self.h.generate_building(bid), self.h.site_info(bid)
        except Exception as e:  # keep the town buildable while a plan is being worked on
            self.bad[bid] = f'{type(e).__name__}: {e}'
            self.c[bid], self.s[bid] = self.stub.generate(bid), self.stub.site(bid)

    def generate(self, bid):
        self._load(bid)
        return self.c[bid]

    def site(self, bid):
        self._load(bid)
        return self.s[bid]


def rounded(o):
    if isinstance(o, float):
        v = round(o, 3)
        return int(v) if v == int(v) else v
    if isinstance(o, dict):
        return {k: rounded(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [rounded(v) for v in o]
    return o


def write_atomic(path, data):
    tmp = f'{path}.{os.getpid()}.tmp'
    with open(tmp, 'w', encoding='utf8', newline='\n') as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    for k in range(20):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:  # a reader holds the file on Windows
            time.sleep(0.25)
    os.replace(tmp, path)


def prune(w):
    """Drop optional yard/forest extras that ended up unreachable (e.g. after a house plan changed)."""
    import validate_town
    gone = []
    for _ in range(3):
        err, *_x = validate_town.validate(w)
        ids = {e.split()[1] for e in err if e.startswith('interact ') and ('unreachable' in e or 'blocked' in e or 'no ground' in e)}
        ids = {i for i in ids if i.split('/')[1].rsplit('_', 1)[0] not in KEEP}
        if not ids:
            break
        refs = {q['ref'] for q in w['interact'] if q['id'] in ids and not q['ref'].startswith(('tree', 'bush'))}
        gone += sorted(ids)
        w['interact'] = [q for q in w['interact'] if q['id'] not in ids and q['ref'] not in refs]
        w['props'] = [q for q in w['props'] if q['id'] not in refs]
        w['colliders'] = [q for q in w['colliders'] if q.get('ref') not in refs]
    return gone


KEEP = {'fountain_main', 'bus_stop', 'market_stall', 'fishing_spot', 'well', 'chess_table_out'}


def main():
    a = sys.argv[1:]
    out = a[a.index('--out') + 1] if '--out' in a else os.path.join(HERE, '..', '..', 'shared', 'world.json')
    prov, kind = None, 'stub'
    if '--stub' not in a:
        try:
            prov = Houses(a[a.index('--cache') + 1] if '--cache' in a else None, '--stale' in a)
            prov.site('house_01')
            kind = 'houses.py'
        except ModuleNotFoundError as e:
            if e.name != 'houses':
                raise
            prov = None
    prov = prov or Stub()
    t0 = time.time()
    w, warn = town.generate(prov)
    if hasattr(prov, 'save') and '--stale' not in a:
        prov.save()
    w = rounded(w)
    for g in prune(w):
        print('pruned', g)
    data = json.dumps(w, ensure_ascii=False, separators=(',', ':'))
    json.loads(data)
    write_atomic(os.path.abspath(out), data)
    for k, m in getattr(prov, 'bad', {}).items():
        print(f'STUB {k}: {m[:140]}')
    for m in warn:
        print('warn:', m)
    print(f'{kind}: {len(data.encode()) / 1e6:.2f} MB, {time.time() - t0:.1f}s, buildings {len(w["buildings"])}, trees {len(w["trees"])}, props {len(w["props"])}, colliders {len(w["colliders"])}, interact {len(w["interact"])}')


if __name__ == '__main__':
    main()
