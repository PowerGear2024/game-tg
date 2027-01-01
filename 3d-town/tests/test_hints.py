"""What the game tells the player to do can really be done: python tests/test_hints.py [name]
advice for hunger, thirst, tiredness and cold at any hour; the button of every kind of thing against the answer of the server, winter and summer;
«open the bag» has no arrow; coins are counted in good Russian."""
from __future__ import annotations

import glob
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from types import SimpleNamespace as NS

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import test_newbie as T                                         # noqa: E402
from database import TownDatabase                               # noqa: E402
from sim.actions import GOODS, Actions, Ctl                            # noqa: E402
from sim.objects import hours_of                                # noqa: E402
from sim.sim import PlayerBody                                  # noqa: E402

JS = r'''
import { Interactions } from '%s/interact.js'; import { readFileSync } from 'node:fs';
let own = false, season = ''; const out = [], K = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const I = new Interactions({ world: { buildings: [] }, physics: { locate: () => [null, 0, null] }, residents: new Map(), home: () => null, keys: () => [], guests: () => [], object: () => null, doorState: () => ({}), entities: () => new Map(), selfId: () => 'p:1', season: () => season, working: () => false });
I.isFree = () => false; I.mine = () => own;
for (const k of K) {
  season = k.season; own = k.own; const o = I._add({ id: k.id, kind: k.kind, label: k.label || undefined, tags: k.tags, x: 0, z: 0, y: 0, ref: k.ref, slots: k.pose ? [{ x: 0, z: 0, pose: k.pose }] : [] }, null); o.building = k.b || null; o.indoor = Boolean(k.b);
  if (k.b) I.buildings.set(k.b, { id: k.b, access: k.b.startsWith('pub') ? 'public' : k.b.startsWith('b_') ? 'flats' : 'private', premises: k.use ? [{ id: `${k.b}/${k.id.split('~').pop()}`, use: k.use }] : [] });
  const r = I._use(o, { x: 0, z: 0 }, { allowed: true, hint: '', why: '' }); out.push([r.allowed, r.label]);
}
console.log(JSON.stringify(out));
'''


class Hints(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.sim = s = T.town()
        s.work.build()
        cls.shops = {(round(q["x"], 1), round(q["z"], 1)): q["id"] for q in s.campaign.near.shops()}

    def person(self, pid: int, coins: int) -> PlayerBody:
        b = self.sim.players[pid] = PlayerBody(pid, 0, 0, 0, name=f"П{pid}", money=0)
        b.online = True
        self.sim.campaign.arrive(pid, b.name)
        b.items = {}
        self.sim.economy.transfer("world", f"p:{pid}", coins, "dev")
        return b

    def hour(self, h: float) -> None:
        self.sim.clock.abs_hours = 24 * 3 + h
        self.sim.doors._apply_hours()

    def test_1_needs_at_any_hour(self) -> None:
        """A newcomer with an empty bag always hears where to go, and a shop he is sent to is open."""
        e, aid, shut = self.sim.economy, self.sim.vitals.aid, 0
        for n in range(1, 25):
            self.person(n, 500 if n % 2 else 5)
            for h in (3, 9, 13, 19, 22):
                self.hour(h)
                for need in ("thirst", "hunger", "energy", "warmth"):
                    q = aid.nearest(n, need)
                    self.assertTrue(q, (n, h, need))
                    shop = self.shops.get((round(q.get("x", 1e9), 1), round(q.get("z", 1e9), 1))) if q.get("door") and not q.get("meal") and not q.get("tap") else None
                    if not shop:
                        continue
                    use = next((p["use"] for b in self.sim.world["buildings"] for p in b.get("premises", ()) if p["id"] == shop), None)
                    a, z = hours_of(shop, use)
                    self.assertTrue(a <= h < z, (shop, h, q))
                    self.assertGreater(e.balance(f"p:{n}"), 11)
                    shut += 1
        self.assertGreater(shut, 40)

    def test_2_open_the_bag_has_no_arrow(self) -> None:
        camp, seen = self.sim.campaign, 0
        b = self.person(60, 300)
        for day in range(1, 13):
            camp.ensure(60)["day"] = day
            for bag in ({}, {"bread": 3, "water": 2, "apple": 2, "soup": 1}):
                b.items = dict(bag)
                for h in (3, 12, 22):
                    self.hour(h)
                    for t in camp.payload(60)["tasks"]:
                        self.assertFalse(t.get("open") and t.get("target"), t)
                        self.assertTrue(t["text"], t)
                        seen += bool(t.get("open"))
        self.assertGreater(seen, 0)

    def test_washing_inside_the_cabin(self) -> None:
        """Under the water and on the toilet, not in front of them: in every kind of flat and in every house."""
        n = 0
        flats = json.load(open(os.path.join(T.ROOT, "shared", "world", "templates.json"), encoding="utf8"))
        houses = json.load(open(os.path.join(T.ROOT, "shared", "world.json"), encoding="utf8"))["buildings"]
        for w in [*flats.values(), *houses]:
            things = {f["id"]: f for f in w.get("furniture", ())}
            for it in w.get("interact", ()):
                f = things.get(it.get("ref"))
                if it["kind"] not in ("shower", "toilet") or f is None:
                    continue
                q = it["slots"][0]
                self.assertLess(((q["x"] - f["x"]) ** 2 + (q["z"] - f["z"]) ** 2) ** 0.5, 0.25, (it["id"], q))
                self.assertEqual(q["pose"], "stand" if f["kind"] == "shower" else "sit", it["id"])
                n += 1
        self.assertGreater(n, 9)
        print(f"{n} showers, baths and toilets")

    def test_3_buttons_and_answers(self) -> None:
        """Every kind of thing in the city: a button that can be pressed is not answered with a refusal for everybody."""
        s, sent = self.sim, []
        p = self.person(1, 500)
        p.look = {"outfits": {}}
        srv = NS(sim=s, db=TownDatabase(os.path.join(tempfile.mkdtemp(), "t.db")), world={"buildings": s.world["buildings"]}, residents={}, sessions={}, send_to=lambda pid, m: sent.append(m),
                 broadcast=lambda *a, **k: None, speed=1, stats={}, shared_economy={})
        act, se = Actions(srv), NS(pid=1, who="p:1", send=sent.append, dev=False, user={"nickname": "П1", "telegramId": 1})
        tell, s.economy.tell = s.economy.tell, lambda w, m: sent.append(m)
        mine, use, groups = s.homes.place_of("p:1"), {q["id"]: q["use"] for b in s.world["buildings"] for q in b.get("premises", ())}, {}
        for it in [*act.slots.items.values(), *s.slots.items.inside(mine)]:
            b, unit = it["b"] or "", s.homes.unit_of(it) if it["b"] else None
            shop = use.get(f"{b}/{it['id'].rpartition('~')[2]}")
            if unit and unit != mine or "work" in (it.get("tags") or ()) and it["kind"] not in ("stove", "fridge"):
                continue                                                          # behind a locked door; a place of work opens the card of the job
            groups.setdefault((it["kind"], it.get("label"), "own" if unit else shop or (b.rstrip("0123456789").rstrip("_") if b else "street")), (it, bool(unit), shop))
        cases, said = [], []
        for season in ("winter", "summer"):
            s.clock.set_season(season)
            s.clock.abs_hours = 24 * (int(s.clock.abs_hours) // 24 + 1) + 12
            s.doors._apply_hours()
            for it, own, shop in groups.values():
                q = (it["slots"] or [{"ax": it["x"], "ay": it["y"], "az": it["z"]}])[0]
                act.ctl.clear(), act.slots.release("p:1"), s.careers.runs.clear(), sent.clear()
                p.slot = None
                act._set_pos(p, q["ax"], q["ay"], q["az"])
                s.vitals.ensure("1").update(hunger=60, thirst=60, energy=60, health=100)
                act.handlers["use"](se, act.ctl.setdefault(1, Ctl()), p, {"type": "use", "id": it["id"]})
                cases.append({"season": season, "id": it["id"], "kind": it["kind"], "label": it.get("label"), "tags": list(it.get("tags") or ()), "b": it["b"], "ref": it.get("ref"), "pose": q.get("pose"), "own": own, "use": shop})
                said.append(next((m["text"] for m in sent if m["type"] == "toast" and m.get("kind") in ("warn", "error")), ""))
        # the shelves, fridges and bread racks of every shop sell to whoever is not on a shift
        shelves, seen = [i for i in act.slots.items.values() if i.get("label") in GOODS and act.sells(i)], set()
        for it in shelves:
            key = (it["label"], use.get(f"{it['b']}/{it['id'].rpartition('~')[2]}") or it["b"])
            if key in seen:
                continue
            seen.add(key)
            q = it["slots"][0]
            act.ctl.clear(), act.slots.release("p:1"), s.careers.runs.clear(), sent.clear()
            p.slot = None
            act._set_pos(p, q["ax"], q["ay"], q["az"])
            ctl = act.ctl.setdefault(1, Ctl())
            act.handlers["use"](se, ctl, p, {"type": "use", "id": it["id"]})
            m = next((m for m in sent if m["type"] == "shop"), None)
            self.assertTrue(m and m["items"], (key, sent))
            good = min((i for i in m["items"] if i["stock"] > 0), key=lambda i: i["price"])
            sent.clear()
            act.handlers["buy"](se, ctl, p, {"type": "buy", "shop": m["id"], "item": good["id"], "qty": 1})
            self.assertTrue(any("Куплено" in x.get("text", "") for x in sent), (key, sent[:3]))
        self.assertGreaterEqual({k[0] for k in seen}, {"Раскладывать товар", "Пополнить холодильник", "Раскладывать хлеб", "Расставлять букеты"})
        print(f"{len(shelves)} shelves with goods, {len(seen)} kinds: everything can be bought")
        s.economy.tell = tell
        d = tempfile.mkdtemp()
        with open(os.path.join(d, "q.json"), "w", encoding="utf8") as f:
            json.dump(cases, f)
        js = "file:///" + os.path.join(T.ROOT, "frontend", "js").replace("\\", "/")
        with open(os.path.join(d, "q.mjs"), "w", encoding="utf8") as f:
            f.write(JS % js)
        r = subprocess.run(["node", os.path.join(d, "q.mjs"), os.path.join(d, "q.json")], capture_output=True, text=True, encoding="utf8", check=True)
        never = re.compile(r"Свои вещи ждут|Готовить можно|ничего не растёт|Чужо|не работает")      # no: for everybody and always; other refusals depend on the player
        bad = [(c["season"], c["id"], label, t) for c, (ok, label), t in zip(cases, json.loads(r.stdout), said) if ok and never.search(t)]
        dead = [(c["season"], c["id"], label) for c, (ok, label), t in zip(cases, json.loads(r.stdout), said) if not ok and not t]
        print(f"\n{len(groups)} kinds of things, {len(cases)} presses, {sum(map(bool, said))} refusals, {len(dead)} shut by the client alone")
        self.assertEqual(bad, [])
        self.assertGreater(len(groups), 150)

    def test_4_coins_are_counted_right(self) -> None:
        """«1 монета, 2 монеты, 5 монет»: nobody glues a number to «монет»."""
        bad = []
        for f in glob.glob(os.path.join(T.ROOT, "backend", "sim", "*.py")) + glob.glob(os.path.join(T.ROOT, "frontend", "js", "**", "*.js"), recursive=True):
            if os.path.basename(f) in ("holiday.py", "quests.py"):           # fixed gifts of the calendar; the texts of errands are checked with the errands
                continue
            with open(f, encoding="utf8") as h:
                bad += [f"{os.path.basename(f)}:{i}" for i, line in enumerate(h, 1) if re.search(r"\}\s*монет\b", line) and not re.search(r"(от|до|MIN|min|max)\W[^«»]*\}\s*монет\b", line)]
        self.assertEqual(bad, [])

    def test_5_named_shop_sells_it(self) -> None:
        """«Нужна удочка. Её продаёт лавка фермера» names the only shop that has it."""
        self.assertEqual([s for s, d in self.sim.economy.shops.items() if "rod" in d["assort"]], ["pub_farm"])


if __name__ == "__main__":
    from server import full_speed
    full_speed()
    unittest.main()
