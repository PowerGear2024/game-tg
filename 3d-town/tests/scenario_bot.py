"""A bot that plays quest templates to the end on the real Sim, the real world and navigation. Owner: QUEST. Guide: docs/SCENARIOS.md.

  python tests/scenario_bot.py a_lost_letter            play one scenario and print every step
  python tests/scenario_bot.py a                        check a whole pack letter (what tests/test_packs_a.py does)
  python tests/scenario_bot.py --exam [10 [seed]]       examine all packs together in 10 processes, table goes to docs/SCENARIOS.md

  from scenario_bot import check_pack                   in tests/test_packs_<letter>.py:
  def test_pack(): check_pack("a")

The body is moved by teleport (only after a real path to the place was found), everything else goes through the public API: dialogs, `use`, the shop.
walk=True makes escorted residents really walk (slow)."""
import json
import logging
import math
import os
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from sim import quests as Q                                            # noqa: E402
from sim.economy import RESIDENTS                                      # noqa: E402

VOICE = "gdrvt"
ANIMS = set("idle talk gesture laugh wave phone read knock pickup cheer dance hug rest stretch cook wash water dig hammer saw sweep type fish repair sell teach examine paint guitar "
            "chess play pet eat drink sit sit_read lie argue".split())


def real_sim(hour=10.0, seed=5, players=2):
    from sim.sim import PlayerBody, Sim
    from world.nav import Nav
    from world.physics import Physics
    if os.environ.get("TOWN_WORLD") == "city":
        from cityworld import load
        solid, w = load(str(ROOT / "shared/world"))
    else:
        solid = w = json.loads((ROOT / "shared/world.json").read_text(encoding="utf8"))
    ph = Physics(solid)
    sim = Sim(w, ph, Nav(solid, ph), json.loads((ROOT / "shared/residents.json").read_text(encoding="utf8")), None, seed)
    date(sim, (7, 1))
    morning(sim, hour)
    sp = w["spawn"]
    for i in range(1, players + 1):
        sim.players[i] = PlayerBody(i, sp["x"] + i, sp["y"], sp["z"], 0.0, money=3000, name="Тест")
    assert sim.economy.audit() == 0
    return sim


def morning(sim, hour=10.0):
    sim.clock.set_hour(hour)
    for n in sim.npcs.values():
        sim.put(n)


def run(sim, sec, dt=0.1):
    for _ in range(max(1, round(sec / dt))):
        sim.tick(dt)
    sim.bus.outbox.clear()


def tp(b, p):
    b.x, b.y, b.z = p["x"], p.get("y", .05), p["z"]


def put(e, p):
    """A resident or a pet stands here now (the bot does not wait for the walk)."""
    e.x, e.y, e.z = p["x"], p.get("y", .05), p["z"]
    if hasattr(e, "stop"):
        try:
            e.stop()
        except Exception:
            pass


def reachable(sim, p, start=None):
    sp = start or sim.world["spawn"]
    return bool(sim.nav.find((sp["x"], sp["y"], sp["z"]), (p["x"], p.get("y", .05), p["z"])))


def date(sim, day):
    """The real calendar decides about New Year; the bot moves it."""
    import datetime
    cal = getattr(sim, "holiday", None)
    if hasattr(cal, "shift"):
        now = cal.clock()
        cal.shift = datetime.datetime(now.year + 1, *day, 12) - now
        if not cal.active and sim.clock.forced:
            sim.clock.force_season(None)
            sim.weather.forced_snow = None


def suit(sim, t):
    """Season, weather and hour that the template asks for."""
    ck = sim.clock
    date(sim, (1, 5) if t["holiday"] else (7, 1))
    if t["holiday"]:
        run(sim, 1.5)
    elif t["season"] and ck.season not in t["season"]:
        ck.set_season(t["season"][0])
    elif t["snow"] and ck.season != "winter":
        ck.set_season("winter")
    if t["weekend"] is not None:
        for _ in range(7):
            if (int(ck.abs_hours // 24) % 7 >= 5) == t["weekend"]:
                break
            ck.set_hour(23.9)
            ck.set_hour(0.1)
    a = t["hour"]
    h = 10.0 if a is None else (a[0] + 0.2) % 24
    if a is not None or not 8.5 <= ck.hour <= 14:
        morning(sim, h)
    w = sim.weather
    if t["snow"] is not None:
        w.snow = 0.8 if t["snow"] else 0.0
    w.set(t["weather"][0] if t["weather"] else "snow" if t["snow"] else "sunny") if hasattr(w, "set") else None


def places(steps):
    """Every point of the steps, both branches of choices too."""
    for s in Q.walk_steps(steps):
        for k in ("at", "to", "from", "points", "hide"):
            v = s.get(k)
            for p in [v] if isinstance(v, dict) else v or ():
                yield s, p


def play(sim, qid, pid=1, picks=None, walk=False, log=None, limit=300):
    """Play an accepted quest to the end. picks = option keys (or indexes) for choices in order; default the first ones. Returns the keys taken."""
    w, qs, eco, b, taken, picks = f"p:{pid}", sim.quests, sim.economy, sim.players[pid], [], list(picks or ())
    q = qs.active.get(qid)
    for _ in range(1500 if walk else limit):
        if qid not in qs.active:
            return taken
        cur = qs.current(q)
        i = cur[0]
        s, k = q["steps"][i], q["steps"][i]["k"]
        view = qs.view(q, w)["steps"][i]
        assert view.get("target") or k in ("meet", "invite", "cook", "wait", "act", "interact", "obtain"), (q["tpl"], "нет метки на карте", s["text"])
        if log:
            log(f"   [{k}] {view['text']}" + (f"  -> {view['target']['label']} ({view['target']['x']}, {view['target']['z']})" if view.get("target") else ""))
        if k == "team":
            mates = [p for p in sim.players if p != pid]
            g = qs.ent("n:" + s["npc"])
            for p in mates[:s["n"] - 1]:
                tp(sim.players[p], vars(g) if hasattr(g, "__dict__") else {"x": g.x, "y": g.y, "z": g.z})
                o = next(o for o in qs.dialog_options(p, s["npc"]) if o["id"] == f"q:join:{qid}")
                qs.on_option(p, s["npc"], o["id"])
            assert len(q["players"]) >= s["n"], "напарник не смог присоединиться"
        elif k in ("goto", "invited", "attend"):
            for p in q["players"]:
                tp(sim.players[int(p[2:]) if p[2:].isdigit() else p[2:]], s["at"])
        elif k == "party":
            tp(b, s["at"])
            for n in Q.s_yes(q):
                put(qs.ent("n:" + n), {**s["at"], "x": s["at"]["x"] + 1})
        elif k == "find":
            if s.get("hide") and not walk:
                put(qs.ent(s["ent"]), s["hide"])
            e = qs.ent(s["ent"])
            assert e is not None, (q["tpl"], s["ent"])
            tp(b, {"x": e.x, "y": e.y, "z": e.z})
        elif k in ("escort", "lead"):
            t = qs.ent(s["toent"]) if s.get("toent") else None
            to = {"x": t.x, "y": t.y, "z": t.z} if t else s["to"]
            if k == "lead" or not walk:
                for e in s["ents"]:
                    put(qs.ent(e), to)
                tp(b, to)
            else:                                        # keep a few steps ahead of the one who follows
                e = qs.ent(s["ents"][0])
                left, at = 3.5, (e.x, e.y, e.z)
                for c in sim.nav.find(at, (to["x"], to["y"], to["z"])) or ():
                    d = math.hypot(c[0] - at[0], c[2] - at[2])
                    if d >= left:
                        at = tuple(at[j] + (c[j] - at[j]) * left / d for j in range(3))
                        break
                    left, at = left - d, c[:3]
                b.x, b.y, b.z = at
        elif k in ("talk", "give", "choice", "quiz"):
            n = qs.ent("n:" + s["npc"])
            b.x, b.y, b.z = n.x + .8, n.y, n.z
            o = [o for o in qs.dialog_options(pid, s["npc"]) if o["id"].startswith(f"q:step:{qid}:{i}")]
            assert o, (q["tpl"], "в разговоре нет нужного варианта", s["text"], b.items)
            r = qs.on_option(pid, s["npc"], o[0]["id"])
            if log:
                log(f"      — {o[0]['label']}\n      — {r['text']}")
            if k == "choice":
                want = picks.pop(0) if picks else 0
                j = next((j for j, x in enumerate(s["options"]) if want in (j, x["key"])), 0)
                taken.append(s["options"][j]["key"])
                a = qs.on_option(pid, s["npc"], r["options"][j]["id"])
                assert a["text"] == s["options"][j]["reply"]
                if log:
                    log(f"      * {r['options'][j]['label']}\n      — {a['text']}")
            elif k == "quiz":
                bad = next((j for j, x in enumerate(s["options"]) if not x["ok"]), None)
                if bad is not None:
                    assert not s["done"] and qs.on_option(pid, s["npc"], r["options"][bad]["id"])["options"] and not s["done"], "неверный ответ засчитан"
                qs.on_option(pid, s["npc"], r["options"][next(j for j, x in enumerate(s["options"]) if x["ok"])]["id"])
        elif k == "obtain":
            lack = s["n"] - eco.count(w, s["item"])
            refill(sim)
            shop = eco.shop_for(s["item"], True, lack) or eco.shop_for(s["item"])
            assert shop, (q["tpl"], "нигде не продаётся", s["item"])
            b.money = max(b.money, 2000)
            r = eco.buy(w, shop, s["item"], min(lack, eco.stock[shop][s["item"]]))
            if not r:                                    # closed at this hour: the bot comes back in the morning
                eco.give(w, s["item"], lack)
        elif k in ("points", "carry"):
            oid = next(o for o, d in qs.dyn.items() if d["q"] == qid and d["s"] == i and not (s.get("real") is not None and d["n"] == s["real"] and len(s["points"]) > 1 and s["have"] == 0
                                                                                            and any(not x.get("ok") for y, x in enumerate(s["points"]) if y != s["real"])))
            for p in q["players"] if s.get("pair") else [w]:
                tp(sim.players[int(p[2:])], qs.dyn[oid])
            r = qs.use(pid, oid)
            assert r, (q["tpl"], s["text"], r)
            if w in qs.busy:
                qs.busy[w]["left"] = min(qs.busy[w]["left"], 0.3)
                run(sim, 0.5)
        elif k == "cook":
            for it, n in eco.recipes[s["item"]]["ingredients"].items():
                eco.give(w, it, n)
            qs.unlock(w, eco.recipes[s["item"]].get("unlock") or "x")
            assert eco.cook(w, s["item"]), (q["tpl"], s["item"])
        elif k == "work":
            sim.bus.emit("worked", who=w, building=s["building"], minutes=s["min"])
        elif k == "interact":
            for _ in range(s["n"]):
                sim.bus.emit("interacted", who=w, id="test", kind=s["kinds"][0], action="use")
        elif k == "invite":
            for n in list(sim.npcs):
                o = next((o for o in qs.dialog_options(pid, n) if o["id"] == f"q:step:{qid}:{i}"), None)
                if o and not s["done"]:
                    qs.on_option(pid, n, o["id"])
            s["asked"] = {}
        elif k == "meet":
            for n in list(RESIDENTS)[:s["n"] + 2]:
                sim.bus.emit("talked", who=w, npc="n:" + n)
        elif k == "relation":
            sim.relations.change(w, "n:" + s["npc"], s["min"], "test")
        elif k == "wait":
            s["until"] = min(s["until"], sim.clock.abs_hours)
        elif k != "act":
            raise AssertionError(f"бот не умеет шаг {k}")
        if k not in ("escort",) or not walk:
            run(sim, 1.0 if k in ("party", "attend", "escort", "lead", "find", "goto", "wait", "team", "invited") else 0.1)
            if k in ("party", "attend"):
                s["time"] = max(s.get("time", 0), s["need"] - 0.001)
        else:
            run(sim, 1.0)
    raise AssertionError((q["tpl"], "застрял на шаге", s["text"]))


def refill(sim):
    """The bot buys more in an hour than the whole town in a week, and a shortage may happen meanwhile."""
    for shop, d in sim.economy.shops.items():
        for i, n in d["assort"].items():
            sim.economy.stock[shop][i] = max(n, sim.economy.stock[shop].get(i, 0))


def prepare(sim, pid=1):
    b = sim.players[pid]
    b.money, b.carry, b.rep = max(b.money, 2000), None, max(b.rep, 500)
    b.items.clear()
    refill(sim)


def one(sim, tid, picks=None, walk=False, log=None):
    """Cast a template, look at every text and point, play it, check the reward. Returns the quest that was played."""
    t, qs, eco = Q.TEMPLATES[tid], sim.quests, sim.economy
    prepare(sim)
    suit(sim, t)
    st = qs.st(1)
    for n in t["needs"]:
        a, _, k = n.partition(":")
        if a == "unlock":
            qs.unlock(1, k)
        else:
            st["tpl"].setdefault(a, 1)
            if k:
                st["pick"][a] = k
    qid = qs.force(tid)
    if not qid:
        prev = sim.clock.hour
        a = t["hour"]
        for i in range(6):                              # another hour, other people are free
            morning(sim, (12, 16, 9.5, 14, 11, 18)[i] if a is None else (a[0] + ((a[1] - a[0]) % 24 or 24) * (.4, .6, .25, .8, .5, .1)[i]) % 24)
            run(sim, 10)
            sim.weather.set(sim.weather.kind if not t["weather"] else t["weather"][0])
            qid = qs.force(tid)
            if qid:
                break
        assert qid, f"{tid}: не удалось создать ни разу (сезон {sim.clock.season}, погода {sim.weather.kind}, час {prev:.1f})"
    q = qs.offers[qid]
    for x in texts(q):
        assert x and "{" not in x and "}" not in x and "None" not in x, (tid, "незаполненный текст", x)
    far = [(s["text"], p) for s, p in places(q["steps"]) if not reachable(sim, p)]
    assert not far, (tid, "туда не дойти", far)
    for s in Q.walk_steps(q["steps"]):
        assert s.get("anim") is None or s["anim"] in ANIMS, (tid, "нет такой анимации", s["anim"])
    if log:
        log(f"\n== {tid}: {q['title']}  ({Q.named(q['giver'])})\n   {q['desc']}")
    g = qs.ent("n:" + q["giver"])
    b = sim.players[1]
    b.x, b.y, b.z = g.x + .8, g.y, g.z
    offer = next(o for o in qs.dialog_options(1, q["giver"]) if o["id"] == f"q:offer:{qid}")
    r = qs.on_option(1, q["giver"], offer["id"])
    qs.on_option(1, q["giver"], r["options"][0]["id"])
    assert qid in qs.active, (tid, "не удалось взяться")
    xp, rel, x = b.xp, qs.relation("p:1", q["giver"]), []
    sim.bus.on("quest_done", lambda quest, who, **_: x.append(who) if quest == qid else None)
    q["picks"] = play(sim, qid, picks=picks, walk=walk, log=log)
    assert "p:1" in x, (tid, "не засчитано", q["state"])
    assert b.xp > xp or b.level > 1, (tid, "нет опыта")
    assert not any(eco.items[i]["kind"] == "quest" for i in b.items), (tid, "остались чужие вещи", dict(b.items))
    assert not any(d["q"] == qid for d in qs.dyn.values()) and b.carry is None, tid
    assert eco.audit() == 0, (tid, "деньги не сходятся")
    if log:
        log(f"   награда: {q['money']} монет, {q['xp']} опыта, {q['rep']} репутации; отношения {rel:.0f} -> {qs.relation('p:1', q['giver']):.0f}")
    for i in list(qs.active):                            # nothing is left for the next one
        qs._close(qs.active[i], "dropped")
    return q


def texts(q):
    out = [q["title"], q["desc"]]
    for s in Q.walk_steps(q["steps"]):
        for f in ("text", "say", "reply", "ask", "late", "name", "label"):
            if isinstance(s.get(f), str) and not (f == "label" and not s[f]):
                out.append(s[f])
        m = s.get("miss")
        out += [m] if isinstance(m, str) else list(m or ())
        for o in s.get("options", ()):
            out += [o["label"], o["reply"]]
    for f in q["start"] + q["end"] + [f for s in Q.walk_steps(q["steps"]) for f in s.get("fx", ())]:
        out += [f[2]] if f[0] == "say" else []
    return out


def shingles(t, n=3):
    w = [x[:5] for x in re.findall(r"[а-яёa-z]+", t.lower()) if len(x) > 2]
    return {tuple(w[i:i + n]) for i in range(len(w) - n + 1)}


def similar(casts, lim=0.35):
    """Pairs of scenarios whose texts share too much, and texts that occur twice."""
    out, sh = [], {t: shingles(" . ".join(x)) for t, x in casts.items()}
    ids = sorted(sh)
    for i, a in enumerate(ids):
        for b in ids[i + 1:]:
            m = min(len(sh[a]), len(sh[b]))
            if m and len(sh[a] & sh[b]) / m > lim:
                out.append((a, b, round(len(sh[a] & sh[b]) / m, 2)))
    seen = {}
    for t, x in casts.items():
        for line in {y for y in x if len(y) > 45}:
            if line in seen and seen[line] != t:
                out.append((seen[line], t, line))
            seen[line] = t
    return out


def check_pack(prefix, sim=None, log=None, only=None):
    """Everything docs/CONTRACT.md §12 asks of a pack. Every scenario is played, those with a choice once per option."""
    logging.getLogger("quests").setLevel(logging.WARNING)
    mods = {f.stem for f in (ROOT / "backend/sim/packs").glob(f"{prefix}_*.py")}
    broken = [m for m in mods if not any(t["mod"].endswith("." + m) for t in Q.TEMPLATES.values())]
    assert mods and not broken, f"наборы не загрузились: {broken or prefix}"
    ids = [t for t, d in Q.TEMPLATES.items() if d["mod"].rpartition(".")[2] in mods and (only is None or t in only)]
    assert all(t.startswith(prefix + "_") for t in ids), [t for t in ids if not t.startswith(prefix + "_")]
    titles = {}
    for t, d in Q.TEMPLATES.items():
        titles.setdefault(d["title"].lower().strip(" .!?"), []).append(t)
    twice = [v for v in titles.values() if len(v) > 1 and any(t in ids for t in v)]
    assert not twice, f"одинаковые названия: {twice}"
    lost = [(t, n) for t in ids for n in Q.TEMPLATES[t]["needs"] if n.split(":")[0] not in Q.TEMPLATES and not n.startswith("unlock:")]
    assert not lost, f"needs указывает в никуда: {lost}"
    sim = sim or real_sim()
    fails, casts, stats, t0 = [], {}, dict(choice=0, coop=0, cond=0, chain=0, steps=0), time.time()
    for tid in ids:
        t = Q.TEMPLATES[tid]
        try:
            q = one(sim, tid, log=log)
            casts[tid] = texts(q)
            n = len(q["steps"])
            assert n >= 2, "меньше двух шагов"
            for s in [s for s in q["steps"] if s["k"] == "choice"][:1]:
                assert len(s["options"]) >= 2, "выбор из одного варианта"
                for o in s["options"][1:]:
                    one(sim, tid, picks=[o["key"]], log=log)
            stats["steps"] += n
            stats["choice"] += any(s["k"] == "choice" for s in q["steps"])
            stats["coop"] += t["coop"]
            stats["cond"] += bool(t["season"] or t["weather"] or t["hour"] or t["holiday"] or t["snow"] is not None or t["weekend"] is not None)
            stats["chain"] += bool(t["needs"])
        except Exception as e:
            if not isinstance(e, AssertionError):
                logging.exception("%s", tid)
            fails.append((tid, f"{type(e).__name__}: {e}"))
            for i in list(sim.quests.active):
                sim.quests._close(sim.quests.active[i], "dropped")
    same = similar(casts)
    print(f"{prefix}: сыграно {len(casts)} из {len(ids)}, {stats}, {time.time() - t0:.0f} с")
    for f in fails:
        print("  ОШИБКА", *f)
    for x in same:
        print("  ПОХОЖИ", *x)
    assert not fails and not same, f"ошибок {len(fails)}, похожих пар {len(same)}"
    return stats


# -- the final examination of all packs together ------------------------------------------------
SAYS = re.compile(r"\b[Яя]\b.{0,25}\b\w+(л|ла|лся|лась)\b")                       # the player is a man or a woman: no «я сделал», «ты нашла»
HEARS = re.compile(r"\b([Тт]ы|[Вв]ы)\b( \w+)? (\w+(ел|ил|ал|ла|лся|лась)|сам|сама|должен|должна|готов|готова|рад|рада)\b")
OLD = re.compile(r"парящ|летающ\w* остров|остров\w* в небе|\bкра[йюя] (земли|остров)|\bбольшой земле|\bбольшая земля|\bгородо?к(а|у|ом|е|и|ов)?\b|3d-|\bвойн[аыуе]\b|\bвоюют|\bвоевал|обстрел|\bбомб|взрыв|фейерверк|\bракет", re.I)      # agreed with LIFE (tests/test_life.py): the game is «Мой Харьков»


ALLOW = ("Р-рекс, ты слышал", "Эмма, что ты затеяла", "город допел сам, ты заметил")             # read by eye: said to a dog, to Emma, about the city


def trace_kinds():
    """Names of the models that the client can put at a quest place (frontend/js/props)."""
    j = [(ROOT / "frontend/js/props" / f).read_text(encoding="utf8") for f in ("kinds/traces.js", "pickups.js")]
    return set(re.findall(r"^  (\w+)(?:\(k\b|: )", "\n".join(j), re.M)), dict(re.findall(r"'?([^\s',{]+)'?: '(\w+)'", j[0].split("TRACE_ALIAS = {")[1].split("};")[0]))


def exam_part(k, n, out, seed=5):
    """Play every n-th authored scenario starting from k, all outcomes; results go to a file."""
    logging.getLogger("quests").setLevel(logging.ERROR)
    sim, res = real_sim(seed=seed + k), {}
    kinds = trace_kinds()[0]
    for tid in sorted(t for t, d in Q.TEMPLATES.items() if ".packs." in d["mod"])[k::n]:
        r, t0 = res.setdefault(tid, {"ends": 0}), time.time()
        try:
            q = one(sim, tid)
            r["ends"] = 1
            r["texts"], r["plot"] = texts(q), [[s["k"], s.get("npc") or s.get("item") or s.get("anim") or ""] for s in Q.walk_steps(q["steps"])]
            r["giver"], r["steps"], r["desc"] = q["giver"], len(q["steps"]), q["desc"]
            r["say"] = [x for s in Q.walk_steps(q["steps"]) for x in [s.get("say")] + [o["label"] for o in s.get("options", ())] if x]
            r["hear"] = [q["desc"]] + [x for s in Q.walk_steps(q["steps"]) for x in [s.get("reply"), s.get("ask")] + [o["reply"] for o in s.get("options", ())] if x]
            c = next((s for s in q["steps"] if s["k"] == "choice"), None)
            r["choice"] = bool(c)
            assert r["steps"] >= 2, "меньше двух шагов"
            bad = [Q.look(s) for s in Q.walk_steps(q["steps"]) if s["k"] == "points" and Q.look(s) and Q.look(s) not in kinds]
            assert not bad, f"клиент не умеет рисовать след: {bad}"
            box = [s["label"] for s in Q.walk_steps(q["steps"]) if s.get("dyn") == "pickup" and s["k"] == "points" and not s.get("item")]
            assert not box, f"pick без вещи рисуется посылкой, нужен work(..., 'examine'): {box}"
            for o in c["options"][1:] if c else ():
                one(sim, tid, picks=[o["key"]])
                r["ends"] += 1
        except Exception as e:
            r["error"] = f"{type(e).__name__}: {e}"[:400]
            for i in list(sim.quests.active):
                sim.quests._close(sim.quests.active[i], "dropped")
        r["sec"] = round(time.time() - t0, 2)
    Path(out).write_text(json.dumps(res, ensure_ascii=False), encoding="utf8")


def exam(parts=10, seed=5):
    """All parts in own processes, then the comparison of everything with everything. Writes the table into docs/SCENARIOS.md."""
    import difflib
    import subprocess
    import tempfile
    t0, res = time.time(), {}
    with tempfile.TemporaryDirectory() as d:
        ps = [subprocess.Popen([sys.executable, __file__, "--part", str(k), str(parts), f"{d}/{k}.json", str(seed)]) for k in range(parts)]
        assert not any([p.wait() for p in ps]), "часть проверки упала"
        for k in range(parts):
            res.update(json.loads(Path(f"{d}/{k}.json").read_text(encoding="utf8")))
    T = {t: Q.TEMPLATES[t] for t in res}
    good = {t: r for t, r in res.items() if "error" not in r}
    errors = [f"{t}: {r['error']}" for t, r in res.items() if "error" in r]
    twins = [f"{a} ~ {b}: {x}" for a, b, x in similar({t: r["texts"] for t, r in good.items()}, 0.25)]
    ids, built = sorted(good), [(t, d["title"]) for t, d in Q.TEMPLATES.items() if t not in res]
    bare = lambda x: re.sub(r"[^а-яё ]", "", x.lower()).strip()
    for i, a in enumerate(ids):
        for b, title in [(b, T[b]["title"]) for b in ids[i + 1:]] + built:
            if difflib.SequenceMatcher(None, bare(T[a]["title"]), bare(title)).ratio() > 0.87:
                twins.append(f"{a} ~ {b}: названия «{T[a]['title']}» и «{title}»")
    plots = {}
    for t in ids:                                           # the same people doing the same things in the same order
        plots.setdefault((good[t]["giver"], json.dumps(good[t]["plot"])), []).append(t)
    twins += [" ~ ".join(v) + ": одинаковый сюжет" for v in plots.values() if len(v) > 1]
    cut = lambda x: re.sub("«[^»]*»", "", x)
    words = [f"{t}: {x}" for t in ids for x in good[t]["texts"] if OLD.search(x)]
    words += [f"{t}: {x}" for t in ids for rx, l in ((SAYS, good[t]["say"]), (HEARS, good[t]["hear"])) for x in l if rx.search(cut(x)) and not any(a in x for a in ALLOW)]
    dead = [f"{t}: {n}" for t in T for n in T[t]["needs"] if not n.startswith("unlock:") and (n.split(":")[0] not in Q.TEMPLATES
            or ":" in n and n.split(":")[0] in good and n.split(":")[1] not in option_keys(n.split(":")[0]))]
    special = lambda d: bool(d["season"] or d["weather"] or d["holiday"] or d["snow"] is not None or d["hour"] and (d["hour"][0] >= 18 or d["hour"][0] > d["hour"][1]))
    names = dict(a="A город и соседи", b="B природа и животные", c="C люди", d="D труд, тайны, приключения")
    rows = ["| Набор | Сценариев | Сыграно ботом | Исходов | С выбором | Для компании | По сезону, погоде, вечеру, празднику | Продолжения | Шагов в среднем |", "|---|---|---|---|---|---|---|---|---|"]
    for p in [*names, ""]:
        l = [t for t in res if t.startswith(p)]
        ok = [t for t in l if t in good]
        rows.append(f"| {names.get(p, '**Всего**')} | {len(l)} | {len(ok)} | {sum(res[t]['ends'] for t in l)} | {sum(good[t]['choice'] for t in ok)} | {sum(T[t]['coop'] for t in l)} | {sum(special(T[t]) for t in l)} | "
                    f"{sum(bool(T[t]['needs']) for t in l)} | {sum(good[t]['steps'] for t in ok) / max(1, len(ok)):.1f} |")
    verdict = [f"Ошибок прохождения: {len(errors)}, похожих пар: {len(twins)}, замечаний к словам: {len(words)}, продолжений без начала: {len(dead)}."]
    text = "\n".join([f"Проверено {time.strftime('%d.%m.%Y %H:%M')} командой `python tests/scenario_bot.py --exam` на настоящем мире: каждый сценарий и каждый исход выбора сыгран до награды.", "", *rows, "", *verdict])
    f = ROOT / "docs/SCENARIOS.md"
    s = f.read_text(encoding="utf8").partition("\n## 11. Итог проверки")[0].rstrip()
    f.write_text(s + "\n\n## 11. Итог проверки\n" + text + "\n", encoding="utf8", newline="\n")
    print(text)
    for name, l in (("ОШИБКА", errors), ("ПОХОЖИ", twins), ("СЛОВА", words), ("НЕТ НАЧАЛА", dead)):
        for x in l:
            print(f"{name} {x}")
    print(f"{time.time() - t0:.0f} с")
    return not (errors or twins or words or dead) and len(good) >= 520


def option_keys(tid):
    """Keys of the choice of a scenario, as written in its pack."""
    d = Q.TEMPLATES[tid]
    src = (ROOT / "backend/sim/packs" / (d["mod"].rpartition(".")[2] + ".py")).read_text(encoding="utf8")
    a = src.find(f'"{tid}"')
    a = a if a >= 0 else src.find(f'"{tid[2:]}"')
    return set(re.findall(r"""option\(\s*["']([^"']+)["']""", re.split(r"\n@", src[a:], maxsplit=1)[0]))


if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING)
    sys.stdout.reconfigure(encoding="utf8")
    what = sys.argv[1:] or sys.exit(__doc__)
    if what[0] == "--part":
        exam_part(int(what[1]), int(what[2]), what[3], int(what[4]))
    elif what[0] == "--exam":
        sys.exit(not exam(min(int(what[1]), 12) if len(what) > 1 else 10, int(what[2]) if len(what) > 2 else 5))
    elif len(what[0]) == 1:
        check_pack(what[0], log=print if "-v" in what else None)
    else:
        S = real_sim()
        for name in what:
            q = one(S, name, log=print)
            for s in [s for s in q["steps"] if s["k"] == "choice"][:1]:
                for o in s["options"][1:]:
                    one(S, name, picks=[o["key"]], log=print)
