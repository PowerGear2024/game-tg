"""Townspeople of the big city: many light residents next to the thirty full ones (docs/CONTRACT.md §24, §26).

Data: shared/townspeople.json (tools/townspeople.py). Everybody has a timetable; where a person is follows from the seed, the day and the hour, nobody
simulates him. Only those within IN metres of a player (at most PER_PLAYER around one, ACTIVE in all) get a body: a `Folk`, which walks the same way at
the same time, opens doors, sits, works and can be talked to. A body that leaves the sight of everybody turns back into the timetable from where it stood.

    sim.folk.active        id -> Folk (bodies now); ids `t001`, entities `n:t001`
    sim.folk.where(id)     (x, y, z, act, place) now by the timetable, None = at home
    sim.folk.workers(place) / on_duty(place)       who works there / who is really there now
    sim.folk.relieve(place | id, True | False)     a player takes the place of the worker / gives it back
    sim.work.duty("n:t001") (workforce.py)          is read once a day at DAWN and on every `bot_shift` event
    sim.folk.assign(id, place, act, from, to)      a person gets a workplace (every day, hours) or, with place None, loses it
"""
from __future__ import annotations

import bisect
import json
import logging
import math
import random
import time
from collections import Counter, OrderedDict, deque
from pathlib import Path
from typing import Any, Iterable, Optional

from .npc import WALK, Act, ActFail, Npc
from .schedule import BENCHES, PLAYGROUND, TABLE_SEATS

log = logging.getLogger("3d-town")
FILE = Path(__file__).resolve().parents[2] / "shared" / "townspeople.json"
IN, OUT = 120.0, 138.0                     # m to a player: gets a body / loses it
INSIDE = 60.0                              # the same for somebody inside of a shop: seen through the window at most
PER_PLAYER, ACTIVE = 40, 150
CROWDED, FEWEST = 100, 60                  # more players than this online: fewer bodies, down to FEWEST with 500
SLICES = 10                                # everybody is looked at once a second, a tenth in every tick
NEW = 4                                    # bodies made in one step: a player who comes by metro meets a whole street at once
PLANS = 4                                  # timetables written in one step, and more of them while it has not taken longer than
HURRY = 0.002                              # s: who comes to a street by taxi finds its people there
DAWN = 4.0                                 # hour at which the new plan starts, everybody is at home then
ROUTES = 6000
TREE = (512.0, -92.0)                      # the New Year tree of the city (Площадь Свободы); in the evenings of the holidays people gather around it
TREE_POI, TREE_FAR = "poi_sq_svobody", 750.0
COUNTERS = ("cash_desk", "counter", "reception_desk", "ticket_desk", "bakery_oven", "car_lift", "display_case", "coffee_machine", "desk", "exam_table")
SKIP = {"toilet", "sink", "shop", "sit", "stove", "bed", "bath", "wardrobe", "lights"}
STAND = {"sell": ("gesture", "talk", "idle", "pickup", "idle", "talk"), "wait": ("idle", "phone", "stretch", "idle"), "phone": ("phone", "phone", "talk"), "study": ("read", "phone", "idle", "talk"), "photo": ("phone", "gesture", "idle"),
         "feed": ("gesture", "idle", "pickup"), "music": ("guitar",), "chat": ("idle", "phone", "stretch"),
         "guide": ("gesture", "talk", "idle", "cheer", "talk"), "tree": ("idle", "cheer", "phone", "gesture", "idle", "laugh")}
LABEL = {"in": "Идёт по делам", "wait": "Ждёт транспорт", "phone": "Говорит по телефону", "study": "Готовится к занятиям", "photo": "Фотографирует", "feed": "Кормит птиц", "music": "Играет музыку", "chat": "Болтает со знакомыми", "sit": "Отдыхает",
         "stroll": "Гуляет", "jog": "Бегает", "play": "Играет", "shop": "Выбирает покупки", "cafe": "Сидит в кафе", "work": "Работает", "tree": "Гуляет у ёлки", "sweep": "Подметает"}
POST = {"street_cleaner": "sweep", "musician": "music", "photographer": "photo", "bus_guide": "guide", "vet_helper": "stroll", "fair_seller": "sell"}      # work on a square -> what it looks like
KIND = {"in": "walk", "guide": "work", "work": "work", "sweep": "work_out", "shop": "shop", "cafe": "eat_cafe", "sit": "bench", "jog": "jog", "play": "play", "chat": "walk"}


class Stay:
    """One stop of the day: from `at` on at the point `p`, busy with `act`. `end`: may leave from then on."""
    __slots__ = ("at", "end", "act", "place", "p", "seat", "path", "bad")

    def __init__(self, at: float, end: float, act: str, place: str, p: tuple, seat: Optional[tuple] = None) -> None:
        self.at, self.end, self.act, self.place, self.p, self.seat = at, end, act, place, p, seat
        self.path: Optional[tuple] = None                 # (points, metres from the start) of the way from here to the next stop
        self.bad = False


class Person:
    """The timetable of one townsperson."""
    __slots__ = ("cells", "id", "eid", "name", "age", "g", "work", "data", "day", "stays", "i", "dep", "home", "v", "job", "post", "body", "off")

    def __init__(self, data: dict, home: tuple) -> None:
        self.id, self.eid, self.data, self.home = data["id"], "n:" + data["id"], data, home
        self.name, self.age, self.g, self.work = data["name"], data["age"], data["gender"], data.get("work")
        self.day, self.stays, self.i = -999, [], 0
        self.dep: Optional[float] = None                  # abs hour when he left stop i
        self.v = WALK * float(data.get("pace", 1.0))      # m/s
        self.job: Optional[list] = None                   # [from, to, act, place] instead of the working block of the data
        self.post = data.get("post")                      # key of the trade in careers.json for work on a square
        self.off = False                                  # a player does the work today
        self.body: Optional[Folk] = None
        self.cells: Optional[frozenset] = None           # a resident of a real-scale district: the squares of 256 m he ever comes to

    # what the systems of jobs and money read, with or without a body
    @property
    def activity(self) -> dict:
        if self.body is not None:
            return self.body.activity
        if not self.stays:
            return {"kind": "home", "label": "Дома", "until": None, "place": self.data["house"]}
        s = self.stays[self.i]
        if self.dep is not None:
            return {"kind": "go", "label": "Идёт по делам", "until": None, "place": self.stays[min(self.i + 1, len(self.stays) - 1)].place}
        return {"kind": KIND.get(s.act, "walk"), "label": LABEL.get(s.act, "Дома"), "until": round(s.end, 2) or None, "place": s.place}

    @property
    def location(self) -> str:
        """The workplace, the point of interest or the house where he is; "town" on the way."""
        if self.body is not None and self.body.task is not None or self.dep is not None:
            return "town"
        return self.stays[self.i].place if self.stays else self.data["house"]


class Folk(Npc):
    """The body of a townsperson near a player."""

    def __init__(self, sim: Any, person: Person, table: dict) -> None:
        super().__init__(sim, person.data, table)
        self.person, self.folk = person, True
        self.bed = person.data["bed"]
        self.near_d, self.near_pid = 0.0, None
        self.task: Optional[dict] = None                  # an order of a quest or a job
        self._tight = 0                                   # s until he looks again whether he stands in somebody
        self.label = "Идёт по делам"
        self.kind_out = "walk"

    @property
    def asleep(self) -> bool:
        return False

    @property
    def location(self) -> str:
        return self.person.location if self.act_name != "walk" else "town"

    def passes(self) -> set[str]:
        """Houses whose doors are open for him now: his own, the shop he goes to and the one he comes from."""
        m = self.person
        out = {s.place.partition("/")[0] for s in m.stays[max(0, m.i - 1):m.i + 2]}
        return out | {b for b in (self.building, self.task and self.task.get("b")) if b}

    def aside(self) -> None:
        """A driver honks."""
        if self.speed < 0.3 and not self.seated and self.dialog_pid is None and self.act_name != "aside":
            x, y, z = self.sim.folk.beside(self.sim.folk.free_near(self.rng, (self.x, self.y, self.z), 7.0))
            self._drop()
            self.act = self._step_aside(x, y, z)

    def _step_aside(self, x: float, y: float, z: float) -> Act:
        self.act_name = "aside"
        yield from self.goto(x, y, z, WALK * 1.4, 0.6)

    def tick(self, dt: float) -> None:
        self.dt = dt
        if self.overlay_t > 0:
            self.overlay_t -= dt
            if self.overlay_t <= 0:
                self.overlay = None
        if self.no_talk > 0:
            self.no_talk -= dt
        if self.dialog_pid is not None:
            self.sim.social.tick_dialog(self, dt)
            self.speed = 0.0
            if self._jumping():
                self._air(dt)
            if self.face is not None and not self.seated:
                self._turn(self.face, dt)
            return
        self.advance(dt)
        if self.act is None:
            self.act = self._errand() if self.task else self._live()
        try:
            next(self.act)
        except (StopIteration, ActFail):
            self._drop()

    def _drop(self) -> None:
        """Whatever went on is over; the timetable goes on from here."""
        if self.act is not None:
            self.act.close()
        self.act = None
        self.stop()
        self.anim, self.prop, self.look_at, self.face = ("idle" if not self.seated else self.anim), None, None, None

    def slow_tick(self, h: float) -> None:
        w = self.sim.weather
        self.locate()
        self.umbrella = self.building is None and w.kind in ("rain", "storm") and w.intensity > 0.25 and not self.seated and not self.child and self.kind_out != "jog"
        for k in self.needs:
            self.needs[k] = 70.0
        if self._tight > 0:
            self._tight -= 1
        elif self.person.dep is None and self.act_name not in ("home", "walk", "aside") and not self.moving and not self.seated and self.dialog_pid is None and self.task is None and self.building is None:
            o = self.sim.folk.inside(self)
            if o is not None and (not getattr(o, "folk", False) or o.dialog_pid is not None or self.eid > o.eid):       # one of the two makes room
                self._tight = 4
                self._drop()

    # -- the day -------------------------------------------------------------------
    def _live(self) -> Act:
        town, m = self.sim.folk, self.person
        while True:
            s, nxt = m.stays[m.i], m.stays[m.i + 1] if m.i + 1 < len(m.stays) else None
            if nxt is None:
                return
            if m.dep is None:
                self.act_name, self.act_place, self.act_until = s.act, s.place, s.end
                self.kind_out, self.label = KIND.get(s.act, "walk"), LABEL.get(s.act, "Идёт по делам")
                self.outfit = town.outfit(self.person, s.act)
                if s.act != "home" and not self.seated:
                    try:
                        yield from self._stay(s)
                    except ActFail:
                        yield from self._idle(s)
                while not self._due(s):
                    yield from self.pause(0.5)
                if self.seated:
                    yield from self.leave_slot()
                m.dep = self.sim.clock.abs_hours
            yield from self._way(s, nxt)
            m.i, m.dep = m.i + 1, None

    def _due(self, s: Stay) -> bool:
        return self.sim.folk.leaves(self.person, s) <= self.sim.clock.abs_hours

    def _way(self, s: Stay, nxt: Stay) -> Act:
        self.act_name, self.act_place, self.act_until = "walk", nxt.place, nxt.at
        self.kind_out, self.label = "go", "Идёт домой" if nxt.act == "home" else "Идёт на работу" if nxt.act == "work" else "Идёт по делам"
        self.anim = "idle"
        self.prop = "bag" if s.act == "shop" else None
        pace = self.person.v
        way = self.sim.folk.rest_of(s.path, (self.x, self.y, self.z)) if s.path else None
        if way:
            self.set_path(way, pace)
            self.face = None
            while self.moving:
                yield
            if not self.nav_error and math.hypot(nxt.p[0] - self.x, nxt.p[2] - self.z) < 1.0:
                return
        yield from self.goto(*nxt.p, pace, 0.5)

    def _stay(self, s: Stay) -> Act:
        sim, rng = self.sim, self.rng
        act = s.act
        if act == "in":
            while not self._due(s):                          # gone in a second (_home): somebody still talks to him at the door
                yield
            return
        if act == "work" and s.place in sim.places.pois:
            act = "sell" if s.place.startswith("poi_fair") else POST.get(self.person.post, "chat")
            yield from (self._around(s, act) if act in ("sweep", "stroll") else self._idle(s, act))
            return
        if act in ("shop", "cafe", "work") and s.place not in sim.places.pois:
            yield from (self._work(s) if act == "work" else self._cafe(s) if act == "cafe" else self._shop(s))
            return
        if s.seat:
            it = sim.slots.items.get(s.seat[0])
            if it is not None and s.seat[1] in sim.slots.free(it["id"]):
                yield from self.take_slot(it, s.seat[1])
                base = ("rest", "sit", "sit_read", "sit_phone") if not self.child else ("sit", "rest")
                while not self._due(s):
                    self.anim = self.vary(base)
                    self.prop = "book" if self.anim == "sit_read" else "phone" if self.anim == "sit_phone" else None
                    yield from self.pause(rng.uniform(6, 14))
                return
        if act == "play":
            yield from self._play(s)
        elif act in ("stroll", "jog", "sweep", "sit"):
            yield from self._around(s)
        else:
            yield from self._idle(s)

    def _idle(self, s: Stay, act: str = "") -> Act:
        """Stands about, talks with whoever stands next to him."""
        act = act or s.act
        anims, rng = STAND.get(act, STAND["chat"]), self.rng
        q = self.sim.folk.room(self, self.x, self.y, self.z)
        if q is not None:                                     # somebody stands here already: next to him, not in him
            try:
                yield from self.goto(*q, WALK * 0.8, 0.15)
            except ActFail:
                pass
        while not self._due(s):
            o = self.sim.folk.mate(self) if act in ("chat", "wait", "study", "feed", "tree") else None
            if o is not None and rng.random() < 0.8:
                self.face_to(o.x, o.z)
                self.look_at = o.eid
                self.anim = rng.choice(("talk", "gesture", "laugh", "talk") if rng.random() < 0.5 else ("idle", "idle", "gesture"))
                yield from self.pause(rng.uniform(2.5, 5.5))
                continue
            self.look_at = None
            self.anim = self.vary(anims)
            self.prop = {"phone": "phone", "read": "book", "guitar": "guitar"}.get(self.anim)
            if act == "sell":                                     # behind the stall, face to the customers
                self.face = float(self.sim.places.pois.get(s.place, {}).get("rotY") or 0.0)
            elif act == "tree" and rng.random() < 0.7:           # looks at the tree
                self.face = math.atan2(TREE[0] - self.x, TREE[1] - self.z) + rng.uniform(-0.3, 0.3)
            elif act != "music":
                self.face = self.rot + rng.uniform(-0.9, 0.9)
            yield from self.pause(rng.uniform(5, 12))
        self.prop = self.look_at = None

    def _around(self, s: Stay, act: str = "") -> Act:
        """Walks about the place, stops and looks."""
        sim, rng, act = self.sim, self.rng, act or s.act
        r = 14.0 if act in ("stroll", "jog") else 8.0
        self.kind_out = "work" if s.act == "work" else KIND.get(act, "walk")
        while not self._due(s):
            q = sim.folk.free_near(rng, s.p, r)
            try:
                yield from self.goto(*q, 3.4 if act == "jog" else self.person.v * 0.75, 0.5)
            except ActFail:
                yield from self.pause(2.0)
            if act == "sweep":
                self.anim, self.prop = "sweep", "broom"
                yield from self.pause(rng.uniform(8, 16))
                self.prop = None
            elif act != "jog" or rng.random() < 0.2:
                self.anim = self.vary(("idle", "stretch", "phone") if act != "jog" else ("stretch",))
                self.prop = "phone" if self.anim == "phone" else None
                yield from self.pause(rng.uniform(3, 9))
                self.prop = None
            self.anim = "idle"

    def _play(self, s: Stay) -> Act:
        sim, rng = self.sim, self.rng
        toys = sim.places.around(s.place, PLAYGROUND)
        while not self._due(s):
            free = [i for i in toys if sim.slots.free(i["id"])]
            if free and rng.random() < 0.55:
                it = rng.choice(free)
                try:
                    yield from self.take_slot(it, sim.slots.free(it["id"])[0], 2.6)
                    self.anim = PLAYGROUND.get(sim.places.kind(it), "play")
                    yield from self.pause(rng.uniform(4, 5) if self.anim == "slide" else rng.uniform(10, 22))
                except ActFail:
                    pass
                yield from self.leave_slot()
                continue
            try:
                yield from self.goto(*sim.folk.free_near(rng, s.p, 7.0), 3.2, 0.5)
            except ActFail:
                yield from self.pause(1.0)
            self.anim = self.vary(("cheer", "play", "laugh"))
            for _ in range(rng.randint(1, 3)):
                self.hop()
                yield from self.pause(rng.uniform(1.2, 2.6))

    def _things(self, place: str) -> list[dict]:
        return self.sim.folk.things(place)

    def _work(self, s: Stay) -> Act:
        """Behind the counter most of the time, at the shelves in between. An order of the job system comes first (see order)."""
        sim, rng = self.sim, self.rng
        L = self._things(s.place)
        desk = sorted((i for i in L if sim.places.kind(i) in COUNTERS), key=lambda i: COUNTERS.index(sim.places.kind(i)))[:2]
        other = [i for i in L if i not in desk and i["kind"] not in SKIP]
        while not self._due(s):
            it = rng.choice(desk) if desk and (rng.random() < 0.65 or not other) else rng.choice(other) if other else None
            if it is None:
                self.anim = self.vary(("idle", "stretch", "talk"))
                yield from self.pause(rng.uniform(5, 10))
                continue
            try:
                yield from self.at(it, "talk" if it in desk and rng.random() < 0.3 else "type" if it in desk else rng.choice(("pickup", "examine", "wash")), rng.uniform(9, 24))
            except ActFail:
                yield from self.leave_slot()
                yield from self.pause(1.5)

    def _shop(self, s: Stay) -> Act:
        sim, rng = self.sim, self.rng
        L = self._things(s.place)
        shelves, desk = [i for i in L if i["kind"] not in SKIP and sim.places.kind(i) not in COUNTERS], [i for i in L if sim.places.kind(i) in COUNTERS]
        n = 0
        while not self._due(s):
            it = rng.choice(shelves) if shelves and n < 4 else None
            n += 1
            if it is None:
                if desk and n < 7:
                    try:
                        yield from self.goto(desk[0]["x"], desk[0]["y"], desk[0]["z"], WALK * 0.8, 0.9)
                        self.face_to(desk[0]["x"], desk[0]["z"])
                    except ActFail:
                        pass
                self.anim = self.vary(("idle", "phone", "gesture"))
                yield from self.pause(rng.uniform(5, 9))
                continue
            try:
                yield from self.at(it, rng.choice(("examine", "pickup")), rng.uniform(4, 9), "basket")
            except ActFail:
                yield from self.leave_slot()
                yield from self.pause(1.0)

    def _cafe(self, s: Stay) -> Act:
        sim, rng = self.sim, self.rng
        L = self._things(s.place)
        desk = next((i for i in L if sim.places.kind(i) in COUNTERS), None)
        if desk is not None and rng.random() < 0.7:
            try:
                yield from self.goto(desk["x"], desk["y"], desk["z"], WALK * 0.8, 0.9)
                self.face_to(desk["x"], desk["z"])
                self.anim = "talk"
                yield from self.pause(3.0)
            except ActFail:
                pass
        yield from self.sit_at([i for i in L if sim.places.kind(i) in TABLE_SEATS or i["kind"] == "sit"], own=False)
        while not self._due(s):
            self.anim = self.vary(("sit_eat", "sit", "rest", "sit_phone"))
            self.prop = "plate" if self.anim == "sit_eat" else "phone" if self.anim == "sit_phone" else None
            yield from self.pause(rng.uniform(7, 15))
        self.prop = None

    # -- orders of quests and jobs --------------------------------------------------------
    def order(self, order: str, **k: Any) -> bool:
        """goto(x, y, z, hours, anim, label) | follow(who, hours) | unfollow, home."""
        t = self.sim.clock.abs_hours
        self.task = None
        if order == "goto":
            y = float(k["y"]) if k.get("y") is not None else self.sim.folk.ground(float(k["x"]), float(k["z"]))
            self.task = {"to": (float(k["x"]), y, float(k["z"])), "until": t + float(k.get("hours") or 2), "anim": k.get("anim"), "label": k.get("label") or "Спешит по делу",
                         "b": self.sim.where(float(k["x"]), y, float(k["z"]))[0]}
        elif order == "follow":
            who = str(k["who"])
            self.task = {"who": who if ":" in who else "p:" + who, "until": t + float(k.get("hours") or 3), "label": k.get("label") or "Идёт вместе с вами"}
        self._drop()
        return True

    def _errand(self) -> Act:
        a, clock = self.task, self.sim.clock
        self.act_name, self.act_until, self.label, self.kind_out = "follow" if a.get("who") else "order", a["until"], a["label"], "busy"
        if self.seated:
            yield from self.leave_slot()
        if a.get("who"):
            lead = self.sim.body_of(a["who"])
            if lead is not None:
                yield from self.follow(lead, lambda: self.task is a and clock.abs_hours < a["until"] and self.sim.body_of(a["who"]) is lead)
        else:
            yield from self.goto(*a["to"], self.person.v * 1.15, 0.6)
            while clock.abs_hours < a["until"]:
                self.anim = a["anim"] or self.vary(("idle", "phone", "stretch"))
                yield from self.pause(self.rng.uniform(4, 8))
        if self.task is a:
            self.task = None

    def off_duty(self) -> None:
        self._drop()


class Townsfolk:
    def __init__(self, sim: Any, doc: Optional[dict] = None) -> None:
        self.sim = sim
        self.people: dict[str, Person] = {}
        self.active: dict[str, Folk] = {}
        self.crowd: Counter = Counter()                    # player -> bodies around him
        self._list: list[Person] = []
        self._staff: dict[str, list[str]] = {}
        self._routes: OrderedDict = OrderedDict()          # (from, to) -> (points, metres) | None = no way
        self._jobs: dict[tuple, Any] = {}
        self._asked: deque = deque()
        self._things: dict[str, list] = {}
        self._k = 0
        self._grid: dict = {}                              # players by squares of 144 m
        self._close: dict = {}
        self._cells: set = set()                           # squares of 256 m with players
        self._spots: dict = {}
        self._tree: Optional[dict] = None                  # id -> (number, metres from home to the tree)
        self._changed: dict[str, list] = {}                # id -> job by assign (saved)
        self.stats = {"routes": 0, "no_way": 0, "bodies": 0, "refused": 0}
        if doc is None:
            try:
                doc = json.loads(FILE.read_text(encoding="utf8"))
            except OSError:
                doc = {}
        doors = sim.doors.doors
        self._door: dict[str, tuple] = {}
        for d in doc.get("people", ()):
            home = self._inside(doors.get(f"{d['house']}/door_entry~e{d.get('entrance', 1)}f0"))
            if home is None:
                continue                                   # his house is not in this world (the old quarter alone)
            m = self.people[d["id"]] = Person(d, home)
            self._list.append(m)
            if d.get("work"):
                self._staff.setdefault(d["work"], []).append(d["id"])
        self._reserve()
        self._settle(sim.world.get("settlers") if isinstance(getattr(sim, "world", None), dict) else None)
        sim.bus.on("bot_shift", self._on_shift)
        sim.bus.on("event_started", self._on_event)

    def _settle(self, doc: Optional[dict]) -> None:
        """Residents of the real-scale districts (tools/worldgen/real/people.py). Nobody thinks about those who are far from every player."""
        self._spotted = (doc or {}).get("places") or {}
        self._settlers: list[Person] = []
        for d in (doc or {}).get("people", ()):
            m = self.people[d["id"]] = Person(d, tuple(d["door"]))
            x, z, r = d["round"]
            r += OUT
            m.cells = frozenset((a, b) for a in range(int((x - r) // 256), int((x + r) // 256) + 1) for b in range(int((z - r) // 256), int((z + r) // 256) + 1))
            self._settlers.append(m)

    def _poi(self, place: str) -> Optional[dict]:
        return self.sim.places.pois.get(place) or self._spotted.get(place)

    def _reserve(self) -> None:
        """Their flats are not for sale. A flat a player owns already stays his."""
        est = getattr(self.sim, "estate", None) or getattr(getattr(self.sim, "economy", None), "estate", None)
        if est is None or not hasattr(est, "tenants"):
            return
        for m in self._list:
            u = m.data["flat"]
            if u in est.units and u not in est.tenants and not est.s.get("props", u) and not est.s.get("held", u):
                est.tenants[u] = "n:" + m.id

    # -- places -------------------------------------------------------------------------------
    def _inside(self, d: Optional[dict], deep: float = 1.3) -> Optional[tuple]:
        """The point behind a front door."""
        if d is None:
            return None
        b = self.sim.buildings[d["building"]]
        nx, nz = math.sin(d["rotY"]), math.cos(d["rotY"])
        if (d["x"] - b["x"]) * nx + (d["z"] - b["z"]) * nz < 0:
            nx, nz = -nx, -nz
        x, z, y = d["x"] - nx * deep, d["z"] - nz * deep, d.get("y", 0.0)
        return self.sim.nav.nearest_free(x, y, z, 1.0) or (x, y, z)

    def things(self, place: str) -> list[dict]:
        """Everything one can use in a shop `b_012/3` or in a public building, without the back door and the like."""
        got = self._things.get(place)
        if got is None:
            b, _, n = place.partition("/")
            got = self._things[place] = [i for i in self.sim.places.by_b.get(b, ()) if (not n or i["id"].endswith("~" + n)) and i.get("level", 0) == 0]
        return got

    def _shop_door(self, place: str) -> Optional[tuple]:
        if place not in self._door:
            b, _, n = place.partition("/")
            d = self.sim.doors.doors.get(f"{b}/door_shop~{n}") if n else next((x for x in self.sim.doors.doors.values() if x["building"] == b and x["kind"] == "entry"), None)
            self._door[place] = self._inside(d, 1.6)
        return self._door[place]

    def ground(self, x: float, z: float) -> float:
        """Height of the land: the big city has hills."""
        fn = getattr(self.sim.physics, "terrain", None)
        return (fn(x, z) if fn else 0.0) or 0.0

    def on_rails(self, x: float, z: float) -> bool:
        """Nobody waits or stands about where the trams run."""
        t = getattr(self.sim, "transport", None)
        return t is not None and t.on_rails(x, z)

    def free_near(self, rng: random.Random, p: tuple, r: float) -> tuple:
        for _ in range(5):
            a, d = rng.random() * 6.283, r * math.sqrt(rng.random())
            x, z = p[0] + math.sin(a) * d, p[2] + math.cos(a) * d
            q = self.sim.nav.nearest_free(x, self.ground(x, z), z, 2.0)
            if q is not None and abs(q[1] - p[1]) < 4.0 and not self.sim.on_road(q[0], q[2]) and not self.on_rails(q[0], q[2]) and self.sim.where(*q[:3])[0] is None:
                return tuple(q[:3])
        return p

    def beside(self, p: tuple) -> tuple:
        """This place, or the closest one that is not on the rails."""
        if not self.on_rails(p[0], p[2]):
            return p
        for strict in (True, False):
            for d in (1.5, 2.5, 3.5, 5.0, 7.0, 10.0, 14.0):
                for k in range(12):
                    q = self.sim.nav.nearest_free(p[0] + d * math.sin(k * 0.5236), p[1], p[2] + d * math.cos(k * 0.5236), 0.6)
                    if q is not None and abs(q[1] - p[1]) < (1.5 if strict else 3.0) and not self.on_rails(q[0], q[2]) and (not strict or not self.sim.on_road(q[0], q[2])) and self.sim.where(*q[:3])[0] is None:
                        return tuple(q[:3])
        return p

    def rails_known(self) -> None:
        """The trams are made after the first timetables."""
        self._spots.clear()
        for m in self._list:
            for s in m.stays:
                if s.p and self.on_rails(s.p[0], s.p[2]) and not s.seat:
                    s.p = self.beside(s.p)

    def _spot(self, rng: random.Random, act: str, place: str) -> Optional[tuple]:
        got = self._place_for(rng, act, place)
        return got and (got if got[1] else (self.beside(got[0]), None))

    def _place_for(self, rng: random.Random, act: str, place: str) -> Optional[tuple]:
        """-> (point, seat | None). The choice is small, so that the ways between the places are found once."""
        sim = self.sim
        poi = self._poi(place)
        if poi is None:
            p = self._shop_door(place)
            return (p, None) if p else None
        if act == "sit":
            seats = self._spots.get(place)
            if seats is None:
                seats = self._spots[place] = [(i, n) for i in sim.places.near(poi["x"], poi["z"], BENCHES, float(poi.get("r") or 6) + 26) for n, s in enumerate(i["slots"]) if s["pose"] == "sit"][:24]
            if seats:
                it, n = rng.choice(seats)
                s = it["slots"][n]
                return (s["ax"], s["ay"], s["az"]), (it["id"], n)
        if act == "in":
            return (poi["x"], poi["y"], poi["z"]), None
        if float(poi.get("r") or 6) < 1.0:                    # a post of one person: exactly there
            q = sim.nav.nearest_free(poi["x"], self.ground(poi["x"], poi["z"]), poi["z"], 2.0)
            return (tuple(q[:3]), None) if q else None
        k = rng.randrange(6)
        got = self._spots.get((place, k), 0)
        if got == 0:
            c = sim.nav.nearest_free(poi["x"], self.ground(poi["x"], poi["z"]), poi["z"], 12.0)
            got = self._spots[place, k] = c and self.free_near(random.Random(f"{place}:{k}"), tuple(c[:3]), min(10.0, float(poi.get("r") or 6)))
        return (got, None) if got else None

    def _evening(self, m: Person, day: int, rows: list) -> list:
        """The New Year holidays: in the evening people of the centre go to the tree on the square."""
        hol = self.sim.holiday
        if not getattr(hol, "active", False):
            return rows
        if self._tree is None:
            far = lambda p: math.hypot(p.home[0] - TREE[0], p.home[2] - TREE[1])
            L = sorted((p for p in self._list if far(p) < TREE_FAR), key=lambda p: (far(p), p.id)) if TREE_POI in self.sim.places.pois else []
            self._tree = {p.id: (k, far(p)) for k, p in enumerate(L)}
        k = self._tree.get(m.id)
        rng = random.Random(f"tree:{self.sim.seed}:{m.id}:{day}")
        if k is None or rng.random() > (0.8 if k[1] < 300 else 0.5 if k[1] < 520 else 0.25):
            return rows
        a = rng.uniform(16.0, 19.3)
        b = a + rng.uniform(1.3, 3.0)
        b = min(b, 20.5 if m.age < 14 else 22.8)
        if any(r[2] in ("work", "sweep") and r[1] > a - 0.4 and r[0] < b for r in rows):       # after the shift
            a = max(r[1] for r in rows if r[2] in ("work", "sweep")) + 0.6
            b = a + rng.uniform(1.0, 1.8)
            if b > 23.2:
                return rows
        return sorted([r for r in rows if r[1] < a - 0.3 or r[0] > b + 0.3] + [[a, b, "tree", [TREE_POI], 1.0]], key=lambda r: r[0])

    def _ring(self, k: int, x: float, z: float) -> Optional[tuple]:
        """People stand in small circles of three or four, 8 to 19 m from the middle, neighbours together."""
        g = k // 4
        r = random.Random(f"ring:{g}")
        a, d = g * 2.399963, 8.5 + 10.5 * math.sqrt((g % 40) / 40) + r.uniform(0, 0.8)
        b = r.random() * 6.283 + (k % 4) * 1.571
        x, z = x + math.sin(a) * d + math.sin(b) * 0.75, z + math.cos(a) * d + math.cos(b) * 0.75
        q = self.sim.nav.nearest_free(x, self.ground(x, z), z, 6.0)
        return None if q is None else tuple(q[:3])

    # -- timetable ---------------------------------------------------------------------------------
    def plan(self, m: Person, day: int) -> None:
        """The stops of the day `day` (from DAWN to DAWN). The same seed and day give the same stops, whenever this is called."""
        if m.day != day and m.work:
            self._duty(m)
        rng = random.Random(f"{self.sim.seed}:{m.id}:{day}")
        d, t0 = m.data, day * 24.0
        rows = d["week"] if day % 7 < 5 else d["rest"]
        if m.job:
            rows = [r for r in rows if r[2] != "work" and (r[1] < m.job[0] or r[0] > m.job[1])] + [[m.job[0], m.job[1], m.job[2], [m.job[3]], 1.0]]
            rows.sort(key=lambda r: r[0])
        rows = self._evening(m, day, rows)
        out = [Stay(t0 + DAWN, t0 + DAWN, "home", d["house"], m.home)]
        for h0, h1, act, places, chance in rows:
            go, shift = rng.random() < chance, rng.uniform(-0.2, 0.2)
            place, r2 = rng.choice(places), random.Random(rng.random())
            if not go or act == "work" and m.off:
                continue
            if self._poi(place) is None and act not in ("work", "shop", "cafe"):
                act = "cafe" if "cafe" in str(self._use(place)) else "shop"
            if act == "tree":
                q = self._ring(self._tree[m.id][0], *TREE)
                q = q and self.beside(q)                       # the trolleybus passes the square
                q = q and (q, None)
            else:
                q = self._spot(r2, act, place)
            if q is None:
                continue
            exact = act == "work"                              # to work on time
            a, e = t0 + h0 + (0 if exact else shift), t0 + h1 + (0 if exact else shift)
            last = out[-1]
            trip = lambda p, q: math.hypot(p[0] - q[0], p[2] - q[2]) * 1.35 / (m.v * self.sim.clock.hour_seconds)
            if last.act != "home" and a - last.end > trip(last.p, m.home) + trip(m.home, q[0]) + 0.5:
                out.append(Stay(last.end + trip(last.p, m.home), 0.0, "home", d["house"], m.home))
            out.append(Stay(max(a, out[-1].at + 0.1), max(e, a + 0.2), act, place, tuple(q[0]), q[1]))
        if out[-1].act != "home":
            out.append(Stay(out[-1].end + 0.05, 0.0, "home", d["house"], m.home))
        out.append(Stay(t0 + 24 + DAWN, 0.0, "home", d["house"], m.home))      # until the next plan
        m.day, m.stays, m.i, m.dep = day, out, 0, None

    def _use(self, place: str) -> Any:
        b, _, n = place.partition("/")
        return next((p["use"] for p in self.sim.buildings.get(b, {}).get("premises") or () if isinstance(p, dict) and p["id"] == place), b)

    def outfit(self, m: Person, act: str) -> str:
        """Clothes are changed at home only: whoever works today wears it all the way."""
        if any(s.act in ("work", "sweep") for s in m.stays) and "work" in m.data["look"]["outfits"] and self.sim.clock.season != "winter" and act != "home":
            return "work"
        return self.sim.clock.season

    def travel(self, m: Person, s: Stay, to: Stay) -> float:
        L = s.path[1][-1] if s.path else math.hypot(s.p[0] - to.p[0], s.p[2] - to.p[2]) * 1.35
        return L * self.sim.clock.speed / (m.v * self.sim.clock.hour_seconds)

    def leaves(self, m: Person, s: Stay) -> float:
        """When to go to the next stop: early enough to be there on time, home as soon as this one is over."""
        to = m.stays[m.i + 1] if m.i + 1 < len(m.stays) else None
        if to is None:
            return 1e18
        if to.act == "home":
            return s.end if s.act != "home" else to.at
        return max(s.at, to.at - self.travel(m, s, to))

    def _follow(self, m: Person) -> Optional[tuple]:
        """Position now by the timetable -> (x, y, z, metres on the way | None), None while he is at home."""
        t = self.sim.clock.abs_hours
        day = int((t - DAWN) // 24)
        if m.day != day:
            self.plan(m, day)
        while m.i + 1 < len(m.stays):
            s, to = m.stays[m.i], m.stays[m.i + 1]
            if m.dep is None:
                lv = self.leaves(m, s)
                if s.path is None and not s.bad and lv - t < 1.5:
                    self._ask(m, s, to)
                if t < lv:
                    break
                m.dep = lv
            took = self.travel(m, s, to)
            if t < m.dep + took:
                if s.path is None:
                    return None                             # the way is not known yet (or there is none): not seen
                d = (t - m.dep) / took * s.path[1][-1]
                pts, cum = s.path
                k = min(max(1, bisect.bisect_right(cum, d)), len(pts) - 1)
                f = (d - cum[k - 1]) / max(1e-6, cum[k] - cum[k - 1])
                a, b = pts[k - 1], pts[k]
                return a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, d
            m.i, m.dep = m.i + 1, None
        s = m.stays[m.i]
        return None if s.act in ("home", "in") else (*s.p, None)

    def where(self, id_: str) -> Optional[tuple]:
        m = self.people.get(str(id_).removeprefix("n:"))
        if m is None:
            return None
        if m.body is not None:
            return m.body.x, m.body.y, m.body.z, m.body.act_name, m.body.act_place
        p = self._follow(m)
        s = m.stays[m.i]
        return p and (*p[:3], s.act if p[3] is None else "walk", s.place)

    # -- ways ------------------------------------------------------------------------------------------
    @staticmethod
    def _key(p: tuple, q: tuple) -> tuple:
        return round(p[0], 1), round(p[2], 1), round(q[0], 1), round(q[2], 1)

    def _ask(self, m: Person, s: Stay, to: Stay) -> None:
        key = self._key(s.p, to.p)
        got = self._routes.get(key, 0)
        if got != 0:
            self._routes.move_to_end(key)
            s.path, s.bad = got, got is None
            return
        if key in self._jobs or len(self._jobs) >= 6:       # the queue of the navigator belongs to those who are seen
            return
        access = {m.data["house"], s.place.partition("/")[0], to.place.partition("/")[0]}
        self._jobs[key] = (self.sim.nav.request(s.p, to.p, access), s.p)

    def _collect(self) -> None:
        for key in [k for k, (j, _) in self._jobs.items() if j.done]:
            job, start = self._jobs.pop(key)
            way = None
            if job.path:
                pts = [(*start, None), *job.path] if math.hypot(job.path[0][0] - start[0], job.path[0][2] - start[2]) > 0.05 else list(job.path)
                cum = [0.0]
                for a, b in zip(pts, pts[1:]):
                    cum.append(cum[-1] + math.hypot(b[0] - a[0], b[2] - a[2]))
                way = (pts, cum)
            self.stats["routes" if way else "no_way"] += 1
            self._routes[key] = way
            if len(self._routes) > ROUTES:
                self._routes.popitem(last=False)

    @staticmethod
    def rest_of(way: tuple, at: tuple) -> Optional[list]:
        """The part of a way which is still ahead of a body standing on it."""
        pts, best = way[0], None
        for k in range(len(pts) - 1):
            a, b = pts[k], pts[k + 1]
            if abs(a[1] - at[1]) > 2.0 and abs(b[1] - at[1]) > 2.0:
                continue
            dx, dz = b[0] - a[0], b[2] - a[2]
            f = max(0.0, min(1.0, ((at[0] - a[0]) * dx + (at[2] - a[2]) * dz) / (dx * dx + dz * dz or 1.0)))
            d = math.hypot(a[0] + dx * f - at[0], a[2] + dz * f - at[2])
            if best is None or d < best[0] - 0.01:
                best = (d, k + 1)
        return None if best is None or best[0] > 2.5 else [p if len(p) > 3 else (*p, None) for p in pts[best[1]:]]

    # -- bodies --------------------------------------------------------------------------------------------
    def _near(self, x: float, z: float, r: float) -> Optional[tuple[float, Any]]:
        """(metres, id) of the closest player within r. Known for squares of 8 m and renewed once a second: hundreds of players and people stand close together."""
        c = (int(x // 8), int(z // 8))
        got = self._close.get(c, 0)
        if got == 0:
            x, z = c[0] * 8 + 4.0, c[1] * 8 + 4.0
            best, i, j = None, c[0] // 18, c[1] // 18
            for a in (i - 1, i, i + 1):
                for b in (j - 1, j, j + 1):
                    for px, pz, pid in self._grid.get((a, b), ()):
                        d = (px - x) ** 2 + (pz - z) ** 2
                        if best is None or d < best[0]:
                            best = (d, pid)
            got = self._close[c] = best and (math.sqrt(best[0]), best[1])
        return got if got and got[0] <= r else None

    def _players(self) -> None:
        g: dict[tuple, list] = {}
        for p in self.sim._pl:
            g.setdefault((int(p.x // 8) // 18, int(p.z // 8) // 18), []).append((p.x, p.z, p.pid))
        for k, (x, z) in enumerate(self.sim.observers):
            g.setdefault((int(x // 8) // 18, int(z // 8) // 18), []).append((x, z, "o%d" % k))
        self._grid, self._close = g, {}
        self._cells = {(int(x // 256), int(z // 256)) for L in g.values() for x, z, _ in L}

    def _enter(self, m: Person, p: tuple, near: tuple) -> None:
        n = m.body = self.active[m.id] = Folk(self.sim, m, self.sim.traits)
        n.x, n.y, n.z = p[:3]
        s = m.stays[m.i]
        n.outfit = self.outfit(m, s.act)
        n.rot = n.rng.random() * 6.283
        n.near_d = near[0]
        self._pace(n)
        if p[3] is None and s.seat:                          # sits there already
            it = self.sim.slots.items.get(s.seat[0])
            if it is not None and s.seat[1] in self.sim.slots.free(it["id"]) and self.sim.slots.take(it["id"], s.seat[1], n.eid):
                q = it["slots"][s.seat[1]]
                n.seated, n.anim = it["id"], "rest"
                n.x, n.y, n.z, n.rot = q["x"], q["y"], q["z"], q["rotY"]
        elif p[3] is not None and s.path:
            q = self.rest_of(s.path, p)
            if q:
                n.rot = math.atan2(q[0][0] - n.x, q[0][2] - n.z)
        if p[3] is None and not n.seated:
            n.x, n.y, n.z = self.room(n, n.x, n.y, n.z) or (n.x, n.y, n.z)
        n.act_name, n.act_place = s.act, s.place
        n.label, n.kind_out = LABEL.get(s.act, "Идёт по делам"), KIND.get(s.act, "walk")
        n.locate()
        self.stats["bodies"] += 1

    def _leave(self, n: Folk) -> None:
        """Out of sight. A walker goes on from the place where he is now."""
        m = n.person
        if n.dialog_pid is not None:
            self.sim.social.end_dialog(n)
        if n.act is not None:
            n.act.close()
        n.stop()
        if n.seated:
            self.sim.slots.release(n.eid)
        if m.dep is not None and m.i + 1 < len(m.stays):
            s = m.stays[m.i]
            left = self.rest_of(s.path, (n.x, n.y, n.z)) if s.path else None
            if left:
                L, p = 0.0, (n.x, n.y, n.z)
                for q in left:
                    L += math.hypot(q[0] - p[0], q[2] - p[2])
                    p = q
                took = self.travel(m, s, m.stays[m.i + 1])
                m.dep = self.sim.clock.abs_hours - took * max(0.0, 1.0 - L / max(0.1, s.path[1][-1]))
        m.body = None
        self.active.pop(m.id, None)

    def _pace(self, n: Folk) -> None:
        d = n.near_d
        n.near_player = d < 45
        n.lod = 1 if d < 40 else 2 if d < 75 else 4

    def _indoors(self, m: Person) -> bool:
        s = m.stays[m.i]
        return s.act in ("work", "shop", "cafe") and s.place not in self.sim.places.pois

    def _home(self, n: Folk) -> bool:
        m = n.person
        return n.task is None and m.dep is None and m.stays[m.i].act in ("home", "in") and n.dialog_pid is None and getattr(n, "tramcar", None) is None      # the driver of a tram is at work

    def tick(self, dt: float) -> None:
        sim = self.sim
        if not (self._list or self._settlers) or dt > 5.0:                       # the town catches up after a pause: the timetable needs no ticks
            return
        self._k += 1
        k = self._k
        if k % SLICES == 1:
            self._players()
        if self._jobs:
            self._collect()
        if sim._pl or sim.observers:
            self._look(k, dt)
        elif k % 7 == 0:                                     # nobody is in town: ways are still found ahead, slowly
            self._look(k // 7, dt)
        hours = sim.clock.hours
        for i, n in enumerate(list(self.active.values())):
            n.acc += dt
            n.sec += dt
            if (k + i) % n.lod == 0:
                d, n.acc = n.acc, 0.0
                n.tick(d)
            if n.sec >= 1.0:
                s, n.sec = n.sec, 0.0
                n.slow_tick(hours(s))
                near = self._near(n.x, n.z, INSIDE + OUT - IN if n.building and n.person.dep is None and self._indoors(n.person) else OUT)
                if near is None and n.dialog_pid is None or self._home(n):
                    self._leave(n)
                elif near is not None:
                    n.near_d, n.near_pid = near[0], near[1]
                    if n.near_d > 82 and self.crowd[n.near_pid] > PER_PLAYER and n.dialog_pid is None and n.task is None:
                        self.crowd[n.near_pid] -= 1            # walked over from another crowd into a full one
                        self._leave(n)
                        continue
                    self._pace(n)

    def limit(self) -> int:
        return max(FEWEST, min(ACTIVE, round(ACTIVE - (ACTIVE - FEWEST) * (len(self.sim._pl) - CROWDED) / (500 - CROWDED))))

    def _look(self, k: int, dt: float) -> None:
        """A tenth of the people: whose timetable brings him close to a player gets a body, the closest ones first."""
        if k % SLICES == 0:
            self.crowd = Counter(n.near_pid for n in self.active.values() if n.near_d <= IN)
        far_of: dict = {}
        limit = self.limit()
        if k % SLICES == 0 and len(self.active) > limit:
            far = max((n for n in self.active.values() if n.dialog_pid is None and n.task is None), key=lambda n: n.near_d, default=None)
            if far is not None and far.near_d > 45:
                self._leave(far)
        hurry = time.perf_counter() + HURRY
        new, plans, day = 0, PLANS, int((self.sim.clock.abs_hours - DAWN) // 24)
        for m in self._turn(k % SLICES):
            if m.body is not None:
                continue
            if m.day != day:                                  # at dawn everybody gets a new plan: a few in every step
                if plans <= 0 and time.perf_counter() > hurry:
                    continue
                plans -= 1
            p = self._follow(m)
            near = self._near(p[0], p[2], INSIDE if p[3] is None and self._indoors(m) else IN) if p is not None else None
            if near is None or new >= NEW:
                continue
            if self.crowd[near[1]] >= PER_PLAYER or len(self.active) >= limit:
                key = near[1] if self.crowd[near[1]] >= PER_PLAYER else None          # one of his own crowd goes, or one of anybody's
                if key not in far_of:
                    far_of[key] = max((n for n in self.active.values() if (key is None or n.near_pid == key) and n.dialog_pid is None and n.task is None), key=lambda n: n.near_d, default=None)
                far = far_of[key]
                if far is None or far.near_d < max(90.0, near[0] + 20):       # nobody vanishes before the eyes of a player
                    self.stats["refused"] += 1
                    continue
                far_of.clear()
                self.crowd[far.near_pid] -= 1
                self._leave(far)
            self._enter(m, p, near)
            m.body.near_pid = near[1]
            self.crowd[near[1]] += 1
            new += 1

    def _turn(self, k: int) -> Iterable[Person]:
        """Who is looked at in this step: a tenth of the townspeople and of the settlers near players."""
        yield from self._list[k::SLICES]
        if self._cells:
            for m in self._settlers[k::SLICES]:
                if not m.cells.isdisjoint(self._cells):
                    yield m

    def _standing(self, n: Any, x: float, y: float, z: float, r: float) -> list[tuple[float, Any]]:
        """(metres, body) of everybody on his feet within r. Those who got a body in this very tick are not in the hash yet."""
        out = []
        for o in {id(o): o for o in (*self.sim.bodies_near(x, z), *self.active.values())}.values():
            if o is not n and abs(o.x - x) < r and abs(o.z - z) < r and hasattr(o, "anim") and abs(o.y - y) < 1.2 and not getattr(o, "seated", None) and not getattr(o, "slot", None) and getattr(o, "tramcar", None) is None:
                d = math.hypot(o.x - x, o.z - z)
                if d < r:
                    out.append((d, o))
        return out

    def inside(self, n: Folk) -> Optional[Any]:
        """Who stands where n stands."""
        return next((o for d, o in self._standing(n, n.x, n.y, n.z, 0.45) if getattr(o, "speed", 0.0) < 0.1), None)

    def room(self, n: Any, x: float, y: float, z: float) -> Optional[tuple]:
        """The closest place for one more person, None = this one is free (or there is no better one). Many go to the same few points of a square."""
        near = self._standing(n, x, y, z, 3.4)
        if not any(d < 0.6 for d, _ in near):
            return None
        at, turn = self.sim.where(x, y, z)[0], n.rng.random() * 6.283
        for d in (0.85, 1.15, 1.6, 2.2):
            for k in range(10):
                a = turn + k * 0.6283
                px, pz = x + d * math.sin(a), z + d * math.cos(a)
                if any(math.hypot(o.x - px, o.z - pz) < 0.75 for _, o in near):
                    continue
                q = self.sim.nav.nearest_free(px, y, pz, 0.3)
                if q is not None and abs(q[1] - y) < 0.6 and not self.on_rails(q[0], q[2]) and not self.sim.on_road(q[0], q[2]) and self.sim.where(*q[:3])[0] == at and not any(math.hypot(o.x - q[0], o.z - q[2]) < 0.7 for _, o in near):
                    return tuple(q[:3])
        return None

    def mate(self, n: Folk) -> Optional[Folk]:
        """Somebody standing next to n who also has time."""
        best = None
        for o in self.sim.bodies_near(n.x, n.z):
            if o is not n and getattr(o, "folk", False) and o.person.dep is None and not o.moving:
                d = math.hypot(o.x - n.x, o.z - n.z)
                if d < 2.6 and (best is None or d < best[0]):
                    best = (d, o)
        return best and best[1]

    # -- work (interface for careers / business) ----------------------------------------------------------------
    def workers(self, place: str) -> list[str]:
        return list(self._staff.get(place, ()))

    def on_duty(self, place: str) -> Optional[str]:
        """The worker who is at this workplace now (with or without a body)."""
        for i in self._staff.get(place, ()):
            m = self.people[i]
            if m.body is None:
                self._follow(m)
            if m.dep is None and m.stays and m.stays[m.i].act in ("work", "sweep") and m.stays[m.i].place == place and (m.body is None or m.body.task is None):
                return i
        return None

    def relieve(self, place: str, on: bool = True) -> Optional[str]:
        """A player takes the workplace: its worker (whoever is on duty, or the person with this id) finishes what he does and goes home. on=False: back to work."""
        if place in self.people:
            i = place
        else:
            L = self._staff.get(place, ())
            i = (self.on_duty(place) or next(iter(L), None)) if on else next((k for k in L if self.people[k].off), None)
        if i is None or self.people[i].off == on:
            return i
        m, t = self.people[i], self.sim.clock.abs_hours
        m.off = on
        s = m.stays[m.i] if m.stays else None
        if on and s is not None and s.act == "work" and m.dep is None:
            s.end = t                                      # his action comes to its end, then the way home, which is known
            m.stays[m.i + 1:] = [Stay(t + 0.05, 0.0, "home", m.data["house"], m.home), Stay((m.day + 1) * 24 + DAWN, 0.0, "home", m.data["house"], m.home)]
        elif not on or m.stays and any(x.act == "work" for x in m.stays[m.i:]):
            self._again(m)
        return i

    def warm(self) -> None:
        """The timetables of the running day, once at the start of the server."""
        day = int((self.sim.clock.abs_hours - DAWN) // 24)
        for m in self._list:
            if m.day != day:
                self.plan(m, day)

    def _on_event(self, ev: dict) -> None:
        """A feast for certain people (`for`: ids): they come and stay until its end."""
        e = {**(ev.get("event") or {}), **{k: v for k, v in ev.items() if k != "event" and v is not None}}
        L = [self.people[i] for i in sorted(str(x).removeprefix("n:") for x in e.get("for") or ()) if i in self.people]
        if not L or e.get("x") is None:
            return
        t = self.sim.clock.abs_hours
        end = float(e.get("until") or t + 1.5)
        for k, m in enumerate(sorted(L, key=lambda m: (m.home[0], m.home[2]))):
            q = self._ring(k, float(e["x"]), float(e["z"]))
            if q is not None and not (m.stays and m.stays[m.i].act == "work" and m.dep is None):
                self._again(m, [Stay(t + 0.02, end, "tree", str(e.get("place") or TREE_POI), q)])

    def _duty(self, m: Person) -> None:
        """What workforce.py wants from him today."""
        w = getattr(self.sim, "work", None)
        if w is None or not hasattr(w, "duty"):
            return
        d = w.duty(m.eid)
        if d is None:
            return
        m.off = d.get("state") in ("handover", "rest")
        m.post = d.get("job") or m.post
        job = [float(d["from"]), float(d["to"]), "work", d["place"]]
        if self._spot(random.Random(0), "work", d["place"]) is not None:
            m.job = job

    def _on_shift(self, ev: dict) -> None:
        m = self.people.get(str(ev.get("who") or "").removeprefix("n:"))
        if m is None:
            return
        old = m.job
        off = ev.get("state") in ("handover", "rest")
        if m.off != off:
            self.relieve(m.id, off)
        self._duty(m)
        if not off and m.job != old:
            self._again(m)

    def _again(self, m: Person, first: Optional[list] = None) -> None:
        """A new plan in the middle of the day: from the place where he is, never by a jump."""
        t, body = self.sim.clock.abs_hours, m.body
        p = (body.x, body.y, body.z) if body is not None else (self._follow(m) or (*m.home, None))[:3]
        at_home = body is None and math.hypot(p[0] - m.home[0], p[2] - m.home[2]) < 0.5
        self.plan(m, int((t - DAWN) // 24))
        here = Stay(t, t, "home" if at_home else "phone", m.data["house"], tuple(p) if at_home else self.beside(tuple(p[:3])))
        rest = list(first or ())                             # extra stops before the others
        busy = rest[-1].end if rest else 0.0
        for s in m.stays[1:]:
            if s.at < busy and s is not m.stays[-1]:
                continue
            if s.act == "home" and not rest or s.act != "home" and s.end < t + 0.2:
                continue
            rest.append(s)
        if rest and rest[0].at < t + 0.02:
            rest[0].at = t + 0.02 + self.travel(m, here, rest[0])
        rest = rest or [Stay((m.day + 1) * 24 + DAWN, 0.0, "home", m.data["house"], m.home)]
        m.stays, m.i, m.dep = [here, *rest], 0, None
        if body is not None:
            body._drop()

    def assign(self, id_: str, place: Optional[str], act: str = "work", start: float = 8.0, end: float = 20.0) -> bool:
        m = self.people.get(str(id_).removeprefix("n:"))
        if m is None or place is not None and self._spot(random.Random(0), act, place) is None:
            return False
        for v in self._staff.values():
            if m.id in v:
                v.remove(m.id)
        m.off = place is None
        m.post = m.data.get("post")                            # the trade of the last place is over
        m.job = None if place is None else [float(start), float(end), act, place]
        if place is not None:
            self._staff.setdefault(place, []).append(m.id)
        self._changed[m.id] = m.job or []
        self._again(m)
        return True

    # -- save -----------------------------------------------------------------------------------------------------
    def to_state(self) -> dict:
        return {"jobs": self._changed, "off": sorted(m.id for m in self._list if m.off)}

    def load_state(self, st: Optional[dict]) -> None:
        for i, j in ((st or {}).get("jobs") or {}).items():
            if i in self.people:
                self.assign(i, j[3] if j else None, *([j[2], j[0], j[1]] if j else []))
        for i in (st or {}).get("off") or ():
            if i in self.people:
                self.people[i].off = True
                self.people[i].day = -999
