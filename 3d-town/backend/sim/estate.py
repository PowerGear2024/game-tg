"""Property: free houses, plots (later flats), sales between players, bills (CONTRACT §20, §20.1). Owner: ECON.

Created by Economy as economy.estate (= sim.estate). The row in the ledger's Store is the truth about ownership; homes.py is brought in
line with it after every deal and every 10 s (`reconcile`), so a crash in the middle of a deal cannot leave a half of it.
A unit is described by `register({...})`: id, kind ('house'|'flat'|'plot'), building, district, m2, floors, rooms, beds?. Houses of the present
world register themselves. CITY writes blocks of flats and plots into the world file, format in docs/ECONOMY.md: `register_block`, `register_plot`.

For others
  starter_unit(who) -> dict|None     the own starter flat: {unit, building, bed, address}; the same one every time, freed by `release_starter`
  starter_pool() -> [building]       houses for newcomers while there are no flats; the rest is for sale
  can_build(who, building) -> str    '' or the reason why this plot is not his
  refusal(who, interact) -> str      §20.1: text for every `use` inside of a free house, '' = allowed
  can_view(building) -> bool         a free house at opening hours: the door opens without a key
  sign(building) -> dict|None        price sign at the house
C->S  {type:'estate', cmd:'list'|'card'|'buy'|'sell'|'offer'|'unoffer'|'live'|'undo', id, price?, furniture?, op?}
S->C  {type:'estate', items:[..], mine:[..]} · {type:'estate_card', ...} · {type:'estate_sign', id, sign}
Emits: property_sold(id, building, seller, buyer, price)
"""
from __future__ import annotations

import time
from typing import Any, Optional

from .ledger import DAY, TABLE, Result, Store, fail, is_int, is_player, money_text, norm, ok

P = TABLE["property"]
WEEK = 7 * DAY
UNDO_DAYS = 7
FREE_TEXT = "Дом свободен. Можно осмотреть, пользоваться можно после покупки"


class Estate:
    MSG = "estate"

    def __init__(self, eco: Any) -> None:
        self.eco, self.sim, self.bus = eco, eco.sim, eco.bus
        self.s = Store(eco, "estate", ("props", "held", "bills", "deals", "storage", "starter", "gov"))
        self.units: dict[str, dict] = {}
        self.at: dict[str, list[str]] = {}               # building -> units inside
        world = getattr(self.sim, "world", None) or {}
        lots = {l.get("houseId"): _area(l["poly"]) for l in world.get("lots", ()) if l.get("poly")}
        where = {l.get("houseId"): l.get("district") for l in world.get("lots", ())}
        self.here: set[str] = set()                      # districts that have something to buy or to live in
        self._offers: tuple[float, list] = (-1e9, [])
        types = {d["id"]: P["districtTypes"].get(d.get("type")) for d in world.get("districts", ())}      # district of the map -> district of the price list
        area: dict[str, Optional[str]] = {}
        for b in world.get("buildings", ()):
            area[b["id"]] = types.get(b.get("district") or where.get(b["id"]))
            if b.get("playerHome") or b.get("free") or b.get("governorHome"):     # `free`: the empty houses of the private sector
                floors = int(b.get("floors_count") or 2)
                self.register({"id": b["id"], "kind": "house", "building": b["id"], "district": area[b["id"]] or (b.get("district") if b.get("district") in P["districts"] else self._district(b["id"])),
                               "m2": round(float(b.get("w", 11)) * float(b.get("d", 9)) * floors), "floors": floors, "rooms": int(b.get("rooms_count") or 6),
                               "address": b.get("address", ""), "lot": round(lots.get(b["id"], 300))})
        self.tenants: dict[str, str] = {}                # starter flat -> player, from the rows of `starter`
        self.wish: dict[str, str] = {}                   # newcomer -> district he wants to live in, until he gets his flat
        self._quarter: dict[str, str] = {}
        self._pool: list[str] = []                       # starter flats in the order they are given out
        for b in world.get("blocks", ()):
            self.register_block({**b, "district": area.get(b["id"]) or b["district"]})
        for p in world.get("plots", ()):
            self.register_plot(p)
        eco.city.sellers["property"] = (self._deal, self._release)
        self._t = 0
        self.bus.on("building_state", self._on_building)
        self.bus.on("building_finished", self._on_finished)

    @staticmethod
    def _district(bid: str) -> str:
        return "east" if bid >= "house_43" else "new_quarter"

    def register(self, u: dict) -> None:
        self.units[u["id"]] = u
        self.here.add(u["district"])
        self._offers = (-1e9, [])
        self.at.setdefault(u["building"], [])
        if u["id"] not in self.at[u["building"]]:
            self.at[u["building"]].append(u["id"])

    def register_block(self, b: dict) -> list[str]:
        """A block of flats: {id, address, district, entrances, floors, perLanding: [type,..], starter?: share, skip?: [number,..]}. Flats are numbered as in real
        houses: entrance by entrance, floor by floor. The unit id `<block>/<number>` never changes, so more blocks can be added at any time.
        The numbers in `skip` are shops, not flats."""
        P["districts"][b["district"]]                    # an unknown district is an error of the map
        skip = {int(x) for x in b.get("skip", ())}
        out, n, share = [], 0, float(b.get("starter", P["starterShare"]))
        for e in range(1, int(b["entrances"]) + 1):
            for f in range(1, int(b["floors"]) + 1):
                for t in b["perLanding"]:
                    n += 1
                    if n in skip:
                        continue
                    ft, uid = P["flatTypes"][t], f"{b['id']}/{n}"
                    lo, hi = ft["m2"]
                    self.register({"id": uid, "kind": "flat", "building": b["id"], "district": b["district"], "type": t, "number": n, "entrance": e, "floor": f, "floors": 1,
                                   "m2": lo + (n * 7 + e * 3) % (hi - lo + 1), "rooms": ft["rooms"], "address": f"{b['address']}, кв. {n}", "beds": [f"{uid}/bed_main"]})
                    out.append(uid)
        small = [u for u in out if self.units[u]["type"] in ("studio", "one")]
        self._pool += small[:round(len(out) * share)]
        late = P.get("starterLast", ())                      # further than 250 m on foot to a shop, a canteen or a tram: given out when nothing else is left
        self._pool.sort(key=lambda u: self.units[u]["building"] in late)
        for r in self.s.rows("starter"):
            self.tenants[r["unit"]] = r["who"]
        return out

    def register_plot(self, p: dict) -> None:
        """An empty building plot: {id, building, address, district, lot (m2)}; `building` is the house_* that will stand there."""
        self.register({"id": p["id"], "kind": "plot", "building": p.get("building", p["id"]), "district": p["district"], "m2": 0, "floors": 0, "rooms": 0,
                       "lot": round(p["lot"]), "address": p.get("address", "")})

    # -- starter flats (§19, §22) --------------------------------------------------
    def quarter_of(self, building: str) -> str:
        """Name of the city district a building stands in (shared/world/index.json), "" = none."""
        if building not in self._quarter:
            b, name = (getattr(self.sim, "buildings", None) or {}).get(building) or {}, ""
            if b.get("x") is not None:
                x, z = float(b["x"]), float(b["z"])
                for d in (getattr(self.sim, "world", None) or {}).get("districts") or ():
                    p, odd = d.get("poly") or (), False
                    for (x1, z1), (x2, z2) in zip(p, p[-1:] + p[:-1]):
                        if (z1 > z) != (z2 > z) and x < (x2 - x1) * (z - z1) / (z2 - z1) + x1:
                            odd = not odd
                    if odd:
                        name = d["name"]
                        break
            self._quarter[building] = name
        return self._quarter[building]

    def start_quarters(self) -> list[dict]:
        """Districts where a newcomer can settle: {id, free, x, z}; the id is the name of the district on the map."""
        out: dict[str, list] = {}
        blds = getattr(self.sim, "buildings", None) or {}
        for u in self._pool:
            if u in self.tenants or self.s.get("props", u) or self.s.get("held", u):
                continue
            b = self.units[u]["building"]
            if q := self.quarter_of(b):
                row = out.setdefault(q, [0, 0.0, 0.0])
                row[0] += 1
                row[1] += float(blds[b]["x"])
                row[2] += float(blds[b]["z"])
        return [{"id": q, "free": n, "x": round(x / n), "z": round(z / n)} for q, (n, x, z) in sorted(out.items(), key=lambda i: -i[1][0])]

    def starter_unit(self, who: Any, near_building: Optional[str] = None) -> Optional[dict]:
        w = norm(who)
        r = self.s.get("starter", w)
        if r is None:
            free = [u for u in self._pool if u not in self.tenants and not self.s.get("props", u) and not self.s.get("held", u)]
            if not free:
                return None
            want = self.wish.pop(w, None)                     # the district he has chosen goes before the house of the friend who invited him
            uid = next((u for u in free if self.quarter_of(self.units[u]["building"]) == want), None) if want else None
            if uid is None and near_building:
                uid = next((u for u in free if self.units[u]["building"] == near_building), None)
                if uid is None:
                    blds = getattr(self.sim, "buildings", None) or {}
                    target = blds.get(near_building)
                    if target and target.get("x") is not None and target.get("z") is not None:
                        tx, tz = float(target["x"]), float(target["z"])
                        def _dist2(u: str) -> float:
                            tb = blds.get(self.units[u]["building"])
                            if not tb or tb.get("x") is None or tb.get("z") is None:
                                return 1e18
                            return (float(tb["x"]) - tx) ** 2 + (float(tb["z"]) - tz) ** 2
                        uid = min(free, key=_dist2)
            if uid is None:
                uid = free[0]
            r = {"who": w, "unit": uid, "t": round(self.eco.now())}
            self.s.put("starter", w, r)
        self.tenants[r["unit"]] = w
        u = self.units.get(r["unit"])
        return {"unit": r["unit"], "building": u["building"], "bed": u["beds"][0], "address": u["address"]} if u else None

    def release_starter(self, who: Any) -> None:
        r = self.s.get("starter", norm(who))
        if r:
            self.tenants.pop(r["unit"], None)
            self.s.drop("starter", norm(who))

    def free_starters(self) -> int:
        return sum(1 for u in self._pool if u not in self.tenants and not self.s.get("props", u))

    # -- state of a unit --------------------------------------------------------
    @property
    def homes(self) -> Any:
        return getattr(self.sim, "homes", None)

    def kind(self, uid: str) -> str:
        """A house that is not built (or was demolished) is sold as its plot."""
        u = self.units[uid]
        return "plot" if u["kind"] == "house" and not self._built(u["building"]) else u["kind"]

    def _state(self, building: str) -> str:
        m = getattr(self.sim, "mayor", None)
        if m is not None and hasattr(m, "state_of"):
            return m.state_of(building)
        return (getattr(self.sim, "building_states", None) or {}).get(building, "built")

    def _built(self, building: str) -> bool:
        return self._state(building) == "built"

    def owner(self, uid: str) -> Optional[str]:
        r = self.s.get("props", uid)
        return r["owner"] if r else None

    def owner_of(self, building: str) -> Optional[str]:
        """Owner of a house by its building id; a block of flats has no single owner."""
        return next((o for u in self.at.get(building, ()) if self.units[u]["kind"] != "flat" and (o := self.owner(u))), None)

    def _occupied(self) -> set[str]:
        """Buildings where somebody lives: one pass for a whole list instead of one a unit."""
        h = self.homes
        return set() if h is None else set(h.npc_home.values()) | {x.get("building") for x in h.homes.values() if x.get("bed")}

    def status(self, uid: str, occupied: Optional[set[str]] = None) -> str:
        """owned | listed | held (a purchase waits for the governor) | home (starter home of somebody) | works | free"""
        u, r = self.units[uid], self.s.get("props", uid)
        if self.s.get("held", uid):
            return "held"
        from .residence import reserved
        if reserved(self.sim, uid) and not r:
            return "home"
        if r:
            return "listed" if r.get("listing") else "owned"
        if self._state(u["building"]) not in ("built", "plot"):
            return "works"
        if u["kind"] == "flat":
            return "home" if uid in self._poolset() else "free"
        if u["building"] in occupied if occupied is not None else self.homes is not None and self.homes.residents_of(u["building"]):
            return "home"
        return "home" if not self._pool and u["building"] in P["starterPool"] and self._built(u["building"]) else "free"

    def _poolset(self) -> set[str]:
        """Starter flats are kept for newcomers and never sold."""
        if len(getattr(self, "_ps", ())) != len(self._pool):
            self._ps = set(self._pool)
        return self._ps

    def renovation(self, uid: str) -> int:
        """Coins in the present finish of the unit; repeated work replaces the old one and does not add up."""
        return sum(w["cost"] for w in ((self.eco.goods.s.get("reno", uid) or {}).get("works") or {}).values())

    def mine(self, who: Any) -> list[dict]:
        w = norm(who)
        return [r for r in self.s.rows("props") if r["owner"] == w]

    def value(self, uid: str) -> int:
        """Valuation: district, size, condition, renovation; never below the floor whatever the governor sets."""
        u, r = self.units[uid], self.s.get("props", uid)
        kind = self.kind(uid)
        k = P["districts"].get(u["district"], {}).get("k", 1.0) * self.eco.city.district_factor(u["district"])
        if kind == "plot":
            v = u.get("lot", u.get("m2", 300)) * P["plotPerM2"] * k
        else:
            cond = max(0.0, min(100.0, float(self.eco.condition.get(u["building"], 80)))) / 100
            v = u["m2"] * P["flatPerM2" if kind == "flat" else "housePerM2"] * k * (1 - P["conditionShare"] * (1 - cond))
        v += ((r or {}).get("spent", 0) + self.renovation(uid)) * 0.5
        return int(max(P["floorPrice"], round(v / P["roundTo"]) * P["roundTo"]))

    def buyback(self, uid: str) -> int:
        """The town pays a share of what the town once got: a change of district prices is no money machine."""
        r = self.s.get("props", uid)
        return int(P["buybackShare"] * min(self.value(uid), r["basis"] + r.get("spent", 0) + self.renovation(uid) * P["renoBuyback"])) if r else 0

    def price(self, uid: str) -> int:
        r = self.s.get("props", uid)
        return int(r["listing"]["price"]) if r and r.get("listing") else self.value(uid)

    # -- purchase ------------------------------------------------------------------
    def buy(self, who: Any, uid: Any, op: Optional[str] = None) -> Result:
        w = norm(who)
        if not isinstance(uid, str) or uid not in self.units:
            return fail("Такого объекта нет")

        def go() -> Result:
            st, r = self.status(uid), self.s.get("props", uid)
            if r and r["owner"] == w:
                return fail("Это уже ваше")
            from .residence import reserved
            if reserved(self.sim, uid):
                return fail("Это резиденция губернатора, она не продаётся")
            if st == "held":
                return fail("На этот дом уже подана заявка")
            if st not in ("free", "listed"):
                return fail("Этот дом не продаётся")
            own = len(self.mine(w)) + sum(1 for h in self.s.rows("held") if h["who"] == w and h["act"] == "buy")
            if own >= P["maxLivedIn"] + P["maxExtra"]:
                return fail(f"Можно владеть не больше чем {P['maxLivedIn'] + P['maxExtra']} домами и участками")
            price, seller = max(P["floorPrice"], self.price(uid)), r["owner"] if r else None
            if self.eco.balance(w) < price:
                return fail(f"Нужно {money_text(price)}")
            if seller and self.eco.free(w) < price:
                return fail("Стартовые монеты нельзя передать другому игроку")
            return self._ask(w, uid, "buy", price, {"seller": seller, "furniture": bool(r and r["listing"].get("furniture"))})
        return self.eco.run(op, "property", w, go)

    def sell(self, who: Any, uid: Any, op: Optional[str] = None) -> Result:
        """To the town at once (after the governor's answer)."""
        w = norm(who)

        def go() -> Result:
            why = self._not_sellable(w, uid)
            return fail(why) if why else self._ask(w, uid, "sell", 0, {"payout": self.buyback(uid)})
        return self.eco.run(op, "property", w, go)

    def _ask(self, w: str, uid: str, act: str, amount: int, data: dict) -> Result:
        u = self.units[uid]
        title = ("Покупка: " if act == "buy" else "Продажа городу: ") + self.title(uid)
        self.s.put("held", uid, {"id": uid, "who": w, "act": act})
        self._offers = (-1e9, [])
        return self.eco.city.request(w, "property", amount, title, {"unit": uid, "act": act, "building": u["building"], "value": self.value(uid), **data})

    def title(self, uid: str) -> str:
        u = self.units[uid]
        return {"plot": "участок", "house": "дом", "flat": "квартира"}[self.kind(uid)] + ", " + (u.get("address") or uid)

    def _not_sellable(self, w: str, uid: Any) -> str:
        r = self.s.get("props", uid) if isinstance(uid, str) else None
        from .residence import reserved
        if reserved(self.sim, uid):
            return "Резиденцию губернатора нельзя продать"
        if not r or r["owner"] != w:
            return "Продать можно только свой купленный дом"
        if self.s.get("held", uid):
            return "По этому дому уже ждёт ответа заявка"
        if self._state(self.units[uid]["building"]) not in ("built", "plot"):
            return "Сначала закончите стройку"
        days = (self.eco.now() - r["bought"]) / DAY
        if days < P["resaleCooldownDays"]:
            return f"Перепродать можно через {P['resaleCooldownDays']} дня после покупки"
        return "Сначала оплатите долг по счетам" if (self.s.get("bills", w) or {}).get("debt") else ""

    def offer(self, who: Any, uid: Any, price: Any, furniture: bool = True) -> Result:
        """For sale to other players at an own price."""
        w = norm(who)
        why = self._not_sellable(w, uid)
        if why:
            return fail(why)
        lo, hi = self.listing_range(uid)
        if not is_int(price, lo, hi):
            return fail(f"Цена может быть от {lo} до {money_text(hi, 'g')}")
        self.s.edit("props", uid, listing={"price": price, "furniture": furniture is True, "t": round(self.eco.now())})
        self._sign(uid)
        return ok(text=f"Выставлено на продажу за {money_text(price, 'a')}")

    def listing_range(self, uid: str) -> tuple[int, int]:
        v = self.value(uid)
        return max(P["floorPrice"], int(v * P["listingMin"])), int(v * P["listingMax"])

    def unoffer(self, who: Any, uid: Any) -> Result:
        r = self.s.get("props", uid) if isinstance(uid, str) else None
        if not r or r["owner"] != norm(who) or not r.get("listing"):
            return fail("Этот дом не выставлен")
        if self.s.get("held", uid):
            return fail("По этому дому уже ждёт ответа заявка")
        self.s.edit("props", uid, listing=None)
        self._sign(uid)
        return ok(text="Снято с продажи")

    def _release(self, app: dict) -> None:
        self.s.drop("held", app["data"]["unit"])
        self.eco.city._after(lambda: self._sign(app["data"]["unit"]))        # everybody sees that it waits no longer

    def _deal(self, app: dict) -> Result:
        """Coins, ownership and rights change together. Runs inside of an operation; the coins of a buyer lie in 'reserve'."""
        d, w, now = app["data"], app["who"], round(self.eco.now())
        uid, eco = d["unit"], self.eco
        r = self.s.get("props", uid)
        self._release(app)
        rate = eco.city.rate("deals")
        if d["act"] == "sell":
            if not r or r["owner"] != w:
                return fail("Дом уже не ваш")
            pay = min(d["payout"], self.buyback(uid))
            tax = int(pay * rate)
            eco.transfer("world", w, pay, "выкуп жилья городом")
            eco.transfer(w, "treasury", tax, "налог на сделки")
            self.s.drop("props", uid)
            self._record(uid, w, None, pay, tax, r, now)
            self._after(uid, w, None, pay)
            return ok(payout=pay - tax)
        seller, price = d["seller"], app["amount"]
        if (r["owner"] if r else None) != seller or (r and not r.get("listing")) or (not r and self.status(uid) != "free"):
            return fail("Дом уже продан")
        tax = int(price * rate)
        eco.transfer("reserve", "treasury", tax, "налог на сделки")
        if seller:
            eco.transfer("reserve", seller, price - tax, "продажа жилья")
            eco.money.tax(seller, tax)
        else:
            land = int(price * P["townSaleToBudget"])
            eco.transfer("reserve", "treasury", land, "продажа городского жилья")
            eco.transfer("reserve", "world", price - tax - land, "покупка жилья у города")
        lived = not any(x.get("lived") for x in self.mine(w)) and self.kind(uid) != "plot"
        if seller and not d["furniture"]:
            self._pack(uid, seller)
        self.s.put("props", uid, {"id": uid, "owner": w, "name": app["name"], "basis": r["basis"] if r else price, "spent": (r or {}).get("spent", 0),
                                  "bought": now, "lived": lived, "listing": None})
        self._record(uid, seller, w, price, tax, r, now)
        self._after(uid, seller, w, price)
        return ok(unit=uid, price=price)

    def _record(self, uid: str, a: Optional[str], b: Optional[str], price: int, tax: int, before: Optional[dict], now: int) -> None:
        v, n = self.value(uid), len(self.s.t["deals"]) + 1
        while self.s.get("deals", n):
            n += 1
        odd = bool(a and b and not P["suspiciousBelow"] <= price / v <= P["suspiciousAbove"])
        self.s.put("deals", n, {"id": n, "unit": uid, "from": a, "to": b, "price": price, "tax": tax, "value": v, "t": now, "odd": odd, "before": before})
        if odd:
            self.eco.city._after(lambda: self.eco.flag(b, "odd_property_price", [uid, price, v]))

    def _pack(self, uid: str, seller: str) -> None:
        """Bought furniture that is not sold with the house goes to the storage of the seller."""
        b = self.units[uid]["building"]
        extra = list((getattr(self.homes, "extra", None) or {}).get(b, ()))
        if extra:
            self.s.put("storage", seller, list(self.s.get("storage", seller, [])) + extra)
            self.eco.city._after(lambda: self.homes.extra.pop(b, None))

    def _after(self, uid: str, seller: Optional[str], buyer: Optional[str], price: int) -> None:
        def done() -> None:
            self.reconcile()
            self._sign(uid)
            if self.homes and self.kind(uid) != "plot":
                self.homes._plate_changed(uid if self.kind(uid) == "flat" else self.units[uid]["building"])       # everybody's door knows that it is no longer free
            self.bus.emit("property_sold", id=uid, building=self.units[uid]["building"], seller=seller, buyer=buyer, price=price)
            if seller and buyer:
                self.eco.toast(seller, f"Продано: {self.title(uid)}, {money_text(price)}", "success")
        self.eco.city._after(done)

    def undo(self, by: Any, n: Any) -> Result:
        """The governor takes a fraudulent deal back: coins and property return, both sides whole."""
        d = self.s.get("deals", n)
        if not self.eco.city.is_governor(by):
            return fail("Это может только губернатор")
        if not d or d.get("undone") or not d["to"]:
            return fail("Эту сделку отменить нельзя")
        if self.eco.now() - d["t"] > UNDO_DAYS * DAY or self.owner(d["unit"]) != d["to"] or self.s.get("held", d["unit"]):
            return fail("Сделка слишком старая или дом уже перепродан")

        def go() -> Result:
            net = d["price"] - d["tax"]
            if not self.eco.transfer(d["from"] or "world", "reserve", net, "отмена сделки"):
                return fail("У продавца уже нет этих монет")
            self.eco.transfer("treasury", "reserve", d["tax"], "отмена сделки")
            self.eco.transfer("reserve", d["to"], d["price"], "отмена сделки")
            self.s.put("props", d["unit"], {**d["before"], "listing": None} if d["before"] else None)
            self.s.edit("deals", n, undone=norm(by))
            self._after(d["unit"], d["to"], d["from"], 0)
            return ok(text="Сделка отменена")
        r = self.eco.run(f"undo:{n}", "property", d["to"], go)
        self.eco.city._log(by, "undo", f"сделка {n}: {'отменена' if r else r['error']}")
        return r

    def live(self, who: Any, uid: Any) -> Result:
        """Choose which of the own houses is the home."""
        w = norm(who)
        r = self.s.get("props", uid) if isinstance(uid, str) else None
        if not r or r["owner"] != w or self.kind(uid) == "plot":
            return fail("Жить можно только в своём построенном доме")
        from .residence import reserved, governor_no
        gov = governor_no(self.sim)
        if gov and norm(who) == f"p:{gov}" and not reserved(self.sim, uid):
            return fail("Губернатор живёт в резиденции")

        def go() -> Result:
            for x in self.mine(w):
                if bool(x.get("lived")) != (x["id"] == uid):
                    self.s.edit("props", x["id"], lived=x["id"] == uid)
            return ok(text="Теперь ваш дом здесь")
        out = self.eco.run(None, "property", w, go)
        self.reconcile()
        return out

    # -- homes.py follows the deeds --------------------------------------------------
    def starter_pool(self) -> list[str]:
        """Houses for newcomers until the flats of §19 exist; bought ones are never given away."""
        if self._pool:
            return []
        return [b for b in P["starterPool"] if self._built(b) and not any(self.s.get("props", u) or self.s.get("held", u) for u in self.at.get(b, ()))]

    def reconcile(self) -> None:
        h = self.homes
        if h is None:
            return
        from .residence import ensure
        ensure(self.sim)
        taken = {self.units[r["id"]]["building"] for r in self.s.rows("props") + self.s.rows("held") if r["id"] in self.units and self.units[r["id"]]["kind"] != "flat"}
        if any(b in taken for b in h.player_houses):
            h.player_houses[:] = [b for b in h.player_houses if b not in taken]
        lived = {r["owner"]: r["id"] for r in self.s.rows("props") if r.get("lived") and r["id"] in self.units and self.kind(r["id"]) != "plot"}
        for p, cur in list(h.homes.items()):
            w = "p:" + p
            uid = lived.pop(w, None)
            if uid:
                u = self.units[uid]
                bed = (u.get("beds") or [f"{u['building']}/bed_main"])[0]
                self.release_starter(w)
                if (cur.get("building") != u["building"] or u["kind"] == "flat" and cur.get("bed") != bed) and not cur.get("family"):
                    self._settle(p, u["building"], bed)
            elif cur.get("building") in taken and cur.get("bed") and not cur.get("family") and self.owner(cur["building"]) != w:
                self._starter(p)                         # sold: the town gives a starter home again
            elif self._pool and cur.get("building") == "pub_inn" and not cur.get("family") and self.starter_unit(w):
                self._starter(p)                         # flats have appeared: nobody has to live in the inn any more
            elif (own := self._unit_of_bed(cur.get("bed"))) and own not in self.tenants and self.owner(own) != w and not cur.get("family"):
                self._starter(p)
        for w, uid in lived.items():                      # an owner homes.py has not seen yet
            h.assign(w)
            self._settle(w[2:], self.units[uid]["building"], (self.units[uid].get("beds") or [f"{self.units[uid]['building']}/bed_main"])[0])

    def _unit_of_bed(self, bed: Any) -> Optional[str]:
        uid = str(bed or "").rsplit("/", 1)[0]
        return uid if uid in self.units and self.units[uid]["kind"] == "flat" else None

    def _starter(self, p: str) -> None:
        self.homes.homes[p]["bed"] = None
        s = self.starter_unit("p:" + p)
        self._settle(p, *((s["building"], s["bed"]) if s else self.homes._pick_bed()))

    def _settle(self, p: str, building: str, bed: str) -> None:
        h = self.homes
        cur = h.homes[p]
        old = cur.get("building")
        for k in ("own", "family"):
            cur.pop(k, None)
        cur.update(building=building, bed=bed)
        if old and old != building:
            self.bus.push("all", {"type": "home_owners", "buildingId": old, "names": h.owner_names(old)})
        h._announce(p)
        if self.eco._holder("p:" + p) is not None and not h._online(p):
            h.go_home_offline(p)

    def can_build(self, who: Any, building: str) -> str:
        r = self.s.get("props", building)
        if building in self.units and (not r or r["owner"] != norm(who)):
            return "Сначала купите этот участок" if not r else "Это чужой участок"
        return ""

    def add_spent(self, building: str, coins: int) -> None:
        """Permits and renovation paid by the owner raise the valuation (by half) and the town's buyback base."""
        if self.s.get("props", building):
            self.s.edit("props", building, spent=int(self.s.get("props", building).get("spent", 0) + max(0, coins)))

    def _on_building(self, id: str = "", state: str = "", **_: Any) -> None:
        r = self.s.get("props", id)
        if r and r.get("lived") and state in ("plot", "construction"):
            self.s.edit("props", id, lived=False, listing=None)
        if id in self.units:
            self._sign(id)

    def _on_finished(self, building: str = "", **_: Any) -> None:
        r = self.s.get("props", building)
        if r and not any(x.get("lived") for x in self.mine(r["owner"])):
            self.s.edit("props", building, lived=True)
            self.reconcile()

    # -- §20.1: look, do not touch -------------------------------------------------------
    def is_free(self, building: str) -> bool:
        us = self.at.get(building)
        return bool(us) and self.units[us[0]]["kind"] != "flat" and self._built(building) and all(not self.s.get("props", u) for u in us) and not (self.homes and self.homes.residents_of(building))

    def can_view(self, building: str) -> bool:
        return self.is_free(building) and 8 <= float(self.sim.clock.hour) < 22

    def refusal(self, who: Any, interact: Any) -> str:
        it = interact if isinstance(interact, dict) else self.eco._interact(str(interact)) or {}
        parts = str(it.get("id", "")).split("/")
        b, flat = it.get("b") or parts[0], it.get("unit") or "/".join(parts[:2])
        if flat in self.units and self.units[flat]["kind"] == "flat":
            return FREE_TEXT.replace("Дом свободен", "Квартира свободна") if is_player(who) and not self.s.get("props", flat) and flat not in self.tenants else ""
        return FREE_TEXT if is_player(who) and self.is_free(b) else ""

    def sign(self, uid: str, occupied: Optional[set[str]] = None) -> Optional[dict]:
        if uid not in self.units or (st := self.status(uid, occupied)) not in ("free", "listed", "held"):
            return None
        u = self.units[uid]
        return {"building": u["building"], "price": self.price(uid), "kind": self.kind(uid), "m2": u.get("lot") if self.kind(uid) == "plot" else u["m2"], "status": st}

    def signs(self) -> dict[str, dict]:
        """All price signs, for the welcome message."""
        occ = self._occupied()
        return {u: s for u in self.units if self.units[u]["kind"] != "flat" and (s := self.sign(u, occ))}

    def _sign(self, uid: str) -> None:
        self._offers = (-1e9, [])
        self.bus.push("all", {"type": "estate_sign", "id": uid, "building": self.units[uid]["building"], "sign": self.sign(uid)})

    # -- bills: real weeks, and none for people who are away ---------------------------------
    def tick(self, dh: float) -> None:
        self._t += 1
        if self._t % 20:
            return
        self.reconcile()
        now = self.eco.now()
        for r in self.s.rows("props"):
            if r.get("listing") and now - r["listing"]["t"] > P["listingDays"] * DAY and not self.s.get("held", r["id"]):
                self.s.edit("props", r["id"], listing=None)
        for k, b in list((getattr(self.sim, "players", None) or {}).items()):
            w = norm(k)
            row = self.s.get("bills", w)
            if row is None:
                self.s.put("bills", w, {"due": round(now + WEEK), "debt": 0})
            elif now >= row["due"]:
                self._bill(w, row, now, bool(getattr(b, "online", True)))

    def bill_of(self, who: Any) -> tuple[int, int]:
        """(utilities, property tax) a real week."""
        mine = self.mine(who)
        size = lambda r: self.units[r["id"]].get("lot", 300) if self.kind(r["id"]) == "plot" else self.units[r["id"]]["m2"]
        up = sum(max(5, int(size(r) * P["upkeepPerM2Week"][self.kind(r["id"])])) for r in mine)
        if not any(r.get("lived") for r in mine):
            up += P["starterUpkeepPerWeek"]
        return up, int(sum(self.value(r["id"]) for r in mine) * self.eco.city.rate("property"))

    def _bill(self, w: str, row: dict, now: float, online: bool) -> None:
        seen = ((self.homes.homes.get(w[2:]) if self.homes else None) or {}).get("seen", now)
        if not online and now - seen > WEEK:               # nothing is lost while a player is away
            self.s.put("bills", w, {**row, "due": round(now + DAY)})
            return
        up, tax = self.bill_of(w)
        week = up + tax
        total = week + row["debt"]
        pay = min(total, max(0, self.eco.balance(w)))

        def go() -> Result:
            self.eco.transfer(w, "treasury", min(pay, tax), "налог на имущество")
            self.eco.transfer(w, "treasury", pay - min(pay, tax), "коммунальные услуги")
            self.s.put("bills", w, {"due": round(row["due"] + WEEK if row["due"] + WEEK > now else now + WEEK), "debt": min(total - pay, 4 * week)})
            return ok()
        if self.eco.run(f"bill:{w}:{row['due']}", "bill", w, go) and total:
            self.eco.toast(w, f"Счёт за жильё: {money_text(pay)}" + (f", долг {total - pay}" if total > pay else ""), "info" if pay == total else "warn")

    # -- messages ---------------------------------------------------------------------------------
    def view(self, uid: str) -> dict:
        u, r = self.units[uid], self.s.get("props", uid)
        kind = self.kind(uid)
        return {"id": uid, "kind": kind, "building": u["building"], **self.eco.entrance(u["building"], f"door_entry~e{u['entrance']}f0" if u.get("entrance") else ""), "address": u.get("address", ""), "district": P["districts"].get(u["district"], {}).get("name", ""),
                "m2": u.get("lot") if kind == "plot" else u["m2"], "floors": u["floors"] if kind != "plot" else 0, "rooms": u["rooms"] if kind != "plot" else 0,
                "condition": round(self.eco.condition.get(u["building"], 80)), "price": self.price(uid), "value": self.value(uid), "status": self.status(uid),
                "seller": r["owner"] if r else None, "sellerName": self.eco.name_of(r["owner"]) if r else "Город", "furniture": bool(r and (r.get("listing") or {}).get("furniture"))}

    def _market(self) -> list[tuple]:
        """Everything on offer by price: (price, unit, kind, district). Thousands of flats, so it is kept for some seconds; deals and offers renew it."""
        now = time.monotonic()
        if now - self._offers[0] > 10:
            occ = self._occupied()
            self._offers = (now, sorted((self.price(u), u, self.kind(u), x["district"]) for u, x in self.units.items() if self.status(u, occ) in ("free", "listed", "held")))
        return self._offers[1]

    def list_msg(self, pid: Any, d: Optional[dict] = None) -> dict:
        """Offers by price, 40 a page; filters kind, district, max (coins) and page come from the client and are only compared."""
        w, d = norm(pid), d or {}
        top = d.get("max") if is_int(d.get("max"), 1) else None
        kind, area, ps = d.get("kind"), d.get("district"), self.s.t["props"]
        ids = [(p, u) for p, u, k, x in self._market() if (top is None or p <= top) and kind in (None, k) and area in (None, x) and (u not in ps or ps[u]["owner"] != w)]
        page = d.get("page") if is_int(d.get("page"), 0, 1000) else 0
        sale = [self.view(u) for _, u in ids[page * 40:page * 40 + 40]]
        mine = [{**self.view(r["id"]), "lived": bool(r.get("lived")), "buyback": self.buyback(r["id"]), "resaleAt": r["bought"] + P["resaleCooldownDays"] * DAY,
                 "listing": r.get("listing"), "rules": dict(zip(("min", "max"), self.listing_range(r["id"])))} for r in self.mine(w)]

        up, tax = self.bill_of(w)
        return {"type": "estate", "items": sale, "total": len(ids), "page": page, "mine": mine, "districts": [{"id": k, "name": v["name"]} for k, v in P["districts"].items() if k in self.here], "bill": {"utilities": up, "tax": tax, **(self.s.get("bills", w) or {})},
                "dealTax": self.eco.city.rate("deals"), "storage": self.s.get("storage", w, [])}

    def handle(self, pid: Any, d: dict) -> None:
        cmd, uid, op = d.get("cmd"), d.get("id"), d.get("op")
        key = f"estate:{norm(pid)}:{op[:40]}" if isinstance(op, str) and op else None
        if cmd == "list":
            return self.eco.tell(pid, self.list_msg(pid, d))
        if cmd == "deals" and self.eco.city.is_governor(pid):
            return self.eco.tell(pid, {"type": "estate_deals", "deals": [{k: v for k, v in x.items() if k != "before"} for x in self.s.rows("deals")][-100:]})
        if cmd == "undo":
            r = self.undo(pid, uid) if is_int(uid, 1) else fail("Такой сделки нет")
        elif not isinstance(uid, str) or uid not in self.units:
            r = fail("Такого объекта нет")
        elif cmd == "card":
            return self.eco.tell(pid, {"type": "estate_card", **self.view(uid)})
        else:
            r = {"buy": lambda: self.buy(pid, uid, key), "sell": lambda: self.sell(pid, uid, key), "live": lambda: self.live(pid, uid),
                 "offer": lambda: self.offer(pid, uid, d.get("price"), d.get("furniture") is not False),
                 "unoffer": lambda: self.unoffer(pid, uid)}.get(cmd if isinstance(cmd, str) else "", lambda: fail("Неизвестная команда"))()
        if r.get("dup"):
            return
        self.eco.toast(pid, r.get("text") or r.get("error") or "Готово", "good" if r else "warn")
        self.eco.tell(pid, self.list_msg(pid))


def _area(poly: list) -> float:
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(poly, poly[1:] + poly[:1]))) / 2
