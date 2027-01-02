"""Tests for the 1:1 Real-Scale Kharkiv district dataset, Physics.real_zone mirror, and Actions.on_travel."""
from __future__ import annotations

import json
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "backend"))

from world.physics import Physics


class Real1to1Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.path = os.path.join(ROOT, "shared", "kharkiv_real_1to1.json")
        with open(cls.path, encoding="utf-8") as f:
            cls.data = json.load(f)

    def test_dataset_integrity(self) -> None:
        meta = self.data["meta"]
        self.assertGreaterEqual(meta["bounds"][0], 1800)
        self.assertGreaterEqual(len(self.data["buildings"]), 2500)
        self.assertEqual(len(self.data["landmarks3d"]), 9)
        self.assertGreater(len(self.data["roads"]), 2000)
        self.assertGreater(len(self.data["rivers"]), 150)
        self.assertGreater(len(self.data["parks"]), 120)
        self.assertGreaterEqual(len(self.data["metro"]), 25)
        self.assertGreater(len(self.data["trees"]), 500)
        self.assertLess(os.path.getsize(self.path), 2_000_000)

        ids = {lm["id"] for lm in meta["landmarks"]}
        for required in ("real_center", "lm_derzhprom", "lm_karazin", "lm_mirror", "lm_blagovest", "lm_uspen", "lm_station"):
            self.assertIn(required, ids)

    def test_physics_real_zone_walkable(self) -> None:
        meta = self.data["meta"]
        ph = Physics({"realZone": meta})
        sx, sy, sz = meta["spawn"]["x"], meta["spawn"]["y"], meta["spawn"]["z"]
        self.assertEqual(ph.terrain(sx, sz), sy)
        self.assertIsNone(ph.terrain(1500.0, 0.0))

        nx, ny, nz, _ = ph.move(sx, sy, sz, 4.0, 2.0)
        self.assertAlmostEqual(nx, sx + 4.0, places=2)
        self.assertAlmostEqual(nz, sz + 2.0, places=2)
        self.assertAlmostEqual(ny, sy, places=2)

        # Colliders inside real zone block walking
        ph.add_area({"id": "kr:test", "colliders": [{"id": "c1", "t": "b", "x": sx + 10.0, "z": sz, "hw": 3.0, "hd": 3.0, "rotY": 0, "y0": -1, "y1": 10, "tag": "house"}]})
        bx, _, _, _ = ph.move(sx + 6.0, sy, sz, 4.0, 0.0)
        self.assertLess(bx, sx + 7.2)
        ph.drop_area("kr:test")

    def test_on_travel_handler(self) -> None:
        import types
        from sim.actions import Actions

        meta = self.data["meta"]
        ph = Physics({"realZone": meta})
        sent: list[dict] = []

        class FakeCtl:
            def __init__(self) -> None:
                self.budget = 10.0
                self.budget_t = 0.0
                self.settle = 0.0

        class FakeBody:
            def __init__(self) -> None:
                self.pid = 1
                self.x = 470.0
                self.y = 6.0
                self.z = -72.0
                self.rot = 0.0
                self.slot = None
                self.location = None

        fake = types.SimpleNamespace(
            server=types.SimpleNamespace(real_zone=meta),
            physics=ph,
            homes=types.SimpleNamespace(home_of=lambda _pid: None),
            _loc=lambda _b: (None, 0, None),
            correct=lambda _pid, b: sent.append({"pos": [b.x, b.y, b.z]}),
            toast=lambda _pid, msg, kind="info": sent.append({"toast": msg, "kind": kind}),
            stand_up=lambda *_a: None,
        )
        ctl, body = FakeCtl(), FakeBody()
        sess = types.SimpleNamespace(pid=1, lang="uk")

        Actions.on_travel(fake, sess, ctl, body, {"to": "lm_derzhprom"})
        lm = next(x for x in meta["landmarks"] if x["id"] == "lm_derzhprom")
        self.assertAlmostEqual(body.x, lm["sx"], places=1)
        self.assertAlmostEqual(body.z, lm["sz"], places=1)
        self.assertAlmostEqual(body.y, meta["y"], places=1)
        self.assertEqual(ctl.budget, 0.0)

        Actions.on_travel(fake, sess, ctl, body, {"to": "city"})
        self.assertAlmostEqual(body.x, 470.0, places=1)
        self.assertAlmostEqual(body.z, -72.0, places=1)
        self.assertTrue(len(sent) >= 4)


if __name__ == "__main__":
    unittest.main()
