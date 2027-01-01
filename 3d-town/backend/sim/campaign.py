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
              pages{n|id} — найденные страницы дневника    outside — выйти на улицу    go{near: stop} — ближайшая остановка
  ещё событийные: tram{to} — сесть в трамвай    meal — бесплатный обед в столовой
Поля дня: gift — вещи в начале дня; start — события мира ({event|weather|quarrel|ill}, `at` — час суток); lines/thanks — реплики;
у задачи `then` — последствия выполнения ({reconcile|befriend|like|heal|page}).
`when` — список вариантов дня [{"if": {"path": "forest"}, ...поля}]: lines и thanks дополняют основные, остальное заменяет.
`night` у задачи — то же дело ночью: {hours, text, hint, cond}; выполнить можно любой из двух вариантов. `t` у условия — короткая подсказка к этому шагу.
`city` у дня — поля вместо обычных, если мир большой: места рядом с квартирой новичка ищет nearby.py (условие buy, talk, earn, work, meal, tram без адреса).
Дни принадлежат игроку: несделанные дополнительные дела переходят дальше (`tail`), пока он их не сделает. По календарю идёт только `holiday`.
Новогодние дела (`holiday`) видны, только пока sim.holiday.active, и не мешают основной линии.
"""

from __future__ import annotations

import logging
import math
import re
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

from .ledger import money_text, quest_reward
from .nearby import VERBS as NEAR_VERBS, Nearby
from .vitals import (abs_hours, add_money, balance, listen, load_items, pget, pid_str, player_of, pset, push, shared_json, toast, who_of)
from i18n import normalize_lang, t_sys

log = logging.getLogger("campaign")

DAY_MIN_HOURS = 16.0        # сюжетный день длится не меньше стольких игровых часов (32 минуты): 60 дней — это месяц-два игры
CARE, CARE_FAR = 20, 150.0   # ниже этого перед сном сначала пьют и едят, если это не дальше 150 м
QUICK_DAYS = 4              # первые дни открываются сразу после сна: за первый час новичок видит дом, соседей, работу, кухню и трамвай
TRAM_DAY = 5                # в большом городе далёкие дела начинаются с этого дня: он знакомит с трамваем
TAIL_SHOWN = 4              # столько дел прошлых дней видно сразу, остальные ждут своей очереди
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
        self._turn = 0
        self._ways: Dict[str, Any] = {}                          # куда вели домашние дела при прошлой проверке
        self._spots: Dict[Tuple[str, ...], List[Dict[str, Any]]] = {}        # клумбы, поленницы, удочки: где это дело делают
        self.last_weather = -1e9
        self._places = self._index_places()
        self.near = Nearby(sim)
        self._to_town()
        self.lang_of: Callable[[str], str] = lambda _pid: "ru"
        self.i18n: Dict[str, Dict[str, Any]] = {}
        for _code in ("uk", "en"):
            try:
                _ov = shared_json(f"i18n/campaign_{_code}.json")
                if isinstance(_ov, dict):
                    self.i18n[_code] = _ov
            except Exception:
                pass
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
            "transport_boarded": lambda d: self._feed(d, "tram"),
            "free_meal": lambda d: self._feed(d, "meal"),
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
                "later": [], "choices": {}, "pages": [], "read": 0, "festival": None, "endgame": False, "owed": [], "holiday": None, "slept": False, "arrived": False, "tail": []}

    def day_of(self, pid: Any) -> int:
        return self.ensure(pid)["day"]

    def unlocked(self, pid: Any, key: str) -> bool:
        return key in self.ensure(pid)["unlocks"]

    def join(self, pid: Any) -> Dict[str, Any]:
        st = self.ensure(pid)
        self._pay_owed(pid_str(pid) or str(pid), st)
        return self.payload(pid)

    def _lang(self, pid: Any, lang: Optional[str] = None) -> str:
        if lang is not None:
            return normalize_lang(lang, "ru")
        return normalize_lang(self.lang_of(pid_str(pid) or str(pid)), "ru")

    def _ov(self, lang: str) -> Dict[str, Any]:
        return self.i18n.get(lang) or {}

    def _tr(self, ov: Dict[str, Any], text: str) -> str:
        if not text or not ov:
            return text
        return (ov.get("strings") or {}).get(text, text)

    def _day_ov(self, ov: Dict[str, Any], day_num: int) -> Dict[str, Any]:
        d = (ov.get("days") or {}).get(str(day_num)) or {}
        if self.near.on and isinstance(d.get("city"), dict):
            c = d["city"]
            return {
                **d,
                **{k: v for k, v in c.items() if k not in ("tasks", "lines", "thanks")},
                "tasks": {**(d.get("tasks") or {}), **(c.get("tasks") or {})},
                "lines": {**(d.get("lines") or {}), **(c.get("lines") or {})},
                "thanks": {**(d.get("thanks") or {}), **(c.get("thanks") or {})},
            }
        return d

    def _task_ov(self, ov: Dict[str, Any], day_num: int, task_id: str) -> Dict[str, Any]:
        if not ov:
            return {}
        d = self._day_ov(ov, day_num)
        t = (d.get("tasks") or {}).get(task_id)
        if t:
            return t
        if task_id.startswith(HOLIDAY_PREFIX):
            return ((ov.get("holiday") or {}).get("tasks") or {}).get(task_id) or {}
        return {}

    def arrive(self, pid: Any, name: Optional[str] = None, lang: Optional[str] = None) -> Dict[str, Any]:
        """Персонаж создан: дать дом, поставить у своей кровати, начать день 1. Повторный вызов — то же место без сцены (`first`: False)."""
        p, homes, vit = pid_str(pid) or str(pid), self.sim.homes, self.sim.vitals
        L = self._lang(p, lang)
        ov = self._ov(L)
        arr_ov = ov.get("arrival") or []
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
        for idx, s in enumerate(self.data.get("arrival", []) if first else []):
            place = s["place"] if s["place"] in self._places else s.get("else", s["place"])
            x, z, _ = self._places.get(home["building"] if place == "home" else place, (out["home"]["x"], out["home"]["z"], 0.0))
            sov = arr_ov[idx] if idx < len(arr_ov) and isinstance(arr_ov[idx], dict) else {}
            tpl = (sov.get("city") if self.near.on and "city" in sov else sov.get("text")) or (
                s.get("city") if self.near.on and "city" in s else s["text"]
            )
            tpl = self._tr(ov, tpl)
            out["scene"].append({"place": place, "x": round(x, 2), "z": round(z, 2), "sec": s["sec"],
                                 "text": tpl.format(name=homes.name_of(p), address=out["home"]["address"])})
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
        if h is None or self.near.on and st["day"] < TRAM_DAY:      # праздник в Старом квартале: сначала трамвай
            return []
        season = time.gmtime(self.wall() + 60 * 86400).tm_year      # декабрь и январь — один праздник
        if st["holiday"] != season:
            st["holiday"] = season
            st["done"] = [x for x in st["done"] if not x.startswith(HOLIDAY_PREFIX)]
            st["prog"] = {k: v for k, v in st["prog"].items() if not k.startswith(HOLIDAY_PREFIX)}
        return h["tasks"]

    def _tail_tasks(self, st: Dict[str, Any]) -> List[Dict[str, Any]]:
        """Несделанное в прошлые дни, свежее впереди."""
        return [] if st["finished"] else [self.by_id[i][1] for _, i in reversed(st["tail"]) if i in self.by_id]

    def _tasks(self, st: Dict[str, Any]) -> List[Dict[str, Any]]:
        return self._day_tasks(st) + self._tail_tasks(st) + self._holiday_tasks(st)

    def _day_for(self, st: Dict[str, Any], task: Dict[str, Any]) -> Dict[str, Any]:
        """День, которому принадлежит дело: его реплики нужны и тогда, когда дело осталось от прошлого дня."""
        day = self.by_id.get(task["id"], (st["day"], task))[0]
        return self.day_data({**st, "day": day}) or {}

    @staticmethod
    def _parts(task: Dict[str, Any]) -> List[Dict[str, Any]]:
        return task["cond"].get("all") or [task["cond"]]

    def _forms(self, task: Dict[str, Any]) -> List[Dict[str, Any]]:
        """Дело и его ночной вариант: прогресс каждого считается отдельно, хватает одного."""
        n = task.get("night")
        return [task] if n is None else [task, {**n, "id": task["id"] + "~n"}]

    def _form(self, task: Dict[str, Any]) -> Dict[str, Any]:
        """Каким дело показать сейчас."""
        n = task.get("night")
        return self._forms(task)[1] if n is not None and self._hour_ok(n) else task

    def _open(self, st: Dict[str, Any]) -> List[Dict[str, Any]]:
        return [t for t in self._tasks(st) if t["id"] not in st["done"]]

    # ---- события
    def _on_sold(self, d: Dict[str, Any]) -> None:
        self._feed(d, "sell", d.get("qty", 1), item=d.get("item"), shop=d.get("shop"))
        self._feed(d, "earn", d.get("price", 0))

    def _on_worked(self, d: Dict[str, Any]) -> None:
        self._feed(d, "work", d.get("minutes", 0), building=d.get("building"))
        self._feed(d, "earn", d.get("pay") or d.get("net") or 0)          # смена по профессии присылает чистую сумму в net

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
                toast(self.sim, p, t_sys("sleep_wait", self._lang(p), mins=max(1, round(left * 2))), "info")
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
        L = self._lang(pid)
        ov = self._ov(L)
        pov = (ov.get("pages") or {}).get(page) or {}
        ptitle = pov.get("title") or self._tr(ov, x["title"])
        ptext = pov.get("text") or self._tr(ov, x["text"])
        st["pages"] = sorted([*st["pages"], page])
        self._reward(pid, self.page_reward, "page:" + page)
        push(self.sim, pid, {"type": "event", "event": {"id": f"{page}:{pid}", "icon": "book", "title": t_sys("diary_page_title", L, n=x["n"], total=len(self.pages), title=ptitle), "text": ptext}})
        self.sim.bus.emit("page_found", who=who_of(pid), page=page, count=len(st["pages"]))
        if len(st["pages"]) == len(self.pages):
            self._reward(pid, self.diary_reward, "diary")
            toast(self.sim, pid, t_sys("diary_complete", L), "good")
        self._settle(pid, st)

    def _read_page(self, st: Dict[str, Any], lang: str = "ru") -> str:
        """Цветана перечитывает найденное по кругу, в конце подсказывает, где искать дальше."""
        ov = self._ov(lang)
        rest = [x for x in self._hidden_pages(st)]
        i = st["read"] % (len(st["pages"]) + bool(rest))
        st["read"] += 1
        if i == len(st["pages"]):
            hint = ((ov.get("pages") or {}).get(rest[0]["id"]) or {}).get("hint") or self._tr(ov, rest[0]["hint"])
            return t_sys("diary_next_hint", lang, hint=hint)
        x = self.pages[st["pages"][i]]
        pov = (ov.get("pages") or {}).get(x["id"]) or {}
        return t_sys("diary_page_read", lang, n=x["n"], title=pov.get("title") or self._tr(ov, x["title"]), text=pov.get("text") or self._tr(ov, x["text"]))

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
        for task in [f for t in self._open(st) for f in self._forms(t)]:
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
            big = d.pop("city", None)
            if big and self.near.on:
                d.update(big)
            for v in [d, *d.get("when", [])]:
                for t in [v.get("main") or {}, *v.get("side", [])]:
                    city = t.pop("city", None)
                    if city and all(x in self._places for x in _ids(city["cond"].get("poi") or [])):
                        t.update(city)
        self.by_id: Dict[str, Tuple[int, Dict[str, Any]]] = {
            t["id"]: (d["day"], t) for d in self.days.values() for v in [d, *d.get("when", [])] for t in [v.get("main") or {}, *v.get("side", [])] if "id" in t}

    def _at(self, body: Any, place: str) -> bool:
        p = self._places.get(place)
        return bool(p) and math.hypot(pget(body, "x", 0.0) - p[0], pget(body, "z", 0.0) - p[1]) <= p[2]

    def _inside(self, body: Any) -> Optional[str]:
        homes = getattr(self.sim, "homes", None)
        return (homes.unit_of(body) or homes._building_at(body)) if homes is not None else None

    def _indoors(self, body: Any) -> bool:
        phys = getattr(self.sim, "physics", None)
        return phys is not None and phys.locate(body.x, body.y + 0.05, body.z)[0] is not None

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
                        "home_condition", "attend_event", "pages", "outside"):
            return None
        if body is None or not self._hour_ok(c):
            return st["prog"].get(key, 0)
        if verb == "outside":
            return int(bool(st["prog"].get(key)) or self._inside(body) is None and not self._indoors(body))
        if verb == "pages":
            return int(c["id"] in st["pages"]) if "id" in c else len(st["pages"])
        homes, vit = getattr(self.sim, "homes", None), getattr(self.sim, "vitals", None)
        home = homes.home_of(pid) if homes is not None else None
        if verb in ("go", "visit_home"):
            if verb == "go":
                places = [home["building"] if x == "home" and home else x for x in _ids(c.get("poi") or c.get("building") or ("home" if c.get("home") else []))]
                hit = [x for x in places if self._at(body, x)] + (["near"] if c.get("near") == "stop" and self.near.at_stop(body) else [])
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
        if "night" in task:                     # сделан любой из вариантов; иначе показать счёт того, который виден сейчас
            now = self._form(task)
            for f in self._forms(task):
                cur, need = self.progress(pid, {"id": f["id"], "cond": f["cond"]})
                if cur >= need:
                    return self._size(now), self._size(now)
            return self.progress(pid, {"id": now["id"], "cond": now["cond"]})
        parts = self._parts(task)
        if len(parts) == 1:
            return self._part_value(p, st, task, 0, parts[0]), self._need(parts[0])
        return sum(self._part_value(p, st, task, i, c) >= self._need(c) for i, c in enumerate(parts)), len(parts)

    def _size(self, task: Dict[str, Any]) -> int:
        parts = self._parts(task)
        return self._need(parts[0]) if len(parts) == 1 else len(parts)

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
            st["tail"] = [x for x in st["tail"] if x[1] != task["id"]]
            if main:
                st["main"] = True
            key = task["id"] + (f":{st['holiday']}" if task["id"].startswith(HOLIDAY_PREFIX) else "")
            self._reward(pid, day["reward"] if main else (task.get("reward") or self.side_reward), key)
            for e in task.get("then", []):
                self._effect(pid, e)
            if not main:
                st["side_total"] += 1
                L = self._lang(pid)
                ov = self._ov(L)
                day_num = self.by_id.get(task["id"], (st["day"], task))[0]
                tov = self._task_ov(ov, day_num, task["id"])
                ttxt = tov.get("text") or self._tr(ov, task["text"])
                toast(self.sim, pid, t_sys("task_done", L, text=ttxt), "good")
                continue
            for u in day.get("unlocks", []):
                self._unlock(pid, st, u)
            if day.get("festival"):
                self._festival(pid, st)
            if st["day"] == self.total:
                self._finish(pid, st)
                return
            if not any(c["do"] == "sleep_own" for c in self._parts(task)):      # этот сон уже и есть конец дня
                left = self._hours_left(st)
                L = self._lang(pid)
                toast(self.sim, pid, t_sys("main_task_done", L) if L != "ru" else "Главное дело дня готово! Выспитесь дома, и начнётся новый день." if left < 9 else "Главное дело дня готово! Выспитесь дома: новый день истории начнётся после сна, но не раньше чем завтра.", "good")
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
        L = self._lang(pid)
        ov = self._ov(L)
        utext = ((ov.get("unlocks") or {}).get(u["id"])) or self._tr(ov, u["text"])
        toast(self.sim, pid, t_sys("unlocked", L, text=utext), "good")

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
        late = {i for _, i in st["tail"]}
        keep = lambda k: k.startswith(HOLIDAY_PREFIX) or re.split("[#~]", k)[0] in late
        st.update(done=[x for x in st["done"] if x.startswith(HOLIDAY_PREFIX)], prog={k: v for k, v in st["prog"].items() if keep(k)},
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
            L = self._lang(pid)
            ov = self._ov(L)
            dov = self._day_ov(ov, st["day"])
            dtitle = dov.get("title") or self._tr(ov, day["title"])
            toast(self.sim, pid, t_sys("day_started", L, day=st["day"], title=dtitle), "good")
        self._settle(pid, st)

    def _next_day(self, pid: str, st: Dict[str, Any]) -> None:
        if st["day"] < self.total:
            have = {i for _, i in st["tail"]}
            st["tail"] += [[st["day"], t["id"]] for t in self.day_data(st)["side"] if t["id"] not in st["done"] and t["id"] not in have]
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
        ov = self._ov(self._lang(pid))
        fov = (ov.get("festival") or {}).get(f["id"]) or {}
        ftitle = fov.get("title") or self._tr(ov, f["title"])
        ftext = fov.get("text") or self._tr(ov, f["text"])
        push(self.sim, pid, {"type": "event", "event": {"id": f"festival:{pid}", "icon": "cheer", "title": ftitle, "text": ftext}})

    def finale_for(self, pid: Any, lang: Optional[str] = None) -> Dict[str, Any]:
        """Финал дня 60: первый подходящий по выборам и по числу друзей и добрых дел."""
        p, st = pid_str(pid) or str(pid), self.ensure(pid)
        L = self._lang(p, lang)
        ov = self._ov(L)
        score = self._score(p, st)
        f = next(x for x in self.data["finales"] if score >= x["min"] and self._chosen(st, x["if"]))
        fov = (ov.get("finales") or {}).get(f["id"]) or {}
        ftitle = fov.get("title") or self._tr(ov, f["title"])
        ftext = fov.get("text") or self._tr(ov, f["text"])
        ep_ov = ov.get("epilogue") or {}
        tail = {
            k: ((ep_ov.get(k) or {}).get(st["choices"].get(k)) or self._tr(ov, v.get(st["choices"].get(k), "")))
            for k, v in self.data["epilogue"].items()
        }
        pages = [ftext.split(" {")[0], " ".join(tail[k] for k in ("truth", "fund", "path") if "{%s}" % k in ftext and tail[k])]     # по экрану телефона на страницу
        return {"id": f["id"], "title": ftitle, "text": ftext.format(**tail).strip(), "pages": [x for x in pages if x], "reward": f["reward"], "friends": self._friends(p), "side": st["side_total"]}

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
        L = self._lang(pid)
        ov = self._ov(L)
        while st["owed"]:
            key, text = st["owed"].pop(0)
            self._reward(pid, self.data["weekly"]["reward"], str(key))
            toast(self.sim, pid, t_sys("week_goal_done", L, text=self._tr(ov, text)), "good")

    # ---- разговоры
    def dialog(self, pid: Any, npc: Any, lang: Optional[str] = None) -> Optional[Dict[str, Any]]:
        """Сюжетная часть разговора с жителем; None — говорить по сюжету не о чем."""
        p, st, n = pid_str(pid) or str(pid), self.ensure(pid), _bare(npc)
        L = self._lang(p, lang)
        ov = self._ov(L)
        day, options = ({} if st["finished"] else self.day_data(st) or {}), []
        text = day.get("lines", {}).get(n)
        if text:
            dov = self._day_ov(ov, st["day"])
            text = (dov.get("lines") or {}).get(n) or self._tr(ov, text)
        if not text:                            # дело осталось от прошлого дня, и собеседник помнит, о чём речь
            for t in self._tail_tasks(st):
                if any("npc" in c and n in _ids(c["npc"]) for c in self._parts(t)):
                    x = self._day_for(st, t).get("lines", {}).get(n)
                    if x:
                        tday = self.by_id.get(t["id"], (st["day"], t))[0]
                        text = (self._day_ov(ov, tday).get("lines") or {}).get(n) or self._tr(ov, x)
                        break
        extra = (self._holiday() or {}).get("lines", {}).get(n)
        if extra and any(t["id"].startswith(HOLIDAY_PREFIX) and any("npc" in c and n in _ids(c["npc"]) for c in self._parts(t)) for t in self._open(st)):
            extra = ((ov.get("holiday") or {}).get("lines") or {}).get(n) or self._tr(ov, extra)
            text = f"{text} {extra}" if text else extra
        body = player_of(self.sim, p)
        items = pget(body, "items") or {}
        for task in self._open(st):
            tday = self.by_id.get(task["id"], (st["day"], task))[0]
            tov = self._task_ov(ov, tday, task["id"])
            for i, c in enumerate(self._parts(task)):
                seen = st["prog"].get(f"{task['id']}#{i}", 0)
                if st["prog"].get(f"{task['id']}#{i}!") or ("npc" in c and n not in _ids(c["npc"])) or (isinstance(seen, list) and n in seen):
                    continue
                if c["do"] == "choose":
                    oov = tov.get("options") or {}
                    options += [{"id": f"camp:{task['id']}:{i}:{o['id']}", "label": (oov.get(o["id"]) or {}).get("label") or self._tr(ov, o["label"]), "icon": VERB_ICON["choose"]} for o in c["options"]]
                elif c["do"] == "give":
                    for it in self._givable(c, items):
                        options.append({"id": f"camp:{task['id']}:{i}:{it}", "label": t_sys("give_opt", L, name=self.items.get(it, {}).get("name", it)), "icon": VERB_ICON["give"]})
                elif c["do"] == "donate" and balance(self.sim, p) > 0:
                    left = self._need(c) - self._count(st["prog"].get(f"{task['id']}#{i}", 0))
                    options.append({"id": f"camp:{task['id']}:{i}:money", "label": t_sys("donate_opt", L, amount=min(left, balance(self.sim, p))) if L != "ru" else f"Внести {money_text(min(left, balance(self.sim, p)), 'a')}", "icon": VERB_ICON["donate"]})
        if n == LIBRARIAN and st["pages"]:
            options.append({"id": "camp:pages:0:read", "label": t_sys("diary_reread_opt", L), "icon": "book"})
        return {"text": text, "options": options} if text or options else None

    def _givable(self, c: Dict[str, Any], items: Dict[str, int], limit: int = 5) -> List[str]:
        fit = [i for i, k in items.items() if k > 0 and self._fits({x: c[x] for x in ("item", "cat") if x in c}, {"item": i})]
        return sorted(fit, key=lambda i: self.items.get(i, {}).get("price", 0))[:limit]

    def choose(self, pid: Any, npc: Any, option: str, lang: Optional[str] = None) -> Optional[Dict[str, Any]]:
        """Выполнить вариант 'camp:…'. Возвращает {ok, text} или None, если вариант чужой."""
        bits = str(option).split(":")
        if len(bits) != 4 or bits[0] != "camp":
            return None
        p, st, n = pid_str(pid) or str(pid), self.ensure(pid), _bare(npc)
        L = self._lang(p, lang)
        ov = self._ov(L)
        if bits[1] == "pages":
            return {"ok": True, "text": self._read_page(st, L)} if n == LIBRARIAN and st["pages"] else {"ok": False, "text": t_sys("diary_empty", L)}
        task = next((t for t in self._open(st) if t["id"] == bits[1]), None)
        parts = self._parts(task) if task else []
        i = int(bits[2]) if bits[2].isdecimal() else -1
        if not 0 <= i < len(parts) or ("npc" in parts[i] and n not in _ids(parts[i]["npc"])):
            return {"ok": False, "text": t_sys("already_done", L)}
        c, body = parts[i], player_of(self.sim, p)
        tday = self.by_id.get(task["id"], (st["day"], task))[0]
        tov = self._task_ov(ov, tday, task["id"])
        if c["do"] == "choose":
            o = next((o for o in c["options"] if o["id"] == bits[3]), None)
            if o is None or c["key"] in st["choices"]:
                return {"ok": False, "text": t_sys("already_decided", L)}
            st["choices"][c["key"]] = o["id"]
            for e in o.get("then", []):
                self._effect(p, e)
            if "unlock" in o:
                self._unlock(p, st, o["unlock"])
            self.sim.bus.emit("campaign_choice", who=who_of(p), key=c["key"], option=o["id"])
            self._feed({"who": who_of(p)}, "choose", npc=n)
            otxt = ((tov.get("options") or {}).get(o["id"]) or {}).get("text") or self._tr(ov, o["text"])
            return {"ok": True, "text": otxt}
        festive = task["id"].startswith(HOLIDAY_PREFIX)
        thanks = ((self._holiday() or {}) if festive else self._day_for(st, task)).get("thanks", {})
        th_ov = ((ov.get("holiday") or {}).get("thanks") if festive else self._day_ov(ov, tday).get("thanks")) or {}
        if n in th_ov:
            thanks_txt = th_ov[n]
        elif n in thanks:
            thanks_txt = self._tr(ov, thanks[n])
        elif "*" in th_ov:
            thanks_txt = th_ov["*"]
        elif "*" in thanks:
            thanks_txt = self._tr(ov, thanks["*"])
        else:
            thanks_txt = t_sys("thanks_default", L)
        if c["do"] == "donate":
            left = self._need(c) - self._count(st["prog"].get(f"{task['id']}#{i}", 0))
            sum_ = min(left, balance(self.sim, p))
            if sum_ <= 0:
                return {"ok": False, "text": t_sys("no_money", L)}
            add_money(self.sim, p, -sum_, "пожертвование")
            self._feed({"who": who_of(p)}, "donate", sum_, npc=n)
            return {"ok": True, "text": thanks_txt}
        items = pget(body, "items") or {}
        if bits[3] not in self._givable(c, items, 99):
            return {"ok": False, "text": t_sys("no_item", L)}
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
        return {"ok": True, "text": thanks_txt}

    # ---- что показать
    AT_HOME = {"eat": ("fridge", "Холодильник"), "cook": ("cook", "Плита"), "drink": ("drink", "Кран"), "saved": ("chest", "Сундук"), "sleep_own": ("bed", "Ваша кровать")}

    def _homely(self, task: Dict[str, Any]) -> bool:
        return any(c["do"] in self.AT_HOME or c.get("home") for c in self._parts(task))

    def _food(self, pid: str, do: str = "eat") -> str:
        """Еда в сумке: за ней никуда идти не надо."""
        aid, b = getattr(getattr(self.sim, "vitals", None), "aid", None), player_of(self.sim, pid)
        return (aid._bag(b, "drink" if do == "drink" else "food") or {}).get("label", "") if aid is not None and b is not None else ""

    def _meal(self, pid: str) -> Optional[Dict[str, Any]]:
        """Сумка пуста: холодильник, если в нём есть еда, иначе ближайшее место, где кормят."""
        vit, homes = getattr(self.sim, "vitals", None), getattr(self.sim, "homes", None)
        known, h = getattr(vit, "items", None) or {}, homes.home_of(pid) if homes is not None else None
        if h and any(n > 0 and (known.get(i) or {}).get("kind") == "food" for i, n in (h.get("chest") or {}).get("items", {}).items()):
            return self._own(pid, "eat")
        q = vit.aid.nearest(pid, "hunger") if getattr(vit, "aid", None) is not None else None
        return {k: v for k, v in q.items() if k != "dist"} if q and q.get("x") is not None else None

    def _own(self, pid: str, do: str, lang: str = "ru") -> Optional[Dict[str, Any]]:
        """Дома — сама вещь на своём этаже, снаружи — дверь своего подъезда."""
        from .actions import classify
        _label_keys = {"eat": "home_fridge", "cook": "home_stove", "drink": "home_tap", "saved": "home_chest", "sleep_own": "home_bed"}
        homes, b, slots = getattr(self.sim, "homes", None), player_of(self.sim, pid), getattr(self.sim, "slots", None)
        h = homes.home_of(pid) if homes is not None else None
        if not h or b is None:
            return None
        bid, place, want, _ = h["building"], homes.place_of(pid), *self.AT_HOME.get(do, ("bed", "Ваша кровать"))
        label = t_sys(_label_keys.get(do, "home_bed"), lang)
        at = self.sim.physics.locate(b.x, b.y, b.z)[0] == bid if getattr(self.sim, "physics", None) is not None else False
        lift = lambda y: {"near": True, **({"lift": 1 if y > b.y else -1} if abs(y - b.y) > 2 else {})}       # на другом этаже
        if at and slots is not None:
            if want != "bed":
                near = min((i for i in slots.items.inside(place) if classify(i) == want), key=lambda i: math.hypot(i["x"] - b.x, i["z"] - b.z) + 6 * abs(i["y"] - b.y), default=None)
                if near is not None:
                    return {"x": round(near["x"], 1), "y": round(near["y"], 1), "z": round(near["z"], 1), "label": label, **lift(near["y"])}
                if do in ("eat", "cook"):
                    return None
            bed = homes.bed_place(str(h["bed"]))
            if bed is not None:
                x, y, z = bed["stand"][:3]
                return {"x": round(x, 1), "y": round(y, 1), "z": round(z, 1), "label": t_sys("home_bed", lang), **lift(y)}
        eco, est = getattr(self.sim, "economy", None), getattr(self.sim, "estate", None)
        u = est.units.get(h.get("unit")) if est is not None else None
        q = eco.entrance(bid, f"door_entry~e{u['entrance']}f0" if u and u.get("entrance") else "") if eco is not None and hasattr(eco, "entrance") else {}
        return {"x": q["x"], "y": 0.0, "z": q["z"], "label": t_sys("home_house", lang), "door": True} if q.get("x") is not None else None

    def place_target(self, place: str) -> Optional[Dict[str, Any]]:
        if place not in self._places:
            return None
        x, z, _ = self._places[place]
        return {"x": round(x, 1), "y": 0.0, "z": round(z, 1), "label": self._label(place)}

    def _target(self, pid: str, task: Dict[str, Any], lang: str = "ru") -> Optional[Dict[str, Any]]:
        """Куда идти сейчас. Вместо места бывает {wait: когда откроется} или {bag: что съесть из сумки}."""
        return self.near.by_tram(pid, self._aim(pid, self._form(task), lang))

    def _aim(self, pid: str, task: Dict[str, Any], lang: str = "ru") -> Optional[Dict[str, Any]]:
        st = self.state[pid]
        for i, c in enumerate(self._parts(task)):
            if st["prog"].get(f"{task['id']}#{i}!"):
                continue
            seen = st["prog"].get(f"{task['id']}#{i}", [])
            seen = seen if isinstance(seen, list) else []
            homes = getattr(self.sim, "homes", None)
            place, npc = None, None
            if self._homely({"cond": c}):
                if c["do"] in ("eat", "drink") and self.near.on and self._food(pid, c["do"]) and not any(k in c for k in ("item", "cat", "source")):
                    return {"bag": self._food(pid, c["do"])}
                if c["do"] == "eat" and self._food(pid):
                    continue
                own = self._meal(pid) if c["do"] == "eat" else self._own(pid, c["do"], lang)
                if own:
                    return own
            if self.near.on and (c.get("near") or c["do"] in NEAR_VERBS and not any(k in c for k in ("npc", "shop", "building", "poi"))):
                own = self.near.target(pid, c, seen)
                if own:
                    return own
            if c["do"] == "visit_home" or c["do"] == "knock":
                npc_id = next((n for n in _ids(c.get("npc", [])) if homes and homes.npc_home.get(n) not in seen), None)
                place = homes.npc_home.get(npc_id) if npc_id else None
                b = player_of(self.sim, pid)
                if "npc" not in c and homes and b is not None:          # годится любой дом: ведём к ближайшему
                    place = min((h for h in homes.npc_home.values() if h in self._places and h not in seen),
                                key=lambda h: math.hypot(self._places[h][0] - b.x, self._places[h][1] - b.z), default=None)
            elif "npc" in c:
                npc_id = next((n for n in _ids(c["npc"]) if n not in seen and n != "*"), None)
                npc = homes._npc(npc_id) if homes and npc_id else None
            elif c["do"] == "sleep_own" or c.get("home") or c["do"] in ("saved", "comfort", "home_condition"):
                h = homes.home_of(pid) if homes else None
                place = h["building"] if h else None
            else:
                thing = self._thing(pid, c, seen) if not any(k in c for k in ("poi", "shop")) else None
                if thing:
                    return thing
                place = next((x for x in _ids(c.get("poi") or c.get("building") or c.get("shop") or task.get("at") or []) if x in self._places and x not in seen), None)
                if place is None and c["do"] == "buy" and c.get("item"):
                    eco = getattr(self.sim, "economy", None)
                    place = eco.shop_for(_ids(c["item"])[0]) if eco is not None and hasattr(eco, "shop_for") else None
            if npc is not None:
                return {"x": round(pget(npc, "x", 0.0), 1), "y": round(pget(npc, "y", 0.0), 1), "z": round(pget(npc, "z", 0.0), 1), "label": pget(npc, "name", "")}
            place = place if place in self._places else str(place or "").split("/")[0]      # квартира: метка на доме
            if place in self._places:
                return self.place_target(place)
        return None

    def _thing(self, pid: str, c: Dict[str, Any], seen: List[Any]) -> Optional[Dict[str, Any]]:
        """Дело без адреса: сам питомец, ближайшая сухая клумба, место сбора, поломка, праздник или житель с просьбой."""
        from .actions import classify
        sim, b, do = self.sim, player_of(self.sim, pid), c["do"]
        q, ev, slots, L = getattr(sim, "quests", None), getattr(sim, "events", None), getattr(sim, "slots", None), []
        if b is None:
            return None
        at = lambda e, label: {"x": pget(e, "x", 0.0), "y": pget(e, "y", 0.0), "z": pget(e, "z", 0.0), "label": label}
        if do == "use" and c.get("kind") == "pet" and q is not None:
            e = q.ent(c["id"]) if c.get("id") else None
            L = [at(e, pget(e, "name", ""))] if e is not None else []
        elif do == "repair" and ev is not None:
            L = [at(x, x["label"]) for x in getattr(ev, "broken", {}).values() if x["kind"] in ("lamp", "fence")]
        elif do == "attend_event" and ev is not None:
            L = [at(e, e["title"]) for e in ev.active.values() if e["kind"] == c.get("event", e["kind"])]
        elif do == "quest_done" and q is not None and not any(who_of(pid) in x["players"] for x in q.active.values()):
            L = [at(e, pget(e, "name", "")) for o in q.visible(pid) if o["need_rep"] <= int(pget(b, "rep", 0) or 0) and not q._asleep(o["giver"])
                 for e in (q.ent("n:" + o["giver"]),) if e is not None]
        elif do in ("water", "gather", "use") and slots is not None:
            want = {"water": "garden", "gather": "fish" if c.get("item") == "fish_raw" else "gather"}.get(do)
            key = (do, str(c.get("kind")), str(c.get("item")), str(c.get("building")))
            if key not in self._spots:                          # вещи города стоят на месте, искать их каждый раз незачем
                self._spots[key] = [i for i in slots.items.values() if (classify(i) == want if want else i["kind"] == c.get("kind")) and "work" not in (i.get("tags") or ())
                                    and (i.get("b") == c["building"] if c.get("building") else not i.get("b"))
                                    and (do != "gather" or "item" not in c or want == "fish" or self._gathers(i) in _ids(c["item"]))]
            obj, now, frost = sim.objects, abs_hours(sim), getattr(sim.clock, "season", "") == "winter"
            L = [at(i, i["label"]) for i in self._spots[key] if i["id"] not in seen and now - obj.get(i["id"]).get("watered", -99) >= 4 and obj.get(i["id"]).get("until", -1) <= now
                 and not (frost and want == "gather" and self._gathers(i) not in ("wood", "egg"))]
        best = min(L, key=lambda p: math.hypot(p["x"] - b.x, p["z"] - b.z) + 6 * abs(p["y"] - b.y), default=None)
        return best and {**best, **{k: round(best[k], 1) for k in "xyz"}}

    @staticmethod
    def _gathers(i: Dict[str, Any]) -> str:
        from .actions import GATHER
        return next((g[1] for g in GATHER if re.search(g[0], f"{i['kind']} {i['id']} {i.get('ref') or ''}")), "")

    def _hint(self, text: str, lang: str = "ru") -> str:
        """{home:maria} → адрес дома Марии."""
        homes = getattr(self.sim, "homes", None)

        def address(m: Any) -> str:
            card = homes.card(homes.npc_home.get(m[1]) or "") if homes is not None else None
            return (card or {}).get("address") or t_sys("map_address", lang)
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

    def _asleep(self, pid: str) -> bool:
        vit = getattr(self.sim, "vitals", None)
        return bool(vit is not None and vit.ensure(pid).get("sleep_h"))

    def _task_view(self, p: str, st: Dict[str, Any], t: Dict[str, Any], reward: Dict[str, Any], main: bool, lang: str = "ru", ov: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        ov = self._ov(lang) if ov is None else ov
        is_night = t["id"] not in st["done"] and t.get("night") is not None and self._hour_ok(t["night"])
        now = t if t["id"] in st["done"] else self._form(t)
        done, parts, need = t["id"] in st["done"], self._parts(now), self._size(now)
        tday = self.by_id.get(t["id"], (st["day"], t))[0]
        tov = self._task_ov(ov, tday, t["id"])
        nov = (tov.get("night") or {}) if is_night else tov
        text = nov.get("text") or self._tr(ov, now["text"])
        raw_hint = nov.get("hint") or self._tr(ov, now.get("hint", ""))
        out = {"id": t["id"], "text": text, "done": done, "main": main, "hint": self._hint(raw_hint, lang), "reward": reward}
        if need > 1:
            out["progress"] = [need if done else self.progress(p, t)[0], need]
            if all(c["do"] == "work" for c in parts):
                out["unit"] = {"uk": "хв", "en": "min"}.get(lang, "мин")             # «13 из 30 мин»: считаются минуты работы
            elif all(c["do"] in ("earn", "saved") for c in parts):
                out["unit"] = {"en": "coins"}.get(lang, "монет")
        target = None if done else self._target(p, t, lang)
        step_idx = next((i for i, c in enumerate(parts) if "t" in c and not st["prog"].get(f"{now['id']}#{i}!")), None) if not done else None
        now_do = parts[step_idx]["t"] if step_idx is not None else ""
        if now_do:
            s_ov = (nov.get("steps") or {})
            now_do = s_ov.get(str(step_idx)) or self._tr(ov, now_do)
        if now_do and self._asleep(p) and any(c["do"] == "sleep_own" for c in parts):
            now_do, target = t_sys("sleeping_morning", lang), None      # SLEEP_MIN_HOURS в любой час; стрелка к своей же кровати не нужна
        if "сумк" in now_do and not (target and "bag" in target):        # сумка уже пуста: не посылаем в неё, говорим, куда идти
            at = (target or {}).get("label", "")
            at = at[:1].lower() + at[1:] if at.startswith(("Ваш", "Кран", "Холодильник")) else at
            now_do = ("Поешьте" if "хлеб" in now_do else "Попейте") + (f": {at}" if at else "")
        if now_do:
            out["now"] = now_do                 # что делать прямо сейчас, одной короткой фразой
        if target and "wait" in target:
            out["step"] = self._tr(ov, target["wait"])
        elif target and "bag" in target:
            out["open"] = "bag"
            if not now_do:
                out["step"] = target["bag"]
        elif target:
            out["target"] = target
        elif not done and any(c["do"] == "eat" for c in parts) and self._food(p):
            out["step"] = self._food(p)
        return out

    def payload(self, pid: Any, lang: Optional[str] = None) -> Dict[str, Any]:
        p, st = pid_str(pid) or str(pid), self.ensure(pid)
        L = self._lang(p, lang)
        ov = self._ov(L)
        day = self.day_data(st)
        if day is None:
            return {"type": "campaign", "day": st["day"], "chapter": 0, "chapterTitle": "", "title": "", "story": "", "tasks": [], "reward": {}, "total": self.total}
        chapter = next((c for c in self.data["chapters"] if c["id"] == day["chapter"]), {"title": ""})
        ch_ov = (ov.get("chapters") or {}).get(str(day["chapter"])) or {}
        ch_title = ch_ov.get("title") or self._tr(ov, chapter["title"])
        dov = self._day_ov(ov, st["day"])
        d_title = dov.get("title") or self._tr(ov, day["title"])
        d_story = dov.get("story") or self._tr(ov, day["story"])
        tasks = [self._task_view(p, st, t, day["reward"] if t["id"] == day["main"]["id"] else t.get("reward") or self.side_reward, t["id"] == day["main"]["id"], L, ov)
                 for t in [day["main"], *day["side"]]]
        recap = next((f["recap"] for f in self.data.get("festival", []) if f["id"] == st["festival"]), "")
        if st["festival"] and recap:
            fov = (ov.get("festival") or {}).get(st["festival"]) or {}
            recap = fov.get("recap") or self._tr(ov, recap)
        unlocks_out = [((ov.get("unlocks") or {}).get(u.get("id")) or self._tr(ov, u["text"])) for u in day.get("unlocks", [])]
        msg = {"type": "campaign", "day": st["day"], "chapter": day["chapter"], "chapterTitle": ch_title, "title": d_title,
               "story": d_story.replace("{festival}", recap).strip(), "tasks": tasks, "reward": day["reward"], "unlocks": unlocks_out,
               "total": self.total, "canSleep": st["main"] and not st["finished"] and not st["slept"], "finished": st["finished"], "choices": dict(st["choices"])}
        late = self._tail_tasks(st)
        if late:                                # дела прошлых дней: ничего не пропадает, но экран не завален
            msg["tasks"] = tasks + [{**self._task_view(p, st, t, t.get("reward") or self.side_reward, False, L, ov), "tail": self.by_id[t["id"]][0]} for t in late[:TAIL_SHOWN]]
            msg["tailMore"] = max(0, len(late) - TAIL_SHOWN)
        if msg["canSleep"] and self.near.on:
            msg["bed"] = self.near.by_tram(p, self._own(p, "sleep_own", L))
            msg["asleep"], msg["care"] = self._asleep(p), self._care(p, L)
        if st["slept"] and not st["finished"]:
            msg["nextDayIn"] = round(self._hours_left(st), 1)      # игровых часов до нового дня
        elif msg["canSleep"]:
            msg["nextDayIn"] = round(self._hours_left(st), 1)      # выспаться можно раньше: строка задания не обещает утро
        if st["finished"]:
            msg["finale"] = self.finale_for(p, lang=L) if ov else st["finale"]
        living = getattr(self.sim, "living", None)
        msg["pay"] = living.terms(p if p.startswith("p:") else f"p:{p}") if living is not None else None      # which part of a reward waits for a shift
        if st["endgame"]:                       # finished=False: экран показывает задачи недели вместо финала
            w = self.data["weekly"]
            wov = ov.get("weekly") or {}
            wg_ov = wov.get("goals") or {}
            wtitle = wov.get("title") or self._tr(ov, w["title"])
            wstory = wov.get("story") or self._tr(ov, w["story"])
            msg.update(endgame=True, finished=False, title=wtitle, story=wstory, chapterTitle=wtitle, reward=w["reward"], unlocks=[], tasks=[
                {"id": d["id"], "text": (wg_ov.get(d["id"]) or {}).get("text") or self._tr(ov, d["text"]), "done": g["done"], "main": False,
                 "hint": (wg_ov.get(d["id"]) or {}).get("hint") or self._tr(ov, d["hint"]), "reward": w["reward"], "mine": g["by"].get(p, 0),
                 "progress": [need if g["done"] else min(need, int(sum(g["by"].values()))), need]} for d, g, need in self._goals()])
        festive = self._holiday_tasks(st)
        if festive:
            h = self.data["holiday"]
            hov = ov.get("holiday") or {}
            msg["holiday"] = {"title": hov.get("title") or self._tr(ov, h["title"]), "story": hov.get("story") or self._tr(ov, h["story"])}
            msg["tasks"] = msg["tasks"] + [{**self._task_view(p, st, t, t.get("reward") or self.side_reward, False, L, ov), "holiday": True} for t in festive]
        if st["day"] > 30 or st["pages"]:
            p_ov = ov.get("pages") or {}
            msg["pages"] = {
                "total": len(self.pages),
                "found": [{
                    "id": self.pages[x]["id"],
                    "n": self.pages[x]["n"],
                    "title": (p_ov.get(x) or {}).get("title") or self._tr(ov, self.pages[x]["title"]),
                    "text": (p_ov.get(x) or {}).get("text") or self._tr(ov, self.pages[x]["text"]),
                } for x in st["pages"]],
                "hints": [(p_ov.get(x["id"]) or {}).get("hint") or self._tr(ov, x["hint"]) for x in self._hidden_pages(st)],
            }
        return msg

    def send(self, pid: Any) -> None:
        if player_of(self.sim, pid) is not None:
            push(self.sim, pid, self.payload(pid))

    # ---- тик: условия по состоянию
    def tick(self, dt: float) -> None:
        was, self._acc = self._acc, self._acc + dt              # каждый игрок раз в POLL_SECONDS, но не все в одном тике
        turns = {k % 10 for k in range(int(was / POLL_SECONDS * 10), int(self._acc / POLL_SECONDS * 10))}
        self._acc %= POLL_SECONDS
        self._turn += 0 in turns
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
            slow = self._tail_tasks(st)
            slow = slow[self._turn % 8::8] if len(slow) > 8 else slow         # хвостов может набраться сотня: по восьмой части за раз
            now = [self.progress(pid, t) for t in self._day_tasks(st) + self._holiday_tasks(st) if t["id"] not in st["done"]]
            if any(cur >= need for cur, need in (self.progress(pid, t) for t in slow)):
                self._settle(pid, st)
            if now != st.get("last"):
                st["last"] = now
                self._settle(pid, st)
            way = self._way(pid, st)            # вошёл домой, поднялся, доел хлеб, сел в трамвай, магазин закрылся: стрелка ведёт дальше
            if way != self._ways.get(pid):
                new, self._ways[pid] = pid in self._ways, way
                if new:
                    self.send(pid)

    def _care(self, pid: str, lang: str = "ru") -> Optional[Dict[str, Any]]:
        """Перед сном: с пустой водой или едой спать рано, сначала кран или сумка, если это рядом."""
        v = getattr(self.sim, "vitals", None)
        if v is None or not hasattr(v, "aid") or self._asleep(pid):
            return None
        for need, key in (("thirst", "care_thirst"), ("hunger", "care_hunger")):
            to = v.aid.nearest(pid, need) if v.ensure(pid)[need] < CARE else None
            text = t_sys(key, lang)
            if to and to.get("item"):
                return {"text": text, "open": "bag"}
            if to and to["dist"] <= CARE_FAR:
                return {"text": text, "target": {k: v for k, v in to.items() if k != "dist"}}
        return None

    def _way(self, pid: str, st: Dict[str, Any]) -> List[Any]:
        """По чему видно, что стрелку пора обновить. Движение собеседника на пару метров не считается."""
        day = [t for t in self._day_tasks(st) if t["id"] not in st["done"]]
        if not self.near.on:
            return [self._target(pid, t) for t in self._open(st) if self._homely(t)]
        L = [self._target(pid, t) for i, t in enumerate(day)
             if i == 0 or self._homely(t) or any(c["do"] in ("water", "gather", "repair", "attend_event", "quest_done") or c.get("kind") == "pet" for c in self._parts(t))]
        if st["main"] and not st["slept"]:
            L.append(self.near.by_tram(pid, self._own(pid, "sleep_own")))
            c = self._care(pid)
            L.append(c and {"care": c["text"], **(c.get("target") or {})})
        return [self._asleep(pid)] + [q and {**q, **({"x": round(q["x"] / 8), "z": round(q["z"] / 8), "y": round(q.get("y", 0) / 2)} if "x" in q else {})} for q in L]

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
            day = self.day_data(st)
            if day and st["main"] and not st["finished"] and day["main"]["id"] not in st["done"]:
                st["done"].append(day["main"]["id"])            # день сохранён до того, как главное дело получило другое место
            st["tail"] = [x for x in st["tail"] if x[1] in self.by_id]
