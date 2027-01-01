"""Личная кампания игрока: 60 сюжетных дней из shared/campaign.json (CONTRACT §8, §11), потом общие цели недели.

Как подключается:
  sim.campaign = Campaign(sim); каждый тик sim.campaign.tick(dt); join(pid) при входе → сообщение `campaign`.
  dialog(pid, npc) → {text, options} — сюжетная реплика и действия, SIM показывает их первыми в player_talk;
  choose(pid, npc, option) → {text, ...} для вариантов, чей id начинается с 'camp:'.
  arrive(pid, name) → сообщение `arrival` — первый вход после создания персонажа (§17): дом, кровать, короткая сцена, начало дня 1.
Награды — только классы из shared/economy.json: reward = {"class": "story", "items": {...}}; без reward побочное дело даёт SIDE_CLASS.
Новый день открывается, когда главное дело закончено, игрок поспал в своей кровати и прошло DAY_MIN_HOURS с начала дня.

Язык условий (`cond` задачи): {"do": глагол, фильтры..., "n": сколько, "unique": поле} или {"all": [условия]}.
Фильтр — значение или список допустимых. `hours: [с, до]` ограничивает время суток у любого условия.
  событийные: talk{npc} buy{item,cat,shop} sell{item,cat,shop} eat{item,cat} drink{item,source} cook{item} sleep_own
              earn{n монет} work{building, n минут} quest_done{kind} deliver repair{kind,building} water gather{item}
              give{npc,item,cat} donate{npc, n монет} knock{npc,building} use{kind,building} attend_event{event}
              choose{key,npc,options} — выбор в разговоре: запоминается навсегда и меняет следующие дни
              apply — подана заявка губернатору (только в необязательных делах: решает живой человек)
  по состоянию: go{poi|building|home} visit_home{npc} meet_count relation{npc|'*', n} friends{n} have{item,n}
              vitals{key,n} saved{n монет в сундуке} money near_pet{pet} comfort home_condition attend_event{event}
              pages{n|id} — найденные страницы дневника
Поля дня: gift — вещи в начале дня; start — события мира ({event|weather|quarrel|ill}, `at` — час суток); lines/thanks — реплики;
у задачи `then` — последствия выполнения ({reconcile|befriend|like|heal|page}).
`when` — список вариантов дня [{"if": {"path": "forest"}, ...поля}]: lines и thanks дополняют основные, остальное заменяет.
Новогодние дела (`holiday`) видны, только пока sim.holiday.active, и не мешают основной линии.
"""

from __future__ import annotations

import logging
import math
import re
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

from .ledger import quest_reward
from .vitals import (abs_hours, add_money, balance, listen, load_items, pget, pid_str, player_of, pset, push, shared_json, toast, who_of)

log = logging.getLogger("campaign")

DAY_MIN_HOURS = 16.0        # сюжетный день длится не меньше стольких игровых часов (32 минуты): 60 дней — это месяц-два игры
QUICK_DAYS = 2              # первые дни открываются сразу после сна
SIDE_CLASS, PAGE_CLASS, DIARY_CLASS = "tiny", "tiny", "chapter"      # побочное дело, страница дневника, весь дневник
GO_RADIUS = 7.0
PET_RADIUS = 3.0
POLL_SECONDS = 1.0
FRIEND_STAGES = {"friend", "bestfriend"}
EVENT_GAP = 12.0            # игровых часов между одинаковыми событиями, которые вызывает сюжет
WEATHER_GAP = 24.0
FOOD_KINDS = {"food", "drink", "ingredient"}

VERB_ICON = {"give": "gift", "donate": "coin", "talk": "talk", "choose": "check"}
LIBRARIAN = "tsvetana"      # у неё можно перечитать найденные страницы
WEEK = 7 * 86400
HOLIDAY_PREFIX = "ny_"


def _ids(v: Any) -> List[Any]:
    return list(v) if isinstance(v, (list, tuple, set)) else [v]


def _bare(who: Any) -> str:
    s = str(who or "")
    return s[2:] if s.startswith("n:") else s


def _priced(v: Any) -> Any:
    """Копия данных, где у наград вместо класса стоят монеты, опыт и репутация из таблицы ECON."""
    if isinstance(v, list):
        return [_priced(x) for x in v]
    if not isinstance(v, dict):
        return v
    out = {k: _priced(x) for k, x in v.items()}
    r = out.get("reward")
    if isinstance(r, dict) and "class" in r:
        out["reward"] = {**quest_reward(r["class"]), **{k: x for k, x in r.items() if k != "class"}}
    return out


class Campaign:
    def __init__(self, sim: Any, data: Optional[Dict[str, Any]] = None) -> None:
        self.sim = sim
        self.data = _priced(data or shared_json("campaign.json") or {"days": [], "chapters": [], "finales": []})
        self.side_reward, self.page_reward, self.diary_reward = (quest_reward(x) for x in (SIDE_CLASS, PAGE_CLASS, DIARY_CLASS))
        self.days: Dict[int, Dict[str, Any]] = {d["day"]: d for d in self.data["days"]}
        self.items = load_items()
        self.total = max(self.days, default=0)
        self.pages: Dict[str, Dict[str, Any]] = {x["id"]: x for x in self.data.get("pages", [])}
        self.state: Dict[str, Dict[str, Any]] = {}
        self.week: Dict[str, Any] = {"n": -1, "goals": {}}
        self.wall: Callable[[], float] = time.time      # тесты подменяют календарь
        self._merged: Dict[Any, Dict[str, Any]] = {}
        self._acc = 0.0
        self.last_weather = -1e9
        self._places = self._index_places()
        self._to_town()
        b = sim.bus
        on: Dict[str, Callable[[Dict[str, Any]], Any]] = {
            "talked": lambda d: self._feed(d, "talk", npc=_bare(d.get("npc") or d.get("b") or d.get("with"))),
            "item_bought": lambda d: self._feed(d, "buy", d.get("qty", 1), item=d.get("item"), shop=d.get("shop")),
            "item_sold": self._on_sold,
            "ate": lambda d: self._feed(d, "eat", item=d.get("item")),
            "drank": lambda d: self._feed(d, "drink", item=d.get("item"), source=d.get("source")),
            "cooked": lambda d: self._feed(d, "cook", item=d.get("item") or d.get("recipe")),
            "worked": self._on_worked,
            "quest_done": self._on_quest,
            "delivered": lambda d: self._feed(d, "deliver", item=d.get("item"), npc=_bare(d.get("npc") or d.get("to"))),
            "repaired": lambda d: self._feed(d, "repair", kind=d.get("kind"), building=d.get("building"), id=d.get("id")),
            "watered": lambda d: self._feed(d, "water", building=d.get("building"), id=d.get("id")),
            "gathered": lambda d: self._feed(d, "gather", d.get("qty", d.get("n", 1)), item=d.get("item")),
            "gave": self._on_gave,
            "knocked": self._on_knocked,
            "interacted": self._on_used,
            "event_joined": lambda d: self._feed(d, "attend_event", event=d.get("event") or d.get("kind"), key=d.get("id")),
            "slept": self._on_slept,
            "application": lambda d: d.get("status") == "pending" and self._feed(d, "apply", kind=d.get("kind")),
        }
        for kind, fn in on.items():
            listen(b, kind, fn)

    # ---- прогресс игрока
    def ensure(self, pid: Any) -> Dict[str, Any]:
        p = pid_str(pid) or str(pid)
        if p not in self.state:
            self.state[p] = {**self._blank(), "started": abs_hours(self.sim)}
            self._start_day(p, first=True)
        return self.state[p]

    @staticmethod
    def _blank() -> Dict[str, Any]:
        return {"day": 1, "done": [], "prog": {}, "main": False, "unlocks": [], "side_total": 0, "finished": False, "finale": None, "started": 0.0,
                "later": [], "choices": {}, "pages": [], "read": 0, "festival": None, "endgame": False, "owed": [], "holiday": None, "slept": False, "arrived": False}

    def day_of(self, pid: Any) -> int:
        return self.ensure(pid)["day"]

    def unlocked(self, pid: Any, key: str) -> bool:
        return key in self.ensure(pid)["unlocks"]

    def join(self, pid: Any) -> Dict[str, Any]:
        st = self.ensure(pid)
        self._pay_owed(pid_str(pid) or str(pid), st)
        return self.payload(pid)

    def arrive(self, pid: Any, name: Optional[str] = None) -> Dict[str, Any]:
        """Персонаж создан: дать дом, поставить у своей кровати, начать день 1. Повторный вызов — то же место без сцены (`first`: False)."""
        p, homes, vit = pid_str(pid) or str(pid), self.sim.homes, self.sim.vitals
        home = homes.assign(p, name)
        st = self.ensure(p)
        first = not st["arrived"] and st["day"] == 1 and not st["done"]
        if first:
            st["started"] = abs_hours(self.sim)
        st["arrived"] = True
        if vit is not None and not vit.ensure(p)["online"]:
            vit.join(p)
        at = homes.wake_at_home(p)
        b = homes.buildings.get(home["building"]) or {}
        out = {"type": "arrival", "first": first, "day": st["day"], "pos": at["pos"], "rot": at["rot"], "scene": [],
               "home": {"buildingId": home["building"], "bed": home["bed"], "address": homes.address_of(p), "x": b.get("x", 0.0), "z": b.get("z", 0.0)}}
        for s in self.data.get("arrival", []) if first else []:
            place = s["place"] if s["place"] in self._places else s.get("else", s["place"])
            x, z, _ = self._places.get(home["building"] if place == "home" else place, (out["home"]["x"], out["home"]["z"], 0.0))
            out["scene"].append({"place": place, "x": round(x, 2), "z": round(z, 2), "sec": s["sec"],
                                 "text": s["text"].format(name=homes.name_of(p), address=out["home"]["address"])})
        return out

    def day_data(self, st: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        """День с учётом выборов игрока."""
        day = self.days.get(st["day"])
        if day is None or not day.get("when"):
            return day
        key = (st["day"], tuple(sorted(st["choices"].items())))
        if key not in self._merged:
            d = dict(day)
            for v in day["when"]:
                if self._chosen(st, v["if"]):
                    for k, x in v.items():
                        if k != "if":
                            d[k] = {**d.get(k, {}), **x} if k in ("lines", "thanks") else x
            self._merged[key] = d
        return self._merged[key]

    @staticmethod
    def _chosen(st: Dict[str, Any], want: Dict[str, Any]) -> bool:
        return all(st["choices"].get(k) in _ids(v) for k, v in want.items())

    def _day_tasks(self, st: Dict[str, Any]) -> List[Dict[str, Any]]:
        d = self.day_data(st)
        return [d["main"], *d["side"]] if d and not st["finished"] else []

    def _holiday(self) -> Optional[Dict[str, Any]]:
        h = getattr(self.sim, "holiday", None)
        on = getattr(h, "active", False)
        return self.data.get("holiday") if h is not None and (on() if callable(on) else on) else None

    def _holiday_tasks(self, st: Dict[str, Any]) -> List[Dict[str, Any]]:
        h = self._holiday()
        if h is None:
            return []
        season = time.gmtime(self.wall() + 60 * 86400).tm_year      # декабрь и январь — один праздник
        if st["holiday"] != season:
            st["holiday"] = season
            st["done"] = [x for x in st["done"] if not x.startswith(HOLIDAY_PREFIX)]
            st["prog"] = {k: v for k, v in st["prog"].items() if not k.startswith(HOLIDAY_PREFIX)}
        return h["tasks"]

    def _tasks(self, st: Dict[str, Any]) -> List[Dict[str, Any]]:
        return self._day_tasks(st) + self._holiday_tasks(st)

    @staticmethod
    def _parts(task: Dict[str, Any]) -> List[Dict[str, Any]]:
        return task["cond"].get("all") or [task["cond"]]

    def _open(self, st: Dict[str, Any]) -> List[Dict[str, Any]]:
        return [t for t in self._tasks(st) if t["id"] not in st["done"]]

    # ---- события
    def _on_sold(self, d: Dict[str, Any]) -> None:
        self._feed(d, "sell", d.get("qty", 1), item=d.get("item"), shop=d.get("shop"))
        self._feed(d, "earn", d.get("price", 0))

    def _on_worked(self, d: Dict[str, Any]) -> None:
        self._feed(d, "work", d.get("minutes", 0), building=d.get("building"))
        self._feed(d, "earn", d.get("pay", 0))

    def _on_quest(self, d: Dict[str, Any]) -> None:
        self._feed(d, "quest_done", kind=d.get("kind"), npc=_bare(d.get("giver")))
        # в quest_done нет суммы, она записана последним переводом игроку в журнале Economy
        who = who_of(d.get("who"))
        pay = next((r["amount"] for r in reversed(getattr(getattr(self.sim, "economy", None), "log", None) or []) if r["to"] == who), 0)
        self._feed(d, "earn", pay)

    def _on_gave(self, d: Dict[str, Any]) -> None:
        self._feed(d, "give", d.get("qty", 1), npc=_bare(d.get("npc") or d.get("to")), item=d.get("item"))

    def _on_knocked(self, d: Dict[str, Any]) -> None:
        self._feed(d, "knock", npc=_bare(d.get("host")), building=d.get("building"), result=d.get("result"))

    def _on_slept(self, d: Dict[str, Any]) -> None:
        self._feed(d, "sleep_own")
        p = pid_str(d.get("who"))
        st = self.state.get(p or "")
        if st and st["finished"] and not st["endgame"]:
            st["endgame"] = True
            self.send(p)
        elif st and st["main"] and not st["finished"]:
            st["slept"] = True
            left = self._hours_left(st)
            if left <= 0:
                self._next_day(p, st)
            else:
                toast(self.sim, p, f"Вы выспались. Новый день сюжета откроется через {max(1, round(left * 2))} мин", "info")
                self.send(p)

    def _hours_left(self, st: Dict[str, Any]) -> float:
        return 0.0 if st["day"] <= QUICK_DAYS else max(0.0, DAY_MIN_HOURS - (abs_hours(self.sim) - st["started"]))

    def _on_used(self, d: Dict[str, Any]) -> None:
        f = {"kind": d.get("kind"), "id": d.get("id"), "building": str(d.get("id", "")).split("/")[0]}
        self._feed(d, "use", **f)
        st = self.state.get(pid_str(d.get("who")) or "")
        for x in self._hidden_pages(st) if st else []:
            if x["find"]["do"] == "use" and self._fits(x["find"], f):
                self._find_page(pid_str(d.get("who")), st, x["id"])

    # ---- дневник
    def _hidden_pages(self, st: Dict[str, Any]) -> List[Dict[str, Any]]:
        return [x for x in self.pages.values() if "find" in x and x["id"] not in st["pages"] and st["day"] >= x.get("from", 1)]

    def _find_page(self, pid: str, st: Dict[str, Any], page: str) -> None:
        if page in st["pages"] or page not in self.pages:
            return
        x = self.pages[page]
        st["pages"] = sorted([*st["pages"], page])
        self._reward(pid, self.page_reward, "page:" + page)
        push(self.sim, pid, {"type": "event", "event": {"id": f"{page}:{pid}", "icon": "book", "title": f"Страница дневника {x['n']} из {len(self.pages)}. {x['title']}", "text": x["text"]}})
        self.sim.bus.emit("page_found", who=who_of(pid), page=page, count=len(st["pages"]))
        if len(st["pages"]) == len(self.pages):
            self._reward(pid, self.diary_reward, "diary")
            toast(self.sim, pid, "Дневник Арины собран целиком!", "good")
        self._settle(pid, st)

    def _read_page(self, st: Dict[str, Any]) -> str:
        """Цветана перечитывает найденное по кругу, в конце подсказывает, где искать дальше."""
        rest = [x for x in self._hidden_pages(st)]
        i = st["read"] % (len(st["pages"]) + bool(rest))
        st["read"] += 1
        if i == len(st["pages"]):
            return "Дальше страницы нет. Но в каталоге есть подсказка. " + rest[0]["hint"]
        x = self.pages[st["pages"][i]]
        return f"Страница {x['n']}, «{x['title']}». {x['text']}"

    def _feed(self, d: Dict[str, Any], verb: str, amount: Any = 1, **fields: Any) -> None:
        """Засчитать событие всем открытым задачам игрока."""
        p = pid_str(d.get("who", d.get("a", d.get("pid"))))
        if p is None or not amount:
            return
        if p not in self.state:
            if player_of(self.sim, p) is None:
                return
            self.ensure(p)
        st, changed = self.state[p], False
        if st["finished"]:
            self._feed_week(p, st, verb, amount, fields)
        for task in self._open(st):
            for i, c in enumerate(self._parts(task)):
                if c["do"] != verb or not self._fits(c, fields):
                    continue
                key = f"{task['id']}#{i}"
                if c.get("unique"):
                    seen = st["prog"].setdefault(key, [])
                    val = fields.get(c["unique"])
                    if val and val not in seen:
                        seen.append(val)
                        changed = True
                else:
                    st["prog"][key] = st["prog"].get(key, 0) + amount
                    changed = True
        if changed:
            self._settle(p, st)

    def _fits(self, c: Dict[str, Any], fields: Dict[str, Any]) -> bool:
        if not self._hour_ok(c):
            return False
        for k in ("npc", "item", "shop", "building", "kind", "source", "event", "id", "result"):
            if k in c and fields.get(k) not in _ids(c[k]):
                return False
        if "cat" in c:
            it = self.items.get(fields.get("item") or "", {})
            kinds = {it.get("kind")} | ({"groceries"} if it.get("kind") in FOOD_KINDS else set()) | ({"veg"} if it.get("veg") else set()) \
                | ({"medicine"} if it.get("medicine") else set())
            if not kinds & set(_ids(c["cat"])):
                return False
        return True

    def _hour_ok(self, c: Dict[str, Any]) -> bool:
        if "hours" not in c:
            return True
        a, b = c["hours"]
        h = float(pget(getattr(self.sim, "clock", None), "hour", 12) or 0)
        return a <= h < b if a <= b else (h >= a or h < b)

    # ---- условия по состоянию
    def _index_places(self) -> Dict[str, Tuple[float, float, float]]:
        w = getattr(self.sim, "world", None) or {}
        out = {p["id"]: (p["x"], p["z"], max(GO_RADIUS, float(p.get("r", 0) or 0) + 2)) for p in w.get("pois", [])}
        for b in w.get("buildings", []):
            out[b["id"]] = (b["x"], b["z"], math.hypot(b.get("w", 10), b.get("d", 8)) / 2 + 2.5)
        return out

    def _to_town(self) -> None:
        """`city` у задачи — то же дело в настоящем месте Харькова. Берётся, если это место уже есть на карте, иначе дело остаётся в квартале."""
        for d in self.days.values():
            for v in [d, *d.get("when", [])]:
                for t in [v.get("main") or {}, *v.get("side", [])]:
                    city = t.pop("city", None)
                    if city and all(x in self._places for x in _ids(city["cond"].get("poi") or [])):
                        t.update(city)

    def _at(self, body: Any, place: str) -> bool:
        p = self._places.get(place)
        return bool(p) and math.hypot(pget(body, "x", 0.0) - p[0], pget(body, "z", 0.0) - p[1]) <= p[2]

    def _inside(self, body: Any) -> Optional[str]:
        homes = getattr(self.sim, "homes", None)
        return (homes.unit_of(body) or homes._building_at(body)) if homes is not None else None

    def _friends(self, pid: str) -> int:
        rel, n = getattr(self.sim, "relations", None), 0
        for r in self._npc_ids():
            if pget(self._rel(rel, pid, r), "stage") in FRIEND_STAGES:
                n += 1
        return n

    def _npc_ids(self) -> List[str]:
        homes = getattr(self.sim, "homes", None)
        return list(homes.residents) if homes is not None else []

    @staticmethod
    def _rel(rel: Any, pid: str, npc: str) -> Any:
        if rel is None:
            return {}
        r = rel.get(who_of(pid), "n:" + npc)
        return r or {}

    def _measure(self, pid: str, st: Dict[str, Any], key: str, c: Dict[str, Any]) -> Optional[Any]:
        """Текущее значение условия по состоянию; None — условие событийное."""
        verb, body = c["do"], player_of(self.sim, pid)
        if verb not in ("go", "visit_home", "meet_count", "relation", "friends", "have", "vitals", "saved", "money", "near_pet", "comfort",
                        "home_condition", "attend_event", "pages"):
            return None
        if body is None or not self._hour_ok(c):
            return st["prog"].get(key, 0)
        if verb == "pages":
            return int(c["id"] in st["pages"]) if "id" in c else len(st["pages"])
        homes, vit = getattr(self.sim, "homes", None), getattr(self.sim, "vitals", None)
        home = homes.home_of(pid) if homes is not None else None
        if verb in ("go", "visit_home"):
            if verb == "go":
                places = [home["building"] if x == "home" and home else x for x in _ids(c.get("poi") or c.get("building") or ("home" if c.get("home") else []))]
                hit = [x for x in places if self._at(body, x)]
            else:
                inside = self._inside(body)
                want = {homes.npc_home.get(n) for n in _ids(c["npc"])} if "npc" in c else {b for b in homes.npc_home.values()}
                hit = [inside] if inside and inside in want and not homes.lives_in(who_of(pid), inside) else []
            seen = st["prog"].setdefault(key, [])
            seen.extend(x for x in hit if x not in seen)
            return seen
        if verb == "attend_event":
            seen = st["prog"].setdefault(key, [])
            for e in self._active_events():
                if self._event_fits(c, e) and self._near_event(body, e) and e["id"] not in seen:
                    seen.append(e["id"])
            return seen
        if verb == "meet_count":
            rel = getattr(self.sim, "relations", None)
            met = {_bare(x) for x in (vit.ensure(pid)["met"] if vit else [])}
            return len(met | {n for n in self._npc_ids() if pget(self._rel(rel, pid, n), "met")})
        if verb == "relation":
            who = self._npc_ids() if c["npc"] == "*" else _ids(c["npc"])
            return max([0] + [round(float(pget(self._rel(getattr(self.sim, "relations", None), pid, n), "value", 0) or 0)) for n in who])
        if verb == "friends":
            return self._friends(pid)
        if verb == "have":
            items = pget(body, "items") or {}
            return sum(items.get(i, 0) for i in _ids(c["item"])) if isinstance(items, dict) else 0
        if verb == "vitals":
            keys = _ids(c["key"])
            return round(min(vit.ensure(pid)[k] for k in keys)) if vit else 0
        if verb == "saved":
            return home["chest"]["money"] if home else 0
        if verb == "money":
            return balance(self.sim, pid)
        if verb == "comfort":
            return homes.comfort(homes.place_of(pid)) if home else 0
        if verb == "home_condition":
            return round(homes.condition_of(home["building"])) if home else 0
        return self._pet_near(body, c, st["prog"].get(key, 0))

    def _pet_near(self, body: Any, c: Dict[str, Any], old: Any) -> int:
        pets = getattr(self.sim, "pets", None)
        pets = getattr(pets, "pets", pets) or {}
        pets = list(pets.values()) if isinstance(pets, dict) else list(pets)
        for a in pets:
            if str(pget(a, "id")).split(":")[-1] in _ids(c["pet"]):
                d = math.hypot(pget(a, "x", 1e9) - pget(body, "x", 0.0), pget(a, "z", 1e9) - pget(body, "z", 0.0))
                if d <= PET_RADIUS:
                    return 1
        return old or 0

    def _active_events(self) -> List[Dict[str, Any]]:
        ev = getattr(self.sim, "events", None)
        if ev is None:
            return []
        act = getattr(ev, "active", None)
        act = act() if callable(act) else act
        act = list(act.values()) if isinstance(act, dict) else list(act or [])
        return [a if isinstance(a, dict) else dict(vars(a)) for a in act]

    @staticmethod
    def _event_fits(c: Dict[str, Any], e: Dict[str, Any]) -> bool:
        return "event" not in c or e.get("kind") in _ids(c["event"]) or e.get("type") in _ids(c["event"])

    def _near_event(self, body: Any, e: Dict[str, Any]) -> bool:
        place = e.get("place") or e.get("poi")
        if isinstance(place, str) and place in self._places:
            return self._at(body, place)
        pos = e.get("pos") or e.get("target") or (place if isinstance(place, dict) else None)
        x, z = (pget(pos, "x"), pget(pos, "z")) if isinstance(pos, dict) else (pos[0], pos[-1]) if pos else (e.get("x"), e.get("z"))
        return x is not None and math.hypot(pget(body, "x", 0.0) - x, pget(body, "z", 0.0) - z) <= float(e.get("r") or 12) + 3

    # ---- подсчёт и награды
    @staticmethod
    def _need(c: Dict[str, Any]) -> int:
        return int(c.get("n", 1))

    def _count(self, v: Any) -> int:
        return len(v) if isinstance(v, list) else int(v or 0)

    def _part_value(self, pid: str, st: Dict[str, Any], task: Dict[str, Any], i: int, c: Dict[str, Any]) -> int:
        key = f"{task['id']}#{i}"
        latch = key + "!"                       # выполненная часть не откатывается, даже если деньги потрачены
        if st["prog"].get(latch):
            return self._need(c)
        m = self._measure(pid, st, key, c)
        v = self._count(st["prog"].get(key, 0) if m is None else m)
        if v >= self._need(c):
            st["prog"][latch] = 1
        return min(v, self._need(c))

    def progress(self, pid: Any, task: Dict[str, Any]) -> Tuple[int, int]:
        p, st = pid_str(pid) or str(pid), self.ensure(pid)
        parts = self._parts(task)
        if len(parts) == 1:
            return self._part_value(p, st, task, 0, parts[0]), self._need(parts[0])
        return sum(self._part_value(p, st, task, i, c) >= self._need(c) for i, c in enumerate(parts)), len(parts)

    def _settle(self, pid: str, st: Dict[str, Any], notify: bool = True) -> None:
        for task in self._open(st):
            if task["id"] in st["done"]:                    # закрыта вложенным вызовом: страница, выбор
                continue
            cur, need = self.progress(pid, task)
            if cur < need:
                continue
            day = self.day_data(st)
            main = not st["finished"] and task["id"] == day["main"]["id"]
            st["done"].append(task["id"])
            if main:
                st["main"] = True
            key = task["id"] + (f":{st['holiday']}" if task["id"].startswith(HOLIDAY_PREFIX) else "")
            self._reward(pid, day["reward"] if main else (task.get("reward") or self.side_reward), key)
            for e in task.get("then", []):
                self._effect(pid, e)
            if not main:
                st["side_total"] += 1
                toast(self.sim, pid, "Готово: " + task["text"], "good")
                continue
            for u in day.get("unlocks", []):
                self._unlock(pid, st, u)
            if day.get("festival"):
                self._festival(pid, st)
            if st["day"] == self.total:
                self._finish(pid, st)
                return
            toast(self.sim, pid, "Главное дело дня готово! Выспитесь дома — и начнётся новый день.", "good")
        if notify:
            self.send(pid)

    def _reward(self, pid: str, r: Dict[str, Any], key: str) -> None:
        """key — за что награда: одна и та же не выдаётся дважды даже после сбоя и отката сохранения."""
        eco = getattr(self.sim, "economy", None)
        if eco is not None and hasattr(eco, "reward"):
            eco.reward(who_of(pid), money=r.get("money", 0), xp=r.get("xp", 0), rep=r.get("rep", 0), items=r.get("items"), why="кампания",
                       op=f"quest:camp:{key}:{who_of(pid)}")
            return
        body = player_of(self.sim, pid)
        add_money(self.sim, pid, r.get("money", 0), "кампания")
        if body is not None:
            xp = (pget(body, "xp", 0) or 0) + r.get("xp", 0)
            pset(body, "xp", xp)
            pset(body, "level", 1 + xp // 100)
            pset(body, "rep", (pget(body, "rep", 0) or 0) + r.get("rep", 0))
            items = pget(body, "items")
            for i, n in (r.get("items") or {}).items():
                items[i] = items.get(i, 0) + n

    def _unlock(self, pid: str, st: Dict[str, Any], u: Dict[str, Any]) -> None:
        if u["id"] in st["unlocks"]:
            return
        st["unlocks"].append(u["id"])
        q = getattr(self.sim, "quests", None)
        if q is not None and hasattr(q, "unlock"):
            q.unlock(who_of(pid), u["id"])
        toast(self.sim, pid, "Открыто: " + u["text"], "good")

    def _effect(self, pid: str, e: Dict[str, Any]) -> None:
        try:                                    # сбой события в мире не должен останавливать сюжет
            self._apply_effect(pid, e)
        except Exception:
            log.exception("campaign effect %r failed", e)

    def _apply_effect(self, pid: str, e: Dict[str, Any]) -> None:
        """Последствия в общем мире. События, погода и болезнь не повторяются, если это недавно уже случилось из-за другого игрока."""
        now = abs_hours(self.sim)
        if "page" in e:
            self._find_page(pid, self.state[pid], e["page"])
            return
        if "event" in e:
            ev = getattr(self.sim, "events", None)
            if ev is not None and now - getattr(ev, "last", {}).get(e["event"], -1e9) >= EVENT_GAP and not any(a.get("kind") == e["event"] for a in self._active_events()):
                ev.start(e["event"], **e.get("with", {}))
            return
        if "weather" in e:
            w = getattr(self.sim, "weather", None)
            if w is not None and hasattr(w, "set") and now - self.last_weather >= WEATHER_GAP:
                self.last_weather = now
                winter = pget(getattr(self.sim, "clock", None), "season") == "winter"
                w.set("snow" if winter else e["weather"], e.get("hours", 1.5))
            return
        if "ill" in e or "heal" in e:
            npc = getattr(self.sim, "homes", None) and self.sim.homes._npc(e.get("ill") or e["heal"])
            if npc is not None and hasattr(npc, "ill"):
                npc.ill = "ill" in e
            return
        rel = getattr(self.sim, "relations", None)
        if rel is None:
            return
        if "quarrel" in e:
            a, b = ("n:" + x for x in e["quarrel"])
            v = float(pget(rel.get(a, b), "value", 0) or 0)
            if v > -20:
                rel.change(a, b, -20 - v, "ссора")
        elif "reconcile" in e:
            a, b = ("n:" + x for x in e["reconcile"])
            v = float(pget(rel.get(a, b), "value", 0) or 0)
            if v < 30:
                rel.change(a, b, 30 - v, "помирились")
        elif "befriend" in e:
            a, b = ("n:" + x for x in e["befriend"])
            v = float(pget(rel.get(a, b), "value", 0) or 0)
            if v < e.get("to", 60):
                rel.change(a, b, e.get("to", 60) - v, "сблизились")
        elif "like" in e:
            for n in _ids(e["like"]):
                rel.change(who_of(pid), "n:" + n, e.get("by", 5), "кампания")

    def _start_day(self, pid: str, first: bool = False) -> None:
        st = self.state[pid]
        st.update(done=[x for x in st["done"] if x.startswith(HOLIDAY_PREFIX)], prog={k: v for k, v in st["prog"].items() if k.startswith(HOLIDAY_PREFIX)},
                  main=False, slept=False, started=abs_hours(self.sim))
        day = self.day_data(st)
        if day is None:
            return
        st["later"] = []
        for e in day.get("start", []):
            if "at" in e:
                hour = float(pget(getattr(self.sim, "clock", None), "hour", 0) or 0)
                st["later"].append([st["started"] + (e["at"] - hour) % 24, {k: v for k, v in e.items() if k != "at"}])
            else:
                self._effect(pid, e)
        if day.get("gift"):
            self._reward(pid, {"items": day["gift"]}, f"gift:{st['day']}")
        self.sim.bus.emit("campaign_day", who=who_of(pid), day=st["day"], chapter=day["chapter"], title=day["title"])
        if not first:
            toast(self.sim, pid, f"День {st['day']}. {day['title']}", "good")
        self._settle(pid, st)

    def _next_day(self, pid: str, st: Dict[str, Any]) -> None:
        if st["day"] < self.total:
            st["day"] += 1
            self._start_day(pid)

    def _score(self, pid: str, st: Dict[str, Any]) -> int:
        """Каждые десять побочных дел стоят одного друга."""
        return self._friends(pid) + st["side_total"] // 10

    def festival_for(self, pid: Any) -> Dict[str, Any]:
        """Чем кончился Праздник города в день 30."""
        p, st = pid_str(pid) or str(pid), self.ensure(pid)
        return max((f for f in self.data["festival"] if self._score(p, st) >= f["min"]), key=lambda f: f["min"])

    def _festival(self, pid: str, st: Dict[str, Any]) -> None:
        f = self.festival_for(pid)
        st["festival"] = f["id"]
        self._reward(pid, f.get("reward", {}), "festival")
        push(self.sim, pid, {"type": "event", "event": {"id": f"festival:{pid}", "icon": "cheer", "title": f["title"], "text": f["text"]}})

    def finale_for(self, pid: Any) -> Dict[str, Any]:
        """Финал дня 60: первый подходящий по выборам и по числу друзей и добрых дел."""
        p, st = pid_str(pid) or str(pid), self.ensure(pid)
        score = self._score(p, st)
        f = next(x for x in self.data["finales"] if score >= x["min"] and self._chosen(st, x["if"]))
        tail = {k: v.get(st["choices"].get(k), "") for k, v in self.data["epilogue"].items()}
        pages = [f["text"].split(" {")[0], " ".join(tail[k] for k in ("truth", "fund", "path") if "{%s}" % k in f["text"] and tail[k])]     # по экрану телефона на страницу
        return {"id": f["id"], "title": f["title"], "text": f["text"].format(**tail).strip(), "pages": [x for x in pages if x], "reward": f["reward"], "friends": self._friends(p), "side": st["side_total"]}

    def _finish(self, pid: str, st: Dict[str, Any]) -> None:
        f = self.finale_for(pid)
        st.update(finished=True, finale=f, endgame=False)
        self._reward(pid, f.get("reward", {}), "finale")
        self.sim.bus.emit("campaign_finished", who=who_of(pid), finale=f["id"], friends=f["friends"])
        self.send(pid)

    # ---- после финала: общие цели недели
    def _this_week(self) -> Dict[str, Any]:
        n = int((self.wall() + 3 * 86400) // WEEK)              # недели считаются с понедельника
        if self.week["n"] != n:
            pool = self.data.get("weekly", {}).get("goals", [])
            self.week = {"n": n, "goals": {g["id"]: {"by": {}, "done": False} for g in (pool[(n * 3 + i) % len(pool)] for i in range(min(3, len(pool))))}}
        return self.week

    def _goals(self) -> List[Tuple[Dict[str, Any], Dict[str, Any], int]]:
        """(описание, состояние, сколько нужно): норма растёт с числом тех, кто помогал на этой неделе."""
        w = self._this_week()["goals"]
        crowd = max(1, len({p for g in w.values() for p in g["by"]}))
        return [(d, w[d["id"]], d["per"] * crowd) for d in self.data.get("weekly", {}).get("goals", []) if d["id"] in w]

    def _feed_week(self, pid: str, st: Dict[str, Any], verb: str, amount: Any, fields: Dict[str, Any]) -> None:
        hit = [(d, g) for d, g, _ in self._goals() if not g["done"] and d["cond"]["do"] == verb and self._fits(d["cond"], fields)]
        for d, g in hit:
            g["by"][pid] = g["by"].get(pid, 0) + amount
        for d, g, need in self._goals() if hit else []:
            if g["done"] or sum(g["by"].values()) < need:
                continue
            g["done"] = True
            self.sim.bus.emit("town_goal_done", id=d["id"], text=d["text"], by=[who_of(p) for p in g["by"]])
            for p in g["by"]:
                self.state[p]["owed"].append([f"week:{self.week['n']}:{d['id']}", d["text"]])
                if player_of(self.sim, p) is not None:
                    self._pay_owed(p, self.state[p])
        if hit and st["endgame"]:
            self.send(pid)

    def _pay_owed(self, pid: str, st: Dict[str, Any]) -> None:
        while st["owed"]:
            key, text = st["owed"].pop(0)
            self._reward(pid, self.data["weekly"]["reward"], str(key))
            toast(self.sim, pid, "Город справился: " + text, "good")

    # ---- разговоры
    def dialog(self, pid: Any, npc: Any) -> Optional[Dict[str, Any]]:
        """Сюжетная часть разговора с жителем; None — говорить по сюжету не о чем."""
        p, st, n = pid_str(pid) or str(pid), self.ensure(pid), _bare(npc)
        day, options = ({} if st["finished"] else self.day_data(st) or {}), []
        text = day.get("lines", {}).get(n)
        extra = (self._holiday() or {}).get("lines", {}).get(n)
        if extra and any(t["id"].startswith(HOLIDAY_PREFIX) and any("npc" in c and n in _ids(c["npc"]) for c in self._parts(t)) for t in self._open(st)):
            text = f"{text} {extra}" if text else extra
        body = player_of(self.sim, p)
        items = pget(body, "items") or {}
        for task in self._open(st):
            for i, c in enumerate(self._parts(task)):
                seen = st["prog"].get(f"{task['id']}#{i}", 0)
                if st["prog"].get(f"{task['id']}#{i}!") or ("npc" in c and n not in _ids(c["npc"])) or (isinstance(seen, list) and n in seen):
                    continue
                if c["do"] == "choose":
                    options += [{"id": f"camp:{task['id']}:{i}:{o['id']}", "label": o["label"], "icon": VERB_ICON["choose"]} for o in c["options"]]
                elif c["do"] == "give":
                    for it in self._givable(c, items):
                        options.append({"id": f"camp:{task['id']}:{i}:{it}", "label": f"Отдать: {self.items.get(it, {}).get('name', it)}", "icon": VERB_ICON["give"]})
                elif c["do"] == "donate" and balance(self.sim, p) > 0:
                    left = self._need(c) - self._count(st["prog"].get(f"{task['id']}#{i}", 0))
                    options.append({"id": f"camp:{task['id']}:{i}:money", "label": f"Внести {min(left, balance(self.sim, p))} монет", "icon": VERB_ICON["donate"]})
        if n == LIBRARIAN and st["pages"]:
            options.append({"id": "camp:pages:0:read", "label": "Перечитать дневник Арины", "icon": "book"})
        return {"text": text, "options": options} if text or options else None

    def _givable(self, c: Dict[str, Any], items: Dict[str, int], limit: int = 5) -> List[str]:
        fit = [i for i, k in items.items() if k > 0 and self._fits({x: c[x] for x in ("item", "cat") if x in c}, {"item": i})]
        return sorted(fit, key=lambda i: self.items.get(i, {}).get("price", 0))[:limit]

    def choose(self, pid: Any, npc: Any, option: str) -> Optional[Dict[str, Any]]:
        """Выполнить вариант 'camp:…'. Возвращает {ok, text} или None, если вариант чужой."""
        bits = str(option).split(":")
        if len(bits) != 4 or bits[0] != "camp":
            return None
        p, st, n = pid_str(pid) or str(pid), self.ensure(pid), _bare(npc)
        if bits[1] == "pages":
            return {"ok": True, "text": self._read_page(st)} if n == LIBRARIAN and st["pages"] else {"ok": False, "text": "Страниц пока нет"}
        task = next((t for t in self._open(st) if t["id"] == bits[1]), None)
        parts = self._parts(task) if task else []
        i = int(bits[2]) if bits[2].isdecimal() else -1
        if not 0 <= i < len(parts) or ("npc" in parts[i] and n not in _ids(parts[i]["npc"])):
            return {"ok": False, "text": "Это уже сделано"}
        c, body = parts[i], player_of(self.sim, p)
        if c["do"] == "choose":
            o = next((o for o in c["options"] if o["id"] == bits[3]), None)
            if o is None or c["key"] in st["choices"]:
                return {"ok": False, "text": "Это уже решено"}
            st["choices"][c["key"]] = o["id"]
            for e in o.get("then", []):
                self._effect(p, e)
            if "unlock" in o:
                self._unlock(p, st, o["unlock"])
            self.sim.bus.emit("campaign_choice", who=who_of(p), key=c["key"], option=o["id"])
            self._feed({"who": who_of(p)}, "choose", npc=n)
            return {"ok": True, "text": o["text"]}
        festive = task["id"].startswith(HOLIDAY_PREFIX)
        thanks = ((self._holiday() or {}) if festive else self.day_data(st)).get("thanks", {})
        thanks = thanks.get(n) or thanks.get("*") or "Спасибо вам!"
        if c["do"] == "donate":
            left = self._need(c) - self._count(st["prog"].get(f"{task['id']}#{i}", 0))
            sum_ = min(left, balance(self.sim, p))
            if sum_ <= 0:
                return {"ok": False, "text": "У вас с собой нет денег"}
            add_money(self.sim, p, -sum_, "пожертвование")
            self._feed({"who": who_of(p)}, "donate", sum_, npc=n)
            return {"ok": True, "text": thanks}
        items = pget(body, "items") or {}
        if bits[3] not in self._givable(c, items, 99):
            return {"ok": False, "text": "Этой вещи у вас нет"}
        eco = getattr(self.sim, "economy", None)
        if eco is not None and hasattr(eco, "take"):
            eco.take(who_of(p), bits[3], 1, "подарок")
            eco.give(n, bits[3], 1, "подарок")
        else:
            items[bits[3]] -= 1
            if items[bits[3]] <= 0:
                del items[bits[3]]
        rel = getattr(self.sim, "relations", None)
        if rel is not None:
            rel.change(who_of(p), "n:" + n, 4, "помощь")
        self.sim.bus.emit("gave", who=who_of(p), npc=n, item=bits[3], qty=1)
        return {"ok": True, "text": thanks}

    # ---- что показать
    def _target(self, pid: str, task: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        st = self.state[pid]
        for i, c in enumerate(self._parts(task)):
            if st["prog"].get(f"{task['id']}#{i}!"):
                continue
            seen = st["prog"].get(f"{task['id']}#{i}", [])
            seen = seen if isinstance(seen, list) else []
            homes = getattr(self.sim, "homes", None)
            place, npc = None, None
            if c["do"] == "visit_home" or c["do"] == "knock":
                npc_id = next((n for n in _ids(c.get("npc", [])) if homes and homes.npc_home.get(n) not in seen), None)
                place = homes.npc_home.get(npc_id) if npc_id else None
            elif "npc" in c:
                npc_id = next((n for n in _ids(c["npc"]) if n not in seen and n != "*"), None)
                npc = homes._npc(npc_id) if homes and npc_id else None
            elif c["do"] == "sleep_own" or c.get("home") or c["do"] in ("saved", "comfort", "home_condition"):
                h = homes.home_of(pid) if homes else None
                place = h["building"] if h else None
            else:
                place = next((x for x in _ids(c.get("poi") or c.get("building") or c.get("shop") or task.get("at") or []) if x in self._places and x not in seen), None)
                if place is None and c["do"] == "buy" and c.get("item"):
                    eco = getattr(self.sim, "economy", None)
                    place = eco.shop_for(_ids(c["item"])[0]) if eco is not None and hasattr(eco, "shop_for") else None
            if npc is not None:
                return {"x": round(pget(npc, "x", 0.0), 1), "y": round(pget(npc, "y", 0.0), 1), "z": round(pget(npc, "z", 0.0), 1), "label": pget(npc, "name", "")}
            place = place if place in self._places else str(place or "").split("/")[0]      # квартира: метка на доме
            if place in self._places:
                x, z, _ = self._places[place]
                return {"x": round(x, 1), "y": 0.0, "z": round(z, 1), "label": self._label(place)}
        return None

    def _hint(self, text: str) -> str:
        """{home:maria} → адрес дома Марии."""
        homes = getattr(self.sim, "homes", None)

        def address(m: Any) -> str:
            card = homes.card(homes.npc_home.get(m[1]) or "") if homes is not None else None
            return (card or {}).get("address") or "адрес на карте"
        return re.sub(r"\{home:(\w+)\}", address, text)

    def _label(self, place: str) -> str:
        w = getattr(self.sim, "world", None) or {}
        for p in w.get("pois", []):
            if p["id"] == place:
                return p.get("name", "")
        for b in w.get("buildings", []):
            if b["id"] == place:
                return b.get("name") or b.get("address", "")
        return ""

    def _task_view(self, p: str, st: Dict[str, Any], t: Dict[str, Any], reward: Dict[str, Any], main: bool) -> Dict[str, Any]:
        done, parts = t["id"] in st["done"], self._parts(t)
        need = self._need(parts[0]) if len(parts) == 1 else len(parts)
        out = {"id": t["id"], "text": t["text"], "done": done, "main": main, "hint": self._hint(t.get("hint", "")), "reward": reward}
        if need > 1:
            out["progress"] = [need if done else self.progress(p, t)[0], need]
        target = None if done else self._target(p, t)
        if target:
            out["target"] = target
        return out

    def payload(self, pid: Any) -> Dict[str, Any]:
        p, st = pid_str(pid) or str(pid), self.ensure(pid)
        day = self.day_data(st)
        if day is None:
            return {"type": "campaign", "day": st["day"], "chapter": 0, "chapterTitle": "", "title": "", "story": "", "tasks": [], "reward": {}, "total": self.total}
        chapter = next((c for c in self.data["chapters"] if c["id"] == day["chapter"]), {"title": ""})
        tasks = [self._task_view(p, st, t, day["reward"] if t["id"] == day["main"]["id"] else t.get("reward") or self.side_reward, t["id"] == day["main"]["id"])
                 for t in [day["main"], *day["side"]]]
        recap = next((f["recap"] for f in self.data.get("festival", []) if f["id"] == st["festival"]), "")
        msg = {"type": "campaign", "day": st["day"], "chapter": day["chapter"], "chapterTitle": chapter["title"], "title": day["title"],
               "story": day["story"].replace("{festival}", recap).strip(), "tasks": tasks, "reward": day["reward"], "unlocks": [u["text"] for u in day.get("unlocks", [])],
               "total": self.total, "canSleep": st["main"] and not st["finished"] and not st["slept"], "finished": st["finished"], "choices": dict(st["choices"])}
        if st["slept"] and not st["finished"]:
            msg["nextDayIn"] = round(self._hours_left(st), 1)      # игровых часов до нового дня
        if st["finished"]:
            msg["finale"] = st["finale"]
        living = getattr(self.sim, "living", None)
        msg["pay"] = living.terms(p if p.startswith("p:") else f"p:{p}") if living is not None else None      # which part of a reward waits for a shift
        if st["endgame"]:                       # finished=False: экран показывает задачи недели вместо финала
            w = self.data["weekly"]
            msg.update(endgame=True, finished=False, title=w["title"], story=w["story"], chapterTitle=w["title"], reward=w["reward"], unlocks=[], tasks=[
                {"id": d["id"], "text": d["text"], "done": g["done"], "main": False, "hint": d["hint"], "reward": w["reward"], "mine": g["by"].get(p, 0),
                 "progress": [need if g["done"] else min(need, int(sum(g["by"].values()))), need]} for d, g, need in self._goals()])
        festive = self._holiday_tasks(st)
        if festive:
            h = self.data["holiday"]
            msg["holiday"] = {"title": h["title"], "story": h["story"]}
            msg["tasks"] = msg["tasks"] + [{**self._task_view(p, st, t, t.get("reward") or self.side_reward, False), "holiday": True} for t in festive]
        if st["day"] > 30 or st["pages"]:
            msg["pages"] = {"total": len(self.pages), "found": [{k: self.pages[x][k] for k in ("id", "n", "title", "text")} for x in st["pages"]],
                            "hints": [x["hint"] for x in self._hidden_pages(st)]}
        return msg

    def send(self, pid: Any) -> None:
        if player_of(self.sim, pid) is not None:
            push(self.sim, pid, self.payload(pid))

    # ---- тик: условия по состоянию
    def tick(self, dt: float) -> None:
        was, self._acc = self._acc, self._acc + dt              # каждый игрок раз в POLL_SECONDS, но не все в одном тике
        turns = {k % 10 for k in range(int(was / POLL_SECONDS * 10), int(self._acc / POLL_SECONDS * 10))}
        self._acc %= POLL_SECONDS
        if not turns:
            return
        vit = getattr(self.sim, "vitals", None)
        for pid, st in [x for i, x in enumerate(self.state.items()) if i % 10 in turns]:
            if player_of(self.sim, pid) is None or (vit and not vit.ensure(pid)["online"]):
                continue
            if st["slept"] and st["main"] and not st["finished"] and self._hours_left(st) <= 0:
                self._next_day(pid, st)
            hours = abs_hours(self.sim)
            for due in [x for x in st.get("later", []) if x[0] <= hours]:
                st["later"].remove(due)
                self._effect(pid, due[1])
            now = [self.progress(pid, t) for t in self._open(st)]
            if now != st.get("last"):
                st["last"] = now
                self._settle(pid, st)

    # ---- сохранение
    def to_state(self) -> Dict[str, Any]:
        return {"players": {p: {k: v for k, v in s.items() if k != "last"} for p, s in self.state.items()}, "week": self.week}

    def load_state(self, data: Optional[Dict[str, Any]]) -> None:
        data = data or {}
        self.week = data.get("week") or {"n": -1, "goals": {}}
        self.state = {}
        for p, s in (data["players"] if "players" in data else data).items():
            st = self.state[str(p)] = {**self._blank(), **s}
            if st["finished"] and st["day"] < self.total:       # сохранение времён, когда кампания кончалась днём 30
                st.update(finished=False, main=True, festival=(st["finale"] or {}).get("id"), finale=None)
