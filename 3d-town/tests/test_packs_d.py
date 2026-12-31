"""Pack D: work, mysteries, adventures, coop. Run: python tests/test_packs_d.py [file stem | scenario id ...]   (no arguments: the whole pack)"""
import sys

from scenario_bot import Q, check_pack


def test_pack():
    s = check_pack("d")
    n = sum(t.startswith("d_") for t in Q.TEMPLATES)
    assert n >= 130, n
    assert min(s["choice"], s["coop"]) >= 0.15 * n and min(s["cond"], s["chain"]) >= 0.1 * n - 1, s


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    a = sys.argv[1:]
    if a:
        check_pack("d", only=[t for t, d in Q.TEMPLATES.items() if t in a or d["mod"].rpartition(".")[2] in a])
    else:
        test_pack()
