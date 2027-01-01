"""The cost of living: everybody has to earn (CONTRACT §26). Owner: WORK. Numbers: economy.json `living`.

Time here is the player's own time in the town: only hours online count, nobody pays or loses anything while he is away.
 - Every 24 hours a bill: rent of the starter flat, utilities, transport. What cannot be paid becomes a slowly growing debt with a ceiling;
   it is paid back from wages by instalments. The flat is never taken away.
 - Side income (errands, campaign, gifts, prizes, sold finds, fish and crops) without work covers less than half of the ordinary costs: a purse
   that fills slowly with time and, after two weeks without a shift, no more. What does not fit waits for the player and is paid after his next shift. Who has worked lately has no such limit.
 - Work = a finished shift, building work, trade in things he cooked himself, ordering goods for his own business.
 - The canteen: one free meal a day, three at most, more only after work. A colleague's lunch after a shift.
 - Warnings `money for N days` with the nearest jobs.
C->S {type:'living', cmd:'state'|'meal'|'plan'|'pay', share, amount}
S->C {type:'living', what:'state'|'warn', ...} see docs/ECONOMY.md
Emits: money_low(who, days) · free_meal(who)
"""
from __future__ import annotations

import math
from typing import Any, Optional

from .ledger import TABLE, Result, Store, fail, money_text, is_int, is_player, norm, ok, player_body

T = TABLE["living"]
DAY_H = 24.0
WORK_WHY = ("работа на стройке",)                        # paid through `reward`, but it is work
ONCE = ("новогодний подарок",)                           # once a year: outside of every limit
GRANTS = ("приз турнира", "пособия из бюджета")          # paid past `reward`: they use up the purse
NEW = {"h": 0.0, "bill": DAY_H, "debt": 0, "side": float(T["sidePerDay"]), "base": float(T["basicMinutes"]), "held": 0, "work": -99.0, "min": 0.0, "meals": 0, "mealDay": -1, "lunch": -99.0,
       "made": {}, "plan": T["plans"][1], "warn": 99, "told": -99.0}


class Living:
    MSG = "living"

    def __init__(self, eco: Any) -> None:
        self.eco, self.sim, self.bus = eco, eco.sim, eco.bus
        self.s = Store(eco, "living", ("live",))
        eco.on_book.append(self._book)
        self._canteens: Optional[list[dict]] = None
        self._was: dict[str, bool] = {}                     # player -> did he work lately, to renew the lists of rewards

    def row(self, who: Any) -> dict:
        return self.s.get("live", norm(who)) or NEW

    # -- work ------------------------------------------------------------------------------
    def fresh(self, who: Any) -> bool:
        """Has he worked within the last day of his own time?"""
        r = self.row(who)
        return r["h"] - r["work"] < T["workLastsHours"]

    def did_work(self, who: Any, minutes: float) -> None:
        """Runs inside of the operation that pays the work. Small jobs add up."""
        w, r = norm(who), self.row(who)
        total = r["min"] + max(0.0, minutes)
        if total < T["shiftMinutes"]:
            self.s.edit("live", w, **{**r, "min": total})
            return
        self.s.edit("live", w, **{**r, "work": r["h"], "min": 0.0, "meals": 0, "held": 0})
        if r["held"]:
            self.eco.transfer(self.eco._able("treasury", r["held"]), w, r["held"], "отложенные награды")
            self.eco.toast(w, f"Вы поработали, и отложенные награды ваши: +{money_text(r['held'])}", "success")

    def basic(self, who: Any, minutes: float) -> float:
        """Minutes of this shift that belong to the ordinary shift of his day; inside of the operation of the pay."""
        r = self.row(who)
        n = min(minutes, r["base"])
        self.s.edit("live", norm(who), **{**r, "base": r["base"] - n})
        return n

    def made(self, who: Any, item: str, n: int) -> None:
        r = self.row(who)
        self.s.edit("live", norm(who), **{**r, "made": {**r["made"], item: r["made"].get(item, 0) + n}})

    def sold(self, who: Any, item: str, qty: int, coins: int) -> Result:
        """May he sell this now? His own cooking is work, everything else is side income."""
        w, r = norm(who), self.row(who)
        own = min(qty, r["made"].get(item, 0))
        if own:
            left = {**r["made"], item: r["made"][item] - own}
            self.s.edit("live", w, **{**r, "made": {k: v for k, v in left.items() if v > 0}})
            self.did_work(w, coins * own / qty / T["tradeCoinsPerHour"] * 60)
        rest = coins * (qty - own) // qty
        if rest and not self.fresh(w):
            if rest > self.side_left(w):
                return fail(f"Без работы скупка берёт понемногу: сегодня ещё на {money_text(self.side_left(w), 'a')}. После рабочей смены примут всё")
            self._use(w, rest)
        return ok()

    # -- side income -------------------------------------------------------------------------
    def side_left(self, who: Any) -> int:
        return int(self.row(who)["side"])

    def terms(self, who: Any) -> Optional[dict]:
        """How rewards for errands are paid now, for the windows: None = everything at once; otherwise `now` coins are still paid at once today,
        `wait` more are kept until the next shift, and what exceeds both is not paid."""
        w = norm(who)
        if self.fresh(w):
            return None
        return {"now": self.side_left(w), "wait": max(0, int(T["heldMax"] - self.row(w)["held"])), "held": self.row(w)["held"]}

    def _renew(self, w: str) -> None:
        """A shift is over, or a day without work: the windows with rewards change."""
        on = self.fresh(w)
        if self._was.setdefault(w, on) != on:
            self._was[w] = on
            c, q = getattr(self.sim, "campaign", None), getattr(self.sim, "quests", None)
            if c is not None and hasattr(c, "send"):
                c.send(w[2:])
            if q is not None and hasattr(q, "log"):
                self.eco.tell(w, {**q.log(w), "type": "quests"})

    def _use(self, w: str, n: float) -> None:
        r = self.row(w)
        self.s.edit("live", w, **{**r, "side": max(0.0, r["side"] - n)})

    def side(self, who: Any, n: int) -> tuple[int, int]:
        """-> (coins to pay now, coins that wait for the next shift)."""
        w = norm(who)
        if self.fresh(w):
            return n, 0
        pay = min(n, self.side_left(w))
        self._use(w, pay)
        r = self.row(w)
        wait = min(n - pay, T["heldMax"] - r["held"])
        if wait:
            self.s.edit("live", w, held=r["held"] + wait)
        if pay < n:
            self.eco.toast(w, (f"{money_text(wait)} ждут вас: их выдадут после первой рабочей смены" if wait else
                               f"Вас уже ждут {money_text(int(r['held']))}: их выдадут после первой смены"), "info")
        return pay, wait

    def _book(self, a: str, b: str, n: int, why: str) -> None:
        if n > 0 and why in GRANTS and is_player(b) and not self.fresh(b):
            self._use(b, n)

    # -- debt --------------------------------------------------------------------------------
    def skim(self, who: Any, income: int, wage: bool) -> int:
        """The instalment out of an income; inside of its operation."""
        w, r = norm(who), self.row(who)
        if not r["debt"] or income <= 0:
            return 0
        share = r["plan"] if wage or self.fresh(w) else 1.0 if r["debt"] >= T["debtMax"] else T["sideToDebt"]
        n = min(r["debt"], int(math.ceil(income * share)), self.eco.balance(w))
        if n > 0 and self.eco.transfer(w, "treasury", n, "долг городу"):
            self.s.edit("live", w, debt=r["debt"] - n)
            return n
        return 0

    def pay_debt(self, who: Any, amount: Any) -> Result:
        w, r = norm(who), self.row(who)
        if not r["debt"]:
            return fail("Долгов у вас нет")
        if not is_int(amount, 1):
            return fail("Неверная сумма")
        n = min(amount, r["debt"])

        def go() -> Result:
            if not self.eco.transfer(w, "treasury", n, "долг городу"):
                return fail("Не хватает монет")
            left = self.s.edit("live", w, debt=r["debt"] - n)["debt"]
            return ok(text=f"Осталось погасить {money_text(left, 'a')}" if left else "Долг закрыт, спасибо!")
        return self.eco.run(None, "bill", w, go)

    # -- the daily bill ------------------------------------------------------------------------
    def bill_of(self, who: Any) -> dict[str, int]:
        own = any(r.get("lived") for r in self.eco.estate.mine(who))
        return {"rent": 0 if own else T["rent"], "utilities": T["utilities"], "transport": T["transport"]}

    def per_day(self, who: Any) -> int:
        return sum(self.bill_of(who).values()) + T["foodPerDay"]

    def days(self, who: Any) -> float:
        return self.eco.balance(who) / self.per_day(who)

    def charge(self, who: Any, n: int) -> int:
        """A hospital bill he cannot pay becomes debt to the city; call it inside of the operation of the bill.
        -> coins really added: never above `debtMax`, nothing in the first days of a player."""
        w = norm(who)
        r = self.row(w)
        add = 0 if r["h"] < DAY_H * T["hospitalFreeDays"] else max(0, min(int(n), T["debtMax"] - r["debt"]))
        if add:
            self.s.edit("live", w, **{**r, "debt": r["debt"] + add})
        return add

    def _bill(self, w: str) -> None:
        r, bill = self.row(w), sum(self.bill_of(w).values())
        pay = min(bill, max(0, self.eco.balance(w) - T["keepForFood"]))
        debt = min(T["debtMax"], r["debt"] + math.ceil((bill - pay) * T["debtShare"])) if bill > pay else r["debt"]

        def go() -> Result:
            self.eco.transfer(w, "treasury", pay, "квартира и проезд")
            self.s.edit("live", w, **{**r, "bill": r["bill"] + DAY_H, "debt": max(debt, r["debt"])})
            return ok()
        if self.eco.run(f"live:{w}:{r['bill']:.0f}", "bill", w, go) and bill > pay:
            self.eco.toast(w, f"На счёт за квартиру не хватило {money_text(bill - pay, 'g')}. Половину город простил, остальное можно вернуть частями с зарплаты. Квартира остаётся за вами", "info")
        elif self.row(w)["bill"] <= self.row(w)["h"]:     # the operation was already done before a crash
            self.s.edit("live", w, bill=self.row(w)["h"] + DAY_H)

    def tick(self, dh: float) -> None:
        if dh <= 0:
            return
        from .economy import online
        live = self.s.t["live"]
        for w in online(self.sim):
            r = live.get(w) or {**NEW, "made": {}}
            # saved with the world: a lost half minute of time is no loss
            idle = (r["h"] - max(0.0, r["work"])) / DAY_H          # the longer without work, the less errands and finds bring
            live[w] = {**r, "h": r["h"] + dh, "side": min(float(T["sidePerDay"]), r["side"] + T["sidePerDay"] * max(0.0, 1 - idle / T["sideFadeDays"]) * dh / DAY_H),
                       "base": min(float(T["basicMinutes"]), r["base"] + T["basicMinutes"] * dh / DAY_H)}
            if live[w]["h"] >= live[w]["bill"]:
                self._bill(w)
            self._warn(w)
            self._renew(w)

    # -- warnings --------------------------------------------------------------------------------
    def _warn(self, w: str) -> None:
        r, d = self.row(w), self.days(w)
        level = next((n for n in sorted(T["warnDays"]) if d <= n), 99)
        if level == 99:
            if r["warn"] != 99 and d > max(T["warnDays"]) + 0.5:
                self.s.t["live"][w] = {**r, "warn": 99}
            return
        if level >= r["warn"] and not (level == min(T["warnDays"]) and r["h"] - r["told"] >= T["repeatHours"]):
            return
        self.s.t["live"][w] = {**r, "warn": min(level, r["warn"]), "told": r["h"]}
        done = self.eco.worked_today.get(w, 0) >= TABLE["wages"]["maxGameMinutesPerDay"]
        jobs = [] if done else self.eco.work.offers(w, 3)
        left = "Денег почти не осталось" if d < 0.5 else "Денег осталось на день" if d <= 1.5 else f"Денег осталось дня на {round(d)}"
        near = f". Рядом нужна помощь: {jobs[0]['title'].lower()}, {jobs[0]['placeName']}" if jobs else ". Сегодня вы отработали полный день, новая смена завтра" if done else ""
        text = left + near + (". Возьмут сразу, даже если вы устали и голодны" if jobs and jobs[0]["easy"] else "")
        self.eco.toast(w, text, "warn")
        self.eco.tell(w, {"type": "living", "what": "warn", "days": round(d, 1), "text": text, "jobs": jobs})
        self.bus.emit("money_low", who=w, days=round(d, 1))

    # -- meals ------------------------------------------------------------------------------------
    def _places(self) -> list[dict]:
        """All canteens: those of the table and, in the big city, as many existing cafes, inns, schools and shops as it takes
        for every house to have one within `canteenReach` metres. Found once; the same choice after every start."""
        if self._canteens is None:
            L = (getattr(self.sim, "world", None) or {}).get("buildings", ())
            out = [{"id": q["id"], "name": q.get("name") or q["id"], **self.eco.entrance(q["id"]), "r": max(q.get("w", 8), q.get("d", 8)) / 2 + 5, "cx": q["x"], "cz": q["z"]} for q in L if q["id"] in T["canteens"]]
            self._canteens = out + (self._spread(L, out) if (getattr(self.sim, "world", None) or {}).get("relief") else [])
        return self._canteens

    def _spread(self, L: Any, have: list[dict]) -> list[dict]:
        kinds, reach, pool = T["canteenKinds"], T["canteenReach"], []
        for q in L:
            if q["id"].startswith("pub_") and q.get("kind") in kinds and q["id"] not in T["canteens"]:
                pool.append((kinds.index(q["kind"]), {"id": q["id"], "name": q.get("name") or q["id"], **self.eco.entrance(q["id"]), "r": max(q.get("w", 8), q.get("d", 8)) / 2 + 5, "cx": q["x"], "cz": q["z"]}))
            for p in q.get("premises", ()):
                if p["use"] in kinds:
                    at = self.eco.entrance(q["id"], f"door_shop~{p['id'].rpartition('/')[2]}")
                    pool.append((kinds.index(p["use"]), {"id": p["id"], "name": f"{p['name']}, {q.get('address', '')}".rstrip(", "), **at, "r": 8.0, "cx": at["x"], "cz": at["z"]}))
        pool = [(k, c) for k, c in pool if c["x"] is not None]
        near = lambda c, h: math.hypot(c["x"] - h[0], c["z"] - h[1]) <= reach
        todo = [h for h in ((q["x"], q["z"]) for q in L) if not any(near(c, h) for c in have)]
        cover = [(k, c, {i for i, h in enumerate(todo) if near(c, h)}) for k, c in pool]
        left, out = set(range(len(todo))), []
        while left:
            k, c, got = max(cover, key=lambda t: (len(t[2] & left) * (1 - 0.05 * t[0]), t[1]["id"]), default=(0, None, set()))
            if not got & left:                                     # the last houses at the edge: the nearest place there is
                break
            out.append(c)
            left -= got
        for i in sorted(left):
            c = min((c for _, c in pool), key=lambda c: math.hypot(c["x"] - todo[i][0], c["z"] - todo[i][1]), default=None)
            if c is not None and c not in out:
                out.append(c)
        return out

    def _near(self, w: str) -> bool:
        b = player_body(self.sim, w)
        return b is not None and any(math.hypot(b.x - q["cx"], b.z - q["cz"]) <= q["r"] for q in self._places())

    def canteens(self, w: str, n: int = 3) -> list[dict]:
        """Where the free meal is, the nearest first."""
        b = player_body(self.sim, w)
        out = [{"id": q["id"], "name": q["name"], "x": q["x"], "z": q["z"], "dist": round(math.hypot(b.x - q["cx"], b.z - q["cz"])) if b is not None else None} for q in self._places()]
        return sorted(out, key=lambda q: q["dist"] or 0)[:n]

    def meal(self, who: Any) -> Result:
        w, r = norm(who), self.row(who)
        v = getattr(self.sim, "vitals", None)
        day = int(float(self.sim.clock.abs_hours) // 24)
        if v is None or not self._near(w):
            at = self.canteens(w, 1)
            return fail(f"Бесплатно кормят в столовой. Ближайшая: {at[0]['name']}, {at[0]['dist']} м" if at and at[0]["dist"] is not None else "Столовой поблизости нет")
        if r["mealDay"] == day:
            return fail("Сегодня вы уже обедали, приходите завтра")
        if r["meals"] >= T["freeMeals"]:
            return fail("Три обеда подряд мы вас угостили. Выйдите на любую смену, и столовая снова будет рада вам")
        if v.ensure(w[2:])["dead"] or v.ensure(w[2:])["hunger"] > 80:
            return fail("Вы пока не голодны. Приходите, когда сытость станет меньше 80")
        self.s.edit("live", w, **{**r, "meals": r["meals"] + 1, "mealDay": day})
        v.apply(w[2:], T["mealGives"])
        self.bus.emit("free_meal", who=w)
        n = T["freeMeals"] - r["meals"] - 1
        return ok(text="Горячая каша и чай. На здоровье!" + (f" Можно прийти ещё {n} раз" + ("а" if n == 2 else "") if n else " Дальше накормят после рабочей смены"))

    def lunch(self, who: Any) -> bool:
        """The lunch of the staff after a paid shift, once a day."""
        w, r = norm(who), self.row(who)
        v = getattr(self.sim, "vitals", None)
        if r["h"] - r["lunch"] < 20:
            return False
        self.s.edit("live", w, **{**r, "lunch": r["h"]})
        if v is not None:
            v.apply(w[2:], T["lunchGives"])
        return True

    # -- messages ------------------------------------------------------------------------------------
    def state(self, who: Any) -> dict:
        w, r = norm(who), self.row(who)
        return {"type": "living", "what": "state", "days": round(self.days(w), 1), "perDay": self.per_day(w), "food": T["foodPerDay"], "bill": self.bill_of(w),
                "billIn": round(max(0.0, r["bill"] - r["h"]), 1), "debt": r["debt"], "debtMax": T["debtMax"], "plan": r["plan"], "plans": T["plans"], "held": r["held"],
                "worked": self.fresh(w), "side": {"left": self.side_left(w), "max": T["sidePerDay"]},
                "meals": {"left": T["freeMeals"] - r["meals"], "today": r["mealDay"] == int(float(self.sim.clock.abs_hours) // 24), "places": self.canteens(w), "near": self._near(w)}, "jobs": self.eco.work.offers(w, 5)}

    def handle(self, pid: Any, d: dict) -> None:
        cmd: Optional[Any] = d.get("cmd")
        r: Result = ok()
        if cmd == "meal":
            r = self.meal(pid)
        elif cmd == "pay":
            r = self.pay_debt(pid, d.get("amount"))
        elif cmd == "plan":
            p = d.get("share")
            if isinstance(p, bool) or not isinstance(p, (int, float)) or p not in T["plans"]:
                r = fail("Такого плана нет")
            else:
                self.s.edit("live", norm(pid), **{**self.row(pid), "plan": p})
                r = ok(text=f"С каждой зарплаты на долг пойдёт {p * 100:.0f} %")
        elif cmd != "state":
            r = fail("Неизвестная команда")
        if cmd != "state":
            self.eco.toast(pid, r.get("text") or r.get("error") or "Готово", "good" if r else "warn")
        self.eco.tell(pid, self.state(pid))
