"""The first hour of a new player in the big city (campaign days 1-5): python tests/test_newbie.py [name]
50 random starter flats: how far the places of the first days are and that there is something to do at any hour; days belong to the player;
unfinished tasks are kept; old saves go on; nobody is ruined in two days."""
from __future__ import annotations

import json
import math
import os
import random
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, "backend"), ROOT]
os.environ["TOWN_DB_PATH"] = os.path.join(tempfile.mkdtemp(), "t.db")

import cityworld                                                # noqa: E402
from sim.sim import PlayerBody, Sim                             # noqa: E402
from world.nav import Nav                                       # noqa: E402
from world.physics import Physics                               # noqa: E402

FAR = 300.0              # m on foot to any place of the first four days; the typical one is much nearer
USUAL = 250.0
HOURS = (9, 13, 18, 23, 3)


def town() -> Sim:
    solid, world = cityworld.load(os.path.join(ROOT, "shared", "world"))
    ph = Physics(solid)
    with open(os.path.join(ROOT, "shared", "residents.json"), encoding="utf8") as f:
        return Sim(world, ph, Nav(solid, ph), json.load(f), None)


class Newbie(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.sim = town()
        cls.sim.work.build()
        cls.ground: dict = {}

    def newcomer(self, pid: int) -> tuple:
        s = self.sim
        b = s.players[pid] = PlayerBody(pid, 0, 0, 0, name=f"Новичок {pid}", money=0)
        b.online = True
        s.campaign.arrive(pid, b.name)
        return str(pid), b, s.campaign.state[str(pid)]

    def at(self, day: int, hour: float) -> None:
        self.sim.clock.abs_hours = 24.0 * day + hour

    # -- walking
    def y_of(self, x: float, z: float) -> float:
        k = (round(x, 1), round(z, 1))
        if k not in self.ground:
            t = self.sim.folk.ground(x, z)
            self.ground[k] = next((q[1] for y in [t + .1] + [i * .5 for i in range(16)] for q in [self.sim.nav.nearest_free(x, y, z)] if q and abs(q[1] - y) < .6), t)
        return self.ground[k]

    def walk(self, a: tuple, b: tuple) -> float:
        p = self.sim.nav.find((a[0], self.y_of(*a), a[1]), (b[0], self.y_of(*b), b[1]))
        return sum(math.hypot(q[0] - o[0], q[2] - o[2]) for o, q in zip(p, p[1:])) if p else math.inf

    def test_1_fifty_flats(self) -> None:
        s, est = self.sim, self.sim.estate
        with open(os.path.join(ROOT, "shared", "economy.json"), encoding="utf8") as f:
            last = set(next(v["starterLast"] for v in json.load(f).values() if isinstance(v, dict) and "starterLast" in v))
        flats = random.Random(50).sample([u for u in est._pool if est.units[u]["building"] not in last], 50)
        p, b, st = self.newcomer(1)
        dist, main, waits = [], [], 0
        for n, u in enumerate(flats):
            r = est.units[u]
            q = s.economy.entrance(r["building"], f"door_entry~e{r['entrance']}f0")
            door = (q["x"], q["z"])
            b.x, b.z, b.y, b.building = q["x"], q["z"], 0.0, None
            s.campaign.near._keep.clear()
            seen: dict = {}
            for hour in HOURS:
                self.at(20 + n, hour)
                for day in range(1, 5):
                    st.update(day=day, done=[], prog={}, main=False, slept=False, tail=[])
                    for t in s.campaign.payload(p)["tasks"]:
                        g, where = t.get("target"), (u, day, hour, t["id"])
                        if g is None:
                            if t["main"]:
                                self.assertTrue(t.get("open") == "bag" or day == 4, (where, t))        # day 4 is at the stove, from the bag
                            waits += "откроется" in t.get("step", "")
                            continue
                        if g["label"] in ("Ваш дом", "Ваша кровать", "Сундук"):
                            continue
                        k = (g["x"], g["z"])
                        if k not in seen:
                            seen[k] = self.walk(door, k)
                        self.assertLess(seen[k], FAR, (where, g))
                        dist.append(seen[k])
                        if t["main"]:
                            main.append(seen[k])
        dist.sort()
        near = sum(d <= USUAL for d in dist) / len(dist)
        print(json.dumps({"flats": 50, "targets": len(dist), "median": round(dist[len(dist) // 2]), "p95": round(dist[int(len(dist) * .95)]), "max": round(dist[-1]),
                          "mainMax": round(max(main)), "within250": round(near, 3), "shopsShutAtNight": waits}))
        self.assertGreater(near, 0.95)

    def test_2_main_works_at_night(self) -> None:
        """At three in the morning neighbours sleep and shops are shut: the main task of day 2 offers a round-the-clock job."""
        p, b, st = self.newcomer(2)
        st.update(day=2, done=[], prog={}, main=False, slept=False, tail=[])
        for hour, job in ((3, True), (13, False)):
            self.at(90, hour)
            t = s = self.sim.campaign.payload(p)["tasks"][0]
            self.assertEqual(s["target"].get("job") == "street_cleaner", job, t)
            if job:
                self.assertTrue(self.sim.careers._open("street_cleaner", "")[0])

    def test_3_days_belong_to_the_player(self) -> None:
        """A fortnight of the city passes, the day of the story waits; the side tasks go along to the next day."""
        c = self.sim.campaign
        p, b, st = self.newcomer(3)
        for d in range(100, 114):
            self.at(d, 5)
            c.tick(1.0)
        self.assertEqual((st["day"], st["main"]), (1, False))
        side = [t["id"] for t in c.day_data(st)["side"] if t["id"] not in st["done"]]
        self.assertTrue(side)
        st["main"], st["slept"] = True, True
        st["done"].append(c.day_data(st)["main"]["id"])
        st["openedAt"] = -99.0 if "openedAt" in st else st.get("openedAt")
        c._next_day(p, st)
        self.assertEqual(st["day"], 2)
        msg = c.payload(p)
        tails = [t["id"] for t in msg["tasks"] if t.get("tail")]
        self.assertEqual(sorted(tails), sorted(side), "nothing is lost")
        old = dict(st)
        c.load_state(json.loads(json.dumps(c.to_state())))
        now = c.state[p]
        self.assertEqual((now["day"], now["tail"]), (old["day"], [list(x) for x in old["tail"]]))

    def test_4_old_save_goes_on(self) -> None:
        c = self.sim.campaign
        p, b, st = self.newcomer(4)
        save = c.to_state()
        mine = {k: v for k, v in save["players"][p].items() if k != "tail"}
        mine.update(day=9, done=[], main=False, slept=False)
        c.load_state(json.loads(json.dumps({"players": {p: mine}, "week": save["week"]})))
        self.assertEqual((c.state[p]["day"], c.state[p]["tail"]), (9, []))
        self.assertEqual(c.payload(p)["day"], 9)

    def test_5_story_places_come_with_the_tram(self) -> None:
        c = self.sim.campaign
        p, b, st = self.newcomer(5)
        self.at(40, 13)
        st.update(day=5, done=[], prog={}, main=False, slept=False, tail=[])
        t = c.payload(p)["tasks"][0]
        self.assertIn("tram", t["target"], t)
        self.assertEqual(self.sim.transport.fare(f"p:{p}"), 0, "the first ticket is a present")

    def test_6_neighbour_waits(self) -> None:
        """A passer-by the arrow leads to stops when the newcomer is near, and goes on if he does not come."""
        from sim.nearby import NOTICE
        s = self.sim
        p, b, st = self.newcomer(6)
        self.at(50, 13)
        n = next(x for x in s.npcs.values() if s.social.available(x))
        n.speed = 1.4
        b.x, b.y, b.z = n.x + NOTICE - 2, n.y, n.z
        s.campaign.near._notice(p, b, n.id)
        self.assertEqual(n.dialog_pid, f"p:{p}")
        s.social.tick_dialog(n, 0.1)
        self.assertIsNotNone(n.dialog_pid)
        for _ in range(100):
            if n.dialog_pid is not None:
                s.social.tick_dialog(n, 0.1)
        self.assertIsNone(n.dialog_pid)

    def test_8_drink_before_sleep(self) -> None:
        """With empty water the line does not send to bed: first the bag, then the tap."""
        s = self.sim
        p, b, st = self.newcomer(8)
        s.economy.take(f"p:{p}", "water", b.items.get("water", 0))
        s.homes.wake_at_home(8)
        st["main"] = True
        self.assertIsNone(s.campaign.payload(p)["care"])
        s.vitals.ensure(8)["thirst"] = 5
        self.assertIn("target", s.campaign.payload(p)["care"])
        s.economy.give(f"p:{p}", "water", 1)
        self.assertEqual(s.campaign.payload(p)["care"]["open"], "bag")

    def test_7_first_hospital_is_free(self) -> None:
        """The first faint in the first days costs nothing, the second one is paid as usual."""
        s = self.sim
        p, b, st = self.newcomer(7)
        s.economy.grant_start(f"p:{p}")
        s.economy.give(f"p:{p}", "apple", 2)
        purse, xp = s.economy.balance(f"p:{p}"), b.xp
        d = s.vitals.die(7, "thirst")
        self.assertEqual((d["bill"]["coins"], d["bill"]["debt"], d["lost"]["items"], s.economy.balance(f"p:{p}"), b.xp), (0, 0, {}, purse, xp))
        s.vitals.respawn(7)
        d = s.vitals.die(7, "thirst")
        self.assertGreater(d["bill"]["coins"], 0)
        s.vitals.respawn(7)
        self.assertEqual(s.economy.audit(), 0)


if __name__ == "__main__":
    unittest.main()
