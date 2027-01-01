"""Мэрия на настоящем мире: python -X utf8 tests/test_mayor.py

Права мэра, заявки с возвратом денег, стройка до новоселья, снос с переселением, физика и навигация, доска, сохранение.
"""
from __future__ import annotations

import copy
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

os.environ["MAYOR_TG_ID"] = "700700700"       # выдуманный id: настоящий живёт только на сервере
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
import auth                                    # noqa: E402
from sim import mayor as M                     # noqa: E402
from sim.sim import PlayerBody, Sim            # noqa: E402
from world.nav import Nav                      # noqa: E402
from world.physics import Physics              # noqa: E402

BOSS = M.MAYOR_TG_ID
WORLD = json.loads((ROOT / "shared" / "world.json").read_text(encoding="utf-8"))
PEOPLE = json.loads((ROOT / "shared" / "residents.json").read_text(encoding="utf-8"))


def new_sim(state: dict | None = None) -> Sim:
    w = copy.deepcopy(WORLD)
    ph = Physics(w)
    return Sim(w, ph, Nav(w, ph), PEOPLE, state)


class Town(unittest.TestCase):
    sim: Sim

    @classmethod
    def setUpClass(cls) -> None:
        cls.sim = new_sim()
        cls.m = cls.sim.mayor
        cls.join(BOSS, "Мэр")

    @classmethod
    def join(cls, pid: int, name: str) -> PlayerBody:
        at = next(i for i in cls.sim.slots.items.values() if i.get("ref") == "board_hall")
        b = cls.sim.players[pid] = PlayerBody(pid, at["x"], 0.0, at["z"], name=name)
        b.online = True
        cls.sim.homes.assign(pid)
        cls.sim.homes.homes[str(pid)]["name"] = name
        return b

    def setUp(self) -> None:
        self.sim.bus.outbox.clear()

    def tearDown(self) -> None:
        """Игроки прошлого теста съезжают, иначе новым достаётся только гостиница."""
        for p in [p for p in self.sim.players if p != BOSS]:
            del self.sim.players[p]
            self.sim.homes.homes.pop(str(p), None)

    def said(self, pid: int, kind: str) -> list[dict]:
        ids = (pid, str(pid), f"p:{pid}")
        return [m for to, m in self.sim.bus.outbox if m.get("type") == kind and (to == "all" or isinstance(to, tuple) and to[0] == "player" and to[1] in ids)]

    def cmd(self, pid: int, **d) -> None:
        self.m.handle(pid, {"type": "mayor", **d})

    def apply(self, pid: int, **d) -> None:
        self.m.handle(pid, {"type": "apply", **d})

    def rich(self, pid: int, items: dict | None = None) -> str:
        who = f"p:{pid}"
        self.sim.economy.reward(who, money=3000, why="работа на стройке")
        for i, n in (items or {}).items():
            self.sim.economy.give(who, i, n, "тест")
        return who

    def buy_plot(self, pid: int) -> str:
        """Участок покупают по-настоящему: монеты в резерв, губернатор подтверждает сделку."""
        est, plot, who = self.sim.estate, self.free_plot(), f"p:{pid}"
        self.sim.economy.reward(who, money=est.price(plot), why="работа на стройке")
        r = est.buy(pid, plot)
        self.assertTrue(r, r)
        app = next(a for a in self.sim.city.s.rows("apps") if a["who"] == who and a["status"] == "wait")
        self.sim.city.handle(BOSS, {"type": "city", "cmd": "approve", "id": app["id"]})
        self.assertEqual(est.owner_of(plot), who)
        self.addCleanup(self.drop_property, who)
        return plot

    def drop_property(self, who: str) -> None:
        for r in self.sim.estate.mine(who):
            self.sim.estate.s.drop("props", r["id"])
        self.sim.estate.reconcile()

    def finish(self, bid: str) -> list[str]:
        """Работы до конца; возвращает пройденные стадии."""
        seen = []
        for _ in range(400):
            st = self.m.stage(bid)
            if st is None:
                break
            if not seen or seen[-1] != st:
                seen.append(st)
            if st == "evacuate":
                self.m.tick(5.0)
            else:
                self.m._add(bid, 0.25)
        return seen

    def free_plot(self) -> str:
        est = self.sim.estate
        return next(b for b, s in sorted(self.m.states.items()) if s["state"] == "plot" and est.status(b) == "free")

    # ---------------------------------------------------------------- права
    def test_only_mayor(self) -> None:
        self.join(501, "Хитрец")
        house = self.sim.homes.home_of(501)["building"]
        before = json.dumps(self.m.to_state()["states"], sort_keys=True)
        board = self.m.board
        forged = {"mayor": True, "pid": BOSS, "telegramId": BOSS, "from": f"p:{BOSS}", "who": BOSS, "by": BOSS}
        for d in ({"cmd": "approve", "id": 1}, {"cmd": "reject", "id": 1}, {"cmd": "build", "buildingId": self.free_plot()}, {"cmd": "demolish", "buildingId": house},
                  {"cmd": "repaint", "buildingId": house, "style": {"wallColor": "#f7e7bd"}}, {"cmd": "announce", "title": "Я", "text": "мэр"}, {"cmd": "unannounce"}, {"cmd": "list"}):
            self.sim.bus.outbox.clear()
            self.m.handle(501, {**forged, **d, "type": "mayor"})
            self.assertEqual(self.said(501, "toast")[0]["text"], "Это может только губернатор", d)
            self.assertFalse(self.said(501, "mayor"), d)
        self.assertEqual(before, json.dumps(self.m.to_state()["states"], sort_keys=True))
        self.assertEqual(self.m.board, board)
        self.assertGreaterEqual(len(self.m.denied), 8)

    def test_identity(self) -> None:
        m = self.m
        self.assertTrue(m.is_mayor(BOSS))
        for bad in (True, None, "", "мэр", "mayor", BOSS + 1, -BOSS, 0, [BOSS], {"id": BOSS}, float(BOSS)):
            self.assertFalse(m.is_mayor(bad), bad)
        was = auth.DEV_MODE
        try:
            auth.DEV_MODE = True
            dev = auth.make_dev_identity("mayor")["telegram_id"]
            self.assertTrue(m.is_mayor(dev))
            self.assertFalse(m.is_mayor(auth.make_dev_identity("Mayor")["telegram_id"]))
            auth.DEV_MODE = False
            self.assertFalse(m.is_mayor(dev))
        finally:
            auth.DEV_MODE = was
        try:
            m.tg_of = {1: BOSS, 27: 555}.get          # id игрока — городской номер
            self.assertTrue(m.is_mayor(1) and m.is_mayor("p:1"))
            self.assertFalse(m.is_mayor(27) or m.is_mayor(BOSS) or m.is_mayor(3))
        finally:
            m.tg_of = None
        try:
            real, M.MAYOR_TG_ID = M.MAYOR_TG_ID, -1   # сервер без файла с id: мэра нет вообще
            self.assertFalse(m.is_mayor(-1) or m.is_mayor(real))
        finally:
            M.MAYOR_TG_ID = real

    def test_id_is_secret(self) -> None:
        self.join(502, "Гость")
        self.cmd(BOSS, cmd="announce", title="Проверка", text="Текст")
        seen = [m for to, m in self.sim.bus.outbox if to == "all"] + self.m.login_messages(502)
        self.assertNotIn(str(BOSS), json.dumps(seen, ensure_ascii=False))

    # ---------------------------------------------------------------- титул и образ
    def test_title(self) -> None:
        self.join(514, "Эмма")
        self.m.handle(514, {"type": "mayor", "cmd": "title", "title": "Мэр", "mayor": True})
        self.assertEqual((self.m.title_of(BOSS), self.m.title_of(514)), ("Губернатор", None))
        for bad in ("Царь", None, ["Мэр"], {"a": 1}):
            self.cmd(BOSS, cmd="title", title=bad)
        self.assertEqual(self.m.title, "Губернатор")
        self.cmd(BOSS, cmd="title", title="Мэр")
        self.assertEqual(self.m.title_of(BOSS), "Мэр")
        self.assertEqual(self.said(BOSS, "mayor")[-1]["title"], "Мэр")

    def test_deputy(self) -> None:
        """Заместитель решает только свои виды заявок; дома, стройки, доска и налоги остаются губернатору."""
        self.join(521, "Павел")
        city, est = self.sim.city, self.sim.estate
        city.handle(BOSS, {"type": "city", "cmd": "deputy", "who": "p:521", "rights": ["shop"]})
        self.assertEqual(city.rights(521), ["shop"])
        self.addCleanup(lambda: city.handle(BOSS, {"type": "city", "cmd": "undeputy", "who": "p:521"}))
        self.join(522, "Ольга")
        plot = self.free_plot()
        self.sim.economy.reward("p:522", money=est.price(plot), why="работа на стройке")
        self.assertTrue(est.buy(522, plot))
        self.addCleanup(self.drop_property, "p:522")
        app = next(a for a in city.s.rows("apps") if a["who"] == "p:522" and a["status"] == "wait")
        city.handle(521, {"type": "city", "cmd": "approve", "id": app["id"]})
        self.assertEqual(city.s.get("apps", app["id"])["status"], "wait", "участок подтверждает только губернатор")
        taxes = json.dumps(city.s.t["tax"], sort_keys=True), json.dumps(city.s.t["next"], sort_keys=True)
        for d in ({"cmd": "tax", "tax": "income", "rate": 0}, {"cmd": "deputy", "who": "p:521", "rights": ["shop", "property"]}, {"cmd": "grant", "to": "p:521", "amount": 500, "reason": "себе"}):
            city.handle(521, {"type": "city", **d})
        self.assertEqual(taxes, (json.dumps(city.s.t["tax"], sort_keys=True), json.dumps(city.s.t["next"], sort_keys=True)))
        self.assertEqual(city.rights(521), ["shop"])
        state, board = self.m.state_of(plot), self.m.board
        for d in ({"cmd": "approve", "id": 1}, {"cmd": "build", "buildingId": plot}, {"cmd": "demolish", "buildingId": "house_01"}, {"cmd": "announce", "title": "Я", "text": "зам"}):
            self.sim.bus.outbox.clear()
            self.cmd(521, **d)
            self.assertEqual(self.said(521, "toast")[0]["text"], "Это может только губернатор", d)
        self.assertEqual((state, board), (self.m.state_of(plot), self.m.board))
        city.handle(BOSS, {"type": "city", "cmd": "reject", "id": app["id"]})

    def test_exclusive_items(self) -> None:
        look = {"hair": {"style": "short"}, "outfits": {"winter": {"top": "mayor_coat", "bottom": "mayor_trousers", "shoes": "mayor_shoes", "hat": "mayor_fedora", "glasses": "mayor_shades",
                                                                       "chain": "MAYOR_chain", "extras": ["mayor_watch", "ring"], "topColor": "#111111"}, "mayor_robe": {"top": "tshirt"}}}
        copy_ = json.dumps(look)
        out = self.m.sanitize_look(515, look)
        self.assertEqual(json.dumps(look), copy_)
        self.assertNotIn("mayor_", json.dumps(out).lower())
        self.assertEqual((out["outfits"]["winter"]["top"], out["outfits"]["winter"]["extras"], out["outfits"]["winter"]["topColor"]), ("shirt", ["ring"], "#111111"))
        self.assertEqual(self.m.sanitize_look(BOSS, look), look)
        self.assertEqual(self.m.sanitize_look(515, look["outfits"]["winter"])["shoes"], "shoes")

    def test_first_look_once(self) -> None:
        was, self.m.styled = M.LOOK_FILE, False
        with tempfile.TemporaryDirectory() as d:
            try:
                M.LOOK_FILE = Path(d) / "look.json"
                self.assertIsNone(self.m.first_look(BOSS, {}))
                self.assertFalse(self.m.styled, "без файла попытка не сгорает")
                M.LOOK_FILE.write_text(json.dumps({"skin": "#e8b998", "outfits": {"winter": {"top": "mayor_coat"}}}), encoding="utf-8")
                self.assertIsNone(self.m.first_look(516, {}))
                self.assertEqual(self.m.first_look(BOSS, {"body": "slim"})["outfits"]["winter"]["top"], "mayor_coat")
                self.assertIsNone(self.m.first_look(BOSS, {}), "второй раз не перезаписывает")
            finally:
                M.LOOK_FILE = was

    # ---------------------------------------------------------------- заявки
    def test_reject_refunds(self) -> None:
        self.join(503, "Нина")
        who, eco, plot = self.rich(503, {"plank": 10}), self.sim.economy, self.buy_plot(503)
        money = eco.balance(who)
        self.apply(503, kind="build", buildingId=plot)
        self.assertIn("Не хватает материалов", self.said(503, "toast")[-1]["text"])
        self.assertEqual(eco.balance(who), money)
        self.apply(503, kind="build", buildingId=plot, cash=True)
        a = max(self.m.apps.values(), key=lambda a: a["id"])
        self.assertEqual((a["status"], a["building"], eco.count(who, "plank")), ("pending", plot, 0))
        self.assertEqual(eco.balance(who), money - M.COSTS["build"]["money"] - self.m._price({"plank": 14, "brick": 30, "nails": 20}))
        self.apply(503, kind="build", buildingId=plot, cash=True)
        self.assertIn("уже подана", self.said(503, "toast")[-1]["text"])
        self.cmd(BOSS, cmd="reject", id=a["id"], comment="Не сейчас")
        self.assertEqual((a["status"], eco.balance(who), eco.count(who, "plank")), ("rejected", money, 10))
        self.cmd(BOSS, cmd="reject", id=a["id"])
        self.cmd(BOSS, cmd="approve", id=a["id"])
        self.assertEqual((eco.balance(who), self.m.state_of(plot)), (money, "plot"))
        self.assertEqual(self.said(503, "application")[-1]["comment"], "Не сейчас")
        self.assertEqual(eco.balance("city_permits"), 0)

    def test_apply_rules(self) -> None:
        b = self.join(504, "Олег")
        self.rich(504, {"paint": 9})
        home, plot = self.sim.homes.home_of(504)["building"], self.free_plot()
        other = next(h for h in self.m.buildings if h.startswith("house_") and h != home and self.m.state_of(h) == "built")
        n = len(self.m.apps)
        for d in ({"kind": "demolish", "buildingId": other}, {"kind": "demolish", "buildingId": "pub_hall"}, {"kind": "build", "buildingId": home}, {"kind": "repaint", "buildingId": home},
                  {"kind": "repaint", "buildingId": home, "style": {"wallColor": "red; x"}}, {"kind": "repaint", "buildingId": home, "style": {"evil": "#f7e7bd"}},
                  {"kind": ["build"], "buildingId": plot}, {"kind": "build", "buildingId": {"a": 1}}, {"kind": "build"}, {"kind": "nope", "buildingId": plot}):
            self.apply(504, **d)
        b.x, b.z = b.x + 40, b.z + 40
        self.apply(504, kind="build", buildingId=plot, cash=True)
        self.assertIn("в ратуше", self.said(504, "toast")[-1]["text"])
        self.assertEqual(len(self.m.apps), n)

    def test_plot_ownership(self) -> None:
        self.join(516, "Хозяин")
        self.join(517, "Чужой")
        plot, eco = self.buy_plot(516), self.sim.economy
        self.rich(517)
        n, coins = len(self.m.apps), eco.balance("p:517")
        self.apply(517, kind="build", buildingId=plot, cash=True)
        self.assertEqual(self.said(517, "toast")[-1]["text"], "Это чужой участок")
        self.apply(517, kind="build", buildingId=self.free_plot(), cash=True)
        self.assertEqual(self.said(517, "toast")[-1]["text"], "Сначала купите этот участок")
        self.assertEqual((len(self.m.apps), eco.balance("p:517")), (n, coins))
        self.assertTrue(self.m.apps_msg(516)["lots"][plot]["own"])
        self.assertFalse(self.m.apps_msg(517)["lots"][plot]["own"])
        self.assertTrue(self.said(517, "building_state")[-1]["sold"], "табличка «Участок продан»")
        self.rich(516)
        self.apply(516, kind="build", buildingId=plot, cash=True)
        a = max(self.m.apps.values(), key=lambda a: a["id"])
        self.assertEqual((a["pid"], a["money"]), (516, M.COSTS["build"]["money"] + self.m._price(M.COSTS["build"]["items"])), "только разрешение и материалы")
        self.sim.estate.s.edit("props", plot, owner="p:517")     # участок ушёл к другому, пока заявка ждала
        had = eco.balance("p:516")
        self.cmd(BOSS, cmd="approve", id=a["id"])
        self.assertEqual((a["status"], self.m.state_of(plot), eco.balance("p:516")), ("rejected", "plot", had + a["money"]))
        self.drop_property("p:517")

    def test_cancel(self) -> None:
        self.join(505, "Пётр")
        self.join(506, "Рита")
        who = self.rich(505, {"paint": 4})
        money, home = self.sim.economy.balance(who), self.sim.homes.home_of(505)["building"]
        self.apply(505, kind="repaint", buildingId=home, style={"wallColor": "#9cc8c4"})
        a = max(self.m.apps.values(), key=lambda a: a["id"])
        self.apply(506, kind="cancel", id=a["id"])
        self.assertEqual(a["status"], "pending")
        self.apply(505, kind="cancel", id=a["id"])
        self.assertEqual((a["status"], self.sim.economy.balance(who), self.sim.economy.count(who, "paint")), ("cancelled", money, 4))

    # ---------------------------------------------------------------- стройка
    def test_build_to_housewarming(self) -> None:
        self.join(507, "Соня")
        self.rich(507)
        plot, ph, nav = self.buy_plot(507), self.sim.physics, self.sim.nav
        q = self.m.buildings[plot]
        self.assertTrue(ph.can_stand(q["x"], q["z"], 0.0, 0.3), "на пустом участке можно стоять")
        self.assertFalse([i for i in self.sim.slots.items.values() if i.get("b") == plot], "на пустом участке нет мебели")
        old = self.sim.homes.home_of(507)["building"]
        self.apply(507, kind="build", buildingId=plot, cash=True, style={"wallColor": "#f4c9c0", "roofColor": "#46505c"})
        a = max(self.m.apps.values(), key=lambda a: a["id"])
        self.sim.players[507].x, self.sim.players[507].z = q["x"], q["z"]
        self.cmd(BOSS, cmd="approve", id=a["id"], comment="Стройте")
        self.assertEqual((self.m.state_of(plot), a["status"]), ("construction", "approved"))
        p = self.sim.players[507]
        self.assertFalse(self.m._on_lot(plot, p.x, p.z, M.FENCE), "игрока вывели с площадки")
        self.assertFalse(ph.can_stand(*self.m._world(plot, self.m.bounds(plot)[2] + M.FENCE, 0.0), 0.0, 0.3), "забор твёрдый")
        self.assertEqual(self.finish(plot), ["fence", "foundation", "frame", "walls", "roof"])
        self.assertEqual((self.m.state_of(plot), a["status"]), ("built", "done"))
        self.assertEqual(self.sim.estate.s.get("props", plot)["spent"], a["money"], "вложенное поднимает цену дома")
        self.assertNotIn(plot, ph.absent)
        self.assertNotIn(plot, nav.absent)
        self.assertTrue([i for i in self.sim.slots.items.values() if i.get("b") == plot])
        h = self.sim.homes.home_of(507)
        self.assertEqual((h["building"], h["bed"]), (plot, f"{plot}/bed_main"))
        self.assertNotEqual(old, plot)
        self.assertTrue(self.sim.doors.can_enter("p:507", plot))
        self.assertIn("site:" + plot, ph.absent, "забор убран")
        bed = self.sim.slots.items[f"{plot}/bed_main"]
        self.assertTrue(nav.nearest_free(bed["x"], bed["y"], bed["z"], 2.0), "в доме можно ходить")
        msg = self.m.building_msg(plot)
        self.assertEqual((msg["state"], msg["present"], msg["style"]["wallColor"]), ("built", True, "#f4c9c0"))

    def test_work_and_materials(self) -> None:
        b = self.join(508, "Тимофей")
        who, plot = self.rich(508, {"plank": 20}), self.free_plot()
        self.cmd(BOSS, cmd="build", buildingId=plot)
        w = self.m.states[plot]
        self.m.handle(508, {"type": "apply", "kind": "work", "buildingId": plot})
        self.assertNotIn(508, self.m.work, "издалека не работают")
        b.x, b.z, _ = self.m._spots[plot]
        b.y = 0.0
        self.apply(508, kind="material", buildingId=plot, item="plank", qty=10)
        self.assertEqual(self.sim.economy.count(who, "plank"), 10)
        self.assertAlmostEqual(w["work"], 1.0)
        for bad in (-5, 0, 1.5, True, "3", 10 ** 9):
            self.apply(508, kind="material", buildingId=plot, item="plank", qty=bad)
        self.assertEqual(self.sim.economy.count(who, "plank"), 10)
        money = self.sim.economy.balance(who)
        self.apply(508, kind="work", buildingId=plot)
        self.assertIn(508, self.m.work)
        self.m._work_tick(1.0, 1.0)
        self.assertAlmostEqual(w["work"], 1.0 + M.PLAYER_RATE)
        b.x += 5
        self.m._work_tick(0.0, 1.0)
        self.assertNotIn(508, self.m.work)
        self.assertEqual(self.sim.economy.balance(who), money + round(M.HELP_WAGE * self.sim.vitals.reward_mult("508")), "ставка и надбавка за самочувствие")
        self.finish(plot)

    def test_repaint_keeps_house_alive(self) -> None:
        self.join(509, "Ульяна")
        home = self.sim.homes.home_of(509)["building"]
        self.cmd(BOSS, cmd="repaint", buildingId=home, style={"doorColor": "#41709c"})
        self.assertEqual((self.m.state_of(home), self.m.stage(home)), ("built", "paint"))
        self.assertTrue(self.m.is_present(home))
        self.finish(home)
        self.assertEqual(self.m.styles[home], {"doorColor": "#41709c"})

    # ---------------------------------------------------------------- снос
    def test_demolish_rehouses(self) -> None:
        homes, ph = self.sim.homes, self.sim.physics
        n = next(n for n in self.sim.npcs.values() if n.house.startswith("house_") and not self.m.buildings[n.house].get("playerHome"))
        bid = n.house
        people = [w[2:] for w in homes.residents_of(bid) if w.startswith("n:")]
        self.assertTrue(people)
        guest = self.join(510, "Фёдор")
        bed = next(i for i in self.sim.slots.items.values() if i.get("b") == bid and i["id"].endswith("/bed_main"))
        p = self.sim.nav.nearest_free(bed["x"], bed["y"], bed["z"], 2.0)
        guest.x, guest.y, guest.z = p[:3]
        self.assertEqual(ph.locate(guest.x, guest.y, guest.z)[0], bid)
        self.cmd(BOSS, cmd="demolish", buildingId="pub_hall")
        self.assertEqual(self.m.state_of("pub_hall"), "built")
        self.cmd(BOSS, cmd="demolish", buildingId=bid)
        self.assertEqual(self.m.stage(bid), "evacuate")
        self.assertTrue(self.m.is_present(bid), "пока внутри люди, дом стоит")
        for rid in people:
            self.assertNotEqual(self.sim.npcs[rid].house, bid)
            self.assertTrue(self.sim.usable(self.sim.npcs[rid].house))
        beds = [(x.bed, x.bed_slot) for x in self.sim.npcs.values() if x.id in people]
        self.assertEqual(len(beds), len(set(beds)), "у каждого своя кровать")
        self.m.tick(10.0)
        self.assertTrue(self.m.is_present(bid))
        seen = self.finish(bid)
        self.assertEqual(seen, ["evacuate", "roof", "walls", "frame", "foundation", "clearing"])
        self.assertEqual(self.m.state_of(bid), "plot")
        self.assertTrue(self.said(510, "correct"))
        for w, b in self.m._everybody():
            self.assertNotEqual(ph.locate(b.x, b.y, b.z)[0], bid, w)
            self.assertFalse(b.y < 3 and self.m._on_lot(bid, b.x, b.z, 0.0), w)
        q = self.m.buildings[bid]
        self.assertTrue(ph.can_stand(q["x"], q["z"], 0.0, 0.3))
        self.assertIn(bid, ph.absent)
        self.assertNotIn(bid, homes.player_houses)
        guest.x, guest.z, _ = self.m._spot(bid)                  # applications are taken at the sign of the lot
        guest.y = 0.0
        self.apply(510, kind="build", buildingId=bid, cash=True)
        self.assertEqual(self.said(510, "toast")[-1]["text"], "Сначала купите этот участок")
        self.assertGreaterEqual(self.sim.estate.price(bid), 5000)

    def test_demolish_own_house(self) -> None:
        self.join(511, "Харитон")
        self.rich(511)
        home = self.sim.homes.home_of(511)["building"]
        self.apply(511, kind="demolish", buildingId=home)
        a = max(self.m.apps.values(), key=lambda a: a["id"])
        self.cmd(BOSS, cmd="approve", id=a["id"])
        h = self.sim.homes.home_of(511)
        self.assertNotEqual(h["building"], home)
        self.assertTrue(h["bed"] and h["building"] in self.m.buildings)
        self.assertEqual([w for w in self.sim.homes.residents_of(home)], [])
        self.finish(home)
        self.assertEqual(a["status"], "done")

    # ---------------------------------------------------------------- доска
    def test_board(self) -> None:
        self.join(512, "Цветана")
        self.cmd(BOSS, cmd="announce", title="<script>alert(1)</script>", text="Ёлка\u202e в\x00 18:00\r\n\r\n\r\n\r\n<img src=x onerror=alert(1)>")
        b = self.said(512, "board")[-1]
        self.assertEqual(b["title"], "<script>alert(1)</script>")
        self.assertEqual(b["text"], "Ёлка в 18:00\n\n<img src=x onerror=alert(1)>")
        self.assertTrue(self.said(512, "event"))
        late = next(m for m in self.m.login_messages(777) if m["type"] == "board")
        self.assertTrue(late["unread"])
        self.assertNotIn("unread", next(m for m in self.m.login_messages(777) if m["type"] == "board"))
        self.assertNotIn("unread", next(m for m in self.m.login_messages(512) if m["type"] == "board"), "онлайн уже видел")
        n = self.m.board["id"]
        for t, x in (("a" * 61, "x"), ("t", "x" * 601), ("", "x"), ("t", "  "), (5, "x"), ("t", None), ("t", "\n".join("abcdefghijklmnopq"))):
            self.cmd(BOSS, cmd="announce", title=t, text=x)
        self.assertEqual(self.m.board["id"], n)
        for i in range(25):
            self.cmd(BOSS, cmd="announce", title=f"№{i}", text="т", pin=i % 5 == 0)
        self.assertEqual((len(self.m.history), len(self.m.pinned)), (M.HISTORY, M.PINNED_MAX))
        self.cmd(BOSS, cmd="unannounce")
        self.assertIsNone(self.m.board)
        self.assertEqual(self.m.board_msg()["text"], "")

    # ---------------------------------------------------------------- сохранение
    def test_zz_save_load(self) -> None:
        self.join(513, "Шура")
        self.rich(513)
        plot = self.free_plot()
        self.cmd(BOSS, cmd="build", buildingId=plot)
        self.m._add(plot, 9.0)
        self.cmd(BOSS, cmd="announce", title="Важное", text="Сохранится", pin=True)
        for _ in range(8):
            self.sim.tick(0.1)
        saved = json.loads(json.dumps(self.sim.to_state(), ensure_ascii=False))
        s2 = new_sim(saved)
        m2 = s2.mayor
        self.assertEqual({b: (v["state"], round(v["progress"], 4)) for b, v in m2.states.items()}, {b: (v["state"], round(v["progress"], 4)) for b, v in self.m.states.items()})
        self.assertEqual((m2.board["title"], len(m2.apps), m2.styles, m2.moved, m2.title, m2.styled),
                         ("Важное", len(self.m.apps), self.m.styles, self.m.moved, self.m.title, self.m.styled))
        self.assertEqual({b for b in m2.buildings if not m2.is_present(b)}, {b for b in s2.physics.absent if not b.startswith("site:")})
        self.assertEqual({b for b in m2.buildings if not m2.is_present(b)}, set(s2.nav.absent))
        self.assertEqual({n.id: n.house for n in s2.npcs.values()}, {n.id: n.house for n in self.sim.npcs.values()})
        self.assertEqual(s2.homes.player_houses, self.sim.homes.player_houses)
        for _ in range(20):
            s2.tick(0.1)


if __name__ == "__main__":
    unittest.main(verbosity=1)
