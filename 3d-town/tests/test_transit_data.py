"""Check transit data before the expensive city navigation build."""
import json
import math
from pathlib import Path
import unittest


WORLD = Path(__file__).resolve().parents[1] / "shared" / "world" / "index.json"


class TransitData(unittest.TestCase):
    def test_stop_ids_and_route_connectivity(self):
        positions = {}
        for route in json.loads(WORLD.read_text(encoding="utf8"))["transit"]:
            with self.subTest(route=route["id"]):
                stops = route["stops"]
                ids = [stop.get("id") for stop in stops]
                self.assertTrue(all(isinstance(sid, str) and sid for sid in ids), ids)
                self.assertEqual(len(ids), len(set(ids)))
                for stop in stops:
                    pos = (stop["x"], stop.get("y", 0), stop["z"])
                    self.assertEqual(positions.setdefault(stop["id"], pos), pos)
                edges = {i: set() for i in range(len(stops))}
                for leg in route["legs"]:
                    self.assertIn(len(leg), (3, 4), leg)
                    a, b, seconds, *oneway = leg
                    self.assertIn(a, edges)
                    self.assertIn(b, edges)
                    self.assertNotEqual(a, b)
                    self.assertGreater(seconds, 0)
                    edges[a].add(b)
                    if not (oneway and oneway[0]):
                        edges[b].add(a)
                for start in edges:
                    reached, todo = {start}, [start]
                    while todo:
                        new = edges[todo.pop()] - reached
                        reached.update(new)
                        todo.extend(new)
                    self.assertEqual(reached, set(edges), (route["id"], start))


    def test_streets_and_rails_are_free(self):
        """No tree, lamp or bin stands on the carriageway or on the rails, no tree on a path."""
        world = json.loads(WORLD.read_text(encoding="utf8"))
        grid = {}
        ways = [(r["points"] + ([r["points"][0]] if r.get("closed") else []), r["width"] / 2, r.get("surface")) for r in world["roads"]]
        ways += [(t["path"], 2.9, "rails") for t in world["transit"] if t["kind"] in ("tram", "trolley")]
        for points, half, kind in ways:
            for a, b in zip(points, points[1:]):
                for i in range(int(min(a[0], b[0]) - half) // 20, int(max(a[0], b[0]) + half) // 20 + 1):
                    for j in range(int(min(a[1], b[1]) - half) // 20, int(max(a[1], b[1]) + half) // 20 + 1):
                        grid.setdefault((i, j), []).append((a, b, half, kind))

        def depth(x, z, kinds):
            best = 0.0
            for a, b, half, kind in grid.get((int(x // 20), int(z // 20)), ()):
                if kinds is None or kind in kinds:
                    dx, dz = b[0] - a[0], b[1] - a[1]
                    u = max(0.0, min(1.0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz or 1e-9)))
                    best = max(best, half - math.hypot(a[0] + u * dx - x, a[1] + u * dz - z))
            return best
        bad = []
        for path in WORLD.parent.glob("c_*.json"):
            chunk = json.loads(path.read_text(encoding="utf8"))
            bad += [(t["id"], t["x"], t["z"]) for t in chunk.get("trees", ()) if depth(t["x"], t["z"], None) > 0.3]
            bad += [(p["id"], p["x"], p["z"]) for p in chunk.get("props", ()) if p["kind"].startswith(("lamp", "bin", "bench", "tram_stop", "bus_stop")) and depth(p["x"], p["z"], ("asphalt", "rails")) > 0.6]
        self.assertEqual(bad, [])

if __name__ == "__main__":
    unittest.main(verbosity=2)
