"""The real Kharkiv, 1 metre = 1 metre, from OpenStreetMap (© OpenStreetMap contributors, ODbL).

    python -X utf8 tools/worldgen/real/build.py MAP.json --out DIR [--plan FILE.png]

MAP.json is an Overpass answer (out body;>;out skel qt). Writes a world in the format of shared/world: the present city stays where it is (players' homes), the real
districts stand east of it until they are complete. A new district = one more MAP.json on the command line; everything is cut into 64 m pieces.
New against docs/CITY.md: chunk list `real` = houses with their true outline, index `tracks` = tram rails without a line.
  {id, poly:[[x,z]..] anticlockwise seen from above with the front edge first, holes, y, floors, style, kind, use:[shop kinds], address, name, edges: bits of street sides}
"""
import collections
import colorsys
import glob
import json
import math
import os
import random
import re
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
CITY = os.path.join(ROOT, 'shared', 'world')
sys.path.insert(0, os.path.join(ROOT, 'tools', 'worldgen', 'city'))
import geo  # noqa: E402

arg = lambda k, d=None: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else d
MAPS = [a for i, a in enumerate(sys.argv[1:], 1) if a.endswith('.json') and not sys.argv[i - 1].startswith('--')]
# the red line of the metro goes on from the small city: name here, entrances of the map that may become its pavilion
METRO = [('vokzal', 'Южный вокзал', 'Вокзальн'), ('bazar', 'Благовещенский базар', 'Центральный рынок'), ('maidan', 'Майдан Конституции', 'Площадь Конституции|Майдан Конституц'),
         ('beketov', 'Архитектора Бекетова', 'Архитектора Бекетова|Архітектора Бекетова'), ('sad', 'Сад Шевченко', 'Университет')]      # backend/sim/metro.py LINES knows the names
SHIFT = (3700.0, 0.0)                # the fixed point (Sumska near Poetry Square) in the game
LIFT = 2.6                           # the relief of the small city was flattened: 7 m there are 18 m in reality
T = 64
R2 = lambda v: round(v, 2)
rng = random.Random(1654)            # the year Kharkiv was founded
WORLD = lambda lat, lon: (geo.real(lat, lon)[0] + SHIFT[0], geo.real(lat, lon)[1] + SHIFT[1])
ROADS = dict(primary=('road', 'avenue', 13.0, 3.4), secondary=('road', 'street', 10.0, 2.8), tertiary=('road', 'street', 8.5, 2.6), residential=('street', 'lane', 6.5, 2.0), unclassified=('street', 'lane', 6.5, 2.0),
             primary_link=('street', 'lane', 6.0, 1.5), secondary_link=('street', 'lane', 6.0, 1.5), tertiary_link=('street', 'lane', 6.0, 1.5), service=('street', 'drive', 3.6, 0.0))
PATHS = dict(pedestrian=('cobble', 5.0), footway=('slab', 2.0), steps=('slab', 2.0), path=('gravel', 1.6), track=('gravel', 2.6))
USE = dict(cafe='cafe', restaurant='cafe', fast_food='cafe', bar='cafe', pub='cafe', pharmacy='pharmacy', bank='bank', bureau_de_change='bank', post_office='post', clinic='clinic', dentist='clinic', kiosk='grocery', convenience='grocery',
           supermarket='grocery', bakery='bakery', clothes='clothes', hairdresser='salon', beauty='salon', florist='flowers', furniture='furniture', interior_decoration='furniture', copyshop='workshop', car_repair='workshop', tyres='workshop', library='books', cinema='cinema', general='grocery', mall='clothes', department_store='clothes', second_hand='clothes', coffee='cafe', stationery='books')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from parts import ROUND, cover, measure, num          # noqa: E402
RULES = [('льськ', 'льск'), (r'\bвулиця\b', 'улица'), (r'\bВулиця\b', 'Улица'), (r'\bмайдан\b', 'площадь'), (r'\bМайдан\b', 'Площадь'), (r'\bпровулок\b', 'переулок'), (r'\bпроїзд\b', 'проезд'), (r'\bузвіз\b', 'спуск'), (r'\bнабережна\b', 'набережная'), (r'\bв[’\']їзд\b', 'въезд'),
         ('івськ', 'овск'), ('ївськ', 'евск'), (r'ський\b', 'ский'), (r'ська\b', 'ская'), (r'ське\b', 'ское'), (r'цька\b', 'цкая'), (r'цький\b', 'цкий'), (r'ний\b', 'ный'), (r'на\b(?= (улица|набережная))', 'ная'), ('ї', 'и'), ('і', 'и'), ('є', 'е'), ('ґ', 'г'), ("[’']", 'ъ')]
WORDS = {'Панасівка': 'Панасовка', 'Привокзальний майдан': 'Вокзал', 'Театр для дітей та юнацтва': 'Театр для детей и юношества', 'Сергіївський майдан': 'Сергиевская площадь', 'Рибний майдан': 'Рыбная площадь', 'вулиця Трінклера': 'Улица Тринклера',
         'Пантелеймонівський храм': 'Пантелеймоновский храм', 'Лосівський провулок': 'Лосевский переулок', 'Різниківський провулок': 'Резниковский переулок', 'вулиця Сотника Костюченка': 'Улица Сотника Костюченко', 'Чоботарська вулиця': 'Чеботарская улица'}      # stops of the trams
TIDY = {'Севастопольськая улица': 'Севастопольская улица', 'Сквер Вогню': 'Сквер Огня', 'Сквер Героив Небеснои Сотни': 'Сквер Героев Небесной Сотни', 'Сквер Палацу культури зализничникив': 'Сквер Дворца железнодорожников', 'Сквер Владислави Черних': 'Сквер Владиславы Черных', 'Алея дружби': 'Аллея дружбы',
        'Музичный фонтан': 'Музыкальный фонтан', 'Сквер по вул. Клочковский, 1': 'Сквер на Клочковской', 'Бегемот': 'Пруд бегемота', 'Пеликан розовый и Баклан большой': 'Пруд с пеликанами', 'McДрайв': 'Автокафе',
        'улица Гостинный Двор': 'улица Гостиный Двор', 'улица Квиткы-Основьяненко': 'улица Квитки-Основьяненко', 'переулок Воробйова': 'переулок Воробьёва', 'улица Воробйова': 'улица Воробьёва', 'Сквер "Стрелка"': 'Сквер «Стрелка»', 'Мост "Стрелка"': 'Мост «Стрелка»',
        'улица Полтавский шлях': 'Полтавский Шлях', 'Проспект Аэрокосмический': 'Аэрокосмический проспект', 'улица Багалия': 'улица Багалея', 'улица Скрыпника': 'улица Скрипника'}      # the last touch: what the rules leave mixed
LINES = [('3', '#c8402f'), ('27', '#2f6fb0'), ('5', '#3f8f4f'), ('7', '#8a4fb5'), ('1', '#d08a1f'), ('16', '#2b8f8f')]      # numbers of trams of the city that the small one does not have
SERVES = dict(bank='Банк', post='Почта', clinic='Клиника')        # no goods: a deposit, letters, a doctor
WORK = [('konst', 'Площадь Конституции', 3640, 450), ('svobody', 'Площадь Свободы', 3440, -1110), ('vokzal', 'Привокзальная площадь', 1765, 752), ('opera', 'Театральный сквер у оперы', 3720, -330), ('serg', 'Сергиевская площадь', 3417, 860),
        ('rybna', 'Рыбная площадь', 3530, 1225), ('shevch', 'Сад Шевченко', 3640, -520), ('strelka', 'Сквер «Стрелка»', 3320, 1030), ('pokrov', 'Покровский сквер', 3478, 590), ('arch', 'Площадь Архитекторов', 4255, -226), ('puhkin', 'Пушкинская улица', 4050, 100), ('poltav', 'Полтавский Шлях', 2978, 901)]
LINKS = [((1188, 312), (1492, -93), 'Озерянская улица'), ((1188, 532), (1487, 1082), 'Полтавский Шлях')]
STANDS = [(3650, 470), (3340, -1130), (1800, 740), (2780, 90), (3800, -330), (4050, 100), (3580, 1090), (3130, 700), (2978, 901), (3900, 1100), (2300, 200), (4300, -700)]
SELLS = dict(cafe=('pub_cafe', 'Кафе'), bakery=('pub_bakery', 'Пекарня'), flowers=('pub_flowers', 'Цветы'), grocery=('pub_shop', 'Продукты'))     # shops of the economy that the doors of the centre belong to
SELLS.update(pharmacy=('pub_clinic', 'Аптека'), clothes=('pub_shop', 'Одежда'), furniture=('pub_shop', 'Мебель'), workshop=('pub_garage', 'Мастерская'))
COLOR = dict(white='#e9e6de', yellow='#e2c978', red='#a8503e', brown='#8d6a50', beige='#dccba6', grey='#a9a8a2', gray='#a9a8a2', orange='#d09a5e', pink='#d9aaa0', green='#9db08c', blue='#8fa6ba', black='#4b4a48', silver='#b6bac0', cream='#e9dfc4')


def calm(c):
    """A colour of the map as paint on a wall: pure yellow or red of the tag would glow."""
    r, g, b = (int(c[i:i + 2], 16) / 255 for i in (1, 3, 5))
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    r, g, b = colorsys.hls_to_rgb(h, min(max(l, .3), .9), min(s, .42))
    return '#%02x%02x%02x' % tuple(round(v * 255) for v in (r, g, b))


def area(p):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(p, p[1:] + p[:1])) / 2


def inside(p, x, z):
    c = False
    for a, b in zip(p, p[1:] + p[:1]):
        if (a[1] > z) != (b[1] > z) and x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]:
            c = not c
    return c


def thin(p, e, ring=False):
    """points that bend the line by more than e"""
    if ring:
        k = max(range(len(p)), key=lambda i: math.dist(p[i], p[0]))
        return thin(p[:k + 1], e)[:-1] + thin(p[k:] + p[:1], e)[:-1]
    if len(p) < 3:
        return p
    (ax, az), (bx, bz) = p[0], p[-1]
    L = math.hypot(bx - ax, bz - az)
    d = [abs((bx - ax) * (az - q[1]) - (ax - q[0]) * (bz - az)) / L if L > .01 else math.dist(q, p[0]) for q in p]
    k = max(range(1, len(p) - 1), key=lambda i: d[i])
    return thin(p[:k + 1], e)[:-1] + thin(p[k:], e) if d[k] > e else [p[0], p[-1]]


class Real:
    def __init__(self):
        self.w = json.load(open(os.path.join(CITY, 'index.json'), encoding='utf8'))
        self.ch = {d['id']: d for f in glob.glob(os.path.join(CITY, 'c_*.json')) for d in [json.load(open(f, encoding='utf8'))]}
        self.nodes, self.ways, self.rels = {}, {}, {}
        for m in MAPS:
            for e in json.load(open(m, encoding='utf8'))['elements']:
                if e['type'] == 'node':
                    if e['id'] not in self.nodes or e.get('tags'):
                        self.nodes[e['id']] = (*WORLD(e['lat'], e['lon']), e.get('tags') or {})
                elif e['type'] == 'way':
                    if e['id'] not in self.ways or e.get('tags'):
                        self.ways[e['id']] = (e.get('nodes') or [], e.get('tags') or {})
                else:
                    self.rels[e['id']] = e
        # the piece of ground that is complete: what the map was asked for
        a, b = WORLD(50.010, 36.200), WORLD(49.979, 36.247)
        self.box = (math.ceil(a[0] / T) * T, math.ceil(a[1] / T) * T, math.floor(b[0] / T) * T, math.floor(b[1] / T) * T)
        x0, z0, x1, z1 = self.box
        self.px = lambda p: ((p[0] - x0), (p[1] - z0))
        self.size = (x1 - x0, z1 - z0)
        self.out = collections.defaultdict(lambda: collections.defaultdict(list))
        self.n = collections.Counter()

    def pts(self, ids):
        return [self.nodes[i][:2] for i in ids if i in self.nodes]

    def ru(self, t, key='name'):
        n = self._say(t, key)
        return TIDY.get(n) or ('Пруд с птицами' if len(n) > 60 and n.startswith('Лебедь') else n)

    def _say(self, t, key):
        """The Russian name of a street or a stop: from the map, from another piece of the same street, or by the usual rules."""
        n = (t.get(key) or '').strip()
        if key == 'name' and t.get('name:ru'):
            return t['name:ru'].strip()
        if not hasattr(self, '_ru'):
            self._ru = {t['name'].strip(): t['name:ru'].strip() for L in (self.ways.values(), ((0, r.get('tags') or {}) for r in self.rels.values()), ((0, q[2]) for q in self.nodes.values())) for _, t in L if t.get('name') and t.get('name:ru')}
            self._ru.update(WORDS)
        if n in self._ru or not n:
            return self._ru.get(n, n)
        if re.search('[ыэё]', n) or not re.search('[а-яіїєґ]', n):
            return n
        for a, b in RULES:
            n = re.sub(a, b, n)
        return n

    def into(self, p, m=0):
        return self.box[0] - m <= p[0] < self.box[2] + m and self.box[1] - m <= p[1] < self.box[3] + m

    def put(self, kind, o, x=None, z=None):
        x, z = o['x'] if x is None else x, o['z'] if z is None else z
        self.out[f'{math.floor(x / T)}:{math.floor(z / T)}'][kind].append(o)

    def rings(self, rel, role='outer'):
        """closed outlines of a multipolygon"""
        parts = [list(self.ways[m['ref']][0]) for m in rel.get('members', ()) if m['type'] == 'way' and m['ref'] in self.ways and (m.get('role') or 'outer') == role and len(self.ways[m['ref']][0]) > 1]
        out = []
        while parts:
            r = parts.pop()
            while r[0] != r[-1]:
                k = next((i for i, q in enumerate(parts) if r[-1] in (q[0], q[-1])), None)
                if k is None:
                    break
                q = parts.pop(k)
                r += q[1:] if q[0] == r[-1] else q[::-1][1:]
            if r[0] == r[-1] and len(r) > 3:
                out.append(self.pts(r[:-1]))
        return out

    def areas(self, test):
        """(outline, holes, tags, id) of every closed shape whose tags pass"""
        for i, (n, t) in self.ways.items():
            if t and len(n) > 3 and n[0] == n[-1] and test(t):
                p = self.pts(n[:-1])
                if len(p) > 2:
                    yield p, [], t, f'w{i}'
        for i, r in self.rels.items():
            t = r.get('tags') or {}
            if test(t):
                holes = self.rings(r, 'inner')
                for k, p in enumerate(self.rings(r)):
                    yield p, [h for h in holes if inside(p, *h[0])], t, f'r{i}_{k}'

    # ------------------------------------------------------------------ ground
    def ground(self):
        x0, z0, x1, z1 = self.box
        R = self.w['relief']
        old = np.array(R['h'], dtype=np.float32).reshape(R['nz'], R['nx'])
        X1, Z0, Z1 = x1 + T, min(z0 - T, R['z0']), max(z1 + T, R['z0'] + (R['nz'] - 1) * 4)
        nx, nz = (X1 - R['x0']) // 4 + 1, (Z1 - Z0) // 4 + 1
        h = np.zeros((nz, nx), dtype=np.float32)
        # the small city was modelled after the real relief: read it back through its own projection on a 16 m grid
        gx, gz = np.arange(x0, x1 + 1, 16), np.arange(z0, z1 + 1, 16)
        g = np.zeros((len(gz), len(gx)), dtype=np.float32)
        for j, z in enumerate(gz):
            for i, x in enumerate(gx):
                lat, lon = geo.C_LAT - (z - SHIFT[1]) / geo.M_LAT, geo.C_LON + (x - SHIFT[0]) / geo.M_LON
                a, b = geo.g(lat, lon)
                u, v = int((a - R['x0']) / 4), int((b - R['z0']) / 4)
                g[j, i] = max(0, old[min(max(v, 0), R['nz'] - 1), min(max(u, 0), R['nx'] - 1)])
        big = Image.fromarray(g).filter(ImageFilter.BoxBlur(1)) if False else Image.fromarray(g)
        k = np.ones(7) / 7                                            # 100 m of smoothing: no house terraces of the small city
        a = np.asarray(big)
        for _ in range(2):
            a = np.apply_along_axis(lambda r: np.convolve(np.pad(r, 3, mode='edge'), k, 'valid'), 1, a)
            a = np.apply_along_axis(lambda r: np.convolve(np.pad(r, 3, mode='edge'), k, 'valid'), 0, a)
        W, H = (x1 - x0) // 4 + 1, (z1 - z0) // 4 + 1
        big = np.asarray(Image.fromarray(a.astype(np.float32)).resize((W, H), Image.BICUBIC)) * LIFT
        # down to the water near rivers, down to nothing at the rim
        wet = Image.new('L', (W, H), 0)
        d = ImageDraw.Draw(wet)
        for p in self.water:
            d.polygon([((q[0] - x0) / 4, (q[1] - z0) / 4) for q in p], fill=255)
        dist = np.full((H, W), 99.0, dtype=np.float32)
        m = np.asarray(wet) > 0
        cur = m.copy()
        for s in range(0, 24):
            dist[cur & (dist > 90)] = s * 4
            n = cur.copy()
            n[1:] |= cur[:-1]; n[:-1] |= cur[1:]; n[:, 1:] |= cur[:, :-1]; n[:, :-1] |= cur[:, 1:]
            cur = n
        smooth = lambda a, b, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - a) / (b - a), 0, 1))
        jj, ii = np.mgrid[0:H, 0:W]
        rim = np.minimum(np.minimum(ii, W - 1 - ii), np.minimum(jj, H - 1 - jj)) * 4
        big = np.clip(big, 0, None) * smooth(8, 92, dist) * smooth(0, 120, rim)
        oj, oi = (R['z0'] - Z0) // 4, 0
        h[oj:oj + R['nz'], oi:oi + R['nx']] = old
        sj, si = (z0 - Z0) // 4, (x0 - R['x0']) // 4
        h[sj:sj + H, si:si + W] = big
        self.h, self.hx, self.hz = h / 1.0, R['x0'], Z0
        self.w['relief'] = dict(x0=R['x0'], z0=Z0, step=4, nx=int(nx), nz=int(nz), h=[int(round(v)) for v in h.ravel()])

    def at(self, x, z):
        u, v = (x - self.hx) / 4, (z - self.hz) / 4
        i, j = min(max(int(u), 0), self.h.shape[1] - 2), min(max(int(v), 0), self.h.shape[0] - 2)
        u, v, h = u - i, v - j, self.h
        return float((h[j, i] * (1 - u) + h[j, i + 1] * u) * (1 - v) + (h[j + 1, i] * (1 - u) + h[j + 1, i + 1] * u) * v) / 100

    # ------------------------------------------------------------------ water
    def rivers(self):
        """the outline of a river as one bank forth and the other back, measured across its middle line"""
        self.water, self.bodies = [], []
        pools = [(p, t, i) for p, _, t, i in self.areas(lambda t: t.get('natural') == 'water') if area(p) and abs(area(p)) > 60]
        self.water = [p for p, _, _ in pools]
        flow = [i for i, t, _ in [(p, t, i) for p, t, i in pools] if t.get('water') == 'river' or t.get('name') in ('Лопань', 'Харків', 'Уди')]
        lines = self.join([(self.pts(n), t) for n, t in self.ways.values() if t.get('waterway') in ('river', 'canal')])
        for k, (L, t) in enumerate(lines):
            L = self.even(L, 7)
            left, right = [], []
            runs = []
            for i, p in enumerate(L):
                a, b = L[max(0, i - 2)], L[min(len(L) - 1, i + 2)]
                l = math.dist(a, b) or 1
                nx, nz = -(b[1] - a[1]) / l, (b[0] - a[0]) / l
                hit = [None, None]
                home = next((q for q in flow if inside(q, *p)), None) if self.into(p) else None
                if home:
                    for s in (0, 1):
                        best = 80
                        for q in flow:
                            for c, d in zip(q, q[1:] + q[:1]):
                                ex, ez = d[0] - c[0], d[1] - c[1]
                                det = nx * (1 - 2 * s) * -ez + ex * nz * (1 - 2 * s)
                                if abs(det) < 1e-9:
                                    continue
                                u = ((c[0] - p[0]) * -ez + ex * (c[1] - p[1])) / det
                                v = (nx * (1 - 2 * s) * (c[1] - p[1]) - nz * (1 - 2 * s) * (c[0] - p[0])) / det
                                if 0 < u < best and 0 <= v <= 1 and not any(o is not q and inside(o, p[0] + nx * (1 - 2 * s) * (u + .5), p[1] + nz * (1 - 2 * s) * (u + .5)) for o in flow):
                                    best = u
                        hit[s] = (p[0] + nx * (1 - 2 * s) * best, p[1] + nz * (1 - 2 * s) * best) if best < 80 else None
                if all(hit):
                    left.append(hit[0]), right.append(hit[1])
                elif left:
                    runs.append((left, right))
                    left, right = [], []
            if left:
                runs.append((left, right))
            for a, b in runs:
                if len(a) < 4:
                    continue
                soft = lambda r: [r[0]] + [tuple((r[i - 1][c] + 2 * r[i][c] + r[i + 1][c]) / 4 for c in (0, 1)) for i in range(1, len(r) - 1)] + [r[-1]]
                a, b = soft(soft(a)), soft(soft(b))
                self.bodies.append(dict(id=f'riv_real{len(self.bodies) + 1}', name=self.ru(t) or 'Река', kind='river', poly=[[R2(x), R2(z)] for x, z in a + b[::-1]], flow=[R2((a[-1][0] - a[0][0]) / (math.dist(a[0], a[-1]) or 1)), R2((a[-1][1] - a[0][1]) / (math.dist(a[0], a[-1]) or 1))]))
        for p, t, i in pools:
            if p not in flow and all(self.into(q, -6) for q in p):
                p = thin(p, .5, True)
                if len(p) > 4:
                    self.bodies.append(dict(id=f'pond_real{len(self.bodies) + 1}', name=self.ru(t) or 'Пруд', kind='pond', poly=[[R2(x), R2(z)] for x, z in p], flow=[0, 0]))
        self.water = [b['poly'] for b in self.bodies]
        self.n['water'] = len(self.bodies)

    def even(self, L, d):
        o = [L[0]]
        for a, b in zip(L, L[1:]):
            n = max(1, round(math.dist(a, b) / d))
            o += [(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n) for k in range(1, n + 1)]
        return o

    def join(self, items, key=lambda t: t.get('name')):
        """ways that go on in each other with the same key become one line"""
        by = collections.defaultdict(list)
        for p, t in items:
            if len(p) > 1:
                by[key(t)].append((list(p), t))
        out = []
        for L in by.values():
            while L:
                p, t = L.pop()
                go = True
                while go:
                    go = False
                    for i, (q, _) in enumerate(L):
                        if q[0] == p[-1]:
                            p += q[1:]
                        elif q[-1] == p[0]:
                            p = q + p[1:]
                        else:
                            continue
                        L.pop(i)
                        go = True
                        break
                out.append((p, t))
        return out

    def cut(self, p, m=-4):
        """the runs of a line that lie in the box"""
        out, run = [], []
        for q in self.even(p, 25):
            if self.into(q, m):
                run.append(q)
            elif run:
                out.append(run)
                run = []
        return [thin(r, .25) for r in out + [run] if len(r) > 1]

    # ------------------------------------------------------------------ streets
    def streets(self):
        self.roads = []
        name = lambda t: self.ru(t)
        lanes = lambda t: int(t['lanes']) if (t.get('lanes') or '').isdigit() else 0
        cars = [(self.pts(n), t) for n, t in self.ways.values() if t.get('highway') in ROADS and t.get('area') != 'yes' and not (t['highway'] == 'service' and (t.get('service') in ('parking_aisle', 'drive-through') or t.get('tunnel'))) and t.get('tunnel') != 'yes']
        for p, t in self.join(cars, lambda t: (t['highway'], name(t), t.get('oneway') == 'yes', lanes(t))):
            kind, cls, wd, pave = ROADS[t['highway']]
            one = t.get('oneway') == 'yes'
            if lanes(t) and t['highway'] != 'service':
                wd = min(22, max(6, lanes(t) * 3.3))
            elif one and cls != 'drive':
                wd *= .7
            for q in self.cut(p):
                if sum(map(math.dist, q, q[1:])) < 8:
                    continue
                o = dict(id=f'st_r{len(self.roads) + 1}', kind=kind, surface='asphalt', width=R2(wd), points=[[R2(x), R2(z)] for x, z in q], closed=False, name=name(t) or 'Проезд', cls=cls)
                if pave:
                    o['sidewalk'] = pave
                self.roads.append(o)
        self.cars = len(self.roads)
        for p, t in self.join([(self.pts(n), t) for n, t in self.ways.values() if t.get('highway') in PATHS and t.get('area') != 'yes' and t.get('footway') not in ('crossing', 'sidewalk') and t.get('tunnel') != 'yes' and t.get('indoor') != 'yes'], lambda t: (t['highway'], name(t))):
            s, wd = PATHS[t['highway']]
            for q in self.cut(p):
                if sum(map(math.dist, q, q[1:])) > 9:
                    self.roads.append(dict(id=f'pa_r{len(self.roads) + 1}', kind='path', surface=s, width=wd, points=[[R2(x), R2(z)] for x, z in q], closed=False, **(dict(name=name(t)) if name(t) else {})))
        self.plazas = []
        for p, h, t, i in self.areas(lambda t: t.get('highway') in ('pedestrian', 'footway') and (t.get('area') == 'yes' or t.get('type') == 'multipolygon') or t.get('place') == 'square' or t.get('amenity') == 'parking' and t.get('parking') in (None, 'surface')):
            if all(self.into(q, -2) for q in p) and abs(area(p)) > 30:
                self.plazas.append(dict(id=f'pl_r{len(self.plazas) + 1}', surface='asphalt' if t.get('amenity') else 'cobble' if t.get('place') else 'slab', shape='poly', poly=[[R2(x), R2(z)] for x, z in thin(p, .4, True)]))
        self.paint()

    def paint(self):
        """rasters and the search grid of the streets as they are now"""
        self.road = Image.new('L', self.size)
        self.walk = Image.new('L', self.size)
        for g, w in ((ImageDraw.Draw(self.road), lambda r: r['width']), (ImageDraw.Draw(self.walk), lambda r: r['width'] + 2 * r.get('sidewalk', 0))):
            for r in self.roads:
                if g._image is self.road and r['kind'] == 'path':
                    continue
                g.line([self.px(p) for p in r['points']], fill=1, width=max(1, round(w(r))), joint='curve')
        self.segs = collections.defaultdict(list)
        for r in self.roads[:self.cars]:
            for a, b in zip(r['points'], r['points'][1:]):
                for k in {(int(x // T), int(z // T)) for x, z in self.even([a, b], 20)}:
                    self.segs[k].append((a, b, r))

    def trim(self):
        """Yards: a way through a house (an arch in life) ends at its wall, a tight one gets narrower."""
        walls = collections.defaultdict(list)
        for o in self.real:
            for ring in [o['poly'], *o.get('holes', ())]:
                for a, b in zip(ring, ring[1:] + ring[:1]):
                    for k in {(int(x // 8), int(z // 8)) for x, z in self.even([a, b], 4)}:
                        walls[k].append((a, b))
        solid = np.asarray(self.solid, dtype=bool)

        def room(x, z, far):
            i, j = self.px((x, z))
            if solid[min(max(int(j), 0), self.size[1] - 1), min(max(int(i), 0), self.size[0] - 1)]:
                return 0
            r, i, j = far, int(x // 8), int(z // 8)
            for a, b in {w for u in range(-1, 2) for v in range(-1, 2) for w in map(lambda q: (tuple(q[0]), tuple(q[1])), walls.get((i + u, j + v), ()))}:
                ux, uz = b[0] - a[0], b[1] - a[1]
                t = min(1, max(0, ((x - a[0]) * ux + (z - a[1]) * uz) / (ux * ux + uz * uz or 1)))
                r = min(r, math.hypot(a[0] + ux * t - x, a[1] + uz * t - z))
            return r
        out, cars = [], 0
        for k, r in enumerate(self.roads):
            half, yard = r['width'] / 2, r.get('cls') == 'drive' or r['kind'] == 'path'
            P = self.even(r['points'], 1.5)
            Q = [room(x, z, half + .5) for x, z in P]
            if min(Q) < half + .15:
                self.n['tight'] += 1
                if yard:
                    low = .8 if r['kind'] == 'path' else 1.5
                    ok = sorted(q for q in Q if q >= low)
                    if not ok:
                        continue
                    r['width'] = R2(2 * min(half, max(low, ok[len(ok) // 20] - .15)))
                    runs, run = [], []
                    for p, q in zip(P, Q):
                        if q >= r['width'] / 2 - .1:
                            run.append(p)
                        elif run:
                            runs.append(run)
                            run = []
                    runs = [thin(q, .12) for q in [*runs, run] if len(q) > 5]
                    for i, q in enumerate(runs):
                        out.append({**r, 'id': r['id'] + ('' if not i else f'_{i}'), 'points': [[R2(x), R2(z)] for x, z in q]})
                    cars += len(runs) * (k < self.cars)
                    continue
                r['width'] = R2(2 * max(min(2.4, half), min(half, min(Q) - .2)))
            out.append(r)
            cars += k < self.cars
        self.roads, self.cars = out, cars
        self.paint()

    def clear(self, x, z, m):
        """Nobody drives here: m metres from every carriageway"""
        i, j = int(x // T), int(z // T)
        for u in range(-1, 2):
            for v in range(-1, 2):
                for a, b, r in self.segs.get((i + u, j + v), ()):
                    ux, uz = b[0] - a[0], b[1] - a[1]
                    t = min(1, max(0, ((x - a[0]) * ux + (z - a[1]) * uz) / (ux * ux + uz * uz or 1)))
                    if (a[0] + ux * t - x) ** 2 + (a[1] + uz * t - z) ** 2 < (r['width'] / 2 + m) ** 2:
                        return False
        return True

    def near(self, x, z, big=False, far=60):
        best = (far, None, None, 0)
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for a, b, r in self.segs.get((int(x // T) + i, int(z // T) + j), ()):
                    if big and r['cls'] == 'drive':
                        continue
                    dx, dz = b[0] - a[0], b[1] - a[1]
                    t = max(0, min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz or 1)))
                    q = (a[0] + t * dx, a[1] + t * dz)
                    d = math.dist(q, (x, z))
                    if d < best[0]:
                        best = (d, q, r, math.atan2(-dz, dx))
        return best

    # ------------------------------------------------------------------ houses
    def parts(self, o, own, t, S, fl, front):
        """Adds the parts to a house; its own outline is not drawn when they fill it (`body` 0)."""
        sac = t.get('building') in ('church', 'cathedral', 'chapel', 'temple', 'mosque', 'synagogue', 'monastery') or t.get('amenity') == 'place_of_worship' or o.get('sac')
        out, ground = o.get('parts', []), 0
        for q in own:
            a, k = abs(area(q['p'])), q['t']
            m = measure(k, a, fl if a > S * .2 else None)
            if not m:
                continue
            y0, y1, rh, shape = m
            if y0 < 1.5:
                ground += a
            elif shape == 'flat' and y1 - y0 < .5 and a > 400:
                continue
            p, edges = front([[R2(x), R2(z)] for x, z in q['p']])
            st = {**o['style'], 'roof': shape}
            for key, to in (('building:colour', 'wallColor'), ('roof:colour', 'roofColor')):
                c = (k.get(key) or '').lower()
                c = COLOR.get(c, c)
                if len(c) == 4 and c[0] == '#':
                    c = '#' + ''.join(v * 2 for v in c[1:])
                if len(c) == 7 and c[0] == '#':
                    st[to] = calm(c) if to == 'wallColor' else c
            works = k.get('building:material') in ('concrete', 'glass')          # the twenties: bare concrete, wide windows
            if works or (y1 - y0) / 3.3 > 8:
                st.update(family='khru', variant=1)
            if works:
                st['wallColor'] = '#d3cfc4'
            w = dict(poly=p, y0=R2(o['y'] + (y0 and y0 + .2)), y1=R2(o['y'] + .2 + y1), rh=R2(rh), floors=max(1, round((y1 - y0) / 3.3)), style=st, edges=edges if y0 < 1.5 else [])
            if works:
                w['kind'] = 'works'
            if a < 7 or y1 - y0 < 2.4 or len(p) > 9 and a < 60:
                w['mute'] = 1                                            # no storeys: a drum, a cornice, a porch, a chimney
            out.append(w)
        if not out:
            return
        if ground >= S * .55:
            o['body'] = 0
        elif o.get('body') != 0:
            out = [w for w in out if w['y1'] + w['rh'] > o['y'] + 3 * fl + .4]
        big = max((w for w in out if not w.get('mute')), key=lambda w: abs(area(w['poly'])) * (w['y0'] < o['y'] + 1), default=None)
        if big and o.get('use') and o.get('body') == 0:
            big['use'] = o['use']
        cover(out)
        if sac:
            o['sac'] = 1
        if out:
            o['parts'] = out

    def houses(self):
        styles = collections.defaultdict(list)
        for b in self.w['blocks']:
            styles[b['style']['family']].append(b['style'])
        shops = []
        for x, z, t in self.nodes.values():
            u = USE.get(t.get('shop')) or USE.get(t.get('amenity')) or ('grocery' if t.get('shop') else None)
            if u and self.into((x, z)):
                shops.append((x, z, u))
        grid = collections.defaultdict(list)
        for s in shops:
            grid[int(s[0] // T), int(s[1] // T)].append(s)
        self.solid = Image.new('L', self.size)
        g = ImageDraw.Draw(self.solid)
        self.real, self.kiosks = [], []
        bits = collections.defaultdict(list)                                     # parts of houses: towers, domes, blocks of other heights
        for p, _, t, oid in self.areas(lambda t: t.get('building:part', 'no') != 'no'):
            p = thin(p, .05, True)
            if len(p) < 3 or abs(area(p)) < .3:
                continue
            c = sum(q[0] for q in p) / len(p), sum(q[1] for q in p) / len(p)
            bits[int(c[0] // T), int(c[1] // T)].append(dict(p=p[::-1] if area(p) > 0 else p, c=c, t=t, id=oid))
        taken = set()

        def front(p):
            """the street side: the longest edge with the nearest street in front of it goes first"""
            score = []
            for a, b in zip(p, p[1:] + p[:1]):
                L = math.dist(a, b)
                nx, nz = -(b[1] - a[1]) / (L or 1), (b[0] - a[0]) / (L or 1)
                mx, mz = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
                d, q, r, _ = self.near(mx, mz, True, 45)
                face = q and ((q[0] - mx) * nx + (q[1] - mz) * nz) / (d or 1)
                score.append((L * (1.6 if q and face > .6 and d < 32 else .5 if q else .4) if L > 2.4 else L * .1, bool(q and face > .6 and d < 32)))
            k = max(range(len(p)), key=lambda i: score[i][0])
            return p[k:] + p[:k], [i for i, v in enumerate(score[k:] + score[:k]) if v[1]]
        for p, holes, t, oid in self.areas(lambda t: 'building' in t and t['building'] not in ('no', 'roof', 'construction', 'ruins', 'bridge') and t.get('location') != 'underground'):
            p = thin(p, .3, True)
            if len(p) < 3 or not all(self.into(q, -3) for q in p) or abs(area(p)) < 9:
                continue
            # anticlockwise seen from above (x east, z south): the outside is on the right of every edge
            if area(p) > 0:
                p = p[::-1]
            holes = [h if area(h) > 0 else h[::-1] for h in (thin(h, .3, True) for h in holes) if len(h) > 2 and abs(area(h)) > 12]
            S, kind = abs(area(p)), t['building']
            cx, cz = sum(q[0] for q in p) / len(p), sum(q[1] for q in p) / len(p)
            if (kind == 'kiosk' or t.get('shop') == 'kiosk') and S < 45:
                self.kiosks.append((cx, cz))
                continue
            low = kind in ('garages', 'garage', 'shed', 'service', 'outbuilding', 'kiosk', 'allotment_house', 'greenhouse', 'hangar')
            fl = int((num(t, 'building:levels') or 0)) or round((num(t, 'height') or 0) / 3.2) or (1 if low or S < 60 or kind in ('retail', 'house', 'detached') else 5 if kind == 'apartments' else 3 if S > 500 else 2)
            fl = max(1, min(25, fl))
            u = [s for i in (-1, 0, 1) for j in (-1, 0, 1) for s in grid.get((int(cx // T) + i, int(cz // T) + j), ()) if inside(p, s[0], s[1])]
            own = USE.get(t.get('shop')) or USE.get(t.get('amenity')) or ('grocery' if kind in ('retail', 'kiosk', 'supermarket') or t.get('shop') else None)
            uses = list(dict.fromkeys([*([own] if own else []), *(s[2] for s in u)]))[:8]
            old = math.dist((cx, cz), SHIFT) < 1500
            fam = 'low' if low else 'panel' if fl >= 9 else 'center2' if fl <= 2 else ('stalin' if fl >= 6 else 'center') if old else 'khru' if fl == 5 else 'center'
            st = dict(rng.choice(styles['center2' if fam == 'low' else fam]))
            c = (t.get('building:colour') or '').lower()
            c = COLOR.get(c, c)
            if len(c) == 7 and c[0] == '#':
                st['wallColor'] = calm(c)
            shape = t.get('roof:shape')
            st.update(family='center2' if fam == 'low' else fam, roof='flat' if low or fam in ('panel',) or shape == 'flat' or len(p) > 12 or holes else 'hip')
            p, edges = front(p)
            hs = [self.at(*q) for q in p]
            a, b = p[0], p[1]
            y = max(self.at((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), sum(hs) / len(hs))
            o = dict(id='r_' + oid, poly=[[R2(x), R2(z)] for x, z in p], x=R2(cx), z=R2(cz), y=R2(y), low=R2(min(hs)), floors=fl, style=st, kind='low' if low else kind, edges=edges)
            if holes:
                o['holes'] = [[[R2(x), R2(z)] for x, z in h] for h in holes]
            if uses:
                o['use'] = uses
            street, no = self.ru(t, 'addr:street'), t.get('addr:housenumber')
            if street and no:
                o['address'], o['number'] = f'{street}, {no}', no
            nm = self.ru(t)
            if nm:
                o['name'] = nm
            x0, x1, z0, z1 = min(q[0] for q in p), max(q[0] for q in p), min(q[1] for q in p), max(q[1] for q in p)
            own = [q for i in range(int(x0 // T), int(x1 // T) + 1) for j in range(int(z0 // T), int(z1 // T) + 1) for q in bits.get((i, j), ()) if q['id'] not in taken and inside(p, *q['c'])]
            if own:
                taken.update(q['id'] for q in own)
                self.parts(o, own, t, S, fl, front)
            self.real.append(o)
            g.polygon([self.px(q) for q in p], fill=1)
            for h in holes:
                g.polygon([self.px(q) for q in h], fill=0)
            self.put('real', o)
            top = y + .2 + 3 * fl + .5
            for ring in [p, *holes]:
                for a, b in zip(ring, ring[1:] + ring[:1]):
                    L = math.dist(a, b)
                    nx, nz = (b[1] - a[1]) / (L or 1), -(b[0] - a[0]) / (L or 1)            # 20 cm into the house
                    self.n['col'] += 1
                    c = dict(id=f'rc{self.n["col"]}', t='b', x=R2((a[0] + b[0]) / 2 + nx * .2), z=R2((a[1] + b[1]) / 2 + nz * .2), hw=R2(L / 2), hd=.2, rotY=round(math.atan2(-(b[1] - a[1]), b[0] - a[0]), 3), y0=R2(min(hs) - 1), y1=R2(top), tag='house', surf='stone', mass=0, ref=o['id'])
                    self.put('colliders', c)
        for q in [q for l in bits.values() for q in l if q['id'] not in taken]:         # passages over a street belong to the nearest house of parts
            o = min((o for o in self.real if o.get('parts')), key=lambda o: min(math.dist(q['c'], v) for v in o['poly']))
            if (num(q['t'], 'min_height', 'building:min_level', 'min_level') or 0) > 0 and min(math.dist(q['c'], v) for v in o['poly']) < 40:
                self.parts(o, [q], {}, 1e9, 1, front)
        self.n['houses'] = len(self.real)
        self.n['parts'] = sum(len(o.get('parts', ())) for o in self.real)
        ids = Image.new('I', self.size)
        g = ImageDraw.Draw(ids)
        for k, o in enumerate(self.real, 1):
            g.polygon([self.px(q) for q in o['poly']], fill=k)
        ids = np.asarray(ids)
        for k, o in enumerate(self.real, 1):
            P, no = o['poly'], []
            for i, (a, b) in enumerate(zip(P, P[1:] + P[:1])):
                L = math.dist(a, b)
                if L < 1:
                    continue
                nx, nz = -(b[1] - a[1]) / L, (b[0] - a[0]) / L
                hit = 0
                for t in (.2, .5, .8):
                    u, v = self.px((a[0] + (b[0] - a[0]) * t + nx * 1.5, a[1] + (b[1] - a[1]) * t + nz * 1.5))
                    hit += ids[min(max(int(v), 0), self.size[1] - 1), min(max(int(u), 0), self.size[0] - 1)] not in (0, k)
                if hit >= 2:
                    no.append(i)
            if no:
                o['blind'] = no
                o['edges'] = [i for i in o['edges'] if i not in no]
                self.n['blind'] += len(no)

    # ------------------------------------------------------------------ green and street things
    def green(self):
        zone = lambda t: 'park' if t.get('leisure') in ('park', 'garden') else None
        self.zones = []
        for p, _, t, i in self.areas(lambda t: zone(t) is not None):
            if abs(area(p)) > 800:
                p = [(min(max(x, self.box[0] + 2), self.box[2] - 2), min(max(z, self.box[1] + 2), self.box[3] - 2)) for x, z in thin(p, .8, True)]
                if abs(area(p)) > 400:
                    self.zones.append(dict(id=f'g_r{len(self.zones) + 1}', type='park', name=self.ru(t) or 'Сквер', poly=[[R2(x), R2(z)] for x, z in p]))
        busy = np.asarray(self.walk, dtype=bool) | np.asarray(self.solid, dtype=bool)
        wet = Image.new('L', self.size)
        d = ImageDraw.Draw(wet)
        for q in self.water:
            d.polygon([self.px(p) for p in q], fill=1)
        for q in self.plazas:
            d.polygon([self.px(p) for p in q['poly']], fill=1)
        busy |= np.asarray(wet, dtype=bool)
        full = Image.fromarray(busy.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(3))
        self.busy = np.array(full) > 0
        kinds = ['linden', 'maple', 'maple', 'linden', 'oak', 'birch']

        def tree(x, z, sp, s):
            i, j = int(x - self.box[0]), int(z - self.box[1])
            if not (3 < i < self.size[0] - 3 and 3 < j < self.size[1] - 3) or self.busy[j, i] or not self.clear(x, z, .5):
                return
            self.busy[j - 1:j + 2, i - 1:i + 2] = True
            self.n['trees'] += 1
            o = dict(id=f'rt{self.n["trees"]}', species=sp, x=R2(x), z=R2(z), scale=R2(s), rotY=R2(rng.random() * 6.28), r=R2(.26 * s))
            self.put('trees', o)
            y = self.at(x, z)
            self.put('colliders', dict(id='c' + o['id'], t='c', x=o['x'], z=o['z'], r=o['r'], y0=R2(y - .5), y1=R2(y + 4), tag='tree', surf='wood', mass=0, ref=o['id']))
        for x, z, t in list(self.nodes.values()):
            if t.get('natural') == 'tree' and self.into((x, z), -4):
                tree(x, z, 'spruce' if t.get('leaf_type') == 'needleleaved' else rng.choice(kinds), .8 + rng.random() * .45)
        self.n['trees_mapped'] = self.n['trees']
        for p, _, t, i in self.areas(lambda t: t.get('natural') in ('wood', 'scrub') or t.get('landuse') == 'forest' or t.get('leisure') == 'park'):
            S = abs(area(p))
            x0, x1, z0, z1 = min(q[0] for q in p), max(q[0] for q in p), min(q[1] for q in p), max(q[1] for q in p)
            n = min(900, int(S / (75 if 'natural' in t or 'landuse' in t else 260)) + 1)
            if t.get('natural') == 'scrub':
                n //= 3
            for _ in range(n):
                for _ in range(6):
                    x, z = x0 + rng.random() * (x1 - x0), z0 + rng.random() * (z1 - z0)
                    if inside(p, x, z):
                        tree(x, z, rng.choice(kinds), .75 + rng.random() * .5)
                        break

    def things(self):
        sample, use = {}, {}
        for d in self.ch.values():
            acts = {i['ref']: i for i in d.get('interact', ()) if i.get('ref')}
            cols = collections.defaultdict(list)
            for c in d.get('colliders', ()):
                if c.get('ref'):
                    cols[c['ref']].append(c)
            for p in d.get('props', ()):
                if p['kind'] in ('lamp_street', 'bench', 'kiosk_city', 'bin', 'tram_stop', 'metro_entrance') and p['id'] in cols and p['kind'] not in sample and not p.get('b'):
                    sample[p['kind']] = (p, cols[p['id']])
                    use[p['kind']] = acts.get(p['id'])
        road = np.asarray(self.solid, dtype=bool)

        def prop(kind, x, z, r, params=None):
            i, j = int(x - self.box[0]), int(z - self.box[1])
            if kind not in sample or not (3 < i < self.size[0] - 3 and 3 < j < self.size[1] - 3) or road[j, i] or not self.clear(x, z, .3):
                return None
            p0, c0 = sample[kind]
            self.n['props'] += 1
            self.n[kind] += 1
            y = self.at(x, z)
            o = {**{k: v for k, v in p0.items() if k in ('kind',)}, 'id': f'rp{self.n["props"]}', 'x': R2(x), 'z': R2(z), 'rotY': round(r, 3)}
            if abs(y) > .01:
                o['y'] = R2(y)
            if params or p0.get('params') and kind != 'bench':
                o['params'] = params or p0['params']
            self.put('props', o)
            b0 = p0.get('y') or 0
            if c0 or use[kind]:                                         # sitting down, buying, walls of glass: the same around the thing
                da = o['rotY'] - (p0.get('rotY') or 0)
                C, D = math.cos(da), math.sin(da)

                def moved(q):
                    dx, dz = q['x'] - p0['x'], q['z'] - p0['z']
                    n = {**q, 'x': R2(x + dx * C + dz * D), 'z': R2(z - dx * D + dz * C), 'y': R2(q.get('y', b0) - b0 + y)}
                    if 'rotY' in q:
                        n['rotY'] = round(q['rotY'] + da, 3)
                    if q.get('ax') is not None and q.get('az') is not None:
                        ax, az = q['ax'] - p0['x'], q['az'] - p0['z']
                        n['ax'], n['az'] = R2(x + ax * C + az * D), R2(z - ax * D + az * C)
                        if q.get('ay') is not None:
                            n['ay'] = R2(q['ay'] - b0 + y)
                    return n
                for m, c in enumerate(c0):
                    self.put('colliders', {**moved({**c, 'y': b0}), 'id': f'c{o["id"]}' + (f'_{m}' if m else ''), 'y0': R2(c['y0'] - b0 + y), 'y1': R2(c['y1'] - b0 + y), 'ref': o['id']}, o['x'], o['z'])
                i = use[kind] and moved(use[kind])
                if i:
                    self.put('interact', {**i, 'id': 'w/' + o['id'], 'ref': o['id'], 'slots': [moved(q) for q in use[kind].get('slots', ())]}, o['x'], o['z'])
            return o
        self.prop = prop
        for r in self.roads[:self.cars]:
            if r['cls'] == 'drive':
                continue
            s, side, gap = 0, 1, 34 if r['cls'] != 'lane' else 42
            for a, b in zip(r['points'], r['points'][1:]):
                L = math.dist(a, b)
                while s < L:
                    nx, nz = -(b[1] - a[1]) / L * side, (b[0] - a[0]) / L * side
                    o = r['width'] / 2 + .55
                    prop('lamp_street', a[0] + (b[0] - a[0]) * s / L + nx * o, a[1] + (b[1] - a[1]) * s / L + nz * o, math.atan2(-nx, -nz))
                    s += gap
                    side = -side
                s -= L
        for x, z, t in list(self.nodes.values()):
            if not self.into((x, z), -4):
                continue
            if t.get('amenity') == 'bench':
                d, q, r, a = self.near(x, z)
                prop('bench', x, z, math.radians(180 - float(t['direction'])) if (t.get('direction') or '').isdigit() else a or 0)
            elif t.get('amenity') == 'waste_basket':
                prop('bin', x, z, 0)
            elif t.get('shop') in ('kiosk', 'newsagent', 'tobacco') or t.get('building') == 'kiosk':
                self.kiosks.append((x, z))
            elif t.get('highway') == 'crossing':
                d, q, r, a = self.near(x, z, True, 6)
                if r:
                    self.put('crossings', dict(id=f'rx{self.n["cross"]}', x=R2(q[0]), z=R2(q[1]), rotY=round(a, 3), width=3.2, length=R2(r['width'])))
                    self.n['cross'] += 1
        for x, z in self.kiosks:
            d, q, r, a = self.near(x, z)
            prop('kiosk_city', x, z, math.atan2(q[0] - x, q[1] - z) if q else 0)
        self.counters()
        self.w['tracks'] = [dict(points=[[R2(x), R2(z)] for x, z in q]) for p, t in self.join([(self.pts(n), t) for n, t in self.ways.values() if t.get('railway') == 'tram'], lambda t: 1) for q in self.cut(p)]
        rail = [q for p, t in self.join([(self.pts(n), t) for n, t in self.ways.values() if t.get('railway') == 'rail'], lambda t: 1) for q in self.cut(p)]
        self.w['railways'] += [dict(id=f'rail_r{i}', kind='rail', name='Железная дорога', width=3.4, tracks=1, points=[[R2(x), R2(z)] for x, z in q]) for i, q in enumerate(rail) if sum(map(math.dist, q, q[1:])) > 20]

    def trams(self):
        """Lines on the rails of the map: the middle of a double track, with the real stops. The trams of the game run 1.5 m to both sides of it."""
        T = [self.even([tuple(p) for p in t['points']], 3) for t in self.w['tracks']]
        L = [sum(map(math.dist, t, t[1:])) for t in T]
        g = collections.defaultdict(list)
        for i, t in enumerate(T):
            for k, p in enumerate(t):
                a, b = t[max(0, k - 1)], t[min(len(t) - 1, k + 1)]
                d = math.dist(a, b) or 1
                g[int(p[0] // 8), int(p[1] // 8)].append((i, p, (b[0] - a[0]) / d, (b[1] - a[1]) / d))
        stops, lines, done = [], [], collections.defaultdict(list)
        for x, z, t in self.nodes.values():
            if t.get('railway') == 'tram_stop' and self.into((x, z), -20):
                stops.append((x, z, self.ru(t)))
        for i in sorted(range(len(T)), key=lambda i: -L[i]):
            if L[i] < 1000:
                break
            off = []
            for k, p in enumerate(T[i]):
                a, b = T[i][max(0, k - 1)], T[i][min(len(T[i]) - 1, k + 1)]
                d = math.dist(a, b) or 1
                ux, uz, best = (b[0] - a[0]) / d, (b[1] - a[1]) / d, None
                for u in (-1, 0, 1):
                    for v in (-1, 0, 1):
                        for j, q, vx, vz in g.get((int(p[0] // 8) + u, int(p[1] // 8) + v), ()):
                            if j != i and abs(ux * vx + uz * vz) > .9:
                                s = (q[1] - p[1]) * ux - (q[0] - p[0]) * uz           # metres to the right
                                if 2 < abs(s) < 6.5 and abs((q[0] - p[0]) * ux + (q[1] - p[1]) * uz) < 3 and (best is None or abs(s) < abs(best)):
                                    best = s
                off.append(best)
            have = sorted(o for o in off if o is not None)
            if len(have) < .6 * len(off):
                continue
            side, last = math.copysign(1, have[len(have) // 2]), 3.0
            O = []
            for o in off:
                last = abs(o) if o is not None and o * side > 0 else last
                O.append(side * last / 2)
            O = [sum(O[max(0, k - 4):k + 5]) / len(O[max(0, k - 4):k + 5]) for k in range(len(O))]
            M = []
            for k, p in enumerate(T[i]):
                a, b = T[i][max(0, k - 2)], T[i][min(len(T[i]) - 1, k + 2)]
                d = math.dist(a, b) or 1
                M.append((p[0] - (b[1] - a[1]) / d * O[k], p[1] + (b[0] - a[0]) / d * O[k]))
            if sum(any(math.dist(p, q) < 5 for q in done.get((int(p[0] // 64), int(p[1] // 64)), ())) for p in M) > .5 * len(M):
                continue
            # the stops beside it; the two sides of a street are one stop
            S, at = [0.0], []
            for a, b in zip(M, M[1:]):
                S.append(S[-1] + math.dist(a, b))
            for x, z, name in stops:
                k = min(range(len(M)), key=lambda k: math.dist(M[k], (x, z)))
                if math.dist(M[k], (x, z)) < 7:
                    at.append((S[k], name))
            group = []
            for s, name in sorted(at):
                if group and s - group[-1][0][0] < 90:
                    group[-1].append((s, name))
                else:
                    group.append([(s, name)])
            halt = [(sum(s for s, _ in q) / len(q), next((n for _, n in q if n), '')) for q in group]
            if len(halt) < 4:
                continue
            a, b = max(0, halt[0][0] - 13), min(S[-1], halt[-1][0] + 13)
            path = [p for p, s in zip(M, S) if a <= s <= b]
            number, color, start, end = LINES[len(lines) % len(LINES)][0], LINES[len(lines) % len(LINES)][1], halt[0][1], halt[-1][1]
            line = dict(id=f'r{number}', kind='tram', name=f'Трамвай {number}', to=f'{start or "Центр"} — {end or "Центр"}', color=color, wait=40, real=True, path=[[R2(x), R2(z)] for x, z in thin(path, .1)], stops=[], legs=[])
            for n, (s, name) in enumerate(halt):
                k = min(range(len(M)), key=lambda k: abs(S[k] - s))
                u, v = M[max(0, k - 2)], M[min(len(M) - 1, k + 2)]
                d = math.dist(u, v) or 1
                nx, nz = -(v[1] - u[1]) / d, (v[0] - u[0]) / d
                if not name:
                    q = self.near(*M[k])[2]
                    name = q['name'] if q and q['name'] != 'Проезд' else 'Остановка'
                put = -1 if n == 0 else 1
                for w in ((-1,) if n == 0 else (1,) if n == len(halt) - 1 else (1, -1)):        # a shelter where the doors open
                    spots = sorted(((o / 2, g * 2) for o in range(7, 29) for g in range(-8, 9)), key=lambda q: q[0] + abs(q[1]) * .6)
                    for o, g1 in spots:                                                       # beside the doors, else a little further along
                        x, z = M[k][0] + nx * w * o + nz * g1, M[k][1] + nz * w * o - nx * g1
                        if all(self.clear(x + h * nz + e * nx, z - h * nx + e * nz, .2) and not self.solid.getpixel((min(max(int(x + h * nz + e * nx - self.box[0]), 0), self.size[0] - 1), min(max(int(z - h * nx + e * nz - self.box[1]), 0), self.size[1] - 1))) for h in (-2.4, 0, 2.4) for e in (-1, 1)):
                            if self.prop('tram_stop', x, z, math.atan2(-nx * w, -nz * w), dict(text=name, lines=number)):
                                break
                    else:
                        print('   no room for a shelter:', name, w)
                line['stops'].append(dict(id=f'stop_{line["id"]}_{n + 1}', name=name, x=R2(M[k][0] + nx * put * 4), y=R2(self.at(*M[k])), z=R2(M[k][1] + nz * put * 4)))
            lines.append(line)
            for p in M:
                for u in (-5, 5):
                    for v in (-5, 5):
                        done[int((p[0] + u) // 64), int((p[1] + v) // 64)].append(p)
            print('  tram', number, line['to'], round(b - a), 'm,', [q['name'] for q in line['stops']])
        self.w['transit'] += lines
        # their rails are drawn with the lines; nothing stands on any rails
        mid = lambda x, z, m: any(math.hypot(p[0] - x, p[1] - z) < m for p in done.get((int(x // 64), int(z // 64)), ()))
        left = []
        for t in T:
            run = []
            for p in [*t, None]:
                if p is not None and not mid(*p, 3.6):
                    run.append(p)
                elif len(run) > 4:
                    left.append(dict(points=[[R2(x), R2(z)] for x, z in thin(run, .05)]))
                    run = []
                else:
                    run = []
        self.w['tracks'] = left
        on = lambda x, z: any(math.hypot(q[1][0] - x, q[1][1] - z) < 2.7 for u in (-1, 0, 1) for v in (-1, 0, 1) for q in g.get((int(x // 8) + u, int(z // 8) + v), ()))
        for d in self.out.values():
            gone = {o['id'] for k in ('trees', 'props', 'bushes') for o in d.get(k, ()) if isinstance(o, dict) and 'x' in o and o.get('id') and on(o['x'], o['z'])}
            self.n['off_rails'] += len(gone)
            for k in ('trees', 'props', 'bushes', 'colliders', 'interact'):
                if d.get(k):
                    d[k] = [o for o in d[k] if o.get('id') not in gone and o.get('ref') not in gone]

    def links(self):
        """Roads from the small city to the real one, and the places where its taxis wait."""
        ends = lambda L: [(r, tuple(r['points'][k]), tuple(r['points'][1 if k == 0 else -2])) for r in L for k in (0, -1)]
        old = ends([r for r in self.w['roads'] if r['kind'] == 'road'])
        new = ends([r for r in self.roads[:self.cars] if r['cls'] != 'drive'])
        gone, n = set(), 0
        for a, b, name in LINKS:
            (r, p, p1), (q, e, e1) = min(old, key=lambda o: math.dist(o[1], a)), min(new, key=lambda o: math.dist(o[1], b))
            d, u, v = math.dist(p, e) * .42, math.dist(p, p1) or 1, math.dist(e, e1) or 1
            c0, c1 = (p[0] + (p[0] - p1[0]) / u * d, p[1] + (p[1] - p1[1]) / u * d), (e[0] + (e[0] - e1[0]) / v * d, e[1] + (e[1] - e1[1]) / v * d)
            L = []
            for k in range(41):
                t = k / 40
                w = ((1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3)
                L.append(tuple(sum(g * h[i] for g, h in zip(w, (p, c0, c1, e))) for i in (0, 1)))
            o = dict(id=f'st_link{n + 1}', kind='road', surface='asphalt', width=max(8.0, min(r['width'], q['width'])), points=[[R2(x), R2(z)] for x, z in thin(L, .1)], closed=False, name=name, cls='street', sidewalk=2.6)
            o['points'][0], o['points'][-1] = list(p), list(e)
            self.w['roads'].append(o)
            n += 1
            H = [self.at(*s) for s in self.even(L, 4)]
            print('  road', name, r['name'], '-', q['name'], round(sum(map(math.dist, L, L[1:]))), 'm, steepest', round(max(abs(a - b) / 4 for a, b in zip(H, H[1:])) * 100, 1), '%')
            line, m = self.even(L, 2), o['width'] / 2 + 3.2
            for c in self.ch.values():
                x0, z0, x1, z1 = c['rect']
                near = [s for s in line if x0 - 9 < s[0] < x1 + 9 and z0 - 9 < s[1] < z1 + 9]
                if near:
                    off = {t['id'] for k in ('trees', 'props', 'bushes') for t in c.get(k, ()) if isinstance(t, dict) and 'x' in t and t.get('id') and any(math.dist(s, (t['x'], t['z'])) < m for s in near)}
                    gone |= off
                    for k in ('trees', 'props', 'bushes', 'colliders', 'interact'):
                        if c.get(k):
                            c[k] = [t for t in c[k] if t.get('id') not in off and t.get('ref') not in off]
        print('  cleared', len(gone))
        for i, name, x, z in WORK:                                     # work outdoors: sweeping, pictures, music, lamps
            if self.into((x, z), 20):
                self.w['pois'].append(dict(id=f'poi_r_{i}', kind='square', name=name, x=R2(x), z=R2(z), r=6, capacity=16, jobs=['street_cleaner', 'photographer', 'musician', 'lamplighter', 'bus_guide']))
        self.w['traffic'] = list(self.box)                             # cars of the town drive here
        self.w['taxis'] = [list(p) for p in STANDS if self.into(p, 20)]

    def bridges(self):
        """where a street crosses a river"""
        n = 0
        for r in self.roads:
            P = self.even([tuple(p) for p in r['points']], 2)
            wet = [any(inside(q, *p) for q in self.boxed(p)) for p in P]
            i = 0
            while i < len(P):
                if not wet[i]:
                    i += 1
                    continue
                j = i
                while j + 1 < len(P) and wet[j + 1]:
                    j += 1
                a, b = P[max(0, i - 3)], P[min(len(P) - 1, j + 3)]
                L = math.dist(a, b)
                if 5 < L < 130 and 0 < i and j < len(P) - 1:
                    n += 1
                    wd, rot = r['width'] + 2 * r.get('sidewalk', 0) + .6, math.atan2(b[0] - a[0], b[1] - a[1])
                    nx, nz = math.cos(rot) * (wd / 2 - .15), -math.sin(rot) * (wd / 2 - .15)
                    self.w['bridges'].append(dict(id=f'br_r{n}', name=(r.get('name') or 'Мост'), x=R2((a[0] + b[0]) / 2), z=R2((a[1] + b[1]) / 2), rotY=round(rot, 3), width=R2(wd), length=R2(L), rise=R2(min(1.5, L * .045)), material='stone', rails=[dict(ax=R2(a[0] + s * nx), az=R2(a[1] + s * nz), bx=R2(b[0] + s * nx), bz=R2(b[1] + s * nz)) for s in (1, -1)], road=r['id'][3:]))
                i = j + 1
        self.n['bridges'] = n

    def metro(self):
        """One pavilion per station beside a street, where nothing else stands and the ground is level. The halls below are made by backend/sim/metro.py."""
        road, path = np.asarray(self.solid, dtype=bool), []
        around = sorted(((i, j) for i in range(-60, 61, 2) for j in range(-60, 61, 2)), key=lambda q: math.hypot(*q))
        for i, name, pat in METRO:
            doors = [(x, z) for x, z, t in self.nodes.values() if t.get('railway') == 'subway_entrance' and re.search(pat, self.ru(t) or t.get('name') or '')]
            best, mid = None, [sum(q) / len(doors) for q in zip(*doors)]
            for x0, z0 in doors:
                for dx, dz in around:
                    x, z = x0 + dx, z0 + dz
                    if best and math.hypot(dx, dz) * .3 > best[0]:
                        break                                  # nothing better farther away
                    if road[min(max(int(z - self.box[1]), 0), self.size[1] - 1), min(max(int(x - self.box[0]), 0), self.size[0] - 1)] or not self.clear(x, z, 2) or not self.into((x, z), -12):
                        continue
                    d, q, st, a = self.near(x, z, False, 70)
                    if not q or any(inside(w, x, z) for w in self.boxed((x, z))):
                        continue
                    for turn in (math.atan2(q[0] - x, q[1] - z), a + math.pi / 2, a - math.pi / 2, a, a + math.pi):
                        C, D = math.cos(turn), math.sin(turn)
                        at = lambda u, v: (x + u * C + v * D, z - u * D + v * C)
                        foot = [at(u, v) for u in (-2.9, -1, 1, 2.9) for v in (-4.2, -2, 0, 2, 4, 6.2)]
                        if any(road[int(c - self.box[1]), int(b - self.box[0])] or not self.clear(b, c, .5) for b, c in foot):
                            continue
                        H = [self.at(*f) for f in foot]
                        k = f'{int(x // T)}:{int(z // T)}'
                        near = [o for u in (-1, 0, 1) for v in (-1, 0, 1) for kind in ('trees', 'props') for o in self.out.get(f'{int(x // T) + u}:{int(z // T) + v}', {}).get(kind, ()) if abs(o['x'] - x) + abs(o['z'] - z) < 12]
                        hit = sum(1 for o in near if abs((o['x'] - x) * C - (o['z'] - z) * D) < 3.0 and -4.4 < (o['x'] - x) * D + (o['z'] - z) * C < 6.5)
                        score = math.hypot(dx, dz) * .3 + (max(H) - min(H)) * 12 + hit * 15 + d * .2 + math.dist((x, z), mid) * .12
                        if max(H) - min(H) < .6 and (best is None or score < best[0]):
                            best = (score, x, z, turn, hit, max(H) - min(H))
            if not best:
                print('  metro', name, 'no place at', len(doors), 'doors')
                continue
            _, x, z, turn, hit, slope = best
            C, D = math.cos(turn), math.sin(turn)
            for d in self.out.values():                                # a tree or a lamp in the way goes
                off = {o['id'] for kind in ('trees', 'props', 'bushes') for o in d.get(kind, ()) if isinstance(o, dict) and 'x' in o and o.get('id') and abs((o['x'] - x) * C - (o['z'] - z) * D) < 3.0 and -4.4 < (o['x'] - x) * D + (o['z'] - z) * C < 6.5}
                for kind in ('trees', 'props', 'bushes', 'colliders', 'interact') if off else ():
                    d[kind] = [o for o in d.get(kind, ()) if o.get('id') not in off and o.get('ref') not in off]
            o = self.prop('metro_entrance', x, z, turn, dict(text=name, line=1))
            print('  metro', name, (round(x), round(z)), 'slope', round(slope, 2), 'cleared', hit, 'ok' if o else 'NOT PLACED')
            if o:
                fx, fz = R2(x + 4.6 * D), R2(z + 4.6 * C)
                path.append([fx, fz])
                self.w['pois'].append(dict(id=f'poi_mr_{i}', kind='metro', name=f'Метро «{name}»', x=fx, z=fz, r=3.0, capacity=10, ref=o['id']))
        old = next(p for p in self.w['pois'] if p['id'] == 'poi_m_sport')
        self.w['transit'].append(dict(id='metro_centre', kind='subway', real=True, name='Метро', color='#c8402f', stops=[], path=[[old['x'], old['z']], *path]))      # only for the map

    def counters(self):
        """Shops of the ground floors sell at their street door. The doors stand where buildings/real.js `bays` draws them."""
        bay = dict(center=2.55, center2=2.5, stalin=2.9, khru=2.9, panel=3.1, works=3)
        for h in self.real:
            for o in ([h] if h.get('body') != 0 else []) + h.get('parts', []):
                if not o.get('use') or o.get('kind') == 'low' or o.get('mute') or h.get('sac'):
                    continue
                P, edges = o['poly'], o.get('edges', [])
                for i, (a, b) in enumerate(zip(P, P[1:] + P[:1])):
                    W = math.dist(a, b)
                    n = math.floor((W - .7) / bay['works' if o.get('kind') == 'works' else o['style']['family']])
                    if (i and i not in edges) or n < 3 or i in o.get('blind', ()) or i in o.get('gone', ()) or i in o.get('hid', {}):
                        continue
                    step, first, door = W / n, [0, *filter(None, edges)].index(i), n - 1
                    for s in range(4):
                        if s * 3 + 2 >= n or s * 3 + 2 >= door:
                            break
                        kind = o['use'][s + first * 4] if s + first * 4 < len(o['use']) else None      # every shop of the map once
                        if kind not in SELLS and kind not in SERVES:
                            continue
                        c, ux, uz = (s * 3 + 1.5) * step, (b[0] - a[0]) / W, (b[1] - a[1]) / W
                        x, z = a[0] + ux * c - uz * 1.15, a[1] + uz * c + ux * 1.15
                        shop, label = SELLS.get(kind) or (None, SERVES[kind])
                        self.n['shops'] += 1
                        r = round(math.atan2(uz, -ux), 3)                          # the buyer looks at the door
                        q = dict(x=R2(x), y=R2(self.at(x, z)), z=R2(z), rotY=r)
                        self.put('interact', dict(id=f'w/shop_r{self.n["shops"]}', kind='kiosk', label=label, **q, **(dict(shop=shop, trade=kind) if shop else dict(serve=kind)), slots=[dict(**q, pose='stand')], tags=['shop', 'buy']))

    def boxed(self, p):
        if not hasattr(self, '_wb'):
            self._wb = [(min(q[0] for q in w), min(q[1] for q in w), max(q[0] for q in w), max(q[1] for q in w), w) for w in self.water]
        return [w for a, b, c, d, w in self._wb if a < p[0] < c and b < p[1] < d]

    # ------------------------------------------------------------------ write
    def write(self, out):
        w = self.w
        R_OLD = dict(bounds=list(w['bounds']), edge=w['edge'])
        w['roads'] += self.roads
        w['plazas'] += self.plazas
        w['zones'] += self.zones
        w['water']['bodies'] += self.bodies
        R = w['relief']
        w['bounds'] = [w['bounds'][0], min(w['bounds'][1], self.box[1]), self.box[2], max(w['bounds'][3], self.box[3])]
        w['walked'] = dict(bounds=R_OLD['bounds'], edge=R_OLD['edge'])   # where residents find their way; the rest has physics only
        b = w['bounds']                                                # the rim of the world: one rectangle around both
        w['edge'] = [[R2(x), R2(z)] for x, z in self.even([(b[0] + 3, b[1] + 3), (b[2] - 3, b[1] + 3), (b[2] - 3, b[3] - 3), (b[0] + 3, b[3] - 3), (b[0] + 3, b[1] + 3)], 24)[:-1]]
        w['credit'] = '© OpenStreetMap contributors'
        x0, z0, x1, z1 = self.box
        for i in range(x0 // T, x1 // T):
            for j in range(z0 // T, z1 // T):
                k = f'{i}:{j}'
                d = dict(id=k, rect=[i * T, j * T, (i + 1) * T, (j + 1) * T], **self.out.get(k, {}))
                self.ch[k] = d
        w['chunks'] = sorted(self.ch, key=lambda k: tuple(map(int, k.split(':'))))
        os.makedirs(out, exist_ok=True)
        size = 0
        for name, d in [('index.json', w), *((f'c_{k.replace(":", "_")}.json', d) for k, d in self.ch.items())]:
            b = json.dumps(d, ensure_ascii=False, separators=(',', ':')).encode()
            size += len(b)
            open(os.path.join(out, name), 'wb').write(b)
        far, flat = [], lambda p: [round(v, 1) for q in p for v in q]
        for o in self.real:
            st = o['style']
            if o.get('body') != 0:
                far.append([o['id'], flat(o['poly']), o['y'], o['low'], o['floors'], st['wallColor'], st.get('roofColor') or '#6d7073', st['roof'], int(bool(o.get('use'))), [flat(h) for h in o.get('holes', ())]])
            for q in o.get('parts', ()):                                 # [.., 0, height of the roof, 1 = no windows]
                if abs(area(q['poly'])) < 4 and q['y1'] - q['y0'] < 3 and q['style']['roof'] not in ROUND:
                    continue
                st = q['style']
                far.append([o['id'], flat(q['poly']), R2(q['y0'] - .5), R2(q['y0'] + .6), round((q['y1'] - q['y0']) / 3, 2), st['wallColor'], st.get('roofColor') or '#6d7073', st['roof'], 0, 0, q['rh'], int(bool(q.get('mute') or o.get('sac')))])
        b = json.dumps(far, ensure_ascii=False, separators=(',', ':')).encode()
        open(os.path.join(out, 'real_far.json'), 'wb').write(b)
        print('index', os.path.getsize(os.path.join(out, 'index.json')) // 1000, 'KB; far', len(b) // 1000, 'KB; all', size // 1000000, 'MB; chunks', len(w['chunks']))

    def plan(self, f):
        im = Image.new('RGB', self.size, '#dfe8cf')
        g = ImageDraw.Draw(im)
        for z in self.zones:
            g.polygon([self.px(p) for p in z['poly']], fill='#bcd9a0')
        for p in self.plazas:
            g.polygon([self.px(q) for q in p['poly']], fill='#d8d0c0')
        for b in self.water:
            g.polygon([self.px(p) for p in b], fill='#8cc0e8')
        for r in sorted(self.roads, key=lambda r: r['width']):
            g.line([self.px(p) for p in r['points']], fill='#c9c0ae' if r['kind'] == 'path' else '#8a8a8a', width=max(1, round(r['width'])))
        for o in self.real:
            g.polygon([self.px(p) for p in o['poly']], fill=o['style']['wallColor'], outline='#5a3a2c')
            for h in o.get('holes', ()):
                g.polygon([self.px(p) for p in h], fill='#dfe8cf')
        for b in self.w['bridges']:
            if b['id'].startswith('br_r'):
                x, z = self.px((b['x'], b['z']))
                g.ellipse([x - 5, z - 5, x + 5, z + 5], outline='#e02020', width=2)
        im.save(f)


if __name__ == '__main__':
    import time
    t0 = time.time()
    c = Real()
    for step in ('rivers', 'ground', 'streets', 'houses', 'trim', 'green', 'things', 'trams', 'links', 'metro', 'bridges'):
        t = time.time()
        getattr(c, step)()
        print(step, round(time.time() - t, 1), 's')
    if arg('--plan'):
        c.plan(arg('--plan'))
    print(c.box, dict(c.n), len(c.roads), 'streets and paths,', c.cars, 'for cars;', len(c.plazas), 'squares')
    if arg('--out'):
        c.write(arg('--out'))
    print(round(time.time() - t0, 1), 's')
