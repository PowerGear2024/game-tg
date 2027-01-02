"""Where things are (Places) and what a resident wants next (Planner).

The planner is utility based: the personal timetable gives biased intents, needs / weather / events / invitations /
opening hours compete with it. `choose` returns the winning Option, `urgent` tells whether a running activity must be dropped.
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass, field
from typing import Any, Iterable, Optional

SEAT_KINDS = {"sofa", "sofa_corner", "armchair", "chair", "stool", "bar_stool", "bench", "bench_stone", "bench_indoor", "garden_chair",
              "cafe_chair", "swing_bench", "picnic_table", "log", "office_chair", "gazebo", "bus_stop", "cafe_table", "garden_table",
              "dining_table", "round_table", "reading_table", "bandstand", "campfire", "pergola_out", "school_desk", "chess_table_out", "chess_table"}
SOFT_SEATS = {"sofa", "sofa_corner", "armchair"}
TABLE_SEATS = {"chair", "stool", "bar_stool", "dining_table", "round_table", "cafe_chair", "cafe_table", "picnic_table", "garden_chair",
               "garden_table", "kitchen_island", "reading_table", "bench_indoor", "counter"}
BENCHES = {"bench", "bench_stone", "swing_bench", "picnic_table", "log", "gazebo", "garden_chair", "pergola_out", "bandstand", "bench_indoor"}
BEDS = {"bed_double", "bed_single", "bunk_bed", "crib", "bed"}
PLAYGROUND = {"swing_set": "swing", "slide": "slide", "seesaw": "play", "sandbox": "play", "carousel": "play", "climber": "play",
              "spring_horse": "play", "trampoline": "cheer"}

# workplace -> stations: furniture/prop kind -> (anim, prop, label)
STATIONS: dict[str, dict[str, tuple[str, Optional[str], str]]] = {
    "pub_shop": {"cash_desk": ("sell", None, "Работает на кассе"), "shop_shelf": ("sell", "box", "Раскладывает товар"), "shop_fridge": ("sell", "box", "Заполняет холодильник"),
                 "crate": ("carry", "box", "Разбирает ящики")},
    "pub_cafe": {"counter": ("sell", None, "Стоит за стойкой"), "coffee_machine": ("cook", "cup", "Варит кофе"), "stove": ("cook", None, "Готовит на кухне"),
                 "kitchen_island": ("cook", None, "Режет овощи"), "kitchen_sink": ("wash", None, "Моет посуду"), "cash_desk": ("sell", None, "Рассчитывает гостей"), "fridge": ("pickup", None, "Берёт продукты")},
    "pub_bakery": {"bakery_oven": ("cook", None, "Печёт хлеб"), "work_table": ("cook", None, "Месит тесто"), "bread_rack": ("carry", "basket", "Раскладывает хлеб"),
                   "display_case": ("sell", None, "Продаёт выпечку"), "cash_desk": ("sell", None, "Стоит за прилавком"), "counter": ("sell", None, "Стоит за прилавком")},
    "pub_clinic": {"reception_desk": ("type", None, "Заполняет карты"), "medicine_cabinet": ("examine", "clipboard", "Проверяет лекарства"), "exam_table": ("examine", "clipboard", "Ведёт приём"),
                   "hospital_bed": ("examine", "clipboard", "Делает обход"), "desk": ("type", None, "Пишет назначения"), "iv_stand": ("examine", None, "Ставит капельницу")},
    "pub_school": {"blackboard": ("teach", None, "Ведёт урок у доски"), "teacher_desk": ("teach", "book", "Проверяет тетради"), "bookshelf": ("read", "book", "Подбирает книги"), "globe": ("teach", None, "Рассказывает о мире")},
    "pub_garage": {"car_lift": ("repair", "wrench", "Чинит машину"), "workbench": ("hammer", "hammer", "Работает за верстаком"), "tool_cabinet": ("pickup", "wrench", "Ищет инструмент"),
                   "tire_stack": ("carry", None, "Перекладывает шины"), "desk": ("type", None, "Заполняет наряд")},
    "pub_police": {"desk": ("type", None, "Пишет рапорт"), "reception_desk": ("type", None, "Дежурит за стойкой"), "locker": ("pickup", None, "У шкафчика"),
                   "notice_board": ("examine", "clipboard", "Изучает доску"), "computer": ("type", None, "Проверяет базу")},
    "pub_post": {"sorting_table": ("sell", "box", "Сортирует письма"), "parcel_shelf": ("carry", "box", "Раскладывает посылки"), "counter": ("sell", None, "Обслуживает клиентов"),
                 "reception_desk": ("sell", None, "Обслуживает клиентов"), "desk": ("type", None, "Оформляет бумаги")},
    "pub_farm": {"hay_bale": ("carry", None, "Носит сено"), "feed_sack": ("carry", "bag", "Насыпает корм"), "crop_row": ("dig", None, "Работает на грядках"), "planter_table": ("water", "wateringcan", "Поливает рассаду"),
                 "garden_bed": ("water", "wateringcan", "Поливает грядки"), "chicken_coop": ("carry", "basket", "Собирает яйца"), "tractor": ("repair", "wrench", "Возится с трактором"),
                 "work_table": ("repair", None, "Работает за столом"), "beehive": ("examine", None, "Проверяет ульи"), "greenhouse": ("water", "wateringcan", "Работает в теплице"), "crate": ("carry", "box", "Складывает урожай")},
    "pub_flowers": {"planter_table": ("water", "wateringcan", "Поливает цветы"), "flower_shelf": ("sell", "flowers", "Расставляет букеты"), "flower_bucket": ("water", "wateringcan", "Меняет воду"),
                    "counter": ("sell", "flowers", "Собирает букет"), "cash_desk": ("sell", None, "Обслуживает покупателей"), "work_table": ("sell", "flowers", "Собирает букет")},
    "pub_hall": {"desk": ("type", None, "Работает с бумагами"), "computer": ("type", None, "Работает за компьютером"), "library_shelf": ("read", "book", "Расставляет книги"), "reading_table": ("read", "book", "Читает за столом"),
                 "podium": ("gesture", None, "Готовит выступление"), "bookshelf": ("read", "book", "Подбирает книги"), "reception_desk": ("type", None, "Принимает посетителей")},
    "pub_inn": {"reception_desk": ("type", None, "Встречает гостей"), "counter": ("sell", None, "Разливает чай"), "bed_double": ("sweep", None, "Заправляет постель"), "bed_single": ("sweep", None, "Заправляет постель"),
                "fireplace": ("dig", None, "Подкладывает дрова"), "dining_table": ("wash", None, "Накрывает на стол")},
    "poi_site": {"brick_pile": ("carry", "box", "Носит кирпичи"), "plank_pile": ("saw", None, "Пилит доски"), "cement_mixer": ("dig", None, "Замешивает раствор"), "scaffold": ("hammer", "hammer", "Работает на лесах"),
                 "house_frame": ("hammer", "hammer", "Сколачивает каркас"), "sand_pile": ("dig", None, "Набирает песок"), "crane": ("wave", "clipboard", "Командует краном")},
}
JOB_STATIONS = {   # who prefers what inside a shared workplace; the rest is visited rarely
    "egor": {"stove", "kitchen_island", "fridge", "kitchen_sink"}, "darya": {"counter", "coffee_machine", "cash_desk"},
    "nina": {"bakery_oven", "work_table"}, "lidia": {"display_case", "bread_rack", "cash_desk", "counter"},
    "anna": {"exam_table", "desk"}, "svetlana": {"medicine_cabinet", "hospital_bed", "reception_desk", "iv_stand"},
    "igor": {"desk", "computer", "podium"}, "tsvetana": {"library_shelf", "bookshelf", "reading_table"},
    "ksenia": {"sorting_table", "counter", "reception_desk"}, "yakov": {"parcel_shelf", "desk"},
    "alexander": {"car_lift", "workbench"}, "oleg": {"tire_stack", "desk", "car_lift"}, "kirill": {"tool_cabinet", "workbench", "tire_stack"},
}
OUTDOOR_JOBS = {"poi_site", "poi_pier", "poi_park", "poi_plaza"}
OUTDOOR_ACTS = {"walk", "bench", "park", "play", "fish", "garden", "beach", "plaza", "jog", "music", "paint", "chess", "dog", "lunch_bench", "walk_with"}

EVENING_LABELS = {"garden": "сад", "read": "книга", "tv": "телевизор"}
PLACE_RU = {"poi_plaza": "на площади", "poi_park": "в парке", "poi_playground": "на детской площадке", "poi_lake": "у озера", "poi_pier": "на пирсе",
            "poi_site": "на стройке", "poi_field": "в поле", "poi_garden": "в саду", "poi_forest": "в лесу", "poi_beach": "на пляже", "poi_parking": "на парковке",
            "poi_viewpoint": "на смотровой", "poi_chess": "за шахматами", "poi_memorial": "в саду памяти", "pub_shop": "в магазине", "pub_cafe": "в кафе", "pub_bakery": "в пекарне",
            "pub_clinic": "в клинике", "pub_school": "в школе", "pub_garage": "в гараже", "pub_police": "в участке", "pub_post": "на почте", "pub_farm": "на ферме",
            "pub_flowers": "в цветочной лавке", "pub_hall": "в ратуше", "pub_inn": "в гостинице"}


def within(h: float, a: float, b: float) -> bool:
    """h in [a, b) on the 24 h circle."""
    a, b, h = a % 24, b % 24, h % 24
    return a <= h < b if a <= b else h >= a or h < b


def ahead(h: float, to: float) -> float:
    return (to - h) % 24.0


@dataclass(slots=True)
class Option:
    score: float
    act: str
    label: str
    until: float = 0.0                 # abs hours, 0 = the activity decides itself
    place: str = ""
    args: dict = field(default_factory=dict)
    hard: bool = False                 # may interrupt softer activities


class Places:
    """Interacts classified by the furniture/prop they belong to, points of interest, front doors."""

    def __init__(self, world: dict, slots: Any, physics: Any) -> None:
        self.world, self.slots, self.physics = world, slots, physics
        ref: dict[str, str] = {}
        for p in world.get("props", ()):
            ref[p["id"]] = p["kind"]
        self.buildings = {b["id"]: b for b in world.get("buildings", ())}
        self.room_type: dict[str, str] = {}
        for b in self.buildings.values():
            for f in b.get("furniture", ()):
                ref[f["id"]] = f["kind"]
            for lv in b.get("levels", ()):
                for r in lv.get("rooms", ()):
                    self.room_type[r["id"]] = r["type"]
        self.pois = {p["id"]: p for p in world.get("pois", ())}
        self.by_b: dict[Optional[str], list[dict]] = {}
        self.fk: dict[str, str] = {}
        for it in getattr(slots, "items", {}).values():
            self.fk[it["id"]] = ref.get(it.get("ref") or "", it["kind"])
            self.by_b.setdefault(it["b"], []).append(it)
        self.entry: dict[str, dict] = {}
        for b in self.buildings.values():
            for d in b.get("doors", ()):
                if d["kind"] == "entry" and b["id"] not in self.entry:
                    x, z, rot = _w(b, d["x"], d["z"], d.get("rotY", 0.0))
                    # the outside is on the side facing away from the centre of the house
                    s = 1.0 if (x - b["x"]) * math.sin(rot) + (z - b["z"]) * math.cos(rot) >= 0 else -1.0
                    self.entry[b["id"]] = {"id": d["id"], "x": x, "y": d["y"], "z": z, "nx": math.sin(rot) * s, "nz": math.cos(rot) * s}
        self.absent: set[str] = set()            # buildings that do not stand now (plots, building sites)
        self._poi_cache: dict[tuple[str, frozenset], list[dict]] = {}

    def kind(self, it: dict) -> str:
        return self.fk.get(it["id"], it["kind"])

    def inside(self, building: Optional[str], kinds: Iterable[str]) -> list[dict]:
        ks = kinds if isinstance(kinds, (set, frozenset, dict)) else set(kinds)
        if building in self.absent:
            return []
        return [i for i in self.by_b.get(building, ()) if self.fk[i["id"]] in ks or i["kind"] in ks]

    def around(self, poi: str, kinds: Iterable[str], extra: float = 6.0) -> list[dict]:
        key = (poi, frozenset(kinds))
        got = self._poi_cache.get(key)
        if got is None:
            p = self.pois.get(poi)
            got = []
            if p:
                r = float(p.get("r", 8)) + extra
                got = [i for i in self.inside(None, key[1]) if math.hypot(i["x"] - p["x"], i["z"] - p["z"]) <= r]
            self._poi_cache[key] = got
        return got

    def near(self, x: float, z: float, kinds: Iterable[str], r: float) -> list[dict]:
        out = [i for i in self.inside(None, kinds) if abs(i["x"] - x) < r and abs(i["z"] - z) < r]
        out.sort(key=lambda i: (i["x"] - x) ** 2 + (i["z"] - z) ** 2)
        return out

    def seats(self, items: Iterable[dict], own: bool = True) -> list[tuple[dict, int]]:
        """Free sitting slots."""
        out = []
        for it in items:
            if not own and "own" in it["tags"] or it["b"] in self.absent:
                continue
            free = self.slots.free(it["id"])
            out += [(it, i) for i in free if it["slots"][i]["pose"] == "sit"]
        return out

    def bed_of(self, bed: str, slot: int) -> Optional[tuple[dict, int]]:
        it = self.slots.interact(bed)
        if it is None:
            b = bed.split("/")[0]
            it = next((i for i in self.by_b.get(b, ()) if i.get("ref") == bed), None)
            if it is None:                       # unusual naming: the main bed is the widest one
                beds = self.inside(b, BEDS)
                beds.sort(key=lambda i: (-len(i["slots"]), i["id"]))
                k = 1 if bed.endswith("bed_2") and len(beds) > 1 else 0
                it = beds[k] if beds else None
        if it is None:
            return None
        return it, min(slot, len(it["slots"]) - 1)

    def point_of(self, place: str) -> Optional[tuple[float, float]]:
        p = self.pois.get(place)
        if p:
            return p["x"], p["z"]
        d = self.entry.get(place)
        if d:
            return d["x"], d["z"]
        b = self.buildings.get(place)
        return (b["x"], b["z"]) if b else None

    def travel_hours(self, npc: Any, place: str, clock: Any) -> float:
        p = self.point_of(place)
        if p is None:
            return 0.1
        d = math.hypot(p[0] - npc.x, p[1] - npc.z) * 1.4 + 8.0
        return min(1.8, d / 1.9 / clock.hour_seconds)

    def label(self, place: str) -> str:
        if place in PLACE_RU:
            return PLACE_RU[place]
        p = self.pois.get(place)
        if p and p.get("name"):
            return "у места «%s»" % p["name"]
        b = self.buildings.get(place)
        return "в доме %s" % b.get("number", "") if b else "в городе"


def _w(b: dict, lx: float, lz: float, rot: float = 0.0) -> tuple[float, float, float]:
    r = b.get("rotY", 0.0)
    c, s = math.cos(r), math.sin(r)
    return b["x"] + lx * c + lz * s, b["z"] - lx * s + lz * c, rot + r


def make_effects(traits: list[str], table: dict[str, dict[str, float]]) -> dict[str, float]:
    """Product of the numeric effects of all traits; a missing key means 1."""
    out: dict[str, float] = {}
    for t in traits:
        for k, v in table.get(t, {}).items():
            out[k] = out.get(k, 1.0) * v
    return out


class Planner:
    def __init__(self, sim: Any) -> None:
        self.sim = sim

    # -- timetable of a day ---------------------------------------------------
    def make_day(self, npc: Any, morning: int) -> None:
        """Personal timetable for the waking day that starts in the morning of day `morning`."""
        s = npc.sched
        r = random.Random((self.sim.seed * 1000003 + morning * 7919) ^ (npc.n * 104729))
        wd = morning % 7
        base = morning * 24.0
        slack = 0.12 / npc.eff.get("punctual", 1.0)
        plan: list[dict] = []
        works = bool(s.get("work")) and wd in s.get("workDays", ())
        if npc.minor:
            works = works and wd < 5
        if works:
            a, b = s["work"]
            a += r.uniform(-0.1, 0.35) * slack * 3
            plan.append({"a": base + a, "b": base + b + r.uniform(-0.1, 0.25) * npc.eff.get("work", 1.0), "act": "work", "place": npc.work})
            t = b + 0.6
            for i, e in enumerate(s.get("evening", ())):
                if r.random() < 0.25:                      # not every evening is the same
                    e = {"act": r.choice(["walk", "read", "tv", "bench", "visit", "shop"]), "place": ""}
                d = r.uniform(1.1, 2.0)
                plan.append({"a": base + t, "b": base + t + d, "act": e["act"], "place": e["place"]})
                t += d
        else:
            src = s.get("weekend", ()) if wd >= 5 or not s.get("day") else s["day"]
            src = [dict(x) for x in src]
            for i, x in enumerate(src):
                a = x["h"] + r.uniform(-0.25, 0.25)
                b = src[i + 1]["h"] if i + 1 < len(src) else a + 2.2
                plan.append({"a": base + a, "b": base + min(b, a + 2.6), "act": x["act"], "place": x["place"]})
            t = max([x["b"] - base for x in plan] or [17.0])
            for e in s.get("evening", ())[:2]:
                plan.append({"a": base + t, "b": base + t + 1.4, "act": e["act"], "place": e["place"]})
                t += 1.4
        npc.plan = plan
        npc.plan_day = morning
        npc.today = {"meals": [], "places": [], "dressed": False, "washed": False, "works": works, "talks": 0}
        npc.sleep_shift = r.uniform(-0.2, 0.25) + (0.5 if wd in (4, 5) and npc.age < 40 and not npc.child else 0.0)
        npc.wake_shift = r.uniform(-0.1, 0.12) + (0.0 if works else r.uniform(0.2, 0.9))

    def block(self, npc: Any, kind: Optional[str] = None) -> Optional[dict]:
        t = self.sim.clock.abs_hours
        for b in npc.plan:
            if b["a"] <= t < b["b"] and (kind is None or b["act"] == kind):
                return b
        return None

    def work_block(self, npc: Any) -> Optional[dict]:
        return next((b for b in npc.plan if b["act"] == "work"), None)

    def next_fixed(self, npc: Any) -> float:
        """Abs hour of the next obligation: soft activities must be over by then."""
        t = self.sim.clock.abs_hours
        out = t + ahead(self.sim.clock.hour, npc.bedtime)
        w = self.work_block(npc)
        if w and w["a"] > t:
            out = min(out, w["a"] - self.sim.places.travel_hours(npc, w["place"], self.sim.clock) - 0.1)
        for m, at in npc.meal_times():
            if m not in npc.today["meals"]:
                a = t + ahead(self.sim.clock.hour, at)
                if a - t < 12:
                    out = min(out, a + 0.35)
        for inv in npc.invites:
            if inv["at"] > t:
                out = min(out, inv["at"] - 0.2)
        return max(out, t + 0.12)

    # -- options --------------------------------------------------------------
    def hard_options(self, npc: Any) -> list[Option]:
        """Things that may interrupt whatever is going on. Cheap: called for everybody every few seconds."""
        sim, clock, n = self.sim, self.sim.clock, npc.needs
        t, h = clock.abs_hours, clock.hour
        out: list[Option] = []
        asleep_window = within(h, npc.bedtime, npc.waketime)
        if asleep_window:
            late = ahead(npc.bedtime, h)
            out.append(Option(72 + min(30, late * 30), "sleep", "Спит", hard=True))
        elif n["sleep"] < 10:
            out.append(Option(88, "sleep", "Прилёг вздремнуть" if npc.g == "m" else "Прилегла вздремнуть", hard=True))
        if npc.ill and within(h, 8, 17.5) and not npc.failed("clinic") and npc.work != "pub_clinic" and any(
                n.work == "pub_clinic" and n.act_name == "work" and not n.ill for n in sim.npcs.values()):
            out.append(Option(96, "clinic", "Идёт к врачу", place="pub_clinic", hard=True))
        w = self.work_block(npc)
        if w and not npc.ill and not asleep_window:
            lead = sim.places.travel_hours(npc, w["place"], clock) if npc.place_id != w["place"] else 0.0
            if w["a"] - lead <= t < w["b"] - 0.2 and not npc.failed("work"):
                out.append(Option(74 * min(1.2, max(0.85, npc.eff.get("work", 1.0))), "work", "На учёбе" if npc.minor else "На работе", until=w["b"], place=w["place"], hard=True))
                lt = npc.lunch_time
                if "lunch" not in npc.today["meals"] and lt <= h < lt + 1.3 and w["a"] + 1.0 < t < w["b"] - 0.4:
                    out.append(self._lunch(npc, 99.0))
        if n["hunger"] < 14 and not asleep_window:
            out.append(self._food(npc, 92.0))
        for inv in npc.invites:
            lead = sim.places.travel_hours(npc, inv["place"], clock)
            if inv["at"] - lead <= t < inv["at"] + 0.7:
                out.append(Option(80 if not (w and w["a"] - 0.3 < t < w["b"]) else 40, inv["act"], inv["label"], until=inv["at"] + inv["hours"], place=inv["place"],
                                  args={"who": inv["who"], "inv": True}, hard=True))
        if sim.weather.kind == "storm" and npc.outdoors and npc.act_name in OUTDOOR_ACTS:
            out.append(Option(70, "shelter", "Прячется от грозы", hard=True))
        elif sim.weather.raining and npc.outdoors and npc.act_name in OUTDOOR_ACTS and npc.act_name not in ("walk", "fish", "dog") and npc.act_score < 60:
            out.append(Option(58, "shelter", "Прячется от дождя", hard=True))
        ev = sim.event_for(npc)
        if ev is not None and ev.get("must") and npc.act_name not in ("follow", "order"):
            out.append(Option(130, "event", "Встречает праздник: " + ev["title"], until=ev["until"], place=ev["place"], args={"event": ev["id"]}, hard=True))
            return out
        if ev is not None and not (w and w["a"] - 0.5 < t < w["b"]) and not asleep_window:
            k = 44 + 14 * npc.friendliness + 6 * (npc.eff.get("novelty", 1.0) - 1) - 12 * (npc.eff.get("solitude", 1.0) - 1) + npc.whim(ev["id"]) * 26
            if k > 52 and not npc.failed("event"):
                stay = 3.0 if npc.id in (ev.get("invited") or ()) else max(1.0, min(3.5, 1.0 + (k - 52) / 9))      # the sociable stay to the end, the quiet ones look in
                out.append(Option(k, "event", "Идёт на праздник: " + ev["title"], until=min(ev["until"], t + stay), place=ev["place"], args={"event": ev["id"]}, hard=True))
        return out

    def _food(self, npc: Any, score: float) -> Option:
        sim, h = self.sim, self.sim.clock.hour
        cafe = within(h, 8.2, 21) and npc.money > 60 and not npc.failed("eat_cafe") and not npc.child
        if cafe and npc.place_id != npc.house and npc.rng.random() < 0.45 * npc.eff.get("cafe", 1.0):
            return Option(score, "eat_cafe", "Обедает в кафе", place="pub_cafe", hard=True)
        return Option(score, "eat_home", "Ест дома", place=npc.house, args={"meal": "snack"}, hard=True)

    def _lunch(self, npc: Any, score: float) -> Option:
        mode = npc.sched.get("lunch", "work")
        if mode == "cafe" and (npc.money < 40 or npc.failed("eat_cafe") or npc.whim("lunch") > 0.8):
            mode = "work"
        if mode == "bench" and (self.sim.weather.precipitation or self.sim.weather.temp < 2 or npc.failed("lunch_bench")):
            mode = "work"
        if mode == "home" and npc.dist_to(npc.house) > 95:
            mode = "bench" if not self.sim.weather.precipitation and not npc.failed("lunch_bench") else "work"
        act, label = {"cafe": ("eat_cafe", "Обедает в кафе"), "home": ("eat_home", "Обедает дома"), "bench": ("lunch_bench", "Обедает на скамейке"),
                      "work": ("eat_work", "Перекусывает на работе")}[mode]
        return Option(score, act, label, place={"cafe": "pub_cafe", "home": npc.house}.get(mode, npc.work or npc.house), args={"meal": "lunch"}, hard=True)

    def choose(self, npc: Any) -> Option:
        """Best thing to do right now. Never fails: resting at home is always possible."""
        sim, clock, n = self.sim, self.sim.clock, npc.needs
        t, h, rng = clock.abs_hours, clock.hour, npc.rng
        out = self.hard_options(npc)
        free_until = self.next_fixed(npc)
        awake = not within(h, npc.bedtime, npc.waketime)

        def soft(score: float, act: str, place: str = "", hours: float = 1.2, **args: Any) -> None:
            if npc.failed(act) or npc.failed(act + ":" + place) or place in sim.places.absent:
                return
            out.append(Option(score, act, self.act_label(npc, act, place, args), until=min(free_until, t + hours), place=place, args=args))

        if awake and not npc.today["dressed"] and npc.place_id == npc.house:
            out.append(Option(110, "dress", "Одевается"))
        for m, at in npc.meal_times():
            if m in npc.today["meals"] or not awake:
                continue
            late = ahead(at, h)
            if late < 2.6 and not (m == "lunch" and npc.today["works"]):
                sc = (78 if m == "breakfast" else 60) + (70 - n["hunger"]) * 0.25
                if m != "breakfast" and npc.money > 120 and not npc.child and npc.whim(m) > 1.0 - 0.28 * npc.eff.get("cafe", 1.0) and within(h, 8.2, 20.5) and not npc.failed("eat_cafe"):
                    out.append(Option(sc, "eat_cafe", "Ужинает в кафе" if m == "supper" else "Обедает в кафе", place="pub_cafe", args={"meal": m}))
                else:
                    out.append(Option(sc, "eat_home", {"breakfast": "Завтракает", "lunch": "Обедает дома", "supper": "Ужинает дома"}[m], place=npc.house, args={"meal": m}))
        if n["hunger"] < 45:
            o = self._food(npc, 40 + (45 - n["hunger"]) * 0.9)
            o.hard = False
            out.append(o)

        if awake:
            bad = sim.weather.precipitation
            cold = sim.weather.temp < 0
            b = self.block(npc)
            if b and b["act"] != "work":
                self._block_option(npc, b, soft, free_until)
            # needs driven leisure: every person weighs it by character and by what was already done today
            fun, rest, soc = 100 - n["fun"], 100 - n["rest"], 100 - n["social"]
            eff, seen = npc.eff, npc.today["places"]
            place = self._somewhere(npc)
            if place:
                nov = 5 * eff.get("novelty", 1.0) if place not in seen else -6
                out_pen = (28 if bad else 0) + (8 if cold else 0) + (22 if clock.is_dark() and npc.age < 14 else 0)
                soft(12 + 0.26 * fun * eff.get("walk", 1.0) + nov - out_pen + rng.random() * 9, "walk", place, 1.3)
                if not npc.child:
                    soft(10 + 0.27 * rest * eff.get("rest", 1.0) + nov * 0.6 - out_pen + rng.random() * 8, "bench", place, 1.2)
            if npc.child:
                soft(18 + 0.4 * fun - (30 if bad else 0) - (30 if clock.is_dark() else 0) + rng.random() * 8, "play", "poi_playground", 1.6)
            home_pull = 6 if bad or cold else 0
            soft(9 + 0.26 * rest + 0.1 * fun + home_pull + rng.random() * 9, "tv", npc.house, 1.4)
            soft(7 + 0.24 * rest + (12 if "книги" in npc.interests else 0) + home_pull + rng.random() * 8, "read", npc.house, 1.3)
            soft(6 + 0.2 * rest + home_pull, "home", npc.house, 0.8)
            friend = sim.social.visit_target(npc)
            if friend and within(h, 9.5, 20.0):
                soft(6 + 0.36 * soc * eff.get("talk", 1.0) ** 0.5 * eff.get("visit", 1.0) + sim.relations.value(npc.eid, "n:" + friend) * 0.12 + rng.random() * 8, "visit", friend, 1.8)
            if "сад" in npc.interests or "урожай" in npc.interests or "цветы" in npc.interests:
                soft(16 + 0.2 * fun - (24 if bad else 0) - (25 if cold else 0) + rng.random() * 8, "garden", npc.house, 1.3)
            if "рыбалка" in npc.interests and not npc.failed("fish"):
                soft(12 + 0.3 * fun - (6 if bad else 0) - (20 if cold else 0) + rng.random() * 8, "fish", rng.choice(["poi_pier", "poi_lake"]), 2.0)
            shop = sim.shop_need(npc)
            if shop:
                soft(30 + 14 * npc.eff.get("spend", 1.0) + rng.random() * 6, "shop", shop, 1.0)
            if npc.dogs and not npc.today.get("dog"):
                soft(34 - (10 if bad else 0) + rng.random() * 6, "dog", rng.choice(["poi_park", "poi_forest", "poi_garden"]), 1.2)
        if not out:
            soft(1, "home", npc.house, 0.5)
        if not out:
            out.append(Option(1, "home", "Дома", until=t + 0.4, place=npc.house))
        return max(out, key=lambda o: o.score)

    def _block_option(self, npc: Any, b: dict, soft: Any, free_until: float) -> None:
        sim, act, place = self.sim, b["act"], b["place"]
        bad = sim.weather.precipitation
        w = 46.0
        left = max(0.3, b["b"] - sim.clock.abs_hours)
        if act == "visit":
            place = place if place in sim.npcs else sim.social.visit_target(npc) or ""
            if not place:
                return
        elif act == "host":
            if not npc.today.get("hosted") and sim.social.invite_guests(npc, b):
                npc.today["hosted"] = True
            place = npc.house
        elif act in ("garden", "read", "tv", "draw", "home", ""):
            place = npc.house
            act = act or "home"
        elif act == "cafe":
            act, place = "eat_cafe", "pub_cafe"
        elif act == "shop" and not place:
            place = sim.shop_need(npc) or "pub_shop"
        elif act in ("music", "plaza"):
            place = place or "poi_plaza"
        elif not place:
            place = self._somewhere(npc) or "poi_park"
        if act in OUTDOOR_ACTS:
            w -= (4 if act in ("fish", "dog") else 24) if bad else 0
            w -= 10 if sim.weather.temp < 0 and act in ("beach", "bench", "paint") else 0
        if place in npc.today["places"] and act not in ("read", "tv", "home", "garden"):
            w -= 9
        soft(w + npc.whim(act) * 6, act, place, left)

    def _somewhere(self, npc: Any) -> Optional[str]:
        """A place this person likes; curiosity adds unusual ones."""
        sim = self.sim
        known = [p for p in npc.fav_places if p in sim.places.pois]
        every = [p for p in sim.places.pois if p.startswith("poi_") and not p.startswith("poi_r_") and p not in ("poi_parking", "poi_site", "poi_field", "poi_memorial") and "busstop" not in p]
        if not every:
            return None
        if known and npc.rng.random() > 0.3 * npc.eff.get("novelty", 1.0):
            return npc.rng.choice(known)
        return npc.rng.choice(every)

    def act_label(self, npc: Any, act: str, place: str, args: dict) -> str:
        at = self.sim.places.label(place) if place else ""
        f = npc.g == "f"
        if act == "visit":
            o = self.sim.npcs.get(place)
            return "Идёт в гости" + (": %s" % o.name if o else "")
        return {"walk": "Гуляет " + at, "bench": "Отдыхает " + at, "park": "Отдыхает " + at, "play": "Играет " + at, "fish": "Рыбачит " + at,
                "garden": "Возится в своём саду", "tv": "Смотрит телевизор", "read": "Читает дома", "home": "Дома", "shop": "За покупками " + at, "chess": "Играет в шахматы",
                "paint": "Рисует " + at, "draw": "Рисует дома", "music": "Слушает музыку " + at, "beach": "Отдыхает на пляже", "plaza": "Гуляет на площади", "jog": "Бегает " + at,
                "dog": "Выгуливает собаку", "host": "Ждёт гостей", "eat_cafe": "В кафе", "event": "На празднике", "dress": "Одевается",
                "shelter": "Спряталась от непогоды" if f else "Спрятался от непогоды"}.get(act, "Занята делами" if f else "Занят делами")
