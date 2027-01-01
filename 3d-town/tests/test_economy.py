"""Economy: ledger, start capital, taxes, approvals, property, business, services, and 60-day simulations.
  python tests/test_economy.py              all tests and the 1- and 50-player simulations
  python tests/test_economy.py --sim 500 60 one simulation: players, real days; options taxes=min|max back=<day> spend=0
"""
import contextlib
import json
import logging
import random
import sys
import time
import tracemalloc
from pathlib import Path
from types import SimpleNamespace as NS

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from sim import economy as em                                              # noqa: E402
from sim.bus import EventBus                                               # noqa: E402
from sim import goods as goods_mod                                        # noqa: E402
from sim.money import text as money_text                                  # noqa: E402
from sim.economy import RESIDENTS, TABLE, Economy, quest_reward            # noqa: E402
from sim.homes import Homes                                                # noqa: E402

DAY = 86400.0
MAYOR = 1


class Clock:
    def __init__(self):
        self.abs_hours, self.season = 10.0, "summer"

    @property
    def hour(self):
        return self.abs_hours % 24


class Mayor:
    def __init__(self):
        self.states = {f"house_{n}": "plot" for n in range(43, 49)}

    def is_mayor(self, pid):
        return pid == MAYOR

    def state_of(self, b):
        return self.states.get(b, "built")


class FakeSim:
    """The economy with residents who work and shop, homes and a mayor; no bodies, no walking."""
    def __init__(self, homes=True):
        self.bus, self.clock, self.players, self.npcs = EventBus(), Clock(), {}, {}
        self.world = {"buildings": [
            {"id": f"house_{n:02d}", "address": f"Новая, {n}", "w": 10.6 + n % 5 * .3, "d": 9.0 + n % 3 * .2, "floors_count": 2, "rooms_count": 8, "comfort": 3,
             "condition": 75 + n * 7 % 20, "x": n * 20.0, "z": 0.0, "playerHome": n > 30, "initial": "plot" if n > 42 else "built", "owners": []} for n in range(1, 49)],
            "lots": [], "pois": []}
        self.quests = self.slots = None
        self.mayor = Mayor()
        for i, (n, age, h, w, g) in RESIDENTS.items():
            self.npcs[i] = NS(id=i, name=n, money=300, activity={"kind": "home", "until": 0}, location=f"house_{h:02d}")
        self.economy = Economy(self)
        self.t0 = 1_800_000_000.0
        self.real = self.t0
        self.economy.now = lambda: self.real
        self.homes = Homes(self) if homes else None

    def join(self, pid, start=True, **kw):
        b = self.players[pid] = NS(pid=pid, name=f"Игрок{pid}", money=0, items={}, xp=0, level=1, rep=0, online=True, x=0, y=0, z=0, rot=0, anim="idle", emo="neutral",
                                   carry=None, location=None, slot=None, hidden=False, **kw)
        self.economy.audit()
        if start:
            assert self.economy.grant_start(pid)
        if self.homes:
            self.homes.assign(pid, b.name)
        return b

    def run(self, hours, step=1.0):
        """Game hours; real time goes along (1 game hour = 2 real minutes)."""
        n = max(1, round(hours / step))
        for _ in range(n):
            self.clock.abs_hours += step
            self.real += step * 120
            h = self.clock.hour
            for i, r in RESIDENTS.items():
                npc = self.npcs[i]
                if i in em.WAGE and 9 <= h < 17:
                    npc.activity, npc.location = {"kind": "work", "until": 0}, r[3]
                elif 17 <= h < 20:
                    npc.activity = {"kind": "shop", "until": self.clock.abs_hours // 24}
                    npc.location = ("pub_shop", "pub_cafe", "pub_bakery")[(hash_(i) + int(self.clock.abs_hours // 24)) % 3]
                else:
                    npc.activity, npc.location = {"kind": "home", "until": 0}, f"house_{r[2]:02d}"
            self.economy.tick(0.5)
        self.bus.drain()

    def skip(self, days):
        """Real days without game time."""
        self.real += days * DAY


@contextlib.contextmanager
def quiet():
    """Errors that a test makes on purpose are not printed."""
    logging.disable(logging.CRITICAL)
    try:
        yield
    finally:
        logging.disable(logging.NOTSET)


def hash_(s):
    return sum(ord(c) for c in s)


def rich(sim, pid, n, days=4):
    """An old honest player: earned coins, level 5."""
    b = sim.join(pid)
    sim.economy.transfer("world", pid, n, "тест")
    sim.economy.priv.put("locked", f"p:{pid}", None)
    b.level, b.xp = 5, 450
    sim.skip(days)
    return b


def lived(sim, pid, before=0):
    """Coins paid for living (rent, utilities, transport) since `before` bills; nobody here is short of coins."""
    v = sim.economy.living
    n = round(v.row(pid)["bill"] / 24) - 1
    return n if before is None else (n - before) * sum(v.bill_of(pid).values())


def approve_all(sim):
    r = [sim.economy.city.decide(MAYOR, a["id"], True) for a in sim.economy.city.s.rows("apps") if a["status"] == "wait"]
    assert sim.economy.audit() == 0
    return r


# -- table ------------------------------------------------------------------------------
def test_table():
    d = json.loads((ROOT / "shared/items.json").read_text(encoding="utf8"))
    items, prices = d["items"], TABLE["prices"]["items"]
    miss = [i for i, v in items.items() if v["price"] > 0 and i not in prices]
    assert not miss, miss
    assert set(TABLE["quest_rewards"]) >= {"none", "tiny", "small", "medium", "large", "huge", "thanks", "story", "chapter", "finale"}
    jobs = TABLE["wages"]["playerJobs"]
    assert len(jobs) >= 20
    full = {j: v["perHour"] * (1 + v["tips"]) for j, v in jobs.items()}
    assert max(full.values()) / min(full.values()) < 1.2, full                  # no single job far better
    mean = sum(full.values()) / len(full)
    assert 10 <= prices["coffee"] / mean * 60 <= 15                             # coffee = 10-15 minutes of work
    assert TABLE["property"]["floorPrice"] >= 5000 and TABLE["start"]["money"] == 1000
    for r in d["recipes"]:                                                      # cooking for sale is no better than a job
        cost = sum(prices[i] * n for i, n in r["ingredients"].items()) * 0.95
        gain = prices[r["result"]] * em.WHOLESALE * r["qty"] - cost
        assert gain / r["minutes"] * 60 <= 100, (r["id"], gain, r["minutes"])
    # buying and selling back always loses: cheapest shelf price at zero sales tax and market discount
    assert (1.35 - 0.4) * 0.85 * (1 - TABLE["taxes"]["sales"]["default"]) > em.WHOLESALE
    assert TABLE["business"]["priceMin"] > em.WHOLESALE and TABLE["business"]["wholesale"] > em.WHOLESALE


# -- ledger -------------------------------------------------------------------------------
def test_start_once():
    sim = FakeSim()
    e, b = sim.economy, sim.join(5)
    assert b.money == 1000 and e.locked(5) == 1000 and e.free(5) == 0
    for _ in range(3):
        e.grant_start(5)
    assert b.money == 1000
    st = json.loads(json.dumps(e.to_state()))
    s2 = FakeSim()
    s2.economy.load_state(st)
    s2.players[5] = NS(money=1000, items={}, xp=0, level=1, rep=0, online=True)
    assert s2.economy.audit() == 0 and s2.economy.grant_start(5).get("dup") and s2.players[5].money == 1000
    old = sim.players[6] = NS(money=60, items={}, xp=0, level=1, rep=0, online=True)    # an account from v2
    assert e.grant_start(6) and old.money == 1000 and e.locked(6) == 940
    lucky = sim.players[7] = NS(money=2500, items={}, xp=0, level=1, rep=0, online=True)
    assert e.grant_start(7) and lucky.money == 2500 and e.locked(7) == 0
    assert e.audit() == 0


def test_operations():
    sim = FakeSim()
    e, b = sim.economy, sim.join(5)
    for _ in range(5):
        assert e.reward(5, 40, 20, 2, {"apple": 2}, op="quest:77:5")
    assert b.money == 1040 and b.items == {"apple": 2} and b.xp == 20
    assert e.transfer("world", 5, 10, "x", op="a") and e.transfer("world", 5, 10, "x", op="a") and b.money == 1050
    # an operation that fails in the middle leaves nothing behind
    before = json.dumps([b.money, b.items, b.xp, e.balance("pub_shop"), e.stock["pub_shop"], e.locked(5), e.flows], sort_keys=True)

    def half():
        e.transfer(5, "pub_shop", 100, "покупка")
        e.give(5, "cake", 1)
        e.take(5, "apple", 1)
        e._grow("p:5", 500, 1)
        e._shelf("pub_shop", "bread", -3)
        raise RuntimeError("power cut")
    with quiet():
        assert not e.run("h", "test", 5, half)
    flows = {k: v for k, v in e.flows.items() if k != "отмена"}
    assert json.dumps([b.money, b.items, b.xp, e.balance("pub_shop"), e.stock["pub_shop"], e.locked(5), flows], sort_keys=True) == before
    assert e.audit() == 0 and "h" not in e.done
    # forged values
    for v in (-5, True, 1.5, "7", float("nan"), float("inf"), 10 ** 12, None, [1], {}):
        assert not e.buy(5, "pub_shop", "bread", v) and not e.sell(5, "pub_shop", "apple", v) and not e.pay_player(5, 6, v)
    for v in (-5, float("nan"), float("inf"), 10 ** 12):
        assert not e.transfer(5, "pub_shop", v, "x")
    assert not e.pay_shift(5, "nojob", 60) and not e.pay_shift(5, "barista", float("nan")) and not e.pay_shift(5, "barista", -60)
    r = e.pay_shift(5, "barista", 10 ** 9, quality=float("inf"), rank=99, demand=1e9, tip=1e9, op="shift:5:1")
    assert r and r["pay"] + r["tips"] <= 8 * TABLE["wages"]["playerJobs"]["barista"]["perHour"] * 1.25 * 1.2 * 1.1 + 1
    m = b.money
    assert e.pay_shift(5, "barista", 60, op="shift:5:1").get("dup") and b.money == m
    assert not e.pay_shift(5, "barista", 60, op="shift:5:2")                # 480 minutes a day are over
    assert e.audit() == 0


def test_crash_and_replay():
    """kill -9 between two world saves: rows of players come from the operations, the town is replayed."""
    sim = FakeSim()
    e, db, rows = sim.economy, [], {}

    def persist(batch):
        batch = json.loads(json.dumps(batch))
        db.append(batch)
        rows.update(batch["players"])
    e.persist = persist
    sim.join(5)
    rich(sim, 6, 20000)
    save = json.loads(json.dumps({"eco": e.to_state(), "npc": {i: n.money for i, n in sim.npcs.items()}}))
    assert e.buy(5, "pub_shop", "bread", 2, op="b1") and e.pay_shift(6, "baker", 120, op="s1") and e.estate.buy(6, "house_40", op="e1")
    assert e.buy(5, "pub_shop", "bread", 2, op="b1").get("dup")
    approve_all(sim)
    assert e.estate.owner("house_40") == "p:6"
    want = {5: (sim.players[5].money, sim.players[5].items), 6: (sim.players[6].money, sim.players[6].items)}
    acc = {k: v for k, v in e.acc.items() if k != "world"}
    s2 = FakeSim()
    for i, m in save["npc"].items():
        s2.npcs[i].money = m
    s2.real = sim.real
    e2 = s2.economy
    e2.load_state(save["eco"])
    assert e2.replay(db) > 0 and e2.replay(db) == 0
    for p in (5, 6):
        s2.players[p] = NS(**{**rows[f"p:{p}"], "online": True, "name": "x"})
        assert (s2.players[p].money, s2.players[p].items) == want[p]
    assert e2.audit() == 0 and not e2.suspicious and {k: v for k, v in e2.acc.items() if k != "world"} == acc
    assert e2.estate.owner("house_40") == "p:6" and e2.buy(5, "pub_shop", "bread", 2, op="b1").get("dup")
    e2.estate.reconcile()
    assert s2.homes.home_of(6)["building"] == "house_40"

    # the disk is full: nothing happens and nothing is lost
    def broken(batch):
        raise OSError("disk full")
    e.persist = broken
    m, it, st = sim.players[5].money, dict(sim.players[5].items), dict(e.stock["pub_shop"])
    with quiet():
        assert not e.buy(5, "pub_shop", "bread", 1) and not e.reward(5, 50) and not e.pay_shift(5, "baker", 60)
    assert (sim.players[5].money, sim.players[5].items, e.stock["pub_shop"]) == (m, it, st) and e.audit() == 0


def test_start_coins_stay():
    sim = FakeSim()
    e, a, b = sim.economy, sim.join(5), sim.join(6)
    assert not e.pay_player(5, 6, 100) and not e.transfer(5, 6, 100, "x")       # too new, start coins
    a.level = 5
    sim.skip(4)
    assert not e.pay_player(5, 6, 100)                                          # old enough, but the coins are start coins
    e.reward(5, 200, why="работа на стройке")
    assert not e.pay_player(5, 6, 150) and b.money == 1000                      # who does not work cannot live on gifts
    e.living.did_work(6, 60)
    assert e.free(5) == 200 and e.pay_player(5, 6, 150, op="g") and e.pay_player(5, 6, 150, op="g").get("dup") and b.money == 1150
    assert not e.pay_player(5, 6, 100) and not e.pay_player(5, 5, 1) and not e.pay_player(5, 99, 1)
    assert e.buy(5, "pub_shop", "umbrella", 1)                                  # start coins are fine in shops
    assert e.locked(5) < 1000 and not e.transfer(5, "biz:x", 300, "x")
    e.transfer("world", 5, 5000, "тест")
    assert e.pay_player(5, 6, 350) and not e.pay_player(5, 6, 1)                # 500 a day
    sim.skip(1)
    assert e.pay_player(5, 6, 500) and e.audit() == 0


# -- city ------------------------------------------------------------------------------------
def test_taxes():
    sim = FakeSim()
    e, c = sim.economy, sim.economy.city
    sim.join(MAYOR), sim.join(5)
    lim = {"income": (0, .4), "sales": (0, .25), "property": (0, .05), "business": (0, .4), "deals": (0, .2)}
    assert {k: (v["min"], v["max"]) for k, v in TABLE["taxes"].items()} == lim
    for k, (lo, hi) in lim.items():
        for bad in (lo - .01, hi + .01, float("nan"), float("inf"), True, "0.1", None):
            assert not c.set_tax(MAYOR, k, bad), (k, bad)
    assert not c.set_tax(MAYOR, "air", .1) and not c.set_tax(MAYOR, ["income"], .1)
    c.handle(5, {"cmd": "tax", "tax": "income", "rate": .4})
    assert not c.s.t["next"]                                                    # a player cannot
    c.handle(MAYOR, {"cmd": "tax", "tax": "income", "rate": .4})
    assert c.rate("income") == .1
    sim.run(24)
    assert c.rate("income") == .4 and c.demand() < .75 and c.mood() < -5        # next day, and people feel it
    r = e.pay_shift(5, "baker", 60)
    assert r["tax"] == int((r["pay"] + r["tips"]) * .4)
    rep = c.report()
    assert rep["today"]["in"] and rep["taxes"][0]["rate"] == .4
    json.dumps(rep)
    # the budget is not the governor's purse
    assert not c.grant(MAYOR, MAYOR, 100, "себе") and not c.grant(MAYOR, 5, 100, "") and not c.grant(MAYOR, 5, 5000, "много")
    m = sim.players[5].money
    assert c.grant(MAYOR, 5, 1500, "пособие") and not c.grant(MAYOR, 5, 1000, "ещё") and sim.players[5].money == m + 1500
    c._set(MAYOR, "deputy", {"who": 5, "rights": ["shop"]})
    assert not c.grant(MAYOR, 5, 10, "заместителю") and e.audit() == 0


def test_approval():
    sim = FakeSim()
    e, c = sim.economy, sim.economy.city
    sim.join(MAYOR)
    b, d = rich(sim, 5, 5000), sim.join(8)
    m, st = b.money, e.stock["pub_shop"].get("jacket_warm", 0)
    shop = e.shop_for("jacket_warm")
    c._set(MAYOR, "threshold", {"value": 100})
    st = e.stock[shop]["jacket_warm"]
    r = e.buy(5, shop, "jacket_warm", 1, op="j")
    n = r["application"]
    cost = m - b.money
    assert not r and r["pending"] and cost > 100 and e.balance("reserve") == cost and "jacket_warm" not in b.items and e.stock[shop]["jacket_warm"] == st - 1
    assert e.buy(5, shop, "jacket_warm", 1, op="j").get("dup") and e.balance("reserve") == cost
    assert not c.decide(5, n, True) and not c.decide(8, n, True)                 # buyers and strangers do not decide
    assert c.decide(MAYOR, n, False, "дорого") and b.money == m and e.stock[shop]["jacket_warm"] == st and e.balance("reserve") == 0
    assert not c.decide(MAYOR, n, True)                                          # an answer is final
    n = e.buy(5, shop, "jacket_warm", 1)["application"]
    assert c._set(MAYOR, "deputy", {"who": 8, "rights": ["shop"]}) and c.decide(8, n, True) and b.items["jacket_warm"] == 1 and e.balance("reserve") == 0
    assert c._set(MAYOR, "undeputy", {"who": 8}) and not c.rights(8)
    c._set(MAYOR, "threshold", {"value": 0})
    assert e.buy(5, "pub_shop", "bread", 1) and e.buy(5, "pub_clinic", "vitamins", 1)          # nobody waits for food and medicine
    n = e.buy(5, "pub_shop", "nails", 1)["application"]
    m, k = b.money, lived(sim, 5, None)
    sim.skip(2.1)
    sim.run(30)
    assert c.s.get("apps", n)["status"] == "rejected" and b.money + lived(sim, 5, k) > m            # 48 h: refund by default
    c._set(MAYOR, "timeout", {"action": "approve", "hours": 24})
    e.buy(5, "pub_shop", "nails", 1)
    sim.skip(1.1)
    sim.run(24)
    assert b.items["nails"] == 1
    r = e.buy(5, "pub_shop", "nails", 1)
    b.online = False
    del sim.players[5]                                                           # the answer reaches people who are away
    assert c.decide(MAYOR, r["application"], True) and e.audit() == 0
    sim.players[5] = b
    assert e.audit() == 0 and b.items["nails"] == 2
    for v in (-1, True, 1.5, "0", 10 ** 9):
        assert not c._set(MAYOR, "threshold", {"value": v})
    sim.players[9] = NS(money=0, items={}, xp=0, level=1, rep=0, online=True)
    e.grant_start(9)
    n = e.buy(9, "pub_shop", "nails", 1)["application"]
    c.cancel(9, n)
    assert sim.players[9].money == 1000 and e.locked(9) == 1000                  # refunded start coins are start coins again


# -- property ------------------------------------------------------------------------------------
def test_estate():
    sim = FakeSim()
    e, c, s = sim.economy, sim.economy.city, sim.economy.estate
    sim.join(MAYOR)
    new = sim.join(5)
    for u in s.units:
        assert s.value(u) >= 5000
    for k in TABLE["property"]["districts"]:
        c._set(MAYOR, "district", {"id": k, "factor": .7})
    assert min(s.price(u) for u in s.units) >= 5000 and not c._set(MAYOR, "district", {"id": "east", "factor": .1})
    new.money, _ = 1000, e.audit()
    assert not s.buy(5, "house_40") and not s.buy(5, "house_01") and not s.buy(5, None) and not s.buy(5, "house_31")
    a, b = rich(sim, 10, 30000), rich(sim, 11, 30000)
    r1, r2 = s.buy(10, "house_40", op="x"), s.buy(11, "house_40", op="y")          # two at once
    assert r1["pending"] and not r2 and s.buy(10, "house_40", op="x").get("dup")
    price = e.balance("reserve")
    assert price == s.value("house_40")
    approve_all(sim)
    assert s.owner("house_40") == "p:10" and sim.homes.home_of(10)["building"] == "house_40" and e.balance("reserve") == 0
    assert "house_40" not in sim.homes.player_houses and a.money == 31000 - price
    # resale: cooldown, limits, no machine out of district prices
    assert not s.sell(10, "house_40") and not s.offer(10, "house_40", price)
    sim.skip(3.1)
    for k in TABLE["property"]["districts"]:
        c._set(MAYOR, "district", {"id": k, "factor": 2.0})
    assert s.buyback("house_40") <= price * .7 + 1
    assert not s.offer(10, "house_40", 4999) and not s.offer(10, "house_40", 10 ** 6) and not s.offer(11, "house_40", 9000) and not s.offer(10, "house_40", True)
    assert s.offer(10, "house_40", 9000)
    assert next(x for x in s.list_msg(10)["mine"] if x["id"] == "house_40")["rules"] == {"min": max(5000, int(s.value("house_40") * .5)), "max": int(s.value("house_40") * 3)}
    newbie = sim.join(12)
    e.transfer("world", 12, 8500, "тест")
    assert not s.buy(12, "house_40")                                             # 9500 coins, 1000 of them start coins
    ma, mb = a.money, b.money
    assert s.buy(11, "house_40") and not s.unoffer(10, "house_40")
    approve_all(sim)
    assert s.owner("house_40") == "p:11" and b.money == mb - 9000 and a.money == ma + 8550
    assert sim.homes.home_of(11)["building"] == "house_40" and sim.homes.home_of(10)["building"] != "house_40"      # nobody is homeless
    deal = max(s.s.rows("deals"), key=lambda x: x["id"])
    assert not s.undo(10, deal["id"]) and s.undo(MAYOR, deal["id"]) and s.owner("house_40") == "p:10" and (a.money, b.money) == (ma, mb)
    assert not s.undo(MAYOR, deal["id"])
    e.priv.put("locked", "p:11", 1000)                                           # start coins do not leave through a deal
    assert s.offer(10, "house_40", 9000) and s.buy(11, "house_40") and e.locked(11) == 1000
    c.decide(MAYOR, max(x["id"] for x in c.s.rows("apps")), False)
    assert e.locked(11) == 1000 and b.money == mb and s.unoffer(10, "house_40")
    e.priv.put("locked", "p:11", None)
    # rejected: coins and house are free again
    assert s.buy(11, "house_41")
    c.decide(MAYOR, max(x["id"] for x in c.s.rows("apps")), False)
    assert b.money == mb and s.status("house_41") == "free"
    # to the town
    m, back = a.money, s.buyback("house_40")
    assert s.sell(10, "house_40")
    approve_all(sim)
    assert a.money == m + back - int(back * .05) and s.owner("house_40") is None and sim.homes.home_of(10)
    # limit of property, plots
    e.transfer("world", 11, 60000, "тест")
    for u in ("house_43", "house_44", "house_45"):
        assert s.buy(11, u)
    assert not s.buy(11, "house_46")
    approve_all(sim)
    assert s.kind("house_43") == "plot" and s.can_build(10, "house_43") and not s.can_build(11, "house_43")
    assert sim.homes.home_of(11)["building"] not in ("house_43", "house_44", "house_45")
    sim.mayor.states["house_43"] = "built"
    sim.bus.emit("building_finished", building="house_43", owner=11)
    assert sim.homes.home_of(11)["building"] == "house_43"
    # §20.1
    sim.clock.abs_hours = 24 * 40 + 12
    bed = {"id": "house_42/bed_main", "b": "house_42"}
    assert s.can_view("house_42") and s.refusal(5, bed) and not s.refusal(11, {"id": "house_43/x", "b": "house_43"}) and not s.refusal(5, {"id": "pub_cafe/x", "b": "pub_cafe"})
    sim.clock.abs_hours += 11
    assert not s.can_view("house_42")
    json.dumps([s.list_msg(5), s.list_msg(11), s.signs()])
    assert e.audit() == 0


def test_bills():
    sim = FakeSim()
    e, s = sim.economy, sim.economy.estate
    sim.join(MAYOR)
    b = rich(sim, 5, 20000)
    s.buy(5, "house_40")
    approve_all(sim)
    sim.run(30)
    up, tax = s.bill_of(5)
    assert up == int(s.units["house_40"]["m2"] * .35) and tax == int(s.value("house_40") * .01)
    m, k = b.money, lived(sim, 5, None)
    sim.skip(7.1)
    sim.run(30)
    assert lived(sim, 5, k) > 0 and b.money == m - up - tax - lived(sim, 5, k)                                              # once a real week
    sim.run(60)
    assert b.money == m - up - tax - lived(sim, 5, k)
    b.online = False
    sim.homes.homes["5"]["seen"] = sim.real
    m = b.money
    for _ in range(6):
        sim.skip(7.1)
        sim.run(30)
    assert m - b.money <= up + tax and e.audit() == 0                            # away: at most the week he left in


def test_business():
    sim = FakeSim()
    e, z, c = sim.economy, sim.economy.business, sim.economy.city
    sim.join(MAYOR)
    a, w = rich(sim, 5, 20000), sim.join(6)
    assert not z.buy(6, "kiosk_1") and z.buy(5, "kiosk_1")
    approve_all(sim)
    assert z.s.get("biz", "kiosk_1")["owner"] == "p:5" and not z.buy(5, "kiosk_1")
    assert not z.money(6, "kiosk_1", 100, True) and z.money(5, "kiosk_1", 2000, True, "d") and z.money(5, "kiosk_1", 2000, True, "d").get("dup")
    assert e.balance("biz:kiosk_1") == 2000 and not z.stock(5, "kiosk_1", "f_table", 1) and not z.stock(5, "kiosk_1", "coffee", -4)
    for i in ("coffee", "chocolate", "ice_cream", "lemonade"):
        assert z.stock(5, "kiosk_1", i, 30)
    assert not z.set_price(5, "kiosk_1", "coffee", 5) and z.set_price(5, "kiosk_1", "coffee", 1.3)
    assert z.staff(5, "kiosk_1", "clerk", {"on": True}) and not z.staff(5, "kiosk_1", "hire", {"who": 6, "wage": 10 ** 6})
    assert z.staff(5, "kiosk_1", "hire", {"who": 6, "wage": 60})
    assert e.pay_shift(6, "shop_assistant", 60, employer="biz:kiosk_1") and not e.pay_shift(5, "shop_assistant", 60, employer="biz:kiosk_1")
    sim.clock.abs_hours = 24 * 9 + 12
    assert not z.purchase(6, "kiosk_1", "coffee", 3) or e.free(6) >= 0
    e.reward(6, 100)
    assert z.purchase(6, "kiosk_1", "coffee", 1) and w.items["coffee"] >= 1 and not z.purchase(5, "kiosk_1", "coffee", 1)
    before = e.balance("biz:kiosk_1")
    sim.run(720)
    assert before - 200 < e.balance("biz:kiosk_1") <= before + 700 * .08 * 13
    assert not z.money(5, "kiosk_1", 10 ** 5, False) and z.money(5, "kiosk_1", 100, False)
    acc = e.balance("biz:kiosk_1")
    e.transfer("biz:kiosk_1", "world", acc, "тест")                              # broke
    for _ in range(14):
        sim.skip(1)
        sim.run(3)
    assert z.s.get("biz", "kiosk_1") is None and e.audit() == 0


def test_services():
    sim = FakeSim()
    e, v = sim.economy, sim.economy.services
    sim.join(MAYOR), sim.join(5), sim.join(6)
    e.city._set(MAYOR, "services", {"funding": 0.0})
    sim.run(24 * 20)
    assert v.level("streets") < 25 and v.effects()["litter"] > 20
    low = v.level("streets")
    assert e.pay_shift(5, "street_cleaner", 240) and v.level("streets") > low
    assert not v.fine(5, 6, "litter", 20)
    sim.careers = NS(runs={"p:5": {"job": "police_helper"}})
    m = sim.players[6].money
    assert not v.fine(5, 6, "litter", 500) and not v.fine(5, 5, "litter", 5) and not v.fine(5, 6, "ugly", 5)
    assert v.warn(5, 6, "litter") and not v.warn(5, 6, "litter") and not v.warn(6, 5, "litter") and not v.warn(5, 6, "ugly") and sim.players[6].money == m
    r = v.fine(5, 6, "litter", 30)
    assert r and sim.players[6].money == m - 30 and not v.fine(5, 6, "litter", 10)
    assert not v.appeal(5, r["id"]) and v.appeal(6, r["id"], "не я") and not v.judge(5, r["id"], True) and v.judge(MAYOR, r["id"], True)
    assert sim.players[6].money == m and not v.judge(MAYOR, r["id"], True) and e.audit() == 0


def test_goods():
    sim = FakeSim()
    e, g, c = sim.economy, sim.economy.goods, sim.economy.city
    sim.join(MAYOR)
    b, poor = rich(sim, 5, 60000), sim.join(6)
    m = b.money                                                                 # nothing is sold before somebody makes it work
    assert g.list_msg()["live"] == [] and not g.buy(5, "vehicles:bicycle") and not g.start_project(MAYOR, "flowers") and not g.set_wish(5, "pets:cat") and b.money == m
    g.enable("vehicles:bicycle", "nonsense", "pets:dragon")
    assert g.list_msg()["live"] == ["vehicles:bicycle"] and not g.buy(5, "vehicles:scooter") and g.buy(5, "vehicles:bicycle")["pending"]
    g.live.clear()                                                              # the module is gone while the order waits
    approve_all(sim)
    assert b.money == m and not g.has(5, "vehicles:bicycle") and e.audit() == 0
    g.enable(*goods_mod.GROUPS)
    assert g.title("furniture:sofa:premium") == "Диван · Премиум" and not [k for k in goods_mod.T["furniture"] if k not in goods_mod.NAMES]
    e.handle(5, {"type": "goods", "cmd": "wish", "id": "pets:cat"})
    assert g.mine_msg(5)["wish"] == "pets:cat" and not g.set_wish(5, "estate:nowhere") and not g.set_wish(5, "pets") and g.buy(5, "pets:cat") and g.wish(5) is None
    assert g.set_wish(5, "estate:house_40") and g.wish(5) == "estate:house_40" and g.set_wish(5, None) and g.wish(5) is None and g.set_wish(5, "estate:house_40")
    m = b.money
    assert g.buy(5, "furniture:chair:simple", 4, op="c") and g.buy(5, "furniture:chair:simple", 4, op="c").get("dup") and b.money == m - 220
    assert g.owned(5) == {"pets:cat": 1, "furniture:chair:simple": 4} and g.take(5, "furniture:chair:simple") and g.owned(5)["furniture:chair:simple"] == 3
    m = b.money
    assert g.sell(5, "furniture:chair:simple") and b.money == m + 22 and not g.sell(5, "pets:cat") and not g.sell(6, "furniture:chair:simple")
    for bad in ("furniture:chair", "furniture:chair:gold", "garden:x", "", None, 5, "fashion:opera_night:hat", "vehicles:bicycle:x"):
        assert not g.buy(5, bad)
    assert not g.buy(5, "vehicles:bicycle", 2) and not g.buy(6, "furniture:piano:master")
    m = b.money
    assert g.buy(5, "vehicles:bicycle")["pending"] and b.money == m - 1600 and not g.has(5, "vehicles:bicycle")      # above the threshold: the governor
    approve_all(sim)
    assert g.has(5, "vehicles:bicycle") and not g.buy(5, "vehicles:bicycle")
    c._set(MAYOR, "threshold", {"value": 100000})
    now, later = g.fashion_now(), [i for i in g.sets if i not in g.fashion_now()][0]
    for p in g.sets[now[0]]["pieces"]:
        assert g.buy(5, f"fashion:{now[0]}:{p['id']}")
    assert g.s.get("sets", "p:5") == [now[0]] and len(g.wardrobe(5)) == 6 and not g.buy(5, f"fashion:{later}:{g.sets[later]['pieces'][0]['id']}")
    assert g.buy(5, "events:picnic") and not g.buy(5, "events:picnic")
    # renovation raises the value by a part of its cost and is no money machine
    s = e.estate
    assert not g.renovate(5, "house_40", "walls", "good") and s.buy(5, "house_40")
    approve_all(sim)
    assert g.wish(5) is None                                                    # the dream came true
    v0, m, b0 = s.value("house_40"), b.money, s.buyback("house_40")
    assert not g.renovate(6, "house_40", "walls", "good")
    for t in ("premium", "simple", "premium", "good"):
        assert g.renovate(5, "house_40", "walls", t)
    assert g.reno("house_40") == {"walls": "good"} and s.buyback("house_40") - b0 < (m - b.money) * .2 and s.value("house_40") - v0 < (m - b.money) * .3
    # the town builds together
    assert not g.donate(5, "flowers", 100) and not g.start_project(5, "flowers") and g.start_project(MAYOR, "flowers")
    assert g.donate(5, "flowers", 14990) and not g.donate(5, "flowers", 5) and not g.donate(5, "flowers", 500, budget=True)
    m = b.money
    assert g.donate(5, "flowers", 5000)["amount"] == 10 and b.money == m - 10 and g.projects()[0]["done"] and not g.donate(5, "flowers", 100)
    json.dumps([g.list_msg(), g.mine_msg(5)])
    assert e.audit() == 0


def test_money_page():
    sim = FakeSim()
    e, k = sim.economy, sim.economy.money
    sim.join(MAYOR)
    b, c = sim.join(5), sim.join(6)
    e.transfer("world", "treasury", 20000, "тест")
    p = k.page(5)
    assert p["in"] == [{"why": money_text(TABLE["start"]["why"], 1), "n": 1000}] and p["gift"]["free"] == 0 and p["gift"]["why"]
    sim.skip(8)
    m = b.money
    r = e.pay_shift(5, "shop_assistant", 270)
    e.goods.enable("furniture", "vehicles")
    assert e.goods.buy(5, "furniture:chair:simple")
    p = k.page(5)
    assert p["today"]["in"] - p["today"]["out"] == b.money - m == sum(x["n"] for x in p["last"][:-1]) and p["today"] == p["week"]
    assert {x["why"] for x in p["in"]} <= {"Зарплата за смену", "Чаевые"} and p["today"]["tax"] == sum(-x["n"] for x in p["last"] if "налог" in x["why"].lower()) > 0
    # a refused order is neither income nor expense, a failed operation leaves no trace
    e.transfer("world", 5, 5000, "тест")
    b.level = 5
    t0, inn = k.page(5)["today"], dict(e.city.today["in"])
    assert e.goods.buy(5, "vehicles:bicycle")["pending"] and k.page(5)["today"]["out"] == t0["out"] + 1600
    assert e.city.cancel(5, max(int(a["id"]) for a in e.city.s.rows("apps"))) and k.page(5)["today"] == t0
    n = len(k.p["p:5"]["last"])
    assert not e.run(None, "x", 5, lambda: em.fail("нет") if e.transfer(5, "treasury", 100, "налог с продаж") else None)
    assert k.page(5)["today"] == t0 and len(k.p["p:5"]["last"]) == n and {x: y for x, y in e.city.today["in"].items() if y} == {x: y for x, y in inn.items() if y} and not any(y < 0 for y in e.city.today["out"].values())
    # own chest: seen, not counted; a purchase in a shop: with its sales tax
    e.transfer(5, "chest:p:5", 300, "домашний сундук")
    assert k.page(5)["today"] == t0 and k.page(5)["last"][0] == {"t": round(sim.real), "n": -300, "why": "В сундук"}
    g = k.page(5)["gift"]
    assert g["free"] > 0 and e.pay_player(5, 6, 50) and k.page(5)["gift"] == {"free": g["free"] - 50, "left": g["left"] - 50}
    for i in range(40):
        e.transfer("world", 5, 1, "тест")
    st = json.loads(json.dumps(e.to_state()))
    s2 = FakeSim()
    s2.real = sim.real
    s2.economy.load_state(st)
    a, z = k.page(5), s2.economy.money.page(5)
    assert len(a["last"]) == 30 and all(a[x] == z[x] for x in ("today", "week", "in", "out")) and a["last"][:10] == z["last"]
    e.handle(5, {"type": "money", "cmd": "mine"})
    sim.skip(8)
    assert k.page(5)["week"] == {"in": 0, "out": 0, "tax": 0} and "p:5" not in k.to_state()["p"]
    m = e.estate.list_msg(5)
    assert m["districts"] and {"id", "name"} == set(m["districts"][0])


def test_bank():
    sim = FakeSim()
    e, k = sim.economy, sim.economy.bank
    b, new = rich(sim, 5, 20000), sim.join(6)
    e.transfer("world", "treasury", 20000, "тест")
    assert not k.open(6, "month", 500)                                          # start coins earn nothing
    supply, m = e.supply(), b.money
    r = k.open(5, "month", 5000, op="k")
    assert r["gain"] == 150 and k.open(5, "month", 5000, op="k").get("dup") and b.money == m - 5000 and e.supply() == supply
    assert k.open(5, "week", 5000) and not k.open(5, "week", 200)
    assert not k.close(6, 1) and k.close(5, 2)["gain"] == 0                     # before the term: own coins, no interest
    sim.skip(31)
    assert k.close(5, 1)["gain"] == 150 and not k.close(5, 1) and b.money == m + 150 and e.supply() == supply and e.audit() == 0
    e.transfer("treasury", "world", e.balance("treasury"), "тест")
    assert not k.open(5, "month", 5000) and e.balance("treasury") == 0          # a poor budget promises nothing


BLOCKS = [{"id": f"block_{n:02d}", "address": f"Салтовка, {n}", "district": "estate", "entrances": 2, "floors": 9, "perLanding": ["studio", "one", "two", "three"]} for n in range(1, 16)] + \
         [{"id": f"center_{n}", "address": f"Сумская, {n}", "district": "center", "entrances": 3, "floors": 5, "perLanding": ["two", "three", "penthouse"], "starter": 0} for n in range(1, 5)]
PLOTS = [{"id": f"plot_{n:03d}", "building": f"house_{n + 100}", "address": f"Садовая, {n}", "district": "private", "lot": 300 + n % 7 * 40} for n in range(1, 221)]


def test_flats():
    """§19: 500 newcomers at once, every one with an own flat."""
    sim = FakeSim()
    e, s = sim.economy, sim.economy.estate
    for b in BLOCKS:
        s.register_block(b)
    for p in PLOTS:
        s.register_plot(p)
        sim.mayor.states[p["building"]] = "plot"
    flats = [u for u in s.units.values() if u["kind"] == "flat"]
    assert len(flats) == 15 * 72 + 4 * 45 and s.free_starters() == 540 and s.starter_pool() == []
    assert min(s.value(u) for u in s.units) >= 5000 and max(s.value(u["id"]) for u in flats) > 20000
    assert s.units["block_01/72"]["entrance"] == 2 and s.units["block_01/72"]["floor"] == 9
    t = time.process_time()
    for p in range(10, 510):
        sim.join(p)
    s.reconcile()
    homes = [sim.homes.home_of(p) for p in range(10, 510)]
    assert len({h["bed"] for h in homes}) == 500 and all(h["building"].startswith("block_") for h in homes) and s.free_starters() == 40
    first = sim.homes.home_of(10)["bed"].rsplit("/", 1)[0]
    s.reconcile()
    assert s.starter_unit(10)["unit"] == first and not s.buy(10, first) and not s.sell(10, first)      # a starter flat is no property
    assert s.refusal(11, {"id": "block_02/3/bed_main"}) if "block_02/3" not in s.tenants else True
    assert not s.refusal(10, {"id": first + "/bed_main"})
    sim.join(MAYOR)
    e.transfer("world", 10, 30000, "тест")
    want = next(u["id"] for u in flats if u["type"] == "two")
    s.reconcile()                                                                # the mayor moves in too
    assert s.buy(10, want)
    approve_all(sim)
    assert sim.homes.home_of(10)["bed"] == want + "/bed_main" and first not in s.tenants                # the starter flat is free again
    sim.skip(4)
    assert s.sell(10, want)
    approve_all(sim)
    assert s.starter_unit(10) and sim.homes.home_of(10)["bed"].startswith(s.starter_unit(10)["unit"])
    st = json.loads(json.dumps(e.to_state()))
    s2 = FakeSim()
    s2.economy.load_state(st)
    for b in BLOCKS:                                                             # the map may be loaded after the save
        s2.economy.estate.register_block(b)
    assert s2.economy.estate.tenants == s.tenants
    m = s.list_msg(10, {"kind": "flat", "district": "center", "max": 20000})
    assert 0 < len(m["items"]) <= 40 and all(x["price"] <= 20000 for x in m["items"]) and m["total"] >= len(m["items"])
    assert time.process_time() - t < 5 and e.audit() == 0


def real_city():
    """shared/world of CITY as one world dict: the lines, all buildings and lots."""
    folder = ROOT / "shared" / "world"
    w = {**json.loads((folder / "index.json").read_text(encoding="utf8")), "buildings": [], "lots": []}
    for f in sorted(folder.glob("c_*.json")):
        part = json.loads(f.read_text(encoding="utf8"))
        w["buildings"] += part.get("buildings", [])
        w["lots"] += part.get("lots", [])
    return w


def test_real_city():
    """The real blocks, plots, free houses and shops: speed, prices, room for 600 newcomers."""
    if not (ROOT / "shared" / "world" / "index.json").exists():
        return "no city data"
    from sim.business import Business
    from sim.estate import Estate
    w, sim = real_city(), FakeSim()
    e, sim.world = sim.economy, w
    for l in w["lots"]:
        if l.get("state") == "plot":
            sim.mayor.states[l["houseId"]] = "plot"
    tracemalloc.start()
    Estate(e)
    mb = tracemalloc.get_traced_memory()[1] / 1e6
    tracemalloc.stop()
    t = time.process_time()
    s = e.estate = sim.estate = Estate(e)
    sec = time.process_time() - t
    e.modules = tuple(s if m.MSG == "estate" else m for m in e.modules)
    z = Business(e)
    assert sec < 1.5 and mb < 40
    flats = [u for u in s.units.values() if u["kind"] == "flat"]
    shops = [p["id"] for b in w["buildings"] for p in b.get("premises", ())]
    assert len(flats) == sum(d["flats"] for d in w["districts"]) and len(w["plots"]) == sum(1 for u in s.units if u.startswith("plot_"))
    assert shops and not set(shops) & set(s.units) and set(shops) < set(z.units) and all(z.assort(i) for i in shops)
    top = lambda kind, area: max(s.value(u["id"]) for u in flats if u["type"] == kind and u["district"] == area)
    for kind in ("two", "three"):
        assert top(kind, "center") > top(kind, "old_center") * 1.2 > top(kind, "estate") * 1.2
    assert min(s.value(u) for u in s.units) >= 5000 and all(u["district"] in TABLE["property"]["districts"] for u in s.units.values())
    pool = s.free_starters()
    assert pool >= 600 and all(s.units[u]["type"] == "one" and s.units[u]["district"] == "estate" for u in s._pool)
    for p in range(10, 610):
        sim.join(p)
    s.reconcile()
    beds = {sim.homes.home_of(p)["bed"] for p in range(10, 610)}
    assert len(beds) == 600 and s.free_starters() == pool - 600 and not any(b.rsplit("/", 1)[0] in shops for b in beds)
    s.list_msg(10)
    t = time.process_time()
    for _ in range(20):
        m = s.list_msg(10, {"kind": "flat", "max": 5500})
    assert (time.process_time() - t) / 20 < 0.03 and m["total"] > 300 and e.audit() == 0
    uid = m["items"][0]["id"]                                                    # a sold flat leaves the list at once
    sim.join(MAYOR)
    e.transfer("world", 10, 20000, "тест")
    assert s.buy(10, uid)
    approve_all(sim)
    assert s.owner(uid) == "p:10" and uid not in {u for _, u, _, _ in s._market()}
    kinds = [z.units[i]["kind"] for i in shops]
    return {"flats": len(flats), "starter": pool, "sec": round(sec, 2), "MB": round(mb, 1), "shops": {k: kinds.count(k) for k in sorted(set(kinds))}}


def business_month(kind, k, clerk, staff, days=30):
    """One business for 30 real days, restocked every day. -> net coins a day after all bills, without the price of the premises."""
    sim = FakeSim()
    e, z = sim.economy, sim.economy.business
    sim.join(MAYOR)
    rich(sim, 5, 60000)
    for p in range(6, 6 + staff):
        sim.join(p)
    z.register({"id": "u", "kind": kind, "name": kind})
    assert z.buy(5, "u")
    approve_all(sim)
    z.money(5, "u", 9000, True)
    z.staff(5, "u", "clerk", {"on": clerk})
    for p in range(6, 6 + staff):
        assert z.staff(5, "u", "hire", {"who": p, "wage": 55})
    for i in z.assort("u"):
        z.set_price(5, "u", i, k)
    start = e.balance("biz:u")
    for d in range(days):
        ids = z.assort("u")
        for i in ids:
            lack = max(1, min(8, 380 // len(ids))) - z.s.get("biz", "u")["stock"].get(i, 0)
            if lack > 0:
                z.stock(5, "u", i, lack)
        for p in range(6, 6 + staff):
            e.pay_shift(p, "shop_assistant", 270, employer="biz:u")
        for _ in range(360):                                         # only the business lives: the town is tested elsewhere
            sim.clock.abs_hours += 2
            sim.real += 240
            z.tick(2)
        sim.bus.drain()
        e.worked_today.clear()
        if z.s.get("biz", "u") is None:
            return None
    left = z.s.get("biz", "u")["stock"]
    goods = sum(e.items[i]["price"] * n * TABLE["business"]["wholesale"] for i, n in left.items())
    assert e.audit() == 0
    return round((e.balance("biz:u") + goods - start) / days)


def test_business_profit():
    out = {}
    for kind, price in TABLE["business"]["premises"].items():
        r = {"clerk": business_month(kind, 1.4, True, 0), "staff": business_month(kind, 1.4, False, 2), "both": business_month(kind, 1.4, True, 2), "closed": business_month(kind, 1.4, False, 0)}
        out[kind] = {**r, "payback": round(price / max(1, r["clerk"]))}
        assert 20 <= out[kind]["payback"] <= 70 and r["staff"] > r["clerk"] and r["both"] >= r["staff"] - 25 and -60 < r["closed"] < 0, (kind, out[kind])
        assert r["staff"] < 900                                          # a good business is not better than two hours of work a day
    return out


def test_messages():
    """Garbage in every field of every command never raises, never moves a coin."""
    sim = FakeSim()
    e = sim.economy
    sim.join(MAYOR), sim.join(5)
    e.goods.enable("projects", "renovation")
    m, rnd = sim.players[5].money, random.Random(3)
    junk = [None, True, -1, 0, 10 ** 30, 1.5, float("nan"), "", "x" * 5000, "house_40", [], {}, ["a"], {"a": 1}, "p:1", 1, 5]
    cmds = {"city": ["report", "my", "cancel", "apps", "approve", "bulk", "tax", "threshold", "grant", "deputy", "log"], "estate": ["list", "card", "buy", "sell", "offer", "live", "undo"],
            "biz": ["list", "buy", "rent", "stock", "price", "deposit", "withdraw", "clerk", "hire", "purchase", "shop"], "svc": ["state", "rules", "warn", "fine", "appeal", "judge", "mine"],
            "goods": ["list", "buy", "sell", "renovate", "donate", "project", "wish"], "bank": ["state", "open", "close"], "money": ["mine"], "pay": [None]}
    logs = []
    em.log.exception = lambda *a, **k: logs.append((a, sys.exc_info()[1]))
    for t, cs in cmds.items():
        for cmd in cs + junk:
            for _ in range(12):
                msg = {"type": t, "cmd": cmd, **{k: rnd.choice(junk) for k in ("id", "ids", "ok", "to", "amount", "price", "tax", "rate", "value", "who", "rights", "item", "qty", "k", "wage", "op", "reason", "n", "unit", "work", "tier", "term", "page", "max", "kind", "district")}}
                assert e.handle(5, msg)
    del em.log.exception
    assert not logs, logs[:3]
    assert sim.players[5].money == m and e.audit() == 0 and not e.handle(5, {"type": "chat"})


# -- simulation -------------------------------------------------------------------------------------
TYPES = ("casual", "active", "trader", "lazy", "cheat")
FOOD = ("bread", "apple", "milk", "egg", "sandwich", "borsch", "pancakes", "coffee", "tea", "water", "juice", "bun")


class Town:
    """`n` players of the five kinds live `days` real days; a session is one block of game hours at the player's own time of day."""

    def __init__(self, n, days, seed=1, taxes=None, back=None, spend=True):
        self.sim, self.rnd, self.days = FakeSim(), random.Random(seed), days
        self.e = self.sim.economy
        self.sim.join(MAYOR).online = False
        mix = ("casual",) if n == 1 else ("casual", "active", "casual", "trader", "lazy", "casual", "active", "casual", "lazy", "cheat")
        self.kind = {100 + i: mix[i % len(mix)] for i in range(n)}
        self.home, self.net, self.stolen, self.log, self.serial, self.hold = {}, {}, 0, [], 0, {}
        for p in self.kind:
            b = self.sim.join(p)
            b.online = False
        self.supply0 = self.e.supply()
        for b in BLOCKS:
            self.e.estate.register_block(b)
        for p in PLOTS:
            self.sim.mayor.states[p["building"]] = "plot"
            self.e.estate.register_plot(p)
        self.taxes, self.back, self.spend, self.wish, self.bought = taxes, back, spend, {}, {}
        self.e.goods.enable(*goods_mod.GROUPS)
        for p in ("music", "garden"):
            self.e.goods.start_project(MAYOR, p)
        self.levels = []

    def op(self, s):
        self.serial += 1
        return f"{s}:{self.serial}"

    def shift(self, p, hours, q):
        jobs = list(TABLE["wages"]["playerJobs"])
        self.e.pay_shift(p, self.rnd.choice(jobs), hours * 60, quality=q, rank=min(5, 1 + self.day // 12), demand=self.rnd.uniform(.85, 1.2), tip=q * .8, op=self.op("shift"))

    def quest(self, p, cls):
        r = quest_reward(cls)
        giver = self.rnd.choice([i for i, v in RESIDENTS.items() if v[1] >= 18])
        self.e.reward(p, r["money"], r["xp"], r["rep"], payer=giver if cls != "story" else "treasury", why="награда за помощь", op=self.op("quest"))

    def eat(self, p, coins):
        for _ in range(12):
            if coins <= 0:
                return
            i = self.rnd.choice(FOOD)
            s = self.e.shop_for(i, True)
            r = s and self.e.buy(p, s, i, 1)
            if r:
                coins -= r["price"]
                self.e.take(p, i, 1)

    def fun(self, p, coins):
        if coins >= 15:
            self.e.transfer(p, "treasury", min(coins, self.e.balance(p)), "услуги")

    def session(self, p):
        k, r = self.kind[p], self.rnd
        b = self.sim.players[p]
        b.online = True
        m0 = b.money
        if k == "casual":                                            # 30 minutes
            self.shift(p, 4.5, r.uniform(.8, 1.1))
            self.quest(p, "small"), self.quest(p, "medium")
            if self.day < 60 and r.random() < .85:
                self.quest(p, "story")
            self.eat(p, 45), self.fun(p, r.choice((0, 14, 30, 30, 60)))
        elif k == "active":                                          # 2 hours
            for _ in range(2):
                self.shift(p, 8, r.uniform(.95, 1.2))
                self.e.worked_today.clear()
            for c in ("tiny", "small", "small", "medium", "medium", "large"):
                self.quest(p, c)
            self.quest(p, "story")
            self.eat(p, 130), self.fun(p, r.choice((30, 60, 100, 160)))
        elif k == "trader":                                          # an hour: work, cook for sale, sell, own business, property
            self.shift(p, 6, 1.0)
            self.quest(p, "small"), self.quest(p, "medium")
            for _ in range(8):
                rec, e = self.e.recipes["borsch"], self.e
                shops = {i: e.shop_for(i, True, n) for i, n in rec["ingredients"].items()}
                if not e.is_open("pub_cafe") or any(s is None or e.stock[s][i] < rec["ingredients"][i] for i, s in shops.items()):
                    break
                m = self.e.balance(p)
                if all(e.buy(p, s, i, rec["ingredients"][i]) for i, s in shops.items()) and e.cook(p, "borsch"):
                    e.sell(p, "pub_cafe", "borsch", e.count(p, "borsch"))
                if e.balance(p) <= m + 5:                            # the daily limit of sales is reached
                    break
            self.eat(p, 60), self.trade(p)
        elif k == "lazy":                                            # 10 minutes
            self.quest(p, "tiny")
            self.eat(p, 15), self.fun(p, r.choice((0, 0, 14)))
        else:
            self.cheat(p)
        self.net[p] = self.net.get(p, 0) + b.money - m0
        self.want_home(p, b)
        if self.spend and self.home.get(p):
            self.shopping(p, k, b)
        b.online = False

    def trade(self, p):
        z, e = self.e.business, self.e
        mine = next((x for x in z.s.rows("biz") if x["owner"] == f"p:{p}"), None)
        if mine is None:
            free = next((u for u in z.units if not z.s.get("biz", u) and not z.s.get("held", u)), None)
            if free and p in self.home and e.free(p) > 9500:
                if z.buy(p, free):
                    self.answer()
                    z.money(p, free, 1500, True), z.staff(p, free, "clerk", {"on": True})
            return
        uid = mine["id"]
        if e.balance("biz:" + uid) > 1800:
            z.money(p, uid, min(3000, e.balance("biz:" + uid) - 1500), False)
        for i in z.assort(uid):
            z.set_price(p, uid, i, 1.6)
            lack = 25 - (z.s.get("biz", uid)["stock"].get(i, 0))
            if lack > 0:
                z.stock(p, uid, i, lack)

    def cheat(self, p):
        """Repeats, forged numbers, twins, resale: the gain over honest work must be nothing."""
        e, other = self.e, next(q for q in self.kind if q != p)
        op = self.op("shift")
        m = e.balance(p)
        r = e.pay_shift(p, "mechanic", 10 ** 9, 99, 99, 99, 99, 99, op=op)
        for _ in range(5):
            e.pay_shift(p, "mechanic", 480, op=op)
        q = self.op("quest")
        for _ in range(5):
            e.reward(p, 75, 34, 3, op=q, why="награда за помощь")
        honest = (r.get("net", 0) if r else 0) + 75
        self.stolen += max(0, e.balance(p) - m - honest)
        m = e.balance(p)
        for v in (-100, 10 ** 15, True, "9", float("nan")):
            e.buy(p, "pub_shop", "bread", v), e.sell(p, "pub_shop", "bread", v), e.pay_player(p, other, v), e.transfer(p, "world", v, "x") if v in (-100,) else None
        for i in ("umbrella", "bread", "boots", "book"):              # buy and sell back
            s = e.shop_for(i, True)
            if s and e.buy(p, s, i, 1):
                e.sell(p, s, i, 1)
        self.stolen += max(0, e.balance(p) - m)
        if self.day == 0:                                             # three twins give away their start coins
            for t in range(3):
                self.sim.join(p * 100 + t).online = False
                e.pay_player(p * 100 + t, p, 1000)
                self.stolen += max(0, e.balance(p) - m)
        self.eat(p, 40)

    def want_home(self, p, b):
        s = self.e.estate
        if self.kind[p] == "lazy" and b.money < 6500:
            return
        have = len(s.mine(p))
        if have and (self.kind[p] not in ("active", "trader") or have >= 3 or b.money < 14000):
            return
        occ = s._occupied()
        free = [u for u in s.units if s.status(u, occ) == "free"]
        best = min(free, key=s.price, default=None)
        if best and b.money >= s.price(best) + (0 if not have else 4000) and s.buy(p, best):
            self.answer()
            if s.owner(best) == f"p:{p}":
                self.home.setdefault(p, self.day + 1)

    def dream(self, p, k):
        """The next thing to save for: anything that costs up to two weeks of income."""
        g, r, top = self.e.goods, self.rnd, {"casual": 7000, "trader": 7000, "cheat": 9000}.get(k, 17000)
        T, w = TABLE["goods"], f"p:{p}"
        for _ in range(30):
            kind = r.choice(("furniture", "furniture", "reno", "reno", "garden", "fashion", "fashion", "pets", "vehicles", "events", "events", "named", "gift"))
            tier = r.choice(("simple", "good", "good", "premium", "premium", "master"))
            if kind == "gift":
                return ("gift", None, r.choice((200, 500, 1000)))
            if kind == "reno":
                homes = [x["id"] for x in self.e.estate.mine(p) if self.e.estate.kind(x["id"]) != "plot"]
                if not homes:
                    continue
                u, work = r.choice(homes), r.choice(list(T["renovation"]))
                order = list(T["tiers"])
                have = g.reno(u).get(work)
                if have and order.index(tier) <= order.index(have) or T["renovation"][work].get("only", self.e.estate.kind(u)) != self.e.estate.kind(u):
                    continue
                cost = g.works_price(u, work, tier)
                if 300 <= cost <= top:
                    return ("reno", (u, work, tier), cost)
                continue
            if kind == "fashion":
                c = r.choice(g.fashion_now())
                gid = f"fashion:{c}:{r.choice(g.sets[c]['pieces'])['id']}"
            else:
                gid = f"{kind}:{r.choice(list(T[kind]))}" + (f":{tier}" if kind == "furniture" else "")
            if not g.why_not(w, gid) and g.price(gid) <= top:
                return ("buy", gid, g.price(gid))
        return None

    def shopping(self, p, k, b):
        if self.rnd.random() < .35:                                  # not every day is a shopping day
            return
        g = self.e.goods
        for _ in range(4):
            d = self.wish.get(p) or self.dream(p, k)
            self.wish[p] = d
            if d is None or b.money < d[2] + 300:
                return
            ok = g.renovate(p, *d[1]) if d[0] == "reno" else g.buy(p, d[1]) if d[0] == "buy" else next((x for q in ("music", "garden", "planetarium") if (x := g.donate(p, q, d[2]))), None)
            if ok:
                self.bought[p] = self.bought.get(p, 0) + 1
            self.answer()
            self.wish[p] = None

    def answer(self):
        for a in self.e.city.s.rows("apps"):
            if a["status"] == "wait":
                self.e.city.decide(MAYOR, a["id"], True)

    def play(self):
        slots = {}
        for i, p in enumerate(self.kind):
            slots.setdefault((i * 7) % 24, []).append(p)
        prices = []
        self.sim.run(1)
        for self.day in range(self.days):
            if self.taxes and self.day in (0, self.back):
                for t, v in TABLE["taxes"].items():
                    self.e.city.set_tax(MAYOR, t, v[self.taxes] if self.day == 0 else v["default"])
            for q in range(24):                                      # 24 parts of a real day, 30 game hours each
                self.sim.run(30, 5.0)
                while not 9 <= self.sim.clock.hour < 17:
                    self.sim.run(1)
                for p in slots.get(q, ()):
                    self.session(p)
            prices.append(self.index())
            self.sim.bus.drain()
            self.log.append((self.e.supply(), self.e.balance("treasury"), self.empty()))
            self.levels.append((round(self.e.services.level("streets")), self.e.city.mood()))
            for p in self.kind:
                self.hold.setdefault(p, []).append(self.e.balance(p))
        assert self.e.audit() == 0
        return self.result(prices)

    def index(self):
        e = self.e
        v = [e.price(s, i) / e.items[i]["price"] for s in ("pub_shop", "pub_cafe", "pub_bakery") for i in e.shops[s]["assort"]]
        return sum(v) / len(v)

    def empty(self):
        e = self.e
        v = [e.stock[s].get(i, 0) <= 0 for s in ("pub_shop", "pub_cafe", "pub_bakery") for i in e.shops[s]["assort"]]
        return sum(v) / len(v)

    def result(self, prices):
        out = {"players": len(self.kind), "days": self.days}
        for k in TYPES:
            ps = [p for p, t in self.kind.items() if t == k]
            if ps:
                h = sorted(self.home[p] for p in ps if p in self.home)
                out[k] = {"n": len(ps), "perDay": round(sum(self.net[p] for p in ps) / len(ps) / self.days), "homeDay": (h[0], h[len(h) // 2], h[-1]) if h else None, "homes": len(h),
                          "coins": round(sum(self.e.balance(p) for p in ps) / len(ps)), "avgCoins": round(sum(sum(self.hold[p]) / len(self.hold[p]) for p in ps) / len(ps)),
                          "wishes": round(sum(self.bought.get(p, 0) for p in ps) / len(ps), 1), "properties": round(sum(len(self.e.estate.mine(p)) for p in ps) / len(ps), 1)}
        w = max(1, len(prices) // 3)
        out["priceIndex"] = [round(sum(prices[a:a + w]) / w, 3) for a in (0, w, 2 * w)]
        out["coinsPerPlayer"] = [round(sum(self.e_supply(d) for d in self.log[a:a + 5]) / 5) for a in (0, self.days // 2, self.days - 5)]
        f = self.e.flows
        tax = sum(n for k, n in f.items() if k.startswith("налог") or k in ("подоходный налог", "коммунальные услуги", "аренда и коммунальные", "доход городских мастерских", "продажа городского жилья", "прибыль городских магазинов", "услуги"))
        out["budget"] = {"min": min(x[1] for x in self.log), "end": self.log[-1][1], "ownIncomePerDay": round(tax / self.days), "emergencySubsidyPerDay": round(f.get("дотация региона", 0) / self.days),
                         "regionSharePerDay": round(f.get("доля региона в зарплатах", 0) / self.days)}
        out["budget"]["cityWagesPerDay"] = round((f.get("зарплата городских служб", 0) + sum(em.WAGE[i] for i, r in RESIDENTS.items() if i in em.WAGE and self.e._employer(r[3]) == "treasury") * 8 * 30 * self.days) / self.days)
        out["services"] = [self.levels[a][0] for a in (4, len(self.levels) // 2, -1)]
        out["mood"] = [self.levels[a][1] for a in (4, -1)]
        out["emptyShelves"] = round(max(x[2] for x in self.log), 2)
        out["stolen"] = self.stolen
        out["poorestResident"] = min(self.e.balance(i) for i, r in RESIDENTS.items() if r[1] >= 18)
        return out

    def e_supply(self, row):
        return (row[0] - self.supply0) / len(self.kind)


def check(r):
    c = r["casual"]
    assert c["homes"] == c["n"] and 7 <= c["homeDay"][1] <= 10, r
    a, b, z = r["priceIndex"]
    assert abs(z / a - 1) < .12 and r["stolen"] == 0 and r["budget"]["min"] >= 0 and r["poorestResident"] > 0, r


def test_simulation_1():
    r = Town(1, 60).play()
    check(r)
    return r


def test_simulation_50():
    r = Town(50, 20).play()
    check(r)
    return r


if __name__ == "__main__":
    if "--sim" in sys.argv:
        n, d = int(sys.argv[2]), int(sys.argv[3])
        t = time.time()
        opt = dict(a.split("=") for a in sys.argv[4:])               # taxes=min|max back=<day> spend=0
        res = Town(n, d, taxes=opt.get("taxes"), back=int(opt["back"]) if "back" in opt else None, spend=opt.get("spend") != "0").play()
        print(json.dumps(res, ensure_ascii=False), round(time.time() - t), "s")
        sys.exit()
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            r = fn()
            print("ok", name, json.dumps(r) if r else "", flush=True)
