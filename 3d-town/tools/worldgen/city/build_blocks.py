"""Buildings and lots along the streets."""
import json
import math
import os

from core import NX, NZ, RES, X0, Z0, City, poly_mask, PI, Line, in_poly, l2w, norm_a, rect_poly, rot_to
import numpy as np
import geo
import plan

STY = {   # widths tried from wide to narrow, depth, floors, setback, chance of a gap after a building, gap size
    'center': dict(w=(30, 24, 18, 12), d=(11, 11), fl=(3, 5), set=0.0, gap=.26, g=(4.5, 6)),
    'center2': dict(w=(24, 18, 12), d=(11, 11), fl=(2, 3), set=0.0, gap=.4, g=(4.5, 8)),
    'stalin': dict(w=(36, 30, 24, 18), d=(11, 11), fl=(5, 7), set=1.6, gap=.65, g=(6, 10)),
    'khru': dict(w=(54, 36, 36, 18), d=(11, 11), fl=(5, 5), set=5.0, gap=1, g=(9, 14)),
    'panel': dict(w=(72, 54, 54, 36, 18), d=(11, 11), fl=(9, 9), set=8.0, gap=1, g=(14, 20)),
    'industry': dict(w=(44, 34, 24), d=(16, 20), fl=(2, 2), set=7.0, gap=1, g=(8, 14)),
}
SITES = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'sites.json')))      # sizes of the finished houses (houses.site_info)
BLOCK = ('pave', 'plaza', 'shore', 'bld', 'rail', 'kids', 'quarter', 'lot', 'keep')


class Blocks(City):
    def __init__(self):
        super().__init__()
        self.buildings, self.lots, self.landmarks = [], [], []
        self.place_landmarks()
        self.add('keep', [g['poly'] for g in self.gr])
        self.L['keep'] |= self.L['path']
        self.civic()
        self.private()
        for pas in (0, 1):
            for s in self.order():
                self.frontage(s, pas)
        self.infill()
        self.courts()
        self.yard_fill()

    def order(self):
        rank = dict(avenue=0, street=1, lane=2, drive=3)
        return sorted(self.st.values(), key=lambda s: (rank.get(s['cls'], 9), -s['line'].len))

    def district(self, x, z):
        if not hasattr(self, '_dm'):
            self._dm = np.zeros((NZ, NX), 'uint8')
            for i, d in reversed(list(enumerate(plan.D))):
                self._dm[poly_mask([d[3]])] = i + 1
        i, j = int((x - X0) / RES), int((z - Z0) / RES)
        k = self._dm[j, i] if 0 <= i < NX and 0 <= j < NZ else 0
        return plan.D[k - 1] if k else None

    dist_at = district

    # -------------------------------------------------------- landmarks
    def extra_places(self):
        """places.json: the user's own list of must-have places {id,name,lat,lon | x,z, w,d,h, on?:street}"""
        f = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'places.json')
        out = []
        for p in json.load(open(f, encoding='utf8')) if os.path.exists(f) else []:
            if 'x' not in p:
                p['x'], p['z'] = geo.g(p['lat'], p['lon'])
            out.append(dict(dict(rotY=0, w=14, d=12, h=9), **p))
        return out

    def place_landmarks(self):
        for l in plan.L + self.extra_places():
            if 'on' in l:                      # stands on a street front: position and turn follow the street
                s = self.st[l['on']]
                _, t = s['line'].near(l['x'], l['z'])
                ax, az = s['line'].off(t, 1)
                bx, bz = s['line'].at(t)
                side = 1 if (l['x'] - bx) * (ax - bx) + (l['z'] - bz) * (az - bz) > 0 else -1
                e = max(0, *(-side * ((s['line'].at(t + k * l['w'] / 2)[0] - bx) * (ax - bx) + (s['line'].at(t + k * l['w'] / 2)[1] - bz) * (az - bz)) * -1 for k in (-1, 1)))
                off = side * (s['w'] / 2 + s['sw'] + l.get('set', 1.0) + e + l['d'] / 2)
                x, z = s['line'].off(t, off, l['w'] / 2)
                tx, tz = s['line'].tan(t, l['w'] / 2)
                l = dict(l, x=round(x, 2), z=round(z, 2), rotY=round(math.atan2(tz * side, -tx * side), 3))
            foot = l.get('foot') or ([[(l['x'] + math.cos(a * PI / 16) * l['w'] / 2 * math.cos(l['rotY']) + math.sin(a * PI / 16) * l['d'] / 2 * math.sin(l['rotY']),
                                        l['z'] - math.cos(a * PI / 16) * l['w'] / 2 * math.sin(l['rotY']) + math.sin(a * PI / 16) * l['d'] / 2 * math.cos(l['rotY'])) for a in range(32)]]
                                     if l.get('round') else [rect_poly(l['x'], l['z'], l['w'] / 2, l['d'] / 2, l['rotY'])])
            m = self.obb(l['x'], l['z'], l['w'] / 2, l['d'] / 2, l['rotY'])
            bad = self.hit(((slice(None), slice(None)), poly_mask(l['foot'])) if l.get('foot') else m, ('road', 'water', 'rail', 'bld') if l['id'] not in ('tv',) else ('water',))
            if bad:
                print('landmark overlap', l['id'], bad, l['x'], l['z'])
            self.landmarks.append(dict(l, foot=foot, bad=bad))
            self.add('bld', foot)
            grow = 1.0
            for f in foot:
                cx, cz = sum(p[0] for p in f) / len(f), sum(p[1] for p in f) / len(f)
                k = lambda p: (p[0] + (p[0] - cx) / max(1, math.hypot(p[0] - cx, p[1] - cz)) * grow, p[1] + (p[1] - cz) / max(1, math.hypot(p[0] - cx, p[1] - cz)) * grow)
                self.add('keep', [[k(p) for p in f]])

    # -------------------------------------------------------- public buildings of the districts (copies of the finished ones)
    def civic(self):
        cand = {}
        for arch, did, name in plan.CIVIC:
            s0 = SITES[arch]
            ex0, ez0, ex1, ez1 = s0['extent']
            w, d = max(-ex0, ex1) * 2 + 1.6, ez1 - ez0 + 1.6
            typ = next(q[2] for q in plan.D if q[0] == did)
            ox, oz = 0.0, 0.0
            pts = [(b['x'], b['z']) for b in self.buildings if b.get('arch')]
            if did not in cand:
                c = cand[did] = []
                for s in self.order():
                    if s['cls'] in ('avenue', 'street', 'lane', 'drive'):
                        for k in range(2, int(s['line'].len / 6) - 1):
                            for side in (1, -1):
                                D = self.district(*s['line'].off(k * 6, side * (s['w'] / 2 + s['sw'] + 8)))
                                if D and D[0] == did:
                                    c.append((s, k * 6, side))
                self.rng.shuffle(c)
                del c[90:]
            best, why = None, {}
            for s, t, side in cand[did]:
                ln = s['line']
                if w / 2 + 3 < t < ln.len - w / 2 - 3:
                    if 1:
                        a, b = ln.at(t - w / 2), ln.at(t + w / 2)
                        n = math.hypot(b[0] - a[0], b[1] - a[1])
                        nx, nz = -(b[1] - a[1]) / n * side, (b[0] - a[0]) / n * side
                        ext = max((ln.at(t - w / 2 + w * i / 6)[0] - a[0]) * nx + (ln.at(t - w / 2 + w * i / 6)[1] - a[1]) * nz for i in range(7))
                        off = ext + s['w'] / 2 + s['sw'] + .5 + (typ == 'private') * 1.5 + ez1 + .3
                        x, z = (a[0] + b[0]) / 2 + nx * off, (a[1] + b[1]) / 2 + nz * off
                        rot = math.atan2(-nx, -nz)
                        cx, cz = l2w(x, z, rot, 0, (ez0 + ez1) / 2)
                        bad = self.hit(self.obb(cx, cz, w / 2, d / 2, rot), BLOCK)
                        if bad:
                            why[bad] = why.get(bad, 0) + 1
                            continue
                        hs = [self.h(*p) for p in rect_poly(cx, cz, w / 2, d / 2, rot)]
                        if max(hs) - min(hs) > .6:
                            continue
                        far = min((math.hypot(x - p[0], z - p[1]) for p in pts), default=200)
                        val = min(far, 90) + self.rng.random() * 8
                        if best is None or val > best[0]:
                            best = (val, x, z, rot, s['id'], cx, cz, sum(hs) / 4)
            if not best:
                print('no place for', name, why)
                continue
            _, x, z, rot, sid, cx, cz, y = best
            self.buildings.append(dict(x=round(x, 2), z=round(z, 2), rotY=round(norm_a(rot), 3), w=s0['w'], d=s0['d'], floors=2, style='civic', street=sid, y=y, arch=arch, name=name, ext=(ex0, ez0, ex1, ez1)))
            self.mark('bld', self.obb(cx, cz, w / 2 - .8, d / 2 - .8, rot))
            self.mark('keep', self.obb(cx, cz, w / 2, d / 2, rot))

    # -------------------------------------------------------- perimeter buildings
    def try_building(self, x, z, w, d, rot, style, street=None, floors=None, clear=0.0):
        if self.hit(self.obb(x, z, w / 2 - .3 + clear, d / 2 - .3 + clear, rot), BLOCK):
            return None
        pts = rect_poly(x, z, w / 2, d / 2, rot)
        hs = [self.h(*p) for p in pts] + [self.h(x, z)]
        if max(hs) - min(hs) > 1.1:
            return None
        lo, hi = STY[style]['fl']
        b = dict(x=round(x, 2), z=round(z, 2), rotY=round(norm_a(rot), 3), w=w, d=round(d, 1), floors=floors or self.rng.randint(lo, hi), style=style, street=street, y=sum(hs) / 5)
        self.buildings.append(b)
        self.mark('bld', self.obb(x, z, w / 2, d / 2, rot))
        return b

    def frontage(self, s, pas):
        if s['cls'] not in ('avenue', 'street', 'lane'):
            return
        ln, rng = s['line'], self.rng
        for side in (1, -1):
            if s.get('prom') == ('r' if side < 0 else 'l'):
                pass
            t = 2.0
            while t < ln.len - 6:
                x, z = ln.off(t + 5, side * (s['w'] / 2 + s['sw'] + 7))
                D = self.district(x, z)
                if not D or D[2] not in STY:
                    t += 4
                    continue
                q = STY[D[2]]
                ws = q['w'] if pas == 0 else q['w'][-3:]
                k = rng.randrange(max(1, len(ws) - 2)) if pas == 0 else 0
                dp = rng.uniform(*q['d'])
                done = None
                for w in ws[k:]:
                    c = t + w / 2
                    if c + w / 2 > ln.len + 4:
                        continue
                    a, b = ln.off(t, 0), ln.off(min(t + w, ln.len), 0)
                    tx, tz = b[0] - a[0], b[1] - a[1]
                    n = math.hypot(tx, tz) or 1
                    # the most prominent point of the street edge defines the facade line
                    nx, nz = -tz / n * side, tx / n * side
                    need = s['w'] / 2 + s['sw'] + q['set']
                    ext = max((ln.at(t + w * i / 6)[0] - a[0]) * nx + (ln.at(t + w * i / 6)[1] - a[1]) * nz for i in range(7))
                    mx, mz = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
                    off = ext + need + dp / 2 + .1
                    rot = math.atan2(-nx, -nz)
                    x, z = mx + nx * off, mz + nz * off
                    D2 = self.district(x, z)
                    if not D2 or D2[2] != D[2]:
                        continue
                    done = self.try_building(x, z, w, dp, rot, D[2], s['id'])
                    if done:
                        break
                if done:
                    t += w + (rng.uniform(*q['g']) if rng.random() < q['gap'] else .15)
                else:
                    t += 3

    def near_street(self, x, z):
        if not hasattr(self, '_seg'):
            a, b = [], []
            for s in self.st.values():
                p = s['line'].pts
                a += p[:-1]
                b += p[1:]
            self._seg = np.array(a), np.array(b) - np.array(a)
            self._mid, self._loc = self._seg[0] + self._seg[1] / 2, {}
        key = (int(x // 32), int(z // 32))
        if key not in self._loc:
            m = (np.abs(self._mid - (key[0] * 32 + 16, key[1] * 32 + 16)) < 90).all(1)
            self._loc[key] = (self._seg[0][m], self._seg[1][m]) if m.any() else self._seg
        A, V = self._loc[key]
        P = np.array([x, z]) - A
        t = np.clip((P * V).sum(1) / np.maximum((V * V).sum(1), 1e-9), 0, 1)
        d = ((P - V * t[:, None]) ** 2).sum(1)
        i = int(d.argmin())
        return math.sqrt(d[i]), V[i] / math.hypot(*V[i])

    def infill(self):
        """slabs inside the big estate blocks, parallel to the nearest street, with real distances between them"""
        rng = self.rng
        for did, name, typ, poly, *_ in plan.D:
            if typ not in ('panel', 'khru', 'stalin'):
                continue
            xs, zs = [p[0] for p in poly], [p[1] for p in poly]
            q = STY[typ]
            clear = dict(panel=7.5, khru=5.5, stalin=5.0)[typ]
            for z in range(int(min(zs)), int(max(zs)), 7):
                for x in range(int(min(xs)), int(max(xs)), 7):
                    if not in_poly(x, z, poly):
                        continue
                    if self.at('bld', x, z) or self.at('pave', x, z) or self.at('keep', x, z):
                        continue
                    _, (tx, tz) = self.near_street(x, z)
                    rot = math.atan2(-tz, tx) + (PI / 2 if (int(x / 60) + int(z / 60)) % 3 == 0 else 0)
                    if typ == 'panel' and rng.random() < .16:
                        if self.try_building(x, z, 18, 11, rot, typ, None, 12, clear):
                            continue
                    for w in q['w'][1:-1] if typ != 'stalin' else (24, 18):
                        if self.try_building(x, z, w, q['d'][0], rot, typ, None, None, clear):
                            break

    def courts(self):
        """low wings in the yards of the old blocks"""
        rng = self.rng
        for did, name, typ, poly, *_ in plan.D:
            if typ not in ('center', 'center2'):
                continue
            xs, zs = [p[0] for p in poly], [p[1] for p in poly]
            for z in range(int(min(zs)), int(max(zs)), 6):
                for x in range(int(min(xs)), int(max(xs)), 6):
                    if not in_poly(x, z, poly) or self.at('bld', x, z) or self.at('pave', x, z) or self.at('keep', x, z) or rng.random() < .3:
                        continue
                    ds, (tx, tz) = self.near_street(x, z)
                    if ds < 19:
                        continue
                    rot = math.atan2(-tz, tx) + rng.choice((0, 0, PI / 2, PI))
                    for w, d in ((18, 11), (12, 11)):
                        if self.try_building(x, z, w, d, rot, typ, None, 2, 3.0):
                            self.buildings[-1]['court'] = True
                            break

    def yard_fill(self):
        """every inner yard gets a use: sports ground, playground, garages, car park, garden, small shop"""
        rng = self.rng
        self.yards = []
        kinds = dict(sport=(24, 13), play=(13, 10), garage=(20.4, 6.2), garage2=(13.6, 6.2), parking=(16, 11), shop=(9, 7), garden=(11, 9), drying=(9, 6))
        want = dict(center=('garden', 'play', 'shop', 'garage2', 'garden', 'drying'), center2=('garage2', 'garden', 'play', 'shop', 'drying', 'garden'), stalin=('play', 'garden', 'parking', 'sport', 'garden', 'garage2'),
                    khru=('play', 'sport', 'garage', 'parking', 'garden', 'drying', 'shop'), panel=('sport', 'play', 'parking', 'garage', 'garden', 'shop'), industry=('parking', 'garage'))
        block = BLOCK + ('yard',)
        n = 0
        for z in range(Z0 + 10, 640, 5):
            for x in range(X0 + 10, 1200, 5):
                if self.at('bld', x, z) or self.at('pave', x, z) or self.at('keep', x, z) or self.at('yard', x, z):
                    continue
                D = self.district(x, z)
                if not D or D[2] not in want:
                    continue
                ds, (tx, tz) = self.near_street(x, z)
                if ds < 11:
                    continue
                rot = math.atan2(-tz, tx) + rng.choice((0, PI / 2))
                w_ = want[D[2]]
                for k in range(3):
                    kind = w_[(n + k) % len(w_)]
                    w, d = kinds[kind]
                    if self.hit(self.obb(x, z, w / 2 + 1.8, d / 2 + 1.8, rot), block) or self.slope_at(x, z) > .1:
                        continue
                    kind = kind.rstrip('2')
                    self.yards.append(dict(kind=kind, x=x, z=z, rotY=round(norm_a(rot), 3), w=w, d=d, y=self.h(x, z), district=D[0]))
                    self.mark('yard', self.obb(x, z, w / 2 + .8, d / 2 + .8, rot))
                    if kind in ('shop', 'garage'):
                        self.mark('free', self.obb(x, z, w / 2 + 1.5, d / 2 + 1.5, rot))
                    n += 1
                    break

    # -------------------------------------------------------- private quarters
    def private(self):
        rng = self.rng
        for s in sorted((s for s in self.st.values()), key=lambda s: -s['line'].len):
            ln = s['line']
            for side in (1, -1):
                t = 3.0
                while t < ln.len - 9:
                    ok = False
                    if not any(D and D[2] == 'private' for D in (self.district(*ln.off(min(t + k, ln.len), side * 14)) for k in (0, 9, 18))):
                        t += 5
                        continue
                    for w in (22.0, 20.0, 18.0):
                        for dp in (27.0, 24.0, 21.0):
                            if t + w > ln.len:
                                continue
                            a, b = ln.at(t), ln.at(t + w)
                            tx, tz = b[0] - a[0], b[1] - a[1]
                            n = math.hypot(tx, tz) or 1
                            nx, nz = -tz / n * side, tx / n * side
                            ext = max((ln.at(t + w * i / 6)[0] - a[0]) * nx + (ln.at(t + w * i / 6)[1] - a[1]) * nz for i in range(7))
                            off = ext + s['w'] / 2 + s['sw'] + .4 + dp / 2
                            x, z = (a[0] + b[0]) / 2 + nx * off, (a[1] + b[1]) / 2 + nz * off
                            D = self.district(x, z)
                            if not D or D[2] != 'private':
                                continue
                            rot = math.atan2(-nx, -nz)
                            if self.hit(self.obb(x, z, w / 2 - .2, dp / 2 - .2, rot), BLOCK):
                                continue
                            hs = [self.h(*p) for p in rect_poly(x, z, w / 2, dp / 2, rot)]
                            if max(hs) - min(hs) > 2.0:
                                continue
                            self.lots.append(dict(x=round(x, 2), z=round(z, 2), rotY=round(norm_a(rot), 3), w=round(w - .3, 1), d=dp, street=s['id'], district=D[0], y=sum(hs) / 4))
                            self.mark('lot', self.obb(x, z, w / 2, dp / 2, rot))
                            ok = True
                            break
                        if ok:
                            break
                    t += w + .2 if ok else 3
