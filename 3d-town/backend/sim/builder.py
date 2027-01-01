"""Building and furnishing an own home. Owner: BUILDER.

A home is what world.json (or the chosen plan of shared/plans) says plus an overlay: finishes of rooms, pieces moved or put away, pieces the
players bought. Rows live in the ledger store `build`; `_overlay` turns a row into finished records (furniture, colliders, lights, interacts,
building space), `_merge` lays them over the base and `_swap` puts the result into physics, navigation, doors and slots. Clients get the same
overlay and merge it in the same way (frontend/js/builder/overlay.js), so what one sees is what one bumps into.

C->S {type:'home_build', cmd, b, ...}
  get {ids}                                      overlays of the homes a client draws
  may                                            may I change this home? (shows the button)
  open                                           what I may do here: rooms, prices, my storage, things put away, helpers
  place {good | stored, level, x, z, rotY, tint, buy, op}  a bought piece from the own storage (buy: bought on the spot when there is none), or one of
                                                 the house that was put away
  move {id, level, x, z, rotY} | store {id} | sell {id} | finish {room, part:'wall'|'floor', m, c, op} | helper {pid, on}
  check {n, as place or move}                    the same test without doing it, answered with op 'check' {n, text}
  plans                                          which plans fit on this plot (for the application of mayor.py)
S->C {type:'home_build', op:'list', v:{b: version}} · {op:'home', b, v, design, x, z, rooms, gone, goneI, furniture, colliders, lights, interact}
     {op:'changed', b, v} · {op:'edit', b, ...} · {op:'done', b, id, text, wait} · {op:'may', b, yes} · {op:'refuse', b, text} · {op:'plans', b, fit}
A flat of a block (`b_012/17`) is a home like any other. Blocks are compact (world/arch.py): `_flat` works out the record of one flat with its walls, and
the overlay goes into `over` of the block, from where arch.py, physics, nav, slots and the client take it.
Rights: the owner of the house (or who lives in one without a deed) and up to `helpers` friends whom he lets do it. Free and foreign homes: nobody.
"""
from __future__ import annotations

import json
import logging
import math
import os
import re
import time
from typing import Any, Optional

from world import arch

from .ledger import TABLE, Result, Store, fail, is_int, norm, ok

log = logging.getLogger("3d-town")
SHARED = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "shared")
T = TABLE["goods"]
LISTS = ("levels", "doors", "stairs", "features", "furniture", "lights", "supports", "colliders", "interact")
OWN = ("w", "d", "comfort", "rooms_count", "floors_count", "style", *LISTS)      # what a plan brings; the rest (address, owner, place) belongs to the lot
SURFACES = {"coffee_table", "tv_stand", "kitchen_base", "kitchen_corner", "kitchen_island", "dining_table", "round_table", "shoe_rack", "console", "nightstand", "dresser", "desk", "reading_table",
            "workbench", "washing_machine", "chest", "toy_chest", "crate", "barrel"}
SEATS = {"chair", "stool", "bar_stool", "office_chair"}
TABLES = {"dining_table", "round_table", "desk", "kitchen_island", "reading_table", "piano", "sewing_table", "chess_table", "vanity"}
ANYWHERE = {"rug", "toys", "pet_bed", "pet_bowl"}
CELL, BODY, BODY_H, STEP = 0.1, 0.25, 1.5, 0.294
CHECK_GAP = 0.15
PLACE_GAP = 0.12                                                # s between two commands of a player
_NUM = (int, float)


def _load(*path: str) -> Any:
    with open(os.path.join(SHARED, *path), encoding="utf8") as f:
        return json.load(f)


def loc(x: float, z: float, rot: float, lx: float, lz: float) -> tuple[float, float]:
    c, s = math.cos(rot), math.sin(rot)
    return x + lx * c + lz * s, z - lx * s + lz * c


def coins(n: int) -> str:
    return f"{n} " + ("монет" if n % 100 in range(11, 15) or n % 10 in (0, 5, 6, 7, 8, 9) else "монету" if n % 10 == 1 else "монеты")


def turn(a: float) -> float:
    return round(math.atan2(math.sin(a), math.cos(a)), 3)


class Obb:
    """An upright box on the floor plan with a height range."""
    __slots__ = ("x", "z", "hw", "hd", "c", "s", "y0", "y1")

    def __init__(self, x: float, z: float, hw: float, hd: float, rot: float, y0: float, y1: float) -> None:
        self.x, self.z, self.hw, self.hd, self.c, self.s, self.y0, self.y1 = x, z, hw, hd, math.cos(rot), math.sin(rot), y0, y1

    def dist(self, x: float, z: float) -> float:
        dx, dz = x - self.x, z - self.z
        ax, az = abs(dx * self.c - dz * self.s) - self.hw, abs(dx * self.s + dz * self.c) - self.hd
        return math.hypot(max(ax, 0.0), max(az, 0.0)) if ax > 0 or az > 0 else max(ax, az)

    def ext(self) -> tuple[float, float]:
        c, s = abs(self.c), abs(self.s)
        return self.hw * c + self.hd * s, self.hw * s + self.hd * c

    def corners(self, pad: float = 0.0) -> list[tuple[float, float]]:
        w, d = max(0.01, self.hw - pad), max(0.01, self.hd - pad)
        return [(self.x + a * w * self.c + b * d * self.s, self.z - a * w * self.s + b * d * self.c) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]

    def points(self, pad: float = 0.0, step: float = 0.3) -> list[tuple[float, float]]:
        w, d = max(0.01, self.hw - pad), max(0.01, self.hd - pad)
        nx, nz = max(1, math.ceil(2 * w / step)), max(1, math.ceil(2 * d / step))
        return [(self.x + a * self.c + b * self.s, self.z - a * self.s + b * self.c)
                for a in (-w + 2 * w * i / nx for i in range(nx + 1)) for b in (-d + 2 * d * j / nz for j in range(nz + 1))]

    def hits(self, o: "Obb", slack: float = 0.0) -> bool:
        """Do the boxes overlap by more than `slack`, on the plan and in height?"""
        if self.y0 >= o.y1 - 0.01 or o.y0 >= self.y1 - 0.01:
            return False
        dx, dz = o.x - self.x, o.z - self.z
        for a, b in ((self, o), (o, self)):
            for ux, uz, h in ((a.c, -a.s, a.hw), (a.s, a.c, a.hd)):
                r = b.hw * abs(b.c * ux - b.s * uz) + b.hd * abs(b.s * ux + b.c * uz)
                if abs(dx * ux + dz * uz) >= h + r - slack:
                    return False
        return True


def _box(c: dict) -> Obb:
    if c.get("t") == "c":
        return Obb(c["x"], c["z"], c["r"] * 0.89, c["r"] * 0.89, 0.0, c["y0"], c["y1"])
    return Obb(c["x"], c["z"], c["hw"], c["hd"], c.get("rotY") or 0.0, c["y0"], c["y1"])


class Builder:
    MSG = "home_build"

    def __init__(self, mayor: Any) -> None:
        self.mayor, self.sim, self.bus, self.eco = mayor, mayor.sim, mayor.bus, mayor.sim.economy
        self.buildings: dict[str, dict] = mayor.buildings
        self.cat = _load("furnish.json")
        self.kinds, self.lim = self.cat["kinds"], self.cat["limits"]
        self.plans = _load("plans", "index.json")
        self.s = Store(self.eco, "build", ("homes",))
        self.raw: dict[str, str] = {}                           # the untouched records of world.json, kept when a home changes for the first time
        self._plan: dict[str, str] = {}
        self._have: dict[str, int] = {}                         # version of a home that stands in the world now
        self._over: dict[str, dict] = {}
        self._asked: dict[str, float] = {}
        self._last: dict[str, float] = {}
        self._t = 0.0
        ph = {b["id"]: b for b in (getattr(self.sim.physics, "world", None) or {}).get("buildings", ()) if b.get("arch") == "block"}
        self.blocks = {i: (b, ph.get(i)) for i, b in self.buildings.items() if hasattr(b, "flat")}
        self._many = False                                      # many homes at once: navigation works their inside out while the town already runs
        self._now: dict[str, dict] = {}                         # records of changed flats as they are
        for t in ("walls", "floors"):
            setattr(self, "_" + t, {r["id"]: r for r in self.cat[t]})
        city = self.eco.city
        sell, drop = city.sellers["goods"]
        city.sellers["goods"] = (lambda app: self._deal(app) if app["data"].get("act") == "room" else sell(app), drop)
        self.eco.modules = (*self.eco.modules, self)
        self.eco.goods.enable("furniture")
        self.bus.on("property_sold", self._on_sold)

    # ---------------------------------------------------------------- houses and flats
    def known(self, bid: Any) -> bool:
        return isinstance(bid, str) and (bid in self.buildings and self.buildings[bid]["kind"] == "house" or self.is_flat(bid))

    def is_flat(self, bid: Any) -> bool:
        return bool(self.blocks) and hasattr(self.sim.nav, "refit") and self.sim.homes.is_flat(bid) and bid.partition("/")[0] in self.blocks

    def cur(self, bid: str) -> dict:
        """The home as it is now."""
        if bid in self.buildings:
            return self.buildings[bid]
        if bid in self._now:
            return self._now[bid]
        return self._flat(bid)

    def _flat(self, bid: str) -> dict:
        """One flat of a block without any changes inside, in the form of a house with one storey."""
        head, no = bid.split("/")
        b, n, mine = self.blocks[head][0], int(no), bid + "/"
        e, f = b.place(n)
        src = arch.House({k: v for k, v in b.items() if k != "over"}, b.lib)
        lv = arch.block_level(src, f, b.lib["templates"])
        lv["rooms"] = [{**r, "level": f} for r in lv["rooms"] if r["id"].startswith(mine)]
        lv["walls"] = [w for w in lv["walls"] if w["room"].startswith(mine) or str(w.get("room2")).startswith(mine)]
        rec = {"id": bid, "kind": "flat", "x": b["x"], "z": b["z"], "rotY": b.get("rotY") or 0.0, "levels": [lv], "stairs": [], "supports": []}
        for k in ("furniture", "doors", "lights", "interact", "colliders"):
            rec[k] = [o for o in arch.block_list(src, k, b.lib["templates"], (f,), e) if o["id"].startswith(mine) or k == "colliders" and "#" not in o["id"]]
        return rec

    def here(self, bid: str, x: float, y: float, z: float) -> bool:
        at = self.sim.physics.locate(x, y, z)
        return at[0] == bid or len(at) > 2 and arch.flat_of(at[2]) == bid

    # ---------------------------------------------------------------- rows and rights
    def row(self, bid: str) -> dict:
        return self.s.get("homes", bid) or {}

    def _put(self, bid: str, **change: Any) -> None:
        r = {**self.row(bid), **change}
        r["v"] = int(self.row(bid).get("v", 0)) + 1
        self.s.put("homes", bid, r)

    def owner(self, bid: str) -> Optional[str]:
        homes = self.sim.homes
        deed = homes.deed_of(bid)
        return deed or next((w for w in homes.residents_of(bid) if w.startswith("p:")), None)

    def is_owner(self, who: Any, bid: str) -> bool:
        w, homes = norm(who), self.sim.homes
        deed = homes.deed_of(bid)
        return deed == w if deed else homes.lives_in(w, bid) and bid not in homes.npc_home.values()

    def refusal(self, who: Any, bid: Any) -> str:
        """Empty: this player may change this home now."""
        if not self.known(bid):
            return "Такого дома нет"
        if self.mayor.state_of(bid) != "built":
            return "Дом ещё не построен"
        if not self.is_owner(who, bid) and norm(who) not in self.row(bid).get("helpers", ()):
            return "Менять обстановку может только хозяин и те, кому он разрешил"
        b = self._body(who)
        if b is None or not self.here(bid, b.x, b.y, b.z):
            return "Для этого нужно быть дома"
        return ""

    def _body(self, who: Any) -> Any:
        return self.mayor._body(who)

    # ---------------------------------------------------------------- records
    def _raw(self, bid: str) -> str:
        if bid not in self.raw:
            self.raw[bid] = json.dumps(self.buildings[bid], ensure_ascii=False)
        return self.raw[bid]

    def base(self, bid: str) -> dict:
        """The house without any changes inside: the one of world.json or the chosen plan on this lot."""
        if bid not in self.buildings:
            return self._flat(bid)
        rec, d = json.loads(self._raw(bid)), self.row(bid).get("design")
        if not d:
            return rec
        pid = d["plan"]
        if pid not in self._plan:
            with open(os.path.join(SHARED, "plans", pid + ".json"), encoding="utf8") as f:
                self._plan[pid] = f.read()
        p = json.loads(self._plan[pid].replace('"@/', f'"{bid}/').replace('"@"', f'"{bid}"'))
        for k, v in p["porches"][d["porch"]].items():
            p[k] = p[k] + v
        if rec.get("y"):                                        # on a hill every height of the plan moves with the ground of the lot
            p = arch.copy_of({"id": bid, "arch": bid, "y": rec["y"]}, {k: p[k] for k in (*OWN, "features")})
        for k in OWN:
            rec[k] = p[k]
        rec["style"].update(d["style"])
        rec["x"], rec["z"] = round(rec["x"] + d["dx"], 3), round(rec["z"] + d["dz"], 3)
        return rec

    def _overlay(self, bid: str, row: Optional[dict] = None, base: Optional[dict] = None) -> dict:
        """Everything that differs from the base, as finished records."""
        row, base = self.row(bid) if row is None else row, base or self.base(bid)
        moved, placed, ap = row.get("moved") or {}, row.get("placed") or {}, row.get("ap") or {}
        out: dict[str, Any] = {"b": bid, "v": row.get("v", 0), "design": row.get("design"), "x": base["x"], "z": base["z"], "rooms": row.get("rooms") or {}, "gone": list(moved), "goneI": [],
                               "furniture": [], "colliders": [], "lights": [], "interact": []}
        old = {f["id"]: f for f in base["furniture"]}
        pieces = [{**old[i], **{k: v for k, v in m.items() if k != "off"}} for i, m in moved.items() if i in old and not m.get("off")]
        pieces += [{k: v for k, v in p.items() if k not in ("own", "good")} for p in placed.values()]
        out["furniture"] = pieces
        surf = {c["id"].split("#")[0]: c.get("surf") for c in base["colliders"] if "#" in c["id"]} if moved else {}
        fy = {lv["level"]: lv["y"] for lv in base["levels"]}     # a hill and the storeys of a block: never a fixed height
        for f in pieces:
            for i, (q, c) in enumerate(self.solids(f, fy.get(f["level"], 0.2))):
                out["colliders"].append({"id": f"{f['id']}#c{i}", **c, "tag": f["kind"], "surf": surf.get(f["id"]) or self.kinds[f["kind"]].get("surf", "wood"), "mass": 0})
            lk = self.kinds[f["kind"]].get("light")
            if lk:
                y = f["y"] + (-0.05 if f["kind"] == "ceiling_lamp" else 0.05 if lk == "ceiling" else f["h"] * 0.86)
                out["lights"].append({"id": f["id"] + "#l", "room": f["room"], "level": f["level"], "x": f["x"], "y": round(y, 3), "z": f["z"], "kind": lk, "ref": f["id"]})
        gone = set(moved)
        now = [f for f in base["furniture"] if f["id"] not in gone] + pieces
        fresh = {f["id"] for f in pieces}
        has = {i["id"] for i in base["interact"]}
        for f in now:
            a = self.kinds.get(f["kind"], {}).get("act")
            if not a:
                continue
            if f["id"] not in fresh and f["id"] not in ap:       # untouched, but its chair may have left
                if f["kind"] != "computer" or f["id"] not in has or not (gone or placed) or self._seat(f, now) or not self._seat(f, base["furniture"]):
                    continue
            if f["kind"] in SEATS and any(q["kind"] == "computer" and self._at(q, f) for q in now):
                if f["id"] in has and f["id"] not in gone:
                    out["goneI"].append(f["id"])
                continue
            if f["id"] in has and f["id"] not in gone:
                out["goneI"].append(f["id"])
            out["interact"].append(self._act(bid, f, now, ap.get(f["id"]), fy.get(f["level"], 0.2)))
        return out

    @staticmethod
    def _at(desk: dict, chair: dict) -> bool:
        x, z = loc(desk["x"], desk["z"], desk["rotY"], 0, 0.67)
        return desk["level"] == chair["level"] and math.hypot(chair["x"] - x, chair["z"] - z) < 0.42

    def _seat(self, desk: dict, all_: list[dict]) -> bool:
        return any(q["kind"] in SEATS and self._at(desk, q) for q in all_)

    def slots(self, f: dict, all_: list[dict]) -> list[list]:
        """Slots of a piece in its own space; empty: one stands in front of it."""
        s = self.kinds[f["kind"]].get("slots") or []
        if f["kind"] == "computer" and not self._seat(f, all_):
            return []
        if f["kind"] == "sofa_corner" and f.get("mirror"):
            return [[-q[0], q[1], q[2], -q[3], q[4]] for q in s]
        if f["kind"] == "sofa" and f["w"] < 1.9:
            return [[x, 0.06, 0.42, 0, "sit"] for x in (-0.3, 0.3)]
        return s

    def _act(self, bid: str, f: dict, all_: list[dict], ap: Optional[list], y: float) -> dict:
        a = self.kinds[f["kind"]]["act"]
        ss = self.slots(f, all_)
        ap = ap or [list(loc(f["x"], f["z"], f["rotY"], *p)) for p in self.kinds[f["kind"]]["ap"][:1]]
        x, z = ap[0]
        face = turn(math.atan2(f["x"] - x, f["z"] - z))
        r3 = lambda v: round(v, 3)
        out = {"id": f["id"], "kind": a["kind"], "label": a["label"], "b": bid, "level": f["level"], "room": f["room"], "x": r3(x), "y": y, "z": r3(z), "rotY": face, "ref": f["id"], "slots": [], "tags": a["tags"]}
        for i, (lx, lz, dy, rot, pose) in enumerate(ss):
            sx, sz = loc(f["x"], f["z"], f["rotY"], lx, lz)
            q = ap[min(i, len(ap) - 1)]
            out["slots"].append({"x": r3(sx), "y": r3(f["y"] + dy), "z": r3(sz), "rotY": turn(f["rotY"] + rot), "pose": pose, "ax": r3(q[0]), "az": r3(q[1])})
        if not ss:
            out["slots"].append({"x": r3(x), "y": y, "z": r3(z), "rotY": face, "pose": "stand"})
        return out

    def solids(self, f: dict, fy: float) -> list[tuple[Obb, dict]]:
        """Collision boxes of a piece, 2 cm smaller than the piece like those of the generator."""
        k = self.kinds.get(f["kind"], {})
        floor = f["y"] < fy + 0.05
        if k.get("on") in ("wall", "ceiling", "rug") or k.get("on") == "top" and not floor:
            return []
        y0, y1 = round(f["y"], 3), round(f["y"] + f["h"], 3)
        if f["kind"] == "round_table":
            c = {"t": "c", "x": f["x"], "z": f["z"], "r": 0.52, "y0": y0, "y1": y1}
            return [(_box(c), c)]
        parts = [[0, 0, f["w"], f["d"]]]
        if f["kind"] == "sofa_corner":
            parts = [[-p[0] if f.get("mirror") else p[0], *p[1:]] for p in k["parts"]]
        out = []
        for x, z, w, d in parts:
            wx, wz = loc(f["x"], f["z"], f["rotY"], x, z)
            c = {"t": "b", "x": round(wx, 3), "z": round(wz, 3), "hw": round(max(0.03, w / 2 - 0.02), 3), "hd": round(max(0.02, d / 2 - 0.02), 3), "rotY": round(f["rotY"], 3), "y0": y0, "y1": y1}
            out.append((_box(c), c))
        return out

    @staticmethod
    def _merge(rec: dict, o: dict) -> dict:
        """The base with an overlay on it. The client does exactly the same."""
        gone, gi = set(o["gone"]), set(o["gone"]) | set(o["goneI"])
        for lv in rec["levels"]:
            for r in lv["rooms"]:
                f = o["rooms"].get(r["id"].split("/")[-1])
                if f:
                    r.update(f)
        if gone or o["furniture"]:
            rec["furniture"] = [f for f in rec["furniture"] if f["id"] not in gone] + o["furniture"]
            rec["colliders"] = [c for c in rec["colliders"] if c["id"].split("#")[0] not in gone] + o["colliders"]
            rec["lights"] = [q for q in rec["lights"] if q.get("ref") not in gone] + o["lights"]
        if gi or o["interact"]:
            rec["interact"] = [i for i in rec["interact"] if i["id"] not in gi and i.get("ref") not in gi] + o["interact"]
        return rec

    # ---------------------------------------------------------------- the world
    def tick(self, dh: float) -> None:
        for bid, r in list(self.s.t["homes"].items()):
            if self._have.get(bid) != r["v"] and self.known(bid):
                self._apply(bid)
        now = self.eco.now()
        if now - self._t >= 20:
            self._t = now
            self._strays()

    def restore(self) -> None:
        """After a start, before anybody is put to bed: the houses of the players stand as they were left."""
        self._old_plots()
        self._many = True
        for bid in list(self.s.t["homes"]):
            if self.known(bid):
                try:
                    self._apply(bid)
                except Exception:
                    log.exception("home %s cannot be restored", bid)
                    self._have[bid] = self.row(bid).get("v", 0)
        self._many = False

    def _old_plots(self) -> None:
        """Saves from before plots were houses still to be built: a plot bought then is called plot_NNN, now it has the name of its house."""
        est = getattr(self.sim, "estate", None)
        now = {b["plot"]: b["id"] for b in self.sim.world["buildings"] if b.get("plot")}
        if est is None or not now:
            return
        for table in ("props", "held"):
            for r in est.s.rows(table):
                new = now.get(r["id"])
                if new:
                    if not est.s.get(table, new):
                        est.s.put(table, new, {**r, "id": new})
                    est.s.drop(table, r["id"])
        for a in self.sim.economy.city.s.rows("apps"):
            new = now.get((a.get("data") or {}).get("unit"))
            if new and a["status"] == "wait":
                self.sim.economy.city.s.edit("apps", a["id"], data={**a["data"], "unit": new, "building": new})

    def _apply(self, bid: str) -> None:
        base = self.base(bid)
        o = self._over[bid] = self._overlay(bid, base=base)
        stars = getattr(self.sim.homes, "_cosiness", None)
        before = stars([f["kind"] for f in base["furniture"]], 80.0) if stars else 0.0
        rec = self._merge(base, o)
        if stars:
            from .homes import COMFORT_STAR
            rec["comfort"] = max(1, min(5, int(rec.get("comfort") or 3) + round((stars([f["kind"] for f in rec["furniture"]], 80.0) - before) / COMFORT_STAR)))
        self._have[bid] = o["v"]
        (self._swap if bid in self.buildings else self._swap_flat)(bid, rec)
        self.bus.push("all", {"type": "home_build", "op": "changed", "b": bid, "v": o["v"]})

    def _swap(self, bid: str, rec: dict) -> None:
        """Puts another record of a building into everything that knows its contents."""
        sim, b, m = self.sim, self.buildings[bid], self.mayor
        moved = (b["x"], b["z"], len(b["doors"]), b["w"], b["d"]) != (rec["x"], rec["z"], len(rec["doors"]), rec["w"], rec["d"]) or [d["id"] for d in b["doors"]] != [d["id"] for d in rec["doors"]]
        known = bid in self.sim.nav.ph.b_index                  # a plot nobody has built on has no walls anywhere yet (world/lots.py)
        solid = moved or not known or b["colliders"] != rec["colliders"]
        self._raw(bid)
        b.clear()
        b.update(rec)
        here = m.is_present(bid)
        if solid:
            if moved:
                m._spots.pop(bid, None)
                sim.physics._parts.pop("site:" + bid, None)
                sim.physics.absent.discard("site:" + bid)
                m._walls.pop(bid, None)
            nav = sim.nav
            if known:
                nav.drop_area(bid)
            if here:                                            # a house that is only planned or under construction comes with enter()
                nav.add_area({"id": bid, "buildings": [{**b, "initial": "built"}]}, now=moved and not self._many)
        from .objects import to_world
        if moved:
            for i in [i for i, d in sim.doors.doors.items() if d["building"] == bid]:
                del sim.doors.doors[i]
                sim.doors._st.pop(i, None)
            for d in b["doors"]:
                x, z, rot = to_world(b, d["x"], d["z"], d.get("rotY", 0.0))
                sim.doors.doors[d["id"]] = {**d, "building": bid, "x": x, "z": z, "rotY": rot}
            for r in [r for r, q in sim.objects.rooms.items() if q == bid]:
                del sim.objects.rooms[r]
            for lv in b["levels"]:
                for r in lv["rooms"]:
                    sim.objects.rooms[r["id"]] = bid
        elif solid:
            for d in b["doors"]:
                s = sim.doors._st.get(d["id"])
                if s and s["open01"]:
                    sim.physics.set_door(d["id"], s["open01"])
        self._slots(bid, here)
        self._places(bid)
        u = (getattr(sim, "estate", None) and sim.estate.units.get(bid)) or None
        if u and moved:
            u["m2"], u["rooms"], u["floors"] = round(b["w"] * b["d"] * int(b["floors_count"])), int(b["rooms_count"]), int(b["floors_count"])
        self._fires(bid, rec)
        self.bus.emit("home_changed", id=bid, plan=moved)

    def enter(self, bid: str) -> None:
        """The house stands from now on (mayor.py): its walls and floors, unless they are known already."""
        if bid not in self.sim.nav.ph.b_index:
            self.sim.nav.add_area({"id": bid, "buildings": [{**self.buildings[bid], "initial": "built"}]}, now=not self._many)

    def _fires(self, bid: str, rec: dict) -> None:
        """Warm places of one home (vitals.py keeps a list for the whole town)."""
        v = getattr(self.sim, "vitals", None)
        if v is None or not hasattr(v, "_fires"):
            return
        v._fires = [q for q in v._fires if not str(q[3][0]).startswith(bid + "/")]
        for f in rec["furniture"]:
            if f["kind"] == "fireplace":
                x, z = loc(rec["x"], rec["z"], rec["rotY"], f["x"], f["z"])
                v._fires.append((x, z, f.get("y", 0.0), (f["id"], *(i["id"] for i in rec["interact"] if i.get("ref") == f["id"]))))

    def _swap_flat(self, bid: str, rec: dict) -> None:
        head, no = bid.split("/")
        town, solid = self.blocks[head]
        over = town.setdefault("over", {})
        before, o = over.get(no) or {}, self._over[bid]
        over[no] = o
        if solid is not None:
            solid["over"] = over                                # one object for both worlds
        self._now[bid] = rec
        if any((before.get(k) or []) != o[k] for k in ("gone", "colliders")):
            self.sim.nav.refit(head, int(no))
        sl = self.sim.slots
        for it in sl.items.inside(bid):
            del sl.items[it["id"]]
        for it in rec["interact"]:
            sl._add(it, town)
        for who, (iid, n) in list(sl._by.items()):
            if iid.startswith(bid + "/") and (iid not in sl.items or n >= len(sl.items[iid]["slots"])):
                sl._held.pop(sl._by.pop(who), None)
        self._fires(bid, rec)
        self.bus.emit("home_changed", id=bid, plan=False)

    def _slots(self, bid: str, here: bool) -> None:
        sl, b = self.sim.slots, self.buildings[bid]
        for i in [i for i, it in sl.items.items() if it.get("b") == bid]:
            del sl.items[i]
        for it in b["interact"]:
            sl._add(it, b)
        for who, (iid, n) in list(sl._by.items()):
            if iid.split("/")[0] == bid and (iid not in sl.items or n >= len(sl.items[iid]["slots"])):
                key = sl._by.pop(who)
                sl._held.pop(key, None)
        if not here:                                            # the mayor's office keeps the things of a house that does not stand
            self.mayor._stash[bid] = [i for i in sl.items.values() if i.get("b") == bid]
            for it in self.mayor._stash[bid]:
                sl.items.pop(it["id"], None)

    def _places(self, bid: str) -> None:
        sim, b = self.sim, self.buildings[bid]
        p = sim.places
        kinds = {f["id"]: f["kind"] for f in b["furniture"]}
        items = [i for i in sim.slots.items.values() if i.get("b") == bid] or self.mayor._stash.get(bid, [])
        for it in p.by_b.get(bid, ()):
            p.fk.pop(it["id"], None)
        p.by_b[bid] = list(items)
        for it in items:
            p.fk[it["id"]] = kinds.get(it.get("ref") or "", it["kind"])
        for lv in b["levels"]:
            for r in lv["rooms"]:
                p.room_type[r["id"]] = r["type"]
        e = next((d for d in b["doors"] if d["kind"] == "entry"), None)
        if e:
            rot = e.get("rotY", 0.0) + b["rotY"]
            x, z = loc(b["x"], b["z"], b["rotY"], e["x"], e["z"])
            s = 1.0 if (x - b["x"]) * math.sin(rot) + (z - b["z"]) * math.cos(rot) >= 0 else -1.0
            p.entry[bid] = {"id": e["id"], "x": x, "y": e["y"], "z": z, "nx": math.sin(rot) * s, "nz": math.cos(rot) * s}
        p._poi_cache.clear()

    # ---------------------------------------------------------------- may it stand there?
    def _rec(self, bid: str, row: dict) -> tuple[dict, dict]:
        base = self.base(bid)
        o = self._overlay(bid, row, base)
        return self._merge(base, o), o

    @staticmethod
    def _in_rooms(rects: list, x: float, z: float) -> bool:
        return any(q[0] - 1e-3 <= x <= q[2] + 1e-3 and q[1] - 1e-3 <= z <= q[3] + 1e-3 for q in rects)

    def _as_built(self, bid: str, f: dict) -> bool:
        """A thing of the house on the very place where the builders had put it: there it may stand close to a door."""
        if not f["id"].startswith(bid + "/") or "/own_" in f["id"]:
            return False
        q = next((q for q in self.base(bid)["furniture"] if q["id"] == f["id"]), None)
        return q is not None and q["level"] == f["level"] and math.hypot(q["x"] - f["x"], q["z"] - f["z"]) < 0.02 and abs(math.remainder(q["rotY"] - f["rotY"], math.tau)) < 0.01

    def fit(self, bid: str, rec: dict, f: dict) -> str:
        """Empty: the piece `f` (already part of `rec`) stands well. Sets its room; things that hang look for their wall, small ones for their table."""
        k, lv = self.kinds[f["kind"]], next((q for q in rec["levels"] if q["level"] == f["level"]), None)
        if lv is None:
            return "Здесь ничего не поставить"
        room = next((r for r in lv["rooms"] if self._in_rooms(r["rects"], f["x"], f["z"])), None)
        if room is None:
            return "Поставьте вещь внутри комнаты"
        f["room"] = room["id"]
        fy, on = lv["y"], k["on"]
        others = [q for q in rec["furniture"] if q["id"] != f["id"] and q["level"] == f["level"]]
        body = Obb(f["x"], f["z"], f["w"] / 2, f["d"] / 2, f["rotY"], 0, 9)
        parts = [body]
        if on == "wall":
            y = self._hang(rec, lv, f)
            if isinstance(y, str):
                return y
        elif on == "ceiling":
            f["y"] = round(fy + k["y"], 3)
        elif on == "top":
            t = next((q for q in others if q["kind"] in SURFACES and Obb(q["x"], q["z"], q["w"] / 2, q["d"] / 2, q["rotY"], 0, 9).dist(f["x"], f["z"]) < 0), None)
            if t:
                box = Obb(t["x"], t["z"], t["w"] / 2 + 0.02, t["d"] / 2 + 0.02, t["rotY"], 0, 9)
                if any(box.dist(x, z) > 0 for x, z in body.corners(0.02)):
                    return "Вещь не помещается на столешнице"
                f["y"] = round(t["y"] + t["h"], 3)
            else:
                f["y"] = fy
        else:
            f["y"] = fy
        if f["kind"] == "sofa_corner":
            parts = [Obb(*loc(f["x"], f["z"], f["rotY"], -p[0] if f.get("mirror") else p[0], p[1]), p[2] / 2, p[3] / 2, f["rotY"], 0, 9) for p in k["parts"]]
        for q in parts:
            q.y0, q.y1 = f["y"], f["y"] + f["h"]
            if any(not self._in_rooms(room["rects"], x, z) for x, z in q.points(0.03 if on != "wall" else 0.12 if q.hd > 0.13 else q.hd)):
                return "Вещь не помещается в комнате"
        if on == "rug" and f["kind"] in ("rug", "pet_bowl", "pet_bed", "toys"):
            hard = [c for c in rec["colliders"] if "#" not in c["id"] and c["tag"] not in ("floor",)]
            return "Мешает стена или лестница" if any(p.hits(_box(c), 0.03) for c in hard if c["y0"] < fy + 1 and c["y1"] > fy + 0.05 for p in parts) else self._hole(lv, parts)
        # walls, stairs, rails
        if on != "wall":
            for c in rec["colliders"]:
                if "#" not in c["id"] and any(p.hits(_box(c), 0.02) for p in parts):
                    return "Мешает лестница" if c["tag"] in ("stair", "rail", "post") else "Мешает стена"
            why = self._hole(lv, parts)
            if why:
                return why
        # other things
        for q in others:
            kq = self.kinds.get(q["kind"], {})
            if kq.get("on") == "rug" or q["kind"] in ("pet_bowl", "toys"):
                continue
            qs = [s for s, _ in self.solids(q, fy)] or [Obb(q["x"], q["z"], q["w"] / 2, q["d"] / 2, q["rotY"], q["y"], q["y"] + q["h"])]
            slack = 0.03
            if f["kind"] in SEATS and q["kind"] in TABLES or q["kind"] in SEATS and f["kind"] in TABLES:
                slack = 0.2
            elif (f["kind"] == "curtains") != (q["kind"] == "curtains"):
                continue                                        # cloth gives way
            if any(p.hits(s, slack) for p in parts for s in qs):
                return f"Мешает: {self.name(q['kind']).lower()}"
        tall = f["y"] + f["h"]
        for w in lv["walls"]:
            ln = math.hypot(w["bx"] - w["ax"], w["bz"] - w["az"]) or 1
            ux, uz = (w["bx"] - w["ax"]) / ln, (w["bz"] - w["az"]) / ln
            for o in w["openings"]:
                if o["kind"] != "window" or on in ("wall", "ceiling", "top") or tall <= lv["y"] + o["sill"] + 0.17:
                    continue
                win = Obb(w["ax"] + ux * o["t"], w["az"] + uz * o["t"], o["w"] / 2, 0.3, math.atan2(-uz, ux), 0, 9)
                if any(p.hits(win, 0.03) for p in parts):
                    return "Вещь закроет окно"
        if on in ("wall", "ceiling") or f["y"] > fy + 0.05:
            return ""
        for d in rec["doors"]:
            if d["level"] == f["level"] and any(p.dist(x, z) < 0.02 for p in parts for x, z in self._sweep(d)) and not self._as_built(bid, f):
                return "Вещь мешает двери"
        if any(o.dist(b.x_, b.z_) < BODY for o in parts for b in self._bodies(bid, f["level"])):
            return "Здесь кто-то стоит"
        return ""

    @staticmethod
    def _hole(lv: dict, parts: list) -> str:
        for h in lv.get("holes") or ():
            q = Obb((h[0] + h[2]) / 2, (h[1] + h[3]) / 2, (h[2] - h[0]) / 2, (h[3] - h[1]) / 2, 0, 0, 9)
            if any(p.hits(q, 0.03) for p in parts):
                return "Здесь лестница"
        return ""

    @staticmethod
    def _sweep(d: dict) -> list[tuple[float, float]]:
        """Points a door leaf and a person in the doorway pass."""
        out, dbl = [], d.get("style") == "double"
        for h, lw in (((-1, d["w"] / 2), (1, d["w"] / 2)) if dbl else ((d.get("hinge") or -1, d["w"]),)):
            for a in range(4, 101, 8):
                a = math.radians(a)
                for t in (0.35, 0.7, 1.0):
                    out.append(loc(d["x"], d["z"], d["rotY"], h * d["w"] / 2 - h * math.cos(a) * lw * t, (d.get("swing") or 1) * math.sin(a) * lw * t))
        for lz in (-0.55, -0.3, 0.3, 0.55):
            out += [loc(d["x"], d["z"], d["rotY"], lx, lz) for lx in (-0.27, 0.0, 0.27)]
        return out

    def _bodies(self, bid: str, level: int) -> list:
        out, head = [], bid.partition("/")[0]
        for who, o in self.mayor._everybody():
            at = self.sim.physics.locate(o.x, o.y, o.z)
            if at[0] == head and at[1] == level and (not who.startswith("p:") or getattr(o, "online", True)):
                x, z = self.mayor._local(head, o.x, o.z)
                out.append(type("At", (), {"x_": x, "z_": z}))
        return out

    def _hang(self, rec: dict, lv: dict, f: dict) -> Any:
        """Puts a hanging thing flat on the nearest wall. -> None or the reason why not."""
        best, k = None, self.kinds[f["kind"]]
        for w in lv["walls"]:
            ln = math.hypot(w["bx"] - w["ax"], w["bz"] - w["az"])
            if ln < 0.2:
                continue
            ux, uz = (w["bx"] - w["ax"]) / ln, (w["bz"] - w["az"]) / ln
            t = (f["x"] - w["ax"]) * ux + (f["z"] - w["az"]) * uz
            off = (f["x"] - w["ax"]) * -uz + (f["z"] - w["az"]) * ux
            t = max(min(t, ln), 0)
            if best is None or abs(off) + abs(math.hypot(f["x"] - w["ax"] - ux * t, f["z"] - w["az"] - uz * t) - abs(off)) < best[0]:
                best = (abs(off) + abs(math.hypot(f["x"] - w["ax"] - ux * t, f["z"] - w["az"] - uz * t) - abs(off)), w, ln, ux, uz, t, off)
        if best is None or best[0] > 0.9:
            return "Подойдите ближе к стене"
        _, w, ln, ux, uz, t, off = best
        sg = 1 if off >= 0 else -1
        half = f["w"] / 2
        if ln < 2 * half:
            return "Стена слишком короткая"
        t = max(half, min(ln - half, t))                         # corners are checked against the room
        d = w["th"] / 2 + f["d"] / 2 + 0.005
        if f["kind"] == "curtains":
            o = next((o for o in sorted(w["openings"], key=lambda o: abs(o["t"] - t)) if o["kind"] == "window" and abs(o["t"] - t) < 0.9), None)
            if o is None or not w.get("ext"):
                return "Шторы вешают на окно"
            t, f["w"] = o["t"], round(o["w"] + 0.35, 3)
        elif any(abs(o["t"] - t) < o["w"] / 2 + half - 0.02 and f_y(lv, f, k) < lv["y"] + o.get("sill", 0) + o["h"] and f_y(lv, f, k) + f["h"] > lv["y"] + o.get("sill", 0) for o in w["openings"]):
            return "Здесь окно или дверь"
        f["y"] = round(f_y(lv, f, k), 3)
        f["x"], f["z"] = round(w["ax"] + ux * t - uz * sg * d, 3), round(w["az"] + uz * t + ux * sg * d, 3)
        f["rotY"] = turn(math.atan2(-uz * sg, ux * sg))
        return None

    def walk(self, rec: dict, level: int) -> tuple[list, Any]:
        """Flood of a storey from the entrance (or the head of the stairs): (cells reached, function near(x, z, r) -> cell centre | None)."""
        lv = next(q for q in rec["levels"] if q["level"] == level)
        rects = [q for r in lv["rooms"] for q in r["rects"]]
        x0, z0 = min(q[0] for q in rects), min(q[1] for q in rects)
        nx, nz = int((max(q[2] for q in rects) - x0) / CELL) + 1, int((max(q[3] for q in rects) - z0) / CELL) + 1
        free = bytearray((nx + 2) * (nz + 2))
        W = nz + 2
        for q in rects:
            a0, a1 = max(0, math.ceil((q[0] - x0) / CELL - 0.5)), min(nx - 1, int((q[2] - x0) / CELL - 0.5))
            b0, b1 = max(0, math.ceil((q[1] - z0) / CELL - 0.5)), min(nz - 1, int((q[3] - z0) / CELL - 0.5))
            for i in range(a0, a1 + 1):
                p = (i + 1) * W + 1
                free[p + b0:p + b1 + 1] = b"\1" * (b1 - b0 + 1)
        holes = [Obb((h[0] + h[2]) / 2, (h[1] + h[3]) / 2, (h[2] - h[0]) / 2, (h[3] - h[1]) / 2, 0, 0, 0) for h in lv.get("holes") or ()]
        y, r = lv["y"], BODY - 0.005
        for o, rr in [(_box(c), r) for c in rec["colliders"] if c["y0"] < y + BODY_H and c["y1"] > y + STEP] + [(h, 0.0) for h in holes]:
            ex, ez = o.ext()
            for i in range(max(0, int((o.x - ex - rr - x0) / CELL)), min(nx - 1, int((o.x + ex + rr - x0) / CELL)) + 1):
                cx = x0 + (i + 0.5) * CELL
                for j in range(max(0, int((o.z - ez - rr - z0) / CELL)), min(nz - 1, int((o.z + ez + rr - z0) / CELL)) + 1):
                    p = (i + 1) * W + j + 1
                    if free[p] and o.dist(cx, z0 + (j + 0.5) * CELL) < rr:
                        free[p] = 0
        if level == 0 or rec["kind"] == "flat":
            d = next(d for d in rec["doors"] if d["kind"] == "entry" or d["id"].endswith("/door_flat"))
            sx, sz = d["x"], d["z"]
        else:
            q = rec["stairs"][0]["parts"][-1]
            sx, sz = loc(q["x"], q["z"], q.get("rotY", 0.0), 0, q["hd"] + 0.3)
        seen = bytearray(len(free))

        def near(x: float, z: float, rad: float = 0.16, mask: Any = seen) -> Optional[tuple[float, float]]:
            best = None
            for i in range(max(0, int((x - rad - x0) / CELL - 1)), min(nx - 1, int((x + rad - x0) / CELL + 1)) + 1):
                for j in range(max(0, int((z - rad - z0) / CELL - 1)), min(nz - 1, int((z + rad - z0) / CELL + 1)) + 1):
                    if mask[(i + 1) * W + j + 1]:
                        cx, cz = x0 + (i + 0.5) * CELL, z0 + (j + 0.5) * CELL
                        q = math.hypot(cx - x, cz - z)
                        if q <= rad and (best is None or q < best[0]):
                            best = (q, cx, cz)
            return best and (best[1], best[2])
        s = near(sx, sz, 0.45, free)
        if s:
            p = (int((s[0] - x0) / CELL) + 1) * W + int((s[1] - z0) / CELL) + 1
            free[p], todo = 0, [p]
            seen[p] = 1
            while todo:
                p = todo.pop()
                for q in (p - 1, p + 1, p - W, p + W):
                    if free[q]:
                        free[q] = 0
                        seen[q] = 1
                        todo.append(q)
        return near, seen

    def reach(self, rec: dict, o: dict, level: int, ap: dict) -> str:
        """Every door, the stairs, every room and every useful thing of the storey must stay within reach. Fills in approach points."""
        near, _ = self.walk(rec, level)
        for d in rec["doors"]:
            if d["level"] == level and not near(d["x"], d["z"], 0.3):
                return "Так не пройти к двери"
        if level == 0 and rec["stairs"]:
            q = rec["stairs"][0]["parts"][0]
            if not near(*loc(q["x"], q["z"], q.get("rotY", 0.0), 0, -q["hd"] - 0.3), 0.3):
                return "Так не пройти к лестнице"
        lv = next(q for q in rec["levels"] if q["level"] == level)
        for r in lv["rooms"]:
            if not any(near((q[0] + q[2]) / 2, (q[1] + q[3]) / 2, max(q[2] - q[0], q[3] - q[1]) / 2) for q in r["rects"]):
                return f"Так не войти: {r['name'].lower()}"
        sweeps = [p for d in rec["doors"] if d["level"] == level for p in self._sweep(d)[:-12]]
        fs = {f["id"]: f for f in rec["furniture"]}
        mine = {i["id"] for i in o["interact"]}
        for it in rec["interact"]:
            if it["level"] != level:
                continue
            f = fs.get(it.get("ref") or it["id"])
            pts = [(it["x"], it["z"])] + [(s["ax"], s["az"]) for s in it["slots"] if "ax" in s]
            if it["id"] not in mine and all(near(x, z, 0.16) for x, z in pts):
                continue
            if f is None or f["kind"] not in self.kinds:
                return "Так не подойти к вещам в доме"
            got = self._approach(f, rec["furniture"], near, sweeps)
            if not got:
                return f"Не подойти: {self.name(f['kind']).lower()}"
            ap[f["id"]] = got
        return ""

    def _approach(self, f: dict, all_: list[dict], near: Any, sweeps: list) -> Optional[list]:
        cand = [tuple(p) for p in self.kinds[f["kind"]]["ap"]]
        if self.kinds[f["kind"]]["on"] == "top":
            cand = [(x, z + e) for e in (0.15, 0.3, 0.45, 0.6, 0.8) for x, z in cand[:5]]
        if f["kind"] == "sofa_corner" and f.get("mirror"):
            cand = [(-x, z) for x, z in cand]
        spots = []
        for clear in (0.3, 0.0):                                 # rather not in the way of a door
            for lx, lz in cand:
                x, z = loc(f["x"], f["z"], f["rotY"], lx, lz)
                q = near(x, z, 0.12)
                if q and all(math.hypot(q[0] - a, q[1] - b) >= clear for a, b in sweeps):
                    spots.append((round(q[0], 3), round(q[1], 3)))
            if spots:
                break
        if not spots:
            return None
        out = []
        for lx, lz, *_ in self.slots(f, all_) or [[0, f["d"] / 2]]:
            sx, sz = loc(f["x"], f["z"], f["rotY"], lx, lz)
            q = min(spots, key=lambda p: math.hypot(p[0] - sx, p[1] - sz))
            if math.hypot(q[0] - sx, q[1] - sz) > 1.9:
                return None
            out.append(list(q))
        return out

    def name(self, kind: str) -> str:
        return (self.kinds.get(kind) or {}).get("name") or "Вещь"

    # ---------------------------------------------------------------- commands
    def _try(self, bid: str, row: dict, ids: list[str], levels: set[int]) -> tuple[Optional[dict], str]:
        """The row with its approach points worked out, or the reason why it cannot be so. ids: pieces that must fit."""
        rec, o = self._rec(bid, row)
        fs = {f["id"]: f for f in rec["furniture"]}
        for i in ids:
            f = fs[i]
            why = self.fit(bid, rec, f)
            if why:
                return None, why
            keep = {k: f[k] for k in ("x", "y", "z", "rotY", "room", "level", "w")}
            if i in row.get("placed", {}):
                row = {**row, "placed": {**row["placed"], i: {**row["placed"][i], **keep}}}
            else:
                row = {**row, "moved": {**row["moved"], i: keep}}
        known = set(fs)
        ap = {k: v for k, v in (row.get("ap") or {}).items() if k in known and k not in ids}
        row = {**row, "ap": ap}
        rec, o = self._rec(bid, row)
        for level in levels:
            why = self.reach(rec, o, level, ap)
            if why:
                return None, why
        return {**row, "ap": ap}, ""

    def _on_top(self, rec: dict, f: dict) -> list[dict]:
        if f["kind"] not in SURFACES:
            return []
        box = Obb(f["x"], f["z"], f["w"] / 2, f["d"] / 2, f["rotY"], 0, 9)
        return [q for q in rec["furniture"] if self.kinds.get(q["kind"], {}).get("on") == "top" and q["level"] == f["level"] and abs(q["y"] - f["y"] - f["h"]) < 0.08 and box.dist(q["x"], q["z"]) < 0]

    @staticmethod
    def _spot(d: dict) -> Optional[dict]:
        x, z, r, lv = d.get("x"), d.get("z"), d.get("rotY", 0), d.get("level")
        if any(isinstance(v, bool) or not isinstance(v, _NUM) or not math.isfinite(v) or abs(v) > 200 for v in (x, z, r)) or not is_int(lv, 0, 40):
            return None
        return {"x": round(x, 3), "z": round(z, 3), "rotY": turn(r), "level": lv}

    def _used(self, ids: list[str]) -> bool:
        return any(i in ids for i, _ in self.sim.slots._by.values())

    def place(self, who: Any, bid: str, d: dict, dry: bool = False) -> Result:
        w, at, row = norm(who), self._spot(d), self.row(bid)
        if at is None:
            return fail("Неверное место")
        placed, moved = dict(row.get("placed") or {}), dict(row.get("moved") or {})
        if len(self.cur(bid)["furniture"]) >= self.lim["total"]:
            return fail(f"В доме уже {self.lim['total']} вещей, больше не поместится")
        old, good = d.get("stored"), d.get("good")
        if isinstance(old, str):                                 # a thing of the house comes back from its closet
            if not (moved.get(old) or {}).get("off"):
                return fail("Этой вещи нет в кладовой")
            row = {**row, "moved": {**moved, old: at}, "placed": placed}
            pid = old
        else:
            p = self.eco.goods.parse(good)
            if p is None or p[0] != "furniture":
                return fail("Такой мебели нет")
            if not self.eco.goods.has(w, good) and d.get("buy") is not True:
                return fail("Сначала купите эту вещь")
            if len(placed) >= self.lim["placed"]:
                return fail(f"Своих вещей в доме может быть не больше {self.lim['placed']}")
            k, tint = self.kinds[p[1]], d.get("tint")
            col = list(k["colors"])
            if is_int(tint, 0, len(self.cat["tint"]) - 1):
                col[1 if k.get("tint2") else 0] = self.cat["tint"][tint]
            n = int(row.get("n", 0)) + 1
            pid = f"{bid}/own_{n}"
            placed[pid] = {"id": pid, "kind": p[1], "room": "", "y": 0.2, **at, "w": k["w"], "d": k["d"], "h": k["h"], "variant": list(T["tiers"]).index(p[2]), "color": col[0], "color2": col[1], "own": w, "good": good}
            row = {**row, "placed": placed, "moved": moved, "n": n}
        new, why = self._try(bid, row, [pid], {at["level"]})
        if new is None:
            return fail(why)
        if dry:
            return ok()

        def go() -> Result:
            text = None
            if not isinstance(old, str):
                if not self.eco.goods.has(w, good):             # the place is good: buy it right now
                    b = self.eco.goods.buy(w, good, 1)
                    if not b:
                        return b
                    if b.get("pending"):
                        return ok(pending=True, text=f"{b['text']}. Когда он разрешит, вещь появится в кладовой")
                    text = b.get("text")
                if not self.eco.goods.take(w, good):
                    return fail("Сначала купите эту вещь")
            self._put(bid, **new)
            return ok(id=pid, text=text)
        op = d.get("op")
        r = self.eco.run(f"home:{w}:{op[:40]}" if isinstance(op, str) and op else None, "home", w, go)
        if r and not r.get("pending") and not r.get("dup"):
            self.eco.emit("furniture_placed", who=w, building=bid, kind=(placed.get(pid) or {}).get("kind"))
        return r

    def move(self, who: Any, bid: str, d: dict, dry: bool = False) -> Result:
        at, row, i = self._spot(d), self.row(bid), d.get("id")
        f = next((q for q in self.cur(bid)["furniture"] if q["id"] == i), None)
        if f is None or at is None:
            return fail("Этой вещи здесь нет")
        if f["kind"] not in self.kinds:
            return fail("Эта вещь стоит на своём месте")
        tops = self._on_top(self.cur(bid), f)
        if self._used([f["id"], *(q["id"] for q in tops)]):
            return fail("Этой вещью сейчас пользуются")
        placed, moved = dict(row.get("placed") or {}), dict(row.get("moved") or {})
        rot = at["rotY"] - f["rotY"]
        for q in [f, *tops]:
            if q is f:
                to = at
            else:                                                # what stands on it goes along
                lx, lz = loc(0, 0, -f["rotY"], q["x"] - f["x"], q["z"] - f["z"])
                x, z = loc(at["x"], at["z"], at["rotY"], lx, lz)
                to = {"x": round(x, 3), "z": round(z, 3), "rotY": turn(q["rotY"] + rot), "level": at["level"]}
            if q["id"] in placed:
                placed[q["id"]] = {**placed[q["id"]], **to}
            else:
                moved[q["id"]] = {"y": q["y"], "room": q["room"], **to}
        new, why = self._try(bid, {**row, "placed": placed, "moved": moved}, [f["id"], *(q["id"] for q in tops)], {f["level"], at["level"]})
        if new is None:
            return fail(why)
        if not dry:
            self._put(bid, **new)
        return ok(id=f["id"])

    def store(self, who: Any, bid: str, d: dict, sell: bool = False) -> Result:
        w, row, i = norm(who), self.row(bid), d.get("id")
        f = next((q for q in self.cur(bid)["furniture"] if q["id"] == i), None)
        if f is None:
            return fail("Этой вещи здесь нет")
        if self._on_top(self.cur(bid), f):
            return fail("Сначала уберите то, что стоит сверху")
        if self._used([i]):
            return fail("Этой вещью сейчас пользуются")
        if any(h.get("bed") == i for h in self.sim.homes.homes.values()):
            return fail("На этой кровати спят. Её можно только передвинуть")
        placed, moved = dict(row.get("placed") or {}), dict(row.get("moved") or {})
        p = placed.pop(i, None)
        if p is None:
            if sell:
                return fail("Эту вещь не продать: она из обстановки дома")
            moved[i] = {"off": 1}
        elif sell and p["own"] != w:
            return fail("Продать вещь может тот, кто её купил")
        new, why = self._try(bid, {**row, "placed": placed, "moved": moved}, [], {f["level"]})
        if new is None:
            return fail(why)

        def go() -> Result:
            self._put(bid, **new)
            if p is None:
                return ok(text="Убрано в кладовую дома")
            self.eco.goods.put_back(p["own"], p["good"])
            if sell:
                return self.eco.goods.sell(w, p["good"])
            return ok(text="Убрано в кладовую")
        return self.eco.run(None, "home", w, go)

    # -- renovation of a room
    def _room(self, bid: str, room: Any) -> Optional[dict]:
        return next((r for lv in self.cur(bid)["levels"] for r in lv["rooms"] if r["id"] == f"{bid}/{room}"), None)

    def finish_price(self, bid: str, room: dict, part: str, tier: str) -> int:
        m2 = sum((q[2] - q[0]) * (q[3] - q[1]) for q in room["rects"])
        return self.eco.goods._taxed(max(1.0, m2) * T["renovation"]["walls" if part == "wall" else "floors"]["price"] * T["tiers"][tier]["k"])

    def finish(self, who: Any, bid: str, d: dict) -> Result:
        w, room, part = norm(who), self._room(bid, d.get("room")) if isinstance(d.get("room"), str) else None, d.get("part")
        if room is None or part not in ("wall", "floor") or not isinstance(d.get("m"), str) or not isinstance(d.get("c"), str):
            return fail("Такой отделки нет")
        kind = (self._walls if part == "wall" else self._floors).get(d["m"])
        if kind is None or d["c"] not in self.cat["wallColors" if part == "wall" else "floorColors"]:
            return fail("Такой отделки нет")
        if room.get(part + "Mat") == d["m"] and room.get(part + "Color") == d["c"]:
            return fail("Так уже и есть")
        cost = self.finish_price(bid, room, part, kind["tier"])
        data = {"act": "room", "b": bid, "room": d["room"], "part": part, "m": d["m"], "c": d["c"]}
        op = d.get("op")

        def go() -> Result:
            if self.eco.balance(w) < cost:
                return fail(f"Нужно {coins(cost)}")
            if self.eco.city.needs_approval({}, cost):
                return self.eco.city.request(w, "goods", cost, f"{room['name']}: {kind['name'].lower()}", data)
            return self._deal({"who": w, "amount": cost, "data": data}, w)
        return self.eco.run(f"home:{w}:{op[:40]}" if isinstance(op, str) and op else None, "home", w, go)

    def _deal(self, app: dict, payer: str = "reserve") -> Result:
        """The crew comes: coins as for every renovation of goods.py."""
        w, cost, d = app["who"], app["amount"], app["data"]
        bid = d["b"]
        if self.mayor.state_of(bid) != "built" or self._room(bid, d["room"]) is None or not (self.is_owner(w, bid) or w in self.row(bid).get("helpers", ())):
            return fail("Дом уже не ваш")
        tax, margin = int(cost * self.eco.city.rate("sales")), int(cost * T["cityMargin"])
        if not all(self.eco.transfer(payer, to, n, why) for to, n, why in
                   (("treasury", tax, "налог с продаж"), ("treasury", margin, "доход городских мастерских"), ("world", cost - tax - margin, "ремонт дома")) if n):
            return fail("Не хватает монет")
        if payer == "reserve":
            self.eco.money.tax(w, tax)
        rooms = dict(self.row(bid).get("rooms") or {})
        rooms[d["room"]] = {**rooms.get(d["room"], {}), d["part"] + "Mat": d["m"], d["part"] + "Color": d["c"]}
        self._put(bid, rooms=rooms)
        self.eco.emit("renovated", who=w, unit=bid, work="walls" if d["part"] == "wall" else "floors", tier=(self._walls if d["part"] == "wall" else self._floors)[d["m"]]["tier"])
        return ok(price=cost, text=f"Готово, ремонт обошёлся в {coins(cost)}")

    def helper(self, who: Any, bid: str, d: dict) -> Result:
        p = d.get("pid")
        if not self.is_owner(who, bid):
            return fail("Пускать помощников может только хозяин")
        if not is_int(p, 1) or f"p:{p}" == norm(who):
            return fail("Такого жителя нет")
        h = [x for x in self.row(bid).get("helpers", ()) if x != f"p:{p}"]
        if d.get("on") is True:
            if f"p:{p}" not in self.eco.seen and not self._body(p):
                return fail("Такого жителя нет")
            if len(h) >= self.lim["helpers"]:
                return fail(f"Помощников может быть не больше {self.lim['helpers']}")
            h.append(f"p:{p}")
        self._put(bid, helpers=h)
        return ok(text="Теперь помогает вам с обстановкой" if d.get("on") is True else "Больше не помощник")

    # ---------------------------------------------------------------- plans (called by mayor.py)
    def fits(self, bid: str) -> dict[str, dict[str, list[float]]]:
        """plan -> porch -> [dx, dz]: the least shift that keeps the house inside its lot and off the things that stand around."""
        b = json.loads(self._raw(bid))
        poly = next((l["poly"] for l in self.sim.world.get("lots", ()) if l.get("houseId") == bid and l.get("poly")), None)
        out: dict[str, dict[str, list[float]]] = {}
        near = [c for c in self.sim.world.get("colliders", ()) if abs(c["x"] - b["x"]) + abs(c["z"] - b["z"]) < 40 and not str(c.get("tag", "")).startswith("b:" + bid)]
        relief = bool(getattr(self.sim.physics, "relief", None))
        shifts = sorted(((dx * 0.3, dz * 0.3) for dx in range(-8, 9) for dz in range(-10, 11)), key=lambda q: math.hypot(*q))
        for p in self.plans["plans"]:
            for porch, (x0, z0, x1, z1) in p["extent"].items():
                for lx, lz in shifts:
                    cs = [loc(b["x"], b["z"], b["rotY"], x + lx, z + lz) for x, z in ((x0 - 0.35, z0 - 0.35), (x1 + 0.35, z0 - 0.35), (x1 + 0.35, z1 + 0.1), (x0 - 0.35, z1 + 0.1))]
                    if poly and not all(_inside(poly, *c) for c in cs):
                        continue
                    box = Obb(*loc(b["x"], b["z"], b["rotY"], (x0 + x1) / 2 + lx, (z0 + z1) / 2 + lz), (x1 - x0) / 2 + 0.3, (z1 - z0) / 2 + 0.1, b["rotY"], 0, 9)
                    if any(box.hits(Obb(c["x"], c["z"], c.get("r", c.get("hw")), c.get("r", c.get("hd")), c.get("rotY") or 0, 0, 9)) for c in near):
                        continue
                    if relief and not self._level_ground(b, x0 + lx, z0 + lz, x1 + lx, z1 + lz):
                        continue
                    wx, wz = loc(0, 0, b["rotY"], lx, lz)
                    out.setdefault(p["id"], {})[porch] = [round(wx, 3), round(wz, 3)]
                    break
        return out

    def plots(self, pid: Any) -> list[list]:
        """[house, x, z, status]: free | mine | sale (by its owner) | taken | building | built, for every building plot of the big city."""
        est, me, out = self.eco.estate, f"p:{pid}", []
        for b in self.sim.world.get("buildings", ()):
            bid = b["id"]
            if not b.get("plot") or bid not in est.units:
                continue
            st, r = self.mayor.state_of(bid), est.s.get("props", bid)
            if st == "plot":
                q = "mine" if r and r["owner"] == me else {"free": "free", "listed": "sale"}.get(est.status(bid), "taken")
            else:
                q = "built" if st == "built" else "building"
            out.append([bid, round(b["x"]), round(b["z"]), q])
        return out

    def _level_ground(self, b: dict, x0: float, z0: float, x1: float, z1: float) -> bool:
        """The ground nowhere comes up through the floor, falls away little enough for the foundation, and one can step onto the porch."""
        y, h = b.get("y") or 0.0, self.sim.physics.height
        at = lambda x, z: h(*loc(b["x"], b["z"], b["rotY"], x, z)) - y
        if any(not -0.18 < at(x0 + (x1 - x0) * i / 4, z1 + 0.4) < 0.15 for i in range(5)):
            return False
        return all(-0.6 < at(x0 + (x1 - x0) * i / 5, z0 + (z1 - z0) * j / 5) < 0.15 for i in range(6) for j in range(6))

    def clean(self, bid: str, raw: Any) -> Any:
        """A design from a client: dict that may be built here, None when nothing was chosen, a text when it is not possible."""
        if raw is None:
            if not self.buildings[bid].get("plot"):
                return None
            raw = next(({"plan": p, "porch": k, "roof": "gable", "roofMat": "tile", "wall": "plaster", "colors": {}} for p, v in self.fits(bid).items() for k in v), {})
        if not isinstance(raw, dict) or not isinstance(raw.get("plan"), str) or not isinstance(raw.get("porch"), str):
            return "Такого проекта нет"
        at = self.fits(bid).get(raw["plan"], {}).get(raw["porch"])
        if at is None:
            return "Такой дом не помещается на этом участке"
        roofs = {r["id"]: r for r in self.plans["roofs"]}
        style = {}
        for key, of in (("roof", roofs), ("roofMat", [r["id"] for r in self.plans["roofMats"]]), ("wall", [r["id"] for r in self.plans["walls"]])):
            if not isinstance(raw.get(key), str) or raw[key] not in of:
                return "Такой отделки нет"
            style[key] = raw[key]
        style["roofPitch"] = roofs[raw["roof"]]["pitch"]
        colors = self.mayor._style(raw.get("colors"))
        if colors is None:
            return "Выберите цвета из палитры"
        style.update(colors)
        if "doorColor" in colors:
            style["shutterColor"] = colors["doorColor"]
        return {"plan": raw["plan"], "porch": raw["porch"], "style": style, "dx": at[0], "dz": at[1]}

    def title(self, d: dict) -> str:
        """What the governor reads in the application."""
        p, n = next(q for q in self.plans["plans"] if q["id"] == d["plan"]), lambda key, i: next((q["name"].lower() for q in self.plans[key] if q["id"] == i), "")
        s = d["style"]
        return f"«{p['name']}», {p['m2']} м², {n('porches', d['porch'])}, крыша {n('roofs', s['roof'])}, {n('roofMats', s['roofMat'])}, стены: {n('walls', s['wall'])}"

    def build(self, bid: str, design: Optional[dict]) -> None:
        """Work begins on an empty lot: from now on this is another house."""
        r = self.row(bid)
        if r or design:
            self._home(bid, None)
            self._put(bid, design=design, rooms={}, moved={}, placed={}, ap={}, helpers=[])
            self._apply(bid)

    def cleared(self, bid: str) -> None:
        """The house is gone; what the players had bought goes to their storage."""
        r = self.row(bid)
        if r.get("placed") or r.get("moved") or r.get("rooms") or r.get("helpers"):
            self._home(bid, None)
            self._put(bid, rooms={}, moved={}, placed={}, ap={}, helpers=[])

    # ---------------------------------------------------------------- moving out
    def _home(self, bid: str, owner: Optional[str]) -> None:
        """Bought pieces of everybody but `owner` go back to who paid for them."""
        placed = dict(self.row(bid).get("placed") or {})
        out = [i for i, p in placed.items() if p["own"] != owner]
        if not out:
            return

        def go() -> Result:
            for i in out:
                p = placed.pop(i)
                self.eco.goods.put_back(p["own"], p["good"])
            self._put(bid, placed=placed, ap={k: v for k, v in (self.row(bid).get("ap") or {}).items() if k not in out})
            return ok()
        self.eco.run(None, "home", "treasury", go)

    def _on_sold(self, building: str = "", seller: Any = None, buyer: Any = None, **_: Any) -> None:
        r = self.row(building)
        if not r:
            return
        deals = [d for d in self.eco.estate.s.rows("deals") if d["unit"] == building]
        last = max(deals, key=lambda d: d["id"]) if deals else {}
        if seller and buyer and (((last.get("before") or {}).get("listing")) or {}).get("furniture"):
            self._put(building, helpers=[], placed={i: {**p, "own": norm(buyer)} for i, p in (r.get("placed") or {}).items()})
        else:
            self._home(building, None)
            self._put(building, helpers=[])

    def _strays(self) -> None:
        """Pieces in a home whose buyer neither owns it nor lives or helps there any more."""
        for bid, r in list(self.s.t["homes"].items()):
            if not r.get("placed") or not self.known(bid):
                continue
            o = self.owner(bid)
            if o is None:
                self._home(bid, None)

    # ---------------------------------------------------------------- messages
    def _tell(self, pid: Any, op: str, **m: Any) -> None:
        self.eco.tell(pid, {"type": "home_build", "op": op, **m})

    def list_msg(self) -> dict:
        return {"type": "home_build", "op": "list", "v": {b: r["v"] for b, r in self.s.t["homes"].items() if self.known(b)}}

    def edit_msg(self, pid: Any, bid: str) -> dict:
        row, w = self.row(bid), norm(pid)
        base = {f["id"]: f for f in self.base(bid)["furniture"]}
        rooms = [{"id": r["id"].split("/")[-1], "name": r["name"], "level": lv["level"],
                  "price": {p: {t: self.finish_price(bid, r, p, t) for t in {q["tier"] for q in self.cat["walls" if p == "wall" else "floors"]}} for p in ("wall", "floor")}}
                 for lv in self.cur(bid)["levels"] for r in lv["rooms"]]
        return {"type": "home_build", "op": "edit", "b": bid, "v": row.get("v", 0), "owner": self.is_owner(pid, bid), "rooms": rooms,
                "stored": [{"id": i, "kind": base[i]["kind"], "variant": base[i]["variant"], "color": base[i].get("color"), "color2": base[i].get("color2"), "w": base[i]["w"], "d": base[i]["d"], "h": base[i]["h"]}
                           for i, m in (row.get("moved") or {}).items() if m.get("off") and i in base],
                "own": {k: n for k, n in self.eco.goods.owned(w).items() if k.startswith("furniture:")}, "bought": {i: {"good": p["good"], "mine": p["own"] == w, "sell": max(1, int(self.eco.goods.base(p["good"]) * T["resale"]))} for i, p in (row.get("placed") or {}).items()},
                "count": len(self.cur(bid)["furniture"]), "limits": self.lim, "price": {k: [self.eco.goods.price(f"furniture:{k}:{t}") for t in T["tiers"]] for k in T["furniture"]},
                "tiers": [{"id": k, **v} for k, v in T["tiers"].items()], "threshold": self.eco.city.s.get("set", "threshold", TABLE["approval"]["threshold"]),
                "helpers": [{"pid": int(h[2:]), "name": self.eco.name_of(h)} for h in row.get("helpers", ())]}

    def handle(self, pid: Any, d: dict) -> None:
        cmd, bid, w = d.get("cmd"), d.get("b"), norm(pid)
        if cmd == "get":
            ids = d.get("ids")
            for b in (ids if isinstance(ids, list) else [])[:60]:
                if self.known(b) and self.row(b):
                    if self._have.get(b) != self.row(b)["v"]:
                        self._apply(b)
                    self._tell(pid, "home", **self._over[b])
            return
        if cmd == "may":                                         # is there anything for me to do in this house?
            if isinstance(bid, str):
                self._tell(pid, "may", b=bid, yes=not self.refusal(pid, bid))
            return
        if cmd == "check":                                       # may this piece stand here? Nothing is changed
            now = time.monotonic()
            if now - self._asked.get(w, 0.0) < CHECK_GAP or self.refusal(pid, bid):
                return
            self._asked[w] = now
            r = (self.move if isinstance(d.get("id"), str) else self.place)(pid, bid, d, dry=True)
            n = d.get("n")
            return self._tell(pid, "check", b=bid, n=n if is_int(n, 0, 1 << 30) else 0, text="" if r else r.get("error") or "Здесь не получится")
        if cmd == "plots":                                       # for the map of the city (js/ui/citymap.js)
            return self.bus.push(("player", pid), {"type": "home_build", "op": "plots", "list": self.plots(pid)})
        if cmd == "plans":
            if isinstance(bid, str) and bid in self.buildings and self.mayor.state_of(bid) == "plot":
                self._tell(pid, "plans", b=bid, fit={k: list(v) for k, v in self.fits(bid).items()})
            return
        now = time.monotonic()
        if now - self._last.get(w, 0.0) < PLACE_GAP:
            return self._tell(pid, "refuse", b=bid if isinstance(bid, str) else "", text="Слишком быстро")
        self._last[w] = now
        why = self.refusal(pid, bid)
        if why:
            return self._tell(pid, "refuse", b=bid if isinstance(bid, str) else "", text=why)
        if cmd == "open":
            return self.eco.tell(pid, self.edit_msg(pid, bid))
        fn = {"place": self.place, "move": self.move, "store": self.store, "sell": lambda a, b, c: self.store(a, b, c, True), "finish": self.finish, "helper": self.helper}.get(cmd if isinstance(cmd, str) else "")
        if fn is None:
            return self._tell(pid, "refuse", b=bid, text="Неизвестная команда")
        r = fn(pid, bid, d)
        if not r:
            return self._tell(pid, "refuse", b=bid, text=r.get("error") or "Не получилось")
        if self._have.get(bid) != self.row(bid).get("v"):
            self._apply(bid)
        self._tell(pid, "done", b=bid, cmd=cmd, id=r.get("id"), text=r.get("text"), wait=bool(r.get("pending")))
        self.eco.tell(pid, self.edit_msg(pid, bid))


def f_y(lv: dict, f: dict, k: dict) -> float:
    """Height at which a thing hangs: a moved one keeps its own."""
    return f["y"] if f["y"] > lv["y"] + 0.05 and f["y"] < lv["y"] + 2.7 else lv["y"] + k["y"]


def _inside(poly: list, x: float, z: float) -> bool:
    hit = False
    for (ax, az), (bx, bz) in zip(poly, poly[1:] + poly[:1]):
        if (az > z) != (bz > z) and x < (bx - ax) * (z - az) / (bz - az) + ax:
            hit = not hit
    return hit
