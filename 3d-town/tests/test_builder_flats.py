"""A flat of a block in the big city is furnished and repainted like a house: python -X utf8 tests/test_builder_flats.py"""
from __future__ import annotations

import json
import os
import sys
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import test_builder as T                          # noqa: E402
from test_mayor import PEOPLE                     # noqa: E402
import cityworld                                  # noqa: E402
from sim.sim import PlayerBody, Sim               # noqa: E402
from world import arch                            # noqa: E402
from world.nav import Nav                         # noqa: E402
from world.physics import Physics                 # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ANN, BOB = 801, 802


@unittest.skipUnless(hasattr(Nav, "refit"), "world/nav.py cannot change a single flat yet")
class Flats(unittest.TestCase):
    buy, say, answer = T.Homes.buy, T.Homes.say, T.Homes.answer

    @classmethod
    def setUpClass(cls) -> None:
        cls.make(None)
        for p, n in ((ANN, "Анна П"), (BOB, "Борис П")):
            cls.sim.homes.assign(p)
            cls.eco.transfer("world", f"p:{p}", 60000, "проверка")

    @classmethod
    def make(cls, state: dict | None) -> None:
        solid, town = cityworld.load(os.path.join(ROOT, "shared", "world"))
        ph = Physics(solid)
        cls.sim = Sim(town, ph, Nav(solid, ph), PEOPLE, state)
        cls.eco, cls.B = cls.sim.economy, cls.sim.mayor.builder
        for p, n in ((ANN, "Анна П"), (BOB, "Борис П")):
            b = cls.sim.players[p] = PlayerBody(p, 0.0, 0.0, 0.0, name=n)
            b.online = True

    def home(self, pid: int) -> str:
        return self.sim.homes.place_of(f"p:{pid}")

    def go_in(self, pid: int, bid: str) -> PlayerBody:
        b, d = self.sim.players[pid], self.sim.doors.doors[bid + "/door_flat"]
        rec = self.B.cur(bid)
        hall = next(r for r in rec["levels"][0]["rooms"] if r["type"] == "hall")["rects"][0]
        from sim.builder import loc
        b.x, b.z = loc(rec["x"], rec["z"], rec["rotY"], (hall[0] + hall[2]) / 2, (hall[1] + hall[3]) / 2)
        b.y = d["y"] if "y" in d else rec["levels"][0]["y"]
        self.sim.physics.ground(b.x, b.z, b.y + 0.3)
        return b

    def spot(self, bid: str, kind: str) -> dict:
        k, rec = self.B.kinds[kind], self.B._rec(bid, self.B.row(bid))[0]
        lv = rec["levels"][0]
        for r in lv["rooms"]:
            for q in r["rects"]:
                for i in range(1, 30):
                    for j in range(1, 30):
                        f = dict(id="t", kind=kind, x=q[0] + (q[2] - q[0]) * i / 30, z=q[1] + (q[3] - q[1]) * j / 30, y=lv["y"], rotY=0.0, level=lv["level"], room="", w=k["w"], d=k["d"], h=k["h"])
                        at = {n: f[n] for n in ("x", "z", "rotY", "level")}
                        if not self.B.fit(bid, rec, f) and self.say(ANN, "check", b=bid, good=f"furniture:{kind}:simple", buy=True, n=1, **at)[0]["text"] == "":
                            return at
                        self.B._asked.clear()
        self.fail(f"no place for {kind} in {bid}")

    def test_1_furnish(self) -> None:
        bid = self.home(ANN)
        self.assertTrue(self.B.is_flat(bid), bid)
        self.assertFalse(self.answer(ANN, "place", b=bid, good=self.buy(ANN, "stool"), x=0, z=0, rotY=0, level=0)[0], "she is not at home")
        self.go_in(ANN, bid)
        self.assertTrue(self.say(ANN, "may", b=bid)[0]["yes"])
        edit = next(m for m in self.say(ANN, "open", b=bid) if m["op"] == "edit")
        self.assertGreaterEqual(len(edit["rooms"]), 3)
        at = self.spot(bid, "chair")
        yes, pid = self.answer(ANN, "place", b=bid, good="furniture:chair:simple", buy=True, op="f1", **at)
        self.assertTrue(yes, pid)
        block, no = self.sim.mayor.buildings[bid.split("/")[0]], bid.split("/")[1]
        self.assertIn(pid, [f["id"] for f in block.flat(no, "furniture")])
        self.assertIn(pid, [i.get("ref") for i in self.sim.slots.items.inside(bid)])
        ph, rec = self.sim.physics, self.B.cur(bid)
        self.assertEqual(self.sim.slots.items[pid]["y"], rec["levels"][0]["y"])
        high = next(u for u in self.sim.estate.units if self.B.is_flat(u) and self.sim.estate.units[u]["floor"] == 5)
        base = self.B._flat(high)
        f = {**next(f for f in base["furniture"] if self.B.kinds.get(f["kind"], {}).get("act")), "id": high + "/own_1"}
        self.assertEqual(self.B._act(high, f, [f], None, base["levels"][0]["y"])["y"], base["levels"][0]["y"])
        self.assertGreater(base["levels"][0]["y"], 9)
        from sim.builder import loc
        x, z = loc(rec["x"], rec["z"], rec["rotY"], at["x"], at["z"])
        self.assertFalse(ph.can_stand(x, z, rec["levels"][0]["y"], 0.25), "the chair is solid")
        same = [b for b in self.sim.world["buildings"] if b.get("arch") == "block" and b["type"] == block["type"] and b["id"] != block["id"]]
        self.assertFalse(any(b.get("over") for b in same))
        # an old thing is moved away and back, a stranger may not
        f = next(f for f in rec["furniture"] if f["id"] != pid and self.B.kinds[f["kind"]]["on"] == "floor" and not self.B._on_top(rec, f) and self.answer(ANN, "store", b=bid, id=f["id"])[0])
        self.assertNotIn(f["id"], [q["id"] for q in block.flat(no, "furniture")])
        yes, text = self.answer(ANN, "place", b=bid, stored=f["id"], x=f["x"], z=f["z"], rotY=f["rotY"], level=f["level"])
        self.assertTrue(yes, (f["id"], text))
        self.go_in(BOB, bid)
        self.assertFalse(self.say(BOB, "may", b=bid)[0]["yes"])
        self.assertFalse(self.answer(BOB, "store", b=bid, id=pid)[0])
        # somebody else's flat is the same as before
        self.assertFalse(self.answer(ANN, "store", b=self.home(BOB), id=self.home(BOB) + "/bed_main")[0])

    def test_2_paint_and_save(self) -> None:
        bid = self.home(ANN)
        self.go_in(ANN, bid)
        room = next(r for r in self.B.cur(bid)["levels"][0]["rooms"] if r["type"] == "living")
        yes, text = self.answer(ANN, "finish", b=bid, room=room["id"].split("/")[-1], part="wall", m="brick", c=self.B.cat["wallColors"][2], op="f2")
        self.assertTrue(yes, text)
        wall = lambda: next(r for r in self.sim.mayor.buildings[bid.split("/")[0]].flat(bid.split("/")[1], "rooms") if r["id"] == room["id"])["wallMat"]
        self.assertEqual(wall(), "brick")
        before, state = json.dumps(self.B._over[bid], sort_keys=True), json.loads(json.dumps(self.sim.to_state()))
        Flats.make(state)
        self.assertEqual(json.dumps(Flats.B._over[bid], sort_keys=True), before)
        self.assertEqual(wall(), "brick")

    def test_25_house_of_the_city(self) -> None:
        """A house as before; here physics and the town each hold a record of it."""
        bid = next(b["id"] for b in self.sim.world["buildings"] if b["kind"] == "house" and b.get("initial") in (None, "built") and not self.sim.homes.residents_of(b["id"]))
        self.eco.estate.s.put("props", bid, {"id": bid, "owner": f"p:{ANN}", "name": "", "basis": 1000, "spent": 0, "bought": 0, "lived": True, "listing": None})
        rec = self.B.cur(bid)
        r = next(r for r in rec["levels"][0]["rooms"] if r["type"] == "living")["rects"][0]
        from sim.builder import loc
        b = self.sim.players[ANN]
        for i in range(1, 400):
            b.x, b.z = loc(rec["x"], rec["z"], rec["rotY"], r[0] + (r[2] - r[0]) * (i % 20) / 20, r[1] + (r[3] - r[1]) * (i // 20) / 20)
            b.y = 0.2 + (rec.get("y") or 0.0)
            if self.sim.physics.can_stand(b.x, b.z, b.y, 0.25) and self.B.here(bid, b.x, b.y, b.z):
                break
        self.assertEqual(self.sim.physics.locate(b.x, b.y, b.z)[0], bid)
        at = self.spot(bid, "chair")
        x, z = loc(rec["x"], rec["z"], rec["rotY"], at["x"], at["z"])
        self.assertTrue(self.sim.physics.can_stand(x, z, b.y, 0.05))
        yes, pid = self.answer(ANN, "place", b=bid, good="furniture:chair:simple", buy=True, op="h1", **at)
        self.assertTrue(yes, pid)
        self.assertFalse(self.sim.physics.can_stand(x, z, b.y, 0.25), "the chair is solid")

    def test_3_cost(self) -> None:
        bid = self.home(ANN) or self.home(BOB)
        t = time.perf_counter()
        for _ in range(10):
            self.B._apply(bid)
        ms = (time.perf_counter() - t) * 100
        print(f"one flat applied in {ms:.1f} ms")
        self.assertLess(ms, 60)


if __name__ == "__main__":
    unittest.main()
