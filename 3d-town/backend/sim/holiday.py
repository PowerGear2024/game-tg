"""New Year and Old New Year by the real calendar (CONTRACT §11). Owner: HOLIDAY.

    cal = HolidayCalendar(sim)      active 20 December .. 14 January; two midnights: 31 Dec -> 1 Jan and 13 -> 14 January
    cal.active -> bool · cal.payload() -> message `holiday` · cal.tick(dt)
    cal.dev(now='2026-12-31T23:59:30') / dev(left=20[, event='oldnewyear']) / dev(reset=True)      # only the DEV_MODE handler may call it

Time is the server's local time, or UTC + TOWN_TZ_OFFSET hours (Kyiv in winter: 2). Tests replace `cal.clock`, a function -> datetime.
While `active`, Sim keeps winter and snow. Around each midnight (once a year each):
  40 min before   event_started(kind 'newyear') on poi_plaza: Sim leads the residents there, nobody sleeps or works through it
  last 10 s       residents near the tree count down aloud
                  the town's clock runs a little faster or slower, so that its own midnight comes together with the real one:
                  a game day lasts 48 minutes, and without this the salute would be as likely at noon
  midnight        everybody cheers, `holiday` with `fireworks` seconds goes to all clients; the party lasts 30 min
A server that starts within the party joins it; a midnight missed by more than that is not replayed.
Two trees in the big city (a world with `relief`): the main one with a fair on Freedom Square (shared/holiday.json), where the townspeople who live
near it gather, and the smaller one of the old quarter for the people of the quarter (event ids end with ':old'). `for` of an event = ids of its
guests, None = everybody. The fair's collisions lie in physics and nav only while the holiday lasts.
Gifts: coins, xp, rep by a reward class of shared/economy.json plus things; one operation of the ledger, once per account and holiday.
"""
from __future__ import annotations

import json
import logging
import math
import os
import random
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Optional

from .economy import online
from .ledger import TABLE, Store, fail, norm, ok, quest_reward

log = logging.getLogger("holiday")

FROM, UNTIL = (12, 20), (1, 14)          # both days included
GATHER, PARTY = 40 * 60, 30 * 60         # seconds before / after midnight
FIREWORKS = {"newyear": 180, "oldnewyear": 90}
FILE = Path(__file__).resolve().parents[2] / "shared" / "holiday.json"
TREE = {"key": "", "x": 0.0, "y": 0.0, "z": -1.0, "scale": 1.0, "place": "poi_plaza", "where": "Центральная площадь", "main": True}      # the quarter alone
LIVE_NEAR, GUESTS, FEW = 350.0, 80, 20   # metres from home to the main tree; most guests; fewer than that: half of the old quarter comes too
WAIT = ("talk", "laugh", "gesture", "idle", "stretch", "dance")
CHEER = ("cheer", "cheer", "laugh", "dance", "hug", "wave")
SYNC = 300.0                             # seconds between routine messages
SPEED = (0.25, 14.0)                     # limits for the town's clock on the way to midnight; usually it is 0.6 .. 1.4
JOIN_WAIT = 6.0                          # the gift comes when the player already sees the town
TITLE = {"newyear": "Новый год у ёлки", "oldnewyear": "Старый Новый год у ёлки"}
GATHER_TEXT = {"newyear": "Весь город собирается у ёлки. В полночь будет салют!", "oldnewyear": "Соседи собираются у ёлки ещё раз: в полночь Старый Новый год и салют."}
CITY_TEXT = {"newyear": "Весь город собирается у главной ёлки на площади Свободы. В полночь будет салют!",
             "oldnewyear": "Горожане ещё раз собираются у главной ёлки на площади Свободы. В полночь будет салют!"}
HAPPY = {"newyear": "С Новым {y} годом!", "oldnewyear": "Со Старым Новым годом!"}
# coins, xp and rep come from the class; the things cost less than half of its coins
GIFTS = {"newyear": {"class": "large", "items": {"candy_box": 1, "postcard": 1}}, "oldnewyear": {"class": "small", "items": {"chocolate": 1}},
         **(TABLE.get("holiday_gifts") or {})}
GIFT_TEXT = {"newyear": "Под ёлкой лежал подарок с вашим именем: {m} монет, коробка конфет и открытка. С Новым {y} годом!",
             "oldnewyear": "Подарок на Старый Новый год: {m} монет и шоколадка"}
COUNT = ("Один!", "Два!", "Три!", "Четыре!", "Пять!", "Шесть!", "Семь!", "Восемь!", "Девять!", "Десять!")
WORDS: dict[str, dict[str, tuple[str, ...]]] = {
    "newyear": {
        "before": ("Кто принёс мандарины? Пахнет на всю площадь!", "Загадали желание? Только никому не говорите!", "До полуночи совсем чуть-чуть!", "Какая ёлка в этом году! Выше ратуши!",
                   "Наступайте аккуратно, скользко!", "Я уже третий раз проверяю часы.", "Старый год был хороший. Пусть новый будет не хуже!", "Идите ближе к ёлке, отсюда салют виднее.",
                   "Дома оливье ждёт. Вернусь после салюта!", "Смотрите, звезда горит!", "Говорят, под ёлкой подарки для всех.", "Холодно, зато весело!"),
        "after": ("С Новым годом!", "С Новым счастьем!", "Ура-а-а!", "Здоровья вам и вашим близким!", "Пусть всё сбудется!", "Какой салют! Вот это да!", "Мира и добра каждому дому!", "Обнимите соседа, Новый год же!",
                  "Желаю, чтобы крыша не текла, а чай не остывал!", "Успели загадать желание?", "С праздником, соседи!", "Ну всё, теперь точно Новый год!"),
        "meet": ("С наступающим!", "С наступающим Новым годом!", "Ёлку на площади уже видели?", "С наступающим! Приходите в полночь к ёлке.")},
    "oldnewyear": {
        "before": ("Старый Новый год: праздник для тех, кому одного мало!", "Ёлку убирать рано, сначала ещё раз отметим!", "Салаты кончились, зато есть пирог.", "Бабушка всегда говорила: на Старый Новый год гадают.",
                   "Ещё одна полночь, ещё один салют!", "Я в первый раз не успел желание загадать. Сейчас успею!", "Старый, но Новый. Попробуйте объяснить это иностранцу!", "Осталось совсем немного!"),
        "after": ("Со Старым Новым годом!", "Ура! Второй раз даже веселее!", "Вот теперь год начался по-настоящему!", "Счастья в дом!", "Пусть год будет щедрым!", "Щедрый вечер, добрый вечер!", "Ну что, до следующей ёлки?"),
        "meet": ("С Новым годом!", "С прошедшим! И с наступающим Старым Новым!", "Как праздники? Мы ещё доедаем.", "С Новым годом! Ёлка ещё стоит, приходите.")}}


def _zone(raw: Optional[str]) -> Optional[timezone]:
    try:
        h = float(raw) if raw else None
        return timezone(timedelta(hours=h)) if h is not None and -14 <= h <= 14 else None
    except ValueError:
        log.warning("TOWN_TZ_OFFSET is not a number: %r", raw)
        return None


class HolidayCalendar:
    def __init__(self, sim: Any, *_: Any, **__: Any) -> None:
        self.sim, self.bus = sim, sim.bus
        zone = _zone(os.environ.get("TOWN_TZ_OFFSET"))
        self.clock: Callable[[], datetime] = lambda: datetime.now(zone).replace(tzinfo=None)
        self.shift = timedelta(0)                       # dev override
        self.rng = random.Random(getattr(sim, "seed", 0) * 31 + 5)
        self.phase: dict[str, str] = {}                 # 'newyear:2027' -> gather | party | over
        eco = getattr(sim, "economy", None)
        self.store = Store(eco, "holiday", ("gift",)) if eco is not None and hasattr(eco, "stores") else None
        self._t = self._quiet = 0.0
        self._sync = 0.0
        self._was: Optional[tuple] = None
        self._here: dict[str, float] = {}               # online player -> seconds since login
        self._retry: dict[str, float] = {}
        self._met: dict[tuple[str, str], str] = {}
        self._said = 99
        self._joy = 0.0
        self._aim: Optional[tuple[str, float]] = None   # (event, abs_hours of the town's midnight that is steered to)
        self.plan: Optional[dict] = self._plan()
        self.trees: list[dict] = [TREE] if self.plan is None else [
            {"key": "", "main": True, **{k: self.plan[k] for k in ("x", "y", "z", "scale", "place", "where", "r")}}, {**TREE, "key": ":old", "main": False, "where": "Старый квартал"}]
        self._laid = False

    def _plan(self) -> Optional[dict]:
        if not self.sim.world.get("relief"):
            return None
        try:
            return json.loads(FILE.read_text(encoding="utf-8"))["city"]
        except (OSError, ValueError, KeyError) as e:
            log.error("no main tree: %s", e)
            return None

    # -- calendar ---------------------------------------------------------------------
    def now(self) -> datetime:
        return self.clock() + self.shift

    @staticmethod
    def in_season(d: datetime) -> bool:
        return (d.month, d.day) >= FROM or (d.month, d.day) <= UNTIL

    @property
    def active(self) -> bool:
        return self.in_season(self.now())

    @staticmethod
    def midnights(d: datetime) -> tuple[tuple[str, datetime], tuple[str, datetime]]:
        """The two midnights of the season that is running or comes next."""
        y = d.year + 1 if (d.month, d.day) > UNTIL else d.year
        return ("newyear", datetime(y, 1, 1)), ("oldnewyear", datetime(y, 1, 14))

    def current(self, d: Optional[datetime] = None) -> tuple[str, datetime, float]:
        """(event, its midnight, seconds left; negative after it). An event stays current until its party is over."""
        d = d or self.now()
        for ev, at in self.midnights(d):
            left = (at - d).total_seconds()
            if left > -PARTY or ev == "oldnewyear":
                break
        return ev, at, left

    def payload(self) -> dict:
        d = self.now()
        ev, at, left = self.current(d)
        on = self.in_season(d)
        tree = {"tree": {k: self.trees[0][k] for k in ("x", "y", "z", "scale")}} if self.plan else {}
        return {"type": "holiday", "active": on, **tree, "kind": "newyear", "event": ev, "year": at.year, "secondsToMidnight": max(0, math.ceil(left)),
                "gathering": on and 0 < left <= GATHER, "party": on and -PARTY < left <= 0, "happy": HAPPY[ev].format(y=at.year),
                "fireworks": max(0, int(FIREWORKS[ev] + left)) if on and left <= 0 else 0}

    # -- tick -----------------------------------------------------------------------------
    def tick(self, dt: float) -> None:
        self._t += dt
        if self._t < 0.5:
            return
        d, self._t = self._t, 0.0
        now = self.now()
        on = self.in_season(now)
        ev, at, left = self.current(now)
        key = f"{ev}:{at.year}"
        self._lay(on)
        self._steer(key, left if on else -1.0)
        if on:
            self._events(ev, at.year, key, left)
        self._sync += d
        state = (on, ev, on and 0 < left <= GATHER, on and -PARTY < left <= 0)
        if state != self._was or on and self._sync >= SYNC:
            first, self._was, self._sync = self._was is None, state, 0.0
            if not (first and not on):
                self.bus.push("all", self.payload())
        self._players(d, on, now, ev, at.year)
        if on:
            self._voices(d, ev, left)

    def _steer(self, key: str, left: float) -> None:
        """The town's midnight is brought to the real one by the speed of its clock, never by a jump."""
        c = self.sim.clock
        if not 0 < left <= GATHER:
            if self._aim is not None:
                self._aim, c.speed = None, 1.0
                self.bus.push("all", c.payload())
            return
        own = left / c.hour_seconds                       # game hours at the usual speed
        if self._aim is None or self._aim[0] != key:
            m = math.ceil(c.abs_hours / 24.0) * 24.0       # the midnight that needs the smallest change of speed
            self._aim = (key, min((m, m + 24.0), key=lambda x: abs(math.log(max(0.05, x - c.abs_hours) / own))))
        speed = round(max(SPEED[0], min(SPEED[1], (self._aim[1] - c.abs_hours) / own)), 3)
        if abs(speed - c.speed) > 0.02 * c.speed:
            c.speed = speed
            self.bus.push("all", c.payload())

    def _events(self, ev: str, year: int, key: str, left: float) -> None:
        ph = self.phase.get(key)
        if 0 < left <= GATHER:
            if ph is None:
                self.phase[key] = "gather"
                self._start(key + ":gather", ev, year, left, False)
        elif -PARTY < left <= 0:
            if ph in (None, "gather"):
                self.phase[key] = "party"
                self._cheer(key + ":gather")
                self._end(key + ":gather", ev)
                self._start(key + ":party", ev, year, PARTY + left, True)
                text = HAPPY[ev].format(y=year)
                self.bus.push("all", {"type": "toast", "text": f"🎆 {text}", "kind": "success"})
                self.bus.emit("holiday_midnight", event=ev, year=year)
        elif left <= -PARTY and ph != "over":
            self.phase[key] = "over"
            self._end(key + ":gather", ev)
            self._end(key + ":party", ev)
        # the New Year night is closed after the calendar has already moved on to the next midnight
        for k, p in list(self.phase.items()):
            if k != key and p != "over":
                self.phase[k] = "over"
                self._end(k + ":gather", k.split(":")[0])
                self._end(k + ":party", k.split(":")[0])
        if len(self.phase) > 8:
            for k in sorted(self.phase, key=lambda s: s.split(":")[1])[:-4]:
                del self.phase[k]

    # -- the main tree --------------------------------------------------------------------------
    def _lay(self, on: bool) -> None:
        """Collisions of the tree, the stalls and the poles: only while the holiday lasts."""
        if self.plan is None or on == self._laid:
            return
        self._laid, nav = on, self.sim.nav
        if on:
            nav.add_area({"id": self.plan["id"], "colliders": self.plan["colliders"]}, now=False)
        else:
            nav.drop_area(self.plan["id"])

    def guests(self, tree: dict) -> Optional[frozenset]:
        """Who is expected at a tree; None = everybody (the quarter alone). The thirty stay at theirs, townspeople from around go to the main one."""
        if self.plan is None:
            return None
        m, near = self.trees[0], []
        for i, p in (getattr(getattr(self.sim, "folk", None), "people", None) or {}).items():
            d = math.hypot(p.home[0] - m["x"], p.home[2] - m["z"])
            if d < LIVE_NEAR:
                near.append((d, i))
        went = {i for _, i in sorted(near)[:GUESTS]}
        if len(went) < FEW:                               # nobody lives round the square yet
            went |= set(sorted(n.id for n in self.sim.npcs.values() if not n.minor)[::2])
        return frozenset(went) if tree["main"] else frozenset(self.sim.npcs) - went

    def _event(self, id_: str, ev: str, year: int, left: float, party: bool, tree: Optional[dict] = None) -> dict:
        t, tr = self.sim.clock.abs_hours, tree or self.trees[0]
        g = self.guests(tr)
        p = (self.sim.places.pois.get("poi_plaza") or {"x": 0.0, "z": 9.0}) if tr["place"] == "poi_plaza" else tr
        text = "Салют над площадью, все поздравляют друг друга!" if party else (GATHER_TEXT if self.plan is None else CITY_TEXT)[ev]
        return {"id": id_ + tr["key"], "kind": "newyear", "event": ev, "title": HAPPY[ev].format(y=year) if party else TITLE[ev],
                "text": text, "icon": "🎆" if party else "🎄", "place": tr["place"], "where": tr["where"],
                "x": p["x"], "y": tr["y"], "z": p["z"], "r": float(p.get("r", 12)), "start": t, "until": t + self.sim.clock.hours(left) + 1.0, "public": True, "must": True,
                "anims": CHEER if party else WAIT, "for": None if g is None else sorted(g)}      # a list: the gatherings are saved with the town as JSON

    def _view(self, e: dict) -> dict:
        return {"type": "event", "event": {**{k: e[k] for k in ("id", "kind", "event", "title", "text", "icon", "x", "y", "z")}, "place": e["where"], "start": round(e["start"], 2), "until": round(e["until"], 2)}}

    def _start(self, id_: str, ev: str, year: int, left: float, party: bool) -> None:
        for tr in self.trees:
            e = self._event(id_, ev, year, left, party, tr)
            self.bus.emit("event_started", event=e, **{k: e[k] for k in ("id", "kind", "title", "place", "x", "y", "z", "start", "until", "public")}, invited=[], host=None)
            if tr["main"]:                                  # the players are called to the main tree
                self.bus.push("all", self._view(e))

    def _end(self, id_: str, ev: str) -> None:
        for tr in self.trees:
            i = id_ + tr["key"]
            self.bus.emit("event_ended", event={"id": i, "kind": "newyear"}, id=i, kind="newyear", how="over", by=None)
        self.bus.push("all", {"type": "event_end", "id": id_})

    def _cheer(self, id_: str = "") -> None:
        """Midnight: whoever stands by a tree cheers at once and does not finish the gestures of waiting."""
        for tr in self.trees:
            old = self.sim.events_now().get(id_ + tr["key"])
            if old is not None:
                old["anims"] = CHEER
        for n in self._crowd():
            if getattr(n, "kind_out", None) == "event" and n.anim in WAIT and n.anim not in CHEER:
                n.anim = self.rng.choice(CHEER)

    # -- residents ---------------------------------------------------------------------------
    def _by_tree(self, x: float, z: float, r: float) -> bool:
        return any(math.hypot(x - t["x"], z - t["z"]) < r for t in self.trees)

    def _people(self) -> list[Any]:
        """Everybody who has a body now: the thirty and, in the city, the townspeople near players."""
        f = getattr(self.sim, "everybody", None)
        return list(f() if callable(f) else self.sim.npcs.values())

    def _crowd(self) -> list[Any]:
        return [n for n in self._people() if not getattr(n, "asleep", False) and getattr(n, "building", None) is None and self._by_tree(n.x, n.z, 24)]

    def _voices(self, dt: float, ev: str, left: float) -> None:
        if not -PARTY < left <= GATHER:
            self._said = 99
            return
        for n in self._people():                        # tea and pies by the tree: nobody faints on a feast of twenty game hours
            for k, v in n.needs.items():
                if v < 45:
                    n.needs.add(k, 6.0)
        self._treat()
        sec = math.ceil(left)
        if 0 < sec <= 10:
            if sec != self._said:
                self._said = sec
                for n in self._pick(4):
                    self.sim.npc_say(n.id, COUNT[sec - 1], 1.0, "happy")
            return
        if -60 < left <= 0:                             # the first minute belongs to joy
            self._joy -= dt
            if self._joy <= 0:
                self._joy = 3.0
                self._cheer()
        self._quiet -= dt
        if self._quiet > 0:
            return
        first = -8 < left <= 0
        self._quiet = 1.2 if first else self.rng.uniform(2.5, 6.0) if left <= 0 else self.rng.uniform(5.0, 11.0)
        for n in self._pick(5 if first else 1):
            self.sim.npc_say(n.id, self.rng.choice(WORDS[ev]["after" if left <= 0 else "before"]), 3.6, "happy" if left > 0 else "laugh")

    def _pick(self, k: int) -> list[Any]:
        c = [n for n in self._crowd() if getattr(n, "convo", None) is None and getattr(n, "dialog_pid", None) is None]
        c = [n for n in c if self.sim.near_players(n, 34)] or c      # the others would speak unheard
        return self.rng.sample(c, min(k, len(c)))

    def _treat(self) -> None:
        """Hot tea for the players who wait by the tree: they must not freeze or starve before midnight."""
        vit, fast = getattr(self.sim, "vitals", None), self.sim.clock.speed > 1.5      # hours fly: nobody pays for it anywhere
        for pid, b in self.sim.players.items():
            if vit is None or not getattr(b, "online", True) or getattr(b, "hidden", False) or not fast and not self._by_tree(b.x, b.z, 22 if self.plan is None else 30):
                continue
            st = vit.ensure(pid)
            if not st.get("dead"):
                for k in ("hunger", "thirst", "energy", "warmth"):
                    if st.get(k, 100.0) < 35.0:
                        st[k] = 35.0

    # -- players ---------------------------------------------------------------------------------
    def _players(self, dt: float, on: bool, now: datetime, ev: str, year: int) -> None:
        live = set(online(self.sim))
        for w in [w for w in self._here if w not in live]:
            del self._here[w]
            self._retry.pop(w, None)
        for w in live:
            new = w not in self._here
            self._here[w] = self._here.get(w, 0.0) + dt
            if not on:
                continue
            if new:
                ph = self.phase.get(f"{ev}:{year}")
                if ph in ("gather", "party"):
                    left = (dict(self.midnights(now))[ev] - now).total_seconds()
                    self.bus.push(("player", w), self._view(self._event(f"{ev}:{year}:{ph}", ev, year, left + (PARTY if ph == "party" else 0), ph == "party")))
            if self._here[w] >= JOIN_WAIT:
                self._gifts(w, now)
        if on and not self._was_busy(ev, now):
            self._meet(live, now, ev)

    def _was_busy(self, ev: str, now: datetime) -> bool:
        return -PARTY < (dict(self.midnights(now))[ev] - now).total_seconds() <= GATHER

    def _gifts(self, w: str, now: datetime) -> None:
        """New Year: any visit during the holiday. Old New Year: online at its midnight or a visit before the 14th ends."""
        (_, _), (_, old) = self.midnights(now)
        for ev in ("newyear", "oldnewyear"):
            if ev == "oldnewyear" and now < old:
                continue
            key = f"{ev}:{old.year}:{w}"
            if self.store is None or self.store.get("gift", key) or self._retry.get(w, 0.0) > self._here[w]:
                continue
            r = self.grant(w, ev, old.year)
            if not r and not r.get("dup"):
                self._retry[w] = self._here[w] + 60.0     # the database was busy: later again

    def grant(self, who: Any, ev: str, year: int) -> Any:
        """One gift for one account; the second call with the same holiday pays nothing."""
        w, eco = norm(who), self.sim.economy
        key, g = f"{ev}:{year}:{w}", GIFTS[ev]
        rew = quest_reward(g["class"])
        items = {i: int(n) for i, n in g["items"].items() if i in eco.items}

        def go() -> Any:
            if self.store.get("gift", key):
                return fail("Подарок уже получен", dup=True)
            r = eco.reward(w, **rew, items=items, payer="world", why="новогодний подарок")
            if not r:
                return r
            self.store.put("gift", key, {"t": round(eco.now()), "money": rew["money"]})
            eco.tell(w, {"type": "toast", "text": "🎁 " + GIFT_TEXT[ev].format(m=rew["money"], y=year), "kind": "success"})
            return ok(money=rew["money"], items=items)
        r = eco.run(f"holiday:{key}", "holiday", w, go)
        if r and not r.get("dup"):
            self.bus.emit("holiday_gift", who=w, event=ev, year=year)
        return r

    def _meet(self, live: set[str], now: datetime, ev: str) -> None:
        """A resident who passes a player says a word about the holiday, once a day to each."""
        if not live or self.rng.random() > 0.12 or not ((now.month, now.day) >= (12, 28) or now.month == 1):
            return
        day = now.strftime("%m%d")
        for pid, b in self.sim.players.items():
            w = norm(pid)
            if w not in live or getattr(b, "hidden", False):
                continue
            for n in self.sim.npcs_near(b.x, b.z, 3.2):
                if getattr(n, "asleep", False) or getattr(n, "convo", None) or getattr(n, "dialog_pid", None) is not None or abs(n.y - b.y) > 1.5 or self._met.get((w, n.id)) == day:
                    continue
                if len(self._met) > 5000:
                    self._met.clear()
                self._met[(w, n.id)] = day
                self.sim.npc_say(n.id, self.rng.choice(WORDS[ev]["meet"]), 3.0, "happy")
                break

    # -- development, state --------------------------------------------------------------------------
    def dev(self, now: Optional[str] = None, left: Optional[float] = None, event: str = "newyear", reset: bool = False, **_: Any) -> dict:
        """Moves only this calendar. Gifts stay once per account and year."""
        if reset:
            self.shift = timedelta(0)
        elif isinstance(now, str):
            try:
                self.shift = datetime.fromisoformat(now).replace(tzinfo=None) - self.clock()
            except ValueError:
                return self.payload()
        elif isinstance(left, (int, float)) and not isinstance(left, bool) and math.isfinite(left) and abs(left) < 4e6:
            at = dict(self.midnights(self.clock()))[event if event in HAPPY else "newyear"]
            self.shift = at - timedelta(seconds=float(left)) - self.clock()
        self._steer("", -1.0)
        for k, p in list(self.phase.items()):            # the night can be played again
            if p != "over":
                self._end(f"{k}:{p}", k.split(":")[0])
        self.phase.clear()
        self._was = None
        return self.payload()

    def to_state(self) -> dict:
        return {"phase": {} if self.shift else dict(self.phase)}

    def load_state(self, st: Optional[dict]) -> None:
        self.phase = {str(k): str(v) for k, v in ((st or {}).get("phase") or {}).items() if v in ("gather", "party", "over")}


