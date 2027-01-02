"""The living town: owns every subsystem and advances them.

    sim = Sim(world, physics, nav, residents_doc, state | None, seed)
    sim.tick(dt)            dt = real seconds x speed; cut into sub-steps when large
    sim.advance(hours)      catch up after downtime: coarse history, then a really simulated last stretch
"""
from __future__ import annotations

import logging
import math
import random
import time
from typing import Any, Iterable, Optional

from .bus import EventBus
from .clock import Clock, Weather
from .guard import Guard
from .npc import Mover, Npc
from .objects import Doors, Objects, Slots
from .pets import SOLD, Pets
from .schedule import BEDS, Option, Places, Planner, within
from .social import PARTIES, Parties, Relations, Social, nid
from .vehicles import Vehicles

log = logging.getLogger("sim")

MAX_STEP = 0.25           # s, longest sub-step
NEAR = 80.0               # m to a player: full movement model
HOLIDAYS = {"newyear", "new_year"}      # nobody sleeps or works through these
FEST = {"neighbours_party", "market_day", "fishing_contest", "birthday", "concert", "party"}
C_ROAD = 18               # nav cost of the roadway and above


THOUGHTS = 3                            # new plans per step, the others wait for the next one
CELL = 32.0                             # side of a cell of the players' grid, m
SYSTEMS = ("economy", "quests", "events", "homes", "vitals", "campaign", "mayor", "holiday", "careers", "folk", "transport")


class PlayerBody:
    """Body of a player; actions.py moves it."""

    def __init__(self, pid: Any = 0, x: float = 0.0, y: float = 0.0, z: float = 0.0, rot: float = 0.0, **kw: Any) -> None:
        self.pid, self.x, self.y, self.z, self.rot = pid, x, y, z, rot
        self.anim, self.emo, self.carry, self.prop = "idle", "neutral", None, None
        self.location: Any = None
        self.slot: Any = None
        self.money, self.xp, self.level, self.rep = 0, 0, 1, 0
        self.items: dict[str, int] = {}
        self.name, self.look, self.outfit, self.outfitKey = "", None, None, None
        self.online, self.hidden = True, False
        self.r, self.speed = 0.25, 0.0
        self._last = (x, z)
        for k, v in kw.items():
            setattr(self, k, v)

    @property
    def eid(self) -> str:
        return f"p:{self.pid}"


class Sim:
    def __init__(self, world: dict, physics: Any, nav: Any, residents: Any, state: Optional[dict] = None, seed: int = 20261231, **_: Any) -> None:
        self.world, self.physics, self.nav, self.residents, self.seed = world, physics, nav, residents, int(seed or 0)
        doc = residents if isinstance(residents, dict) else {"residents": residents or []}
        self.rng = random.Random(self.seed)
        self.guard = Guard()                                # errors of the subsystems by name: guard.errors
        self.bus = EventBus(self.guard)
        self.clock = Clock(self.bus)
        self.weather = Weather(self.clock, self.bus, self.seed)
        self.doors = Doors(world, physics, self.bus, self.clock)
        self.objects = Objects(world, self.bus)
        self.slots = Slots(world, self.bus)
        self.places = Places(world, self.slots, physics)
        self.buildings: dict[str, dict] = self.places.buildings
        self.relations = Relations(self.bus, self.clock)
        self.players: dict[Any, Any] = {}
        self._pl_grid: dict[tuple[int, int], list] = {}
        self._pets_doc = {p["id"]: p for p in doc.get("pets", ())}
        self.traits = doc.get("traits", {})
        self.hair_styles = doc.get("hairStyles") or ["short"]
        self.npcs: dict[str, Npc] = {r["id"]: Npc(self, r, self.traits) for r in doc.get("residents", ())}
        for n in self.npcs.values():
            self.doors.add_member(n.house, n.eid)
        # shared with the activities
        self.house_meal: dict[str, float] = {}
        self.last_shop: dict[str, float] = {}
        self.stage: dict[str, str] = {}
        self.pending_revoke: list[tuple[str, str]] = []
        self.observers: list[tuple[float, float]] = []      # extra points treated like a watching player
        self.nav_budget = 0.0025
        self.stats = {"ticks": 0, "avg_ms": 0.0, "max_ms": 0.0}
        self.pets = Pets(self, list(self._pets_doc.values()))
        for p in self.pets.values():
            self.doors.add_member(p.house, p.eid)
        self.doors.near = self._door_busy
        self.doors.whereis = self._whereis
        self._n = 0
        self._hash: dict[tuple[int, int], list] = {}
        self._pl: list[Any] = []
        self._inner: dict[str, list] = {}
        self._events_at, self._events = -1.0, {}
        self._lit: set[str] = set()
        self._occ: set[str] = set()
        self._sec = 0.0
        self.social = Social(self)
        self.planner = Planner(self)
        for k in SYSTEMS:
            setattr(self, k, None)
        self.economy = self._make("economy", "Economy", seed=self.seed)
        self.quests = self._make("quests", "Quests", seed=self.seed)
        self.events = self._make("events", "Events", seed=self.seed)
        self.homes = self._make("homes", "Homes")
        self.vitals = self._make("vitals", "Vitals")
        self.campaign = self._make("campaign", "Campaign")
        self.building_states = {b: d["initial"] for b, d in self.buildings.items() if d.get("initial", "built") != "built"}
        self.bus.on("building_state", self._on_building)
        self.bus.on("rehoused", self._on_rehoused)
        self.mayor = self._make("mayor", "Mayor")
        self.holiday = self._make("holiday", "HolidayCalendar")
        self.careers = self._make("careers", "Careers", seed=self.seed)
        self.folk = self._make("townsfolk", "Townsfolk")
        self.vehicles = Vehicles(self, world)
        self.transport = self._make("transport", "Transport")          # trams: economy and careers are there already
        self.parties = Parties(self)
        self._systems = [s for s in (getattr(self, k) for k in SYSTEMS) if s is not None and hasattr(s, "tick")]
        if getattr(self, "goods", None) is not None and self.homes is not None and self.events is not None:
            self.goods.enable(*SOLD, *(f"events:{k}" for k in PARTIES))          # these really happen in the world
        self.bus.on("hour", self._on_hour)
        self.bus.on("season", self._on_season)
        self.bus.on("event_started", self._on_event)
        self.bus.on("event_ended", self._on_event_end)
        self._gatherings: dict[str, dict] = {}
        self._festive = False
        self._kept: dict[str, Any] = {}
        self._thoughts = THOUGHTS
        for b in sorted({b for b in self.buildings if b.startswith("pub_")} | {n.house for n in self.npcs.values()}):
            if b in self.places.entry:
                self._points_in(b)                  # 10 ms each: now, not in the middle of the game
        self._read_buildings()
        if state:
            self.load_state(state)
        else:
            self.social.seed_relations()
            for n in self.npcs.values():
                self.put(n)
            for p in self.pets.values():
                self._put_pet(p)
        if self.folk is not None:
            self.folk.warm()
        self._rehash()

    def _make(self, module: str, cls: str, **kw: Any) -> Any:
        try:
            m = __import__(f"{__package__}.{module}", fromlist=[cls])
            return getattr(m, cls)(self, **kw)
        except ImportError as e:
            log.warning("module %s is absent: %s", module, e)
            return None

    # -- time -------------------------------------------------------------------
    def tick(self, dt: float) -> None:
        t0 = time.perf_counter()
        n = max(1, math.ceil(dt / MAX_STEP - 1e-6))
        if n > 40:                                   # x60 in dev mode: longer steps instead of an endless loop
            n = max(40, math.ceil(dt / 0.5))
        for _ in range(n):
            self._step(dt / n)
        ms = (time.perf_counter() - t0) * 1000
        s = self.stats
        s["ticks"] += 1
        s["avg_ms"] += (ms - s["avg_ms"]) * (0.02 if s["ticks"] > 50 else 1.0 / s["ticks"])
        s["max_ms"] = max(s["max_ms"], ms)

    def may_think(self) -> bool:
        self._thoughts -= 1
        return self._thoughts >= 0

    def _step(self, dt: float) -> None:
        """Every part has its own guard: an error in one of them costs its own turn only."""
        self._n += 1
        self._thoughts = THOUGHTS
        run, failed = self.guard.run, self.guard.failed
        run("clock", self.clock.tick, dt)
        run("weather", self.weather.tick, dt)
        run("objects", self.objects.tick, dt)
        run("watch_players", self._watch_players, dt)
        run("rehash", self._rehash)
        run("doors", self.doors.tick, dt)                  # after the grid is new: a leaf must not close on who has just come up to it
        run("nav", self.nav.tick, self.nav_budget)
        k, hours = self._n, self.clock.hours
        for i, n in enumerate(list(self.npcs.values())):
            n.acc += dt
            n.sec += dt
            try:
                if n.lod == 1 or (k + i) % n.lod == 0:
                    d, n.acc = n.acc, 0.0
                    n.tick(d)
                if n.sec >= 1.0:
                    s, n.sec = n.sec, 0.0
                    n.slow_tick(hours(s))
                    self._lod(n)
            except Exception:
                failed("npc", n.eid)
        for i, p in enumerate(list(self.pets.values())):
            p.acc += dt
            p.sec += dt
            lod = 10 if p.bought and p.lod > 1 and p.order_ is None else p.lod      # hundreds of players, hundreds of cats: whoever is not seen lives slowly
            if (k + i) % lod:
                continue
            d, p.acc = p.acc, 0.0
            try:
                p.tick(d)
                if p.sec >= 1.0:
                    s, p.sec = p.sec, 0.0
                    p.slow_tick(hours(s))
                    self._lod(p)
            except Exception:
                failed("pet", p.eid)
        run("social", self.social.tick, dt)
        run("vehicles", self.vehicles.tick, dt)
        for s in self._systems:
            try:
                s.tick(dt)
            except Exception:
                failed(type(s).__name__.lower())
        self._sec += dt
        if self._sec >= 1.0:
            self._sec = 0.0
            run("lights", self._lights)
            run("revokes", self._revokes)
            run("follow_homes", self._follow_homes)
            run("follow_holiday", self._follow_holiday)
            run("pets", self.pets.tick, 1.0)
            run("parties", self.parties.tick)

    def _on_hour(self, ev: dict) -> None:
        self.relations.tick()

    def _on_season(self, ev: dict) -> None:
        for n in self.npcs.values():                # the wardrobe does not fit any more: change at home
            if n.outfit not in ("sleep", "work", "home"):
                n.today["dressed"] = False

    # -- gatherings announced by other modules (New Year on the plaza) -------------------------------
    def _on_event(self, ev: dict) -> None:
        e = {**(ev.get("event") or {}), **{k: v for k, v in ev.items() if k != "event" and v is not None}}
        if e.get("id") is None or self.events is not None and e["id"] in self.events.active:
            return
        p = self.places.pois.get(str(e.get("place") or ""))
        if e.get("x") is None and p:
            e.update(x=p["x"], z=p["z"], y=0.0, r=e.get("r") or p.get("r", 10))
        if e.get("x") is None:
            return
        t = self.clock.abs_hours
        e.setdefault("start", t)
        e["until"] = e.get("until") or t + 1.5
        e["title"] = e.get("title") or "Праздник"
        e["must"] = e.get("kind") in HOLIDAYS or bool(e.get("must"))
        e.setdefault("public", True)
        self._gatherings[str(e["id"])] = e
        self._events_at = -1.0

    def _on_event_end(self, ev: dict) -> None:
        self._gatherings.pop(str(ev.get("id") or (ev.get("event") or {}).get("id")), None)
        self._events_at = -1.0

    # -- plots, building sites, moving house ------------------------------------------------------------
    def _read_buildings(self) -> None:
        """States kept by the mayor's office win over the initial ones of world.json."""
        m = self.mayor
        src = next((s for s in (getattr(m, k, None) for k in ("states", "building_states", "buildings")) if isinstance(s, dict)), None)
        for b, v in (src or {}).items():
            st = v.get("state") if isinstance(v, dict) else v
            if b in self.buildings and isinstance(st, str):
                self.building_states[b] = st
        self.places.absent = {b for b, s in self.building_states.items() if s != "built"}

    def _on_building(self, ev: dict) -> None:
        b, st = str(ev.get("id") or ev.get("building") or ev.get("buildingId") or ""), str(ev.get("state") or "")
        if b not in self.buildings or not st or self.building_states.get(b, "built") == st:
            return
        if st == "demolition":
            self.evict(b)
        self.building_states[b] = st
        self.places.absent = {k for k, s in self.building_states.items() if s != "built"}
        self._inner.pop(b, None)
        q = self.buildings[b]
        for o in [*self.npcs.values(), *self.pets.values()]:      # ways that led past (or through) the lot are outdated
            if o.moving and any((p[0] - q["x"]) ** 2 + (p[2] - q["z"]) ** 2 < 400 for p in o.path[o.pi:]):
                o.stop()
                o.nav_error = "changed"
        if b in self.places.absent:
            for n in self.npcs.values():
                if n.house == b and not self.usable(n.house):
                    self._shelter(n)

    def usable(self, b: str) -> bool:
        return b not in self.places.absent

    def building_site(self) -> Optional[str]:
        return next((b for b, s in self.building_states.items() if s in ("construction", "demolition") and b in self.places.entry), None)

    def evict(self, b: str) -> None:
        """Everybody inside walks out."""
        p = self.nav.nearest_free(*self._doorstep(b), 4.0)
        for o in [*self.npcs.values(), *self.pets.values()]:
            if p and self.building_of(o) == b:
                self.order(o.eid, "goto", x=p[0], y=p[1], z=p[2], hours=0.2, label="Выходит из дома")

    def _doorstep(self, b: str) -> tuple[float, float, float]:
        e = self.places.entry[b]
        return e["x"] + e["nx"] * 4, e["y"], e["z"] + e["nz"] * 4

    def _shelter(self, n: Npc) -> None:
        """No home and nobody has found a new one: a bed in the inn."""
        taken = {x.bed for x in self.npcs.values()}
        for b in ("pub_inn",):                      # free houses are for sale, nobody lives there
            if self.usable(b) and b in self.places.entry:
                bed = next((i for i in self.places.inside(b, BEDS) if i["id"] not in taken), None)
                if bed:
                    self.rehouse(n.id, b, bed["id"])
                    return

    def _on_rehoused(self, ev: dict) -> None:
        w = str(ev.get("who") or ev.get("npc") or "")
        if not w.startswith("p:") and (ev.get("building") or ev.get("to")):
            self.rehouse(w, str(ev.get("building") or ev.get("to")), ev.get("bed"))

    def rehouse(self, who: str, building: str, bed: Optional[str] = None, slot: int = 0) -> bool:
        """A resident moves: other key, other bed, the pets come along."""
        n = self.npcs.get(str(who).removeprefix("n:"))
        if n is None or building not in self.places.entry or (n.house == building and bed in (None, n.bed)):
            return False
        old = n.house
        if bed is None:
            taken = {x.bed for x in self.npcs.values() if x is not n}
            beds = self.places.inside(building, BEDS)
            bed = next((i["id"] for i in beds if i["id"] not in taken), beds[0]["id"] if beds else n.bed)
        self.doors.remove_member(old, n.eid)
        self.doors.add_member(building, n.eid)
        self.doors.grant_guest(n.eid, old, self.clock.abs_hours + 1.0, n.eid)      # time to walk out
        n.house, n.bed, n.bed_slot = building, bed, slot
        for p in self.pets.values():
            if p.owner is n and p.house != building:
                self.doors.remove_member(old, p.eid)
                self.doors.add_member(building, p.eid)
                p.house = building
                p._restart()
        if n.act_name in ("sleep", "home", "tv", "read", "host", "dress", "eat_home", "draw", "garden"):
            n.end_act()
        return True

    def _follow_homes(self) -> None:
        """homes.py decides who lives where."""
        hs = self.homes
        for rid, b in (getattr(hs, "npc_home", None) or {}).items():
            n = self.npcs.get(rid)
            if n is not None and n.house != b and self.usable(b) and b in self.places.entry:
                self.rehouse(rid, b, next((k for k, v in hs.npc_beds.items() if rid in v and k.startswith(b + "/")), None))

    def _follow_holiday(self) -> None:
        """While the holiday lasts it is winter and snow lies, whatever the calendar of the town says (contract 11)."""
        on = getattr(self.holiday, "active", None)
        on = bool(on() if callable(on) else on)
        if on and self.clock.forced is None:
            self._festive = True
            self.clock.force_season("winter")
            self.weather.force_snow(0.6)
        elif not on and self._festive:
            self._festive = False
            self.clock.force_season(None)
            self.weather.force_snow(None)

    def _watch_players(self, dt: float) -> None:
        self._pl = [p for p in self.players.values() if getattr(p, "online", True) and not getattr(p, "hidden", False)]
        g: dict[tuple[int, int], list] = {}
        self._pl_grid = g
        for p in self._pl:
            g.setdefault((int(p.x // CELL), int(p.z // CELL)), []).append(p)
            x, z = getattr(p, "_last", (p.x, p.z))
            v = math.hypot(p.x - x, p.z - z) / dt if dt > 0 else 0.0
            p.speed = min(6.0, getattr(p, "speed", 0.0) * 0.6 + v * 0.4)     # moves arrive in packets: smooth them
            p._last = (p.x, p.z)
            if not hasattr(p, "r"):
                p.r = 0.25

    # -- who is where --------------------------------------------------------------
    def _rehash(self) -> None:
        h: dict[tuple[int, int], list] = {}
        for src in (self.npcs.values(), self.townspeople(), self.pets.values(), self._pl, self.vehicles.parts()):
            for b in src:
                h.setdefault((int(b.x // 2), int(b.z // 2)), []).append(b)
        self._hash = h

    def townspeople(self) -> Iterable[Npc]:
        """Bodies of the light residents near players (townsfolk.py)."""
        return self.folk.active.values() if self.folk is not None else ()

    def everybody(self) -> list[Npc]:
        """All who can be met and spoken to now: the thirty and the townspeople near players."""
        return [*self.npcs.values(), *self.townspeople()]

    def resident(self, who: Any) -> Optional[Npc]:
        """One of the thirty, or a townsperson who has a body now."""
        i = str(who).removeprefix("n:")
        return self.npcs.get(i) or (self.folk.active.get(i) if self.folk is not None else None)

    def bodies_near(self, x: float, z: float) -> list[Any]:
        cx, cz, h, out = int(x // 2), int(z // 2), self._hash, []
        for i in (cx - 1, cx, cx + 1):
            for j in (cz - 1, cz, cz + 1):
                b = h.get((i, j))
                if b:
                    out += b
        return out

    def npcs_near(self, x: float, z: float, r: float) -> list[Npc]:
        return [n for n in self.npcs.values() if abs(n.x - x) <= r and abs(n.z - z) <= r and (n.x - x) ** 2 + (n.z - z) ** 2 <= r * r]

    def players_near(self, x: float, z: float, r: float) -> list[Any]:
        return list(self._players_at(x, z, r))

    def road_bodies(self, x: float, z: float, r: float) -> list[Any]:
        out: list[Any] = []
        for src in (self.npcs.values(), self.townspeople(), self.pets.values(), self._pl, self.vehicles.parts()):
            out += [b for b in src if abs(b.x - x) < r and abs(b.z - z) < r and not getattr(b, "building", None)]
        return out

    def near_players(self, o: Any, r: float) -> bool:
        return any(True for _ in self._players_at(o.x, o.z, r))

    def _players_at(self, x: float, z: float, r: float) -> Iterable[Any]:
        """Hundreds of players: only the cells around the point are looked at."""
        g, q = self._pl_grid, r * r
        for i in range(int((x - r) // CELL), int((x + r) // CELL) + 1):
            for j in range(int((z - r) // CELL), int((z + r) // CELL) + 1):
                for p in g.get((i, j), ()):
                    if (p.x - x) ** 2 + (p.z - z) ** 2 <= q:
                        yield p

    def watched(self, x: float, z: float, r: float = NEAR) -> bool:
        return any(True for _ in self._players_at(x, z, r)) or any((a - x) ** 2 + (b - z) ** 2 <= r * r for a, b in self.observers)

    def _lod(self, o: Any) -> None:
        """How often a body decides and moves depends on the distance to the closest player."""
        o.near_player = self.watched(o.x, o.z)
        o.lod = 1 if o.near_player else 3 if self.watched(o.x, o.z, NEAR * 2) else 5

    def body_of(self, who: Any) -> Any:
        k, _, i = str(who).partition(":")
        if k == "n":
            return self.resident(i)
        if k == "a":
            return self.pets.get(i)
        if k == "p":
            return self.player(i)
        return self.resident(k) or self.player(who)

    def player(self, pid: Any) -> Any:
        """Any form of a player's id: 27, "27", "p:27", negative numbers of dev logins, other opaque keys."""
        if pid in self.players:
            return self.players[pid]
        s = str(pid).removeprefix("p:")
        try:
            return self.players.get(int(s)) or self.players.get(s)
        except ValueError:
            return self.players.get(s)

    def where(self, x: float, y: float, z: float) -> tuple[Optional[str], int, Optional[str]]:
        """(building, level, room). The upper half of a staircase is missed by a plain locate(): look a little higher there."""
        r = self.physics.locate(x, y, z)
        if r[0] is None:
            q = self.physics.locate(x, y + 1.05, z)
            if q[0] is not None and q[1] > 0:
                return q
        return r

    def building_of(self, o: Any) -> Optional[str]:
        return self.where(o.x, o.y, o.z)[0]

    def _whereis(self, who: str) -> Optional[str]:
        b = self.body_of(who)
        return self.building_of(b) if b is not None else None

    def _door_busy(self, x: float, y: float, z: float, r: float) -> bool:
        return any(abs(b.y - y) < 1.6 and (b.x - x) ** 2 + (b.z - z) ** 2 <= r * r for b in self.bodies_near(x, z))

    def poi_at(self, x: float, z: float) -> Optional[str]:
        best, bd = None, 1e9
        for p in self.places.pois.values():
            d = math.hypot(p["x"] - x, p["z"] - z) - p.get("r", 6)
            if d < 4 and d < bd:
                best, bd = p["id"], d
        return best

    def on_road(self, x: float, z: float) -> bool:
        streets = getattr(self.nav, "streets", None)         # a real-scale district
        if streets is not None and streets.covers(x, z):
            return streets.on_road(x, z)
        la = self.nav.layers[0] if getattr(self.nav, "layers", None) else None
        if la is None:
            return False
        i = la.cell(x, z)
        return i >= 0 and la.cost[i] >= C_ROAD

    # -- navigation -------------------------------------------------------------------
    def _access(self, m: Mover) -> set[str]:
        t = self.clock.abs_hours
        out = {b for (w, b), g in self.doors.guests.items() if w == m.eid and g["until"] > t}
        out.add(m.house)
        if getattr(m, "folk", False):
            out |= m.passes()
        return out

    def request_path(self, m: Mover, goal: tuple) -> Any:
        return self.nav.request((m.x, m.y, m.z), goal[:3], self._access(m))

    def find_path(self, m: Mover, goal: Any) -> Optional[list]:
        return self.nav.find((m.x, m.y, m.z), goal[:3], self._access(m))

    def random_point(self, x: float, y: float, z: float, r: float) -> tuple[float, float, float]:
        for _ in range(6):
            p = self.nav.random_point((x, y, z), r)
            if not self.on_road(p[0], p[2]) or self.building_of_point(p):
                return p
        return p

    def building_of_point(self, p: Any) -> Optional[str]:
        return self.where(p[0], p[1], p[2])[0]

    def _points_in(self, b: str) -> list[tuple[float, float, float]]:
        """Free points of the ground floor, off the front door."""
        got = self._inner.get(b)
        if got is None:
            e = self.places.entry[b]
            got = []
            base = self.nav.nearest_free(e["x"] - e["nx"] * 1.6, e["y"], e["z"] - e["nz"] * 1.6, 2.0) or (e["x"] - e["nx"] * 1.2, e["y"], e["z"] - e["nz"] * 1.2)
            if self.building_of_point(base) == b:
                got.append(tuple(base))
            for _ in range(70):
                p = self.nav.random_point(base, 8.0)
                if self.building_of_point(p) == b and math.hypot(p[0] - e["x"], p[2] - e["z"]) > 1.25 and all(math.hypot(p[0] - q[0], p[2] - q[2]) > 0.8 for q in got):
                    got.append(tuple(p))
                if len(got) >= 24:
                    break
            got = self._inner[b] = got or [tuple(base)]
        return got

    def random_in(self, b: str) -> tuple[float, float, float]:
        return self.rng.choice(self._points_in(b))

    def inner_point(self, b: str, near_door: bool = True) -> tuple[float, float, float]:
        e = self.places.entry[b]
        pts = sorted(self._points_in(b), key=lambda p: math.hypot(p[0] - e["x"], p[2] - e["z"]))
        return self.rng.choice(pts[:4])

    def home_spot(self, pid: Any) -> Optional[dict]:
        """Home of a player: {house, flat, at}: the building, the flat in it (or None) and the place by the bed of the flat."""
        h = self.homes.home_of(pid) if self.homes is not None else None
        if not h or h["building"] not in self.places.entry or not self.usable(h["building"]):
            return None
        flat = h.get("unit") if h.get("unit") not in (None, h["building"]) else None
        bed = self.homes.bed_place(str(h["bed"])) if flat else None
        return None if flat and bed is None else {"house": h["building"], "flat": flat, "at": list(bed["stand"]) if bed else None}

    def flat_point(self, flat: str, at: Any) -> tuple[float, float, float]:
        for _ in range(6):
            p = self.nav.random_point(at, 4.0)
            if p and abs(p[1] - at[1]) < 0.5 and self.homes.unit_of(tuple(p)) == flat:
                return tuple(p)
        return tuple(at)

    def party_point(self, e: dict) -> tuple[float, float, float]:
        """A place for one guest of an event: inside of the house when the feast is at somebody's home."""
        if e.get("flat"):
            return self.flat_point(e["flat"], e["at"])
        if e.get("inside"):
            return self.random_in(e["inside"])
        r = e.get("r") or 7.0
        return self.random_point(e["x"], e.get("y") or 0.0, e["z"], r * 0.8)

    # -- facts for the planner ------------------------------------------------------------
    def pet_species(self, pid: str) -> str:
        return self._pets_doc.get(pid, {}).get("species", "")

    def is_open(self, b: str) -> bool:
        eco = self.economy
        if eco is not None and b in getattr(eco, "shops", {}):
            return eco.is_open(b)
        return self.doors.is_open_hours(b)

    def events_now(self) -> dict[str, dict]:
        """Public festivities people can walk to."""
        t = self.clock.abs_hours
        if abs(t - self._events_at) > 0.02:
            self._events_at = t
            act = self.events.active if self.events is not None else {}
            self._gatherings = {k: e for k, e in self._gatherings.items() if t < e["until"]}
            self._events = {k: e for k, e in act.items() if e["kind"] in FEST and e.get("x") is not None and e["start"] <= t < e["until"]}
            self._events.update({k: e for k, e in self._gatherings.items() if e["start"] <= t})
        return self._events

    def event_for(self, n: Npc) -> Optional[dict]:
        best, bs = None, 0.0
        for e in self.events_now().values():
            if e.get("for") is not None and n.id not in e["for"]:          # a feast of other people: the tree of the city and the one of the quarter
                continue
            if e.get("must"):
                return {**e, "place": e.get("place") or ""}
            inv = n.id in (e.get("invited") or ()) or e.get("npc") == n.id
            if not (inv or e.get("public")) or n.minor and self.clock.hour > 20 or e["until"] - self.clock.abs_hours < 0.3:
                continue
            came = n.today.setdefault("events", {})
            if came.get(e["id"], 0) >= 2:                      # was there already, enough
                continue
            s = (2.0 if inv else 0.6 * n.eff.get("novelty", 1.0) + 0.4 * n.friendliness) + n.whim(e["id"])
            if s > bs:
                best, bs = e, s
        return {**best, "place": best.get("place") or ""} if best and bs > 1.0 else None

    def shop_need(self, n: Npc) -> Optional[str]:
        t = self.clock.abs_hours
        if n.minor or n.money < 60 or n.today.get("shopped") or n.eff.get("spend", 1) <= 0:
            return None
        pantry = getattr(self.economy, "pantry", {}).get(n.house, 6)
        if pantry < 5 and t - self.last_shop.get(n.house, -99) > 4:
            for s in ("pub_shop", "pub_bakery", "pub_farm"):
                if self.is_open(s) and (s != "pub_bakery" or n.whim("bread") < 0.5) and n.work != s:
                    return s
        w = n.whim("shop")
        if w < 0.3 * n.eff.get("spend", 1.0):
            c = [s for s in ("pub_bakery", "pub_flowers", "pub_shop", "pub_farm", "pub_post") if s != n.work and self.is_open(s)]
            if c:
                return c[int(n.whim("which") * len(c)) % len(c)]
        return None

    def purchase(self, n: Npc, shop: str) -> bool:
        """The economy serves a resident standing in a shop with the 'shop' activity; here only the result is read."""
        fn = getattr(self.economy, "visit", None)
        return bool(fn(n.id, shop)) if fn else False

    def pay_meal(self, n: Npc) -> None:
        fn = getattr(self.economy, "visit", None)
        if fn:
            fn(n.id, "pub_cafe")

    def interesting(self, n: Npc) -> Optional[str]:
        """Somebody in front worth a glance."""
        best, bd = None, 49.0
        sx, sz = math.sin(n.rot), math.cos(n.rot)
        for o in [*self._pl, *self.npcs_near(n.x, n.z, 6.0)]:
            if o is n or getattr(o, "building", None) != n.building and isinstance(o, Npc):
                continue
            dx, dz = o.x - n.x, o.z - n.z
            d = dx * dx + dz * dz
            if d < bd and dx * sx + dz * sz > 0.2 * math.sqrt(d):
                best, bd = o, d
        return None if best is None else getattr(best, "eid", None) or f"p:{best.pid}"

    # -- orders ------------------------------------------------------------------------------
    def command(self, n: Npc, act: str, label: str, hours: float, hard: bool = False, place: str = "", who: Optional[str] = None, score: float = 62.0, **args: Any) -> None:
        a = {**args, **({"who": who} if who else {})}
        n._start(Option(score if hard else 50.0, act, label, self.clock.abs_hours + hours, place, a, hard))

    def order(self, ent: str, order: str, **k: Any) -> bool:
        """Quests and events lead a resident or a pet: follow(who) / unfollow / goto(x, y, z, hours, anim, label) / stray / home."""
        o = self.body_of(ent if ":" in str(ent) else f"n:{ent}")
        if o is None:
            return False
        if not isinstance(o, Npc) or getattr(o, "folk", False):
            o.order(order, **k)
            return True
        if order == "follow":
            self._free(o)
            self.command(o, "follow", k.get("label") or "Идёт вместе с вами", float(k.get("hours") or 3), hard=True, who=str(k["who"]) if ":" in str(k["who"]) else f"p:{k['who']}", score=97)
        elif order == "goto":
            self._free(o)
            b = self.building_of_point((float(k["x"]), float(k["y"]), float(k["z"])))
            if b and b != o.house:                       # called into somebody's house (a burst pipe): the hosts let the repairman in
                self.doors.grant_guest(o.eid, b, self.clock.abs_hours + float(k.get("hours") or 2))
            self.command(o, "order", k.get("label") or "Спешит по делу", float(k.get("hours") or 2), hard=True, score=97, x=float(k["x"]), y=float(k.get("y") or 0), z=float(k["z"]), anim=k.get("anim"))
        elif o.act_name in ("follow", "order"):
            o.end_act()
        return True

    def _free(self, n: Npc) -> None:
        """Out of any conversation."""
        t = n.convo
        if t is not None:
            if n in t.m:
                t.m.remove(n)
            self.social._leave(t, n)
        if n.dialog_pid is not None:
            self.social.end_dialog(n)

    def on_act_end(self, n: Npc) -> None:
        for k, v in list(self.stage.items()):
            if v == n.eid:
                del self.stage[k]

    def honk(self, v: Any) -> None:
        """Somebody stands on the road: the driver asks to let the vehicle through."""
        ahead = [o for o in self.road_bodies(v.x, v.z, 9.0) if isinstance(o, Npc)]
        if any((p.x - v.x) ** 2 + (p.z - v.z) ** 2 < 1600 for p in self._pl):
            self.bus.push(("near", v.x, v.z, 40.0), {"type": "bubble", "id": v.id, "text": "Би-бип!", "sec": 1.6, "emo": None})
        for n in ahead:
            if getattr(n, "folk", False):
                n.aside()
            elif n.speed < 0.3 and not n.seated and n.dialog_pid is None:
                self._free(n)
                self.command(n, "aside", "Уступает дорогу", 0.1, hard=False)

    def _revokes(self) -> None:
        keep = []
        for eid, b in self.pending_revoke:
            o = self.body_of(eid)
            if o is not None and self.building_of(o) == b:
                keep.append((eid, b))
            else:
                self.doors.revoke(eid, b)
        self.pending_revoke = keep

    # -- lights -----------------------------------------------------------------------------------
    def _lights(self) -> None:
        dark = self.clock.is_dark() or self.weather.kind == "storm"
        occ: set[str] = set()
        for n in self.everybody():
            if n.room and not n.asleep:
                occ.add(n.room)
        for p in self._pl:
            r = self.where(p.x, p.y, p.z)[2]
            if r and p.anim != "sleep":
                occ.add(r)
        ob = self.objects
        if dark:
            powered = getattr(self.events, "powered", None)
            for r in sorted(occ - self._occ):
                if r in ob.rooms and not ob.light(r) and (powered is None or powered(ob.rooms[r])):
                    ob.set_light(r, True)
                if ob.light(r):
                    self._lit.add(r)
            for r in [r for r in self._lit if r not in occ and r not in self._occ]:
                self._lit.discard(r)
                ob.set_light(r, False)
            self._occ = occ
        elif self._lit or self._occ:
            for r in self._lit:
                ob.set_light(r, False)
            self._lit, self._occ = set(), set()

    # -- putting people where their timetable says (start of the world, catching up) ------------------
    def state_at(self, n: Npc) -> str:
        t, h = self.clock.abs_hours, self.clock.hour
        if within(h, n.bedtime, n.waketime):
            return "sleep"
        w = self.planner.work_block(n)
        return "work" if w and w["a"] <= t < w["b"] and not n.ill else "home"

    def put(self, n: Npc) -> None:
        t, h = self.clock.abs_hours, self.clock.hour
        self._free(n)
        if n.act is not None:
            n.act.close()
            n._cleanup()
            n.act = None
        self.slots.release(n.eid)
        n.seated, n._exit, n.overlay, n.face, n.prop = None, None, None, None, None
        d = int((t - n.sched["wake"] + 3.0) // 24)
        if d != n.plan_day:
            self.planner.make_day(n, d)
        st = self.state_at(n)
        awake_for = (h - n.waketime) % 24
        season = n._street_outfit()
        if st != "sleep":
            n.today["meals"] = [m for m, at in n.meal_times() if (h - at) % 24 < awake_for and (h - at) % 24 > 0.4] + [m for m in n.today["meals"] if m not in ("breakfast", "lunch", "supper")]
            n.today["dressed"] = n.today["washed"] = awake_for > 0.6 or st == "work"
        w = self.planner.work_block(n)
        n.outfit = "sleep" if st == "sleep" else "work" if st == "work" and "work" in n.look["outfits"] else season if n.today["dressed"] else "home"
        if st == "sleep":
            f = self.places.bed_of(n.bed, n.bed_slot)
            free = self.slots.free(f[0]["id"]) if f else []
            if f and free:
                it, i = f[0], f[1] if f[1] in free else free[0]
                s = it["slots"][i]
                self.slots.take(it["id"], i, n.eid)
                n.x, n.y, n.z, n.rot, n.seated, n.anim = s["x"], s["y"], s["z"], s["rotY"], it["id"], "sleep"
                n._start(Option(90, "sleep", "Спит", hard=True))
                n.kind_out = "sleep"
                n.locate()
                return
        b = w["place"] if st == "work" and w else n.house
        if b in self.places.entry:
            p = self.random_in(b)
        else:
            q = self.places.pois[b]
            p = self.random_point(q["x"], 0.0, q["z"], float(q.get("r", 6)) * 0.7)
        n.x, n.y, n.z = p
        n.rot, n.anim, n.kind_out = n.rng.random() * 6.28, "idle", "work" if st == "work" else "home"
        n.locate()

    def _put_pet(self, p: Any) -> None:
        p.act = None
        self.slots.release(p.eid)
        p.seated = p._exit = None
        q = p.spot()
        if p.species == "parrot":
            w = [i for i in self.places.inside(p.house, ("bookshelf", "desk", "chess_table", "tv"))]
            q = self.nav.nearest_free(w[0]["x"], w[0]["y"], w[0]["z"], 2.0) or q if w else q
        p.x, p.y, p.z = q
        p.locate()

    def advance(self, hours: float, fine: float = 0.6) -> None:
        """Lives through `hours` quickly: history in half-hour steps by the timetable, the last `fine` hours for real. It harms no player."""
        v = self.vitals
        if v is not None and not getattr(v, "jumping", True):
            v.jumping = True
            try:
                return self.advance(hours, fine)
            finally:
                v.jumping = False
        hours = max(0.0, float(hours))
        coarse = max(0.0, hours - fine)
        t_end = self.clock.abs_hours + coarse
        if coarse > 0:
            for n in self.npcs.values():
                self.put(n)
            while self.clock.abs_hours < t_end - 1e-6:
                h = min(0.5, t_end - self.clock.abs_hours)
                sec = h * self.clock.hour_seconds / self.clock.speed
                self.clock.tick(sec)
                self.weather.tick(sec)
                for n in self.npcs.values():
                    st = self.state_at(n)
                    if st != n.coarse:
                        self.put(n)
                        n.coarse = st
                    self._coarse_needs(n, st, h)
                for p in self.pets.values():
                    p.slow_tick(h)
                    if min(p.needs.values()) < 25:
                        p.needs.update({k: 80.0 for k in p.needs})
                for s in self._systems:
                    s.tick(max(1.0, min(sec, 60.0)))
            self.slots_check()
            for n in self.npcs.values():
                self.put(n)
                n.coarse = ""
            for p in self.pets.values():
                if p.order_ is None and p.leashed is None:
                    self._put_pet(p)
        left = min(hours, fine) * self.clock.hour_seconds / self.clock.speed
        budget, self.nav_budget = self.nav_budget, 0.02
        while left > 1e-6:
            d = min(0.5, left)
            self._step(d)
            left -= d
        self.nav_budget = budget

    def slots_check(self) -> None:
        """A slot held by nobody present would stay busy for ever."""
        for w in list(self.slots._by):
            if self.body_of(w) is None:
                self.slots.release(w)

    def _coarse_needs(self, n: Npc, st: str, h: float) -> None:
        n.needs.tick(h, {"sleep": "sleep", "work": "work"}.get(st, "home"), False, n.eff)
        if st != "sleep":
            for m, at in n.meal_times():
                if 0 <= (self.clock.hour - at) % 24 < h + 1e-6:
                    n.needs.add("hunger", 60)
            n.needs.add("fun", 6 * h)
            n.needs.add("social", 4 * h)

    # -- visitors of the inn --------------------------------------------------------------------------
    def spawn_visitor(self, name: str, g: str, hours: float = 20.0) -> Optional[str]:
        beds = [i for i in self.places.inside("pub_inn", ("bed_double", "bed_single", "bed")) if self.slots.free(i["id"])]
        taken = {n.bed for n in self.npcs.values()}
        beds = [i for i in beds if i["id"] not in taken]
        if not beds or "pub_inn" not in self.places.entry:
            return None
        rng, k = self.rng, 1
        while f"visitor_{k}" in self.npcs:
            k += 1
        a, b = rng.sample([n for n in self.npcs.values() if n.g == g and not n.minor and not getattr(n, "visitor", False)], 2)
        look = {**a.look, "skin": b.look["skin"], "face": {**b.look["face"]}, "height": round((a.height + b.height) / 2, 2),
                "hair": {"style": rng.choice([a.look["hair"]["style"], b.look["hair"]["style"]]), "color": rng.choice(["#6b4326", "#2e1f17", "#b98144", "#a8482a"])},
                "outfits": {key: {**o, "topColor": rng.choice(["#3c7a5a", "#8a6fb0", "#d9a441", "#3f7cac", "#8a2f3c"])} for key, o in b.look["outfits"].items()}}
        look["face"].pop("wrinkles", None)
        data = {**b.data, "id": f"visitor_{k}", "n": 200 + k, "name": name, "surname": "", "age": rng.randint(24, 52), "gender": g, "job": "гость города" if g == "m" else "гостья города",
                "work": None, "house": "pub_inn", "bed": beds[0]["id"], "bedSlot": 0, "look": look, "relations": [], "pets": [], "money": rng.randint(150, 500), "visitor": True, "favPlaces": ["poi_plaza", "poi_park", "poi_lake", "poi_viewpoint"],
                "schedule": {"wake": 8.0, "sleep": 23.0, "breakfast": "cafe", "supper": 19.0, "lunch": "cafe", "work": None, "workDays": [], "evening": [{"act": "walk", "place": "poi_plaza"}],
                             "day": [{"h": 10, "act": "walk", "place": "poi_plaza"}, {"h": 13, "act": "walk", "place": "poi_park"}, {"h": 16, "act": "bench", "place": "poi_embankment"}], "weekend": [{"h": 11, "act": "walk", "place": "poi_plaza"}]}}
        data["voice"] = {**b.data["voice"], "greet": ["Здравствуйте! Я здесь проездом.", "Добрый день! Какой у вас уютный город."], "work": ["Я в отпуске, любуюсь видами."]}
        n = self._add_visitor(data)
        self.put(n)
        self.bus.emit("npc_arrived", npc=n.id, place="pub_inn")
        return n.id

    def _add_visitor(self, data: dict) -> Npc:
        n = Npc(self, data, self.traits)
        n.visitor = True
        self.npcs[n.id] = n
        self.doors.add_member(n.house, n.eid)
        return n

    def remove_visitor(self, vid: str) -> None:
        n = self.npcs.get(str(vid).removeprefix("n:"))
        if n is None or not getattr(n, "visitor", False):
            return
        self._free(n)
        if n.act is not None:
            n.act.close()
        self.slots.release(n.eid)
        self.doors.remove_member(n.house, n.eid)
        self.on_act_end(n)
        del self.npcs[n.id]

    # -- players ------------------------------------------------------------------------------------------
    def npc_say(self, npc_id: str, text: str, sec: float = 3.2, emo: Optional[str] = None) -> None:
        o = self.body_of(npc_id if ":" in str(npc_id) else f"n:{npc_id}")
        if o is not None and text and self.near_players(o, 34):
            self.bus.push(("near", o.x, o.z, 30.0), {"type": "bubble", "id": o.eid, "text": text, "sec": round(float(sec), 1), "emo": emo})

    def player_talk(self, pid: Any, npc_id: str, option: Optional[str] = None) -> Optional[dict]:
        return self.social.player_talk(pid, npc_id, option)

    def player_gift(self, pid: Any, npc_id: str, item: str) -> Optional[dict]:
        n = self.resident(npc_id)
        if n is None or n.asleep:
            return None
        self.social.player_talk(pid, n.id, "gift")
        return self.social.player_talk(pid, n.id, "gift:" + item)

    def npc_card(self, npc_id: str, pid: Any) -> Optional[dict]:
        n = self.resident(npc_id)
        if n is None:
            return None
        r = self.relations.get(nid(pid), n.eid)
        b = self.buildings.get(n.house, {})
        friends = sorted(((v, o) for o, v in self.relations.known(n.eid) if o[2:] in self.npcs and v >= 40 and o.startswith("n:")), reverse=True)[:3]
        return {"id": n.eid, "npc": n.id, "kind": "npc", "name": n.name, "surname": n.data.get("surname", ""), "job": n.job, "age": n.age, "gender": n.g, "look": n.look, "character": n.traits, "interests": n.interests,
                "house": {"id": n.house, "address": b.get("address"), "number": b.get("number")}, "houseId": n.house, "activity": n.activity, "where": self.places.label(n.place_id) if n.place_id else "в городе",
                "needs": {k: round(v) for k, v in n.needs.items()}, "mood": self.social.mood(n), "relation": r["value"], "stage": r["stage"], "met": r["met"],
                "moneyBand": "Живёт богато" if n.money > 1200 else "На жизнь хватает" if n.money > 400 else "Считает каждую монету",
                "friends": [self.npcs[o[2:]].name for _, o in friends], "ill": n.ill, "memories": [m["text"] for m in self.relations.memories(n.id) if m["with"] == nid(pid)][-4:]}

    def entity_list(self) -> list[dict]:
        out = []
        for n in self.everybody():
            e = n.full()
            e["flags"], e["lookAt"] = n.flags(), n.look_at
            out.append(e)
        out += [p.full() for p in self.pets.values() if not (p.hidden or p.bought and p.lod == 5)]
        out += [v.full() for v in self.vehicles.values()]
        return out

    # -- save ------------------------------------------------------------------------------------------------
    def to_state(self) -> dict:
        st = {"v": 3, "buildings": self.building_states, "gatherings": list(self._gatherings.values()), "clock": self.clock.to_state(), "weather": self.weather.to_state(), "doors": self.doors.to_state(), "objects": self.objects.to_state(),
              "npcs": {n.id: n.to_state() for n in self.npcs.values()}, "visitors": [n.data for n in self.npcs.values() if getattr(n, "visitor", False)],
              "pets": {p.id: p.to_state() for p in self.pets.values()}, "bought_pets": self.pets.bought(), "parties": self.parties.to_state(), "relations": self.relations.to_state(), "social": self.social.to_state(), "vehicles": self.vehicles.to_state(),
              "misc": {"meal": self.house_meal, "shop": self.last_shop, "revoke": self.pending_revoke, "lit": sorted(self._lit)}}
        for k in SYSTEMS:
            s = getattr(self, k)
            if s is None and k in self._kept:
                st[k] = self._kept[k]
            elif s is not None and hasattr(s, "to_state"):
                st[k] = s.to_state()
        return st

    def load_state(self, st: dict) -> None:
        self.clock.load_state(st.get("clock"))
        self.weather.load_state(st.get("weather"))
        self.doors.load_state(st.get("doors"))
        self.objects.load_state(st.get("objects"))
        if st.get("relations"):
            self.relations.load_state(st["relations"])
            for n in self.npcs.values():
                for r in n.data.get("relations", ()):
                    self.relations.kind[(n.id, r["to"])] = r["kind"]
        else:
            self.social.seed_relations()
        self.social.load_state(st.get("social"))
        for d in st.get("visitors", ()):
            if self.places.bed_of(d["bed"], 0):
                self._add_visitor(d)
        for k in SYSTEMS:
            s = getattr(self, k)
            if s is not None and st.get(k) is not None and hasattr(s, "load_state"):
                s.load_state(st[k])
            elif st.get(k) is not None:
                self._kept[k] = st[k]               # the module is missing now: keep its data for the next start
        self.building_states.update({b: v for b, v in st.get("buildings", {}).items() if b in self.buildings})
        self._read_buildings()
        self._gatherings = {str(e["id"]): e for e in st.get("gatherings", ())}
        m = st.get("misc") or {}
        self.house_meal.update(m.get("meal", {}))
        self.last_shop.update(m.get("shop", {}))
        self.pending_revoke = [tuple(x) for x in m.get("revoke", ())]
        self._lit = set(m.get("lit", ()))
        saved = st.get("npcs") or {}
        for n in self.npcs.values():
            s = saved.get(n.id)
            if not s:
                self.put(n)
                continue
            n.load_state(s)
            if s.get("asleep") or not self.standable(n):
                self.put(n)
        self.parties.load_state(st.get("parties"))
        for d in st.get("bought_pets", ()):
            if d["house"] in self.places.entry:
                self.pets.adopt(d)
        saved = st.get("pets") or {}
        for p in self.pets.values():
            if p.id in saved:
                p.load_state(saved[p.id])
            if p.id not in saved or not self.standable(p):
                self._put_pet(p)
        self.vehicles.load_state(st.get("vehicles"))

    def standable(self, o: Any) -> bool:
        """The saved spot may be inside of furniture that a rebuilt world has moved."""
        o.locate()
        return self.physics.can_stand(o.x, o.z, o.y, o.r * 0.8)
