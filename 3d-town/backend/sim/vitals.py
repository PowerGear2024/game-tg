"""Показатели жизни игроков: голод, жажда, силы, чистота, тепло, здоровье (CONTRACT §8).

Как подключается:
  sim.vitals = Vitals(sim); каждый тик sim.vitals.tick(dt)
  join(pid) при входе, leave(pid) при выходе, respawn(pid) по команде клиента.
  touch(pid) — живой ввод игрока (шаг, клик, чат); rest(pid) — связь пропала, персонаж дремлет.
Кто отошёл, тот не умирает: DOZE_SECONDS без ввода — дрёма (нужды не ниже OFFLINE_FLOOR, здоровье не падает, событие doze(who)),
AWAY_SECONDS — событие away(who), сервер завершает сеанс и персонаж спит дома. Скачок часов и догон после перезапуска щадят так же.
  eat(pid, item) / drink(pid, item=None, source=None) / use_object(pid, kind) возвращают {ok, text}.
Предмет из инвентаря здесь не списывается: это делает вызывающий код (actions/economy).
События: doze(who), away(who), slept(who, bed, hours), ate(who, item), drank(who, item, source), died(who, summary).
"""

from __future__ import annotations

import json
import math
import os
import time
from typing import Any, Dict, List, Optional

from .aid import Aid
from .ledger import TABLE, money_text, ok, price_of

# --------------------------------------------------------------------------- константы
KEYS = ("hunger", "thirst", "energy", "hygiene", "warmth")

# Расход в единицах за игровой час при обычной ходьбе.
DRAIN = {"hunger": 100 / 20, "thirst": 100 / 14, "energy": 100 / 20, "hygiene": 100 / 48}

# Множители расхода по занятию.
ACTIVITY = {
    "sleep": {"hunger": 0.35, "thirst": 0.35, "energy": 0.0, "hygiene": 0.4},
    "rest": {"hunger": 0.85, "thirst": 0.85, "energy": 0.6, "hygiene": 0.8},
    "idle": {"hunger": 1.0, "thirst": 1.0, "energy": 0.9, "hygiene": 1.0},
    "walk": {"hunger": 1.0, "thirst": 1.0, "energy": 1.0, "hygiene": 1.0},
    "run": {"hunger": 1.5, "thirst": 1.7, "energy": 1.7, "hygiene": 1.6},
    "work": {"hunger": 1.3, "thirst": 1.4, "energy": 1.4, "hygiene": 2.0},
}
WORK_ANIMS = {"dig", "hammer", "saw", "sweep", "repair", "carry", "carry_walk", "water", "cook", "wash"}
REST_ANIMS = {"sit", "sit_talk", "sit_eat", "sit_read", "sit_phone", "rest", "read", "chess", "fish"}

HOT_TEMP = 26.0            # жарче — пить хочется сильнее
HOT_THIRST = 1.25
SLEEP_ENERGY = 45.0        # восстановление сил в час сна в своей кровати
SLEEP_MIN_HOURS = 0.5      # столько надо проспать, чтобы ночь засчиталась (1 реальная минута)

# Тепло: «ощущаемая температура» = воздух + одежда − ветер − промокание.
COMFORT_FEEL = 14.0
COLD_RATE = 0.75           # единиц тепла в час за каждый градус ниже комфорта
COLD_RATE_MAX = 26.0
WARM_UP_OUT = 14.0
WARM_UP_IN = 45.0
WARM_UP_FIRE = 110.0
FIRE_RADIUS = 5.0
WIND_CHILL = 5.0
WET_CHILL = 9.0
SOAK_RATE = {"rain": 1.4, "storm": 2.6, "snow": 0.5}   # промокание за час без зонта
DRY_RATE_IN, DRY_RATE_OUT, DRY_RATE_FIRE = 1.5, 0.5, 5.0
INSULATION = {
    "top": {"coat": 13, "jacket": 10, "sweater": 7, "hoodie": 7, "uniform": 6, "vest": 5, "overalls": 5,
            "shirt": 3, "blouse": 3, "dress": 3, "pajama": 3, "tshirt": 1},
    "bottom": {"trousers": 3, "jeans": 3, "leggings": 2, "skirt": 1, "shorts": 0, "none": 0},
    "shoes": {"boots": 3, "shoes": 2, "sneakers": 1, "slippers": 0, "sandals": 0},
    "hat": {"earflap": 3, "beanie": 3, "headscarf": 2},
}
DEFAULT_TEMP = {"spring": 13.0, "summer": 24.0, "autumn": 9.0, "winter": -6.0}

# Здоровье: потеря за час, когда показатель на нуле. Одна жажда — смерть за 6 ч, один голод — за 12.
HEALTH_LOSS = {"thirst": 100 / 6, "hunger": 100 / 12, "energy": 100 / 20, "warmth": 100 / 10}
HEALTH_REGEN = 6.0         # в час, если всё важное выше REGEN_MIN
REGEN_MIN = 40.0
REGEN_SLEEP = 2.0

WARN, CRIT = 30.0, 12.0
FOR_BAG = {"thirst": "drink", "hunger": "food"}      # что из сумки помогает
NEED_LEVELS = ((0.0, 4), (10.0, 3), (20.0, 2))      # ступени предупреждения `need`; 30 — обычная подсказка
NEED_REPEAT = 60.0         # секунд между повторами, пока нужда на нуле
STATUS_ON = 30.0
DIRTY_ON = 20.0

# Болезнь: риск копится в холоде и грязи, порог 1.0.
CHILL_RISK = 0.35          # в час при тепле ниже CRIT
SOAK_RISK = 0.12           # в час, если насквозь промок на улице
DIRTY_RISK = 0.04          # в час при чистоте ниже 8
RISK_FADE = 0.06
SICK_START = 100.0
SICK_HEAL = {"sleep": 14.0, "in": 4.0, "out": 1.5}
SICK_HEALTH_LOSS = 1.2     # в час, но не ниже SICK_HEALTH_FLOOR: одна болезнь не убивает
SICK_HEALTH_FLOOR = 25.0
CLINIC_PRICE = price_of("clinic_treatment")
TIRED_MIN = float(TABLE["wages"]["tiredMin"])
CURE = {"syrup": 100.0, "herbal_tea": 50.0, "vitamins": 30.0}   # сколько болезни снимает средство (из 100)
CLOTHES_WARMTH = 16.0      # градусов за единицу `warm` одежды из items.json; лучшая вещь в каждом слоте считается надетой

# Настроение (fun): растёт в кино (leisure.py), само понемногу проходит. Низкое ничему не вредит, хорошее бережёт силы.
FUN_START, FUN_DRAIN, FUN_GOOD, FUN_ENERGY = 50.0, 1.5, 60.0, 0.85

OFFLINE_DRAIN = 0.1
OFFLINE_FLOOR = 20.0
DOZE_SECONDS = float(os.environ.get("DOZE_SECONDS", "180"))      # реальные секунды без ввода: персонаж задремал
QUIET_SECONDS = 45.0                                              # столько без ввода — и здоровье уже не дойдёт до нуля
AWAY_SECONDS = float(os.environ.get("AWAY_SECONDS", "900"))      # сеанс окончен, персонаж спит дома
DOZE_DRAIN = 0.25

NEW_LIFE_VALUE = 80.0
# Цена гибели (не «всё»): счёт из больницы с монет при себе, еда из сумки, немного опыта.
LAST_MINUTES = 300.0       # секунд активной игры от первой нужды на нуле: раньше здоровье до конца не дойдёт
BILL_SHARE = float(TABLE.get("living", {}).get("hospitalShare", 0.2))
BILL_MAX = int(TABLE.get("living", {}).get("hospitalMax", 300))
BILL_MIN = int(TABLE.get("living", {}).get("hospitalMin", 40))
GIFT_DAYS, GIFT_WHY = 5, "первое лечение новичка"
BILL_WHY = "счёт из больницы"
WAKE_VALUES = (60.0, 45.0, 30.0)     # все нужды после больницы, суп уже посчитан: первый раз, второй и дальше за VISIT_HOURS
WAKE_HEALTH = 60.0
VISIT_HOURS = 72.0         # игровые часы самого игрока в сети
POOR = 300                 # с таким кошельком экран больницы показывает путь к работе
DEATH_XP_KEEP = 0.90

SEND_EVERY = 5.0
STEP_SECONDS = 1.0
TURNS = 5
MAX_STEP_HOURS = 1.0       # больше часа за один шаг не считаем
JUMP_RATIO = 3.0           # часы ушли вперёд во столько раз дальше обычного — это скачок времени, он не вредит

# Еда и питьё, если у предмета в items.json нет явных чисел.
FALLBACK_FOOD = {
    "meal": {"hunger": 45, "thirst": 5, "energy": 6}, "soup": {"hunger": 42, "thirst": 18, "warmth": 20},
    "bread": {"hunger": 28}, "bun": {"hunger": 24}, "pie": {"hunger": 34}, "cake": {"hunger": 26, "energy": 6},
    "fruit": {"hunger": 14, "thirst": 10}, "vegetable": {"hunger": 14, "thirst": 6}, "fish": {"hunger": 20},
    "snack": {"hunger": 20}, "food": {"hunger": 25},
}
FALLBACK_DRINK = {
    "water": {"thirst": 45}, "tea": {"thirst": 38, "warmth": 25}, "coffee": {"thirst": 24, "energy": 16, "warmth": 20},
    "juice": {"thirst": 40, "hunger": 5}, "milk": {"thirst": 34, "hunger": 10}, "drink": {"thirst": 35},
}
# Бесплатные действия с предметами обстановки (kind интерактива).
OBJECT_EFFECT = {
    "drink": {"thirst": 45}, "well": {"thirst": 50}, "sink": {"thirst": 45}, "kitchen_sink": {"thirst": 45},
    "shower": {"hygiene": 100, "warmth": 15}, "bathtub": {"hygiene": 100, "warmth": 25}, "bath": {"hygiene": 100, "warmth": 25},
    "wash": {"hygiene": 25}, "bath_sink": {"hygiene": 25},
}
DRINK_KINDS = {"drink", "well", "sink", "kitchen_sink"}

NEED_TEXT = {
    "thirst": ("Вы давно не пили", "Вас мучает жажда", "Воды! Без неё вы скоро упадёте"),
    "hunger": ("Вы давно не ели", "Вы очень голодны", "Вы падаете от голода"),
    "energy": ("Вы клюёте носом", "Силы на исходе, ложитесь спать", "Вы валитесь с ног, срочно в кровать"),
    "warmth": ("Вы озябли", "Вы сильно замёрзли", "Вы коченеете, срочно в тепло"),
}
STATUS_TEXT = {"hunger": "голод", "thirst": "жажда", "energy": "усталость", "warmth": "холод"}
WARN_TEXT = {
    "hunger": ("Пора поесть: кафе, пекарня или своя кухня.", "Вы очень голодны. Срочно поешьте, иначе здоровье начнёт падать!"),
    "thirst": ("Хочется пить: подойдёт любой кран, колодец или кафе.", "Сильная жажда! Найдите воду прямо сейчас."),
    "energy": ("Вы устали. Пора домой, в свою кровать.", "Силы на исходе. Ложитесь спать дома, иначе здоровье начнёт падать!"),
    "warmth": ("Становится холодно: оденьтесь теплее или зайдите в дом.", "Вы замерзаете! Срочно в тепло, к камину."),
    "health": ("Здоровье пошатнулось. Поешьте, попейте и отдохните.", "Жизнь в опасности! Клиника открыта круглосуточно."),
}
CAUSE_TEXT = {"thirst": "жажда", "hunger": "голод", "energy": "истощение без сна", "warmth": "холод", "sick": "болезнь"}


# --------------------------------------------------------------------------- общие помощники LIFE
def pid_str(who: Any) -> Optional[str]:
    """'p:12' / 12 / '12' → '12'; жители и прочее → None."""
    if who is None:
        return None
    s = str(who)
    if s.startswith("p:"):
        return s[2:]
    return None if ":" in s else s


def who_of(pid: Any) -> str:
    s = str(pid)
    return s if ":" in s else "p:" + s


def player_of(sim: Any, pid: Any) -> Any:
    players = getattr(sim, "players", None) or {}
    s = pid_str(pid)
    if s is None:
        return None
    for key in (s, "p:" + s):
        if key in players:
            return players[key]
    try:
        return players.get(int(s))
    except ValueError:
        return None


def pget(obj: Any, key: str, default: Any = None) -> Any:
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def pset(obj: Any, key: str, value: Any) -> None:
    if isinstance(obj, dict):
        obj[key] = value
    else:
        try:
            setattr(obj, key, value)
        except AttributeError:      # __slots__
            pass


def push(sim: Any, pid: Any, msg: Dict[str, Any]) -> None:
    p = pid_str(pid)
    if p is None:
        return
    key: Any = p
    players = getattr(sim, "players", None) or {}
    if p not in players:
        try:
            if int(p) in players:
                key = int(p)
        except ValueError:
            pass
    sim.bus.push(("player", key), msg)


def toast(sim: Any, pid: Any, text: str, kind: str = "info") -> None:
    push(sim, pid, {"type": "toast", "text": text, "kind": kind})


def listen(bus: Any, kind: str, fn: Any) -> None:
    """Подписка, не зависящая от того, как шина передаёт данные: fn(**data), fn(data) или fn(kind, data)."""
    def handler(*args: Any, **data: Any) -> None:
        for a in args:
            if isinstance(a, dict):
                data = {**a, **data}
        fn(data)
    bus.on(kind, handler)


def abs_hours(sim: Any) -> float:
    return float(pget(getattr(sim, "clock", None), "abs_hours", 0.0) or 0.0)


def slot_id(p: Any) -> Optional[str]:
    """Id интерактива, который занимает игрок, в каком бы виде сервер его ни хранил."""
    s = pget(p, "slot")
    if not s:
        return None
    if isinstance(s, str):
        return s
    if isinstance(s, dict):
        return s.get("interactId") or s.get("id")
    if isinstance(s, (tuple, list)) and s and isinstance(s[0], str):
        return s[0]
    return None


def add_money(sim: Any, pid: Any, amount: int, why: str, other: str = "treasury") -> bool:
    """Начислить (+) или списать (−) деньги игрока; other — вторая сторона перевода. Деньги ведёт только Economy, без неё (тесты) — тело."""
    if not amount:
        return True
    eco, p, who = getattr(sim, "economy", None), player_of(sim, pid), who_of(pid)
    if eco is not None:
        return bool(eco.transfer(other, who, amount, why) if amount > 0 else eco.transfer(who, other, -amount, why))
    if p is None or (pget(p, "money", 0) or 0) + amount < 0:
        return False
    pset(p, "money", (pget(p, "money", 0) or 0) + amount)
    return True


def balance(sim: Any, pid: Any) -> int:
    eco = getattr(sim, "economy", None)
    if eco is not None:
        try:
            return int(eco.balance(who_of(pid)))
        except Exception:
            pass
    return int(pget(player_of(sim, pid), "money", 0) or 0)


def shared_json(name: str) -> Any:
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "shared", name)
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


def load_items() -> Dict[str, Dict[str, Any]]:
    raw = shared_json("items.json") or {}
    if isinstance(raw, dict) and "items" in raw:
        raw = raw["items"]
    if isinstance(raw, list):
        return {str(i["id"]): i for i in raw if isinstance(i, dict) and "id" in i}
    return {k: v for k, v in raw.items() if isinstance(v, dict)}


# --------------------------------------------------------------------------- показатели
class Vitals:
    def __init__(self, sim: Any) -> None:
        self.sim = sim
        self.items = load_items()
        self.state: Dict[str, Dict[str, Any]] = {}
        self.memorial: List[Dict[str, Any]] = []     # камни прежних лет; новых нет: теперь больница успевает
        self._had: Dict[tuple, bool] = {}       # (игрок, нужда) -> в последнем совете была еда из сумки
        self.aid = Aid(sim)
        self.time_scale = 1.0                        # во сколько раз сервер ускоряет время (только для отладки)
        self.jumping = False                         # идёт догон или скачок часов (ставит Sim.advance)
        self._turns = self._new_turns(abs_hours(sim))
        self._fires = self._collect_fires()
        b = sim.bus
        for kind, stat in (("quest_done", "quests"), ("delivered", "deliveries"), ("repaired", "repairs"), ("gathered", "gathered")):
            listen(b, kind, lambda d, st=stat: self._count(d, st))
        listen(b, "talked", self._on_talked)

    @staticmethod
    def _new_turns(now: float) -> List[List[float]]:
        """Игроки поделены на TURNS частей, каждая считается раз в STEP_SECONDS, но в разных тиках: [фаза, секунд с прошлого раза, игровое время]."""
        return [[k * STEP_SECONDS / TURNS, 0.0, now] for k in range(TURNS)]

    # ---- жизненный цикл
    def _new(self, now: float) -> Dict[str, Any]:
        st: Dict[str, Any] = {k: NEW_LIFE_VALUE for k in KEYS}
        st.update(health=100.0, warmth=100.0, soak=0.0, risk=0.0, sick=0.0, fun=FUN_START, dead=False, online=False, summary=None,
                  born=now, bornReal=time.time(), life=1, last=now, sleep_h=0.0, slept_sent=False,
                  stats={"meals": 0, "drinks": 0, "nights": 0, "quests": 0, "deliveries": 0, "repairs": 0, "gathered": 0, "km": 0.0},
                  met=[], warned={}, zero=0.0, idle=0.0, doze=False, gone=False, hands=False)
        return st

    def ensure(self, pid: Any) -> Dict[str, Any]:
        p = pid_str(pid) or str(pid)
        if p not in self.state:
            self.state[p] = self._new(abs_hours(self.sim))
        return self.state[p]

    def join(self, pid: Any, away_hours: Optional[float] = None) -> Dict[str, Any]:
        """Вход в игру: досчитать время офлайн и вернуть показатели для welcome."""
        st, now = self.ensure(pid), abs_hours(self.sim)
        if not st["online"]:
            if st["dead"]:                      # закрыл игру на экране смерти
                self.respawn(pid, home=True)
                away_hours = 0.0
                toast(self.sim, pid, "Вас вылечили в больнице, вы отоспались дома. Вещи и дом на месте.", "info")
            away = max(0.0, now - st["last"]) if away_hours is None else max(0.0, away_hours)
            self._offline(pid, st, away)
            st["zero"] = 0.0                    # вернулся к пустым нуждам: последние минуты считаются заново
            self.again(pid)
        st = self.ensure(pid)
        st.update(online=True, last=now, pos=None, sent=None, sent_at=0.0, status=None, idle=0.0, doze=True, gone=False, hands=False)     # до первого ввода в безопасности
        return self.payload(pid)

    def again(self, pid: Any) -> None:
        """Экран открыт заново: крупные предупреждения показать ещё раз."""
        st = self.ensure(pid)
        st["warned"] = {k: min(1, v) if k in NEED_TEXT else v for k, v in st["warned"].items()}

    def touch(self, pid: Any) -> bool:
        """Живой ввод. True — игрок как раз очнулся от дрёмы."""
        st = self.ensure(pid)
        woke = st["doze"]
        st.update(idle=0.0, doze=False, gone=False, hands=True)
        if woke:
            self.send(pid)
        return woke

    def rest(self, pid: Any) -> None:
        """Связь пропала: до возвращения или до сна дома персонаж в безопасности."""
        st = self.ensure(pid)
        st.update(idle=max(st["idle"], DOZE_SECONDS), doze=True, hands=True)

    def _idle(self, pid: str, st: Dict[str, Any], sec: float) -> None:
        was = st["idle"]
        st["idle"] = was + sec / max(1e-3, self.time_scale)
        if st["idle"] >= DOZE_SECONDS and not st["doze"]:
            st["doze"] = True
            self.sim.bus.emit("doze", who=who_of(pid))
            self.send(pid)
        if st["idle"] >= AWAY_SECONDS and not st["gone"]:
            st["gone"] = True
            self.sim.bus.emit("away", who=who_of(pid))

    def leave(self, pid: Any) -> None:
        st = self.ensure(pid)
        st.update(online=False, last=abs_hours(self.sim), sleep_h=0.0, slept_sent=False)

    def _offline(self, pid: Any, st: Dict[str, Any], hours: float) -> None:
        if hours <= 0:
            return
        for k in ("hunger", "thirst", "hygiene"):
            floor = min(OFFLINE_FLOOR, st[k])
            st[k] = max(floor, st[k] - DRAIN[k] * OFFLINE_DRAIN * hours)
            if hours >= 5:                      # отоспался дома: у порога хлеб и вода от соседей
                st[k] = max(st[k], OFFLINE_FLOOR)
        st["energy"] = min(100.0, st["energy"] + SLEEP_ENERGY * hours)
        st["warmth"] = min(100.0, st["warmth"] + WARM_UP_IN * hours)
        st["soak"] = max(0.0, st["soak"] - DRY_RATE_IN * hours)
        st["sick"] = max(0.0, st["sick"] - SICK_HEAL["sleep"] * hours)
        st["health"] = min(100.0, max(st["health"], OFFLINE_FLOOR) + HEALTH_REGEN * hours * 0.5)
        if hours >= SLEEP_MIN_HOURS:
            st["stats"]["nights"] += 1
            self.sim.bus.emit("slept", who=who_of(pid), bed=self._bed(pid), hours=hours, offline=True)

    def _bed(self, pid: Any) -> Optional[str]:
        homes = getattr(self.sim, "homes", None)
        home = homes.home_of(pid) if homes else None
        return home["bed"] if home else None

    # ---- тик
    def tick(self, dt: float) -> None:
        now, due = abs_hours(self.sim), {}
        clock = getattr(self.sim, "clock", None)
        usual = float(pget(clock, "speed", 1.0) or 1.0) / float(pget(clock, "hour_seconds", 120.0) or 120.0)       # игровых часов за секунду
        for k, t in enumerate(self._turns):
            t[0] += dt
            t[1] += dt
            if t[0] >= STEP_SECONDS:
                h = max(0.0, now - t[2])
                due[k] = (t[1], min(MAX_STEP_HOURS, h), self.jumping or h > t[1] * usual * JUMP_RATIO + 0.02)
                t[0], t[1], t[2] = t[0] % STEP_SECONDS, 0.0, now
        if not due:
            return
        for pid, st in list(self.state.items()):
            turn = (int(pid) if pid.isdigit() else len(pid)) % TURNS
            if turn not in due:
                continue
            sec, hours, jump = due[turn]
            if not st["online"] or st["dead"]:
                continue
            p = player_of(self.sim, pid)
            if p is None:
                continue
            if not jump:
                self._idle(pid, st, sec)
                if not st["online"]:                # сеанс только что закончился
                    continue
            left, safe = hours, jump or st["doze"]
            while left > 1e-9 and not st["dead"]:
                h = min(0.1, left)
                self._step(pid, st, p, h, sec * h / hours, safe)
                left -= h
            st["last"] = now
            if not st["dead"] and not safe:
                self._notify(pid, st, sec)

    def activity(self, pid: Any, p: Any = None) -> str:
        p = p if p is not None else player_of(self.sim, pid)
        anim = pget(p, "anim", "idle") or "idle"
        if anim == "sleep":
            return "sleep"
        if anim in ("run", "walk", "fastwalk", "umbrella_walk"):
            return "run" if anim == "run" else "walk"
        if anim in WORK_ANIMS:
            return "work"
        return "rest" if anim in REST_ANIMS else "idle"

    def _step(self, pid: str, st: Dict[str, Any], p: Any, h: float, sec: float, safe: bool = False) -> None:
        """safe — игрок отошёл или часы прыгнули: нужды не ниже OFFLINE_FLOOR, здоровье не падает, болезнь не начинается."""
        act, inside = self.activity(pid, p), self._indoors(p)
        mult = ACTIVITY[act]
        w = getattr(self.sim, "weather", None)
        temp = self._temp(w)

        pos = (pget(p, "x", 0.0), pget(p, "z", 0.0))
        old = st.get("pos")
        moved = math.hypot(pos[0] - old[0], pos[1] - old[1]) if old else 1.0
        st["pos"] = pos
        if old and moved < 40:
            st["stats"]["km"] += moved / 1000
        if not st["hands"] and old and (moved > 0.02 or act in ("run", "walk", "work")):      # мир без сервера (проверки, боты): движение — тоже ввод
            st.update(idle=0.0, doze=False, gone=False)
        slow = DOZE_DRAIN if st["doze"] else 1.0
        low = {k: min(st[k], OFFLINE_FLOOR) if safe else 0.0 for k in KEYS}

        for k, rate in DRAIN.items():
            m = mult[k] * slow
            if k == "thirst" and not inside and temp > HOT_TEMP:
                m *= HOT_THIRST
            if k == "energy" and st["sick"] > 0:
                m *= 1.4
            if k == "energy" and st["fun"] >= FUN_GOOD:
                m *= FUN_ENERGY
            if k == "hygiene" and not inside and pget(w, "kind") in ("rain", "storm"):
                m *= 1.5
            st[k] = max(low[k], st[k] - rate * m * h)

        st["fun"] = max(0.0, st["fun"] - FUN_DRAIN * slow * h)
        self._warmth(st, p, w, temp, inside, act, h * slow)
        st["warmth"] = max(low["warmth"], st["warmth"])
        if act == "sleep":
            self._sleep(pid, st, p, h)
        else:
            st["sleep_h"], st["slept_sent"] = 0.0, False
        self._illness(pid, st, act, inside, h * slow, safe)
        self._health(pid, st, act, h * slow, sec, safe)

    def _sleep(self, pid: str, st: Dict[str, Any], p: Any, h: float) -> None:
        st["energy"] = min(100.0, st["energy"] + SLEEP_ENERGY * h * self._bed_quality(pid))
        st["sleep_h"] += h
        if st["sleep_h"] >= SLEEP_MIN_HOURS - 1e-6 and not st["slept_sent"]:
            st["slept_sent"] = True
            st["stats"]["nights"] += 1
            self.sim.bus.emit("slept", who=who_of(pid), bed=slot_id(p) or self._bed(pid), hours=st["sleep_h"], offline=False)

    def _bed_quality(self, pid: str) -> float:
        homes = getattr(self.sim, "homes", None)
        home = homes.home_of(pid) if homes else None
        return 0.85 + 0.075 * homes.comfort(homes.place_of(pid)) if home else 1.0     # 1★ 0.93 … 5★ 1.23

    def _warmth(self, st: Dict[str, Any], p: Any, w: Any, temp: float, inside: bool, act: str, h: float) -> None:
        kind = pget(w, "kind", "sunny")
        fire = self._near_fire(p)
        if inside:
            st["soak"] = max(0.0, st["soak"] - (DRY_RATE_FIRE if fire else DRY_RATE_IN) * h)
            st["warmth"] = min(100.0, st["warmth"] + (WARM_UP_FIRE if fire else WARM_UP_IN) * h)
            return
        wet_rate = SOAK_RATE.get(kind, 0.0)
        if wet_rate and not self.has_umbrella(p):
            dry = min(1.0, sum(self._worn(p, "rain").values()))
            st["soak"] = min(1.0, st["soak"] + wet_rate * (1 - dry) * float(pget(w, "intensity", 1.0)) * h)
        elif not wet_rate:
            st["soak"] = max(0.0, st["soak"] - (DRY_RATE_FIRE if fire else DRY_RATE_OUT) * h)
        feel = self.feels_like(p, temp, float(pget(w, "wind", 0.0) or 0.0), st["soak"])
        if act in ("run", "work"):
            feel += 4
        if fire:
            st["warmth"] = min(100.0, st["warmth"] + WARM_UP_FIRE * 0.6 * h)
        elif feel >= COMFORT_FEEL:
            st["warmth"] = min(100.0, st["warmth"] + WARM_UP_OUT * h)
        else:
            st["warmth"] = max(0.0, st["warmth"] - min(COLD_RATE_MAX, (COMFORT_FEEL - feel) * COLD_RATE) * h)

    def _illness(self, pid: str, st: Dict[str, Any], act: str, inside: bool, h: float, safe: bool) -> None:
        risk = 0.0
        if st["warmth"] < CRIT:
            risk += CHILL_RISK
        if st["soak"] > 0.9 and not inside:
            risk += SOAK_RISK
        if st["hygiene"] < 8:
            risk += DIRTY_RISK
        if safe:
            risk = 0.0
        st["risk"] = min(1.0, st["risk"] + risk * h) if risk else max(0.0, st["risk"] - RISK_FADE * h)
        if st["sick"] <= 0 and st["risk"] >= 1.0:
            st["sick"], st["risk"] = SICK_START, 0.0
            toast(self.sim, pid, "Вы заболели. Помогут лекарство, клиника или день в тёплой постели.", "warn")
        elif st["sick"] > 0:
            st["sick"] = max(0.0, st["sick"] - SICK_HEAL["sleep" if act == "sleep" else "in" if inside else "out"] * h)
            if st["sick"] == 0:
                toast(self.sim, pid, "Болезнь отступила. Вы снова здоровы!", "good")

    def _health(self, pid: str, st: Dict[str, Any], act: str, h: float, sec: float, safe: bool) -> None:
        loss = {k: r for k, r in HEALTH_LOSS.items() if st[k] <= 0}
        if safe and (loss or st["sick"] > 0):
            return
        if loss:
            st["zero"] += sec
            left = st["health"] - sum(loss.values()) * h
            last = st["zero"] >= LAST_MINUTES and st["idle"] < QUIET_SECONDS
            st["health"] = left if last else max(left, min(1.0, st["health"]))     # пять минут на спасение есть всегда, а без рук на экране никто не гибнет
            st["cause"] = max(loss, key=loss.get)
        elif st["sick"] > 0:
            if st["health"] > SICK_HEALTH_FLOOR:
                st["health"] = max(SICK_HEALTH_FLOOR, st["health"] - SICK_HEALTH_LOSS * h)
        elif all(st[k] >= REGEN_MIN for k in HEALTH_LOSS):
            st["health"] = min(100.0, st["health"] + HEALTH_REGEN * (REGEN_SLEEP if act == "sleep" else 1.0) * h)
        if not loss:
            st["zero"] = 0.0
        elif st["health"] <= 0:
            st["health"] = 0.0
            self.die(pid, st.get("cause", "hunger"))

    # ---- окружение
    def _temp(self, w: Any) -> float:
        t = pget(w, "temp")
        if t is None:
            return DEFAULT_TEMP.get(pget(getattr(self.sim, "clock", None), "season", "summer"), 15.0)
        return float(t)

    def _indoors(self, p: Any) -> bool:
        metro = getattr(getattr(self.sim, "transport", None), "metro", None)
        if metro is not None and metro.below(pget(p, "x", 0.0), pget(p, "y", 0.0), pget(p, "z", 0.0)):
            return True                                # neither frost nor rain down there
        loc = pget(p, "location")
        if isinstance(loc, dict) and ("building" in loc or "buildingId" in loc):
            return bool(loc.get("building") or loc.get("buildingId"))
        phys = getattr(self.sim, "physics", None)
        if phys is not None and hasattr(phys, "locate"):
            return bool(phys.locate(pget(p, "x", 0.0), pget(p, "y", 0.0), pget(p, "z", 0.0))[0])
        if isinstance(loc, (tuple, list)):
            return bool(loc and loc[0])
        return isinstance(loc, str) and loc.split("/")[0].startswith(("house_", "pub_", "b_"))

    def _collect_fires(self) -> List[Any]:
        """(мировые x, z, y, id-кандидаты) всех каминов и костров."""
        world = getattr(self.sim, "world", None) or {}
        out = []
        for it in world.get("interact", []):
            if it.get("kind") in ("fireplace", "campfire", "fire"):
                out.append((it["x"], it["z"], it.get("y", 0.0), (it["id"], it.get("ref"))))
        for b in world.get("buildings", []):
            c, s = math.cos(b.get("rotY", 0)), math.sin(b.get("rotY", 0))
            for f in b.get("furniture", []):
                if f.get("kind") == "fireplace":
                    ids = [f["id"]] + [i["id"] for i in b.get("interact", []) if i.get("ref") == f["id"]]
                    out.append((b["x"] + f["x"] * c + f["z"] * s, b["z"] - f["x"] * s + f["z"] * c, f.get("y", 0.0), tuple(ids)))
        return out

    def _near_fire(self, p: Any) -> bool:
        objects = getattr(self.sim, "objects", None)
        if objects is None or not self._fires:
            return False
        x, y, z = pget(p, "x", 0.0), pget(p, "y", 0.0), pget(p, "z", 0.0)
        for fx, fz, fy, ids in self._fires:
            if (fx - x) ** 2 + (fz - z) ** 2 <= FIRE_RADIUS ** 2 and abs(fy - y) < 2.2:
                for i in ids:
                    o = objects.get(i) if i else None
                    if o and (o.get("on") or o.get("lit") or o.get("active")):
                        return True
        return False

    @staticmethod
    def has_umbrella(p: Any) -> bool:
        """Зонт помогает только раскрытый, а не в кармане."""
        return pget(p, "carry") == "umbrella" or pget(p, "prop") == "umbrella" or pget(p, "anim") == "umbrella_walk"

    def _worn(self, p: Any, key: str) -> Dict[str, float]:
        """Одежда из инвентаря: лучшая вещь каждого слота по свойству `warm` или `rain`."""
        items, best = pget(p, "items") or {}, {}
        for i in items if isinstance(items, (dict, list, set)) else ():
            it = self.items.get(i) or {}
            if it.get("kind") == "clothes" and it.get(key) and (not isinstance(items, dict) or items[i] > 0):
                slot = it.get("slot", i)
                best[slot] = max(best.get(slot, 0.0), float(it[key]))
        return best

    def insulation(self, p: Any) -> float:
        o = pget(p, "outfit")
        if not isinstance(o, dict):
            o = {"top": "sweater", "bottom": "trousers", "shoes": "shoes"}
        total = sum(float(t.get(o.get(part), 0)) for part, t in INSULATION.items())
        if o.get("scarf", "none") != "none":
            total += 2
        return total + (2 if o.get("gloves") else 0) + CLOTHES_WARMTH * sum(self._worn(p, "warm").values())

    def feels_like(self, p: Any, temp: float, wind: float, soak: float) -> float:
        return temp + self.insulation(p) - wind * WIND_CHILL - soak * WET_CHILL

    # ---- еда, вода, душ, лечение
    def effect_of(self, item: str) -> Dict[str, float]:
        it = self.items.get(item) or {}
        for src in (it.get("restores"), it.get("vitals"), it.get("effect"), it):
            if isinstance(src, dict):
                eff = {k: float(src[k]) for k in KEYS + ("health",) if isinstance(src.get(k), (int, float))}
                if eff:
                    return eff
        if it and it.get("kind") not in ("food", "drink"):
            return {}
        cat = str(it.get("kind") or "")
        for table in (FALLBACK_DRINK, FALLBACK_FOOD):
            for key, eff in table.items():
                if key in item or key == cat:
                    return dict(eff)
        return {}

    def is_drink(self, item: str) -> bool:
        kind = (self.items.get(item) or {}).get("kind")
        if kind in ("food", "drink"):
            return kind == "drink"
        e = self.effect_of(item)
        return e.get("thirst", 0) > e.get("hunger", 0)

    def apply(self, pid: Any, effect: Dict[str, float]) -> None:
        st = self.ensure(pid)
        if st["dead"]:
            return
        for k, v in effect.items():
            if k in KEYS or k == "health":
                st[k] = min(100.0, max(0.0, st[k] + v))
        self.send(pid)

    def cheer(self, pid: Any, n: float) -> None:
        """Настроение поднялось; на экран уходит вместе с обычными показателями."""
        st = self.ensure(pid)
        if not st["dead"]:
            st["fun"] = min(100.0, st["fun"] + max(0.0, n))

    def eat(self, pid: Any, item: str) -> Dict[str, Any]:
        """Съесть или выпить предмет. Списать его из инвентаря должен вызывающий при ok."""
        st, eff = self.ensure(pid), self.effect_of(item)
        if st["dead"]:
            return {"ok": False, "text": "Сначала придите в себя"}
        medicine = bool((self.items.get(item) or {}).get("medicine"))
        if not eff and not medicine:
            return {"ok": False, "text": "Это нельзя съесть"}
        drink = self.is_drink(item)
        if not medicine and st["hunger"] >= 97 and st["thirst"] >= 97:
            return {"ok": False, "text": "Вы сыты и не хотите пить"}
        if medicine:
            st["sick"], st["risk"] = max(0.0, st["sick"] - CURE.get(item, 0.0)), 0.0
        st["stats"]["drinks" if drink else "meals"] += 1
        self.apply(pid, eff)
        name = (self.items.get(item) or {}).get("name", "")
        if drink:
            self.sim.bus.emit("drank", who=who_of(pid), item=item, source="item")
        else:
            self.sim.bus.emit("ate", who=who_of(pid), item=item)
        return {"ok": True, "text": (f"{name}: " if name else "") + (lambda t: t if name else t.capitalize())("стало легче" if medicine else "жажда утолена" if drink else "вкусно!")}

    def drink(self, pid: Any, item: Optional[str] = None, source: Optional[str] = None) -> Dict[str, Any]:
        return self.eat(pid, item) if item else self.use_object(pid, source or "drink")

    def use_object(self, pid: Any, kind: str) -> Dict[str, Any]:
        """Кран, колодец, душ, ванна. Право пользоваться чужим душем проверяет Homes.may_use."""
        st, eff = self.ensure(pid), OBJECT_EFFECT.get(kind)
        if eff is None or st["dead"]:
            return {"ok": False, "text": ""}
        if kind in DRINK_KINDS:
            if st["thirst"] >= 97:
                return {"ok": False, "text": "Пить пока не хочется"}
            st["stats"]["drinks"] += 1
            self.apply(pid, eff)
            self.sim.bus.emit("drank", who=who_of(pid), item="water", source=kind)
            return {"ok": True, "text": "Вы напились воды"}
        self.apply(pid, eff)
        return {"ok": True, "text": "Вы освежились"}

    def clinic(self, pid: Any) -> Dict[str, Any]:
        """Лечение в клинике. Без денег принимают один раз в сутки, но лишь ставят на ноги."""
        st, now = self.ensure(pid), abs_hours(self.sim)
        if st["dead"]:
            return {"ok": False, "text": ""}
        if st["health"] >= 99 and st["sick"] <= 0:
            return {"ok": False, "text": "Вы здоровы, лечение не нужно", "price": 0}
        if balance(self.sim, pid) >= CLINIC_PRICE and add_money(self.sim, pid, -CLINIC_PRICE, "лечение в клинике"):
            st.update(health=100.0, sick=0.0, risk=0.0)
            self.send(pid)
            return {"ok": True, "text": "Вы снова здоровы", "price": CLINIC_PRICE}
        if now - st.get("free_clinic", -1e9) < 24:
            return {"ok": False, "text": f"Лечение стоит {money_text(CLINIC_PRICE, 'a')}", "price": CLINIC_PRICE}
        st["free_clinic"] = now
        st.update(health=max(st["health"], 50.0), sick=min(st["sick"], 40.0))
        self.send(pid)
        return {"ok": True, "text": "Вам помогли бесплатно. Полное лечение — за деньги", "price": 0}

    # ---- что показать и как влияет
    def statuses(self, pid: Any) -> List[str]:
        st = self.ensure(pid)
        out = [STATUS_TEXT[k] for k in ("thirst", "hunger", "energy", "warmth") if st[k] <= STATUS_ON]
        if st["soak"] > 0.5:
            out.append("промок")
        if st["hygiene"] <= DIRTY_ON:
            out.append("грязный")
        if st["sick"] > 0:
            out.append("болезнь")
        return out

    def speed_mult(self, pid: Any) -> float:
        st, m = self.ensure(pid), 1.0
        for k, low, crit in (("energy", 0.88, 0.7), ("hunger", 0.95, 0.85), ("thirst", 0.95, 0.85), ("warmth", 0.95, 0.85)):
            m *= crit if st[k] <= CRIT else low if st[k] <= STATUS_ON else 1.0
        if st["sick"] > 0:
            m *= 0.85
        return round(max(0.6, m), 3)

    def can_run(self, pid: Any) -> bool:
        st = self.ensure(pid)
        return st["energy"] > 5 and st["health"] > 15

    def reward_mult(self, pid: Any) -> float:
        """Доля оплаты смены (1.0 — в форме): Economy и careers передают её в pay_shift(tired=...), та платит не меньше TIRED_MIN; здесь деньги не двигаются."""
        st, m = self.ensure(pid), 1.0
        for k, low in (("energy", 0.85), ("hunger", 0.9), ("thirst", 0.9), ("hygiene", 0.92), ("warmth", 0.95)):
            if st[k] <= (DIRTY_ON if k == "hygiene" else STATUS_ON):
                m *= low
        if st["sick"] > 0:
            m *= 0.85
        return round(m, 3)

    def weary(self, pid: Any, then: str) -> str:
        """Почему не берут на смену: только то, чего правда не хватает (те же границы, что в reward_mult)."""
        st = self.ensure(pid)
        L = [t for k, t in (("thirst", "попейте"), ("hunger", "поешьте"), ("energy", "поспите"), ("warmth", "согрейтесь"), ("hygiene", "примите душ"))
             if st[k] <= (DIRTY_ON if k == "hygiene" else STATUS_ON)] + (["вылечитесь"] if st["sick"] > 0 else [])
        return f"Сначала {' и '.join([', '.join(L[:-1]), L[-1]] if len(L) > 1 else L or ['отдохните'])}, потом {then}"

    def _ask(self, pid: str, k: str, warn: str) -> str:
        """Первое, мягкое предупреждение: совет годится прямо сейчас, в этот час и отсюда."""
        q = self.aid.nearest(pid, k) if k in ("hunger", "thirst") else None
        if not q:
            return warn
        return f"{'Пора поесть' if k == 'hunger' else 'Хочется пить'}. " + (f"{q['label']}." if "item" in q else f"Ближе всего: {q['label']}, {q['dist']} м.")

    def payload(self, pid: Any) -> Dict[str, Any]:
        st = self.ensure(pid)
        out: Dict[str, Any] = {k: round(st[k]) if st[k] <= 0 or st[k] >= 1 else 1 for k in KEYS + ("health",)}
        out.update(type="vitals", status=self.statuses(pid), speed=self.speed_mult(pid), canRun=self.can_run(pid),
                   reward=max(TIRED_MIN, self.reward_mult(pid)), fun=round(st["fun"]), dead=st["dead"], doze=st["doze"])
        return out

    def send(self, pid: Any) -> None:
        st = self.ensure(pid)
        if not st["online"]:
            return
        msg = self.payload(pid)
        st["sent"], st["sent_at"], st["status"] = msg, 0.0, msg["status"]
        push(self.sim, pid, msg)

    def _notify(self, pid: str, st: Dict[str, Any], sec: float) -> None:
        for k, (warn, crit) in WARN_TEXT.items():
            prev = st["warned"].get(k, 0)
            if k in NEED_TEXT:
                level = next((n for top, n in NEED_LEVELS if st[k] <= top), 1 if st[k] <= WARN else 0)
                edge = {1: WARN, 4: 0.0, 3: 10.0}.get(prev, 20.0)
            else:
                level, edge = 2 if st[k] <= CRIT else 1 if st[k] <= WARN else 0, WARN if prev < 2 else CRIT
            if level > prev:
                if k not in NEED_TEXT:
                    toast(self.sim, pid, crit if level == 2 else warn, "danger" if level == 2 else "warn")
                elif level == 1:
                    toast(self.sim, pid, self._ask(pid, k, warn), "warn")
                else:
                    self._alarm(pid, st, k, level)
            elif level == 4:
                st["rung"] = st.get("rung", 0.0) + sec
                if st["rung"] >= NEED_REPEAT and k == self._worst(st):
                    self._alarm(pid, st, k, 4)
            elif level > 1 and level == prev and k in FOR_BAG and self._in_bag(pid, k) != self._had.get((pid, k), False):
                self._alarm(pid, st, k, level)      # купил хлеб или доел последний: совет меняется сразу
            if level > prev or (level < prev and st[k] > edge + 4):
                st["warned"][k] = level          # запас в 4 единицы, чтобы подсказка не мигала
                if k in NEED_TEXT and level < prev and prev > 1:
                    self._alarm(pid, st, k, level) if level > 1 else push(self.sim, pid, {"type": "need", "key": k, "level": 0})
        wet = st["soak"] > 0.5
        if wet and not st["warned"].get("soak"):
            toast(self.sim, pid, "Вы промокли. Раскройте зонт, наденьте дождевик или переждите под крышей.", "warn")
        if wet or st["soak"] < 0.2:
            st["warned"]["soak"] = wet
        st["sent_at"] = st.get("sent_at", 0.0) + sec
        sent = st.get("sent")
        if sent is None or self.statuses(pid) != st.get("status"):
            self.send(pid)
        elif st["sent_at"] >= SEND_EVERY:
            st["sent_at"] = 0.0
            if self.payload(pid) != sent:
                self.send(pid)

    @staticmethod
    def _worst(st: Dict[str, Any]) -> str:
        return min(NEED_TEXT, key=lambda k: (st[k], -HEALTH_LOSS[k]))

    def minutes_left(self, pid: Any) -> Optional[int]:
        """Сколько минут игры осталось до больницы, если ничего не делать; None — всё в порядке."""
        st = self.ensure(pid)
        loss = sum(r for k, r in HEALTH_LOSS.items() if st[k] <= 0)
        if not loss:
            return None
        hour = float(pget(getattr(self.sim, "clock", None), "hour_seconds", 120.0) or 120.0)
        return max(1, math.ceil(max(st["health"] / loss * hour, LAST_MINUTES - st["zero"]) / 60))

    def _in_bag(self, pid: str, k: str) -> bool:
        b = player_of(self.sim, pid)
        return b is not None and bool(self.aid._bag(b, FOR_BAG[k]))

    def _alarm(self, pid: str, st: Dict[str, Any], k: str, level: int) -> None:
        if k in FOR_BAG:
            self._had[pid, k] = self._in_bag(pid, k)
        st["rung"] = 0.0
        msg = {"type": "need", "key": k, "level": level, "value": round(st[k]), "text": NEED_TEXT[k][level - 2], "hint": self.aid.nearest(pid, k)}
        if level == 4:
            msg["minutes"] = self.minutes_left(pid)
        push(self.sim, pid, msg)

    # ---- гибель и больница
    def _count(self, d: Dict[str, Any], stat: str) -> None:
        st = self.state.get(pid_str(d.get("who")) or "")
        if st:
            st["stats"][stat] += 1

    def _on_talked(self, d: Dict[str, Any]) -> None:
        a, b = d.get("who", d.get("a")), d.get("npc", d.get("b", d.get("with")))
        st = self.state.get(pid_str(a) or "") if a and b is not None else None
        if st and b not in st["met"]:
            st["met"].append(b)

    def _name(self, pid: Any) -> str:
        homes = getattr(self.sim, "homes", None)
        return pget(player_of(self.sim, pid), "name") or (homes.name_of(who_of(pid)) if homes else "") or "Житель"

    def die(self, pid: Any, cause: str = "hunger") -> Dict[str, Any]:
        st, p, now = self.ensure(pid), player_of(self.sim, pid), abs_hours(self.sim)
        if st["dead"]:
            return st["summary"]
        s = st["stats"]
        days = max(1, int((now - st["born"]) // 24) + 1)
        campaign = getattr(self.sim, "campaign", None)
        story_day = campaign.day_of(pid) if campaign else 0
        summary = {
            "name": self._name(pid), "life": st["life"], "cause": cause, "causeText": CAUSE_TEXT.get(cause, cause),
            "days": days, "storyDay": story_day, "bornReal": int(st["bornReal"]), "diedReal": int(time.time()),
            "stats": [
                {"label": "Прожито дней", "value": days}, {"label": "Знакомых жителей", "value": len(st["met"])},
                {"label": "Выполнено дел", "value": s["quests"] + s["deliveries"] + s["repairs"]},
                {"label": "Ночей дома", "value": s["nights"]}, {"label": "Пройдено, км", "value": round(s["km"], 1)},
            ],
            **self._pay_hospital(pid, p, st["life"] <= 1 and 0 < story_day <= GIFT_DAYS),
            "epitaph": self._epitaph(st),
        }
        now = self._own_time(pid)
        st["visits"] = [t for t in st.get("visits", ()) if 0 <= now - t < VISIT_HOURS][-4:] + [now]
        summary.update(visit=len(st["visits"]), needs=int(self._wake_value(st)))
        job = self.aid.job(pid) if summary["visit"] > 1 or summary["bill"]["debt"] or balance(self.sim, pid) < POOR else None
        if job:
            summary["job"] = job
        bed = self.aid.clinic(p) if p is not None else None
        summary["wake"] = {"place": "clinic", "name": bed["name"]} if bed else {"place": "home", "name": "ваш дом"}
        st.update(dead=True, health=0.0, summary=summary)
        if p is not None:
            pset(p, "anim", "sleep")
            pset(p, "emo", "sad")
        self.sim.bus.emit("died", who=who_of(pid), cause=cause, summary=summary)
        push(self.sim, pid, {"type": "death", "summary": summary})
        return summary

    def _pay_hospital(self, pid: Any, p: Any, gift: bool = False) -> Dict[str, Any]:
        """Цена гибели списывается сразу и одной операцией: закрыть игру на этом экране или умереть дважды ничего не меняет.
        gift: первый раз в первые дни истории новичка лечат бесплатно и ничего не отбирают."""
        if gift:
            return {"bill": {"coins": 0, "debt": 0, "text": GIFT_WHY}, "lost": {"money": 0, "items": {}}, "xp": 0}
        eco, who, things = getattr(self.sim, "economy", None), who_of(pid), pget(p, "items")
        food = {i: n for i, n in things.items() if n > 0 and (self.items.get(i) or {}).get("kind") == "food"} if isinstance(things, dict) else {}
        purse, living = balance(self.sim, pid), getattr(eco, "living", None)
        owes = living is not None and hasattr(living, "charge")
        full = owes and living.row(who)["debt"] >= TABLE["living"]["debtMax"]      # глубже в долги город не загоняет
        cost = 0 if full else max(BILL_MIN, min(BILL_MAX, int(purse * BILL_SHARE)))
        bill, debt, done = min(cost, purse), 0, True
        if eco is not None and hasattr(eco, "run"):
            def go() -> Any:
                for i, n in food.items():
                    eco.take(who, i, n)
                if bill and not eco.transfer(who, "treasury", bill, BILL_WHY):
                    return None
                return ok(debt=living.charge(who, cost - bill) if owes and cost > bill else 0)
            r = eco.run(None, "hospital", who, go)
            done, debt = bool(r), int((r or {}).get("debt", 0))
        elif bill:
            done = add_money(self.sim, pid, -bill, BILL_WHY)
        if eco is None and done:
            for i in food:
                del things[i]
        if not done:
            bill, debt, food = 0, 0, {}
        xp = int(pget(p, "xp", 0) or 0)
        keep = int(xp * DEATH_XP_KEEP)
        if p is not None:
            pset(p, "xp", keep)
            pset(p, "level", 1 + keep // 100)
            if pget(p, "carry") in food:
                pset(p, "carry", None)
        return {"bill": {"coins": bill, "debt": debt, "text": BILL_WHY}, "lost": {"money": bill, "items": food}, "xp": xp - keep}

    @staticmethod
    def _epitaph(st: Dict[str, Any]) -> str:
        s = st["stats"]
        best = max((("met", len(st["met"]) * 1.0), ("quests", s["quests"] * 1.0), ("repairs", s["repairs"] * 1.5),
                    ("deliveries", s["deliveries"] * 1.2), ("km", s["km"])), key=lambda t: t[1])
        if best[1] < 3:
            return "Город только начал узнавать это имя."
        return {"met": "Его здесь знала каждая калитка.", "quests": "Обещал — и делал.", "repairs": "После этих рук всё работало.",
                "deliveries": "Ни одно письмо не потерялось.", "km": "Исходил город вдоль и поперёк."}[best[0]]

    def _publish_memorial(self) -> None:
        objects = getattr(self.sim, "objects", None)
        if objects is not None:
            try:
                objects.set("memorial", stones=list(self.memorial))
            except Exception:
                pass

    def _own_time(self, pid: Any) -> float:
        """Часы, которые игрок сам провёл в игре: выход на пару дней не обнуляет счёт посещений."""
        living = getattr(getattr(self.sim, "economy", None), "living", None)
        return float(living.row(who_of(pid))["h"]) if living is not None else abs_hours(self.sim)

    @staticmethod
    def _wake_value(st: Dict[str, Any]) -> float:
        return WAKE_VALUES[max(0, min(len(st.get("visits") or ()), len(WAKE_VALUES)) - 1)]

    def respawn(self, pid: Any, home: bool = False) -> Optional[Dict[str, Any]]:
        """Очнуться: в ближайшей клинике (home=True или клиники рядом нет — дома), все нужды по WAKE_VALUES. Цена уже уплачена в die()."""
        st, p = self.ensure(pid), player_of(self.sim, pid)
        if not st["dead"]:
            return None
        st.update({k: self._wake_value(st) for k in KEYS}, health=WAKE_HEALTH, soak=0.0, risk=0.0, sick=0.0, dead=False, summary=None, zero=0.0, cause=None,
                  idle=0.0, doze=False, gone=False, sleep_h=0.0, slept_sent=False, warned={}, life=st["life"] + 1, last=abs_hours(self.sim))
        homes = getattr(self.sim, "homes", None)
        bed = None if home or p is None else self.aid.clinic(p)
        if bed is not None:
            where = homes.wake_at(pid, bed["pos"], bed["rot"], bed["building"]) if homes else None
        else:
            where = homes.wake_at_home(pid) if homes else None
        self.send(pid)
        return where or {}

    # ---- сохранение
    def to_state(self) -> Dict[str, Any]:
        skip = {"sent", "sent_at", "status", "pos", "idle", "doze", "gone", "hands", "rung"}
        return {"players": {p: {k: v for k, v in s.items() if k not in skip} for p, s in self.state.items()}, "memorial": self.memorial}

    def load_state(self, data: Optional[Dict[str, Any]]) -> None:
        data = data or {}
        now = abs_hours(self.sim)
        self.state = {}
        for pid, s in (data.get("players") or {}).items():
            st = self._new(now)
            stats = {**st["stats"], **(s.get("stats") or {})}
            st.update(s)
            st.update(stats=stats, online=False)
            st["last"] = min(st["last"], now)
            self.state[str(pid)] = st
        self.memorial = list(data.get("memorial") or [])
        self._turns = self._new_turns(now)
        self._publish_memorial()
