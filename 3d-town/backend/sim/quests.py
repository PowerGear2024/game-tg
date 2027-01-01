"""Quest engine and quest templates. Owner: QUEST.

A template is a function `make(c: Caster) -> dict | None`: it looks at the living world and casts real residents, houses,
broken lamps, flower beds... None = the world gives no reason for this errand now. Its result is plain JSON data (an instance).

API for other modules (pid = '5' | 5 | 'p:5', npc = 'anna' | 'n:anna'):
  dialog_options(pid, npc) -> [{id,label,icon}]          options to append to a resident's dialog
  on_option(pid, npc, option) -> {text, options?, close?} | None      None = the option is not ours
  accept(pid, qid) / drop(pid, qid) -> Result
  use(pid, object_id) -> Result(text, anim, sec) | None   for ids starting with 'q:' (things and work places of quests);
                                                           None = unknown id. Same call for messages `use` and `pickup`
  put_down(pid) -> Result                                 message `drop` while carrying
  on_give(pid, npc, item) -> str | None                   message `give`; reply text when the quest took the item
  log(pid) -> QuestLog, sent as {type:'quests', ...}      unlocked(pid, key)      markers() -> resident ids with offers
  force(template_id, pid=None) -> qid | None              dev command
Quest things in the world are object states `q:<quest>:<step>:<n>` with
  {quest:1, dyn:'pickup'|'spot', item, icon, label, trace, x,y,z, rotY, anim, sec, players:[pid]|None}, later {gone:true}.
Scenarios live in packs/*.py and are loaded at import; how to write them: docs/SCENARIOS.md. A template with an event or a `prep` is a
shared offer (one errand for the whole town); every other one is offered personally, each player gets an own mix that does not repeat.
Listens: talked item_bought interacted gathered cooked worked relation_changed event_ended.
Emits: quest_done(who,quest,tpl,kind,giver) quest_accepted quest_failed delivered(who,item,to) repaired(who,id) gathered(who,item,n)
       npc_order(npc, order:'follow'|'unfollow'|'goto', who?, x?,y?,z?, hours?, anim?, label?)  — also for pets ('a:<id>')
"""
from __future__ import annotations

import importlib
import inspect
import json
import logging
import math
import random
import time
from pathlib import Path
from typing import Any, Callable, Iterable, Optional

from .economy import RESIDENTS, Result, activity_of, all_npcs, building_of, fail, is_player, norm, now_h, npc_of, ok, online, player_body

log = logging.getLogger("quests")

USE_R = 2.6
SHARED = 8                         # errands of the town itself offered at the same time: broken things, events
PERSONAL = 7                       # offers one player sees besides those
NOTES = 2                          # requests of sleeping residents per player: they left a note at the door
REPEAT_DAYS = 20                   # real days before a finished story may come back while unseen ones exist
CHORE_DAYS = 0.8                   # the same for everyday chores, used only when no unseen story fits
SEASONS = ("spring", "summer", "autumn", "winter")
WEATHER = ("sunny", "cloudy", "rain", "storm", "fog", "snow")
_REWARDS = {"none": (0, 8, 1), "tiny": (18, 14, 1), "small": (35, 22, 2), "medium": (55, 34, 3), "large": (85, 48, 4), "huge": (120, 70, 6), "thanks": (0, 30, 4)}


def _load_rewards() -> dict[str, dict]:
    """Classes from shared/economy.json (owner ECON); the table above only fills what is missing there."""
    out = {k: {"money": m, "xp": x, "rep": r} for k, (m, x, r) in _REWARDS.items()}
    try:
        d = json.loads((Path(__file__).resolve().parents[2] / "shared/economy.json").read_text(encoding="utf8")).get("quest_rewards", {})
        for k, v in d.items():
            out[k] = {**out.get(k, {"money": 0, "xp": 10, "rep": 1}), **{a: int(v[a]) for a in ("money", "xp", "rep") if a in v}}
    except FileNotFoundError:
        pass
    except Exception:
        logging.getLogger("quests").exception("quest_rewards in economy.json")
    return out


REWARDS = _load_rewards()
FEMALE = {i for i, r in RESIDENTS.items() if r[4] == "f"}
PETS = {"bim": ("Бим", "petr", "dog"), "rex": ("Рекс", "boris", "dog"), "sharik": ("Шарик", "leonid", "dog"), "zhuzha": ("Жужа", "lidia", "dog"),
        "murka": ("Мурка", "zoya", "cat"), "barsik": ("Барсик", "tsvetana", "cat"), "snezhok": ("Снежок", "maria", "cat"), "dymka": ("Дымка", "polina", "cat")}
POI_NAMES = {"poi_plaza": "Центральная площадь", "poi_park": "Парк", "poi_playground": "Детская площадка", "poi_lake": "Озеро", "poi_pier": "Пирс",
             "poi_site": "Стройка", "poi_field": "Поле", "poi_garden": "Общий сад", "poi_forest": "Лес", "poi_beach": "Пляж",
             "poi_parking": "Парковка", "poi_viewpoint": "Смотровая", "poi_chess": "Шахматные столики", "poi_memorial": "Сад памяти"}


# -- Russian -----------------------------------------------------------------
_IRREG = {"Пётр": ("Петра", "Петру", "Петра", "Петром"), "Снежок": ("Снежка", "Снежку", "Снежка", "Снежком")}


def decl(name: str, case: str) -> str:
    """case: r genitive, d dative, v accusative, t instrumental."""
    i = "rdvt".find(case)
    if i < 0 or not name:
        return name
    if name in _IRREG:
        return _IRREG[name][i]
    s, last = name[:-1], name[-1]
    if last == "а":
        return s + ("и" if s[-1] in "гкхжшчщ" else "ы", "е", "у", "ей" if s[-1] in "жшчщц" else "ой")[i]
    if last == "я":
        return s + ("и", "и" if s[-1] == "и" else "е", "ю", "ей")[i]
    if last == "й":
        return s + ("я", "ю", "я", "ем")[i]
    if last == "ь":
        return s + ("я", "ю", "я", "ем")[i]
    return name + ("а", "у", "а", "ом")[i]


class Named(str):
    female = False

    def __format__(self, spec: str) -> str:
        if "/" in spec:
            return spec.split("/")[1 if self.female else 0]
        return " ".join(decl(w, spec) for w in self.split(" ")) if spec else str(self)


def named(who: str) -> Named:
    who = norm(who)
    n = Named(RESIDENTS[who][0] if who in RESIDENTS else PETS[who][0] if who in PETS else who)
    n.female = who in FEMALE or who in ("zhuzha", "murka", "dymka")
    return n


def eid(who: Any) -> str:
    w = norm(who)
    return w if w[:2] in ("p:", "a:") else "n:" + w


HOME: dict[str, str] = {}          # resident -> building, when somebody was rehoused


def person(npc: str) -> str:
    """The building where a resident lives."""
    return HOME.get(npc) or f"house_{RESIDENTS[npc][2]:02d}"


# -- the world as quests see it --------------------------------------------------
class Places:
    QUARTER = 200.0                # m from the central square: the Old Quarter, where the residents live and ask for help

    def __init__(self, sim: Any) -> None:
        self.sim = sim
        self.world = getattr(sim, "world", None) or {}
        self.buildings = {b["id"]: b for b in self.world.get("buildings", ())}
        self.pois = {p["id"]: p for p in self.world.get("pois", ())}
        self.props: dict[str, list[dict]] = {}
        for p in self.world.get("props", ()):
            self.props.setdefault(p["kind"], []).append(p)
        self.by_id = {p["id"]: p for p in self.world.get("props", ())}
        self._reach: dict[tuple, bool] = {}
        self._jobs: dict[tuple, Any] = {}
        self._nav_ver: Any = None
        self.lazy = self.waiting = False
        self._things: dict[str, Optional[dict]] = {}
        self.fences = {f["id"]: f for f in self.world.get("fences", ()) if f.get("kind") in ("picket", "wood")}

    def local(self, p: dict) -> bool:
        """In the Old Quarter? The big city has the same lamps, boards and cars two kilometres away, nobody is sent there."""
        c = self.pois.get("poi_plaza")
        x, z = (p["x"], p["z"]) if "x" in p else ((p["ax"] + p["bx"]) / 2, (p["az"] + p["bz"]) / 2)
        return c is None or math.hypot(x - c["x"], z - c["z"]) <= self.QUARTER

    def ground(self, x: float, z: float, y: float = 0.3) -> float:
        ph = getattr(self.sim, "physics", None)
        try:
            g = ph.ground(x, z, y) if ph is not None else None
        except Exception:
            g = None
        return float(g) if g is not None else 0.05

    def free(self, x: float, z: float, maxr: float = 3.0, y: float = 0.3) -> Optional[tuple[float, float, float]]:
        """Closest spot where a body can stand; None when there is none."""
        nav, ph = getattr(self.sim, "nav", None), getattr(self.sim, "physics", None)
        if nav is not None and hasattr(nav, "nearest_free"):
            p = nav.nearest_free(x, y, z, maxr)
            return tuple(p[:3]) if p else None
        if ph is not None:
            for i in range(40):
                r, a = maxr * i / 40, i * 2.4
                px, pz = x + r * math.cos(a), z + r * math.sin(a)
                if ph.can_stand(px, pz, y):
                    return px, self.ground(px, pz, y), pz
            return None
        return x, 0.05, z

    def pt(self, x: float, z: float, label: str = "", maxr: float = 3.0, rotY: float = 0.0, y: float = 0.3) -> Optional[dict]:
        p = self.free(x, z, maxr, y)
        return None if p is None else {"x": round(p[0], 2), "y": round(p[1], 2), "z": round(p[2], 2), "rotY": round(rotY, 2), "label": label}

    def reach(self, p: Optional[dict]) -> bool:
        """Can somebody walk there from the spawn point (a yard may be closed on all sides). The answer is kept for the whole connected
        piece of floor or ground. While the game runs (`lazy`) an unknown piece is asked from nav in the background: not yet = no."""
        nav, sp = getattr(self.sim, "nav", None), self.world.get("spawn")
        if p is None or nav is None or not sp or not hasattr(nav, "find"):
            return p is not None
        if getattr(nav, "version", 0) != self._nav_ver:
            self._nav_ver = getattr(nav, "version", 0)
            ver, _ = self._nav_ver, self.forget()
            self._nav_ver = ver
            self._reach[self._piece(nav, sp)] = True
        k = self._piece(nav, p)
        if k not in self._reach:
            path = self.path(sp, p, k)
            if path is None:
                return False
            if len(self._reach) > 20000:
                self._reach.clear()
            self._reach[k] = bool(path)
        return self._reach[k]

    def path(self, a: dict, b: dict, key: Any = None) -> Optional[list]:
        """Way from a to b, [] = there is none, None = still being looked for."""
        nav = self.sim.nav
        key = key or ("way", *(round(v, 1) for q in (a, b) for v in (q["x"], q["y"], q["z"])))
        start, goal = (a["x"], a["y"], a["z"]), (b["x"], b["y"], b["z"])
        if not self.lazy or not hasattr(nav, "request"):
            return [tuple(c[:3]) for c in nav.find(start, goal) or ()]
        j = self._jobs.get(key)
        if j is None or j.reason == "cancelled":
            if len(self._jobs) > 400:
                self._jobs = {k: x for k, x in self._jobs.items() if not x.done}
            j = self._jobs[key] = nav.request(start, goal)
        if not j.done:
            self.waiting = True
            return None
        return [tuple(c[:3]) for c in j.path or ()]

    @staticmethod
    def _piece(nav: Any, p: dict) -> tuple:
        """Connected piece of a storey or of the open ground that the point stands on."""
        try:
            li = nav.layer_of(p["x"], p["y"], p["z"])
            la = nav.layers[li]
            i = la.cell(p["x"], p["z"])
            if i >= 0 and la.cost[i] and abs(la.h[i] - p["y"]) < 0.5:
                return li, la.comp[i]
        except Exception:
            pass
        return round(p["x"], 1), round(p["y"], 1), round(p["z"], 1)

    def forget(self) -> None:
        """The world changed (a house was built or taken down)."""
        self._reach.clear()
        self._things.clear()
        self._jobs.clear()
        self._nav_ver = None

    def door(self, bid: str) -> Optional[dict]:
        """Free standing point in front of the entrance, outside."""
        b = self.buildings.get(bid)
        if not b:
            return None
        d = next((d for d in b.get("doors", ()) if d["kind"] == "entry"), None)
        lx, lz, r = (d["x"], d["z"], d.get("rotY", 0.0)) if d else (0.0, b["d"] / 2, 0.0)
        nx, nz = math.sin(r), math.cos(r)
        if nx * lx + nz * lz < 0:
            nx, nz = -nx, -nz
        c, s = math.cos(b["rotY"]), math.sin(b["rotY"])
        lx, lz = lx + nx * 1.0, lz + nz * 1.0
        x, z = b["x"] + lx * c + lz * s, b["z"] - lx * s + lz * c
        return self.pt(x, z, self.bname(bid), 2.5, b["rotY"] + math.pi)

    def yard(self, bid: str, n: int, dist: float = 3.0) -> list[dict]:
        d, b = self.door(bid), self.buildings.get(bid)
        if not d or not b:
            return []
        a = math.atan2(d["x"] - b["x"], d["z"] - b["z"])
        out = []
        for i in range(n * 3):
            off = (i - n) * 0.9
            p = self.pt(d["x"] + math.sin(a) * dist * 0.4 + math.cos(a) * off * 1.3, d["z"] + math.cos(a) * dist * 0.4 - math.sin(a) * off * 1.3, self.bname(bid), 1.5)
            if p and all(math.hypot(p["x"] - q["x"], p["z"] - q["z"]) > 0.8 for q in out):
                out.append(p)
        mid = max(0, (len(out) - n) // 2)
        return out[mid:mid + n]

    def around(self, x: float, z: float, n: int, r: float, rng: random.Random, label: str = "", gap: float = 1.6) -> list[dict]:
        out: list[dict] = []
        for _ in range(n * 14):
            a, q = rng.random() * math.tau, r * math.sqrt(rng.random())
            p = self.pt(x + q * math.cos(a), z + q * math.sin(a), label, 1.5)
            if p and all(math.hypot(p["x"] - o["x"], p["z"] - o["z"]) > gap for o in out) and self.inside(p) is None and self.reach(p):
                out.append(p)
                if len(out) == n:
                    break
        return out

    def inside(self, p: dict) -> Optional[str]:
        ph = getattr(self.sim, "physics", None)
        try:
            return ph.locate(p["x"], p["y"], p["z"])[0] if ph is not None else None
        except Exception:
            return None

    def poi(self, pid: str) -> Optional[dict]:
        p = self.pois.get(pid)
        return self.pt(p["x"], p["z"], self.poi_name(pid), max(3.0, p.get("r", 3))) if p else None

    def poi_name(self, pid: str) -> str:
        return (self.pois.get(pid) or {}).get("name") or POI_NAMES.get(pid, pid)

    def bname(self, bid: str) -> str:
        b = self.buildings.get(bid, {})
        if bid.startswith("house_"):
            return f"Дом №{b.get('number', int(bid[6:]))}"
        return b.get("name", bid)

    def street(self, bid: str) -> str:
        a = str(self.buildings.get(bid, {}).get("address", ""))
        return a.split(",")[0].strip()

    def thing(self, oid: str) -> Optional[dict]:
        """Standing point next to a prop, fence or room object."""
        if oid not in self._things:
            was, self.waiting = self.waiting, False
            p = self._thing(oid)
            if not self.waiting:                     # the answer is final
                self._things[oid] = p
            self.waiting |= was
        else:
            p = self._things[oid]
        return dict(p) if p else None

    def _thing(self, oid: str) -> Optional[dict]:
        f = self.fences.get(oid)
        if f:
            x, z = (f["ax"] + f["bx"]) / 2, (f["az"] + f["bz"]) / 2
            l = math.hypot(f["bx"] - f["ax"], f["bz"] - f["az"]) or 1
            nx, nz = -(f["bz"] - f["az"]) / l, (f["bx"] - f["ax"]) / l
            for sgn in (1, -1):
                p = self.pt(x + nx * 0.8 * sgn, z + nz * 0.8 * sgn, "Забор", 1.2, math.atan2(-nx * sgn, -nz * sgn))
                if p and self.reach(p):
                    return p
            return None
        p = self.by_id.get(oid)
        if p:
            r = p.get("rotY", 0.0)
            for k in range(4):
                a = r + k * math.pi / 2
                q = self.pt(p["x"] + math.sin(a) * 0.8, p["z"] + math.cos(a) * 0.8, "", 1.6 + k * 0.5, a + math.pi)
                if q and self.reach(q):
                    return q
            return None
        sl = getattr(self.sim, "slots", None)
        it = sl.interact(oid) if sl is not None and hasattr(sl, "interact") else None
        if it is None and sl is not None:
            it = next((i for i in sl.items.values() if i.get("ref") == oid), None)
        return {"x": it["x"], "y": it["y"], "z": it["z"], "rotY": it["rotY"], "label": it.get("label", "")} if it else None


class Caster:
    """What templates may ask the world for."""

    def __init__(self, qs: "Quests", player: Optional[str] = None, forced: Optional[dict] = None) -> None:
        self.qs, self.sim, self.rng, self.pl, self.eco = qs, qs.sim, qs.rng, qs.places, qs.sim.economy
        self.player = player
        self.busy = set() if forced else qs.givers(player)            # one offer per resident for the same player
        ck = self.sim.clock
        self.hour, self.season = float(ck.hour), str(getattr(ck, "season", "summer"))
        w = getattr(self.sim, "weather", None)
        self.weather = getattr(w, "kind", "sunny")
        self.snow = float(getattr(w, "snow", 0) or 0)
        self.holiday = bool(forced and forced["holiday"]) or qs.holiday()
        self.night = self.hour >= 22 or self.hour < 5
        self.events = getattr(self.sim, "events", None)

    # what this player did before
    def done(self, tid: str) -> bool:
        return self.qs.did(self.player, tid)

    def chose(self, tid: str) -> Optional[str]:
        """Key of the option the player took in the choice of that scenario."""
        return self.qs.st(self.player)["pick"].get(tid) if self.player else None

    # people
    def kin(self, npc: str, age: tuple[int, int] = (0, 200)) -> list[str]:
        """Others who live in the same house."""
        return [i for i, x in RESIDENTS.items() if i != npc and x[2] == RESIDENTS[npc][2] and age[0] <= x[1] <= age[1] and npc_of(self.sim, i) is not None]

    def close(self, npc: str, n: int = 1, no: Iterable[Any] = (), age: tuple[int, int] = (18, 200)) -> list[str]:
        """Best friends of a resident, warmest first."""
        l = [i for i in self.some(99, [npc, *no], age)]
        return sorted(l, key=lambda i: -self.rel(npc, i))[:n]

    def staff(self, place: str) -> list[str]:
        """Who works in pub_... or poi_..."""
        return [i for i, x in RESIDENTS.items() if x[3] == place and npc_of(self.sim, i) is not None]

    def free(self, *npcs: str) -> bool:
        """None of them already asks this player for something else."""
        return all(i and i not in self.busy for i in npcs)

    # places
    def door(self, where: Optional[str]) -> Optional[dict]:
        """In front of the entrance: 'pub_...', 'house_...' or a resident id."""
        return self.pl.door(person(where) if where in RESIDENTS else where) if where else None

    def yard(self, where: str, n: int, dist: float = 3.0) -> list[dict]:
        """n free points in front of a house; [] when there is no room."""
        l = [p for p in self.pl.yard(person(where) if where in RESIDENTS else where, n + 2, dist) if self.pl.reach(p)][:n]
        return l if len(l) == n else []

    def prop(self, *kinds: str, n: int = 1, near: Any = None, label: str = "", far: float = 1e9) -> list[dict]:
        """Standing points next to n props of these kinds, nearest to `near` (poi id, building, resident or point) or random."""
        l = [p for k in kinds for p in self.pl.props.get(k, ()) if self.pl.local(p)]
        c = self.pl.pois.get(near) or self.pl.buildings.get(near) or self.door(near) if isinstance(near, str) else near
        if c:
            l = sorted((p for p in l if math.hypot(p["x"] - c["x"], p["z"] - c["z"]) <= far), key=lambda p: math.hypot(p["x"] - c["x"], p["z"] - c["z"]))
        else:
            self.rng.shuffle(l)
        out: list[dict] = []
        for p in l[:n * 4 + 6]:
            q = self.pl.thing(p["id"])
            if q:
                out.append({**q, "obj": p["id"], "label": label or q.get("label", "")})
                if len(out) == n:
                    return out
        return []

    def inside(self, building: str, *kinds: str, n: int = 1, label: str = "") -> list[dict]:
        """Points in the rooms of a public building next to things of these interact kinds (work, sit, bookshelf, sink, stove, easel...)."""
        if not building.startswith(("pub_", "poi_")):
            return []
        sl = getattr(self.sim, "slots", None)
        l = [i for i in sl.items.values() if i.get("b") == building and i["kind"] in kinds and not str(i["id"]).startswith("q:")] if sl is not None else []
        self.rng.shuffle(l)
        out: list[dict] = []
        for i in l:
            p = {"x": round(i["x"], 2), "y": round(i["y"], 2), "z": round(i["z"], 2), "rotY": round(i["rotY"], 2), "label": label or i.get("label") or self.pl.bname(building), "obj": i.get("ref")}
            if all(math.hypot(p["x"] - o["x"], p["z"] - o["z"]) > 0.9 or abs(p["y"] - o["y"]) > 1.5 for o in out) and self.pl.reach(p):
                out.append(p)
                if len(out) == n:
                    return out
        return []

    def near(self, at: Optional[dict], n: int, r: float = 6.0, label: str = "") -> list[dict]:
        """n free points around a point, outdoors."""
        l = self.pl.around(at["x"], at["z"], n, r, self.rng, label or at.get("label", "")) if at else []
        return l if len(l) == n else []

    def trail(self, a: Optional[dict], b: Optional[dict], n: int, label: str = "След") -> list[dict]:
        """n points along the real way from a to b: footprints, crumbs, dropped things. The last one is at b."""
        nav = getattr(self.sim, "nav", None)
        if not a or not b:
            return []
        way = self.pl.path(a, b) if nav is not None and hasattr(nav, "find") else [(b["x"], b["y"], b["z"])]
        if not way:
            return []
        path = [(a["x"], a["y"], a["z"])] + way
        seg = [math.hypot(q[0] - p[0], q[2] - p[2]) for p, q in zip(path, path[1:])]
        total, out = sum(seg), []
        if total < 2 * n:
            return []
        for k in range(1, n + 1):
            d = total * k / n
            for p, q, l in zip(path, path[1:], seg):
                if d <= l + 1e-6 and l > 0:
                    f = d / l
                    pt = self.pl.pt(p[0] + (q[0] - p[0]) * f, p[2] + (q[2] - p[2]) * f, label, 1.5, math.atan2(q[0] - p[0], q[2] - p[2]), p[1] + (q[1] - p[1]) * f)
                    if pt:
                        out.append(pt)
                    break
                d -= l
        return out if len(out) == n else []

    def name(self, where: str) -> str:
        """Name of a poi or building for texts."""
        return self.pl.poi_name(where) if where.startswith("poi_") else self.pl.bname(where)

    def who(self, *ids: str, age: tuple[int, int] = (18, 200), no: Iterable[Any] = (), giver: bool = False) -> Optional[str]:
        pool = [i for i in (ids or RESIDENTS) if i in RESIDENTS and age[0] <= RESIDENTS[i][1] <= age[1] and i not in no]
        if giver:
            pool = [i for i in pool if i not in self.busy]
        pool = [i for i in pool if npc_of(self.sim, i) is not None]
        return self.rng.choice(pool) if pool else None

    def some(self, n: int, no: Iterable[Any] = (), age: tuple[int, int] = (18, 200)) -> list[str]:
        pool = [i for i in RESIDENTS if i not in no and age[0] <= RESIDENTS[i][1] <= age[1] and npc_of(self.sim, i) is not None]
        self.rng.shuffle(pool)
        return pool[:n]

    def home(self, npc: Optional[str]) -> Optional[dict]:
        return self.pl.door(person(npc)) if npc else None

    def rel(self, a: str, b: str) -> float:
        return self.qs.relation(a, b)

    def poi(self, *ids: str) -> Optional[dict]:
        c = [i for i in ids if i in self.pl.pois]
        return self.pl.poi(self.rng.choice(c)) if c else None

    def spread(self, poi: str, n: int, r: Optional[float] = None, label: str = "") -> list[dict]:
        p = self.pl.pois.get(poi)
        if not p:
            return []
        l = self.pl.around(p["x"], p["z"], n, r or max(4.0, float(p.get("r", 6))), self.rng, label or self.pl.poi_name(poi))
        return l if len(l) == n else []

    def beds(self, n: int, near: Optional[str] = None) -> list[dict]:
        out = []
        beds = list(self.pl.world.get("beds", ()))
        self.rng.shuffle(beds)
        p = self.pl.pois.get(near or "")
        if p:
            beds.sort(key=lambda b: math.hypot(b["x"] - p["x"], b["z"] - p["z"]))
        for b in beds:
            r = b.get("r") or max(b.get("w", 1), b.get("d", 1)) / 2
            q = self.pl.pt(b["x"], b["z"] + r + 0.55, "Клумба", r + 2.0)
            if q:
                q["obj"] = b["id"]
                q["rotY"] = round(math.atan2(b["x"] - q["x"], b["z"] - q["z"]), 2)
                out.append(q)
            if len(out) == n:
                return out
        return []

    def broken(self, kind: str) -> list[dict]:
        """Things that are broken in the world right now: [{id,kind,x,y,z,house?}]"""
        ev = self.events
        return [dict(b) for b in ev.broken.values() if b["kind"] == kind] if ev is not None else []

    def event(self, kind: str) -> Optional[dict]:
        ev = self.events
        taken = {q.get("event") for q in list(self.qs.offers.values()) + list(self.qs.active.values())}
        return next((e for e in ev.active.values() if e["kind"] == kind and e["id"] not in taken), None) if ev is not None else None

    def cost(self, items: dict[str, int]) -> int:
        return int(sum(self.eco.items[i]["price"] * n for i, n in items.items()) * 1.2)

    def pos(self, npc: str) -> dict:
        n = npc_of(self.sim, npc)
        return {"x": n.x, "y": n.y, "z": n.z, "label": str(named(npc)), "ent": "n:" + npc}


# -- step builders ---------------------------------------------------------------
def talk(npc: str, text: str, say: str, reply: str, **k: Any) -> dict:
    return {"k": "talk", "npc": npc, "text": text, "say": say, "reply": reply, **k}


def give(npc: str, item: str, n: int, text: str, reply: str, **k: Any) -> dict:
    return {"k": "give", "npc": npc, "item": item, "n": n, "text": text, "reply": reply, **k}


def obtain(item: str, n: int, text: str, **k: Any) -> dict:
    return {"k": "obtain", "item": item, "n": n, "text": text, **k}


def goto(at: dict, text: str, r: float = 4.0, **k: Any) -> dict:
    return {"k": "goto", "at": at, "r": r, "text": text, **k}


# What lies at a place to examine, for the client (kinds: frontend/js/props/kinds/traces.js): by label or by icon; a step may say it itself with trace="…"
TRACES = {"Рассмотреть ботинки": "shoe", "Измерить след": "blue_prints", "Рассмотреть клочок шерсти": "fur", "Осмотреть след": "footprints", "Рассмотреть маленькие следы": "footprints_small",
          "Поднять осколок": "shards", "Осмотреть землю": "footprints_small", "Поискать крошки": "crumbs", "Рассмотреть лужу": "puddle", "Подобрать пару": "laundry",
          "Заглянуть под ступеньку": "", "Осмотреть дорогу": "", "Осмотреть чайник": "", "Перебрать мешок": "", "Осмотреть крошки": "crumbs",
          "🐾": "pawprints", "👣": "footprints", "🕳️": "dig", "🍊": "scraps", "🍂": "leaf", "🐚": "shell", "🌈": "puddle", "🪟": "shards", "🥧": "crumbs", "🌭": "crumbs", "🪶": "feather"}
PRINTS = {"footprints", "footprints_small", "pawprints", "bird_tracks", "ski_track", "tyre_track", "blue_prints", "sticky_prints"}      # they lead to the next place


def look(s: dict) -> Optional[str]:
    """Kind of the trace shown at a quest place, None = only the glow."""
    m = s.get("trace")
    if m is None and s.get("dyn") == "spot" and s.get("anim") == "examine" and not s.get("gives"):
        m = TRACES.get(s["label"], TRACES.get(s["icon"]))
    return m or None


def pick(points: list[dict], text: str, item: Optional[str] = None, icon: str = "❔", label: str = "Подобрать", **k: Any) -> dict:
    return {"k": "points", "dyn": "pickup", "points": points, "n": len(points), "item": item, "icon": icon, "label": label, "text": text,
            "anim": "pickup", "sec": 0.0, **k}


def work(points: list[dict], text: str, label: str, anim: str, sec: float = 4.0, icon: str = "🛠️", **k: Any) -> dict:
    return {"k": "points", "dyn": "spot", "points": points, "n": len(points), "label": label, "anim": anim, "sec": sec, "icon": icon, "text": text, **k}


def carry(item: str, a: list[dict], b: list[dict], text: str, **k: Any) -> dict:
    return {"k": "carry", "item": item, "from": a, "to": b, "n": min(len(a), len(b)), "text": text, **k}


def escort(ents: list[str], to: dict, text: str, r: float = 6.0, **k: Any) -> dict:
    return {"k": "escort", "ents": ents, "to": to, "r": r, "text": text, **k}


def search(points: list[dict], real: int, text: str, label: str = "Осмотреть", item: Optional[str] = None, miss: str = "Здесь ничего нет", anim: str = "examine", sec: float = 2.0,
           icon: str = "🔎", **k: Any) -> dict:
    """Several places, only points[real] holds the thing. `miss` = text or list of texts for the empty ones."""
    return {"k": "points", "dyn": "spot", "points": points, "n": 1, "real": real, "miss": miss, "gives": item, "label": label, "anim": anim, "sec": sec, "icon": icon, "text": text, **k}


def option(key: str, label: str, reply: str, steps: Iterable[dict] = (), fx: Iterable[list] = (), icon: str = "💬", **k: Any) -> dict:
    """One outcome of a choice. steps = what the player does next (the common steps go on after them).
    Also: reward='class', likes=[npc], dislikes=[npc], unlock='key', items={id:n}."""
    return {"key": key, "label": label, "reply": reply, "steps": list(steps), "fx": list(fx), "icon": icon, **k}


def choice(npc: str, text: str, say: str, ask: str, *options: dict, **k: Any) -> dict:
    """The player tells `say`, the resident answers `ask`, then the player picks one of the options."""
    return {"k": "choice", "npc": npc, "text": text, "say": say, "ask": ask, "options": list(options), **k}


def right(label: str, reply: str) -> dict:
    return {"label": label, "reply": reply, "ok": True}


def wrong(label: str, reply: str) -> dict:
    return {"label": label, "reply": reply, "ok": False}


def quiz(npc: str, text: str, say: str, ask: str, *answers: dict, **k: Any) -> dict:
    """A riddle or a guess in a dialog; after a wrong answer the player may try again."""
    return {"k": "quiz", "npc": npc, "text": text, "say": say, "ask": ask, "options": list(answers), **k}


def lead(npcs: Any, to: dict, text: str, r: float = 6.0, **k: Any) -> dict:
    """Residents or pets go to the place themselves, the player follows or meets them there."""
    return {"k": "lead", "ents": [eid(i) for i in ([npcs] if isinstance(npcs, str) else npcs)], "to": to, "r": r, "text": text, **k}


def find(who: str, at: dict, text: str, hint: str = "", r: float = 2.5, **k: Any) -> dict:
    """Somebody hides or waits at `at`. The compass shows only the neighbourhood."""
    e = eid(who) if who not in PETS else "a:" + who
    return {"k": "find", "ent": e, "hide": at, "at": {**at, "label": hint or at.get("label", "")}, "r": r, "text": text, **k}


def wait(text: str, hours: Optional[float] = None, hour: Optional[float] = None, evening: bool = False) -> dict:
    """hours = game hours from now, hour = until this time of day, evening = until people are free after work."""
    return {"k": "wait", "text": text, "hours": hours or 0.0, **({"hour": hour} if hour is not None else {}), **({"evening": True} if evening else {})}


def meet(n: int, text: str) -> dict:
    return {"k": "meet", "n": n, "text": text}


def friend(npc: str, min: int, text: str) -> dict:
    return {"k": "relation", "npc": npc, "min": min, "text": text}


def cook(item: str, text: str) -> dict:
    return {"k": "cook", "item": item, "text": text}


def interact(kinds: Any, n: int, text: str) -> dict:
    """Use n times any thing of these interact kinds (swing, telescope, fireplace, chess...) in the ordinary way."""
    return {"k": "interact", "kinds": [kinds] if isinstance(kinds, str) else list(kinds), "n": n, "text": text}


TEMPLATES: dict[str, dict] = {}
_BUILTIN = __name__


def _tup(v: Any) -> Optional[tuple]:
    return None if v is None else (v,) if isinstance(v, str) else tuple(v)


def quest(id: str, kind: str, title: str, *, hours: float = 24, weight: float = 1.0, cooldown: float = 20, coop: bool = False, players: int = 1,
          rep: int = 0, needs: Iterable[str] = (), season: Any = None, weather: Any = None, hour: Optional[tuple[float, float]] = None, weekend: Optional[bool] = None,
          snow: Optional[bool] = None, holiday: bool = False, event: Optional[str] = None, prep: Optional[Callable] = None) -> Callable:
    """All options are explained in docs/SCENARIOS.md. rep = reputation the player needs. prep(events) = make the world need it (dev/tests)."""
    def deco(fn: Callable) -> Callable:
        mod = fn.__module__
        if id in TEMPLATES and TEMPLATES[id]["mod"] != mod:
            raise ValueError(f"scenario id {id!r} is already used in {TEMPLATES[id]['mod']}")
        if kind not in ("daily", "social", "work", "event"):
            raise ValueError(f"{id}: unknown kind {kind!r}")
        t = dict(id=id, kind=kind, title=title, hours=hours, weight=weight, cooldown=cooldown, coop=coop or players > 1, players=players, rep=rep, needs=tuple(needs or ()),
                 season=_tup(season), weather=_tup(weather), hour=hour, weekend=weekend, snow=snow, holiday=holiday, event=event, prep=prep, make=fn, mod=mod,
                 shared=bool(event or prep), chore=mod == _BUILTIN)
        bad = [x for x in t["season"] or () if x not in SEASONS] + [x for x in t["weather"] or () if x not in WEATHER]
        if bad:
            raise ValueError(f"{id}: unknown {bad}")
        TEMPLATES[id] = t
        return fn
    return deco


def load_packs() -> dict[str, int]:
    """Import every module of packs/. A broken one is logged and skipped as a whole."""
    out: dict[str, int] = {}
    pkg = __name__.rpartition(".")[0] + ".packs"
    for f in sorted((f for d in importlib.import_module(pkg).__path__ for f in Path(d).glob("[!_]*.py")), key=lambda f: f.stem):
        mod = f"{pkg}.{f.stem}"
        try:
            importlib.import_module(mod)
        except Exception:
            log.exception("scenario pack %s is broken and skipped", f.stem)
            for t in [t for t, d in TEMPLATES.items() if d["mod"] == mod]:
                del TEMPLATES[t]
        out[f.stem] = sum(d["mod"] == mod for d in TEMPLATES.values())
    src = ""
    for t in TEMPLATES.values():                         # an unlock key must be given by somebody: it occurs outside of `needs` too
        if any(n.startswith("unlock:") for n in t["needs"]):
            src = src or "".join(f.read_text(encoding="utf8") for d in importlib.import_module(pkg).__path__ for f in Path(d).glob("*.py")) + Path(__file__).read_text(encoding="utf8")
    miss = [f"{t} needs {n}" for t, d in TEMPLATES.items() for n in d["needs"]
            if (f'"{n[7:]}"' not in src and f"'{n[7:]}'" not in src if n.startswith("unlock:") else n.split(":")[0] not in TEMPLATES)]
    if miss:
        log.error("scenarios that can never open: %s", miss)
    return out


# A template returns {g: giver, desc, steps, money, xp, rep, items?, refund?, unlock?, roles for texts...}.
# In texts: {g} name, {g:d} dative, {g:просил/просила} by gender; other roles by their key.

# == daily ===========================================================================
@quest("move_furniture", "daily", "Помочь перенести мебель", hours=30, weight=1.2, coop=True)
def _(c):
    g = c.who(giver=True)
    f = c.who(no=[g]) if g else None
    if not g or person(g) == person(f):
        return None
    a, b = c.pl.yard(person(g), 3), c.pl.yard(person(f), 3)
    if len(a) < 3 or len(b) < 3:
        return None
    return dict(g=g, f=f, h=c.pl.bname(person(f)), reward="large", likes=[f],
                desc="Отдаю мебель {f:d}, а спина уже не та. Стул, торшер и коробка стоят у моего крыльца — отнесёшь? {h}.",
                steps=[carry("moving_chair", a[:1], b[:1], "Перенести стул от дома {g:r} к дому {f:r}"),
                       carry("moving_lamp", a[1:2], b[1:2], "Перенести торшер"),
                       carry("moving_box", a[2:], b[2:], "Перенести коробку с вещами"),
                       talk(f, "Сказать {f:d}, что всё на месте", "Мебель от {g:r} у крыльца", "Вот это да, всё целое! Передай {g:d} спасибо, вечером занесу внутрь.",
                            fx=[["rel", g, f, 10], ["cond", person(f), 3]])])


def _groceries(c, f, title_no=None):
    g = "maria" if "maria" not in c.busy else None
    pt = c.pl.door("pub_shop")
    if not g or not f or not pt or not c.home(f):
        return None
    return dict(g=g, f=f, h=c.pl.bname(person(f)), reward="small", likes=[f],
                desc="{f} {f:заказал/заказала} продукты по телефону, а курьер занят. Пакет собран и ждёт у магазина. Отнесёшь? {h}.",
                steps=[pick([pt], "Взять пакет у магазина", "grocery_bag", "🛍️", "Взять пакет с продуктами"),
                       give(f, "grocery_bag", 1, "Отнести продукты: {f}, {h}", "Как раз к ужину! Спасибо, что не пришлось {f:самому/самой} тащить.",
                            fx=[["pantry", person(f), 4], ["money", f, "pub_shop", 45]])])


@quest("groceries_house8", "daily", "Продукты в дом №8", weight=1.0)
def _(c):
    return _groceries(c, "mikhail")


@quest("groceries_neighbour", "daily", "Доставить продукты")
def _(c):
    return _groceries(c, c.who(no=["maria", "mikhail"], age=(55, 200)))


@quest("lost_dog", "daily", "Пропала собака", hours=20, weight=3, event="lost_pet", prep=lambda ev: ev.start("lost_pet", species="dog"))
def _(c):
    return _lost_pet(c, "dog")


@quest("lost_cat", "daily", "Кошка не вернулась домой", hours=20, weight=3, event="lost_pet", prep=lambda ev: ev.start("lost_pet", species="cat"))
def _(c):
    return _lost_pet(c, "cat")


def _lost_pet(c, sp):
    e = c.event("lost_pet")
    if not e or PETS[e["pet"]][2] != sp:
        return None
    pet, g = e["pet"], PETS[e["pet"]][1]
    home = c.home(g)
    if g in c.busy or not home:
        return None
    return dict(g=g, p=pet, event=e["id"], reward="medium", where=e.get("hint", "за околицей"),
                desc="{p} {p:убежал/убежала} и не возвращается! {p:Его/Её} видели вот где: {where}. Помоги найти, места себе не нахожу.",
                steps=[{"k": "find", "ent": "a:" + pet, "at": {"x": e["x"], "y": e.get("y", 0), "z": e["z"], "label": e.get("hint", "")}, "r": 2.2, "text": "Найти {p:v}: {where}"},
                       escort(["a:" + pet], home, "Привести {p:v} домой: " + c.pl.bname(person(g)), 5.0),
                       talk(g, "Обрадовать {g:v}", "{p} снова дома!", "{p}! Комок счастья! Спасибо огромное, я уже весь двор {g:обошёл/обошла}.")])


@quest("broken_fence", "daily", "Починить забор", weight=2, prep=lambda ev: ev.break_thing("fence"))
def _(c):
    br = c.broken("fence")
    if not br:
        return None
    b = br[0]
    h = b.get("house")
    owner = next((i for i, r in RESIDENTS.items() if h and person(i) == h and r[1] >= 18), None)
    g = owner if owner and owner not in c.busy else c.who("khariton", "grigory", "timur", giver=True)
    if not g:
        return None
    return dict(g=g, reward="medium", unlock="skill_site", refund={"plank": 2, "nails": 4},
                desc="Забор повалило, доски торчат во все стороны. Нужны две доски и четыре гвоздя — в магазине есть. За материалы верну.",
                steps=[obtain("plank", 2, "Купить доски", par=True), obtain("nails", 4, "Купить гвозди", par=True),
                       work([_near(b)], "Починить забор", "Прибить доски", "hammer", 6, "🔨", use={"plank": 2, "nails": 4}, fix=b["id"]),
                       talk(g, "Сказать {g:d}, что забор стоит", "Забор снова целый", "Крепко! Теперь и ветер не страшен. Держи за труды.")])


def _near(b):
    return {"x": b["x"], "y": b["y"], "z": b["z"], "rotY": b.get("rotY", 0), "label": b.get("label", ""), "obj": b["id"]}


@quest("water_park", "daily", "Полить цветы в парке", weight=1.4, coop=True, season=("spring", "summer", "autumn"), weather=("sunny", "cloudy", "fog"))
def _(c):
    if c.weather in ("rain", "storm", "snow") or c.season == "winter":
        return None
    pts = c.beds(6, "poi_park")
    if not pts or "khariton" in c.busy:
        return None
    return dict(g="khariton", reward="small",
                desc="Дождя нет, клумбы сохнут, а у меня ещё весь парк не метён. Полей шесть клумб — лейку дам.",
                start=[["lend", "wateringcan", 1]],
                steps=[work(pts, "Полить клумбы", "Полить цветы", "water", 3.5, "💧", state={"watered": True}),
                       talk("khariton", "Вернуть лейку Харитону", "Все клумбы политы", "Гляди, как головы подняли! Доброе дело сделано.", fx=[["back", "wateringcan", 1]])])


@quest("buy_groceries", "daily", "Купить продукты", weight=1.3)
def _(c):
    g = c.who(giver=True, no=["maria"])
    if not g:
        return None
    pool = [i for i in ("bread", "milk", "egg", "potato", "cheese", "apple", "carrot", "butter", "flour", "onion") if c.eco.stock["pub_shop"].get(i, 0) >= 6]
    if len(pool) < 3:
        return None
    l = {i: n for i, n in zip(c.rng.sample(pool, 3), (1, 2, 3))}
    return dict(g=g, reward="tiny", refund=l,
                desc="Затеяно большое дело на кухне, а в шкафу пусто. Купишь кое-что в магазине? Деньги отдам сразу, как принесёшь.",
                steps=[obtain(i, n, "Купить: {item}", par=True) for i, n in l.items()] +
                      [give(g, i, n, "Отдать {g:d}: {item}", "То, что нужно!", par=True) for i, n in l.items()])


@quest("parcel", "daily", "Доставить посылку", weight=1.4)
def _(c):
    g = c.who("ksenia", "yakov", giver=True)
    f = c.who(no=["ksenia", "yakov"])
    pt = c.pl.door("pub_post")
    if not g or not f or not pt:
        return None
    return dict(g=g, f=f, h=c.pl.bname(person(f)), reward="small", likes=[f],
                desc="Посылка для {f:r} лежит уже второй день, а у меня полная сумка писем. Забери её у почты и передай лично в руки. {h}.",
                steps=[pick([pt], "Забрать посылку у почты", "parcel", "📦", "Взять посылку"),
                       give(f, "parcel", 1, "Передать посылку: {f}, {h}", "Наконец-то! Я {f:ждал/ждала} её с прошлой недели.")])


@quest("help_elder", "daily", "Помочь пожилому соседу", weight=1.3)
def _(c):
    g = c.who(age=(60, 200), giver=True)
    h = c.home(g)
    well = [p for p in c.pl.props.get("well", ()) if c.pl.local(p)]
    if not g or not h:
        return None
    y = c.pl.yard(person(g), 2)
    src = c.pl.pt(well[0]["x"], well[0]["z"] + 1.5, "Колодец", 3) if well else c.pl.door("pub_shop")
    if len(y) < 2 or not src:
        return None
    return dict(g=g, reward="small", refund={"vitamins": 1},
                desc="Годы берут своё, милый человек. Принеси мне ведро воды, подмети дорожку у дома да купи витамины в аптеке — я потом сочтусь.",
                steps=[work([src], "Набрать ведро воды", "Набрать воды", "water", 4, "🪣", gives="water"),
                       work(y, "Подмести дорожку у дома", "Подмести", "sweep", 4, "🧹"),
                       obtain("vitamins", 1, "Купить витамины в клинике"),
                       give(g, "vitamins", 1, "Отнести витамины: {g}", "Вот спасибо! Садись, расскажу, как наш квартал строился… Ну ладно, беги.", fx=[["rel_p", g, 8]])])


@quest("lost_keys", "daily", "Потерянные ключи", weight=1.2)
def _(c):
    g = c.who(giver=True)
    l = [c.rng.choice(p) for p in (c.spread(i, 1) for i in ("poi_park", "poi_plaza", "poi_lake", "poi_garden", "poi_beach")) if p]
    if not g or len(l) < 2:
        return None
    c.rng.shuffle(l)
    real, wrong = l[0], l[1]
    return dict(g=g, a=wrong["label"], b=real["label"], reward="small",
                desc="Ключи от дома пропали! С утра я {g:ходил/ходила} двумя дорогами: {a}, потом {b}. Посмотришь? Мне отойти нельзя.",
                steps=[goto(wrong, "Осмотреть место: {a}", 5), pick([real], "Поискать дальше: {b}", "keys", "🔑", "Поднять ключи"),
                       give(g, "keys", 1, "Вернуть ключи {g:d}", "Мои! И брелок цел. Больше не выпущу из рук.")])


@quest("fix_lamp", "daily", "Починить уличный фонарь", weight=2, prep=lambda ev: ev.break_thing("lamp"))
def _(c):
    br = c.broken("lamp")
    g = c.who("roman", "boris", "igor", giver=True)
    if not br or not g:
        return None
    b = br[0]
    return dict(g=g, reward="medium", refund={"bulb": 1}, unlock="skill_hall",
                desc="Фонарь погас, ночью на той улице глаз выколи. Купи лампочку и замени, пожалуйста: казна оплатит.",
                payer="treasury",
                steps=[obtain("bulb", 1, "Купить лампочку"),
                       work([_near(b)], "Заменить лампочку в фонаре", "Заменить лампочку", "repair", 6, "💡", use={"bulb": 1}, fix=b["id"])])


@quest("park_litter", "daily", "Чистый парк", weight=1.1, coop=True)
def _(c):
    where = c.rng.choice(["poi_park", "poi_beach", "poi_playground", "poi_plaza"])
    pts = c.spread(where, 6)
    bins = c.pl.props.get("bin")
    if not pts or "khariton" in c.busy or not bins:
        return None
    p0 = pts[0]
    b = min(bins, key=lambda b: math.hypot(b["x"] - p0["x"], b["z"] - p0["z"]))
    bp = c.pl.thing(b["id"])
    if not bp:
        return None
    return dict(g="khariton", w=pts[0]["label"], reward="small", payer="treasury",
                desc="После выходных там фантики да бутылки. Собери мусор и донеси до урны. Место: {w}.",
                steps=[pick(pts, "Собрать мусор: {w}", "litter", "🗑️", "Поднять мусор"),
                       work([dict(bp, label="Урна")], "Выбросить всё в урну", "Выбросить мусор", "pickup", 1.5, "🗑️", use={"litter": 6})])


@quest("laundry_rain", "daily", "Бельё под дождём", hours=6, weight=4, event="rain_help", prep=lambda ev: ev.start("rain_help"))
def _(c):
    e = c.event("rain_help")
    if not e or e["npc"] in c.busy:
        return None
    y = c.pl.yard(person(e["npc"]), 3)
    if len(y) < 3:
        return None
    return dict(g=e["npc"], event=e["id"], reward="small",
                desc="Ливень, а у меня бельё во дворе! Помоги снять, пока совсем не промокло!",
                steps=[pick(y, "Снять бельё у дома {g:r}", "laundry", "👕", "Снять бельё"),
                       give(e["npc"], "laundry", 3, "Отдать бельё {g:d}", "Почти сухое! Вот это выручка. Бегом под крышу!")])


@quest("snow_paths", "daily", "Расчистить снег", weight=3, coop=True, snow=True)
def _(c):
    if c.snow < 0.3 and c.weather != "snow":
        return None
    g = c.who(age=(55, 200), giver=True)
    pts = c.pl.yard(person(g), 4, 5) if g else []
    if len(pts) < 4:
        return None
    return dict(g=g, reward="small", items={"cocoa": 1},
                desc="Замело так, что калитку не открыть. Расчисти дорожку, а я пока какао сварю.",
                steps=[work(pts, "Расчистить дорожку у дома {g:r}", "Расчистить снег", "sweep", 4, "❄️"),
                       talk(g, "Постучаться к {g:d}", "Дорожка чистая!", "Вот теперь и в гости звать не стыдно. Держи какао, пока горячее.")])


@quest("firewood", "daily", "Дрова для печки", weight=2.2, season="winter")
def _(c):
    if c.season != "winter" and c.weather not in ("snow", "storm"):
        return None
    g = c.who(age=(55, 200), giver=True)
    y = c.pl.yard(person(g), 2, 4) if g else []
    if len(y) < 2:
        return None
    return dict(g=g, h=c.pl.bname(person(g)), reward="small", refund={"wood": 4}, items={"tea": 1},
                desc="Печка остывает, а поленница пустая. Купи четыре вязанки дров и наколи помельче у крыльца. {h}.",
                steps=[obtain("wood", 4, "Купить дрова в магазине"), work(y, "Наколоть дрова у дома {g:r}", "Наколоть дрова", "hammer", 5, "🪵", use={"wood": 2}),
                       talk(g, "Сказать {g:d}, что дрова готовы", "Дрова у крыльца", "Слышишь, как затрещало? Вот оно, счастье. Держи чай, согрейся.")])


@quest("snowman", "daily", "Слепить снеговика", weight=2.2, coop=True, cooldown=30, snow=True)
def _(c):
    if c.snow < 0.3:
        return None
    g = c.who(age=(5, 15), giver=True)
    pts = c.spread("poi_playground", 4)
    if not g or not pts:
        return None
    at, oid = pts[0], f"build:{c.qs.seq + 1}"
    return dict(g=g, reward="tiny", likes=[g], refund={"carrot": 1}, payer="treasury",
                desc="Давай слепим самого большого снеговика! Я уже {g:выбрал/выбрала} место на детской площадке. Только нужна морковка для носа!",
                steps=[obtain("carrot", 1, "Купить морковку для носа"), work(pts[1:], "Скатать три снежных кома", "Скатать ком", "dig", 4, "⛄"),
                       work([dict(at, obj=oid)], "Собрать снеговика", "Собрать снеговика", "sweep", 5, "⛄", use={"carrot": 1},
                            state={"build": "snowman", "stage": 3, "stages": 3}, state_pos=True),
                       talk(g, "Показать {g:d}", "Смотри, какой вышел!", "Ого-о-о! Он выше папы! Назову его Пломбир.")])


@quest("rake_leaves", "daily", "Листопад", weight=2.2, coop=True, season="autumn")
def _(c):
    if c.season != "autumn" or "khariton" in c.busy:
        return None
    pts = c.spread("poi_park", 5)
    return pts and dict(g="khariton", reward="small", payer="treasury",
                        desc="Красиво, да только дорожек не видно. Сгреби листья в пять куч.",
                        steps=[work(pts, "Сгрести листья в парке", "Сгрести листья", "sweep", 4, "🍂")])


@quest("sick_neighbour", "daily", "Лекарство для больного", weight=2, hours=14, event="sick_day", prep=lambda ev: ev.start("sick_day"))
def _(c):
    f = next((n.id for n in all_npcs(c.sim) if getattr(n, "ill", False) or activity_of(n)[0] in ("ill", "sick")), None)
    e = c.event("sick_day")
    f = f or (e and e["npc"])
    g = c.who("anna", "svetlana", giver=True, no=[f])
    if not f or not g:
        return None
    return dict(g=g, f=f, event=e and e["id"], h=c.pl.bname(person(f)), reward="small", likes=[f], refund={"syrup": 1},
                desc="{f} лежит с температурой, а у нас приём до вечера. Купи сироп в нашей аптеке и отнеси. {h}.",
                steps=[obtain("syrup", 1, "Взять сироп в аптеке клиники"),
                       give(f, "syrup", 1, "Отнести сироп: {f}, {h}", "Горло как наждак… Спасибо. Уже от заботы легче.", fx=[["heal", f]])])


@quest("library_book", "daily", "Просроченная книга")
def _(c):
    g = "tsvetana" if "tsvetana" not in c.busy else None
    f = c.who(no=["tsvetana"], age=(10, 200))
    if not g or not f:
        return None
    return dict(g=g, f=f, reward="tiny",
                desc="{f} держит «Сказки старого леса» третий месяц. Сходи, пожалуйста, забери: у меня очередь из читателей.",
                steps=[talk(f, "Забрать книгу: {f}", "Цветана ждёт книгу", "Ой, стыдно-то как! Вот она, цела. Я просто {f:перечитывал/перечитывала}.", fx=[["give", "library_book", 1]]),
                       give(g, "library_book", 1, "Вернуть книгу Цветане", "Спасибо! А тебе — вот эта, в подарок: у нас два экземпляра.")],
                items={"book": 1})


@quest("cook_for_friend", "daily", "Горячий обед", weight=0.9)
def _(c):
    g = c.who(giver=True, no=["egor", "nina", "lidia"])
    r = c.rng.choice(["omelette", "sandwich", "salad", "baked_potato", "porridge"])
    if not g:
        return None
    return dict(g=g, dish=r, reward="small", refund=dict(c.eco.recipes[r]["ingredients"]),
                desc="Дел невпроворот, поесть некогда. Приготовь мне что-нибудь домашнее: {dish}. Продукты есть в магазине.",
                steps=[{"k": "cook", "item": r, "text": "Приготовить на своей кухне: {dish}"},
                       give(g, r, 1, "Угостить {g:v}", "Пахнет как в детстве. Вкуснотища!")])


# == social ==========================================================================
@quest("meet_five", "social", "Познакомиться с соседями", weight=1.0, cooldown=60)
def _(c):
    g = c.who("emma", "igor", "maria", "petr", giver=True)
    return g and dict(g=g, reward="small",
                      desc="Человек без знакомых в городе как дом без окон. Поговори с пятью разными жителями и возвращайся: расскажешь.",
                      steps=[{"k": "meet", "n": 5, "text": "Поговорить с разными жителями"},
                             talk(g, "Рассказать {g:d}", "Пять новых знакомых за день!", "Ну вот, теперь ты свой. Здесь двери открывают тем, кого знают в лицо.")])


@quest("reconcile", "social", "Помирить соседей", weight=1.6, hours=36, prep=lambda ev: ev.make_quarrel())
def _(c):
    pairs = [(a, b) for a in RESIDENTS for b in RESIDENTS if a < b and RESIDENTS[a][1] >= 18 and RESIDENTS[b][1] >= 18 and c.rel(a, b) <= -20]
    if not pairs:
        return None
    a, b = c.rng.choice(pairs)
    g = c.who(giver=True, no=[a, b])
    pl = c.poi("poi_park", "poi_plaza")
    if not g or not pl:
        return None
    return dict(g=g, a=a, b=b, w=pl["label"], reward="small", likes=[a, b],
                desc="{a} и {b} опять в ссоре, на улице друг друга обходят. Может, хоть ты их помиришь? Послушай обоих и приведи на разговор.",
                steps=[talk(a, "Выслушать: {a}", "Что случилось у вас с {b:t}?", "Да слово за слово… Если {b} {b:попросил/попросила} бы прощения, я бы не {a:держал/держала} зла."),
                       talk(b, "Выслушать: {b}", "Что случилось у вас с {a:t}?", "Я и {b:сам не рад/сама не рада} этой ссоре. Но {a} даже не здоровается! Вот, передай записку.", fx=[["give", "letter", 1]]),
                       give(a, "letter", 1, "Передать записку: {a}", "Хм. «Прости, погорячились оба». Ладно. Веди, поговорим по-человечески."),
                       {"k": "escort", "ents": ["n:" + a], "toent": "n:" + b, "to": pl, "r": 5.0, "text": "Привести {a:v} к {b:d}", "fx": [["peace", a, b]]},
                       talk(g, "Рассказать {g:d}", "{a} и {b} помирились", "Неужели! В нашем переулке сразу теплее стало.")])


@quest("party", "social", "Устроить вечеринку", weight=1.0, hours=40, cooldown=48)
def _(c):
    g = c.who("maria", "maxim", "darya", "polina", "kirill", giver=True)
    pl = c.poi("poi_park", "poi_plaza")
    if not g or not pl:
        return None
    return dict(g=g, w=pl["label"], reward="large", refund={"cookies": 2, "juice": 2},
                desc="Давно у нас не веселились! Зови хотя бы четверых, купи печенья и сока, а место есть: {w}. Музыка за мной.",
                steps=[{"k": "invite", "n": 4, "say": "Приходи на вечеринку!", "text": "Пригласить жителей на вечеринку"},
                       obtain("cookies", 2, "Купить печенье", par=True), obtain("juice", 2, "Купить сок", par=True),
                       work([pl], "Накрыть стол: {w}", "Накрыть стол", "wash", 4, "🎉", use={"cookies": 2, "juice": 2}),
                       {"k": "wait", "evening": True, "text": "Дождаться вечера: гости соберутся после работы, к 18:00"},
                       {"k": "party", "at": pl, "hours": 3.0, "min": 3, "need": 0.5, "text": "Провести вечеринку с гостями"}])


@quest("invite_feast", "social", "Позвать соседей на пир", weight=1.0, hours=30)
def _(c):
    g = c.who("leonid", "nina", "maria", "emma", "yulia", giver=True)
    pl = c.pl.yard(person(g), 1, 6) if g else None
    if not pl:
        return None
    return dict(g=g, h=c.pl.bname(person(g)), reward="small",
                desc="Стол ломится, а едоков мало. Обойди соседей, позови троих ко мне на угощение и приходи тоже! {h}.",
                steps=[{"k": "invite", "n": 3, "say": "{g} зовёт на угощение!", "text": "Пригласить соседей к {g:d}", "no": [g]},
                       talk(g, "Сообщить {g:d}, кто придёт", "Трое точно придут", "Тогда разливаю! Оставайся с нами."),
                       {"k": "wait", "evening": True, "text": "Дождаться вечера: стол накроют к 18:00"},
                       {"k": "party", "at": pl[0], "hours": 2.5, "min": 2, "need": 0.4, "host": g, "text": "Посидеть на угощении у {g:r}"}],
                items={"pie_apple": 1})


@quest("help_newcomer", "social", "Показать город новичку", weight=4, hours=16, event="visitor", prep=lambda ev: ev.start("visitor"))
def _(c):
    e = c.event("visitor")
    if not e or "emma" in c.busy:
        return None
    v = e["npc"]
    stops = [p for p in (c.pl.door("pub_shop"), c.poi("poi_plaza"), c.poi("poi_park", "poi_lake")) if p]
    if len(stops) < 3 or npc_of(c.sim, v) is None:
        return None
    return dict(g="emma", v=e["name"], event=e["id"], reward="medium", likes=[v],
                desc="В гостинице новый постоялец — {v}. Города не знает, ходит кругами. Проведёшь? Магазин, площадь и парк.",
                steps=[talk(v, "Познакомиться: {v}", "Пойдём, покажу город", "Правда? Как здорово! Иду за вами."),
                       escort(["n:" + v], stops[0], "Показать: " + stops[0]["label"], 7), escort(["n:" + v], stops[1], "Показать: " + stops[1]["label"], 7),
                       escort(["n:" + v], stops[2], "Показать: " + stops[2]["label"], 7),
                       talk(v, "Попрощаться", "Ну как вам у нас?", "Чудесно! Кажется, я останусь подольше.", fx=[["event", e["id"]]])])


@quest("befriend", "social", "Подружиться", weight=1.1, hours=72, cooldown=30)
def _(c):
    g = c.who(giver=True)
    f = c.who(no=[g] if g else [], age=(16, 200))
    if not g or not f:
        return None
    return dict(g=g, f=f, reward="small",
                desc="{f} в последнее время {f:один/одна} да {f:один/одна}. Подружись с {f:t}: поговори, подари что-нибудь от души. Хорошему человеку нужен хороший друг.",
                steps=[{"k": "relation", "npc": f, "min": 30, "text": "Стать другом: {f}"},
                       talk(g, "Рассказать {g:d}", "Мы с {f:t} теперь друзья", "Вижу-вижу: и улыбка другая, и шаг веселее. Спасибо тебе.")])


@quest("birthday_gift", "social", "Подарок имениннику", weight=2.5, hours=20, event="birthday", prep=lambda ev: ev.start("birthday"))
def _(c):
    e = c.event("birthday")
    if not e:
        return None
    f = e["npc"]
    g = c.who(giver=True, no=[f])
    if not g:
        return None
    gift = c.rng.choice(["bouquet", "candy_box", "book", "toy_bear"])
    return dict(g=g, f=f, event=e["id"], gift=gift, reward="small", likes=[f], refund={gift: 1},
                desc="Сегодня день рождения у {f:r}! Купи подарок ({gift}) и поздравь от нас двоих, я до вечера {g:занят/занята}.",
                steps=[obtain(gift, 1, "Купить подарок: {item}"),
                       give(f, gift, 1, "Поздравить: {f}", "Мне?! Какая прелесть! Приходи на торт!", fx=[["rel", g, f, 8], ["rel_p", f, 10]])])


@quest("secret_letter", "social", "Тайное письмо", cooldown=40)
def _(c):
    g = c.who(giver=True, age=(18, 45))
    if not g:
        return None
    f = c.who(age=(18, 45), no=[i for i in RESIDENTS if (i in FEMALE) == (g in FEMALE) or RESIDENTS[i][2] == RESIDENTS[g][2]])
    if not f:
        return None
    return dict(g=g, f=f, reward="small",
                desc="Только никому! Передай это письмо {f:d}. Скажешь, что от друга. И… дождись ответа, ладно?",
                start=[["give", "letter", 1]],
                steps=[give(f, "letter", 1, "Тихо передать письмо: {f}", "От друга? Почерк знакомый… Скажи: завтра у фонтана. И розу передай.", fx=[["give", "rose", 1], ["rel", g, f, 12]]),
                       give(g, "rose", 1, "Передать ответ: {g}", "У фонтана?! Роза?! Я сейчас взлечу. Спасибо тебе!")])


@quest("old_stories", "social", "Истории старожилов", cooldown=60)
def _(c):
    g = c.who("tsvetana", "vera", giver=True)
    o = c.some(3, age=(58, 200))
    if not g or len(o) < 3:
        return None
    lines = ["Мост через реку мы ставили всей улицей, за одно лето. Зимой он впервые запел под ветром.",
             "На месте площади росла яблоня. Старая, кривая, а яблоки — как мёд. Её косточки по всем садам разошлись.",
             "Помню, как зажгли первый фонарь. Дети хлопали, а старики крестились. Теперь и я в стариках."]
    return dict(g=g, a=o[0], b=o[1], d=o[2], reward="small",
                desc="Собираю книгу о нашем квартале. Поговори с тремя старожилами и запомни их истории, а я запишу.",
                steps=[talk(i, "Послушать историю: {%s}" % k, "Расскажите о Старом квартале", l, par=n > 0) for n, (i, k, l) in enumerate(zip(o, "abd", lines))] +
                      [talk(g, "Пересказать истории {g:d}", "Слушайте, что мне рассказали", "Чудо! Глава готова, и твоё имя будет в благодарностях.")])


@quest("concert_crowd", "social", "Публика для концерта", weight=2.5, hours=14, event="concert", prep=lambda ev: ev.start("concert"))
def _(c):
    e = c.event("concert")
    if not e or "maxim" in c.busy:
        return None
    pl = {"x": e["x"], "y": e["y"], "z": e["z"], "label": e["where"]}
    return dict(g="maxim", event=e["id"], w=e["where"], reward="small",
                desc="Сегодня играю, а вдруг никто не придёт? Позови троих и приходи послушать! Место: {w}.",
                steps=[{"k": "invite", "n": 3, "say": "Сегодня концерт Максима!", "text": "Позвать слушателей на концерт", "no": ["maxim"], "ev": e["id"]},
                       {"k": "attend", "event": e["id"], "at": pl, "need": 0.4, "text": "Послушать концерт: {w}"}])


@quest("walk_child", "social", "Проводить ребёнка", weight=1.2, hours=10)
def _(c):
    kid = c.who(age=(5, 11))
    if not kid or not 8 <= c.hour <= 17:
        return None
    parent = next((i for i, r in RESIDENTS.items() if r[2] == RESIDENTS[kid][2] and r[1] >= 18), None)
    to = c.poi("poi_playground")
    if not parent or parent in c.busy or not to:
        return None
    return dict(g=parent, k=kid, reward="small", likes=[kid],
                desc="{k} просится на детскую площадку, а мне не вырваться. Проводишь? Только за руку через дорогу!",
                steps=[talk(kid, "Позвать {k:v}", "Идём на площадку?", "Ура! Только не беги, у меня шнурок!"),
                       escort(["n:" + kid], to, "Проводить {k:v} на детскую площадку", 7),
                       talk(parent, "Успокоить {g:v}", "{k} уже на площадке", "Спасибо, хоть чай допью спокойно.")])


@quest("chess_partner", "social", "Партия в шахматы", cooldown=30)
def _(c):
    pl = c.poi("poi_chess")
    if not pl or "fedor" in c.busy or not 9 <= c.hour <= 19 or c.weather in ("rain", "storm", "snow"):
        return None
    return dict(g="fedor", reward="tiny",
                desc="Старые соперники разъехались, а доска скучает. Сыграем? Пойдём со мной к столикам, только не подыгрывай старику.",
                steps=[escort(["n:fedor"], pl, "Дойти с Фёдором до шахматных столиков", 6),
                       work([pl], "Сыграть партию", "Сыграть партию", "chess", 12, "♟️", fx=[["rel_p", "fedor", 12]]),
                       talk("fedor", "Поговорить после партии", "Хорошая партия!", "Мат в четыре хода мы оба проглядели, но характер есть. Заходи ещё!")])


# == work ============================================================================
@quest("deliver_goods", "work", "Доставить товар в магазин", weight=1.3, coop=True)
def _(c):
    g = c.who("leonid", "yulia", giver=True)
    a, b = c.pl.yard("pub_farm", 3), c.pl.yard("pub_shop", 3)
    if not g or len(a) < 3 or len(b) < 3:
        return None
    return dict(g=g, reward="large", unlock="skill_farm", payer="pub_farm",
                desc="Три ящика овощей обещаны магазину, а фургон в ремонте. Отнеси по одному, они у ворот фермы.",
                steps=[carry("goods_crate", a, b, "Отнести ящики с фермы к магазину"),
                       talk("maria", "Сдать товар Марии", "Ящики с фермы у дверей", "Свежайшие! Сейчас расставлю по полкам.", fx=[["restock", "pub_farm", "pub_shop"]])])


@quest("repair_car", "work", "Починить машину", weight=3, hours=16, event="car_breakdown", prep=lambda ev: ev.start("car_breakdown"))
def _(c):
    e = c.event("car_breakdown")
    g = c.who("alexander", "kirill", giver=True)
    if not e or not g:
        return None
    o = e["npc"]
    at = {"x": e["x"], "y": e["y"], "z": e["z"], "rotY": e.get("rotY", 0), "label": "Сломанная машина", "obj": e["obj"]}
    return dict(g=g, o=o, event=e["id"], reward="large", likes=[o], refund={"car_part": 1}, unlock="skill_garage", payer=o,
                desc="У {o:r} заглохла машина прямо на улице, а у меня на подъёмнике другая. Возьми у нас запчасть, почини на месте. Справишься!",
                steps=[goto(at, "Осмотреть машину {o:r}", 4), obtain("car_part", 1, "Купить запчасть в автомастерской"),
                       work([at], "Починить машину", "Чинить двигатель", "repair", 9, "🔧", use={"car_part": 1}, fix=e["obj"]),
                       talk(o, "Обрадовать {o:v}", "Машина на ходу", "Урчит как котёнок! С меня причитается.")])


@quest("build_object", "work", "Построить скамейку", weight=1.0, hours=48, cooldown=40, coop=True)
def _(c):
    g = c.who("timur", "grigory", "khariton", giver=True)
    spots = c.spread("poi_garden", 1) or c.spread("poi_park", 1)
    if not g or not spots:
        return None
    at = spots[0]
    oid = f"build:{c.qs.seq + 1}"
    what, model = c.rng.choice([("скамейка", "bench"), ("скворечник", "birdhouse"), ("клумба", "garden_bed")])
    st = lambda i: dict(at, obj=oid)
    s = lambda i: {"build": model, "stage": i, "stages": 3, "x": at["x"], "y": at["y"], "z": at["z"], "rotY": at.get("rotY", 0)}
    return dict(g=g, o=what, w=at["label"], reward="huge", payer="treasury", refund={"plank": 4, "nails": 6, "paint": 1}, unlock="skill_site",
                title="Построить: " + what,
                desc="Городу не хватает уюта. Соберём своими руками: {o}. Нужны доски, гвозди и краска, остальному научу. Место: {w}.",
                steps=[obtain("plank", 4, "Купить доски", par=True), obtain("nails", 6, "Купить гвозди", par=True), obtain("paint", 1, "Купить краску", par=True),
                       work([st(1)], "Этап 1: распилить доски и поставить основу", "Поставить основу", "saw", 6, "🪚", use={"plank": 2}, state=s(1)),
                       work([st(2)], "Этап 2: собрать на гвозди", "Сколотить", "hammer", 6, "🔨", use={"plank": 2, "nails": 6}, state=s(2)),
                       {"k": "wait", "hours": 0.25, "text": "Дождаться, пока схватится клей"},
                       work([st(3)], "Этап 3: покрасить", "Покрасить", "paint", 6, "🎨", use={"paint": 1}, state=s(3)),
                       talk(g, "Показать работу {g:d}", "Готово, принимайте!", "Ровно, крепко, с душой. Теперь это часть города.")])


@quest("shop_order", "work", "Выполнить заказ кафе", weight=1.2)
def _(c):
    g = c.who("egor", "darya", giver=True)
    pool = [i for i in ("egg", "potato", "tomato", "milk", "carrot", "cabbage", "onion") if c.eco.stock["pub_farm"].get(i, 0) + c.eco.stock["pub_shop"].get(i, 0) > 12]
    if not g or len(pool) < 2:
        return None
    a, b = c.rng.sample(pool, 2)
    l = {a: 4, b: 3}
    return dict(g=g, reward="medium", refund=l, payer="pub_cafe", unlock="skill_cafe",
                desc="Кухня кипит, а кладовая пустая! Привези с фермы или из магазина всё по списку, кафе оплатит с наценкой за скорость.",
                steps=[obtain(i, n, "Достать: {item}", par=True) for i, n in l.items()] +
                      [give(g, i, n, "Сдать на кухню: {item}", "Отлично, прямо в кастрюлю!", par=True) for i, n in l.items()])


@quest("harvest", "work", "Собрать урожай", weight=1.5, coop=True, season=("spring", "summer", "autumn"))
def _(c):
    g = c.who("leonid", "yulia", giver=True)
    if not g or c.season == "winter":
        return None
    pts = c.spread("poi_field", 8)
    veg = c.rng.choice(["carrot", "potato", "tomato", "cabbage"])
    return pts and dict(g=g, veg=veg, reward="medium", unlock="skill_farm", payer="pub_farm",
                        desc="Поспело всё разом, рук не хватает. Собери восемь кустов ({veg}) и сдай мне у фермы. Пару себе оставь, заслуженно.",
                        steps=[work(pts, "Собрать урожай на поле", "Выкопать", "dig", 2.5, "🧺", gives=veg, gives_n=2),
                               give(g, veg, 14, "Сдать урожай: {item}", "Богатый год! Весь город накормим.", fx=[["stock", "pub_farm", veg, 14]])])


@quest("deliver_tools", "work", "Отнести инструменты")
def _(c):
    g = c.who("alexander", "kirill", giver=True)
    f = c.who("timur", "grigory")
    pt = c.pl.door("pub_garage")
    if not g or not f or not pt:
        return None
    return dict(g=g, f=f, reward="small", likes=[f],
                desc="Наточили и смазали инструмент для стройки. {f} уже дважды {f:звонил/звонила}. Ящик у мастерской, отнесёшь?",
                steps=[pick([pt], "Взять ящик у автомастерской", "borrowed_tools", "🧰", "Взять инструменты"),
                       give(f, "borrowed_tools", 1, "Отдать инструменты: {f}", "Вот теперь дело пойдёт! Голыми руками балку не подгонишь.")])


@quest("help_site", "work", "Помочь на стройке", weight=1.2, coop=True)
def _(c):
    g = c.who("grigory", "timur", giver=True)
    pts = c.spread("poi_site", 6)
    if not g or not pts:
        return None
    return dict(g=g, reward="large", payer="treasury", unlock="skill_site",
                desc="Дом сам себя не построит. Перенеси кирпичи к стене, а потом поработай молотком там, где отмечено.",
                steps=[carry("goods_crate", [pts[0], pts[0]], [pts[1], pts[1]], "Перенести кирпичи к стене", label="Кирпичи"),
                       work(pts[2:], "Забить гвозди в каркас", "Забить гвозди", "hammer", 5, "🔨", fx=[["site", 4]]),
                       talk(g, "Доложить: {g}", "Смена закрыта", "Хорошая работа, без брака. Приходи ещё, каркас растёт на глазах.")])


@quest("mail_round", "work", "Разнести почту", weight=1.2)
def _(c):
    g = c.who("ksenia", "yakov", giver=True)
    l = c.some(5, no=["ksenia", "yakov"])
    pts = [p for p in (c.home(i) for i in l) if p]
    if not g or len(pts) < 5:
        return None
    return dict(g=g, reward="medium", unlock="skill_post", payer="treasury",
                desc="Пять писем, пять домов, и все сегодня. Адреса я {g:отметил/отметила} на карте, опусти каждое у двери.",
                start=[["give", "letter", 5]],
                steps=[work(pts, "Разнести письма по домам", "Опустить письмо", "pickup", 1.2, "✉️", use={"letter": 1}, delivered="letter")])


@quest("shift", "work", "Подработка", weight=1.2)
def _(c):
    b, g = c.rng.choice([("pub_shop", "maria"), ("pub_cafe", "egor"), ("pub_bakery", "nina"), ("pub_garage", "alexander"), ("pub_farm", "leonid"), ("pub_flowers", "polina"), ("pub_post", "ksenia")])
    at = c.pl.door(b)
    if g in c.busy or not at or not c.qs.has_station(b):
        return None
    return dict(g=g, b=at["label"], reward="small", unlock="skill_" + b[4:], payer=b if b != "pub_post" else "treasury",
                desc="Рук не хватает. Поработай у нас хотя бы час — плата по часам, а за выручку сверху добавлю. Место: {b}.",
                steps=[{"k": "work", "building": b, "min": 60, "at": at, "text": "Отработать час: {b}"}])


@quest("fish_order", "work", "Рыба для кафе", weight=1.1, hours=30)
def _(c):
    pts = c.spread("poi_pier", 3, 5) or c.spread("poi_lake", 3)
    if "egor" in c.busy or not pts or c.weather == "storm":
        return None
    return dict(g="egor", reward="medium", payer="pub_cafe",
                desc="В меню уха, а рыбы ни хвоста. Налови три рыбины: у пирса клюёт. Удочку возьми мою.",
                start=[["lend", "rod", 1]],
                steps=[work(pts, "Наловить рыбы у воды", "Закинуть удочку", "fish", 9, "🎣", gives="fish_raw"),
                       give("egor", "fish_raw", 3, "Отнести рыбу Егору", "Свежая, аж хвостом бьёт! Вечером заходи на уху.", fx=[["stock", "pub_cafe", "fried_fish", 4], ["back", "rod", 1]])])


@quest("plant_trees", "work", "Посадить саженцы", weight=0.9, cooldown=50, coop=True, season=("spring", "summer", "autumn"))
def _(c):
    if "khariton" in c.busy or c.season == "winter":
        return None
    pts = c.spread("poi_garden", 4) or c.spread("poi_park", 4)
    if not pts:
        return None
    n = c.qs.seq + 1
    for i, p in enumerate(pts):
        p["obj"] = f"plant:{n}:{i}"
    return dict(g="khariton", w=pts[0]["label"], reward="medium", payer="treasury",
                desc="Кто сажает дерево, тот живёт дважды. Четыре саженца готовы, лунки отмечены. Посади и сразу полей. Место: {w}.",
                steps=[work(pts, "Посадить саженцы", "Посадить", "dig", 4, "🌱", state={"plant": "sapling"}, state_pos=True),
                       work(pts, "Полить саженцы", "Полить", "water", 3, "💧", state={"watered": True})])


@quest("flower_delivery", "work", "Букет на заказ")
def _(c):
    f = c.who(no=["polina"])
    pt = c.pl.door("pub_flowers")
    if "polina" in c.busy or not pt or not f:
        return None
    return dict(g="polina", f=f, h=c.pl.bname(person(f)), reward="small", likes=[f], unlock="skill_flowers",
                desc="Букет для {f:r} готов, отправитель просил не называть себя. Отнеси, пока свежий! {h}.",
                steps=[pick([pt], "Взять букет у цветочной лавки", "bouquet", "💐", "Взять букет"),
                       give(f, "bouquet", 1, "Вручить букет: {f}, {h}", "Мне? От кого? Молчишь… Ну хоть улыбнись за него!")])


# == events ==========================================================================
@quest("lost_wallet", "event", "Потерянный кошелёк", weight=3, hours=16, event="lost_wallet", prep=lambda ev: ev.start("lost_wallet"))
def _(c):
    e = c.event("lost_wallet")
    if not e or e["npc"] in c.busy:
        return None
    return dict(g=e["npc"], event=e["id"], w=e["where"], money=max(15, e["money"] // 4), xp=30, rep=4,
                desc="Кошелёк выпал где-то по дороге, а там почти вся получка! Последний раз я {g:платил/платила} вот где: {w}.",
                steps=[pick([{"x": e["x"], "y": e["y"], "z": e["z"], "label": e["where"]}], "Найти кошелёк: {w}", "wallet", "👛", "Поднять кошелёк"),
                       give(e["npc"], "wallet", 1, "Вернуть кошелёк {g:d}", "И деньги все на месте! Честных людей видно сразу. Вот, это тебе.", fx=[["event", e["id"]]])])


@quest("shop_resupply", "event", "Пустые полки", weight=3, hours=12, event="shop_shortage", coop=True, prep=lambda ev: ev.start("shop_shortage"))
def _(c):
    e = c.event("shop_shortage")
    if not e:
        return None
    g = {"pub_shop": "maria", "pub_bakery": "nina", "pub_cafe": "egor"}[e["shop"]]
    pk = c.spread("poi_parking", 3) or c.spread("poi_busstop_1", 3, 5)
    b = c.pl.yard(e["shop"], 3)
    if g in c.busy or not pk or len(b) < 3:
        return None
    return dict(g=g, event=e["id"], reward="large", payer=e["shop"], s=c.pl.bname(e["shop"]),
                desc="Полки пустые, покупатели сердятся! Машина с товаром встала на парковке, водитель выгрузил ящики там. Помоги донести три штуки. {s}.",
                steps=[carry("goods_crate", pk, b, "Перенести ящики с парковки: {s}", fx=[["deliver", e["shop"]], ["event", e["id"]]]),
                       talk(g, "Сообщить {g:d}", "Товар у дверей", "Спасение! Открываем коробки, цены возвращаем.")])


@quest("pipe_leak", "event", "Прорвало трубу", weight=3, hours=10, event="house_breakdown", prep=lambda ev: ev.start("house_breakdown", what="pipe"))
def _(c):
    e = c.event("house_breakdown")
    if not e or e["what"] != "pipe" or e["npc"] in c.busy:
        return None
    b = c.sim.events.broken.get(e["obj"])
    return b and dict(g=e["npc"], event=e["id"], h=c.pl.bname(e["house"]), reward="large", refund={"pipe": 1}, unlock="skill_garage",
                      desc="Вода на полу! Трубу на кухне прорвало. Купи отрезок трубы и помоги, а то соседей затопим! {h}.",
                      steps=[obtain("pipe", 1, "Купить отрезок трубы"), {"k": "invited", "house": e["house"], "text": "Прийти домой к {g:d}: {h}", "at": c.home(e["npc"])},
                             work([_near(b)], "Заменить трубу под мойкой", "Чинить трубу", "repair", 8, "🔧", use={"pipe": 1}, fix=b["id"]),
                             talk(e["npc"], "Сказать {g:d}", "Труба как новая", "Сухо! Ты просто волшебство какое-то. Чай будешь?")])


@quest("no_light", "event", "В доме нет света", weight=3, hours=10, event="house_breakdown", prep=lambda ev: ev.start("house_breakdown", what="light"))
def _(c):
    e = c.event("house_breakdown")
    if not e or e["what"] != "light" or e["npc"] in c.busy:
        return None
    b = c.sim.events.broken.get(e["obj"])
    return b and dict(g=e["npc"], event=e["id"], h=c.pl.bname(e["house"]), reward="medium", refund={"fuse": 1},
                      desc="Сижу при свечах: пробки выбило. Купи предохранитель, щиток у входа. {h}.",
                      steps=[obtain("fuse", 1, "Купить предохранитель"),
                             work([_near(b)], "Заменить предохранитель: {h}", "Заменить предохранитель", "repair", 6, "🔌", use={"fuse": 1}, fix=b["id"]),
                             talk(e["npc"], "Проверить свет у {g:r}", "Свет есть?", "Есть! Как всё-таки хорошо жить в наше время.")])


@quest("storm_cleanup", "event", "Последствия бури", weight=4, hours=24, event="storm_damage", coop=True, prep=lambda ev: ev.start("storm_damage"))
def _(c):
    e = c.event("storm_damage")
    g = c.who("igor", "boris", "roman", giver=True)
    pts = c.spread("poi_park", 4)
    if not e or not g or not pts:
        return None
    fixes = [c.sim.events.broken[i] for i in e["things"] if i in c.sim.events.broken][:3]
    steps = [work(pts, "Убрать сломанные ветки в парке", "Убрать ветки", "saw", 4, "🪵", gives="wood")]
    if fixes:
        steps.append(work([_near(b) for b in fixes], "Починить то, что сломала буря", "Починить", "hammer", 6, "🔨", fix="*"))
    return dict(g=g, event=e["id"], reward="large", payer="treasury",
                desc="Ночью ветер натворил дел: ветки в парке, фонари и заборы побиты. Собираем всех, кто может держать инструмент.",
                steps=steps + [talk(g, "Доложить: {g}", "Город снова в порядке", "Город этого не забудет. Спасибо от всех нас.", fx=[["event", e["id"]]])])


@quest("power_cut", "event", "Улица без света", weight=4, hours=8, event="power_cut", coop=True, prep=lambda ev: ev.start("power_cut"))
def _(c):
    e = c.event("power_cut")
    g = c.who("igor", "roman", "boris", giver=True)
    if not e or not g:
        return None
    pts = [p for p in (c.pl.door(b) for b in e["houses"][:3]) if p]
    return pts and dict(g=g, event=e["id"], st=e["street"], reward="large", payer="treasury", refund={"fuse": 2},
                        desc="Целая улица без света: {st}. Купи два предохранителя и пройди по щиткам, электрик будет только к ночи.",
                        steps=[obtain("fuse", 2, "Купить предохранители"),
                               work(pts, "Проверить щитки у домов: {st}", "Проверить щиток", "repair", 5, "🔌"),
                               {"k": "act", "text": "Включить свет", "fx": [["use", "fuse", 2], ["event", e["id"]]]}])


@quest("fishing_contest", "event", "Рыболовный турнир", weight=4, hours=6, event="fishing_contest", coop=True, prep=lambda ev: ev.start("fishing_contest"))
def _(c):
    e = c.event("fishing_contest")
    pts = c.spread("poi_pier", 5, 6) or c.spread("poi_lake", 5)
    if not e or "mikhail" in c.busy or not pts:
        return None
    return dict(g="mikhail", event=e["id"], keep_event=True, reward="tiny", payer="treasury",
                desc="Турнир начался! Удочку дам. Поймай пять рыбин, а кто наловит больше всех до конца, тому приз из казны.",
                start=[["lend", "rod", 1]],
                steps=[work(pts, "Поймать рыбу на турнире", "Закинуть удочку", "fish", 8, "🎣", gives="fish_raw", fx=[["back", "rod", 1]])])


@quest("market_help", "event", "Ярмарочный день", weight=3, hours=9, event="market_day", coop=True, prep=lambda ev: ev.start("market_day"))
def _(c):
    e = c.event("market_day")
    g = c.who("leonid", "nina", "polina", "igor", giver=True)
    a = c.pl.yard("pub_farm", 2) or c.pl.yard("pub_bakery", 2)
    pts = c.pl.around(e["x"], e["z"], 4, 7, c.rng, e["where"]) if e else []
    if not e or not g or len(a) < 2 or len(pts) < 4:
        return None
    return dict(g=g, event=e["id"], keep_event=True, w=e["where"], reward="medium", payer="treasury", items={"honey": 1},
                desc="Ярмарка! Прилавки пустые, а народ уже идёт. Принеси два ящика и разложи товар. Место: {w}.",
                steps=[carry("goods_crate", a, pts[:2], "Принести ящики на ярмарку"), work(pts[2:], "Разложить товар на прилавках", "Разложить товар", "sell", 4, "🧺")])


# -- engine ------------------------------------------------------------------------
def walk_steps(steps: Iterable[dict]) -> Iterable[dict]:
    """All steps, those inside the options of choices too."""
    for s in steps:
        yield s
        for o in s.get("options", ()):
            yield from walk_steps(o.get("steps", ()))


def s_yes(q: dict) -> list[str]:
    """Residents who accepted an invitation in this quest."""
    return next((s.get("yes", []) for s in q["steps"] if s["k"] == "invite"), [])


class Quests:
    def __init__(self, sim: Any, *_: Any, seed: int = 0, **__: Any) -> None:
        self.sim, self.bus = sim, sim.bus
        self.rng = random.Random(seed or 11)
        self.places = Places(sim)
        self.offers: dict[str, dict] = {}
        self.active: dict[str, dict] = {}
        self.stats: dict[str, dict] = {}           # pid -> {done, tpl:{id:count}, unlocks:[...], hist:{id: real time}, pick:{id: option key}}
        self.own: dict[Optional[str], set[str]] = {}         # offers by the player they are for, None = for everybody
        self.skip: dict[str, dict[str, float]] = {}          # pid -> template -> game hour before which it is not offered again
        self.now = time.time                       # real time, replaced in tests
        self._ripe: tuple = ()                     # (state of the world, templates that fit it)
        self._live: dict[str, int] = {}            # how many players see or play a story now
        self.cool: dict[str, float] = {}
        self.seq = 0
        self.dyn: dict[str, dict] = {}
        self.busy: dict[str, dict] = {}            # pid -> running work at a spot
        self._dirty: set[str] = set()
        self._all_dirty = False
        self._sig: dict[str, list] = {}            # pid -> coarse targets, to resend the log only when a mark really moved
        self._t = self._t_offer = self._t_tgt = self._t_hungry = 0.0
        self._hungry: list[str] = []
        self._last_h: Optional[float] = None
        for k in ("talked", "item_bought", "interacted", "gathered", "cooked", "work_progress", "worked", "repaired", "event_ended", "died"):
            self.bus.on(k, lambda _k=k, **d: self._on(_k, d))
        for k in ("building_state", "building_finished"):
            self.bus.on(k, lambda **_: self.places.forget())

    # -- helpers ---------------------------------------------------------------
    def relation(self, a: Any, b: Any) -> float:
        r = getattr(self.sim, "relations", None)
        if r is None:
            return 0.0
        v = r.get(eid(a), eid(b))
        return float((v.get("value", 0) if isinstance(v, dict) else getattr(v, "value", 0)) or 0) if v is not None else 0.0

    def rel_change(self, a: Any, b: Any, d: float, why: str) -> None:
        r = getattr(self.sim, "relations", None)
        if r is not None:
            r.change(eid(a), eid(b), d, why)

    def ent(self, eid: str) -> Any:
        if eid.startswith("a:"):
            ps = getattr(self.sim, "pets", None)
            ps = getattr(ps, "pets", ps)
            if isinstance(ps, dict):
                return ps.get(eid[2:]) or ps.get(eid)
            return next((p for p in ps or () if getattr(p, "id", None) in (eid, eid[2:])), None)
        return player_body(self.sim, eid) if eid.startswith("p:") else npc_of(self.sim, eid)

    @staticmethod
    def dist(b: Any, p: dict) -> float:
        if b is None:
            return 1e9
        return math.hypot(b.x - p["x"], b.z - p["z"]) + (100 if abs(b.y - p.get("y", b.y)) > 1.6 else 0)

    def has_station(self, building: str) -> bool:
        sl = getattr(self.sim, "slots", None)
        return sl is not None and any(i.get("b") == building and self.sim.economy.station(k) for k, i in sl.items.items())

    def toast(self, pid: str, text: str, kind: str = "info") -> None:
        self.bus.push(("player", pid), {"type": "toast", "text": text, "kind": kind})

    def order(self, ent: str, order: str, **k: Any) -> None:
        """Ask SIM to lead a resident or a pet: direct method when it has one, bus request for everybody else."""
        fn = getattr(self.sim, "order", None)
        if callable(fn):
            fn(ent, order, **k)
        self.bus.emit("npc_order", npc=ent, order=order, **k)

    def st(self, pid: Any) -> dict:
        s = self.stats.setdefault(norm(pid), {})
        for k, v in (("done", 0), ("tpl", {}), ("unlocks", []), ("hist", {}), ("pick", {})):
            s.setdefault(k, type(v)())
        return s

    def did(self, pid: Any, need: str) -> bool:
        """need = 'template' or 'template:option' or 'unlock:key'."""
        if pid is None:
            return False
        s, (t, _, k) = self.st(pid), need.partition(":")
        if t == "unlock":
            return k in s["unlocks"]
        return t in s["tpl"] and (not k or s["pick"].get(t) == k)

    def stories(self, pid: Any) -> dict:
        return {"open": sum(t in TEMPLATES for t in self.st(pid)["tpl"]), "total": len(TEMPLATES)}

    def holiday(self) -> bool:
        a = getattr(getattr(self.sim, "holiday", None), "active", False)
        return bool(a() if callable(a) else a)

    def visible(self, pid: Any) -> list[dict]:
        """Offers this player may take."""
        return [self.offers[i] for k in (None, norm(pid)) for i in sorted(self.own.get(k, ()), key=int)]

    def givers(self, pid: Optional[str]) -> set[str]:
        if pid is None:
            return {q["giver"] for q in self.offers.values() if q.get("for") is None}
        return {q["giver"] for q in self.visible(pid)}

    def _put_offer(self, q: dict) -> None:
        self.offers[q["id"]] = q
        self.own.setdefault(q.get("for"), set()).add(q["id"])

    def _pop_offer(self, q: dict) -> None:
        if self.offers.pop(q["id"], None):
            o = self.own.get(q.get("for"), set())
            o.discard(q["id"])
            if not o:
                self.own.pop(q.get("for"), None)

    def _touch(self, q: dict) -> None:
        """The journal changed: of everybody for a town errand, otherwise of those concerned."""
        if q.get("for") is None:
            self._all_dirty = True
        else:
            self._dirty.update([q["for"], *q["players"]])

    # quest things (kind 'quest') belong to one errand: two letters in the bag are never mixed up
    def _has(self, q: dict, w: str, item: str) -> int:
        eco = self.sim.economy
        n = eco.count(w, item)
        return min(n, q.setdefault("hold", {}).get(w, {}).get(item, 0)) if eco.items[item]["kind"] == "quest" else n

    def _gain(self, q: dict, w: str, item: str, n: int) -> None:
        self.sim.economy.give(w, item, n)
        h = q.setdefault("hold", {}).setdefault(w, {})
        h[item] = h.get(item, 0) + n

    def _spend(self, q: dict, w: str, item: str, n: int) -> bool:
        if self._has(q, w, item) < n or not self.sim.economy.take(w, item, n):
            return False
        h = q["hold"].get(w, {}) if "hold" in q else {}
        if item in h:
            h[item] = max(0, h[item] - n)
        return True

    def unlocked(self, pid: Any, key: str) -> bool:
        return key in self.st(pid)["unlocks"] if is_player(pid) else True

    def unlock(self, pid: Any, key: str) -> None:
        u = self.st(pid)["unlocks"]
        if key not in u:
            u.append(key)

    def fmt(self, text: str, q: dict, item: Optional[str] = None, name: Optional[str] = None) -> str:
        m: dict[str, Any] = {}
        for k, v in q["roles"].items():
            if isinstance(v, str) and (v in RESIDENTS or v in PETS):
                m[k] = named(v)
            elif isinstance(v, str) and v in self.sim.economy.items:
                m[k] = self.sim.economy.items[v]["name"].lower()
            else:
                m[k] = Named(v)
        m["g"] = named(q["giver"])
        m["item"] = (name or self.sim.economy.items[item]["name"]).lower() if item else ""
        try:
            return text.format(**m)
        except (KeyError, IndexError, ValueError, AttributeError):
            log.warning("bad quest text %r in %s", text, q["tpl"])
            return text

    # -- creating ----------------------------------------------------------------
    def create(self, tid: str, forced: bool = False, who: Any = None) -> Optional[dict]:
        """who = the player a personal offer is for; None = everybody may take it."""
        t, w = TEMPLATES[tid], None if who is None else norm(who)
        t0 = time.perf_counter()
        try:
            d = t["make"](Caster(self, w, t if forced else None))
            if d and w and not forced and self._asleep(d.get("g")) and sum(self._asleep(q["giver"]) for q in self.visible(w)) >= NOTES:
                return None                           # at night those who are awake ask first
            q = d and self._instance(t, dict(d), w)
        except Exception:
            log.exception("quest template %s failed", tid)
            return None
        ms = (time.perf_counter() - t0) * 1000
        if ms > 60:
            log.info("quest template %s took %.0f ms", tid, ms)
        if not q:
            return None
        self._put_offer(q)
        if w is None:
            self.cool[tid] = now_h(self.sim) + (6 if t["event"] else t["cooldown"])
        self._touch(q)
        return q

    def _instance(self, t: dict, d: dict, w: Optional[str]) -> Optional[dict]:
        eco, stock = self.sim.economy, self.sim.economy.stock
        if not d.get("g") or not d.get("steps") or any(sum(s.get(i, 0) for s in stock.values()) < n for i, n in d.get("refund", {}).items()):
            return None                               # empty shelves: nobody asks for what cannot be bought
        for x in walk_steps(d["steps"]):
            if any(x.get(k, 0) is None or x.get(k, 0) == [] for k in ("at", "to", "from", "points", "npc", "hide")) or None in x.get("points", ()):
                return None                           # some place or person was not found
        self.seq += 1
        rw = REWARDS[d.pop("reward", "small")]
        h = now_h(self.sim)
        q = {"id": str(self.seq), "tpl": t["id"], "kind": t["kind"], "giver": norm(d.pop("g")), "coop": t["coop"], "need_rep": t["rep"], "players": [], "state": "offer", "for": w,
             "created": h, "expires": h + t["hours"], "event": d.pop("event", None), "keep_event": d.pop("keep_event", False),
             "payer": d.pop("payer", None), "likes": d.pop("likes", []), "start": d.pop("start", []), "end": d.pop("end", []), "unlock": d.pop("unlock", None),
             "steps": list(d.pop("steps")), "refund": self.cost(d.pop("refund", {})), "money": d.pop("money", rw["money"]), "xp": d.pop("xp", rw["xp"]), "rep": d.pop("rep", rw["rep"]),
             "items": d.pop("items", {}), "lent": [], "hold": {}, "title": d.pop("title", t["title"]), "desc": d.pop("desc")}
        if t["players"] > 1:
            q["steps"].insert(0, {"k": "team", "n": t["players"], "npc": q["giver"], "text": "Позвать напарника: пусть подойдёт к {g:d} и согласится помочь"})
        q["roles"] = d
        q["title"], q["desc"] = self.fmt(q["title"], q), self.fmt(q["desc"], q)
        q["start"], q["end"] = self._fmt_fx(q["start"], q), self._fmt_fx(q["end"], q)
        for s in q["steps"]:
            self._prepare(s, q)
        q["steps"] = json.loads(json.dumps(q["steps"]))      # points must not be shared between steps
        for i in {x["item"] for x in walk_steps(q["steps"]) if x.get("item")}:
            eco.items[i]                                     # an unknown item is an error of the template
        return q

    def _fmt_fx(self, fx: Iterable[list], q: dict) -> list:
        return [[self.fmt(a, q) if isinstance(a, str) and "{" in a else a for a in f] for f in fx]

    def _prepare(self, s: dict, q: dict) -> None:
        for f in ("text", "say", "reply", "ask", "label", "name", "late", "miss"):
            if isinstance(s.get(f), str):
                s[f] = self.fmt(s[f], q, s.get("item"), s.get("name"))
            elif isinstance(s.get(f), (list, tuple)):
                s[f] = [self.fmt(x, q) for x in s[f]]
        for k in ("fx",):
            if s.get(k):
                s[k] = self._fmt_fx(s[k], q)
        s["done"], s["have"] = False, 0
        for o in s.get("options", ()):
            o["label"], o["reply"], o["fx"] = self.fmt(o["label"], q), self.fmt(o["reply"], q), self._fmt_fx(o.get("fx", ()), q)
            for x in o.get("steps", ()):
                self._prepare(x, q)

    def cost(self, items: dict[str, int]) -> int:
        return int(math.ceil(sum(self.sim.economy.items[i]["price"] * n for i, n in items.items()) * 1.25))

    def force(self, tid: str, pid: Any = None) -> Optional[str]:
        """Create an offer now, bending the world until it has a reason. Used by the dev command and tests."""
        t = TEMPLATES.get(tid)
        if not t:
            return None
        who = None if t["shared"] else pid
        q = self.create(tid, True, who)
        if not q and t["prep"] and getattr(self.sim, "events", None) is not None:
            t["prep"](self.sim.events)
            q = self.create(tid, True, who)
        for _ in range(12):
            if q:
                break
            q = self.create(tid, True, who)
        if not q:
            return None
        if pid is not None:
            self.accept(pid, q["id"], force=True)
        return q["id"]

    # -- what to offer ---------------------------------------------------------------
    def fits(self, t: dict) -> bool:
        """The declared conditions of a template against the world now."""
        ck, w = self.sim.clock, getattr(self.sim, "weather", None)
        h, a = ck.hour, t["hour"]
        return ((not t["season"] or getattr(ck, "season", "summer") in t["season"]) and (not t["weather"] or getattr(w, "kind", "sunny") in t["weather"])
                and (a is None or (a[0] <= h < a[1] if a[0] <= a[1] else h >= a[0] or h < a[1])) and (t["weekend"] is None or t["weekend"] == (int(now_h(self.sim) // 24) % 7 >= 5))
                and (t["snow"] is None or t["snow"] == (float(getattr(w, "snow", 0) or 0) > 0.3)) and (not t["holiday"] or self.holiday()))

    def _fitting(self) -> list[dict]:
        """Personal templates that suit season, weather and hour; the list is rebuilt only when one of these changes."""
        ck, w = self.sim.clock, getattr(self.sim, "weather", None)
        k = (getattr(ck, "season", ""), getattr(w, "kind", ""), int(ck.hour * 2), int(now_h(self.sim) // 24), float(getattr(w, "snow", 0) or 0) > 0.3, self.holiday(), len(TEMPLATES))
        if not self._ripe or self._ripe[0] != k:
            self._ripe = (k, [t for t in TEMPLATES.values() if not t["shared"] and self.fits(t)])
            self._live = {}
            for q in (*self.offers.values(), *self.active.values()):
                self._live[q["tpl"]] = self._live.get(q["tpl"], 0) + 1
        return self._ripe[1]

    def _pool(self, w: str) -> list[dict]:
        """Unseen stories; then those finished 20 real days ago; then everyday chores; then, when all of the town is known, the oldest ones."""
        s, h, now = self.st(w), now_h(self.sim), self.now()
        rep, hist, skip = int(getattr(player_body(self.sim, w), "rep", 0) or 0), s["hist"], self.skip.setdefault(w, {})
        mine = {q["tpl"] for q in self.visible(w)} | {q["tpl"] for q in self.active.values() if w in q["players"]}
        l = [t for t in self._fitting() if t["id"] not in mine and t["rep"] <= rep and skip.get(t["id"], -1) <= h and all(self.did(w, n) for n in t["needs"])]
        age = lambda t: (now - hist[t["id"]]) / 86400
        fresh = [t for t in l if t["id"] not in hist]
        if fresh:
            return fresh
        old = [t for t in l if age(t) >= REPEAT_DAYS]
        if old:
            return old
        chores = [t for t in l if t["chore"] and age(t) >= CHORE_DAYS]
        if chores or any(t not in hist for t in TEMPLATES):
            return chores
        return sorted(l, key=lambda t: hist[t["id"]])[:10]

    def _offer(self, w: str) -> bool:
        """Try to give one player one more offer."""
        pool, h = self._pool(w), now_h(self.sim)
        seen: dict[str, int] = {}
        for q in self.visible(w):
            for k in (q["kind"], q["tpl"][:2]):
                seen[k] = seen.get(k, 0) + 1
        weight = [t["weight"] * (6 if t["needs"] else 1) / (1 + seen.get(t["kind"], 0) + seen.get(t["id"][:2], 0)) / (1 + self._live.get(t["id"], 0)) for t in pool]
        for _ in range(min(3, len(pool))):
            i = self.rng.choices(range(len(pool)), weight)[0]
            t = pool.pop(i)
            weight.pop(i)
            self.places.waiting = False
            if self.create(t["id"], who=w):
                self._live[t["id"]] = self._live.get(t["id"], 0) + 1
                return True
            self.skip[w][t["id"]] = h + (0.04 if self.places.waiting else 0.5)      # a way is being looked for / no reason for it now
        return False

    def _generate(self) -> None:
        """Errands of the town: something broke, an event goes on."""
        h, shared = now_h(self.sim), self.own.get(None, ())
        have = {self.offers[i]["tpl"] for i in shared}
        ev = getattr(self.sim, "events", None)
        kinds = {e["kind"] for e in ev.active.values()} if ev is not None else set()
        l = [t for t in TEMPLATES.values() if t["shared"] and t["id"] not in have and self.cool.get(t["id"], -1) <= h and self.fits(t)]
        for t in l:
            if t["event"] in kinds and self.create(t["id"]):
                return
        l = [t for t in l if not t["event"]]
        self.rng.shuffle(l)
        for t in l if len(shared) < SHARED else ():
            if self.create(t["id"]):
                return

    def _serve(self) -> None:
        """Personal offers, at most 3 ms a tick: whoever sees the least goes first."""
        t0 = time.perf_counter()
        while self._hungry and time.perf_counter() - t0 < 0.003:
            w = self._hungry.pop(0)
            if player_body(self.sim, w) is not None and self._offer(w) and len(self.own.get(w, ())) < PERSONAL:
                self._hungry.append(w)

    # -- accept, drop, finish --------------------------------------------------------
    def accept(self, pid: Any, qid: str, force: bool = False, note: bool = False) -> Result:
        w, q = norm(pid), self.offers.get(str(qid))
        if q is None:
            q = self.active.get(str(qid))
            if q is None:
                return fail("Это дело уже неактуально")
            if w in q["players"]:
                return fail("Вы уже взялись за это")
            if not q["coop"] or len(q["players"]) >= 4:
                return fail("За это уже взялись")
        elif q.get("for") not in (None, w):
            return fail("Об этом просили не вас")
        b = player_body(self.sim, w)
        if not force:
            if sum(w in a["players"] for a in self.active.values()) >= 6:
                return fail("Сначала закончите начатое: больше шести дел сразу не удержать")
            if int(getattr(b, "rep", 0) or 0) < q["need_rep"]:
                return fail("Вам пока не доверяют такое дело")
            g = npc_of(self.sim, q["giver"])
            if not note and b is not None and g is not None and math.hypot(b.x - g.x, b.z - g.z) > 8:
                return fail("Подойдите к тому, кто просит о помощи")
        q["players"].append(w)
        if q["state"] == "offer":
            self._pop_offer(q)
            q["state"] = "active"
            q["expires"] = max(q["expires"], now_h(self.sim) + TEMPLATES[q["tpl"]]["hours"] * 0.75)
            self.active[q["id"]] = q
            for f in q["start"]:
                self._fx(q, w, f)
            if q["event"]:
                self.sim.events.hold(q["event"], True)
            self._advance(q, w)
        else:
            for f in q["start"]:
                self._fx(q, w, f)
            self._advance(q, w)
        self._touch(q)
        self.bus.emit("quest_accepted", who=w, quest=q["id"], tpl=q["tpl"])
        return ok(text=q["desc"], title=q["title"])

    def drop(self, pid: Any, qid: str) -> Result:
        w, q = norm(pid), self.active.get(str(qid))
        if not q or w not in q["players"]:
            return fail("У вас нет такого дела")
        self._leave(q, w)
        self.rel_change(w, q["giver"], -4, "бросил дело")
        b = player_body(self.sim, w)
        if b is not None:
            b.rep = int(getattr(b, "rep", 0) or 0) - 1
        if not q["players"]:
            self._close(q, "dropped")
        self.toast(w, f"Дело «{q['title']}» оставлено")
        return ok()

    def _leave(self, q: dict, w: str) -> None:
        q["players"].remove(w)
        self.busy.pop(w, None)
        for s in q["steps"]:
            if s.get("holder") == w:
                self._set_down(q, s, w)
        self._reclaim(q, w)
        self._dirty.add(w)
        self._sync(q)

    def _reclaim(self, q: dict, w: str) -> None:
        eco = self.sim.economy
        for l in [l for l in q["lent"] if l[0] == w]:
            eco.take(w, l[1], min(l[2], eco.count(w, l[1])))
            q["lent"].remove(l)
        for i in q.get("hold", {}).pop(w, {}).items():
            if eco.items[i[0]]["kind"] == "quest" and min(i[1], eco.count(w, i[0])) > 0:
                eco.take(w, i[0], min(i[1], eco.count(w, i[0])))
        if q["state"] != "done":                      # goods picked up for somebody else are not a salary
            for s in q["steps"]:
                if s.get("dyn") == "pickup" and s.get("item") and s["have"] and eco.items[s["item"]]["kind"] != "quest":
                    eco.take(w, s["item"], min(s["have"], eco.count(w, s["item"])))

    def _close(self, q: dict, state: str) -> None:
        q["state"] = state
        self.active.pop(q["id"], None)
        self._pop_offer(q)
        if q.get("for") and state != "done":           # not interesting or not now: something else first
            for w in {q["for"], *q["players"]}:
                self.skip.setdefault(w, {})[q["tpl"]] = now_h(self.sim) + 24
        for s in q["steps"]:
            for e in s.get("ents", ()) if s.get("on") and not s["done"] else ():
                self.order(e, "unfollow")
        for e in q.pop("waiting", ()):
            self.order(e, "unfollow")
        for s in q["steps"]:
            if s["k"] == "find" and s.get("hide") and s.get("on") and not s["done"]:
                self.order(s["ent"], "unfollow")
            if s["k"] == "party" and s.get("on") and not s["done"]:
                self._party_over(s)
        for w in q["players"]:
            self.busy.pop(w, None)
            b = player_body(self.sim, w)
            for s in q["steps"]:
                if s.get("holder") == w and b is not None:
                    b.carry = None
        self._sync(q)
        for w in list(q["players"]):
            self._reclaim(q, w)
        if q["event"] and getattr(self.sim, "events", None) is not None:
            self.sim.events.hold(q["event"], False)
        self._touch(q)

    def _complete(self, q: dict, last: str) -> None:
        eco = self.sim.economy
        payer = q["payer"] or q["giver"]
        for w in q["players"]:
            money = q["money"] + (q["refund"] if w == last or len(q["players"]) == 1 else 0)
            op = {"op": f"quest:{q['id']}:{w}"} if "op" in inspect.signature(eco.reward).parameters else {}
            if "refund" in inspect.signature(eco.reward).parameters:
                op["refund"] = money - q["money"]
            paid = eco.reward(w, money, q["xp"], q["rep"], q["items"], payer=payer, why="награда за помощь", **op)
            money = paid.get("money", money) if isinstance(paid, dict) else money       # a part may wait for the next shift
            for n in {q["giver"], *q["likes"]} - set(q.get("dislikes", ())):
                self.rel_change(w, n, 9 if n == q["giver"] else 5, "помощь: " + q["title"])
            for n in q.get("dislikes", ()):
                self.rel_change(w, n, -5, "обида: " + q["title"])
            s = self.st(w)
            s["done"] += 1
            s["hist"][q["tpl"]] = int(self.now())
            if q.get("pick"):
                s["pick"][q["tpl"]] = q["pick"]
            s["tpl"][q["tpl"]] = s["tpl"].get(q["tpl"], 0) + 1
            if q["unlock"]:
                self.unlock(w, q["unlock"])
            if s["done"] == 5:
                self.unlock(w, "recipe_cake")
                self.toast(w, "Нина делится рецептом праздничного торта", "success")
            self.toast(w, f"Дело сделано: {q['title']}. " + (f"+{money} монет, " if money else "") + f"+{q['xp']} опыта", "success")
        for f in q.get("end", ()):
            self._fx(q, last, f)
        self._close(q, "done")
        if q["event"] and not q["keep_event"]:
            self.sim.events.resolve(q["event"], by=last)
        for w in q["players"]:
            self.bus.emit("quest_done", who=w, quest=q["id"], tpl=q["tpl"], kind=q["kind"], giver="n:" + q["giver"], title=q["title"])

    def _fail(self, q: dict, why: str) -> None:
        for w in q["players"]:
            self.toast(w, f"«{q['title']}»: {why}", "warn")
            self.bus.emit("quest_failed", who=w, quest=q["id"], tpl=q["tpl"], reason=why)
        self._close(q, "failed")

    # -- steps -------------------------------------------------------------------------
    @staticmethod
    def current(q: dict) -> list[int]:
        out: list[int] = []
        for i, s in enumerate(q["steps"]):
            if s["done"]:
                continue
            if out and not s.get("par"):
                break
            out.append(i)
        return out

    def _advance(self, q: dict, w: str) -> None:
        for _ in range(40):
            if q["state"] != "active":
                return
            cur = self.current(q)
            if not cur:
                self._complete(q, w)
                return
            again = False
            for i in cur:
                s = q["steps"][i]
                if not s.get("on"):
                    s["on"] = True
                    self._enter(q, s)
                if s["k"] in ("obtain", "act", "points", "team") and self._poll(q, s, 0.0):
                    self._done(q, i, w)
                    again = True
            if not again:
                break
        self._sync(q)
        for p in q["players"]:
            self._dirty.add(p)

    def _enter(self, q: dict, s: dict) -> None:
        h = now_h(self.sim)
        if s.get("limit"):
            s["t0"] = h
        if s["k"] == "lead":
            self._send(q, s)
        elif s["k"] == "find" and s.get("hide"):
            self.order(s["ent"], "goto", **{a: s["hide"][a] for a in "xyz"}, hours=6.0, **({"anim": s["anim"]} if s.get("anim") else {}), label=s.get("doing", "Прячется"))
        if s["k"] == "wait":
            s["until"] = self._evening() if s.get("evening") else h + ((s["hour"] - h) % 24 if s.get("hour") is not None else s["hours"])
            q["expires"] = max(q["expires"], s["until"] + 8)
        elif s["k"] == "escort":
            for e in s["ents"]:
                self.order(e, "follow", who=q["players"][0], label="Идёт вместе с вами")
            t = s.get("toent")
            if t:                                       # the other one waits where the talk will happen
                self.order(t, "goto", x=s["to"]["x"], y=s["to"]["y"], z=s["to"]["z"], hours=3.0, label="Ждёт на разговор")
        elif s["k"] == "invite":
            s.setdefault("yes", [])
            s.setdefault("asked", {})
        elif s["k"] == "party":
            inv = s_yes(q)
            host = s.get("host")
            e = self.sim.events.start("party", host=("n:" + host) if host else q["players"][0], at=s["at"], invited=inv, hours=s["hours"], quiet=True, title=q["title"])
            s["event"], s["time"], s["start"], s["until"], s["sent"] = e and e["id"], 0.0, h, h + s["hours"], []
        elif s["k"] == "points":
            self._already_fixed(s)
        elif s["k"] == "invited":
            s["until"] = h + 12
            doors = getattr(self.sim, "doors", None)
            for w in q["players"]:
                if doors is not None and hasattr(doors, "grant_guest"):
                    doors.grant_guest(w, s["house"], q["expires"], "n:" + q["giver"])

    def _send(self, q: dict, s: dict) -> None:
        spots = [s["to"]] if len(s["ents"]) == 1 else self.places.around(s["to"]["x"], s["to"]["z"], len(s["ents"]), 3.0, self.rng, gap=1.0)
        for n, e in enumerate(s["ents"]):
            p = spots[n] if n < len(spots) else s["to"]
            self.order(e, "goto", x=p["x"], y=p.get("y", 0), z=p["z"], hours=3.0, **({"anim": s["anim"]} if s.get("anim") else {}), label=s.get("doing", "Идёт по делу"))

    def _again(self, q: dict, s: dict) -> None:
        """Out of time on a step with a limit: the same step from the beginning."""
        for w in q["players"]:
            if self.busy.get(w, {}).get("q") == q["id"]:
                self.busy.pop(w)
            if s.get("item") and s["k"] == "points":
                self._spend(q, w, s["item"], min(s["have"], self._has(q, w, s["item"])))
            if s.get("holder") == w:
                b = player_body(self.sim, w)
                if b is not None:
                    b.carry = None
            self.toast(w, s.get("late") or "Не успели. Попробуйте ещё раз!", "warn")
        s["have"], s["holder"], s["lies"], s["t0"] = 0, None, None, now_h(self.sim)
        for p in s.get("points", ()):
            p.pop("ok", None)
        self._sync(q)
        self._dirty.update(q["players"])

    def _evening(self) -> float:
        """When guests are free: at once on a weekend afternoon or in the evening, otherwise at the next 18:00."""
        h = now_h(self.sim)
        hour, weekend = h % 24, int(h // 24) % 7 >= 5
        if 17.8 <= hour < 20 or weekend and 11 <= hour < 20:
            return h
        return h - hour + 18 + (24 if hour >= 18 else 0)

    def _party_over(self, s: dict) -> None:
        for n in s.get("sent", ()):
            if n != "-":
                self.order("n:" + n, "unfollow")
        if s.get("event") and getattr(self.sim, "events", None) is not None:
            self.sim.events.end(s["event"], "solved")

    def _already_fixed(self, s: dict) -> bool:
        """Somebody repaired the thing by other means: that part of the job is done."""
        ev = getattr(self.sim, "events", None)
        if s.get("fix") and ev is not None:
            for p in s["points"]:
                if not p.get("ok") and (p.get("obj") if s["fix"] == "*" else s["fix"]) not in ev.broken:
                    p["ok"] = True
                    s["have"] += 1
        return s["have"] >= s["n"]

    def _done(self, q: dict, i: int, w: str) -> None:
        s = q["steps"][i]
        if s["done"]:
            return
        s["done"], s["holder"] = True, None
        if s["k"] == "lead" or s["k"] == "find" and s.get("hide"):
            nxt = next((x for x in q["steps"][i + 1:] if not x["done"] and x["k"] in ("escort", "lead", "talk", "give", "choice", "quiz")), None) or {}
            for e in s.get("ents") or [s["ent"]]:
                if nxt.get("npc") != e[2:]:             # whoever is needed for the next talk waits here
                    self.order(e, "unfollow")
                else:
                    q.setdefault("waiting", []).append(e)
        elif s.get("npc") and "n:" + s["npc"] in q.get("waiting", ()):
            q["waiting"].remove("n:" + s["npc"])
            self.order("n:" + s["npc"], "unfollow")
        if s["k"] == "escort":
            nxt = next((x for x in q["steps"][i + 1:i + 2] if x["k"] == "escort"), None)
            for e in s["ents"]:
                if not nxt or e not in nxt["ents"]:
                    self.order(e, "unfollow")
        if s["k"] == "party":
            self._party_over(s)
        for f in s.get("fx", ()):
            self._fx(q, w, f)

    def _finish_step(self, q: dict, i: int, w: str) -> None:
        self._done(q, i, w)
        self._advance(q, w)

    def _fx(self, q: dict, w: str, f: list) -> None:
        k, a, eco, sim = f[0], f[1:], self.sim.economy, self.sim
        if k == "give":
            self._gain(q, w, a[0], a[1])
        elif k == "lend":
            if not eco.count(w, a[0]):
                eco.give(w, a[0], a[1])
                q["lent"].append([w, a[0], a[1]])
        elif k == "back":
            for l in [l for l in q["lent"] if l[1] == a[0]]:
                eco.take(l[0], l[1], min(l[2], eco.count(l[0], l[1])))
                q["lent"].remove(l)
        elif k == "use":
            self._spend(q, w, a[0], min(a[1], self._has(q, w, a[0])))
        elif k == "say":
            if callable(getattr(sim, "npc_say", None)):
                sim.npc_say(norm(a[0]), a[1], 5, *a[2:3])
        elif k == "goto":                                       # [npc, point, hours, anim, label]
            self.order(eid(a[0]), "goto", x=a[1]["x"], y=a[1].get("y", 0), z=a[1]["z"], hours=a[2], anim=a[3] if len(a) > 3 else None, label=a[4] if len(a) > 4 else "Занимается делом")
        elif k == "obj":
            sim.objects.set(a[0], **a[1])
        elif k == "mark":
            for p in q["players"]:
                self.unlock(p, a[0])
        elif k == "rel":
            self.rel_change(a[0], a[1], a[2], "помощь соседа")
        elif k == "rel_p":
            self.rel_change(w, a[0], a[1], "доброе дело")
        elif k == "peace":
            v = self.relation(a[0], a[1])
            self.rel_change(a[0], a[1], max(25 - v, 10), "помирились")
            say = getattr(sim, "npc_say", None)
            if say:
                say(a[0], "Прости, погорячились мы оба.", 5)
                say(a[1], "И ты прости. Чаю?", 7)
        elif k == "cond":
            eco.condition[a[0]] = min(100.0, eco.condition.get(a[0], 70) + a[1])
        elif k == "pantry":
            eco.pantry[a[0]] = eco.pantry.get(a[0], 0) + a[1]
        elif k == "money":
            eco.transfer(a[0], a[1], min(a[2], eco.balance(a[0])), "заказ с доставкой")
        elif k == "stock":
            eco.add_stock(a[0], a[1], a[2])
        elif k == "restock":
            for i in ("carrot", "potato", "tomato", "cabbage", "onion"):
                n = min(8, eco.stock[a[0]].get(i, 0))
                if n and eco.transfer(a[1], a[0], n * eco.items[i]["price"] * 0.55, "закупка товара"):
                    eco.add_stock(a[0], i, -n)
                    eco.add_stock(a[1], i, n)
        elif k == "deliver":
            eco.deliver_now(a[0])
        elif k == "event":
            sim.events.resolve(a[0], by=w)
        elif k == "heal":
            n = npc_of(sim, a[0])
            for t in ("ill", "sick"):
                if n is not None and getattr(n, t, None):
                    setattr(n, t, False)
            self.bus.emit("npc_healed", npc="n:" + a[0], by=w)
        elif k == "site":
            p = min(100, int(sim.objects.get("site:progress").get("value", 20)) + a[0])
            sim.objects.set("site:progress", value=p)

    def _poll(self, q: dict, s: dict, dh: float) -> bool:
        """True when the step is fulfilled. Called ~2 times a second and right after entering."""
        k = s["k"]
        bodies = [b for b in (player_body(self.sim, w) for w in q["players"]) if b is not None]
        h = now_h(self.sim)
        if k == "act":
            return True
        if s.get("limit") and h > s.get("t0", h) + s["limit"]:
            self._again(q, s)
        if k == "points":
            return s["have"] >= s["n"]
        if k == "team":
            if len(q["players"]) != s["have"]:
                s["have"] = len(q["players"])
                self._dirty.update(q["players"])
            return s["have"] >= s["n"]
        if k == "lead":
            es = [self.ent(e) for e in s["ents"]]
            for e, n in zip(s["ents"], es):
                led = getattr(n, "act_name", None) if e.startswith("n:") else None
                if led is not None and led != "order" and self._t_tgt < 0.5 and self.dist(n, s["to"]) > s["r"]:
                    self._send(q, s)
                    break
            return all(e is not None and self.dist(e, s["to"]) <= s["r"] for e in es) and any(self.dist(b, s["to"]) <= s["r"] + 2 for b in bodies)
        if k == "obtain":
            have = max((self.sim.economy.count(w, s["item"]) for w in q["players"]), default=0)
            have = min(have, s["n"])
            if have != s["have"]:
                s["have"] = have
                self._dirty.update(q["players"])
            return have >= s["n"]
        if k == "goto":
            return (all if s.get("all") and bodies else any)(self.dist(b, s["at"]) <= s["r"] for b in bodies)
        if k == "find":
            e = self.ent(s["ent"])
            return e is not None and any(math.hypot(b.x - e.x, b.z - e.z) <= s["r"] for b in bodies)
        if k == "escort":
            to = s["to"]
            t = self.ent(s["toent"]) if s.get("toent") else None
            if t is not None:
                to = {"x": t.x, "z": t.z, "y": t.y}
            es = [self.ent(e) for e in s["ents"]]
            for e, n in zip(s["ents"], es):            # lunch, bedtime or a restart may have ended the walk
                led = getattr(n, "act_name", None) if e.startswith("n:") else (getattr(n, "order_", None) or {}).get("kind", "") if hasattr(n, "order_") else None
                if led is not None and led != "follow" and self._t_tgt < 0.5:
                    self.order(e, "follow", who=q["players"][0], label="Идёт вместе с вами")
            return all(e is not None and self.dist(e, to) <= s["r"] for e in es) and any(self.dist(b, to) <= s["r"] + 3 for b in bodies)
        if k == "invited":
            return any(building_of(b) == s["house"] or self.dist(b, s["at"]) < 2.0 for b in bodies)
        if k == "wait":
            return h >= s["until"]
        if k == "relation":
            v = max((self.relation(w, s["npc"]) for w in q["players"]), default=0)
            s["have"] = int(max(0, v))
            return v >= s["min"]
        if k == "party":
            guests = self._guests(q, s)
            if not s["sent"] and h - s["start"] > 0.15:       # those who promised and got stuck in their own affairs
                late = [n for n in s_yes(q) if n not in guests and activity_of(npc_of(self.sim, n))[0] != "sleep"]
                spots = self.places.around(s["at"]["x"], s["at"]["z"], len(late), 4.0, self.rng, gap=1.0)
                s["sent"] = late or ["-"]
                for n, p in zip(late, spots):
                    self.order("n:" + n, "goto", x=p["x"], y=p["y"], z=p["z"], hours=max(0.5, s["until"] - h), anim=self.rng.choice(["dance", "cheer", "laugh", "gesture"]), label="На празднике")
            near = [w for w in q["players"] if self.dist(player_body(self.sim, w), s["at"]) <= 12]
            if near and len(guests) >= s["min"]:
                s["time"] += dh
            if s["time"] >= s["need"]:
                return True
            if h > s["until"]:                        # nobody came or the host left: try once more
                if s.get("again"):
                    self._fail(q, "праздник не удался")
                else:
                    s["again"] = True
                    self._party_over(s)
                    self._enter(q, s)
            return False
        if k == "attend":
            if any(self.dist(b, s["at"]) <= 14 for b in bodies):
                s["time"] = s.get("time", 0.0) + dh
            return s.get("time", 0.0) >= s["need"]
        return False

    def _guests(self, q: dict, s: dict) -> list[str]:
        return [n for n in s_yes(q) if self.dist(npc_of(self.sim, n), s["at"]) <= 12]

    # -- bus -----------------------------------------------------------------------------
    def _on(self, kind: str, d: dict) -> None:
        if kind == "event_ended":
            eid = d.get("id") or (d.get("event") or {}).get("id")
            for q in [q for q in list(self.offers.values()) + list(self.active.values()) if q["event"] == eid]:
                if q["state"] == "offer":
                    self._close(q, "gone")
                elif any(s["k"] in ("attend",) and not s["done"] for s in q["steps"]):
                    self._fail(q, "время вышло")
            return
        who = d.get("who", d.get("pid"))
        if who is None or not is_player(who):
            return
        w = norm(who)
        if kind == "died":
            for q in [q for q in self.active.values() if w in q["players"]]:
                self._leave(q, w)
                if not q["players"]:
                    self._close(q, "dropped")
            return
        for q in list(self.active.values()):
            if w not in q["players"]:
                continue
            for i in self.current(q):
                s = q["steps"][i]
                if self._event(q, s, w, kind, d):
                    self._finish_step(q, i, w)
                    break

    def _event(self, q: dict, s: dict, w: str, kind: str, d: dict) -> bool:
        k = s["k"]
        if k == "points" and kind == "repaired" and s.get("fix"):
            return self._already_fixed(s)
        if k == "meet" and kind == "talked":
            n = norm(d.get("npc") or d.get("with") or d.get("other") or "")
            seen = s.setdefault("seen", [])
            if n and n not in seen and n != q["giver"]:
                seen.append(n)
                s["have"] = len(seen)
                self._dirty.update(q["players"])
            return s["have"] >= s["n"]
        if k == "cook" and kind == "cooked":
            return d.get("item") == s["item"]
        if k == "work" and kind in ("work_progress", "worked") and d.get("building") == s["building"]:
            base = s.setdefault("base", 0.0)
            s["have"] = int(base + d["minutes"])
            if kind == "worked":
                s["base"] = base + d["minutes"]
            self._dirty.update(q["players"])
            return base + d["minutes"] >= s["min"] - 0.01
        if k == "obtain" and kind in ("item_bought", "gathered"):
            return self._poll(q, s, 0)
        if k == "interact" and kind == "interacted":
            if d.get("id") == s.get("id") or d.get("kind") in s.get("kinds", ()):
                s["have"] += 1
                self._dirty.update(q["players"])
            return s["have"] >= s["n"]
        return False

    # -- quest things lying in the world ------------------------------------------------------
    def _wanted(self, q: dict) -> dict[str, dict]:
        out: dict[str, dict] = {}
        if q["state"] != "active":
            return out
        items = self.sim.economy.items
        for i in self.current(q):
            s = q["steps"][i]
            base = f"q:{q['id']}:{i}:"
            if s["k"] == "points":
                it = items.get(s.get("item") or "", {})
                tr = look(s)
                for n, p in enumerate(s["points"]):
                    if not p.get("ok"):
                        rot = p.get("rotY", 0)
                        if tr in PRINTS and len(s["points"]) > 1:
                            a, z = (p, s["points"][n + 1]) if n + 1 < len(s["points"]) else (s["points"][n - 1], p)
                            rot = round(math.atan2(z["x"] - a["x"], z["z"] - a["z"]), 2)
                        out[f"{base}{n}"] = {"dyn": s["dyn"], "item": s.get("item"), "icon": it.get("icon", s["icon"]), "label": s["label"], "anim": s["anim"], "sec": s["sec"], "trace": None if p.get("obj") else tr,
                                             "obj": p.get("obj"), "x": p["x"], "y": p["y"], "z": p["z"], "rotY": rot, "q": q["id"], "s": i, "n": n}
            elif s["k"] == "carry" and s["have"] < s["n"]:
                it, held = items[s["item"]], bool(s.get("holder"))
                p = s["to"][s["have"]] if held else s.get("lies") or s["from"][s["have"]]
                out[f"{base}{'t' if held else 'f'}{s['have']}"] = {
                    "dyn": "spot" if held else "pickup", "item": s["item"], "icon": it["icon"], "label": "Поставить сюда" if held else "Взять: " + s.get("label", it["name"]).lower(),
                    "anim": "pickup", "sec": 0.0, "obj": None, "x": p["x"], "y": p["y"], "z": p["z"], "rotY": p.get("rotY", 0), "q": q["id"], "s": i, "n": s["have"]}
        return out

    def _asleep(self, npc: Any) -> bool:
        n = npc_of(self.sim, npc) if npc else None
        return n is not None and activity_of(n)[0] == "sleep"

    def _show(self, oid: str, state: dict, players: Iterable[str]) -> None:
        """State of a quest thing. It is kept with the other objects for the welcome message, but only its players hear about it."""
        obj, to = self.sim.objects, set(players)
        st = getattr(obj, "_st", None)
        if st is None:
            obj.set(oid, **state)
            return
        old = st.get(oid)
        new = {**state, "players": sorted(p[2:] for p in to)}
        if old != new:
            st[oid] = new
            for w in to:
                self.bus.push(("player", w), {"type": "object", "id": oid, **new})
            for p in set((old or {}).get("players", ())) - set(new["players"]):       # who left the errand
                self.bus.push(("player", "p:" + str(p)), {"type": "object", "id": oid, "gone": True})

    def _hide(self, oid: str) -> None:
        self.dyn.pop(oid, None)
        old = getattr(self.sim.objects, "_st", {}).pop(oid, None) or {}
        for p in old.get("players", ()):
            self.bus.push(("player", "p:" + str(p)), {"type": "object", "id": oid, "gone": True})
        sl = getattr(self.sim, "slots", None)
        if sl is not None:
            sl.items.pop(oid, None)

    def _place(self, oid: str, d: dict, players: Iterable[str]) -> None:
        sl, new = getattr(self.sim, "slots", None), oid not in self.dyn
        self.dyn[oid] = d
        state = dict(quest=1, dyn=d["dyn"], item=d["item"], icon=d["icon"], label=d["label"], anim=d["anim"], sec=d["sec"], ref=d["obj"], x=d["x"], y=d["y"], z=d["z"], rotY=d["rotY"])
        self._show(oid, {**state, "trace": d["trace"]} if d.get("trace") else state, players)
        if new and sl is not None and hasattr(sl, "items"):       # so that the generic distance check of `use` works
            sl.items[oid] = {"id": oid, "kind": "quest_" + d["dyn"], "label": d["label"], "b": None, "level": 0, "x": d["x"], "y": d["y"], "z": d["z"], "rotY": d["rotY"],
                             "ref": oid, "tags": ["quest"], "slots": [{"x": d["x"], "y": d["y"], "z": d["z"], "rotY": d["rotY"], "pose": "stand",
                                                                      "ax": d["x"], "ay": d["y"], "az": d["z"], "arot": d["rotY"]}]}

    def _notes(self) -> None:
        """Night: a resident who sleeps has left a note at the own door, the errand can be taken from it."""
        want = {}
        for w in online(self.sim):
            n = 0
            for q in self.visible(w):
                if n < NOTES and q.get("for") and self._asleep(q["giver"]) and q["giver"] in RESIDENTS:
                    q["note"] = q.get("note") or self.places.door(person(q["giver"]))
                    if q["note"]:
                        want[f"q:note:{q['id']}"] = q
                        n += 1
        for oid in [o for o, d in self.dyn.items() if d.get("note") and o not in want]:
            self._hide(oid)
        for oid, q in want.items():
            if oid not in self.dyn:
                a = q["note"]
                self._place(oid, {"dyn": "spot", "item": None, "icon": "📌", "label": f"Записка на двери: {q['title']}", "anim": "read", "sec": 1.5, "obj": None, "trace": "note",
                                  "x": a["x"], "y": a["y"], "z": a["z"], "rotY": a["rotY"], "q": q["id"], "s": -1, "n": 0, "note": True}, [q["for"]])

    def _sync(self, q: dict) -> None:
        want = self._wanted(q)
        for oid in [o for o, d in self.dyn.items() if d["q"] == q["id"] and o not in want]:
            self._hide(oid)
        for oid, d in want.items():
            self._place(oid, d, q["players"])

    def use(self, pid: Any, oid: str) -> Optional[Result]:
        w, d = norm(pid), self.dyn.get(oid)
        if not d:
            return fail("Этого здесь уже нет") if str(oid).startswith("q:") else None
        if d.get("note"):
            q, b = self.offers.get(d["q"]), player_body(self.sim, w)
            if b is None or self.dist(b, d) > USE_R:
                return fail("Подойдите ближе")
            r = self.accept(w, d["q"], note=True)
            return ok(text=f"Записка от {named(q['giver']):r}: «{q['desc']}»", anim="read", sec=1.5) if r else r
        q = self.active[d["q"]]
        if w not in q["players"]:
            return fail("Это чужое поручение")
        b = player_body(self.sim, w)
        if b is None or self.dist(b, d) > USE_R:
            return fail("Подойдите ближе")
        if w in self.busy:
            return fail("Руки уже заняты делом")
        s = q["steps"][d["s"]]
        for i, n in (s.get("use") or {}).items():
            if self._has(q, w, i) < n:
                it = self.sim.economy.items[i]
                return fail(f"Нужно: {it['name'].lower()} ×{n}")
        if s["k"] == "carry" and s.get("holder") not in (None, w):
            return fail("Это уже несёт напарник")
        if s["k"] == "carry" and not s.get("holder") and getattr(b, "carry", None):
            return fail("Руки заняты")
        if s.get("pair") and not any(p != w and self.dist(player_body(self.sim, p), d) <= 6 for p in q["players"]):
            return fail("Одному не справиться: нужен напарник рядом")
        if any(o["obj"] == oid for o in self.busy.values()):
            return fail("Здесь уже работают")
        if d["sec"] > 0:
            self.busy[w] = {"obj": oid, "left": float(d["sec"]), "q": q["id"]}
            b.anim, b.rot = d["anim"], d["rotY"]
            return ok(text=d["label"], anim=d["anim"], sec=d["sec"], rot=d["rotY"])
        self._used(w, oid)
        return ok(text=d["label"], anim=d["anim"], sec=0.8)

    def _used(self, w: str, oid: str) -> None:
        d = self.dyn[oid]
        q, eco = self.active[d["q"]], self.sim.economy
        s = q["steps"][d["s"]]
        b = player_body(self.sim, w)
        if s["k"] == "carry":
            if s.get("holder"):
                s["holder"], s["lies"] = None, None
                s["have"] += 1
                b.carry = None
                self.bus.emit("delivered", who=w, item=s["item"], to=s["to"][d["n"]].get("label", ""))
            else:
                s["holder"] = w
                b.carry = eco.items[s["item"]].get("prop", "box")
        else:
            for i, n in (s.get("use") or {}).items():
                self._spend(q, w, i, n)
            p = s["points"][d["n"]]
            p["ok"] = True
            if s.get("real", d["n"]) != d["n"]:                    # an empty place of a search
                miss = s["miss"]
                self.toast(w, miss if isinstance(miss, str) else miss[sum(bool(x.get("ok")) for x in s["points"]) % len(miss) - 1])
                self._sync(q)
                return
            s["have"] += 1
            got = s.get("item") if s["dyn"] == "pickup" else s.get("gives")
            if got:
                n = int(s.get("gives_n", 1))
                self._gain(q, w, got, n)
                self.bus.emit("gathered", who=w, item=got, n=n, qty=n)
            if p.get("obj") and s.get("state"):
                pos = {"x": p["x"], "y": p["y"], "z": p["z"]} if s.get("state_pos") else {}
                self.sim.objects.set(p["obj"], **s["state"], **pos)
            fix = p.get("obj") if s.get("fix") == "*" else s.get("fix")
            if fix:
                self.sim.events.repair(fix, by=w)
                self.bus.emit("repaired", who=w, id=fix)
            if s.get("delivered"):
                self.bus.emit("delivered", who=w, item=s["delivered"], to=p.get("label", ""))
        if s["have"] >= s["n"]:
            self._finish_step(q, d["s"], w)
        else:
            self._sync(q)
        self._dirty.update(q["players"])

    def put_down(self, pid: Any) -> Result:
        w = norm(pid)
        for q in self.active.values():
            for i in self.current(q):
                s = q["steps"][i]
                if s["k"] == "carry" and s.get("holder") == w:
                    b = player_body(self.sim, w)
                    t = s["to"][s["have"]]
                    if b is not None and self.dist(b, t) <= USE_R:
                        self._used(w, f"q:{q['id']}:{i}:t{s['have']}")
                    else:
                        self._set_down(q, s, w)
                        self._sync(q)
                    return ok()
        return fail("У вас ничего нет в руках")

    def _set_down(self, q: dict, s: dict, w: str) -> None:
        b = player_body(self.sim, w)
        s["holder"] = None
        if b is not None:
            b.carry = None
            s["lies"] = {"x": round(b.x, 2), "y": round(b.y, 2), "z": round(b.z, 2), "rotY": 0, "label": ""}

    # -- dialogs ---------------------------------------------------------------------------
    def dialog_options(self, pid: Any, npc: Any) -> list[dict]:
        w, n, joins = norm(pid), norm(npc), 0
        out: list[dict] = []
        for q in self.active.values():
            if w not in q["players"]:
                if q["coop"] and q["giver"] == n and len(q["players"]) < 4 and joins < 3:
                    joins += 1
                    out.append({"id": f"q:join:{q['id']}", "label": f"Помочь вместе: {q['title'].lower()}", "icon": "🤝"})
                continue
            for i in self.current(q):
                s = q["steps"][i]
                if s["k"] == "talk" and s["npc"] == n:
                    out.append({"id": f"q:step:{q['id']}:{i}", "label": s["say"], "icon": "❗"})
                elif s["k"] in ("choice", "quiz") and s["npc"] == n:
                    out.append({"id": f"q:step:{q['id']}:{i}", "label": s["say"], "icon": "❗" if s["k"] == "choice" else "❓"})
                elif s["k"] == "give" and s["npc"] == n and self._has(q, w, s["item"]) >= s["n"]:
                    it = self.sim.economy.items[s["item"]]
                    out.append({"id": f"q:step:{q['id']}:{i}", "label": f"Отдать: {(s.get('name') or it['name']).lower()}" + (f" ×{s['n']}" if s["n"] > 1 else ""), "icon": it["icon"]})
                elif s["k"] == "invite" and n in RESIDENTS and n not in s.get("yes", ()) and n not in s.get("no", ()):
                    out.append({"id": f"q:step:{q['id']}:{i}", "label": s["say"], "icon": "💌"})
        rep = int(getattr(player_body(self.sim, w), "rep", 0) or 0)
        for q in self.visible(w):
            if q["giver"] == n and q["need_rep"] <= rep:
                out.append({"id": f"q:offer:{q['id']}", "label": q["title"], "icon": "❗"})
        return out

    def on_option(self, pid: Any, npc: Any, option: str) -> Optional[dict]:
        if not str(option).startswith("q:"):
            return None
        w, n = norm(pid), norm(npc)
        p = option.split(":")
        act, qid = p[1], p[2] if len(p) > 2 else ""
        if act == "offer":
            q = self.offers.get(qid)
            if not q or q["giver"] != n or q.get("for") not in (None, w):
                return {"text": "Уже всё решилось, но спасибо, что спросили!", "options": []}
            r = self._reward(q)
            extra = "".join(f", {self.sim.economy.items[i]['name'].lower()}" for i in q["items"])
            pay = (f"{r['money']} монет, " if r["money"] else "") + f"{r['xp']} опыта{extra}"
            return {"text": q["desc"] + ("\n\nДело для двоих: понадобится напарник." if TEMPLATES[q["tpl"]]["players"] > 1 else "") + f"\n\nНаграда: {pay}.",
                    "options": [{"id": f"q:accept:{qid}", "label": "Берусь!", "icon": "✅"}, {"id": f"q:no:{qid}", "label": "Не сейчас", "icon": "✖️"}]}
        if act in ("accept", "join"):
            r = self.accept(w, qid)
            if not r:
                return {"text": r["error"], "options": []}
            q = self.active.get(qid)
            cur = q["steps"][self.current(q)[0]]["text"] if q and self.current(q) else ""
            return {"text": ("Выручаешь! " if act == "accept" else "Вдвоём быстрее! ") + (f"Первым делом: {cur[0].lower() + cur[1:]}." if cur else ""), "options": [], "close": False}
        if act == "no":
            return {"text": "Понимаю. Если передумаешь — я здесь.", "options": []}
        if act == "step":
            q = self.active.get(qid)
            i = int(p[3]) if len(p) > 3 and p[3].isdecimal() else -1
            if not q or w not in q["players"] or i not in self.current(q):
                return {"text": "Хм, о чём это вы?", "options": []}
            s = q["steps"][i]
            if s["k"] in ("choice", "quiz") and s["npc"] == n:
                return {"text": s["ask"], "options": [{"id": f"q:pick:{qid}:{i}:{j}", "label": o["label"], "icon": o.get("icon", "💬")} for j, o in enumerate(s["options"])]}
            return {"text": self._speak(q, i, w, n), "options": []}
        if act == "pick":
            q = self.active.get(qid)
            i, j = (int(p[3]), int(p[4])) if len(p) > 4 and p[3].isdecimal() and p[4].isdecimal() else (-1, -1)
            if not q or w not in q["players"] or i not in self.current(q) or q["steps"][i]["k"] not in ("choice", "quiz") or q["steps"][i]["npc"] != n or j >= len(q["steps"][i]["options"]):
                return {"text": "Хм, о чём это вы?", "options": []}
            return self._pick(q, i, j, w)
        return None

    def _pick(self, q: dict, i: int, j: int, w: str) -> dict:
        s = q["steps"][i]
        o = s["options"][j]
        if s["k"] == "quiz":
            if not o["ok"]:
                return {"text": o["reply"], "options": [{"id": f"q:step:{q['id']}:{i}", "label": "Подумать ещё", "icon": "🤔"}]}
            self._finish_step(q, i, w)
            return {"text": o["reply"], "options": []}
        q["pick"] = s["picked"] = o["key"]
        if o.get("reward"):
            q.update(REWARDS[o["reward"]])
        q["likes"] = q["likes"] + o.get("likes", [])
        q["dislikes"] = q.get("dislikes", []) + o.get("dislikes", [])
        q["items"] = {**q["items"], **o.get("items", {})}
        q["unlock"] = o.get("unlock") or q["unlock"]
        q["steps"][i + 1:i + 1] = o.pop("steps", [])
        self.bus.emit("quest_choice", who=w, quest=q["id"], tpl=q["tpl"], choice=o["key"])
        for f in o["fx"]:
            self._fx(q, w, f)
        self._finish_step(q, i, w)
        return {"text": o["reply"], "options": []}

    def _speak(self, q: dict, i: int, w: str, n: str) -> str:
        s, eco = q["steps"][i], self.sim.economy
        if s["k"] == "talk" and s["npc"] == n:
            self._finish_step(q, i, w)
            return s["reply"]
        if s["k"] == "give" and s["npc"] == n:
            if not self._spend(q, w, s["item"], s["n"]):
                return "А где же обещанное?"
            q["lent"] = [l for l in q["lent"] if not (l[0] == w and l[1] == s["item"])]
            if eco.items[s["item"]]["kind"] != "quest":
                eco.give(n, s["item"], s["n"])
            s["have"] = s["n"]
            self.bus.emit("delivered", who=w, item=s["item"], to="n:" + n)
            self._finish_step(q, i, w)
            return s["reply"]
        if s["k"] == "invite":
            h = now_h(self.sim)
            if s["asked"].get(n, -99) > h - 4:
                return "Я же говорю: сегодня никак. Может, позже."
            s["asked"][n] = h
            v = self.relation(w, n)
            if v < -20 or self.rng.random() > 0.72 + v / 150:
                return self.rng.choice(["Сегодня никак, дел по горло.", "Спасибо, но я сегодня не в настроении.", "Меня уже ждут в другом месте, прости."])
            s["yes"].append(n)
            s["have"] = len(s["yes"])
            self.rel_change(w, n, 3, "приглашение")
            if s.get("ev"):
                self.sim.events.invite(s["ev"], n)
            if s["have"] >= s["n"]:
                self._finish_step(q, i, w)
            self._dirty.update(q["players"])
            return self.rng.choice(["С удовольствием приду!", "О, наконец-то повод выбраться! Буду.", "Приду обязательно. Что принести?"])
        return "Хм?"

    def on_give(self, pid: Any, npc: Any, item: str) -> Optional[str]:
        w, n = norm(pid), norm(npc)
        for q in list(self.active.values()):
            if w in q["players"]:
                for i in self.current(q):
                    s = q["steps"][i]
                    if s["k"] == "give" and s["npc"] == n and s["item"] == item and self._has(q, w, item) >= s["n"]:
                        return self._speak(q, i, w, n)
        return None

    # -- views -----------------------------------------------------------------------------
    def _reward(self, q: dict) -> dict:
        r = {"money": q["money"] + q["refund"], "xp": q["xp"], "rep": q["rep"]}
        if q["items"]:
            r["items"] = q["items"]
        return r

    def _target(self, q: dict, s: dict, w: str) -> Optional[dict]:
        k, b = s["k"], player_body(self.sim, w)

        def near(l: list[dict]) -> Optional[dict]:
            return min(l, key=lambda p: math.hypot(p["x"] - b.x, p["z"] - b.z) if b is not None else 0) if l else None
        t: Optional[dict] = None
        ent = "n:" + s["npc"] if k in ("talk", "give", "relation", "choice", "quiz", "team") else s.get("ent") if k == "find" else None
        if ent:
            e = self.ent(ent)
            if k == "find":
                t = s["at"]                           # only the rumour about the place, the pet itself must be found
            elif e is not None:
                t = {"x": e.x, "y": e.y, "z": e.z, "label": str(named(s["npc"])) if s["npc"] in RESIDENTS else getattr(e, "name", ""), "ent": ent}
        elif k == "points":
            t = near([p for p in s["points"] if not p.get("ok")])
        elif k == "carry":
            t = s["to"][min(s["have"], s["n"] - 1)] if s.get("holder") else s.get("lies") or s["from"][min(s["have"], s["n"] - 1)]
        elif k in ("goto", "party", "attend", "invited", "work"):
            t = s["at"]
        elif k in ("escort", "lead"):
            t = s["to"]
        elif k == "obtain":
            shop = self.sim.economy.shop_for(s["item"], True, s["n"]) or self.sim.economy.shop_for(s["item"])
            t = self.places.door(shop) if shop and shop != "market" else None
        elif k == "cook" and getattr(self.sim, "campaign", None) is not None and not self._lacks(s, w):
            t = self.sim.campaign._own(w[2:], "cook")
        if not t:
            return None
        out = {"x": round(t["x"], 1), "y": round(t.get("y", 0), 1), "z": round(t["z"], 1), "label": t.get("label") or ""}
        if t.get("ent"):
            out["ent"] = t["ent"]
        return out

    def view(self, q: dict, w: str) -> dict:
        cur = self.current(q) if q["state"] == "active" else []
        steps = []
        for i, s in enumerate(q["steps"]):
            n = s.get("min") if s["k"] in ("work", "relation") else s.get("n", 1)
            if s.get("real") is not None:
                n = 1
            d = {"text": s["text"] + (f" ({min(s['have'], n)}/{n})" if n and n > 1 and s["k"] != "give" else f" ×{n}" if n and n > 1 else ""), "done": s["done"]}
            if i in cur:
                d["active"] = True
                if s.get("limit"):
                    d["until"] = round(s.get("t0", now_h(self.sim)) + s["limit"], 3)
                shut = self._shut(s)
                if s["k"] == "cook":
                    shut = f"нужно: {lack}" if (lack := self._lacks(s, w)) else "у плиты на своей кухне"
                if shut:
                    d["text"] += f" ({shut})"
                t = self._target(q, s, w)
                if t:
                    d["target"] = t
            steps.append(d)
        return {"id": q["id"], "title": q["title"], "desc": q["desc"], "giver": "n:" + q["giver"], "giverName": str(named(q["giver"])), "kind": q["kind"], "steps": steps,
                "reward": self._reward(q), "expires": round(q["expires"], 2), "players": [p[2:] for p in q["players"]], "coop": q["coop"]}

    def log(self, pid: Any) -> dict:
        w = norm(pid)
        rep = int(getattr(player_body(self.sim, w), "rep", 0) or 0)
        return {"active": [self.view(q, w) for q in self.active.values() if w in q["players"]],
                "available": [{"npc": "n:" + q["giver"], "quest": self.view(q, w)} for q in self.visible(w) if q["need_rep"] <= rep],
                "done": self.st(w)["done"], "stories": self.stories(w), "pay": living.terms(w) if (living := getattr(self.sim, "living", None)) is not None else None}

    def markers(self, pid: Any = None) -> set[str]:
        return {q["giver"] for q in self.visible(pid)} if pid is not None else {q["giver"] for q in self.offers.values()}

    # -- time --------------------------------------------------------------------------------
    def tick(self, dt: float) -> None:
        for w, j in list(self.busy.items()):
            b, d = player_body(self.sim, w), self.dyn.get(j["obj"])
            if b is None or d is None or self.dist(b, d) > USE_R:
                self.busy.pop(w)
                if b is not None and d is not None:
                    self.toast(w, "Работа прервана")
                continue
            j["left"] -= dt
            if b.anim in ("idle", None):
                b.anim = d["anim"]
            if j["left"] <= 0:
                self.busy.pop(w)
                b.anim = "idle"
                self._used(w, j["obj"])
        self._t += dt
        if self._t >= 0.4:
            self._t = 0.0
            self._slow()
        self._t_offer += dt
        self.places.lazy = True
        if self._t_offer >= 4.0:
            self._t_offer = 0.0
            self._generate()
        self._t_hungry -= dt
        if self._t_hungry <= 0:
            self._t_hungry = 3.0
            self._notes()
            self._hungry = sorted((w for w in online(self.sim) if len(self.own.get(w, ())) < PERSONAL), key=lambda w: len(self.own.get(w, ())))
        if self._hungry:
            self._serve()
        self.places.lazy = False
        self._t_tgt += dt
        if self._t_tgt >= 5.0:                         # residents walk, their compass marks follow
            self._t_tgt = 0.0
            for w in {w for q in self.active.values() for w in q["players"]}:
                sig = [(t and (t["x"] // 5, t["z"] // 5), self._shut(q["steps"][i])) for q in self.active.values() if w in q["players"] for i in self.current(q)
                       for t in (self._target(q, q["steps"][i], w),)]
                if sig != self._sig.get(w):
                    self._sig[w] = sig
                    self._dirty.add(w)
        self.flush()

    def _lacks(self, s: dict, w: str) -> str:
        """What the cook still has to get, in words."""
        eco, need = self.sim.economy, self.sim.economy.recipes[s["item"]]["ingredients"]
        lack = {i: n - eco.count(w, i) for i, n in need.items() if eco.count(w, i) < n}
        return ", ".join(eco.items[i]["name"].lower() + (f" ×{n}" if n > 1 else "") for i, n in lack.items()) + \
            ("; рыбу ловят удочкой у причала, удочку продают на ферме" if "fish_raw" in lack else "") if lack else ""

    def _shut(self, s: dict) -> Optional[str]:
        """Why the step cannot be done at this hour: the resident sleeps, the shops or the building are closed. None = it can."""
        k, doors, eco = s["k"], getattr(self.sim, "doors", None), self.sim.economy
        opens = lambda b: f"откроется в {int((eco.shops.get(b, {}).get('open') or doors.hours(b))[0])}:00"       # the till may open later than the door
        if k in ("talk", "give", "choice", "quiz", "team") and self._asleep(s["npc"]):
            return "сейчас спит, приходите утром"
        if k in ("escort", "lead") and any(e.startswith("n:") and self._asleep(e) for e in s["ents"]):
            return "сейчас спит, приходите утром"
        if k == "obtain" and not eco.shop_for(s["item"], True):
            b = eco.shop_for(s["item"])
            return "всё раскупили, скоро привезут" if b is None else f"{self.places.bname(b)}: {opens(b)}" if b != "market" and doors is not None else None
        if k in ("points", "goto") and doors is not None:
            p = next((p for p in s["points"] if not p.get("ok")), None) if k == "points" else s["at"]
            b = self.places.inside(p) if p else None
            if b and doors.is_public(b) and not doors.is_open_hours(b):
                return opens(b)
        return None

    def _slow(self) -> None:
        h = now_h(self.sim)
        dh = max(0.0, h - (self._last_h if self._last_h is not None else h))
        self._last_h = h
        for n in all_npcs(self.sim):
            if n.id in RESIDENTS and getattr(n, "house", None):
                HOME[n.id] = n.house
        for q in list(self.offers.values()):
            if h > q["expires"]:
                self._close(q, "expired")
        here = set(online(self.sim))
        for q in list(self.active.values()):
            if not here.intersection(q["players"]):            # nobody of them is in the city: the clock of the task stands
                q["expires"] += dh
                for s in q["steps"]:
                    if s.get("limit") and s.get("t0") is not None:
                        s["t0"] += dh
                continue
            if q["expires"] < h + 4 and any(self._shut(q["steps"][i]) for i in self.current(q)):
                q["expires"] = h + 4                           # night is not the player's fault: four hours are left when the door opens
            if h > q["expires"]:
                for w in q["players"]:
                    self.rel_change(w, q["giver"], -3, "не помог вовремя")
                self._fail(q, "время вышло")
                continue
            for i in self.current(q):
                if q["state"] == "active" and not q["steps"][i]["done"] and self._poll(q, q["steps"][i], dh):
                    self._finish_step(q, i, q["players"][0])
                    break

    def flush(self) -> None:
        pl = online(self.sim)
        for w in pl if self._all_dirty else [p for p in pl if p in self._dirty]:
            self.bus.push(("player", w), {"type": "quests", **self.log(w)})
        self._dirty.clear()
        self._all_dirty = False

    # -- persistence ---------------------------------------------------------------------------
    def to_state(self) -> dict:
        return json.loads(json.dumps({"seq": self.seq, "h": self._last_h, "offers": self.offers, "active": self.active, "stats": self.stats, "cool": self.cool}))

    def load_state(self, st: Optional[dict]) -> None:
        if not st:
            return
        st = json.loads(json.dumps(st))
        self.seq, self.stats, self.cool = st.get("seq", 0), st.get("stats", {}), st.get("cool", {})
        self._last_h = st.get("h")                     # the hours while the server slept do not count for the tasks either
        self.offers, self.own = {}, {}
        for q in st.get("offers", {}).values():
            if q["tpl"] in TEMPLATES and (q.get("for") or TEMPLATES[q["tpl"]]["shared"]):
                self._put_offer(q)
        self.active = {i: q for i, q in st.get("active", {}).items() if q["tpl"] in TEMPLATES}
        obj = getattr(self.sim, "objects", None)
        for o in [o for o in getattr(obj, "_st", {}) if o.startswith("q:")]:
            obj._st.pop(o)
        self.dyn.clear()
        for i in [i for i in getattr(getattr(self.sim, "slots", None), "items", {}) if i.startswith("q:")]:
            self.sim.slots.items.pop(i)
        for q in self.active.values():
            for s in q["steps"]:
                if s.get("holder"):                    # the thing waits where it was taken from
                    s["holder"] = None
            for i in self.current(q):
                s = q["steps"][i]
                if s["k"] == "escort":
                    for e in s["ents"]:
                        self.order(e, "follow", who=q["players"][0], label="Идёт вместе с вами")
                elif s["k"] == "lead":
                    self._send(q, s)
            self._sync(q)
        self._all_dirty = True


PACKS = load_packs()
