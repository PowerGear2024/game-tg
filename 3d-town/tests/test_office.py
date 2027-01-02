"""The governor's office: capital once, cases from the life of the town, pay for decisions. python -X utf8 tests/test_office.py"""
from __future__ import annotations

import os
import sys
import unittest

os.environ["MAYOR_TG_ID"] = "700700700"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "backend"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import test_governor_home as base                  # noqa: E402
from sim import office as O                        # noqa: E402
from sim.sim import PlayerBody                     # noqa: E402

BOSS, GUEST = base.BOSS, base.GUEST


def town(state=None):
    sim = base.make(state)
    sim.mayor.tg_of = lambda no: BOSS if int(no) == BOSS else int(no)
    for p, n in ((BOSS, "Губернатор"), (GUEST, "Сосед")):
        sim.players[p] = PlayerBody(p, 0.0, 0.0, 0.0, name=n)
        sim.players[p].online = True
        if state is None:
            sim.homes.assign(p, n)
    return sim


class Office(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.sim = town()
        cls.eco, cls.of, cls.w = cls.sim.economy, cls.sim.mayor.office, f"p:{BOSS}"
        cls.out = []
        push = cls.sim.bus.push
        cls.sim.bus.push = lambda who, msg: (cls.out.append((who, msg)), push(who, msg))[1]
        cls.m0 = cls.eco.balance(cls.w)
        cls.of.tick(5)
        desk = cls.sim.slots.interact("pub_hall/mayor_desk")
        cls.desk = (desk["x"], desk["y"], desk["z"])

    def at_desk(self, pid=BOSS) -> None:
        b = self.sim.players[pid]
        b.x, b.y, b.z = self.desk
        self.assertTrue(self.of.here(pid))

    def case(self, kind: str) -> dict:
        return next(c for c in self.of.s.rows("cases") if c["kind"] == kind)

    def decide(self, pid, cid, yes) -> None:
        self.sim.mayor.handle(pid, {"type": "mayor", "cmd": "case", "id": cid, "yes": yes})

    def test_1_capital_once(self) -> None:
        self.assertEqual(self.eco.balance(self.w), self.m0 + O.CAPITAL)
        for _ in range(3):
            self.of.tick(5)
        self.assertEqual(self.eco.balance(self.w), self.m0 + O.CAPITAL)
        again = town(self.sim.to_state())
        m = again.economy.balance(self.w)
        again.mayor.office.tick(5)
        self.assertEqual(again.economy.balance(self.w), m, "not again after a restart")
        self.assertLess(self.eco.balance(f"p:{GUEST}"), O.CAPITAL)

    def test_2_only_the_governor_and_only_at_his_desk(self) -> None:
        c, n = self.of.s.rows("cases")[0], len(self.of.s.rows("cases"))
        b = self.sim.players[BOSS]
        b.x, b.y, b.z = 0.0, 0.0, 0.0
        m = self.eco.balance(self.w)
        self.decide(BOSS, c["id"], False)
        self.at_desk(GUEST)
        self.decide(GUEST, c["id"], True)
        for bad in (None, True, "1", -1, 10 ** 30, [], {}):
            self.decide(BOSS, bad, True)
        self.assertEqual((len(self.of.s.rows("cases")), self.eco.balance(self.w)), (n, m))

    def test_3_a_crew_repairs_the_pipe(self) -> None:
        e = self.sim.events.start("house_breakdown", what="pipe")
        self.assertIsNotNone(e)
        self.of.tick(5)
        c = next(c for c in self.of.s.rows("cases") if c["arg"] == e["obj"])
        self.at_desk()
        m = self.eco.balance(self.w)
        self.decide(BOSS, c["id"], True)
        self.assertEqual(self.eco.balance(self.w), m + O.PAY)
        self.assertNotIn(e["obj"], self.sim.events.broken)
        self.assertNotIn(e["id"], self.sim.events.active)
        self.decide(BOSS, c["id"], True)
        self.assertEqual(self.eco.balance(self.w), m + O.PAY, "one case is paid once")

    def test_4_help_and_feast(self) -> None:
        self.at_desk()
        d = self.of._today()
        self.eco.transfer("n:anna", "world", self.eco.balance("n:anna"), "test")
        self.of._add(d, "help:anna", "help", "Анна просит", "", "Помочь", O.HELP, "anna")
        self.of.s.put("set", "day", d)
        a = self.eco.balance("n:anna")
        self.decide(BOSS, d["n"], True)
        self.assertEqual(self.eco.balance("n:anna"), a + O.HELP)
        f = self.case("feast")
        m = self.eco.balance(self.w)
        self.decide(BOSS, f["id"], False)
        self.assertEqual(self.eco.balance(self.w), m + O.PAY, "a refusal is a decision too")

    def test_5_daily_limit_and_window(self) -> None:
        self.at_desk()
        for _ in range(O.PER_DAY + 2):
            d = self.of._today()
            self.of._add(d, f"x{d['n']}", "help", "x", "", "Да", 1, "anna")
            self.of.s.put("set", "day", d)
            self.decide(BOSS, d["n"], False)
        m = self.eco.balance(self.w)
        d = self.of._today()
        self.assertGreaterEqual(d["done"], O.PER_DAY)
        self.of._add(d, "last", "help", "x", "", "Да", 1, "anna")
        self.of.s.put("set", "day", d)
        self.decide(BOSS, d["n"], False)
        self.assertEqual(self.eco.balance(self.w), m, "no pay above the limit")
        self.sim.mayor.send_mayor(BOSS, "office")
        msg = [x for w, x in self.out if x.get("type") == "mayor"][-1]
        self.assertEqual(msg["open"], "office")
        self.assertTrue(msg["office"]["here"])


if __name__ == "__main__":
    unittest.main()
