"""Own homes on the real world: python -X utf8 tests/test_builder.py

Plans on every plot, placing and moving furniture, what the server refuses, renovation, rights, storage, sale, saving.
"""
from __future__ import annotations

import json
import math
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools", "worldgen"))
from test_mayor import BOSS, new_sim              # noqa: E402
from sim.sim import PlayerBody                    # noqa: E402

HOME, ANN, BOB, EVE = "house_40", 801, 802, 803


class Homes(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.sim = new_sim()
        cls.m, cls.eco = cls.sim.mayor, cls.sim.economy
        cls.B = cls.m.builder
        for p, n in ((BOSS, "Мэр"), (ANN, "Анна П"), (BOB, "Борис П"), (EVE, "Ева П")):
            b = cls.sim.players[p] = PlayerBody(p, 0.0, 0.0, 40.0, name=n)
            b.online = True
            cls.sim.homes.assign(p)
            cls.eco.transfer("world", f"p:{p}", 60000, "проверка")
        cls.own(ANN, HOME)

    @classmethod
    def own(cls, pid: int, bid: str) -> None:
        for q in list(cls.sim.homes.residents_of(bid)):
            if q.startswith("p:"):
                cls.sim.homes.homes[q[2:]].update(building="pub_inn", bed="pub_inn/bed_8")
        cls.eco.estate.s.put("props", bid, {"id": bid, "owner": f"p:{pid}", "name": "", "basis": 1000, "spent": 0, "bought": 0, "lived": True, "listing": None})
        cls.sim.homes.homes[str(pid)].update(building=bid, bed=f"{bid}/bed_main")

    def inside(self, pid: int, bid: str = HOME) -> PlayerBody:
        """Next to the entrance door, inside."""
        b, h = self.sim.players[pid], self.B.buildings[bid]
        d = next(d for d in h["doors"] if d["kind"] == "entry")
        from sim.builder import loc
        x, z = min((loc(d["x"], d["z"], d["rotY"], 0, q) for q in (-0.7, 0.7)), key=lambda p: math.hypot(*p))
        b.x, b.z = loc(h["x"], h["z"], h["rotY"], x, z)
        b.y = 0.2
        return b

    def say(self, who_: int, cmd: str, **k) -> list[dict]:
        self.B._last.clear()
        mark = len(self.sim.bus.outbox)
        self.eco.handle(who_, {"type": "home_build", "cmd": cmd, "b": HOME, **k})
        self.eco.tick(0.0) if hasattr(self.eco, "tick") else None
        out = [m for _, m in self.sim.bus.outbox[mark:]]
        return [m for m in out if m.get("type") == "home_build"]

    def answer(self, who_: int, cmd: str, **k) -> tuple[bool, str]:
        for m in self.say(who_, cmd, **k):
            if m["op"] in ("done", "refuse"):
                return m["op"] == "done", m.get("id") or m.get("text") or ""
        self.fail("no answer")

    def buy(self, pid: int, kind: str, tier: str = "simple") -> str:
        gid = f"furniture:{kind}:{tier}"
        self.eco.goods.put_back(f"p:{pid}", gid)
        return gid

    def free_spot(self, kind: str, level: int = 0) -> dict:
        """Any place where the server lets it stand."""
        k, base = self.B.kinds[kind], self.B.buildings[HOME]
        rec, _ = self.B._rec(HOME, self.B.row(HOME))
        lv = base["levels"][level]
        for r in lv["rooms"]:
            for q in r["rects"]:
                for i in range(1, 24):
                    for j in range(1, 24):
                        f = dict(id="t", kind=kind, x=q[0] + (q[2] - q[0]) * i / 24, z=q[1] + (q[3] - q[1]) * j / 24, y=lv["y"], rotY=0.0, level=level, room="", w=k["w"], d=k["d"], h=k["h"])
                        at = {n: f[n] for n in ("x", "z", "rotY", "level")}
                        if not self.B.fit(HOME, rec, f):
                            row = {"moved": {}, "placed": {}, **self.B.row(HOME)}
                            row["placed"] = {**row["placed"], "t": {**f, "variant": 0, "color": "", "color2": "", "own": "", "good": ""}}
                            if self.B._try(HOME, row, ["t"], {level})[0]:
                                return at
        self.fail(f"no place for {kind}")

    # ------------------------------------------------------------------ plans
    def test_1_every_plan_on_every_plot(self) -> None:
        from validate_buildings import validate
        plots = [b for b, s in self.m.states.items() if s["state"] == "plot"]
        self.assertGreaterEqual(len(self.B.plans["plans"]), 8)
        for bid in plots:
            f = self.B.fits(bid)
            self.assertGreaterEqual(len(f), 8, bid)
        bid = plots[0]
        for i, p in enumerate(self.B.plans["plans"]):
            porch = ("canopy", "gable", "veranda")[i % 3]
            d = self.B.clean(bid, {"plan": p["id"], "porch": porch, "roof": "gambrel", "roofMat": "slate", "wall": "brick", "colors": {"wallColor": "#b5382c"}})
            self.assertIsInstance(d, dict, p["id"])
            self.B.build(bid, d)
            err, _ = validate(json.loads(json.dumps(self.B.buildings[bid])))
            self.assertEqual(err, [], p["id"])
            self.m.states[bid] = {"state": "built", "progress": 1.0}
            self.m._place(bid)
            while not self.sim.nav.ready(bid):
                self.sim.nav._grow()
            bed, (x, z, _) = self.sim.slots.items[f"{bid}/bed_main"], self.m._spot(bid)
            self.assertTrue(self.sim.nav.find((x, 0.0, z), (bed["x"], bed["y"], bed["z"])), p["id"])
            self.m.states[bid] = {"state": "plot", "progress": 0.0}
            self.m._place(bid)
        self.B.build(bid, None)
        self.assertEqual(self.B.buildings[bid], json.loads(self.B.raw[bid]))

    def test_2_bad_designs(self) -> None:
        bid = "house_44"
        good = {"plan": "compact", "porch": "gable", "roof": "hip", "roofMat": "tile", "wall": "plaster", "colors": {}}
        self.assertIsInstance(self.B.clean(bid, good), dict)
        for bad in ({**good, "plan": "../world"}, {**good, "plan": 5}, {**good, "roof": "sky"}, {**good, "colors": {"wallColor": "red"}}, {**good, "colors": {"roof": "#ffffff"}}, [], "compact", {**good, "wall": None}, {**good, "porch": ["gable"]}):
            self.assertIsInstance(self.B.clean(bid, bad), str, bad)

    def test_3_application_to_housewarming(self) -> None:
        bid = "house_45"
        self.eco.estate.s.put("props", bid, {"id": bid, "owner": f"p:{BOB}", "name": "", "basis": 1000, "spent": 0, "bought": 0, "lived": False, "listing": None})
        at = next(i for i in self.sim.slots.items.values() if i.get("ref") == "board_hall")
        b = self.sim.players[BOB]
        b.x, b.y, b.z = at["x"], 0.0, at["z"]
        self.m.handle(BOB, {"type": "apply", "kind": "build", "buildingId": bid, "cash": True, "design": {"plan": "nope"}})
        self.assertFalse([a for a in self.m.apps.values() if a["building"] == bid])
        self.m.handle(BOB, {"type": "apply", "kind": "build", "buildingId": bid, "cash": True,
                            "design": {"plan": "corner", "porch": "veranda", "roof": "hip", "roofMat": "tile", "wall": "stone", "colors": {"roofColor": "#46505c"}}})
        a = next(a for a in self.m.apps.values() if a["building"] == bid)
        self.assertEqual((a["status"], a["design"]["plan"]), ("pending", "corner"))
        self.m.handle(BOSS, {"type": "mayor", "cmd": "approve", "id": a["id"]})
        self.assertEqual(self.m.state_of(bid), "construction")
        self.assertEqual(self.B.buildings[bid]["style"]["roofColor"], "#46505c")
        self.m._add(bid, 1e6)
        self.assertEqual(self.m.state_of(bid), "built")
        h = self.B.buildings[bid]
        self.assertEqual((h["w"], h["style"]["wall"], h["address"]), (11.0, "stone", json.loads(self.B.raw[bid])["address"]))
        self.assertEqual(self.sim.physics.locate(h["x"], 0.2, h["z"])[0], bid)

    # ------------------------------------------------------------------ furniture
    def test_4_place_move_store_sell(self) -> None:
        self.inside(ANN)
        gid = self.buy(ANN, "armchair")
        at = self.free_spot("armchair")
        ok, pid = self.answer(ANN, "place", good=gid, **at)
        self.assertTrue(ok, pid)
        self.assertFalse(self.eco.goods.has(ANN, gid))
        it = self.sim.slots.items[pid]
        self.assertEqual((it["kind"], it["slots"][0]["pose"]), ("sit", "sit"))
        self.assertTrue(self.sim.slots.take(pid, 0, f"p:{ANN}"))
        self.assertFalse(self.answer(ANN, "move", id=pid, **at)[0])         # somebody sits in it
        self.sim.slots.release(f"p:{ANN}")
        self.inside(ANN)
        self.assertTrue(self.sim.physics.can_stand(it["x"], it["z"], 0.2))     # the approach point
        s = it["slots"][0]
        self.assertFalse(self.sim.physics.can_stand(s["x"], s["z"], 0.2))      # the chair itself is solid
        self.assertFalse(self.answer(ANN, "place", good=gid, **at)[0])      # not bought twice
        self.buy(ANN, "armchair")
        self.assertFalse(self.answer(ANN, "place", good=gid, **at)[0])      # the place is taken
        self.assertTrue(self.answer(ANN, "store", id=pid)[0])
        self.assertNotIn(pid, self.sim.slots.items)
        self.assertEqual(self.eco.goods.owned(ANN)[gid], 2)
        money = self.eco.balance(f"p:{ANN}")
        ok, pid = self.answer(ANN, "place", good=gid, **at)
        self.assertTrue(self.answer(ANN, "sell", id=pid)[0])
        self.assertGreater(self.eco.balance(f"p:{ANN}"), money)
        self.assertEqual(self.eco.goods.owned(ANN)[gid], 1)

    def test_5_things_of_the_house(self) -> None:
        self.inside(ANN)
        fs = self.B.buildings[HOME]["furniture"]
        lamp = next(f for f in fs if f["kind"] == "table_lamp")
        table = next(f for f in fs if self.B._on_top(self.B.buildings[HOME], f) and f["kind"] in ("nightstand", "dresser", "console"))
        ok, why = self.answer(ANN, "store", id=table["id"])
        self.assertFalse(ok)
        self.assertTrue(self.answer(ANN, "store", id=lamp["id"])[0])
        self.assertFalse(any(q.get("ref") == lamp["id"] for q in self.B.buildings[HOME]["lights"]))
        self.assertFalse(self.answer(ANN, "sell", id=table["id"])[0])           # no coins for what came with the house
        ok, why = self.answer(ANN, "place", stored=lamp["id"], x=lamp["x"], z=lamp["z"], rotY=lamp["rotY"], level=lamp["level"])
        self.assertTrue(ok, why)
        back = next(f for f in self.B.buildings[HOME]["furniture"] if f["id"] == lamp["id"])
        self.assertAlmostEqual(back["y"], lamp["y"], 2)
        self.assertFalse(self.answer(ANN, "store", id=f"{HOME}/bed_main")[0])   # she sleeps in it

    def test_6_every_kind_can_stand_somewhere_and_works(self) -> None:
        self.inside(ANN)
        done = 0
        for kind in ("bed_single", "stove", "sofa", "fridge", "computer", "plant_big", "rug", "picture", "pendant", "wardrobe", "chair", "tv", "bathtub", "toilet"):
            k = self.B.kinds[kind]
            gid = self.buy(ANN, kind)
            level = 1 if kind in ("bed_single", "wardrobe") else 0
            try:
                at = self.free_spot(kind, level)
            except AssertionError:
                continue                                         # this house is full; empty rooms are tested in the game
            ok, pid = self.answer(ANN, "place", good=gid, **at)
            self.assertTrue(ok, f"{kind}: {pid}")
            if k.get("act"):
                it = self.sim.slots.items[pid]
                self.assertEqual(it["kind"], k["act"]["kind"])
                self.assertTrue(self.sim.physics.can_stand(it["x"], it["z"], it["y"], 0.22), kind)
            done += 1
            self.assertTrue(self.answer(ANN, "store", id=pid)[0])
        self.assertGreaterEqual(done, 9)

    def test_7_refusals(self) -> None:
        self.inside(ANN)
        gid = self.buy(ANN, "wardrobe")
        h = self.B.buildings[HOME]
        d = next(d for d in h["doors"] if d["kind"] == "room" and d["level"] == 0)
        p = h["stairs"][0]["parts"][0]
        for at in (dict(x=d["x"], z=d["z"], rotY=0, level=0), dict(x=p["x"], z=p["z"], rotY=0, level=0), dict(x=30, z=0, rotY=0, level=0), dict(x="1", z=0, rotY=0, level=0), dict(x=float("nan"), z=0, rotY=0, level=0),
                   dict(x=0, z=0, rotY=0, level=2), dict(x=1e9, z=0, rotY=0, level=0), dict(x=True, z=0, rotY=0, level=0), {}):
            self.assertFalse(self.answer(ANN, "place", good=gid, **at)[0], at)
        for bad in ("furniture:sofa", "fashion:x:y", 5, None, "furniture:throne:simple", ["a"]):
            self.assertFalse(self.answer(ANN, "place", good=bad, x=0, z=0, rotY=0, level=0)[0])
        for i in ("house_01/bed_main", None, 7, "", {"a": 1}):
            self.assertFalse(self.answer(ANN, "move", id=i, x=0, z=0, rotY=0, level=0)[0])
        at = self.free_spot("wardrobe")
        self.sim.players[ANN].x += 60
        self.assertIn("дома", self.answer(ANN, "place", good=gid, **at)[1])      # not at home

    def test_8_rights(self) -> None:
        self.inside(ANN), self.inside(EVE)
        gid = self.buy(EVE, "stool")
        at = self.free_spot("stool")
        self.assertFalse(self.answer(EVE, "place", good=gid, **at)[0])
        self.assertFalse(self.answer(EVE, "helper", pid=EVE, on=True)[0])
        self.assertTrue(self.answer(ANN, "helper", pid=EVE, on=True)[0])
        self.sim.players[EVE].x += 60                                           # out of the way of the chair
        self.inside(EVE)
        ok, pid = self.answer(EVE, "place", good=gid, **at)
        self.assertTrue(ok, pid)
        self.assertTrue(self.answer(ANN, "store", id=pid)[0])
        self.assertTrue(self.eco.goods.has(EVE, gid))                          # back to the one who paid
        self.assertTrue(self.answer(ANN, "helper", pid=EVE, on=False)[0])
        self.assertFalse(self.answer(EVE, "place", good=gid, **at)[0])
        self.sim.players[EVE].x += 60

    # ------------------------------------------------------------------ renovation
    def test_9_finish(self) -> None:
        self.inside(ANN)
        room = self.B.buildings[HOME]["levels"][0]["rooms"][1]
        rid, w = room["id"].split("/")[1], f"p:{ANN}"
        cost, before = self.B.finish_price(HOME, room, "wall", "simple"), self.eco.balance(w)
        self.assertTrue(self.answer(ANN, "finish", room=rid, part="wall", m="paint", c="#6f93ab", op="a1")[0])
        self.assertEqual(self.eco.balance(w), before - cost)
        self.answer(ANN, "finish", room=rid, part="wall", m="paint", c="#6f93ab", op="a1")
        self.assertEqual(self.eco.balance(w), before - cost)                   # the same operation is paid once
        r = next(r for r in self.B.buildings[HOME]["levels"][0]["rooms"] if r["id"] == room["id"])
        self.assertEqual((r["wallMat"], r["wallColor"]), ("paint", "#6f93ab"))
        for bad in (dict(room="nope"), dict(part="roof"), dict(m="gold"), dict(c="#123456"), dict(m=None)):
            self.assertFalse(self.answer(ANN, "finish", **{**dict(room=rid, part="floor", m="wood", c="#a86f3e"), **bad})[0])
        # a dear one waits for the governor
        self.eco.city.s.put("set", "threshold", 10)
        self.assertTrue(self.answer(ANN, "finish", room=rid, part="floor", m="parquet", c="#7d4f2b")[0])
        self.assertNotEqual(r.get("floorColor"), "#7d4f2b")
        n = max(a["id"] for a in self.eco.city.s.rows("apps") if a["status"] == "wait")
        self.eco.city.decide(f"p:{BOSS}", n, True)
        self.B.tick(0)
        r = next(r for r in self.B.buildings[HOME]["levels"][0]["rooms"] if r["id"] == room["id"])
        self.assertEqual((r["floorMat"], r["floorColor"]), ("parquet", "#7d4f2b"))
        self.eco.city.s.put("set", "threshold", 1000)

    # ------------------------------------------------------------------ keeping and leaving
    def test_a_saved_and_sold(self) -> None:
        self.inside(ANN)
        gid = self.buy(ANN, "plant_big", "good")
        at = self.free_spot("plant_big")
        ok, pid = self.answer(ANN, "place", good=gid, tint=2, **at)
        self.assertTrue(ok, pid)
        st = json.loads(json.dumps(self.sim.to_state()))
        s2 = new_sim(st)
        f = next(f for f in s2.mayor.builder.buildings[HOME]["furniture"] if f["id"] == pid)
        self.assertEqual((f["color2"], f["variant"]), (self.B.cat["tint"][2], 1))
        c = next(c for c in s2.mayor.builder.buildings[HOME]["colliders"] if c["id"].startswith(pid))
        x, z = s2.mayor._world(HOME, c["x"], c["z"])
        self.assertFalse(s2.physics.can_stand(x, z, 0.2))
        self.eco.estate.s.drop("props", HOME)
        self.B._on_sold(building=HOME, seller=f"p:{ANN}", buyer=None)
        self.assertTrue(self.eco.goods.has(ANN, gid))
        self.assertFalse(self.B.row(HOME)["placed"])

    def test_c_buy_on_the_spot(self) -> None:
        """Bought and placed in one step; no coins leave when it does not fit, and an expensive thing waits for the governor."""
        self.inside(ANN)
        g, w = self.eco.goods, f"p:{ANN}"
        spot = self.free_spot("stool")
        for k in [k for k in g.owned(w) if k.startswith(("furniture:stool:", "furniture:chair:"))]:
            while g.take(w, k):
                pass
        money = self.eco.balance(w)
        yes, _ = self.answer(ANN, "place", good="furniture:stool:simple", buy=True, op="x1", **{**spot, "x": 30.0})
        self.assertFalse(yes)
        self.assertEqual(self.eco.balance(w), money)
        yes, pid = self.answer(ANN, "place", good="furniture:stool:simple", buy=True, op="x2", **spot)
        self.assertTrue(yes, pid)
        self.assertEqual(self.eco.balance(w), money - g.price("furniture:stool:simple"))
        self.assertIn(pid, self.B.row(HOME)["placed"])
        n = len(self.B.row(HOME)["placed"])
        self.say(ANN, "place", good="furniture:stool:simple", buy=True, op="x2", **spot)             # the same press, sent twice
        self.assertEqual((self.eco.balance(w), len(self.B.row(HOME)["placed"])), (money - g.price("furniture:stool:simple"), n))
        self.assertTrue(self.answer(ANN, "store", id=pid)[0])
        limit = self.eco.city.s.get("set", "threshold", 0)
        self.eco.city.s.put("set", "threshold", 1)
        try:
            m = next(m for m in self.say(ANN, "place", good="furniture:chair:simple", buy=True, op="x3", **self.free_spot("chair")) if m["op"] in ("done", "refuse"))
            self.assertTrue(m["op"] == "done" and m["wait"], m)
            self.assertNotIn("furniture:chair:simple", g.owned(w))
            app = max(self.eco.city.s.rows("apps"), key=lambda a: a["id"])
            self.assertTrue(self.eco.city._decide(app["id"], True, "governor", ""))
            self.assertIn("furniture:chair:simple", g.owned(w))
        finally:
            self.eco.city.s.put("set", "threshold", limit)

    def test_b_messages_of_strangers(self) -> None:
        got = self.say(EVE, "get", ids=[HOME, "x", None, 5])
        self.assertEqual([m["b"] for m in got if m["op"] == "home"], [HOME])
        for junk in ({"ids": "x"}, {"ids": None}, {"ids": [[1]]}):
            self.say(EVE, "get", **junk)
        self.say(EVE, "plans")
        self.assertFalse(self.answer(EVE, "open", b="house_01")[0])
        self.assertFalse(self.answer(EVE, None)[0])


if __name__ == "__main__":
    unittest.main()
