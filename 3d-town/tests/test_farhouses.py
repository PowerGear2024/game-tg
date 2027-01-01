"""shared/farhouses.json (distant view of ordinary houses) fits the world and the plans it was made from. Run: python tests/test_farhouses.py"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools", "worldgen"))
import farhouses  # noqa: E402


def test_up_to_date():
    with open(farhouses.OUT, encoding="utf8") as f:
        assert f.read() == farhouses.make(), "run python -X utf8 tools/worldgen/farhouses.py"


def test_every_house_has_a_shape():
    with open(farhouses.OUT, encoding="utf8") as f:
        d = json.load(f)
    far = [r[9] for r in farhouses.load("world", "index.json")["far"] if r[9].startswith(("house_", "pub_"))]
    assert not [i for i in far if d["of"].get(i, [None])[0] not in d["shapes"]]
    assert {p["building"] for p in farhouses.load("world", "index.json")["plots"]} == set(d["plots"])


if __name__ == "__main__":
    test_up_to_date()
    test_every_house_has_a_shape()
    print("ok")
