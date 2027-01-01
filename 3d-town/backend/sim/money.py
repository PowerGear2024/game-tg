"""The player's money page: what came, what went and why, over the last 7 days. Only looks at the ledger, moves nothing. Owner: ECON.

C->S {type:'money', cmd:'mine'}
S->C {type:'money_page', today:{in,out,tax}, week:{in,out,tax}, in:[{why,n}], out:[{why,n}], last:[{t,n,why}], gift:{free,left,why?}}
`in`/`out` by reason are for the week; `last`: 30 newest, n signed; days change at 00:00 UTC, as all daily limits. The own chest and deposits are
the player's own coins: they are in `last`, not in the sums. `tax`: income, property and deal tax plus the sales tax inside of his purchases.
"""
from __future__ import annotations

from typing import Any

from .ledger import DAY, TABLE, is_player, norm

DAYS, LAST, SAVED = 7, 30, 10                                         # after a restart the page starts with the 10 newest movements
TAX = ("подоходный налог", "налог с продаж", "налог на имущество", "налог на сделки")
OWN = ("chest:", "bank:")
BACK = {"возврат по заявке": "резерв по заявке"}                        # a refund is no income: it takes the expense back
IN = {"выручка работников города": "Работники города", "зарплата продавца": "Работники в делах игроков", "отложенные награды": "Отложенные награды", "смена игрока": "Зарплата за смену", "зарплата городских служб": "Зарплата за смену", "зарплата в деле игрока": "Зарплата за смену", "скупка": "Продажа вещей",
      "подарок игроку": "Подарок от игрока", "домашний сундук": "Из сундука", "выкуп жилья городом": "Продажа жилья", "выкуп помещения городом": "Продажа помещения",
      "комиссионный магазин": "Продажа мебели", "пособия из бюджета": "Пособие", "заказ с доставкой": "Оплата доставки", "закупка товара": "Продажа вещей"}
OUT = {"квартира и проезд": "Квартира, вода, свет, проезд", "долг городу": "Долг городу", "долг за квартиру": "Долг городу", "покупка": "Покупки в магазинах", "покупка в деле игрока": "Покупки в магазинах", "резерв по заявке": "Покупки по заявкам", "дом, мода и отдых": "Дом, мода и отдых",
       "доход городских мастерских": "Дом, мода и отдых", "подарок игроку": "Подарок игроку", "домашний сундук": "В сундук", "городские проекты": "Помощь городским проектам"}


def text(why: str, n: int) -> str:
    t = (IN if n > 0 else OUT).get(why) or why or ("Поступление" if n > 0 else "Расход")
    return t[:1].upper() + t[1:]


class Money:
    MSG = "money"

    def __init__(self, eco: Any) -> None:
        self.eco = eco
        self.p: dict[str, dict] = {}                                    # player -> {days: {day: {reason: signed n}}, tax: {day: n}, last: [[t, n, reason]]}
        eco.on_book.append(self._book)

    # -- notes -----------------------------------------------------------------------
    def _book(self, a: str, b: str, n: int, why: str) -> None:
        if n <= 0:                                                      # a taken back operation never reached `after`
            return
        for w, other, k in ((a, b, -n), (b, a, n)):
            if is_player(w):
                self._after(lambda w=w, k=k, own=other in [o + w for o in OWN]: self._note(w, k, why, own))
        if is_player(a) and b == "treasury" and why in TAX:
            self.tax(a, n)

    def _after(self, fn: Any) -> None:
        if self.eco.batch is None:
            fn()
        else:
            self.eco.batch.after.append(fn)

    def _row(self, w: str) -> tuple[dict, str]:
        r, d = self.p.setdefault(w, {"days": {}, "tax": {}, "last": []}), int(self.eco.now() // DAY)
        for t in (r["days"], r["tax"]):
            for old in [x for x in t if int(x) <= d - DAYS]:
                del t[old]
        return r, str(d)

    def _note(self, w: str, n: int, why: str, own: bool) -> None:
        r, d = self._row(w)
        r["last"].append([round(self.eco.now()), n, why])
        del r["last"][:-LAST]
        if not own:
            day = r["days"].setdefault(d, {})
            key = BACK.get(why) if n > 0 else None
            key = "-" + (key or why) if key or n < 0 else "+" + why
            day[key] = day.get(key, 0) + n

    def tax(self, who: Any, n: float) -> None:
        """A tax that another account hands over for the player: the shop, the reserve."""
        w, n = norm(who), int(round(n))
        if is_player(w) and n > 0:
            def go() -> None:
                r, d = self._row(w)
                r["tax"][d] = r["tax"].get(d, 0) + n
            self._after(go)

    # -- the page ----------------------------------------------------------------------
    def page(self, who: Any) -> dict:
        w = norm(who)
        r, d = self._row(w)

        def split(days: list[dict]) -> tuple[dict, dict]:
            net: dict[str, int] = {}
            for x in days:
                for k, n in x.items():
                    net[k] = net.get(k, 0) + n
            got, gone = {}, {}
            for k, n in net.items():
                if n:
                    box, t = (got if n > 0 else gone), text("возврат по заявке" if k[0] == "-" and n > 0 else k[1:], n)
                    box[t] = box.get(t, 0) + abs(n)
            return got, gone

        def rows(x: dict) -> list[dict]:
            return [{"why": k, "n": n} for k, n in sorted(x.items(), key=lambda i: -i[1])]
        (ti, to), (wi, wo) = split([r["days"].get(d, {})]), split(list(r["days"].values()))
        may = self.eco.may_send(w)
        left = max(0, TABLE["social"]["transferPerDay"] - self.eco._today(w).get("sent", 0))
        gift = {"free": self.eco.free(w), "left": left} if may else {"free": 0, "left": 0, "why": may["error"]}
        return {"type": "money_page", "today": {"in": sum(ti.values()), "out": sum(to.values()), "tax": r["tax"].get(d, 0)},
                "week": {"in": sum(wi.values()), "out": sum(wo.values()), "tax": sum(r["tax"].values())}, "in": rows(wi), "out": rows(wo),
                "last": [{"t": t, "n": n, "why": text(y, n)} for t, n, y in reversed(r["last"])], "gift": gift}

    def handle(self, pid: Any, d: dict) -> None:
        self.eco.tell(pid, self.page(pid))

    def tick(self, dh: float) -> None:
        return

    # -- saved with the world, reasons as numbers: half the size ---------------------------
    def to_state(self) -> dict:
        names: dict[str, int] = {}
        code = lambda s: names.setdefault(s, len(names))
        since = self.eco.now() - DAYS * DAY
        out = {w: [{d: [[code(k), n] for k, n in x.items()] for d, x in r["days"].items()}, r["tax"], [[t, n, code(y)] for t, n, y in r["last"][-SAVED:]]]
               for w, r in self.p.items() if r["last"] and r["last"][-1][0] > since}
        return {"why": list(names), "p": out}

    def load_state(self, st: Any) -> None:
        if isinstance(st, dict):
            y = st.get("why", [])
            self.p = {w: {"days": {d: {y[k]: n for k, n in x} for d, x in days.items()}, "tax": dict(tax), "last": [[t, n, y[k]] for t, n, k in last]}
                      for w, (days, tax, last) in st.get("p", {}).items()}
