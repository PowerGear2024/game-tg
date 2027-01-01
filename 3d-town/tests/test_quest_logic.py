"""Every quest, story day and job of the real city can be done by a player who walks: python -X utf8 tests/test_quest_logic.py

data      the texts and numbers of the campaign agree with the town: hours, shops, recipes, places, events
quests    every template is cast on the city (no step is played): places near and on foot, goods sold, recipes known, limits walkable
engine    a task waits for a player who left and for a town that sleeps; the steps tell it
campaign  every task of the 60 days and the holiday shows a real place to go, and never a bag that is empty
The steps themselves are played by tests/scenario_bot.py (TOWN_WORLD=city).
"""
import json
import logging
import math
import os
import re
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "tests")]
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf8")
os.environ["TOWN_WORLD"] = "city"
import scenario_bot as B  # noqa: E402

Q = B.Q
FAR = 330.0                     # m from the central square to the farthest point of a request
PURSE = 1000                    # coins of a newcomer
RUN = 5.2                       # m/s
WORKERS = 3
RARE = {"lost_dog", "pipe_leak"}      # an event makes them; cast by force here
CAMPAIGN = json.loads((ROOT / "shared/campaign.json").read_text(encoding="utf8"))
ITEMS = json.loads((ROOT / "shared/items.json").read_text(encoding="utf8"))


def full_speed():
    """Windows runs a program without a window in its economy mode, several times slower: this process opts out (as backend/server.py)."""
    if os.name == "nt":
        import ctypes
        k = ctypes.windll.kernel32
        k.GetCurrentProcess.restype = ctypes.c_void_p
        state = (ctypes.c_ulong * 3)(1, 1, 0)
        k.SetProcessInformation(ctypes.c_void_p(k.GetCurrentProcess()), 4, ctypes.byref(state), ctypes.sizeof(state))


def need(sim, t):
    """What the earlier stories left behind."""
    st = sim.quests.st("p:1")
    for n in t["needs"]:
        kind, _, rest = n.partition(":")
        if kind == "unlock":
            sim.quests.unlock("p:1", rest)
        else:
            st["tpl"].setdefault(kind, 1)
            if rest:
                st["pick"][kind] = rest


def clear(qs):
    for q in list(qs.active.values()):
        qs._close(q, "dropped")
    for q in list(qs.offers.values()):
        qs._close(q, "gone")


def cast(k):
    """-> [(template, problem)] for every WORKERS-th template."""
    logging.disable(logging.CRITICAL)
    full_speed()
    sim, bad = B.real_sim(seed=3), []
    qs, eco = sim.quests, sim.economy
    c = qs.places.pois["poi_plaza"]
    sold = {i for s in eco.shops.values() if "event" not in s for i in s["assort"]}
    kinds = {i["kind"] for i in sim.slots.items.values()}
    for tid in sorted(Q.TEMPLATES)[k::WORKERS]:
        t = Q.TEMPLATES[tid]
        say = lambda text: bad.append((tid, text))
        who, q = None if t["shared"] else "p:1", None
        B.refill(sim)
        need(sim, t)
        B.suit(sim, t)
        for n in range(8):                              # nobody else asks for anything, so everybody is free to ask for this
            clear(qs)
            if t["prep"] and n:
                for e in list(sim.events.active):
                    sim.events.end(e, "gone")
                t["prep"](sim.events)
            q = qs.create(tid, False, who)
            if q is not None:
                break
        if q is None:
            i = qs.force(tid, who)
            q = qs.offers.get(i) or qs.active.get(i)
            if q is None:
                say("не создаётся")
                continue
            if tid not in RARE:
                say("создаётся только принудительно")
        if re.search(r"[{}]|None|nan", q["title"] + q["desc"]):
            say("пустое место в тексте просьбы")
        cost = 0
        for s in Q.walk_steps(q["steps"]):
            if re.search(r"[{}]|None", s["text"]):
                say(f"пустое место в шаге «{s['text']}»")
            if s.get("npc") and qs.ent("n:" + s["npc"]) is None:
                say(f"нет жителя {s['npc']}")
            for e in [*s.get("ents", ()), *([s["ent"]] if s.get("ent") else [])]:
                if qs.ent(e) is None:
                    say(f"нет {e}")
            pts = [p for key in ("at", "to", "from", "points") for p in (s[key] if isinstance(s.get(key), list) else [s[key]] if isinstance(s.get(key), dict) else [])]
            for p in pts:
                if math.hypot(p["x"] - c["x"], p["z"] - c["z"]) > FAR:
                    say(f"далеко, {math.hypot(p['x'] - c['x'], p['z'] - c['z']):.0f} м: {s['text']}")
                if not qs.places.reach(p):
                    say(f"не дойти пешком: {s['text']}")
            if s.get("limit") and s["k"] in ("points", "carry"):
                way = sum(math.hypot(a["x"] - b["x"], a["z"] - b["z"]) for a, b in zip(pts, pts[1:]))
                need_h = (1.4 * way / RUN + s.get("sec", 0) * len(s.get("points", ()))) / 120
                if need_h > s["limit"]:
                    say(f"не успеть: нужно {need_h:.1f} ч из {s['limit']} ч: {s['text']}")
            if s["k"] == "obtain":
                cost += eco.items[s["item"]]["price"] * s["n"]
                if s["item"] not in sold:
                    say(f"нигде не продают {s['item']}")
            if s["k"] == "cook":
                r = eco.recipes[s["item"]]
                if r.get("unlock") and not qs.unlocked("p:1", r["unlock"]):
                    say(f"рецепт неизвестен: {s['item']}")
                for i in r["ingredients"]:
                    if i not in sold and i not in ("fish_raw", "wood", "berries", "mushroom", "herbs"):
                        say(f"не достать {i} для {s['item']}")
            if s["k"] == "interact" and s.get("kinds") and not kinds & set(s["kinds"]):
                say(f"в городе нет {s['kinds']}")
        if cost > PURSE:
            say(f"покупок на {cost} монет")
    return bad


def test_every_quest():
    with ProcessPoolExecutor(WORKERS) as ex:
        bad = [x for l in ex.map(cast, range(WORKERS)) for x in l]
    assert not bad, "\n" + "\n".join(f"{t}: {x}" for t, x in bad)
    return f"{len(Q.TEMPLATES)} просьб"


def test_quest_chains():
    """No story waits for one that does not exist or for itself."""
    known = {n.partition(":")[2] for t in Q.TEMPLATES.values() for n in t["needs"] if n.startswith("unlock:")}
    src = "".join(p.read_text(encoding="utf8") for p in (ROOT / "backend/sim").rglob("*.py"))
    for u in known:
        assert re.search(rf'unlock=["\']{u}["\']|"unlock", "{u}"|unlocks?.*{u}', src), f"открытие {u} никто не даёт"
    after = {t: {n.partition(":")[0] for n in d["needs"] if not n.startswith("unlock:")} for t, d in Q.TEMPLATES.items()}
    for t, l in after.items():
        assert l <= set(after), (t, l - set(after))
    free = set()
    while new := {t for t, l in after.items() if t not in free and l <= free}:
        free |= new
    assert free == set(after), f"ждут друг друга: {sorted(set(after) - free)}"


# ------------------------------------------------------------------------------------------------ campaign
def versions(d):
    city = {**d, **d.get("city", {})}
    return [d, city] + [{**city, **{k: v for k, v in w.items() if k != "if"}} for w in d.get("when", [])]


def tasks():
    """Every task of the campaign, with its night form, once."""
    seen = {}
    for d in CAMPAIGN["days"]:
        for v in versions(d):
            for t in [v["main"], *v["side"]]:
                for f in (t, {**t["night"], "id": t["id"] + "~n"} if t.get("night") else None):
                    if f:
                        seen.setdefault(json.dumps([f["id"], f["cond"]]), (d["day"], f))
    for t in CAMPAIGN["holiday"]["tasks"]:
        seen.setdefault(t["id"], (0, t))
    return list(seen.values())


def parts(t):
    return t["cond"].get("all") or [t["cond"]]


def listed(v):
    return v if isinstance(v, list) else [v] if v else []


def test_campaign_texts():
    """Hours and goods named in the hints are the real ones."""
    raw = (ROOT / "shared/campaign.json").read_text(encoding="utf8")
    for rx, place in ((r"лавка открыта с (\d+) до (\d+)", "pub_flowers"), (r"Магазин открыт с (\d+) до (\d+)", "pub_shop"), (r"пекарня с (\d+) до (\d+)", "pub_bakery")):
        got = {tuple(map(int, m)) for m in re.findall(rx, raw)}
        assert got == {tuple(ITEMS["shops"][place]["open"])}, (place, got)          # when the till works, the door may be open longer
    assert "с 6 до 22" not in raw, "смены не идут с 6 до 22"
    shops = {s: set(d["assort"]) for s, d in ITEMS["shops"].items() if "event" not in d}
    sold = set().union(*shops.values())
    free = {r["result"] for r in ITEMS["recipes"] if not r.get("unlock")} | {"fish_raw", "wood", "berries", "mushroom", "herbs", "apple", "egg"}
    gifts = {i for d in CAMPAIGN["days"] for i in d["reward"].get("items", {})}
    for day, t in tasks():
        for c in parts(t):
            want = set(listed(c.get("item")))
            if want and c["do"] in ("give", "buy", "have", "eat", "drink"):
                assert want & (sold | free), (t["id"], "этого не достать", want)
            if c["do"] == "cook" and want:
                assert want & free, (t["id"], "рецепт неизвестен", want)
            if want and c.get("shop"):
                assert want & set().union(*(shops.get(s, set()) for s in listed(c["shop"]))), (t["id"], "в этой лавке такого нет")
            n = c.get("n", 1)
            words = {2: "два|две|двух|двум|двое|двоих|обоих|обеих", 3: "три|трёх|трём|трое|троих|троим", 4: "четыре|четырёх|четверых", 5: "пять|пяти|пятерых|пятерым", 6: "шесть|шести|шестерых"}
            said = [k for k, w in words.items() if re.search(rf"\b({w})\b", t["text"], re.I)]
            if len(parts(t)) == 1 and len(said) == 1 and n > 1:
                assert n in said or c["do"] in ("work", "earn", "saved", "relation", "have"), (t["id"], t["text"], n)
    assert "candy_box" in gifts


class Town:
    sim = None

    @classmethod
    def get(cls):
        if cls.sim is None:
            logging.disable(logging.CRITICAL)
            cls.sim = B.real_sim(seed=3, hour=12.0)
        return cls.sim


def test_campaign_targets():
    """Every task leads somewhere in the daytime: to a person, a door, a thing, or says to open the bag."""
    sim = Town.get()
    camp, b = sim.campaign, sim.players[1]
    st = camp.ensure(1)
    sim.homes.assign(1)
    sim.events.start("market_day"), sim.events.start("concert")
    if not sim.events.broken:
        sim.events.break_thing("lamp")
    sim.quests._generate()
    free = {"money", "saved", "vitals", "pages", "friends", "relation", "meet_count", "give", "sell", "apply", "have", "outside", "near_pet", "comfort", "home_condition", "eat", "drink", "cook"}
    lost = []
    for day, t in tasks():
        st["prog"] = {k: v for k, v in st["prog"].items() if not k.startswith(t["id"])}
        for i, c in enumerate(parts(t)):
            one = {**t, "cond": c, "id": f"{t['id']}.{i}"}
            to = camp.near.by_tram("1", camp._aim("1", one))
            if to is None and c["do"] in free and c.get("npc", "*") == "*":
                continue
            if to is None:
                lost.append((t["id"], c))
            elif "x" in to and not to.get("tram") and sim.nav.nearest_free(to["x"], to.get("y", 0.0), to["z"], 6.0) is None:
                lost.append((t["id"], "стрелка в стене", to))
    assert not lost, "\n" + "\n".join(map(str, lost))
    b.items.clear()
    d1 = camp.day_data({**st, "day": 1, "choices": {}})["main"]
    st.update(done=[], prog={})
    full = {}
    for food in ({"bread": 1, "water": 1}, {"water": 1}, {}):
        b.items.clear()
        b.items.update(food)
        full[len(food)] = camp._task_view("1", st, d1, {}, True)
    assert full[2].get("open") == "bag" and "target" not in full[2] and "сумку" in full[2]["now"], full[2]
    for n in (0, 1):
        assert "сумк" not in full[n].get("now", "") and full[n].get("open") != "bag", full[n]
    return f"{len(tasks())} дел"


def test_campaign_play():
    """All 60 days of the city campaign, every branch of every day, through the real shops, dialogs, doors, kitchens and events of the city."""
    from sim.actions import classify
    sim = Town.get()
    camp, eco, qs, b, w = sim.campaign, sim.economy, sim.quests, sim.players[1], "p:1"
    sim.homes.assign(1)
    st = camp.ensure(1)
    pick = lambda c, key, ok=lambda i: True: next(i for i in listed(c.get(key)) if ok(i))
    noon = lambda: B.morning(sim, 12.0)

    def by(body):
        b.x, b.y, b.z = body.x + 0.8, body.y, body.z

    def thing(c):
        if c.get("item"):
            return pick(c, "item")
        return next(i for i, d in eco.items.items() if camp._fits({k: v for k, v in c.items() if k == "cat"}, {"item": i}))

    def say(npc, start=""):
        n = sim.npcs[npc]
        sim.social.end_dialog(n) if n.dialog_pid is not None else None
        by(n)
        r = sim.social.player_talk(1, n.id, None)
        assert r is not None, f"{npc} не отвечает: {n.act_name}"
        if start:
            o = [o["id"] for o in r.get("options", ()) if o["id"].startswith(start)]
            assert o, f"{npc}: нет ответа {start}, есть {[x['id'] for x in r.get('options', ())]}"
            sim.social.player_talk(1, n.id, o[0])
        sim.social.end_dialog(n)

    def solve(t, i, c, want):
        do, n, folk = c["do"], c.get("n", 1), [x for x in listed(c.get("npc")) if x != "*"] or ["maria", "petr", "zoya", "roman", "nina", "igor"]
        if c.get("hours"):
            B.morning(sim, (c["hours"][0] + 1) % 24)
        if do == "talk":
            for x in folk[:n if c.get("unique") else 1] if c.get("npc") is None or c.get("unique") else folk[:1]:
                say(x)
        elif do in ("give", "donate", "choose"):
            for k in range(n if do == "give" else 1):
                b.money = max(b.money, 1000)
                if do == "give":
                    eco.give(w, thing(c), 1)
                say(folk[k % len(folk)], f"camp:{t['id']}:{i}:" + (want.get(c.get("key"), "") if do == "choose" else ""))
        elif do == "buy":
            b.money = max(b.money, 3000)
            shop = pick(c, "shop") if c.get("shop") else next(s for s in eco.shops if "event" not in eco.shops[s] and any(camp._fits({k: v for k, v in c.items() if k in ("item", "cat")}, {"item": x}) for x in eco.shops[s]["assort"]))
            item = next(x for x in eco.shops[shop]["assort"] if camp._fits({k: v for k, v in c.items() if k in ("item", "cat")}, {"item": x}) and eco.stock[shop].get(x, 0) >= 1)
            for _ in range(n):
                r = eco.buy(w, shop, item, 1)
                assert r["ok"], (shop, item, r)
        elif do == "sell":
            eco.give(w, "carrot", n)
            r = eco.sell(w, "pub_farm", "carrot", n)
            assert r["ok"], r
        elif do in ("eat", "drink"):
            item = pick(c, "item") if c.get("item") else "bread" if do == "eat" else "water"
            for _ in range(n):
                sim.vitals.ensure(1).update(hunger=40.0, thirst=40.0)
                eco.give(w, item, 1)
                sim.vitals.eat(1, item)
        elif do == "cook":
            r = next(r for r in eco.recipes.values() if not r.get("unlock") and (not c.get("item") or r["result"] in listed(c["item"])))
            for _ in range(n):
                for x, k in r["ingredients"].items():
                    eco.give(w, x, k)
                assert eco.cook(w, r["id"])["ok"], r["id"]
        elif do == "go" and c.get("near") == "stop":
            q = camp.near.stops()[0]
            b.x, b.y, b.z = q["x"], 0.1, q["z"]
            camp.tick(5.0)
        elif do == "go":
            for x in listed(c["poi"])[:n if c.get("unique") else None]:
                q = camp._places[x]
                p = sim.nav.nearest_free(q[0], sim.physics.ground(q[0], q[1], 60.0) or 0.0, q[1], min(q[2], 8.0))
                stop = min(camp.near.stops(), key=lambda a: math.hypot(a["x"] - q[0], a["z"] - q[1]))
                assert p and sim.nav.find(sim.nav.nearest_free(stop["x"], sim.physics.ground(stop["x"], stop["z"], 60.0) or 0.0, stop["z"], 6.0), p), f"{x}: от трамвая не дойти пешком"
                b.x, b.y, b.z = p[:3]
                camp.tick(5.0)
        elif do == "visit_home":
            h = sim.homes.npc_home[folk[0]]
            bed = next(i for i in sim.slots.items.values() if i.get("b") == h.split("/")[0] and classify(i) in ("bed", "fridge", "cook"))
            b.x, b.y, b.z = bed["slots"][0]["ax"], bed["slots"][0]["ay"] + 0.05, bed["slots"][0]["az"]
            b.building = h
            camp.tick(5.0)
        elif do == "attend_event":
            sim.events.last.clear()
            e = next((e for e in sim.events.active.values() if e["kind"] == c["event"]), None) or sim.events.start(c["event"])
            b.x, b.y, b.z = e["x"], e["y"], e["z"]
            camp.tick(5.0)
        elif do in ("water", "gather", "use", "repair"):
            sim.events.break_thing("lamp") if do == "repair" and not sim.events.broken else None
            for k in range(n if c.get("unique") or do == "water" else 1):
                seen = st["prog"].get(f"{t['id']}#{i}", [])
                if do == "use" and c["kind"] == "pet":
                    sim.bus.emit("interacted", who=w, id=c["id"], kind="pet", action="pet")
                    continue
                if do == "repair":
                    sim.bus.emit("repaired", who=w, id=next(iter(sim.events.broken)), kind="lamp", building=None)
                    continue
                camp._thing("1", c, seen if isinstance(seen, list) else [])
                spots = next(v for key, v in camp._spots.items() if key == (do, str(c.get("kind")), str(c.get("item")), str(c.get("building"))))
                x = next(x for x in spots if x["id"] not in seen)
                if do == "use":
                    sim.bus.emit("interacted", who=w, id=x["id"], kind=x["kind"], action="look")
                elif do == "water":
                    sim.bus.emit("watered", who=w, id=x["id"], building=x["b"])
                else:
                    sim.bus.emit("gathered", who=w, item=c.get("item") or camp._gathers(x), qty=n, id=x["id"])
        elif do == "work":
            place = pick(c, "building") if c.get("building") else "pub_shop"
            assert any(sim.careers._fits(j, place) for j in sim.careers.jobs.values()), f"нет смен: {place}"
            sim.living.did_work(w, 60)
            for _ in range(20):
                sim.bus.emit("worked", who=w, building=place, station=c.get("job", "shop_assistant"), minutes=min(n, 60), pay=0, net=40, final=True)
                n -= 60
                if n <= 0:
                    break
        elif do == "earn":
            sim.living.did_work(w, 60)
            sim.bus.emit("worked", who=w, building="pub_shop", station="shop_assistant", minutes=60, pay=0, net=n, final=True)
        elif do == "quest_done":
            for _ in range(n):
                clear(qs)
                qid = qs.force("a_debt_book", w)
                B.play(sim, qid)
                noon()
        elif do in ("relation", "friends", "meet_count"):
            for x in list(sim.npcs)[:n if do != "relation" else None] if c.get("npc", "*") == "*" else folk:
                sim.relations.change(w, "n:" + x, 90)
        elif do == "have":
            eco.give(w, pick(c, "item"), n)
        elif do == "saved":
            sim.homes.home_of(1)["chest"]["money"] = n
        elif do == "money":
            b.money = n
        elif do == "vitals":
            sim.vitals.ensure(1).update({k: 100.0 for k in listed(c["key"])})
        elif do == "pages":
            for x in [x for x in camp.pages.values() if "find" in x and c.get("id", x["id"]) == x["id"] and x["id"] not in st["pages"]]:
                f = x["find"]
                if f["do"] == "use":
                    got = next((i for i in sim.slots.items.values() if i["kind"] == f["kind"] and (not f.get("building") or i.get("b") == f["building"])), None)
                    assert got, f"страницу {x['id']} негде найти: {f}"
                    sim.bus.emit("interacted", who=w, id=got["id"], kind=got["kind"], action="look")
            left = c.get("n", 1) - len(st["pages"])
            for x in sorted(camp.pages)[:max(0, left) + len(st["pages"])] if "id" not in c else []:
                camp._find_page("1", st, x)
        elif do == "sleep_own":
            sim.bus.emit("slept", who=w, bed="", hours=8, offline=False)
        elif do == "outside":
            b.x, b.y, b.z, b.building = sim.world["spawn"]["x"], sim.world["spawn"]["y"], sim.world["spawn"]["z"], None
            camp.tick(5.0)
        elif do == "apply":
            sim.bus.emit("application", who=w, kind="repaint", building="house_31", status="pending")
        elif do == "tram":
            d = {k: v for k, v in c.items() if k not in ("do", "t", "n")}
            sim.bus.emit("transport_boarded", who=w, line="tram", **d)
            sim.bus.emit("transport_left", who=w, line="tram", at=c["to"])
            return "tram"
        elif do == "meal":
            sim.bus.emit("free_meal", who=w)
        else:
            raise AssertionError(f"неизвестное дело {do}")

    bad, played, ends = [], 0, {k: [o["id"] for o in c["options"]] for d in CAMPAIGN["days"] for c in parts(d["main"]) if c["do"] == "choose" for k in (c["key"],)}
    for n in range(3):
        want = {k: v[n] for k, v in ends.items()}
        for day in range(1, 61):
            st.update(day=day, choices={k: v for k, v in want.items() if day > next(d["day"] for d in CAMPAIGN["days"] for c in parts(d["main"]) if c.get("key") == k and c["do"] == "choose")},
                      finished=False, finale=None, tail=[])
            camp._start_day("1")
            clear(qs)
            noon()
            sim.vitals.ensure(1)["online"] = True
            d = camp.day_data(st)
            for t in [*d["side"], d["main"]]:
                played += 1
                try:
                    for i, c in enumerate(parts(t)):
                        if solve(t, i, c, want) == "tram":
                            st["prog"][f"{t['id']}#{i}!"] = st["prog"][f"{t['id']}#{i}"] = 1          # the ride itself: tests/test_newbie.py
                    camp.tick(5.0)
                    camp.tick(5.0)
                    camp._settle("1", st)
                    if t["id"] not in st["done"] and st["day"] == day:
                        bad.append((day, t["id"], t["cond"], {k: v for k, v in st["prog"].items() if k.startswith(t["id"])}))
                except Exception as e:
                    bad.append((day, t["id"], f"{type(e).__name__}: {e}"))
                noon()
    assert not bad, "\n" + "\n".join(map(str, bad))
    return f"{played} дел"


# ------------------------------------------------------------------------------------------------ engine
def test_time_waits():
    """Away from the game the clock of a task stands; at night it is not lost because everybody sleeps; the step says why."""
    sim = Town.get()
    qs = sim.quests
    clear(qs)
    tid = "a_alley_name"
    qid = qs.force(tid, "p:1")
    if qid not in qs.active:
        qs.accept("p:1", qid, force=True)
    q = qs.active[qid]
    rel = qs.relation("p:1", q["giver"])
    left = q["expires"] - sim.clock.abs_hours
    qs._slow()
    for p in sim.players.values():
        p.online = False
    sim.clock.abs_hours += 100
    qs._slow()
    assert qid in qs.active and abs(q["expires"] - sim.clock.abs_hours - left) < 0.1, "время шло без игрока"
    saved = qs.to_state()
    sim.clock.abs_hours += 50
    qs.load_state(saved)
    q = qs.active[qid]
    qs._slow()
    assert abs(q["expires"] - sim.clock.abs_hours - left) < 0.1, "время шло, пока сервер спал"
    for p in sim.players.values():
        p.online = True
    s = q["steps"][0]
    q["steps"][:] = [{"k": "talk", "npc": "yakov", "text": "Спросить", "done": False, "n": 1, "have": 0, "par": False, **{k: v for k, v in s.items() if k not in ("k", "npc", "text", "n")}}]
    old, qs._asleep = qs._asleep, lambda who: True
    q["expires"] = sim.clock.abs_hours - 0.01
    qs._slow()
    assert qid in qs.active and q["expires"] > sim.clock.abs_hours + 2, "провал, пока все спят"
    assert "спит" in qs.view(q, "p:1")["steps"][0]["text"]
    qs._asleep = lambda who: False
    assert "спит" not in qs.view(q, "p:1")["steps"][0]["text"]
    q["expires"] = sim.clock.abs_hours - 0.01
    qs._slow()
    assert qid not in qs.active and qs.relation("p:1", q["giver"]) < rel, "днём просроченное дело кончается"
    qs._asleep = old


if __name__ == "__main__":
    only = sys.argv[1:]
    full_speed()
    for name, fn in list(globals().items()):
        if name.startswith("test_") and (not only or any(o in name for o in only)):
            t0 = time.time()
            r = fn()
            print("ok", name, r or "", f"{time.time() - t0:.0f} с", flush=True)
