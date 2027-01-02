"""Резиденция губернатора: python -X utf8 tests/test_governor_home.py"""
from __future__ import annotations

import os
import sys
import unittest

os.environ["MAYOR_TG_ID"] = "700700700"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "backend"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import cityworld                                  # noqa: E402
from sim.sim import PlayerBody, Sim               # noqa: E402
from sim import mayor as M                        # noqa: E402
from sim.residence import TITLE, ensure           # noqa: E402
from world.nav import Nav                         # noqa: E402
from world.physics import Physics                 # noqa: E402

BOSS = M.MAYOR_TG_ID
GUEST = 801
PEOPLE = __import__("json").loads(open(os.path.join(ROOT, "shared", "residents.json"), encoding="utf-8").read())


def make(state=None) -> Sim:
    solid, town = cityworld.load(os.path.join(ROOT, "shared", "world"))
    ph = Physics(solid)
    return Sim(town, ph, Nav(solid, ph), PEOPLE, state)


class Residence(unittest.TestCase):
    sim: Sim

    @classmethod
    def setUpClass(cls) -> None:
        cls.sim = make()
        cls.sim.mayor.tg_of = lambda no: BOSS if int(no) == BOSS else int(no)
        for p, n in ((BOSS, "Губернатор"), (GUEST, "Сосед")):
            cls.sim.players[p] = PlayerBody(p, 0.0, 0.0, 0.0, name=n)
            cls.sim.players[p].online = True
        cls.sim.homes.assign(GUEST, "Сосед")
        cls.sim.homes.assign(BOSS, "Губернатор")
        ensure(cls.sim)

    def test_governor_lives_in_the_residence(self) -> None:
        home = self.sim.homes.home_of(BOSS)
        house = self.sim.homes.buildings[home["building"]]
        self.assertTrue(house.get("governorHome") or house.get("name") == TITLE)
        self.assertEqual(home["building"], "house_133")
        self.assertEqual(home["bed"], "house_133/bed_main")
        self.assertEqual(self.sim.estate.owner("house_133"), f"p:{BOSS}")
        self.assertEqual(self.sim.homes.plate("house_133"), TITLE)
        self.assertEqual(house.get("address"), "Пляжная улица, 13")
        self.assertGreaterEqual(float(house.get("w") or 0), 15)
        self.assertEqual(int(house.get("comfort") or 0), 5)

    def test_guest_cannot_buy_or_live_there(self) -> None:
        guest_home = self.sim.homes.home_of(GUEST)
        self.assertNotEqual(guest_home["building"], "house_133")
        self.assertNotEqual(self.sim.estate.status("house_133"), "free")
        self.sim.economy.transfer("world", f"p:{GUEST}", 200000, "проверка")
        bought = self.sim.estate.buy(GUEST, "house_133", "guest-buy-gov")
        self.assertFalse(bought)
        self.assertIn("резиденц", (bought.get("error") or "").lower())
        self.assertEqual(self.sim.estate.owner("house_133"), f"p:{BOSS}")
        sold = self.sim.estate.sell(BOSS, "house_133", "boss-sell-gov")
        self.assertFalse(sold)

    def test_restart_keeps_the_residence(self) -> None:
        state = self.sim.to_state()
        again = make(state)
        again.mayor.tg_of = lambda no: BOSS if int(no) == BOSS else int(no)
        ensure(again)
        home = again.homes.home_of(BOSS)
        self.assertEqual(home["building"], "house_133")
        self.assertEqual(again.estate.owner("house_133"), f"p:{BOSS}")
        self.assertEqual(again.homes.plate("house_133"), TITLE)


class TakenHouse(unittest.TestCase):
    def test_other_owner_keeps_the_villa(self) -> None:
        sim = make()
        sim.mayor.tg_of = lambda no: BOSS if int(no) == BOSS else int(no)
        sim.players[GUEST] = PlayerBody(GUEST, 0.0, 0.0, 0.0, name="Сосед")
        sim.players[BOSS] = PlayerBody(BOSS, 0.0, 0.0, 0.0, name="Губернатор")
        sim.homes.assign(GUEST, "Сосед")
        sim.estate.s.put("props", "house_133", {"id": "house_133", "owner": f"p:{GUEST}", "name": "Сосед", "basis": 5000, "spent": 0, "bought": 1, "lived": True, "listing": None})
        sim.homes.assign(BOSS, "Губернатор")
        ensure(sim)
        self.assertEqual(sim.estate.owner("house_133"), f"p:{GUEST}")
        home = sim.homes.home_of(BOSS)
        self.assertNotEqual(home["building"], "house_133")
        house = sim.homes.buildings[home["building"]]
        self.assertTrue(house.get("free") or house.get("governorHome"))
        self.assertEqual(sim.estate.owner(home["building"]), f"p:{BOSS}")


if __name__ == "__main__":
    unittest.main()
