"""Дома: кто где живёт, что кому можно, сундук, гости и сон игроков, вышедших из игры (CONTRACT §8).

Как подключается (Sim создаёт после doors/slots/relations):
  sim.homes = Homes(sim); каждый тик sim.homes.tick(dt)
  assign(pid, name) при первом входе · wake_at_home(pid) при каждом входе · go_home_offline(pid) при выходе
  may_use(who, interact) -> (можно, текст отказа) перед каждым `use` · knock(who, building) · invite_reply(...)
  unit_of(предмет | дверь | id | (x, y, z) | тело) -> id жилья: обычный дом — id дома, квартира — '<дом>/<номер>' (как в estate.units);
      None — улица, подъезд, помещения в многоэтажке и здания pub_*. Все правила ниже понимают и id дома, и id квартиры.
  free_refusal(building) -> FREE_HOUSE_USE или '' — для действий без предмета (свет, подобрать, поставить) в свободном доме
События: home_assigned(who, building, bed), knocked(who, building, result, host).
"""

from __future__ import annotations

import math
import time
from typing import Any, Dict, List, Optional, Tuple

from .ledger import Store, fail, ok
from .vitals import abs_hours, add_money, balance, pget, pid_str, player_of, pset, push, shared_json, who_of

GUEST_HOURS = 2.0
INACTIVE_SECONDS = 30 * 86400
FADE_RADIUS = 15.0
WALK_HOME_SPEED = 2.6
WALK_TIMEOUT = 240.0            # реальных секунд; дольше не бродим — исчезаем до кровати
INVITE_SECONDS = 60.0
CHEST_SLOTS = 40
INN = "pub_inn"
INN_BEDS = 8
CONDITION_DECAY = 0.35          # единиц в игровой день

# §20.1: свободный дом можно осмотреть, но не пользоваться им
VIEW_HOURS = (8, 22)
VIEW_WARN = 0.5                 # за сколько игровых часов до закрытия предупредить гостя
FREE_HOUSE_USE = "Дом свободен. Можно осмотреть, пользоваться можно после покупки"
FREE_ALLOWED = {"site", "board", "sale"}      # табличка о продаже и доска — не вещи дома
FREE_HOUSE_CLOSED = "Дом свободен. Осмотреть его можно с 8 до 22 часов"
FREE_FLAT_USE = "Квартира свободна. Можно осмотреть, пользоваться можно после покупки"
FREE_FLAT_CLOSED = "Квартира свободна. Осмотреть её можно с 8 до 22 часов"

COMFORT_STAR = 6.0             # столько очков уюта стоит одна звезда
COMFORT_POINTS = {
    "bed_double": 3, "bed_single": 2, "sofa": 3, "sofa_corner": 4, "armchair": 2, "fireplace": 5, "bookshelf": 2, "rug": 1,
    "plant_big": 1, "plant_small": 0.5, "picture": 0.7, "floor_lamp": 1, "table_lamp": 0.7, "tv": 2, "piano": 4, "aquarium": 2,
    "bathtub": 3, "shower": 2, "washing_machine": 2, "dining_table": 2, "round_table": 1.5, "kitchen_island": 2, "fridge": 1.5,
    "stove": 1.5, "wardrobe": 1, "dresser": 1, "vanity": 1, "chandelier": 1.5, "clock_grandfather": 1.5, "curtains": 0.5,
    "computer": 1, "desk": 1, "chest": 0.5, "easel": 1, "telescope": 1.5, "wine_rack": 1,
}

# Родительный падеж имён жителей: «кровать Марии».
GENITIVE = {
    "anna": "Анны", "boris": "Бориса", "vera": "Веры", "grigory": "Григория", "darya": "Дарьи", "egor": "Егора",
    "alexander": "Александра", "mikhail": "Михаила", "zoya": "Зои", "igor": "Игоря", "ksenia": "Ксении", "maria": "Марии",
    "leonid": "Леонида", "nina": "Нины", "oleg": "Олега", "polina": "Полины", "roman": "Романа", "svetlana": "Светланы",
    "petr": "Петра", "timur": "Тимура", "ulyana": "Ульяны", "fedor": "Фёдора", "khariton": "Харитона", "tsvetana": "Цветаны",
    "emma": "Эммы", "yulia": "Юлии", "yakov": "Якова", "kirill": "Кирилла", "lidia": "Лидии", "maxim": "Максима",
    "sonya": "Сони", "misha": "Миши", "alisa": "Алисы", "danila": "Данилы", "kolya": "Коли", "artem": "Артёма",
    "liza": "Лизы", "nikita": "Никиты", "varya": "Вари", "tamara": "Тамары",
}

# (что за предмет, глагол) для отказов по тегу own
OWN_NOUN = {
    "bed": ("Это кровать {g}", "Спать можно только в своём доме"),
    "shower": ("Это душ {g}", "Мыться можно только у себя дома"),
    "bathtub": ("Это ванна {g}", "Мыться можно только у себя дома"),
    "wardrobe": ("Это шкаф {g}", "Переодеться можно только у себя дома"),
    "fridge": ("Это холодильник {g}", "Свои продукты ждут вас дома"),
    "chest": ("Это сундук {g}", "Ваш сундук стоит у вас дома"),
    "rest": ("Здесь отдыхает семья {g}", "Прилечь можно только у себя дома"),
}
CYR = set("абвгдеёжзийклмнопрстуфхцчшщъыьэюя")


def genitive(name: str) -> Optional[str]:
    """Родительный падеж для имени игрока; None, если имя не похоже на русское."""
    low = name.strip().lower()
    if not low or " " in low or not set(low) <= CYR:
        return None
    base, last = name.strip()[:-1], low[-1]
    if last == "а":
        return base + ("и" if low[-2:-1] in "гкхжшчщ" else "ы")
    if last in "яь":
        return base + ("и" if last == "я" else "я")
    if last == "й":
        return base + "я"
    return None if last in "оеёиуыэюъ" else name.strip() + "а"


class Homes:
    def __init__(self, sim: Any) -> None:
        self.sim = sim
        world = getattr(sim, "world", None) or {}
        self.buildings: Dict[str, Dict[str, Any]] = {b["id"]: b for b in world.get("buildings", [])}
        self.homes: Dict[str, Dict[str, Any]] = {}          # pid -> {building, bed, name, seen, chest, since, own?}
        self._condition: Dict[str, float] = {b: float(v.get("condition", 80)) for b, v in self.buildings.items()}
        self.extra: Dict[str, List[str]] = {}               # купленная игроками мебель: building -> [kind]
        self.invites: Dict[Tuple[str, str], Dict[str, Any]] = {}
        self.walkers: Dict[str, Dict[str, Any]] = {}
        self.residents = self._load_residents()
        self.npc_beds: Dict[str, List[str]] = {}
        self.npc_home: Dict[str, str] = {}
        self.blocks = {b for b, v in self.buildings.items() if v.get("arch") == "block" or v.get("kind") == "flats"}
        self.flat_doors: Dict[str, str] = {}                # квартира -> её входная дверь
        for b in self.blocks:
            if hasattr(self.buildings[b], "flats"):         # большой город: квартиры по номерам, без их содержимого (cityworld.Block)
                self.flat_doors.update((f, f + "/door_flat") for f in self.buildings[b].flats())
                continue
            for d in self.buildings[b].get("doors", []):
                if d["id"].endswith("/door_flat"):
                    self.flat_doors[d["id"].rsplit("/", 1)[0]] = d["id"]
        self._shown: Dict[str, str] = {}                    # pid -> жильё, на табличке которого игрок сейчас записан
        self._place_residents()
        self.player_houses = self._player_houses()
        self._last_day: Optional[int] = None
        self._acc = 0.0
        self._view_acc = 0.0
        self.viewers: Dict[str, Dict[str, Any]] = {}       # who -> {b, warned}: кто сейчас осматривает свободный дом
        doors = getattr(sim, "doors", None)
        if doors is not None and hasattr(doors, "access_rules"):
            doors.access_rules += [self.lives_in, self.owns, self.can_view, self.is_common]
            doors.unit_of, doors.inside_unit, doors.has_key = self.unit_of, self._unit_inside, self.has_key
        eco = getattr(sim, "economy", None)
        self.store = Store(eco, "homes", ("chest",)) if hasattr(eco, "stores") else None     # сундуки сохраняются вместе с монетами
        sim.bus.on("building_state", self._on_building)

    # ---- жильё: дом или квартира
    def unit_of(self, x: Any) -> Optional[str]:
        """Чьё это: предмет, дверь или комната (запись либо id), точка (x, y, z) или тело. None — общее место или улица."""
        if x is None:
            return None
        if isinstance(x, str):
            return self._unit_of_id(x)
        if isinstance(x, dict) and x.get("id"):
            head = str(x["id"]).split("/")[0]
            return self._unit_of_id(str(x["id"])) if head in self.buildings else self._unit_of_id(str(x.get("b") or x.get("building") or ""))
        phys = getattr(self.sim, "physics", None)
        if phys is None:
            return None
        p = x if isinstance(x, (tuple, list)) else [pget(x, k, 0.0) for k in "xyz"]
        b, _, room = phys.locate(*p[:3])
        return self._unit_of_id(room or b) if b else None

    def _unit_of_id(self, s: str) -> Optional[str]:
        head, _, rest = s.partition("/")
        if head not in self.blocks:
            return head if head in self.buildings and not head.startswith("pub_") else None
        no = rest.partition("/")[0]
        return f"{head}/{no}" if no.isdigit() else None

    def _unit_inside(self, who: Any) -> Optional[str]:
        body = player_of(self.sim, who) if str(who).startswith("p:") else self._npc(str(who).split(":")[-1])
        return self.unit_of(body)

    def place_of(self, pid: Any) -> Optional[str]:
        """Жильё игрока: id дома, квартиры или гостиницы."""
        return self._place(self.home_of(pid))

    def _place(self, h: Optional[Dict[str, Any]]) -> Optional[str]:
        if not h or not h.get("bed"):
            return None
        return (self._unit_of_id(str(h["bed"])) if h.get("building") in self.blocks else None) or h["building"]

    def is_flat(self, place: Any) -> bool:
        return isinstance(place, str) and place in self.flat_doors

    def is_common(self, who: Any, place: Optional[str]) -> bool:
        """Подъезд и помещения многоэтажки открыты всем."""
        return place in self.blocks

    def _entry(self, place: str) -> Optional[Dict[str, Any]]:
        """Входная дверь дома или квартиры в мировых координатах."""
        doors = getattr(getattr(self.sim, "doors", None), "doors", None) or {}
        if self.is_flat(place):
            return doors.get(self.flat_doors[place])
        return next((d for d in doors.values() if d["building"] == place and d["kind"] == "entry"), None)

    # ---- справочники
    def _load_residents(self) -> Dict[str, Dict[str, Any]]:
        raw = getattr(self.sim, "residents", None) or shared_json("residents.json") or []
        if isinstance(raw, dict):
            raw = raw.get("residents", raw)
        if isinstance(raw, dict):
            raw = list(raw.values())
        return {str(pget(r, "id")): r for r in raw if pget(r, "id")}

    def _place_residents(self) -> None:
        for rid, r in self.residents.items():
            h = pget(r, "house")
            if h in (None, ""):
                continue
            b = f"house_{int(h):02d}" if str(h).isdigit() else str(h)
            self.npc_home[rid] = b
            owner = rid in (pget(self.buildings.get(b), "owners") or []) or not any(v == b for k, v in self.npc_home.items() if k != rid)
            bed = pget(r, "bed") or f"{b}/{'bed_main' if owner or rid == 'tamara' else 'bed_2'}"
            self.npc_beds.setdefault(str(bed), []).append(rid)

    def _player_houses(self) -> List[str]:
        """Дома для новичков. Дальше список ведёт mayor.py: построенные дома добавляются, снесённые уходят."""
        ids = sorted(b for b, v in self.buildings.items() if v.get("playerHome") and v.get("initial", "built") == "built")
        return ids or [f"house_{n:02d}" for n in range(31, 43)]

    def name_of(self, who: Any) -> str:
        s = str(who)
        if s.startswith("n:") or (":" not in s and s in self.residents):
            rid = s.split(":")[-1]
            return str(pget(self.residents.get(rid), "name", rid))
        p = pid_str(s) or s
        name = pget(player_of(self.sim, p), "name") or (self.homes.get(p) or {}).get("name")
        return str(name or "Сосед")

    def genitive_of(self, who: Any) -> Optional[str]:
        s = str(who)
        rid = s.split(":")[-1]
        if not s.startswith("p:") and rid in GENITIVE:
            return GENITIVE[rid]
        return genitive(self.name_of(who))

    # ---- назначение дома
    def beds(self, building: str) -> List[str]:
        if building == INN:
            return [f"{INN}/bed_{i}" for i in range(1, INN_BEDS + 1)]
        if self.is_flat(building):
            it = getattr(getattr(self.sim, "slots", None), "items", {})
            if hasattr(it, "inside"):
                it = {i["id"]: i for i in it.inside(building)}
            return [f"{building}/bed_main"] + sorted(i for i, v in it.items() if i.startswith(building + "/bed_") and v["kind"] == "lie" and not i.endswith("/bed_main"))
        return [f"{building}/bed_main", f"{building}/bed_2"]

    def _taken(self) -> Dict[str, List[str]]:
        out: Dict[str, List[str]] = {}
        for pid, h in self.homes.items():
            out.setdefault(h["bed"], []).append(pid)
        return out

    def _new_bed(self, pid: str, near_building: Optional[str] = None) -> Tuple[str, str]:
        """Новичку — его стартовая квартира (реестр ведёт estate.py); пока квартир в мире нет — дом или гостиница."""
        fn = getattr(getattr(self.sim, "estate", None), "starter_unit", None)
        if fn:
            try:
                u = fn("p:" + pid, near_building=near_building)
            except TypeError:
                u = fn("p:" + pid)
        else:
            u = None
        return (u["building"], u["bed"]) if u else self._pick_bed()

    def address_of(self, pid: Any) -> str:
        """Адрес жилья игрока, у квартиры — с номером."""
        h, estate = self.home_of(pid) or {}, getattr(self.sim, "estate", None)
        unit = (getattr(estate, "units", None) or {}).get(str(h.get("bed") or "").rsplit("/", 1)[0]) or {}
        return (unit.get("kind") == "flat" and unit.get("address")) or (self.buildings.get(h.get("building")) or {}).get("address", "")

    def _pick_bed(self) -> Tuple[str, str]:
        taken, estate = self._taken(), getattr(self.sim, "estate", None)
        houses = estate.starter_pool() if hasattr(estate, "starter_pool") else self.player_houses      # остальные дома продаются
        for h in houses:                                              # пустые дома
            if not any(b in taken for b in self.beds(h)):
                return h, self.beds(h)[0]
        for h in houses:                                              # вторые кровати
            for b in self.beds(h):
                if b not in taken:
                    return h, b
        inn = self.beds(INN)                                          # гостиница; сверх мест — по двое в номере
        return INN, min(inn, key=lambda b: len(taken.get(b, [])) + len(self.npc_beds.get(b, [])))

    def is_built(self, building: str) -> bool:
        building = str(building).split("/")[0]                          # квартира стоит, пока стоит дом
        m = getattr(self.sim, "mayor", None)
        if m is not None:
            return m.state_of(building) == "built"
        return (self.buildings.get(building) or {}).get("initial", "built") == "built"

    def _on_building(self, id: str = "", state: str = "", **_: Any) -> None:
        if state == "plot":                                           # купленная мебель пропала вместе с домом
            self.extra.pop(id, None)

    def assign(self, pid: Any, name: Optional[str] = None, near_building: Optional[str] = None) -> Dict[str, Any]:
        """Постоянный дом игрока; повторный вызов возвращает тот же."""
        p = pid_str(pid) or str(pid)
        cur = self.homes.get(p)
        if cur and cur.get("bed"):
            cur["seen"] = time.time()
            if name:
                cur["name"] = name
            self._sync_chest(p)
            from .residence import ensure
            ensure(self.sim)
            return self.home_of(p) or cur
        self.release_inactive()
        building, bed = self._new_bed(p, near_building=near_building)
        chest = (cur or {}).get("chest") or {"money": 0, "items": {}}
        self.homes[p] = {"building": building, "bed": bed, "name": name or self.name_of(p), "seen": time.time(),
                         "since": abs_hours(self.sim), "chest": chest}
        self._sync_chest(p)
        self._announce(p)
        from .residence import ensure
        ensure(self.sim)
        return self.homes[p]

    def _announce(self, pid: str) -> None:
        h = self.homes[pid]
        place, old = self._place(h) or h["building"], self._shown.get(pid)
        self._shown[pid] = place
        if old and old != place:
            self._plate_changed(old)
        self.sim.bus.emit("home_assigned", who=who_of(pid), building=h["building"], bed=h["bed"])
        self._plate_changed(place)
        push(self.sim, pid, self.payload(pid))

    def _plate_changed(self, place: str) -> None:
        self.sim.bus.push("all", {"type": "home_owners", "buildingId": place, "names": self.owner_names(place)})

    def home_of(self, pid: Any) -> Optional[Dict[str, Any]]:
        h = self.homes.get(pid_str(pid) or "")
        if not h or not h.get("bed"):
            return None
        h["unit"] = self.unit_of(str(h["bed"]))
        return h

    def share(self, pid: Any, host: Any) -> Dict[str, Any]:
        """Переезд к члену семьи: свободная кровать в его доме, иначе второе место на его кровати."""
        p, hh = pid_str(pid) or str(pid), self.assign(host)
        mine = self.assign(pid)
        place = self._place(hh) or hh["building"]
        if self._place(mine) == place:
            return mine
        taken = self._taken()
        free = [b for b in self.beds(place) if b not in taken] if place != INN else []
        if not mine.get("own"):
            mine["own"] = {"building": mine["building"], "bed": mine["bed"]}
        mine.update(building=hh["building"], bed=free[0] if free else hh["bed"], family=pid_str(host))
        self._announce(p)
        return mine

    def unshare(self, pid: Any) -> Optional[Dict[str, Any]]:
        """Выход из семьи: вернуться в прежний дом, если он свободен, иначе получить новый."""
        p = pid_str(pid) or str(pid)
        h = self.homes.get(p)
        if not h or not h.get("own"):
            return h
        old, own = self._place(h) or h["building"], h.pop("own")
        h.pop("family", None)
        h["bed"] = None
        if own["bed"] in self._taken():
            own["building"], own["bed"] = self._new_bed(p)
        h.update(building=own["building"], bed=own["bed"])
        self._plate_changed(old)
        self._announce(p)
        return h

    def release_inactive(self, now: Optional[float] = None) -> List[str]:
        """Освободить дома тех, кого не было 30 реальных дней. Сундук ждёт хозяина."""
        now, out = now or time.time(), []
        for p, h in self.homes.items():
            from .residence import governor_no
            if governor_no(self.sim) == p:
                continue
            if h.get("bed") and now - h["seen"] > INACTIVE_SECONDS and not self._online(p):
                old = self._place(h) or h["building"]
                h.update(bed=None, building=None, unit=None)
                h.pop("own", None)
                self._shown.pop(p, None)
                out.append(p)
                self._release_slot(p)
                self._plate_changed(old)
        return out

    def _online(self, pid: Any) -> bool:
        p = player_of(self.sim, pid)
        if p is None:
            return False
        flag = pget(p, "online")
        if flag is None:
            v = getattr(self.sim, "vitals", None)
            st = v.state.get(pid_str(pid) or "") if v else None
            return bool(st["online"]) if st else True
        return bool(flag)

    # ---- жильцы и подписи
    def residents_of(self, building: str) -> List[str]:
        """Жильцы дома или квартиры; у многоэтажки — все её жильцы."""
        if building in self.blocks:
            npcs = ["n:" + r for r, b in self.npc_home.items() if b == building or str(b).startswith(building + "/")]
            return npcs + ["p:" + p for p, h in self.homes.items() if h.get("building") == building and h.get("bed")]
        npcs = ["n:" + r for r, b in self.npc_home.items() if b == building]
        return npcs + ["p:" + p for p, h in self.homes.items() if h.get("bed") and self._place(h) == building]

    def _living(self) -> Dict[str, List[str]]:
        """Дом или квартира -> жильцы, одним проходом: для табличек всего города."""
        out: Dict[str, List[str]] = {}
        for r, b in self.npc_home.items():
            out.setdefault(b, []).append("n:" + r)
        for p, h in self.homes.items():
            place = self._place(h)
            if place:
                out.setdefault(place, []).append("p:" + p)
        return out

    def owners_of(self, building: str, living: Optional[Dict[str, List[str]]] = None) -> List[str]:
        if building in self.blocks:                          # у подъезда хозяев нет, они у квартир
            return []
        own = ["n:" + o for o in pget(self.buildings.get(building), "owners") or []]
        deed = self.deed_of(building)
        return own or (self.residents_of(building) if living is None else living.get(building)) or ([deed] if deed else [])

    def deed_of(self, building: str) -> Optional[str]:
        """Кто купил дом (реестр ведёт estate.py); None — никто."""
        fn = getattr(getattr(self.sim, "estate", None), "owner", None)
        return fn(building) if fn else None

    def owns(self, who: Any, building: str) -> bool:
        """Купленный дом, даже если игрок живёт в другом."""
        return str(who).startswith("p:") and self.deed_of(building) == str(who)

    def has_key(self, who: Any, premises: str) -> bool:
        """Помещение многоэтажки: хозяин дела и его работники входят в любой час, а кто на смене, тот не останется за дверью после закрытия."""
        biz = getattr(getattr(self.sim, "economy", None), "business", None)
        b = biz.s.get("biz", premises) if biz is not None else None
        work = getattr(self.sim, "careers", None)
        return bool(b) and (b["owner"] == str(who) or str(who) in b["staff"]) or work is not None and work.works_in(who, premises)

    def keys(self) -> Dict[str, Tuple[List[str], List[str]]]:
        """Кто куда входит кроме своего дома: (купленное жильё и своё дело; дома, где его ждут как гостя). Одним проходом для всех игроков; по этому дверь у клиента решает, «Войти» или «Постучать»."""
        eco, doors, out = getattr(self.sim, "economy", None), getattr(self.sim, "doors", None), {}
        est, biz = getattr(self.sim, "estate", None), getattr(eco, "business", None)
        for r in est.s.rows("props") if est is not None else ():
            out.setdefault(r["owner"], ([], []))[0].append(str(r["id"]))
        for b in biz.s.rows("biz") if biz is not None else ():
            for w in {b["owner"], *b["staff"]}:
                out.setdefault(w, ([], []))[0].append(b["id"])
        for w, r in getattr(getattr(self.sim, "careers", None), "runs", {}).items():
            if r["place"] not in (L := out.setdefault(w, ([], []))[0]):
                L.append(r["place"])
        for w, b in list(getattr(doors, "guests", ())):
            if w.startswith("p:") and doors.is_guest(w, b):
                out.setdefault(w, ([], []))[1].append(b)
        for a, b in out.values():
            a.sort(), b.sort()
        return out

    def lives_in(self, who: Any, building: str) -> bool:
        """Дом или квартира, где он живёт. Для многоэтажки целиком — всегда нет: соседи не хозяева друг другу."""
        s = str(who)
        if not building or building in self.blocks:
            return False
        if s.startswith("n:"):
            return self.npc_home.get(s[2:]) == building
        return self.place_of(s) == building

    def owner_names(self, building: str, living: Optional[Dict[str, List[str]]] = None) -> List[str]:
        return [self.name_of(w) for w in self.owners_of(building, living)]

    def labels(self) -> Dict[str, List[str]]:
        """Таблички: дом, заселённая или купленная квартира -> имена. Гостиница в список не входит."""
        ids = [b for b in (self.buildings or dict.fromkeys(self.player_houses)) if not b.startswith("pub_") and b not in self.blocks]
        living = self._living()
        est = getattr(self.sim, "estate", None)
        flats = {f for f in living if self.is_flat(f)} | {str(r["id"]) for r in (est.s.rows("props") if hasattr(est, "s") else ()) if self.is_flat(r["id"])}
        from .residence import title_of
        out = {b: self.owner_names(b, living) for b in ids + sorted(flats)}
        for b in list(out):
            if title_of(self.sim, b):
                out[b] = [title_of(self.sim, b)]
        return out

    def plate(self, building: str) -> str:
        names = self.owner_names(building)
        if building in self.blocks:
            return self.buildings[building].get("address") or "Многоквартирный дом"
        if self.is_flat(building):
            no = building.rsplit("/", 1)[1]
            return f"Квартира {no}: " + ", ".join(names) if names else f"Свободная квартира {no}"
        if not self.is_built(building):
            return "Участок под застройку"
        from .residence import title_of
        if title_of(self.sim, building):
            return title_of(self.sim, building)
        return "Свободный дом" if not names else ("Дом: " + ", ".join(names))

    def payload(self, pid: Any) -> Dict[str, Any]:
        h = self.assign(pid)
        b = self.buildings.get(h["building"]) or {}
        return {"type": "home", "buildingId": h["building"], "unit": self.unit_of(str(h["bed"])), "bed": h["bed"], "x": b.get("x", 0.0), "z": b.get("z", 0.0),
                "address": self.address_of(pid), "owners": self.labels(), "chest": h["chest"], "door": self._way_home(h)}

    def _way_home(self, h: Dict[str, Any]) -> Optional[Dict[str, float]]:
        """Дверь своего подъезда или дома: сюда ведут «Домой» и «Мой дом» на карте, а не в середину дома."""
        eco, est = getattr(self.sim, "economy", None), getattr(self.sim, "estate", None)
        u = est.units.get(self.unit_of(str(h["bed"]))) if est is not None else None
        q = eco.entrance(h["building"], f"door_entry~e{u['entrance']}f0" if u and u.get("entrance") else "") if eco is not None and hasattr(eco, "entrance") else {}
        return {"x": q["x"], "z": q["z"]} if q.get("x") is not None else None

    # ---- состояние и уют
    @property
    def condition(self) -> Dict[str, float]:
        """Состояние домов ведёт Economy (износ, ремонт); своё хранится, только если её нет."""
        return getattr(getattr(self.sim, "economy", None), "condition", None) or self._condition

    def furniture_of(self, building: str) -> List[str]:
        return [f["kind"] for f in self._furniture(building)] + self.extra.get(building, [])

    def _furniture(self, building: str) -> List[Dict[str, Any]]:
        head = building.split("/")[0]
        if head != building and hasattr(self.buildings.get(head), "flat"):
            return self.buildings[head].flat(building.split("/")[1], "furniture")
        things = (self.buildings.get(head) or {}).get("furniture", [])
        return things if head == building else [f for f in things if f["id"].startswith(building + "/")]

    def condition_of(self, building: str) -> float:
        """У квартиры — состояние всего дома."""
        return self.condition.get(building.split("/")[0], 80)

    @staticmethod
    def _cosiness(furn: List[str], condition: float) -> float:
        score, seen = 0.0, {}
        for k in furn:
            score += COMFORT_POINTS.get(k, 0.2) * 0.5 ** seen.get(k, 0)
            seen[k] = seen.get(k, 0) + 1
        return score * (0.5 + 0.5 * condition / 100)

    def comfort(self, building: str) -> int:
        """1..5 звёзд: оценка дома из world.json, плюс новая мебель и ремонт, минус износ."""
        b = self.buildings.get(building.split("/")[0]) or {}
        base = int(pget(b, "comfort", 3) or 3)
        start = [f["kind"] for f in self._furniture(building)]
        was = self._cosiness(start, float(pget(b, "condition", 80) or 80))
        now = self._cosiness(start + self.extra.get(building, []), self.condition_of(building))
        return max(1, min(5, base + round((now - was) / COMFORT_STAR)))

    def add_furniture(self, building: str, kind: str) -> None:
        self.extra.setdefault(building, []).append(kind)

    def repair(self, building: str, amount: float = 12.0) -> float:
        building = building.split("/")[0]
        self.condition[building] = min(100.0, self.condition.get(building, 80.0) + amount)
        return self.condition[building]

    def card(self, building: str, viewer: Any = None) -> Optional[Dict[str, Any]]:
        b, flat = self.buildings.get(building.split("/")[0]), self.is_flat(building)
        if b is None or not flat and building not in self.buildings:
            return None
        rooms = b.flat(building.split("/")[1], "rooms") if flat and hasattr(b, "flat") else \
            [r for lv in b.get("levels", []) for r in lv.get("rooms", []) if not flat or r["id"].startswith(building + "/")]
        address = b.get("address", "")
        if flat:
            address = f"{address}, кв. {building.rsplit('/', 1)[1]}".lstrip(", ")
        return {"type": "house", "id": building, "address": address, "name": b.get("name", ""), "kind": "flat" if flat else b.get("kind", "house"),
                "plate": self.plate(building) if not building.startswith("pub_") else b.get("name", ""),
                "owners": [{"id": w, "name": self.name_of(w)} for w in self.owners_of(building)],
                "residents": [{"id": w, "name": self.name_of(w)} for w in self.residents_of(building)],
                "rooms": len(rooms) if flat else b.get("rooms_count") or len(rooms),
                "floors": 1 if flat else b.get("floors_count") or len(b.get("levels", [])) or 2,
                "condition": round(self.condition_of(building)), "comfort": self.comfort(building),
                "furniture": len(self.furniture_of(building)), "own": bool(viewer) and self.lives_in(viewer, building), "free": self.is_free(building),
                "canEnter": self.can_enter(viewer, building) if viewer else None, "x": b.get("x"), "z": b.get("z")}

    # ---- свободные дома (§20.1)
    def is_free(self, building: Optional[str]) -> bool:
        """Построен, никем не куплен и не заселён."""
        if not self.is_flat(building) and (building not in self.buildings or building in self.blocks or building.startswith("pub_")):
            return False
        return self.is_built(building) and not self.owners_of(building)

    def _view_open(self) -> bool:
        return VIEW_HOURS[0] <= abs_hours(self.sim) % 24 < VIEW_HOURS[1]

    def can_view(self, who: Any, building: str) -> bool:
        """Осмотр без ключа — только для игроков; жители в чужих пустых домах не живут и не отдыхают."""
        return str(who).startswith("p:") and self._view_open() and self.is_free(building)

    def free_refusal(self, building: Optional[str]) -> str:
        return "" if not self.is_free(building) else FREE_FLAT_USE if self.is_flat(building) else FREE_HOUSE_USE

    def _watch_viewers(self) -> None:
        """Гость свободного дома выходит к закрытию, а если дом заселили при нём — сразу."""
        hour, seen = abs_hours(self.sim) % 24, {}
        taken = {self._place(h) for h in self.homes.values()} | set(self.npc_home.values())      # один раз для всех, а не заново для каждого игрока
        for key, body in list((getattr(self.sim, "players", None) or {}).items()):
            w = who_of(key)
            if not self._online(key):
                continue
            b = self.unit_of(body)
            v = self.viewers.get(w)
            if b is None or (b in taken and not v):
                continue
            free = b not in taken and self.is_free(b)
            if not (free or (v and v["b"] == b)):
                continue
            if free and self._view_open():
                v = v if v and v["b"] == b else {"b": b, "warned": False}
                if not v["warned"] and hour >= VIEW_HOURS[1] - VIEW_WARN:
                    v["warned"] = True
                    push(self.sim, w, {"type": "toast", "text": "Осмотр скоро закончится: двери закрывают в 22:00", "kind": "info"})
                seen[w] = v
            elif not self.can_enter(w, b):
                self.lead_out(w, b, "Осмотр закончен. Приходите завтра с 8 до 22" if free else "Квартира больше не свободна, осмотр закончен" if self.is_flat(b) else "Дом больше не свободен, осмотр закончен")
        self.viewers = seen

    def lead_out(self, who: Any, building: str, text: str = "") -> bool:
        """Вывести игрока за входную дверь: из дома на улицу, из квартиры на лестничную площадку."""
        w, body = who_of(who), player_of(self.sim, who)
        phys, nav, d, flat = getattr(self.sim, "physics", None), getattr(self.sim, "nav", None), self._entry(building), self.is_flat(building)
        if body is None or d is None:
            return False
        out = None
        for k in (1.6, -1.6, 2.4, -2.4):
            x, z = d["x"] + math.sin(d["rotY"]) * k, d["z"] + math.cos(d["rotY"]) * k
            y = d["y"] if flat else 0.0
            p = nav.nearest_free(x, y, z) if nav is not None else (x, y, z)
            b = phys.locate(*p[:3])[0] if p and phys is not None else None
            if p and (b == d["building"] and self.unit_of(p) is None and abs(p[1] - y) < 0.5 if flat else b is None):
                out = p[:3]
                break
        if out is None:
            return False
        self._release_slot(pid_str(who) or str(who))
        self._move(body, out, pget(body, "rot", 0.0), "idle")
        pset(body, "location", phys.locate(*out) if phys is not None else None)
        push(self.sim, w, {"type": "correct", "pos": [round(v, 3) for v in out], "rot": round(pget(body, "rot", 0.0), 3)})
        if text:
            push(self.sim, w, {"type": "toast", "text": text, "kind": "info"})
        return True

    # ---- правила доступа
    def can_enter(self, who: Any, building: str) -> bool:
        w = str(who)
        doors = getattr(self.sim, "doors", None)
        if self.is_common(w, building) or self.lives_in(w, building) or self.owns(w, building) or self.can_view(w, building):
            return True
        if doors is not None:
            return bool(doors.can_enter(w, building))
        return building.startswith("pub_")

    def enter_refusal(self, who: Any, building: str) -> str:
        """Пустая строка — входить можно."""
        if self.can_enter(who, building):
            return ""
        b = self.buildings.get(building) or {}
        if building.startswith("pub_"):
            return f"{b.get('name') or 'Здание'}: сейчас закрыто"
        if self.is_free(building):
            return FREE_FLAT_CLOSED if self.is_flat(building) else FREE_HOUSE_CLOSED
        owners = self.owners_of(building)
        if not owners:
            return "Хозяев нет дома" if self.is_built(building) else "Здесь пока участок без дома"
        g = self.genitive_of(owners[0])
        return f"Это {'квартира' if self.is_flat(building) else 'дом'} {g}. Постучите — если хозяева дома, вам откроют" if g else f"Здесь живёт {self.name_of(owners[0])}. Сначала постучите"

    def _interact(self, interact: Any) -> Optional[Dict[str, Any]]:
        if isinstance(interact, dict):
            return interact
        slots = getattr(self.sim, "slots", None)
        if slots is not None and hasattr(slots, "interact"):
            it = slots.interact(str(interact))
            if it:
                return it
        for b in self.buildings.values():
            for it in b.get("interact", []):
                if it["id"] == interact:
                    return {**it, "b": b["id"]}
        return None

    @staticmethod
    def _own_kind(it: Dict[str, Any]) -> str:
        text = f"{it.get('kind', '')} {it.get('id', '')} {it.get('ref') or ''}"
        for key, marks in (("bed", ("bed", "sleep")), ("shower", ("shower",)), ("bathtub", ("bath",)), ("wardrobe", ("wardrobe", "outfit", "dress")),
                           ("fridge", ("fridge",)), ("chest", ("chest",))):
            if any(m in text for m in marks):
                return key
        return "rest"

    def bed_owners(self, it: Dict[str, Any]) -> List[str]:
        ids = {it.get("id"), it.get("ref")} - {None}
        out = ["n:" + r for bed in ids for r in self.npc_beds.get(str(bed), [])]
        return out + ["p:" + p for p, h in self.homes.items() if h.get("bed") in ids]

    def may_use(self, who: Any, interact: Any) -> Tuple[bool, str]:
        """Можно ли пользоваться предметом. В свободном доме нельзя ничем, в остальных ограничены интерактивы с тегом own."""
        it, w = self._interact(interact), str(who)
        if it is None:
            return False, "Этого предмета больше нет"
        building = self.unit_of(it) or it.get("b") or it.get("building") or str(it.get("id", "")).split("/")[0]
        if it.get("kind") not in FREE_ALLOWED and self.is_free(building):
            return False, self.free_refusal(building)
        if "own" not in (it.get("tags") or []):
            return True, ""
        kind = self._own_kind(it)
        what, rule = OWN_NOUN[kind]
        mine = self.lives_in(w, building) or self.owns(w, building)
        if kind == "bed":
            owners = self.bed_owners(it)
            if w in owners:
                return True, ""
            if mine and not owners:
                return True, ""
            if mine and self._same_family(w, owners):
                return True, ""
            if mine:
                g = self.genitive_of(owners[0])
                head = what.format(g=g) if g else f"Здесь спит {self.name_of(owners[0])}"
                return False, f"{head}. Ваша кровать — другая, ищите золотой значок"
            if owners:
                return False, self._refusal(what, rule, owners[0])
        elif mine:
            return True, ""
        owners = self.owners_of(building)
        if building.startswith("pub_") or not owners:
            return False, ("Этот номер для постояльцев. " if building == INN else "Это не ваше. ") + rule
        return False, self._refusal(what, rule, owners[0])

    def _refusal(self, what: str, rule: str, owner: str) -> str:
        g = self.genitive_of(owner)
        return f"{what.format(g=g)}. {rule}" if g else f"Здесь живёт {self.name_of(owner)}. {rule}"

    def _same_family(self, who: str, owners: List[str]) -> bool:
        me = self.home_of(who)
        for o in owners:
            other = self.home_of(o) if o.startswith("p:") else None
            if me and other and (me.get("family") == pid_str(o) or other.get("family") == pid_str(who)
                                 or (me.get("family") and me.get("family") == other.get("family"))):
                return True
        return False

    # ---- стук и гости
    def _npc(self, rid: str) -> Any:
        npcs = getattr(self.sim, "npcs", None) or {}
        if isinstance(npcs, dict):
            return npcs.get(rid) or npcs.get("n:" + rid)
        return next((n for n in npcs if str(pget(n, "id")).split(":")[-1] == rid), None)

    def _building_at(self, body: Any) -> Optional[str]:
        phys = getattr(self.sim, "physics", None)
        if phys is not None and hasattr(phys, "locate"):
            return phys.locate(pget(body, "x", 0.0), pget(body, "y", 0.0), pget(body, "z", 0.0))[0]
        loc = pget(body, "location")
        if isinstance(loc, dict):
            return loc.get("building") or loc.get("buildingId")
        if isinstance(loc, (list, tuple)):
            return loc[0] if loc else None
        return str(loc).split("/")[0] if loc else None

    def grant(self, who: Any, building: str, by: Optional[str] = None, hours: float = GUEST_HOURS) -> None:
        doors = getattr(self.sim, "doors", None)
        if doors is not None:
            doors.grant_guest(str(who), building, abs_hours(self.sim) + hours, by)
            entry = self.flat_doors.get(building) or next((d["id"] for d in (self.buildings.get(building) or {}).get("doors", []) if d.get("kind") == "entry"), None)
            if entry:
                doors.open(entry, by or str(who))

    def knock(self, who: Any, building: str) -> Dict[str, Any]:
        """→ {result:'open'|'asleep'|'closed'|'refused'|'invited'|'public'|'own', text, host?}. Право входа и дверь — сразу здесь."""
        w = who_of(who)
        if building in self.blocks:
            return {"result": "public", "text": "Подъезд открыт. Стучите в дверь квартиры", "host": None}
        out: Dict[str, Any] = {"result": "closed", "text": "Никто не открывает. Похоже, никого нет дома", "host": None}
        if self.lives_in(w, building):
            out.update(result="own", text="Вы у себя дома, дверь открыта")
        elif building.startswith("pub_"):
            closed = self.enter_refusal(w, building)
            out.update(result="closed" if closed else "public", text=closed or "Здесь не заперто, входите")
        elif self.is_free(building):
            closed = self.enter_refusal(w, building)
            out.update(result="closed" if closed else "public", text=closed or ("Квартира свободна" if self.is_flat(building) else "Дом свободен") + ", дверь открыта. Заходите осмотреться")
        else:
            self._knock_private(w, building, out)
        self.sim.bus.emit("knocked", who=w, building=building, result=out["result"], host=out["host"])
        return out

    def _knock_private(self, w: str, building: str, out: Dict[str, Any]) -> None:
        asleep = None
        for r in self.residents_of(building):
            if r.startswith("p:"):
                if self._online(r):
                    self.invites[(w, pid_str(r) or "")] = {"building": building, "until": time.time() + INVITE_SECONDS}
                    push(self.sim, r, {"type": "invite", "from": w, "name": self.name_of(w), "buildingId": building})
                    out.update(result="invited", host=r, text=f"{self.name_of(r)} слышит стук. Подождите ответа")
                    return
                out["text"] = f"{self.name_of(r)} спит и не слышит стука. Загляните позже"
                continue
            npc = self._npc(r[2:])
            if npc is None or (self._unit_inside(r) if self.is_flat(building) else self._building_at(npc)) != building:
                continue
            if pget(npc, "anim") == "sleep":
                asleep = r
                continue
            if self._stage(w, r) == "enemy":
                out.update(result="refused", host=r, text=f"{self.name_of(r)}: «Нам не о чем говорить». Сначала помиритесь")
                return
            self.grant(w, building, by=r)
            out.update(result="open", host=r, text=f"{self.name_of(r)} открывает: «Проходите!»")
            return
        if asleep:
            out.update(result="asleep", host=asleep, text="В доме спят. Лучше зайти днём")

    def _stage(self, a: str, b: str) -> str:
        rel = getattr(self.sim, "relations", None)
        for x in (b, b[2:]):
            try:
                st = pget(rel.get(a, x), "stage")
                if st:
                    return str(st)
            except Exception:
                continue
        return "stranger"

    def invite_reply(self, pid: Any, guest: Any, accept: bool) -> Dict[str, Any]:
        """Хозяин отвечает на стук другого игрока."""
        g, p = who_of(guest), pid_str(pid) or str(pid)
        inv = self.invites.pop((g, p), None)
        if not inv or inv["until"] < time.time():
            return {"ok": False, "text": "Гость уже ушёл"}
        name = self.name_of(who_of(p))
        if not accept:
            push(self.sim, g, {"type": "toast", "text": f"{name} сейчас не принимает гостей", "kind": "info"})
            return {"ok": True, "text": "Вы не открыли"}
        self.grant(g, inv["building"], by=who_of(p))
        push(self.sim, g, {"type": "toast", "text": f"{name} открывает дверь. Проходите!", "kind": "good"})
        self.sim.bus.emit("knocked", who=g, building=inv["building"], result="open", host=who_of(p))
        return {"ok": True, "text": f"{self.name_of(g)} теперь ваш гость"}

    # ---- сундук
    def _sync_chest(self, p: str) -> Dict[str, Any]:
        """Монеты сундука лежат на счёте chest:p:<no>, вещи — в строке Store; h["chest"] — их отражение для чтения."""
        box = self.homes[p]["chest"]
        if self.store is None:
            return box
        eco, acc = self.sim.economy, f"chest:{who_of(p)}"
        row = self.store.get("chest", p)
        if row is None:                                       # сундук из старого сохранения: его монеты числились за 'world'
            def move() -> Any:
                eco.transfer("world", acc, int(box["money"]), "перенос сундука")
                self.store.put("chest", p, {"items": dict(box["items"])})
                return ok()
            eco.run(f"chest_init:{who_of(p)}", "chest", who_of(p), move)
            row = self.store.get("chest", p) or {"items": box["items"]}
        box["money"], box["items"] = int(eco.balance(acc)), dict(row["items"])
        return box

    def _chest_move(self, p: str, put: bool, money: int, item: Optional[str], qty: int) -> Any:
        eco, w, acc = self.sim.economy, who_of(p), f"chest:{who_of(p)}"

        def go() -> Any:
            if money and not eco.transfer(w if put else acc, acc if put else w, money, "домашний сундук"):
                return fail("Столько денег у вас нет" if put else "В сундуке меньше денег")
            if item:
                things = dict(self.store.get("chest", p)["items"])
                if put and item not in things and len(things) >= CHEST_SLOTS:
                    return fail("Сундук полон")
                if put and not eco.take(w, item, qty) or not put and things.get(item, 0) < qty:
                    return fail("Такой вещи здесь нет")
                things[item] = things.get(item, 0) + (qty if put else -qty)
                if things[item] <= 0:
                    del things[item]
                if not put:
                    eco.give(w, item, qty)
                self.store.put("chest", p, {"items": things})
            return ok()
        return eco.run(None, "chest", w, go)

    def chest(self, pid: Any, action: str, money: int = 0, item: Optional[str] = None, qty: int = 1) -> Dict[str, Any]:
        """put/take. Расстояние до сундука проверяет сервер, дом — здесь."""
        h, body = self.assign(pid), player_of(self.sim, pid)
        box, items = h["chest"], pget(body, "items")
        if body is None or action not in ("put", "take"):
            return {"ok": False, "text": "Сундук не открылся"}
        if self._building_at(body) not in (None, h["building"]) or h["building"] in self.blocks and self.unit_of(body) != self._place(h):
            return {"ok": False, "text": "Сундук стоит у вас дома"}
        try:
            money, qty = max(0, int(money or 0)), max(1, int(qty or 1))
        except (TypeError, ValueError):
            return {"ok": False, "text": "Сундук не открылся"}
        if self.store is not None:
            p = pid_str(pid) or str(pid)
            r = self._chest_move(p, action == "put", money, item if isinstance(item, str) else None, qty)
            if not r:
                return {"ok": False, "text": r["error"]}
            box, money, item = self._sync_chest(p), 0, None
        if money:
            if action == "put":
                if balance(self.sim, pid) < money:
                    return {"ok": False, "text": "Столько денег у вас нет"}
                add_money(self.sim, pid, -money, "в домашний сундук", "world")
                box["money"] += money
            else:
                if box["money"] < money:
                    return {"ok": False, "text": "В сундуке меньше денег"}
                box["money"] -= money
                add_money(self.sim, pid, money, "из домашнего сундука", "world")
        if item:
            if not isinstance(items, dict):
                return {"ok": False, "text": "Сундук не открылся"}
            src, dst = (items, box["items"]) if action == "put" else (box["items"], items)
            if src.get(item, 0) < qty:
                return {"ok": False, "text": "Такой вещи здесь нет"}
            if dst is box["items"] and item not in dst and len(dst) >= CHEST_SLOTS:
                return {"ok": False, "text": "Сундук полон"}
            src[item] -= qty
            if src[item] <= 0:
                del src[item]
            dst[item] = dst.get(item, 0) + qty
        return {"ok": True, "text": "Убрано в сундук" if action == "put" else "Взято из сундука", "chest": {"money": box["money"], "items": dict(box["items"])}}

    # ---- сон дома, когда игрок не в сети
    def bed_place(self, bed: str, who: Optional[str] = None) -> Optional[Dict[str, Any]]:
        """Мировые координаты: место на кровати (pos, rot), подход (stand, standRot), id интерактива и номер места."""
        slots = getattr(self.sim, "slots", None)
        it = slots.interact(bed) if slots is not None else None
        if it is None and slots is not None:
            it = next((i for i in slots.items.values() if i.get("ref") == bed and any(s["pose"] == "lie" for s in i["slots"])), None)
        if it is None:
            return None
        held = slots.of(who) if who else None
        if held and held[0] == it["id"]:
            i = held[1]
        else:
            free = [n for n in slots.free(it["id"]) if it["slots"][n]["pose"] == "lie"] or slots.free(it["id"])
            i = free[0] if free else None
        s = it["slots"][i or 0]
        return {"id": it["id"], "slot": i, "pos": (s["x"], s["y"], s["z"]), "rot": s["rotY"], "stand": (s["ax"], s["ay"], s["az"]), "standRot": s["arot"]}

    def _release_slot(self, pid: str) -> None:
        slots = getattr(self.sim, "slots", None)
        if slots is not None:
            slots.release(who_of(pid))
        body = player_of(self.sim, pid)
        if body is not None:
            pset(body, "slot", None)

    @staticmethod
    def _move(body: Any, pos: Tuple[float, float, float], rot: float, anim: str) -> None:
        for k, v in zip(("x", "y", "z", "rot", "anim"), (*pos, rot, anim)):
            pset(body, k, v)

    def _watched(self, pid: str, body: Any) -> bool:
        x, z = pget(body, "x", 0.0), pget(body, "z", 0.0)
        for key, o in (getattr(self.sim, "players", None) or {}).items():
            if pid_str(key) != pid and self._online(key) and math.hypot(pget(o, "x", 0.0) - x, pget(o, "z", 0.0) - z) <= FADE_RADIUS:
                return True
        return False

    def go_home_offline(self, pid: Any) -> str:
        """Игрок вышел: тело уходит спать домой. → 'bed' (перенесено сразу) | 'walk' (идёт само, см. tick) | 'hidden' (места нет)."""
        p = pid_str(pid) or str(pid)
        h, body = self.assign(p), player_of(self.sim, p)
        h["seen"] = time.time()
        if body is None:
            return "hidden"
        self._release_slot(p)
        pset(body, "carry", None)
        place = self.bed_place(h["bed"], who_of(p))
        nav = getattr(self.sim, "nav", None)
        if place and nav is not None and self._watched(p, body):
            job = nav.request((pget(body, "x"), pget(body, "y"), pget(body, "z")), place["stand"], access={h["building"], self._building_at(body)} - {None})
            self.walkers[p] = {"job": job, "i": 0, "t": 0.0}
            return "walk"
        return self._lay(p)

    def _lay(self, pid: str) -> str:
        self.walkers.pop(pid, None)
        body, h = player_of(self.sim, pid), self.home_of(pid)
        place = self.bed_place(h["bed"], who_of(pid)) if h else None
        if body is None or place is None:
            return "hidden"
        if place["slot"] is None or not self.sim.slots.take(place["id"], place["slot"], who_of(pid)):
            self._move(body, place["stand"], place["standRot"], "idle")
            pset(body, "hidden", True)
            return "hidden"
        self._move(body, place["pos"], place["rot"], "sleep")
        pset(body, "slot", (place["id"], place["slot"]))
        pset(body, "hidden", False)
        pset(body, "emo", "sleepy")
        return "bed"

    def wake_at_home(self, pid: Any) -> Dict[str, Any]:
        """Вход в игру или новая жизнь: встать у своей кровати."""
        p = pid_str(pid) or str(pid)
        h, body = self.assign(p), player_of(self.sim, p)
        self.walkers.pop(p, None)
        self._release_slot(p)
        place = self.bed_place(h["bed"], who_of(p))
        if place is None:
            sp = (getattr(self.sim, "world", None) or {}).get("spawn", {})
            pos, rot = (sp.get("x", 0.0), sp.get("y", 0.0), sp.get("z", 0.0)), sp.get("rotY", 0.0)
        else:
            pos, rot = place["stand"], place["standRot"]
        if body is not None:
            self._move(body, pos, rot, "wake")
            pset(body, "hidden", False)
            pset(body, "emo", "neutral")
        return {"pos": [round(v, 3) for v in pos], "rot": round(rot, 3), "buildingId": h["building"], "bed": h["bed"]}

    def wake_at(self, pid: Any, pos: Tuple[float, float, float], rot: float, building: Optional[str]) -> Dict[str, Any]:
        """Очнуться в другом месте, например в клинике."""
        p, body = pid_str(pid) or str(pid), player_of(self.sim, pid)
        self.walkers.pop(p, None)
        self._release_slot(p)
        if body is not None:
            self._move(body, pos, rot, "wake")
            pset(body, "hidden", False)
            pset(body, "emo", "neutral")
        return {"pos": [round(v, 3) for v in pos], "rot": round(rot, 3), "buildingId": building, "bed": None}

    def tick(self, dt: float) -> None:
        for p in list(self.walkers):
            self._walk(p, self.walkers[p], dt)
        self._view_acc += dt
        if self._view_acc >= 1.0:
            self._view_acc = 0.0
            self._watch_viewers()
        self._acc += dt
        if self._acc < 30:
            return
        self._acc = 0.0
        now = time.time()
        self.invites = {k: v for k, v in self.invites.items() if v["until"] > now}
        day = int(abs_hours(self.sim) // 24)
        if self._last_day is not None and day > self._last_day:
            if self.condition is self._condition:
                for b in self._condition:
                    self._condition[b] = max(20.0, self._condition[b] - CONDITION_DECAY * (day - self._last_day))
            self.release_inactive()
        self._last_day = day

    def _walk(self, pid: str, w: Dict[str, Any], dt: float) -> None:
        body, job = player_of(self.sim, pid), w["job"]
        w["t"] += dt
        if body is None:
            self.walkers.pop(pid, None)
            return
        path = pget(job, "path")
        if w["t"] > WALK_TIMEOUT or (pget(job, "done") and not path) or not self._watched(pid, body):
            self._lay(pid)
            return
        if not pget(job, "done"):
            pset(body, "anim", "idle")
            return
        left = WALK_HOME_SPEED * dt
        doors = getattr(self.sim, "doors", None)
        while left > 0:
            if w["i"] >= len(path):
                self._lay(pid)
                return
            x, y, z, door = (*path[w["i"]], None)[:4]
            bx, by, bz = pget(body, "x"), pget(body, "y"), pget(body, "z")
            d = math.hypot(x - bx, z - bz)
            if door and doors is not None and d < 1.4 and not doors.is_open(door):
                doors.open(door, who_of(pid))
                if not doors.is_open(door):
                    pset(body, "anim", "idle")
                    return
            step = min(left, d)
            k = step / d if d > 1e-6 else 1.0
            rot = math.atan2(x - bx, z - bz) if d > 1e-3 else pget(body, "rot", 0.0)
            self._move(body, (bx + (x - bx) * k, by + (y - by) * k, bz + (z - bz) * k), rot, "fastwalk")
            left -= max(step, 1e-3)
            if step >= d - 1e-6:
                w["i"] += 1

    # ---- сохранение
    def to_state(self) -> Dict[str, Any]:
        return {"homes": self.homes, "condition": {k: round(v, 2) for k, v in self._condition.items()}, "extra": self.extra}

    def load_state(self, data: Optional[Dict[str, Any]]) -> None:
        data = data or {}
        self.homes = {str(k): dict(v) for k, v in (data.get("homes") or {}).items()}
        for h in self.homes.values():
            h.setdefault("chest", {"money": 0, "items": {}})
        self._condition.update(data.get("condition") or {})
        self.extra = {k: list(v) for k, v in (data.get("extra") or {}).items()}
