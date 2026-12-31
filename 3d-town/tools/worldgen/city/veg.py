"""Trees: street rows, parks, forests, courtyards. Avoids everything that is walked, driven or built on."""
import math

import numpy as np

from core import NX, NZ, PI, RES, X0, Z0, X1, Z1

MIX = dict(park=('linden', 'maple', 'oak', 'birch', 'linden', 'maple', 'spruce'), garden=('linden', 'cherry', 'maple', 'birch', 'apple'), forest=('oak', 'pine', 'oak', 'birch', 'maple', 'spruce', 'pine'),
           court=('linden', 'maple', 'birch', 'cherry', 'apple'), field=('birch', 'willow', 'oak', 'maple'), street=('linden', 'linden', 'maple'))


def grow(m, k):
    """square dilation, window k cells"""
    h = k // 2
    for ax in (0, 1):
        c = np.cumsum(np.pad(m, [(h + 1, h) if a == ax else (0, 0) for a in (0, 1)]).astype('int32'), axis=ax)
        m = (np.take(c, range(k, c.shape[ax]), ax) - np.take(c, range(0, c.shape[ax] - k), ax)) > 0
    return m


def trees(c):
    rng = c.rng
    no = c.L['pave'] | c.L['path'] | c.L['plaza'] | c.L['bld'] | c.L['rail'] | c.L['kids'] | c.layer('lot') | c.L['quarter'] | c.layer('yard')
    no = grow(no, 5) | c.L['shore']
    near_b = grow(c.L['bld'], 13)
    near_w = grow(c.L['water'], 27)
    c.L['treeblock'] = no
    out = []

    def put(x, z, mix, smin, smax):
        out.append(dict(x=round(x, 1), z=round(z, 1), species=rng.choice(mix), scale=round(rng.uniform(smin, smax), 2), rotY=round(rng.uniform(0, 6.28), 1)))

    # rows along the streets
    row = np.zeros((NZ, NX), bool)
    for s in c.st.values():
        if s['cls'] not in ('avenue', 'street') and not s.get('prom'):
            continue
        ln = s['line']
        for side in (1, -1):
            t = 6.0
            while t < ln.len - 6:
                x, z = ln.off(t, side * (s['w'] / 2 + s['sw'] - .75))
                ok = c.at('pave', x, z) and not c.at('road', x, z)
                if ok:
                    sl, m = c.circ(x, z, 2.4)
                    ok = not ((c.L['bld'] | c.layer('free'))[sl][m].any()) and not row[sl][m].any()
                    if ok and c.near_street(x, z)[0] < s['w'] / 2 + .8:
                        ok = False
                    # keep crossings and joints open
                    sl, m = c.circ(x, z, 5.5)
                    a = c.L['road'][sl]
                    if ok and a[m].mean() > .47:
                        ok = False
                if ok:
                    put(x, z, MIX['street'], .8, 1.0)
                    row[c.circ(x, z, 2)[0]] |= c.circ(x, z, 2)[1]
                t += 9.5
    # areas
    X, Z = np.arange(X0 + 3, X1 - 3, 5.6), np.arange(Z0 + 3, Z1 - 3, 5.6)
    for zi, z in enumerate(Z):
        for x in X:
            px, pz = x + rng.uniform(-2.3, 2.3), z + rng.uniform(-2.3, 2.3)
            i, j = int((px - X0) / RES), int((pz - Z0) / RES)
            if no[j, i] or row[j, i]:
                continue
            if c.L['forest'][j, i]:
                put(px, pz, MIX['forest'], .9, 1.35)
            elif c.L['green'][j, i]:
                if rng.random() < .46:
                    put(px, pz, MIX['field'][:2] if near_w[j, i] else MIX['park'], .85, 1.25)
            elif near_w[j, i]:
                if rng.random() < .3:
                    put(px, pz, ('willow', 'willow', 'birch'), .8, 1.1)
            elif not near_b[j, i]:
                D = c.dist_at(px, pz)
                if rng.random() < (.42 if D and D[2] != 'private' else .2):
                    put(px, pz, MIX['court'] if D else MIX['field'], .75, 1.1)
    return out
