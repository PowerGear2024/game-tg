"""Pack A: town and neighbours. Every scenario is played on the real world, every outcome of a choice too. Owner: SCEN_A."""
import re

from scenario_bot import Q, check_pack, real_sim

IDS = [t for t in Q.TEMPLATES if t.startswith("a_")]


def test_amount():
    n = {k: sum(bool(f(Q.TEMPLATES[t])) for t in IDS) for k, f in dict(coop=lambda t: t["coop"], chain=lambda t: t["needs"], cond=lambda t: t["season"] or t["weather"] or t["hour"] or t["snow"] or t["weekend"] is not None).items()}
    assert len(IDS) >= 130, len(IDS)
    assert n["coop"] >= 15 and n["chain"] >= 12 and n["cond"] >= 13, n


def test_pack():
    stats = check_pack("a")
    assert stats["choice"] >= 18, stats


def test_player_has_no_gender():
    """The player may be a man or a woman: neither says «я сделал» nor hears «ты нашла», «ты сам»."""
    sim, bad = real_sim(), []
    says = re.compile(r"\b[Яя]\b.{0,25}\b\w+(л|ла|лся|лась)\b")
    hears = re.compile(r"\b([Тт]ы|[Вв]ы)\b( \w+)? (\w+(ел|ил|ал|ла|лся|лась)|сам|сама|должен|должна|готов|готова|рад|рада)\b")
    for t in IDS:
        d = Q.TEMPLATES[t]
        sim.quests.st(1)["pick"].update(n.split(":") for n in d["needs"] if ":" in n)
        q = d["make"](Q.Caster(sim.quests, "p:1", d))
        assert q, t
        lines = [(hears, q["desc"])]
        for s in Q.walk_steps(q["steps"]):
            o = s.get("options", ())
            lines += [(says, x) for x in [s.get("say")] + [i["label"] for i in o]] + [(hears, x) for x in [s.get("reply"), s.get("ask")] + [i["reply"] for i in o]]
        bad += [(t, x) for rx, x in lines if x and rx.search(re.sub("«[^»]*»", "", x))]
    assert not bad, bad


if __name__ == "__main__":
    test_amount()
    test_player_has_no_gender()
    test_pack()
