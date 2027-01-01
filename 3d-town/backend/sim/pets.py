"""Pets: the same body rules as residents (paths, doors, no walking through walls), their own little lives.

Dogs rest near people, sniff the yard, bark at a knock, meet the owner at the door and go for walks on a leash.
Cats sleep on free sofas, wash, prowl the house and the yard. The parrot keeps to its corner and talks.
"""
from __future__ import annotations

import math
import random
from typing import Any, Optional

from .npc import Act, ActFail, Mover, WALK

SOLD = {"pets:cat": "cat", "pets:dog": "dog"}            # goods that really appear in the world
NEEDS = {"hunger": 7.0, "sleep": 6.0, "fun": 8.0, "walk": 4.0}      # loss per game hour
PARROT = ["Шах!", "Кеша хор-роший!", "Дай семечко!", "Кто там?", "Шах и мат!", "Привет-привет!", "Дождь будет!", "Не зевай!"]


NAMES = {"dog": ["Рыжик", "Дружок", "Тузик", "Граф", "Пират", "Умка", "Норд", "Лаки", "Буран", "Черныш", "Джек", "Байкал"],
         "cat": ["Васька", "Пушок", "Маркиз", "Кузя", "Персик", "Тишка", "Уголёк", "Симба", "Барс", "Фунтик", "Марсик", "Феликс"]}


class Master:
    """The player as the owner of a pet: the body may be away, the home may change."""

    kind_out, convo = "", None

    def __init__(self, sim: Any, pid: Any) -> None:
        self.sim, self.pid, self.eid = sim, pid, f"p:{pid}"

    @property
    def body(self) -> Any:
        return self.sim.player(self.pid)

    @property
    def building(self) -> Optional[str]:
        b = self.body
        return self.sim.building_of(b) if b is not None else ""

    @property
    def g(self) -> str:
        return "f" if (getattr(self.body, "look", None) or {}).get("gender") in ("f", "female") else "m"

    @property
    def seated(self) -> bool:
        return getattr(self.body, "slot", None) is not None

    def do_overlay(self, *_: Any) -> None:
        """A player's gestures are the player's own."""

    def __getattr__(self, k: str) -> Any:               # x y z speed moving ...
        b = self.__dict__["sim"].player(self.__dict__["pid"])
        return getattr(b, k, 0.0) if b is not None else 1e6 if k in "xyz" else 0.0


class Pet(Mover):
    def __init__(self, sim: Any, data: dict, k: int) -> None:
        super().__init__(sim, "a:" + data["id"])
        self.data, self.id, self.name = data, data["id"], data["name"]
        self.species, self.owner_id = data["species"], data["owner"]
        self.bought = "good" in data                 # belongs to a player: lives in the player's home, moves with them
        self.owner = Master(sim, data["pid"]) if self.bought else sim.npcs[self.owner_id]
        self.house = data["house"] if self.bought else self.owner.house
        self.flat: Optional[str] = data.get("flat")  # 'b_012/17' when the home is a flat of the house
        self.rng = random.Random(sim.seed * 71 + k)
        self.r = {"dog": 0.12 + 0.13 * data.get("size", 0.5), "cat": 0.14}.get(self.species, 0.1)
        self.needs = {n: self.rng.uniform(55, 95) for n in NEEDS}
        self.act: Optional[Act] = None
        self.act_name = ""
        self.leashed: Any = None
        self.calling: Any = None              # the owner is waiting for the leash
        self.trick = 0.0                      # seconds of playing with the owner on a walk
        self.order_: Optional[dict] = None    # follow / goto / stray requested by quests and events
        self.label = "Дома"
        self.stranger = 0.0                   # seconds of barking left
        self.greet_t = -9.0
        self.stay = -9.0                      # abs hour until which a pet sent home does not go out
        self.love: dict[str, float] = {}
        self.hidden = False

    @property
    def asleep(self) -> bool:
        return self.anim == "sleep"

    @property
    def outdoors(self) -> bool:
        return self.building is None

    def dist_xz(self, o: Any) -> float:
        return math.hypot(o.x - self.x, o.z - self.z)

    def add(self, key: str, d: float) -> None:
        self.needs[key] = max(0.0, min(100.0, self.needs[key] + d))

    # -- commands from people -----------------------------------------------------
    def come(self, owner: Any) -> None:
        self.calling = owner
        self._restart()

    def leash(self, owner: Any) -> None:
        self.calling, self.leashed = None, owner
        self._restart()

    def unleash(self) -> None:
        if self.leashed is not None:
            self.add("walk", 100)
            self.add("fun", 50)
        self.leashed = self.calling = None
        self._restart()

    def order(self, kind: str, **k: Any) -> None:
        if kind == "unfollow" or kind == "home":
            self.order_ = {"kind": "home", "until": self.sim.clock.abs_hours + 3} if kind == "home" or self.order_ else None
        elif self.leashed is None or kind != "stray":
            self.order_ = {"kind": kind, "until": self.sim.clock.abs_hours + float(k.get("hours") or 6), **{a: k[a] for a in ("who", "x", "y", "z", "label") if k.get(a) is not None}}
        self._restart()

    def _restart(self) -> None:
        if self.act is not None:
            self.act.close()
        self.act = None
        self.stop()

    # -- tick ----------------------------------------------------------------------
    def tick(self, dt: float) -> None:
        self.dt = dt
        if self.act is None:
            self.act = self._wrap(self._choose())
        self.advance(dt)
        try:
            next(self.act)
        except StopIteration:
            self.act = None
        except ActFail:
            self.act = self._wrap(self._idle(3.0))

    def slow_tick(self, h: float) -> None:
        self.locate()
        for n, k in NEEDS.items():
            self.add(n, -k * h)
        if self.asleep:
            self.add("sleep", 24 * h)
        self.emo = "sleepy" if self.asleep else "sad" if self.order_ and self.order_["kind"] == "stray" else "happy" if min(self.needs.values()) > 40 else "neutral"

    def _wrap(self, g: Act) -> Act:
        self.face = None
        self.look_at = None
        if self.seated:
            yield from self.leave_slot()
        self.anim = "idle"
        yield from g

    def _choose(self) -> Act:
        rng, n, h = self.rng, self.needs, self.sim.clock.hour
        o = self.order_
        if o and o["until"] < self.sim.clock.abs_hours:
            o = self.order_ = {"kind": "home", "until": self.sim.clock.abs_hours + 3} if o["kind"] != "home" else None
        if self.leashed is not None:
            return self._leash()
        if o:
            return {"follow": self._follow, "goto": self._goto, "stray": self._stray, "home": self._home}.get(o["kind"], self._home)()
        if self.calling is not None:
            return self._come()
        if self.species == "parrot":
            return self._perch()
        if self.building != self.house and self.dist_home() > 14:
            return self._home()
        if self.stranger > 0 and self.building == self.house:
            return self._bark()
        night = h >= 22.5 or h < 6.2
        stay = self.sim.clock.abs_hours < self.stay
        if n["hunger"] < 35 and not night:
            return self._eat()
        if night or n["sleep"] < 25:
            return self._nap(0.7)
        if self.species == "dog":
            if self.owner.building == self.house and self.building == self.house and self.sim.clock.abs_hours - self.greet_t > 3 and self.owner.kind_out == "go" and self.dist_xz(self.owner) < 9:
                return self._greet()
            c = [(self._nap(0.35), 3.0), (self._wander(), 2.2), (self._near_owner(), 3.0), (self._yard(), 0.0 if stay else 2.0 if not self.sim.weather.precipitation else 0.1), (self._play(), 1.2 if n["fun"] < 60 else 0.4)]
        else:
            c = [(self._nap(0.6), 4.0), (self._wander(), 2.6), (self._wash(), 1.8), (self._yard(), 0.0 if stay else 1.6 if not self.sim.weather.precipitation and self.sim.weather.temp > 2 else 0.05), (self._play(), 1.0 if n["fun"] < 60 else 0.3)]
        g = rng.choices([a for a, _ in c], [w for _, w in c])[0]
        for a, _ in c:
            if a is not g:
                a.close()
        return g

    def spot(self) -> tuple:
        """Somewhere at home; in a block of flats inside the own flat only."""
        if self.flat is None:
            return self.sim.random_in(self.house)
        return self.sim.flat_point(self.flat, self.data["at"])

    def things(self, kinds: tuple) -> list[dict]:
        l = self.sim.places.inside(self.house, kinds)
        return l if self.flat is None else [i for i in l if self.sim.homes.unit_of(i) == self.flat]

    def dist_home(self) -> float:
        b = self.sim.buildings.get(self.house)
        return math.hypot(b["x"] - self.x, b["z"] - self.z) if b else 0.0

    # -- behaviours ------------------------------------------------------------------
    def _idle(self, sec: float) -> Act:
        self.anim = "sit"
        yield from self.pause(sec)

    def _home(self) -> Act:
        self.label = "Бежит домой"
        p = self.spot()
        yield from self.goto(p[0], p[1], p[2], 2.6, 0.5)
        if self.order_ is not None:
            self.stay = self.sim.clock.abs_hours + 1.0      # sent home: not at once out into the yard
        self.order_ = None
        self.label = "Дома"

    def _nap(self, hours: float) -> Act:
        sim = self.sim
        self.label = "Спит"
        if self.building != self.house:
            yield from self._home()
        spot = None
        if self.species == "cat" and self.rng.random() < 0.8:
            c = [(it, i) for it, i in sim.places.seats(self.things(("sofa", "sofa_corner", "armchair"))) if it["level"] == self.level]
            spot = self.rng.choice(c) if c else None
        if spot:
            try:
                yield from self.take_slot(spot[0], spot[1], 1.2)
            except ActFail:
                spot = None
        if not spot:
            p = self.spot() if self.species == "cat" else self._beside(self.owner) or self.spot()
            for _ in range(6):                                       # not where a front door swings
                if not sim.physics.doors_near(p[0], p[1], p[2], 1.7):
                    break
                p = self.spot()
            yield from self.goto(p[0], p[1], p[2], 1.1, 0.4)
        self.anim = "lie"
        yield from self.pause(4)
        self.anim = "sleep"
        end = sim.clock.abs_hours + hours * self.rng.uniform(0.7, 1.5)
        while sim.clock.abs_hours < end and self.stranger <= 0:
            yield from self.pause(2)
        self.anim = "stretch"
        yield from self.pause(2)
        self.label = "Дома"

    def _beside(self, o: Any) -> Optional[tuple]:
        if o.building != self.house or o.building != self.building:
            return None
        a = self.rng.random() * 6.28
        p = self.sim.nav.nearest_free(o.x + math.sin(a) * 0.9, o.y if not o.seated else self.y, o.z + math.cos(a) * 0.9, 1.5)
        return p if p and self.sim.building_of_point(p) == self.house else None       # the owner stands by the wall: not on its other side

    def _near_owner(self) -> Act:
        p = self._beside(self.owner)
        if p is None or abs(p[1] - self.y) > 3.5:
            yield from self._wander()
            return
        yield from self.goto(p[0], p[1], p[2], WALK, 0.4)
        self.label = "Рядом с хозяином" if self.owner.g == "m" else "Рядом с хозяйкой"
        self.face_to(self.owner.x, self.owner.z)
        self.look_at = self.owner.eid
        self.anim = self.rng.choice(("sit", "lie", "sit"))
        yield from self.pause(self.rng.uniform(8, 25))

    def _wander(self) -> Act:
        self.label = "Обходит дом"
        for _ in range(self.rng.randint(2, 4)):
            p = self.spot() if self.building == self.house else self._yard_point()
            yield from self.goto(p[0], p[1], p[2], 1.3, 0.4)
            self.anim = "sniff"
            yield from self.pause(self.rng.uniform(3, 6))
            self.anim = "idle"
            yield from self.pause(self.rng.uniform(1, 3))

    def _yard_point(self) -> tuple:
        e = self.sim.places.entry[self.house]
        return self.sim.random_point(e["x"] + e["nx"] * 4, 0.0, e["z"] + e["nz"] * 4, 4.5)

    def _yard(self) -> Act:
        self.label = "Во дворе"
        for _ in range(self.rng.randint(3, 6)):
            p = self._yard_point()
            yield from self.goto(p[0], p[1], p[2], self.rng.choice((1.3, 2.4)), 0.4)
            self.anim = self.rng.choice(("sniff", "sit", "lie", "sniff") if self.species == "dog" else ("sit", "wash", "sniff", "lie"))
            yield from self.pause(self.rng.uniform(6, 16))
            self.add("fun", 6)
        yield from self._home()

    def _wash(self) -> Act:
        self.label, self.anim = "Умывается", "wash"
        yield from self.pause(self.rng.uniform(8, 16))

    def _play(self) -> Act:
        self.label = "Играет"
        for _ in range(3):
            p = self.spot() if self.building == self.house else self._yard_point()
            yield from self.goto(p[0], p[1], p[2], 2.8, 0.4)
            self.anim = "play"
            yield from self.pause(self.rng.uniform(2, 5))
        self.add("fun", 45)

    def _eat(self) -> Act:
        self.label = "Ест из миски"
        k = self.things(("fridge", "kitchen_sink", "kitchen_base"))
        if k:
            p = self.sim.nav.nearest_free(k[0]["x"], k[0]["y"], k[0]["z"], 1.5)
            if p:
                yield from self.goto(p[0], p[1], p[2], WALK, 0.6)
        self.anim = "eat"
        yield from self.pause(self.rng.uniform(8, 14))
        self.add("hunger", 80)

    def _greet(self) -> Act:
        o = self.owner
        self.greet_t = self.sim.clock.abs_hours
        self.label = "Встречает хозяина" if o.g == "m" else "Встречает хозяйку"
        for _ in range(6):
            if self.dist_xz(o) < 1.2:
                break
            p = self.sim.nav.nearest_free(o.x, o.y, o.z, 1.2)
            if p is None:
                return
            yield from self.goto(p[0], p[1], p[2], 3.2, 0.8)
        self.face_to(o.x, o.z)
        self.look_at, self.anim = o.eid, "happy"
        self.say("Гав! Гав!", 2.0)
        if o.convo is None and not o.seated and not o.moving:
            o.do_overlay("pet", "happy", 2.4)
        yield from self.pause(3.5)

    def _bark(self) -> Act:
        e = self.sim.places.entry[self.house]
        p = self.sim.inner_point(self.house, near_door=True)
        yield from self.goto(p[0], p[1], p[2], 3.4, 0.6)
        self.face_to(e["x"], e["z"])
        self.anim, self.label = "bark", "Лает на дверь"
        while self.stranger > 0:
            self.say(self.rng.choice(["Гав!", "Гав-гав!", "Р-р-гав!"]), 1.6)
            yield from self.pause(2.2)
            self.stranger -= 2.2

    def _come(self) -> Act:
        o = self.calling
        self.label = "Бежит к хозяину" if o.g == "m" else "Бежит к хозяйке"
        t = 0.0
        while self.calling is o and t < 30:
            if self.dist_xz(o) > 1.4:
                p = self.sim.nav.nearest_free(o.x, o.y, o.z, 1.5)
                if p is None:
                    return
                yield from self.goto(p[0], p[1], p[2], 3.0, 0.9)
            self.anim = "happy"
            yield from self.pause(1.0)
            t += 1.0

    def _leash(self) -> Act:
        """Beside the owner; when they stand, the dog sniffs around within the leash."""
        self.label = "На прогулке"
        o = self.leashed
        while self.leashed is o:
            if self.trick > 0:
                self.face_to(o.x, o.z)
                self.anim, self.look_at = "play", o.eid
                self.stop()
                yield from self.pause(1.0)
                self.trick -= 1.0
                continue
            self.look_at = None
            yield from self.heel(o, lambda: self.leashed is o and self.trick <= 0 and (o.speed > 0.2 or self.dist_xz(o) > 1.9))
            if self.leashed is not o:
                break
            self.anim = self.rng.choice(("sniff", "sniff", "sit", "idle"))
            t = 0.0
            while t < 3 and o.speed < 0.2 and self.trick <= 0:
                yield
                t += self.dt

    def dist_to_point(self, p: Any) -> float:
        return math.hypot(p[0] - self.x, p[2] - self.z)

    def heel(self, o: Any, keep: Any) -> Act:
        """Trots along the way the leader really walked, so it never cuts through a fence or a wall."""
        trail: list[tuple] = [(o.x, o.y, o.z)]
        t = held = 0.0
        at = (self.x, self.z)
        while keep():
            if math.hypot(o.x - trail[-1][0], o.z - trail[-1][2]) > 0.5:
                trail.append((o.x, o.y, o.z))
            d = self.dist_xz(o)
            if d > 1.1:
                for did in self.sim.physics.doors_near(self.x, self.y, self.z, max(1.5, 4.4 * self.dt + 0.6)):      # the leader holds the door
                    if not self.sim.doors.state(did)["target"] or self.lod > 1:       # long steps: hold it until the next one
                        self.sim.doors.open(did, getattr(o, "eid", None) or f"p:{o.pid}") or self.sim.doors.open(did, self.eid)
                    if self._closed(did) and self.sim.doors.state(did)["target"]:      # the leaf is still moving
                        self.stop()
                        t = max(t, 0.2)
                if math.hypot(self.x - at[0], self.z - at[1]) > 0.3:
                    at, held = (self.x, self.z), 0.0
                held += self.dt
            else:
                held = 0.0
            if self.nav_error == "no_path":
                self.nav_error = ""
                if self.off_stairs(o.y):
                    t = 1.5
            if d > 1.1 and t <= 0:
                t = 0.4
                if d > 6 or abs(o.y - self.y) > 1.2 or held > 2.5:     # far behind or caught by something: a real search
                    if self._job is None:
                        self.ask_path(trail[-1], 4.2)
                    t = 1.5
                else:
                    k = min(range(len(trail)), key=lambda i: (trail[i][0] - self.x) ** 2 + (trail[i][2] - self.z) ** 2)
                    if self.dist_to_point(trail[k]) > 1.0 and not self.straight(*trail[k]):     # the leader never walked here
                        if self._job is None:
                            self.ask_path(trail[k], 3.0)
                        t = 1.0
                        yield
                        continue
                    way = trail[k + 1:-1] if len(trail) - k > 2 else trail[-1:]
                    trail = trail[k:]
                    if way:
                        self.set_path([(*p, None) for p in way], max(1.0, min(4.4, (o.speed or 1.0) + (d - 1.0) * 1.6)))
            elif d <= 1.0:
                self.stop()
            t -= self.dt
            yield
        self.stop()

    def _perch(self) -> Act:
        """The parrot's corner by the window; short flights inside the living room are walks for the body."""
        self.label = "На жёрдочке"
        h = self.sim.clock.hour
        if h >= 21.5 or h < 6.5:
            self.anim = "sleep"
            yield from self.pause(20)
            return
        self.anim = self.rng.choice(("idle", "wash", "idle", "happy", "eat"))
        if self.anim == "eat":
            self.add("hunger", 40)
        yield from self.pause(self.rng.uniform(6, 14))
        if self.rng.random() < 0.35 and (self.sim.near_players(self, 14) or self.owner.building == self.house):
            self.anim = "talk"
            self.say(self.rng.choice(PARROT), 2.4)
            self.add("fun", 20)
            yield from self.pause(2.4)

    def _petted(self, who: str) -> Act:
        o = self.sim.body_of(who)
        if o is not None:
            self.face_to(o.x, o.z)
            self.look_at = who
        self.anim, self.emo = "pet", "love"
        self.say({"dog": "Гав!", "cat": "Мур-р…", "parrot": "Кеша хор-роший!"}[self.species], 2.0, "love")
        yield from self.pause(3.5)

    # -- orders ---------------------------------------------------------------------------
    def _follow(self) -> Act:
        o = self.order_
        lead = self.sim.body_of(o["who"])
        if lead is None:
            self.order_ = None
            return
        self.label = "Идёт следом"
        yield from self.heel(lead, lambda: self.order_ is o and self.dist_xz(lead) > 1.3 or getattr(lead, "speed", 0.0) > 0.3)
        self.anim = self.rng.choice(("sit", "sniff", "idle"))
        yield from self.pause(0.8)

    def _goto(self) -> Act:
        o = self.order_
        self.label = o.get("label") or "Гуляет"
        yield from self.goto(o["x"], o.get("y", 0.0), o["z"], 2.4, 0.6)
        self.anim = "sit"
        yield from self.pause(6)

    def _stray(self) -> Act:
        """Lost: hangs around the place, does not find the way home alone."""
        o = self.order_
        self.label = o.get("label") or "Потерялся"
        p = self.sim.random_point(o["x"], o.get("y", 0.0), o["z"], 4.0)
        yield from self.goto(p[0], p[1], p[2], 1.4 if self.dist_xz_p(o) < 8 else 3.4, 0.5)
        self.anim = self.rng.choice(("sit", "sniff", "lie"))
        if self.sim.near_players(self, 16) and self.rng.random() < 0.5:
            self.say("Скулит…" if self.species == "dog" else "Мяу-у…", 2.2)
        yield from self.pause(self.rng.uniform(6, 14))

    def dist_xz_p(self, p: dict) -> float:
        return math.hypot(p["x"] - self.x, p["z"] - self.z)

    def say(self, text: str, sec: float = 2.0, emo: Optional[str] = None) -> None:
        if self.sim.near_players(self, 32):
            self.sim.bus.push(("near", self.x, self.z, 30.0), {"type": "bubble", "id": self.eid, "text": text, "sec": sec, "emo": emo})

    # -- network and save -------------------------------------------------------------------
    def out_anim(self) -> str:
        if self.speed > 0.2 and not self.seated:
            return "run" if self.speed > 2.7 else "walk"
        return self.anim

    def full(self) -> dict:
        d = self.data
        return {"id": self.eid, "kind": "pet", "name": self.name, "species": self.species, "breed": d.get("breed"), "size": d.get("size"), "color": d.get("color"), "color2": d.get("color2"),
                "pattern": d.get("pattern"), "owner": self.owner_id, "leash": self.leashed.eid if self.leashed else None,
                "pos": [round(self.x, 3), round(self.y, 3), round(self.z, 3)], "rot": round(self.rot, 3), "anim": self.out_anim(), "emo": self.emo,
                "flags": 2 if self.building else 0, "prop": "leash" if self.leashed else None, "lookAt": self.look_at}

    def to_state(self) -> dict:
        pos = [self.x, self.y, self.z]
        if self.seated:
            it, i = self.sim.slots.of(self.eid) or (None, 0)
            s = self.sim.slots.items[it]["slots"][i] if it else None
            pos = [s["ax"], s["ay"], s["az"]] if s else pos
        return {"pos": pos, "needs": self.needs, "order": self.order_, "love": self.love}

    def load_state(self, st: dict) -> None:
        self.x, self.y, self.z = st["pos"]
        self.needs.update(st.get("needs", {}))
        self.order_, self.love = st.get("order"), dict(st.get("love", {}))


class Pets(dict):
    """id -> Pet."""

    def __init__(self, sim: Any, data: list[dict]) -> None:
        super().__init__()
        self.sim = sim
        for k, p in enumerate(data):
            if p["owner"] in sim.npcs:
                self[p["id"]] = Pet(sim, p, k)
        self._t = 0.0
        self._new = False
        sim.bus.on("good_bought", self._bought)
        sim.bus.on("door_knock", self._knock)
        sim.bus.on("knocked", self._knock)

    def _knock(self, ev: dict) -> None:
        who = str(ev.get("who"))
        for p in self.values():
            if p.species == "dog" and p.house == ev.get("building") and p.building == p.house and who != p.owner.eid and p.leashed is None:
                p.stranger = 7.0 if p.love.get(who, 0) < 3 else 2.0
                if not p.asleep:
                    p._restart()

    def petted(self, pet_id: str, who: Any) -> None:
        p = self.get(str(pet_id).removeprefix("a:"))
        if p is None:
            return
        w = f"p:{who}" if isinstance(who, int) else str(who)
        p.love[w] = p.love.get(w, 0) + 1
        p.add("fun", 25)
        if p.leashed is None:
            p._restart()
            p.act = p._petted(w)
        if p.bought:
            if w == p.owner.eid:
                self._walk(p)
        elif p.love[w] <= 5:
            self.sim.relations.change(w, p.owner.eid, 0.8, "погладили питомца")

    # -- pets of players -------------------------------------------------------------
    def _bought(self, ev: dict) -> None:
        self._new = self._new or str(ev.get("id")).startswith("pets:")

    def tick(self, dt: float) -> None:
        """Once a second: every pet a player has paid for exists and knows where its home is. The list of purchases is the truth, so nothing is lost in a crash."""
        self._t += dt
        if self._t < 5.0 and not self._new:
            return
        self._t, self._new = 0.0, False
        sim, goods = self.sim, getattr(self.sim, "goods", None)
        if goods is None or sim.homes is None:
            return
        mine: dict[Any, list[Pet]] = {}
        for p in self.values():
            if p.bought:
                mine.setdefault(p.owner.eid, []).append(p)
        for pid in list(sim.players):
            own = goods.owned(f"p:{pid}")
            pets = mine.get(f"p:{pid}", [])
            want = [(g, s) for g, s in SOLD.items() for _ in range(own.get(g, 0) - sum(p.data["good"] == g for p in pets))]
            if not want and not pets:
                continue
            home = sim.home_spot(pid)
            if home is None:
                continue
            for g, s in want:
                self._arrive(pid, g, s, home)
            for p in pets:
                self._settle(p, home)

    def _settle(self, p: Pet, home: dict) -> None:
        if p.house == home["house"] and p.flat == home["flat"]:
            return
        for x in (p.house, p.flat):
            self.sim.doors.remove_member(x, p.eid)
        p.data.update(home)
        p.house, p.flat = home["house"], home["flat"]
        self._keys(p)
        p.order("home")

    def _arrive(self, pid: Any, good: str, species: str, home: dict) -> None:
        """From the shelter straight to the new owner."""
        sim, k = self.sim, 1
        while f"own_{pid}_{k}" in self:
            k += 1
        used = {p.name for p in self.values()}
        name = sim.rng.choice([n for n in NAMES[species] if n not in used] or NAMES[species])
        p = self.adopt({"id": f"own_{pid}_{k}", "pid": pid, "owner": f"p:{pid}", "good": good, "species": species, "name": name, "size": round(sim.rng.uniform(0.3, 0.8), 2), **home})
        b = sim.player(pid)
        at = sim.nav.nearest_free(b.x + math.sin(b.rot) * 1.2, b.y, b.z + math.cos(b.rot) * 1.2, 2.0) if b is not None and not getattr(b, "hidden", False) else None
        if at and sim.building_of_point(at) != sim.building_of(b):
            at = (b.x, b.y, b.z)
        p.x, p.y, p.z = at or p.spot()
        p.locate()
        if at:
            p.order("follow", who=f"p:{pid}", hours=3)
        sim.economy.toast(pid, f"{'Это' if at else 'Дома вас ждёт'} {name}, {'ваш новый пёс' if species == 'dog' else 'ваш новый кот'}. Погладьте, чтобы позвать с собой или отпустить домой", "good")

    def adopt(self, data: dict) -> Pet:
        p = self[data["id"]] = Pet(self.sim, data, len(self))
        self._keys(p)
        return p

    def _keys(self, p: Pet) -> None:
        for x in (p.house, p.flat):
            if x:
                self.sim.doors.add_member(x, p.eid)

    def _walk(self, p: Pet) -> None:
        """The owner's hand: come along, the next time go home."""
        on = p.order_ is not None and p.order_["kind"] == "follow"
        act, p.act = p.act, None
        p.order("home") if on else p.order("follow", who=p.owner.eid, hours=3)
        p.act = act                                     # first enjoys the hand
        if not on:
            p.add("walk", 60)
        self.sim.economy.toast(p.owner.pid, f"{p.name} бежит домой" if on else f"{p.name} идёт с вами", "good")

    def bought(self) -> list[dict]:
        return [p.data for p in self.values() if p.bought]
