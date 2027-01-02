"""The ways on foot of a real-scale district: pavements, paths, yards and crossings as a small graph, every metre of it tried with the physics of the game.

    python -X utf8 tools/worldgen/real/walk.py DIR        (DIR = the folder build.py has written; adds walk.json)

walk.json: {"box": [x0, z0, x1, z1], "n": [x, z, y, ...] in cm, "e": [a, b, price, ...]}; price = decimetres, dearer where people do not like to go.
backend/world/streets.py finds the ways of the residents in it: a grid of half a metre, as in the old city, would need gigabytes here."""
import collections
import json
import math
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'backend'))
from cityworld import load                # noqa: E402
from world.physics import Physics         # noqa: E402

GAP, R = 9.0, .34                         # metres between the nodes of a line / half a person with some air
DIR = sys.argv[1]


class Cars:
    """Where the carriageways are."""
    def __init__(self, roads):
        self.g = collections.defaultdict(list)
        for r in roads:
            for a, b in zip(r['points'], r['points'][1:]):
                n = int(math.dist(a, b) // 8) + 1
                for k in {(int((a[0] + (b[0] - a[0]) * i / n + u) // 16), int((a[1] + (b[1] - a[1]) * i / n + v) // 16)) for i in range(n + 1) for u in (-12, 0, 12) for v in (-12, 0, 12)}:
                    self.g[k].append((a[0], a[1], b[0] - a[0], b[1] - a[1], r['width'] / 2, r))

    def at(self, x, z, more=0.0):
        """the widest road under this point"""
        best = None
        for ax, az, ux, uz, h, r in self.g.get((int(x // 16), int(z // 16)), ()):
            t = min(1, max(0, ((x - ax) * ux + (z - az) * uz) / (ux * ux + uz * uz or 1)))
            if (ax + ux * t - x) ** 2 + (az + uz * t - z) ** 2 < (h + more) ** 2 and (best is None or r['width'] > best['width']):
                best = r
        return best


def evenly(p, d):
    """points of a line, d apart or a little less, with the direction there"""
    L = [0.0]
    for a, b in zip(p, p[1:]):
        L.append(L[-1] + math.dist(a, b))
    n, out, k = max(1, math.ceil(L[-1] / d)), [], 0
    for i in range(n + 1):
        s = L[-1] * i / n
        while k < len(p) - 2 and L[k + 1] < s:
            k += 1
        a, b, l = p[k], p[k + 1], max(1e-6, L[k + 1] - L[k])
        t = (s - L[k]) / l
        out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (b[0] - a[0]) / l, (b[1] - a[1]) / l))
    return out


def main():
    t0 = time.time()
    _, w = load(DIR)
    ph = Physics(w)
    print('world', round(time.time() - t0, 1), 's')
    real = [r for r in w['roads'] if r['id'].startswith(('st_r', 'pa_r'))]
    streets = [r for r in real if r['kind'] != 'path']
    cars = Cars(streets)
    N, E, line = [], {}, []               # nodes (x, y, z), edges {(a, b): price}, the line of a node

    def stand(x, z, y):
        g = ph.ground(x, z, y)
        return g if g is not None and abs(g - y) < 1.2 and ph.can_stand(x, z, g, R) else None

    def height(x, z):
        """the ground or the deck of a bridge"""
        t = ph.terrain(x, z)
        for y in ([t + .3] if t is not None else []) + [q + 2.5 for q in [ph.terrain(x + u, z + v) for u, v in ((25, 0), (-25, 0), (0, 25), (0, -25), (60, 0), (-60, 0), (0, 60), (0, -60))] if q is not None]:
            g = ph.ground(x, z, y)
            if g is not None and ph.can_stand(x, z, g, R):
                return g
        return None

    def walk(a, b, roads=False):
        """A person gets from a to b -> the widest carriageway he crosses (0 = none), None = no way."""
        (x0, y, z0), (x1, y1, z1) = a, b
        n, wide = max(1, math.ceil(math.hypot(x1 - x0, z1 - z0) / .45)), 0
        for i in range(1, n + 1):
            x, z = x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n
            y = stand(x, z, y)
            if y is None:
                return None
            r = cars.at(x, z, -.3)
            if r:
                if not roads and r.get('cls') != 'drive':
                    return None
                wide = max(wide, 1 if r.get('cls') == 'drive' else r['width'])
        return wide if abs(y - y1) < .5 else None

    def node(x, z, of):
        y = height(x, z)
        if y is None:
            return None
        N.append((x, y, z))
        line.append(of)
        return len(N) - 1

    def edge(a, b, k):
        q = (min(a, b), max(a, b))
        E[q] = min(E.get(q, 1e9), math.hypot(N[a][0] - N[b][0], N[a][2] - N[b][2]) * k)

    for i, r in enumerate(real):
        pave, P = r.get('sidewalk', 0), evenly([tuple(p) for p in r['points']], GAP)
        sides = [r['width'] / 2 + min(pave * .62, 1.9), -r['width'] / 2 - min(pave * .62, 1.9)] if pave else [0]
        for s, off in enumerate(sides):
            last = None
            for x, z, ux, uz in P:
                k = None
                for more in ((0, .45, -.45, .9) if pave else (0, .5, -.5)):      # past a lamp or a tree
                    o = off + math.copysign(more, off or 1) * (1 if more >= 0 else -1) if pave else more
                    qx, qz = x - uz * o, z + ux * o
                    c = cars.at(qx, qz, .25)
                    if c is not None and (pave or r['kind'] == 'path') and c is not r and c.get('cls') != 'drive':
                        continue
                    k = node(qx, qz, (i, s))
                    if k is not None:
                        break
                if k is not None and last is not None and walk(N[last], N[k]) is not None:
                    edge(last, k, 1 if pave else 1.1 if r['kind'] == 'path' else 1.35)
                last = k
    for i, p in enumerate(q for q in w['plazas'] if q['id'].startswith('pl_r') and q['surface'] != 'asphalt'):      # open squares: across in any direction
        from_x, to_x, from_z, to_z = min(a[0] for a in p['poly']), max(a[0] for a in p['poly']), min(a[1] for a in p['poly']), max(a[1] for a in p['poly'])
        for a in range(int((to_x - from_x) / 10) + 1):
            for b in range(int((to_z - from_z) / 10) + 1):
                x, z, hit, P = from_x + 4 + a * 10, from_z + 4 + b * 10, False, p['poly']
                for (ax, az), (bx, bz) in zip(P, P[1:] + P[:1]):
                    if (az > z) != (bz > z) and x < (bx - ax) * (z - az) / (bz - az) + ax:
                        hit = not hit
                if hit and not cars.at(x, z, .3):
                    node(x, z, ('p', i, a, b))
    print(len(N), 'nodes', round(time.time() - t0, 1), 's')
    G = collections.defaultdict(list)
    for k, p in enumerate(N):
        G[int(p[0] // 12), int(p[2] // 12)].append(k)

    def around(x, z, r):
        n = int(r // 12) + 1
        return sorted((math.hypot(N[k][0] - x, N[k][2] - z), k) for i in range(-n, n + 1) for j in range(-n, n + 1) for k in G.get((int(x // 12) + i, int(z // 12) + j), ()) if math.hypot(N[k][0] - x, N[k][2] - z) <= r)

    for k, p in enumerate(N):             # where lines meet
        done = 0
        for d, q in around(p[0], p[2], 14.5 if line[k][0] == 'p' else 11):
            if q == k or line[q] == line[k] or (min(k, q), max(k, q)) in E:
                continue
            if walk(p, N[q]) is not None:
                edge(k, q, 1.15)
                done += 1
                if done == 3:
                    break
    print(len(E), 'edges', round(time.time() - t0, 1), 's')

    def side(x, z, ux, uz, half, far):
        """the closest nodes on both sides of a street at this point"""
        out = []
        for s in (1, -1):
            out.append([k for d, k in around(x + ux * s * (half + 1.5), z + uz * s * (half + 1.5), far) if ((N[k][0] - x) * ux + (N[k][2] - z) * uz) * s > half - .4][:3])
        return out

    def cross(x, z, ux, uz, half, k, far=7.0):
        A, B = side(x, z, ux, uz, half, far)
        for a in A:
            for b in B:
                if walk(N[a], N[b], True) is not None:
                    edge(a, b, k)
                    return 1
        return 0
    zebra = sum(cross(c['x'], c['z'], -math.sin(c['rotY']), -math.cos(c['rotY']), c['length'] / 2, 1.2) or cross(c['x'], c['z'], math.cos(c['rotY']), -math.sin(c['rotY']), c['length'] / 2, 1.2) for c in w.get('crossings', ()) if str(c['id']).startswith('rx'))
    print(zebra, 'crossings of', sum(1 for c in w.get('crossings', ()) if str(c['id']).startswith('rx')))
    corners = 0
    for r in streets:                     # at the corners people cross without a zebra; the wider the street the less they like it
        if r.get('cls') == 'drive':
            continue
        P, k = evenly([tuple(p) for p in r['points']], GAP), 1.7 if r['width'] < 8 else 3.5
        for x, z, ux, uz in (P[1:2] + P[-2:-1] if len(P) > 3 else P[1:2]) + (P[4:-4:6] if r['width'] < 8 else []):
            corners += cross(x, z, -uz, ux, r['width'] / 2, k)
    print(corners, 'corners', round(time.time() - t0, 1), 's')
    # only what hangs together
    nb = collections.defaultdict(list)
    for a, b in E:
        nb[a].append(b)
        nb[b].append(a)
    seen, best, parts = set(), [], 0
    for k in range(len(N)):
        if k in seen:
            continue
        seen.add(k)
        part, todo = [k], [k]
        while todo:
            for q in nb[todo.pop()]:
                if q not in seen:
                    seen.add(q)
                    part.append(q)
                    todo.append(q)
        parts += 1
        best = max(best, part, key=len)
    # a node that lies on a straight line between its two neighbours says nothing new
    keep = {k: i for i, k in enumerate(sorted(best))}
    n = [v for k in keep for v in (round(N[k][0] * 100), round(N[k][2] * 100), round(N[k][1] * 100))]
    e = [v for (a, b), c in sorted(E.items()) if a in keep and b in keep for v in (keep[a], keep[b], max(1, round(c * 10)))]
    X, Z = n[0::3], n[1::3]
    doc = dict(box=[min(X) // 100, min(Z) // 100, max(X) // 100 + 1, max(Z) // 100 + 1], n=n, e=e)
    f = os.path.join(DIR, 'walk.json')
    json.dump(doc, open(f, 'w', encoding='utf8'), separators=(',', ':'))
    print(len(keep), 'of', len(N), 'nodes hang together,', parts, 'pieces,', len(e) // 3, 'edges,', os.path.getsize(f) // 1000, 'KB,', round(time.time() - t0, 1), 's')


main()
