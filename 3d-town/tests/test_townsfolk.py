"""Townspeople of the big city: shared/townspeople.json and backend/sim/townsfolk.py (CONTRACT §24, §26).

    python -X utf8 tests/test_townsfolk.py          about 2 minutes; the world is shared/world/area_svobody_flat.json (Площадь Свободы and the old quarter)
"""
import json
import math
import subprocess
import sys
import time
from collections import Counter
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from sim import townsfolk as TF  # noqa: E402
from sim.sim import PlayerBody, Sim  # noqa: E402
from world.nav import Nav  # noqa: E402
from world.physics import Physics  # noqa: E402

WORLD = json.loads((ROOT / "shared/world/area_svobody_flat.json").read_text("utf8"))
PEOPLE = json.loads((ROOT / "shared/residents.json").read_text("utf8"))
PH = Physics(WORLD)
NAV = Nav(WORLD, PH)
bad = 0


def check(name, ok, info=""):
    global bad
    bad += not ok
    print("  ok  " if ok else " FAIL ", name, "" if info == "" else f"  [{info}]", flush=True)


def town(hour, seed=5, holiday=False, state=None, day=1):
    s = Sim(WORLD, PH, NAV, PEOPLE, state, seed)
    if s.holiday is not None:
        s.holiday.clock = lambda: datetime(2027, 1, 2, 12) if holiday else datetime(2026, 10, 1, 12)
    if state is None:
        s.clock.abs_hours = day * 24.0 + hour
        for n in s.npcs.values():
            s.put(n)
        s.work.staff_now()                                   # a running city: the empty workplaces are already taken
    s.nav_budget = 0.05
    return s


def player(s, pid, x, z):
    q = s.nav.nearest_free(x, 0, z, 20)
    b = s.players[pid] = PlayerBody(pid, *q[:3], name=f"И{pid}", money=500)
    return b


def run(s, sec, each=None, dt=0.1):
    for k in range(int(sec / dt)):
        s.tick(dt)
        if each:
            each(k)
        s.bus.drain()


def test_data():
    print("data")
    L = json.loads((ROOT / "shared/townspeople.json").read_text("utf8"))["people"]
    blocks = [b for f in sorted((ROOT / "shared/world").glob("c_*.json")) for b in json.loads(f.read_text("utf8")).get("buildings", ())]
    prem = {p["id"] for b in blocks if b.get("arch") == "block" for p in b.get("premises", ())}
    pub = {b["id"] for b in blocks if str(b.get("arch")).startswith("pub_") and b["id"] != b["arch"]}
    staff = Counter(p["work"] for p in L if p["work"] and p["age"] >= 18 and "post" not in p)
    pois = json.loads((ROOT / "shared/world/index.json").read_text("utf8"))["pois"]
    posts = {(p["id"], j) for p in pois for j in p.get("jobs") or () if j != "builder"}
    check("every trade of every square has its person", posts == {(p["work"], p["post"]) for p in L if "post" in p}, len(posts))
    check("ids, names and flats are all different", len({p["id"] for p in L}) == len({(p["name"], p["surname"]) for p in L}) == len({p["flat"] for p in L}) == len(L), len(L))
    check("every shop and every numbered public building has two adults", set(staff) == prem | pub and set(staff.values()) == {2}, f"{len(prem)} premises, {len(pub)} public")
    by = {b["id"]: b for b in blocks}
    check("homes are flats, not shops", all(by[p["house"]]["arch"] == "block" and p["flat"].split("/")[1] not in (by[p["house"]].get("shops") or {}) for p in L))
    check("the looks differ", len({json.dumps(p["look"]["face"], sort_keys=True) + json.dumps(p["look"]["hair"]) for p in L}) > 0.97 * len(L))
    rows = [(p["id"], r) for p in L for k in ("week", "rest") for r in p[k]]
    check("timetables are in order", all(a[1] < b[0] for p in L for k in ("week", "rest") for a, b in zip(p[k], p[k][1:])) and all(0 < r[1] - r[0] < 13 and r[3] for _, r in rows), len(rows))
    out = ROOT / "shared" / "townspeople.test.tmp"
    try:
        subprocess.run([sys.executable, "-X", "utf8", str(ROOT / "tools/townspeople.py"), "--out", str(out)], check=True, capture_output=True)
        check("the generator gives the same file again", out.read_bytes() == (ROOT / "shared/townspeople.json").read_bytes())
    finally:
        out.unlink(missing_ok=True)


def test_nobody_inside_another():
    print("people of one place stand beside each other")
    s = town(13.0, holiday=True)
    s.observers = [(p["x"], p["z"]) for p in s.places.pois.values() if str(p["id"]).startswith("poi_sq")][:6]
    long, seen = Counter(), 0

    def each(k):
        nonlocal seen
        if k % 10 or k < 100:
            return
        L = [b for b in s.folk.active.values() if not b.seated and getattr(b, "tramcar", None) is None]
        seen = max(seen, len(L))
        long.update((a.eid, b.eid) for i, a in enumerate(L) for b in L[i + 1:] if abs(a.y - b.y) < 1 and math.hypot(a.x - b.x, a.z - b.z) < 0.4)
    run(s, 50, each)
    check("nobody stands in another person", seen > 15 and max(long.values(), default=0) <= 5, f"{seen} people, longest {max(long.values(), default=0)} s")


def test_street():
    print("people around a player")
    s, still = town(16.8, holiday=True), town(16.8, holiday=True)
    F = s.folk
    run(s, 1.5)                                     # the holiday makes it winter in the first second
    DOORS = [(d["x"], d["z"]) for d in s.doors.doors.values()]
    p = player(s, 1, 505, -104)
    q = player(s, 2, 592, -31)
    last, walls, jumps, stood, was, most, gone, doors = {}, [], [], Counter(), [], 0, [], []

    def each(k):
        nonlocal last, most
        most = max([most] + [sum(1 for n in F.active.values() if n.near_pid == i) for i in (1, 2)])
        now = {}
        for i, n in F.active.items():
            now[i] = (n.x, n.z, n.acc + 0.1, getattr(n, "tramcar", None) is not None)           # + the time its next step covers: a body far away saves up several
            if i in last and math.hypot(n.x - last[i][0], n.z - last[i][1]) > 6.0 * last[i][2] + 0.1 and not n._exit and not now[i][3] and not last[i][3]:          # a passenger goes as fast as his tram
                jumps.append((i, n.act_name, k, round(math.hypot(n.x - last[i][0], n.z - last[i][1]), 2), round(last[i][2], 1)))
            if n.near_player and not n.seated and not n._exit and not PH.can_stand(n.x, n.z, n.y, 0.1) and all(math.hypot(n.x - a, n.z - b) > 1.2 for a, b in DOORS):   # a leaf that swings
                walls.append((i, n.act_name, round(n.x, 1), round(n.z, 1)))
            stood[i] = stood[i] + 1 if n.moving and n.speed < 0.05 and n.dialog_pid is None else 0
            if stood[i] == 200:
                was.append((i, n.act_name, n.act_place))
        for i in set(last) - set(now):
            m = F.people[i]
            d = min(math.hypot(last[i][0] - b.x, last[i][1] - b.z) for b in (p, q))
            if d < 75 and math.hypot(last[i][0] - m.home[0], last[i][1] - m.home[2]) > 2 and not F._indoors(m):
                gone.append((i, round(d)))
        last = now
    t = time.perf_counter()
    run(s, 300, each)
    ms = (time.perf_counter() - t) / 3000 * 1000
    N = list(F.active.values())
    check("the square lives", len(N) >= 25, f"{len(N)} bodies, outside {sum(1 for n in N if not n.building)}, {dict(Counter(n.act_name for n in N))}, {ms:.1f} ms a step with the checks")
    check("no more than the limit around one player", most <= 1.25 * TF.PER_PLAYER, most)
    check("nobody in a wall", not walls, walls[:4])
    check("nobody jumps", not jumps, jumps[:4])
    check("nobody stands on the way for 20 s", not was, was[:4])
    check("nobody vanishes in front of a player", not gone, gone[:4])
    at = [n for n in N if n.act_name == "tree"]
    check("people stand around the New Year tree", len(at) >= 8 and all(5 < math.hypot(n.x - TF.TREE[0], n.z - TF.TREE[1]) < 30 for n in at if not n.moving), len(at))
    check("winter clothes", all(n.outfit == "winter" for n in N if not n.building))
    check("no errors", not getattr(getattr(s, "guard", None), "errors", None), getattr(getattr(s, "guard", None), "errors", ""))
    # the same people without a player: nobody has a body, everybody is at the same place by the timetable
    for _ in range(3000):
        still.clock.tick(0.1)
        still.folk.tick(0.1)
        still.nav.tick(0.05)
    far = []
    for n in N:
        w = still.folk.where(n.id)
        far.append((99 if w is None else math.hypot(w[0] - n.x, w[2] - n.z), n.id, n.act_name, w and w[3]))
    far.sort(key=lambda x: x[0])
    check("the timetable puts them at the same places", not still.folk.active and far[len(far) // 2][0] < 3 and sum(d < 32 for d, *_ in far) >= 0.9 * len(far), f"median {far[len(far) // 2][0]:.1f} m, far {[x for x in far if x[0] >= 32][:3]}")
    return s


def test_talk(s):
    print("talk")
    n = next(n for n in s.folk.active.values() if not n.building and not n.moving)
    p = s.players[1]
    p.x, p.y, p.z = n.x + 0.8, n.y, n.z + 0.5
    s.tick(0.1)
    r = s.player_talk(1, n.eid, None)
    opts = {o["id"] for o in r["options"]} if r else set()
    check("answers a greeting", bool(r and r["text"] and n.name == r["name"]), r and r["text"])
    check("only what a townsperson can do", {"joke", "gift", "bye"} <= opts and not opts & {"about", "walk", "invite", "come"}, sorted(opts))
    t = next(o for o in r["options"] if o["id"].startswith("topic:"))
    check("has own words", bool(s.player_talk(1, n.eid, t["id"])["text"]))
    v = s.relations.value("p:1", n.eid)
    check("the acquaintance grows", v > 0, round(v, 1))
    c = s.npc_card(n.eid, 1)
    check("has a card", c and c["name"] == n.name and c["met"] and c["house"]["address"], c and c["house"])
    x, z = n.x, n.z
    run(s, 3)
    check("stands while he talks", math.hypot(n.x - x, n.z - z) < 0.3)
    s.player_talk(1, n.eid, "bye")
    run(s, 2)
    check("goes on after it", n.dialog_pid is None and n.act is not None)
    check("is among the entities", n.eid in {e["id"] for e in s.entity_list()})
    st = json.loads(json.dumps(s.to_state()))
    s2 = town(0, state=st)
    check("the relation survives a restart", abs(s2.relations.value("p:1", n.eid) - s.relations.value("p:1", n.eid)) < 2)


def test_work():
    print("work")
    s = town(9.7)
    F = s.folk
    place = next(p for p in sorted(F._staff) if len(F.workers(p)) == 2 and all(F.people[i].work == p for i in F.workers(p)) and p in {m.work for m in F.people.values()} and "/" in p and F._shop_door(p) and 380 < F._shop_door(p)[0] < 620)
    d = F._shop_door(place)
    player(s, 1, d[0] + 6, d[2] + 6)
    got = []
    run(s, 60, lambda k: got.append(F.on_duty(place)) if k % 10 == 0 else None)
    w = got[-1]
    m = F.people.get(w)
    check("the first shift is at work", w in F.workers(place), (place, w))
    b = m.body
    inside = b is not None and b.building == place.split("/")[0]
    check("with a body behind the door", inside, b and (b.building, b.act_name, b.anim))
    check("kind and place for the systems of jobs", m.activity["kind"] == "work" and m.location == place, (m.activity, m.location))
    check("with nobody near it is the same", F.people[w].eid == "n:" + w and isinstance(m.age, int) and m.work == place)
    F.relieve(place, True)
    out = []
    run(s, 90, lambda k: out.append(m.activity["kind"]) if k % 10 == 0 else None)
    check("hands over to a player and leaves", F.on_duty(place) is None and out[-1] != "work", out[::12])
    F.relieve(place, False)
    for k in range(200):
        run(s, 1)
        if F.on_duty(place) == w:
            break
    check("comes back", F.on_duty(place) == w, f"{k} s")
    o = next(i for i, x in F.people.items() if not x.work and x.age >= 18 and x.data["house"] == m.data["house"] or x.data["role"] == "office")
    check("somebody else can get the job", F.assign(o, place, "work", 8, 20) and o in F.workers(place))
    st = json.loads(json.dumps(s.to_state()))
    s2 = town(0, state=st)
    check("and keeps it after a restart", o in s2.folk.workers(place) and s2.folk.people[o].job[3] == place)

    class Work:
        def duty(self, nid):
            return {"place": place, "job": "barista", "from": 9.0, "to": 19.0, "state": Work.state} if nid == "n:" + w else None
    Work.state = "handover"
    s.work = Work()
    s.bus.emit("bot_shift", who="n:" + w, place=place, job="barista", state="handover")
    run(s, 60)
    check("bot_shift handover", F.on_duty(place) != w and m.off)
    Work.state = "work"
    s.bus.emit("bot_shift", who="n:" + w, place=place, job="barista", state="work")
    for k in range(240):
        run(s, 1)
        if m.activity["kind"] == "work" and m.location == place:
            break
    check("bot_shift work, the new hours", m.activity["kind"] == "work" and m.job[:2] == [9.0, 19.0], f"{k} s")


def test_seller():
    """A hired person without a trade of its own sells at a stall: on the point, face to the customers."""
    print("a seller at the fair")
    s = town(11)
    F = s.folk
    q = s.nav.nearest_free(0, 0, 0, 20)
    s.places.pois["poi_fair_9"] = {"id": "poi_fair_9", "x": q[0], "y": q[1], "z": q[2], "r": 0.5, "rotY": 1.0, "kind": "fair", "name": "Ярмарка"}
    i = next(i for i, x in F.people.items() if not x.work and not x.post and 18 <= x.age <= 64)
    check("gets the stall", F.assign(i, "poi_fair_9", "work", 9, 23))
    player(s, 1, q[0] + 5, q[2])
    seen, at = set(), []

    def look(k):
        b = F.people[i].body
        if k > 300 and b is not None:
            seen.add(b.anim)
            at.append((round(math.hypot(b.x - q[0], b.z - q[2]), 2), round(abs(math.sin((b.rot - 1.0) / 2)), 2)))
    run(s, 120, look)
    check("stands at the stall and faces the customers", at and max(at[-300:]) <= (0.3, 0.1), at[-1:] or "no body")
    check("sells", "pickup" in seen and "talk" in seen, sorted(seen))
    check("and loses it", F.assign(i, None) and F.people[i].job is None and i not in F.workers("poi_fair_9"))


def test_day():
    print("a whole day without players, and the night")
    s = town(5.0)
    F = s.folk
    seen, H = Counter(), {}
    t = time.perf_counter()
    for k in range(24 * 120 * 4):
        s.clock.tick(0.25)
        F.tick(0.25)
        s.nav.tick(0.02)
        if k % 480 == 0:
            H[round(s.clock.hour)] = sum(F.where(i) is not None for i in F.people)
    check("busy by day, quiet at night", min(H[h] for h in (11, 13, 16, 18)) > 0.25 * len(F.people) and max(H[h] for h in (0, 1, 2, 3)) <= 2, H)
    check("ways are found", F.stats["no_way"] <= 0.02 * F.stats["routes"] + 1, F.stats)
    print("     ", round(time.perf_counter() - t, 1), "s")


def test_feast():
    print("a feast for certain people")
    s = town(19.0, holiday=True)
    player(s, 1, 505, -104)
    L = [i for i, m in s.folk.people.items() if math.hypot(m.home[0] - 512, m.home[2] + 92) < 350][:40]
    t = s.clock.abs_hours
    s.bus.emit("event_started", event={"id": "ny", "kind": "newyear", "place": "poi_sq_svobody", "x": 512.0, "z": -92.0, "until": t + 3.0, "for": frozenset(L)})
    run(s, 300)
    c = [n for i in L if (n := s.folk.active.get(i)) and math.hypot(n.x - 512, n.z + 92) < 30]
    check("they come", len(c) >= 0.5 * min(len(L), TF.PER_PLAYER), f"{len(c)} of {len(L)}")
    n = s.npcs["marta"] if "marta" in s.npcs else next(iter(s.npcs.values()))
    e = s.event_for(n)
    check("the thirty of the quarter do not", e is None or e.get("id") != "ny", e and e.get("id"))


if __name__ == "__main__":
    T = time.time()
    test_data()
    test_nobody_inside_another()
    test_talk(test_street())
    test_work()
    test_seller()
    test_day()
    test_feast()
    print("all passed" if not bad else f"{bad} FAILED", round(time.time() - T), "s")
    sys.exit(bool(bad))
