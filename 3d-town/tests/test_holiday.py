"""Новый год и Старый Новый год с подставной датой: python -X utf8 tests/test_holiday.py"""
from __future__ import annotations

import copy
import json
import math
import os
import sys
import unittest
from datetime import datetime, timedelta
from pathlib import Path

os.environ.pop("TOWN_TZ_OFFSET", None)
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from sim import holiday as H                   # noqa: E402
from sim.ledger import quest_reward            # noqa: E402
from sim.sim import PlayerBody, Sim            # noqa: E402
from world.nav import Nav                      # noqa: E402
from world.physics import Physics              # noqa: E402

WORLD = json.loads((ROOT / "shared" / "world.json").read_text(encoding="utf-8"))
PEOPLE = json.loads((ROOT / "shared" / "residents.json").read_text(encoding="utf-8"))
NY, ONY = quest_reward(H.GIFTS["newyear"]["class"])["money"], quest_reward(H.GIFTS["oldnewyear"]["class"])["money"]


class Base(unittest.TestCase):
    def setUp(self) -> None:
        self.t = datetime(2026, 12, 31, 20, 0)
        self.sim = self.make()

    def make(self, state: dict | None = None) -> Sim:
        w = copy.deepcopy(WORLD)
        ph = Physics(w)
        sim = Sim(w, ph, Nav(w, ph), PEOPLE)
        self.cal = sim.holiday
        self.cal.clock = lambda: self.t                  # before the state is read, as after a restart
        if state:
            sim.load_state(state)
        return sim

    def player(self, pid: int, x: float = 6.0, z: float = 6.0) -> PlayerBody:
        b = self.sim.players[pid] = PlayerBody(pid=pid, x=x, y=0.0, z=z, name=f"И{pid}")
        self.sim.economy._scan_bodies()
        return b

    def go(self, sec: float, step: float = 1.0) -> list:
        """Only the calendar; the real clock and the town's one go together."""
        for _ in range(int(round(sec / step))):
            self.t += timedelta(seconds=step)
            self.cal.tick(step)
        return self.sim.bus.drain()

    @staticmethod
    def kinds(out: list, kind: str) -> list[dict]:
        return [m for _, m in out if m["type"] == kind]


class Dates(Base):
    def test_season(self) -> None:
        for d, on in (((2026, 12, 19, 23, 59, 59), 0), ((2026, 12, 20), 1), ((2026, 12, 31, 23, 59), 1), ((2027, 1, 1), 1), ((2027, 1, 14, 23, 59, 59), 1), ((2027, 1, 15), 0), ((2027, 7, 1), 0)):
            self.t = datetime(*d)
            self.assertEqual(self.cal.active, bool(on), d)

    def test_countdown_to_the_next_midnight(self) -> None:
        for d, ev, year, left in (((2026, 12, 31, 23, 0), "newyear", 2027, 3600), ((2027, 1, 1), "newyear", 2027, 0), ((2027, 1, 1, 0, 29, 59), "newyear", 2027, 0),
                                  ((2027, 1, 1, 0, 30), "oldnewyear", 2027, 13 * 86400 - 1800), ((2027, 1, 13, 23, 59, 50), "oldnewyear", 2027, 10), ((2027, 1, 14, 12), "oldnewyear", 2027, 0),
                                  ((2027, 1, 15), "newyear", 2028, 351 * 86400)):
            self.t = datetime(*d)
            p = self.cal.payload()
            self.assertEqual((p["event"], p["year"], p["secondsToMidnight"], p["kind"]), (ev, year, left, "newyear"), d)
        self.t = datetime(2027, 1, 14)
        self.assertEqual((self.cal.payload()["happy"], self.cal.payload()["fireworks"]), ("Со Старым Новым годом!", 90))
        self.t = datetime(2027, 1, 14, 12)
        self.assertEqual((self.cal.payload()["fireworks"], self.cal.payload()["party"]), (0, False))

    def test_offset(self) -> None:
        self.assertIsNone(H._zone("abc"))
        self.assertIsNone(H._zone("99"))
        self.assertEqual(H._zone("2").utcoffset(None), timedelta(hours=2))

    def test_winter_and_snow(self) -> None:
        self.sim.weather.set("rain")
        self.sim._follow_holiday()
        self.assertEqual(self.sim.clock.season, "winter")
        self.assertGreaterEqual(self.sim.weather.snow, 0.6)
        self.assertNotIn(self.sim.weather.kind, ("rain", "storm"))
        self.t = datetime(2027, 1, 15, 0, 0, 1)
        self.sim._follow_holiday()
        self.assertIsNone(self.sim.clock.forced)


class Midnight(Base):
    def night(self, midnight: datetime, ev: str) -> None:
        ended = []
        self.sim.bus.on("event_ended", lambda id: ended.append(id))
        key = f"{ev}:{midnight.year}"
        self.t = midnight - timedelta(minutes=40, seconds=5)
        self.assertFalse(self.kinds(self.go(4), "event"))
        out = self.go(3)
        self.assertEqual([m["event"]["id"] for m in self.kinds(out, "event")], [key + ":gather"])
        self.assertTrue(all(e["must"] for e in self.sim.events_now().values() if e["kind"] == "newyear"))
        self.assertIn(key + ":gather", self.sim.events_now())
        self.assertTrue(self.kinds(out, "holiday")[-1]["gathering"])
        self.t = midnight - timedelta(seconds=12)
        self.assertFalse(self.kinds(self.go(11), "event"))
        out = self.go(3)
        self.assertEqual([m["event"]["title"] for m in self.kinds(out, "event")], ["С Новым 2027 годом!" if ev == "newyear" else "Со Старым Новым годом!"])
        h = self.kinds(out, "holiday")
        self.assertEqual((len(h), h[0]["event"], h[0]["party"], h[0]["secondsToMidnight"]), (1, ev, True, 0))
        self.assertGreater(h[0]["fireworks"], 80)
        out = self.go(29 * 60)
        self.assertFalse(self.kinds(out, "event"))
        self.go(120)
        self.assertEqual({key + ":gather", key + ":party"}, {e for e in ended if e.startswith(key)})
        self.assertFalse([e for e in self.sim.events_now().values() if e["kind"] == "newyear"])
        self.assertEqual(self.cal.phase[key], "over")
        self.assertFalse(self.kinds(self.go(3600, 5), "event"))

    def test_new_year(self) -> None:
        self.night(datetime(2027, 1, 1), "newyear")

    def test_old_new_year(self) -> None:
        self.night(datetime(2027, 1, 14), "oldnewyear")

    def test_both_in_one_season_and_again_next_year(self) -> None:
        got = []
        self.sim.bus.on("holiday_midnight", lambda event, year: got.append((event, year)))
        self.t = datetime(2026, 12, 31, 23)
        while self.t < datetime(2028, 1, 15):
            quick = self.cal.active
            self.go(60 if quick else 86400, 60 if quick else 86400)
        self.assertEqual(got, [("newyear", 2027), ("oldnewyear", 2027), ("newyear", 2028), ("oldnewyear", 2028)])

    def test_night_in_the_town(self) -> None:
        """The town's own midnight meets the real one, whatever its clock showed before."""
        for left in (2400, 600, 60):
            for hour in (0.2, 5, 12, 19, 23.5):
                self.sim = self.make()
                c, t = self.sim.clock, datetime(2027, 1, 1) - timedelta(seconds=left)
                self.t, c.abs_hours, last = t, 48.0 + hour, 48.0 + hour
                fastest = 0.0
                while self.t < datetime(2027, 1, 1) - timedelta(seconds=0.5):
                    self.t += timedelta(seconds=0.5)
                    c.tick(0.5)
                    self.cal.tick(0.5)
                    self.assertGreaterEqual(c.abs_hours, last)
                    last, fastest = c.abs_hours, max(fastest, c.speed)
                off = min(c.hour, 24 - c.hour)
                if left == 2400:
                    self.assertLess(off, 0.15, (left, hour))
                    self.assertLessEqual(fastest, 1.7, (left, hour))
                elif left == 600:
                    self.assertLess(off, 0.6, (left, hour))
                self.t += timedelta(seconds=3)
                self.cal.tick(1)
                self.assertEqual(c.speed, 1.0)

    def test_restart(self) -> None:
        got = []
        self.t = datetime(2026, 12, 31, 23, 50)
        self.go(5)
        st = json.loads(json.dumps(self.sim.to_state()))
        self.t = datetime(2027, 1, 1, 0, 5)                 # was down at midnight: joins the party
        self.sim = self.make(st)
        self.sim.bus.on("holiday_midnight", lambda event: got.append(event))
        self.go(5)
        self.go(5)
        self.assertEqual(got, ["newyear"])
        self.sim = self.make(json.loads(json.dumps(self.sim.to_state())))
        self.sim.bus.on("holiday_midnight", lambda event: got.append(event))
        self.go(60)
        self.assertEqual(got, ["newyear"], "a restart during the party must not begin it again")
        self.t = datetime(2027, 1, 1, 3)                    # missed altogether: silence
        self.sim = self.make()
        self.sim.bus.on("holiday_midnight", lambda event: got.append(event))
        self.go(60)
        self.assertEqual(got, ["newyear"])

    def test_countdown_aloud(self) -> None:
        self.player(1, 6, 6)
        for i, n in enumerate(self.sim.npcs.values()):
            n.x, n.y, n.z, n.seated, n.kind_out = 5 + i % 5, 0.0, 5 + i // 8, None, "event"
            n.locate()
            if n.act is not None:
                n.end_act()
        self.sim._watch_players(0.1)
        self.t = datetime(2026, 12, 31, 23, 59, 45)
        said = [m["text"] for m in self.kinds(self.go(25), "bubble")]
        order = [s for i, s in enumerate(said) if s in H.COUNT and (not i or said[i - 1] != s)]
        self.assertEqual(order, list(H.COUNT[::-1]))
        self.assertTrue(set(said) & set(H.WORDS["newyear"]["after"]))

    def test_dev_override(self) -> None:
        self.t = datetime(2026, 6, 1)
        self.assertFalse(self.cal.active)
        self.assertEqual(self.cal.dev(left=20)["secondsToMidnight"], 20)
        self.assertTrue(self.cal.active)
        self.assertEqual(self.cal.dev(left=20, event="oldnewyear")["event"], "oldnewyear")
        self.assertEqual(self.cal.dev(now="2026-12-31T23:59:30")["secondsToMidnight"], 30)
        self.assertEqual(self.cal.dev(now="завтра")["secondsToMidnight"], 30)
        self.assertEqual(self.cal.dev(left=float("nan"))["secondsToMidnight"], 30)
        self.assertFalse(self.cal.dev(reset=True)["active"])


class Gifts(Base):
    def test_once_per_account(self) -> None:
        b, eco = self.player(5), self.sim.economy
        m0 = b.money
        out = self.go(20)
        self.assertEqual(b.money - m0, NY)
        self.assertEqual({k: b.items.get(k) for k in H.GIFTS["newyear"]["items"]}, H.GIFTS["newyear"]["items"])
        self.assertEqual(len([m for m in self.kinds(out, "toast") if "🎁" in m["text"]]), 1)
        b.online = False
        self.go(5)
        b.online = True
        self.go(60)
        self.assertEqual(b.money - m0, NY)
        eco.done.clear()                                    # the history of operations is limited, the row stays
        self.assertFalse(self.cal.grant(5, "newyear", 2027))
        self.assertEqual(b.money - m0, NY)
        self.assertEqual(eco.audit(), 0)

    def test_old_new_year_gift(self) -> None:
        b = self.player(5)
        self.t = datetime(2027, 1, 13, 23, 59)
        self.go(20)
        m = b.money
        self.go(45)
        self.assertEqual(b.money - m, ONY)
        self.assertLess(ONY, NY)
        late = self.player(6)
        m = late.money
        self.t = datetime(2027, 1, 14, 22)
        self.go(20)
        self.assertEqual(late.money - m, NY + ONY)          # first visit of the season on its last evening
        none = self.player(7)
        m = none.money
        self.t = datetime(2027, 1, 15)
        self.go(30)
        self.assertEqual(none.money, m)

    def test_survives_restart(self) -> None:
        self.player(5)
        self.go(20)
        st = json.loads(json.dumps(self.sim.to_state()))
        self.sim = self.make(st)
        b = self.player(5)
        m = b.money
        self.go(30)
        self.assertEqual(b.money, m)

    def test_crash_between_saves(self) -> None:
        saved, eco = [], self.sim.economy
        eco.persist = lambda batch: saved.append(json.loads(json.dumps(batch)))
        self.player(5)
        self.go(20)
        self.assertEqual([x["id"] for x in saved if x["kind"] == "holiday"], ["holiday:newyear:2027:p:5"])
        self.sim = self.make()
        self.sim.economy.replay(saved)
        self.sim.economy.done.clear()
        self.assertFalse(self.cal.grant(5, "newyear", 2027))

    def test_failed_write_gives_nothing_and_repeats(self) -> None:
        eco, b = self.sim.economy, self.player(5)
        m, bad = b.money, [True]

        def persist(batch: dict) -> None:
            if bad[0]:
                raise OSError("disk")
        eco.persist = persist
        import logging
        logging.disable(logging.CRITICAL)
        out = self.go(20)
        logging.disable(logging.NOTSET)
        self.assertEqual((b.money, b.items), (m, {}))
        self.assertFalse([x for x in self.kinds(out, "toast") if "🎁" in x["text"]])
        bad[0] = False
        self.go(90)
        self.assertEqual(b.money - m, NY)

    def test_things_are_cheap(self) -> None:
        for g in H.GIFTS.values():
            self.assertLessEqual(sum(self.sim.economy.items[i]["price"] * n for i, n in g["items"].items()) * 2, quest_reward(g["class"])["money"])


class Crowd(Base):
    def test_residents_come_and_go(self) -> None:
        self.t = datetime(2026, 12, 31, 23, 19, 58)
        self.sim.clock.abs_hours = 24 * 5 + 2.0             # the town's own night: they get up for the feast
        for n in self.sim.npcs.values():
            self.sim.put(n)

        def run(sec: float) -> None:
            for _ in range(int(sec * 4)):
                self.t += timedelta(seconds=0.25)
                self.sim._step(0.25)
        run(420)                                            # of the 40 minutes they have
        near = [n for n in self.sim.npcs.values() if math.hypot(n.x, n.z + 1) < 26 and n.building is None]
        self.assertGreaterEqual(len(near), 34, sorted(set(self.sim.npcs) - {n.id for n in near}))
        self.assertTrue(all(math.hypot(n.x, n.z + 1) > 3.2 for n in near), "nobody stands inside of the tree")
        self.t = datetime(2026, 12, 31, 23, 59, 50)
        run(17)                                             # seven seconds after midnight; 25..37 of 40 in repeated runs
        glad = lambda: len([n for n in self.sim.npcs.values() if n.anim in H.CHEER])      # noqa: E731
        self.assertGreaterEqual(glad(), 20, "at midnight the square cheers")
        run(20)
        self.assertGreaterEqual(glad(), 18, "and does not go back to small talk at once")
        self.t = datetime(2027, 1, 1, 0, 30)
        run(150)
        self.assertLess(len([n for n in self.sim.npcs.values() if n.kind_out == "event"]), 5)


if __name__ == "__main__":
    unittest.main(verbosity=2)
