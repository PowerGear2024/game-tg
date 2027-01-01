"""The client's door (frontend/js/access.js through interact.js) says the same as the server's (Doors.may_open + Homes) for every kind of door.
For months of tests the server was asked alone: it opened 409 shops which the client never asked it to open.   python tests/test_access.py   (40 s, needs node)"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from collections import Counter, defaultdict
from types import SimpleNamespace as NS

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, "backend"), ROOT]
for v in ("TELEGRAM_BOT_TOKEN",):
    os.environ.pop(v, None)
os.environ.setdefault("TOWN_DB_PATH", os.path.join(tempfile.mkdtemp(), "t.db"))

import cityworld                                            # noqa: E402
from database import TownDatabase                        # noqa: E402
from sim.actions import Actions, Ctl, classify                # noqa: E402
from sim.homes import VIEW_HOURS                            # noqa: E402
from sim.objects import OPENING_HOURS, PREMISE_HOURS        # noqa: E402
from sim.sim import PlayerBody, Sim                         # noqa: E402
from world.nav import Nav                                   # noqa: E402
from world.physics import Physics                           # noqa: E402

PEOPLE = json.load(open(os.path.join(ROOT, "shared", "residents.json"), encoding="utf8"))
JS = r'''
import { Interactions } from '%s/interact.js'; import { expand, units } from '%s/buildings/expand.js'; import { readFileSync } from 'node:fs';
const q = JSON.parse(readFileSync(process.argv[2], 'utf8')), W = q.world, templates = JSON.parse(readFileSync(W + 'templates.json', 'utf8')), arch = {}, made = new Map(); let who = null, hour = 12;
const rec = (b, storey) => { if (b.arch && b.arch !== 'block') arch[b.arch] ??= JSON.parse(readFileSync(W + 'arch/' + b.arch + '.json', 'utf8')); return expand(b, { templates, arch }, b.arch === 'block' ? { storey } : {}); };
const inter = new Interactions({ world: { buildings: [] }, physics: { locate: () => [null, 0, null] }, residents: new Map(), home: () => ({ ...who.home, owners: q.owners }), keys: () => who.keys, guests: () => who.guest, hour: () => hour, hours: () => q.hours,
  doorState: (id) => ({ open: false, locked: Boolean(q.locked[hour]?.includes(id)) }), object: () => null, entities: () => new Map(), selfId: () => 'p:1' });
const door = (b, id) => { const no = /^[^/]+\/(\d+)\//.exec(id), f = no && b.arch === 'block' ? units(b).find((u) => u[0] === +no[1])[2] : 0, k = `${b.id}:${f}`; let r = made.get(k); if (!r) made.set(k, (r = rec(b, f))); inter.buildings.set(b.id, r);
  const d = r.doors.find((e) => e.id === id); return d && { type: 'door', id, d, b: r, building: b.id, level: d.level || 0, x: 0, y: 0, z: 0, cos: 1, sin: 0, w: d.w }; };
const B = new Map(q.buildings.map((b) => [b.id, b])), out = [];
for (const c of q.cases) { who = q.people[c.who]; hour = c.hour; const o = door(B.get(c.b), c.id), p = { building: c.at[0], room: c.at[1] }; if (!o) { out.push('no such door'); continue; }
  const r = inter.describe(o, p), go = r.send === 'door' && r.allowed; out.push(go === inter.passable(o, p) ? (go ? 'open' : r.allowed ? r.send + ' ' + r.payload.buildingId : 'shut ' + r.why) : 'describe and passable differ'); }
console.log(JSON.stringify(out));
'''


def act_ctl(act: Actions, pid: int) -> Ctl:
    return act.ctl.setdefault(pid, Ctl())


class Access(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        solid, town = cityworld.load(os.path.join(ROOT, "shared", "world"))
        ph = Physics(solid)
        cls.sim = s = Sim(town, ph, Nav(solid, ph), PEOPLE, None)
        cls.town = town["buildings"]
        for p in range(1, 9):
            s.players[p] = PlayerBody(p, 0.0, 0.0, 0.0, name=f"П{p}")
            s.players[p].online = True
            s.homes.assign(p)

    def at(self, hour: float) -> None:
        c = self.sim.clock
        c.abs_hours = 24 * (int(c.abs_hours) // 24 + 1) + hour
        self.sim.doors._apply_hours()

    def test_same_answer(self) -> None:
        s, h = self.sim, self.sim.homes
        own, other = h.place_of("p:1"), h.place_of("p:2")
        self.assertTrue(h.is_flat(own) and h.is_flat(other) and own != other)
        blocks = [b for b in self.town if b.get("arch") == "block"]
        free = [next(f for f in b.flats() if h.is_free(f)) for b in blocks[::40]]
        npc = [h.place_of(f"p:{p}") for p in range(4, 9)]
        houses = [b["id"] for b in self.town if b["id"].startswith("house_") and h.is_built(b["id"])]
        empty, taken = [b for b in houses if h.is_free(b)], [b for b in houses if not h.is_free(b)]
        bought, visited, shop = free[0], npc[0], next(p for b in blocks for p in b.get("premises", ()))["id"]
        est, biz = s.estate, s.economy.business
        est.s.t["props"][bought] = {"id": bought, "owner": "p:1"}
        est.s.t["props"][empty[0]] = {"id": empty[0], "owner": "p:1"}
        biz.s.t["biz"][shop] = {"id": shop, "owner": "p:1", "staff": {"p:3": {}}}
        hours = (3.0, 7.5, 8.5, 12.0, 19.5, 21.5, 22.5)
        ids = [f"{b['id']}/door_shop~{p['id'].split('/')[1]}" for b in blocks for p in b.get("premises", ())]
        self.assertGreaterEqual(len(ids), 400)
        ids += [d["id"] for b in blocks[::20] for d in b["doors"] if d["kind"] == "entry" and "door_entry" in d["id"]]
        for f in [own, other, bought, visited, *free[1:6], *npc[1:6]]:
            ids += [d["id"] for d in s.doors.doors.inside(f)]
        plain = {b["id"]: b for b in self.town}
        for b in [*(x["id"] for x in self.town if x["id"].startswith("pub_")), *empty[:6], *taken[:6]]:
            ids += [d["id"] for d in plain[b]["doors"]]
        cases, want, locked = [], [], {}
        for hour in hours:
            self.at(hour)
            for g in (visited, taken[0]):
                s.doors.grant_guest("p:1", g, s.clock.abs_hours + 2.0)
            locked[hour] = [k for k, v in s.doors.snapshot().items() if v["locked"]]
            for did in ids:
                b, unit = did.split("/")[0], h.unit_of(did)
                for who in ((1, 2, 3) if "door_shop" not in did or did.startswith(shop.split("/")[0] + "/") else (2,)):
                    for where in ("out", "in"):
                        spot = [None, None] if where == "out" else [b, f"{unit}/hall" if unit and unit != b else f"{b}/stair~e1f0"]
                        s.doors.whereis = lambda w, x=spot[0]: x
                        s.doors.inside_unit = lambda w, x=unit if where == "in" else None: x
                        cases.append({"b": b, "id": did, "who": str(who), "hour": hour, "at": spot})
                        want.append(s.doors.may_open(did, f"p:{who}"))
        keys = h.keys()
        people = {str(p): {"home": {k: h.payload(p)[k] for k in ("buildingId", "unit")}, "keys": keys.get(f"p:{p}", ([], []))[0], "guest": keys.get(f"p:{p}", ([], []))[1]} for p in (1, 2, 3)}
        self.assertEqual((sorted([bought, empty[0], shop]), sorted([visited, taken[0]])), (people["1"]["keys"], people["1"]["guest"]))
        self.assertEqual([shop], people["3"]["keys"])
        need = {c["b"] for c in cases}
        raw = [b for b in self.raw() if b["id"] in need]
        f = os.path.join(tempfile.mkdtemp(), "q.json")
        W = os.path.join(ROOT, "shared", "world").replace("\\", "/") + "/"
        text = json.dumps({"world": W, "buildings": raw, "owners": h.labels(), "people": people, "cases": cases, "locked": locked,
                   "hours": {"places": OPENING_HOURS, "uses": PREMISE_HOURS, "view": VIEW_HOURS}}, default=str)
        js, src = f[:-6] + "a.mjs", "file:///" + os.environ.get("CLIENT_JS", ROOT + "/frontend/js").replace("\\", "/").lstrip("/").replace(" ", "%20")
        for name, body in ((f, text), (js, JS.replace("%s", src))):
            with open(name, "w", encoding="utf8") as o:
                o.write(body)
        r = subprocess.run(["node", js, f], capture_output=True, text=True, encoding="utf8")
        self.assertEqual(0, r.returncode, r.stderr[-1500:])
        got = json.loads(r.stdout)
        bad = [(c["id"], c["who"], c["hour"], c["at"], "server " + ("opens" if w else "refuses"), g) for c, w, g in zip(cases, want, got) if (g == "open") != w]
        print(f"{len(cases)} questions about {len(ids)} doors, {sum(want)} open, {len(bad)} differ")
        self.assertFalse(bad, bad[:12])
        # a shut shop says when it opens; a stranger's flat is knocked at by its own number
        said = dict(((c["id"], c["who"], c["hour"], c["at"][0]), g) for c, g in zip(cases, got))
        for did in ids[:5]:
            self.assertIn("Откроется в", said[did, "2", 3.0, None])
        self.assertEqual(f"knock {own}", said[own + "/door_flat", "2", 12.0, None])

    def test_every_shop_can_be_entered(self) -> None:
        h = json.dumps({"places": OPENING_HOURS, "uses": PREMISE_HOURS, "view": VIEW_HOURS})
        r = subprocess.run(["node", os.path.join(ROOT, "tests", "reach.mjs"), ROOT.replace("\\", "/"), h], capture_output=True, text=True, encoding="utf8")
        print(r.stdout[:3000], r.stderr[-1500:])
        self.assertEqual(0, r.returncode)
        self.assertGreaterEqual(json.loads(r.stdout)["total"], 450)

    def test_auto_walk(self) -> None:
        """Some hundred walks from street to street and from door to street arrive or say at once that there is no way, and never lead through foreign places."""
        r = subprocess.run(["node", os.path.join(ROOT, "tests", "walks.mjs"), ROOT.replace("\\", "/"), "400"], capture_output=True, text=True, encoding="utf8")
        self.assertEqual(0, r.returncode, r.stdout[:3000] + r.stderr[-1500:])

    def test_branch_shops_sell(self) -> None:
        """A shop of a block and of another district has goods on its shelves."""
        eco = self.sim.economy
        self.at(12.0)
        for b in self.town:
            at = [(b["id"], None)] if b["id"].startswith("pub_") and b["kind"] in ("shop", "cafe", "bakery", "flowers", "garage", "clinic") else [(b["id"], "sales~" + p["id"].split("/")[1]) for p in b.get("premises", ()) if p["use"] != "salon"]
            for place, room in at:
                view = eco.shop_view(place) if place in eco.shops else eco.branch_view(eco.branch(place, room))
                self.assertTrue(view["open"] and len(view["items"]) >= 3, (place, room, view["name"]))

    def test_every_counter_sells(self) -> None:
        """The button at each till of the city opens the goods, and the first thing that is there can be paid (release check, defect 6)."""
        sim, eco, sent = self.sim, self.sim.economy, []
        self.at(12.0)
        srv = NS(sim=sim, db=TownDatabase(os.path.join(tempfile.mkdtemp(), "t.db")), world={"buildings": self.town}, residents={}, sessions={}, send_to=lambda pid, m: sent.append(m), broadcast=lambda *a, **k: None)
        act, s, me = Actions(srv), NS(pid=1, who="p:1", send=sent.append, dev=False), sim.players[1]
        eco.tell = lambda who, m: sent.append(m)
        eco.open_shops["market"] = 1e9                           # a market day, for the stalls in the street
        done, bad, desks = Counter(), defaultdict(list), 0
        for it in list(act.slots.items.values()):
            if classify(it) not in ("shop", "coffee") or sim.homes.unit_of(it):
                continue
            uid = f"{it['b']}/{it['id'].rpartition('~')[2]}"
            use = it["kind"] if not it["b"] else sim.doors.premises.get(uid) or it["b"].rstrip("0123456789").rstrip("_")
            q = (it["slots"] or [{"ax": it["x"], "ay": it["y"], "az": it["z"]}])[0]
            act.ctl.clear()
            act.slots.release("p:1")
            me.slot = None
            act._set_pos(me, q["ax"], q["ay"], q["az"])
            sent.clear()
            act.handlers["use"](s, act_ctl(act, 1), me, {"type": "use", "id": it["id"]})
            if use in ("pub_inn", "pub_post"):                   # no goods: letters at the post, an honest word in the hotel
                desks += 1
                if not any(m.get("view") == "mail" if use == "pub_post" else "не принимает гостей" in m.get("text", "") for m in sent):
                    bad[f"{use}: silent"].append(it["id"])
                continue
            if use in ("salon", "cinema"):                       # a service first (test_leisure.py); a cinema sells sweets besides
                m = next((m for m in sent if m["type"] == "fun"), None)
                if not m or m["view"] != use or not m["open"]:
                    bad[f"{use}: no window of its own"].append(it["id"])
                    continue
                if use == "salon":
                    desks += 1
                    continue
                act.handlers["fun"](s, act_ctl(act, 1), me, {"type": "fun", "cmd": "goods", "id": it["id"]})
            m = next((m for m in sent if m["type"] == "shop"), None)
            if not m or not m["open"] or not m["items"]:
                bad[f"{use}: {classify(it)}: {next((x.get('text') for x in sent if x['type'] == 'toast'), [x['type'] for x in sent])}"].append(it["id"])
                continue
            eco.stock[m["id"]].update({g["id"]: 50 for g in m["items"]})
            acc = min(m["items"], key=lambda g: g["price"])
            have = eco.count("p:1", acc["id"])
            if have >= 40:
                eco.take("p:1", acc["id"], have - 1)
                have = 1
            eco.transfer("world", "p:1", 50 + acc["price"], "test")
            sent.clear()
            act.handlers["buy"](s, act_ctl(act, 1), me, {"type": "buy", "shop": m["id"], "item": acc["id"], "qty": 1})
            if eco.count("p:1", acc["id"]) != have + 1:
                bad[f"{use}: buy {acc['id']}: {[x.get('text') for x in sent if x['type'] == 'toast']}"].append(it["id"])
                continue
            done[use] += 1
        print(sum(done.values()), "counters sell:", dict(done))
        self.maxDiff = None
        self.assertEqual({}, {k: (len(v), v[:3]) for k, v in bad.items()})
        self.assertEqual(994, sum(done.values()) + desks)
        del eco.tell

    @staticmethod
    def raw() -> list:
        d = os.path.join(ROOT, "shared", "world")
        out = []
        for n in os.listdir(d):
            if n.startswith("c_"):
                with open(os.path.join(d, n), encoding="utf8") as f:
                    out += json.load(f).get("buildings", [])
        return out


if __name__ == "__main__":
    unittest.main(verbosity=1)
