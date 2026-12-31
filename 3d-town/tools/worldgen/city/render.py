"""Top-down picture of the generated city: python render.py OUT.png [--px 2.5] [--debug]"""
import math
import random
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

import plan
from core import RES, X0, X1, Z0, Z1, l2w, ribbon
from build_blocks import Blocks

C = dict(land=(226, 219, 196), grass=(196, 212, 150), park=(150, 190, 112), garden=(164, 200, 122), forest=(108, 152, 88), water=(112, 176, 206), shore=(222, 210, 172), road=(250, 247, 238), casing=(188, 178, 156),
         pave=(222, 212, 194), avenue=(255, 236, 178), path=(240, 226, 190), plaza=(236, 208, 176), rail=(110, 104, 100), lot=(206, 220, 160), lotline=(150, 160, 110))
BC = dict(center=[(214, 150, 112), (222, 172, 120), (204, 134, 110), (226, 190, 144)], center2=[(206, 142, 118), (216, 168, 130), (196, 128, 108)], stalin=[(224, 198, 146), (214, 186, 138), (232, 208, 164)],
          khru=[(206, 200, 190), (216, 206, 190), (196, 192, 186)], panel=[(188, 200, 210), (206, 212, 216), (176, 190, 206)], industry=[(170, 158, 150), (184, 166, 150)], house=[(196, 92, 70), (176, 104, 74), (120, 130, 146), (206, 120, 78)])
LMC = (176, 52, 62)


def font(sz, bold=False):
    return ImageFont.truetype('C:/Windows/Fonts/' + ('segoeuib.ttf' if bold else 'segoeui.ttf'), int(sz))


def render(c, out, px=2.5, trees=None):
    W, H = int((plan.BOUNDS[2] - plan.BOUNDS[0]) * px), int((plan.BOUNDS[3] - plan.BOUNDS[1]) * px)
    bx, bz = plan.BOUNDS[0], plan.BOUNDS[1]
    T = lambda p: ((p[0] - bx) * px, (p[1] - bz) * px)
    im = Image.new('RGB', (W, H), C['grass'])
    d = ImageDraw.Draw(im)
    P = lambda poly, col: d.polygon([T(p) for p in poly], fill=col)
    for i, n, typ, poly, *_ in plan.D:
        if typ != 'private':
            P(poly, C['land'])
    # soften the district edges
    im = im.filter(ImageFilter.GaussianBlur(10 * px))
    # relief shading
    gz, gx = np.gradient(c.H, 4)
    sh = np.clip(128 + (gx + gz) * 80, 96, 160).astype('uint8')
    s = Image.fromarray(sh).resize((int((X1 - X0) * px), int((Z1 - Z0) * px)), 3).crop((int((bx - X0) * px), int((bz - Z0) * px), int((bx - X0) * px) + W, int((bz - Z0) * px) + H))
    lvl = Image.fromarray(np.clip(c.H * 6, 0, 60).astype('uint8')).resize((int((X1 - X0) * px), int((Z1 - Z0) * px)), 3).crop((int((bx - X0) * px), int((bz - Z0) * px), int((bx - X0) * px) + W, int((bz - Z0) * px) + H))
    d = ImageDraw.Draw(im)
    order = dict(forest=0, park=1, garden=2)
    for g in sorted(c.gr, key=lambda g: order[g['type']]):
        P(g['poly'], C[g['type']])
    a = np.asarray(im).astype('float32')
    a = a * (np.asarray(s).astype('float32')[..., None] / 128) + np.asarray(lvl).astype('float32')[..., None] * .18
    im = Image.fromarray(np.clip(a, 0, 255).astype('uint8'))
    d = ImageDraw.Draw(im)
    # lots
    from town import rect_poly
    for l in c.lots:
        q = [T(p) for p in rect_poly(l['x'], l['z'], l['w'] / 2, l['d'] / 2, l['rotY'])]
        d.polygon(q, fill=C['lot'], outline=C['lotline'])
    # water
    for r in c.rivers + c.ponds:
        d.line([T(p) for p in r['poly'] + r['poly'][:1]], fill=C['shore'], width=int(3 * px))
    for r in c.rivers + c.ponds:
        P(r['poly'], C['water'])
    # old quarter
    o = c.old
    P(c.quarter, (205, 214, 160))
    for z in o['zones']:
        if z['type'] in ('park', 'forest', 'garden', 'playground'):
            P(z['poly'], C['garden'])
    for b in o['water']['bodies']:
        P(b['poly'], C['water'])
    # rails
    d.line([T(p) for p in c.rail.pts], fill=(176, 166, 150), width=int(8 * px), joint='curve')
    for off in (-2.2, 2.2):
        d.line([T(p) for p in c.rail.offset(off, 4)], fill=C['rail'], width=max(2, int(.7 * px)))
    for x in (-68, -58, -44, -34):
        d.line([T((x, 292)), T((x, 414))], fill=C['rail'], width=max(2, int(.7 * px)))
    d.line([T(p) for p in c.kids.pts], fill=(150, 80, 60), width=int(1.4 * px))
    # streets
    ss = sorted(c.st.values(), key=lambda s: s['w'])

    def stroke(ln, w, col):
        d.line([T(p) for p in ln.pts], fill=col, width=max(1, int(w * px)), joint='curve')
        for p in (ln.pts[0], ln.pts[-1]):
            x, z = T(p)
            r = w * px / 2
            d.ellipse([x - r, z - r, x + r, z + r], fill=col)
    for s_ in ss:
        stroke(s_['line'], s_['w'] + 2 * s_['sw'] + .8, C['casing'])
    for s_ in ss:
        stroke(s_['line'], s_['w'] + 2 * s_['sw'], C['pave'])
    for q in c.sq:
        P(q['poly'], C['plaza'])
    for p in c.paths.values():
        stroke(p['line'], p['w'], (250, 238, 206) if not p.get('stairs') else (232, 200, 160))
    for s_ in ss:
        stroke(s_['line'], s_['w'], C['avenue'] if s_['cls'] in ('avenue',) or s_['id'] in ('sumska', 'polt', 'klochk') else C['road'])
    for r in o['roads']:
        q = [T(p) for p in r['points']] + ([T(r['points'][0])] if r['closed'] else [])
        d.line(q, fill=C['road'] if r['kind'] != 'path' else C['path'], width=max(1, int(r['width'] * px)), joint='curve')
    P([(math.cos(a / 8 * math.pi) * 20, -1 + math.sin(a / 8 * math.pi) * 20) for a in range(16)], C['plaza'])
    # tram lines
    for t in plan.TRAMS + plan.TROLLEY:
        col = tuple(int(t['color'][i:i + 2], 16) for i in (1, 3, 5))
        k = [x['id'] for x in plan.TRAMS + plan.TROLLEY].index(t['id'])
        for sid in t['via']:
            if sid in c.st:
                d.line([T(p) for p in c.st[sid]['line'].offset((k - 1.5) * 1.3, 3)], fill=col, width=max(2, int(.9 * px)), joint='curve')
    YC = dict(sport=(150, 184, 150), play=(238, 206, 130), garage=(150, 140, 136), parking=(206, 200, 192), shop=(214, 120, 84), garden=(158, 196, 116), drying=(196, 212, 160))
    for y in c.yards:
        d.polygon([T(p) for p in rect_poly(y['x'], y['z'], y['w'] / 2, y['d'] / 2, y['rotY'])], fill=YC[y['kind']], outline=tuple(int(v * .75) for v in YC[y['kind']]))
        if y['kind'] in ('garage', 'parking'):
            n = int(y['w'] / 3.3)
            for i in range(1, n):
                lx = -y['w'] / 2 + y['w'] * i / n
                d.line([T(l2w(y['x'], y['z'], y['rotY'], lx, -y['d'] / 2)), T(l2w(y['x'], y['z'], y['rotY'], lx, y['d'] / 2))], fill=(120, 112, 108) if y['kind'] == 'garage' else (245, 243, 238), width=2)
    # buildings with a cast shadow
    shadow = Image.new('L', (W, H), 0)
    ds = ImageDraw.Draw(shadow)
    rnd = random.Random(4)
    polys = []
    for b in o['buildings']:
        polys.append((rect_poly(b['x'], b['z'], b['w'] / 2, b['d'] / 2, b['rotY']), 6, rnd.choice(BC['house'])))
    for b in c.buildings:
        polys.append((rect_poly(b['x'], b['z'], b['w'] / 2, b['d'] / 2, b['rotY']), b['floors'] * 3, rnd.choice(BC[b['style']])))
    for l in c.lots:
        if l.get('house'):
            x, z = l['house'][0], l['house'][1]
            polys.append((rect_poly(x, z, 5.5, 4.6, l['rotY']), 6, rnd.choice(BC['house'])))
    lmk = [(f, l['h'], LMC if not l.get('bad') else (255, 0, 255)) for l in c.landmarks for f in l['foot']]
    for poly, h, col in polys + lmk:
        k = min(h, 60) * .22
        for f in (.33, .66, 1):
            ds.polygon([T((x + k * f, z + k * f)) for x, z in poly], fill=95)
    shadow = shadow.filter(ImageFilter.GaussianBlur(px * .5))
    im = Image.composite(Image.new('RGB', (W, H), (70, 64, 80)), im, shadow)
    d = ImageDraw.Draw(im)
    dark = lambda c_, f=.72: tuple(int(v * f) for v in c_)
    for poly, h, col in polys:
        d.polygon([T(p) for p in poly], fill=col, outline=dark(col))
    for poly, h, col in lmk:
        d.polygon([T(p) for p in poly], fill=col, outline=(96, 24, 34))
    # trees
    for x, z, r, col in trees or []:
        q = T((x, z))
        R = r * px
        d.ellipse([q[0] - R, q[1] - R, q[0] + R, q[1] + R], fill=col)
    # cable car
    d.line([T(p) for p in plan.CABLE], fill=(90, 50, 110), width=max(2, int(.8 * px)))
    for p in plan.CABLE:
        x, z = T(p)
        d.ellipse([x - 5, z - 5, x + 5, z + 5], fill=(90, 50, 110))
    label(im, c, T, px)
    im.save(out)
    return im


def halo(d, xy, text, f, col, w=3, anchor='mm', hc=(255, 252, 240)):
    d.text(xy, text, font=f, fill=col, anchor=anchor, stroke_width=w, stroke_fill=hc)


def label(im, c, T, px):
    d = ImageDraw.Draw(im)
    boxes = []

    def free(b):
        return all(b[2] < o[0] or b[0] > o[2] or b[3] < o[1] or b[1] > o[3] for o in boxes)
    # metro
    for i, n, line, x, z, r in plan.METRO:
        q = T((x, z))
        R = 4.4 * px
        col = {1: (206, 48, 52), 2: (44, 98, 180), 3: (56, 146, 78)}[line]
        d.ellipse([q[0] - R, q[1] - R, q[0] + R, q[1] + R], fill=col, outline=(255, 255, 255), width=3)
        d.text(q, 'М', font=font(5.6 * px, True), fill=(255, 255, 255), anchor='mm')
        boxes.append([q[0] - R, q[1] - R, q[0] + R, q[1] + R])
    fl = font(5.2 * px, True)
    for l in c.landmarks:                      # a name never hides another landmark
        q, R = T((l['x'], l['z'])), min(l['w'], l['d'], 12) / 2 * px
        boxes.append([q[0] - R, q[1] - R, q[0] + R, q[1] + R])
    cand = sorted(((dx, dy) for dx in range(-64, 65, 8) for dy in range(-48, 49, 6)), key=lambda v: math.hypot(v[0] * .8, v[1] * 1.3))
    for l in sorted(c.landmarks, key=lambda l: -l['h']):
        q, name = T((l['x'], l['z'])), plan.SHORT.get(l['id'], l['name'])
        own = [b for b in boxes if b[0] < q[0] < b[2] and b[1] < q[1] < b[3]][:1]
        for dx, dy in cand:
            xy = (q[0] + dx * px, q[1] + dy * px)
            b = d.textbbox(xy, name, font=fl, anchor='mm')
            b = [b[0] - 4, b[1] - 3, b[2] + 4, b[3] + 3]
            hits = [o for o in boxes if not (b[2] < o[0] or b[0] > o[2] or b[3] < o[1] or b[1] > o[3])]
            if all(o in own for o in hits) and b[0] > 0 and b[1] > 0 and b[2] < im.width and b[3] < im.height:
                boxes.append(b)
                if math.hypot(dx, dy) > 9:
                    ex, ey = min(max(q[0], b[0]), b[2]), min(max(q[1], b[1]), b[3])
                    d.line([q[0], q[1], ex, ey], fill=(112, 20, 34), width=2)
                    d.ellipse([q[0] - 5, q[1] - 5, q[0] + 5, q[1] + 5], fill=(112, 20, 34))
                gov = l['id'] in ('oda', 'university_old')
                halo(d, xy, ('★ ' if gov else '') + name, fl, (150, 96, 0) if gov else (112, 20, 34))
                break
        else:
            print('no room for the name', name)
    # street names along the line
    fs = font(4.6 * px)
    seen = set()
    for s in sorted(c.st.values(), key=lambda s: -s['w'] * 1000 - s['line'].len):
        if s['name'] in seen or s['line'].len < 50:
            continue
        L = d.textlength(s['name'], font=fs)
        for t in (.5, .35, .65, .22, .78, .12, .88):
            u = s['line'].len * t
            x, z = s['line'].at(u)
            q = T((x, z))
            tx, tz = s['line'].tan(u, L / px / 2)
            a = math.degrees(math.atan2(-tz, tx))
            a = a - 180 if a > 90 else a + 180 if a < -90 else a
            ca, sa = abs(math.cos(math.radians(a))), abs(math.sin(math.radians(a)))
            hw, hh = (L * ca + 14 * sa) / 2, (L * sa + 14 * ca) / 2
            # many small boxes along the text keep slanted labels tight
            bs = [[q[0] + (L * k / 6) * math.cos(math.radians(a)) - 14, q[1] - (L * k / 6) * math.sin(math.radians(a)) - 14, q[0] + (L * k / 6) * math.cos(math.radians(a)) + 14, q[1] - (L * k / 6) * math.sin(math.radians(a)) + 14] for k in range(-3, 4)]
            if not all(free(b) for b in bs) or q[0] - hw < 0 or q[1] - hh < 0 or q[0] + hw > im.width or q[1] + hh > im.height:
                continue
            boxes += bs
            seen.add(s['name'])
            t_ = Image.new('RGBA', (int(L) + 12, int(8 * px)), (0, 0, 0, 0))
            halo(ImageDraw.Draw(t_), (t_.width / 2, t_.height / 2), s['name'], fs, (84, 74, 66), 2)
            t_ = t_.rotate(a, expand=True, resample=3)
            im.paste(t_, (int(q[0] - t_.width / 2), int(q[1] - t_.height / 2)), t_)
            break
    d = ImageDraw.Draw(im)
    fg = font(6.4 * px, True)
    for g in c.gr:
        if g['id'] in ('theatre_g', 'victory_g', 'zoo_g', 'sarzhyn_w', 'forest_s', 'forest_e'):
            continue
        x, z = sum(p[0] for p in g['poly']) / len(g['poly']), sum(p[1] for p in g['poly']) / len(g['poly'])
        put(d, boxes, free, T((x, z)), g['name'], fg, (38, 92, 44), px)
    fd = font(10 * px, True)
    done = set()
    put(d, boxes, free, T((428, -138)), 'ПЛОЩАДЬ СВОБОДЫ', font(8 * px, True), (120, 70, 40), px)
    put(d, boxes, free, T((462, 300)), 'ПЛОЩАДЬ КОНСТИТУЦИИ', font(7 * px, True), (120, 70, 40), px)
    for i, n, typ, poly, *_ in plan.D:
        x, z = sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly)
        if i in plan.LABEL:
            if not plan.LABEL[i]:
                continue
            n, x, z = plan.LABEL[i]
        if n in done:
            continue
        done.add(n)
        put(d, boxes, free, T((x, z)), n.upper(), fd, (70, 66, 92), px)
    put(d, boxes, free, T((0, 25)), 'СТАРЫЙ КВАРТАЛ', fd, (70, 66, 92), px)
    fw = font(6.4 * px, True)
    for n, x, z in (('р. Лопань', 282, 200), ('р. Лопань', -225, -100), ('р. Харьков', 1010, -335), ('р. Харьков', 800, 262), ('Журавлёвское вдхр.', 916, -165), ('р. Нетечь', 596, 576)):
        put(d, boxes, free, T((x, z)), n, fw, (28, 84, 126), px)
    # title, compass, scale
    d.rounded_rectangle([14 * px, 12 * px, 262 * px, 62 * px], 6 * px, fill=(255, 251, 238), outline=(150, 130, 110), width=3)
    d.text((22 * px, 16 * px), 'Харьков: карта игрового города', font=font(14 * px, True), fill=(90, 34, 40))
    d.text((22 * px, 36 * px), f'{plan.BOUNDS[2] - plan.BOUNDS[0]} × {plan.BOUNDS[3] - plan.BOUNDS[1]} м · участков под дом: {len(c.lots)} · городских зданий: {len(c.buildings)}', font=font(8 * px), fill=(80, 70, 66))
    d.text((22 * px, 47 * px), 'красным — узнаваемые места, цветные линии — трамваи и троллейбус', font=font(7 * px), fill=(110, 96, 90))
    x, y = im.width - 40 * px, im.height - 24 * px
    d.line([x - 100 * px, y, x, y], fill=(60, 50, 50), width=5)
    d.text((x - 50 * px, y - 7 * px), '100 м', font=font(8 * px, True), fill=(60, 50, 50), anchor='mm')
    x, y = im.width - 24 * px, 34 * px
    d.polygon([(x, y - 18 * px), (x - 7 * px, y + 8 * px), (x, y + 3 * px), (x + 7 * px, y + 8 * px)], fill=(150, 40, 50))
    d.text((x, y + 17 * px), 'С', font=font(11 * px, True), fill=(90, 34, 40), anchor='mm')


def put(d, boxes, free, q, text, f, col, px):
    for dy in (0, 9, -9, 18, -18, 27, -27, 36, -36, 45, -45):
        for dx in (0, 16, -16, 32, -32):
            xy = (q[0] + dx * px, q[1] + dy * px)
            b = d.textbbox(xy, text, font=f, anchor='mm')
            if free(b) and b[0] > 0 and b[1] > 0:
                boxes.append(list(b))
                halo(d, xy, text, f, col, 4)
                return


if __name__ == '__main__':
    import time
    t = time.time()
    c = Blocks()
    print('gen', round(time.time() - t, 1), 'lots', len(c.lots), 'buildings', len(c.buildings), 'bad landmarks', [(l['id'], l['bad']) for l in c.landmarks if l['bad']])
    import veg
    tr = veg.trees(c)
    print('trees', len(tr), round(time.time() - t, 1))
    TC = dict(oak=(86, 130, 66), maple=(112, 148, 66), birch=(136, 168, 92), pine=(66, 112, 76), spruce=(56, 100, 74), willow=(140, 170, 100), linden=(98, 144, 74), cherry=(206, 150, 160), apple=(150, 176, 90))
    render(c, sys.argv[1], float(sys.argv[sys.argv.index('--px') + 1]) if '--px' in sys.argv else 2.5, [(q['x'], q['z'], 2.0 * q['scale'], TC[q['species']]) for q in tr])
    print('total', round(time.time() - t, 1))
