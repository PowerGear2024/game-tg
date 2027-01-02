"""The real centre and its switch TOWN_CENTER (backend/center.py): python tests/test_center.py"""
import json
import os
import shutil
import sys
import tempfile
import unittest
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "backend"))
import center  # noqa: E402

SHARED = os.path.join(ROOT, "shared")
FILES = ["index.json", "arch/a.json", "old.json"]


class Switch(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="town-center-")
        self.addCleanup(shutil.rmtree, self.tmp, True)
        old = os.environ.get("TOWN_CENTER")
        self.addCleanup(lambda: os.environ.pop("TOWN_CENTER", None) if old is None else os.environ.update(TOWN_CENTER=old))
        self.shared, self.cache = os.path.join(self.tmp, "shared"), os.path.join(self.tmp, "c")
        os.makedirs(os.path.join(self.shared, "world", "arch"))
        for name, text in (("index.json", "{}\n"), ("arch/a.json", "[1]\r\n"), ("old.json", "1")):
            with open(os.path.join(self.shared, "world", name), "w", newline="") as f:
                f.write(text)
        self.pack({"index.json": '{"new":1}', "c_9_9.json": "[]"})

    def pack(self, files, **about):
        with zipfile.ZipFile(os.path.join(self.shared, "center.zip"), "w") as z:
            z.writestr("center.json", json.dumps({"files": FILES, "base": center.stamp(os.path.join(self.shared, "world"), FILES), "rev": "1", "gone": ["old.json"], **about}))
            for k, v in files.items():
                z.writestr(k, v)

    def go(self, on="1"):
        os.environ["TOWN_CENTER"] = on
        return center.folder(self.shared, self.cache)

    def test_off(self):
        os.environ.pop("TOWN_CENTER", None)
        self.assertEqual(center.folder(self.shared, self.cache), os.path.join(self.shared, "world"))
        self.assertEqual(self.go("0"), os.path.join(self.shared, "world"))
        self.assertFalse(os.path.exists(self.cache))

    def test_on(self):
        self.assertEqual(self.go(), self.cache)
        self.assertEqual({f for f in os.listdir(self.cache)}, {"index.json", "c_9_9.json", "arch", "center.done"})
        with open(os.path.join(self.cache, "index.json")) as f:
            self.assertEqual(json.load(f), {"new": 1})
        with open(os.path.join(self.shared, "world", "index.json")) as f:
            self.assertEqual(json.load(f), {}, "shared/world itself stays as it is")

    def test_stray_files_do_not_count(self):
        """A file git does not know must not keep the centre off on another computer, and is not taken over."""
        with open(os.path.join(self.shared, "world", "area_trial.json"), "w") as f:
            f.write("{}")
        self.assertEqual(self.go(), self.cache)
        self.assertFalse(os.path.exists(os.path.join(self.cache, "area_trial.json")))

    def test_new_archive_replaces_the_folder(self):
        self.go()
        self.pack({"index.json": '{"new":2}'}, rev="2")
        self.go()
        self.assertFalse(os.path.exists(os.path.join(self.cache, "c_9_9.json")))

    def test_half_written_folder_is_made_again(self):
        self.go()
        os.remove(os.path.join(self.cache, "center.done"))
        os.remove(os.path.join(self.cache, "index.json"))
        self.assertEqual(self.go(), self.cache)
        self.assertTrue(os.path.exists(os.path.join(self.cache, "index.json")))

    def test_falls_back_to_the_town(self):
        plain = os.path.join(self.shared, "world")
        self.pack({}, base="another")
        self.assertEqual(self.go(), plain)
        with open(os.path.join(self.shared, "center.zip"), "wb") as f:
            f.write(b"broken")
        self.assertEqual(self.go(), plain)
        os.remove(os.path.join(self.shared, "center.zip"))
        self.assertEqual(self.go(), plain)

    def test_archive_fits_this_town(self):
        with zipfile.ZipFile(os.path.join(SHARED, "center.zip")) as z:
            self.assertIsNone(z.testzip())
            about, names = json.loads(z.read("center.json")), set(z.namelist())
        self.assertEqual(about["base"], center.stamp(os.path.join(SHARED, "world"), about["files"]), "shared/world was changed: build the centre again and run tools/worldgen/real/pack.py")
        self.assertLessEqual({"index.json", "walk.json", "real_people.json", "real_far.json"}, names)
        self.assertFalse([n for n in names if n.startswith(("/", "..")) or "\\" in n])

    def test_metro_goes_to_the_centre(self):
        """Every pavilion of the archive has a station on the line, every station has its sign on the map."""
        from sim import metro
        with zipfile.ZipFile(os.path.join(SHARED, "center.zip")) as z:
            new = [n for n in z.namelist() if n.startswith("c_")]
            doors = [p["params"]["text"] for n in new for p in json.loads(z.read(n)).get("props") or () if p["kind"] == "metro_entrance" and p["id"].startswith("rp")]
            pois = {p["name"] for p in json.loads(z.read("index.json"))["pois"] if p["id"].startswith("poi_mr_")}
        line = [a for a, _ in metro.LINES[0][1]]
        self.assertEqual(sorted(doors), sorted(line[4:]))
        self.assertEqual(len(doors), 5)
        self.assertEqual(pois, {f"Метро «{n}»" for n in doors})


if __name__ == "__main__":
    unittest.main()
