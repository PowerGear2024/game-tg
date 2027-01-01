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
from types import SimpleNamespace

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


class Square(Base):
    """World `city`: the main tree on Freedom Square, the small one in the old quarter."""
    PLAN = json.loads(H.FILE.read_text(encoding="utf-8"))["city"]
    KEEP = 3.0                                          # free way from Sumska to the tree and from the tree to the round

    def make(self, state: dict | None = None) -> Sim:
        sim = super().make(state)
        self.laid: list = []
        sim.nav.add_area = lambda part, now=True: self.laid.append(part["id"])
        sim.nav.drop_area = lambda a: self.laid.append("-" + a)
        sim.world["relief"] = {"x0": 0}                  # only the calendar looks at it here
        self.cal = sim.holiday = H.HolidayCalendar(sim)
        self.cal.clock = lambda: self.t
        m = self.PLAN
        sim.folk = SimpleNamespace(active={}, people={f"t{i:03}": SimpleNamespace(id=f"t{i:03}", home=(m["x"] + 4.0 * i, 6.0, m["z"])) for i in range(150)})
        return sim

    def test_two_gatherings(self) -> None:
        mid = datetime(2027, 1, 14)
        self.t = mid - timedelta(minutes=40)
        out = self.go(2)
        k = "oldnewyear:2027:gather"
        self.assertEqual([m["event"]["id"] for m in self.kinds(out, "event")], [k])      # players are called to one of them
        self.assertEqual(self.kinds(out, "holiday")[-1]["tree"], {"x": 512.0, "y": 6.0, "z": -92.0, "scale": 1.55})
        ev = self.sim.events_now()
        main, old = ev[k], ev[k + ":old"]
        self.assertEqual((main["x"], main["z"], main["y"], len(main["for"])), (512.0, -92.0, 6.0, H.GUESTS))
        self.assertEqual(max(main["for"]), "t079")        # the nearest ones
        self.assertEqual((old["place"], old["for"]), ("poi_plaza", sorted(self.sim.npcs)))
        kept = json.loads(json.dumps(self.sim.to_state()["gatherings"]))      # the town is saved in the middle of a feast
        self.assertEqual({e["id"]: e["for"] for e in kept}, {k: main["for"], k + ":old": old["for"]})
        self.t = mid
        out = self.go(1)
        self.assertEqual(self.kinds(out, "holiday")[0]["fireworks"], 89)
        ev = self.sim.events_now()
        self.assertEqual(sorted(e for e in ev if e.startswith("oldnewyear")), ["oldnewyear:2027:party", "oldnewyear:2027:party:old"])
        self.t = mid + timedelta(minutes=31)
        self.go(1)
        self.assertFalse([e for e in self.sim.events_now() if e.startswith("oldnewyear")])
        self.sim.folk.people = {}
        g = self.cal.guests(self.cal.trees[0])            # nobody lives round the square: a part of the quarter comes
        self.assertTrue(10 < len(g) < len(self.sim.npcs))
        self.assertFalse(g & self.cal.guests(self.cal.trees[1]))

    def test_cheer_and_tea_at_the_main_tree(self) -> None:
        self.t = datetime(2027, 1, 13, 23, 59, 30)
        p = self.player(1, 512.0, -82.0)
        n = SimpleNamespace(id="t001", x=514.0, y=6.0, z=-81.0, building=None, asleep=False, kind_out="event", anim="idle", needs={})
        n.eid = "n:t001"
        self.sim.npcs.clear()
        self.sim.folk.active["t001"] = n                 # a townsperson, by the same way as in the real city
        self.assertEqual(self.cal._crowd(), [n])
        self.go(31)
        self.assertIn(n.anim, H.CHEER)
        st = self.sim.vitals.ensure(p.pid)
        st["warmth"] = 5.0
        self.cal._treat()
        self.assertGreaterEqual(st["warmth"], 35.0)

    def test_collisions_only_while_it_lasts(self) -> None:
        self.t = datetime(2027, 1, 14, 23, 59, 50)
        self.go(5)
        self.assertEqual(self.laid, ["holiday"])
        self.t = datetime(2027, 1, 15, 0, 0, 5)
        self.go(5)
        self.assertEqual(self.laid, ["holiday", "-holiday"])

    def test_fair_fits_the_square(self) -> None:
        m, w = self.PLAN, ROOT / "shared" / "world"
        ix = json.loads((w / "index.json").read_text(encoding="utf-8"))
        ph = Physics({k: ix[k] for k in ("relief", "edge", "bounds", "version") if k in ix})
        near = []
        for x in (6, 7, 8):
            for z in (-3, -2, -1):
                c = json.loads((w / f"c_{x}_{z}.json").read_text(encoding="utf-8"))
                near += c.get("colliders") or []
                ph.add_area({"id": f"{x}:{z}", "rect": [x * 64, z * 64, x * 64 + 64, z * 64 + 64], "colliders": c.get("colliders") or []})
        self.assertAlmostEqual(ph.height(m["x"], m["z"]), m["y"], delta=0.05)
        refs = {c["ref"] for c in m["colliders"]}
        self.assertEqual({p["id"] for p in m["props"]} | {"holiday_tree"}, {r for r in refs if "pole" not in r and "arch" not in r and "man" not in r})
        self.assertEqual((sum("pole" in r for r in refs), sum("man" in r for r in refs)), (len(m["poles"]), len(m["snowmen"])))
        size = lambda c: c["r"] if c["t"] == "c" else math.hypot(c["hw"], c["hd"])
        for c in m["colliders"]:
            self.assertAlmostEqual(ph.height(c["x"], c["z"]), c["y0"], delta=0.06)
            for o in near:
                self.assertGreater(math.hypot(o["x"] - c["x"], o["z"] - c["z"]), size(o) + size(c) + 0.6, (c["ref"], o.get("ref")))
        at = lambda a, r, s=0.0: (m["x"] + math.cos(a) * r - math.sin(a) * s, m["z"] + math.sin(a) * r + math.cos(a) * s)
        spots = [at(a / 20, r) for a in range(126) for r in (6.0, 8.0, 10.0)]                # the ring of people round the fence
        for a in (math.atan2(46, 84), math.atan2(46, 84) + math.pi):                         # both ways in, through the arches
            spots += [at(a, r, s) for r in range(6, 30) for s in (-self.KEEP, 0.0, self.KEEP)]
        for on in (False, True, False):
            if on:
                self.assertTrue(ph.add_area({"id": m["id"], "colliders": m["colliders"]}))
            elif m["id"] in ph.areas:
                ph.drop_area(m["id"])
            self.assertEqual([q for q in spots if not ph.can_stand(q[0], q[1], m["y"])], [])
            for c in m["colliders"]:
                self.assertEqual(ph.can_stand(c["x"], c["z"], m["y"]), not on, c["ref"])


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
