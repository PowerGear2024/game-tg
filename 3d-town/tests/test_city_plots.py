"""Building plots of the big city from the purchase to the housewarming: python -X utf8 tests/test_city_plots.py"""
from __future__ import annotations

import json
import math
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import test_builder as T                          # noqa: E402
import test_builder_flats as F                    # noqa: E402
from test_mayor import BOSS                       # noqa: E402
from sim.sim import PlayerBody                    # noqa: E402

OWNERS = {"house_201": 801, "house_323": 802, "house_258": 803}       # flat ground, on the hill, on a slope: three districts
PLANS = {"house_201": ("corner", "veranda", "hip"), "house_323": ("balcony", "gable", "gambrel"), "house_258": ("compact", "canopy", "gable")}


class Plots(unittest.TestCase):
    buy, say, answer = T.Homes.buy, T.Homes.say, T.Homes.answer
    make = classmethod(F.Flats.make.__func__)

    @classmethod
    def setUpClass(cls) -> None:
        cls.make(None)
        if not any(b.get("plot") for b in cls.sim.world["buildings"]):
            raise unittest.SkipTest("backend/cityworld.py does not call lots.add(town) yet")
        cls.people()
        for p in (BOSS, *OWNERS.values()):
            cls.sim.homes.assign(p)
            cls.eco.transfer("world", f"p:{p}", 60000, "проверка")

    @classmethod
    def people(cls) -> None:
        cls.m = cls.sim.mayor
        for p in (BOSS, *OWNERS.values()):
            b = cls.sim.players[p] = PlayerBody(p, 0.0, 0.0, 40.0, name=f"Житель {p}")
            b.online = True

    def grown(self, bid: str) -> None:
        while not self.sim.nav.ready(bid):
            self.sim.nav._grow()
        for _ in range(3000):                                    # the land around the house follows within the next ticks
            if not self.sim.nav.pending:
                break
            self.sim.nav.tick()

    def test_1_every_plot(self) -> None:
        plots = [b for b in self.sim.world["buildings"] if b.get("plot")]
        self.assertGreaterEqual(len(plots), 250)
        est, h = self.eco.estate, self.sim.physics.height
        for b in plots:
            bid = b["id"]
            self.assertEqual((self.m.state_of(bid), est.status(bid), est.kind(bid)), ("plot", "free", "plot"))
            self.assertGreaterEqual(est.price(bid), 5000)
            self.assertGreaterEqual(len(self.B.fits(bid)), 8, bid)
            x, z, _ = self.m._spots[bid]
            self.assertTrue(self.sim.physics.can_stand(x, z, h(x, z), 0.25), bid)
        self.assertFalse([u for u in est.units if u.startswith("plot_")])

    def test_2_buy_design_build(self) -> None:
        est, city = self.eco.estate, self.eco.city
        for bid, pid in OWNERS.items():
            with self.subTest(bid):
                b, (x, z, _) = self.sim.players[pid], self.m._spots[bid]
                b.x, b.y, b.z = x, self.sim.physics.height(x, z), z
                plan, porch, roof = PLANS[bid]
                d = {"plan": plan, "porch": porch, "roof": roof, "roofMat": "tile", "wall": "brick", "colors": {}}
                say = {"type": "apply", "kind": "build", "buildingId": bid, "cash": True, "design": d}
                self.m.handle(pid, say)
                self.assertFalse([a for a in self.m.apps.values() if a["building"] == bid], "not his land yet")
                self.eco.handle(pid, {"type": "estate", "cmd": "buy", "id": bid, "op": "b" + bid})
                app = max(city.s.rows("apps"), key=lambda a: a["id"])
                self.assertEqual(est.status(bid), "held")
                self.assertTrue(city._decide(app["id"], True, "governor", ""))
                self.assertEqual(est.status(bid), "owned")
                status = {p: next(q[3] for q in next(m for m in self.say(p, "plots") if m["op"] == "plots")["list"] if q[0] == bid) for p in (pid, BOSS)}
                self.assertEqual(status, {pid: "mine", BOSS: "taken"})
                self.m.handle(pid, say)
                a = next(a for a in self.m.apps.values() if a["building"] == bid)
                self.assertEqual(a["status"], "pending")
                self.assertEqual(self.m.state_of(bid), "plot", "nothing happens without the governor")
                self.m.handle(BOSS, {"type": "mayor", "cmd": "approve", "id": a["id"]})
                self.assertEqual(self.m.state_of(bid), "construction")
                self.m._add(bid, 1e6)
                self.assertEqual(self.m.state_of(bid), "built")
                self.stands(bid, plan)

    def stands(self, bid: str, plan: str) -> None:
        h, ph = self.B.buildings[bid], self.sim.physics
        y = h.get("y") or 0.0
        self.assertEqual(self.B.row(bid)["design"]["plan"], plan)
        self.assertAlmostEqual(h["levels"][0]["y"], y + 0.2, places=2)
        self.assertEqual(ph.locate(h["x"], y + 0.2, h["z"])[0], bid)
        self.grown(bid)
        bed, (x, z, _) = self.sim.slots.items[f"{bid}/bed_main"], self.m._spot(bid)
        self.assertTrue(self.sim.nav.find((x, ph.height(x, z), z), (bed["x"], bed["y"], bed["z"])), "from the street into the bedroom")
        q = next(d for d in h["doors"] if d["kind"] == "entry")
        from sim.builder import loc
        for i in range(0, 30):                                   # the way from the door to the street has no step one cannot climb
            px, pz = loc(h["x"], h["z"], h["rotY"], q["x"], q["z"] + 0.5 + i * 0.12)
            g = ph.ground(px, pz, y + 1.0)
            if i:
                self.assertLess(abs(g - was), 0.36, (bid, i))
            was = g

    def test_3_furnish_and_restart(self) -> None:
        bid, pid = "house_323", OWNERS["house_323"]
        b, h = self.sim.players[pid], self.B.buildings[bid]
        r = next(r for r in h["levels"][0]["rooms"] if r["type"] == "living")["rects"][0]
        from sim.builder import loc
        for i in range(400):
            b.x, b.z = loc(h["x"], h["z"], h["rotY"], r[0] + (r[2] - r[0]) * (i % 20) / 20, r[1] + (r[3] - r[1]) * (i // 20) / 20)
            b.y = h["levels"][0]["y"]
            if self.sim.physics.can_stand(b.x, b.z, b.y, 0.25) and self.B.here(bid, b.x, b.y, b.z):
                break
        at = F.Flats.spot(Spot(self, pid), bid, "chair")
        yes, own = self.answer(pid, "place", b=bid, good="furniture:chair:simple", buy=True, op="h1", **at)
        self.assertTrue(yes, own)
        it = self.sim.slots.items[own]
        self.assertEqual(it["y"], h["levels"][0]["y"], "on the hill the chair is used where it stands")
        before = {i: json.dumps(self.B.buildings[i], sort_keys=True) for i in OWNERS}
        Plots.make(json.loads(json.dumps(self.sim.to_state())))
        Plots.people()
        for i, was in before.items():
            self.assertEqual(self.m.state_of(i), "built")
            self.assertEqual(json.dumps(self.B.buildings[i], sort_keys=True), was)
            self.stands(i, PLANS[i][0])
        self.assertIn(own, [f["id"] for f in self.B.buildings[bid]["furniture"]])

    def test_5_fence(self) -> None:
        """Nobody walks onto a building site, on the slope neither: from every side the fence holds, and it is gone afterwards."""
        m, ph = self.m, self.sim.physics
        bid = next(b["id"] for b in self.sim.world["buildings"] if b.get("plot") and m.state_of(b["id"]) == "plot" and b.get("y", 0) > 0.5)
        x0, z0, x1, z1 = m.bounds(bid)
        inside = [m._world(bid, lx, lz) for lx, lz in (((x0 + x1) / 2, z1 - 0.1), (x0 + 0.1, (z0 + z1) / 2), (x1 - 0.1, (z0 + z1) / 2), ((x0 + x1) / 2, z0 + 0.1))]
        can = lambda: [ph.can_stand(x, z, ph.height(x, z), 0.3) for x, z in inside]
        self.assertTrue(any(can()), "a plot without a site is open ground")
        m.states[bid] = {"state": "construction", "progress": 0.1, "work": 0, "need": 10}
        m._place(bid)
        self.assertEqual(can(), [False] * 4)
        m.states[bid] = {"state": "plot", "progress": 0.0}
        m._place(bid)
        self.assertTrue(any(can()))

    def test_3b_sale(self) -> None:
        """The finished house goes to another player, the city and the governor in between, with its design and its furniture."""
        bid, was, est, city = "house_323", OWNERS["house_323"], self.sim.estate, self.eco.city
        self.eco.transfer("world", f"p:{BOSS + 9}", 200000, "проверка")
        b = self.sim.players[BOSS + 9] = PlayerBody(BOSS + 9, 0.0, 0.0, 40.0, name="Покупатель")
        b.online = True
        design, things = self.B.row(bid)["design"], [f["id"] for f in self.B.buildings[bid]["furniture"]]
        self.assertEqual(est.units[bid]["m2"], round(self.B.buildings[bid]["w"] * self.B.buildings[bid]["d"] * self.B.buildings[bid]["floors_count"]))
        est.s.edit("props", bid, bought=est.s.get("props", bid)["bought"] - 30 * 48 * 3600)
        lo, hi = est.listing_range(bid)
        plot = next(u for u in est.units if u.startswith("house_") and est.kind(u) == "plot" and est.units[u]["district"] == est.units[bid]["district"])
        self.assertGreater(est.value(bid), est.value(plot), "a house is worth more than the empty plot")
        self.assertTrue(est.offer(was, bid, lo), "offered")
        r = est.buy(BOSS + 9, bid)
        self.assertTrue(r, r)
        app = next(a for a in city.s.rows("apps") if a["status"] == "wait" and a["data"].get("unit") == bid)
        self.assertEqual(est.owner_of(bid), f"p:{was}", "the governor decides first")
        city.handle(BOSS, {"type": "city", "cmd": "approve", "id": app["id"]})
        self.assertEqual(est.owner_of(bid), f"p:{BOSS + 9}")
        self.assertEqual(self.B.row(bid)["design"], design)
        self.assertEqual([f["id"] for f in self.B.buildings[bid]["furniture"]], things)
        bed = self.sim.slots.items[bid + "/bed_main"]
        for p in (BOSS + 9, was):
            self.sim.players[p].x, self.sim.players[p].y, self.sim.players[p].z = bed["x"], bed["y"], bed["z"]
        self.assertTrue(self.say(BOSS + 9, "may", b=bid)[0]["yes"])
        self.assertNotEqual(self.sim.homes.place_of(was), bid, "the seller has a flat again")
        self.assertFalse(self.say(was, "may", b=bid)[0]["yes"])

    def test_4_old_save(self) -> None:
        """A plot bought before this version is called plot_NNN in the save; owner and waiting request are kept."""
        est, city = self.sim.estate, self.eco.city
        free = [b for b in self.sim.world["buildings"] if b.get("plot") and not est.s.get("props", b["id"])][:2]
        a, c = free
        est.s.put("props", a["plot"], {"id": a["plot"], "owner": "p:1", "name": "", "basis": 5000, "spent": 0, "bought": 0, "lived": False, "listing": None})
        est.s.put("held", c["plot"], {"id": c["plot"], "who": "p:1", "act": "buy"})
        city.s.put("apps", "9999", {"id": "9999", "who": "p:1", "status": "wait", "data": {"unit": c["plot"], "act": "buy", "building": c["plot"]}})
        self.B._old_plots()
        self.assertEqual(est.s.get("props", a["id"])["owner"], "p:1")
        self.assertEqual(est.s.get("held", c["id"])["id"], c["id"])
        self.assertEqual(city.s.get("apps", "9999")["data"]["unit"], c["id"])
        self.assertFalse(est.s.get("props", a["plot"]) or est.s.get("held", c["plot"]))
        self.assertEqual(est.kind(a["id"]), "plot")


class Spot:
    """Lends Flats.spot the player of this test."""
    def __init__(self, t: Plots, pid: int) -> None:
        self.B, self.fail, self._t, self._pid = t.B, t.fail, t, pid

    def say(self, _: int, cmd: str, **k) -> list:
        return self._t.say(self._pid, cmd, **k)


if __name__ == "__main__":
    unittest.main()
