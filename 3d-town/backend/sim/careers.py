"""Player jobs: real shifts at real places. Owner: JOBS. Data: shared/careers.json (jobs, tasks, texts), money: shared/economy.json.

A shift is a chain of tasks. A task is 2-4 steps, each at a real spot (interact, prop, mailbox, resident, pet) of the world. The
server picks the spot, waits until the body of the player really stands there, makes the riddle and marks the answer itself.
Paid time = min(real time, normal time of the finished work), so waiting earns nothing; `economy.pay_shift(op=...)` pays once.

C->S `job {cmd,...}`: board | start {id} | act | answer {n, a} | wear {on} | stop
S->C `job {what,...}`:
  board  {jobs:[{id,title,icon,place,placeName,x,z,does,rank,rankTitle,ranks,shifts,next,perHour,shiftPay,tips,demand,hours,open,here,best,tasks:[{title,rank}]}], today, max, busy}
  shift  {job,title,icon,rank,rankTitle,left,done,goal,wear,step:{i,n,title,text,near,mini,find,target?:{x,y,z,label}},client?:{id,name,says,left,max},order?:[..], q, streak}
         left/client.left = seconds; done/goal = 0..1 of the planned work. Sent when something changes, the client counts seconds itself.
  mini   {n,kind,title,label?,...}   kinds and answers (`a`):
         pick {items:[{id,n,c?}],count,list?:[text],hide?} -> [index..]  (no list: the customer has said it)   sort {bins,items:[{id,n,c?}]} -> [bin per item]
         bar {zones:[[a,b]..],ms} -> [t ms of every press]           the pointer runs 0->1->0, one leg = ms, t counted from showing the riddle
         hold {lo,hi,ms} -> ms held (level = held/ms)               seq {syms,show:[i..],ms} -> [i..]
         order {items:[text]} -> [index..] in the right order       mark {q,items:[{id,n,dim?}],count} -> [index..]
         change {total,given,coins} -> [coin..]                     rhythm {notes:[[lane,ms]..],lanes:3} -> [[lane,ms]..]
         ask {q,opts:[text]} -> index
  step   {q:0..1, text}   end {title,reason,rank,rankTitle,rankUp,pay,tips,tax,net,capped,minutes,tasks:[{title,q}],accuracy,pace,streak,wear,tired,demand,says?,next}   none {}
  also `object {id:'q:job',...}` to the worker only: beacon and prompt at the spot; `use {id:'q:job'}` = act.

careers.json step: at (spot), t (text), do (riddle, none = timed action `sec`), a (anim), p (prop), person (the customer must have come), find (from rank 2 the
customer has to be found by name), carry/drop, thing (visible thing at the spot), fx (effect on the world), follow/with (customer walks along).
Spots: '<prefix>' = furniture of the work place · 'w:<kind>' outdoor interact, 'w:#<id prefix>' · 'p:<prop kind,..>' · 'h:/h2:/h3:<kind|mailbox>' houses
of the task · 'broken:lamp' · '@client' '@pet' · '=' the same spot. '|' separates alternatives, '||' the ones used only when nothing before them exists here.
A task with `for:[uses]` is done only in premises of that use, and there instead of the common ones.
Work places: the place of economy.json, every building or poi with `jobs:[id..]` in the world, buildings whose id starts with `where` of the job,
and premises on the ground floor of a block (`premises [{id:'b_012/1', use, name, jobs}]`, their things are `b_012/cash_desk_1~1`): the place is the premises, never the whole block.
A job switches itself on where the furniture for its first tasks exists. Many players may share a place, a spot and, when residents are short, a customer.
Watch: inhuman aim, identical timing and impossible speed over several shifts lower the pay (never below half, never a ban); `ledger.flag` tells the governor.
Emits: work_started, work_progress, worked(minutes, pay=0, net) for quests; service(who, service, id, place) for the city services; shift_done(who, job, rank, accuracy).
"""
from __future__ import annotations

import json
import logging
import math
import random
import time
import zlib
from collections import Counter
from pathlib import Path
from statistics import mean, median, pstdev
from typing import Any, Callable, Optional

from .economy import RESIDENTS, norm, player_body
from .ledger import TABLE as ECON
from .quests import Named, decl

log = logging.getLogger("careers")
EASY = tuple(ECON["work"]["easyJobs"])     # may be started hungry and tired: nobody is ever without a way back
SHARED = Path(__file__).resolve().parents[2] / "shared"
REACH, REACH_WHO, REACH_Y = 1.9, 2.6, 1.3
WALK = 2.7                 # m/s that the plan counts on
DETOUR = 1.35
PLAN_SEC = 285.0           # normal time of the work in one shift
WAIT = 12.0                # seconds at the spot for a customer who is late; they are paid
GRACE = 45.0               # seconds the shift survives a lost connection
START_R = 14.0
LIVED = {f"house_{r[2]:02d}" for r in RESIDENTS.values()}
GONE = 60.0                 # m: a customer this far away who has waited long enough is not chased through the city
AWAY = 60.0                 # m from where he was asked: that customer has business elsewhere, nobody runs after him
FAR = 250.0                 # m from the work place beyond which nobody is sent
COINS = (1, 2, 5, 10, 20, 50)
CLIENT_TEXT = {"happy": "praise", "ok": "meh", "late": "late"}
CITY_KINDS = {"lamp_city": "lamp_street", "lamp_mast": "lamp_street", "bench_city": "bench", "bin_city": "bin", "kiosk_city": "kiosk"}     # props of the big city do the work of the old ones
QUIET = ("sleep", "work", "event", "busy", "follow")


def table() -> dict:
    return json.loads((SHARED / "economy.json").read_text(encoding="utf8"))


def clamp(v: float, a: float, b: float) -> float:
    return max(a, min(b, v))


def is_num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def ints(a: Any, n: int, hi: int) -> Optional[list[int]]:
    """A list of at most n whole numbers 0..hi-1, or None."""
    if not isinstance(a, list) or len(a) > n or not all(isinstance(v, int) and not isinstance(v, bool) and 0 <= v < hi for v in a):
        return None
    return a


# ------------------------------------------------------------------------------------------------ riddles
class Minis:
    """make(step, rank, order) -> (public, secret, normal seconds, least seconds); score(kind, secret, answer, elapsed ms) -> 0..1 or None (malformed)."""

    def __init__(self, doc: dict, rng: random.Random) -> None:
        self.d, self.rng = doc, rng

    def make(self, s: dict, rank: int, order: Optional[dict]) -> tuple[dict, Any, float, float]:
        return getattr(self, "_" + s["do"])(s, rank, order)

    def span(self, s: dict, rank: int) -> int:
        a, b = s.get("n", [4, 5])
        return min(b, a + (rank - 1) // 2 + self.rng.randint(0, 1))

    def goods(self, sid: str, n: int) -> list[str]:
        return [i["id"] for i in self.rng.sample(self.d["sets"][sid], n)]

    def _pick(self, s: dict, rank: int, order: Optional[dict]) -> tuple:
        if order and "set" not in s:
            sid, want = order["set"], order["want"]
        else:
            sid = s["set"]
            want = self.goods(sid, self.span(s, rank))
        L = list(self.d["sets"][sid])
        self.rng.shuffle(L)
        pub: dict = {"items": [{"id": i["id"], "n": i.get("s", i["n"]), **({"c": i["c"]} if "c" in i else {})} for i in L], "count": len(want)}
        if "set" in s or rank < 3:                          # an experienced worker remembers what the customer has said
            pub["list"] = [next(i.get("s", i["n"]) for i in L if i["id"] == g) for g in want]
            pub["hide"] = rank >= 3
        return pub, [next(k for k, i in enumerate(L) if i["id"] == g) for g in want], 4 + 1.5 * len(want), 0.25 * len(want)

    def _sort(self, s: dict, rank: int, order: Any) -> tuple:
        d = self.d["sorts"][s["set"]]
        n = min(self.span(s, rank), len(d["items"]))
        L = self.rng.sample(d["items"], n)
        return {"bins": d["bins"], "items": [{k: i[k] for k in ("id", "n", "c") if k in i} for i in L]}, [i["b"] for i in L], 2 + 1.7 * n, 0.25 * n

    def _bar(self, s: dict, rank: int, order: Any) -> tuple:
        w = 0.26 - 0.022 * rank
        z = []
        for _ in range(s.get("hits", 2)):
            a = self.rng.uniform(0.12, 0.92 - w)
            z.append([round(a, 3), round(a + w, 3)])
        ms = 1500 - 90 * rank
        return {"zones": z, "ms": ms}, (z, ms), 2 + 2.6 * len(z), 0.25 * len(z)

    def _hold(self, s: dict, rank: int, order: Any) -> tuple:
        w = 0.2 - 0.02 * rank
        a = self.rng.uniform(0.5, 0.94 - w)
        ms = self.rng.randint(2600, 3600)
        return {"lo": round(a, 3), "hi": round(a + w, 3), "ms": ms}, (a, a + w, ms), 5.0, 0.8

    def _seq(self, s: dict, rank: int, order: Any) -> tuple:
        n = min(3 + (rank + 1) // 2, 6)
        show = [self.rng.randrange(len(s["syms"])) for _ in range(n)]
        ms = 700 - 40 * rank
        return {"syms": s["syms"], "show": show, "ms": ms}, show, 3 + 1.5 * n, 0.2 * n

    def _order(self, s: dict, rank: int, order: Any) -> tuple:
        if s.get("gen") == "num":
            right = [str(v) for v in sorted(self.rng.sample(range(2, 99), 4 + rank // 3))]
            hint = "От меньшего к большему"
        elif s.get("gen") == "abc":
            right = sorted(self.rng.sample("Арбузов Белкина Ветров Грушин Дубов Ёжиков Жуков Зайцев Иволгин Котов Лисицын Мышкин Носов Орехов Перов Рыбин Совин Тучкин Уткин Филин".split(), 4 + rank // 3),
                           key=lambda x: x.replace("Ё", "Ея"))
            hint = "По алфавиту"
        else:
            right, hint = list(self.d["orders"][s["seq"]]), "Что за чем?"
        mix = right[:]
        while mix == right:
            self.rng.shuffle(mix)
        return {"items": mix, "hint": hint}, [mix.index(r) for r in right], 3 + 1.4 * len(right), 0.2 * len(right)

    def _mark(self, s: dict, rank: int, order: Any) -> tuple:
        d = self.d["marks"][s["set"]]
        n = 9 if rank < 4 else 12
        bad = set(self.rng.sample(range(n), self.rng.randint(3, 4 + (rank > 2))))
        if "words" in d:
            W = self.rng.sample(d["words"], n)
            items = [{"id": "", "n": W[i][1 if i in bad else 0]} for i in range(n)]
        else:
            items = [dict(d["bad" if i in bad else "ok"]) for i in range(n)]
        return {"q": d["q"], "items": items, "count": len(bad)}, sorted(bad), 4 + 1.2 * len(bad), 0.15 * len(bad)

    def _change(self, s: dict, rank: int, order: Any) -> tuple:
        total = self.rng.randint(11, 40 + 12 * rank)
        given = next(v for v in (20, 50, 100, 150) if v > total)
        return {"total": total, "given": given, "coins": list(COINS)}, given - total, 8.0, 0.4

    def _rhythm(self, s: dict, rank: int, order: Any) -> tuple:
        t, notes = 1200, []
        for _ in range(self.span(s, rank)):
            notes.append([self.rng.randrange(3), t])
            t += self.rng.choice((420, 560, 560, 760)) - 14 * rank
        return {"notes": notes, "lanes": 3}, notes, t / 1000 + 1.5, notes[-1][1] / 1000 - 0.2

    def _ask(self, s: dict, rank: int, order: Any) -> tuple:
        q, o = self.rng.choice(self.d["quiz"][s["quiz"]])
        mix = o[:]
        self.rng.shuffle(mix)
        return {"q": q, "opts": mix}, mix.index(o[0]), 6.0, 0.5

    # -- marking
    @staticmethod
    def score(kind: str, sec: Any, a: Any, elapsed: float) -> Optional[float]:
        fits = lambda t: is_num(t) and 0 <= t <= elapsed + 150            # the riddle cannot have been solved in the future
        if kind == "pick":
            a = ints(a, 12, 99)
            if a is None:
                return None
            hit = len(set(a) & set(sec))
            return clamp((hit - 0.7 * (len(a) - hit)) / len(sec), 0, 1)
        if kind == "sort":
            a = ints(a, len(sec), 9)
            return None if a is None else sum(x == y for x, y in zip(a, sec)) / len(sec)
        if kind == "bar":
            zones, ms = sec
            if not isinstance(a, list) or len(a) > len(zones) or not all(fits(t) for t in a) or any(y <= x for x, y in zip(a, a[1:])):
                return None
            got = 0.0
            for t, (lo, hi) in zip(a, zones):
                p = (t / ms) % 2
                p = 2 - p if p > 1 else p
                off = abs(p - (lo + hi) / 2) / ((hi - lo) / 2)
                got += 1 - 0.25 * off if off <= 1 else max(0.0, 0.55 - 0.45 * (off - 1))
            return got / len(zones)
        if kind == "hold":
            if not fits(a):
                return None
            lo, hi, ms = sec
            off = abs(a / ms - (lo + hi) / 2) / ((hi - lo) / 2)
            return 1 - 0.2 * off if off <= 1 else max(0.0, 0.6 - 0.4 * (off - 1))
        if kind in ("seq", "order"):
            a = ints(a, len(sec), 16)
            return None if a is None else sum(x == y for x, y in zip(a, sec)) / len(sec)
        if kind == "mark":
            a = ints(a, 12, 12)
            if a is None:
                return None
            hit = len(set(a) & set(sec))
            return clamp((hit - (len(set(a)) - hit)) / len(sec), 0, 1)
        if kind == "change":
            if not isinstance(a, list) or len(a) > 60 or not all(is_num(v) and v in COINS for v in a):
                return None
            return 1.0 if sum(a) == sec else max(0.0, 0.7 - abs(sum(a) - sec) / 12)
        if kind == "rhythm":
            if not isinstance(a, list) or len(a) > 3 * len(sec) or not all(isinstance(v, list) and len(v) == 2 and is_num(v[0]) and fits(v[1]) for v in a):
                return None
            rest, got = list(a), 0.0
            for lane, t in sec:
                best = min((v for v in rest if v[0] == lane), key=lambda v: abs(v[1] - t), default=None)
                if best is not None and abs(best[1] - t) <= 240:
                    rest.remove(best)
                    got += 1.0 if abs(best[1] - t) <= 110 else 0.65
            return clamp((got - 0.3 * len(rest)) / len(sec), 0, 1)
        if kind == "ask":
            return None if ints([a], 1, 9) is None else 1.0 if a == sec else 0.2
        return None


    @staticmethod
    def aim(kind: str, sec: Any, a: Any) -> list[float]:
        """How far every press was from the ideal moment, ms."""
        if kind == "hold":
            return [a - (sec[0] + sec[1]) / 2 * sec[2]]
        if kind == "bar":
            out = []
            for t, (lo, hi) in zip(a, sec[0]):
                p, c = (t / sec[1]) % 2, (lo + hi) / 2
                out.append(min((p - c, p - 2 + c), key=abs) * sec[1])
            return out
        if kind == "rhythm":
            return [min((v[1] - t for v in a if v[0] == lane), key=abs) for lane, t in sec if any(v[0] == lane for v in a)]
        return []


class Watch:
    """Looks for the hand of a program: only over several shifts, softly, and it forgets. State of a player: {t: {kind: [seconds, share]..}, a: [ms..], s: score}."""
    AIM_SD, AIM_N = 5.0, 20              # ms; the best players of rhythm games reach 8
    SAME_CV, SAME_N = 0.06, 8            # spread of the thinking time within one kind of riddle; people have 0.2 and more
    CALM, TOP = 3, 8                     # score from which the pay goes down; highest score

    @staticmethod
    def note(st: dict, kind: str, sec: float, par: float, aims: list[float]) -> None:
        if aims:
            st["a"] = (st.get("a", []) + [round(v, 1) for v in aims])[-40:]
        if kind not in ("bar", "rhythm", "hold"):
            L = st.setdefault("t", {}).setdefault(kind, [])
            L.append([round(sec, 3), round(sec / par, 4)])
            del L[:-14]

    @classmethod
    def reasons(cls, st: dict, fast: int) -> list[str]:
        out = ["быстрее человека"] if fast >= 3 else []
        a = [v for v in st.get("a", []) if abs(v) < 400]
        if len(a) >= cls.AIM_N and pstdev(a) < cls.AIM_SD:
            out.append("нечеловеческая точность")
        cv = [min(pstdev(c) / max(0.05, mean(c)) for c in zip(*L)) for L in st.get("t", {}).values() if len(L) >= cls.SAME_N]
        if cv and median(cv) < cls.SAME_CV:
            out.append("одинаковые паузы")
        return out

    @classmethod
    def close(cls, st: dict, fast: int) -> tuple[float, list[str]]:
        """After a shift -> (share of the pay, reasons)."""
        why = cls.reasons(st, fast)
        st["s"] = min(cls.TOP, st.get("s", 0) + 1) if why else max(0, st.get("s", 0) - 1)
        return max(0.5, 1 - 0.15 * (st["s"] - cls.CALM + 1)) if st["s"] >= cls.CALM else 1.0, why


class Vars(dict):
    def __missing__(self, k: str) -> str:
        return ""


# ------------------------------------------------------------------------------------------------ careers
class Careers:
    def __init__(self, sim: Any, seed: int = 0, **_: Any) -> None:
        self.sim, self.bus = sim, sim.bus
        self.doc = json.loads((SHARED / "careers.json").read_text(encoding="utf8"))
        t = table()
        self.wages, self.hour_sec = t["wages"], float(t["time"]["gameHourSeconds"])
        like = t["quest_rewards"]["medium"]   # a minute of work teaches as much as a minute of a usual quest (agreed with ECON)
        self.xp_min = like["xp"] / mean(like["minutes"])
        self.rng = random.Random(seed or None)
        self.minis = Minis(self.doc, self.rng)
        self.now: Callable[[], float] = time.monotonic
        self.wall: Callable[[], float] = time.time
        self.host: Any = None                 # Actions: animations and their cancelling
        self.rec: dict[str, dict] = {}        # player -> job -> {n, best}
        self.runs: dict[str, dict] = {}       # player -> running shift
        self.load: dict[str, Any] = {"day": -1}
        self.pending: dict[str, dict] = {}    # shifts cut off by a restart
        self._shown: dict[str, dict] = {}
        self._t = 0.0
        w = sim.world
        self.b = {b["id"]: b for b in w.get("buildings", ())}
        fair = getattr(getattr(sim, "economy", None), "fair", None)
        self.fair = fair if fair is not None and fair.pois else None       # the New Year fair: work places of the season
        self.pois = {**{p["id"]: p for p in w.get("pois", ())}, **(self.fair.pois if self.fair else {})}
        self.props: dict[str, list] = {}
        self.boxes: dict[str, dict] = {}
        for p in w.get("props", ()):
            self.props.setdefault(CITY_KINDS.get(p["kind"], p["kind"]), []).append(p)
            if p["kind"] == "mailbox" and p.get("b"):
                self.boxes[p["b"]] = p
        self.units: dict[str, dict] = {}      # premises of the blocks
        doors = getattr(getattr(sim, "doors", None), "doors", None) or {}
        for b in self.b.values():
            for p in b.get("premises", ()):
                d = doors.get(f"{b['id']}/door_shop~{p['id'].rpartition('/')[2]}") or b
                self.units[p["id"]] = {**p, "b": b["id"], "x": d["x"], "y": d.get("y", 0.0), "z": d["z"], "address": b.get("address", "")}
        self.blocks = {u["b"] for u in self.units.values()}
        self.inner: dict[str, list] = {}
        self.outer: list[dict] = []
        for i in sim.slots.items.values():
            (self.inner.setdefault(self._unit(i["b"], i["id"]), []) if i.get("b") else self.outer).append(i)
        self._from: dict[str, Optional[tuple]] = {}
        self._spots: dict[str, Optional[dict]] = {}
        self._ways: dict[tuple, float] = {}
        self.watch: dict[str, dict] = {}      # player -> habits of his hands, see Watch
        self.jobs: dict[str, dict] = {}       # work that this world offers
        self.where: dict[str, list[str]] = {}
        for k, j in self.doc["jobs"].items():
            if k in self.wages["playerJobs"]:
                L = [p for p in self._candidates(k, j) if self._fits(j, p)]
                if L:
                    self.jobs[k], self.where[k] = j, L
        if hasattr(getattr(sim, "doors", None), "access_rules"):
            sim.doors.access_rules.append(self.works_in)
        self.bus.on("died", lambda who="", **_: self.finish(norm(who), "вам стало плохо") if norm(who) in self.runs else None)

    # -- places --------------------------------------------------------------------------------------
    def _candidates(self, job: str, j: dict) -> list[str]:
        m = self.wages["playerJobs"][job]
        L = [m["cityPlace"] if m.get("cityPlace") in self.b else m["place"]]        # the big city has a building of its own for it
        for i, q in [*self.b.items(), *self.pois.items(), *self.units.items()]:
            if i in self.blocks:
                continue
            if job in (q.get("jobs") or ()) or i in j.get("yards", ()) or any(i.startswith(x) for x in j.get("where", ())):
                L.append(i)
        return [i for i in dict.fromkeys(L) if i in self.b or i in self.pois or i in self.units]

    def _fits(self, j: dict, place: str) -> bool:
        """Is there everything here for at least two tasks of a beginner that need no customer? So whatever is offered starts at any hour."""
        x, z = self.at(place)
        near = [i for i in self.outer if math.hypot(i["x"] - x, i["z"] - z) <= max(j.get("area", 60), 60)]
        names = [i["id"].partition("/")[2] for i in self.inner.get(place, ())]

        def ok(sel: str) -> bool:
            kind, _, arg = sel.partition(":")
            if kind in ("h", "h2", "h3"):
                return any(h in LIVED and math.hypot(p["x"] - x, p["z"] - z) <= FAR for h, p in self.boxes.items())
            if kind == "w":
                return any(i["id"].startswith("w/" + arg[1:]) if arg[0] == "#" else i["kind"] == arg for i in near)
            if kind == "p":
                return any(math.hypot(p["x"] - x, p["z"] - z) <= FAR for k in arg.split(",") for p in self.props.get(k, ()))
            return bool(arg) or sel[0] == "=" or sel[0] != "@" and any(n.startswith(sel) for n in names)
        return sum(all(any(ok(a) for a in s["at"].split("|") if a) for s in t["steps"]) for t in self._tasks(j, place) if t.get("rank", 1) == 1) >= 2

    def _tasks(self, j: dict, place: str) -> list[dict]:
        """Tasks `for` the use of these premises (a clothes shop sells no milk), otherwise the common ones."""
        use = self.units.get(place, {}).get("use")
        return [t for t in j["tasks"] if use in t.get("for", ())] or [t for t in j["tasks"] if "for" not in t]

    def works_in(self, who: Any, place: Any) -> bool:
        """His shift runs there: the door stays open for him, also when the shop closes in the middle of it."""
        run = self.runs.get(str(who))
        return run is not None and run["place"] == place

    def place_for(self, w: str, job: str, only: Optional[str] = None) -> str:
        """The nearest place with this work."""
        gone = getattr(getattr(self.sim, "places", None), "absent", ())
        L = [p for p in self.where[job] if p not in gone] or self.where[job]
        b = player_body(self.sim, w)
        if only in L or len(L) == 1 or b is None:
            return only if only in L else L[0]
        inside = self._room(b.x, b.y, b.z)
        return inside if inside in L else min(L, key=lambda p: math.hypot(self.at(p)[0] - b.x, self.at(p)[1] - b.z))

    def _public(self, b: str) -> bool:
        return b.startswith("pub_") or b in self.units or b not in self.blocks and bool(self.b.get(b, {}).get("jobs"))

    def _unit(self, b: Optional[str], inner: Optional[str]) -> Optional[str]:
        """The building, or the premises of a block when the room or thing `inner` belongs to one."""
        u = f"{b}/{inner.rpartition('~')[2]}" if inner and b in self.blocks and "~" in inner else b
        return u if u in self.units else b

    def _room(self, x: float, y: float, z: float) -> Optional[str]:
        ph = getattr(self.sim, "physics", None)
        if ph is None:
            return None
        b, _, room = ph.locate(x, y, z)
        return self._unit(b, room)

    def _home(self, n: Any) -> Optional[str]:
        """Where a resident is: the same as n.building, but in a block the premises."""
        b = getattr(n, "building", None)
        return self._room(n.x, n.y, n.z) if b in self.blocks else b

    def _place(self, place: str) -> dict:
        return self.b.get(place) or self.pois.get(place) or self.units.get(place) or {}

    def at(self, place: str) -> tuple[float, float]:
        q = self._place(place)
        return q.get("x", 0.0), q.get("z", 0.0)

    def place_name(self, place: str) -> str:
        q = self._place(place)
        name = q.get("name") or place
        return f"{name}, {q['address']}" if place in self.units and q["address"] else name

    def _ground(self, x: float, z: float) -> float:
        fn = getattr(getattr(self.sim, "physics", None), "terrain", None)
        return (fn(x, z) if fn else 0.0) or 0.0

    def _prop_spot(self, p: dict, place: str, label: str = "") -> Optional[dict]:
        """A free place to stand in front of a prop."""
        if p["id"] not in self._spots:
            r, q, nav = p.get("rotY", 0.0), None, getattr(self.sim, "nav", None)
            for a in (0.0, math.pi, math.pi / 2, -math.pi / 2):
                x, z = p["x"] + math.sin(r + a) * 1.0, p["z"] + math.cos(r + a) * 1.0
                y = self._ground(x, z)
                q = nav.nearest_free(x, y, z, 1.2) if nav is not None else (x, y, z)
                if q and math.hypot(q[0] - p["x"], q[2] - p["z"]) < 1.9 and self._where(*q[:3]) is None and self._reach(q, place):
                    break
                q = None
            self._spots[p["id"]] = q and {"id": p["id"], "x": q[0], "y": q[1], "z": q[2], "rot": math.atan2(p["x"] - q[0], p["z"] - q[2]), "b": None, "prop": p}
        q = self._spots[p["id"]]
        return {**q, "label": label} if q else None

    def _reach(self, q: Any, place: str) -> bool:
        """Can one walk there from the work place (some lamps stand behind fences)."""
        nav, c = getattr(self.sim, "nav", None), self._place(place)
        if nav is None or not c:
            return True
        if place not in self._from:
            e = getattr(getattr(self.sim, "places", None), "entry", {}).get(place) or c
            x, z = e["x"] + e.get("nx", 0) * 1.6, e["z"] + e.get("nz", 0) * 1.6
            self._from[place] = nav.nearest_free(x, e.get("y") or self._ground(x, z), z, 12.0)
        return self._from[place] is None or nav.find(self._from[place][:3], tuple(q[:3])) is not None

    def _where(self, x: float, y: float, z: float) -> Optional[str]:
        ph = getattr(self.sim, "physics", None)
        return ph.locate(x, y, z)[0] if ph is not None else None

    def _iact(self, i: dict) -> dict:
        b = i.get("b")
        if b and getattr(self.sim, "physics", None) is not None and self._where(i["x"], i["y"] + 0.05, i["z"]) != b:
            b = None                            # stands in the yard
        return {"id": i["id"], "x": i["x"], "y": i["y"], "z": i["z"], "rot": i["rotY"], "b": b, "label": i.get("label", "")}

    def spot(self, sel: str, run: dict, task: dict, last: Optional[dict]) -> Optional[dict]:
        job, place = self.jobs[run["job"]], run["place"]
        ax, az = self.at(place)
        lx, lz = (last["x"], last["z"]) if last else (ax, az)
        area = job.get("area", 60)
        crowd = Counter(q["id"] for r in self.runs.values() if r is not run and r.get("task") for q in r["task"]["spots"] if "id" in q)
        for alt in (a for g in sel.split("||") for a in self.rng.sample(g.split("|"), k=g.count("|") + 1)):      # `||`: only when nothing before it is here
            kind, _, arg = alt.partition(":")
            if alt == "=":
                return dict(last) if last else None
            if alt == "@client":
                return {"who": task["client"]} if task.get("client") else None
            if alt == "@pet":
                return {"who": task["pet"]} if task.get("pet") else None
            if kind in ("h", "h2", "h3"):
                h = task["houses"][{"h": 0, "h2": 1, "h3": 2}[kind]] if len(task["houses"]) > {"h": 0, "h2": 1, "h3": 2}[kind] else None
                if h and arg == "mailbox":
                    return self._prop_spot(self.boxes[h], place, task["vars"]["addr"])
                c = [i for i in self.inner.get(h or "", ()) if i["kind"] == arg]
                if c:
                    return self._iact(self.rng.choice(c))
                continue
            if kind == "broken":
                ev = getattr(self.sim, "events", None)
                c = [(o, q) for o, q in (getattr(ev, "broken", None) or {}).items() if q["kind"] == arg and math.hypot(q["x"] - ax, q["z"] - az) < area + 20]
                if c:
                    o, q = min(c, key=lambda c: math.hypot(c[1]["x"] - lx, c[1]["z"] - lz))
                    return {"id": o, "x": q["x"], "y": q["y"], "z": q["z"], "rot": q.get("rotY", 0), "b": None, "label": "Сломанный фонарь"}
                kind, arg = "p", "lamp_street,lamp_park"
            if kind == "p":
                pool = [p for k in arg.split(",") for p in self.props.get(k, ()) if math.hypot(p["x"] - ax, p["z"] - az) <= max(area, 60)] or [p for k in arg.split(",") for p in self.props.get(k, ()) if math.hypot(p["x"] - ax, p["z"] - az) <= FAR]
            elif kind == "w":
                pool = [i for i in self.outer if (i["id"].startswith("w/" + arg[1:]) if arg[0] == "#" else i["kind"] == arg) and i.get("post", place) == place and math.hypot(i["x"] - ax, i["z"] - az) <= max(area, 60)]
            else:
                pool = [i for i in self.inner.get(place, ()) if i["id"].partition("/")[2].startswith(alt)]
            fresh = [p for p in pool if p["id"] not in run["used"][-4:]]
            pool = sorted(fresh or pool, key=lambda p: math.hypot(p["x"] - lx, p["z"] - lz) + 5 * crowd[p["id"]] + (0 if not last or p["id"] != last.get("id") else 50))[:5 if kind == "p" else 4]
            self.rng.shuffle(pool)
            for p in pool:
                q = self._prop_spot(p, place) if kind == "p" else self._iact(p)
                if q:
                    return q
        return None

    # -- people --------------------------------------------------------------------------------------
    def _body(self, who: str) -> Any:
        return self.sim.body_of(who) if hasattr(self.sim, "body_of") else (getattr(self.sim, "npcs", None) or {}).get(who[2:])

    def _everybody(self) -> Any:
        """Residents and the townspeople who have a body now."""
        return self.sim.everybody() if hasattr(self.sim, "everybody") else (getattr(self.sim, "npcs", None) or {}).values()

    def _taken(self, but: Optional[dict] = None) -> Counter:
        return Counter(r["task"]["client"] for r in self.runs.values() if r is not but and r.get("task") and r["task"].get("client"))

    def _client(self, run: dict, walk: bool = False, recent: int = 3) -> Optional[str]:
        """A real resident who can be the customer now: people at hand first, then idle ones close by. walk: he will be led through the town, so he is nobody else's."""
        job, place = self.jobs[run["job"]], run["place"]
        ax, az = self.at(place)
        pupils, taken, best = job.get("clients") == "pupils", self._taken(run), []
        led = {r["task"]["client"] for r in self.runs.values() if r is not run and r.get("task") and any("follow" in q for q in r["task"]["steps"]) and r["task"].get("client")}
        for n in self._everybody():
            eid = f"n:{n.id}"
            if eid in led or walk and taken[eid] or eid in run["clients"][-recent:] or getattr(n, "asleep", False) or getattr(n, "ill", False) or getattr(n, "dialog_pid", None) is not None:
                continue
            if (getattr(n, "age", 30) < 18) != pupils and not (pupils is False and getattr(n, "age", 30) >= 14):
                continue
            here = self._home(n)
            inside, kind = here == place, str(getattr(n, "kind_out", ""))
            if getattr(n, "work", None) == place and not pupils or not inside and kind.startswith(("sleep", "event", "busy", "follow")):
                continue
            d, comes = math.hypot(n.x - ax, n.z - az), "counter" in job
            if not inside and d > job.get("area", 40 if comes else 55) * (2.5 if walk else 1):
                continue
            if not comes and here and not self._public(here):      # nobody works in a stranger's home
                continue
            # at work: only when there is nobody else, a short break for a coffee does no harm
            # when workers are many and residents few, one customer orders from several of them
            best.append(((0 if inside else 15) + d + 30 * taken[eid] + (45 if kind.startswith("work") and not inside else 0) + self.rng.random() * 25, eid))
        if not best and recent > 1:                                # few people about: somebody from before comes once more
            return self._client(run, walk, 1)
        return min(best)[1] if best else None

    def _summon(self, run: dict, task: dict, leaves: bool = False) -> None:
        """The customer comes to the counter, or waits where he is."""
        n = self._body(task["client"])
        if n is None or not hasattr(self.sim, "order"):
            return
        job, place, x, y, z = self.jobs[run["job"]], run["place"], n.x, n.y, n.z
        task["from"], task["again"] = (x, z), self.now() + 3.0
        task.setdefault("met", (x, z))
        others = [r["task"] for r in self.runs.values() if r is not run and r.get("task") and r["task"].get("client")]
        if any(o["client"] == task["client"] and o.get("called") for o in others):
            return                                          # already waits for a colleague
        if not leaves and ("counter" not in job or self._home(n) == place) and (str(getattr(n, "kind_out", "")).startswith(QUIET) or getattr(n, "seated", None)):
            return                                          # sits or works in place: stays there anyway
        if "counter" in job:
            c = next((i for i in self.inner.get(place, ()) if i["id"].partition("/")[2].startswith(job["counter"])), None)
            k = sum(1 for o in others if o.get("called"))   # they stand around the counter, not in each other
            q = c and self.sim.nav.nearest_free(c["x"] + 0.55 * math.sqrt(k) * math.cos(2.4 * k), c["y"], c["z"] + 0.55 * math.sqrt(k) * math.sin(2.4 * k), 2.0)
            if q:
                x, y, z = q[:3]
                if place in self.units and getattr(self.sim, "doors", None) is not None:      # the way finder lets residents into a block only by name
                    self.sim.doors.grant_guest(task["client"], self.units[place]["b"], self.sim.clock.abs_hours + task["patience"] * 1.3 / self.hour_sec, "job")
        task["called"] = self.sim.order(task["client"], "goto", x=x, y=y, z=z, hours=task["patience"] * 1.3 / self.hour_sec, label="Ждёт свой заказ" if "counter" in job else "Остановился поговорить" if getattr(n, "g", "m") == "m" else "Остановилась поговорить")

    def _recall(self, run: dict, t: dict) -> None:
        """Hunger or a plan of his own took the customer away before his turn: he is asked again, so that nobody runs after him through the town."""
        n, t["again"] = self._body(t["client"]), self.now() + 3.0
        if n is None or getattr(n, "act_name", "order") in ("order", "follow") or getattr(n, "asleep", False) or getattr(n, "dialog_pid", None) is not None:
            return
        if self.now() - t["t0"] > t["patience"] * 1.3 or not any("@client" in s["at"] or s.get("with") or s.get("person") for s in t["steps"][t["k"]:]):
            return
        if t.get("led"):
            t["called"] = self.sim.order(t["client"], "follow", who=run["w"], hours=1.6, label="Идёт на экскурсию")
        else:
            self._summon(run, t, True)

    def _release(self, task: Optional[dict]) -> None:
        if task and task.get("called") and hasattr(self.sim, "order"):
            task["called"] = False
            heir = next((r["task"] for r in self.runs.values() if r.get("task") and r["task"] is not task and r["task"].get("client") == task["client"]), None)
            if heir is None:
                self.sim.order(task["client"], "unfollow")
            else:                                           # waits on for a colleague
                heir["called"] = True

    def _pet(self, run: dict) -> Optional[str]:
        pets = getattr(self.sim, "pets", None)
        ax, az = (run["last"]["x"], run["last"]["z"]) if run["last"] else self.at(run["place"])
        c = [p for p in (pets.values() if pets is not None else ()) if getattr(p, "species", "") in ("dog", "cat") and not getattr(p, "hidden", False) and math.hypot(p.x - ax, p.z - az) < 65]
        ok = [p for p in c if not (self._where(p.x, p.y, p.z) or "pub_").startswith(("house_", "b_"))]
        ok = [p for p in ok if f"a:{p.id}" not in run["clients"][-2:]] or ok
        return f"a:{min(ok, key=lambda p: math.hypot(p.x - ax, p.z - az)).id}" if ok else None

    def _houses(self, run: dict, near: tuple[float, float], n: int) -> list[str]:
        gone = getattr(getattr(self.sim, "places", None), "absent", ())
        taken = Counter(h for r in self.runs.values() if r is not run and r.get("task") for h in r["task"]["houses"])
        lived = {getattr(n, "house", None) or f"house_{RESIDENTS[n.id][2]:02d}" for n in (getattr(self.sim, "npcs", None) or {}).values() if n.id in RESIDENTS}
        L = [h for h in self.boxes if h not in gone and h not in run["used"][-6:] and h in lived and math.hypot(self.boxes[h]["x"] - near[0], self.boxes[h]["z"] - near[1]) <= FAR]
        out: list[str] = []
        x, z = near
        for _ in range(n):
            c = sorted((h for h in L if h not in out), key=lambda h: math.hypot(self.boxes[h]["x"] - x, self.boxes[h]["z"] - z) + 40 * taken[h])[:4 if not out else 2]
            if not c:
                break
            out.append(self.rng.choice(c))
            x, z = self.boxes[out[-1]]["x"], self.boxes[out[-1]]["z"]
        return out

    def _name(self, who: Optional[str]) -> Named:
        n = self._body(who) if who else None
        v = Named(getattr(n, "name", None) or "Покупатель")
        v.female = getattr(n, "g", "m") == "f"
        return v

    def say(self, who: Optional[str], text: str, sec: float = 3.5) -> None:
        if who and text and hasattr(self.sim, "npc_say"):
            self.sim.npc_say(who, text, sec)

    def _colleague(self, place: str) -> Optional[str]:
        L = [n for n in self._everybody() if getattr(n, "work", None) == place and getattr(n, "age", 30) >= 18]
        near = [n for n in L if self._home(n) == place and not getattr(n, "asleep", False)]
        return f"n:{self.rng.choice(near).id}" if near else None

    # -- ranks and demand -----------------------------------------------------------------------------
    def rank(self, w: str, job: str) -> int:
        n = self.rec.get(w, {}).get(job, {}).get("n", 0)
        return sum(n >= need for need in self.wages["rankXpShifts"])

    def demand(self, job: str) -> float:
        """The need of the day: the same for everybody, less when many have already worked there."""
        d, day = self.wages["demand"], self._day()
        u = zlib.crc32(f"{day}:{job}".encode()) % 1000 / 999
        return round(clamp(d["min"] + (d["max"] - d["min"]) * u - 0.015 * self.load.get(job, 0), d["min"], d["max"]), 2)

    def _day(self) -> int:
        day = int(getattr(self.sim.clock, "abs_hours", 0.0) // 24)
        if self.load.get("day") != day:
            self.load = {"day": day}
        return day

    def _open(self, job: str, place: str) -> tuple[bool, list[int]]:
        j, h = self.jobs[job], float(self.sim.clock.hour)
        a, b = j.get("hours", (0, 24) if place in self.pois else self._hours(place, job))
        t = h + 24 if h < b - 24 else h
        if self.fair and place in self.fair.pois and not self.fair.active:
            return False, [int(a), int(b)]
        return a <= t < b - (1 if (a, b) != (0, 24) else 0), [int(a), int(b)]

    def _hours(self, place: str, job: str) -> tuple[float, float]:
        from .objects import hours_of
        if place in self.units:                             # the hours of its door
            return self.sim.doors.hours(place)
        a, b = self.b.get(place, {}).get("hours") or hours_of(place)
        s = getattr(getattr(self.sim, "economy", None), "shops", {}).get(place)
        if s and "open" in s:
            a, b = max(a, s["open"][0]), min(b, s["open"][1])
        return a, b

    def _here(self, w: str, place: str) -> bool:
        b = player_body(self.sim, w)
        if b is None:
            return False
        if place in self.b:
            q = self.b[place]
            return self._where(b.x, b.y, b.z) == place or math.hypot(b.x - q["x"], b.z - q["z"]) <= max(q.get("w", 8), q.get("d", 8)) / 2 + 5
        if place in self.units and self._room(b.x, b.y, b.z) == place:
            return True
        p = self.pois.get(place) or self.units.get(place)
        return bool(p) and math.hypot(b.x - p["x"], b.z - p["z"]) <= max(START_R, p.get("r", 6) + 4)

    def tired(self, w: str) -> float:
        v = getattr(self.sim, "vitals", None)
        try:
            return clamp(float(v.reward_mult(w[2:])), 0.0, 1.0) if v is not None else 1.0
        except Exception:                                   # noqa: BLE001 - a missing record must not stop the payday
            log.exception("vitals of %s", w)
            return 1.0

    def today(self, w: str) -> int:
        return int(getattr(getattr(self.sim, "economy", None), "worked_today", {}).get(w, 0))

    # -- messages --------------------------------------------------------------------------------------
    def send(self, w: str, what: str, **k: Any) -> None:
        self.bus.push(("player", w), {"type": "job", "what": what, **k})

    def toast(self, w: str, text: str, kind: str = "warn") -> None:
        self.bus.push(("player", w), {"type": "toast", "text": text, "kind": kind})

    def board(self, w: str, only: Optional[str] = None) -> dict:
        out, work = [], getattr(self.sim, "work", None)
        if work is not None:
            work.build()
        for k, j in self.jobs.items():
            m = self.wages["playerJobs"][k]
            r, n, need = self.rank(w, k), self.rec.get(w, {}).get(k, {}), self.wages["rankXpShifts"]
            place = self.place_for(w, k, only)
            opened, hours = self._open(k, place)
            x, z = self.at(place)
            per = m["perHour"] * self.wages["ranks"][r - 1] * self.demand(k)
            out.append({"id": k, "title": m["title"], "icon": j["icon"], "place": place, "placeName": self.place_name(place), "places": len(self.where[k]), "x": round(x, 1), "z": round(z, 1), "does": j["does"],
                        "rank": r, "rankTitle": j["ranks"][r - 1], "ranks": j["ranks"], "shifts": n.get("n", 0), "next": need[r] if r < len(need) else None, "best": n.get("best", 0),
                        "perHour": round(per), "shiftPay": round(per * PLAN_SEC / self.hour_sec), "tips": m["tips"] > 0, "demand": self.demand(k), "hours": hours, "open": opened,
                        "here": self._here(w, place), "service": m["payer"] == "city", "easy": k in EASY, "worker": work.worker(place, k) if work is not None else None, "tasks": [{"title": t["title"], "rank": t.get("rank", 1)} for t in self._tasks(j, place)]})
        cabs = getattr(getattr(self.sim, "transport", None), "taxis", None)
        row = cabs.board_row(w, self) if cabs is not None and only is None else None
        if row:
            out.append(row)
        return {"jobs": out, "place": only, "today": self.today(w), "max": self.wages["maxGameMinutesPerDay"], "busy": w in self.runs}

    def shift_pay(self, job: str, w: str) -> int:
        return round(self.wages["playerJobs"][job]["perHour"] * self.wages["ranks"][self.rank(w, job) - 1] * self.demand(job) * PLAN_SEC / self.hour_sec)

    def _view(self, w: str) -> None:
        run = self.runs.get(w)
        if not run:
            return self.send(w, "none")
        t, now, j = run["task"], self.now(), self.jobs[run["job"]]
        k = t["k"]
        s, q = t["steps"][k], self._target(run)
        hide = bool(s.get("find") and run["rank"] >= 2 and q and q.get("who"))
        step = {"i": k + 1, "n": len(t["steps"]), "title": t["title"], "text": self._text(s["t"], t), "near": run["near"], "mini": s.get("do"), "find": hide, "wait": self._waiting(run)}
        if q and not hide:
            step["target"] = {"x": round(q["x"], 2), "y": round(q["y"], 2), "z": round(q["z"], 2), "label": q.get("label") or t["title"]}
        m = {"job": run["job"], "title": self.wages["playerJobs"][run["job"]]["title"], "icon": j["icon"], "rank": run["rank"], "rankTitle": j["ranks"][run["rank"] - 1], "left": round(max(0, run["limit"] - (now - run["t0"]))),
             "done": round(min(1, run["par"] / PLAN_SEC), 3), "goal": 1, "wear": run["wear"], "step": step, "streak": run["streak"], "tasks": len(run["log"])}
        if t.get("client") or t.get("pet"):
            who = t.get("client") or t["pet"]
            m["client"] = {"id": who, "name": str(self._name(who)), "says": t["says"], "left": round(max(0, t["patience"] - (now - t["t0"]))) if t.get("client") else None, "max": round(t["patience"])}
        if t.get("order") and run["rank"] >= 3 and k > 0:   # by heart from now on
            m["client"]["says"] = ""
        elif t.get("order"):
            m["order"] = [next(i.get("s", i["n"]) for i in self.doc["sets"][t["order"]["set"]] if i["id"] == g) for g in t["order"]["want"]]
        self.send(w, "shift", **m)
        self._beacon(w, None if hide or q is None else q, s, t)

    def _beacon(self, w: str, q: Optional[dict], s: Optional[dict] = None, t: Optional[dict] = None) -> None:
        """The spot of the step in the world of this player: glow, prompt for E / the big button, and the thing lying there."""
        if q is None or q.get("who"):
            m: dict = {"gone": True}
        else:
            m = {"gone": False, "x": round(q["x"], 2), "y": round(q["y"], 2), "z": round(q["z"], 2), "rotY": 0, "label": self._text(s["t"], t).split(":")[0], "hint": "Работа", "kind": "job", "dyn": "spot"}
            if s.get("thing") and q.get("prop"):
                m.update(dyn="pickup", item=s["thing"])
        if m != self._shown.get(w):
            self._shown[w] = m
            self.bus.push(("player", w), {"type": "object", "id": "q:job", **m})

    # -- commands --------------------------------------------------------------------------------------
    def handle(self, pid: Any, d: dict) -> None:
        w, cmd = norm(pid), d.get("cmd")
        if cmd == "board":
            self.send(w, "board", **self.board(w))
            if w in self.runs:
                self._view(w)
        elif cmd == "start" and isinstance(d.get("id"), str):
            err = self.start(w, d["id"])
            if err:
                self.toast(w, err)
        elif w not in self.runs:
            self.send(w, "none")
        elif cmd == "act":
            self.act(w)
        elif cmd == "answer":
            self.answer(w, d.get("n"), d.get("a"))
        elif cmd == "wear":
            self.dress(w, bool(d.get("on")))
            self._view(w)
        elif cmd == "stop":
            self.finish(w, "вы закончили раньше")

    def use(self, pid: Any, iid: str, work: bool = False) -> bool:
        """`use`, `talk` (n:<id>) and `work` (work=True) of a player. True = it belonged to his job and was answered here."""
        w, run = norm(pid), self.runs.get(norm(pid))
        if iid == "q:job":
            if run:
                self.act(w)
            return True
        if run:
            q, t = self._target(run), run["task"]
            if q and (q.get("id") == iid or iid.startswith("n:") and t["steps"][t["k"]].get("find")):
                self.act(w)
                return True
            return False
        it = self.sim.slots.interact(iid) or {}
        tags = it.get("tags") or ()
        if "work" not in tags or iid in ("pub_hall/reception_desk_1", "pub_hall/mayor_desk"):
            return False
        if not work and (it.get("kind") != "work" or not any(t.startswith("job:") for t in tags)):
            return False                                    # the shop window, the town hall and the garden beds come first
        place = self._unit(it.get("b"), iid) or next((p for p in dict.fromkeys(p for L in self.where.values() for p in L) if p in self.pois and math.hypot(self.pois[p]["x"] - it["x"], self.pois[p]["z"] - it["z"]) < self.pois[p].get("r", 8) + 8), None)
        if "farm" in it["tags"]:
            place = "pub_farm"
        if not any(place in L for L in self.where.values()):
            return False
        self.send(w, "board", **self.board(w, place))
        return True

    def start(self, w: str, job: str) -> Optional[str]:
        if job not in self.jobs:
            return "Такой работы нет"
        if w in self.runs:
            return "Вы уже на смене"
        body, place = player_body(self.sim, w), self.place_for(w, job)
        if body is None:
            return "Сначала войдите в город"
        opened, hours = self._open(job, place)
        if not opened:
            return f"Смены идут с {hours[0]} до {hours[1] % 24 or 24} часов"
        if not self._here(w, place):
            return f"Подойдите к месту работы: {self.place_name(place)}"
        if self.today(w) >= self.wages["maxGameMinutesPerDay"]:
            return "На сегодня хватит: вы отработали полный день. Следующая смена завтра"
        if self.tired(w) <= 0.62 and job not in EASY:
            return self.sim.vitals.weary(w[2:], "выходите на смену")
        now = self.now()
        run = self.runs[w] = {"w": w, "job": job, "place": place, "rank": self.rank(w, job), "op": f"shift:{w}:{int(self.wall() * 1000)}", "t0": now, "limit": self.wages["shiftRealMinutes"][1] * 60.0, "par": 0.0,
                              "task": None, "used": [], "clients": [], "log": [], "streak": 0, "top": 0, "near": False, "mini": None, "busy": None, "wear": False, "demand": self.demand(job), "seen": now, "last": None, "carry": None, "kind": []}
        self.dress(w, True)
        if not self._next(run):
            self.runs.pop(w)
            self.dress(w, False, run)
            return "Сейчас здесь нет дел, загляните чуть позже"
        self.load[job] = self.load.get(job, 0) + 1
        self.bus.emit("work_started", who=w, building=place, station=job)
        self.say(self._colleague(place), self.rng.choice(self.jobs[job]["cheer"]))
        self._view(w)
        return None

    def dress(self, w: str, on: bool, run: Optional[dict] = None) -> None:
        run = run or self.runs.get(w)
        b = player_body(self.sim, w)
        if run is None or b is None or on == run["wear"]:
            return
        cur = getattr(b, "outfit", None)
        if on:
            if not isinstance(cur, dict):
                return
            run["own"], run["uniform"] = cur, {**cur, **self.jobs[run["job"]]["wear"]}
            b.outfit = run["uniform"]
        elif cur == run.get("uniform"):                     # nobody changed the clothes in the meantime
            b.outfit = run["own"]
        run["wear"] = on
        self.bus.push("all", {"type": "outfit", "id": w, "outfit": b.outfit})

    # -- tasks -----------------------------------------------------------------------------------------
    def _text(self, t: str, task: dict) -> str:
        return t.format_map(task["vars"])

    def _next(self, run: dict) -> bool:
        """Prepares the next task; False when the world offers none now."""
        job = self.jobs[run["job"]]
        fit = self._tasks(job, run["place"])
        L = [i for i, t in enumerate(job["tasks"]) if t.get("rank", 1) <= run["rank"] and t in fit]
        self.rng.shuffle(L)
        L.sort(key=lambda i: run["kind"].count(i) + job["tasks"][i].get("spare", 0))      # spare = work without a customer, for the quiet hours
        if run["kind"] and len(L) > 1 and L[0] == run["kind"][-1]:
            L[0], L[1] = L[1], L[0]
        rest = run["limit"] - (self.now() - run["t0"])
        for i in L:
            task = self._task(run, job["tasks"][i])
            if task and task["par"] * 1.15 > rest and run["log"]:    # no work that cannot be finished in time
                task = None
            if task:
                run["task"], run["near"], run["mini"], run["busy"] = task, False, None, None
                run["kind"].append(i)
                if task.get("client"):
                    run["clients"].append(task["client"])
                    self._summon(run, task)
                    self.say(task["client"], task["says"], 5)
                elif task.get("pet"):
                    run["clients"].append(task["pet"])
                    p = self._body(task["pet"])
                    if hasattr(self.sim, "order") and p is not None and getattr(p, "leashed", None) is None and not getattr(p, "order_", None):
                        self.sim.order(task["pet"], "goto", x=p.x, y=p.y, z=p.z, hours=0.8)
                self._enter(run)
                return True
        return False

    def _task(self, run: dict, tpl: dict) -> Optional[dict]:
        sel = " ".join(s["at"] for s in tpl["steps"])
        t: dict = {"title": tpl["title"], "k": 0, "q": [], "t0": self.now(), "at": self.now(), "says": "", "houses": [], "vars": Vars(), "spots": [], "steps": tpl["steps"], "par": 0.0}
        ax, az = self.at(run["place"])
        last = run["last"] or {"x": ax, "z": az}
        if "@client" in sel:
            t["client"] = self._client(run, any("follow" in q for q in tpl["steps"]))
            if not t["client"]:
                return None
        if "@pet" in sel:
            t["pet"] = self._pet(run)
            if not t["pet"]:
                return None
        need = max((n for n, k in ((3, "h3:"), (2, "h2:"), (1, "h:")) if k in sel), default=0)
        if need:
            inside = any(x.startswith("h:") and not x.endswith("mailbox") for x in sel.split())
            t["houses"] = self._houses(run, (last["x"], last["z"]) if inside else (ax, az), need)
            if len(t["houses"]) < need:
                return None
        v = t["vars"]
        if t.get("client"):
            v["cl"] = self._name(t["client"])
            v["а"] = "а" if v["cl"].female else ""
        if t.get("pet"):
            v["pet"] = self._name(t["pet"])
        for k, h in zip(("addr", "addr2", "addr3"), t["houses"]):
            v[k] = self.b[h].get("address") or f"дом {self.b[h].get('number')}"
        if tpl.get("order"):
            o = tpl["order"]
            a, b = o["n"]
            t["order"] = {"set": o["set"], "want": self.minis.goods(o["set"], min(b, a + run["rank"] // 2))}
            names = [next(i["n"] for i in self.doc["sets"][o["set"]] if i["id"] == g) for g in t["order"]["want"]]
            v["order"] = ", ".join(names[:-1]) + " и " + names[-1] if len(names) > 1 else names[0]
            v["Order"] = v["order"][:1].upper() + v["order"][1:]
        if t.get("client") and tpl.get("say"):
            t["says"] = self._text(self.rng.choice(tpl["say"]), t)
        used = list(run["used"])
        for s in tpl["steps"]:
            q = self.spot(s["at"], run, t, last)
            if q is None:
                run["used"] = used
                return None
            if not q.get("who"):
                run["used"].append(q["id"])
                if q["b"] and q["b"] not in t["houses"] and not self._may_enter(run["w"], q["b"]):
                    run["used"] = used
                    return None
            p = self._pos(q) or last
            par = self._way(last, p, t["houses"]) / WALK + 1.2 + (self._norm(s, run["rank"], t) if s.get("do") else s.get("sec", 2))
            t["spots"].append(q)
            t["par"] += par
            last = p if not q.get("who") else {**p, "id": q["who"]}
        run["used"] += t["houses"]
        t["patience"] = max(45.0, t["par"] * 1.7 + 12)
        for h in t["houses"]:
            if any(q.get("b") == h for q in t["spots"]) and not self._may_enter(run["w"], h):
                self.sim.doors.grant_guest(run["w"], h, self.sim.clock.abs_hours + 3.0, "job")
                run.setdefault("guest", []).append(h)
        return t

    def _way(self, a: dict, b: dict, access: list) -> float:
        """Metres to walk, round the walls and up the stairs."""
        d, nav = math.hypot(a["x"] - b["x"], a["z"] - b["z"]), getattr(self.sim, "nav", None)
        if d < 2.5 and abs(a.get("y", 0) - b["y"]) < 1 or nav is None:
            return d
        key = tuple(round(v) for v in (a["x"], a.get("y", 0.0), a["z"], b["x"], b["y"], b["z"]))
        if key not in self._ways:                            # furniture stands still: colleagues walk the same ways
            if len(self._ways) > 20000:
                self._ways.clear()
            way = nav.find((a["x"], a.get("y", 0.0), a["z"]), (b["x"], b["y"], b["z"]), {*access, *self.blocks})
            self._ways[key] = d * DETOUR if not way else sum(math.dist(p[:3], q[:3]) for p, q in zip(way, way[1:]))
        return self._ways[key]

    def _norm(self, s: dict, rank: int, t: dict) -> float:
        st = self.rng.getstate()
        sec = self.minis.make(s, rank, t.get("order"))[2]
        self.rng.setstate(st)
        return sec

    def _may_enter(self, w: str, b: str) -> bool:
        d = getattr(self.sim, "doors", None)
        return d is None or d.can_enter(w, b)

    def _pos(self, q: dict) -> Optional[dict]:
        if not q.get("who"):
            return q
        n = self._body(q["who"])
        if n is None:
            return None
        return {**q, "x": n.x, "y": n.y, "z": n.z, "b": self._where(n.x, n.y, n.z), "label": getattr(n, "name", ""), "id": q["who"]}

    def _target(self, run: dict) -> Optional[dict]:
        t = run["task"]
        return self._pos(t["spots"][t["k"]])

    def _waiting(self, run: dict) -> bool:
        """The customer is still on the way to the counter."""
        t = run["task"]
        s = t["steps"][t["k"]]
        if not t.get("client") or not (s.get("person") or s.get("with")):
            return False
        n, q = self._body(t["client"]), t["spots"][t["k"]]
        if s.get("with"):                                    # the guest lags behind on the walk
            b = player_body(self.sim, run["w"])
            return n is not None and b is not None and self.now() - t["at"] < 25 and t.get("waited", 0) < WAIT and math.hypot(n.x - b.x, n.z - b.z) > 9
        return n is not None and self.now() - t["t0"] < 25 and t.get("waited", 0) < WAIT and (abs(n.y - q["y"]) > 1.6 or math.hypot(n.x - q["x"], n.z - q["z"]) > 6.5)

    def _near(self, w: str, q: Optional[dict], slack: float = 0.0) -> bool:
        b = player_body(self.sim, w)
        if b is None or q is None or abs(b.y - q["y"]) > REACH_Y:
            return False
        if math.hypot(b.x - q["x"], b.z - q["z"]) > (REACH_WHO if q.get("who") else REACH) + slack:
            return False
        return self._where(b.x, b.y, b.z) == q["b"]

    def _enter(self, run: dict) -> None:
        run["near"] = self._near(run["w"], self._target(run)) and not self._waiting(run)

    # -- steps -----------------------------------------------------------------------------------------
    def act(self, w: str) -> None:
        run = self.runs[w]
        t = run["task"]
        s, q = t["steps"][t["k"]], self._target(run)
        if run["busy"] or q is None:
            return
        if not self._near(w, q, 0.3):
            other = self._stranger(w, t) if s.get("find") else None
            if other:                                        # handed to the wrong person
                t["miss"] = t.get("miss", 0) + 1
                self.say(other, self.rng.choice(("Это не мне.", "Я ничего не просил" + ("а" if getattr(self._body(other), "g", "m") == "f" else "") + ".", "Вы меня с кем-то путаете.")))
                return self.send(w, "step", q=0.0, text=f"{self._name(other)}: не тот человек")
            return self.toast(w, "Подойдите ближе")
        if self._waiting(run):
            return self.toast(w, f"{self._name(t['client'])} уже идёт", "info")
        b, now = player_body(self.sim, w), self.now()
        b.rot = q["rot"] if "rot" in q else math.atan2(q["x"] - b.x, q["z"] - b.z)
        n = self._body(t["client"]) if t.get("client") and q.get("who") else None
        if n is not None and hasattr(n, "face_to") and not getattr(n, "seated", None):
            n.face_to(b.x, b.z)
        if s.get("do"):
            if run["mini"] is not None:
                run["mini"]["again"] = True                  # opened anew: the old riddle is void
            pub, sec, par, least = self.minis.make(s, run["rank"], t.get("order"))
            run["serial"] = run.get("serial", 0) + 1
            run["tries"] = run.get("tries", 0) + 1
            run["mini"] = {"n": run["serial"], "kind": s["do"], "secret": sec, "t0": now, "least": least, "par": par}
            self._animate(w, s, 90.0)
            self.send(w, "mini", n=run["serial"], kind=s["do"], title=self._text(s["t"], t).split(":")[0], label=self._text(s.get("label", ""), t), **pub)
        else:
            run["busy"] = now + s.get("sec", 2)
            self._animate(w, s, s.get("sec", 2))
            self.send(w, "busy", sec=s.get("sec", 2), text=self._text(s["t"], t))

    def _stranger(self, w: str, t: dict) -> Optional[str]:
        b = player_body(self.sim, w)
        c = [(math.hypot(n.x - b.x, n.z - b.z), n.id) for n in self._everybody() if f"n:{n.id}" != t.get("client") and abs(n.y - b.y) < 1.2]
        d = min(c, default=(9, ""))
        return f"n:{d[1]}" if d[0] < 2.0 else None

    def answer(self, w: str, n: Any, a: Any) -> None:
        run = self.runs[w]
        m = run["mini"]
        if not m or n != m["n"]:
            return
        elapsed = self.now() - m["t0"]
        q = Minis.score(m["kind"], m["secret"], a, elapsed * 1000)
        run["mini"] = None
        if not self._near(w, self._target(run), 0.6):
            self._still(w)
            return self.toast(w, "Вы отошли, начните ещё раз")
        if q is None or elapsed < m["least"]:                # nobody is that fast
            run["fast"] = run.get("fast", 0) + int(q is not None and q > 0.5)
            q = 0.0
        else:
            Watch.note(self.watch.setdefault(w, {}), m["kind"], elapsed, m["par"], Minis.aim(m["kind"], m["secret"], a) if q > 0 else [])
        q *= max(0.6, 1 - 0.12 * (run.get("tries", 1) - 1))
        self._done(run, clamp(q, 0, 1))

    def _done(self, run: dict, q: float) -> None:
        w, t = run["w"], run["task"]
        s, spot, job = t["steps"][t["k"]], t["spots"][t["k"]], self.jobs[run["job"]]
        run["tries"], run["busy"] = 0, None
        self._still(w)
        if q < 0.3 and not t.get("redo"):                    # spoiled: once per task it may be done anew
            t["redo"] = True
            t["q"].append(0.35)
            return self.send(w, "step", q=q, text="Испорчено, попробуйте ещё раз")
        if s.get("do"):                                      # plain actions cannot be done badly and say nothing about the skill
            t["q"].append(q)
        b = player_body(self.sim, w)
        if s.get("drop") and run["carry"] and b is not None:
            if b.carry == run["carry"]:
                b.carry = None
            run["carry"] = None
        if s.get("carry") and b is not None and not b.carry:
            b.carry = run["carry"] = s["carry"]
        self._effect(run, s, spot, q)
        if s.get("follow") and t.get("client") and hasattr(self.sim, "order"):
            t["called"], t["led"], t["again"] = self.sim.order(t["client"], "follow", who=w, hours=1.6, label="Идёт на экскурсию"), True, self.now() + 3.0
        t["k"] += 1
        t["at"] = self.now()
        run["last"] = self._pos(spot) or run["last"]
        self.send(w, "step", q=round(q, 2), text="Отлично!" if q >= 0.9 else "Хорошо" if q >= 0.65 else "Сойдёт" if q >= 0.4 else "Неважно вышло")
        if t["k"] < len(t["steps"]):
            self._enter(run)
            return self._view(w)
        self._close_task(run)
        if run["par"] >= PLAN_SEC or self.now() - run["t0"] >= run["limit"]:
            return self.finish(w, "все дела сделаны")
        if not self._next(run):
            return self.finish(w, "все дела сделаны" if run["par"] >= PLAN_SEC * 0.6 else "дела закончились")      # the rest of the time is too short for one more
        if self.rng.random() < 0.35:
            self.say(self._colleague(run["place"]), self.rng.choice(job["cheer"]))
        self._view(w)

    def _effect(self, run: dict, s: dict, spot: dict, q: float) -> None:
        fx, w, oid = s.get("fx"), run["w"], spot.get("id")
        if not fx or q < 0.3:
            return
        ev, ob = getattr(self.sim, "events", None), self.sim.objects
        if fx in ("repair", "light") and ev is not None and oid in getattr(ev, "broken", {}):
            ev.repair(oid, by=w)
        elif fx == "light":
            ob.set(oid, on=True)
        elif fx == "water":
            ob.set(oid, watered=round(self.sim.clock.abs_hours, 2))
        self.bus.emit("service", who=w, service=run["job"], id=oid, place=run["place"], x=spot.get("x"), z=spot.get("z"))

    def _close_task(self, run: dict) -> None:
        w, t = run["w"], run["task"]
        q = sum(t["q"] or [1.0]) / max(1, len(t["q"])) - 0.12 * t.get("miss", 0)
        late = bool(t.get("client")) and self.now() - t["t0"] > t["patience"]
        q = clamp(q * (0.6 if late else 1), 0, 1)
        run["log"].append({"title": t["title"], "q": round(q, 3), "par": t["par"], "tip": 0.0 if late or not t.get("client") or q < 0.55 else q, "client": bool(t.get("client"))})
        run["par"] += t["par"]
        run["streak"] = run["streak"] + 1 if q >= 0.75 else 0
        run["top"] = max(run["top"], run["streak"])
        if t.get("client"):
            self._release(t)
            kind = "late" if late else "happy" if q >= 0.6 else "ok"
            self.say(t["client"], self.rng.choice(self.doc[CLIENT_TEXT[kind]]))
            rel = getattr(self.sim, "relations", None)
            if rel is not None and (q >= 0.8 or late):
                rel.change(w, t["client"], -1 if late else 1, "работа")
        self.bus.emit("work_progress", who=w, building=run["place"], station=run["job"], minutes=self._minutes(run))

    # -- the end ----------------------------------------------------------------------------------------
    def _minutes(self, run: dict) -> float:
        """Paid game minutes: never more than the time that really passed, never more than the work that was done."""
        return min(self.now() - run["t0"], run["par"], run["limit"]) / self.hour_sec * 60

    @staticmethod
    def quality(accuracy: float, pace: float, wear: bool) -> float:
        return (0.25 + 0.9 * accuracy) * clamp(0.6 + 0.4 * pace, 0.8, 1.12) + (0.03 if wear else 0)

    def finish(self, w: str, reason: str) -> None:
        run = self.runs.pop(w, None)
        if run is None:
            return
        self._release(run["task"])
        if run["task"] and run["task"]["k"] < len(run["task"]["steps"]):
            self._part(run)
        b = player_body(self.sim, w)
        if b is not None and run["carry"] and b.carry == run["carry"]:
            b.carry = None
        self._still(w)
        wear = run["wear"]
        self.dress(w, False, run)
        for h in run.get("guest", ()):
            if self.sim.doors.guests.get((w, h), {}).get("by") == "job" and self._where(b.x, b.y, b.z) != h if b is not None else True:
                self.sim.doors.revoke(w, h)
        self._beacon(w, None)
        job, L, rank = self.jobs[run["job"]], run["log"], run["rank"]
        real, minutes = max(1.0, self.now() - run["t0"]), self._minutes(run)
        acc = sum(x["q"] * x["par"] for x in L) / run["par"] if L else 0.0
        pace, tips = run["par"] / real, [x["tip"] for x in L if x["client"]]
        out: dict = {"job": run["job"], "title": self.wages["playerJobs"][run["job"]]["title"], "icon": job["icon"], "reason": reason, "tasks": [{"title": x["title"], "q": x["q"]} for x in L], "accuracy": round(acc, 2),
                     "pace": round(pace, 2), "streak": run["top"], "wear": wear, "minutes": round(minutes), "demand": run["demand"], "pay": 0, "tips": 0, "tax": 0, "net": 0, "capped": False}
        if L and acc >= 0.2:
            tired, eco = self.tired(w), self.sim.economy
            fair, why = Watch.close(self.watch.setdefault(w, {}), run.get("fast", 0))
            if fair < 1 and why:
                self._flag(w, f"{run['job']}: {', '.join(why)}, оплата {fair:.0%}")
            out["watched"] = fair < 1
            had = float(eco.worked_today.get(w, 0))
            r = eco.pay_shift(w, run["job"], minutes=minutes, quality=fair * self.quality(acc, pace, wear), rank=rank, demand=run["demand"], tip=fair * (sum(tips) / len(tips) if tips else (acc if not any(x["client"] for x in L) else 0.0)),
                                           tired=tired, op=run["op"])
            if r:
                out.update({k: r[k] for k in ("pay", "tips", "tax", "net", "capped")})
                out["tired"] = tired < 0.97
                if not r.get("dup") and getattr(eco, "living", None) is not None:
                    out.update(debt=r.get("debt", 0), lunch=r["net"] > 0 and eco.living.lunch(w))
                real_min = max(0.0, float(eco.worked_today.get(w, 0)) - had) * self.hour_sec / 3600      # only what counted for the day
                xp = int(round(real_min * self.xp_min * clamp(acc * 1.1, 0, 1) * fair))
                if xp > 0 and not r.get("dup") and eco.reward(w, xp=xp, why="опыт за смену", op=run["op"] + ":xp"):
                    out["xp"] = xp
                rec = self.rec.setdefault(w, {}).setdefault(run["job"], {"n": 0, "best": 0})
                if acc >= 0.5 and run["par"] >= PLAN_SEC * 0.5:
                    rec["n"] += 1
                rec["best"] = max(rec["best"], r["net"])
            else:
                out["error"] = r["error"]
        else:
            out["error"] = "Ни одного дела до конца, платить не за что" if not L else "Работу пришлось переделывать, смену не засчитали"
        now_rank = self.rank(w, run["job"])
        need = self.wages["rankXpShifts"]
        out.update(rank=now_rank, rankTitle=job["ranks"][now_rank - 1], rankUp=now_rank > rank, shifts=self.rec.get(w, {}).get(run["job"], {}).get("n", 0), next=need[now_rank] if now_rank < len(need) else None)
        if now_rank > rank:
            out["news"] = [t["title"] for t in self._tasks(job, run["place"]) if rank < t.get("rank", 1) <= now_rank]
        mate = self._colleague(run["place"])
        if mate and L:
            line = "Отличная смена, приходите ещё!" if acc >= 0.8 else "Для начала неплохо." if acc >= 0.5 else "Ничего, завтра получится лучше."
            self.say(mate, line, 4)
            out["says"] = {"name": str(self._name(mate)), "id": mate, "text": line}
            rel = getattr(self.sim, "relations", None)
            if rel is not None and acc >= 0.7:
                rel.change(w, mate, 1, "вместе на смене")
        v = getattr(self.sim, "vitals", None)
        if v is not None and b is not None and job.get("heavy") and L:
            v.apply(w[2:], {"energy": -4, "hygiene": -4})
        self.bus.emit("worked", who=w, building=run["place"], station=run["job"], minutes=round(minutes, 1), pay=0, net=out["net"], final=True)
        self.bus.emit("shift_done", who=w, job=run["job"], rank=now_rank, accuracy=round(acc, 3), minutes=round(minutes, 1))
        self.send(w, "end", **out)

    def _flag(self, w: str, text: str) -> None:
        fn = getattr(self.sim.economy, "flag", None)
        if fn:
            fn(w, "job_pattern", text)
        log.warning("job pattern of %s: %s", w, text)

    # -- animation ---------------------------------------------------------------------------------------
    def _ctl(self, w: str) -> Any:
        c = getattr(self.host, "ctl", None)
        return None if c is None else c.get(int(w[2:]) if w[2:].isdigit() else w[2:])

    def _animate(self, w: str, s: dict, sec: float) -> None:
        b, ctl = player_body(self.sim, w), self._ctl(w)
        if ctl is not None:
            self.host.start(b.pid, ctl, b, "job", s.get("a", "examine"), sec, None, s.get("p"), loop=True, label="")
        else:
            b.anim, b.prop = s.get("a", "examine"), s.get("p")

    def _still(self, w: str) -> None:
        b, ctl = player_body(self.sim, w), self._ctl(w)
        if b is None or ctl is not None and (ctl.act is None or ctl.act.kind != "job"):
            return
        if ctl is not None:
            self.host.cancel(ctl, b)
            self.bus.push(("player", w), {"type": "act", "anim": "idle", "prop": None, "sec": 0, "loop": False, "label": ""})
        b.anim, b.prop = "idle", None

    # -- time --------------------------------------------------------------------------------------------
    def tick(self, dt: float) -> None:
        self._t += dt
        if self._t < 0.2:
            return
        self._t = 0.0
        now = self.now()
        for w, run in list(self.runs.items()):
            b = player_body(self.sim, w)
            if b is not None and getattr(b, "online", True):
                run["seen"] = now
            elif now - run["seen"] > GRACE:
                self.finish(w, "вы вышли из города")
                continue
            else:
                continue
            t = run["task"]
            q = self._target(run)
            if now - run["t0"] >= run["limit"]:
                self.finish(w, "время смены вышло")
                continue
            doors = now >= run.get("doors", 0)                   # doors change seldom: looked at once a second
            if doors:
                run["doors"] = now + 1.0
            if q is None or doors and q.get("who") and q["b"] and not self._may_enter(w, q["b"]):      # left the town or went home
                self._skip(run)
                continue
            if doors and q.get("who") and q["who"] == t.get("client") and not t.get("led") and (
                    now - t["t0"] > t["patience"] and math.hypot(q["x"] - b.x, q["z"] - b.z) > GONE or "met" in t and math.hypot(q["x"] - t["met"][0], q["z"] - t["met"][1]) > AWAY):
                self.toast(w, f"{self._name(t['client'])}: пора идти, дождаться не получилось", "info")
                self._skip(run)
                continue
            if doors and q["b"] and q["b"] not in t["houses"] and not q.get("who") and not self._may_enter(w, q["b"]) and self._where(b.x, b.y, b.z) != q["b"]:
                self.finish(w, "здание закрылось")
                continue
            run.setdefault("t", now)
            n = self._body(t["client"]) if t.get("client") and not t.get("called") else None
            if n is not None and "from" in t and math.hypot(n.x - t["from"][0], n.z - t["from"][1]) > 3:
                self._summon(run, t, True)                       # was busy here and is about to go away: asked to wait
            elif t.get("called") and now >= t.get("again", 0):
                self._recall(run, t)
            near, late = self._near(w, q), self._waiting(run)
            if near and late and t.get("waited", 0) < WAIT:      # not his fault
                t["waited"] = t.get("waited", 0) + now - run["t"]
                t["par"] += now - run["t"]
            run["t"] = now
            near = near and not late
            if run["busy"]:
                if not self._near(w, q, 0.6):
                    run["busy"] = None
                    self._still(w)
                    self.send(w, "busy", sec=0, text="")
                elif now >= run["busy"]:
                    self._done(run, 1.0)
                    continue
            elif run["mini"] and not self._near(w, q, 0.9):
                run["mini"] = None
                self._still(w)
                self.send(w, "mini", n=0, kind="")
            find = t["steps"][t["k"]].get("find")
            if find and not near:
                near = self._stranger(w, t) is not None          # the button shows at anybody: whom to give it is the player's choice
            moved = q.get("who") and run.get("tx") and math.hypot(run["tx"][0] - q["x"], run["tx"][1] - q["z"]) > 1.5
            if near != run["near"] or moved or not run.get("tx") or self._waiting(run) != run.get("wait"):
                run["near"], run["tx"], run["wait"] = near, (q["x"], q["z"]), self._waiting(run)
                self._view(w)

    @staticmethod
    def _part(run: dict) -> None:
        t = run["task"]
        if t and t["k"] and t["q"]:
            par = t["par"] * t["k"] / len(t["steps"])
            run["log"].append({"title": t["title"], "q": round(sum(t["q"]) / len(t["q"]), 3), "par": par, "tip": 0.0, "client": False})
            run["par"] += par

    def _skip(self, run: dict) -> None:
        """The person has gone: the finished steps count, the rest does not."""
        t = run["task"]
        self._release(t)
        self._part(run)
        self._still(run["w"])
        if self._next(run):
            self._view(run["w"])
        else:
            self.finish(run["w"], "дела закончились")

    # -- save ---------------------------------------------------------------------------------------------
    def to_state(self) -> dict:
        """A running shift is kept as finished work: after a restart it is closed and paid once (the same operation id)."""
        now = self.now()
        runs = {w: {**{k: r[k] for k in ("w", "job", "place", "rank", "op", "limit", "par", "log", "top", "streak", "demand", "wear", "carry")}, "fast": r.get("fast", 0), "own": r.get("own"), "uniform": r.get("uniform"), "real": now - r["t0"], "guest": r.get("guest", [])} for w, r in self.runs.items()}
        return json.loads(json.dumps({"rec": self.rec, "load": self.load, "runs": runs, "watch": self.watch}))

    def load_state(self, st: Optional[dict]) -> None:
        st = st or {}
        self.rec, self.load = st.get("rec", {}), st.get("load", {"day": -1})
        self.pending, self.watch = st.get("runs", {}), st.get("watch", {})

    def resume(self, pid: Any) -> None:
        """After login: pays a shift that a restart has cut off, or shows the one that still runs."""
        w = norm(pid)
        self._shown.pop(w, None)
        r = self.pending.pop(w, None)
        if r and r["job"] in self.jobs and w not in self.runs:
            b = player_body(self.sim, w)
            if b is not None and r["wear"] and r.get("uniform") != getattr(b, "outfit", None):
                r["wear"] = False
            self.runs[w] = {**r, "t0": self.now() - r["real"], "seen": self.now(), "task": None, "near": False, "mini": None, "busy": None, "clients": [], "used": []}
            return self.finish(w, "связь с городом прерывалась")
        if w in self.runs:
            self._view(w)
