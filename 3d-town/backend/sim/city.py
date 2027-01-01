"""City hall: taxes, the public budget, the governor's confirmation of purchases, deputies (CONTRACT §21). Owner: ECON.

Created by Economy as economy.city (= sim.city). The governor is known only by `sim.mayor.is_mayor(pid)` (verified on the server).
Coins of a waiting purchase lie on the account 'reserve'; an answer gives them to the seller or back to the buyer, always in full.

C->S  {type:'city', cmd:...}
  everyone   report · my (own applications) · cancel {id}
  approver   apps · approve {id,comment?} · reject {id,comment?} · bulk {ids:[..], ok:bool, comment?}
  governor   tax {tax,rate} · threshold {value} · timeout {hours?,action:'refund'|'approve'} · auto {kind,max} · district {id,factor}
             wages {factor} · services {funding} · grant {to,amount,reason} · deputy {who,rights:[..]} · undeputy {who} · log
S->C  {type:'city', report:{...}} · {type:'city_apps', apps:[..], rights:[..]} · {type:'city_my', apps:[..]} · {type:'city_log', log:[..]}
Emits: application_new(id, kind, amount) · application_done(id, status, who) · tax_changed(tax, rate, day)
Hook: city.notify = fn(text) — the server sends it to the governor as a Telegram message.
"""
from __future__ import annotations

from collections import deque
from typing import Any, Callable, Optional

from .ledger import TABLE, Result, Store, fail, is_int, is_player, money_text, norm, ok

TAXES = TABLE["taxes"]
AP = TABLE["approval"]
TAX_NAMES = {"income": "Подоходный налог", "sales": "Налог с продаж", "property": "Налог на имущество", "business": "Налог на прибыль",
             "deals": "Налог на сделки с жильём"}
KINDS = ("shop", "goods", "property", "business")
RIGHTS = KINDS + ("appeals",)
HOUR = 3600.0
KEEP_DONE = 400


def text_of(v: Any, limit: int = 200) -> str:
    """Plain text of a person: no control characters, one line."""
    return "".join(c for c in str(v or "")[:limit * 2] if c.isprintable()).strip()[:limit] if isinstance(v, str) else ""


class City:
    MSG = "city"

    def __init__(self, eco: Any) -> None:
        self.eco, self.sim, self.bus = eco, eco.sim, eco.bus
        self.s = Store(eco, "city", ("tax", "next", "set", "apps", "deputies", "district", "auto"))
        for k, v in TAXES.items():
            self.s.t["tax"][k] = v["default"]
        self.s.t["set"].update(threshold=AP["threshold"], timeout=AP["timeoutHours"], onTimeout=AP["onTimeout"], wages=1.0, funding=1.0, nextId=1)
        self.days: deque = deque(maxlen=60)              # closed game days: {day, in:{why:n}, out:{why:n}, balance}
        self.today: dict[str, dict[str, int]] = {"in": {}, "out": {}}
        self.audit_log: deque = deque(maxlen=500)
        self.granted: list = [0, 0]                      # [real day, coins given from the budget]
        self.notify: Optional[Callable[[str], Any]] = None
        self.sellers: dict[str, tuple[Callable[[dict], Result], Callable[[dict], None]]] = {"shop": (self._sell_shop, self._drop_shop)}
        self._t = 0.0
        eco.on_book.append(self._book)

    # -- numbers for the others -------------------------------------------------
    def rate(self, tax: str) -> float:
        return float(self.s.get("tax", tax, TAXES[tax]["default"]))

    @property
    def wage_factor(self) -> float:
        return float(self.s.get("set", "wages", 1.0))

    @property
    def funding(self) -> float:
        return float(self.s.get("set", "funding", 1.0))

    def region_share(self) -> float:
        """The region pays a part of the city wages only while the budget is short: the full part at the reserve, nothing at a comfortable balance.
        It does not pay for tax cuts: below the usual rates its part shrinks, and the town feels it in the services."""
        B = TABLE["budget"]
        lo, hi = B["reserve"], B["comfort"] + B["comfortPerPlayer"] * len(self.s.ledger.priv.t["start"])
        t = (self.eco.balance("treasury") - lo) / (hi - lo)
        effort = sum(min(1.0, self.rate(k) / TAXES[k]["default"]) for k in ("income", "sales")) / 2
        return TABLE["wages"]["cityRegionShareMax"] * max(0.0, min(1.0, 1 - t)) * max(B["regionEffortFloor"], effort)

    def burden(self) -> float:
        """How much heavier than usual the taxes are, 0 at the default rates; about +0.8 at the top."""
        return sum(self.rate(k) - TAXES[k]["default"] for k in ("income", "sales")) + (self.rate("property") - TAXES["property"]["default"]) * 5

    def demand(self) -> float:
        """Purchases of residents: people with less left buy less."""
        return max(0.35, min(1.15, 1 - 1.2 * self.burden()))

    def mood(self) -> float:
        """Points a day for the residents' mood, for SIM: +4 .. -12."""
        return round(max(-12.0, min(4.0, -20 * self.burden())), 1)

    def district_factor(self, district: str) -> float:
        return float(self.s.get("district", district, TABLE["property"]["governorDistrictFactor"]["default"]))

    # -- rights --------------------------------------------------------------------
    def is_governor(self, who: Any) -> bool:
        m = getattr(self.sim, "mayor", None)
        w = norm(who)
        return bool(m is not None and is_player(w) and w[2:].isdigit() and m.is_mayor(int(w[2:])))

    def rights(self, who: Any) -> list[str]:
        if self.is_governor(who):
            return list(RIGHTS)
        d = self.s.get("deputies", norm(who))
        return list(d["rights"]) if d else []

    def _log(self, who: Any, cmd: str, text: str) -> None:
        self.audit_log.append({"t": round(self.eco.now()), "who": norm(who), "cmd": cmd, "text": text})

    # -- budget ----------------------------------------------------------------------
    def _book(self, a: str, b: str, n: int, why: str) -> None:
        if b == "treasury":
            self.today["in"][why] = self.today["in"].get(why, 0) + n
        elif a == "treasury":
            self.today["out"][why] = self.today["out"].get(why, 0) + n

    def night(self, day: int) -> None:
        """End of a game day: the books are closed, announced taxes come into force."""
        self.days.append({"day": day, **self.today, "balance": self.eco.balance("treasury")})
        self.today = {"in": {}, "out": {}}
        for k, v in list(self.s.t["next"].items()):
            self.s.put("tax", k, v)
            self.s.drop("next", k)
        done = [a for a in self.s.rows("apps") if a["status"] != "wait"]
        for a in sorted(done, key=lambda x: x["id"])[:-KEEP_DONE]:
            self.s.drop("apps", a["id"])

    def report(self) -> dict:
        def total(rows: list, side: str) -> dict[str, int]:
            out: dict[str, int] = {}
            for r in rows:
                for k, n in r[side].items():
                    out[k] = out.get(k, 0) + n
            return dict(sorted(((k, n) for k, n in out.items() if n), key=lambda x: -x[1]))
        week = list(self.days)[-7:] + [self.today]
        return {"balance": self.eco.balance("treasury"), "reserve": self.eco.balance("reserve"),
                "today": {"in": total([self.today], "in"), "out": total([self.today], "out")},
                "week": {"in": total(week, "in"), "out": total(week, "out")}, "history": [[d["day"], d["balance"]] for d in list(self.days)[-30:]],
                "taxes": [{"id": k, "name": TAX_NAMES[k], "rate": self.rate(k), "next": self.s.get("next", k), "min": v["min"], "max": v["max"]} for k, v in TAXES.items()],
                "threshold": self.s.get("set", "threshold"), "timeout": self.s.get("set", "timeout"), "onTimeout": self.s.get("set", "onTimeout"),
                "regionShare": round(self.region_share(), 2), "wages": self.wage_factor, "funding": self.funding, "supply": self.eco.supply(),
                "districts": [{"id": k, "name": v["name"], "factor": self.district_factor(k)} for k, v in TABLE["property"]["districts"].items()],
                "services": self.eco.services.summary()}

    # -- purchases that need the governor ------------------------------------------------
    def needs_approval(self, item: dict, cost: int) -> bool:
        """Food, drink and medicine never wait."""
        if item.get("kind") in AP["freeKinds"] or item.get("id") in AP["freeItems"]:
            return False
        limit = self.s.get("set", "threshold", AP["threshold"])
        return cost > limit or limit == 0

    def request(self, who: Any, kind: str, amount: int, title: str, payload: dict) -> Result:
        """Reserve the coins and ask. Runs inside of an operation of the caller. -> Result(pending, application) or the finished deal."""
        w = norm(who)
        waiting = [a for a in self.s.rows("apps") if a["who"] == w and a["status"] == "wait"]
        if len(waiting) >= AP["maxPendingPerPlayer"]:
            return fail("Слишком много заявок ждут ответа. Дождитесь решения или отмените одну")
        was = self.eco.locked(w)
        if not self.eco.transfer(w, "reserve", amount, "резерв по заявке"):
            return fail(f"Нужно {money_text(amount)}")
        if was and payload.get("seller"):                # paid with earned coins (checked by the caller): start coins stay start coins
            self.eco.priv.put("locked", w, was)
        n, now = int(self.s.get("set", "nextId", 1)), self.eco.now()
        self.s.put("set", "nextId", n + 1)
        app = {"id": n, "who": w, "name": self.eco.name_of(w), "kind": kind, "title": title, "amount": amount, "data": payload, "t": round(now),
               "until": round(now + self.s.get("set", "timeout") * HOUR), "status": "wait", "comment": "", "by": None, "locked": was - self.eco.locked(w)}
        self.s.put("apps", n, app)
        auto = self.s.get("auto", kind)
        if self.is_governor(w) or (auto is not None and amount <= auto):
            r = self._decide(n, True, "governor" if self.is_governor(w) else "auto", "Одобрено автоматически")
            return r if r.get("approved") else fail(r.get("error") or "Сделка не состоялась")
        self.eco.emit("application_new", id=n, kind=kind, amount=amount)
        self._after(lambda: self._tell_governor(app))
        return ok(pending=True, application=n, text=f"Заявка №{n} отправлена губернатору. {money_text(amount)} отложены до ответа")

    def _after(self, fn: Callable[[], None]) -> None:
        if self.eco.batch is not None:
            self.eco.batch.after.append(fn)
        else:
            fn()

    def _tell_governor(self, app: dict) -> None:
        for k, b in list((getattr(self.sim, "players", None) or {}).items()):
            if getattr(b, "online", True) and app["kind"] in self.rights(k):
                self.send_apps(k)
        if self.notify is not None:
            try:
                self.notify(f"Новая заявка №{app['id']}: {app['title']}, {money_text(app['amount'])}. Покупатель: {app['name']}")
            except Exception:
                pass                                     # a message is not worth the purchase

    def _decide(self, n: Any, yes: bool, by: str, comment: str = "") -> Result:
        """The whole answer: coins, thing, status. Runs inside of an operation."""
        app = self.s.get("apps", n)
        if not app or app["status"] != "wait":
            return fail("Заявка уже закрыта")
        sell, drop = self.sellers[app["kind"]]
        r: Result = ok()
        if yes:
            r = self.eco.run(None, "deal", app["who"], lambda: sell(app))
            if not r:
                yes, comment = False, r.get("error") or "Сделка не состоялась"
        if not yes:
            drop(app)
            self.eco.transfer("reserve", app["who"], app["amount"], "возврат по заявке")
            if app["locked"]:
                self.eco.priv.put("locked", app["who"], self.eco.locked(app["who"]) + app["locked"])
        status = "approved" if yes else "rejected"
        self.s.edit("apps", n, status=status, comment=comment, by=by, decided=round(self.eco.now()))
        self.eco.emit("application_done", id=int(n), status=status, who=app["who"])
        self.eco.toast(app["who"], f"Заявка №{n} одобрена: {app['title']}" if yes else f"Заявка №{n} отклонена, {money_text(app['amount'])} вернулись. {comment}".strip(),
                       "success" if yes else "warn")
        return ok(**{**{k: v for k, v in r.items() if k != "ok"}, "approved": yes, "application": int(n), **({} if yes else {"error": comment})})

    def decide(self, by: Any, n: Any, yes: bool, comment: str = "") -> Result:
        app = self.s.get("apps", n)
        if not app:
            return fail("Такой заявки нет")
        if app["kind"] not in self.rights(by):
            return fail("Решает только губернатор")
        if app["who"] == norm(by) and not self.is_governor(by):
            return fail("Свою заявку решает губернатор")
        r = self.eco.run(None, "decision", app["who"], lambda: self._decide(n, yes, norm(by), comment))
        self._log(by, "approve" if yes else "reject", f"№{n} {app['title']}, {money_text(app['amount'])}: {comment or 'без комментария'}")
        return r

    def cancel(self, who: Any, n: Any) -> Result:
        app = self.s.get("apps", n)
        if not app or app["who"] != norm(who):
            return fail("Такой заявки нет")
        return self.eco.run(None, "decision", who, lambda: self._decide(n, False, norm(who), "Отменено покупателем"))

    def _sell_shop(self, app: dict) -> Result:
        d = app["data"]
        return self.eco.sale("reserve", app["who"], d["shop"], d["item"], d["qty"], app["amount"])

    def _drop_shop(self, app: dict) -> None:
        d = app["data"]
        self.eco.add_stock(d["shop"], d["item"], d["qty"])

    def tick(self, dh: float) -> None:
        self._t += 1
        if self._t % 20:                                 # every ~10 s
            return
        now = self.eco.now()
        for a in self.s.rows("apps"):
            if a["status"] == "wait" and now >= a["until"]:
                yes = self.s.get("set", "onTimeout") == "approve"
                self.eco.run(None, "decision", a["who"], lambda a=a, y=yes: self._decide(a["id"], y, "timeout", "Срок ответа истёк"))

    # -- governor's settings ---------------------------------------------------------------
    def set_tax(self, by: Any, tax: Any, rate: Any) -> Result:
        t = TAXES.get(tax) if isinstance(tax, str) else None
        if t is None or isinstance(rate, bool) or not isinstance(rate, (int, float)) or not t["min"] <= rate <= t["max"]:
            return fail(f"{TAX_NAMES[tax]}: от {t['min'] * 100:.0f} до {t['max'] * 100:.0f} %" if t else "Такого налога нет")
        rate = round(float(rate), 3)
        self.s.put("next", tax, rate)
        day = int(self.sim.clock.abs_hours // 24) + 2
        self.bus.emit("tax_changed", tax=tax, rate=rate, day=day, text=f"{TAX_NAMES[tax]}: {rate * 100:g} % со следующего дня")
        self.bus.push("all", {"type": "toast", "text": f"{TAX_NAMES[tax]} с завтрашнего дня: {rate * 100:g} %", "kind": "info"})
        return ok(text="Ставка начнёт действовать со следующего игрового дня")

    def grant(self, by: Any, to: Any, amount: Any, reason: Any) -> Result:
        """Help from the budget: never to the governor or a deputy, limited a day, public in the report."""
        w, why = norm(to), text_of(reason, 80)
        day, limit = int(self.eco.now() // 86400), TABLE["budget"]["governorGrantMaxPerDay"]
        if w == norm(by) or self.rights(w):
            return fail("Бюджет нельзя переводить себе и своим заместителям")
        if self.eco._holder(w) is None:
            return fail("Такого жителя нет")
        if not is_int(amount, 1) or not why:
            return fail("Укажите сумму и причину")
        given = self.granted[1] if self.granted[0] == day else 0
        if given + amount > limit:
            return fail(f"Из бюджета можно выдать не больше {money_text(limit, 'g')} в день")
        if self.eco.balance("treasury") < amount:
            return fail("В бюджете нет такой суммы")
        if not self.eco.transfer("treasury", w, amount, "пособия из бюджета"):
            return fail("Не удалось")
        self.granted = [day, given + amount]
        return ok(text=f"Выдано {money_text(amount)}: {self.eco.name_of(w)}")

    def _set(self, by: Any, cmd: str, d: dict) -> Result:
        P = TABLE["property"]["governorDistrictFactor"]
        num = lambda v, lo, hi: isinstance(v, (int, float)) and not isinstance(v, bool) and lo <= v <= hi
        if cmd == "tax":
            return self.set_tax(by, d.get("tax"), d.get("rate"))
        if cmd == "threshold":
            if not is_int(d.get("value"), AP["thresholdMin"], AP["thresholdMax"]):
                return fail("Порог: целое число монет, 0 — подтверждать каждую покупку")
            self.s.put("set", "threshold", d["value"])
            return ok(text=f"Подтверждение нужно для покупок дороже {money_text(d['value'], 'g')}" if d["value"] else "Подтверждается каждая покупка, кроме еды и лекарств")
        if cmd == "timeout":
            h = d.get("hours", self.s.get("set", "timeout"))
            if d.get("action") not in AP["onTimeoutOptions"] or not is_int(h, 1, 168):
                return fail("Выберите: вернуть монеты или одобрить")
            self.s.put("set", "onTimeout", d["action"])
            self.s.put("set", "timeout", h)
            return ok(text="Сохранено")
        if cmd == "auto":
            if d.get("kind") not in KINDS or not is_int(d.get("max"), 0):
                return fail("Неверное правило")
            self.s.put("auto", d["kind"], d["max"] or None)
            return ok(text="Правило сохранено")
        if cmd == "district":
            if d.get("id") not in TABLE["property"]["districts"] or not num(d.get("factor"), P["min"], P["max"]):
                return fail(f"Коэффициент района: от {P['min']} до {P['max']}")
            self.s.put("district", d["id"], round(float(d["factor"]), 2))
            return ok(text="Цены района обновлены")
        if cmd == "wages":
            if not num(d.get("factor"), 0.7, 1.3):
                return fail("Зарплаты служб: от 70 до 130 %")
            self.s.put("set", "wages", round(float(d["factor"]), 2))
            return ok(text="Зарплаты городских служб обновлены")
        if cmd == "services":
            if not num(d.get("funding"), 0.0, 1.5):
                return fail("Финансирование служб: от 0 до 150 %")
            self.s.put("set", "funding", round(float(d["funding"]), 2))
            return ok(text="Финансирование служб обновлено")
        if cmd == "grant":
            return self.grant(by, d.get("to"), d.get("amount"), d.get("reason"))
        if cmd == "deputy":
            w, r = norm(d.get("who")), d.get("rights")
            if self.eco._holder(w) is None or not is_player(w) or w == norm(by):
                return fail("Такого игрока нет")
            if not isinstance(r, list) or not r or any(x not in RIGHTS for x in r):
                return fail("Выберите права заместителя")
            if self.s.get("deputies", w) is None and len(self.s.t["deputies"]) >= AP["maxDeputies"]:
                return fail(f"Не больше {AP['maxDeputies']} заместителей")
            self.s.put("deputies", w, {"who": w, "rights": sorted(set(r)), "t": round(self.eco.now())})
            return ok(text=f"{self.eco.name_of(w)} — заместитель губернатора")
        if cmd == "undeputy":
            if self.s.get("deputies", norm(d.get("who"))) is None:
                return fail("Такого заместителя нет")
            self.s.drop("deputies", norm(d["who"]))
            return ok(text="Права сняты")
        return fail("Неизвестная команда")

    # -- messages ------------------------------------------------------------------------------
    def send_apps(self, pid: Any) -> None:
        r = self.rights(pid)
        apps = [{k: v for k, v in a.items() if k != "locked"} for a in self.s.rows("apps") if a["kind"] in r]
        apps.sort(key=lambda a: (a["status"] != "wait", -a["id"]))
        self.eco.tell(pid, {"type": "city_apps", "apps": apps[:120], "rights": r, "governor": self.is_governor(pid)})

    def handle(self, pid: Any, d: dict) -> None:
        cmd = d.get("cmd")
        if cmd == "report":
            return self.eco.tell(pid, {"type": "city", "report": self.report()})
        if cmd == "my":
            mine = [{k: a[k] for k in ("id", "kind", "title", "amount", "t", "until", "status", "comment")} for a in self.s.rows("apps") if a["who"] == norm(pid)]
            return self.eco.tell(pid, {"type": "city_my", "apps": mine[-30:]})
        if cmd == "cancel":
            r = self.cancel(pid, d.get("id")) if is_int(d.get("id"), 1) else fail("Такой заявки нет")
            return None if r else self.eco.toast(pid, r["error"], "warn")
        rights = self.rights(pid)
        if not rights:
            return self.eco.toast(pid, "Это может только губернатор", "warn")
        if cmd == "apps":
            return self.send_apps(pid)
        if cmd in ("approve", "reject", "bulk"):
            ids = d.get("ids") if cmd == "bulk" else [d.get("id")]
            yes = d.get("ok") is True if cmd == "bulk" else cmd == "approve"
            if not isinstance(ids, list) or not ids or len(ids) > 200 or not all(is_int(i, 1) for i in ids):
                return self.eco.toast(pid, "Такой заявки нет", "warn")
            res = [self.decide(pid, i, yes, text_of(d.get("comment"))) for i in dict.fromkeys(ids)]
            bad = next((r["error"] for r in res if r.get("error")), "")
            self.eco.toast(pid, bad or f"Готово: {len(res)}", "warn" if bad else "good")
            return self.send_apps(pid)
        if not self.is_governor(pid):
            return self.eco.toast(pid, "Это может только губернатор", "warn")
        if cmd == "log":
            return self.eco.tell(pid, {"type": "city_log", "log": list(self.audit_log)[-150:], "suspicious": list(self.eco.suspicious)[-100:]})
        r = self._set(pid, str(cmd), d)
        self._log(pid, str(cmd)[:20], r.get("text") or r.get("error") or "")
        self.eco.toast(pid, r.get("text") or r.get("error") or "Готово", "good" if r else "warn")
        self.eco.tell(pid, {"type": "city", "report": self.report()})

    # -- persistence (rows of the Store are saved by the ledger) -----------------------------------
    def to_state(self) -> dict:
        return {"days": list(self.days), "today": self.today, "log": list(self.audit_log), "granted": self.granted}

    def load_state(self, st: Optional[dict]) -> None:
        if not st:
            return
        self.days = deque(st.get("days", ()), maxlen=60)
        self.today = st.get("today") or {"in": {}, "out": {}}
        self.audit_log = deque(st.get("log", ()), maxlen=500)
        self.granted = list(st.get("granted") or [0, 0])
