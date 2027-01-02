"""Houses made of parts (`building:part` of the map): towers, drums, domes, bridges between the blocks - Derzhprom, the cathedrals, the station."""
import math

ROUND = ('dome', 'onion', 'cone', 'pyramidal')
R2 = lambda v: round(v, 2)


def num(t, *keys):
    """the first number among the tags, or None"""
    for k in keys:
        v = str(t.get(k, '')).replace(',', '.').replace('m', '').replace('м', '').split(';')[0].strip()
        try:
            return float(v)
        except ValueError:
            pass
    return None


def measure(t, S, tall):
    """-> bottom, top of the walls, height of the roof (metres above the ground), shape. None = the map says nothing of use."""
    lv, low = num(t, 'building:levels'), num(t, 'building:min_level', 'min_level')
    y0 = num(t, 'min_height') or (low or 0) * 3.2
    shape = t.get('roof:shape') or 'flat'
    shape = {'hipped': 'hip', 'side_hipped': 'hip', 'half-hipped': 'hip', 'mansard': 'hip', 'gambrel': 'gabled', 'crosspitched': 'pyramidal', 'barrel': 'round', 'many': 'hip'}.get(shape, shape)
    r = math.sqrt(S / math.pi)
    rh = num(t, 'roof:height')
    if rh is None:
        rl = num(t, 'roof:levels')
        rh = rl * 2.8 if rl else {'dome': r, 'onion': r * 2.1, 'cone': r * 1.6, 'pyramidal': r * 1.1, 'gabled': min(4, r * .6), 'round': min(5, r * .6), 'hip': min(3.2, r * .5), 'skillion': 1.2}.get(shape, 0)
    h = num(t, 'height')
    if h and h > 130:
        return None
    if not h or h <= y0:
        if lv is None and tall is None:
            return None
        h = max((lv or tall or 1) * 3.2, y0 + (1 if lv is None else 2.8)) + rh
    if h - y0 < .25:
        return None
    rh = min(rh, h - y0)
    return y0, h - rh, rh, shape if rh > .15 else 'flat'


def cover(list_):
    """Walls that stand against another part: gone (hidden to the top) or hidden up to a height."""
    boxes = [(min(q[0] for q in o['poly']), min(q[1] for q in o['poly']), max(q[0] for q in o['poly']), max(q[1] for q in o['poly'])) for o in list_]
    for k, o in enumerate(list_):
        P, gone, hid = o['poly'], [], {}
        for i, (a, b) in enumerate(zip(P, P[1:] + P[:1])):
            L = math.dist(a, b)
            if L < .05:
                gone.append(i)
                continue
            nx, nz = -(b[1] - a[1]) / L * .35, (b[0] - a[0]) / L * .35
            up = []
            for t in (.15, .5, .85):
                x, z, h = a[0] + (b[0] - a[0]) * t + nx, a[1] + (b[1] - a[1]) * t + nz, o['y0']
                for _ in range(3):
                    for j, (q, B) in enumerate(zip(list_, boxes)):
                        if j != k and q['y0'] <= h + .3 and q['y1'] > h and B[0] <= x <= B[2] and B[1] <= z <= B[3] and inside(q['poly'], x, z):
                            h = q['y1']
                up.append(h)
            h = min(up)
            if h >= o['y1'] - .3:
                gone.append(i)
            elif h > o['y0'] + .3:
                hid[i] = R2(h)
        if gone:
            o['gone'] = gone
        if hid:
            o['hid'] = hid


def inside(p, x, z):
    r, (bx, bz) = False, p[-1]
    for ax, az in p:
        if (az > z) != (bz > z) and x < (bx - ax) * (z - az) / (bz - az) + ax:
            r = not r
        bx, bz = ax, az
    return r
