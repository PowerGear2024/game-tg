"""A newcomer picks the district of the first flat (CONTRACT §17)."""
import unittest
import test_governor_home as base


class District(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.s = base.make()
        cls.e = cls.s.estate

    def test_1_list(self):
        rows = self.e.start_quarters()
        self.assertGreaterEqual(len(rows), 6)
        self.assertTrue(all(r["id"] and r["free"] > 0 for r in rows))
        self.assertEqual([r["free"] for r in rows], sorted((r["free"] for r in rows), reverse=True))

    def test_2_wish_is_kept(self):
        for n, q in enumerate(r["id"] for r in self.e.start_quarters()):
            who = f"p:{9100 + n}"
            self.e.wish[who] = q
            u = self.e.starter_unit(who)
            self.assertEqual(self.e.quarter_of(u["building"]), q)
            self.assertNotIn(who, self.e.wish)

    def test_3_unknown_district_still_gives_a_flat(self):
        self.e.wish["p:9200"] = "Луна"
        self.assertIsNotNone(self.e.starter_unit("p:9200"))
        self.assertIsNotNone(self.e.starter_unit("p:9201"))


if __name__ == "__main__":
    unittest.main()
