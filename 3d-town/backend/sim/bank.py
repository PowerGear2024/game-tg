"""Term deposits. The interest is paid by the city budget and set aside on the day of opening: no coin is made for it. Owner: ECON.

C->S {type:'bank', cmd:'state'|'open'|'close', term?, amount?, id?, op?}   S->C {type:'bank', terms, mine, free}
Accounts: 'bank:<who>' the coins of the owner, 'bank' the interest set aside by the budget.
"""
from __future__ import annotations

from typing import Any, Optional

from .ledger import DAY, TABLE, Result, Store, fail, is_int, money_text, norm, ok

T = TABLE["bank"]


class Bank:
    MSG = "bank"

    def __init__(self, eco: Any) -> None:
        self.eco = eco
        self.s = Store(eco, "bank", ("deposits", "day"))

    def of(self, who: Any) -> list[dict]:
        w = norm(who)
        return [r for r in self.s.rows("deposits") if r["who"] == w]

    def fund(self) -> int:
        """Interest the budget can still promise today."""
        d, row = int(self.eco.now() // DAY), self.s.get("day", "now") or {}
        spare = max(0, self.eco.balance("treasury") - TABLE["budget"]["reserve"])
        used = row.get("used", 0) if row.get("d") == d else 0
        return max(0, int((spare + used) * T["budgetSharePerDay"]) - used)

    def open(self, who: Any, term: Any, amount: Any, op: Optional[str] = None) -> Result:
        w = norm(who)
        t = T["terms"].get(term) if isinstance(term, str) else None
        if t is None or not is_int(amount, T["min"], T["maxPerDeposit"]):
            return fail(f"Вклад: от {T['min']} до {money_text(T['maxPerDeposit'], 'g')}")
        if len(self.of(w)) >= T["maxDeposits"]:
            return fail(f"Можно держать не больше {T['maxDeposits']} вкладов")

        def go() -> Result:
            gain, now = int(amount * t["rate"]), self.eco.now()
            if self.eco.free(w) < amount:
                return fail("На вклад принимают только заработанные монеты")
            if gain > self.fund():
                return fail("Сегодня банк больше не открывает вклады: в городском бюджете мало денег на проценты")
            if not self.eco.transfer(w, f"bank:{w}", amount, "вклад в банк") or not self.eco.transfer("treasury", "bank", gain, "проценты по вкладам"):
                return fail("Не хватает монет")
            row, d = self.s.get("day", "now") or {}, int(now // DAY)
            self.s.put("day", "now", {"d": d, "used": (row.get("used", 0) if row.get("d") == d else 0) + gain})
            n = int((self.s.get("day", "id") or {"n": 0})["n"]) + 1
            self.s.put("day", "id", {"n": n})
            self.s.put("deposits", n, {"id": n, "who": w, "term": term, "amount": amount, "gain": gain, "t": round(now), "until": round(now + t["days"] * DAY)})
            return ok(id=n, gain=gain, text=f"Вклад открыт. Через {t['days']} дней вернётся {money_text(amount + gain)}")
        return self.eco.run(op, "bank", w, go)

    def close(self, who: Any, n: Any) -> Result:
        """At any time: before the term the owner gets his coins back without interest."""
        r, w = self.s.get("deposits", n), norm(who)
        if not r or r["who"] != w:
            return fail("Такого вклада нет")

        def go() -> Result:
            ripe = self.eco.now() >= r["until"]
            self.eco.transfer(f"bank:{w}", w, r["amount"], "вклад возвращён")
            self.eco.transfer("bank", w if ripe else "treasury", r["gain"], "проценты по вкладам")
            self.s.drop("deposits", n)
            return ok(amount=r["amount"], gain=r["gain"] if ripe else 0, text=f"Вклад закрыт: {money_text(r['amount'] + (r['gain'] if ripe else 0))}")
        return self.eco.run(f"bank_close:{n}", "bank", w, go)

    def tick(self, dh: float) -> None:
        return

    def handle(self, pid: Any, d: dict) -> None:
        cmd, raw, r = d.get("cmd"), d.get("op"), None
        if cmd == "open":
            r = self.open(pid, d.get("term"), d.get("amount"), f"bank:{norm(pid)}:{raw[:40]}" if isinstance(raw, str) and raw else None)
        elif cmd == "close":
            r = self.close(pid, d.get("id")) if is_int(d.get("id"), 1) else fail("Такого вклада нет")
        if r is not None and not r.get("dup"):
            self.eco.toast(pid, r.get("text") or r.get("error") or "Готово", "good" if r else "warn")
        self.eco.tell(pid, {"type": "bank", "terms": [{"id": k, **v} for k, v in T["terms"].items()], "mine": self.of(pid), "limits": {k: T[k] for k in ("min", "maxPerDeposit", "maxDeposits")}})
