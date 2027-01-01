"""Players' businesses: premises, goods, prices, staff, profit, bankruptcy (CONTRACT §21). Owner: ECON.

Coins of a business lie on the account 'biz:<id>'. Start coins cannot get there. Residents and visitors buy a limited amount of goods per real
day (`npcSalesPerDay` of the premises price), so an unattended shop is a modest income and not a machine.
Premises come from economy.json business.units and from the shops of blocks of flats in the world: buildings[].premises [{id, use, name}].
C->S {type:'biz', cmd:'list'|'open'|'buy'|'rent'|'close'|'stock'|'price'|'deposit'|'withdraw'|'clerk'|'hire'|'fire'|'shop'|'purchase', id, ...}
S->C {type:'biz', units:[..], mine:[..]} · {type:'biz_shop', id, name, open, items:[..]}
Emits: business_opened(id, owner) · business_closed(id, owner, why)
"""
from __future__ import annotations

import math
from typing import Any, Optional

from .ledger import DAY, TABLE, Result, Store, fail, money_text, is_int, is_player, norm, ok, player_body

COUNTER = 1.8 + 1.2              # m to the counter in the street, as Actions._near_shop

T = TABLE["business"]
P = TABLE["property"]
WEEK = 7 * DAY


KHARKIV_BRAND_UNITS: dict[str, str] = {
    "b_455/2": "Кав’ярня TIMI",
    "b_049/1": "Імбирний пряник",
    "b_091/1": "Департамент кави",
    "b_215/1": "Coffee co (Центральний ринок)",
    "b_459/1": "CoffeeDoor Brewbar",
    "b_094/5": "Авантюрист Coffee Spot",
    "b_079/5": "ТРЦ «Нікольський» • Сільпо",
    "b_079/1": "ТРЦ «Нікольський» • Дім і меблі",
    "b_079/9": "ТРЦ «Нікольський» • Пекарня",
    "b_043/1": "РОСТ Центральний (Клочківська)",
    "b_105/38": "Ринок Героїв праці • Продукти",
    "b_140/16": "OPTI маркет (Ярослава Мудрого)",
    "b_465/1": "Таврія В (Аерокосмічний)",
    "b_180/2": "Сумський ринок • Випічка",
}


class Business:
    MSG = "biz"

    def __init__(self, eco: Any) -> None:
        self._svc: Optional[list] = None                        # canteens, water, toilets for the map
        self.eco, self.sim, self.bus = eco, eco.sim, eco.bus
        self.s = Store(eco, "business", ("biz", "held"))
        self.units: dict[str, dict] = {u["id"]: u for u in T["units"]}
        world = getattr(self.sim, "world", None) or {}
        types = {d["id"]: d.get("type") for d in world.get("districts", ())}
        for b in world.get("buildings", ()):
            for p in b.get("premises", ()):
                kind, n = T["uses"].get(p["use"], p["use"]), str(p["id"]).rsplit("/", 1)[-1]
                if kind in T["premises"]:
                    short = KHARKIV_BRAND_UNITS.get(p["id"], p["name"])
                    self.register({"id": p["id"], "kind": kind, "short": short, "name": f"{short}, {b.get('address', '')}".rstrip(", "), "at": f"{b['id']}/cash_desk_1~{n}",
                                   "area": P["districtTypes"].get(types.get(b.get("district"))), "address": b.get("address", ""), "building": b["id"], "door": f"door_shop~{n}"})
        eco.city.sellers["business"] = (self._deal, self._release)
        self._acc = 0.0

    def register(self, unit: dict) -> None:
        self.units[unit["id"]] = unit

    @staticmethod
    def _id(employer: str) -> str:
        return employer.split(":", 1)[1] if ":" in employer else employer

    def assort(self, uid: str) -> list[str]:
        rule = T["assort"][self.units[uid]["kind"]]
        return [i for i, v in self.eco.items.items() if v["price"] > 0 and (v["kind"] in rule["kinds"] or i in rule.get("items", ())) and v["price"] <= rule.get("max", 10 ** 6)]

    def cost(self, uid: str) -> int:
        return int(T["premises"][self.units[uid]["kind"]])

    def rent(self, uid: str) -> int:
        return int(self.cost(uid) * T["rentPerWeek"])

    def clerk_wage(self, uid: str) -> int:
        """Coins a real day; the clerk is called only on days when no hired player works."""
        return max(20, int(self.cost(uid) * T["clerkShare"]))

    # -- premises --------------------------------------------------------------------
    def buy(self, who: Any, uid: Any, rent: bool = False, op: Optional[str] = None) -> Result:
        w = norm(who)
        if not isinstance(uid, str) or uid not in self.units:
            return fail("Такого помещения нет")

        def go() -> Result:
            if self.s.get("biz", uid) or self.s.get("held", uid):
                return fail("Помещение уже занято")
            if sum(1 for b in self.s.rows("biz") + self.s.rows("held") if b["owner"] == w) >= T["maxPerPlayer"]:
                return fail(f"Можно вести не больше {T['maxPerPlayer']} дел")
            price = self.rent(uid) * T["rentDepositWeeks"] if rent else self.cost(uid)
            if self.eco.free(w) < price + T["workingCapital"]:
                return fail(f"Нужно {money_text(price)} и ещё {T['workingCapital']} заработанных на первый товар")
            self.s.put("held", uid, {"id": uid, "owner": w, "rent": bool(rent)})
            return self.eco.city.request(w, "business", price, ("Аренда: " if rent else "Покупка: ") + self.units[uid]["name"], {"unit": uid, "rent": rent})
        return self.eco.run(op, "business", w, go)

    def _release(self, app: dict) -> None:
        self.s.drop("held", app["data"]["unit"])

    def _deal(self, app: dict) -> Result:
        uid, w, now = app["data"]["unit"], app["who"], round(self.eco.now())
        self._release(app)
        if self.s.get("biz", uid):
            return fail("Помещение уже занято")
        tax = 0 if app["data"]["rent"] else int(app["amount"] * self.eco.city.rate("deals"))
        self.eco.transfer("reserve", "treasury", app["amount"] if app["data"]["rent"] else tax, "аренда помещений" if app["data"]["rent"] else "налог на сделки")
        self.eco.transfer("reserve", "world", 0 if app["data"]["rent"] else app["amount"] - tax, "покупка помещения")
        self.s.put("biz", uid, {"id": uid, "owner": w, "name": self.units[uid]["name"], "rent": app["data"]["rent"], "since": now, "stock": {}, "k": {}, "clerk": True, "staff": {},
                                "due": round(now + (T["rentDepositWeeks"] * WEEK if app["data"]["rent"] else WEEK)), "day": {"d": int(now // DAY), "rev": 0, "cost": 0, "npc": 0, "out": 0},
                                "broke": 0, "shift": 0, "last": 0})
        self.eco.emit("business_opened", id=uid, owner=w)
        return ok(unit=uid)

    def _mine(self, who: Any, uid: Any) -> Optional[dict]:
        b = self.s.get("biz", uid) if isinstance(uid, str) else None
        return b if b and b["owner"] == norm(who) else None

    def close(self, who: Any, uid: Any) -> Result:
        b = self._mine(who, uid)
        if not b:
            return fail("Это не ваше дело")
        if not b["rent"] and self.eco.now() < self.sell_at(b):
            return fail("Продать помещение можно через 3 дня после покупки")
        return self._close(b, "закрыто владельцем", self.payback(b))

    def sell_at(self, b: dict) -> int:
        return int(b["since"] + 3 * DAY)

    def payback(self, b: dict) -> int:
        return 0 if b["rent"] else int(self.cost(b["id"]) * P["buybackShare"])

    def bill(self, b: dict) -> int:
        """Of the next real week."""
        return self.rent(b["id"]) if b["rent"] else int(self.cost(b["id"]) * self.eco.city.rate("property"))

    def _card(self, b: dict) -> dict:
        """What the owner's window shows besides the books."""
        uid, u = b["id"], self.units[b["id"]]
        return {"kind": u["kind"], "price": self.cost(uid), "rentPerWeek": self.rent(uid), "clerkPerDay": self.clerk_wage(uid), "bill": self.bill(b), "open": self.is_open(uid), "address": u.get("address", ""),
                **self._way(u), "names": {p: self.eco.name_of(p) for p in b["staff"]}, "value": self.payback(b), "sellAt": None if b["rent"] else self.sell_at(b)}

    def _close(self, b: dict, why: str, payout: int) -> Result:
        def go() -> Result:
            acc = "biz:" + b["id"]
            self.eco.transfer(acc, b["owner"], self.eco.balance(acc), "остаток кассы")
            self.eco.transfer("world", b["owner"], payout, "выкуп помещения городом")
            self.s.drop("biz", b["id"])
            self.eco.emit("business_closed", id=b["id"], owner=b["owner"], why=why)
            self.eco.toast(b["owner"], f"{b['name']}: {why}", "info")
            return ok(payout=payout, text="Дело закрыто")
        return self.eco.run(None, "business", b["owner"], go)

    # -- the owner's decisions ----------------------------------------------------------
    def stock(self, who: Any, uid: Any, item: Any, qty: Any) -> Result:
        """Order goods at the wholesale price."""
        b = self._mine(who, uid)
        if not b or not isinstance(item, str) or item not in self.assort(uid) or not is_int(qty, 1, 100):
            return fail("Такой товар сюда не заказать")
        if b["stock"].get(item, 0) + qty > T["shelfPerItem"] or sum(b["stock"].values()) + qty > T["shelfTotal"]:
            return fail("На складе нет места")

        def go() -> Result:
            cost = max(qty, round(self.eco.items[item]["price"] * T["wholesale"] * qty))
            if not self.eco.transfer("biz:" + uid, "world", cost, "закупка товара бизнесом"):
                return fail(f"В кассе дела нужно {money_text(cost)}")
            self.eco.living.did_work(who, cost / TABLE["living"]["tradeCoinsPerHour"] * 60)      # he runs it himself: that is work
            self.s.edit("biz", uid, stock={**b["stock"], item: b["stock"].get(item, 0) + qty}, day={**b["day"], "cost": b["day"]["cost"] + cost})
            return ok(cost=cost, text=f"Заказано на {money_text(cost, 'a')}")
        return self.eco.run(None, "business", who, go)

    def set_price(self, who: Any, uid: Any, item: Any, k: Any) -> Result:
        b = self._mine(who, uid)
        if not b or not isinstance(item, str) or item not in self.assort(uid):
            return fail("Такого товара здесь нет")
        if isinstance(k, bool) or not isinstance(k, (int, float)) or not T["priceMin"] <= k <= T["priceMax"]:
            return fail(f"Цена: от {T['priceMin'] * 100:.0f} до {T['priceMax'] * 100:.0f} % обычной")
        self.s.edit("biz", uid, k={**b["k"], item: round(float(k), 2)})
        return ok(text="Цена изменена")

    def money(self, who: Any, uid: Any, amount: Any, put: bool, op: Optional[str] = None) -> Result:
        b, w = self._mine(who, uid), norm(who)
        if not b or not is_int(amount, 1):
            return fail("Неверная сумма")
        out = b["day"]["out"] if b["day"]["d"] == int(self.eco.now() // DAY) else 0
        if not put and out + amount > T["withdrawPerDay"]:
            return fail(f"В день можно забрать не больше {money_text(T['withdrawPerDay'], 'g')}")

        def go() -> Result:
            a, c = (w, "biz:" + uid) if put else ("biz:" + uid, w)
            if not self.eco.transfer(a, c, amount, "вклад в дело" if put else "прибыль владельца"):
                return fail("Не хватает заработанных монет" if put else "В кассе столько нет")
            if not put:
                self.s.edit("biz", uid, day={**b["day"], "out": out + amount})
            return ok(text="Готово")
        return self.eco.run(op, "business", w, go)

    def staff(self, who: Any, uid: Any, cmd: str, d: dict) -> Result:
        b = self._mine(who, uid)
        if not b:
            return fail("Это не ваше дело")
        if cmd == "clerk":
            self.s.edit("biz", uid, clerk=d.get("on") is True)
            return ok(text="Продавец нанят" if d.get("on") is True else "Продавец уволен")
        w = norm(d.get("who"))
        if cmd == "fire":
            self.s.edit("biz", uid, staff={k: v for k, v in b["staff"].items() if k != w})
            return ok(text="Работник уволен")
        if not is_player(w) or w == b["owner"] or self.eco._holder(w) is None:
            return fail("Такого игрока нет")
        if not is_int(d.get("wage"), T["wageMin"], T["wageMax"]):
            return fail(f"Зарплата: от {T['wageMin']} до {money_text(T['wageMax'], 'g')} в игровой час")
        if len(b["staff"]) >= T["maxStaff"] and w not in b["staff"]:
            return fail(f"Не больше {T['maxStaff']} работников")
        self.s.edit("biz", uid, staff={**b["staff"], w: d["wage"]})
        self.eco.toast(w, f"Вас берут на работу: {b['name']}, {money_text(d['wage'])} в час", "info")
        return ok(text="Работник нанят")

    def wage_of(self, employer: str, who: Any) -> int:
        """Wage per game hour of this player there, 0 = he is not on the staff."""
        b = self.s.get("biz", self._id(employer))
        return int(b["staff"].get(norm(who), 0)) if b else 0

    def pay_staff(self, employer: str, w: str, pay: int, hours: float) -> bool:
        """A hired player brings customers; the wage comes from the till."""
        uid = self._id(employer)
        self.eco.transfer("world", "biz:" + uid, hours * T["shiftOutputPerHour"], "выручка дела")
        if not self.eco.transfer("biz:" + uid, w, pay, "зарплата в деле игрока"):
            return False
        b = self.s.get("biz", uid)
        self.s.edit("biz", uid, shift=round(self.eco.now()), day={**b["day"], "rev": b["day"]["rev"] + int(hours * T["shiftOutputPerHour"]), "cost": b["day"]["cost"] + pay})
        return True

    # -- customers --------------------------------------------------------------------------
    def is_open(self, uid: str) -> bool:
        return self.s.get("biz", uid) is not None and T["open"][0] <= float(self.sim.clock.hour) < T["open"][1]

    def price(self, uid: str, item: str) -> int:
        b = self.s.get("biz", uid)
        return max(1, round(self.eco.items[item]["price"] * (b["k"].get(item, 1.0) if b else 1.0)))

    def counter(self, it: dict) -> Optional[str]:
        """The shop of a player that this counter belongs to."""
        uid = f"{it.get('b')}/{it['id'].rpartition('~')[2]}" if "~" in it["id"] else next((k for k, u in self.units.items() if u["at"] == it["id"]), None)
        return uid if uid in self.units and self.s.get("biz", uid) else None

    def here(self, who: Any, uid: Any) -> bool:
        """The same rule as in the shops of the city: inside of this very shop, or at the counter of a kiosk in the street. Looking at the goods is free from anywhere."""
        b, u = player_body(self.sim, who), self.units.get(uid) if isinstance(uid, str) else None
        if b is None or u is None:
            return False
        if u.get("building"):                                # a block has several shops, the rooms of the second one end in ~2
            at = getattr(b, "location", None) or (None, 0, None)
            return at[0] == u["building"] and str(at[2] or "").rpartition("~")[2] == uid.rpartition("/")[2]
        w = self._way(u)
        return w["x"] is not None and math.hypot(b.x - w["x"], b.z - w["z"]) <= COUNTER

    def shop_msg(self, uid: str, who: Any = None) -> dict:
        b = self.s.get("biz", uid)
        return {"type": "biz_shop", "id": uid, "here": self.here(who, uid), **self._way(self.units.get(uid) or {}), "name": b["name"], "owner": b["owner"], "open": self.is_open(uid), "items": [
            {"id": i, "name": self.eco.items[i]["name"], "icon": self.eco.items[i].get("icon"), "price": self.price(uid, i), "stock": n} for i, n in b["stock"].items() if n > 0]}

    def purchase(self, who: Any, uid: Any, item: Any, qty: Any, op: Optional[str] = None) -> Result:
        w = norm(who)
        b = self.s.get("biz", uid) if isinstance(uid, str) else None
        if not b or not self.is_open(uid) or not isinstance(item, str) or not is_int(qty, 1, 99) or b["stock"].get(item, 0) < qty:
            return fail("Этого сейчас нет в продаже")
        if b["owner"] == w:
            return fail("Своё дело не может продавать само себе")

        def go() -> Result:
            cost = self.price(uid, item) * qty
            if self.eco.free(w) < cost:
                return fail("Не хватает заработанных монет: стартовые можно тратить в городских магазинах")
            self._sell(uid, w, item, qty, cost)
            self.eco.give(w, item, qty)
            return ok(item=item, qty=qty, price=cost, text=f"Куплено за {money_text(cost, 'a')}")
        if self.eco.city.needs_approval(self.eco.items[item], self.price(uid, item) * qty):
            return fail("Такую дорогую покупку подтверждает губернатор: купите её в городском магазине")
        return self.eco.run(op, "purchase", w, go)

    def _sell(self, uid: str, payer: str, item: str, qty: int, cost: int) -> None:
        b = self.s.get("biz", uid)
        self.eco.transfer(payer, "biz:" + uid, cost, "покупка в деле игрока")
        self.eco.transfer("biz:" + uid, "treasury", cost * self.eco.city.rate("sales"), "налог с продаж")
        self.eco.money.tax(payer, cost * self.eco.city.rate("sales"))
        npc = cost if payer == "world" else 0
        self.s.edit("biz", uid, stock={k: v for k, v in {**b["stock"], item: b["stock"][item] - qty}.items() if v > 0},
                    day={**b["day"], "rev": b["day"]["rev"] + cost, "npc": b["day"]["npc"] + npc})

    def tick(self, dh: float) -> None:
        self._acc += dh
        if self._acc < 1.0:
            return
        hours, self._acc = self._acc, 0.0
        now = self.eco.now()
        for b in self.s.rows("biz"):
            self._books(b, now)
            if self.s.get("biz", b["id"]):
                self._customers(self.s.get("biz", b["id"]), min(hours, 3.0), now)

    def _customers(self, b: dict, hours: float, now: float) -> None:
        """Residents and visitors: units worth `pool` base coins a real day, fewer at high prices."""
        uid = b["id"]
        if not self.is_open(uid) or not b["stock"] or not (b["clerk"] or now - b["shift"] < DAY):
            return
        pool = self.cost(uid) * T["npcSalesPerDay"]
        perhour = pool / ((T["open"][1] - T["open"][0]) * DAY / 24 / TABLE["time"]["gameHourSeconds"] / 1.0) * self.eco.city.demand()
        want = b.get("want", 0.0) + perhour * hours
        while want > 0 and b["stock"]:
            item = self.eco.rng.choice(sorted(b["stock"]))
            base, k = self.eco.items[item]["price"], b["k"].get(item, 1.0)
            if base > want:
                break
            want -= base
            if self.eco.rng.random() < max(0.05, 1.6 - 0.6 * k) / 1.24:
                price = self.price(uid, item)
                if self.eco.run(None, "purchase", uid, lambda: self._sell(uid, "world", item, 1, price) or ok()):
                    b = self.s.get("biz", uid)
        self.s.t["biz"][uid] = {**self.s.get("biz", uid), "want": round(min(want, pool), 2)}

    def _books(self, b: dict, now: float) -> None:
        """Real days: profit tax and the clerk; real weeks: rent or property tax. Three days without money = back to the city."""
        uid, acc, d = b["id"], "biz:" + b["id"], int(now // DAY)
        if b["day"]["d"] != d:
            wage = self.clerk_wage(uid)
            tax = max(0, int((b["day"]["rev"] - b["day"]["cost"]) * self.eco.city.rate("business")))

            def day() -> Result:
                ok1 = self.eco.transfer(acc, "treasury", min(tax, self.eco.balance(acc)), "налог на прибыль")
                needed = b["clerk"] and now - b["shift"] > DAY * 1.25
                to = self.eco.work.wage(uid, b["owner"])          # the bot's wage is the governor's income (CONTRACT §26)
                clerk = b["clerk"] and (not needed or self.eco.transfer(acc, to, wage, "зарплата продавца"))
                if needed and clerk:
                    self.eco.work.wage_paid(uid, wage, to)
                self.s.edit("biz", uid, clerk=bool(clerk), last=b["day"]["rev"] - b["day"]["cost"] - tax, day={"d": d, "rev": 0, "cost": wage if needed and clerk else 0, "npc": 0, "out": 0})
                return ok(paid=ok1)
            self.eco.run(f"bizday:{uid}:{b['since']}:{d}", "business", b["owner"], day)
            b = self.s.get("biz", uid)
        if now >= b["due"]:
            bill = self.bill(b)

            def week() -> Result:
                if not self.eco.transfer(acc, "treasury", bill, "аренда помещений" if b["rent"] else "налог на имущество"):
                    return fail("")
                self.s.edit("biz", uid, due=round(b["due"] + WEEK), broke=0)
                return ok()
            if not self.eco.run(None, "business", b["owner"], week):
                if not b["broke"]:
                    self.s.edit("biz", uid, broke=round(now))
                    self.eco.toast(b["owner"], f"{b['name']}: в кассе нет {money_text(bill, 'g')} на счета. Пополните её за {T['bankruptAfterDays']} дня", "warn")
                elif now - b["broke"] > T["bankruptAfterDays"] * DAY:
                    self._close(b, "вернулось городу за долги", 0 if b["rent"] else int(self.cost(uid) * 0.5))

    # -- messages --------------------------------------------------------------------------------
    def list_msg(self, pid: Any, d: Optional[dict] = None) -> dict:
        """Premises, free and cheap ones first, 40 a page; filters kind, free, district, max (coins) and page come from the client and are only compared."""
        w, d = norm(pid), d or {}
        taken = {**self.s.t["biz"], **self.s.t["held"]}
        top, area = d.get("max") if is_int(d.get("max"), 1) else None, d.get("district")
        ids = sorted((i in taken, self.cost(i), n) for n, (i, u) in enumerate(self.units.items()) if d.get("kind") in (None, u["kind"]) and area in (None, u.get("area"))
                     and not (d.get("free") is True and i in taken) and (top is None or self.cost(i) <= top))
        keys, page = list(self.units), d.get("page") if is_int(d.get("page"), 0, 1000) else 0
        one = d.get("cmd") == "unit"                        # one exact place, from the city map
        shown = [d["id"]] if one else [keys[n] for *_, n in ids[page * 40:page * 40 + 40]]
        units = [{**{k: u.get(k) for k in ("id", "kind", "name", "at")}, "price": self.cost(i), "rentPerWeek": self.rent(i), "clerkPerDay": self.clerk_wage(i),
                  "owner": (self.s.get("biz", i) or {}).get("owner"), "held": bool(self.s.get("held", i)),
                  "district": P["districts"].get(u.get("area"), {}).get("name", ""), "address": u.get("address", ""), **self._way(u)} for i in shown for u in (self.units[i],)]
        mine = [{**{k: v for k, v in b.items() if k != "want"}, "balance": self.eco.balance("biz:" + b["id"]), "assort": self.assort(b["id"]), **self._card(b)} for b in self.s.rows("biz") if b["owner"] == w]
        return {"type": "biz", "units": units, **({} if one else {"total": len(ids), "page": page}), "kinds": sorted({u["kind"] for u in self.units.values()}), "districts": [{"id": k, "name": v["name"]} for k, v in P["districts"].items() if k in {u.get("area") for u in self.units.values()}], "mine": mine, "pending": [{"id": h["id"], "name": self.units[h["id"]]["name"], "kind": self.units[h["id"]]["kind"], "rent": bool(h.get("rent"))} for h in self.s.rows("held") if h["owner"] == w],
                "limits": {k: T[k] for k in ("priceMin", "priceMax", "wageMin", "wageMax", "maxStaff", "wholesale", "workingCapital", "rentDepositWeeks", "maxPerPlayer", "withdrawPerDay", "shelfPerItem", "shelfTotal", "open")}}

    def map_msg(self) -> dict:
        """All premises and public buildings for the city map: [id, kind, name, x, z, owner], owner 0 the city, 1 a player, 2 free to rent or buy."""
        out, held = [], self.s.t["held"]
        for i, u in self.units.items():
            q = self._way(u)
            if q["x"] is not None:
                out.append([i, u["kind"], u.get("short") or u["name"], round(q["x"]), round(q["z"]), 1 if self.s.get("biz", i) else 0 if i in held else 2])
        for b in (getattr(self.sim, "world", None) or {}).get("buildings", ()):
            if b["id"].startswith("pub_"):
                q = self.eco.entrance(b["id"])
                out.append([b["id"], b.get("kind") or "public", b.get("name") or "", round(q["x"]), round(q["z"]), 0])
        return {"type": "biz_map", "places": out, "services": self._services()}

    def _services(self) -> list:
        """What everybody looks for, [kind, name, x, z]: every free canteen, water and toilets open to all."""
        if self._svc is None:
            from .actions import classify
            live, aid = getattr(self.sim, "living", None), getattr(getattr(self.sim, "vitals", None), "aid", None)
            out = [["canteen", q["name"], q["x"], q["z"]] for q in (live._places() if live is not None else ())]
            out += [["water", q[3], q[0], q[2]] for q in (aid.water() if aid is not None else ())]
            for b in (aid.pubs().values() if aid is not None else ()):
                if any(classify(i) == "toilet" for i in b.get("interact", ())):
                    at = self.eco.entrance(b["id"])
                    out.append(["toilet", f"Туалет: {b.get('name') or 'здание рядом'}", at["x"], at["z"]])
            self._svc = [[k, n, round(x), round(z)] for k, n, x, z in out if x is not None]
        return self._svc

    def _way(self, u: dict) -> dict:
        if u.get("building"):
            return self.eco.entrance(u["building"], u["door"])
        slots = getattr(self.sim, "slots", None)
        i = slots.interact(u["at"]) if slots is not None and u.get("at") else None
        return {"x": round(i["x"], 1), "z": round(i["z"], 1)} if i else {"x": None, "z": None}

    def handle(self, pid: Any, d: dict) -> None:
        cmd, uid, raw = d.get("cmd"), d.get("id"), d.get("op")
        op = f"biz:{norm(pid)}:{raw[:40]}" if isinstance(raw, str) and raw else None
        if cmd == "list":
            return self.eco.tell(pid, self.list_msg(pid, d))
        if cmd == "unit":
            return self.eco.tell(pid, self.list_msg(pid, d)) if isinstance(uid, str) and uid in self.units else self.eco.toast(pid, "Такого помещения нет", "warn")
        if cmd == "map":
            return self.eco.tell(pid, self.map_msg())
        if cmd == "shop":
            if isinstance(uid, str) and self.s.get("biz", uid):
                self.eco.tell(pid, self.shop_msg(uid, pid))
            return
        if cmd in ("buy", "rent"):
            r = self.buy(pid, uid, cmd == "rent", op)
        elif cmd == "close":
            r = self.close(pid, uid)
        elif cmd == "stock":
            r = self.stock(pid, uid, d.get("item"), d.get("qty"))
        elif cmd == "price":
            r = self.set_price(pid, uid, d.get("item"), d.get("k"))
        elif cmd in ("deposit", "withdraw"):
            r = self.money(pid, uid, d.get("amount"), cmd == "deposit", op)
        elif cmd in ("clerk", "hire", "fire"):
            r = self.staff(pid, uid, cmd, d)
        elif cmd == "purchase":
            near = self.here(pid, uid)
            r = self.purchase(pid, uid, d.get("item"), d.get("qty"), op) if near else fail("Купить можно только в самой лавке. Подойдите к прилавку")
            if r or not near and self.s.get("biz", uid if isinstance(uid, str) else ""):
                self.eco.tell(pid, self.shop_msg(uid, pid))
        else:
            r = fail("Неизвестная команда")
        if r.get("dup"):
            return
        self.eco.toast(pid, r.get("text") or r.get("error") or "Готово", "good" if r else "warn")
        if cmd != "purchase":
            self.eco.tell(pid, self.list_msg(pid))
