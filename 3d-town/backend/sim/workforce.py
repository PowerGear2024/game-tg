"""Bot workers: every workplace has somebody in its hours (CONTRACT §26). Owner: WORK. Numbers: economy.json `work`.

A post = (place, job). A player on it always comes first: the bot finishes the present customer (`handover`), leaves (`rest`) and is back within a
game hour after the player has gone. The bots are townspeople (sim.folk) and residents; this module says who, where and when, SIM moves them:
  duty(nid) -> None | {place, job, title, from, to, wear, state: work|handover|rest}     vacant() -> posts without a person
A post without a person is held by a nameless stand-in.
What bots earn goes to the governor's own purse once a game day: a share of what customers really paid in the shop (out of its till) and a small
fixed turnover of every post, together under a daily cap that grows with the town. In a player's own business the owner keeps the sales and pays
the wage of the bot, and that wage goes to the governor (see business.py). Without a governor the city budget gets it all.
C->S {type:'crew', cmd:'report'|'switch'|'offers', kind, on, page}     S->C {type:'crew', what:'report'|'offers', ...} see docs/ECONOMY.md
Emits: bot_shift(who, place, job, state)
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Optional

from .ledger import TABLE, Result, Store, fail, money_text, is_int, norm, ok, player_body

T = TABLE["work"]
JOBS = TABLE["wages"]["playerJobs"]
WEAR = {k: j.get("wear", {}) for k, j in json.loads((Path(__file__).resolve().parents[2] / "shared/careers.json").read_text(encoding="utf8"))["jobs"].items()}
EASY = tuple(T["easyJobs"])
# beginning of a townsperson's trade -> job
TRADES = {"бариста": "barista", "официант": "waiter", "пекар": "baker", "продав": "shop_assistant", "флорист": "florist", "автомех": "mechanic", "парикмах": "hairdresser",
          "электрик": "electrician", "сантех": "plumber", "библиотек": "librarian", "учител": "teacher_helper", "медс": "nurse", "медбрат": "nurse", "врач": "doctor_helper",
          "ветеринар": "vet_helper", "полицейск": "police_helper", "пожарн": "firefighter", "дворник": "street_cleaner", "почтальон": "postman", "курьер": "courier",
          "садовни": "gardener", "уличн": "musician", "фотограф": "photographer", "экскурсовод": "bus_guide", "водитель": "transport_driver", "киномех": "cinema_worker",
          "билет": "cinema_worker", "администратор гост": "hotel_helper", "рыбак": "fisher", "строител": "builder", "фонарщик": "lamplighter"}
EMPTY = {"cust": {}, "fix": {}, "biz": {}, "seen": {}}


class Workforce:
    MSG = "crew"

    def __init__(self, eco: Any) -> None:
        self.eco, self.sim, self.bus = eco, eco.sim, eco.bus
        self.s = Store(eco, "work", ("off", "days", "now", "set", "hired"))
        self.posts: dict[tuple[str, str], dict] = {}
        self.of: dict[str, tuple[tuple[str, str], int]] = {}      # person -> (post, half of the day)
        self.at: dict[str, list[dict]] = {}
        self.own: dict[str, tuple[float, float]] = {}
        self._n: Any = None
        self._gaps: Optional[list] = None                          # (place, job, half, from, to) without a person
        self._idle: list[str] = []
        self._acc = 0.0
        self._fair = False

    # -- posts and people -----------------------------------------------------------------
    @property
    def careers(self) -> Any:
        return getattr(self.sim, "careers", None)

    def _people(self) -> dict[str, Any]:
        folk = getattr(getattr(self.sim, "folk", None), "people", None) or {}
        npcs = getattr(self.sim, "npcs", None) or {}
        return {**(npcs if isinstance(npcs, dict) else {}), **folk}

    def build(self) -> None:
        c, people = self.careers, self._people()
        n = (id(c) if c is not None else 0, len(people))
        if n == self._n:
            return
        self._n, old = n, self.posts
        self.own = {}                                             # person -> his own hours from the townspeople's data
        for i, p in people.items():
            v = ((getattr(p, "data", None) or {}).get("schedule") or {}).get("work")
            if isinstance(v, (list, tuple)) and len(v) == 2 and 0 < v[1] - v[0] <= 12:
                self.own[i] = (float(v[0]), float(v[1]))
        where = c.where if c is not None else {k: [j["place"]] for k, j in JOBS.items()}
        self.posts, self.of, self.at = {}, {}, {}
        for job, places in where.items():
            for place in places:
                hours = c._open(job, place)[1] if c is not None else [9, 17]
                q = self.posts[place, job] = old.get((place, job)) or {"place": place, "job": job, "hours": hours, "state": "work", "until": 0.0, "people": [None, None]}
                q["people"] = [None, None]
                self.at.setdefault(place, []).append(q)
        spare = []
        first = lambda t: float((((getattr(t[1], "data", None) or {}).get("schedule") or {}).get("work") or (0,))[0])
        for i, p in sorted(people.items(), key=first):              # who starts earlier gets the first half of the day
            if (getattr(p, "age", 30) or 30) < 18:
                continue
            title = str((getattr(p, "data", None) or {}).get("job") or getattr(p, "job", None) or "").lower()
            job = next((j for t, j in TRADES.items() if title.startswith(t)), None)
            L = self.at.get(str(getattr(p, "work", None) or ""), ())
            post = (getattr(p, "data", None) or {}).get("post")
            if post:                                              # the squares: several trades share one place
                self._seat(i, [q for q in L if q["job"] == post])
                continue
            if not L:
                if job and not getattr(p, "work", None):
                    spare.append((i, job))
                continue
            fit = [q for q in L if q["job"] == job] + [q for q in L if q["job"] != job]
            self._seat(i, fit)
        for i, job in spare:                                      # people of the squares: no building, their own trade
            self._seat(i, [q for q in self.posts.values() if q["job"] == job and not (c is not None and q["place"] in c.b)])
        self._keep(people)

    # -- people without a workplace take the empty ones ---------------------------------------------
    def _keep(self, people: dict) -> None:
        """Those hired before keep their places; whoever can not (new data of the city) is let go. Then the empty places are counted."""
        folk = getattr(self.sim, "folk", None)
        for r in self.s.rows("hired"):
            i, p, q = r["id"], people.get(r["id"]), self.posts.get((r["place"], r["job"]))
            if p is None or getattr(p, "work", None) or q is None or q["people"][r["half"]] is not None:
                self.s.drop("hired", i)
                continue
            q["people"][r["half"]], self.of[i], self.own[i] = i, ((r["place"], r["job"]), r["half"]), (r["from"], r["to"])
        mine = {r["id"] for r in self.s.rows("hired")}
        for i, j in list((getattr(folk, "_changed", None) or {}).items()):
            if j and i in people and i not in mine and not getattr(people[i], "work", None):
                folk.assign(i, None)
        self._idle = sorted(i for i, p in people.items() if i not in self.of and 18 <= (getattr(p, "age", 0) or 0) < 65 and getattr(p, "home", None) is not None
                            and not getattr(p, "work", None) and isinstance(getattr(p, "data", None), dict) and p.data.get("role") != "street")
        self._gaps = None

    def _empty(self) -> list[tuple]:
        """First the places of a trade with nobody at all, then the hours when nobody would be in a shop."""
        out, lo, hi, long = [], *T["staffed"], T["longestShift"]
        busy: dict[str, list] = {}
        free: dict[str, list] = {}
        for q in self.posts.values():
            if not self._season(q["place"]):
                continue
            a, b = max(q["hours"][0], lo), min(q["hours"][1], hi)
            L = busy.setdefault(q["place"], [])
            for half, i in enumerate(q["people"]):
                if i is not None:
                    L.append(self._shift(q, half))
            if q["people"] == [None, None] and b - a >= 1:
                out.append((q["place"], q["job"], 0, a, min(b, a + long)))
                L.append((a, min(b, a + long)))
                free.setdefault(q["place"], []).append((q["job"], 1, a, b))
            elif None in q["people"]:
                free.setdefault(q["place"], []).append((q["job"], q["people"].index(None), a, b))
        for place, L in free.items():
            for job, half, a, b in L:
                t = a
                for x, y in sorted(busy[place]):
                    if x > t + 1:
                        break
                    t = max(t, y)
                end = min([b, t + long, *(x for x, _ in busy[place] if x > t + 1)])
                if end - t >= 1:
                    out.append((place, job, half, t, end))
                    busy[place].append((t, end))
        return out

    def _season(self, place: str) -> bool:
        fair = getattr(self.eco, "fair", None)
        return fair is None or place not in fair.pois or fair.active

    def _hire(self) -> None:
        """One person per step: he gets a new timetable. Counting the empty places is a step of its own."""
        folk, c = getattr(self.sim, "folk", None), self.careers
        if folk is None or c is None or not hasattr(folk, "assign"):
            return
        if self._gaps is None:
            for r in self.s.rows("hired"):
                if not self._season(r["place"]):
                    folk.assign(r["id"], None)
                    self.posts[r["place"], r["job"]]["people"][r["half"]] = None
                    self.of.pop(r["id"], None)
                    self.own.pop(r["id"], None)
                    self.s.drop("hired", r["id"])
                    self._idle.append(r["id"])
            self._gaps = self._empty()[::-1]
            return
        for _ in range(T["hiresPerStep"]):
            if not self._gaps or not self._idle:
                return
            place, job, half, a, b = self._gaps.pop()
            q = self.posts[place, job]
            if q["people"][half] is not None:
                continue
            x, z = c.at(place)
            L = [i for i in self._idle if folk.people[i].data.get("role") != "parent"] or (self._idle if half == 0 else [])     # parents stay with their children while it goes
            if not L:
                continue
            i = min(L, key=lambda i: (math.hypot(folk.people[i].home[0] - x, folk.people[i].home[2] - z), i))
            if folk.assign(i, place, "work", a, b):
                self._idle.remove(i)
                q["people"][half], self.of[i], self.own[i] = i, ((place, job), half), (float(a), float(b))
                self.s.put("hired", i, {"id": i, "place": place, "job": job, "half": half, "from": float(a), "to": float(b)})
                folk._duty(folk.people[i])

    def staff_now(self) -> None:
        """Hire everybody at once instead of a few per step (tests, tools)."""
        self.build()
        self._hire()
        while self._gaps and self._idle:
            n = len(self._gaps)
            self._hire()
            if len(self._gaps) == n:
                return

    def served(self, place: str, job: str) -> bool:
        """Is a player or a townsperson behind the counter?"""
        q = self.posts.get((place, job))
        return q is not None and ((place, job) in self._held() or q["state"] == "work" and self._wanted(q))

    def _seat(self, i: str, posts: list[dict]) -> None:
        for q in posts:
            for half in (0, 1):
                if q["people"][half] is None:
                    q["people"][half] = i
                    self.of[i] = ((q["place"], q["job"]), half)
                    return

    def _shift(self, q: dict, half: int) -> tuple[float, float]:
        """His own hours from the data; else two share the opening hours, and one alone works a usual day. The rest is the stand-in's."""
        if q["people"][half] in self.own:
            return self.own[q["people"][half]]
        a, b = q["hours"]
        if q["people"][1 - half] is None:
            return float(a), float(min(b, a + T["longestShift"]))
        return (float(a), (a + b) / 2) if half == 0 else ((a + b) / 2, float(b))

    def open(self, q: dict) -> bool:
        a, b = q["hours"]
        h = float(self.sim.clock.hour)
        return a <= (h + 24 if h < b - 24 else h) < b

    def person(self, q: dict) -> Optional[str]:
        h = float(self.sim.clock.hour)
        h = h + 24 if h < q["hours"][1] - 24 else h
        for half, i in enumerate(q["people"]):
            if i is not None:
                a, b = self._shift(q, half)
                if a <= h < b:
                    return i
        return None

    def duty(self, nid: Any) -> Optional[dict]:
        self.build()
        i = norm(nid)
        if i not in self.of:
            return None
        key, half = self.of[i]
        q = self.posts[key]
        a, b = self._shift(q, half)
        return {"place": q["place"], "job": q["job"], "title": JOBS[q["job"]]["title"], "from": a, "to": b,
                "wear": WEAR.get(q["job"], {}), "state": q["state"]}

    def vacant(self) -> list[dict]:
        self.build()
        return [{"place": q["place"], "job": q["job"], "title": JOBS[q["job"]]["title"], "from": q["hours"][0], "to": q["hours"][1]} for q in self.posts.values() if q["people"] == [None, None]]

    # -- hand-over ----------------------------------------------------------------------------
    def _held(self) -> set[tuple[str, str]]:
        from .economy import JOB_AT
        out = {(r["place"], r["job"]) for r in (getattr(self.careers, "runs", None) or {}).values()}
        return out | {(s["building"], JOB_AT.get(s["building"], "")) for s in self.eco.shifts.values()}

    def _set(self, q: dict, state: str) -> None:
        if q["state"] == state:
            return
        q["state"] = state
        who = self.person(q)
        if who is not None and self.open(q):
            if state == "handover" and self.careers is not None:
                self.careers.say(f"n:{who}", "Принимайте смену, я только закончу с клиентом!")
            self.bus.emit("bot_shift", who=f"n:{who}", place=q["place"], job=q["job"], state=state)

    def _biz(self, place: str) -> Optional[dict]:
        return self.eco.business.s.get("biz", place)

    def _wanted(self, q: dict) -> bool:
        if self.s.get("off", q["job"]):
            return False
        b = self._biz(q["place"])
        return b is None or bool(b["clerk"])

    def _works(self, q: dict) -> bool:
        """A bot really serves here now."""
        if q["state"] != "work" or not self.open(q):
            return False
        p = (getattr(getattr(self.sim, "folk", None), "people", None) or {}).get(self.person(q))
        if p is None:
            return True
        a = getattr(p, "activity", None) or {}
        return str(a.get("kind") or "").startswith("work") and str(getattr(p, "location", "") or "").startswith(q["place"].split("/")[0])

    def tick(self, dh: float) -> None:
        self._acc += dh
        if self._gaps or self._gaps is None and self._n is not None:
            self._hire()                                          # one person at a time: a new timetable costs some ms
        if self._acc < T["stepHours"]:
            return
        hours, self._acc = min(self._acc, 1.0), 0.0
        self.build()
        fair = getattr(self.eco, "fair", None)
        if fair is not None and fair.active != self._fair:
            self._fair, self._gaps = fair.active, None
        now, held, day = float(self.sim.clock.abs_hours), self._held(), int(float(self.sim.clock.abs_hours) // 24)
        d = self._now(day)
        from .economy import online
        for w in online(self.sim):
            d["seen"][w] = 1
        for key, q in self.posts.items():
            if key in held:
                if q["state"] == "work":
                    q["until"] = now + T["handoverHours"]
                    self._set(q, "handover")
                elif q["state"] == "handover" and now >= q["until"]:
                    self._set(q, "rest")
                if q["state"] == "rest":
                    q["until"] = now + T["returnHours"]
                continue
            if not self._wanted(q):
                q["until"] = now + T["returnHours"]
                self._set(q, "rest")
            elif q["state"] == "handover":                      # the player left at once
                self._set(q, "work")
            elif q["state"] == "rest" and now >= q["until"]:
                self._set(q, "work")
            if self._works(q) and self._biz(q["place"]) is None:
                d["fix"][q["place"]] = d["fix"].get(q["place"], 0.0) + T["turnoverPerHour"] * hours

    # -- earnings ----------------------------------------------------------------------------------
    def _now(self, day: int) -> dict:
        d = self.s.t["now"].get("day")
        if d is None or d["day"] != day:
            if d is not None and day > d["day"]:
                self._settle(d)
            d = self.s.t["now"]["day"] = {"day": day, **{k: {} for k in EMPTY}}
        return d

    def governor(self) -> Optional[str]:
        """Account of the governor; he is remembered while he is away."""
        w = self.s.get("set", "gov")
        if w and self.eco.city.is_governor(w):
            return w
        w = next((norm(k) for k in (getattr(self.sim, "players", None) or {}) if self.eco.city.is_governor(k)), None)
        if w:
            self.s.put("set", "gov", w)
        return w

    def customer(self, shop: str, cost: int, who: str) -> None:
        """A sale in a city shop. The governor's own purchases bring him nothing."""
        L = self.at.get(shop)
        if L and who != self.s.get("set", "gov"):
            bots = sum(self._works(q) for q in L) / len(L)
            if bots:
                d = self._now(int(float(self.sim.clock.abs_hours) // 24))
                d["cust"][shop] = d["cust"].get(shop, 0.0) + cost * T["customerShare"] * bots

    def wage(self, place: str, owner: str) -> str:
        """Who gets the wage of the bot in a player's business. The governor does not pay himself."""
        g = self.governor()
        return "world" if g == norm(owner) else g or "treasury"

    def wage_paid(self, place: str, n: int, to: str) -> None:
        """Inside of the operation of the business."""
        if to == "world" or n <= 0:
            return
        if to != "treasury":
            self.eco.transfer(to, "treasury", int(n * self.eco.city.rate("income")), "подоходный налог")
        d = self.s.t["now"].get("day")
        if d is not None:
            d["biz"][place] = d["biz"].get(place, 0) + n

    def cap(self, players: int) -> int:
        return int(min(T["capMax"], T["capBase"] + T["capPerPost"] * len(self.posts) + T["capPerPlayer"] * players))

    def _ever(self) -> int:
        n = self.s.get("set", "ever")
        return n if n is not None else sum(r["total"] for r in self.s.rows("days"))

    def _shares(self, d: dict) -> tuple[dict[str, float], dict[str, float]]:
        """(from customers, fixed) by place under the cap of the day: real customers first."""
        cap = self.cap(len(d["seen"]))
        cust, fix = sum(d["cust"].values()), sum(d["fix"].values())
        a = min(1.0, cap / cust) if cust else 0.0
        b = min(1.0, max(0.0, cap - cust * a) / fix) if fix else 0.0
        return {k: v * a for k, v in d["cust"].items()}, {k: v * b for k, v in d["fix"].items()}

    def _settle(self, d: dict) -> None:
        gov = self.governor()
        to = gov or "treasury"
        cust, fix = self._shares(d)

        def go() -> Result:
            got: dict[str, float] = {}
            for shop, v in cust.items():
                n = min(int(v), max(0, self.eco.balance(shop) - T["keepInTill"]))
                if n and self.eco.transfer(shop, to, n, "выручка работников города"):
                    got[shop] = got.get(shop, 0) + n
            real = int(sum(got.values()))
            fixed = int(sum(fix.values()) + sum(v % 1 for v in cust.values()) + 1e-6)      # with the broken coins of the shops
            self.eco.transfer("world", to, fixed, "выручка работников города")
            for k, v in fix.items():
                got[k] = got.get(k, 0) + v
            tax = int((real + fixed) * self.eco.city.rate("income")) if gov else 0
            if gov:
                self.eco.transfer(gov, "treasury", tax, "подоходный налог")
            biz = int(sum(d["biz"].values()))
            for k, v in d["biz"].items():
                got[k] = got.get(k, 0) + v
            top = dict(sorted(((k, round(v, 1)) for k, v in got.items() if v > 0), key=lambda x: -x[1])[:T["placesKept"]])
            self.s.put("set", "ever", self._ever() + real + fixed + biz)
            self.s.put("days", d["day"], {"day": d["day"], "total": real + fixed + biz, "customers": real, "fixed": fixed, "business": biz, "tax": tax, "places": top, "players": len(d["seen"])})
            for k in sorted(self.s.t["days"], key=int)[:-7]:
                self.s.drop("days", k)
            return ok(total=real + fixed)
        r = self.eco.run(f"bots:{d['day']}", "crew", to, go)
        if r and gov and not r.get("dup") and r["total"] and player_body(self.sim, gov) is not None:
            self.eco.toast(gov, f"Работники города заработали для вас {money_text(r['total'], 'a')} за день", "success")

    # -- for others ---------------------------------------------------------------------------------
    def staffing(self, jobs: tuple[str, ...]) -> float:
        """Share of the city crews at work: services fall when the governor sends the bots home."""
        return sum(not self.s.get("off", j) for j in jobs) / len(jobs) if jobs else 1.0

    def worker(self, place: str, job: str) -> Optional[dict]:
        """Who stands there now, for the job board: {bot, name} or None."""
        q = self.posts.get((place, job))
        if q is None or q["state"] == "rest" or not self.open(q):
            return None
        p = self._people().get(self.person(q) or "")
        return {"bot": True, "name": str(getattr(p, "name", "") or "")}

    def offers(self, who: Any, n: int = 3) -> list[dict]:
        """The nearest jobs that nobody but a bot holds now; one that asks nothing of a newcomer is always among them."""
        c, b = self.careers, player_body(self.sim, who)
        if c is None or b is None:
            return []
        self.build()
        held, out = self._held(), []
        for key, q in self.posts.items():
            if key in held or self._biz(q["place"]) is not None:
                continue
            x, z = c.at(q["place"])
            out.append((math.hypot(b.x - x, b.z - z), q, x, z))
        out.sort(key=lambda t: t[0])
        pick, seen = [], set()
        for d, q, x, z in out:
            easy = q["job"] in EASY
            if q["job"] in seen or len(pick) >= n or (len(pick) == n - 1 and not easy and not any(p["easy"] for p in pick)):
                continue
            if not c._open(q["job"], q["place"])[0]:
                continue
            seen.add(q["job"])
            m, bot = JOBS[q["job"]], self.worker(q["place"], q["job"])
            pick.append({"job": q["job"], "title": m["title"], "place": q["place"], "placeName": c.place_name(q["place"]), "x": round(x, 1), "z": round(z, 1), "dist": round(d),
                         "bot": bot["name"] if bot else None, "easy": easy, "here": c._here(norm(who), q["place"]), "shiftPay": c.shift_pay(q["job"], norm(who))})
        return pick

    # -- messages -------------------------------------------------------------------------------------
    def report(self, page: int = 0) -> dict:
        self.build()
        c = self.careers
        d = self.s.t["now"].get("day") or {"day": 0, **EMPTY}
        cust, fix = self._shares(d)
        today = {k: cust.get(k, 0) + fix.get(k, 0) + d["biz"].get(k, 0) for k in {**cust, **fix, **d["biz"]}}
        days = sorted(self.s.rows("days"), key=lambda x: x["day"])
        week = dict(today)
        for r in days[-6:]:
            for k, v in r["places"].items():
                week[k] = week.get(k, 0) + v
        held = self._held()
        bots = {q["job"]: 0 for q in self.posts.values()}
        players = dict(bots)
        count, places = dict(bots), {}
        for key, q in self.posts.items():
            count[q["job"]] += 1
            works = self._works(q)
            bots[q["job"]] += works
            p = places.setdefault(q["place"], {"id": q["place"], "name": c.place_name(q["place"]) if c is not None else q["place"], "bots": 0, "players": 0, "jobs": [],
                                               "today": round(today.get(q["place"], 0)), "week": round(week.get(q["place"], 0))})
            p["bots"] += works
            p["jobs"].append(JOBS[q["job"]]["title"])
        runs = list((getattr(c, "runs", None) or {}).values())
        for r in runs:
            players[r["job"]] = players.get(r["job"], 0) + 1
            if r["place"] in places:
                places[r["place"]]["players"] += 1
        rows = sorted(places.values(), key=lambda p: (-p["week"], p["name"]))
        return {"type": "crew", "what": "report", "today": round(sum(today.values())), "ever": self._ever() + round(sum(today.values())), "week": round(sum(today.values()) + sum(r["total"] for r in days[-6:])),
                "cap": self.cap(len(d["seen"])), "days": [{k: r[k] for k in ("day", "total", "customers", "fixed", "business", "tax", "players")} for r in days],
                "bots": sum(bots.values()), "players": len(runs) or len(held), "places": rows[page * 40:page * 40 + 40], "page": page, "total": len(rows),
                "kinds": [{"id": j, "title": JOBS[j]["title"], "on": not self.s.get("off", j), "posts": count[j], "bots": bots[j], "players": players[j]} for j in count]}

    def switch(self, by: Any, kind: Any, on: Any) -> Result:
        if not self.eco.city.is_governor(by):
            return fail("Это решает губернатор")
        if not isinstance(kind, str) or kind not in {q["job"] for q in self.posts.values()} or not isinstance(on, bool):
            return fail("Такой работы в городе нет")
        self.s.put("off", kind, None if on else True)
        self.eco.city._log(by, "crew", f"{JOBS[kind]['title']}: {'работают горожане' if on else 'место оставлено игрокам'}")
        return ok(text=f"{JOBS[kind]['title']}: горожане вернутся в течение часа" if on else f"{JOBS[kind]['title']}: место оставлено игрокам")

    def handle(self, pid: Any, d: dict) -> None:
        cmd = d.get("cmd")
        if cmd == "offers":
            return self.eco.tell(pid, {"type": "crew", "what": "offers", "jobs": self.offers(pid, 8)})
        if not self.eco.city.is_governor(pid):
            return self.eco.toast(pid, "Этот раздел видит только губернатор", "warn")
        self.build()
        if cmd == "switch":
            r = self.switch(pid, d.get("kind"), d.get("on"))
            self.eco.toast(pid, r.get("text") or r["error"], "good" if r else "warn")
        elif cmd != "report":
            return self.eco.toast(pid, "Неизвестная команда", "warn")
        self.eco.tell(pid, self.report(d["page"] if is_int(d.get("page"), 0, 1000) else 0))
