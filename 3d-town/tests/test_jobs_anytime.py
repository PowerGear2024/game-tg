"""Every job that is offered as open starts, gives work for a whole shift and is paid: every job at every workplace of the city, at every hour,
with no other player and no resident about. And at every hour, from every house, a job for a newcomer is near.

    python tests/test_jobs_anytime.py              every workplace; 8 processes, some minutes
    python tests/test_jobs_anytime.py barista      one job
    python tests/test_jobs_anytime.py --quick      every trade in every kind of premises, some places each
The player is set down at each spot; the way there must exist and its time passes on the clock."""
from __future__ import annotations

import json
import math
import sys
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / "tests"), str(ROOT / "backend")]
import test_careers as K                                                        # noqa: E402
import test_townsfolk as F                                                      # noqa: E402
from sim import careers as C                                                    # noqa: E402

NEAR = 400.0
PARTS = 8


def city():
    from cityworld import load
    from sim.sim import Sim
    from world.nav import Nav
    from world.physics import Physics
    solid, world = load(str(ROOT / "shared/world"))
    ph = Physics(solid)
    sim = Sim(world, ph, Nav(solid, ph), F.PEOPLE, None, 5)
    sim.clock.abs_hours = 24 * 3 + 11.0
    sim.everybody = lambda: ()                                                  # nobody is out, nobody can be a customer
    c = sim.careers
    c.T = 1000.0
    c.now = lambda: c.T
    c.wall = lambda: 1.8e9 + c.T
    return sim, world


def shift(sim, job, place, hour):
    """-> None, or what was wrong."""
    c, e = sim.careers, sim.economy
    sim.clock.abs_hours = 24 * 3 + hour + 0.02
    opened, hours = c._open(job, place)
    if not opened:
        return "closed"
    b = sim.players[1]
    e.worked_today.clear()
    e.priv.put("day", "p:1", None)
    sim.vitals.ensure("1").update({k: 90.0 for k in ("hunger", "thirst", "energy", "warmth", "hygiene", "health")})
    c.runs.clear()
    c.watch.clear()
    c.place_for = lambda w, j, only=None: place
    b.x, b.z = c.at(place)
    b.y, b.carry = c._ground(b.x, b.z), None
    c._here = lambda w, p: True
    sim.bus.drain()
    bot, had, t0 = K.Bot(sim, 1, 1.0), e.balance("p:1"), c.T
    clock = sim.clock.abs_hours
    err = c.start("p:1", job)
    if err:
        return f"start: {err}"
    for _ in range(400):
        run = c.runs.get("p:1")
        if run is None:
            break
        q = c._target(run)
        if q is None:
            return f"no spot: {run['task']['title']}"
        c.T += c._way({"x": b.x, "y": b.y, "z": b.z}, q, run["task"]["houses"]) / 2.9
        b.x, b.y, b.z = q["x"], q["y"], q["z"]
        sim.clock.abs_hours = clock + (c.T - t0) / c.hour_sec                   # a shift begun in the last hour runs on after closing time
        c.act("p:1")
        if run["busy"]:
            c.T = run["busy"] + 0.01
            c._t = 1.0
            c.tick(0.1)
        elif run["mini"]:
            m = run["mini"]
            c.T += m["par"] * bot.r.uniform(0.7, 1.3)
            c.answer("p:1", m["n"], bot.reply(m))
        else:
            text = [m.get("text") for s, m in sim.bus.drain() if m.get("type") == "toast"]
            return f"cannot act: {run['task']['title']}: {text[-1:]}"
    end = [m for s, m in sim.bus.drain() if m.get("type") == "job" and m.get("what") == "end"]
    if not end:
        return "never ends"
    end = end[-1]
    if end["reason"] not in ("все дела сделаны", "время смены вышло"):
        return f"ends: {end['reason']} after {c.T - t0:.0f} s, paid for {end.get("minutes")} min"
    if c.T - t0 < 170:
        return f"short: {c.T - t0:.0f} s"
    if e.balance("p:1") <= had:
        return f"no pay: {end.get('error')}"
    return None


def work(a):
    part, only, quick = a
    sim, _ = city()
    c = sim.careers
    K.newcomer(sim, 1, "pub_hall")
    L, seen = [], Counter()
    for job in c.jobs:
        if only and job not in only:
            continue
        for place in c.where[job]:
            k = (job, c.units.get(place, {}).get("use") or "")
            seen[k] += 1
            if not quick or seen[k] <= 3:
                L.append((job, place))
    bad, ok, closed = defaultdict(list), 0, 0
    for job, place in L[part::PARTS]:
        for hour in range(24):
            r = shift(sim, job, place, hour)
            if r == "closed":
                closed += 1
            elif r:
                bad[job, r.split(" after")[0]].append((place, hour, r))
            else:
                ok += 1
    return len(L[part::PARTS]), ok, closed, dict(bad), sim.economy.audit()


def near_jobs():
    """For every hour the houses that have no open job for a newcomer within NEAR metres."""
    sim, world = city()
    c = sim.careers
    homes = [(b["id"], b["x"], b["z"]) for b in world["buildings"] if not b["id"].startswith("pub_")]
    out = {}
    for hour in range(24):
        sim.clock.abs_hours = 24 * 3 + hour + 0.02
        P = [c.at(p) for j in C.EASY if j in c.jobs for p in c.where[j] if c._open(j, p)[0]]
        d = {i: min((math.hypot(x - a, z - b) for a, b in P), default=9e9) for i, x, z in homes}
        out[hour] = (len(P), sum(v > NEAR for v in d.values()), round(max(d.values())))
    return out


if __name__ == "__main__":
    only = [a for a in sys.argv[1:] if not a.startswith("-")]
    fail = False
    near = {} if only else near_jobs()
    print("hour: open jobs for a newcomer, houses without one near, farthest", near)
    fail |= any(n for _, n, _ in near.values())
    with ProcessPoolExecutor(PARTS) as ex:
        R = list(ex.map(work, [(i, only, "--quick" in sys.argv) for i in range(PARTS)]))
    bad = defaultdict(list)
    for r in R:
        for k, v in r[3].items():
            bad[k] += v
    print(f"workplaces {sum(r[0] for r in R)}, shifts {sum(r[1] for r in R)} good, {sum(r[2] for r in R)} hours closed, {sum(map(len, bad.values()))} bad; audit {[r[4] for r in R]}")
    for (job, why), v in sorted(bad.items(), key=lambda t: -len(t[1])):
        print(f"  {job}: {why}: {len(v)} at {len({p for p, *_ in v})} places, e.g. {v[0]}")
    fail |= bool(bad) or any(r[4] for r in R)
    print("ОШИБКИ" if fail else "всё в порядке")
    sys.exit(fail)
