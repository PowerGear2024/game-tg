"""Player jobs on the real town: python -X utf8 tests/test_careers.py [--part data|rules|watch|crowd|new|city|shifts|balance] [--jobs a,b] [--half 1|2]
balance: run --half 1 and --half 2 side by side, each in under a minute.
A bot with human speed and human mistakes walks the real navigation, does every step and is paid by the real economy."""
from __future__ import annotations

import argparse
import json
import math
import random
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from sim import careers as C                   # noqa: E402
from sim.sim import PlayerBody, Sim            # noqa: E402
from world.nav import Nav                      # noqa: E402
from world.physics import Physics              # noqa: E402

DOC = json.loads((ROOT / "shared" / "careers.json").read_text(encoding="utf8"))
fails: list[str] = []


def check(ok, name, info=""):
    print(("  ok   " if ok else "  FAIL ") + name + (f"   [{info}]" if info != "" else ""), flush=True)
    if not ok:
        fails.append(name)
    return bool(ok)


def town(hour=11.0, seed=5, world="world.json"):
    world = json.loads((ROOT / "shared" / world).read_text(encoding="utf8"))
    res = json.loads((ROOT / "shared" / "residents.json").read_text(encoding="utf8"))
    ph = Physics(world)
    sim = Sim(world, ph, Nav(world, ph), res, None, seed)
    if sim.holiday is not None:
        sim.holiday.clock = lambda: datetime(2026, 10, 1, 12)
    if getattr(sim, "careers", None) is None:
        sim.careers = C.Careers(sim, seed=seed)
        sim._systems.append(sim.careers)
    sim.clock.abs_hours = 24 * 3 + hour
    for n in sim.npcs.values():
        sim.put(n)
    sim.careers.T = 1000.0
    sim.careers.now = lambda: sim.careers.T
    sim.careers.wall = lambda: 1.8e9 + sim.careers.T
    for _ in range(8):
        step(sim, 0.25)
    return sim


def step(sim, dt):
    sim.careers.T += dt
    sim.tick(dt)
    for scope, m in sim.bus.drain():
        if scope[0] == "player":
            sim.inbox.setdefault(C.norm(scope[1]), []).append(m) if hasattr(sim, "inbox") else None


def newcomer(sim, pid, place, rank=1, job=None, money=0):
    c = sim.careers
    x, z = c.at(place)
    if place in c.b:
        e = sim.places.entry[place]
        q = sim.nav.nearest_free(e["x"] + e["nx"] * 1.6, 0.0, e["z"] + e["nz"] * 1.6, 3)
    else:
        q = sim.nav.nearest_free(x, 0.0, z, 6)
    b = PlayerBody(pid, *q[:3], name=f"Бот {pid}", money=money, outfit={"top": "tshirt", "topColor": "#ffffff", "hat": "none"})
    b.level = 5
    sim.players[pid] = b
    sim.vitals.join(pid)
    sim.vitals.ensure(pid).update(hunger=55.0, thirst=55.0, energy=55.0)
    if job and rank > 1:
        c.rec[f"p:{pid}"] = {job: {"n": c.wages["rankXpShifts"][rank - 1], "best": 0}}
    if not hasattr(sim, "inbox"):
        sim.inbox = {}
    return b


class Bot:
    """skill 0..1: share of right decisions and steadiness of the hand."""

    def __init__(self, sim, pid, skill=0.85, seed=1, speed=2.9):
        self.sim, self.pid, self.w, self.skill, self.speed, self.r = sim, pid, f"p:{pid}", skill, speed, random.Random(seed)
        self.path, self.goal, self.wait, self.lost, self.walked = [], None, 0.0, 0, 0.0

    @property
    def run(self):
        return self.sim.careers.runs.get(self.w)

    def walk(self, q, dt):
        b, nav = self.sim.players[self.pid], self.sim.nav
        g = (q["x"], q["y"], q["z"])
        if self.goal is None or math.dist(self.goal, g) > 0.8:
            self.goal = g
            acc = {h for (w, h) in self.sim.doors.guests if w == self.w} | self.sim.careers.blocks
            p = nav.find((b.x, b.y, b.z), g, acc)
            if p is None and q.get("who"):
                f = nav.nearest_free(*g, 2.0)
                p = f and nav.find((b.x, b.y, b.z), f[:3], acc)
            if p:
                self.path = [n[:3] for n in p]
            elif not self.path:                             # in the middle of the stairs: go on to their end first
                self.lost += 1
            else:
                self.goal = None
        left = self.speed * dt
        while self.path and left > 0:
            x, y, z = self.path[0]
            d = math.hypot(x - b.x, z - b.z)
            if d <= left:
                b.x, b.y, b.z = x, y, z
                self.path.pop(0)
                left -= d
            else:
                k = left / d
                b.x, b.y, b.z = b.x + (x - b.x) * k, b.y + (y - b.y) * k, b.z + (z - b.z) * k
                left = 0
        b.location = self.sim.physics.locate(b.x, b.y, b.z)

    def reply(self, m):
        """What a person with this skill would answer."""
        k, s, r, ok = m["kind"], m["secret"], self.r, lambda: self.r.random() < self.skill
        if k == "pick":
            return [i if ok() else (i + 1) % 6 for i in s]
        if k in ("sort", "seq", "order"):
            return [v if ok() else (v + 1) % max(2, max(s) + 1) for v in s]
        if k == "bar":
            z, ms = s
            out, t = [], 300.0
            for a, b in z:
                p = (a + b) / 2 + r.gauss(0, (1.25 - self.skill) * 0.16)
                while True:
                    leg = int(t // ms)
                    x = (leg + p) * ms if leg % 2 == 0 else (leg + 1 - p) * ms
                    if x > t + 150:
                        break
                    t = (leg + 1) * ms
                out.append(x)
                t = x
            return out
        if k == "hold":
            a, b, ms = s
            return ((a + b) / 2 + r.gauss(0, (1.25 - self.skill) * 0.16)) * ms
        if k == "mark":
            return [i for i in s if ok()]
        if k == "change":
            v, out = s + (0 if ok() else 2), []
            for c in reversed(C.COINS):
                while v >= c:
                    out.append(c)
                    v -= c
            return out
        if k == "rhythm":
            return [[l, t + r.gauss(0, 90)] for l, t in s if ok()]
        return s if ok() else (s + 1) % 3

    def tick(self, dt):
        run, c = self.run, self.sim.careers
        if run is None:
            return
        self.wait -= dt
        if run["busy"] or self.wait > 0:
            return
        if run["mini"]:
            m = run["mini"]
            a, need = self.reply(m), m["par"] * self.r.uniform(0.75, 1.15)
            if m["kind"] in ("bar", "rhythm") and a:
                need = (a[-1] if m["kind"] == "bar" else a[-1][1]) / 1000 + 0.3
            elif m["kind"] == "hold":
                need = a / 1000 + 0.6
            if c.now() - m["t0"] < need:
                self.wait = need - (c.now() - m["t0"])
                self.keep = a
                return
            c.handle(self.pid, {"cmd": "answer", "n": m["n"], "a": getattr(self, "keep", None) or a})
            self.keep = None
            self.wait = 0.4
            return
        self.keep = None
        q = c._target(run)
        if q is None:
            return
        if c._near(self.w, q) and not c._waiting(run):
            c.handle(self.pid, {"cmd": "act"})
            self.goal = None
        elif not c._near(self.w, q):
            self.walk(q, dt)

    def shift(self, job, dt=0.25, most=420):
        c = self.sim.careers
        err = c.start(self.w, job)
        if err:
            return {"error": err}
        t = 0.0
        while self.run and t < most:
            step(self.sim, dt)
            self.tick(dt)
            t += dt
        step(self.sim, dt)
        end = [m for m in self.sim.inbox.get(self.w, ()) if m.get("type") == "job" and m.get("what") == "end"]
        return {**(end[-1] if end else {"error": "не закончилась"}), "real": t, "lost": self.lost}


# ------------------------------------------------------------------------------------------------ parts
def part_data():
    print("== данные")
    pay = json.loads((ROOT / "shared" / "economy.json").read_text(encoding="utf8"))["wages"]["playerJobs"]
    check(len(DOC["jobs"]) >= 20 and set(DOC["jobs"]) <= set(pay), "работ не меньше 20, у каждой есть строка в economy.json", len(DOC["jobs"]))
    texts, bad = [], []
    for k, j in DOC["jobs"].items():
        ranks = [t.get("rank", 1) for t in j["tasks"]]
        if len(j["ranks"]) != 5 or len(j["tasks"]) < 3 or 1 not in ranks or max(ranks) < 3 and k not in ():
            bad.append(k)
        texts += [s["t"] for t in j["tasks"] for s in t["steps"]] + [j["does"]]
        if len({s.get("do") for t in j["tasks"] for s in t["steps"]}) < 3:
            bad.append(k + ": однообразно")
        for t in j["tasks"]:
            need = {v: any(at in s["at"] for s in t["steps"]) for v, at in (("cl", "@client"), ("pet", "@pet"), ("addr", "h:"))}
            bad += [f"{k}/{t['title']}: {v}" for v, ok in need.items() if not ok and any("{" + v in s["t"] for s in t["steps"]) or v == "cl" and not ok and t.get("say")]
            for s in t["steps"]:
                d, x = s.get("do"), s.get("set")
                ok = {"sort": x in DOC["sorts"], "mark": x in DOC["marks"], "order": s.get("seq") in DOC["orders"] or s.get("gen") in ("num", "abc"), "ask": s.get("quiz") in DOC["quiz"],
                      "pick": x in DOC["sets"] or "order" in t}.get(d, True)
                if not ok:
                    bad.append(f"{k}/{t['title']}/{s['t']}")
    check(not bad, "у каждой работы 5 рангов, новые дела с рангом, разные действия, все ссылки на месте", bad[:4])
    dup = [t for t in set(texts) if texts.count(t) > 3]
    check(not dup, "тексты не повторяются", dup[:4])
    sig = ["|".join(str(s.get("do")) for t in j["tasks"] for s in t["steps"]) for j in DOC["jobs"].values()]
    check(len(set(sig)) == len(sig), "у каждой работы своё сочетание действий")
    # riddles: the right answer gives 1, garbage never passes and never raises
    m, rng, worst = C.Minis(DOC, random.Random(3)), random.Random(4), 1.0
    junk = [None, 5, -1, "x", [], [None], [1e308, 2], {"a": 1}, [[1, 2]], [True] * 5, [float("nan")], float("inf"), ["coffee"] * 99, [[0, float("nan")]]]
    crashed = []
    bot = Bot(None, 0, skill=1.0)
    for k, j in DOC["jobs"].items():
        for t in j["tasks"]:
            for s in t["steps"]:
                if not s.get("do"):
                    continue
                for rank in (1, 3, 5):
                    o = {"set": t["order"]["set"], "want": m.goods(t["order"]["set"], 3)} if t.get("order") else None
                    pub, sec, par, least = m.make(s, rank, o)
                    json.dumps(pub)
                    bot.skill = 1.25
                    a = bot.reply({"kind": s["do"], "secret": sec})
                    a = [[l, t] for l, t in sec] if s["do"] == "rhythm" else a
                    worst = min(worst, C.Minis.score(s["do"], sec, a, 1e6))
                    if least > par * 0.8:
                        crashed.append((k, s["do"], least, par))
                    for g in junk:
                        try:
                            v = C.Minis.score(s["do"], sec, g, 9000)
                            if v is not None and (not 0 <= v <= 1 or v > 0.75 and s["do"] not in ("ask", "mark", "bar")):
                                crashed.append((s["do"], g, v))
                        except Exception as e:             # noqa: BLE001
                            crashed.append((s["do"], g, repr(e)))
    check(worst > 0.98, "верный ответ оценивается в 1", round(worst, 3))
    check(not crashed, "мусор вместо ответа не проходит и не роняет сервер", crashed[:3])
    check(C.Minis.score("bar", ([[0.4, 0.6]], 1000), [2500], 900) is None, "нажатие из будущего не принимается")


def part_rules():
    print("== правила")
    sim = town()
    c = sim.careers
    b = newcomer(sim, 7, "pub_cafe")
    c.handle(7, {"cmd": "board"})
    step(sim, 0.1)
    bd = [m for m in sim.inbox["p:7"] if m.get("what") == "board"][-1]
    check(len(bd["jobs"]) >= 20 and all(j["shiftPay"] > 0 and j["does"] and j["placeName"] for j in bd["jobs"]), "доска показывает все работы с оплатой, местом и описанием", len(bd["jobs"]))
    check(c.start("p:7", "postman") and "p:7" not in c.runs, "начать можно только на месте работы")
    check(c.start("p:7", "nope") and c.start("p:99", "barista"), "чужая работа и игрок не в городе отвергнуты")
    m0 = b.money
    check(c.start("p:7", "barista") is None and c.start("p:7", "barista"), "смена началась, вторую рядом не начать")
    check(b.outfit.get("apron") == "#5a3a26", "рабочая одежда надета")
    run = c.runs["p:7"]
    b.x += 40
    c.handle(7, {"cmd": "act"})
    check(run["mini"] is None and not run["busy"], "издалека работать нельзя")
    b.x -= 40
    for d in ({"cmd": "answer", "n": 1, "a": ["coffee"]}, {"cmd": "answer"}, {"cmd": "act", "quality": 9, "pay": 9999}, {"cmd": 5}, {"cmd": "start", "id": []}, {"cmd": "wear", "on": "x"}):
        c.handle(7, d)
    check(b.money == m0, "поддельные сообщения денег не дают")
    for _ in range(1460):
        step(sim, 0.25)
    end = [m for m in sim.inbox["p:7"] if m.get("what") == "end"]
    check("p:7" not in c.runs and end and end[-1]["net"] == 0 and b.money == m0, "стоять и ждать не оплачивается", b.money - m0)
    check(b.outfit.get("top") == "tshirt" and b.outfit.get("apron") is None, "своя одежда вернулась")
    # robot that answers garbage at once
    b2 = newcomer(sim, 8, "pub_police")
    bot = Bot(sim, 8, 0.0)
    bot.reply = lambda m: []
    r = bot.shift("police_helper")
    check(r.get("net", 99) <= 10, "пустые ответы почти ничего не приносят", r.get("net"))
    # paid once, saved and restored
    sim2_state = None
    b3 = newcomer(sim, 9, "pub_police")
    bot = Bot(sim, 9, 0.9)
    c.start("p:9", "police_helper")
    for i in range(700):
        step(sim, 0.25)
        bot.tick(0.25)
        if c.runs.get("p:9") and c.runs["p:9"]["log"]:
            sim2_state = json.loads(json.dumps(c.to_state()))
            break
    check(sim2_state and "p:9" in sim2_state["runs"], "идущая смена сохраняется")
    c.finish("p:9", "тест")
    got = b3.money
    c.load_state(sim2_state)
    c.resume(9)
    check(got > 0 and b3.money == got, "после перезапуска та же смена не оплачивается второй раз", got)
    c.load_state({"rec": {"p:9": {"baker": {"n": 18, "best": 5}}}})
    check(c.rank("p:9", "baker") == 3 and c.rank("p:9", "clerk") == 1, "ранги сохраняются")
    b3.online = False
    c.start("p:9", "police_helper")
    for _ in range(240):
        step(sim, 0.25)
    check("p:9" not in c.runs, "ушёл из города: смена закрывается сама")
    # a customer who wanders off before his turn is asked again; one who is suddenly far away is not chased
    newcomer(sim, 10, "pub_hall")
    err = c.start("p:10", "bus_guide")
    run = c.runs.get("p:10")
    n = c._body(run["task"]["client"]) if run and run["task"].get("client") else None
    if n is not None:
        c._summon(run, run["task"], True)
        n.end_act()
        for _ in range(20):
            step(sim, 0.25)
        check(c.runs["p:10"]["task"] is run["task"] and n.act_name == "order", "гостя, который отвлёкся, зовут снова", n.act_name)
        was, n.x = run["task"], n.x + 300
        for _ in range(8):
            step(sim, 0.25)
        check(c.runs["p:10"]["task"] is not was, "за тем, кто вдруг далеко, не бегают")
    check(not err and n is not None, "экскурсия началась с гостем", err)
    c.finish("p:10", "тест")
    d = [c.demand(k) for k in c.jobs]
    lim = c.wages["demand"]
    check(min(d) >= lim["min"] and max(d) <= lim["max"] and max(d) - min(d) > 0.1, "спрос дня разный и в пределах таблицы", (min(d), max(d)))
    check(sim.economy.audit() == 0, "ни одна монета не появилась из воздуха", sim.economy.audit())


def one(a):
    """A worker: some shifts of one job. -> list of rows"""
    job, ranks, seeds, skill = a
    out = []
    j = DOC["jobs"][job]
    for rank in ranks:
        for s in range(seeds):
            sim = town(hour=17.0 if "hours" in j else 11.0, seed=11 + s)
            c = sim.careers
            c.demand = lambda _j: 1.0
            place = c.wages["playerJobs"][job]["place"]
            pid = 100 + s
            newcomer(sim, pid, place, rank, job)
            r = Bot(sim, pid, skill, seed=s * 7 + rank).shift(job)
            texts = json.dumps([m for m in sim.inbox.get(f"p:{pid}", ()) if m.get("type") == "job"], ensure_ascii=False)
            out.append({"job": job, "rank": rank, "n": len(r.get("tasks", ())), "hole": "{" in "".join(json.loads(json.dumps([t["step"]["text"] for t in (m for m in sim.inbox.get(f"p:{pid}", ()) if m.get("what") == "shift")]))) or "Покупатель" in texts,
                        "rate": (r.get("pay", 0) + r.get("tips", 0)) / max(0.5, r.get("real", 1) / 60), **{k: r.get(k) for k in ("net", "real", "accuracy", "pace", "lost", "error", "reason", "minutes")}})
    return out


def pool(jobs, ranks, seeds, skill=0.86):
    with ProcessPoolExecutor(max_workers=8) as ex:
        return [r for L in ex.map(one, [(j, (k,), seeds, skill) for j in jobs for k in ranks]) for r in L]


def table(rows):
    for r in rows:
        print(f"    {r['job']:<17}ранг {r['rank']}  дел {r['n']}  {r['real'] or 0:5.0f} с  точность {r['accuracy'] or 0:.2f} темп {r['pace'] or 0:.2f}  {r['rate']:5.1f} в мин  на руки {r['net']}  {r['error'] or r['reason']}{'  нет пути ' + str(r['lost']) if r['lost'] else ''}")


def part_watch():
    print("== честная игра")
    m, rng = C.Minis(DOC, random.Random(3)), random.Random(9)
    steps = [(s, t.get("order")) for j in DOC["jobs"].values() for t in j["tasks"] for s in t["steps"] if s.get("do")]

    def career(shifts, delay, sd, bias=0.0):
        """How the pay goes for hands with this unevenness: delay(par) -> seconds, sd ms of the aim."""
        st, out = {}, []
        for _ in range(shifts):
            for s, o in rng.sample(steps, 16):
                rank = rng.randint(1, 5)
                pub, sec, par, least = m.make(s, rank, {"set": o["set"], "want": m.goods(o["set"], 3)} if o else None)
                k, a = s["do"], None
                if k == "bar":
                    a, t = [], 300.0
                    for lo, hi in sec[0]:
                        leg = int(t // sec[1]) + 1
                        c = (lo + hi) / 2
                        t = (leg + (c if leg % 2 == 0 else 1 - c)) * sec[1]
                        a.append(t + bias + rng.gauss(0, sd))
                elif k == "hold":
                    a = (sec[0] + sec[1]) / 2 * sec[2] + bias + rng.gauss(0, sd)
                elif k == "rhythm":
                    a = [[lane, t + bias + rng.gauss(0, sd)] for lane, t in sec]
                C.Watch.note(st, k, max(least, delay(par)), par, C.Minis.aim(k, sec, a) if a is not None else [])
            out.append(C.Watch.close(st, 0)[0])
        return out, st

    bad = [min(career(30, lambda par: par * rng.lognormvariate(-0.1, sp), sd)[0]) for sp in (0.15, 0.25, 0.4) for sd in (9, 16, 30) for _ in range(25)]
    check(min(bad) == 1.0, "живые люди, даже очень ловкие и ровные, никогда не теряют в оплате", f"{len(bad)} человек по 30 смен")
    for name, d, sd, bias in (("с точностью автомата", lambda par: par * rng.lognormvariate(-0.1, 0.3), 1.0, 0.0), ("с постоянной ошибкой", lambda par: par * rng.lognormvariate(-0.1, 0.3), 2.0, 35.0),
                              ("с одинаковой паузой", lambda par: 1.5 + rng.gauss(0, 0.03), 25.0, 0.0), ("с паузой по длине задания", lambda par: par * 0.6 + rng.gauss(0, 0.03), 25.0, 0.0)):
        out, st = career(16, d, sd, bias)
        first = next((i + 1 for i, v in enumerate(out) if v < 1), 99)
        check(3 <= first <= 12 and out[-1] == 0.5, f"программа {name}: сначала только наблюдение, потом половина оплаты", f"с {first}-й смены")
        st.pop("a", None), st.pop("t", None)
        back = [C.Watch.close(st, 0)[0] for _ in range(8)]
        check(back[-1] == 1.0, "  после нескольких обычных смен ставка возвращается", back)
    # what the client sees of a riddle must not contain its answer in a ready form
    sim = town()
    c = sim.careers
    newcomer(sim, 7, "pub_cafe", 3, "barista")
    c.start("p:7", "barista")
    bot = Bot(sim, 7, 1.0)
    for _ in range(1480):
        step(sim, 0.25)
        bot.tick(0.25)
    M = [m for m in sim.inbox["p:7"] if m.get("what") == "mini" and m.get("kind")]
    check(M and not any({"want", "secret", "answer", "right"} & set(m) for m in M), "готовый ответ игроку не отправляется", len(M))
    check(all("list" not in m for m in M if m["kind"] == "pick"), "мастер помнит заказ сам, списка в сообщении нет")
    x = [m for m in sim.inbox["p:7"] if m.get("what") == "end"]
    xp = getattr(sim.players[7], "xp", 0)
    check(x and x[-1].get("xp") and xp >= x[-1]["xp"] and 3.5 <= x[-1]["xp"] / (x[-1]["minutes"] / 30) <= 6.5, "опыт за смену как за задания, 4–6 в минуту", x and (x[-1].get("xp"), x[-1]["minutes"]))


def part_crowd():
    print("== много работников сразу")
    sim = town()
    c = sim.careers
    c.demand = lambda _j: 1.0
    team = {"barista": 12, "postman": 10, "bus_guide": 10, "electrician": 10}
    bots, pid = {}, 200
    for job, n in team.items():
        for _ in range(n):
            pid += 1
            newcomer(sim, pid, c.where[job][0])
            err = c.start(f"p:{pid}", job)
            bots[pid] = (job, Bot(sim, pid, 0.86, seed=pid), err)
    check(not any(b[2] for b in bots.values()), "все начали смену на одном месте", sorted({b[2] for b in bots.values() if b[2]}))
    own = {}
    for r in c.runs.values():
        own.setdefault(r["job"], []).append(r["task"].get("client"))
    print("    покупатели бариста:", len(set(own["barista"])), "на", len(own["barista"]))
    took = []
    for _ in range(1480):
        step(sim, 0.25)
        t0 = time.perf_counter()
        c._t = 1.0
        c.tick(0.0)
        took.append(time.perf_counter() - t0)
        for _j, b, _e in bots.values():
            b.tick(0.25)
        if not c.runs:
            break
    step(sim, 0.25)
    for job in team:
        E = [next((m for m in sim.inbox[f"p:{p}"] if m.get("what") == "end"), None) for p, b in bots.items() if b[0] == job]
        rate = [(e["pay"] + e["tips"]) / max(1.0, e["minutes"] / 30) for e in E if e]
        check(len(rate) == team[job] and min(len(e["tasks"]) for e in E) >= 2 and min(e["pace"] for e in E) > 0.55, f"{job}: {team[job]} человек вместе, никто никого не задержал",
              f"темп {min(e['pace'] for e in E)}–{max(e['pace'] for e in E)}, в мин {min(rate):.0f}–{max(rate):.0f}")
    took.sort()
    check(took[len(took) * 99 // 100] < 0.05, "сервер успевает: 42 работника", f"в среднем {sum(took) / len(took) * 1000:.1f} мс, 99% шагов до {took[len(took) * 99 // 100] * 1000:.0f} мс")
    check(not any(getattr(n, "act_name", "") == "order" and "заказ" in str(getattr(n, "label", "")) for n in sim.npcs.values()), "после смен никто из жителей не остался стоять у стойки")


def part_new():
    """The three jobs without a place today: the furniture appears in the data, the work switches itself on."""
    print("== новые места")
    sim = town()
    check(not {"hairdresser", "cinema_worker", "transport_driver"} & set(sim.careers.jobs), "без зала, салона и депо этих работ нет")
    fake = {"hairdresser": ("pub_flowers", ["reception_desk", "salon_chair", "mirror", "wash_basin", "cabinet"]), "cinema_worker": ("pub_school", ["ticket_desk", "popcorn_machine", "projector", "cinema_seat", "poster"]),
            "transport_driver": ("pub_garage", ["route_board", "tram_cab", "workbench"])}
    real = {k: i["id"] for k, i in sim.slots.items.items()}
    for job, (b, names) in fake.items():
        next(q for q in sim.world["buildings"] if q["id"] == b)["jobs"] = [job]
        for k, i in enumerate([i for i in sim.slots.items.values() if i.get("b") == b and sim.physics.locate(i["x"], i["y"] + 0.05, i["z"])[0] == b]):
            i["id"] = f"{b}/{names[k % len(names)]}_{k}"
    old = sim.careers
    sim.careers = C.Careers(sim, seed=5)
    sim.careers.inner = json.loads(json.dumps(sim.careers.inner))      # only the jobs see the new furniture, residents keep the old names
    for k, i in sim.slots.items.items():
        i["id"] = real[k]
    sim.careers.T, sim.careers.now, sim.careers.wall = old.T, lambda: sim.careers.T, lambda: 1.8e9 + sim.careers.T
    sim._systems[sim._systems.index(old)] = sim.careers
    for k, (job, (b, _n)) in enumerate(fake.items()):
        check(b in sim.careers.where.get(job, ()), f"{job}: появилась мебель, появилась работа")
        newcomer(sim, 300 + k, b, 3, job)
        r = Bot(sim, 300 + k, 0.86, seed=k).shift(job)
        check(not r.get("error") and len(r["tasks"]) >= 2, f"{job}: смена проходит", (len(r.get("tasks", ())), r.get("net"), r.get("error") or r.get("reason")))


def part_city():
    """The big city: premises of the blocks and squares. All districts by their furniture, the quarter round Freedom Square with walking bots."""
    print("== большой город")
    sys.path[:0] = [str(ROOT), str(ROOT / "tools" / "worldgen" / "city")]
    import area
    import sections
    from types import SimpleNamespace as N
    from sim.objects import to_world
    w, tpl, arch = area.load(str(ROOT / "shared" / "world"))
    things = {i["id"]: i for i in w["interact"]}
    for k, b in enumerate(w["buildings"]):
        if b.get("jobs"):
            w["buildings"][k] = q = sections.expand(b, tpl, arch, 1)
            for i in q["interact"]:
                x, z, rot = to_world(q, i["x"], i["z"], i["rotY"])
                things[i["id"]] = {**i, "x": x, "z": z, "rotY": rot, "b": q["id"]}
    c = C.Careers(N(world=w, slots=N(items=things), bus=N(on=lambda *a: None, push=lambda *a: None)), seed=1)
    want = [(j, q["id"]) for q in [*c.b.values(), *c.pois.values(), *c.units.values()] if q["id"] not in c.blocks for j in q.get("jobs", ())]
    off = [(j, p) for j, p in want if p not in c.where.get(j, ())]
    check(not any(p in L for p in c.blocks for L in c.where.values()), "место работы в многоэтажке: помещение, а не весь дом")
    check(not [p for p in off if p[1] in c.units] and len(off) <= 20, "в каждом помещении есть всё для его работы", f"{len(want) - len(off)} мест, без дела: {sorted({f'{j} {p}' for j, p in off})}")

    flat = ROOT / "shared" / "world" / "area_svobody_flat.json"
    if not flat.exists():
        return print("    нет", flat.name, "- собрать: python tools/worldgen/city/area.py svobody")
    sim = town(world="world/area_svobody_flat.json")
    c = sim.careers
    c.demand = lambda _j: 1.0
    bots, seen = {}, set()
    for job, L in c.where.items():
        for place in L:
            kind = (job, c.units[place]["use"] if place in c.units else place.rsplit("_", 1)[0])
            if place not in c.units and not place.startswith("poi_sq") and place not in ("pub_cafe_3", "pub_shop_2", "pub_bakery_2", "pub_school_4", "pub_police_2") or kind in seen:
                continue
            seen.add(kind)
            pid = 400 + len(bots)
            b = newcomer(sim, pid, c.units[place]["b"] if place in c.units else place, 3, job)
            if place in c.units:
                b.x, b.y, b.z = sim.nav.nearest_free(c.units[place]["x"], c.units[place]["y"], c.units[place]["z"], 4)[:3]
            bots[pid] = (job, place, Bot(sim, pid, 0.86, seed=pid))
    for n, (_j, place, _b) in zip(sim.npcs.values(), list(bots.values()) * 9):      # nobody lives there yet: residents came for a walk
        x, z = c.at(place)
        q = sim.nav.nearest_free(x + 4, 0.0, z, 8)
        if q:
            n.x, n.y, n.z, n.path, n.building = *q[:3], [], sim.physics.locate(*q[:3])[0]
    err = {place: c.start(f"p:{p}", j) for p, (j, place, _b) in bots.items()}
    check(not any(err.values()), "смены начались на месте", {k: v for k, v in err.items() if v})
    apart = [p for p, (_j, place, _b) in bots.items() if place in c.units and any(q.get("id", "").partition("/")[0] == c.units[place]["b"] and c._unit(c.units[place]["b"], q["id"]) != place for q in c.runs[f"p:{p}"]["task"]["spots"])]
    check(not apart, "никого не отправляют в соседний магазин того же дома")
    for _ in range(1480):
        step(sim, 0.25)
        for _j, _p, b in bots.values():
            b.tick(0.25)
        if not c.runs:
            break
    step(sim, 0.25)
    bad = []
    level = sum(j["perHour"] for j in c.wages["playerJobs"].values()) / len(c.wages["playerJobs"]) / 59.4     # the limits below were measured at 59.4 coins an hour
    for p, (job, place, b) in bots.items():
        e = next((m for m in sim.inbox[f"p:{p}"] if m.get("what") == "end"), {})
        rate = (e.get("pay", 0) + e.get("tips", 0)) / max(1.0, e.get("minutes", 0) / 30)
        print(f"    {job:<15}{c.place_name(place)[:40]:<41}дел {len(e.get('tasks', ()))}  темп {e.get('pace')}  в мин {rate:.0f}  {e.get('reason')}")
        if len(e.get("tasks", ())) < 2 or e["pace"] < 0.7 or b.lost or not 28 <= rate / level <= 47:
            bad.append((job, place, len(e.get("tasks", ())), e.get("pace"), round(rate), b.lost))
    check(not bad, f"{len(bots)} разных мест: смены проходят, оплата как в старом квартале", bad)
    check(sim.economy.audit() == 0, "деньги сходятся", sim.economy.audit())


def part_shifts(jobs):
    print("== смены в настоящем городе")
    rows = pool(jobs, (1,), 1)
    table(rows)
    check(all(not r["error"] and r["n"] >= 2 for r in rows), "каждую работу можно пройти до конца", [r["job"] for r in rows if r["error"] or r["n"] < 2])
    check(all(not r["lost"] for r in rows), "до всех точек есть путь", [r["job"] for r in rows if r["lost"]])
    check(all(150 <= (r["real"] or 0) <= 365 for r in rows), "смена длится 3–6 минут", [(r["job"], r["real"]) for r in rows if not 150 <= (r["real"] or 0) <= 365])
    check(not any(r["hole"] for r in rows), "в текстах нет пустых мест", [r["job"] for r in rows if r["hole"]])


def part_balance(jobs):
    print("== заработок в реальную минуту (спрос 1.0)")
    rows = pool(jobs, (1, 3, 5), 1)
    for rank in (1, 3, 5):
        by = {j: sum(r["rate"] for r in rows if r["job"] == j and r["rank"] == rank) for j in jobs}
        mid = sorted(by.values())[len(by) // 2]
        off = {j: round(v / mid, 2) for j, v in by.items() if not 0.75 <= v / mid <= 1.25}
        check(not off, f"ранг {rank}: разброс не больше 25%", f"в среднем {mid:.0f}, от {min(by.values()):.0f} до {max(by.values()):.0f} {off or ''}")
    if fails:
        table(rows)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--part", default="")
    p.add_argument("--jobs", default="")
    p.add_argument("--half", type=int, default=0)
    a = p.parse_args()
    J, t0 = a.jobs.split(",") if a.jobs else [k for k, j in DOC["jobs"].items() if "where" not in j], time.time()
    if a.half:
        J = J[a.half - 1::2]
    for name, fn in (("data", part_data), ("rules", part_rules), ("watch", part_watch), ("crowd", part_crowd), ("new", part_new), ("city", part_city), ("shifts", lambda: part_shifts(J)), ("balance", lambda: part_balance(J))):
        if a.part in ("", name):
            fn()
    print(f"{'ОШИБКИ: ' + ', '.join(fails) if fails else 'всё в порядке'}, {time.time() - t0:.0f} с")
    sys.exit(1 if fails else 0)
