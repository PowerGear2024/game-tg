"""Pack B: nature, animals, seasons, New Year. Owner: SCEN_B.

  python tests/test_packs_b.py              the whole pack (what pytest runs)
  python tests/test_packs_b.py farm pets    only these files; seed=11 plays another town"""
import sys

import scenario_bot as bot


def ids(*files):
    return [t for t, d in bot.Q.TEMPLATES.items() if t.startswith("b_") and (not files or d["mod"].rpartition(".b_")[2] in files)]


def test_size():
    assert len(ids()) >= 130


def test_pack():
    bot.check_pack("b")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    seed = next((int(a[5:]) for a in sys.argv[1:] if a.startswith("seed=")), 5)
    files = [a for a in sys.argv[1:] if not a.startswith("seed=")]
    bot.check_pack("b", sim=bot.real_sim(seed=seed), only=ids(*files))
