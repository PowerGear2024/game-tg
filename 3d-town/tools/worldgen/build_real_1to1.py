"""Build the compact 1:1 Real-Scale Kharkiv district dataset (`shared/kharkiv_real_1to1.json`).

Expands `shared/kharkiv_osm_map.json` by 3.5x around Freedom Square (470, -72) -> (3700, 0),
strictly keeping `x >= 1850` so it never overlaps the playable city (x <= 1250).
Loaded lazily on the client and only lightweight `meta` (~3 KB) is retained in server RAM.
"""
from __future__ import annotations

import json
import math
import os
import random

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OSM_FILE = os.path.join(ROOT, "shared", "kharkiv_osm_map.json")
OUT_FILE = os.path.join(ROOT, "shared", "kharkiv_real_1to1.json")

ORIG_X, ORIG_Z = 470.0, -72.0
DST_X, DST_Z = 3700.0, 0.0
SCALE = 3.5
MIN_X = 1850.0
WORLD_Y = 0.0

rng = random.Random(1654)


def r1(v: float) -> float:
    return round(float(v), 1)


def tx(x: float) -> float:
    return DST_X + (float(x) - ORIG_X) * SCALE


def tz(z: float) -> float:
    return DST_Z + (float(z) - ORIG_Z) * SCALE


def rect_ccw(cx: float, cz: float, w: float, d: float) -> list[list[float]]:
    hw, hd = w * 0.5, d * 0.5
    return [[r1(cx - hw), r1(cz - hd)], [r1(cx - hw), r1(cz + hd)], [r1(cx + hw), r1(cz + hd)], [r1(cx + hw), r1(cz - hd)]]


def circle_ccw(cx: float, cz: float, radius: float, n: int = 14) -> list[list[float]]:
    return [
        [r1(cx + math.cos(-2 * math.pi * i / n) * radius), r1(cz + math.sin(-2 * math.pi * i / n) * radius)]
        for i in range(n)
    ]


def inside_poly(p: list[list[float]], x: float, z: float) -> bool:
    c = False
    j = len(p) - 1
    for i in range(len(p)):
        xi, zi = p[i]
        xj, zj = p[j]
        if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / (zj - zi + 1e-12) + xi:
            c = not c
        j = i
    return c


def area2(p: list[list[float]]) -> float:
    return sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p)))


CENTER_WALLS = ["#e4d2b4", "#d9b99b", "#e0cbb0", "#cdbca6", "#d8a994", "#c7d0c0", "#e6dcc8", "#d4c3aa"]
PANEL_WALLS = ["#d4d2cc", "#c9ccd0", "#dbd7ce", "#c6cbd1", "#d6d1c6"]
LOW_WALLS = ["#cfb598", "#c8a98e", "#d5c6b0", "#c2b6a4"]
CENTER_ROOFS = ["#6a483c", "#4f5e56", "#5c636b", "#715246", "#555d66"]

RED_LINE = {
    "Холодна гора", "Вокзальна", "Центральний ринок", "Майдан Конституції", "Левада",
    "Спортивна", "Заводська", "Турбоатом", "Палац спорту", "Армійська",
    "Імені О. С. Масельського", "Тракторний завод", "Індустріальна",
}
BLUE_LINE = {
    "Історичний музей", "Університет", "Ярослава Мудрого", "Київська",
    "Академіка Барабашова", "Академіка Павлова", "Студентська", "Салтівська",
}


def metro_line(name: str) -> str:
    if name in RED_LINE:
        return "red"
    if name in BLUE_LINE:
        return "blue"
    return "green"


def main() -> None:
    data = json.load(open(OSM_FILE, encoding="utf-8"))

    # 9 multi-part iconic 1:1 Kharkiv landmarks at exact 3.5x scaled coordinates
    def mk_lm(lid, uk, ru, en, ox, oz, sx_off, sz_off, clear, parts, holes=None, body=0, sac=0, poly=None, wall="#d4d0c4"):
        cx, cz = r1(tx(ox)), r1(tz(oz))
        out = {
            "id": lid,
            "name": {"uk": uk, "ru": ru, "en": en},
            "x": cx,
            "z": cz,
            "sx": r1(cx + sx_off),
            "sz": r1(cz + sz_off),
            "clear": clear,
            "body": body,
            "sac": sac,
            "wall": wall,
            "poly": poly(cx, cz) if poly else rect_ccw(cx, cz, 40, 40),
            "parts": parts(cx, cz),
        }
        if holes:
            out["holes"] = holes(cx, cz)
        return out

    raw_lms = [
        mk_lm(
            "lm_derzhprom", "Держпром", "Госпром", "Derzhprom", 373.0, -156.4, 0.0, 96.0, 120.0,
            parts=lambda cx, cz: [
                {"poly": rect_ccw(cx - 52, cz, 42, 86), "y0": 0, "y1": 36, "rh": 0, "w": "#d5d1c6", "r": "flat"},
                {"poly": rect_ccw(cx, cz, 48, 98), "y0": 0, "y1": 63, "rh": 0, "w": "#d2cec2", "r": "flat"},
                {"poly": rect_ccw(cx + 52, cz, 42, 86), "y0": 0, "y1": 40, "rh": 0, "w": "#d5d1c6", "r": "flat"},
                {"poly": rect_ccw(cx, cz - 42, 34, 24), "y0": 0, "y1": 50, "rh": 0, "w": "#ccc8bc", "r": "flat"},
                {"poly": rect_ccw(cx, cz + 42, 34, 24), "y0": 0, "y1": 50, "rh": 0, "w": "#ccc8bc", "r": "flat"},
                # 4 elevated constructivist skybridges
                {"poly": rect_ccw(cx - 26, cz - 20, 22, 8), "y0": 22, "y1": 29, "rh": 0, "w": "#c4c0b5", "r": "flat", "m": 1},
                {"poly": rect_ccw(cx - 26, cz + 20, 22, 8), "y0": 22, "y1": 29, "rh": 0, "w": "#c4c0b5", "r": "flat", "m": 1},
                {"poly": rect_ccw(cx + 26, cz - 20, 22, 8), "y0": 22, "y1": 29, "rh": 0, "w": "#c4c0b5", "r": "flat", "m": 1},
                {"poly": rect_ccw(cx + 26, cz + 20, 22, 8), "y0": 22, "y1": 29, "rh": 0, "w": "#c4c0b5", "r": "flat", "m": 1},
            ],
        ),
        mk_lm(
            "lm_karazin", "ХНУ ім. Каразіна", "ХНУ им. Каразина", "Karazin University", 392.3, -92.3, 86.0, 0.0, 95.0,
            body=1, wall="#dfd2b5",
            poly=lambda cx, cz: rect_ccw(cx, cz, 112, 78),
            holes=lambda cx, cz: [list(reversed(rect_ccw(cx, cz, 56, 36)))],
            parts=lambda cx, cz: [
                {"poly": rect_ccw(cx, cz - 26, 32, 26), "y0": 24, "y1": 48, "rh": 5, "w": "#e3d6ba", "r": "hip", "rc": "#5c6469"},
                {"poly": rect_ccw(cx, cz - 26, 16, 16), "y0": 48, "y1": 62, "rh": 8, "w": "#ece1c8", "r": "pyramidal", "rc": "#7f868a", "m": 1},
            ],
        ),
        mk_lm(
            "lm_mirror", "Дзеркальний струмінь", "Зеркальная струя", "Mirror Stream", 521.2, 91.8, 0.0, 48.0, 42.0,
            parts=lambda cx, cz: [
                {"poly": rect_ccw(cx, cz, 18, 18), "y0": 0, "y1": 13, "rh": 0, "w": "#f7f4ee", "r": "flat", "m": 1},
                {"poly": circle_ccw(cx, cz, 8.2, 14), "y0": 13, "y1": 17, "rh": 8.5, "w": "#f7f4ee", "r": "dome", "rc": "#e3be58", "m": 1},
            ],
        ),
        mk_lm(
            "lm_blagovest", "Благовіщенський собор", "Благовещенский собор", "Annunciation Cathedral", 324.4, 346.0, 0.0, -78.0, 74.0,
            sac=1,
            parts=lambda cx, cz: [
                {"poly": rect_ccw(cx, cz, 48, 58), "y0": 0, "y1": 28, "rh": 0, "w": "#c46b51", "r": "flat", "rc": "#53695f"},
                {"poly": circle_ccw(cx, cz, 12.0, 14), "y0": 28, "y1": 44, "rh": 14, "w": "#efe5d5", "r": "dome", "rc": "#e2b53e"},
                {"poly": circle_ccw(cx - 17, cz - 17, 5.2, 10), "y0": 28, "y1": 38, "rh": 8, "w": "#efe5d5", "r": "onion", "rc": "#e2b53e"},
                {"poly": circle_ccw(cx + 17, cz - 17, 5.2, 10), "y0": 28, "y1": 38, "rh": 8, "w": "#efe5d5", "r": "onion", "rc": "#e2b53e"},
                {"poly": circle_ccw(cx - 17, cz + 17, 5.2, 10), "y0": 28, "y1": 38, "rh": 8, "w": "#efe5d5", "r": "onion", "rc": "#e2b53e"},
                {"poly": circle_ccw(cx + 17, cz + 17, 5.2, 10), "y0": 28, "y1": 38, "rh": 8, "w": "#efe5d5", "r": "onion", "rc": "#e2b53e"},
                {"poly": rect_ccw(cx, cz - 38, 16, 16), "y0": 0, "y1": 56, "rh": 0, "w": "#c9745b", "r": "flat"},
                {"poly": circle_ccw(cx, cz - 38, 6.2, 12), "y0": 56, "y1": 70, "rh": 12, "w": "#f2ebe0", "r": "cone", "rc": "#e2b53e"},
            ],
        ),
        mk_lm(
            "lm_uspen", "Успенський собор", "Успенский собор", "Dormition Cathedral", 436.0, 376.0, -56.0, 0.0, 62.0,
            sac=1,
            parts=lambda cx, cz: [
                {"poly": rect_ccw(cx, cz, 38, 44), "y0": 0, "y1": 24, "rh": 0, "w": "#f0ebdf", "r": "flat", "rc": "#607068"},
                {"poly": circle_ccw(cx, cz, 9.0, 14), "y0": 24, "y1": 36, "rh": 10, "w": "#f5f1e6", "r": "dome", "rc": "#e2b53e"},
                {"poly": rect_ccw(cx, cz - 26, 18, 18), "y0": 0, "y1": 42, "rh": 0, "w": "#f3efe4", "r": "flat"},
                {"poly": circle_ccw(cx, cz - 26, 7.2, 12), "y0": 42, "y1": 64, "rh": 0, "w": "#f6f2e8", "r": "flat"},
                {"poly": circle_ccw(cx, cz - 26, 5.2, 12), "y0": 64, "y1": 80, "rh": 13, "w": "#f8f4ec", "r": "cone", "rc": "#e5b842"},
            ],
        ),
        mk_lm(
            "lm_pokrov", "Покровський собор", "Покровский собор", "Pokrovsky Cathedral", 415.5, 322.0, -44.0, 0.0, 52.0,
            sac=1,
            parts=lambda cx, cz: [
                {"poly": rect_ccw(cx, cz, 26, 46), "y0": 0, "y1": 22, "rh": 0, "w": "#f2efe6", "r": "flat", "rc": "#4f685a"},
                {"poly": circle_ccw(cx, cz - 14, 6.0, 12), "y0": 22, "y1": 34, "rh": 9, "w": "#f7f4ec", "r": "onion", "rc": "#e0b646"},
                {"poly": circle_ccw(cx, cz, 7.6, 12), "y0": 22, "y1": 40, "rh": 11, "w": "#f7f4ec", "r": "onion", "rc": "#e0b646"},
                {"poly": circle_ccw(cx, cz + 14, 6.0, 12), "y0": 22, "y1": 34, "rh": 9, "w": "#f7f4ec", "r": "onion", "rc": "#e0b646"},
            ],
        ),
        mk_lm(
            "lm_opera", "ХНАТОБ", "ХНАТОБ", "Opera Theatre", 473.9, 75.9, 0.0, 68.0, 74.0,
            parts=lambda cx, cz: [
                {"poly": rect_ccw(cx, cz, 90, 66), "y0": 0, "y1": 22, "rh": 0, "w": "#ece8de", "r": "flat"},
                {"poly": rect_ccw(cx, cz - 6, 58, 42), "y0": 22, "y1": 38, "rh": 4, "w": "#f3efe6", "r": "gabled", "rc": "#757c83"},
            ],
        ),
        mk_lm(
            "lm_nikolsky", "ТРЦ «Нікольський»", "ТРЦ «Никольский»", "Nikolsky Mall", 535.0, 316.2, -74.0, 0.0, 76.0,
            parts=lambda cx, cz: [
                {"poly": rect_ccw(cx, cz, 92, 58), "y0": 0, "y1": 28, "rh": 0, "w": "#aec0cf", "r": "flat"},
                {"poly": rect_ccw(cx, cz - 4, 62, 34), "y0": 28, "y1": 36, "rh": 0, "w": "#dce6ef", "r": "flat", "rc": "#596876", "m": 1},
            ],
        ),
        mk_lm(
            "lm_station", "Південний вокзал", "Южный вокзал", "Southern Station", 20.0, 346.6, 0.0, -68.0, 82.0,
            parts=lambda cx, cz: [
                {"poly": rect_ccw(cx, cz, 120, 48), "y0": 0, "y1": 24, "rh": 0, "w": "#e3d5b7", "r": "flat"},
                {"poly": circle_ccw(cx, cz, 15.0, 14), "y0": 24, "y1": 36, "rh": 12, "w": "#eee3ca", "r": "dome", "rc": "#6a757c", "m": 1},
                {"poly": rect_ccw(cx - 42, cz - 18, 16, 16), "y0": 0, "y1": 48, "rh": 10, "w": "#e9ddc2", "r": "pyramidal", "rc": "#667076"},
                {"poly": rect_ccw(cx + 42, cz - 18, 16, 16), "y0": 0, "y1": 48, "rh": 10, "w": "#e9ddc2", "r": "pyramidal", "rc": "#667076"},
            ],
        ),
    ]

    lm_clear = [(lm["x"], lm["z"], lm["clear"]) for lm in raw_lms]

    # Scale real OSM buildings
    buildings = []
    minx, minz, maxx, maxz = 1e9, 1e9, -1e9, -1e9
    for raw in data.get("buildings") or ():
        x, z = tx(raw["x"]), tz(raw["z"])
        if x < MIN_X:
            continue
        if any(math.hypot(x - lx, z - lz) < clr for lx, lz, clr in lm_clear):
            continue
        w = max(10.0, min(115.0, float(raw.get("w") or 12.0) * 2.2))
        d = max(10.0, min(115.0, float(raw.get("d") or 12.0) * 2.2))
        floors = max(1, min(24, int(raw.get("floors") or 3)))
        h = r1(max(5.0, floors * 3.2))
        in_center = 2900 <= x <= 4900 and -650 <= z <= 1900
        if floors >= 8:
            wc, rc = rng.choice(PANEL_WALLS), "#7a7e84"
        elif floors <= 2:
            wc, rc = rng.choice(LOW_WALLS), rng.choice(CENTER_ROOFS)
        elif in_center:
            wc, rc = rng.choice(CENTER_WALLS), rng.choice(CENTER_ROOFS)
        else:
            wc, rc = rng.choice(CENTER_WALLS + PANEL_WALLS), rng.choice(CENTER_ROOFS)
        # Compact tuple: [x, z, w, d, h, wallColor, roofColor, floors]
        buildings.append([r1(x), r1(z), r1(w), r1(d), h, wc, rc, floors])
        minx, maxx = min(minx, x - w), max(maxx, x + w)
        minz, maxz = min(minz, z - d), max(maxz, z + d)

    for lm in raw_lms:
        minx, maxx = min(minx, lm["x"] - 120), max(maxx, lm["x"] + 120)
        minz, maxz = min(minz, lm["z"] - 120), max(maxz, lm["z"] + 120)

    def clip_pts(pts):
        out = [[r1(tx(p[0])), r1(tz(p[1]))] for p in pts or () if tx(p[0]) >= MIN_X - 40]
        return out

    # Roads: [cls, width, flatPts]
    roads = []
    for r in data.get("roads") or ():
        pts = clip_pts(r.get("pts"))
        if len(pts) < 2:
            continue
        w = r1(max(6.0, min(28.0, float(r.get("w") or 6.5) * 2.0)))
        roads.append([r.get("cls") or "residential", w, [v for p in pts for v in p]])

    # Rivers: [width, flatPts]
    rivers = []
    for rv in data.get("rivers") or ():
        pts = clip_pts(rv.get("pts"))
        if len(pts) < 2:
            continue
        w = r1(max(18.0, min(52.0, float(rv.get("w") or 14.0) * 2.2)))
        rivers.append([w, [v for p in pts for v in p]])

    # Water polygons + Mirror Stream reflection pool
    water = []
    for wp in data.get("waterPolys") or ():
        pts = clip_pts(wp.get("poly"))
        if len(pts) >= 3:
            water.append([v for p in pts for v in p])
    mx, mz = r1(tx(521.2)), r1(tz(108.0))
    water.append([v for p in rect_ccw(mx, mz, 56.0, 32.0) for v in p])

    # Parks: [flatPts]
    parks = []
    park_polys = []
    for pk in data.get("parks") or ():
        pts = clip_pts(pk.get("poly"))
        if len(pts) >= 3:
            parks.append([v for p in pts for v in p])
            park_polys.append(pts)

    # 3 Grand Kharkiv granite plazas
    plazas = [
        [v for p in rect_ccw(r1(tx(468.0)), r1(tz(-90.0)), 340.0, 220.0) for v in p],
        [v for p in rect_ccw(r1(tx(464.0)), r1(tz(300.0)), 180.0, 120.0) for v in p],
        [v for p in rect_ccw(r1(tx(22.0)), r1(tz(314.0)), 220.0, 120.0) for v in p],
    ]

    # Railways: [flatPts]
    railways = []
    for rw in data.get("railways") or ():
        pts_raw = rw if isinstance(rw, list) else (rw.get("pts") or ())
        pts = clip_pts(pts_raw)
        if len(pts) >= 2:
            railways.append([v for p in pts for v in p])

    # Metro stations: [x, z, line, name]
    metro = []
    for m in data.get("metro") or ():
        x, z = tx(m["x"]), tz(m["z"])
        if x >= MIN_X:
            metro.append([r1(x), r1(z), metro_line(m["name"]), m["name"]])

    # Sample ~1,500 park trees
    trees = []
    for poly in park_polys:
        a = abs(area2(poly)) * 0.5
        if a < 1200:
            continue
        xs = [p[0] for p in poly]
        zs = [p[1] for p in poly]
        want = min(110, max(3, int(a / 1400.0)))
        placed = 0
        for _ in range(want * 4):
            if placed >= want or len(trees) >= 1450:
                break
            x = rng.uniform(min(xs), max(xs))
            z = rng.uniform(min(zs), max(zs))
            if not inside_poly(poly, x, z):
                continue
            if any(math.hypot(x - lx, z - lz) < min(45.0, clr * 0.65) for lx, lz, clr in lm_clear):
                continue
            trees.append([r1(x), r1(z), round(rng.uniform(1.0, 1.85), 2)])
            placed += 1

    # Add lush greenery in Shevchenko Garden & Strelka
    for ox, oz, rx, rz, n in [(450, 10, 150, 130, 85), (365, 455, 85, 95, 40)]:
        cx, cz = tx(ox), tz(oz)
        for _ in range(n):
            x = cx + rng.uniform(-rx, rx)
            z = cz + rng.uniform(-rz, rz)
            if any(math.hypot(x - lx, z - lz) < 35.0 for lx, lz, _ in lm_clear):
                continue
            trees.append([r1(x), r1(z), round(rng.uniform(1.1, 1.9), 2)])

    # Compact landmarks metadata (kept in server RAM, < 3 KB)
    spawn = {"x": r1(tx(468.0)), "y": WORLD_Y, "z": r1(tz(-82.0))}
    meta_lms = [
        {"id": "real_center", "name": {"uk": "Майдан Свободи 1:1", "ru": "Площадь Свободы 1:1", "en": "Freedom Square 1:1"}, "x": spawn["x"], "z": spawn["z"], "sx": spawn["x"], "sz": spawn["z"]},
        *[{"id": lm["id"], "name": lm["name"], "x": lm["x"], "z": lm["z"], "sx": lm["sx"], "sz": lm["sz"]} for lm in raw_lms],
        {"id": "lm_strelka", "name": {"uk": "Сквер Стрілка 1:1", "ru": "Сквер Стрелка 1:1", "en": "Strelka Park 1:1"}, "x": r1(tx(365.0)), "z": r1(tz(455.0)), "sx": r1(tx(365.0)), "sz": r1(tz(455.0))},
    ]

    bounds = [int(math.floor(max(MIN_X, minx) - 120)), int(math.floor(minz - 120)), int(math.ceil(maxx + 120)), int(math.ceil(maxz + 120))]
    landmarks3d = [{k: v for k, v in lm.items() if k not in ("clear", "sx", "sz")} for lm in raw_lms]

    payload = {
        "meta": {
            "id": "kharkiv_1to1",
            "title": {"uk": "Харків 1:1 (OSM)", "ru": "Харьков 1:1 (OSM)", "en": "Kharkiv 1:1 (OSM)"},
            "credit": "© OpenStreetMap contributors",
            "scale": SCALE,
            "y": WORLD_Y,
            "bounds": bounds,
            "spawn": spawn,
            "landmarks": meta_lms,
        },
        "buildings": buildings,
        "landmarks3d": landmarks3d,
        "roads": roads,
        "rivers": rivers,
        "water": water,
        "parks": parks,
        "plazas": plazas,
        "railways": railways,
        "metro": metro,
        "trees": trees,
    }

    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with open(OUT_FILE, "wb") as f:
        f.write(raw)
    print(f"Wrote {OUT_FILE}: {len(raw)//1024} KB")
    print(
        f"bounds={bounds} spawn={spawn} | buildings={len(buildings)} landmarks={len(landmarks3d)} "
        f"roads={len(roads)} rivers={len(rivers)} water={len(water)} parks={len(parks)} "
        f"railways={len(railways)} metro={len(metro)} trees={len(trees)}"
    )


if __name__ == "__main__":
    main()
