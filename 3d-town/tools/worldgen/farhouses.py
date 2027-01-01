"""shared/farhouses.json: the outer shapes of ordinary houses for the distant view (frontend/js/buildings/farhouses.js).

    python -X utf8 tools/worldgen/farhouses.py [--check]

Everything that is seen from 170 m and more: outline, outer walls with their openings, roof features, style. Made from shared/world (archetypes, chunks) and
shared/plans; run it again after any of them has changed. --check only says whether the file is up to date.
  shapes {arch: record} · plans {plan: {...record, porches: {porch: [feature]}}} · of {house: [arch, style?]} · plots {house: [x, z, rotY, y]} · empty [houses not built at first]
"""
import glob
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SHARED = os.path.join(ROOT, "shared")
OUT = os.path.join(SHARED, "farhouses.json")
FEATURES = {"wing", "tower", "dormer", "chimney", "porch", "veranda", "canopy", "belltower", "terrace"}
STYLE = ("family", "wall", "wallBase", "wallColor", "trimColor", "roof", "roofRidge", "roofPitch", "roofMat", "roofColor", "overhang", "doorColor", "shutters", "shutterColor", "windowStyle", "jetty", "awning")


def load(*p):
    with open(os.path.join(SHARED, *p), encoding="utf8") as f:
        return json.load(f)


def rnd(v):
    if isinstance(v, float):
        v = round(v, 2)
        return int(v) if v == int(v) else v
    if isinstance(v, list):
        return [rnd(x) for x in v]
    if isinstance(v, dict):
        return {k: rnd(x) for k, x in v.items()}
    return v


def feature(f):
    return {k: v for k, v in f.items() if k not in ("posts", "rails", "room", "id", "ref", "mat", "steps")}


def light(b):
    doors = {d["id"]: d for d in b["doors"]}
    levels = []
    for lv in b["levels"]:
        walls = []
        for w in lv["walls"]:
            if not w.get("ext"):
                continue
            q = {k: w[k] for k in ("ax", "az", "bx", "bz", "ext", "th", "nx", "nz", "side") if k in w}
            q["openings"] = [{**{k: o[k] for k in ("kind", "t", "w", "h", "sill") if o.get(k)}, **({"color": doors[o["door"]]["color"]} if doors.get(o.get("door"), {}).get("color") else {})}
                             for o in w.get("openings") or []]
            walls.append(q)
        levels.append({"level": lv["level"], "y": lv["y"], "h": lv["h"], "outline": lv["outline"], "rooms": [], "walls": walls})
    return rnd({"w": b["w"], "d": b["d"], "style": {k: b["style"][k] for k in STYLE if k in b["style"]}, "levels": levels,
                "doors": [{"id": "d", "kind": "entry", "x": d["x"]} for d in b["doors"] if d["kind"] == "entry"][:1], "features": [feature(f) for f in b.get("features") or [] if f["kind"] in FEATURES]})


def make():
    out = {"shapes": {}, "plans": {}, "of": {}, "plots": {}, "empty": []}
    for p in load("plans", "index.json")["plans"]:
        b = load("plans", p["id"] + ".json")
        out["plans"][p["id"]] = {**light(b), "porches": {k: rnd([feature(f) for f in v.get("features", [])]) for k, v in b["porches"].items()}}
    for f in sorted(glob.glob(os.path.join(SHARED, "world", "c_*.json"))):
        c = load("world", os.path.basename(f))
        for b in c.get("buildings") or []:
            if b.get("arch") in (None, "block"):
                continue
            a = b["arch"]
            if a not in out["shapes"]:
                out["shapes"][a] = light(load("world", "arch", a + ".json"))
            base = out["shapes"][a]["style"]
            own = {k: v for k, v in rnd(b.get("style") or {}).items() if k in STYLE and base.get(k) != v}
            out["of"][b["id"]] = [a, own] if own else [a]
            if b.get("initial", "built") != "built":
                out["empty"].append(b["id"])
        for q in c.get("lots") or []:
            if q.get("plot"):
                out["plots"][q["houseId"]] = [round(q["x"], 2), round(q["z"], 2), round(q["rotY"], 4), round(q.get("y") or 0, 2)]
    return json.dumps(out, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


if __name__ == "__main__":
    text = make()
    old = open(OUT, encoding="utf8").read() if os.path.exists(OUT) else ""
    if "--check" in sys.argv:
        print("ok" if text == old else "shared/farhouses.json is out of date: run tools/worldgen/farhouses.py")
        sys.exit(text != old)
    with open(OUT, "w", encoding="utf8", newline="\n") as f:
        f.write(text)
    d = json.loads(text)
    print(len(text), {k: len(v) for k, v in d.items()})
