"""Quests, events, economy. A tiny fake Sim by default; the same bot also runs on the real Sim when it is there.
Run: python tests/test_quests.py   (or pytest)"""
import json
import math
import random
import sys
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from sim import economy as eco_mod                                     # noqa: E402
from sim.bus import EventBus                                           # noqa: E402
from sim.economy import RESIDENTS, Economy                             # noqa: E402
from sim.events import KINDS, Events                                   # noqa: E402
from sim.objects import Objects, Slots                                 # noqa: E402
from sim.quests import PETS, TEMPLATES, Quests, decl                   # noqa: E402


def fake_world():
    bs, props, fences, beds = [], [], [], []
    pubs = ["shop", "cafe", "bakery", "clinic", "school", "garage", "police", "post", "farm", "flowers", "hall", "inn"]
    ids = [f"house_{i:02d}" for i in range(1, 43)] + ["pub_" + p for p in pubs]
    for i, b in enumerate(ids):
        x, z = (i % 9) * 24 - 100, (i // 9) * 26 - 80
        room = f"{b}/kitchen"
        bs.append({"id": b, "number": i + 1, "name": b, "address": f"Улица {i // 9}, {i}", "x": x, "z": z, "rotY": 0.0, "w": 10, "d": 8, "comfort": 3, "condition": 80,
                   "owners": [k for k, r in RESIDENTS.items() if f"house_{r[2]:02d}" == b], "doors": [{"id": b + "/door_entry", "kind": "entry", "level": 0, "x": 0, "y": .2, "z": 4, "rotY": 0}],
                   "levels": [{"level": 0, "y": .2, "h": 3, "rooms": [{"id": room, "type": "kitchen"}]}], "furniture": [{"id": b + "/sink_1", "kind": "kitchen_sink", "room": room}],
                   "interact": [{"id": b + "/use_sink_1", "kind": "kitchen_sink", "label": "Мойка", "level": 0, "x": 1, "y": .2, "z": 0, "rotY": 0, "ref": b + "/sink_1", "slots": []},
                                {"id": b + "/work_1", "kind": "work", "label": "Работа", "level": 0, "x": -1, "y": .2, "z": 0, "rotY": 0, "ref": b + "/sink_1", "slots": [], "tags": ["work"]}]})
        fences.append({"id": f"fence_{i}", "kind": "picket", "ax": x - 4, "az": z + 9, "bx": x, "bz": z + 9, "h": 1})
        props += [{"id": f"lamp_{i}", "kind": "lamp_street", "x": x + 6, "z": z + 10, "rotY": 0}, {"id": f"bin_{i}", "kind": "bin", "x": x + 8, "z": z + 10, "rotY": 0}]
    for i in range(4):
        props.append({"id": f"car_{i}", "kind": "car_sedan", "x": i * 24 - 90, "z": -70, "rotY": 0})
    props.append({"id": "well_1", "kind": "well", "x": 0, "z": 90, "rotY": 0})
    pois = [{"id": p, "kind": p[4:], "name": "", "x": 130 + (i % 4) * 30, "z": (i // 4) * 30 - 60, "r": 9, "capacity": 8} for i, p in enumerate(
        "poi_plaza poi_park poi_playground poi_lake poi_pier poi_site poi_field poi_garden poi_forest poi_beach poi_parking poi_viewpoint poi_chess poi_busstop_1".split())]
    for p in pois:
        del p["name"]
    park = pois[1]
    beds = [{"id": f"bed_{i}", "shape": "circle", "x": park["x"] + i * 4, "z": park["z"], "r": 1.2} for i in range(8)]
    return {"buildings": bs, "props": props, "fences": fences, "beds": beds, "pois": pois, "interact": []}


class Rel:
    def __init__(self):
        self.d = {}

    def get(self, a, b):
        v = self.d.get(tuple(sorted((a, b))), 0)
        return {"value": v, "met": bool(v), "stage": "friend" if v >= 30 else "stranger"}

    def change(self, a, b, d, why=""):
        k = tuple(sorted((a, b)))
        self.d[k] = max(-100, min(100, self.d.get(k, 0) + d))


NS = types.SimpleNamespace


class Clock(NS):
    hour = property(lambda s: s.abs_hours % 24)
    day = property(lambda s: int(s.abs_hours // 24))
    weekday = property(lambda s: s.day % 7)


class FakeSim:
    def __init__(self, season="autumn", weather="sunny"):
        self.world, self.bus = fake_world(), EventBus()
        self.clock = Clock(abs_hours=34.0, season=season)
        self.weather = NS(kind=weather, wet=0, snow=0.6 if season == "winter" else 0, wind=.2, temp=8)
        self.objects, self.slots = Objects(self.world, self.bus), Slots(self.world, self.bus)
        self.relations, self.players = Rel(), {}
        self.npcs = {}
        for i, (n, a, h, w, g) in RESIDENTS.items():
            b = self.world["buildings"][h - 1]
            self.npcs[i] = NS(id=i, name=n, x=b["x"], y=.05, z=b["z"] + 6, rot=0, anim="idle", money=200, ill=False, activity={"kind": "home", "until": 0}, location=f"house_{h:02d}")
        self.pets = {p: NS(id=p, x=0, y=.05, z=0) for p in PETS}
        self.leads = {}
        self.economy = Economy(self)
        self.events = Events(self)
        self.quests = Quests(self)
        self.auto_events = False

    def _e(self, ent):
        return self.pets[ent[2:]] if ent.startswith("a:") else self.npcs[ent[2:]]

    def order(self, ent, order, **k):
        self.leads.pop(ent, None)
        if order == "follow":
            self.leads[ent] = k["who"]
        elif order in ("goto", "stray"):
            e = self._e(ent)
            e.x, e.y, e.z = k["x"], k["y"], k["z"]

    def spawn_visitor(self, name, g, hours):
        self.npcs["visitor"] = NS(id="visitor", name=name, x=0, y=.05, z=0, money=0, activity={"kind": "walk", "until": 0}, location=None)
        return "visitor"

    def remove_visitor(self, i):
        self.npcs.pop(i, None)

    def tick(self, dt=0.1, hours=0.0):
        self.clock.abs_hours += hours or dt / 120
        for ent, who in self.leads.items():
            p, e = self.players[int(who[2:])], self._e(ent)
            e.x, e.y, e.z = p.x + 1, p.y, p.z
        for e in self.events.active.values():                # invited people come
            for i in e["invited"]:
                self.npcs[i].x, self.npcs[i].z, self.npcs[i].y = e["x"] + 1, e["z"] + 1, e["y"]
        self.economy.tick(dt)
        if self.auto_events:
            self.events.tick(dt)
        self.quests.tick(dt)

    def join(self, pid, money=3000):
        self.players[pid] = NS(pid=pid, x=0, y=.05, z=0, rot=0, anim="idle", emo="neutral", carry=None, location=None, slot=None, money=money, xp=0, level=1, rep=0, items={})
        self.economy.audit()
        self.economy.living.did_work(pid, 60)          # a person with a job: who does not work gets a part later (tests/test_work.py)
        return self.players[pid]


def tp(b, p):
    b.x, b.y, b.z = p["x"], p.get("y", .05), p["z"]


def play(sim, pid, qid, limit=400):
    """A bot that finishes the quest only through the public API, like a client would."""
    w, qs, eco, body = f"p:{pid}", sim.quests, sim.economy, sim.players[pid]
    for _ in range(limit):
        q = qs.active.get(qid)
        if q is None:
            return
        i = qs.current(q)[0]
        s, k = q["steps"][i], q["steps"][i]["k"]
        v = qs.view(q, w)
        assert v["steps"][i].get("target") or k in ("meet", "invite", "cook", "wait", "act"), (q["tpl"], s)
        if k in ("goto", "escort", "invited", "party", "attend"):
            tp(body, s.get("at") or s["to"])
            if s.get("toent"):
                tp(body, vars(sim.npcs[s["toent"][2:]]))
        elif k == "find":
            tp(body, vars(sim._e(s["ent"])))
        elif k in ("talk", "give"):
            o = [o for o in qs.dialog_options(pid, "n:" + s["npc"]) if o["id"].startswith(f"q:step:{qid}:")]
            assert o, (q["tpl"], s, body.items)
            r = qs.on_option(pid, "n:" + s["npc"], o[0]["id"])
            assert r["text"] and "{" not in r["text"], r
        elif k == "obtain":
            lack = s["n"] - eco.count(w, s["item"])
            shop = eco.shop_for(s["item"], True)
            assert shop, s["item"]
            r = eco.buy(w, shop, s["item"], lack)
            assert r, (r, s)
        elif k in ("points", "carry"):
            oid = next(o for o, d in qs.dyn.items() if d["q"] == qid and d["s"] == i)
            assert sim.objects.get(oid)["quest"] == 1 and sim.slots.interact(oid)
            body.x += 50
            assert not qs.use(pid, oid)                       # too far
            tp(body, qs.dyn[oid])
            r = qs.use(pid, oid)
            assert r, (q["tpl"], r)
            for _ in range(int(r["sec"] * 10) + 3 if pid in sim.players and w in qs.busy else 0):
                sim.tick()
        elif k == "cook":
            for it, n in eco.recipes[s["item"]]["ingredients"].items():
                eco.give(w, it, n)
            assert eco.cook(w, s["item"])
        elif k == "work":
            st = next(x["id"] for x in sim.slots.items.values() if x["b"] == s["building"] and eco.station(x["id"]))
            tp(body, sim.slots.interact(st))
            assert eco.start_work(pid, st)
            for _ in range(300):
                sim.tick(0.6, 0.004)
            assert eco.stop_work(pid) or w not in eco.shifts
        elif k == "meet":
            for n in list(RESIDENTS)[:8]:
                sim.bus.emit("talked", who=w, npc="n:" + n)
        elif k == "relation":
            sim.relations.change(w, "n:" + s["npc"], 40, "test")
        elif k == "invite":
            for n in RESIDENTS:
                o = next((o for o in qs.dialog_options(pid, n) if o["id"] == f"q:step:{qid}:{i}"), None)
                if o:
                    qs.on_option(pid, n, o["id"])
        elif k == "wait":
            sim.tick(0.5, s["until"] - sim.clock.abs_hours + 0.01)
        else:
            raise AssertionError(k)
        for _ in range(6):
            sim.tick(0.2, 0.01)
    raise AssertionError(f"stuck: {q['tpl']} {s}")


def test_russian():
    assert [decl("Мария", c) for c in "rdvt"] == ["Марии", "Марии", "Марию", "Марией"]
    assert decl("Ольга", "r") == "Ольги" and decl("Игорь", "t") == "Игорем" and decl("Пётр", "d") == "Петру" and decl("Миша", "t") == "Мишей"


def test_items():
    d = json.loads((ROOT / "shared/items.json").read_text(encoding="utf8"))
    kinds = {"food", "drink", "ingredient", "tool", "gift", "furniture", "quest", "resource", "clothes"}
    assert len(d["items"]) >= 70 and {i["kind"] for i in d["items"].values()} == kinds
    for s in "pub_shop pub_cafe pub_bakery pub_flowers pub_garage pub_farm pub_clinic market".split():
        assert all(i in d["items"] for i in d["shops"][s]["assort"])


def test_every_template():
    done = {}
    for t in [t for t, d in TEMPLATES.items() if d["mod"] == "sim.quests"]:        # packs need the real world: tests/scenario_bot.py
        for season, weather in (("autumn", "sunny"), ("winter", "snow"), ("summer", "sunny")):
            sim = FakeSim(season, weather)
            b = sim.join(1)
            qid = sim.quests.force(t)
            if qid:
                break
        assert qid, f"no offer for {t}"
        q = sim.quests.offers[qid]
        for txt in [q["title"], q["desc"]] + [s[f] for s in q["steps"] for f in ("text", "say", "reply") if f in s]:
            assert "{" not in txt and "None" not in txt, txt
        assert any(a["quest"]["id"] == qid for a in sim.quests.log(1)["available"])
        # accept through the dialog, too far first
        g = sim.npcs[q["giver"]]
        o = next(o for o in sim.quests.dialog_options(1, g.id) if o["id"] == f"q:offer:{qid}")
        r = sim.quests.on_option(1, g.id, o["id"])
        b.x = g.x + 40
        assert "Подойдите" in sim.quests.on_option(1, g.id, r["options"][0]["id"])["text"]
        tp(b, vars(g))
        sim.quests.on_option(1, g.id, r["options"][0]["id"])
        assert qid in sim.quests.active, t
        rep, xp = b.rep, b.xp
        done_ev = []
        sim.bus.on("quest_done", lambda who, tpl, **_: done_ev.append((who, tpl)))
        paid = sum(n for w, n in sim.economy.flows.items() if w == "награда за помощь")
        play(sim, 1, qid)
        assert done_ev == [("p:1", t)] and b.rep > rep and b.xp > xp, (t, done_ev)
        assert sum(n for w, n in sim.economy.flows.items() if w == "награда за помощь") - paid == q["money"] + q["refund"], t
        assert not sim.quests.dyn and not any(o.startswith("q:") for o in sim.objects.snapshot()) and not sim.leads and b.carry is None, t
        assert not any(sim.economy.items[i]["kind"] == "quest" for i in b.items), (t, b.items)
        if q["event"] and not q["keep_event"]:
            assert q["event"] not in sim.events.active, t
        assert sim.economy.audit() == 0, t
        done[t] = q["kind"]
    assert len(done) >= 34 and {"daily", "social", "work", "event"} == set(done.values())
    return done


def test_coop_drop_expire():
    sim = FakeSim()
    a, b = sim.join(1), sim.join(2)
    qid = sim.quests.force("park_litter")
    for p in (1, 2):
        tp(sim.players[p], vars(sim.npcs["khariton"]))
    assert sim.quests.accept(1, qid)
    assert [o for o in sim.quests.dialog_options(2, "khariton") if o["id"] == f"q:join:{qid}"]
    assert sim.quests.accept("p:2", qid) and not sim.quests.accept(2, qid)
    ids = list(sim.quests.dyn)
    for p, o in zip((1, 2, 1, 2, 1, 1), ids):
        tp(sim.players[p], sim.quests.dyn[o])
        assert sim.quests.use(p, o)
    assert a.items["litter"] == 4 and b.items["litter"] == 2
    assert sim.quests.drop(2, qid) and "litter" not in b.items and qid in sim.quests.active
    assert sim.quests.drop(1, qid) and qid not in sim.quests.active and "litter" not in a.items and not sim.quests.dyn
    qid = sim.quests.force("deliver_goods", 1)
    o = next(iter(sim.quests.dyn))
    tp(a, sim.quests.dyn[o])
    assert sim.quests.use(1, o) and a.carry == "box"
    a.x += 9
    assert sim.quests.put_down(1) and a.carry is None and abs(next(iter(sim.quests.dyn.values()))["x"] - a.x) < .02
    fails = []
    sim.bus.on("quest_failed", lambda who, **_: fails.append(who))
    sim.clock.abs_hours += 60
    for _ in range(5):
        sim.tick(0.5)
    assert fails == ["p:1"] and not sim.quests.dyn


def test_events_resolve_without_players():
    seen = {}
    for k in KINDS:
        sim = FakeSim()
        ended = []
        sim.bus.on("event_ended", lambda kind, how, **_: ended.append((kind, how)))
        kw = {"host": "n:anna", "at": {"x": 150, "y": .05, "z": -60, "label": "Парк"}, "invited": ["boris"]} if k == "party" else {}
        e = sim.events.start(k, **kw)
        assert e and {"id", "title", "text", "x", "z", "start", "until", "where"} <= set(e), k
        assert "{" not in e["text"] + e["title"] and "None" not in e["text"], e["text"]
        for _ in range(900):
            sim.clock.abs_hours += 0.05
            sim.economy.tick(0.5)
            for t in ("events",):
                getattr(sim, t)._t = 1
            for j in list(sim.events.active.values()):
                for i in j["invited"]:
                    sim.npcs[i].x, sim.npcs[i].z = j["x"], j["z"]
            sim.events._repairmen(sim.clock.abs_hours, 0.05)
            sim.events._attendance()
            for x in list(sim.events.active.values()):
                if sim.clock.abs_hours > x["until"]:
                    sim.events._natural(x)
        assert ended and ended[0][0] == k and e["id"] not in sim.events.active, k
        assert not sim.events.unpowered and not sim.events.broken, k
        assert sim.economy.audit() == 0, k
        seen[k] = ended[0][1]
    return seen


def test_town_month_without_players():
    """30 days: the town keeps running, events happen and end, money is conserved, nobody is broke, shelves are not empty."""
    sim = FakeSim("summer")
    sim.auto_events = True
    kinds = {}
    sim.bus.on("event_started", lambda kind, **_: kinds.__setitem__(kind, kinds.get(kind, 0) + 1))
    rng = random.Random(3)
    for step in range(30 * 24 * 10):
        h = sim.clock.abs_hours % 24
        if step % 90 == 0:
            sim.weather.kind = rng.choice(["sunny", "cloudy", "rain", "storm", "sunny"])
        for n in sim.npcs.values():
            w = RESIDENTS[n.id][3] if n.id in RESIDENTS else None
            work = w and 9 <= h < 17.5 and not 12.5 < h < 13.3
            n.activity = {"kind": "work" if work else "shop" if 18 < h < 18.6 else "sleep" if h < 7 or h > 22 else "home", "until": int(sim.clock.abs_hours)}
            n.location = w if work else rng.choice(["pub_shop", "pub_farm", "pub_cafe"]) if 18 < h < 18.6 and step % 10 == 0 else n.location if 18 < h < 18.6 else "home"
        sim.tick(0.5, 0.1)
        sim.quests._t_offer += 2
        if step % 1000 == 0:
            assert sim.economy.audit() == 0
    eco = sim.economy
    assert eco.audit() == 0
    b = {i: eco.balance(i) for i in RESIDENTS}
    assert min(b.values()) >= 0 and sum(v < 15 for v in b.values()) <= 6, b
    assert max(b.values()) < 12000, b
    assert eco.balance("treasury") > 0 and all(eco.balance(s) >= 0 for s in eco_mod.SHOP_ACCOUNTS)
    full = [eco.stock["pub_shop"][i] / t for i, t in eco.shops["pub_shop"]["assort"].items()]
    assert sum(full) / len(full) > 0.5
    assert len(kinds) >= 11, kinds
    assert sim.events.board() and all(q["for"] is None for q in sim.quests.offers.values())
    sim.join(1)
    for _ in range(80):
        sim.tick(0.1)
    assert len(sim.quests.visible(1)) >= 6
    return kinds, {k: v for k, v in sorted(eco.flows.items(), key=lambda x: -x[1])}, dict(sorted(b.items(), key=lambda x: x[1]))


def test_shop_and_prices():
    sim = FakeSim()
    p = sim.join(5, 200)
    eco = sim.economy
    p0 = eco.price("pub_shop", "umbrella")
    assert not eco.buy(5, "pub_shop", "umbrella", 6) and eco.stock["pub_shop"]["umbrella"] == 6 and p.money == 200
    assert eco.buy(5, "pub_shop", "umbrella", 2) and eco.price("pub_shop", "umbrella") > p0
    assert p.items["umbrella"] == 2 and p.money < 200
    assert not eco.buy(5, "pub_shop", "car_part") and not eco.buy(5, "pub_shop", "bread", -3) and not eco.buy(5, "market", "honey")
    m = p.money
    eco.give(5, "fish_raw", 2)
    assert eco.sell(5, "pub_cafe", "fish_raw", 2) and p.money > m
    sim.clock.abs_hours = 47.0
    assert not eco.buy(5, "pub_shop", "bread")
    assert eco.audit() == 0
    p.money -= 50                         # somebody else touched the money: still accounted for
    assert eco.audit() == 0
    del sim.players[5]
    assert eco.audit() == 0
    eco.transfer("treasury", "p:5", 30, "письмо")
    sim.join(5, 10)
    assert sim.players[5].money == 40 and eco.audit() == 0


def test_save_load():
    sim = FakeSim()
    sim.join(1)
    q1 = sim.quests.force("deliver_goods", 1)
    q2 = sim.quests.force("lost_dog", 1)
    sim.events.start("power_cut")
    sim.events.break_thing("lamp")
    o = next(o for o, d in sim.quests.dyn.items() if d["q"] == q1)
    tp(sim.players[1], sim.quests.dyn[o])
    assert sim.quests.use(1, o)
    st = json.loads(json.dumps({"o": sim.objects.to_state(), "q": sim.quests.to_state(), "e": sim.events.to_state(), "c": sim.economy.to_state()}))
    s2 = FakeSim()
    s2.clock.abs_hours = sim.clock.abs_hours
    s2.objects.load_state(st["o"])
    s2.economy.load_state(st["c"])
    s2.events.load_state(st["e"])
    s2.quests.load_state(st["q"])
    s2.join(1)
    assert set(s2.quests.active) == {q1, q2} and s2.quests.dyn and s2.events.unpowered and len(s2.events.broken) == len(sim.events.broken)
    assert s2.economy.stock == sim.economy.stock and s2.economy.audit() == 0
    assert s2.events.active == json.loads(json.dumps(sim.events.active))
    play(s2, 1, q1)
    play(s2, 1, q2)
    assert s2.quests.log(1)["done"] == 2 and s2.economy.audit() == 0


def test_night_notes():
    """Everybody sleeps: an errand is taken from the note at the door; the thing is shown to its player only."""
    sim = FakeSim()
    a = sim.join(1)
    sim.join(2)
    sim.bus.outbox.clear()
    for _ in range(80):
        sim.tick(0.1)
    for n in sim.npcs.values():
        n.activity = {"kind": "sleep", "until": 0}
    for _ in range(80):
        sim.tick(0.1)
    ids = [o for o in sim.quests.dyn if o.startswith("q:note:") and sim.objects.get(o)["players"] == ["1"]]
    assert 1 <= len(ids) <= 2, ids
    told = [sc for sc, m in sim.bus.outbox if m.get("id") == ids[0]]
    assert told == [("player", "p:1")], told
    tp(a, {"x": 999, "z": 999})
    assert not sim.quests.use(1, ids[0])
    tp(a, sim.quests.dyn[ids[0]])
    assert "чуж" in sim.quests.use(2, ids[0])["error"] or not sim.quests.use(2, ids[0])
    r = sim.quests.use(1, ids[0])
    assert r and "Записка от" in r["text"] and ids[0] not in sim.quests.dyn and len(sim.quests.active) == 1
    for n in sim.npcs.values():
        n.activity = {"kind": "home", "until": 0}
    for _ in range(40):
        sim.tick(0.1)
    assert not [o for o in sim.quests.dyn if o.startswith("q:note:")]


def test_packs():
    """Packs are loaded; a broken file is skipped as a whole and does not take others with it."""
    import logging
    import tempfile
    from sim import packs, quests
    head = "from ..quests import quest, talk\n"
    one = "@quest({!r}, 'daily', {!r}{})\ndef _(c):\n    return dict(g='anna', desc='Ой', reward='tiny', steps=[talk('vera', 'Спросить', 'Да?', 'Да!')] * 2)\n"
    known = set(TEMPLATES)
    with tempfile.TemporaryDirectory() as d:
        for name, text in {"y_good": one.format("y_1", "Один", ""), "y_crash": one.format("y_2", "Два", "") + "1 / 0", "y_syntax": "def", "y_twice": one.format("y_3", "Три", "") + one.format("parcel", "Чужой", ""),
                           "y_season": one.format("y_4", "Четыре", ", season='wintr'")}.items():
            (Path(d) / (name + ".py")).write_text(head + text, encoding="utf8")
        packs.__path__.append(d)
        logging.getLogger("quests").disabled = True
        try:
            n = quests.load_packs()
        finally:
            logging.getLogger("quests").disabled = False
            packs.__path__.remove(d)
        assert n["y_good"] == 1 and not any(n[k] for k in ("y_crash", "y_syntax", "y_twice", "y_season")), n
        assert set(TEMPLATES) - known == {"y_1"} and TEMPLATES["parcel"]["mod"] == "sim.quests"
        sim = FakeSim()
        sim.join(1)
        assert sim.quests.force("y_1", 1)
        del TEMPLATES["y_1"]


# -- the same game on the real Sim, real world and navigation ---------------------------------
def guide_examples():
    """The examples of docs/SCENARIOS.md are real templates."""
    import re
    ns = {"__name__": "guide"}
    exec("from sim.quests import *\nfrom sim.quests import person, named", ns)
    for block in re.findall(r"```python\n(.*?)```", (ROOT / "docs/SCENARIOS.md").read_text(encoding="utf8"), re.S):
        exec(block, ns)
    return [t for t, d in TEMPLATES.items() if d["mod"] == "guide"]


def play_real(names, walk=False):
    from scenario_bot import morning, one, real_sim, run
    sim = real_sim()
    run(sim, 3)
    fails, st = [], sim.quests.st(1)
    for t in names:
        if not 9 <= sim.clock.hour <= 14:
            morning(sim)
        before = st["done"]
        try:
            q = one(sim, t, walk=walk)
            for s in q["steps"]:
                for o in s.get("options", ())[1:] if s["k"] == "choice" else ():
                    one(sim, t, picks=[o["key"]])
            assert st["done"] > before
        except AssertionError as e:
            fails.append((t, str(e)))
            for i in list(sim.quests.active):
                sim.quests._close(sim.quests.active[i], "dropped")
    assert not fails, "\n".join(map(str, fails))
    json.dumps(sim.to_state())
    return sim


def test_real_sim():
    names = guide_examples()
    try:
        play_real(names + ["parcel", "fix_lamp", "deliver_goods", "repair_car", "shift", "pipe_leak", "power_cut", "party", "old_stories"])
        sim = play_real(["lost_dog", "walk_child"], walk=True)          # these really walk behind the player
        offers_mix(sim)
    finally:
        for t in names:
            del TEMPLATES[t]
    return names


def offers_mix(sim):
    """Personal offers: own mix for each player, follow-ups only after their beginning, nothing seen comes back for 20 days."""
    from scenario_bot import run
    qs, day = sim.quests, 86400
    t0 = [1e9]
    qs.now = lambda: t0[0]
    qs.stats.clear()
    run(sim, 8)
    a, b = qs.visible(1), qs.visible(2)
    pa, pb = [q for q in a if q["for"]], [q for q in b if q["for"]]
    assert len(pa) >= 5 and len(pb) >= 5 and {q["for"] for q in pa} == {"p:1"} and not {q["id"] for q in pa} & {q["id"] for q in pb}
    assert len({q["giver"] for q in a}) >= len(pa) and not qs.accept(2, pa[0]["id"], force=False)
    pool = lambda: {t["id"] for t in qs._pool("p:1")}
    assert "x_drawing_show" not in pool()
    st = qs.st(1)
    st["tpl"]["x_lost_drawing"] = 1
    st["pick"]["x_lost_drawing"] = "redraw"
    assert not qs.did(1, "x_lost_drawing:as_is") and qs.did(1, "x_lost_drawing")
    st["pick"]["x_lost_drawing"] = "as_is"
    qs.sim.clock.set_hour(12)
    assert "x_drawing_show" in pool() | {q["tpl"] for q in a}
    for t in TEMPLATES:
        if t != "party":
            st["hist"][t] = t0[0] - 5 * day
    for q in qs.visible(1):
        qs._close(q, "expired")
    qs.skip.clear()
    assert pool() == {"party"}                                           # an unseen one is still there: only that
    st["hist"]["party"] = t0[0]
    assert pool() and all(TEMPLATES[t]["chore"] for t in pool())         # then chores
    t0[0] += 16 * day
    assert len(pool()) > 10 and "party" not in pool()                    # 20 real days are over
    assert qs.log(1)["stories"] == {"open": 1, "total": len(TEMPLATES)}


if __name__ == "__main__":
    import logging
    logging.basicConfig(level=logging.WARNING)
    if "--all-real" in sys.argv:                          # every template on the real Sim, a few minutes
        sys.stdout.reconfigure(encoding="utf8")
        play_real([t for t, d in TEMPLATES.items() if d["chore"]])
        sys.exit(print("all built-in templates played"))
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            r = fn()
            print("ok", name, r if r else "")
