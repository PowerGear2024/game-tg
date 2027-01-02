"""Кабинет губернатора в ратуше: капитал и ежедневный приём. Owner: MAYOR.

Дела берутся из настоящей жизни города: аварии и поломки (events.py), жители без денег, праздники. Решение сразу действует: казна платит, бригада чинит,
деньги приходят жителю, на площади начинается концерт. За каждое решение губернатору платят из казны. Решать можно только в ратуше.
S->C  mayor {..., office: {cases: [{id, title, text, yes, no, cost}], done, max, pay, here}, open?: "office"}      C->S  mayor {cmd: "case", id, yes}
Деньги и отметка о решении меняются одной операцией, поэтому дважды за одно дело не заплатят."""
from __future__ import annotations

from typing import Any, Optional

from .economy import RESIDENTS
from .events import FIX_COST
from .ledger import Result, Store, fail, money_text, norm, ok

CAPITAL = 50000                    # once, to the account of the governor
PAY, PER_DAY = 150, 6              # coins for a decision / paid decisions in a day of the town
HELP, POOR = 60, 150               # help for a resident / who is short of money
FEASTS = (("concert", "Концерт на площади", "Музыканты просят разрешения выступить на площади.", 80),
          ("market_day", "Ярмарка", "Торговцы хотят открыть ярмарку. Нужны прилавки за счёт города.", 100),
          ("fishing_contest", "Турнир рыбаков", "Рыбаки просят провести турнир. Город платит за судью.", 50))


class Office:
    def __init__(self, sim: Any) -> None:
        self.sim, self.eco = sim, sim.economy
        self.s = Store(self.eco, "office", ("set", "cases"))
        self._t = 0.0

    # -- the day
    def governor(self) -> Optional[str]:
        return self.eco.work.governor()

    def _today(self) -> dict:
        return self.s.get("set", "day") or {"day": -1, "done": 0, "seen": [], "n": 0}

    def tick(self, dt: float) -> None:
        self._t += dt
        if self._t < 4.0:
            return
        self._t = 0.0
        w = self.governor()
        if w is None:
            return
        self._capital(w)
        if self._new_cases():
            self.sim.mayor._to_mayor()

    def _capital(self, w: str) -> None:
        if self.s.get("set", "capital"):
            return

        def go() -> Result:
            self.s.put("set", "capital", {"who": w, "n": CAPITAL})
            return ok() if self.eco.transfer("world", w, CAPITAL, "капитал губернатора") else fail("")
        if self.eco.run("gov-capital", "service", w, go):
            self.eco.toast(w, f"Вам перечислен капитал губернатора: {money_text(CAPITAL)}", "success")

    def _new_cases(self) -> bool:
        day, d = int(self.sim.clock.day), self._today()
        rng, new = self.eco.rng, False
        if d["day"] != day:
            for c in self.s.rows("cases"):
                self.s.drop("cases", c["id"])
            d = {"day": day, "done": 0, "seen": [], "n": d["n"]}
            poor = [i for i in RESIDENTS if self.eco.balance(i) < POOR]
            if poor:
                i = rng.choice(poor)
                self._add(d, f"help:{i}", "help", f"{RESIDENTS[i][0]} просит о помощи", f"Осталось {money_text(self.eco.balance(i))}. Просит {HELP} из казны.", "Помочь", HELP, i)
            k, t, text, cost = rng.choice(FEASTS)
            self._add(d, f"feast:{k}", "feast", t, text, "Разрешить", cost, k)
            new = True
        ev = self.sim.events
        for b in list(ev.broken.values()):
            if d["n"] - d["done"] > 40 or len(self.s.rows("cases")) >= 5 or len(d["seen"]) >= PER_DAY + 2:
                break
            if f"fix:{b['id']}" in d["seen"] or ev._quested(b["id"]):
                continue
            where = ev.places.bname(b["house"]) if b.get("house") else "улица"
            self._add(d, f"fix:{b['id']}", "fix", b["label"], f"Где: {where}. Бригада починит за счёт города.", "Починить", FIX_COST[b["kind"]], b["id"])
            new = True
        for c in self.s.rows("cases"):                     # somebody has already repaired it
            if c["kind"] == "fix" and c["arg"] not in ev.broken:
                self.s.drop("cases", c["id"])
                new = True
        if new:
            self.s.put("set", "day", d)
        return new

    def _add(self, d: dict, key: str, kind: str, title: str, text: str, yes: str, cost: int, arg: str) -> None:
        d["n"] += 1
        d["seen"].append(key)
        self.s.put("cases", d["n"], {"id": d["n"], "kind": kind, "title": title, "text": text, "yes": yes, "cost": cost, "arg": arg})

    # -- the governor
    def here(self, pid: Any) -> bool:
        b = self.sim.mayor._body(pid)
        return b is not None and self.sim.physics.locate(b.x, b.y, b.z)[0] == "pub_hall"

    def view(self, pid: Any) -> dict:
        return {"cases": [{"id": c["id"], "title": c["title"], "text": c["text"], "yes": c["yes"], "no": "Отказать", "cost": c["cost"]} for c in self.s.rows("cases")],
                "done": self._today()["done"], "max": PER_DAY, "pay": PAY, "here": self.here(pid)}

    def decide(self, pid: Any, d: dict) -> str:
        """Empty = done, otherwise why not. The caller has checked that it is the governor."""
        i = d.get("id")
        c = self.s.get("cases", i) if isinstance(i, int) and not isinstance(i, bool) else None
        if c is None:
            return "Это дело уже решено"
        if not self.here(pid):
            return "Дела решают в ратуше, за столом в вашем кабинете"
        w, yes, ev = norm(pid), d.get("yes") is True, self.sim.events
        if yes and c["kind"] == "fix" and c["arg"] not in ev.broken:
            self.s.drop("cases", i)
            return "Это уже починили"
        if yes and c["kind"] == "feast" and ev.start(c["arg"]) is None:
            self.s.drop("cases", i)
            return "Сегодня не получится: место занято или погода не та"
        day = self._today()
        pay = PAY if day["done"] < PER_DAY else 0

        def go() -> Result:
            if yes and not self.eco.transfer("treasury", c["arg"] if c["kind"] == "help" else "pub_shop" if c["kind"] == "fix" else "world", c["cost"], f"решение губернатора: {c['title']}"):
                return fail("В казне не хватает денег")
            if pay and not self.eco.transfer(self.eco._able("treasury", pay), w, pay, "оклад губернатора"):
                return fail("В казне не хватает денег")
            self.s.drop("cases", i)
            self.s.put("set", "day", {**day, "done": day["done"] + 1})
            return ok()
        r = self.eco.run(f"gov-case:{i}", "service", w, go)
        if not r:
            return r.get("error") or "Не получилось, попробуйте ещё раз"
        if yes and c["kind"] == "fix":
            ev.repair(c["arg"])
        self.sim.mayor._audit(pid, "case", f"{c['title']}: {'да' if yes else 'отказ'}")
        self.eco.toast(pid, (f"Решено: {c['title']}. " if yes else "Отказано. ") + (f"Оклад {money_text(pay)}" if pay else "На сегодня оклад выплачен полностью"), "success")
        return ""
