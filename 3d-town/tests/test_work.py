"""CONTRACT §26: bot workers, the governor's income, the cost of living, no life without work.
  python tests/test_work.py                all tests (about 3 minutes)
  python tests/test_work.py --coins        the amount of coins over 60 game days with 10, 100 and 500 players
"""
import json
import math
import random
import sys
import time
from pathlib import Path
from types import SimpleNamespace as NS

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "tests")]

import test_economy as E                                                    # noqa: E402
from sim import vitals as V                                                 # noqa: E402
from sim.economy import RESIDENTS, TABLE, quest_reward                      # noqa: E402
from sim.ledger import ok                                                    # noqa: E402

L, W = TABLE["living"], TABLE["work"]
GOV = E.MAYOR
SHIFT_MIN = 285 / 120 * 60                                                  # one planned shift of careers.py in game minutes
NORMAL = ("borsch", "stew", "sandwich", "pancakes", "omelette", "fish_soup", "salad")
CHEAP = ("bread", "bun", "porridge", "baked_potato", "sandwich")


class Needs:
    """Vitals of a body without a world: the real numbers of vitals.py."""
    effect = V.Vitals.__new__(V.Vitals)
    effect.items = V.load_items()

    def __init__(self):
        self.st = {}

    def ensure(self, pid):
        return self.st.setdefault(str(pid), {"hunger": 70.0, "thirst": 70.0, "energy": 70.0, "warmth": 90.0, "hygiene": 80.0, "health": 100.0, "dead": False})

    def apply(self, pid, eff):
        s = self.ensure(pid)
        for k, v in eff.items():
            if k in s:
                s[k] = max(0.0, min(100.0, s[k] + v))

    def reward_mult(self, pid):
        s = self.ensure(pid)
        return (0.9 if s["hunger"] < 25 else 1) * (0.85 if s["energy"] < 25 else 1)

    def hour(self, pid, act):
        s = self.ensure(pid)
        s["hunger"] = max(0.0, s["hunger"] - V.DRAIN["hunger"] * V.ACTIVITY[act]["hunger"])
        s["health"] = max(0.0, min(100.0, s["health"] + (3 if s["hunger"] > 0 else -V.HEALTH_LOSS["hunger"])))


class Life:
    """Players who are online day and night; every one follows his own strategy."""

    def __init__(self, kinds, days=60, seed=1, city=None):
        self.sim, self.r, self.days = E.FakeSim(), random.Random(seed), days
        self.e = self.sim.economy
        self.v = self.sim.vitals = Needs()
        self.sim.world["buildings"].append({"id": "pub_inn", "x": 0.0, "z": 0.0, "w": 20, "d": 20})
        for b in E.BLOCKS if city is None else city["blocks"]:
            self.e.estate.register_block(b)
        for p in city["plots"] if city else ():
            self.e.estate.register_plot(p)
        self.e.goods.enable("furniture")
        self.gov = self.sim.join(GOV)
        self.kind = {100 + i: k for i, k in enumerate(kinds)}
        self.hosp = V.Vitals(self.sim)                                         # the real hospital: bill, debt and how weak one wakes
        self.visits, self.food = {}, {p: [] for p in self.kind}
        self.low, self.warned, self.home, self.dead, self.hist, self.n = {}, {}, {}, {}, {p: [] for p in self.kind}, 0
        self.supply, self.earned = [], []
        for p in self.kind:
            self.sim.join(p)
        if "gifts" in kinds:
            E.rich(self.sim, 50, 200000)
        self.sim.bus.on("money_low", lambda who, days: self.warned.setdefault(int(who[2:]), []).append((self.day, days)) if int(who[2:]) in self.kind else None)
        self.day = 0

    def op(self, s):
        self.n += 1
        return f"{s}:{self.n}"

    def shift(self, p, q=1.0, job=None):
        r = self.e.pay_shift(p, job or self.r.choice(list(TABLE["wages"]["playerJobs"])), SHIFT_MIN, quality=q, tip=q * .7, tired=self.v.reward_mult(p), op=self.op("shift"))
        if r:
            self.e.living.lunch(p)
        return r

    def quest(self, p, cls):
        r = quest_reward(cls)
        return self.e.reward(p, r["money"], r["xp"], r["rep"], payer=self.r.choice(list(RESIDENTS)[:20]), why="награда за помощь", op=self.op("quest"))

    def eat(self, p):
        e, s, b = self.e, self.v.ensure(p), self.sim.players[p]
        if s["hunger"] > 60:
            return
        for menu in (NORMAL, CHEAP):
            for i in self.r.sample(menu, len(menu)):
                shop = e.shop_for(i, True)
                if shop and e.price(shop, i) <= b.money and e.buy(p, shop, i, 1):
                    e.take(p, i, 1)
                    self.v.apply(p, self.v.effect.effect_of(i))
                    return
        for i in ("fish_raw", "carrot"):
            if e.count(p, i):
                e.take(p, i, 1)
                return self.v.apply(p, self.v.effect.effect_of(i))
        if s["hunger"] < 45:
            e.living.meal(p)

    def coffee(self, p):
        i = self.r.choice(("coffee", "tea", "juice", "kvass"))
        shop = self.e.shop_for(i, True)
        if shop and self.sim.players[p].money > 100 and self.e.buy(p, shop, i, 1):
            self.e.take(p, i, 1)

    def act(self, p, k):
        """The affairs of a day at noon."""
        e = self.e
        if k in ("shift", "normal"):
            self.shift(p, self.r.uniform(.85, 1.15))
        if k in ("normal", "quests"):
            for c in ("story", "small", "medium"):
                self.quest(p, c)
        if k == "gifts":
            for n in (500, 75, 40, 10):
                e.pay_player(50, p, n)
            if self.day == 0:
                e.reward(p, 75, why="новогодний подарок", payer="world")
        if k == "nature":
            for i, n in (("fish_raw", 14), ("carrot", 8), ("mushroom", 5), ("berries", 5)):
                e.give(p, i, n)
                shop = next((s for s in ("pub_cafe", "pub_shop") if e.accepts(s, i) and e.is_open(s)), None)
                for _ in range(max(0, e.count(p, i) - (4 if i in ("fish_raw", "carrot") else 0))):
                    if not shop or not e.sell(p, shop, i, 1):
                        break
        if k == "deposits":
            if self.day == 0:                                   # his start coins are not accepted: give him the best case, earned ones
                e.priv.put("locked", f"p:{p}", None)
                assert e.bank.open(p, "month", 600)
            elif e.balance(p) < 100:
                for d in e.bank.of(p):
                    e.bank.close(p, d["id"])
        if k == "broke_shift" and self.low.get(p) is not None:
            self.shift(p, 1.0, "street_cleaner")

    def run(self):
        e = self.e
        self.supply.append(e.supply())
        while self.sim.clock.hour != 0:
            self.sim.run(1)
        for self.day in range(self.days):
            for h in range(24):
                self.sim.run(1)
                for p, k in self.kind.items():
                    self.v.hour(p, "sleep" if h < 7 or h > 22 else "walk")
                    if k == "hospital" and self.v.ensure(p)["health"] <= 0:
                        self.hospital(p)
                    self.food[p].append(self.v.ensure(p)["hunger"])
                    if h in (8, 13, 19):
                        self.eat(p)
                    elif h == 16:
                        self.coffee(p)
                    elif h == 12:
                        self.act(p, k)
                        if k == "normal":
                            self.joys(p) if p in self.home else self.want_home(p)
            for p in self.kind:
                m = e.balance(p) + sum(d["amount"] for d in e.bank.of(p))
                self.hist[p].append(m)
                if m < e.living.per_day(p) / 2:                  # cannot pay the next day any more
                    self.low.setdefault(p, self.day + 1)
                if self.v.ensure(p)["health"] <= 0:
                    self.dead.setdefault(p, self.day + 1)
            self.supply.append(e.supply())
        assert e.audit() == 0
        return self

    def hospital(self, p):
        d = self.hosp.die(p, "hunger")
        st = self.hosp.ensure(p)
        st.update(dead=False, summary=None)
        self.v.ensure(p).update({k: self.hosp._wake_value(st) for k in V.KEYS}, health=V.WAKE_HEALTH)
        self.visits.setdefault(p, []).append((self.day + 1, d["bill"]["coins"], d["bill"]["debt"], d["needs"]))

    def joys(self, p):
        """Who has a home furnishes it and goes to the cinema."""
        e, b = self.e, self.sim.players[p]
        if self.r.random() < .4:
            e.charge(p, "cinema")
        gid = f"furniture:{self.r.choice(list(TABLE['goods']['furniture']))}:{self.r.choice(('simple', 'good', 'premium'))}"
        if e.goods.price(gid) < b.money - 600:
            e.goods.buy(p, gid)
            self.answer(p)

    def answer(self, p):
        for a in self.e.city.s.rows("apps"):
            if a["status"] == "wait" and a["who"] == f"p:{p}":
                self.e.city.decide(GOV, a["id"], True)

    def want_home(self, p):
        s, b = self.e.estate, self.sim.players[p]
        if b.money < TABLE["property"]["floorPrice"]:
            return
        best = next((u for _, u, _, _ in s._market() if s.status(u) == "free"), None)
        if best and b.money >= s.price(best) + 200 and s.buy(p, best):
            self.answer(p)
            if s.owner(best) == f"p:{p}":
                self.home[p] = self.day + 1


def test_table():
    day = L["rent"] + L["utilities"] + L["transport"] + L["foodPerDay"]
    assert 5 <= TABLE["start"]["money"] / day <= 7 and L["sidePerDay"] <= day / 2
    jobs = TABLE["wages"]["playerJobs"]
    worst = min(j["perHour"] for j in jobs.values()) * SHIFT_MIN / 60 * TABLE["wages"]["demand"]["min"]
    assert worst > L["sidePerDay"], worst                                    # gifts of a day are smaller than the worst shift
    assert set(W["easyJobs"]) <= set(jobs)


def test_hospital_is_no_way_to_live():
    """Who never works and lets the ambulance feed him ends in debt up to the ceiling and weak; one shift a day is far better."""
    t = Life(["hospital"] * 4 + ["shift"] * 4).run()
    avg = lambda a: sum(a) / len(a)                                         # noqa: E731
    out = {k: {"coins60": [t.hist[p][-1] for p in ps], "debt": [t.e.living.row(p)["debt"] for p in ps], "food30": [round(avg(t.food[p][-720:])) for p in ps],
               "visits": [len(t.visits.get(p, ())) for p in ps], "first": [t.visits.get(p, [None])[0] for p in ps]} for k in ("hospital", "shift") for ps in [[p for p in t.kind if t.kind[p] == k]]}
    print(json.dumps(out, ensure_ascii=False))
    a, b = out["hospital"], out["shift"]
    assert set(a["debt"]) == {L["debtMax"]} and max(a["coins60"]) < L["foodPerDay"] and min(a["visits"]) > 20, a
    assert max(a["food30"]) < 30 and min(b["food30"]) > 2 * max(a["food30"]) and not any(b["visits"]) and min(b["coins60"]) > 1000, out
    for p, v in t.visits.items():
        assert [x[3] for x in v][-20:] == [30] * 20 and all(x[1] + x[2] <= L["hospitalMax"] for x in v) and not any(x[2] for x in v[-10:]), v
        m = t.e.balance(p)                                                  # the way out is always open: a simple job today, paid at once
        r = t.shift(p, 0.8, "street_cleaner")
        assert r and t.e.balance(p) > m and t.e.living.row(p)["debt"] < L["debtMax"] and t.v.ensure(p)["hunger"] >= 40, r


def test_strategies():
    """Nobody lives without work; one shift helps everybody; a working player lives well and buys a home."""
    kinds = ["never"] * 3 + ["quests"] * 3 + ["gifts"] * 3 + ["nature"] * 3 + ["deposits"] * 3 + ["shift"] * 3 + ["normal"] * 5 + ["broke_shift"] * 3
    t = Life(kinds).run()
    out = {}
    for k in dict.fromkeys(kinds):
        ps = [p for p in t.kind if t.kind[p] == k]
        out[k] = {"broke": [t.low.get(p) for p in ps], "home": [t.home.get(p) for p in ps], "coins60": [t.hist[p][-1] for p in ps], "dead": [t.dead.get(p) for p in ps],
                  "warned": [t.warned.get(p, [(None, None)])[0] for p in ps], "debt": [t.e.living.row(p)["debt"] for p in ps]}
    print(json.dumps(out, ensure_ascii=False))
    assert all(5 <= d <= 7 for d in out["never"]["broke"] + out["broke_shift"]["broke"]), out["never"]
    for k in ("quests", "gifts", "nature", "deposits"):
        assert all(out[k]["broke"]), (k, out[k])
    for k in ("never", "quests", "gifts", "nature", "deposits"):            # warned at least a day before the coins are gone
        assert all(w[0] is not None and w[0] + 1 < b for w, b in zip(out[k]["warned"], out[k]["broke"])), (k, out[k])
    assert not any(out["shift"]["broke"]) and min(out["shift"]["coins60"]) > 1000 and not any(out["shift"]["dead"]), out["shift"]
    assert all(h and 8 <= h <= 14 for h in out["normal"]["home"]) and not any(out["normal"]["broke"]), out["normal"]
    assert not any(out["broke_shift"]["dead"]) and min(out["broke_shift"]["coins60"]) > 500, out["broke_shift"]
    idle = [t.hist[p][-1] - t.hist[p][-20] for p, k in t.kind.items() if k == "quests"]
    assert max(idle) <= 0, idle                                              # two weeks without work: errands bring nothing any more
    # saved by one shift: whoever is broke gets coins for a day, his waiting rewards and the canteen again
    for p in [p for p, k in t.kind.items() if k in ("never", "quests", "gifts", "nature", "deposits")]:
        t.v.st[str(p)] = {"hunger": 5.0, "thirst": 5.0, "energy": 10.0, "warmth": 50.0, "hygiene": 10.0, "health": 40.0, "dead": False}
        t.e.worked_today.clear()
        m = t.e.balance(p)
        r = t.shift(p, 0.8, "street_cleaner")
        got = t.e.balance(p) - m
        assert r and got >= L["foodPerDay"] and t.v.ensure(p)["hunger"] >= 45 and t.e.living.row(p)["meals"] == 0, (t.kind[p], got)
        assert t.quest(p, "medium")["money"] == 75
    return out


def test_free_meal():
    t = Life(["never"])
    e, p = t.e, 100
    got = []
    for d in range(6):
        t.v.st["100"]["hunger"] = 20.0 if "100" in t.v.st else t.v.ensure(100)["hunger"]
        t.v.ensure(100)["hunger"] = 20.0
        got.append(bool(e.living.meal(p)))
        assert not e.living.meal(p)
        t.sim.run(24)
    assert got == [True, True, True, False, False, False]
    e.pay_shift(p, "street_cleaner", SHIFT_MIN)
    t.v.ensure(100)["hunger"] = 20.0
    assert e.living.meal(p)
    t.sim.players[p].x = 500.0
    t.sim.run(24)
    t.v.ensure(100)["hunger"] = 20.0
    assert not e.living.meal(p)                                              # only at the canteen


def test_hospital_debt():
    t = Life(["never"])
    v, free = t.e.living, L["hospitalFreeDays"]
    call = lambda n: t.e.run(t.op("h"), "hospital", "p:100", lambda: ok(got=v.charge(100, n)))["got"]
    assert call(40) == 0 and v.row(100)["debt"] == 0                          # a newcomer owes nothing
    t.sim.run(24 * free + 1)
    had = v.row(100)["debt"]
    assert call(40) == 40 and v.row(100)["debt"] == had + 40 and call(-5) == 0
    assert call(9999) == L["debtMax"] - had - 40 and call(1) == 0 and v.row(100)["debt"] == L["debtMax"] and t.e.audit() == 0


def test_debt():
    t = Life(["never"])
    e, p, b = t.e, 100, t.sim.players[100]
    e.transfer(p, "world", b.money, "тест")
    seen = []
    for _ in range(30):
        t.sim.run(24)
        seen.append(e.living.row(p)["debt"])
    bill = sum(e.living.bill_of(p).values())
    assert max(b - a for a, b in zip(seen, seen[1:])) <= bill / 2 + 1 and seen[-1] == L["debtMax"] and b.money == 0
    assert e.estate.starter_unit(p) or t.sim.homes.homes[str(p)]             # the flat stays his
    r = e.pay_shift(p, "street_cleaner", SHIFT_MIN)
    assert r["debt"] == -(-r["net"] * L["plans"][1] // 1) and b.money == r["net"] - r["debt"]
    e.living.handle(p, {"cmd": "plan", "share": 0.5})
    assert e.living.row(p)["plan"] == 0.5
    for bad in (True, 7, "0.5", None, float("nan")):
        e.living.handle(p, {"cmd": "plan", "share": bad}), e.living.handle(p, {"cmd": "pay", "amount": bad})
    assert e.living.row(p)["plan"] == 0.5
    e.transfer("world", p, 1000, "тест")
    assert e.living.pay_debt(p, 5000) and e.living.row(p)["debt"] == 0 and e.audit() == 0


def crew(players=0):
    """A town with careers in miniature: runs of players are set by hand."""
    sim = E.FakeSim()
    sim.join(GOV)
    for p in range(100, 100 + players):
        sim.join(p)
    sim.work = sim.economy.work
    for i, r in RESIDENTS.items():
        sim.npcs[i].work, sim.npcs[i].age = r[3], r[1]
    sim.runs = {}
    where = {k: [j["place"]] for k, j in TABLE["wages"]["playerJobs"].items()}
    sim.careers = NS(where=where, runs=sim.runs, b={}, _open=lambda job, place: (True, [8, 22]), say=lambda *a, **k: None, place_name=lambda p: p, at=lambda p: (0.0, 0.0), shift_pay=lambda j, w: 150)
    return sim


def day(sim, hours=24):
    sim.run(hours, 0.25)


def test_handover():
    sim = crew(2)
    w, log = sim.work, []
    sim.bus.on("bot_shift", lambda who, place, job, state: log.append((round(sim.clock.abs_hours, 2), who, state)) if job == "barista" else None)
    sim.run(1, 0.05)
    q = w.posts["pub_cafe", "barista"]
    assert w.worker("pub_cafe", "barista") and w.duty(q["people"][0])["state"] == "work"
    sim.runs["p:100"] = {"job": "barista", "place": "pub_cafe"}
    t0 = sim.clock.abs_hours
    sim.run(1, 0.05)
    assert [s for _, _, s in log] == ["handover", "rest"] and log[1][0] - t0 <= 0.4, log
    fix = w.s.t["now"]["day"]["fix"].get("pub_cafe", 0)
    sim.run(2, 0.05)
    assert w.duty(q["people"][0])["state"] == "rest" and w.worker("pub_cafe", "barista") is None
    assert w.s.t["now"]["day"]["fix"]["pub_cafe"] - fix <= 2.1                 # only the waiter earns while the player holds the bar
    del sim.runs["p:100"]
    t1 = sim.clock.abs_hours
    sim.run(2, 0.05)
    assert log[-1][2] == "work" and log[-1][0] - t1 <= 1.0, log
    assert all(q["people"][0] or (q["place"], q["job"]) in {(v["place"], v["job"]) for v in w.vacant()} for q in w.posts.values())


def test_governor_income():
    sim = crew(20)
    e, w, g = sim.economy, sim.work, sim.players[GOV]
    sim.run(14)
    for _ in range(3):
        m, living = g.money, e.living.row(GOV)["bill"]
        day(sim)
        cap = w.cap(21)
        bills = round((e.living.row(GOV)["bill"] - living) / 24) * sum(e.living.bill_of(GOV).values())
        assert 0 < g.money - m + bills <= cap, (g.money - m, bills, cap)
    sim.run(12)
    r = w.report()
    assert r["days"] and all(d["total"] <= r["cap"] for d in r["days"]) and r["bots"] >= 25 and len(r["kinds"]) == len(TABLE["wages"]["playerJobs"])
    assert e.audit() == 0 and e._holder(f"p:{GOV}") is g
    m = g.money                                                                # the same day is never paid twice
    d = dict(w.s.t["now"]["day"], day=w.s.rows("days")[-1]["day"])
    w._settle(d)
    assert g.money == m
    del sim.players[GOV]                                                       # away: the coins wait for him
    before = e.balance(GOV)
    day(sim)
    assert e.balance(GOV) > before and e.audit() == 0


def test_switch_is_no_exploit():
    out = []
    for flip in (False, True):
        sim = crew(3)
        w = sim.work
        assert not w.switch(100, "barista", False) and not w.switch(GOV, "nojob", False) and not w.switch(GOV, "barista", "x")
        sim.run(14)
        for h in range(48):
            if flip:
                for k in list(TABLE["wages"]["playerJobs"])[:12]:
                    w.switch(GOV, k, h % 2 == 1)
            sim.run(1, 0.25)
        out.append(sim.economy.flows["выручка работников города"])
    assert out[1] <= out[0], out
    for k in TABLE["wages"]["playerJobs"]:
        w.switch(GOV, k, False)
    day(sim, 48)
    assert sim.economy.work.s.rows("days")[-1]["total"] == 0 and w.report()["bots"] == 0


def test_business_wage():
    for owner in (5, GOV):
        sim = crew()
        e, z = sim.economy, sim.economy.business
        if owner == 5:
            E.rich(sim, 5, 60000)
        else:
            e.transfer("world", GOV, 60000, "тест")
            e.priv.put("locked", f"p:{GOV}", None)
        z.register({"id": "u", "kind": "cafe", "name": "Кафе"})
        assert z.buy(owner, "u")
        if owner == 5:
            E.approve_all(sim)
        assert z.s.get("biz", "u")["clerk"]                                    # the bot is there from the first day
        z.money(owner, "u", 5000, True)
        sim.run(2)
        got = []
        e.on_book.append(lambda a, b, n, why: got.append((a, b, n)) if why == "зарплата продавца" else None)
        for _ in range(4):
            sim.skip(1)
            sim.run(3)
        assert got and all(b == ("world" if owner == GOV else f"p:{GOV}") for _, b, _ in got), got       # the governor cannot pay himself
        assert e.audit() == 0


def test_exploits():
    t = Life(["never", "never"])
    e = t.e
    a, b = 100, 101
    m = e.balance(a) + e.balance(b)
    for n in (1, 75, 500):                                                     # twins: start coins do not move
        assert not e.pay_player(a, b, n)
    for _ in range(50):                                                        # many tiny shifts of one minute: pay for minutes, and small jobs add up honestly
        e.pay_shift(a, "barista", 1, op=t.op("s"))
    assert not e.living.fresh(a)
    e.pay_shift(a, "baker", 10, op="same")
    x = e.balance(a)
    for _ in range(20):                                                        # leaving at the pay moment, repeated messages
        assert e.pay_shift(a, "baker", 10, op="same").get("dup")
    assert e.balance(a) == x and e.living.fresh(a)
    e.worked_today.clear()
    j = list(TABLE["wages"]["playerJobs"])
    x = e.balance(b)
    for i in range(48):                                                        # jumping between jobs: the same as one job for the same minutes
        e.pay_shift(b, j[i % len(j)], 10, op=t.op("s"))
    jump = e.balance(b) - x
    e.worked_today.clear()
    e.priv.put("day", f"p:{a}", None)
    x = e.balance(a)
    e.pay_shift(a, "mechanic", 480, op=t.op("s"))
    assert jump <= (e.balance(a) - x) * 1.05, jump
    p = Life(["never"])                                                        # buying cooked food and selling it is no work
    p.e.buy(100, "pub_shop", "bread", 1)
    n = p.e.living.row(100)["min"]
    p.e.sell(100, "pub_shop", "bread", 1)
    assert p.e.living.row(100)["min"] == n and p.e.balance(100) < 1000
    for _ in range(200):                                                       # quests for a person without work: a part now, the rest is limited
        p.quest(100, "medium")
    assert p.e.balance(100) <= 1000 + L["sidePerDay"] and p.e.living.row(100)["held"] == L["heldMax"]
    assert p.e.living.terms(100) == {"now": p.e.living.side_left(100), "wait": 0, "held": L["heldMax"]}      # what the windows tell about rewards
    p.e.pay_shift(100, "street_cleaner", SHIFT_MIN)
    assert p.e.living.terms(100) is None and p.e.living.row(100)["held"] == 0
    assert e.audit() == 0 and p.e.audit() == 0


def test_save():
    sim = crew(3)
    sim.run(30, 0.5)
    st = json.loads(json.dumps(sim.economy.to_state()))
    s2 = crew()
    s2.clock.abs_hours = sim.clock.abs_hours
    s2.economy.load_state(st)
    assert s2.economy.living.row(100) == sim.economy.living.row(100) and s2.work.s.rows("days") == sim.work.s.rows("days") and s2.work.governor() == f"p:{GOV}"


def test_real_town():
    """The real simulation: a hungry player starts the easy job at night, works it to the end; the baker hands his place over and comes back."""
    import test_careers as C
    sim = C.town(hour=12.0)
    c, w = sim.careers, sim.work
    b = C.newcomer(sim, 7, "pub_hall")
    sim.vitals.ensure(7).update(hunger=5.0, thirst=5.0, energy=12.0, hygiene=5.0, warmth=20.0)
    jobs = w.offers(7, 3)
    assert len(jobs) == 3 and any(j["easy"] for j in jobs) and all(j["x"] or j["z"] for j in jobs), jobs
    assert "поешьте" in (c.start("p:7", "clerk") or "") and c._open("street_cleaner", "pub_hall")[0]
    sim.clock.abs_hours += 0
    r = C.Bot(sim, 7, 0.85).shift("street_cleaner")
    assert r.get("net", 0) >= L["foodPerDay"] and r["lunch"] and b.money == r["net"] and sim.vitals.ensure(7)["hunger"] > 25, r
    row = next(x for x in c.board("p:7")["jobs"] if x["id"] == "street_cleaner")
    assert row["easy"] and "worker" in row
    sim.clock.abs_hours += 12
    assert c._open("street_cleaner", "pub_hall")[0]                            # and at night
    return {"net": r["net"], "offers": [(j["title"], j["placeName"], j["dist"], j["bot"]) for j in jobs]}


def test_city_bots():
    """The big city with its townspeople: a player takes the place of a barista, she leaves, and is back within a game hour."""
    import test_townsfolk as F
    s = F.town(10.5)
    c, w, folk = s.careers, s.work, s.folk
    w.build()
    place = next(p for p in c.where["barista"] if p in c.units and None not in w.posts[p, "barista"]["people"] and c._open("barista", p)[0] and folk.on_duty(p))
    q, u = w.posts[place, "barista"], c.units[place]
    b = F.player(s, 1, u["x"], u["z"]) or s.players[1]
    b.x, b.y, b.z = s.nav.nearest_free(u["x"], u["y"], u["z"], 4)[:3]
    F.run(s, 20)
    who = folk.on_duty(place)
    assert who == w.person(q) and w._works(q) and w.worker(place, "barista")["name"] == folk.people[who].name, (who, q)
    err = c.start("p:1", "barista")
    assert not err, err
    for k in range(120):
        F.run(s, 1)
        if q["state"] == "rest" and folk.people[who].activity["kind"] != "work":      # others of the place go on working
            break
    left, states = k, [q["state"], folk.people[who].activity["kind"]]
    c.finish("p:1", "тест")
    t0 = s.clock.abs_hours
    for k in range(240):
        F.run(s, 1)
        if folk.people[who].activity["kind"] == "work" and w._works(q):
            break
    back = s.clock.abs_hours - t0
    assert states[0] == "rest" and states[1] != "work" and back <= 1.25 and q["state"] == "work", (states, back)
    t = []
    for _ in range(40):
        t1 = time.perf_counter()
        w.tick(W["stepHours"])
        t.append(time.perf_counter() - t1)
    r = w.report()
    return {"posts": len(w.posts), "withoutPerson": len(w.vacant()), "bots": r["bots"], "leftAfterSec": left, "backAfterGameHours": round(back, 2), "tickMs": round(sorted(t)[20] * 1e3, 2)}


def test_whole_city():
    """The real city in the New Year holidays: everybody hired, the fair sells, a player behind the stall, the messages of the UI."""
    import test_townsfolk as F
    from datetime import datetime
    from cityworld import load
    from sim.sim import Sim
    from world.nav import Nav
    from world.physics import Physics
    solid, world = load(str(F.ROOT / "shared/world"))
    ph = Physics(solid)
    nav = Nav(solid, ph)

    def start(state=None, day=datetime(2027, 1, 2, 12)):
        s = Sim(world, ph, nav, F.PEOPLE, state, 5)
        s.holiday.clock = lambda: day
        if state is None:
            s.clock.abs_hours = 24 + 11.0
        s.nav_budget = 0.05
        return s
    s = start()
    w, c, e, folk = s.work, s.careers, s.economy, s.folk
    assert c.where["fair_seller"] == [f"fair_{i}" for i in range(1, 7)], c.where.get("fair_seller")
    w.build()
    before = len(w.vacant())
    slow = []
    for _ in range(400):
        t = time.perf_counter()
        w.tick(W["stepHours"])
        slow.append(time.perf_counter() - t)
        if w._gaps is not None and not w._gaps:
            break
    empty = w._empty()
    hired = w.s.rows("hired")
    out = {"posts": len(w.posts), "vacantBefore": before, "vacantNow": len(w.vacant()), "hired": len(hired), "idleLeft": len(w._idle), "emptyShopHours": round(sum(b - a for *_, a, b in empty)), "shopHours": round(sum(max(0, min(q["hours"][1], 23) - max(q["hours"][0], 8)) for q in {q["place"]: q for q in w.posts.values()}.values())), "stepMs": [round(sorted(slow)[len(slow) // 2] * 1e3, 1), round(max(slow) * 1e3, 1)]}
    assert len({r["id"] for r in hired}) == len(hired) and out["vacantNow"] == 0, out
    F.run(s, 30)
    # the fair
    p = e.fair.pois["fair_5"]
    i = s.slots.interact("w/fair_5")
    b = s.players[1] = F.PlayerBody(1, *s.nav.nearest_free(i["x"], i["y"], i["z"], 3)[:3], name="И1", money=500)
    F.run(s, 150)
    who = folk.on_duty("fair_5")
    assert who and folk.people[who].body is not None and math.hypot(folk.people[who].body.x - p["x"], folk.people[who].body.z - p["z"]) < 2.5, (who, folk.people[who].body and (folk.people[who].body.x, folk.people[who].body.z), p)
    m = e.shop_view("fair_5")
    assert m["open"] and {"sparkler", "glass_ball", "toy_bear"} <= {x["id"] for x in m["items"]}, m
    had = b.money
    r = e.buy("p:1", "fair_5", "sparkler", 2)
    assert r and b.items["sparkler"] == 2 and had - r["balance"] == r["price"] and e.balance("fair_5") > 0, r
    assert not e.sell("p:1", "fair_5", "sparkler", 1) and e.shop_for("sparkler")
    assert w._now(1)["cust"].get("fair_5", 0) > 0
    # the governor sends the sellers home: nobody sells; then a player stands there
    w.s.put("off", "fair_seller", True)
    w.tick(W["stepHours"])
    assert not e.is_open("fair_5")
    b.x, b.y, b.z = s.nav.nearest_free(p["x"], p["y"], p["z"], 2)[:3]
    err = c.start("p:1", "fair_seller")
    assert not err and c.runs["p:1"]["place"] == "fair_5" and not {q.get("id") for q in c.runs["p:1"]["task"]["spots"]} - {"w/fair_till_5", None} and e.is_open("fair_5") and not e.is_open("fair_6"), err
    steps = [c.runs["p:1"]["task"]["title"], [q.get("id") for q in c.runs["p:1"]["task"].get("spots", ())][:3]]
    c.finish("p:1", "тест")
    w.s.put("off", "fair_seller", None)
    F.run(s, 30)
    # a free meal near every house; the post offices of the city give work
    eat = s.living._places()
    far = {q["id"]: round(min(math.hypot(q["x"] - k["x"], q["z"] - k["z"]) for k in eat)) for q in world["buildings"]}
    assert max(far.values()) <= 300 and len(eat) < 40, max(far.items(), key=lambda t: t[1])
    k = eat[-1]
    at = (b.x, b.y, b.z)
    b.x, b.z = k["x"], k["z"]
    near = s.living.state("p:1")["meals"]
    assert near["near"] and near["places"][0]["id"] == k["id"] and len(near["places"]) == 3 and near["places"][0]["dist"] <= near["places"][1]["dist"], near
    b.x, b.y, b.z = at
    assert {"pub_post_3", "pub_post_4", "pub_post_5"} <= set(c.where["postman"]) & set(c.where["courier"])
    assert not [q.id for q in folk.people.values() if q.work and w.duty(q.eid) is None]
    out["canteens"], out["farthestHouse"] = len(eat), max(far.values())
    # the messages
    r, l = w.report(), s.living.state("p:1")
    assert r["ever"] >= r["today"] and l["meals"]["places"][0]["x"] is not None and l["meals"]["near"] is False and all("here" in j for j in l["jobs"]), l["meals"]
    z = s.business.list_msg("p:1", {"free": True, "max": 9000})
    a = z["districts"][0]
    y = s.business.list_msg("p:1", {"district": a["id"]})
    assert z["units"] == sorted(z["units"], key=lambda u: u["price"]) and all(u["price"] <= 9000 for u in z["units"]) and {u["district"] for u in y["units"]} == {a["name"]} and y["units"][0]["x"] is not None, y["units"][:1]
    v = s.business.list_msg("p:1", {"cmd": "unit", "id": y["units"][0]["id"]})
    assert [u["id"] for u in v["units"]] == [y["units"][0]["id"]] and "page" not in v
    k = s.business.map_msg()["places"]
    assert len(k) > 450 and all(len(q) == 6 and isinstance(q[3], int) and q[2] and q[5] in (0, 1, 2) for q in k) and any(q[0] == "pub_tramdepot" for q in k), [q for q in k if not q[2]][:3]
    out["mapKB"] = round(len(json.dumps(k, ensure_ascii=False).encode()) / 1024, 1)
    f = s.estate.list_msg("p:1", {"kind": "flat"})["items"][0]
    assert f["x"] is not None, f
    # a restart keeps the people; in spring the stalls are closed and their sellers free
    st = json.loads(json.dumps(s.to_state()))
    s2 = start(st)
    s2.work.build()
    F.run(s2, 20)
    same = {(r["id"], r["place"]) for r in s2.work.s.rows("hired")} == {(r["id"], r["place"]) for r in hired}
    assert same and not s2.work.vacant() and s2.economy.fair.open("fair_1")
    s3 = start(st, datetime(2027, 4, 2, 12))
    for _ in range(40):
        s3.work.tick(W["stepHours"])
    assert not s3.economy.is_open("fair_1") and not [r for r in s3.work.s.rows("hired") if r["place"].startswith("fair_")] and not s3.folk.workers("fair_1")
    assert all(s3.careers._open("fair_seller", f"fair_{k}")[0] is False for k in range(1, 7)) and s3.economy.audit() == 0
    return {**out, "task": steps}


def city_homes():
    """Flats and plots of the real city with the districts of the price list."""
    from cityworld import load
    world = load(str(Path(__file__).resolve().parents[1] / "shared/world"))[1]
    P = TABLE["property"]
    types = {d["id"]: P["districtTypes"].get(d.get("type")) for d in world["districts"]}
    area = {b["id"]: types.get(b.get("district")) for b in world["buildings"]}
    return {"blocks": [{**b, "district": area.get(b["id"]) or b["district"]} for b in world["blocks"]], "plots": list(world.get("plots", ()))}


def coins(n, days=60, city=None):
    mix = ["normal"] * 5 + ["shift"] * 2 + ["quests"] * 2 + ["never"]
    t0 = time.time()
    t = Life([mix[i % 10] for i in range(n)], days, city=city).run()
    rows = t.e.work.s.rows("days")
    total = t.supply[0]
    k = [0, 10, 20, 40, 60]
    gov = t.e.flows.get("выручка работников города", 0)
    return {"players": n, "supply": {d: t.supply[d] for d in k if d <= days}, "perPlayer": {d: round((t.supply[d] - total) / n) for d in k if d <= days}, "governorPerDay": round(gov / days),
            "governorShareOfWages": round(gov / max(1, sum(v for w, v in t.e.flows.items() if w in ("смена игрока", "зарплата городских служб", "чаевые"))), 3),
            "lastDay": {x: rows[-1][x] for x in ("total", "customers", "fixed")}, "homes": sorted(t.home.values())[len(t.home) // 2] if t.home else None, "homesRange": [min(t.home.values()), max(t.home.values())] if t.home else None, "owners": len(t.home), "treasury": t.e.balance("treasury"), "sec": round(time.time() - t0)}


def test_coins_10():
    r = coins(10)
    assert r["governorPerDay"] <= W["capMax"] and r["governorShareOfWages"] < 0.15, r
    return r


if __name__ == "__main__":
    if "--coins" in sys.argv:
        where = city_homes() if "--city" in sys.argv else None
        for n in [int(x) for x in sys.argv if x.isdigit()] or (10, 100, 500):
            print(json.dumps(coins(n, city=where), ensure_ascii=False), flush=True)
        sys.exit()
    only, bad = sys.argv[1:], []
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn) and (not only or name in only):
            try:
                r = fn()
                print("ok", name, json.dumps(r, ensure_ascii=False) if r and name != "test_strategies" else "", flush=True)
            except Exception:                                                  # noqa: BLE001
                import traceback
                bad.append(name)
                print("FAIL", name, "\n".join(traceback.format_exc().splitlines()[-6:]), flush=True)
    print("ОШИБКИ: " + ", ".join(bad) if bad else "всё в порядке")
    sys.exit(bool(bad))
