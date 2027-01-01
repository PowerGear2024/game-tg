"""The town lives a week without players: python -X utf8 tests/test_sim.py [--days 7] [--dt 0.25] [--quick] [--near]

Checks bodies on every step (walls, water, doors, jumps, standing frozen), habits by the end of the week, dialogs with a player,
orders, save/load and catching up. Prints a table and exits with 1 when something is broken.
"""
from __future__ import annotations

import argparse
import json
import math
import pickle
import random
import statistics
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

WALL, CPU = time.perf_counter, time.process_time


class Clock:
    """Path searches and quest offers have budgets in real milliseconds: on a busy machine the same town would live another week every run.
    Under test every look at the clock costs the same, so one seed is one and the same week, however slow the computer is."""
    looks = 0
    now = start = datetime(2026, 10, 1, 12).timestamp()

    @classmethod
    def perf(cls) -> float:
        cls.looks += 1
        return cls.looks / 65536


time.perf_counter, time.time = Clock.perf, lambda: Clock.now
from sim.sim import PARTIES, PlayerBody, Sim            # noqa: E402
from world.nav import Nav                      # noqa: E402
from world.physics import Physics              # noqa: E402

fails: list[str] = []
LEG = 12        # game hours between restarts of the server in a run with --part


class Town(Sim):
    def tick(self, dt: float) -> None:
        Clock.now += dt
        super().tick(dt)


def check(ok: Any, name: str, info: Any = "") -> bool:
    print(("  ok   " if ok else "  FAIL ") + name + (f"   [{info}]" if info != "" else ""), flush=True)
    if not ok:
        fails.append(name)
    return bool(ok)


def load(world: Path) -> tuple[dict, dict]:
    return json.loads(world.read_text(encoding="utf-8")), json.loads((ROOT / "shared" / "residents.json").read_text(encoding="utf-8"))


def seg_dist(x: float, z: float, ax: float, az: float, bx: float, bz: float) -> float:
    """Far bodies make long steps: how close to the point did the step pass."""
    dx, dz = bx - ax, bz - az
    k = max(0.0, min(1.0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz or 1.0)))
    return math.hypot(ax + dx * k - x, az + dz * k - z)


def ordinary(sim: Sim, date: Any = datetime(2026, 10, 1, 12)) -> Sim:
    """The holidays go by the real calendar: the tests choose the date themselves."""
    if sim.holiday is not None:
        sim.holiday.clock = lambda: date
    return sim


class Watch:
    """Follows every body step by step."""

    def __init__(self, sim: Sim) -> None:
        self.sim = sim
        self.last: dict[str, tuple] = {}
        self.way: dict[str, tuple] = {}
        self.wall: Counter = Counter()
        self.wall_ex: dict[str, Any] = {}
        self.jump: list = []
        self.door: list = []
        self.still: dict[str, float] = defaultdict(float)
        self.stuck: list = []
        self.sig: dict[str, tuple] = {}
        self.frozen: dict[str, float] = defaultdict(float)
        self.frozen_max: dict[str, tuple] = {}
        self.began: dict[str, str] = {}
        self.overlap = 0.0
        self.overlap_ex: list = []
        self.near_time = 0.0
        self.beds: dict[str, set] = defaultdict(set)
        self.alien_bed: list = []
        self.work: dict[str, float] = defaultdict(float)
        self.places: dict[str, set] = defaultdict(set)
        self.acts: dict[str, Counter] = defaultdict(Counter)
        self.kinds: dict[str, Counter] = defaultdict(Counter)
        self.out: Counter = Counter()
        self.t = 0.0
        self.k = 0

    def step(self, dt: float) -> None:
        sim, ph = self.sim, self.sim.physics
        self.t += dt
        self.k += 1
        here = {o.eid for o in [*sim.npcs.values(), *sim.pets.values()]}
        for e in [e for e in self.last if e not in here]:           # a visitor left the town, the next one gets the same id
            del self.last[e]
        for i, o in enumerate([*sim.npcs.values(), *sim.pets.values()]):
            e = o.eid
            p = (o.x, o.y, o.z)
            q = self.last.get(e)
            if q:
                d = math.hypot(p[0] - q[0], p[2] - q[2])
                if d > 6.5 * dt * max(3, o.lod) + 0.35 + (1.4 if o.seated or q[3] else 0):
                    self.jump.append((e, round(d, 2), o.act_name, sim.clock.hour))
                if (self.k + i) % 8 == 0 and not o.seated and not q[3]:
                    if not ph.can_stand(o.x, o.z, o.y, o.r * 0.75) and not ph.doors_near(o.x, o.y, o.z, 1.2):       # a leaf of 0.9 m that swings open touches a body this far away
                        self.wall[e] += 1
                        self.wall_ex[e] = (round(o.x, 2), round(o.y, 2), round(o.z, 2), o.act_name, o.anim, o.moving, getattr(o, "convo", None) is not None, sim.clock.stamp() if hasattr(sim.clock, "stamp") else round(sim.clock.abs_hours, 2), o.near_player)
                if d > 1e-3 or q[4] is not None or o.near_player:
                    b = sim.where(*p)[0]
                    if b != q[4] and (b is None or q[4] is None):
                        bid = b or q[4]
                        ds = [x for x in sim.doors.doors.values() if x["building"] == bid and x["kind"] in ("entry", "back")]
                        way = [(q[0], q[2])]                          # a long step far from players goes round corners: the way it really went
                        if self.way.get(e, (None,))[0] is o.path:
                            way += [(v[0], v[2]) for v in o.path[self.way[e][1]:o.pi]]
                        way.append((o.x, o.z))
                        off = lambda x: min(seg_dist(x["x"], x["z"], *u, *v) for u, v in zip(way, way[1:]))
                        dr = min(ds, key=off)
                        if off(dr) > 2.0:
                            self.door.append((e, bid, "not at a door", round(o.x, 1), round(o.z, 1), o.act_name))
                        elif sim.doors.state(dr["id"])["open01"] < 0.3:
                            self.door.append((e, bid, "closed door", getattr(o, "act_name", ""), o.label, o.lod, [round(v, 1) for v in (q[0], q[2], o.x, o.z)], dr["id"], round(sim.clock.abs_hours, 2)))
                        elif b and not sim.doors.can_enter(e, b):
                            self.door.append((e, bid, "no right", o.act_name))
                    self.last[e] = (*p, bool(o.seated), b)
                    q = None
            if q is not None or e not in self.last:
                self.last[e] = (*p, bool(o.seated), sim.where(*p)[0] if q is None else q[4])
            self.way[e] = (o.path, o.pi)
            moving = o.moving and getattr(o, "convo", None) is None and getattr(o, "dialog_pid", None) is None
            old = self.sig.get(e + "|m")
            if moving and old and math.hypot(p[0] - old[0], p[2] - old[1]) < 0.4:
                self.still[e] += dt
                if self.still[e] > 60:
                    self.stuck.append((e, o.act_name, round(o.x, 1), round(o.z, 1), o.nav_error))
                    self.still[e] = 0.0
            else:
                self.sig[e + "|m"] = (p[0], p[2])
                self.still[e] = 0.0
            if e.startswith("n:"):
                s = (round(o.x, 1), round(o.z, 1), o.out_anim(), o.look_at, round(o.rot, 1))
                if s == self.sig.get(e) and o.anim not in ("sleep", "sit_eat", "eat", "cook", "fish", "chess") and not o.kind_out.startswith("work"):
                    self.frozen[e] += dt
                    if self.frozen[e] > self.frozen_max.get(e, (0,))[0]:
                        self.frozen_max[e] = (round(self.frozen[e], 1), self.began.get(e, "") + ">" + o.act_name, o.anim, o.act_place, round(sim.clock.abs_hours, 2), bool(o.convo), bool(o.dialog_pid), round(o.y, 1))
                else:
                    self.frozen[e] = 0.0
                    self.sig[e] = s
                    self.began[e] = o.act_name
        if self.k % max(1, round(1.0 / dt)) == 0:
            self.second()

    def second(self) -> None:
        sim = self.sim
        for n in sim.npcs.values():
            if n.asleep:
                night = int((sim.clock.abs_hours + 9) // 24)
                if n.seated == n._bed_id():
                    self.beds[n.id].add(night)
                else:
                    self.alien_bed.append((n.id, n.seated))
            if n.kind_out.startswith("work") or n.kind_out == "school":
                w = n.work or "pub_school"
                if n.building == w or n.dist_to(w) < 45:
                    self.work[n.id] += 1
            if n.building and n.building != n.house:
                self.places[n.id].add(n.building)
            elif not n.building:
                p = sim.poi_at(n.x, n.z)
                if p and n.speed < 1.5:
                    self.places[n.id].add(p)
                self.out[n.id] += 1
            self.acts[n.id][n.act_name] += 1
            self.kinds[n.id][n.kind_out] += 1
        near = [n for n in sim.npcs.values() if n.near_player and not n.seated]
        self.near_time += len(near)
        for i, a in enumerate(near):
            for b in near[i + 1:]:
                if abs(a.x - b.x) < 0.3 and abs(a.z - b.z) < 0.3 and abs(a.y - b.y) < 1:
                    self.overlap += 1
                    if len(self.overlap_ex) < 400:
                        self.overlap_ex.append((a.id, a.act_name, a.anim, a.convo is not None, b.id, b.act_name, b.anim, round(a.x, 1), round(a.z, 1)))


def week(sim: Sim, days: float, dt: float, near: bool, w: Any = None, limit: float = 1e9) -> tuple[Watch, bool]:
    """-> (records, finished). With a limit only up to the next restart (at fixed game hours, or the week would depend on the speed of the computer)."""
    w = w or Watch(sim)
    end = w.end = getattr(w, "end", None) or sim.clock.abs_hours + days * 24
    grid = [(x, z) for x in range(-110, 121, 75) for z in range(-90, 91, 75)]
    t0 = lap = WALL()
    cost = {"near": [], "far": []}
    day = -1
    leg = min(end, (sim.clock.abs_hours // LEG + 1) * LEG) if limit < 1e9 else end
    while sim.clock.abs_hours < leg:
        watched = near or sim.clock.day % 3 == 1               # every third day somebody looks at the whole town
        sim.observers = grid if watched else []
        a = WALL()
        sim.tick(dt)
        cost["near" if watched else "far"].append(WALL() - a)
        w.step(dt)
        sim.bus.drain()
        if sim.clock.day != day:
            day = sim.clock.day
            print(f"  day {day} {sim.clock.season} {sim.weather.kind} {sim.weather.temp:.0f}C, {WALL() - lap:.0f} s, wall {sum(w.wall.values())}, doors {len(w.door)}, stuck {len(w.stuck)}", flush=True)
            lap = WALL()
    w.cost = {k: (round(statistics.fmean(v) * 1000, 2), round(sorted(v)[int(len(v) * 0.99)] * 1000, 1), round(max(v) * 1000, 1)) for k, v in cost.items() if v}
    print(f"  up to hour {sim.clock.abs_hours:.1f} of {end:.0f} in {WALL() - t0:.0f} s; ms per tick (mean, p99, max): {w.cost}")
    return w, sim.clock.abs_hours >= end


def report(sim: Sim, w: Watch, days: float) -> None:
    print(f"\n{'житель':<11}{'ночей':>6}{'работа ч':>9}{'мест':>5}{'улица ч':>8}{'разг':>5}{'ссор':>5}{'гости':>6}{'деньги':>7}{'сбои':>5}  занятия")
    for n in sim.npcs.values():
        if n.visitor:
            continue
        s = sim.social.by_npc.get(n.id, {})
        h = sim.clock.hour_seconds
        top = ", ".join(f"{k} {v / h:.0f}" for k, v in w.acts[n.id].most_common(6))
        print(f"{n.name:<11}{len(w.beds[n.id]):>6}{w.work[n.id] / h:>9.1f}{len(w.places[n.id]):>5}{w.out[n.id] / h:>8.1f}{s.get('talks', 0):>5}{s.get('argues', 0):>5}"
              f"{w.acts[n.id]['visit'] / h:>6.1f}{n.money:>7.0f}{sum(n._hist['fails'].values()):>5}  {top}")
    print("  social", sim.social.count, "stops", {k: v.served for k, v in sim.vehicles.items()})
    f: Counter = Counter()
    for n in sim.npcs.values():
        f.update(n._hist["fails"])
    print("  failures", dict(f.most_common(14)))
    print("  frozen", sorted(((v, k) for k, v in w.frozen_max.items()), reverse=True)[:4])


def judge(sim: Sim, w: Watch, days: float) -> None:
    people = [n for n in sim.npcs.values() if not n.visitor]
    nights = int(days)
    print()
    bad = {n.id: len(w.beds[n.id]) for n in people if len(w.beds[n.id]) < nights}
    check(not bad, f"everybody slept in the own bed every night ({nights})", bad or "")
    check(not w.alien_bed, "nobody slept anywhere else", w.alien_bed[:3] or "")
    if days >= 5:
        lazy = {n.id: round(w.work[n.id] / sim.clock.hour_seconds, 1) for n in people if n.sched.get("work") and w.work[n.id] < 14 * sim.clock.hour_seconds}
        check(not lazy, "everybody worked or studied at the own place", lazy or "")
        few = {n.id: len(w.places[n.id]) for n in people if len(w.places[n.id]) < 4}
        check(not few, "at least 4 different places each", few or f"min {min(len(w.places[n.id]) for n in people)}")
    check(sum(w.wall.values()) <= 0, "nobody inside of walls, furniture or water", dict(list(w.wall_ex.items())[:4]) or "")
    check(not w.jump, "no teleports", w.jump[:4] or "")
    check(not w.door, "buildings entered only through open doors with the right to enter", (len(w.door), w.door[:4]) if w.door else "")
    check(not w.stuck, "nobody stuck for 60 s", (len(w.stuck), w.stuck[:4]) if w.stuck else "")
    fr = [(k, v) for k, v in w.frozen_max.items() if v[0] > 45]
    check(not fr, "nobody frozen for 45 s", fr[:4] or "")
    share = w.overlap / max(1.0, w.near_time)
    check(share < 0.002, "bodies do not overlap", f"{share * 100:.3f}% of the time" + (f" {Counter(w.overlap_ex).most_common(4)}" if share >= 0.002 else ""))
    if days < 5:
        return
    # characters: pairs of opposite people must live differently
    h = sim.clock.hour_seconds
    def talk(i: str) -> int:
        return sim.social.by_npc.get(i, {}).get("talks", 0)
    chatty = [n for n in people if "болтливый" in n.traits and not n.minor]
    shy = [n for n in people if "замкнутый" in n.traits and not n.minor]
    a, b = statistics.fmean(talk(n.id) for n in chatty), statistics.fmean(talk(n.id) for n in shy)
    check(a > b * 1.35, "chatty people talk more than reserved ones", f"{a:.1f} : {b:.1f}")
    q = lambda l: statistics.fmean(sim.social.by_npc.get(n.id, {}).get("argues", 0) / max(1, talk(n.id)) for n in l)
    hot = [n for n in people if "вспыльчивый" in n.traits or "ворчливый" in n.traits]
    kind = [n for n in people if "дружелюбный" in n.traits and n not in hot]
    check(q(hot) > q(kind) * 1.35, "hot-tempered people quarrel more often per talk", f"{q(hot):.3f} : {q(kind):.3f}")
    hard = [n for n in people if "трудолюбивый" in n.traits and n.sched.get("work") and not n.minor]
    lazy_ = [n for n in people if "ленивый" in n.traits and n.sched.get("work") and not n.minor]
    q = lambda l: statistics.fmean(w.work[n.id] / h for n in l) if l else 0
    check(q(hard) > q(lazy_), "industrious people work longer than lazy ones", f"{q(hard):.1f} h : {q(lazy_):.1f} h")
    for x, y in (("lidia", "boris"), ("zoya", "roman")):
        if x in sim.npcs and y in sim.npcs:
            # the timetable (sleep, work, the way there) is not character: compare the free hours
            A, B = ({k: v for k, v in w.acts[i].items() if k not in ("sleep", "work", "dress", "hesitate")} for i in (x, y))
            tot = sum(A.values()) + sum(B.values())
            d = sum(abs(A.get(k, 0) - B.get(k, 0)) for k in set(A) | set(B)) / tot
            check(d > 0.2, f"{sim.npcs[x].name} and {sim.npcs[y].name} spend their time differently", f"{d * 100:.0f}% of free hours")
    c = sim.social.count
    check(c["talks"] > 100 and c["argues"] > 0 and c["invites"] > 0 and c["laughs"] > 0, "talks, quarrels, laughter and invitations happened", c)
    moved = sum(1 for r in sim.relations.d.values() if abs(r["v"] - r["base"]) > 3 or r["talks"] > 2)
    check(moved > 30, "relations changed through meetings", moved)
    bus = sim.vehicles.get("v:bus")
    if bus:
        check(all(bus.served.get(s["name"], 0) >= 3 * days for s in bus.stops), "the bus serves its stops", bus.served)


def speed_test(sim: Sim) -> None:
    """The real mode of the server: 10 Hz, small budget for path searches."""
    print("\nspeed at 10 Hz")
    time.perf_counter = WALL                    # here the real time matters
    grid, sim.nav_budget = [(x, z) for x in range(-110, 121, 75) for z in range(-90, 91, 75)], 0.0025
    for name, obs in (("nobody watches", []), ("players everywhere", grid)):
        sim.observers = obs
        c, t = CPU(), WALL()
        for _ in range(3000):
            sim.tick(0.1)
            sim.bus.drain()
        ms, wall = (CPU() - c) / 3, (WALL() - t) / 3
        check(ms < 6.0, f"below 6 ms per tick, {name}", f"{ms:.2f} ms cpu, {wall:.2f} ms wall")


def talk_tests(sim: Sim) -> None:
    print("\nplayer")
    n = min((x for x in sim.npcs.values() if not x.asleep and not x.minor and x.convo is None), key=lambda x: (x.kind_out.startswith("work"), abs(x.friendliness - 0.9)))
    q = sim.nav.nearest_free(n.x + 1.0, n.y if not n.seated else n.sim.slots.items[n.seated]["y"], n.z, 2.0) or (n.x, n.y, n.z)
    p = PlayerBody(pid=5, x=q[0], y=q[1], z=q[2], name="Тест")
    p.money = 500
    sim.players[5] = p
    sim.tick(0.1)
    got: list[dict] = []
    sim.bus.on("talked", lambda ev: got.append(ev))
    d = sim.player_talk(5, n.id)
    check(d and d["text"] and any(o["id"] == "bye" for o in d["options"]), "a resident answers", d and d["text"])
    opts = {o["id"].split(":")[0] for o in d["options"]}
    check({"topic", "about", "joke", "compliment", "gift", "bye"} <= opts, "options depend on the person", [o["label"] for o in d["options"]][:4])
    v0 = d["relation"]
    for o in [o["id"] for o in d["options"] if o["id"].startswith("topic")][:2] + ["joke", "compliment"]:
        d = sim.player_talk(5, n.id, o)
        sim.tick(0.1)
        assert d["text"] and isinstance(d["options"], list), o
    check(d["relation"] > v0, "a good talk improves the relation", f"{v0} -> {d['relation']}")
    if sim.economy:
        sim.economy.give("p:5", "flowers_bouquet" if "flowers_bouquet" in sim.economy.items else next(i for i, x in sim.economy.items.items() if x.get("kind") == "gift"), 1)
        item = next(i for i, k in sim.economy.items_of("p:5").items() if k)
        r = d["relation"]
        g = sim.player_gift(5, n.id, item)
        check(g and g["relation"] > r and not sim.economy.count("p:5", item), "a gift is taken and makes the relation warmer", g and (r, g["relation"], g["text"]))
    r = sim.relations.value("p:5", n.eid)
    d = sim.player_talk(5, n.id, "rude")
    check(sim.relations.value("p:5", n.eid) < r - 5, "rudeness hurts", d and d["text"])
    x0, z0 = n.x, n.z
    d = sim.player_talk(5, n.id, "bye")
    check(n.dialog_pid is None, "the talk ends")
    sim.player_talk(5, n.id)
    for _ in range(450):
        sim.tick(0.1)
    check(n.dialog_pid is None, "a silent player is not waited for")
    check(any(e["npc"] == n.id for e in got), "'talked' is announced")
    check(any(m["kind"] == "harm" for m in sim.relations.memories(n.id) if m["with"] == "p:5"), "the insult is remembered")
    card = sim.npc_card(n.id, 5)
    check(card and card["activity"]["label"] and card["character"] and card["needs"], "resident card", card and (card["activity"]["label"], card["stage"]))
    sim.relations.change("p:5", n.eid, 120)
    sim.order(n.eid, "follow", who="p:5", label="Идёт вместе с вами")
    goal = sim.nav.nearest_free(sim.places.pois["poi_plaza"]["x"] + 5, 0.0, sim.places.pois["poi_plaza"]["z"] + 5, 4.0)
    path = sim.nav.find((p.x, p.y, p.z), goal) or [goal]
    for a in path:
        while math.hypot(a[0] - p.x, a[2] - p.z) > 0.15:
            k = min(1.0, 0.19 / math.hypot(a[0] - p.x, a[2] - p.z))
            p.x, p.y, p.z = p.x + (a[0] - p.x) * k, a[1], p.z + (a[2] - p.z) * k
            if len(a) > 3 and a[3]:
                sim.doors.open(a[3])
            sim.tick(0.1)
    for _ in range(80):
        sim.tick(0.1)
    check(math.hypot(n.x - p.x, n.z - p.z) < 3.0, "a resident follows a player across the town", round(math.hypot(n.x - p.x, n.z - p.z), 2))
    sim.order(n.eid, "unfollow")
    sim.tick(0.1)
    check(n.act_name != "follow", "and stops on request", n.act_name)
    del sim.players[5]


def id_tests(sim: Sim) -> None:
    """A dialog must be held whatever the id of the player looks like (town number, dev login)."""
    print("\nplayer ids, jumps")
    for pid, asked in ((27, 27), (27, "27"), (27, "p:27"), (-831, -831), (-831, "-831"), (-831, "p:-831")):
        n = min((x for x in sim.npcs.values() if not x.asleep and not x.minor and x.convo is None and x.dialog_pid is None and not x.seated), key=lambda x: (x.act_name in ("event", "work"), x.speed))
        q = sim.nav.nearest_free(n.x + 0.9, n.y, n.z, 2.0) or (n.x, n.y, n.z)
        sim.players = {pid: PlayerBody(pid=pid, x=q[0], y=q[1], z=q[2], name="Тест")}
        who = f"p:{pid}"
        found = sim.body_of(who) is sim.players[pid] and sim.body_of(asked) is sim.players[pid]
        d, held = sim.player_talk(asked, n.id), 0
        for k in range(50):                             # 5 s: the resident stays, looks at the player and answers
            sim.tick(0.1)
            held += n.dialog_pid == who
        topic = next((o["id"] for o in (d or {}).get("options", ()) if o["id"].startswith("topic")), "joke")
        e = sim.player_talk(asked, n.id, topic)
        ended = any(m.get("type") == "dialog_end" for _, m in sim.bus.drain())
        check(found and d and d["text"] and held == 50 and e and e["text"] and e["options"] and not ended, f"dialog with the id {asked!r}", f"{n.name}: held {held / 10:.0f} s")
        sim.player_talk(asked, n.id, "bye")
    # a dog follows a player out of a house through the closed door, then goes where it is told
    dog = next(p for p in sim.pets.values() if p.species == "dog")
    e = sim.places.entry[dog.house]
    a, b = sim.inner_point(dog.house), sim._doorstep(dog.house)
    dog.x, dog.y, dog.z = a
    way = sim.nav.find(a, b)
    p = sim.players[1] = PlayerBody(pid=1, x=a[0], y=a[1], z=a[2], name="Тест")
    sim.order(dog.eid, "follow", who="p:1")
    for q in way or ():
        while math.hypot(q[0] - p.x, q[2] - p.z) > 0.16:
            d = math.hypot(q[0] - p.x, q[2] - p.z)
            p.x, p.y, p.z = p.x + (q[0] - p.x) / d * 0.15, q[1], p.z + (q[2] - p.z) / d * 0.15
            sim.tick(0.1)
    for _ in range(80):
        sim.tick(0.1)
    check(way and sim.building_of(dog) is None and math.hypot(dog.x - p.x, dog.z - p.z) < 3, "a dog follows a player through a closed door", f"{math.hypot(dog.x - p.x, dog.z - p.z):.1f} m behind")
    g = sim.nav.nearest_free(p.x + 6, 0.0, p.z, 6.0)
    sim.order(dog.eid, "goto", x=g[0], y=g[1], z=g[2], hours=1.0)
    for _ in range(200):
        sim.tick(0.1)
    check(math.hypot(dog.x - g[0], dog.z - g[2]) < 1.5, "and goes to the point of a quest")
    sim.order(dog.eid, "unfollow")
    sim.players = {}

    # a resident jumps by the same rules as players
    n = next(x for x in sim.npcs.values() if not x.asleep and not x.seated and x.convo is None and x.building is None and x.age < 60)
    sim.observers = [(n.x, n.z)]
    n.near_player, n.path, n.pi = True, [], 0
    n.hop()
    top, seen, t0 = 0.0, False, n.needs["energy"]
    for _ in range(12):
        n._air(0.1)
        top, seen = max(top, n.jump.h), seen or n.out_anim() == "jump"
    check(0.25 < top < 0.5 and seen and not n.jump.airborne and n.needs["energy"] < t0, "a resident jumps and lands", f"{top:.2f} m at 10 Hz")
    sim.observers = []


def stairs_test(sim: Sim) -> None:
    """Somebody who changes the mind on the stairs must find a way from every step."""
    bad, n = [], next(x for x in sim.npcs.values() if not x.asleep and not x.seated and x.convo is None)
    tried = 0
    for b in sorted({x.house for x in sim.npcs.values()}):
        up = next((i for i in sim.places.by_b.get(b, ()) if i["level"] == 1 and i["slots"]), None)
        if up is None or not sim.usable(b):
            continue
        a, q = sim.inner_point(b), up["slots"][0]
        path = [a, *(sim.nav.find(a, (q["ax"], q["ay"], q["az"])) or ())]
        for p, r in zip(path, path[1:]):
            if abs(p[1] - r[1]) < 0.3:
                continue
            for k in (0.3, 0.5, 0.8):
                n.x, n.z = p[0] + (r[0] - p[0]) * k, p[2] + (r[2] - p[2]) * k
                n.y = sim.physics.ground(n.x, n.z, p[1] + (r[1] - p[1]) * k + 0.1)
                tried += 1
                for goal in (a, (q["ax"], q["ay"], q["az"])):
                    n.stop()
                    start = (n.x, n.y, n.z)
                    if not sim.nav.find(start, goal) and not n.off_stairs(goal[1]):
                        bad.append((b, [round(v, 2) for v in start]))
                    elif n.path and not sim.nav.find(n.path[-1][:3], goal):
                        bad.append((b, "end", [round(v, 2) for v in n.path[-1][:3]]))
    n.stop()
    check(tried > 60 and not bad, "a way starts from every step of the stairs", f"{tried} points" if not bad else (len(bad), bad[:3]))


def goods_test(sim: Sim, make: Any) -> None:
    """A dog, a cat and feasts a player has paid for are really there."""
    goods = sim.goods
    check({"pets:dog", "pets:cat"} <= goods.live and "pets" not in goods.live and "pets:rabbit" not in goods.live, "only what works is on sale", sorted(x for x in goods.live if x[:4] in ("pets", "even")))
    q = sim.random_point(0.0, 0.0, 9.0, 5.0)
    p = sim.players[5] = PlayerBody(pid=5, x=q[0], y=q[1], z=q[2], name="Тест")
    sim.homes.assign(5, "Тест")
    sim.economy.ensure(5) if hasattr(sim.economy, "ensure") else None
    sim.economy.transfer("world", "p:5", 5000, "проверка")

    sim.economy.city.s.put("set", "threshold", 9000)            # the governor's approval is tested by ECON

    def live(sec: float) -> None:
        for _ in range(int(sec * 4)):
            sim.tick(0.25)
            sim.bus.drain()
    r = [goods.buy(5, g) for g in ("pets:dog", "pets:cat")]
    live(3)
    mine = sorted((x for x in sim.pets.values() if x.bought), key=lambda x: x.species, reverse=True)
    check(all(r) and [x.species for x in mine] == ["dog", "cat"] and all(0.4 < x.dist_xz(p) < 6 for x in mine), "bought pets come to the owner", [(x.name, round(x.dist_xz(p), 1)) for x in mine] or [x.get("error") for x in r if not x])
    dog, cat = mine
    a, path = (p.x, p.y, p.z), None
    home = sim.home_spot(5)
    goal = sim.inner_point(home["house"])
    for x, y, z, *_ in sim.nav.find(a, goal) or ():
        while math.hypot(x - p.x, z - p.z) > 0.7:
            d = math.hypot(x - p.x, z - p.z)
            p.x, p.y, p.z = p.x + (x - p.x) / d * 0.6, y, p.z + (z - p.z) / d * 0.6
            live(0.25)
    live(12)
    check(dog.dist_xz(p) < 5 and cat.dist_xz(p) < 5, "they walk home with the owner", [round(x.dist_xz(p), 1) for x in mine])
    sim.pets.petted(dog.id, "p:5")
    live(20)
    check(dog.order_ is None and dog.building == home["house"], "petted once more it stays at home", (dog.label, dog.building))
    s2 = make(json.loads(json.dumps(sim.to_state())))
    s2.players[5] = PlayerBody(pid=5, x=p.x, y=p.y, z=p.z, name="Тест")
    for _ in range(40):
        s2.tick(0.25)
    check(sorted(x.name for x in s2.pets.values() if x.bought) == sorted(x.name for x in mine), "a restart keeps them and makes no copies", [x.name for x in s2.pets.values() if x.bought])
    for kind in ("dinner", "garden_party"):
        while not 10 <= sim.clock.hour < 17 or PARTIES[kind]["poi"] and sim.weather.raining:      # a feast in the open waits for the end of the rain
            live(10)
        n, r = PARTIES[kind], goods.buy(5, "events:" + kind)
        live(70)
        e, wet, t1 = next((e for e in sim.events.active.values() if e["kind"] == "party"), None), sim.weather.raining, sim.clock.abs_hours + 48
        while e is None and PARTIES[kind]["poi"] and (wet or any(q.get("wet") for q in sim.parties.plans)) and sim.clock.abs_hours < t1:      # rain at the very hour: it waits, but not for ever
            live(5)
            e = next((e for e in sim.events.active.values() if e["kind"] == "party"), None)
        if not check(r and e, f"{kind}: the feast begins", r.get("error") or (sim.weather.kind, round(sim.clock.hour, 1), sim.parties.plans)):
            continue
        p.x, p.y, p.z = sim.nav.nearest_free(e["x"], e["y"], e["z"], 3.0)
        most, inside, rel = 0, 0, sum(sim.relations.value("n:" + i, "p:5") for i in e["invited"])
        while e["id"] in sim.events.active:
            live(2)
            here = [x for x in (sim.npcs[i] for i in e["invited"]) if x.dist_xz(p) < 12]
            most, inside = max(most, len(here)), max(inside, sum(x.building == home["house"] for x in here))
        got = sum(sim.relations.value("n:" + i, "p:5") for i in e["invited"]) - rel
        check(len(e["came"]) >= n["guests"] * 0.6 and (inside >= 2 or not e.get("inside")) and got > 5, f"{kind}: the guests come and remember it", f"invited {len(e['invited'])}, came {len(e['came'])}, at once {most}, inside {inside}, relations +{got:.0f}")
    del sim.players[5]


def feast_test(sim: Sim) -> None:
    """New Year night by the tree: wishes, not the work and the weather; everybody is quiet for the countdown."""
    from sim.holiday import COUNT, HAPPY, WORDS
    base, t = datetime(2026, 12, 31, 23, 48), [0.0]
    sim.holiday.clock = lambda: base + timedelta(seconds=t[0])
    q = sim.random_point(0.0, 0.0, 9.0, 5.0)
    p = sim.players[5] = PlayerBody(pid=5, x=q[0], y=q[1], z=q[2], name="Тест")
    own = {x for k in WORDS["newyear"].values() for x in k} | set(COUNT) | {h.format(y=2027) for h in HAPPY.values()}
    said, alien, hush, busy, most = Counter(), Counter(), Counter(), 0, 0
    while t[0] < 16 * 60:
        t[0] += 0.25
        sim.tick(0.25)
        by_tree = {n.eid for n in sim.npcs.values() if n.act_name == "event" and n.outdoors and math.hypot(n.x, n.z - 9) < 22}
        talks = sum(x.m[0].eid in by_tree for x in sim.social.talks if x.m)
        most, busy = max(most, talks), busy + talks
        for m in sim.bus.drain():
            d = m[-1] if isinstance(m, tuple) else m
            if d.get("type") != "bubble" or d["id"] not in by_tree or t[0] < 300:
                continue
            text = d["text"]
            text = text.split("! ", 1)[1] if text not in own and "! " in text else text          # «Анна! С Новым годом!»
            said[text] += 1
            if text not in own:
                alien[text] += 1
            if 710 < t[0] < 720 and text not in COUNT:
                hush[text] += 1
    check(sum(said.values()) > 40 and len(said) > 15, "the town talks by the tree", f"{sum(said.values())} lines, {len(said)} different")
    check(not alien, "only wishes on New Year night", alien.most_common(5) or "")
    check(not hush and any(c in said for c in COUNT), "the last seconds are counted together", dict(hush) or "")
    check(most <= 3 and sum(said.values()) < t[0], "few talk at once by the tree", f"most {most} talks, on average {busy / (t[0] * 4):.1f}")
    # the night ends in the middle of a talk about wishes: the talk goes on about something else
    if not sim.social.feast:
        sim.holiday.dev(left=600)
        for _ in range(40):
            sim.tick(0.25)
    crowd = [n for n in sim.npcs.values() if sim.social.at_feast(n)]
    pairs = [(a, b) for a in crowd for b in crowd if a.eid < b.eid]
    talk = next((x for x in sim.social.talks if x.topic[0] == "wish"), None) or next(filter(None, (sim.social.try_talk(a, b, force=True) for a, b in pairs)), None)
    if check(talk, "a talk about wishes by the tree", len(crowd)):
        talk.phase, talk.topic, talk.speaker, talk.left, talk.t = "talk", ("wish", ""), talk.m[0], 4, 1.0
        sim.holiday.dev(left=-10 * 86400)
        err, t0 = "", talk.left
        try:
            for _ in range(80):
                sim.tick(0.25)
        except Exception as e:
            err = repr(e)
        check(not err and sim.social.feast is None and talk.left < t0, "the feast ends in the middle of a talk about wishes", err or f"{talk.left} lines left, topic {talk.topic}")


def town_tests(sim: Sim, make: Any) -> None:
    """New Year, forced winter, lots and moving house (contract 11)."""
    print("\nholiday, lots, moving house")
    s = make(json.loads(json.dumps(sim.to_state())))
    s.nav_budget = 0.05
    s.clock.force_season("winter")
    s.weather.force_snow(0.7)
    s.weather.set("rain")
    check(s.clock.season == "winter" and s.weather.kind == "snow" and s.weather.snow >= 0.7, "winter and snow can be forced", (s.clock.season, s.weather.kind, round(s.weather.snow, 2)))

    s.clock.force_season(None)
    s.weather.force_snow(None)
    if s.holiday is not None:
        a = s.clock.season
        ordinary(s, datetime(2026, 12, 25, 12))
        for _ in range(12):
            s.tick(0.25)
        b = s.clock.season, s.weather.snow
        ordinary(s)
        for _ in range(12):
            s.tick(0.25)
        check(b[0] == "winter" and b[1] >= 0.5 and s.clock.season == a, "the holidays bring winter, then the season returns", (a, b[0], round(b[1], 2), s.clock.season))

    # a lot: nobody enters, builders come, the house stands up again
    b = next((x for x in s.buildings if x.startswith("house_") and s.buildings[x].get("initial") == "plot"), None)
    if check(b, "there are lots", b or ""):
        check(not s.usable(b) and not s.places.inside(b, ("bed", "bed_single", "bed_double")), "an empty lot offers no beds")
        s.bus.emit("building_state", id=b, state="construction", progress=0.1)
        check(s.building_site() == b, "the building site is known")
        s.bus.emit("building_state", id=b, state="built", progress=1.0)
        check(s.usable(b), "a finished house is usable")
        s.bus.emit("building_state", id=b, state="plot", progress=0.0)

    # a house is taken down: the family gets beds elsewhere and sleeps there
    fam = [n for n in s.npcs.values() if n.house == "house_14"] or [next(iter(s.npcs.values()))]
    old = fam[0].house
    s.bus.emit("building_state", id=old, state="demolition", progress=0.0)
    check(all(n.house != old and s.usable(n.house) for n in fam), "residents of a demolished house are rehoused", [(n.id, n.house) for n in fam])
    beds = Counter((n.bed, n.bed_slot) for n in s.npcs.values())
    check(max(beds.values()) == 1, "nobody shares a place in bed", [k for k, v in beds.items() if v > 1] or "")
    for _ in range(720):
        s.tick(0.25)
    check(not any(s.building_of(o) == old for o in [*s.npcs.values(), *s.pets.values()]), "nobody is left inside")
    s2 = make(json.loads(json.dumps(s.to_state())))
    check(all(s2.npcs[n.id].house == n.house and s2.npcs[n.id].bed == n.bed for n in fam) and not s2.usable(old), "the new address survives a restart")
    ok = set()
    while not 3.9 < s.clock.hour < 4.1:
        s.tick(0.25)
        s.bus.drain()
    ok = [n.id for n in fam if n.asleep and n.seated == n._bed_id()]
    check(len(ok) == len(fam), "they sleep in the new beds", f"{len(ok)} of {len(fam)}")

    # everybody comes to the tree at midnight, even out of bed
    p = s.places.pois["poi_plaza"]
    s.bus.emit("event_started", id="ny-test", kind="newyear", title="Новый год", x=p["x"], z=p["z"], place="poi_plaza", r=14, until=s.clock.abs_hours + 3)
    best = 0
    for _ in range(1300):
        s.tick(0.25)
        s.bus.drain()
        best = max(best, sum(1 for n in s.npcs.values() if math.hypot(n.x - p["x"], n.z - p["z"]) < 24))
    check(best >= 34, "the town gathers at the New Year tree", f"{best} of {len(s.npcs)}")
    s.bus.emit("event_ended", id="ny-test")
    for _ in range(1000):
        s.tick(0.25)
        s.bus.drain()
    left = sum(1 for n in s.npcs.values() if n.act_name == "event")
    check(left < 6, "and goes home afterwards", f"{left} still celebrate")


def save_tests(sim: Sim, make: Any) -> None:
    print("\nsave, catching up")
    blob = json.dumps(sim.to_state(), ensure_ascii=False)
    s2 = make(json.loads(blob))
    same = all(abs(s2.relations.value(a, b) - r["v"]) < 0.02 for (a, b), r in sim.relations.d.items())
    check(same and abs(s2.clock.abs_hours - sim.clock.abs_hours) < 1e-6, "clock and relations survive a restart", f"{len(blob) // 1024} KB")
    check(all(s2.npcs[i].money == n.money and s2.npcs[i].plan == n.plan for i, n in sim.npcs.items()), "money and plans too")
    far = [i for i, n in sim.npcs.items() if not n.asleep and not n.seated and s2.standable(s2.npcs[i]) and math.hypot(s2.npcs[i].x - n.x, s2.npcs[i].z - n.z) > 1.0]
    check(len(far) <= 2, "people stand where they stood", far or "")
    for _ in range(300):
        s2.tick(0.2)
    t = WALL()
    h0 = s2.clock.abs_hours
    s2.advance((23.8 - s2.clock.hour) % 24)
    asleep = sum(1 for n in s2.npcs.values() if n.asleep)
    up = [(n.id, round(n.bedtime, 1), n.act_name) for n in s2.npcs.values() if not n.asleep and n.act_name != "order" and 0.7 < (23.8 - n.bedtime) % 24 < 8]      # a fifth of the town goes to bed about midnight, a repairman may be called out
    check(abs(s2.clock.hour - 23.8) < 0.05 and asleep >= 25 and not up, "advance(): at 23:48 everybody sleeps whose time it is", f"{asleep} asleep, late {up}, {s2.clock.abs_hours - h0:.1f} h in {WALL() - t:.1f} s")
    t = WALL()
    s2.advance(12)
    awake = sum(1 for n in s2.npcs.values() if not n.asleep)
    check(awake > 34, "advance(12): the town is up at noon", f"{awake} awake, {WALL() - t:.1f} s")
    own = [n.id for n in s2.npcs.values() if n.asleep and n.seated != n._bed_id()]
    check(not own, "own beds only", own or "")


def repair_test(sim: Sim) -> None:
    """A repairman called to a broken thing inside somebody's house gets in and to the place."""
    print("a repairman in somebody's house")
    n, at = sim.npcs["grigory"], sim.nav.nearest_free(67.8, 0.2, -101.1, 1.0)
    house = sim.building_of_point(at)
    sim.order(n.eid, "goto", x=at[0], y=at[1], z=at[2], hours=2.5, anim="repair", label="Чинит")
    best = 1e9
    for _ in range(1200):
        sim.tick(0.2)
        best = min(best, math.hypot(n.x - at[0], n.z - at[2]))
    check(house and house != n.house and best < 1.0, "gets into the house and to the pipe", (house, round(best, 1), n.act_name))


def far_door_test(sim: Sim) -> None:
    """Far from players a body stands right in front of a leaf which has closed again: it opens it before the next step."""
    print("a far body at a closed leaf")
    n, house = next((n, b) for n in sim.npcs.values() for b in ("house_03",) if n.house != b and not n.seated)
    sim._free(n)
    if n.act is not None:
        n.act.close()
        n.act = None
    n.stop()
    e = sim.places.entry[house]
    sim.doors.grant_guest(n.eid, house, sim.clock.abs_hours + 5)
    n.x, n.y, n.z = sim.nav.nearest_free(e["x"] + e["nx"] * 2.2, e["y"], e["z"] + e["nz"] * 2.2, 2.0)
    path = sim.nav.find((n.x, n.y, n.z), sim.inner_point(house), {n.house, house})
    i = next(k for k, p in enumerate(path) if len(p) > 3 and p[3])
    n.path, n.pi, n.pace = list(path), i + 1, 1.9
    n.x, n.y, n.z = path[i][:3]
    leaf, at = path[i][3], (n.x, n.z)
    was = sim.physics.doors[leaf].solid
    n._walk_far(1.25)
    stays = (n.x, n.z) == at
    for _ in range(6):
        sim.doors.tick(0.25)
    n._walk_far(1.25)
    check(was and stays and (n.x, n.z) != at, "a far body opens a leaf that closed in front of it", (was, stays, n.pi))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=float, default=7)
    ap.add_argument("--dt", type=float, default=0.25)
    ap.add_argument("--quick", action="store_true", help="one day instead of a week")
    ap.add_argument("--near", action="store_true", help="full movement model all the time")
    ap.add_argument("--world", type=Path, default=ROOT / "shared" / "world.json")
    ap.add_argument("--part", type=Path, help="file with the progress: every run simulates --limit seconds more")
    ap.add_argument("--limit", type=float, default=45)
    ap.add_argument("--seed", type=int, default=11)
    a = ap.parse_args()
    world, people = load(a.world)
    physics = Physics(world)
    nav = Nav(world, physics)

    def make(state: Any = None) -> Sim:
        nav.rng.seed(a.seed)
        random.seed(a.seed)
        Clock.looks, Clock.now = 0, Clock.start + (state["clock"]["abs_hours"] * 120 if state else 0)
        return ordinary(Town(world, physics, nav, people, state, a.seed))

    days, t0 = 1 if a.quick else a.days, WALL()
    while True:
        old = pickle.loads(a.part.read_bytes()) if a.part and a.part.exists() else None      # our own file of the previous leg
        sim = make(old and json.loads(old["sim"]))
        w = Watch(sim)
        if old:
            w.__dict__.update(old["watch"], sim=sim)
            w.last.clear()                      # a restart puts sitting people next to their chairs
            sim.social.count, sim.social.by_npc = old["count"], old["by"]
            for k, v in old["served"].items():
                sim.vehicles[k].served = v
        else:
            print(f"world: {len(world['buildings'])} buildings, {len(sim.slots.items)} interacts; residents {len(sim.npcs)}, pets {len(sim.pets)}, vehicles {len(sim.vehicles)}")
        sim.nav_budget = 0.05
        w, done = week(sim, days, a.dt, a.near, w, a.limit if a.part else 1e9)
        if a.part:
            a.part.write_bytes(pickle.dumps({"sim": json.dumps(sim.to_state(), ensure_ascii=False), "watch": {k: v for k, v in w.__dict__.items() if k != "sim"},
                                             "count": sim.social.count, "by": sim.social.by_npc, "served": {k: v.served for k, v in sim.vehicles.items()}}))
        if done:
            break
        if WALL() - t0 > a.limit:
            return 0
    report(sim, w, days)
    judge(sim, w, days)
    check(not sim.guard.errors, "no subsystem failed during the week", dict(sim.guard.errors))      # the guard hides them from the town, not from the test
    sim.observers = []
    while not 11 <= sim.clock.hour < 12:
        sim.tick(0.25)
    noon = json.dumps(sim.to_state())
    talk_tests(sim)
    id_tests(sim)
    stairs_test(make(json.loads(json.dumps(sim.to_state()))))
    save_tests(sim, make)
    town_tests(sim, make)
    feast_test(make(json.loads(noon)))
    goods_test(make(json.loads(noon)), make)
    repair_test(make(json.loads(noon)))
    far_door_test(make(json.loads(noon)))
    speed_test(make(json.loads(noon)))
    print(f"\n{'FAILED: ' + '; '.join(fails) if fails else 'all passed'}")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
