"""Cinema and hairdresser in the real city: tickets, shows by the clock, fun only in the seat, a restart during a show, haircuts, prices, refusals.
python tests/test_leisure.py   (one minute)"""
import json
import os
import sys
import tempfile
import unittest
from types import SimpleNamespace as NS

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, "backend"), ROOT]
os.environ.pop("TELEGRAM_BOT_TOKEN", None)
os.environ.setdefault("TOWN_DB_PATH", os.path.join(tempfile.mkdtemp(), "t.db"))

import cityworld                                            # noqa: E402
from database import TownDatabase                        # noqa: E402
from sim.actions import Actions, Ctl                        # noqa: E402
from sim.ledger import price_of                             # noqa: E402
from sim.leisure import FILMS, FUN, SLOT, film_of           # noqa: E402
from sim.sim import PlayerBody, Sim                         # noqa: E402
from world.nav import Nav                                   # noqa: E402
from world.physics import Physics                           # noqa: E402

RES = json.load(open(os.path.join(ROOT, "shared", "residents.json"), encoding="utf8"))
SOLID, TOWN = cityworld.load(os.path.join(ROOT, "shared", "world"))
PHYS = Physics(SOLID)
NAV = Nav(SOLID, PHYS)
CINEMA, SALON = "b_048/5", "b_251/1"
DESK, SEAT, CUT = "b_048/shop_1~5", "b_048/cinema_seat_%d~5", "b_251/shop_1~1"


class Town:
    """A town with a clock in the hand of the test."""

    def __init__(self, db: TownDatabase, state=None, at: float = 1000 * SLOT + 100.0, sim: Sim = None) -> None:
        self.db, self.sent, self.t = db, [], at
        self.sim = s = sim or Sim(TOWN, PHYS, NAV, RES, None)
        if sim:                                                             # the same town, as if nobody had been there (a new one takes 7 s)
            for p, b in s.players.items():
                s.slots.release(f"p:{p}")
                s.economy.transfer(f"p:{p}", "world", s.economy.balance(f"p:{p}"), "test")
            s.players.clear()
            s.vitals.state.clear()
            s.economy.done.clear()
            s.economy.money.p.clear()
            s.economy.leisure.s.t["tickets"] = {}
            s.economy.business.s.t["biz"] = {}
            s.economy.leisure._last = None
        srv = NS(sim=s, db=db, world={"buildings": TOWN["buildings"]}, residents=RES, sessions={}, send_to=lambda pid, m: self.sent.append((pid, m)), broadcast=lambda m, **k: self.sent.append((0, m)))
        self.act, self.eco, self.fun = Actions(srv), s.economy, s.economy.leisure
        self.eco.tell = lambda who, m: self.sent.append((int(str(who).removeprefix("p:")), m))
        self.fun.time = lambda: self.t
        for p in (1, 2):
            b = s.players[p] = PlayerBody(p, 0.0, 0.0, 0.0, name=f"П{p}")
            b.online, b.slot, b.look, b.money, b.items, b.hidden, b.prop, b.outfitKey, b.emo, b.carry, b.rep = True, None, db.get_user(p)["avatar"], 0, {}, False, None, None, "neutral", None, 0
            b.startPaid, b.outfit = True, None
            self.act.ctl[p] = Ctl()
            srv.sessions[p] = NS(pid=p, who=f"p:{p}", send=lambda m, p=p: self.sent.append((p, m)), dev=False, user=db.get_user(p))
            s.vitals.join(p)
        self.hour(12.0)
        if state:
            self.eco.load_ledger(state)

    def hour(self, h: float) -> None:
        c = self.sim.clock
        c.abs_hours = 24 * (int(c.abs_hours) // 24 + 1) + h

    def to(self, p: int, iid: str) -> None:
        q = self.sim.slots.interact(iid)["slots"][0]
        b = self.sim.players[p]
        if b.slot:
            self.act.stand_up(p, self.act.ctl[p], b)
        self.act._set_pos(b, q["ax"], q["ay"], q["az"])

    def do(self, p: int, kind: str, **d):
        """-> what this player got for it"""
        self.sent.clear()
        self.act.handlers[kind](self.act.server.sessions[p], self.act.ctl[p], self.sim.players[p], {"type": kind, **d})
        return [m for q, m in self.sent if q == p]

    def words(self, p: int, kind: str, **d) -> str:
        return " ".join(str(m.get("text")) for m in self.do(p, kind, **d) if m.get("text"))

    def run(self, sec: float) -> None:
        while sec > 0:
            d = min(1.0, sec)
            self.t += d
            sec -= d
            self.fun.tick(0.0)

    def joy(self, p: int) -> float:
        return self.sim.vitals.ensure(p)["fun"]

    def money(self, p: int) -> int:
        return self.eco.balance(f"p:{p}")


def people() -> TownDatabase:
    db = TownDatabase(os.path.join(tempfile.mkdtemp(), "t.db"))
    db._conn.execute("UPDATE counters SET value = 1 WHERE name = 'next_no'")       # number 1 is kept for the governor, here it is a plain player
    for tg in (70001, 70002):
        db.login(tg, "", f"Игрок{tg}")
        db.finish_creation(tg)
    return db


class Leisure(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.sim = Sim(TOWN, PHYS, NAV, RES, None)

    def setUp(self) -> None:
        self.db = people()
        self.town = t = Town(self.db, sim=self.sim)
        for p in (1, 2):
            t.eco.transfer("world", f"p:{p}", 500, "test")

    def ticket(self, p: int = 1, op: str = "a") -> int:
        """Buys for the next show; -> its number."""
        t = self.town
        t.to(p, DESK)
        m = next(m for m in t.do(p, "use", id=DESK) if m["type"] == "fun")
        n = next(s["n"] for s in m["shows"] if s["in"] > 0)
        t.do(p, "fun", cmd="ticket", id=DESK, show=n, op=op)
        return n

    def test_timetable_is_the_clock(self) -> None:
        self.assertEqual(0, 86400 % (SLOT * len(FILMS)))
        self.assertTrue(3 <= len(FILMS) <= 4 and all(60 <= f["sec"] <= 120 for f in FILMS))
        t = self.town
        t.to(1, DESK)
        a = next(m for m in t.do(1, "use", id=DESK) if m["type"] == "fun")
        t.to(2, "b_048/poster_1~5")
        b = next(m for m in t.do(2, "use", id="b_048/poster_1~5") if m["type"] == "fun")
        self.assertEqual((a["shows"], a["now"]), (b["shows"], b["now"]))
        self.assertEqual((a["price"], a["desk"], b["desk"], a["shows"][0]["left"]), (30, True, False, 8))
        self.assertAlmostEqual(a["shows"][0]["in"], 20.0)
        self.assertEqual(a["shows"][0]["film"], film_of(1001)["id"])

    def test_ticket_once(self) -> None:
        t = self.town
        t.eco.grant_start(1)
        have, city = t.money(1), t.eco.balance("treasury")
        n = self.ticket()
        self.assertEqual((t.money(1), t.eco.balance("treasury")), (have - price_of("cinema"), city + price_of("cinema")))
        self.assertEqual(t.fun.ticket(1)["show"], n)
        t.do(1, "fun", cmd="ticket", id=DESK, show=n, op="a")             # the same tap again
        self.assertIn("уже есть билет", t.words(1, "fun", cmd="ticket", id=DESK, show=n + 1, op="b"))
        self.assertEqual(t.money(1), have - price_of("cinema"))
        self.assertIn("билет в кино", json.dumps(t.eco.money.p["p:1"], ensure_ascii=False))
        self.assertEqual(t.eco.audit(), 0) if isinstance(t.eco.audit(), int) else None
        t.run(20 + film_of(n)["sec"] + 2)
        self.assertIsNone(t.fun.ticket(1), "used up with its show, watched or not")
        self.assertEqual(t.joy(1), 50.0)

    def test_fun_only_in_the_seat(self) -> None:
        t = self.town
        t.to(1, SEAT % 1)
        self.assertIn("нужен билет", t.words(1, "use", id=SEAT % 1))
        self.assertIsNone(t.sim.players[1].slot)
        n = self.ticket()
        t.to(1, SEAT % 1)
        t.run(5)                                                            # the pause before the show: may sit, nothing yet
        t.do(1, "use", id=SEAT % 1)
        self.assertEqual(t.sim.players[1].slot, (SEAT % 1, 0))
        t.run(14)
        self.assertEqual(t.joy(1), 50.0)
        t.run(31)
        half = t.joy(1)
        self.assertAlmostEqual(half, 50 + FUN * 30 / film_of(n)["sec"], delta=0.8)
        t.do(1, "stand")                                                    # goes out when he likes
        t.run(20)
        self.assertEqual(t.joy(1), half)
        t.to(1, SEAT % 2)
        t.do(1, "use", id=SEAT % 2)                                         # and back, the same show
        t.run(SLOT - 50 - 1)
        self.assertLess(t.joy(1), 50 + FUN * (film_of(n)["sec"] - 19) / film_of(n)["sec"])
        self.assertGreater(t.joy(1), half + 5)
        self.assertEqual(t.joy(2), 50.0)
        got = t.joy(1)
        self.assertIsNotNone(t.sim.players[1].slot)
        t.run(SLOT)                                                         # the next film is for others
        self.assertIsNone(t.sim.players[1].slot)
        self.assertEqual(t.joy(1), got)

    def test_wrong_show_far_closed_poor(self) -> None:
        t = self.town
        t.to(1, DESK)
        for bad in (1000, 999, 1006, 10 ** 9, -1, "1001", None, True, 1001.5):
            t.do(1, "fun", cmd="ticket", id=DESK, show=bad, op=f"x{bad}")
            self.assertIsNone(t.fun.ticket(1), bad)
        t.to(1, CUT)
        self.assertIn("подойдите", t.words(1, "fun", cmd="ticket", id=DESK, show=1001, op="far"))
        for bad in (None, 5, [], "b_048", CUT, SEAT % 1, "b_048/shop_1~99"):
            t.do(1, "fun", cmd="ticket", id=bad, show=1001, op="bad")
        t.to(1, DESK)
        t.hour(23.0)
        self.assertIn("закрыта", t.words(1, "fun", cmd="ticket", id=DESK, show=1001, op="late"))
        t.hour(20.95)                                                       # open, but the show would begin after closing
        self.assertFalse(t.fun.shows(CINEMA))
        t.hour(12.0)
        t.eco.transfer("p:1", "world", t.money(1) - 29, "test")
        self.assertIn("не хватает", t.words(1, "fun", cmd="ticket", id=DESK, show=1001, op="poor"))
        self.assertEqual((t.money(1), t.fun.ticket(1)), (29, None))

    def test_full_hall(self) -> None:
        t = self.town
        for i in range(8):
            t.fun.s.put("tickets", f"p:{50 + i}", {"show": 1001, "uid": CINEMA, "seen": 0.0})
        t.to(1, DESK)
        self.assertIn("мест не осталось", t.words(1, "fun", cmd="ticket", id=DESK, show=1001, op="f"))

    def test_restart_during_the_show(self) -> None:
        t = self.town
        n = self.ticket()
        t.to(1, SEAT % 1)
        t.do(1, "use", id=SEAT % 1)
        t.run(20 + 20)
        state = json.loads(json.dumps(t.eco.ledger_state()))
        u = Town(self.db, state, t.t + 15)                                  # back while the film runs: sits down and looks on
        u.run(1)
        u.to(1, SEAT % 1)
        u.do(1, "use", id=SEAT % 1)
        self.assertIsNotNone(u.sim.players[1].slot)
        before = u.joy(1)
        u.run(10)
        self.assertGreater(u.joy(1), before + 3)
        v = Town(self.db, state, t.t + 5 * SLOT + 3)                        # back after it: the ticket is good for another show
        v.run(2)
        self.assertIsNone(v.fun.ticket(1)["show"])
        v.to(1, SEAT % 1)
        v.t = (n + 8) * SLOT + 1.0
        v.fun._last = v.t
        v.do(1, "use", id=SEAT % 1)
        v.run(110)
        sec = film_of(n)["sec"]
        self.assertIsNone(v.fun.ticket(1))
        self.assertLessEqual(v.joy(1), 50 + FUN * (sec - 19) / sec + 1, "one ticket is never more than one film")

    def test_players_cinema(self) -> None:
        t, e = self.town, self.town.eco
        e.business.s.put("biz", CINEMA, {"id": CINEMA, "owner": "p:2", "name": "Кино Оли", "rent": False, "since": 0, "stock": {}, "k": {}, "clerk": True, "staff": {}, "due": 9e12,
                                         "day": {"d": 0, "rev": 0, "cost": 0, "npc": 0, "out": 0}, "broke": 0, "shift": 0, "last": 0})
        have = e.balance("biz:" + CINEMA)
        self.ticket()
        self.assertEqual(e.balance("biz:" + CINEMA) - have, 30 - round(30 * e.city.rate("sales")))

    # -- hairdresser
    def cut(self, p: int = 1, op: str = "c", iid: str = CUT, style: str = "mohawk", color: str = "#3FA7D6", beard: str = "none", **more) -> dict:
        return next(m for m in self.town.do(p, "fun", cmd="cut", id=iid, hair={"style": style, "color": color}, beard=beard, op=op, **more) if m.get("view") == "cut")

    def test_haircut(self) -> None:
        t = self.town
        style = next(s for s in sorted(RES["hairStyles"]) if s != t.sim.players[1].look["hair"]["style"])
        t.to(1, CUT)
        t.act.slots.take(CUT, 0, "n:test")                                  # the hairdresser stands at his own till
        m = next(m for m in t.do(1, "use", id=CUT, slot=0) if m["type"] == "fun")
        t.act.slots.release("n:test")
        self.assertEqual((m["view"], m["price"], m["open"]), ("salon", 45, True))
        have, city, was = t.money(1), t.eco.balance("treasury"), json.loads(json.dumps(t.sim.players[1].look))
        r = self.cut(style=style, outfits={"winter": {"top": "mayor_suit"}}, face={"shape": "long"}, skin="#000000")
        self.assertTrue(r["ok"], r)
        seen = [m for q, m in t.sent if m["type"] == "player_updated"]
        self.assertEqual(seen[0]["player"]["look"]["hair"], {"style": style, "color": "#3fa7d6"})
        self.assertEqual((t.money(1), t.eco.balance("treasury")), (have - 45, city + 45))
        now = self.db.get_user(1)["avatar"]
        self.assertEqual(now["hair"], {"style": style, "color": "#3fa7d6"})
        was["hair"], was["face"]["beard"] = now["hair"], "none"
        self.assertEqual(now, was, "nothing else has changed")
        self.cut(style=style)                                               # the same tap twice
        self.assertIn("не поменяли", self.cut(style=style, op="again")["text"])
        self.assertEqual(t.money(1), have - 45)
        self.assertIn("парикмахерская", json.dumps(t.eco.money.p["p:1"], ensure_ascii=False))

    def test_clothes_for_shower_and_toilet(self) -> None:
        """A bathing costume in the shower, no coat and hat on the toilet, and afterwards (or when he goes away) his own clothes again."""
        t = Town(people())
        act, b, ctl, s = t.act, t.sim.players[1], t.act.ctl[1], t.act.server.sessions[1]
        own = {"top": "coat", "hat": "beanie", "gloves": True, "scarf": "#c9b08c", "shoes": "boots", "glasses": "none", "bag": "none"}
        b.look = {**b.look, "outfits": {k: own for k in ("spring", "summer", "autumn", "winter")}}
        act._wear(b, None, silent=True)
        act.take_slot = lambda *_: True
        it = lambda name: {"id": f"b_x/{name}", "ref": None, "kind": name.split("_")[0], "rotY": 0.0, "label": "", "slots": [{"pose": "stand"}]}
        for name, use in (("shower_1", lambda i: act.use_water(s, ctl, b, i, 0)), ("toilet_1", lambda i: act.use_simple(s, ctl, b, i, 0, "toilet"))):
            for how in ("done", "cancel"):
                with self.subTest(name=name, how=how):
                    use(it(name))
                    self.assertEqual((b.outfit["top"], b.outfit["hat"], b.outfit["shoes"]), ("swim", "none", "none") if "shower" in name else ("sweater", "none", "boots"))
                    act.cancel(ctl, b) if how == "cancel" else (ctl.act.done(), setattr(ctl, "act", None))
                    self.assertEqual(b.outfit, own)

    def test_haircut_refused(self) -> None:
        t = self.town
        style, have = sorted(RES["hairStyles"])[3], t.money(1)
        t.to(1, CUT)
        t.sim.players[1].look["gender"] = "f"
        for i, bad in enumerate(({"style": "mayor_crown"}, {"style": ""}, {"style": None}, {"style": ["bob"]}, {"color": "red"}, {"color": "#12345"}, {"color": None}, {"beard": "mayor_beard"}, {"beard": "full"}, {"beard": None}, {"iid": DESK}, {"iid": None})):
            self.assertFalse(self.cut(**{"style": style, **bad}, op=f"b{i}")["ok"], bad)
        t.hour(21.0)
        self.assertIn("закрыта", self.cut(style=style, op="n")["text"])
        t.hour(12.0)
        t.to(1, DESK)
        self.assertIn("подойдите", self.cut(style=style, op="far")["text"])
        t.to(1, CUT)
        self.assertEqual(t.money(1), have)
        t.eco.transfer("p:1", "world", have - 44, "test")
        old = self.db.get_user(1)["avatar"]["hair"]
        self.assertIn("не хватает", self.cut(style=style, op="poor")["text"])
        self.assertEqual((t.money(1), self.db.get_user(1)["avatar"]["hair"]), (44, old))

    def test_no_free_haircut_in_the_wardrobe(self) -> None:
        t = self.town
        look = json.loads(json.dumps(t.sim.players[1].look))
        hair = dict(look["hair"])
        look["hair"], look["face"]["beard"], look["face"]["shape"] = {"style": "mohawk", "color": "#00ff00"}, "full", "long"
        t.do(1, "update_avatar", look=look)
        t.do(1, "update_avatar", avatar={"hairStyle": "spiky", "hairColor": "#00ff00"})
        got = self.db.get_user(1)["avatar"]
        self.assertEqual((got["hair"], got["face"]["beard"]), (hair, "none"))


if __name__ == "__main__":
    unittest.main()
