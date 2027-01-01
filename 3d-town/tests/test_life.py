"""Проверки LIFE: показатели жизни, дома, кампания.  python tests/test_life.py"""
from __future__ import annotations

import json
import re
import math
import sys
import time
import unittest
from pathlib import Path
from types import SimpleNamespace as NS

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from sim import vitals as V                       # noqa: E402
from sim.bus import EventBus                      # noqa: E402
from sim.campaign import Campaign                 # noqa: E402
from sim.homes import FREE_HOUSE_CLOSED, FREE_HOUSE_USE, Homes, genitive      # noqa: E402
from sim.ledger import TABLE, quest_reward        # noqa: E402
from sim.objects import Doors, Objects, Slots     # noqa: E402
from sim.vitals import Vitals                     # noqa: E402


def make_house(n: int, player: bool = False) -> dict:
    hid, x, z = f"house_{n:02d}", (n % 10) * 30.0, (n // 10) * 40.0

    def bed(name: str, bx: float, slots: int) -> dict:
        return {"id": f"{hid}/{name}", "kind": "bed", "label": "Лечь спать", "level": 1, "x": bx, "y": 3.2, "z": 0.0, "rotY": 0.0,
                "ref": f"{hid}/{name}_f", "tags": ["own"],
                "slots": [{"x": bx + i * 0.6, "y": 3.7, "z": 1.0, "rotY": 0.0, "pose": "lie"} for i in range(slots)]}

    def thing(kind: str, tags: list) -> dict:
        return {"id": f"{hid}/{kind}_1", "kind": kind, "label": kind, "level": 0, "x": 1.0, "y": 0.2, "z": 1.0, "rotY": 0.0, "ref": None, "slots": [], "tags": tags}
    return {"id": hid, "number": n, "address": f"ул. Тестовая, {n}", "name": "", "kind": "house", "access": "private",
            "owners": [] if player else [RES[n - 1][0]], "playerHome": player, "x": x, "z": z, "rotY": 0.0, "w": 10, "d": 8, "condition": 80, "comfort": 3,
            "doors": [{"id": f"{hid}/door_entry", "kind": "entry", "level": 0, "x": 0.0, "y": 0.2, "z": 4.0, "rotY": 0.0, "w": 1, "h": 2.1}],
            "interact": [bed("bed_main", 0.0, 2), bed("bed_2", 3.0, 1), thing("shower", ["own"]), thing("fridge", ["own"]), thing("wardrobe", ["own"]),
                         thing("sofa", []), thing("chest", ["own"])],
            "furniture": [{"id": f"{hid}/{k}_1", "kind": k, "x": 0, "y": 0.2, "z": 0} for k in
                          ("bed_double", "bed_single", "sofa", "stove", "fridge", "wardrobe", "shower", "rug", "fireplace", "bookshelf", "dining_table", "tv")]}


from sim.economy import RESIDENTS                 # noqa: E402
RES = [(i, r[0]) for i, r in RESIDENTS.items()]
RESIDENT_LIST = [{"id": i, "name": r[0], "age": r[1], "house": r[2], "work": r[3]} for i, r in RESIDENTS.items()]


def make_world() -> dict:
    inn = {"id": "pub_inn", "number": 0, "address": "Площадь", "name": "Гостиница", "kind": "inn", "access": "public", "owners": ["emma"], "x": -50.0, "z": 0.0,
           "rotY": 0.0, "w": 14, "d": 10, "condition": 90, "doors": [], "furniture": [],
           "interact": [{"id": f"pub_inn/bed_{i}", "kind": "bed", "label": "Лечь", "level": 1, "x": float(i), "y": 3.2, "z": 0.0, "rotY": 0.0, "ref": None, "tags": ["own"],
                         "slots": [{"x": float(i), "y": 3.7, "z": 1.0, "rotY": 0.0, "pose": "lie"}]} for i in range(1, 9)]}
    pubs = [{"id": p, "number": 0, "address": "", "name": p, "kind": p[4:], "access": "public", "owners": [], "x": -100.0 - 30 * i, "z": 0.0, "rotY": 0.0, "w": 10, "d": 8,
             "doors": [], "interact": [], "furniture": []} for i, p in enumerate(("pub_shop", "pub_cafe", "pub_bakery", "pub_clinic", "pub_school", "pub_garage", "pub_police",
                                                                                 "pub_post", "pub_farm", "pub_flowers", "pub_hall"))]
    pois = ["poi_plaza", "poi_park", "poi_playground", "poi_lake", "poi_pier", "poi_site", "poi_field", "poi_garden", "poi_forest", "poi_beach", "poi_busstop_1",
            "poi_busstop_2", "poi_busstop_3", "poi_parking", "poi_viewpoint", "poi_chess", "poi_memorial", "poi_camp", "poi_square", "poi_embankment"]
    return {"version": 3, "spawn": {"x": 0.0, "y": 0.0, "z": -20.0, "rotY": 0.0}, "interact": [],
            "pois": [{"id": p, "kind": "place", "name": p, "x": 20.0 * i, "z": -200.0, "r": 6, "capacity": 8} for i, p in enumerate(pois)],
            "buildings": [make_house(n) for n in range(1, 31)] + [make_house(n, True) for n in range(31, 43)] + [inn] + pubs}


WORLD = make_world()


class FakePhysics:
    def __init__(self, world: dict) -> None:
        self.world = world

    def locate(self, x: float, y: float, z: float):
        for b in self.world["buildings"]:
            if abs(x - b["x"]) < b["w"] / 2 and abs(z - b["z"]) < b["d"] / 2:
                return b["id"], 0, None
        return None, 0, None

    def set_door(self, *_: object) -> None:
        pass


class FakeRelations:
    def __init__(self) -> None:
        self.v: dict = {}

    def get(self, a: str, b: str) -> dict:
        v = self.v.get(frozenset((a.replace("n:", ""), b.replace("n:", ""))))
        return {"value": v or 0, "met": v is not None, "stage": "stranger" if v is None else "enemy" if v < -50 else "conflict" if v < -10 else
                "bestfriend" if v >= 75 else "friend" if v >= 40 else "acquaintance"}

    def change(self, a: str, b: str, d: float, reason: str = "") -> None:
        k = frozenset((a.replace("n:", ""), b.replace("n:", "")))
        self.v[k] = max(-100, min(100, self.v.get(k, 0) + d))


class FakeNav:
    def nearest_free(self, x, y, z, r=3.0):
        return x, y, z

    def request(self, start, goal, access=None, cb=None):
        self.access = access
        return NS(done=True, reason=None, path=[(goal[0], start[1], goal[2], None), (*goal, None)])


class FakeSim:
    def __init__(self) -> None:
        self.world, self.physics, self.nav = WORLD, FakePhysics(WORLD), FakeNav()
        self.bus = EventBus()
        self.clock = NS(abs_hours=8.0, hour=8.0, day=0, weekday=0, season="summer")
        self.weather = NS(kind="sunny", wind=0.1, wet=0.0, snow=0.0, temp=21.0)
        self.residents = RESIDENT_LIST
        self.npcs = {r["id"]: NS(id=r["id"], name=r["name"], x=0.0, y=0.0, z=-300.0, anim="idle", money=100) for r in RESIDENT_LIST}
        self.players: dict = {}
        self.doors, self.objects, self.slots = Doors(self.world, self.physics, self.bus, self.clock), Objects(self.world, self.bus), Slots(self.world, self.bus)
        self.relations, self.economy, self.quests = FakeRelations(), None, None
        self.vitals = Vitals(self)
        self.homes = Homes(self)
        self.campaign = Campaign(self)
        self.log: list = []
        self.bus.on("*", lambda k, d: self.log.append((k, d)))

    def login(self, pid: int, name: str = "Марина") -> NS:
        if pid not in self.players:
            self.players[pid] = NS(pid=pid, name=name, x=0.0, y=0.0, z=-100.0, rot=0.0, anim="idle", emo="neutral", carry=None, location=None, slot=None,
                                   money=100, xp=0, level=1, rep=0, items={}, online=True, outfit=None)
        self.players[pid].online = True
        self.homes.assign(pid, name)
        self.vitals.join(pid)
        self.homes.wake_at_home(pid)
        return self.players[pid]

    def logout(self, pid: int) -> str:
        self.players[pid].online = False
        self.vitals.leave(pid)
        return self.homes.go_home_offline(pid)

    def advance(self, hours: float, each=None) -> None:
        """Полминуты игрового времени за тик: 1 игровой час = 120 тиков по секунде."""
        for _ in range(round(hours * 120)):
            self.clock.abs_hours += 1 / 120
            self.clock.hour = self.clock.abs_hours % 24
            if each:
                each()
            self.vitals.tick(1.0)

    def kinds(self, k: str) -> list:
        return [d for n, d in self.log if n == k]


def stroll(p: NS):
    """Обычная ходьба по улице: персонаж всё время немного двигается."""
    def step() -> None:
        p.anim, p.z = "walk", p.z + (0.5 if int(p.z * 2) % 2 == 0 else -0.5)
    return step


class VitalsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.sim = FakeSim()
        self.p = self.sim.login(1)
        self.p.x, self.p.z = -40.0, -100.0
        self.st = self.sim.vitals.ensure(1)

    def fill(self, **kw: float) -> None:
        self.st.update({k: 100.0 for k in V.KEYS}, **kw)

    def hours_to_zero(self, key: str) -> float:
        self.fill()
        t = 0.0
        while self.st[key] > 0 and t < 60:
            for k in V.KEYS:
                if k != key:
                    self.st[k] = 100.0
            self.st["health"] = 100.0
            self.sim.advance(0.25, stroll(self.p))
            t += 0.25
        return t

    def test_drain_times_from_contract(self) -> None:
        self.assertAlmostEqual(self.hours_to_zero("hunger"), 20, delta=1)
        self.assertAlmostEqual(self.hours_to_zero("thirst"), 14, delta=1)
        self.assertAlmostEqual(self.hours_to_zero("energy"), 20, delta=1)

    def death_after(self, key: str) -> float:
        self.fill(health=100.0)
        self.st[key] = 0.0
        t = 0.0
        while not self.st["dead"] and t < 40:
            for k in V.KEYS:
                if k != key:
                    self.st[k] = 100.0
            self.sim.advance(0.25, stroll(self.p))
            t += 0.25
        return t

    def test_death_times(self) -> None:
        self.assertAlmostEqual(self.death_after("thirst"), 6, delta=0.5)
        self.setUp()
        self.assertAlmostEqual(self.death_after("hunger"), 12, delta=0.5)

    def test_total_neglect_kills_within_a_day(self) -> None:
        t = 0.0
        self.fill()
        while not self.st["dead"] and t < 60:
            self.sim.advance(0.5, stroll(self.p))
            t += 0.5
        self.assertTrue(17 <= t <= 24, t)
        self.assertEqual(self.sim.kinds("died")[0]["cause"], "thirst")

    def test_normal_player_is_not_pressured(self) -> None:
        """Семь игровых дней: три приёма пищи, пять раз попить, сон 7 часов, часть дня работа и бег."""
        v, p = self.sim.vitals, self.p
        low = {k: 100.0 for k in ("hunger", "thirst", "energy", "warmth", "health")}
        self.sim.homes.wake_at_home(1)
        for _ in range(7):
            for h in range(24):
                hour = (8 + h) % 24
                if hour in (8, 13, 19):
                    v.eat(1, "omelette" if hour == 8 else "borsch" if hour == 13 else "stew")
                if hour in (8, 11, 15, 18, 21):
                    v.use_object(1, "sink")
                if hour == 21:
                    v.use_object(1, "shower")
                asleep = hour >= 23 or hour < 6

                def step() -> None:
                    if asleep:
                        p.anim = "sleep"
                    else:
                        stroll(p)()
                        p.anim = "hammer" if 9 <= hour < 12 else "run" if hour == 16 else "walk"
                self.sim.advance(1, step)
                p.anim = "idle"
                low = {k: min(m, self.st[k]) for k, m in low.items()}
        self.assertFalse(self.st["dead"])
        for k in ("hunger", "thirst", "warmth", "health"):
            self.assertGreater(low[k], V.WARN, low)
        self.assertGreater(low["energy"], V.CRIT, low)      # к ночи усталость естественна
        if "-v" in sys.argv:
            print("минимумы за неделю:", {k: round(m) for k, m in low.items()})
        self.assertEqual(len(self.sim.kinds("slept")), 7)

    def test_cold_and_clothes(self) -> None:
        w = self.sim.weather
        w.temp, w.kind, w.wind = -8.0, "snow", 0.4
        self.p.outfit = {"top": "tshirt", "bottom": "shorts", "shoes": "sneakers"}
        self.fill()
        self.sim.advance(5, stroll(self.p))
        self.assertLess(self.st["warmth"], 12)
        self.assertIn("холод", self.sim.vitals.statuses(1))
        self.p.outfit = {"top": "coat", "bottom": "trousers", "shoes": "boots", "hat": "beanie", "scarf": "#aa0000", "gloves": True}
        self.p.items["jacket_warm"] = 1
        self.fill()
        self.sim.advance(5, stroll(self.p))
        self.assertGreater(self.st["warmth"], 80)

    def test_rain_and_umbrella(self) -> None:
        self.sim.weather.kind, self.sim.weather.temp = "rain", 12.0
        self.sim.advance(1, stroll(self.p))
        self.assertIn("промок", self.sim.vitals.statuses(1))
        self.st["soak"] = 0.0
        self.p.carry = "umbrella"
        self.sim.advance(1, stroll(self.p))
        self.assertEqual(self.st["soak"], 0.0)

    def test_sickness_and_cure(self) -> None:
        self.st.update(warmth=5.0, risk=0.99)
        self.sim.weather.temp = -10.0
        self.sim.advance(0.5, stroll(self.p))
        self.assertIn("болезнь", self.sim.vitals.statuses(1))
        self.assertLess(self.sim.vitals.speed_mult(1), 0.9)
        self.assertLess(self.sim.vitals.reward_mult(1), 1.0)
        self.assertTrue(self.sim.vitals.eat(1, "syrup")["ok"])
        self.assertNotIn("болезнь", self.sim.vitals.statuses(1))

    def test_fireplace_warms(self) -> None:
        b = self.sim.world["buildings"][0]
        self.p.x, self.p.y, self.p.z = b["x"], 0.2, b["z"]
        self.assertFalse(self.sim.vitals._near_fire(self.p))
        self.sim.objects.set("house_01/fireplace_1", on=True)
        self.assertTrue(self.sim.vitals._near_fire(self.p))

    def test_warnings_once_and_payload(self) -> None:
        self.fill(thirst=31.0)
        self.sim.bus.drain()
        self.sim.advance(1, stroll(self.p))
        msgs = [m for _, m in self.sim.bus.drain()]
        self.assertEqual(sum(m["type"] == "toast" and "пить" in m["text"] for m in msgs), 1)
        v = [m for m in msgs if m["type"] == "vitals"]
        self.assertIn("жажда", v[-1]["status"])
        for k in (*V.KEYS, "health"):
            self.assertIn(k, v[-1])

    def test_afk_is_gentle(self) -> None:
        self.fill()
        self.sim.advance(14)
        self.assertGreater(self.st["thirst"], 40)

    def test_offline_never_kills(self) -> None:
        self.fill(hunger=60.0, thirst=5.0, energy=10.0, health=3.0)
        self.sim.logout(1)
        self.sim.clock.abs_hours += 24 * 300
        self.sim.vitals.tick(1.0)
        self.assertFalse(self.st["dead"])
        self.sim.login(1)
        self.assertGreaterEqual(min(self.st["hunger"], self.st["thirst"]), 20)
        self.assertEqual(self.st["energy"], 100)
        self.assertTrue(self.sim.kinds("slept")[-1]["offline"])

    def test_death_costs_little(self) -> None:
        p, s = self.p, self.sim
        s.campaign.state.clear()
        p.money, p.xp, p.items = 340, 500, {"bread": 3, "water": 2, "umbrella": 1, "syrup": 1}
        s.homes.wake_at_home(1)
        self.assertTrue(s.homes.chest(1, "put", money=200)["ok"])
        self.assertTrue(s.homes.chest(1, "put", item="bread")["ok"])
        s.relations.change("p:1", "n:maria", 50)
        s.bus.emit("talked", who="p:1", npc="maria")
        p.xp, keep = 500, {i: n for i, n in p.items.items() if i != "bread"}
        self.assertEqual((p.money, p.items["bread"]), (180, 3))         # за первые дела кампании уже капнула награда
        self.st["life"] = 2                                             # первый раз новичка лечат бесплатно: test_newbie
        s.vitals.die(1, "thirst")
        s.vitals.die(1, "thirst")                                       # второй раз за то же не берут
        death = next(m for sc, m in s.bus.drain() if m["type"] == "death")["summary"]
        self.assertEqual((death["bill"], death["lost"], death["xp"]), ({"coins": 40, "debt": 0, "text": "счёт из больницы"}, {"money": 40, "items": {"bread": 3}}, 50))
        self.assertEqual((death["causeText"], death["wake"]["place"]), ("жажда", "home"))      # в этом мирке клиника без коек
        self.assertEqual((p.money, p.xp, p.level, p.items), (140, 450, 5, keep))
        self.assertFalse(s.vitals.eat(1, "water")["ok"])
        s.vitals.respawn(1)
        self.assertIsNone(s.vitals.respawn(1))
        st = s.vitals.ensure(1)
        self.assertEqual(([st[k] for k in V.KEYS], st["health"], st["sick"], st["dead"], p.money), ([60.0] * 5, 60.0, 0.0, False, 140))
        self.assertAlmostEqual(s.relations.get("p:1", "n:maria")["value"], 50)
        self.assertEqual(s.homes.home_of(1)["chest"], {"money": 200, "items": {"bread": 1}})
        self.assertEqual(s.physics.locate(p.x, p.y, p.z)[0], "house_31")
        for have, bill in ((0, 0), (4, 4), (150, 40), (1000, 200), (1500, 300), (90000, 300)):
            p.money = have
            self.assertEqual(s.vitals.die(1, "hunger")["bill"]["coins"], bill)
            self.assertEqual(p.money, have - bill)
            s.vitals.respawn(1)

    def test_five_minutes_to_live(self) -> None:
        """Все нужды на нуле и здоровья почти нет: пять минут игры есть всё равно, и только потом больница."""
        self.fill(**{k: 0.0 for k in V.KEYS}, health=0.3)
        walk, t = stroll(self.p), 0
        while not self.st["dead"] and t < 600:
            self.sim.advance(1 / 120, walk)
            t += 1
        self.assertTrue(300 <= t <= 310, t)
        self.sim.vitals.respawn(1)
        self.assertEqual(self.st["zero"], 0.0)

    def test_needs_warn_louder_and_louder(self) -> None:
        self.p.items.clear()
        self.p.money = 100
        self.fill(thirst=31.0)
        got, toasts = [], 0
        for _ in range(900):
            self.sim.advance(1 / 120, stroll(self.p))
            for _, m in self.sim.bus.drain():
                got += [m] if m["type"] == "need" else []
                toasts += m["type"] == "toast" and "пить" in m["text"]
            if len([m for m in got if m["level"] == 4]) == 3:
                break
        self.assertEqual(([m["level"] for m in got], toasts), ([2, 3, 4, 4, 4], 1))
        self.assertEqual(len({m["text"] for m in got}), 3)
        self.assertTrue(all(m["hint"] and m["hint"]["dist"] >= 0 for m in got), got)
        self.assertTrue(got[2]["minutes"] >= got[4]["minutes"] >= 5, got)
        self.p.items["water"] = 1
        self.sim.vitals.again(1)                                        # экран открыли заново: крупное предупреждение снова на месте
        self.sim.advance(2 / 120, stroll(self.p))
        m = next(m for _, m in self.sim.bus.drain() if m["type"] == "need")
        self.assertEqual((m["level"], m["hint"]["item"]), (4, "water"))
        self.sim.vitals.use_object(1, "well")
        self.sim.advance(2 / 120, stroll(self.p))
        self.assertEqual([m["level"] for _, m in self.sim.bus.drain() if m["type"] == "need"], [0])

    def test_away_is_safe(self) -> None:
        """Три минуты без ввода: нужды не ниже 20, здоровье и болезни не трогаются. Ввод будит, шаги чужими руками — нет."""
        v, w = self.sim.vitals, self.sim.weather
        w.kind, w.temp, w.wind = "storm", -12.0, 1.0
        self.fill(hunger=45.0, thirst=0.0, warmth=100.0, health=30.0, risk=0.0, hygiene=3.0)
        v.touch(1)
        self.st.update(zero=0.0)
        self.sim.advance(1.4)
        self.assertEqual((self.sim.kinds("doze"), self.st["doze"]), ([], False))
        self.sim.advance(0.2)
        self.assertEqual((len(self.sim.kinds("doze")), v.payload(1)["doze"]), (1, True))
        was = {k: self.st[k] for k in ("health", "thirst", "hygiene")}
        self.sim.advance(5.5)
        self.assertEqual(self.sim.kinds("away"), [])
        self.sim.advance(90, lambda: setattr(self.p, "x", self.p.x + 0.1))        # везут в автобусе: это не ввод
        self.assertEqual(len(self.sim.kinds("away")), 1)
        self.assertEqual({k: self.st[k] for k in was}, was)
        self.assertEqual((self.st["hunger"], self.st["warmth"], self.st["dead"], self.st["sick"]), (20.0, 20.0, False, 0.0))
        self.assertTrue(v.touch(1))
        self.assertFalse(v.touch(1))
        self.sim.advance(0.5, lambda: v.touch(1))
        self.assertLess(self.st["health"], was["health"])

    def test_hands_off_the_screen_nobody_dies(self) -> None:
        """Отошёл в последнюю минуту: до дрёмы ещё далеко, но здоровье уже не дойдёт до нуля. Вернулся — игра продолжается всерьёз."""
        v = self.sim.vitals
        self.fill(**{k: 0.0 for k in V.KEYS}, health=14.0, zero=900.0)
        v.touch(1)
        for _ in range(4):                                              # последний ввод, дальше тишина
            self.sim.advance(40 / 120)
            self.assertFalse(self.st["dead"])
        self.sim.advance(2)
        self.assertEqual((self.st["dead"], self.st["doze"], self.st["health"]), (False, True, 1.0))
        self.sim.advance(0.5, lambda: v.touch(1))
        self.assertTrue(self.st["dead"])

    def test_lost_connection_and_login_are_safe(self) -> None:
        v = self.sim.vitals
        v.touch(1)
        self.fill(**{k: 0.0 for k in V.KEYS}, health=0.5, zero=900.0)
        v.rest(1)                                                       # связь пропала, тело ещё стоит на улице
        self.sim.advance(1)
        self.assertEqual(self.st["health"], 0.5)
        for _ in range(40):                                             # страница сама переподключается, человека нет
            v.leave(1)
            v.join(1, 0.0)
            self.sim.advance(1)
        self.assertEqual((self.st["health"], self.st["dead"]), (0.5, False))

    def test_time_jump_never_kills(self) -> None:
        v, walk = self.sim.vitals, stroll(self.p)
        self.fill(**{k: 0.0 for k in V.KEYS}, health=0.2, zero=900.0)
        for hours in (1, 24, 24 * 90):
            self.sim.clock.abs_hours += hours
            walk()
            v.tick(1.0)
        self.assertEqual((self.st["dead"], self.st["health"]), (False, 0.2))
        self.fill(health=90.0)
        v.jumping = True
        self.sim.advance(60, walk)
        v.jumping = False
        self.assertEqual((self.st["hunger"], self.st["thirst"], self.st["health"] >= 90), (20.0, 20.0, True))

    def test_quit_on_death_screen(self) -> None:
        self.sim.vitals.die(1, "hunger")
        self.sim.logout(1)
        self.sim.login(1)
        self.assertFalse(self.sim.vitals.ensure(1)["dead"])

    def test_clinic(self) -> None:
        self.st.update(health=20.0, sick=100.0)
        self.assertTrue(self.sim.vitals.clinic(1)["ok"])
        self.assertEqual((self.p.money, self.st["health"], self.st["sick"]), (100 - V.CLINIC_PRICE, 100, 0))
        self.st["health"] = 20.0
        self.assertEqual(self.sim.vitals.clinic(1)["price"], 0)
        self.st["health"] = 20.0
        self.assertFalse(self.sim.vitals.clinic(1)["ok"])

    def test_condition_changes_wages(self) -> None:
        """Самочувствие только сообщает долю оплаты; платит Economy, второго удержания нет."""
        self.fill()
        self.assertEqual(self.sim.vitals.reward_mult(1), 1.0)
        self.fill(energy=10.0)
        self.assertEqual(self.sim.vitals.reward_mult(1), 0.85)
        self.fill(**{k: 5.0 for k in V.KEYS}, sick=50.0)
        self.assertLess(self.sim.vitals.reward_mult(1), 0.62)              # careers.py: на смену уже не берут
        self.assertEqual(self.sim.vitals.payload(1)["reward"], TABLE["wages"]["tiredMin"])
        self.p.money = 100
        self.sim.bus.emit("worked", who="p:1", building="pub_cafe", minutes=60, pay=33, final=True)
        self.assertEqual(self.p.money, 100)

    def test_months_away(self) -> None:
        """§18: нужды падают медленно, хуже 20 не становится, месяцы отсутствия и перезапуск сервера не убивают (и на пороге смерти)."""
        self.fill(hunger=90.0, thirst=90.0)
        self.sim.logout(1)
        self.sim.clock.abs_hours += 10
        self.sim.login(1)
        self.assertGreater(min(self.st["hunger"], self.st["thirst"]), 80)
        for k in V.KEYS:
            self.fill(**{k: 0.0}, health=0.5, sick=100.0)
            self.sim.logout(1)
            again = Vitals(self.sim)
            again.load_state(json.loads(json.dumps(self.sim.vitals.to_state())))
            for _ in range(5):
                self.sim.clock.abs_hours += 24 * 60
                again.tick(1.0)
            st = again.join(1)
            self.assertFalse(st["dead"], k)
            self.assertGreaterEqual(min(st["hunger"], st["thirst"], st["energy"], st["health"]), 20, k)
            self.sim.login(1)
        self.assertEqual(self.sim.kinds("died"), [])

    def test_save_load(self) -> None:
        self.fill(hunger=44.0, health=70.0)
        self.sim.vitals.die(1, "hunger")
        data = json.loads(json.dumps(self.sim.vitals.to_state()))
        other = Vitals(self.sim)
        other.load_state(data)
        self.assertTrue(other.state["1"]["dead"])
        money = self.p.money
        other.join(1)                                                   # сервер перезапустили на экране больницы: второй раз не платят
        self.assertEqual((other.state["1"]["dead"], self.p.money), (False, money))


class HomesTest(unittest.TestCase):
    def setUp(self) -> None:
        self.sim = FakeSim()
        self.h = self.sim.homes

    def test_overflow_order_and_permanence(self) -> None:
        for i in range(1, 36):
            self.sim.login(i, f"Игрок{i}")
        got = [self.h.home_of(i)["bed"] for i in range(1, 36)]
        self.assertEqual(got[:12], [f"house_{n}/bed_main" for n in range(31, 43)])
        self.assertEqual(got[12:24], [f"house_{n}/bed_2" for n in range(31, 43)])
        self.assertEqual(got[24:32], [f"pub_inn/bed_{n}" for n in range(1, 9)])
        self.assertTrue(all(b.startswith("pub_inn/") for b in got[32:]))
        self.sim.logout(3)
        self.sim.login(3)
        self.assertEqual(self.h.home_of(3)["bed"], got[2])
        self.assertEqual(self.h.labels()["house_31"], ["Игрок1", "Игрок13"])
        self.assertEqual(self.h.labels()["house_12"], ["Мария"])

    def test_own_bed_rule(self) -> None:
        self.sim.login(1, "Марина")
        self.sim.login(2, "Павел")
        ok, text = self.h.may_use("p:2", "house_31/bed_main")
        self.assertEqual((ok, text), (False, "Это кровать Марины. Спать можно только в своём доме"))
        self.assertEqual(self.h.may_use("p:1", "house_12/bed_main"), (False, "Это кровать Марии. Спать можно только в своём доме"))
        self.assertTrue(self.h.may_use("p:1", "house_31/bed_main")[0])
        self.assertTrue(self.h.may_use("n:maria", "house_12/bed_main")[0])
        self.assertFalse(self.h.may_use("n:maria", "house_31/bed_main")[0])
        self.assertFalse(self.h.may_use("n:anna", "house_12/bed_main")[0])
        self.assertTrue(self.h.may_use("n:tamara", "house_22/bed_main")[0])
        self.assertTrue(self.h.may_use("n:liza", "house_01/bed_2")[0])
        for thing in ("shower", "fridge", "wardrobe", "chest"):
            self.assertFalse(self.h.may_use("p:2", f"house_31/{thing}_1")[0], thing)
            self.assertTrue(self.h.may_use("p:1", f"house_31/{thing}_1")[0], thing)
        self.assertTrue(self.h.may_use("p:2", "house_31/sofa_1")[0])

    def test_player_names_in_refusals(self) -> None:
        self.assertEqual([genitive(n) for n in ("Марина", "Ольга", "Илья", "Андрей", "Павел", "Vasya")], ["Марины", "Ольги", "Ильи", "Андрея", "Павела", None])
        self.sim.login(1, "Vasya")
        self.sim.login(2, "Оля")
        self.assertIn("Здесь живёт Vasya", self.h.may_use("p:2", "house_31/bed_main")[1])

    def test_knock_resident(self) -> None:
        self.sim.login(1)
        maria, b = self.sim.npcs["maria"], next(b for b in WORLD["buildings"] if b["id"] == "house_12")
        self.assertFalse(self.h.can_enter("p:1", "house_12"))
        self.assertEqual(self.h.knock("p:1", "house_12")["result"], "closed")
        maria.x, maria.z = b["x"], b["z"]
        maria.anim = "sleep"
        self.assertEqual(self.h.knock("p:1", "house_12")["result"], "asleep")
        maria.anim = "idle"
        self.sim.relations.change("p:1", "n:maria", -80)
        self.assertEqual(self.h.knock("p:1", "house_12")["result"], "refused")
        self.sim.relations.change("p:1", "n:maria", 100)
        self.assertEqual(self.h.knock("p:1", "house_12")["result"], "open")
        self.assertTrue(self.h.can_enter("p:1", "house_12"))
        self.assertFalse(self.h.may_use("p:1", "house_12/bed_main")[0])
        self.sim.clock.abs_hours += 2.1
        self.assertFalse(self.h.can_enter("p:1", "house_12"))

    def test_knock_player_and_invite(self) -> None:
        self.sim.login(1, "Марина")
        self.sim.login(2, "Павел")
        self.sim.bus.drain()
        self.assertEqual(self.h.knock("p:2", "house_31")["result"], "invited")
        inv = next(m for _, m in self.sim.bus.drain() if m["type"] == "invite")
        self.assertEqual((inv["from"], inv["buildingId"]), ("p:2", "house_31"))
        self.assertTrue(self.h.invite_reply(1, "p:2", True)["ok"])
        self.assertTrue(self.h.can_enter("p:2", "house_31"))
        self.sim.logout(1)
        self.sim.doors.revoke("p:2", "house_31")
        self.assertEqual(self.h.knock("p:2", "house_31")["result"], "closed")

    def test_family(self) -> None:
        for i, n in ((1, "Марина"), (2, "Павел"), (3, "Оля")):
            self.sim.login(i, n)
        self.assertEqual(self.h.share(2, 1)["bed"], "house_31/bed_2")
        self.assertEqual(self.h.share(3, 1)["bed"], "house_31/bed_main")
        self.assertTrue(self.h.may_use("p:2", "house_31/bed_main")[0])
        self.assertTrue(self.h.can_enter("p:2", "house_31"))
        self.h.unshare(2)
        self.assertEqual(self.h.home_of(2)["bed"], "house_32/bed_main")
        self.assertFalse(self.h.can_enter("p:2", "house_31"))

    def test_free_house_look_only(self) -> None:
        """§20.1 без настоящего мира: часы осмотра, отказы, стук, выход к закрытию, всё работает после заселения."""
        p = self.sim.login(1)
        b, free = next(b for b in WORLD["buildings"] if b["id"] == "house_33"), "house_33"
        hour = lambda h: self.sim.clock.__dict__.update(abs_hours=h, hour=h % 24)
        self.assertTrue(self.h.is_free(free) and self.h.card(free, "p:1")["free"])
        self.assertFalse(any(self.h.is_free(x) for x in ("house_31", "house_12", "pub_shop", "poi_plaza", None)))
        for h, can in ((7.9, False), (8.0, True), (21.9, True), (22.0, False), (3.0, False)):
            hour(h)
            self.assertEqual((self.h.can_enter("p:1", free), self.sim.doors.can_enter("p:1", free)), (can, can), h)
            self.assertEqual(self.h.enter_refusal("p:1", free), "" if can else FREE_HOUSE_CLOSED)
            self.assertEqual(self.h.knock("p:1", free)["result"], "public" if can else "closed")
        hour(12.0)
        self.assertFalse(self.sim.doors.can_enter("n:maria", free))
        for it in b["interact"]:
            self.assertEqual(self.h.may_use("p:1", it["id"]), (False, FREE_HOUSE_USE), it["id"])
        self.assertEqual((self.h.free_refusal(free), self.h.free_refusal("house_31")), (FREE_HOUSE_USE, ""))
        p.x, p.y, p.z = b["x"], 0.2, b["z"]
        hour(21.6)
        self.sim.bus.drain()
        for _ in range(3):
            self.h.tick(1.0)
        self.assertEqual(sum("закрывают" in m.get("text", "") for _, m in self.sim.bus.drain()), 1)
        hour(22.0)
        self.h.tick(1.0)
        msgs = [m for _, m in self.sim.bus.drain()]
        self.assertIsNone(self.sim.physics.locate(p.x, p.y, p.z)[0])
        self.assertEqual([m["type"] for m in msgs], ["correct", "toast"])
        hour(12.0)
        p.x, p.y, p.z = b["x"], 0.2, b["z"]
        self.h.tick(1.0)
        self.h.homes["1"].update(building=free, bed=f"{free}/bed_main")                    # дом стал своим
        self.assertTrue(all(self.h.may_use("p:1", it["id"])[0] for it in b["interact"]))
        self.assertFalse(self.h.may_use("p:2", f"{free}/bed_main")[0])
        self.assertTrue(self.h.may_use("p:2", f"{free}/sofa_1")[0])
        self.sim.login(2)
        q = self.sim.players[2]
        q.x, q.y, q.z = b["x"], 0.2, b["z"]
        self.h.viewers["p:2"] = {"b": free, "warned": False}                               # осматривал, пока дом заселяли
        self.h.tick(1.0)
        self.assertIsNone(self.sim.physics.locate(q.x, q.y, q.z)[0])
        self.assertEqual(self.sim.physics.locate(p.x, p.y, p.z)[0], free)

    def test_offline_sleep(self) -> None:
        p = self.sim.login(1)
        p.x, p.z = -40.0, -100.0
        self.assertEqual(self.sim.logout(1), "bed")
        self.assertEqual((p.anim, self.sim.slots.of("p:1")), ("sleep", ("house_31/bed_main", 0)))
        self.sim.login(1)
        self.assertIsNone(self.sim.slots.of("p:1"))
        self.assertEqual(self.sim.physics.locate(p.x, p.y, p.z)[0], "house_31")

    def test_walks_home_when_watched(self) -> None:
        p, q = self.sim.login(1), self.sim.login(2)
        b = next(b for b in WORLD["buildings"] if b["id"] == "house_31")
        p.x, p.y, p.z = b["x"], 0.2, b["z"] + 12
        q.x, q.z = b["x"] + 3, b["z"] + 8
        self.assertEqual(self.sim.logout(1), "walk")
        for _ in range(20):
            self.h.tick(0.1)
        self.assertEqual(p.anim, "fastwalk")
        for _ in range(100):
            self.h.tick(0.1)
        self.assertEqual((p.anim, self.h.walkers), ("sleep", {}))
        self.sim.logout(2)

    def test_inactive_released_chest_kept(self) -> None:
        self.sim.login(1)
        self.h.chest(1, "put", money=50)
        self.sim.logout(1)
        self.h.homes["1"]["seen"] = time.time() - 31 * 86400
        self.assertEqual(self.h.release_inactive(), ["1"])
        self.assertEqual(self.h.labels()["house_31"], [])
        self.sim.login(2)
        self.assertEqual(self.h.home_of(2)["building"], "house_31")
        self.sim.login(1)
        self.assertEqual((self.h.home_of(1)["building"], self.h.home_of(1)["chest"]["money"]), ("house_32", 50))

    def test_comfort_and_card(self) -> None:
        self.sim.login(1)
        before = self.h.comfort("house_31")
        self.h.condition["house_31"] = 20.0
        self.assertLess(self.h.comfort("house_31"), before)
        for k in ("piano", "aquarium", "sofa_corner", "chandelier", "armchair", "bathtub"):
            self.h.add_furniture("house_31", k)
        self.h.repair("house_31", 80)
        self.assertGreater(self.h.comfort("house_31"), before)
        c = self.h.card("house_31", "p:1")
        self.assertEqual((c["plate"], c["own"], c["canEnter"]), ("Дом: Марина", True, True))
        self.assertEqual(self.h.payload(1)["buildingId"], "house_31")

    def test_save_load(self) -> None:
        self.sim.login(1)
        self.h.chest(1, "put", money=30)
        other = Homes(self.sim)
        other.load_state(json.loads(json.dumps(self.h.to_state())))
        self.assertEqual(other.home_of(1), self.h.home_of(1))


EVENT_VERBS = {"talk", "buy", "sell", "eat", "drink", "cook", "sleep_own", "earn", "work", "tram", "meal", "quest_done", "deliver", "repair", "water", "gather", "give",
               "donate", "knock", "use", "choose", "apply"}
STATE_VERBS = {"go", "visit_home", "meet_count", "relation", "friends", "have", "vitals", "saved", "money", "near_pet", "comfort", "home_condition", "attend_event", "pages", "outside"}
FILTERS = {"do", "n", "unique", "npc", "item", "cat", "shop", "building", "poi", "home", "hours", "key", "kind", "source", "event", "pet", "id", "key", "options"}


class Solver:
    """Играет задачу так, как её сыграл бы человек: событиями шины, разговорами и перемещением."""

    def __init__(self, sim: FakeSim, pid: int) -> None:
        self.sim, self.pid, self.p, self.who, self.pick_ = sim, pid, sim.players[pid], f"p:{pid}", {}

    def pick(self, v, i: int = 0):
        return v[i % len(v)] if isinstance(v, list) else v

    def item(self, c: dict) -> str:
        if "item" in c:
            return self.pick(c["item"])
        cats = c["cat"] if isinstance(c.get("cat"), list) else [c.get("cat", "food")]
        return {"veg": "carrot", "food": "bread", "gift": "postcard", "drink": "water", "ingredient": "egg"}[cats[0]]

    def put(self, place: str) -> None:
        q = self.sim.campaign._places[place]
        self.p.x, self.p.z = q[0], q[1]

    def run(self, task: dict) -> None:
        for i, c in enumerate(task["cond"].get("all") or [task["cond"]]):
            self.solve(task, i, c)
        self.sim.campaign.tick(1.0)

    def solve(self, task: dict, i: int, c: dict) -> None:
        sim, p, bus, n, do = self.sim, self.p, self.sim.bus, c.get("n", 1), c["do"]
        if "hours" in c:
            sim.clock.hour = c["hours"][0] + 1
        if do == "talk":
            for k in range(n):
                bus.emit("talked", who=self.who, npc=self.pick(c.get("npc", [r[0] for r in RES]), k))
        elif do == "give" and task["id"].startswith("wk_"):
            bus.emit("gave", who=self.who, npc="anna", item="bread", qty=n)
        elif do in ("give", "donate"):
            for k in range(n if do == "give" else 1):
                npc = self.pick(c.get("npc", [r[0] for r in RES]), k)
                item = self.item(c)
                if do == "give":
                    p.items[item] = p.items.get(item, 0) + 1
                else:
                    p.money += n
                opts = [o["id"] for o in (sim.campaign.dialog(self.pid, npc) or {"options": []})["options"] if o["id"].startswith(f"camp:{task['id']}:{i}:")]
                assert opts, (task["id"], npc, item)
                assert sim.campaign.choose(self.pid, npc, opts[0])["ok"]
        elif do == "choose":
            want = self.pick_.get(c["key"], c["options"][0]["id"])
            opts = [o["id"] for o in sim.campaign.dialog(self.pid, c["npc"])["options"]]
            assert opts[:len(c["options"])] == [f"camp:{task['id']}:{i}:{o['id']}" for o in c["options"]], opts
            assert sim.campaign.choose(self.pid, c["npc"], f"camp:{task['id']}:{i}:{want}")["ok"]
        elif do == "pages":
            for x in sim.campaign.data["pages"]:
                if "find" in x and c.get("id", x["id"]) == x["id"]:
                    bus.emit("interacted", who=self.who, id="w/x_1", kind=x["find"]["kind"], action="look")
        elif do == "go":
            for x in c["poi"] if isinstance(c["poi"], list) else [c["poi"]]:
                self.put(x)
                sim.campaign.tick(1.0)
        elif do == "visit_home":
            self.put(sim.homes.npc_home[c.get("npc", "maria")])
        elif do == "meet_count":
            for r in RES[:n]:
                sim.relations.change(self.who, "n:" + r[0], 1)
        elif do in ("relation", "friends"):
            for r in RES[:n if do == "friends" else 1]:
                sim.relations.change(self.who, "n:" + r[0], 60)
        elif do == "have":
            p.items[self.pick(c["item"])] = n
        elif do == "saved":
            sim.homes.home_of(self.pid)["chest"]["money"] = n
        elif do == "vitals":
            sim.vitals.ensure(self.pid)[c["key"]] = 100.0
        elif do == "attend_event":
            q = sim.campaign._places["poi_plaza"]
            sim.events_stub.active = {"e1": {"id": "e1", "kind": c["event"], "place": "poi_plaza", "x": q[0], "z": q[1], "r": 6}}
            self.put("poi_plaza")
        elif do == "sleep_own":
            self.sleep()
        else:
            data = {"sell": ("item_sold", {"item": self.item(c), "qty": n, "shop": "pub_shop", "price": 3}), "apply": ("application", {"kind": "repaint", "building": "house_31", "status": "pending"}),
                    "buy": ("item_bought", {"item": self.item(c), "qty": n, "shop": "pub_shop"}), "eat": ("ate", {"item": "bread"}), "drink": ("drank", {"item": self.pick(c.get("item", "water")), "source": "item"}),
                    "cook": ("cooked", {"item": self.item({"item": c.get("item", "stew")}), "qty": 2}), "earn": ("worked", {"building": "pub_shop", "minutes": 1, "pay": n}),
                    "work": ("worked", {"building": self.pick(c.get("building", "pub_shop")), "minutes": n, "pay": 5}), "quest_done": ("quest_done", {"kind": "daily", "giver": "n:anna"}),
                    "repair": ("repaired", {"kind": "lamp", "id": "x"}), "water": ("watered", {"id": "x"}), "gather": ("gathered", {"item": c.get("item", "berries"), "qty": n}),
                    "use": ("interacted", {"id": c.get("id", c.get("building", "w") + "/x_1"), "kind": c.get("kind"), "action": "pet"})}[do]
            for k in range(n if do in ("cook", "quest_done", "water") else 1):
                bus.emit(data[0], who=self.who, **({**data[1], "id": f"bed_{k}"} if do == "water" else data[1]))

    def sleep(self, wait: bool = True) -> None:
        if wait:
            self.sim.clock.abs_hours += 16                  # остаток дня прошёл в обычной жизни
        self.p.anim = "sleep"
        self.sim.advance(1.0)
        self.p.anim = "idle"
        self.sim.advance(0.05)


class CampaignTest(unittest.TestCase):
    def setUp(self) -> None:
        self.sim = FakeSim()
        self.sim.events = self.sim.events_stub = NS(active={}, last={}, start=lambda kind, **kw: None)
        self.p = self.sim.login(1)
        self.c = self.sim.campaign
        self.c.join(1)
        self.solver = Solver(self.sim, 1)
        self.sim.advance(0.05)

    @staticmethod
    def versions(d: dict) -> list:
        """День сам по себе и каждый его вариант."""
        return [d] + [{**d, **{k: v for k, v in w.items() if k != "if"}} for w in d.get("when", [])]

    def test_data_is_valid(self) -> None:
        data, ids = self.c.data, set()
        self.npcs, self.places = {r[0] for r in RES}, {p["id"] for p in WORLD["pois"]} | {b["id"] for b in WORLD["buildings"]}
        from sim.economy import JOBS
        from sim.events import KINDS
        self.known = {"skill_" + j.split("_")[1] for j in JOBS} | {r.get("unlock") for r in json.loads((ROOT / "shared/items.json").read_text("utf8"))["recipes"]}
        self.assertEqual([d["day"] for d in data["days"]], list(range(1, 61)))
        self.assertEqual([c["days"] for c in data["chapters"]], [[1, 7], [8, 15], [16, 23], [24, 30], [31, 37], [38, 45], [46, 52], [53, 60]])
        self.assertEqual((data["total"], self.c.total), (60, 60))
        choices: dict = {}
        for d in data["days"]:
            chapter = next(c for c in data["chapters"] if c["days"][0] <= d["day"] <= c["days"][1])
            self.assertEqual(d["chapter"], chapter["id"])
            for w in d.get("when", []):
                for k, v in w["if"].items():
                    self.assertIn(v, choices[k], d["day"])          # вариант зависит только от уже сделанного выбора
            for v in self.versions(d):
                self.assertIn(len(v["side"]), (2, 3), d["day"])
                self.assertTrue(2 <= sum(v["story"].count(x) for x in ".!?") <= 9, d["day"])
                self.assertTrue(set(v.get("lines", {})) <= self.npcs and set(v.get("thanks", {})) <= self.npcs | {"*"}, d["day"])
                for e in v.get("start", []):
                    self.assertTrue("event" not in e or e["event"] in KINDS)
                for i in [*v["reward"].get("items", {}), *v.get("gift", {})]:
                    self.assertIn(i, self.c.items)
                for u in v.get("unlocks", []):
                    self.assertIn(u["id"], self.known)
                for t in [v["main"], *v["side"]]:
                    self.check_task(t, ids)
                self.assertNotIn("apply", [c["do"] for c in self.c._parts(v["main"])], "решения живого мэра не держат сюжет")
            for c in self.c._parts(d["main"]):
                if c["do"] == "choose":
                    choices[c["key"]] = [o["id"] for o in c["options"]]
                    for o in c["options"]:
                        self.assertTrue(o["label"] and o["text"])
                        self.assertIn(o.get("unlock", {"id": "skill_cafe"})["id"], self.known)
        self.assertEqual({k: len(v) for k, v in choices.items()}, {"craft": 3, "path": 3, "truth": 3, "fund": 3})
        self.assertEqual({k: set(v) for k, v in data["epilogue"].items()}, {k: set(choices[k]) for k in ("path", "truth", "fund")})
        for t in data["holiday"]["tasks"]:
            self.assertTrue(t["id"].startswith("ny_"))
            self.check_task(t, ids)
        self.assertTrue(3 <= len(data["holiday"]["tasks"]) <= 5)
        for g in data["weekly"]["goals"]:
            self.check_task(g, ids)
            self.assertIn(g["cond"]["do"], EVENT_VERBS)
        talkers: dict = {}
        for d in data["days"][30:]:
            for n in {n for v in self.versions(d) for n in v.get("lines", {})}:
                talkers[n] = talkers.get(n, 0) + 1
        self.assertGreaterEqual(sum(v >= 3 for v in talkers.values()), 12)       # у стольких жителей своя линия во втором акте

    def check_task(self, t: dict, ids: set) -> None:
        from sim.economy import JOBS
        from sim.events import KINDS
        from sim.quests import PETS
        if t["id"] in ids:
            return
        ids.add(t["id"])
        self.assertTrue(t["hint"] and t["text"], t["id"])
        self.assertNotRegex(self.c._hint(t["hint"]), r"[{}]|на карте$")
        self.assertTrue(t.get("at", "poi_plaza") in self.places)
        for e in t.get("then", []):
            self.assertTrue(set(e) & {"reconcile", "befriend", "like", "heal", "page"}, t["id"])
            self.assertIn(e.get("page", "p01"), self.c.pages)
        for c in self.c._parts(t):
            self.assertIn(c["do"], EVENT_VERBS | STATE_VERBS)
            self.assertTrue(set(c) <= FILTERS, (t["id"], c))
            for key, pool in (("npc", self.npcs | {"*"}), ("item", set(self.c.items)), ("poi", self.places), ("building", self.places), ("shop", self.places), ("event", set(KINDS))):
                for v in c.get(key, []) if isinstance(c.get(key), list) else [c[key]] if key in c else []:
                    self.assertIn(v, pool, t["id"])
            if c["do"] == "work" and "building" in c:
                self.assertIn(c["building"], JOBS)
            if c.get("kind") == "pet":
                self.assertIn(c["id"][2:], PETS)
            if c.get("unique") and isinstance(c.get("npc"), list):
                self.assertGreaterEqual(len(c["npc"]), c["n"])

    def play(self, last: int = 60, sides: bool = True, **choices: str) -> dict:
        """Сыграть подряд до дня last включительно, проверяя каждое дело."""
        self.solver.pick_ = choices
        st = self.c.state["1"]
        while True:
            day = st["day"]
            d = self.c.day_data(st)
            msg = self.c.payload(1)
            self.assertEqual((msg["day"], msg["title"], len([x for x in msg["tasks"] if "tail" not in x]), msg["total"]), (day, d["title"], 1 + len(d["side"]), 60))
            self.assertNotRegex(msg["story"], r"[{}]")
            for t in d["side"] if sides else []:
                self.solver.run(t)
                if t["id"] != "d59_page":                          # последнюю страницу даёт главное дело
                    self.assertIn(t["id"], st["done"], t["id"])
            if day == 5:
                self.solver.sleep()
                self.assertEqual(self.c.day_of(1), 5)              # без главного дела сон день не меняет
            for k in V.KEYS:
                self.sim.vitals.ensure(1)[k] = 90.0
            self.solver.run(d["main"])
            self.assertTrue(st["main"] or day == 1, d["main"]["id"])        # в первый день сон входит в главное дело
            if sides and day > 1:
                self.assertTrue({t["id"] for t in d["side"]} <= set(st["done"]), day)
            if day == last:
                return st
            if day > 1:
                self.assertTrue(self.c.payload(1)["canSleep"], d["main"]["id"])
                self.assertEqual(self.c.day_of(1), day)            # и без сна день не меняется
            self.solver.sleep()
            self.assertEqual(st["day"], day + 1, d["main"]["id"])

    def jump(self, day: int, friends: int = 0, **st: object) -> None:
        self.c.state["1"].update(day=day, **st)
        self.c._start_day("1")
        for r in RES[:friends]:
            self.sim.relations.change("p:1", "n:" + r[0], 60)

    def test_play_all_sixty_days(self) -> None:
        self.p.money = 60
        st = self.play(30)
        self.assertFalse(st["finished"])
        self.assertEqual(st["festival"], "heart")
        self.assertIn("recipe_cake", st["unlocks"])
        self.solver.sleep()
        self.assertIn("Барсик", self.c.payload(1)["story"])
        st = self.play(60, craft="cook", path="own", truth="confess", fund="boat")
        self.assertEqual([e["day"] for e in self.sim.kinds("campaign_day")], list(range(1, 61)))
        self.assertTrue(st["finished"])
        self.assertEqual(len(st["pages"]), 12)
        f = self.c.payload(1)["finale"]
        self.assertEqual(f["id"], "keeper")
        self.assertIn("лодка", f["text"])
        self.assertEqual(st["choices"], {"craft": "cook", "path": "own", "truth": "confess", "fund": "boat"})
        self.assertIn("skill_cafe", st["unlocks"])
        self.assertGreater(self.p.money, 9000)

    def test_every_branch_and_ending(self) -> None:
        crafts, funds, seen, variants = ("cook", "trade", "master"), ("clinic", "school", "boat"), {}, set()
        for i, path in enumerate(("forest", "resort", "own")):
            for k, truth in enumerate(("confess", "public", "silent")):
                with self.subTest(path=path, truth=truth):
                    self.setUp()
                    self.jump(31, friends=8, side_total=80)
                    st = self.play(60, sides=k == 0, craft=crafts[(i + k) % 3], path=path, truth=truth, fund=funds[(i + 2 * k) % 3])
                    self.assertTrue(st["finished"])
                    seen[(path, truth)] = st["finale"]["id"]
                    self.assertNotRegex(st["finale"]["text"], r"[{}]")
                    variants |= set(st["choices"].items())
        self.assertEqual(seen, {("forest", "confess"): "keeper", ("own", "confess"): "keeper", ("resort", "confess"): "big_lights", ("resort", "public"): "big_lights",
                                ("resort", "silent"): "crack", ("forest", "public"): "quiet_forest", ("forest", "silent"): "quiet_forest", ("own", "public"): "own_shore",
                                ("own", "silent"): "own_shore"})
        self.assertEqual(len(variants), 12)
        self.setUp()
        self.jump(31)
        self.sim.relations.v.clear()
        st = self.play(60, sides=False, craft="cook", path="forest", truth="confess", fund="school")
        self.assertEqual(st["finale"]["id"], "window")
        self.assertEqual({f["id"] for f in self.c.data["finales"]}, set(seen.values()) | {"window"})

    def test_rewards_are_classes_of_the_table(self) -> None:
        """Ни одной суммы в файле кампании; вещи не дороже половины денег класса (docs/ECONOMY.md)."""
        raw = json.loads((ROOT / "shared/campaign.json").read_text("utf8"))
        price = lambda i: TABLE["prices"]["items"].get(i, self.c.items[i]["price"])
        found = []

        def walk(v: object, where: str) -> None:
            for k, x in v.items() if isinstance(v, dict) else enumerate(v) if isinstance(v, list) else ():
                if k == "reward":
                    self.assertTrue(set(x) <= {"class", "items"}, where)
                    coins = quest_reward(x["class"])["money"]
                    self.assertLessEqual(sum(price(i) * n for i, n in x.get("items", {}).items()), coins / 2, where)
                    found.append((where, x["class"]))
                walk(x, f"{where}/{v.get('id', k) if isinstance(v, dict) else k}")
        walk(raw, "")
        ends = {c["days"][1] for c in raw["chapters"]}
        for d in raw["days"]:
            self.assertEqual(d["reward"]["class"], "chapter" if d["day"] in ends else "story", d["day"])
            self.assertFalse(any("reward" in t for t in d["side"]))
        self.assertEqual({f["reward"]["class"] for f in raw["finales"]}, {"finale"})
        self.assertEqual(self.c.payload(1)["reward"]["money"], quest_reward("story")["money"])
        self.assertEqual(self.c.payload(1)["tasks"][1]["reward"], quest_reward("tiny"))

    def test_reward_is_paid_once(self) -> None:
        """Повтор после отката сохранения: Economy видит тот же op."""
        ops: list = []
        self.sim.economy = NS(reward=lambda who, op, **k: ops.append(op), balance=lambda w: 0, condition={})
        self.jump(3)
        saved = json.loads(json.dumps(self.c.to_state()))
        for _ in range(2):
            self.sim.bus.emit("worked", who="p:1", building="pub_cafe", minutes=5, pay=500)
            self.c.load_state(saved)
        self.assertEqual([o for o in ops if "d03_main" in o], ["quest:camp:d03_main:p:1"] * 2)

    def test_arrival(self) -> None:
        """§17: персонаж создан — дом, кровать, короткая сцена, день 1; повтор без сцены."""
        self.sim.clock.abs_hours = 500.0
        self.sim.players[7] = NS(pid=7, name="Оля", x=0.0, y=0.0, z=-100.0, rot=0.0, anim="idle", emo="neutral", carry=None, location=None, slot=None,
                                 money=0, xp=0, level=1, rep=0, items={}, online=True, outfit=None)
        self.assertNotIn("7", self.sim.vitals.state)                     # пока персонаж создаётся, нужды не тратятся
        a = self.c.arrive("p:7", "Оля")
        self.assertEqual((a["type"], a["first"], a["day"], a["home"]["buildingId"]), ("arrival", True, 1, "house_32"))
        self.assertEqual([s["place"] for s in a["scene"]], ["poi_busstop_1", "poi_plaza", "home"])
        self.assertLessEqual(sum(s["sec"] for s in a["scene"]), 15)
        self.assertIn("Оля", a["scene"][0]["text"])
        self.assertIn("Харьков", a["scene"][0]["text"])
        self.assertIn(a["home"]["address"], a["scene"][-1]["text"])
        p = self.sim.players[7]
        self.assertEqual(self.sim.physics.locate(p.x, p.y, p.z)[0], "house_32")
        self.assertEqual((self.c.state["7"]["started"], p.items, self.sim.vitals.ensure(7)["online"]), (500.0, {"bread": 1, "water": 2}, True))
        again = self.c.arrive(7)
        self.assertEqual((again["first"], again["scene"], again["home"], p.items), (False, [], a["home"], {"bread": 1, "water": 2}))
        self.assertFalse(self.c.arrive(1)["day"] != 1)

    def test_newcomer_gets_the_starter_flat(self) -> None:
        """§22: квартира выдаётся сразу, без ожидания в гостинице; в адресе её номер."""
        flat = {"unit": "block_01/7", "building": "house_05", "bed": "block_01/7/bed_main", "address": "Салтовка, 1, кв. 7"}
        asked: list = []
        self.sim.estate = NS(starter_unit=lambda w: asked.append(w) or flat, starter_pool=lambda: [], owner=lambda b: None,
                             units={"block_01/7": {"kind": "flat", "address": flat["address"]}})
        h = self.sim.homes.assign(50, "Оля")
        self.assertEqual((h["building"], h["bed"], asked), ("house_05", flat["bed"], ["p:50"]))
        self.assertEqual(self.sim.homes.payload(50)["address"], flat["address"])
        self.assertIn(flat["address"], self.c.arrive(50)["scene"][-1]["text"])
        self.assertEqual(asked, ["p:50"])                                # второй раз не спрашивают
        self.sim.estate.starter_unit = lambda w: None                    # квартир ещё нет или кончились
        self.assertEqual(self.sim.homes.assign(51)["building"], "pub_inn")

    def test_big_city_places_replace_local_ones(self) -> None:
        """Дело в настоящем месте Харькова появляется вместе с картой, до того проходит в квартале."""
        raw = json.loads((ROOT / "shared/campaign.json").read_text("utf8"))
        pairs = {t["id"]: t for d in raw["days"] for t in d["side"] if "city" in t}
        self.assertEqual({t["city"]["cond"]["poi"] for t in pairs.values()}, {"poi_opera", "poi_derzhprom", "poi_shevchenko", "poi_mirror", "poi_spring", "poi_station"})
        here = {t["id"]: t for d in self.c.data["days"] for t in d["side"]}
        self.assertTrue(all(here[i]["text"] == t["text"] and "city" not in here[i] for i, t in pairs.items()))
        extra = [{"id": x, "kind": "landmark", "name": x, "x": 900.0 + 50 * i, "z": 0.0, "r": 6} for i, x in enumerate(("poi_station", "poi_opera"))]
        self.sim.world = {**WORLD, "pois": WORLD["pois"] + extra}
        big = Campaign(self.sim)
        there = {t["id"]: t for d in big.data["days"] for t in d["side"]}
        self.assertEqual((there["d04_walk"]["cond"]["poi"], there["d24_poster"]["cond"]["poi"], there["d08_view"]["cond"]["poi"]), ("poi_opera", "poi_station", "poi_square"))
        self.assertIn("оперы", there["d04_walk"]["text"])
        self.sim.players[60] = NS(pid=60, name="Оля", x=0.0, y=0.0, z=-100.0, rot=0.0, anim="idle", emo="neutral", carry=None, location=None, slot=None,
                                  money=0, xp=0, level=1, rep=0, items={}, online=True, outfit=None)
        s = big.arrive(60, "Оля")["scene"][0]
        self.assertEqual((s["place"], s["x"]), ("poi_station", 900.0))
        big.state["60"]["day"] = 4
        task = next(t for t in big.payload(60)["tasks"] if t["id"] == "d04_walk")
        self.assertEqual(task["target"]["x"], 950.0)

    def test_texts_are_short_and_about_kharkiv(self) -> None:
        data, words = self.c.data, lambda s: len(re.findall(r"[\w-]+", s))
        for d in data["days"]:
            for v in self.versions(d):
                recap = max((f["recap"] for f in data["festival"]), key=words) if "{festival}" in v["story"] else ""
                self.assertLessEqual(words(v["story"].replace("{festival}", recap)), 46, d["day"])
        long = [x["text"] for x in [*data["pages"], *data["festival"]]] + [data["weekly"]["story"], data["holiday"]["story"], *(s["text"] for s in data["arrival"])]
        self.assertLessEqual(max(map(words, long)), 46)
        for f in data["finales"]:
            tails = [max(data["epilogue"][k].values(), key=words) for k in data["epilogue"] if "{%s}" % k in f["text"]]
            self.assertLessEqual(max(words(re.sub(r"{\w+}", "", f["text"])), words(" ".join(tails))), 46, f["id"])
        text = (ROOT / "shared/campaign.json").read_text("utf8") + (ROOT / "docs/GAME_PLAN.md").read_text("utf8")
        self.assertNotRegex(text.lower(), r"\bостров|парящ|больш\w+ земл|городо?к[а-я]*\b|кра[йю] земли|3d-|войн|воюют|обстрел|бомб|взрыв|фейерверк")
        for w in ("Харьков", "Лопан", "Старый квартал", "квартир", "ысяч"):
            self.assertIn(w, data["days"][0]["story"] + data["arrival"][1]["text"])

    def test_story_day_is_not_rushed(self) -> None:
        self.jump(5)
        self.solver.run(self.c.days[5]["main"])
        self.solver.sleep(wait=False)
        msg = self.c.payload(1)
        self.assertEqual((msg["day"], msg["canSleep"], msg["nextDayIn"] > 14), (5, False, True))
        self.assertTrue(any("откроется через" in m.get("text", "") for _, m in self.sim.bus.drain()))
        self.sim.clock.abs_hours += 15
        self.c.tick(1.0)
        self.assertEqual(self.c.day_of(1), 6)                       # второй раз спать не нужно
        self.solver.run(self.c.days[6]["main"])
        self.sim.clock.abs_hours += 20
        self.c.tick(1.0)
        self.assertEqual(self.c.day_of(1), 6)                       # а без сна день не меняется

    def test_choice_is_final_and_changes_relations(self) -> None:
        self.jump(40)
        before = self.sim.relations.get("p:1", "n:khariton")["value"]
        self.assertEqual(self.c.choose(1, "igor", "camp:d40_main:0:forest")["ok"], False)
        self.assertTrue(self.c.choose(1, "tsvetana", "camp:d40_main:0:forest")["ok"])
        self.assertEqual(self.sim.relations.get("p:1", "n:khariton")["value"], before + 8)
        self.assertLess(self.sim.relations.get("p:1", "n:igor")["value"], 0)
        self.assertFalse(self.c.choose(1, "tsvetana", "camp:d40_main:0:resort")["ok"])
        self.assertEqual(self.c.state["1"]["choices"], {"path": "forest"})
        self.solver.sleep()
        self.assertEqual(self.c.payload(1)["title"], "Обход границы")

    def test_diary_pages(self) -> None:
        self.sim.bus.emit("interacted", who="p:1", id="w/statue_1", kind="statue")
        self.assertEqual(self.c.state["1"]["pages"], [])                    # до находки в день 31 тайники молчат
        self.jump(31)
        for _ in range(2):
            self.sim.bus.emit("interacted", who="p:1", id="w/statue_1", kind="statue")
        msg = self.c.payload(1)["pages"]
        self.assertEqual(([x["id"] for x in msg["found"]], msg["total"], len(msg["hints"])), (["p04"], 12, 5))
        self.assertIn({"id": "camp:pages:0:read", "label": "Перечитать дневник Арины", "icon": "book"}, self.c.dialog(1, "tsvetana")["options"])
        texts = [self.c.choose(1, "tsvetana", "camp:pages:0:read")["text"] for _ in range(3)]
        self.assertIn("памятник первому дождю", texts[0])
        self.assertIn("подсказка", texts[1])
        self.assertEqual(texts[0], texts[2])

    def test_weekly_goals_after_the_end(self) -> None:
        now = [1_800_000_000.0]
        self.c.wall = lambda: now[0]
        for pid in (1, 2):
            self.sim.login(pid)
            self.c.ensure(pid).update(day=60, finished=True, finale={"id": "window", "title": "", "text": "", "reward": {}})
        self.assertTrue(self.c.payload(1)["finished"])
        self.solver.sleep()
        msg = self.c.payload(1)
        self.assertEqual((msg["finished"], msg["endgame"], len(msg["tasks"]), msg["canSleep"]), (False, True, 3, False))
        seen = set()
        for _ in range(len(self.c.data["weekly"]["goals"])):
            for d, g, need in self.c._goals():
                seen.add(d["id"])
                self.assertEqual((g["done"], sum(g["by"].values())), (False, 0))
                money = self.p.money
                for _ in range(60):
                    if not g["done"]:
                        self.solver.solve(d, 0, {**d["cond"], "n": need, **({"item": "wood"} if d["cond"]["do"] == "buy" else {})})
                self.assertTrue(g["done"], d["id"])
                self.assertGreaterEqual(self.p.money, money + quest_reward("story")["money"])
            now[0] += 7 * 86400
        self.assertEqual(len(seen), len(self.c.data["weekly"]["goals"]))
        # вклад двоих складывается, награда ждёт того, кто вышел из игры
        d, g, need = self.c._goals()[0]
        self.c._feed_week("1", self.c.state["1"], d["cond"]["do"], 1, {"item": d["cond"].get("item")})
        self.c._feed_week("2", self.c.state["2"], d["cond"]["do"], 1, {"item": d["cond"].get("item")})
        self.assertEqual(self.c._goals()[0][2], need * 2)
        body = self.sim.players.pop(2)
        self.c._feed_week("1", self.c.state["1"], d["cond"]["do"], need * 2, {"item": d["cond"].get("item")})
        self.assertEqual(len(self.c.state["2"]["owed"]), 1)
        self.sim.players[2], money = body, body.money
        self.c.join(2)
        self.assertEqual(body.money, money + quest_reward("story")["money"])

    def test_new_year_story_only_on_holiday(self) -> None:
        self.assertNotIn("holiday", self.c.payload(1))
        self.jump(2)
        self.sim.holiday = NS(active=True)
        self.c.wall = lambda: 1_798_700_000.0                           # 31 декабря 2026
        msg = self.c.payload(1)
        extra = [t for t in msg["tasks"] if t.get("holiday")]
        self.assertEqual((len(extra), msg["holiday"]["title"]), (5, "Письмо Алисы"))
        self.assertIn("письмо", self.c.dialog(1, "alisa")["text"])
        self.solver.run(self.c.data["holiday"]["tasks"][0])
        self.solver.run(self.c.days[2]["main"])
        self.solver.sleep()
        self.assertEqual(self.c.day_of(1), 3)
        self.assertIn("ny_letter", self.c.state["1"]["done"])             # смена дня праздничные дела не сбрасывает
        for t in self.c.data["holiday"]["tasks"][1:]:
            self.solver.run(t)
            self.assertIn(t["id"], self.c.state["1"]["done"])
        self.c.wall = lambda: 1_799_500_000.0                           # январь: праздник тот же
        self.assertEqual(sum(t["done"] for t in self.c.payload(1)["tasks"] if t.get("holiday")), 5)
        self.c.wall = lambda: 1_830_000_000.0                           # следующий декабрь
        self.assertEqual(sum(t["done"] for t in self.c.payload(1)["tasks"] if t.get("holiday")), 0)
        self.sim.holiday.active = False
        self.assertNotIn("holiday", self.c.payload(1))

    def test_old_save_continues_after_festival(self) -> None:
        old = {"1": {"day": 30, "done": ["d30_main"], "prog": {}, "main": True, "unlocks": [], "side_total": 40, "finished": True, "finale": {"id": "neighbour"}, "started": 0.0, "later": []}}
        self.c.load_state(old)
        self.solver.sleep()
        self.assertEqual(self.c.day_of(1), 31)
        self.assertIn("припевов", self.c.payload(1)["story"])

    def test_festival_depends_on_friends(self) -> None:
        for n, want in ((0, "quiet"), (4, "neighbour"), (9, "heart")):
            for r in RES[:n]:
                self.sim.relations.v[frozenset(("p:1", r[0]))] = 60
            self.assertEqual(self.c.festival_for(1)["id"], want)

    def test_progress_targets_and_wrong_events(self) -> None:
        self.c.state["1"]["day"] = 7
        self.c._start_day("1")
        self.p.items["cookies"] = 5
        for _ in range(2):
            opts = self.c.dialog(1, "maria")
            if opts:
                self.c.choose(1, "maria", opts["options"][0]["id"])
        main = self.c.payload(1)["tasks"][0]
        self.assertEqual(main["progress"], [1, 3])                 # одному жителю засчитывается один раз
        self.assertIsNone(self.c.choose(1, "maria", "q:offer:1"))
        self.sim.bus.emit("gave", who="p:1", npc="egor", item="hammer", qty=1)
        self.assertEqual(self.c.payload(1)["tasks"][0]["progress"], [1, 3])
        self.c.state["1"]["day"] = 6
        self.c._start_day("1")
        self.assertIn("target", self.c.payload(1)["tasks"][0])

    def test_quarrel_and_reconcile(self) -> None:
        for day in (12, 13):
            self.c.state["1"]["day"] = day
            self.c._start_day("1")
            if day == 12:
                self.assertLessEqual(self.sim.relations.get("n:leonid", "n:egor")["value"], -20)
        self.solver.run(self.c.days[13]["main"])
        self.assertGreaterEqual(self.sim.relations.get("n:leonid", "n:egor")["value"], 30)

    def test_scheduled_world_events(self) -> None:
        started: list = []
        self.sim.events_stub.start = lambda kind, **kw: started.append((kind, kw))
        self.sim.events_stub.last = {}
        self.c.state["1"]["day"] = 9
        self.c._start_day("1")
        self.assertEqual(started, [("lost_pet", {"pet": "barsik"})])
        self.c.state["1"]["day"] = 28
        self.c._start_day("1")
        self.assertEqual(len(started), 1)
        self.sim.clock.abs_hours += 24
        self.c.tick(1.0)
        self.assertEqual(started[-1][0], "concert")

    def test_offline_sleep_opens_next_day(self) -> None:
        self.c.state["1"]["day"] = 3
        self.c._start_day("1")
        self.sim.bus.emit("worked", who="p:1", building="pub_cafe", minutes=200, pay=120)
        self.sim.logout(1)
        self.sim.clock.abs_hours += 17
        self.sim.login(1)
        self.assertEqual(self.c.day_of(1), 4)

    def test_death_keeps_campaign(self) -> None:
        self.c.state["1"]["day"] = 11
        self.c._start_day("1")
        self.assertEqual(self.sim.vitals.die(1, "hunger")["storyDay"], 11)
        self.sim.vitals.respawn(1)
        self.assertEqual(self.c.day_of(1), 11)

    def test_save_load(self) -> None:
        self.c.state["1"]["day"] = 2
        self.c._start_day("1")
        for n in ("anna", "maria", "egor"):
            self.sim.bus.emit("talked", who="p:1", npc=n)
        other = Campaign(self.sim)
        other.load_state(json.loads(json.dumps(self.c.to_state())))
        self.assertEqual(other.payload(1)["tasks"][0]["progress"], [3, 5])
        self.jump(42, choices={"path": "own"}, pages=["p01"])
        self.c._this_week()
        other.load_state(json.loads(json.dumps(self.c.to_state())))
        self.assertEqual((other.payload(1)["title"], other.week["n"], len(other.payload(1)["pages"]["found"])), ("Комнаты с видом", self.c.week["n"], 1))


try:
    from sim.sim import PlayerBody, Sim           # noqa: E402
    from world.nav import Nav                     # noqa: E402
    from world.physics import Physics             # noqa: E402
    REAL = json.loads((ROOT / "shared/world.json").read_text("utf8")) if (ROOT / "shared/world.json").exists() else None
except ImportError:
    REAL = None


def real_sim(state=None) -> "Sim":
    world = json.loads(json.dumps(REAL))                  # мэрия меняет владельцев прямо в данных мира
    ph = Physics(world)
    return Sim(world, ph, Nav(world, ph), json.loads((ROOT / "shared/residents.json").read_text("utf8")), state)


def real_login(sim: "Sim", pid: int, name: str):
    if pid not in sim.players:
        sp = sim.world["spawn"]
        sim.players[pid] = PlayerBody(pid, sp["x"], sp["y"], sp["z"], name=name, money=60)
    sim.players[pid].online = True
    sim.homes.assign(pid, name)
    sim.vitals.join(pid)
    sim.homes.wake_at_home(pid)
    sim.campaign.join(pid)
    return sim.players[pid]


@unittest.skipUnless(REAL, "настоящий Sim ещё не готов")
class RealSimTest(unittest.TestCase):
    """Те же модули внутри настоящего мира."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.sim = real_sim()

    def test_every_bed_is_reachable_home(self) -> None:
        sim, h = self.sim, self.sim.homes
        for b in h.player_houses:
            for bed in h.beds(b):
                p = h.bed_place(bed)
                self.assertIsNotNone(p, bed)
                self.assertEqual(sim.physics.locate(*p["stand"])[0], b, bed)
                self.assertTrue(sim.physics.can_stand(p["stand"][0], p["stand"][2], p["stand"][1]), bed)
        for bed, who in h.npc_beds.items():
            it = sim.slots.interact(bed)
            self.assertIsNotNone(it, bed)
            for r in who:
                self.assertTrue(h.may_use("n:" + r, it)[0], bed)
        inn = [b for b in h.beds("pub_inn") if h.bed_place(b) is None]
        if inn and any(b["id"] == "pub_inn" and b["interact"] for b in REAL["buildings"]):
            self.fail(f"в гостинице нет кроватей {inn}")

    def test_free_house_in_the_real_town(self) -> None:
        """§20.1: каждая вещь каждого свободного дома под запретом, двери и лестницы работают, после заселения всё доступно."""
        sim = real_sim()
        h, nav, ph = sim.homes, sim.nav, sim.physics
        p = real_login(sim, 951, "Марина")
        sim.clock.abs_hours += (12 - sim.clock.hour) % 24
        free = [b for b in sim.buildings if h.is_free(b)]
        self.assertGreaterEqual(len(free), 5)
        for b in free:
            for it in sim.slots.items.values():
                if it["b"] == b and it["kind"] not in ("site", "board", "sale"):
                    self.assertEqual(h.may_use("p:951", it), (False, FREE_HOUSE_USE), it["id"])
            for d in sim.doors.doors.values():
                if d["building"] == b:
                    self.assertTrue(sim.doors.may_open(d["id"], "p:951"), d["id"])
            if getattr(sim, "estate", None):
                self.assertTrue(sim.estate.is_free(b), b)
        b = free[0]
        e = next(d for d in sim.doors.doors.values() if d["building"] == b and d["kind"] == "entry")
        street = nav.nearest_free(e["x"] + math.sin(e["rotY"]) * 3, 0.0, e["z"] + math.cos(e["rotY"]) * 3)
        up = h.bed_place(f"{b}/bed_main")["stand"]
        self.assertIsNotNone(nav.find(street, up, {b}), "второй этаж свободного дома недоступен")
        p.x, p.y, p.z = up
        sim.clock.abs_hours += 10
        for _ in range(15):
            sim.tick(0.1)
        self.assertIsNone(ph.locate(p.x, p.y, p.z)[0])
        self.assertLess(math.hypot(p.x - e["x"], p.z - e["z"]), 6)
        self.assertFalse(sim.doors.can_enter("p:951", b))
        sim.clock.abs_hours += 14                                      # снова день; выход из игры внутри — сон у себя дома
        p.x, p.y, p.z = up
        p.online = False
        sim.vitals.leave(951)
        self.assertEqual(h.go_home_offline(951), "bed")
        self.assertEqual(ph.locate(p.x, p.y, p.z)[0], h.home_of(951)["building"])
        p.online = True
        h.homes["951"].update(building=b, bed=f"{b}/bed_main")
        self.assertTrue(all(h.may_use("p:951", it)[0] for it in sim.slots.items.values() if it["b"] == b))

    def test_chest_moves_with_the_ledger(self) -> None:
        """Сундук: монеты и вещи меняются одной операцией, переживают сбой между сохранениями, ничего не двоится."""
        sim = real_sim()
        p, h, eco = real_login(sim, 961, "Марина"), sim.homes, sim.economy
        eco.give("p:961", "bread", 3)
        batches: list = []
        world = json.loads(json.dumps(sim.to_state()))                 # последнее общее сохранение
        eco.persist = lambda b: batches.append(json.loads(json.dumps(b)))
        money = eco.balance("p:961")
        self.assertTrue(h.chest(961, "put", money=25)["ok"])
        self.assertTrue(h.chest(961, "put", item="bread", qty=2)["ok"])
        self.assertFalse(h.chest(961, "put", money=10 ** 6)["ok"])
        self.assertFalse(h.chest(961, "take", item="bread", qty=5)["ok"])
        self.assertEqual((eco.balance("p:961"), h.home_of(961)["chest"]), (money - 25, {"money": 25, "items": {"bread": 2}}))
        eco.persist = lambda b: (_ for _ in ()).throw(OSError("диск"))
        self.assertFalse(h.chest(961, "take", money=25)["ok"])          # база не записала — ничего не изменилось
        self.assertFalse(h.chest(961, "take", item="bread")["ok"])
        eco.persist = None
        self.assertEqual((eco.balance("p:961"), h.assign(961)["chest"], p.items["bread"]), (money - 25, {"money": 25, "items": {"bread": 2}}, 2))
        self.assertEqual(eco.audit(), 0)
        again = real_sim(world)                                         # сервер упал: старое сохранение и записанные операции
        again.economy.replay(batches)
        self.assertEqual(again.homes.assign(961)["chest"], {"money": 25, "items": {"bread": 2}})

    def test_campaign_places_exist(self) -> None:
        sim = self.sim
        for d in sim.campaign.days.values():
            for t in [d["main"], *d["side"]]:
                for c in t["cond"].get("all") or [t["cond"]]:
                    for x in [v for k in ("poi", "building") for v in (c.get(k, []) if isinstance(c.get(k), list) else [c[k]] if k in c else [])]:
                        self.assertIn(x, sim.campaign._places, t["id"])
                    if c["do"] == "work" and "building" in c:
                        has = any((sim.economy.station(i) or {}).get("building") == c["building"] for i in sim.slots.items)
                        self.assertTrue(has, f"{t['id']}: нет рабочих мест {c['building']}")
        self.assertGreaterEqual(sum(i["kind"] in ("garden", "flowers") for i in sim.slots.items.values()), 10)

    def test_life_cycle(self) -> None:
        sim = self.sim
        p = real_login(sim, 901, "Марина")
        home = sim.homes.home_of(901)["building"]
        self.assertEqual(sim.physics.locate(p.x, p.y, p.z)[0], home)
        self.assertTrue(sim.doors.can_enter("p:901", home))
        self.assertFalse(sim.doors.can_enter("p:902", home))
        self.assertFalse(sim.homes.may_use("p:901", "house_12/bed_main")[0])
        for _ in range(30):
            sim.tick(0.1)
        awake = next(n for n in sim.npcs.values() if not n.asleep)
        d = sim.player_talk(901, awake.id)
        self.assertTrue(d and d["text"])
        self.assertIn("d01_hello", sim.campaign.state["901"]["done"])
        p.online = False
        sim.vitals.leave(901)
        self.assertEqual(sim.homes.go_home_offline(901), "bed")
        self.assertEqual(p.anim, "sleep")
        state = json.loads(json.dumps(sim.to_state()))
        again = real_sim(state)
        self.assertEqual(again.homes.home_of(901)["building"], home)
        self.assertIn("d01_hello", again.campaign.state["901"]["done"])
        self.assertEqual(sim.economy.audit(), 0)

    def test_walk_home_through_the_door(self) -> None:
        """Другой игрок смотрит: персонаж сам доходит до кровати через дверь и лестницу."""
        sim = self.sim
        p, q = real_login(sim, 911, "Павел"), real_login(sim, 912, "Оля")
        home = sim.homes.home_of(911)["building"]
        x, z = sim._outside(home) if hasattr(sim, "_outside") else (None, None)
        if x is None:
            e = sim.places.entry[home]
            x, z = e["x"], e["z"]
        at = sim.nav.nearest_free(x, 0.05, z, 3.0) or (x, 0.05, z)
        p.x, p.y, p.z = at
        if sim.nav.find(at, sim.homes.bed_place(sim.homes.home_of(911)["bed"])["stand"], {home}) is None:
            self.skipTest("в мире нет пути от двери к кровати (лестницы)")
        p.online = False
        sim.vitals.leave(911)
        q.x, q.y, q.z = at
        self.assertEqual(sim.homes.go_home_offline(911), "walk")
        seen, t = set(), 0.0
        while sim.homes.walkers and t < 120:
            q.x, q.y, q.z = p.x, p.y, p.z                  # наблюдатель идёт следом
            sim.tick(0.1)
            seen.add(p.anim)
            t += 0.1
        self.assertIn("fastwalk", seen)
        self.assertEqual(p.anim, "sleep")
        self.assertEqual(sim.slots.of("p:911")[0], sim.homes.bed_place(sim.homes.home_of(911)["bed"], "p:911")["id"])

    def test_second_act_talks(self) -> None:
        """Выбор, страницы дневника и перечитывание — через настоящие разговоры и вещи мира."""
        sim, c = self.sim, self.sim.campaign
        real_login(sim, 931, "Нина")
        st = c.state["931"]
        for day, npc, pick in ((33, "igor", "trade"), (40, "tsvetana", "own"), (49, "fedor", "confess"), (54, "tsvetana", "boat")):
            st["day"] = day
            c._start_day("931")
            n = sim.npcs[npc]
            asleep = n.anim == "sleep"
            if asleep:
                sim.clock.abs_hours += (13 - sim.clock.hour) % 24
                sim.put(n)
            talk = sim.player_talk(931, npc)
            self.assertTrue(talk, npc)
            self.assertEqual(talk["text"], c.day_data(st)["lines"][npc])
            opts = [o["id"] for o in talk["options"]]
            want = f"camp:d{day}_main:0:{pick}"
            self.assertIn(want, opts)
            self.assertTrue(sim.player_talk(931, npc, want)["text"])
            self.assertTrue(st["main"], day)
        self.assertEqual(st["choices"], {"craft": "trade", "path": "own", "truth": "confess", "fund": "boat"})
        from sim.actions import classify, SIMPLE
        for x in c.data["pages"]:
            if "find" in x:
                its = [i for i in sim.slots.items.values() if i["kind"] == x["find"]["kind"]]
                self.assertTrue(its, x["id"])
                self.assertTrue(all(classify(i) in {*SIMPLE, "sit", "chess"} for i in its), x["id"])      # эти действия сообщают interacted
                sim.bus.emit("interacted", who="p:931", id=its[0]["id"], kind=its[0]["kind"], action="look")
                self.assertIn(x["id"], st["pages"])
        for b in ("pub_hall", "pub_police"):
            self.assertTrue(any(i["kind"] == "bookshelf" and classify(i) == "read" for i in sim.slots.items.values() if i.get("b") == b), b)
        self.assertEqual(sim.economy.audit(), 0)

    def test_mayor_builds_and_demolishes(self) -> None:
        sim = real_sim()
        h, m = sim.homes, sim.mayor
        if m is None:
            self.skipTest("нет mayor.py")
        self.assertNotIn("house_43", h.player_houses)
        self.assertEqual(h.plate("house_43"), "Участок под застройку")
        p = real_login(sim, 941, "Марина")
        old = h.home_of(941)["building"]
        h.chest(941, "put", money=20)
        m._start("build", "house_43", None, 941, None)
        m._finish("house_43")
        self.assertEqual((h.home_of(941)["building"], h.home_of(941)["bed"], h.home_of(941)["chest"]["money"]), ("house_43", "house_43/bed_main", 20))
        self.assertIsNotNone(h.bed_place("house_43/bed_main"))
        self.assertEqual(h.plate("house_43"), "Дом: Марина")
        self.assertTrue(sim.doors.can_enter("p:941", "house_43"))
        self.assertFalse(sim.doors.can_enter("p:941", old))
        self.assertEqual(h.wake_at_home(941)["buildingId"], "house_43")
        m._start("build", "house_44", None, None, None)                     # мэр построил для города: достанется новичку
        m._finish("house_44")
        self.assertIn("house_44", h.player_houses)
        h.add_furniture("house_43", "piano")
        m._start("demolish", "house_43", None, None, None)
        now = h.home_of(941)
        self.assertNotEqual(now["building"], "house_43")
        self.assertTrue(h.may_use("p:941", sim.slots.interact(now["bed"]))[0])
        m._finish("house_43")
        self.assertNotIn("house_43", h.extra)
        self.assertNotIn("house_43", h.player_houses)
        m._start("demolish", "house_12", None, None, None)                  # дом жительницы: у неё остаётся своя кровать
        bed = next(b for b, w in h.npc_beds.items() if "maria" in w)
        self.assertEqual(h.npc_home["maria"], bed.split("/")[0])
        self.assertTrue(h.may_use("n:maria", sim.slots.interact(bed))[0])
        self.assertNotIn(h.npc_home["maria"], h.player_houses)
        again = real_sim(json.loads(json.dumps(sim.to_state())))
        self.assertEqual((again.homes.home_of(941)["building"], again.homes.npc_home["maria"]), (now["building"], h.npc_home["maria"]))
        # гостиница: игрока не подселяют к жительнице, пока есть свободные номера
        h.npc_beds["pub_inn/bed_1"] = ["zoya"]
        h.player_houses, sim.estate = [], None
        self.assertEqual(h._pick_bed(), ("pub_inn", next(b for b in h.beds("pub_inn") if not h.npc_beds.get(b) and b not in h._taken())))

    def test_world_events_of_the_story(self) -> None:
        sim = self.sim
        real_login(sim, 921, "Илья")
        c = sim.campaign
        for day, kind in ((9, "lost_pet"), (17, "power_cut"), (19, "shop_shortage")):
            sim.events.last.pop(kind, None)
            c.state["921"]["day"] = day
            c._start_day("921")
            self.assertTrue(any(e["kind"] == kind for e in sim.events.active.values()), kind)
        c.state["921"]["day"] = 21
        c._start_day("921")
        self.assertTrue(sim.npcs["khariton"].ill)
        sim.players[921].items["syrup"] = 1
        sim.bus.emit("talked", who="p:921", npc="anna")
        opt = next(o for o in c.dialog(921, "khariton")["options"] if o["id"].endswith("syrup"))
        self.assertTrue(c.choose(921, "khariton", opt["id"])["ok"])
        self.assertFalse(sim.npcs["khariton"].ill)
        self.assertIn("d21_main", c.state["921"]["done"])


@unittest.skipUnless(REAL, "настоящий Sim ещё не готов")
class FlatTest(unittest.TestCase):
    """Права на квартиры: один сгенерированный дом в настоящем мире, соседи через площадку."""
    A, B = "b_001/1", "b_001/2"

    @classmethod
    def setUpClass(cls) -> None:
        sys.path.insert(0, str(ROOT / "tools/worldgen/city"))
        import sections
        world = json.loads(json.dumps(REAL))
        block = {"id": "b_001", "arch": "block", "kind": "flats", "access": "flats", "address": "Салтовка, 1", "x": 67.0, "z": -48.0, "rotY": 0.0, "y": 0.0, "w": 12, "d": 11,
                 "type": "C", "floors": 2, "floors_count": 2, "entrances": 1, "owners": [], "style": {}, "district": "estate"}
        world["buildings"].append(sections.expand(block, sections.templates()))
        cls.flats = sections.flats_of(block)
        cls.world, cls.ph = world, Physics(world)
        cls.nav = Nav(world, cls.ph, cache=False)

    def setUp(self) -> None:
        self.ph.__init__(self.world)
        self.sim = self.make()
        self.h, self.d = self.sim.homes, self.sim.doors
        self.sim.clock.abs_hours = 12.0
        self.a, self.b = real_login(self.sim, 1, "Оля"), real_login(self.sim, 2, "Иван")

    def make(self, state=None) -> "Sim":
        sim = Sim(self.world, self.ph, self.nav, json.loads((ROOT / "shared/residents.json").read_text("utf8")), state)
        sim.estate.register_block({"id": "b_001", "address": "Салтовка, 1", "district": "estate", "entrances": 1, "floors": 2, "perLanding": ["one", "one"], "starter": 0.5})
        return sim

    def said(self, r) -> str:
        self.assertFalse(r[0])
        return r[1]

    def test_unit_of(self) -> None:
        h, u = self.h, self.h.unit_of
        self.assertEqual(set(self.flats), set(h.flat_doors))
        self.assertEqual(set(self.flats), {k for k, v in self.sim.estate.units.items() if v["building"] == "b_001"})      # нумерация та же, что у реестра
        for x in (self.sim.slots.interact(self.A + "/fridge_1"), self.A + "/fridge_1", self.A + "/door_flat", self.d.doors[self.A + "/door_flat"], self.A + "/hall", self.A):
            self.assertEqual(u(x), self.A)
        self.assertEqual((u("house_12"), u("house_12/bed_main"), u(self.sim.slots.interact("house_12/bed_main"))), ("house_12",) * 3)
        for x in ("b_001", "pub_cafe", "poi_plaza", "b_001/stair~e1f0", "b_001/fridge_1~1", "b_001/door_entry~e1f0", None, "", (0.0, 0.0, 200.0), (67.0, 0.2, -44.0)):
            self.assertIsNone(u(x), x)
        self.assertEqual((u(self.a), u(self.b)), (self.A, self.B))
        self.assertEqual(u(h.bed_place("b_001/4/bed_main")["stand"]), "b_001/4")                                           # второй этаж
        self.assertEqual({u(i) for i in self.sim.slots.items.values() if i["b"] == "b_001"}, set(self.flats))

    def test_neighbours(self) -> None:
        h, d, near = self.h, self.d, lambda f, k: self.sim.slots.interact(f"{f}/{k}")
        self.assertEqual([h.home_of(p)["unit"] for p in (1, 2)], [self.A, self.B])
        self.assertEqual(h.payload(2)["address"], "Салтовка, 1, кв. 2")
        self.assertEqual({k: v for k, v in h.labels().items() if k.startswith("b_")}, {self.A: ["Оля"], self.B: ["Иван"]})
        self.assertTrue(all(h.can_enter(w, "b_001") and d.may_open("b_001/door_entry~e1f0", w) for w in ("p:1", "p:3", "n:maria")))       # подъезд общий
        for me, mine, other in (("p:1", self.A, self.B), ("p:2", self.B, self.A)):
            self.assertEqual((h.lives_in(me, mine), h.lives_in(me, other), h.lives_in(me, "b_001")), (True, False, False))
            self.assertEqual((d.may_open(mine + "/door_flat", me), d.may_open(other + "/door_flat", me)), (True, False))
            for k in ("bed_main", "fridge_1", "shower_1", "wardrobe_1", "chest_1"):
                self.assertEqual(h.may_use(me, near(mine, k)), (True, ""), k)
                self.assertFalse(h.may_use(me, near(other, k))[0], k)
        self.assertFalse(d.may_open(self.A + "/door_flat", "n:maria"))
        self.assertEqual(self.said(h.may_use("p:2", near(self.A, "bed_main"))), "Это кровать Оли. Спать можно только в своём доме")
        self.assertEqual(self.said(h.may_use("p:2", near(self.A, "fridge_1"))), "Это холодильник Оли. Свои продукты ждут вас дома")
        self.assertEqual(h.enter_refusal("p:2", self.A), "Это квартира Оли. Постучите — если хозяева дома, вам откроют")
        self.assertIn("кв. 1", h.card(self.A, "p:2")["address"])
        self.assertEqual((h.card(self.A, "p:1")["own"], h.card(self.A, "p:2")["own"]), (True, False))
        self.b.items["apple"] = 1
        self.assertTrue(h.chest(2, "put", item="apple")["ok"])
        self.b.x, self.b.y, self.b.z = h.bed_place(self.A + "/bed_main")["stand"]                    # сундук свой, но стоит в другой квартире
        self.assertEqual(h.chest(2, "take", item="apple")["text"], "Сундук стоит у вас дома")
        self.assertTrue(d.may_open(self.A + "/door_flat", "p:2"))                                    # изнутри выпустят любого

    def test_free_flat_look_only(self) -> None:
        h, d, free = self.h, self.d, "b_001/3"
        self.assertEqual((h.is_free(free), h.is_free(self.A), h.is_free("b_001")), (True, False, False))
        self.assertTrue(h.can_enter("p:1", free) and d.may_open(free + "/door_flat", "p:1"))
        self.assertFalse(d.may_open(free + "/door_flat", "n:maria"))
        for k in ("bed_main", "sofa_1", "stove_1", "tv_1", "toilet_1"):
            self.assertEqual(h.may_use("p:1", self.sim.slots.interact(f"{free}/{k}")), (False, h.free_refusal(free)), k)
        self.assertTrue(h.free_refusal(free).startswith("Квартира свободна"))
        self.a.x, self.a.y, self.a.z = h.bed_place(free + "/bed_main")["stand"]
        h._watch_viewers()
        self.assertIn("p:1", h.viewers)
        self.sim.clock.abs_hours = 22.5
        self.assertEqual((h.can_enter("p:1", free), h.enter_refusal("p:1", free)), (False, "Квартира свободна. Осмотреть её можно с 8 до 22 часов"))
        h._watch_viewers()                                                                           # закрылось: гостя вывели на площадку его этажа
        self.assertIsNone(h.unit_of(self.a))
        self.assertEqual(self.ph.locate(self.a.x, self.a.y, self.a.z)[:2], ("b_001", 1))

    def test_guest_and_spouse(self) -> None:
        h, d, door = self.h, self.d, self.A + "/door_flat"
        self.assertEqual(h.knock("p:2", "b_001")["result"], "public")
        self.assertEqual(h.knock("p:2", self.A)["result"], "invited")
        self.assertFalse(h.can_enter("p:2", self.A))
        self.assertTrue(h.invite_reply(1, "p:2", True)["ok"])
        self.assertTrue(h.can_enter("p:2", self.A) and d.may_open(door, "p:2"))
        self.assertTrue(d.state(door)["target"])
        self.assertFalse(h.can_enter("p:3", self.A) or h.can_enter("p:2", "b_001/4") and not h.is_free("b_001/4"))
        self.assertFalse(h.may_use("p:2", self.sim.slots.interact(self.A + "/bed_main"))[0])          # гость, но не хозяин
        self.assertTrue(h.may_use("p:2", self.sim.slots.interact(self.A + "/sofa_1"))[0])
        self.sim.clock.abs_hours += 3
        self.assertFalse(h.can_enter("p:2", self.A))
        h.share(2, 1)                                                                                # семья: сосед переезжает в ту же квартиру
        self.assertEqual((h.home_of(2)["unit"], h.lives_in("p:2", self.A), h.lives_in("p:2", self.B)), (self.A, True, False))
        self.assertTrue(h.may_use("p:2", self.sim.slots.interact(self.A + "/bed_main"))[0])
        self.assertEqual(h.owner_names(self.A), ["Оля", "Иван"])
        h.unshare(2)
        self.assertEqual((h.home_of(2)["unit"], h.lives_in("p:2", self.A), h.owner_names(self.A)), (self.B, False, ["Оля"]))

    def test_offline_sleep_in_own_bed(self) -> None:
        h = self.h
        for pid, body in ((1, self.a), (2, self.b)):
            body.online = False
            self.sim.vitals.leave(pid)
            self.assertIn(h.go_home_offline(pid), ("bed", "walk"))
            h._lay(str(pid))
        self.assertEqual([(p.anim, h.unit_of(p), p.slot[0]) for p in (self.a, self.b)], [("sleep", self.A, self.A + "/bed_main"), ("sleep", self.B, self.B + "/bed_main")])
        self.assertEqual(h.knock("p:3", self.A)["result"], "closed")                                 # хозяин спит, чужих не пускают
        self.assertFalse(h.can_enter("p:2", self.A) or h.can_enter("p:3", self.A))
        state = json.loads(json.dumps(self.sim.to_state()))
        self.ph.__init__(self.world)
        again = self.make(state)
        self.assertEqual([again.homes.home_of(p)["unit"] for p in (1, 2)], [self.A, self.B])
        self.assertFalse(again.homes.lives_in("p:2", self.A))
        p = real_login(again, 1, "Оля")
        self.assertEqual(again.homes.unit_of(p), self.A)

    def test_walk_home_up_the_stairs(self) -> None:
        """Вышел на улице при свидетеле: тело само доходит через подъезд до кровати на втором этаже."""
        h, p = self.h, self.a
        h.homes["1"].update(building="b_001", bed="b_001/4/bed_main")
        x, y, z = self.nav.nearest_free(65.0, 0.0, -39.0)[:3]
        p.x, p.y, p.z = x, y, z
        self.b.x, self.b.y, self.b.z = x + 2.0, y, z
        p.online = False
        self.assertEqual(h.go_home_offline(1), "walk")
        opened, floors = set(), set()
        for _ in range(3000):
            self.nav.step(0.004) if hasattr(self.nav, "step") else self.nav.tick(0.004)
            self.d.tick(0.05)
            self.b.x, self.b.y, self.b.z = p.x, p.y, p.z                                             # свидетель идёт рядом
            h.tick(0.05)
            opened |= {k for k in self.d.snapshot()}
            floors.add(round(p.y))
            if p.anim == "sleep":
                break
        self.assertEqual((p.anim, h.unit_of(p)), ("sleep", "b_001/4"))
        self.assertTrue({"b_001/door_entry~e1f0", "b_001/4/door_flat"} <= opened, opened)
        self.assertFalse({k for k in opened if k.startswith("b_001/") and k.endswith("door_flat")} - {"b_001/4/door_flat"})
        self.assertIn(2, floors)


@unittest.skipUnless(REAL, "настоящий Sim ещё не готов")
class AwayTest(unittest.TestCase):
    """Игрок оставил игру открытой: настоящий мир, настоящая экономика."""

    def setUp(self) -> None:
        self.sim = real_sim()
        self.sim.bus.on("away", lambda who="", **_: self.gone.append(who))
        self.gone: list = []

    def leave(self, pid: int) -> None:
        """То же, что делает сервер в go_away."""
        p = self.sim.players[pid]
        self.sim.vitals.rest(pid)
        self.sim.economy.stop_work(pid)
        p.online = False
        self.sim.vitals.leave(pid)
        self.sim.homes.go_home_offline(pid)

    def live(self, seconds: int) -> None:
        s = self.sim
        for _ in range(seconds):
            s.clock.tick(1.0)
            s.weather.tick(1.0)
            for system in (s.homes, s.vitals, s.economy):
                system.tick(1.0)
            while self.gone:
                self.leave(int(self.gone.pop()[2:]))

    def test_three_hours_idle_in_all_seasons(self) -> None:
        s = self.sim
        for n, season in enumerate(("winter", "spring", "summer", "autumn")):
            for k, start in enumerate((80.0, 25.0, 0.0)):
                pid = 700 + n * 10 + k
                s.clock.set_season(season)
                self.live(2)                                             # недели до нужного сезона прошли без этого игрока
                p = real_login(s, pid, f"Игрок{pid}")
                s.economy.grant_start(f"p:{pid}")
                s.economy.give(f"p:{pid}", "bread", 2)
                e = s.places.entry[s.homes.home_of(pid)["building"]]
                p.x, p.y, p.z = e["x"] + e["nx"] * 2, e["y"], e["z"] + e["nz"] * 2            # на улице, на морозе
                p.outfit = {"top": "tshirt", "bottom": "shorts", "shoes": "sandals"}
                st = s.vitals.ensure(pid)
                st.update({key: start for key in V.KEYS}, health=100.0 if start else 2.0)
                s.vitals.touch(pid)
                if not start:                                            # уже в беде: отойти — не приговор
                    s.vitals.rest(pid)
                had = (s.economy.balance(f"p:{pid}"), dict(p.items))
                self.live(3 * 3600)
                who = f"{season}, нужды {start:.0f}"
                self.assertEqual((st["dead"], p.online, p.anim), (False, False, "sleep"), who)
                self.assertEqual((s.economy.balance(f"p:{pid}"), dict(p.items)), had, who)
                s.vitals.join(pid)
                self.assertGreaterEqual(min(st["hunger"], st["thirst"], st["energy"], st["warmth"], st["health"]), 20, who)
                p.online = False
        self.assertEqual(s.economy.audit(), 0)

    def test_nobody_ends_the_session(self) -> None:
        """Даже если сеанс почему-то не закрылся, через сутки игрок жив."""
        p = real_login(self.sim, 750, "Ира")
        self.sim.vitals.touch(750)
        self.leave = lambda pid: None
        self.live(24 * 3600 // 4)
        self.assertFalse(self.sim.vitals.ensure(750)["dead"])
        self.assertGreaterEqual(self.sim.vitals.ensure(750)["thirst"], 20)

    def test_hospital_in_the_real_town(self) -> None:
        s, w = self.sim, "p:760"
        p = real_login(s, 760, "Олег")
        s.economy.grant_start(w)
        s.economy.living.s.edit("live", w, **{**s.economy.living.row(w), "debt": 70})
        for i in ("bread", "apple", "umbrella"):
            s.economy.give(w, i, 1)
        chest = s.homes.chest(760, "put", money=100)
        treasury, was = s.economy.balance("treasury"), dict(p.items)
        p.x, p.y, p.z = 0.0, 0.0, 0.0
        s.vitals.ensure(760)["life"] = 2                                                             # первый раз новичка лечат бесплатно: test_newbie
        d = s.vitals.die(760, "thirst")
        self.assertEqual((d["bill"]["coins"], s.economy.balance(w), s.economy.balance("treasury") - treasury), (180, 720, 180))
        self.assertEqual((d["wake"]["place"], set(was) - set(p.items)), ("clinic", {"bread", "apple"}), d)
        self.assertEqual((s.economy.living.row(w)["debt"], chest["chest"]["money"], s.homes.home_of(760)["chest"]["money"]), (70, 100, 100))
        self.assertIn("счёт из больницы", json.dumps(s.economy.money.page(w), ensure_ascii=False).lower())
        s.vitals.respawn(760)
        self.assertEqual(s.physics.locate(p.x, p.y, p.z)[0], "pub_clinic")
        self.assertTrue(s.physics.can_stand(p.x, p.z, p.y))
        self.assertIsNotNone(s.nav.find((p.x, p.y, p.z), s.nav.nearest_free(0.0, 0.0, 0.0, 8.0), set()))          # из клиники можно выйти
        self.assertEqual(s.economy.audit(), 0)

    def test_hospital_is_not_free_for_the_poor(self) -> None:
        """Пустой кошелёк: счёт уходит в долг городу до потолка, в первые двое суток долга нет, каждый новый визит слабее."""
        s, w = self.sim, "p:761"
        p = real_login(s, 761, "Артём")
        L, top = s.economy.living, s.economy.table["living"]["debtMax"] if hasattr(s.economy, "table") else 500
        s.economy.transfer(w, "treasury", s.economy.balance(w), "проверка")
        self.assertEqual(s.economy.balance(w), 0)
        hours = lambda h: L.s.edit("live", w, **{**L.row(w), "h": h, "bill": h + 20})                 # noqa: E731

        def visit() -> tuple:
            d = s.vitals.die(761, "hunger")
            self.assertIs(s.vitals.die(761, "hunger"), d)                                            # второй раз за то же не записывают
            got = s.vitals.respawn(761)
            st = s.vitals.ensure(761)
            self.assertIsNotNone(got)
            self.assertEqual(({st[k] for k in V.KEYS}, st["health"], st["dead"]), ({float(d["needs"])}, 60.0, False))
            return d["bill"]["coins"], d["bill"]["debt"], d["needs"], L.row(w)["debt"], "job" in d
        hours(10.0)
        self.assertEqual(visit(), (0, 0, 60, 0, True))                                               # новичок: без долга, но с дорогой к работе
        hours(50.0)
        self.assertEqual(visit(), (0, 40, 45, 40, True))
        s.economy.transfer("treasury", w, 15, "проверка")
        self.assertEqual(visit(), (15, 25, 30, 65, True))                                            # что было в кошельке, остальное в долг
        self.assertEqual(visit(), (0, 40, 30, 105, True))
        hours(50.0 + 73)
        self.assertEqual(visit(), (0, 40, 60, 145, True))                                            # три дня без больницы: снова 60
        L.s.edit("live", w, **{**L.row(w), "debt": top - 10})
        self.assertEqual(visit()[1:4:2], (10, top))
        s.economy.transfer("treasury", w, 30, "проверка")
        self.assertEqual(visit()[:2] + visit()[3:4], (0, 0, top))                                    # на потолке больше ничего не берут
        self.assertEqual(s.economy.balance(w), 30)
        job = s.vitals.aid.job(761)
        self.assertTrue(job["title"] and job["placeName"] and job["shiftPay"] > 0, job)
        other = type(s.vitals)(s)                                                                     # посещения переживают перезапуск
        other.load_state(json.loads(json.dumps(s.vitals.to_state())))
        self.assertEqual(other.state["761"]["visits"], s.vitals.state["761"]["visits"])
        self.assertEqual(s.economy.audit(), 0)

    def test_hints_lead_somewhere(self) -> None:
        s = self.sim
        s.clock.abs_hours += (12 - s.clock.hour) % 24
        p = real_login(s, 770, "Нина")
        p.items.clear()
        s.economy.transfer("p:770", "treasury", s.economy.balance("p:770"), "проверка")
        aid = s.vitals.aid
        self.assertIn("дом", aid.nearest(770, "thirst")["label"].lower())                         # проснулась дома: кран на своей кухне
        self.assertLess(aid.nearest(770, "thirst")["dist"], 15)
        p.x, p.y, p.z = 0.0, 0.0, 0.0
        near = {k: aid.nearest(770, k) for k in ("thirst", "hunger", "warmth", "energy")}
        self.assertTrue(all(h and h["dist"] < 200 for h in near.values()), near)
        self.assertIn("обед", near["hunger"]["label"])                                            # без монет — бесплатный обед
        s.economy.grant_start("p:770")
        self.assertNotIn("обед", aid.nearest(770, "hunger")["label"])
        s.economy.give("p:770", "bread", 1)
        self.assertEqual(aid.nearest(770, "hunger")["item"], "bread")

    def test_catching_up_spares_the_living(self) -> None:
        s = self.sim
        p = real_login(s, 780, "Глеб")
        st = s.vitals.ensure(780)
        s.vitals.touch(780)
        st.update({k: 0.0 for k in V.KEYS}, health=1.0, zero=900.0)
        s.advance(60)
        self.assertEqual((st["dead"], s.vitals.jumping, p.online), (False, False, True))


if __name__ == "__main__":
    unittest.main(verbosity=1)
