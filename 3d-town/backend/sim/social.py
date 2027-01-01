"""Relations, memories, conversations of residents and dialogs with players.

Relation is one number per pair (-100..100) with a baseline it slowly returns to; character decides how fast it grows, how easily
people quarrel and whom they visit. Ids: residents 'n:<id>' (a bare id works too), players 'p:<pid>'.
"""
from __future__ import annotations

import math
import random
from collections import deque
from typing import Any, Optional

try:
    from .holiday import WORDS
except ImportError:                         # without the calendar there is no feast either
    WORDS = {}

FEAST_TALKS = 2                             # conversations at once by the New Year tree
STAGES = (("enemy", -60), ("conflict", -20), ("stranger", 8), ("acquaintance", 40), ("friend", 75), ("bestfriend", 101))
STAGE_RU = {"enemy": "враг", "conflict": "в ссоре", "stranger": "незнакомец", "acquaintance": "знакомый", "friend": "друг", "bestfriend": "лучший друг"}
STAGE_RU_F = {**STAGE_RU, "stranger": "незнакомка", "acquaintance": "знакомая", "friend": "подруга", "bestfriend": "лучшая подруга"}


def nid(who: Any) -> str:
    if isinstance(who, int):
        return f"p:{who}"
    w = str(who)
    return w if ":" in w else f"p:{w}" if w.lstrip("-").isdigit() else f"n:{w}"


class Relations:
    def __init__(self, bus: Any, clock: Any) -> None:
        self.bus, self.clock = bus, clock
        self.d: dict[tuple[str, str], dict] = {}
        self.kind: dict[tuple[str, str], str] = {}
        self.mem: dict[str, deque] = {}
        self._h = clock.abs_hours

    @staticmethod
    def key(a: str, b: str) -> tuple[str, str]:
        return (a, b) if a < b else (b, a)

    def _rec(self, a: Any, b: Any) -> dict:
        k = self.key(nid(a), nid(b))
        r = self.d.get(k)
        if r is None:
            r = self.d[k] = {"v": 0.0, "met": False, "base": 0.0, "talks": 0, "argues": 0}
        return r

    @staticmethod
    def stage_of(v: float, met: bool = True) -> str:
        if not met and abs(v) < 8:
            return "stranger"
        for name, top in STAGES:
            if v < top:
                return "acquaintance" if name == "stranger" and met else name
        return "bestfriend"

    def value(self, a: Any, b: Any) -> float:
        r = self.d.get(self.key(nid(a), nid(b)))
        return r["v"] if r else 0.0

    def get(self, a: Any, b: Any) -> dict:
        r = self.d.get(self.key(nid(a), nid(b))) or {"v": 0.0, "met": False}
        return {"value": round(r["v"]), "met": r["met"], "stage": self.stage_of(r["v"], r["met"])}

    def meet(self, a: Any, b: Any) -> None:
        self._rec(a, b)["met"] = True

    def change(self, a: Any, b: Any, delta: float, reason: str = "") -> float:
        a, b = nid(a), nid(b)
        if a == b:
            return 0.0
        r = self._rec(a, b)
        old, was = r["v"], self.stage_of(r["v"], r["met"])
        r["v"] = max(-100.0, min(100.0, old + delta))
        r["met"] = True
        r["base"] += (r["v"] - r["base"]) * 0.06          # lasting impressions move the baseline
        now = self.stage_of(r["v"], True)
        if now != was or abs(delta) >= 1.0:
            self.bus.emit("relation_changed", a=a, b=b, who=a, npc=b.removeprefix("n:"), value=round(r["v"]), delta=round(delta, 1), stage=now, reason=reason)
        return r["v"]

    def remember(self, a: Any, other: Any, kind: str, text: str) -> None:
        a, other = nid(a), nid(other)
        m = self.mem.setdefault(a, deque(maxlen=32))
        t = round(self.clock.abs_hours, 1)
        if m and m[-1]["with"] == other and m[-1]["kind"] == kind and t - m[-1]["t"] < 2:
            return
        m.append({"t": t, "with": other, "kind": kind, "text": text})

    def memories(self, a: Any) -> list[dict]:
        return list(self.mem.get(nid(a), ()))

    def recall(self, a: Any, other: Any, kinds: tuple[str, ...], hours: float = 96) -> Optional[dict]:
        o, t = nid(other), self.clock.abs_hours - hours
        return next((m for m in reversed(self.mem.get(nid(a), ())) if m["with"] == o and m["kind"] in kinds and m["t"] >= t), None)

    def known(self, a: Any) -> list[tuple[str, float]]:
        a = nid(a)
        return [(k[1] if k[0] == a else k[0], r["v"]) for k, r in self.d.items() if a in k and r["met"]]

    def tick(self) -> None:
        """Called once per game hour: feelings cool down towards the baseline."""
        for r in self.d.values():
            r["v"] += (r["base"] - r["v"]) * 0.006

    def to_state(self) -> dict:
        return {"d": [[k[0], k[1], round(r["v"], 2), r["met"], round(r["base"], 2), r["talks"], r["argues"]] for k, r in self.d.items()],
                "mem": {k: list(v) for k, v in self.mem.items()}}

    def load_state(self, st: Optional[dict]) -> None:
        if not st:
            return
        for a, b, v, met, base, t, ar in st.get("d", ()):
            self.d[self.key(a, b)] = {"v": v, "met": met, "base": base, "talks": t, "argues": ar}
        self.mem = {k: deque(v, maxlen=32) for k, v in st.get("mem", {}).items()}


# -- phrases every resident may use; personal ones live in residents.json -----------------------------
AGREE = ["И не говорите!", "Вот-вот, точно.", "Согласна полностью.|Согласен полностью.", "Ой, правда ведь!", "Так и есть.", "Я тоже так думаю."]
KEEN = ["Обожаю это! Расскажите ещё!", "О, это моя тема!", "Надо же, и вы увлекаетесь?", "Вот это разговор!"]
DRY = ["Ну, может быть.", "Хм. Допустим.", "Мне это не близко.", "Да? Ну ладно.", "Угу."]
GRUMPY = ["Раньше лучше было.", "Ерунда всё это.", "И что в этом хорошего?", "Не выдумывайте."]
SHY = ["Да…", "Наверное.", "Интересно.", "Я подумаю об этом."]
LAUGH = ["Ха-ха-ха!", "Ой, не могу!", "Насмешили!", "Хи-хи, ну вы даёте!"]
CALM = ["Тише, тише! Мы же соседи.", "Не ссорьтесь, прошу вас.", "Давайте без обид!"]
SORRY = ["Ладно, погорячились.", "Простите, сорвалось.", "Мир? Мир."]
WALK_ASK = ["Пройдёмся вместе?", "Прогуляемся?", "Составите компанию?"]
WALK_YES = ["С радостью!", "Пойдёмте!", "Отличная мысль."]
VISIT_ASK = ["Заходите ко мне {when}!", "Жду вас в гости {when}.", "Приходите {when} на чай!"]
VISIT_YES = ["Обязательно приду!", "Спасибо, буду!", "С удовольствием!"]
NO = ["Не сегодня, простите.", "Сейчас никак, дела.", "В другой раз, ладно?"]
TREAT = ["Возьмите, это вам к столу!", "Угощайтесь, от души!", "Держите гостинец!"]
THANKS = ["Ой, спасибо большое!", "Как мило, спасибо!", "Вот это подарок!"]
GOOD_ABOUT = ["{n:Какой/Какая} всё-таки {n} {n:молодец/молодец}!", "{n} вчера так {n:помог/помогла} соседям.", "С кем приятно, так это {n}."]
BAD_ABOUT = ["{n} опять {n:ворчал/ворчала} на всю улицу.", "Не нравится мне, как ведёт себя {n}.", "{n}? Лучше и не начинайте."]


def pick(rng: random.Random, bank: list[str], who: Any = None) -> str:
    s = rng.choice(bank)
    if "|" in s:
        f, m = s.split("|")
        return m if getattr(who, "g", "f") == "m" else f
    return s


def about(rng: random.Random, bank: list[str], third: Any) -> str:
    s = rng.choice(bank)
    out, i = "", 0
    while i < len(s):
        if s[i] == "{":
            j = s.index("}", i)
            tok = s[i + 1:j]
            out += third.name if tok == "n" else tok[2:].split("/")[0 if third.g == "m" else 1]
            i = j + 1
        else:
            out += s[i]
            i += 1
    return out


class Talk:
    """A conversation of 2-4 residents: gather, take turns, end naturally or with a quarrel."""

    __slots__ = ("m", "saved", "phase", "t", "left", "speaker", "topic", "third", "fight", "pair", "work", "laughs", "age")

    def __init__(self, members: list[Any], turns: int, work: bool) -> None:
        self.m = members
        self.saved: dict[str, tuple[list, int, float]] = {}
        self.phase, self.t, self.left = "gather", 0.0, turns
        self.speaker: Any = None
        self.topic: tuple[str, str] = ("", "")
        self.third: Any = None
        self.fight = False
        self.pair: tuple[Any, Any] = (members[0], members[1])
        self.work = work
        self.laughs = 0
        self.age = 0.0


class Social:
    def __init__(self, sim: Any) -> None:
        self.sim = sim
        self.rel: Relations = sim.relations
        self.rng = random.Random(sim.seed * 13 + 5)
        self.talks: list[Talk] = []
        self.cool: dict[tuple[str, str], float] = {}
        self.greeted: dict[tuple[str, str], float] = {}
        self.dialogs: dict[tuple[str, str], dict] = {}
        self.count = {"talks": 0, "argues": 0, "greets": 0, "invites": 0, "gifts": 0, "walks": 0, "laughs": 0}
        self.by_npc: dict[str, dict[str, int]] = {}
        self._scan = 0.0
        self.feast: Optional[dict] = None         # the New Year gathering that is going on now
        self._wished: list[str] = []
        self._hail = 0.0
        b = sim.bus
        b.on("quest_done", self._on_quest_done)
        b.on("gave", self._on_gave)
        b.on("knocked", self._on_knocked)

    # -- start relations -------------------------------------------------------
    def seed_relations(self) -> None:
        npcs = list(self.sim.npcs.values())
        for a in npcs:
            for r in a.data.get("relations", ()):
                rec = self.rel._rec(a.id, r["to"])
                rec["v"], rec["base"], rec["met"] = float(r["value"]), float(r["value"]), True
                self.rel.kind[(a.id, r["to"])] = r["kind"]
        for i, a in enumerate(npcs):
            for b in npcs[i + 1:]:
                rec = self.rel._rec(a.id, b.id)
                if not rec["met"]:
                    rec["met"] = True
                    v = self.fit(a, b) * 9 + self.rng.uniform(-6, 9)
                    rec["v"] = rec["base"] = round(v, 1)

    @staticmethod
    def fit(a: Any, b: Any) -> float:
        """-1..2: how well two characters suit each other."""
        shared = len(set(a.interests) & set(b.interests))
        s = shared * 0.6 + (a.friendliness + b.friendliness - 1.2) * 0.7
        for x, y in ((a, b), (b, a)):
            if "ворчливый" in x.traits and "болтливый" in y.traits:
                s -= 0.5
            if "вспыльчивый" in x.traits and "вспыльчивый" in y.traits:
                s -= 0.4
            if "замкнутый" in x.traits and "болтливый" in y.traits:
                s -= 0.3
            if "ленивый" in x.traits and "трудолюбивый" in y.traits:
                s -= 0.25
        if a.child != b.child:
            s -= 0.2
        return max(-1.0, min(2.0, s))

    def _stat(self, n: Any, k: str) -> None:
        d = self.by_npc.setdefault(n.id, {})
        d[k] = d.get(k, 0) + 1

    # -- meetings ----------------------------------------------------------------
    def tick(self, dt: float) -> None:
        for t in list(self.talks):
            self._tick_talk(t, dt)
        self._scan -= dt
        self._hail -= dt
        if self._scan <= 0:
            self._scan = 0.5
            self._read_feast()
            self._meetings()

    # -- New Year by the tree ------------------------------------------------------
    def _read_feast(self) -> None:
        """While the town waits for midnight by the tree nobody talks about the work or the weather."""
        e = next((e for e in self.sim.events_now().values() if e["kind"] == "newyear"), None)
        h = self.sim.holiday
        if e is None or h is None:
            if self.feast is not None:
                self.feast = None
                for t in self.talks:                        # talks outlive the night: the next line opens an ordinary topic
                    if t.topic[0] == "wish":
                        t.topic = ("done", "")
            return
        ev, _, left = h.current()
        w = WORDS[ev]
        self.feast = {"x": e["x"], "z": e["z"], "r": float(e.get("r") or 12) + 10, "words": w["before" if left > 0 else "after"], "hi": w["meet"] if left > 0 else w["after"][:2],
                      "hush": -20 < left < 20}               # the countdown and the first cheers belong to everybody
        if self.feast["hush"]:
            for t in [t for t in self.talks if t.m and self.at_feast(t.m[0])]:
                self._end(t, False)

    def at_feast(self, n: Any) -> bool:
        f = self.feast
        return f is not None and n.outdoors and math.hypot(n.x - f["x"], n.z - f["z"]) < f["r"]

    def wish(self) -> str:
        """A line for the feast that nobody has said lately."""
        s = self.rng.choice([x for x in self.feast["words"] if x not in self._wished] or list(self.feast["words"]))
        self._wished = [*self._wished[-5:], s]
        return s

    def aloud(self, n: Any) -> bool:
        """In the crowd by the tree most people just wave: one greeting in words every five seconds."""
        if not self.at_feast(n):
            return True
        if self._hail > 0 or self.feast["hush"]:
            return False
        self._hail = 5.0
        return True

    def hello(self, n: Any) -> str:
        return self.rng.choice(self.feast["hi"]) if self.at_feast(n) else n.line("greet")

    def available(self, n: Any) -> bool:
        return (n.convo is None and n.dialog_pid is None and n.no_talk <= 0 and not n.asleep and n.act_name not in ("sleep", "dress", "shelter", "follow")
                and n.anim not in ("sleep", "wake", "knock") and not (n.seated and n.anim in ("swing", "slide")))

    def _meetings(self) -> None:
        t, sim = self.sim.clock.abs_hours, self.sim
        for a in sim.npcs.values():
            if not self.available(a):
                continue
            for b in sim.npcs_near(a.x, a.z, 3.6):
                if b.eid <= a.eid or abs(a.y - b.y) > 1.0 or not self.available(b) or a.building != b.building:
                    continue
                k = (a.eid, b.eid)
                if self.cool.get(k, 0.0) > t:
                    continue
                self._meet(a, b, k, t)
                if a.convo:
                    break
            if a.convo is None:
                self._greet_player(a, t)
        if len(self.cool) > 1500:
            self.cool = {k: v for k, v in self.cool.items() if v > t}
        self._join()

    def _meet(self, a: Any, b: Any, k: tuple[str, str], t: float) -> None:
        rng, v = self.rng, self.rel.value(a.eid, b.eid)
        clear = self.sim.physics.line_clear(a.x, a.y + 1.2, a.z, b.x, b.y + 1.2, b.z)
        if not clear:
            self.cool[k] = t + 0.05
            return
        feast = self.at_feast(a)
        if feast and self.feast["hush"]:
            self.cool[k] = t + 0.1
            return
        family = a.house == b.house
        first = self.greeted.get(k, -99) < t - 5
        ga, gb = a.eff.get("greet", 1.0) * (0.35 + a.friendliness), b.eff.get("greet", 1.0) * (0.35 + b.friendliness)
        if first and not (family and a.building == a.house):
            self.greeted[k] = t
            if v <= -45:
                for x in (a, b):
                    x.do_overlay("idle", "angry", 2.0)
            else:
                said = False
                for x, y, g in ((a, b, ga), (b, a, gb)):
                    if rng.random() < g * (0.25 if feast else 0.75 if v < 8 else 1.1) and (v > -20 or rng.random() < 0.2):
                        self._greet(x, y, said)
                        said = True
        # shall we talk?
        busy = 0.32 if a.kind_out.startswith("work") or b.kind_out.startswith("work") else 1.0
        for x in (a, b):
            if x.act_name in ("work", "school") and x.kind_out == "go" or x.hurry() > 2.7 and x.moving:
                busy *= 0.12
        need = (200 - a.needs["social"] - b.needs["social"]) / 200
        p = 0.5 * math.sqrt(a.eff.get("talk", 1.0) * b.eff.get("talk", 1.0)) * (0.35 + 1.1 * need) * busy
        p *= 1.0 + max(-0.8, min(1.0, v / 60))
        if v <= -20:
            p = 0.1 * math.sqrt(a.eff.get("argue", 1.0) * b.eff.get("argue", 1.0)) * busy
        if family:
            p *= 0.6
        p *= 1.0 + 0.5 * a.eff.get("romance", 1.0) * (self.rel.kind.get((a.id, b.id)) in ("влюблён", "нравится", "симпатия"))
        if feast and sum(self.at_feast(x.m[0]) for x in self.talks if x.m) >= FEAST_TALKS:
            p = 0.0                                   # the rest look at the tree and dance
        if rng.random() < min(0.9, p):
            self.cool[k] = t + rng.uniform(1.2, 2.6)
            self.try_talk(a, b)
        else:
            self.cool[k] = t + rng.uniform(0.25, 0.7)

    def _greet(self, a: Any, b: Any, reply: bool) -> None:
        self.count["greets"] += 1
        self._stat(a, "greets")
        if self.sim.near_players(a, 32) and self.aloud(a):
            a.say(b.name + "! " + self.hello(a) if a.rng.random() < 0.3 and not reply else self.hello(a), 2.8, "happy" if self.rel.value(a.eid, b.eid) > 15 else None)
        a.do_overlay("wave", "happy" if a.friendliness > 0.5 else "neutral", 1.6)
        a.look_at, a.look_t = b.eid, 2.5

    def _greet_player(self, a: Any, t: float) -> None:
        for p in self.sim.players_near(a.x, a.z, 3.4):
            pid = "p:%s" % p.pid
            k = (a.eid, pid)
            if self.greeted.get(k, -99) > t - 3 or abs(p.y - a.y) > 1.2 or a.act_name == "sleep":
                continue
            self.greeted[k] = t
            r = self.rel.get(a.eid, pid)
            a.look_at, a.look_t = pid, 3.0
            if r["stage"] in ("enemy", "conflict"):
                a.do_overlay("idle", "angry", 2.5)
                if self.rng.random() < 0.5:
                    a.say(pick(self.rng, ["Опять вы…", "Проходите мимо.", "Нам не о чем говорить."]), 2.5, "angry")
            elif self.rng.random() < a.eff.get("greet", 1.0) * (0.3 + 0.6 * a.friendliness) + (0.3 if r["value"] > 20 else 0):
                a.do_overlay("wave", "happy", 1.8)
                name = getattr(p, "name", None)
                if self.aloud(a):
                    a.say((f"{name}! " if r["value"] > 15 and name else "") + self.hello(a), 3.0, "happy")

    def _join(self) -> None:
        """A third or a fourth person joins an open conversation."""
        for t in self.talks:
            if t.phase != "talk" or len(t.m) >= 4 or t.fight or t.left < 2 or self.at_feast(t.m[0]):
                continue
            c = t.m[0]
            for n in self.sim.npcs_near(c.x, c.z, 3.4):
                if n in t.m or not self.available(n) or n.building != c.building or abs(n.y - c.y) > 1:
                    continue
                ks = [Relations.key(n.eid, m.eid) for m in t.m]
                now = self.sim.clock.abs_hours
                if any(self.cool.get(k, 0) > now + 0.7 for k in ks) or min(self.rel.value(n.eid, m.eid) for m in t.m) < -5:
                    continue
                if self.rng.random() < 0.16 * n.eff.get("talk", 1.0) * (0.3 if n.kind_out.startswith("work") else 1):
                    self._enter(t, n)
                    t.left += 2
                    n.say(pick(self.rng, ["О чём беседуете?", "Можно к вам?", "Привет, компания!"]), 2.4, "happy")
                    for k in ks:
                        self.cool[k] = now + 1.5
                    break

    # -- conversation -----------------------------------------------------------------
    def try_talk(self, a: Any, b: Any, force: bool = False) -> Optional[Talk]:
        if not (self.available(a) and self.available(b)) and not (force and a.convo is None and b.convo is None and not a.asleep and not b.asleep
                                                                  and a.dialog_pid is None and b.dialog_pid is None):
            return None
        d = math.hypot(a.x - b.x, a.z - b.z)
        if d > 5.5 or abs(a.y - b.y) > 1.2:
            return None
        ph = self.sim.physics
        if hasattr(ph, "doors_near") and any(ph.doors_near(n.x, n.y, n.z, 1.25) for n in (a, b) if not n.seated):
            return None
        if a.outdoors and self.sim.on_road((a.x + b.x) / 2, (a.z + b.z) / 2):
            return None
        turns = 2 + int(self.rng.uniform(1.0, 3.4) * (a.eff.get("length", 1.0) + b.eff.get("length", 1.0)) / 2)
        work = a.kind_out.startswith("work") or b.kind_out.startswith("work")
        t = Talk([a, b], min(3, turns) if work else min(10, turns), work)
        for n in (a, b):
            self._enter(t, n)
        self.talks.append(t)
        self.count["talks"] += 1
        self.rel._rec(a.eid, b.eid)["talks"] += 1
        for n in (a, b):
            self._stat(n, "talks")
            n.today["talks"] = n.today.get("talks", 0) + 1
        return t

    def _enter(self, t: Talk, n: Any) -> None:
        if n not in t.m:
            t.m.append(n)
        t.saved[n.eid] = (n.path, n.pi, n.pace, n.anim, n.prop, n.x, n.z)
        n.path, n.pi, n.speed = [], 0, 0.0
        n.convo = t
        n.look_at = None

    def _leave(self, t: Talk, n: Any) -> None:
        path, i, pace, anim, prop, x0, z0 = t.saved.pop(n.eid, ([], 0, 1.9, "idle", None, n.x, n.z))
        n.convo = None
        n.talk = False
        n.look_at = None
        n.no_talk = 6.0
        n.prop = prop
        n.anim = anim if n.seated or anim not in ("walk", "run") else "idle"
        n.stop()
        if i < len(path):
            p = path[i]
            if math.hypot(n.x - x0, n.z - z0) > 0.1 and not n.straight(p[0], p[1], p[2]):        # stepped off the way
                return n.ask_path(path[-1], pace)
            n.set_path(path[i:], pace)

    def _center(self, t: Talk) -> tuple[float, float]:
        return sum(n.x for n in t.m) / len(t.m), sum(n.z for n in t.m) / len(t.m)

    def _tick_talk(self, t: Talk, dt: float) -> None:
        t.age += dt
        # someone was taken away (sleep, order, player dialog, visitor left)
        for n in list(t.m):
            if n.convo is not t or n.dialog_pid is not None:
                t.m.remove(n)
                if n.convo is t:
                    self._leave(t, n)
        if len(t.m) < 2 or t.age > 150:
            return self._end(t, False)
        cx, cz = self._center(t)
        if t.phase == "gather":
            t.t += dt
            ready = True
            for n in t.m:
                n.anim = ("sit_talk" if n.seated else "idle")
                if n.seated:
                    continue
                d = math.hypot(cx - n.x, cz - n.z)
                n.face_to(cx, cz)
                if d > 0.75 and t.t < 4.0:
                    ready = False
                    if not n.moving:
                        k = (d - 0.62) / d
                        x, z = n.x + (cx - n.x) * k, n.z + (cz - n.z) * k
                        if n.straight(x, n.y, z):
                            n.set_path([(x, n.y, z, None)], 1.2)
                    n.advance(dt)
                elif d < 0.42 and t.t < 2.5:                 # too close: a small step back
                    k = 0.55 / max(d, 0.05)
                    x, z = cx + (n.x - cx) * k, cz + (n.z - cz) * k
                    if not n.moving and n.straight(x, n.y, z):
                        n.set_path([(x, n.y, z, None)], 0.8)
                    n.advance(dt)
                    ready = False
                else:
                    n.stop()
            if ready or t.t >= 4.0:
                t.phase, t.t = "talk", 0.0
                for n in t.m:
                    n.stop()
            return
        for n in t.m:
            if not n.seated:
                n.face_to(cx, cz)
        t.t -= dt
        if t.t > 0:
            return
        if t.left <= 0:
            return self._end(t, True)
        self._turn(t)

    def _turn(self, t: Talk) -> None:
        """One replica: who speaks, what about, how the others react."""
        rng, sim = self.rng, self.sim
        if t.speaker is None or len(t.m) == 2:
            sp = next((n for n in t.m if n is not t.speaker), t.m[0]) if t.speaker else max(t.m[:2], key=lambda n: n.eff.get("talk", 1.0) * rng.uniform(0.6, 1.4))
        else:
            sp = rng.choices([n for n in t.m if n is not t.speaker], [n.eff.get("talk", 1.0) for n in t.m if n is not t.speaker])[0]
        prev, t.speaker = t.speaker, sp
        hear = prev if prev in t.m and prev is not sp else next(n for n in t.m if n is not sp)
        t.left -= 1
        emo, anim, text, mood = "neutral", "talk", "", 0.0
        kind, val = t.topic
        v = self.rel.value(sp.eid, hear.eid)

        if t.fight:
            calm = next((n for n in t.m if n not in t.pair and "заботливый" in n.traits), None)
            if calm and rng.random() < 0.6:
                sp, t.speaker = calm, calm
                text, t.fight = pick(rng, CALM), False
                t.left = max(t.left, 1)
            else:
                text, emo, anim, mood = sp.line("argue"), "angry", "argue", -3.2 * sp.eff.get("argue", 1.0) ** 0.4
                if t.left <= 1 and rng.random() < 0.22 * sp.eff.get("forgive", 1.0) * hear.eff.get("forgive", 1.0):
                    text, emo, anim, mood = pick(rng, SORRY), "sad", "talk", 5.0
                    t.fight = False
        elif prev is None or t.topic[0] in ("done", ""):
            kind, val, text = self._new_topic(sp, hear, t)
            t.topic = (kind, val)
            emo = "happy" if v > 15 else "neutral"
            anim = "gesture" if sp.eff.get("talk", 1.0) > 1.2 else "talk"
            mood = 0.35
        else:                                                   # reaction to the topic
            p_fight = 0.028 * sp.eff.get("argue", 1.0) * hear.eff.get("argue", 1.0) ** 0.7 * (1.6 if kind in ("news", "bad") else 1.0) * (1.0 - v / 110)
            if v < -20:
                p_fight += 0.3
            if sp.house == hear.house:
                p_fight *= 0.4
            if t.topic[0] == "wish":
                text, emo, anim, mood = self.wish(), "happy", rng.choice(("laugh", "gesture", "talk")), 1.4
            elif rng.random() < min(0.7, p_fight) and not (sp.child != hear.child):
                t.fight, t.pair, t.left = True, (sp, hear), max(2, min(4, t.left + 1))
                text, emo, anim, mood = sp.line("argue"), "angry", "argue", -3.0
                self.count["argues"] += 1
                self.rel._rec(sp.eid, hear.eid)["argues"] += 1
                self._stat(sp, "argues"), self._stat(hear, "argues")
            else:
                t.topic = ("done", "")
                if kind == "joke":
                    if "ворчливый" in sp.traits and rng.random() < 0.6:
                        text, mood = pick(rng, ["Не смешно.", "Старая шутка."]), 0.0
                    else:
                        text, emo, anim, mood = pick(rng, LAUGH), "laugh", "laugh", 1.3
                        self.count["laughs"] += 1
                elif kind == "good" or kind == "bad":
                    ag = self.rel.value(sp.eid, t.third.eid) if t.third else 0
                    same = (ag > 5) == (kind == "good")
                    text, mood = pick(rng, AGREE if same else DRY, sp), 0.8 if same else -0.6
                    if t.third:                                   # gossip really spreads
                        self.rel.change(sp.eid, t.third.eid, (0.8 if kind == "good" else -0.8) * (1 if same else 0.4), "сплетни")
                elif val in sp.interests:
                    text, emo, mood = pick(rng, KEEN), "happy", 1.6
                    anim = "gesture"
                elif "замкнутый" in sp.traits:
                    text, mood = pick(rng, SHY), 0.5
                elif "ворчливый" in sp.traits and rng.random() < 0.6:
                    text, mood = pick(rng, GRUMPY), -0.4
                else:
                    text, mood = pick(rng, AGREE if rng.random() < 0.4 + 0.5 * sp.friendliness else DRY, sp), 0.6 if v > -5 else 0.1
        if t.fight and t.left <= 0:
            t.left = 0
        dur = min(4.6, 1.5 + len(text) * 0.055)
        t.t = dur + rng.uniform(0.2, 0.7)
        if sim.near_players(sp, 32):
            sp.say(text, dur, emo if emo != "neutral" else None)
        warm = math.sqrt(sp.eff.get("warmth", 1.0) * hear.eff.get("warmth", 1.0))
        gain = mood * (warm if mood > 0 else 1.0) * (1 + 0.25 * max(0.0, self.fit(sp, hear)) if mood > 0 else 1.0)
        if gain:
            self.rel.change(sp.eid, hear.eid, gain * (1.0 - max(0, v) / 130 if gain > 0 else 1.0), "разговор" if gain > 0 else "спор")
        for n in t.m:
            n.talk = n is sp
            n.look_at = hear.eid if n is sp else sp.eid
            if n is sp:
                n.anim = "sit_talk" if n.seated else anim
                n.emo = emo
            else:
                n.anim = "sit" if n.seated else rng.choice(("idle", "idle", "gesture") if not t.fight else ("argue", "idle"))
                n.emo = "angry" if t.fight and n in t.pair else "laugh" if kind == "joke" and emo == "laugh" else "surprised" if t.fight else "happy" if mood > 0.7 else "neutral"

    def _new_topic(self, a: Any, b: Any, t: Talk) -> tuple[str, str, str]:
        rng, sim = self.rng, self.sim
        if self.at_feast(a):
            return "wish", "", self.wish()
        w: list[tuple[float, str]] = [(3.0, "small"), (1.1, "weather"), (0.9 + (1.2 if t.work else 0), "work"), (0.7 + 0.5 * a.friendliness, "joke")]
        if a.eff.get("novelty", 1.0) > 1 or "новости" in a.interests or "болтливый" in a.traits:
            w.append((1.6, "gossip"))
        else:
            w.append((0.5, "gossip"))
        if sim.events_now():
            w.append((1.4, "news"))
        kind = rng.choices([k for _, k in w], [p for p, _ in w])[0]
        if kind == "small":
            s = list(a.voice["small"])
            s.sort(key=lambda x: (x["topic"] in b.interests) * 1.2 + rng.random(), reverse=True)
            return "small", s[0]["topic"], s[0]["text"]
        if kind == "weather":
            bad = sim.weather.precipitation or sim.weather.kind == "fog" or sim.weather.temp < 0
            return "weather", "погода", a.line("bad" if bad else "sun")
        if kind == "work":
            return "work", "работа", a.line("work")
        if kind == "joke":
            return "joke", "", a.line("joke")
        if kind == "news":
            ev = rng.choice(list(sim.events_now().values()))
            return "news", "новости", f"Слышали? {ev['title']}!"
        third = [n for n in sim.npcs.values() if n not in t.m and n.house not in (a.house, b.house) and abs(self.rel.value(a.eid, n.eid)) > 12]
        if not third:
            return "weather", "погода", a.line("sun")
        t.third = max(rng.sample(third, min(4, len(third))), key=lambda n: abs(self.rel.value(a.eid, n.eid)))
        good = self.rel.value(a.eid, t.third.eid) > 0
        return ("good" if good else "bad"), "новости", about(rng, GOOD_ABOUT if good else BAD_ABOUT, t.third)

    def _end(self, t: Talk, natural: bool) -> None:
        if t in self.talks:
            self.talks.remove(t)
        m = list(t.m)
        for n in m:
            self._leave(t, n)
            n.emo = "neutral"
        if len(m) < 2:
            return
        a, b = t.pair if t.pair[0] in m and t.pair[1] in m else (m[0], m[1])
        now = self.sim.clock.abs_hours
        if t.fight:
            for x, y in ((a, b), (b, a)):
                self.rel.remember(x.id, y.eid, "argue", f"Поссорились: {y.name}")
                x.do_overlay("argue" if not x.seated else "sit", "angry", 1.8)
            self.cool[Relations.key(a.eid, b.eid)] = now + self.rng.uniform(3, 6)
            return
        if not natural:
            return
        self.rel.remember(a.id, b.eid, "talk", f"Поговорили по душам: {b.name}")
        self.rel.remember(b.id, a.eid, "talk", f"Поговорили по душам: {a.name}")
        self.sim.bus.emit("npc_talked", a=a.id, b=b.id)
        if not t.work and self._outcome(a, b):
            return
        for i, n in enumerate(m):
            if self.sim.near_players(n, 32) and (i < 2) and self.rng.random() < 0.75 and not self.at_feast(n):
                n.say(n.line("bye"), 2.4, "happy")
            if not n.seated and self.rng.random() < 0.6:
                n.do_overlay("wave", "happy", 1.4)

    def _outcome(self, a: Any, b: Any) -> bool:
        """A talk may lead somewhere: a walk together, an invitation, a treat."""
        rng, v = self.rng, self.rel.value(a.eid, b.eid)
        if a.house == b.house or a.child != b.child or v < 22 or self.at_feast(a):
            return False
        for x, y in ((a, b), (b, a)):
            u, e = rng.random(), x.eff
            if u < 0.10 * e.get("gift", 1.0) and self.treat(x, y):
                return True
            free = lambda n: n.act_name in ("walk", "bench", "park", "plaza", "beach", "music", "jog", "park_dog", "dog", "chess") and self.sim.planner.next_fixed(n) - self.sim.clock.abs_hours > 0.6
            if u < 0.10 + 0.16 * e.get("walk", 1.0) and x.outdoors and y.outdoors and free(x) and free(y):
                x.say(pick(rng, WALK_ASK), 2.4, "happy")
                if rng.random() < 0.35 + v / 120:
                    y.say(pick(rng, WALK_YES), 3.2, "happy")
                    self.sim.command(y, "walk_with", "Гуляет вместе", 0.9, who=x.id)
                    self.count["walks"] += 1
                    self.rel.change(x.eid, y.eid, 2.5, "прогулка")
                    self.rel.remember(x.id, y.eid, "walk", f"Гуляли вместе: {y.name}")
                    self.rel.remember(y.id, x.eid, "walk", f"Гуляли вместе: {x.name}")
                else:
                    y.say(pick(rng, NO), 2.8)
                return True
            if u < 0.18 + 0.2 * e.get("invite", 1.0) and self.invite(x, y):
                return True
        return False

    def treat(self, a: Any, b: Any) -> bool:
        """Food changes hands for real: from one pantry to the other."""
        eco = self.sim.economy
        pantry = getattr(eco, "pantry", None)
        if pantry is None or pantry.get(a.house, 0) < 3:
            return False
        pantry[a.house] -= 1
        pantry[b.house] = pantry.get(b.house, 0) + 1
        a.say(pick(self.rng, TREAT), 2.6, "happy")
        b.say(pick(self.rng, THANKS), 3.2, "love")
        self.count["gifts"] += 1
        self._stat(a, "gifts")
        self.rel.change(a.eid, b.eid, 4.0, "гостинец")
        self.rel.remember(b.id, a.eid, "gift", f"Гостинец: {a.name}")
        return True

    # -- visits --------------------------------------------------------------------------
    def _free_at(self, n: Any, t: float, hours: float) -> bool:
        h = t % 24
        if not 9.5 <= h <= 20.0 or (n.minor and h > 18.5):
            return False
        d = int((t - n.sched["wake"] + 3) // 24)
        if n.sched.get("work") and d % 7 in n.sched["workDays"]:
            a, b = n.sched["work"]
            if h < b + 0.4 and h + hours > a - 0.6:
                return False
        return all(abs(i["at"] - t) > 2.2 for i in n.invites)

    def invite(self, host: Any, guest: Any) -> bool:
        now = self.sim.clock.abs_hours
        for d in (1.2, 2.0, 3.0, 22.0, 24.0, 26.0):
            t = round((now + d + self.rng.random() * 0.4) * 2) / 2
            if self._free_at(host, t, 1.5) and self._free_at(guest, t, 1.5):
                break
        else:
            return False
        when = "сегодня в %d" % (t % 24) if int(t // 24) == int(now // 24) else "завтра в %d" % (t % 24)
        host.say(pick(self.rng, VISIT_ASK).format(when=when), 3.0, "happy")
        if self.rng.random() > 0.4 + self.rel.value(host.eid, guest.eid) / 100:
            guest.say(pick(self.rng, NO), 3.4)
            return True
        guest.say(pick(self.rng, VISIT_YES), 3.6, "happy")
        self._arrange(host, guest, t, 1.4)
        return True

    def _arrange(self, host: Any, guest: Any, t: float, hours: float) -> None:
        self.count["invites"] += 1
        self._stat(host, "invites")
        if not any(i["act"] == "host" and abs(i["at"] - t) < 1.5 for i in host.invites):
            host.invites.append({"at": t, "hours": hours + 0.2, "act": "host", "place": host.house, "who": guest.id, "label": "Ждёт гостей"})
        guest.invites.append({"at": t, "hours": hours, "act": "visit", "place": host.house, "who": host.id, "label": "Идёт в гости: " + host.name})

    def invite_guests(self, host: Any, block: dict) -> bool:
        """The host of an open-house day phones friends."""
        t = max(block["a"], self.sim.clock.abs_hours + 0.7)
        c = [n for n in self.sim.npcs.values() if n.house != host.house and n.child == host.child and self.rel.value(host.eid, n.eid) > 12 and self._free_at(n, t, 1.3)]
        c.sort(key=lambda n: -self.rel.value(host.eid, n.eid) - self.rng.random() * 25)
        for g in c[:self.rng.randint(1, 3)]:
            self._arrange(host, g, t + self.rng.random() * 0.2, 1.5)
        return bool(c)

    def visit_target(self, n: Any) -> Optional[str]:
        """Whom would `n` like to see: by relation, not somebody seen today already."""
        seen = n.today["places"]
        c = []
        for o in self.sim.npcs.values():
            if o.house == n.house or not self.sim.usable(o.house) or o.child != n.child and abs(o.age - n.age) > 6 and n.child or o.house in seen or o.id in seen or getattr(o, "visitor", False):
                continue
            v = self.rel.value(n.eid, o.eid)
            if v > 18 and not n.failed("visit:" + o.id):
                c.append((v ** 1.3, o.id))
        if not c:
            return None
        return n.rng.choices([i for _, i in c], [w for w, _ in c])[0]

    def answer_door(self, guest: Any, building: str) -> Any:
        """Somebody of the household opens. None = nobody home, asleep or does not want to."""
        home = [n for n in self.sim.npcs.values() if n.house == building and n.building == building and not n.asleep and n.dialog_pid is None]
        home.sort(key=lambda n: -self.rel.value(guest.eid, n.eid) - (20 if not n.minor else 0))
        for n in home:
            if self.rel.value(guest.eid, n.eid) <= -40:
                n.say(pick(self.rng, ["Не открою!", "Идите своей дорогой."]), 3, "angry")
                continue
            e = self.sim.places.entry[building]
            self.sim.doors.open(e["id"], n.eid)
            n.say(pick(self.rng, ["Проходите, открыто!", "О, заходите скорее!", "Иду-иду! Входите!"]), 3.0, "happy")
            if n.act_name not in ("host", "sleep", "work"):
                self.sim.command(n, "host", "Принимает гостей", 1.3, hard=True)
            return n
        return None

    def guests_in(self, house: str, host: Any) -> list[Any]:
        out: list[Any] = [n for n in self.sim.npcs.values() if n.building == house and n.house != house and not n.asleep]
        return out + [p for p in self.sim.players.values() if getattr(p, "online", True) and self.sim.building_of(p) == house]

    def _on_knocked(self, ev: dict) -> None:
        host = str(ev.get("host") or "")
        if ev.get("result") != "open" or not host.startswith("n:") or not str(ev.get("who", "")).startswith("p:"):
            return
        n = self.sim.npcs.get(host[2:])
        if n and not n.asleep:
            r = self.rel.get(n.eid, ev["who"])
            n.say(pick(self.rng, ["Проходите, гостям рады!", "Заходите, я как раз чай ставлю!"] if r["value"] > 10 else ["Здравствуйте… ну, проходите.", "Входите. Ноги вытирайте!"]), 3.5, "happy")
            if n.act_name != "host":
                self.sim.command(n, "host", "Принимает гостей", 1.0, hard=True)

    # -- memory of deeds --------------------------------------------------------------------
    def _on_quest_done(self, ev: dict) -> None:
        g = str(ev.get("giver") or "").removeprefix("n:")
        if g in self.sim.npcs and ev.get("who"):
            self.rel.remember(g, ev["who"], "help", "Помощь: " + str(ev.get("title") or "поручение"))

    def _on_gave(self, ev: dict) -> None:
        n = str(ev.get("npc") or "").removeprefix("n:")
        if n in self.sim.npcs and ev.get("who"):
            self.rel.remember(n, ev["who"], "gift", "Подарок: " + str(ev.get("item")))

    # -- dialog with a player ---------------------------------------------------------------
    def tick_dialog(self, n: Any, dt: float) -> None:
        p = self.sim.body_of(n.dialog_pid)
        n.dialog_t -= dt
        if p is None or n.dialog_t <= 0 or math.hypot(p.x - n.x, p.z - n.z) > 4.0 or not getattr(p, "online", True):
            self.end_dialog(n)
            return
        if not n.seated:
            n.face_to(p.x, p.z)
        n.look_at = n.dialog_pid
        if n.overlay is None:
            n.talk = n.dialog_t > 34.0
            n.anim = ("sit_talk" if n.seated else "talk") if n.talk else ("sit" if n.seated else "idle")

    def end_dialog(self, n: Any) -> None:
        n.dialog_pid = None
        n.talk = False
        n.look_at = None
        n.no_talk = 5.0
        d = self.dialogs.pop(("p", n.id), None)
        path, i, pace, anim, prop = (d or {}).get("saved", ([], 0, 1.9, "idle", None))
        n.anim, n.prop = anim if anim not in ("talk", "gesture") else "idle", prop
        if i < len(path):
            n.ask_path(path[-1], pace)

    def player_talk(self, pid: Any, npc_id: str, option: Optional[str]) -> Optional[dict]:
        sim = self.sim
        n = sim.npcs.get(str(npc_id).removeprefix("n:"))
        who = nid(pid)
        p = sim.body_of(who)
        if n is None or p is None or n.asleep:
            return None
        if n.convo is not None:
            t = n.convo
            if n in t.m:
                t.m.remove(n)
            self._leave(t, n)
        if n.dialog_pid != who:
            if n.dialog_pid is None:
                self.dialogs[("p", n.id)] = {"saved": (n.path, n.pi, n.pace, n.anim, n.prop)}
                n.path, n.pi, n.speed = [], 0, 0.0
            n.dialog_pid = who
        n.dialog_t = 38.0
        n.overlay = None
        st = self.dialogs.setdefault((who, n.id), {"asked": {}, "t": sim.clock.abs_hours, "gain": 0.0})
        if sim.clock.abs_hours - st["t"] > 6:
            st.update(asked={}, t=sim.clock.abs_hours, gain=0.0)
        rec = self.rel.get(who, n.eid)
        if option in (None, "", "hello"):
            text = self._hello(n, who, p, rec)
            self.rel.meet(who, n.eid)
            if not rec["met"]:
                self.rel.change(who, n.eid, 1.0 + 2 * n.friendliness, "знакомство")
            sim.bus.emit("talked", who=who, npc=n.id, option="hello", topic=None)
            return self._reply(n, who, text, self._options(n, who, rec))
        r = None
        q, camp = sim.quests, sim.campaign
        if option.startswith("camp:"):
            r = camp.choose(who, n.id, option) if camp else None
            r = r and {"text": r["text"]}
        elif option.startswith("q:"):
            r = q.on_option(who, n.id, option) if q else None
        if r is None:
            r = self._option(n, who, p, rec, st, option)
        sim.bus.emit("talked", who=who, npc=n.id, option=option, topic=option.split(":")[1] if option.startswith("topic:") else None)
        if r is None or r.get("close"):
            if r and r.get("text"):
                n.say(r["text"], 3.0, r.get("emo"))
            self.end_dialog(n)
            return None if not (r and r.get("text")) else {**self._reply(n, who, r["text"], []), "close": True}
        if r.get("emo") or r.get("anim"):
            n.do_overlay(r.get("anim") or ("sit_talk" if n.seated else "talk"), r.get("emo") or "neutral", 2.6)
        opts = r.get("options") or self._options(n, who, self.rel.get(who, n.eid))
        out = self._reply(n, who, r["text"], opts)
        if r.get("shop"):
            out["shop"] = r["shop"]
        return out

    def _reply(self, n: Any, who: str, text: str, options: list[dict]) -> dict:
        r = self.rel.get(who, n.eid)
        self.sim.bus.push(("near", n.x, n.z, 14.0), {"type": "bubble", "id": n.eid, "text": text[:90], "sec": 3.5, "emo": None})
        return {"npc": n.id, "name": n.name, "job": n.job, "mood": self.mood(n), "relation": r["value"], "stage": r["stage"],
                "stageName": (STAGE_RU_F if n.g == "f" else STAGE_RU)[r["stage"]], "text": text, "options": options}

    @staticmethod
    def mood(n: Any) -> str:
        """Emo id: the client has the words for it."""
        m = n.needs.mood()
        return "worried" if n.ill else "sleepy" if n.needs["sleep"] < 20 else "happy" if m > 0.68 else "neutral" if m > 0.45 else "sad"

    def _hello(self, n: Any, who: str, p: Any, rec: dict) -> str:
        rng, name = self.rng, getattr(p, "name", None) or "сосед"
        camp = self.sim.campaign
        if camp is not None:
            try:
                d = camp.dialog(who, n.id)
            except Exception:
                d = None
            if d and d.get("text"):
                return d["text"]
        if rec["stage"] in ("enemy", "conflict"):
            m = self.rel.recall(n.id, who, ("harm",), 400)
            return pick(rng, ["Я не забыла, что вы наговорили.|Я не забыл, что вы наговорили.", "Вам чего? После того, что было…"] if m else ["Чего надо?", "Я занята.|Я занят."], n)
        if not rec["met"]:
            return f"{n.line('greet')} Мы ещё не знакомы. Я {n.name}, {n.job}."
        m = self.rel.recall(n.id, who, ("help", "gift", "visit"), 72)
        if m and rng.random() < 0.6:
            if m["kind"] == "help":
                return f"{name}! Спасибо вам ещё раз за помощь, я помню."
            if m["kind"] == "gift":
                return f"{name}, рада вас видеть! Ваш подарок так меня порадовал." if n.g == "f" else f"{name}, рад вас видеть! Ваш подарок так меня порадовал."
            return f"{name}! Хорошо мы тогда в гостях посидели."
        if n.ill:
            return "Апчхи! Держитесь подальше, я болею…"
        if n.kind_out.startswith("work") and rng.random() < 0.4:
            return n.line("work") + " Но минутка есть."
        return (f"{name}! " if rec["value"] > 20 else "") + n.line("greet")

    def _options(self, n: Any, who: str, rec: dict) -> list[dict]:
        o: list[dict] = []
        sim = self.sim
        if sim.quests is not None:
            o += sim.quests.dialog_options(who, n.id)
        if sim.campaign is not None:
            try:
                d = sim.campaign.dialog(who, n.id)
                o += (d or {}).get("options", [])
            except Exception:
                pass
        if rec["stage"] in ("enemy", "conflict"):
            return o + [{"id": "sorry", "label": "Извиниться", "icon": "🕊️"}, {"id": "gift", "label": "Подарить что-нибудь", "icon": "🎁"}, {"id": "rude", "label": "Съязвить", "icon": "😠"}, {"id": "bye", "label": "Уйти", "icon": "👋"}]
        for s in n.voice["small"][:3]:
            o.append({"id": "topic:" + s["topic"], "label": "Поговорить: " + s["topic"], "icon": "💬"})
        o.append({"id": "topic:дела", "label": "Как дела?", "icon": "🙂"})
        if n.building and n.building.startswith("pub_") and n.kind_out == "work" and sim.economy is not None and n.building in getattr(sim.economy, "shops", {}):
            o.append({"id": "shop", "label": "Посмотреть товары", "icon": "🛒"})
        o += [{"id": "about", "label": "Спросить о ком-то", "icon": "👥"}, {"id": "joke", "label": "Пошутить", "icon": "😄"}, {"id": "compliment", "label": "Сделать комплимент", "icon": "🌷"},
              {"id": "gift", "label": "Подарить", "icon": "🎁"}]
        if rec["value"] >= 15:
            o.append({"id": "walk", "label": "Прогуляемся?", "icon": "🚶"})
        if rec["value"] >= 25:
            o.append({"id": "invite", "label": "Позвать в гости", "icon": "🏠"})
            o.append({"id": "come", "label": "Напроситься в гости", "icon": "🔔"})
        o.append({"id": "rude", "label": "Нагрубить", "icon": "😠"})
        o.append({"id": "bye", "label": "Попрощаться", "icon": "👋"})
        return o

    def _gain(self, st: dict, who: str, n: Any, d: float, why: str) -> float:
        """Talking alone does not make best friends: the gain of one meeting is limited."""
        if d > 0:
            d = min(d * n.eff.get("warmth", 1.0), max(0.0, 9.0 - st["gain"]))
            st["gain"] += d
        if d:
            self.rel.change(who, n.eid, d, why)
        return d

    def _option(self, n: Any, who: str, p: Any, rec: dict, st: dict, option: str) -> Optional[dict]:
        rng, sim, v = self.rng, self.sim, rec["value"]
        asked = st["asked"].get(option, 0)
        st["asked"][option] = asked + 1
        key, _, arg = option.partition(":")
        bad = rec["stage"] in ("enemy", "conflict")
        if key == "bye":
            return {"text": "Угу." if bad else n.line("bye"), "emo": "neutral" if bad else "happy", "close": True}
        if bad and key not in ("sorry", "gift", "rude"):
            return {"text": pick(rng, ["Не хочу об этом говорить.", "Разговор окончен."]), "emo": "angry"}
        if key == "topic":
            if asked >= 2:
                return {"text": pick(rng, ["Мы же только что об этом говорили!", "Вы меня проверяете? Уже рассказывала.|Вы меня проверяете? Уже рассказывал."], n), "emo": "surprised"}
            if arg == "дела":
                return {"text": self._how(n), "emo": "happy" if n.needs.mood() > 0.7 else "sad" if n.needs.mood() < 0.45 else "neutral", "gain": self._gain(st, who, n, 1.0, "разговор")}
            s = next((x["text"] for x in n.voice["small"] if x["topic"] == arg), None)
            if s is None:
                return {"text": pick(rng, DRY)}
            self._gain(st, who, n, 1.8 if asked == 0 else 0.4, "разговор")
            tail = pick(rng, ["А вам это близко?", "Вот так-то.", "Могу часами об этом."]) if "болтливый" in n.traits or rng.random() < 0.3 else ""
            return {"text": (s if asked == 0 else pick(rng, ["Что ещё сказать… ", "Да всё то же: "]) + s) + (" " + tail if tail else ""), "emo": "happy", "anim": None if n.seated else "gesture"}
        if key == "about":
            if not arg:
                c = [(o, x) for o, x in self.rel.known(n.eid) if o.startswith("n:") and abs(x) > 12 and o[2:] in sim.npcs]
                c.sort(key=lambda x: -abs(x[1]) - rng.random() * 30)
                return {"text": "О ком рассказать?", "options": [{"id": "about:" + o[2:], "label": sim.npcs[o[2:]].name, "icon": "👤"} for o, _ in c[:6]] + [{"id": "topic:дела", "label": "Ладно, как у вас дела?", "icon": "↩️"}]}
            return {"text": self._about(n, arg), "emo": "neutral"}
        if key == "joke":
            grump = "ворчливый" in n.traits
            if asked >= 1 and rng.random() < 0.5 + 0.2 * asked:
                self._gain(st, who, n, -0.6, "неудачная шутка")
                return {"text": "Эту шутку я уже слышала.|Эту шутку я уже слышал.".split("|")[0 if n.g == "f" else 1], "emo": "neutral"}
            if rng.random() < 0.35 + 0.5 * n.friendliness + v / 250 - 0.35 * grump:
                self._gain(st, who, n, 2.4, "шутка")
                return {"text": pick(rng, LAUGH) + " А вот моя: " + n.line("joke") if rng.random() < 0.6 else pick(rng, LAUGH), "emo": "laugh", "anim": None if n.seated else "laugh"}
            self._gain(st, who, n, -0.8 if grump else -0.2, "неудачная шутка")
            return {"text": pick(rng, ["Не смешно.", "Это была шутка?", "Хм. Ну-ну."]), "emo": "neutral"}
        if key == "compliment":
            if asked >= 1:
                return {"text": pick(rng, ["Ой, хватит, перехвалите!", "Вы это всем говорите?"]), "emo": "surprised"}
            k = 3.0 * (1.3 if "романтичный" in n.traits else 1.0) * (0.5 if "ворчливый" in n.traits else 1.0)
            self._gain(st, who, n, k, "комплимент")
            return {"text": pick(rng, ["Подлизываетесь? Ладно, приятно.", "Хм. Спасибо."]) if "ворчливый" in n.traits else pick(rng, ["Ой, вы меня смущаете!", "Как приятно, спасибо!", "Вы сделали мой день!"]), "emo": "love" if "романтичный" in n.traits else "happy"}
        if key == "gift":
            return self._gift(n, who, p, arg)
        if key == "shop":
            return {"text": n.line("work"), "shop": n.building}
        if key == "walk":
            if n.act_hard or n.kind_out.startswith(("work", "school")) or sim.weather.kind == "storm":
                return {"text": pick(rng, NO), "emo": "sad"}
            self._gain(st, who, n, 2.0, "прогулка")
            self.end_dialog(n)
            sim.command(n, "walk_with", "Гуляет вместе с вами", 0.7, hard=True, who=who)
            self.rel.remember(n.id, who, "walk", "Гуляли вместе")
            return {"text": pick(rng, WALK_YES), "emo": "happy", "close": True}
        if key in ("invite", "come"):
            return self._visit(n, who, key, v)
        if key == "sorry":
            if asked >= 1:
                return {"text": "Одних слов мало. Посмотрим на дела.", "emo": "neutral"}
            d = 7.0 * n.eff.get("forgive", 1.0) * (0.6 if "ворчливый" in n.traits else 1.0)
            self.rel.change(who, n.eid, d, "извинения")
            return {"text": pick(rng, ["Ладно. Кто старое помянет…", "Хорошо, что сами сказали."]) if self.rel.value(who, n.eid) > -20 else "Мне нужно время. Но спасибо, что подошли.", "emo": "neutral"}
        if key == "rude":
            hurt = 9.0 * (1.3 if "вспыльчивый" in n.traits or "романтичный" in n.traits else 1.0)
            self.rel.change(who, n.eid, -hurt, "грубость")
            self.rel.remember(n.id, who, "harm", "Нагрубили на ровном месте")
            for o in sim.npcs_near(n.x, n.z, 7):                    # witnesses care too
                if o is not n and not o.asleep and self.rel.value(o.eid, n.eid) > 15:
                    self.rel.change(who, o.eid, -2.0, "грубость при всех")
                    self.rel.remember(o.id, who, "harm", f"Обидели человека: {n.name}")
                    o.do_overlay("idle", "surprised", 2.5)
            return {"text": n.line("argue"), "emo": "angry", "anim": None if n.seated else "argue"}
        return {"text": pick(rng, DRY)}

    def _how(self, n: Any) -> str:
        x, s = n.needs, self.rng
        if n.ill:
            return "Приболела я что-то. К врачу собираюсь." if n.g == "f" else "Приболел я что-то. К врачу собираюсь."
        low = min(x, key=lambda k: x[k])
        if x[low] < 35:
            f = n.g == "f"
            return {"hunger": "Есть хочется — сил нет!", "sleep": "Не выспалась совсем…" if f else "Не выспался совсем…", "energy": "Устала сегодня." if f else "Устал сегодня.",
                    "social": "Скучно одной. Хорошо, что вы подошли!" if f else "Скучно одному. Хорошо, что вы подошли!", "rest": "Присесть бы на минутку.", "fun": "Тоска какая-то, одни дела."}[low]
        m = [m for m in self.sim.relations.memories(n.id)[-6:] if m["with"].startswith("n:") and m["kind"] in ("argue", "visit", "walk", "gift")]
        if m and s.random() < 0.6:
            o = self.sim.npcs.get(m[-1]["with"][2:])
            if o:
                return {"argue": f"Расстроилась: мы с {ins(o)} поссорились." if n.g == "f" else f"Расстроился: мы с {ins(o)} поссорились.", "visit": f"Хорошо посидели в гостях с {ins(o)}!",
                        "walk": f"Гуляли сегодня с {ins(o)}, чудесно!", "gift": f"{o.name} {'угостила' if o.g == 'f' else 'угостил'} меня, представляете?"}[m[-1]["kind"]]
        return "Всё хорошо! " + n.line("bad" if self.sim.weather.precipitation else "sun")

    def _about(self, n: Any, oid: str) -> str:
        o = self.sim.npcs.get(oid)
        if o is None:
            return "Не знаю такого человека."
        v, kind = self.rel.value(n.eid, o.eid), self.rel.kind.get((n.id, o.id))
        f = o.g == "f"
        where = self.sim.places.label(o.place_id) if o.place_id else "где-то в городе"
        now = f"Сейчас {'она' if f else 'он'} {where}." if v > 10 or n.house == o.house else ""
        if kind in ("дочь", "сын", "мать", "отец", "жена", "муж"):
            s = {"дочь": "Моя дочь, моё солнышко.", "сын": "Мой сын. Горжусь!", "мать": "Это моя мама.", "отец": "Это мой папа.", "жена": "Моя жена. Сорок лет вместе!", "муж": "Мой муж, горе моё и счастье."}[kind]
        elif v >= 60:
            s = f"{o.name}? {'Лучшая подруга' if f and n.g == 'f' else 'Близкий человек'}, всегда {'выручит' if 'щедрый' in o.traits or 'заботливый' in o.traits else 'рядом'}."
        elif v >= 25:
            s = f"{o.name}? Мы дружим. Любит, когда говорят про {ACC.get(o.interests[0], o.interests[0])}."
        elif v <= -15:
            s = f"{o.name}? Не ладим мы. {(kind or '').capitalize()}." if kind else f"{o.name}? Не ладим мы."
        else:
            s = f"{o.name}, {o.job}. Здороваемся, не больше."
        return f"{s} {now}".strip()

    def _gift(self, n: Any, who: str, p: Any, arg: str) -> dict:
        eco = self.sim.economy
        items = dict(eco.items_of(who)) if eco is not None and hasattr(eco, "items_of") else dict(getattr(p, "items", None) or {})
        info = getattr(eco, "items", {}) or {}
        have = [i for i, k in items.items() if k > 0 and info.get(i, {}).get("kind") != "quest"]
        if not arg:
            if not have:
                return {"text": "Вы роетесь в карманах, но подарить нечего.", "emo": "neutral"}
            return {"text": "Мне? Подарок?", "options": [{"id": "gift:" + i, "label": info.get(i, {}).get("name", i), "icon": info.get(i, {}).get("icon", "🎁")} for i in have[:8]] + [{"id": "topic:дела", "label": "Передумать", "icon": "↩️"}]}
        if arg not in have:
            return {"text": "А где же он?", "emo": "surprised"}
        return self.gift(n, who, arg)

    def gift(self, n: Any, who: str, item: str) -> dict:
        eco = self.sim.economy
        info = eco.items.get(item, {})
        if not eco.take(who, item, 1, "подарок"):
            return {"text": "А где же он?", "emo": "surprised"}
        joy = float(info.get("joy") or {"food": 4, "drink": 3, "gift": 7, "clothes": 5}.get(info.get("kind"), 2))
        name = str(info.get("name", item)).lower()
        fav = any(w[:5] in name for f in n.data.get("favFoods", ()) for w in f.lower().split() if len(w) > 3)
        if fav:
            joy *= 1.8
        t = self.sim.clock.abs_hours
        again = sum(1 for m in self.rel.memories(n.id) if m["with"] == who and m["kind"] == "gift" and t - m["t"] < 24)
        joy *= 0.5 ** again
        eco.give(n.id, item, 1)
        self.rel.change(who, n.eid, joy, "подарок")
        self.sim.bus.emit("gave", who=who, npc=n.id, item=item, qty=1)
        if fav:
            return {"text": "Это же моё любимое! Как вы узнали?", "emo": "love"}
        if joy < 1.5:
            return {"text": "Ещё один? Вы меня балуете.", "emo": "surprised"}
        return {"text": pick(self.rng, ["Спасибо! Очень приятно.", "Ой, это мне? Спасибо!", "Какая прелесть, благодарю!"]), "emo": "happy"}

    def _visit(self, n: Any, who: str, key: str, v: float) -> dict:
        sim = self.sim
        h = sim.clock.hour
        busy = n.kind_out.startswith(("work", "school")) or not 9 <= h <= 21 or n.act_hard
        if busy:
            return {"text": "Сейчас не могу, " + ("работа." if n.kind_out.startswith("work") else "уже поздно." if h > 20 or h < 9 else "дела. Давайте позже?"), "emo": "sad"}
        if v < 25 or self.rng.random() > 0.35 + v / 90 + 0.2 * (n.eff.get("invite", 1.0) - 1):
            return {"text": pick(self.rng, NO), "emo": "neutral"}
        if key == "come":
            sim.doors.grant_guest(who, n.house, sim.clock.abs_hours + 2.5, n.eid)
            self.end_dialog(n)
            sim.command(n, "host", "Ждёт гостей", 2.2, hard=True)
            e = sim.buildings.get(n.house, {})
            return {"text": f"Конечно, приходите! {e.get('address') or 'Дом %s' % e.get('number', '')}. Ставлю чайник.", "emo": "happy", "close": True}
        home = sim.homes.home_of(who) if sim.homes is not None else None
        if not home or home["building"] not in sim.places.entry:
            return {"text": "А куда идти-то? Где вы живёте?", "emo": "surprised"}
        self.end_dialog(n)
        sim.command(n, "visit_player", "Идёт в гости", 2.0, hard=True, place=home["building"], who=who)
        return {"text": "С радостью! Идите вперёд, я следом.", "emo": "happy", "close": True}

    # -- save --------------------------------------------------------------------------------------
    def to_state(self) -> dict:
        t = self.sim.clock.abs_hours
        return {"cool": [[a, b, round(v, 2)] for (a, b), v in self.cool.items() if v > t], "greeted": [[a, b, round(v, 2)] for (a, b), v in self.greeted.items() if v > t - 5],
                "count": self.count}

    def load_state(self, st: Optional[dict]) -> None:
        for a, b, v in (st or {}).get("cool", ()):
            self.cool[(a, b)] = v
        for a, b, v in (st or {}).get("greeted", ()):
            self.greeted[(a, b)] = v
        self.count.update((st or {}).get("count", {}))


ACC = {"рыбалка": "рыбалку", "книги": "книги", "стройка": "стройку", "готовка": "готовку", "музыка": "музыку", "выпечка": "выпечку", "погода": "погоду", "природа": "природу", "мода": "моду",
       "наука": "науку", "история": "историю"}
_INS = {"Пётр": "Петром", "Любовь": "Любовью"}


# paid by a player (goods «events»): place, guests, hours, what they do there, what it gives to the host who stays with the guests
PARTIES: dict[str, dict] = {
    "picnic": {"title": "Пикник", "poi": "poi_park", "guests": 5, "hours": 3.0, "anims": ("eat", "laugh", "talk", "drink", "gesture"), "host": {"hunger": 35, "thirst": 25, "energy": 6}},
    "dinner": {"title": "Званый ужин", "poi": None, "guests": 4, "hours": 3.0, "anims": ("eat", "drink", "talk", "laugh", "gesture"), "host": {"hunger": 60, "thirst": 40, "energy": 7}},
    "birthday": {"title": "Большой день рождения", "poi": None, "guests": 9, "hours": 4.0, "anims": ("cheer", "dance", "laugh", "eat", "drink", "gesture"), "host": {"hunger": 50, "thirst": 40, "energy": 12}},
    "garden_party": {"title": "Праздник двора", "poi": "yard", "guests": 11, "hours": 4.0, "anims": ("dance", "dance", "cheer", "laugh", "drink"), "host": {"hunger": 35, "thirst": 30, "energy": 12}},
}


class Parties:
    """Feasts bought by players. The guests are the residents who know the host best; they come, eat, dance and remember it."""

    def __init__(self, sim: Any) -> None:
        self.sim, self._t = sim, 0.0
        self.plans: list[dict] = []                  # {who, kind, at} paid, waiting for the hour and for the host
        self.on: dict[str, dict] = {}                # event id -> {who, kind, stay, late}
        sim.bus.on("party", self._paid)
        sim.bus.on("event_ended", self._over)

    def _paid(self, ev: dict) -> None:
        kind, who, h = str(ev.get("event")), str(ev["who"]), self.sim.clock.hour
        if kind not in PARTIES:
            return
        wait = 0.5 if 9 <= h < 19.5 else (10 - h) % 24
        self.plans.append({"who": who, "kind": kind, "at": self.sim.clock.abs_hours + wait})
        when = "Гости соберутся через минуту" if wait == 0.5 else "Все спят, гости придут утром к десяти"
        self.sim.economy.toast(who, f"{PARTIES[kind]['title']}: приглашения разосланы. {when}", "good")

    def _busy(self, n: Any, hours: float) -> bool:
        """At work or at school for most of the feast: such a guest would only promise."""
        t, w = self.sim.clock.abs_hours, self.sim.planner.work_block(n)
        return bool(w) and min(t + hours, w["b"]) - max(t, w["a"]) > hours * 0.4

    def guests(self, who: str, n: int, hours: float) -> list[str]:
        """The best friends of the host among those who are free now; the busy ones only when there is nobody else."""
        rel = self.sim.relations
        c = [x for x in self.sim.npcs.values() if not x.ill and not getattr(x, "visitor", False) and rel.value(x.eid, who) > -10]
        c.sort(key=lambda x: (not self._busy(x, hours), rel.value(x.eid, who) + 10 * x.friendliness, x.id), reverse=True)
        return [x.id for x in c[:n]]

    def _where(self, who: str, d: dict) -> Optional[dict]:
        sim, home = self.sim, self.sim.home_spot(who)
        p = sim.places.pois.get(d["poi"] or "")
        if p:
            return {"x": p["x"], "y": p.get("y") or 0.0, "z": p["z"], "label": sim.places.label(p["id"])}
        if home is None:
            return None
        e, label = sim.places.entry[home["house"]], sim.homes.address_of(who)
        if d["poi"] == "yard":
            q = sim.nav.nearest_free(e["x"] + e["nx"] * 5, 0.0, e["z"] + e["nz"] * 5, 4.0)
            return q and {"x": q[0], "y": q[1], "z": q[2], "label": label}
        q = home["at"] or sim.inner_point(home["house"])
        return {"x": q[0], "y": q[1], "z": q[2], "label": label, "inside": home["house"], "flat": home["flat"], "at": home["at"]}

    def tick(self) -> None:
        """Once a second."""
        sim, t = self.sim, self.sim.clock.abs_hours
        for p in list(self.plans):
            if t < p["at"] or not self._here(p["who"]) or not 9 <= sim.clock.hour < 20:
                continue
            if sim.weather.raining and PARTIES[p["kind"]]["poi"]:
                if not p.get("wet"):
                    p["wet"] = True
                    sim.economy.toast(p["who"], f"{PARTIES[p['kind']]['title']} начнётся, как только кончится дождь", "info")
                continue
            self.plans.remove(p)
            self._begin(p["who"], p["kind"])
        for i, s in list(self.on.items()):
            e = sim.events.active.get(i)
            if e is None:
                del self.on[i]
                continue
            b = sim.player(s["who"].removeprefix("p:"))
            if b is not None and getattr(b, "online", True) and math.hypot(b.x - e["x"], b.z - e["z"]) < 14:
                s["stay"] += 1
            if t - e["start"] > 0.4 and e["until"] - t > 0.5:   # whoever promised and got stuck in the own affairs is called once, as soon as he is free
                late = s.setdefault("called", [])
                for n in (sim.npcs.get(k) for k in e["invited"] if k not in late and k not in e.get("came", ())):
                    if n is not None and n.act_name not in ("event", "sleep", "work", "school", "order", "follow") and n.convo is None and n.dialog_pid is None:
                        late.append(n.id)
                        q = sim.party_point(e)
                        sim.order(n.eid, "goto", x=q[0], y=q[1], z=q[2], hours=max(0.4, min(1.5, e["until"] - t)), anim=n.rng.choice(e["anims"]), label="На празднике: " + e["title"])

    def _here(self, who: str) -> bool:
        b = self.sim.player(who.removeprefix("p:"))
        return b is not None and bool(getattr(b, "online", True))

    def _begin(self, who: str, kind: str) -> None:
        sim, d = self.sim, PARTIES[kind]
        at = self._where(who, d)
        e = at and sim.events.start("party", host=who, at=at, invited=self.guests(who, d["guests"], d["hours"]), hours=d["hours"], title=d["title"])
        if not e:
            self.plans.append({"who": who, "kind": kind, "at": sim.clock.abs_hours + 1.0})      # no place now: the money is not lost
            return
        e.update(anims=list(d["anims"]), r=6.0, inside=at.get("inside"), flat=at.get("flat"), at=at.get("at"))
        self.on[e["id"]] = {"who": who, "kind": kind, "stay": 0, "called": []}
        if at.get("inside"):
            for i in e["invited"]:
                for b in (at["inside"], at.get("flat")):
                    if b:
                        sim.doors.grant_guest("n:" + i, b, e["until"] + 0.5, who)
        sim._events_at = -1.0
        sim.economy.toast(who, f"{d['title']} начинается! Место: {at['label']}", "good")

    def _over(self, ev: dict) -> None:
        s = self.on.pop(str(ev.get("id")), None)
        if s is None:
            return
        sim, d, e = self.sim, PARTIES[s["kind"]], ev["event"]
        came = [i for i in e["invited"] if i in e.get("came", ())]
        share = min(1.0, s["stay"] / max(1.0, d["hours"] * sim.clock.hour_seconds / sim.clock.speed * 0.4))      # two fifths of the feast are enough
        for i in came:
            sim.npcs[i].needs.add("fun", 25)
            sim.npcs[i].needs.add("hunger", 25)
            if share > 0.2:
                sim.relations.change("n:" + i, s["who"], 6.0 * share, d["title"].lower())
                sim.relations.remember("n:" + i, s["who"], "party", f"Был праздник: {d['title'].lower()}")
        if share > 0.2 and sim.vitals is not None:
            sim.vitals.apply(s["who"].removeprefix("p:"), {k: v * share for k, v in d["host"].items()})
        sim.economy.toast(s["who"], f"{d['title']}: гостей было {len(came)}. " + ("Все довольны!" if share > 0.2 and came else "Жаль, что вы были заняты"), "good")

    def to_state(self) -> dict:
        return {"plans": self.plans, "on": self.on}

    def load_state(self, st: Optional[dict]) -> None:
        self.plans, self.on = list((st or {}).get("plans", ())), dict((st or {}).get("on", {}))


def ins(o: Any) -> str:
    """Instrumental case of a first name."""
    n = o.name
    if n in _INS:
        return _INS[n]
    if n.endswith("ия"):
        return n[:-1] + "ей"
    if n.endswith("я"):
        return n[:-1] + "ей"
    if n.endswith("а"):
        return n[:-1] + ("ей" if n[-2] in "шжчщц" else "ой")
    if n.endswith("й"):
        return n[:-1] + "ем"
    if n.endswith("ь"):
        return n[:-1] + "ем"
    return n + "ом"
