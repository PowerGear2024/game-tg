"""Pack C (people): every scenario is played to the end in every branch, and every resident matters. Owner: SCEN_C."""
import ast
import re
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from scenario_bot import ROOT, check_pack, Q                           # noqa: E402

FILES = sorted((ROOT / "backend/sim/packs").glob("c_*.py"))


def scenes():
    """[(id, giver, source)] of every scene in the pack."""
    out = []
    for f in FILES:
        src = f.read_text(encoding="utf8")
        for n in ast.parse(src).body:
            for d in getattr(n, "decorator_list", ()):
                if isinstance(d, ast.Call) and getattr(d.func, "id", "") == "scene":
                    out.append((d.args[0].value, d.args[2].value, ast.get_source_segment(src, n), ast.get_source_segment(src, d)))
    return out


def cast_of(giver, src):
    """The giver and everybody the player deals with in person."""
    who = set(re.findall(r'\b(?:talk|give|choice|quiz|find|lead)\("(\w+)"', src)) & set(Q.RESIDENTS)
    return who | {giver}


def test_size():
    ids = [s[0] for s in scenes()]
    assert len(ids) == len(set(ids)) >= 130, len(ids)
    assert set(ids) <= set(Q.TEMPLATES)


def test_everybody_matters():
    n = Counter(p for _, g, src, _ in scenes() for p in cast_of(g, src))
    few = {i: n[i] for i in Q.RESIDENTS if n[i] < 2}
    assert not few, f"мало историй: {few}"


def test_children():
    """No child is the giver of a night scenario."""
    for tid, g, _, _ in scenes():
        if Q.RESIDENTS[g][1] < 16:
            h = Q.TEMPLATES[tid]["hour"]
            assert h is None or 6 <= h[0] < h[1] <= 21, (tid, h)


def test_mix():
    t = [Q.TEMPLATES[s[0]] for s in scenes()]
    n = len(t)
    assert sum(x["coop"] or x["players"] > 1 for x in t) >= 0.13 * n
    assert sum("choice(" in s[2] for s in scenes()) >= 0.13 * n
    assert sum(bool(x["needs"]) for x in t) >= 0.08 * n
    assert sum(bool(x["season"] or x["weather"] or x["holiday"] or x["snow"] is not None or x["hour"] or x["weekend"] is not None) for x in t) >= 0.1 * n


def test_pack():
    check_pack("c")


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
