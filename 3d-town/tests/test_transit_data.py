"""Check transit data before the expensive city navigation build."""
import json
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


if __name__ == "__main__":
    unittest.main(verbosity=2)
