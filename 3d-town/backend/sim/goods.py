"""What coins are saved for: furniture, renovation, garden, fashion collections, pets, vehicles, parties, named things, city projects.
Owner: ECON. Numbers and names: economy.json `goods`. Nothing here is needed to live well: every line is a wish, not a duty.

A good is named `<group>:<id>[:<tier>]`: 'furniture:sofa:premium', 'garden:gazebo', 'vehicles:bicycle', 'fashion:embroidery:shirt', 'events:picnic'.
For others
  price(gid) · owned(who) -> {gid: n} · has(who, gid) · take(who, gid) / put_back(who, gid)   BUILDER/FURN: place a piece in the room, store it again
  reno(unit) -> {work: tier}          BUILD/FURN: finish of the walls, floors... of a house or flat
  wardrobe(who) -> [{collection, piece, slot}]      CHAR/SERVER: pieces the player may wear
  projects() -> [...]                 CITY/PROPS: what the town built together
  `named` and `projects` belong to ECON: they stay switched off until PROPS shows them (a plaque with the name, the finished thing on its place)
  enable('furniture', 'vehicles:bicycle', ...)     a module that makes a thing really work calls it when it starts (Economy exists already). Whatever nobody
                                      has enabled is hidden and cannot be bought. A name is a group (also 'renovation', 'projects') or one good:
                                      '<group>:<id>', with all tiers or pieces. A paid order that is no longer live gives the coins back.
C->S {type:'goods', cmd:'list'|'buy'|'sell'|'renovate'|'donate'|'project'|'wish', ...}   wish: id = a good or 'estate:<unit>', null clears   S->C {type:'goods', ...} · {type:'goods_mine', ...}
Emits: good_bought(who,id,n,price) renovated(who,unit,work,tier) party(who,event) collection_done(who,id) project_done(id,donors)
"""
from __future__ import annotations

import json
import logging
from typing import Any, Optional

from .ledger import SHARED, TABLE, Result, Store, fail, is_int, money_text, norm, ok

T = TABLE["goods"]
NAMES = {k: v["name"] for k, v in json.loads((SHARED / "furnish.json").read_text(encoding="utf8"))["kinds"].items()}      # BUILDER names the furniture
PLAIN = ("garden", "vehicles", "pets", "named", "events")
SELLABLE = ("furniture", "garden", "vehicles")
WEEK = 7 * 86400
GROUPS = PLAIN + ("furniture", "renovation", "fashion", "projects")
NOT_YET = "Этого в городе пока нет"
log = logging.getLogger("3d-town")


class Goods:
    MSG = "goods"

    def __init__(self, eco: Any) -> None:
        self.eco, self.sim, self.bus = eco, eco.sim, eco.bus
        self.s = Store(eco, "goods", ("own", "reno", "sets", "last", "projects", "wish"))
        self.live: set[str] = set()
        eco.city.sellers["goods"] = (self._deal, lambda app: None)
        self.sets = {c["id"]: c for c in T["collections"]}

    # -- what really works in the world ------------------------------------------------
    def enable(self, *names: str) -> None:
        for x in names:
            g, _, i = str(x).partition(":")
            known = self.sets if g == "fashion" else T.get(g, {}) if g in GROUPS else {}
            if g in GROUPS and (not i or i in known):
                self.live.add(x)
            else:
                log.warning("goods.enable: no such good %r", x)

    def is_live(self, gid: str) -> bool:
        g, i = (gid.split(":") + [""])[:2]
        return g in self.live or f"{g}:{i}" in self.live

    # -- catalogue -------------------------------------------------------------------
    def parse(self, gid: Any) -> Optional[tuple[str, str, str]]:
        if not isinstance(gid, str) or len(gid) > 80:
            return None
        g, i, t = (gid.split(":") + ["", ""])[:3]
        if g == "furniture" and i in T["furniture"] and t in T["tiers"] or g in PLAIN and i in T[g] and not t:
            return g, i, t
        if g == "fashion" and i in self.sets and any(p["id"] == t for p in self.sets[i]["pieces"]):
            return g, i, t
        return None

    def base(self, gid: str) -> int:
        g, i, t = self.parse(gid) or ("", "", "")
        if g == "furniture":
            return round(T["furniture"][i] * T["tiers"][t]["k"])
        if g == "fashion":
            return next(p["price"] for p in self.sets[i]["pieces"] if p["id"] == t)
        return T[g][i]["price"]

    def _taxed(self, n: float) -> int:
        """A changed sales tax reaches the price, as in the shops."""
        return max(1, round(n * (1 + self.eco.city.rate("sales") - TABLE["taxes"]["sales"]["default"])))

    def price(self, gid: str) -> int:
        return self._taxed(self.base(gid))

    def title(self, gid: str) -> str:
        g, i, t = self.parse(gid) or ("", "", "")
        if g == "furniture":
            return f"{NAMES.get(i, i)} · {T['tiers'][t]['name']}"
        return next(p["name"] for p in self.sets[i]["pieces"] if p["id"] == t) if g == "fashion" else T[g][i]["name"]

    def fashion_now(self) -> list[str]:
        """Two collections are on sale, a new one comes every real week."""
        ids, w = list(self.sets), int(self.eco.now() // WEEK)
        return [ids[w % len(ids)], ids[(w + 1) % len(ids)]]

    # -- what a player has ----------------------------------------------------------------
    def owned(self, who: Any) -> dict[str, int]:
        return dict((self.s.get("own", norm(who)) or {}))

    def has(self, who: Any, gid: str) -> bool:
        return self.owned(who).get(gid, 0) > 0

    def _give(self, w: str, gid: str, n: int) -> None:
        own = self.owned(w)
        own[gid] = own.get(gid, 0) + n
        if own[gid] <= 0:
            del own[gid]
        self.s.put("own", w, own or None)

    def take(self, who: Any, gid: str) -> bool:
        """A piece leaves the storage to stand in the room; the module that places it saves where."""
        if not self.has(who, gid):
            return False
        self._give(norm(who), gid, -1)
        return True

    def put_back(self, who: Any, gid: str) -> None:
        if self.parse(gid):
            self._give(norm(who), gid, 1)

    def wardrobe(self, who: Any) -> list[dict]:
        return [{"collection": i, "piece": t, "slot": next(p["slot"] for p in self.sets[i]["pieces"] if p["id"] == t)}
                for g, i, t in (self.parse(k) or ("", "", "") for k in self.owned(who)) if g == "fashion"]

    def reno(self, unit: str) -> dict[str, str]:
        return {k: v["tier"] for k, v in ((self.s.get("reno", unit) or {}).get("works") or {}).items()}

    # -- buying -------------------------------------------------------------------------------
    def why_not(self, w: str, gid: Any, n: int = 1) -> str:
        p = self.parse(gid)
        if p is None:
            return "Такого товара нет"
        if not self.is_live(gid):
            return NOT_YET
        g, i, _ = p
        own = self.owned(w)
        if g == "furniture":
            return "Склад полон: сначала расставьте или продайте мебель" if sum(own.values()) + n > T["maxPieces"] else ""
        if g == "fashion":
            return "Эта вещь у вас уже есть" if gid in own or n != 1 else "" if i in self.fashion_now() else "Этой коллекции сейчас нет в продаже, она вернётся"
        if g == "events":
            last = (self.s.get("last", w) or {}).get(i, 0)
            return "Сначала отдохните от прошлого праздника" if self.eco.now() - last < T[g][i]["repeat"] * 3600 or n != 1 else ""
        return f"Больше {T[g][i]['max']} не нужно" if own.get(gid, 0) + n > T[g][i]["max"] else ""

    def buy(self, who: Any, gid: Any, n: Any = 1, op: Optional[str] = None) -> Result:
        w = norm(who)
        if not is_int(n, 1, 20):
            return fail("Неверное количество")
        why = self.why_not(w, gid, n)
        if why:
            return fail(why)
        return self._pay(w, self.price(gid) * n, self.title(gid) + (f" × {n}" if n > 1 else ""), {"act": "buy", "good": gid, "n": n}, op)

    def works_price(self, unit: str, work: str, tier: str) -> int:
        return self._taxed(self.eco.estate.units[unit]["m2"] * T["renovation"][work]["price"] * T["tiers"][tier]["k"])

    def renovate(self, who: Any, unit: Any, work: Any, tier: Any, op: Optional[str] = None) -> Result:
        """A new finish of the whole home; the size comes from the server's data."""
        w, e = norm(who), self.eco.estate
        if not all(isinstance(x, str) for x in (unit, work, tier)) or work not in T["renovation"] or tier not in T["tiers"] or unit not in e.units or e.kind(unit) == "plot":
            return fail("Такой работы нет")
        if not self.is_live(f"renovation:{work}"):
            return fail(NOT_YET)
        if e.owner(unit) != w and e.tenants.get(unit) != w:
            return fail("Ремонт можно делать только у себя дома")
        if T["renovation"][work].get("only", e.kind(unit)) != e.kind(unit):
            return fail("Для квартиры эта работа не нужна")
        if self.reno(unit).get(work) == tier:
            return fail("Это уже сделано")
        return self._pay(w, self.works_price(unit, work, tier), f"{T['renovation'][work]['name']}: {T['tiers'][tier]['name'].lower()}",
                         {"act": "reno", "unit": unit, "work": work, "tier": tier}, op)

    def _pay(self, w: str, cost: int, title: str, data: dict, op: Optional[str]) -> Result:
        def go() -> Result:
            if self.eco.balance(w) < cost:
                return fail(f"Нужно {money_text(cost)}")
            if self.eco.city.needs_approval({}, cost):
                return self.eco.city.request(w, "goods", cost, title, data)
            return self._deal({"who": w, "amount": cost, "data": data}, w)
        return self.eco.run(op, "goods", w, go)

    def _deal(self, app: dict, payer: str = "reserve") -> Result:
        w, cost, d = app["who"], app["amount"], app["data"]
        if d["act"] == "buy":
            why = self.why_not(w, d["good"], d["n"])
        else:
            e = self.eco.estate
            why = NOT_YET if not self.is_live(f"renovation:{d['work']}") else "" if w in (e.owner(d["unit"]), e.tenants.get(d["unit"])) else "Дом уже не ваш"
        if why:
            return fail(why)
        tax = int(cost * self.eco.city.rate("sales"))
        margin = int(cost * T["cityMargin"])                 # the shops, crews and halls belong to the city; the rest leaves the town
        if not all(self.eco.transfer(payer, to, n, why) for to, n, why in
                   (("treasury", tax, "налог с продаж"), ("treasury", margin, "доход городских мастерских"), ("world", cost - tax - margin, "дом, мода и отдых")) if n):
            return fail("Не хватает монет")
        if payer == "reserve":
            self.eco.money.tax(w, tax)
        if d["act"] == "reno":
            works = dict((self.s.get("reno", d["unit"]) or {}).get("works") or {})
            works[d["work"]] = {"tier": d["tier"], "cost": cost}
            self.s.put("reno", d["unit"], {"works": works})
            self.eco.emit("renovated", who=w, unit=d["unit"], work=d["work"], tier=d["tier"])
            return ok(price=cost, text=f"Готово. Ремонт обошёлся в {money_text(cost, 'a')}")
        g, i, _ = self.parse(d["good"])
        if g == "events":
            self.s.put("last", w, {**(self.s.get("last", w) or {}), i: round(self.eco.now())})
            self.eco._grow(w, 10, 2)
            self.eco.emit("party", who=w, event=i)
        else:
            self._give(w, d["good"], d["n"])
        if self.s.get("wish", w) == d["good"]:
            self.s.drop("wish", w)
        if g == "fashion":
            self._set_done(w, i)
        self.eco.emit("good_bought", who=w, id=d["good"], n=d["n"], price=cost)
        return ok(price=cost, text=f"Куплено за {money_text(cost, 'a')}")

    def _set_done(self, w: str, i: str) -> None:
        own, done = self.owned(w), self.s.get("sets", w) or []
        if i not in done and all(f"fashion:{i}:{p['id']}" in own for p in self.sets[i]["pieces"]):
            self.s.put("sets", w, done + [i])
            self.eco._grow(w, T["collectionBonus"]["xp"], T["collectionBonus"]["rep"])
            self.eco.emit("collection_done", who=w, id=i)
            self.eco.toast(w, f"Коллекция «{self.sets[i]['name']}» собрана!", "success")

    def sell(self, who: Any, gid: Any, op: Optional[str] = None) -> Result:
        w, p = norm(who), self.parse(gid)
        if p is None or p[0] not in SELLABLE or not self.has(w, gid):
            return fail("Это нельзя продать")

        def go() -> Result:
            n = max(1, int(self.base(gid) * T["resale"]))
            self._give(w, gid, -1)
            self.eco.transfer("world", w, n, "комиссионный магазин")
            return ok(price=n, text=f"Продано за {money_text(n, 'a')}")
        return self.eco.run(op, "goods", w, go)

    # -- «Коплю на…» -----------------------------------------------------------------------------
    def set_wish(self, who: Any, x: Any) -> Result:
        w = norm(who)
        if x is None:
            self.s.drop("wish", w)
            return ok()
        unit = x[7:] if isinstance(x, str) and x.startswith("estate:") else None
        if unit is None and self.parse(x) is None or unit is not None and unit not in self.eco.estate.units:
            return fail("Такого товара нет")
        if unit is None and not self.is_live(x):
            return fail(NOT_YET)
        self.s.put("wish", w, x)
        return ok()

    def wish(self, who: Any) -> Optional[str]:
        w = norm(who)
        x = self.s.get("wish", w)
        return x if x and (self.eco.estate.owner(x[7:]) != w if x.startswith("estate:") else self.parse(x) and self.is_live(x)) else None

    # -- the town builds together -----------------------------------------------------------------
    def projects(self) -> list[dict]:
        out = []
        for i, p in T["projects"].items():
            r = self.s.get("projects", i)
            if r:
                top = sorted(r["donors"].items(), key=lambda x: -x[1])[:10]
                out.append({"id": i, "name": p["name"], "goal": p["price"], "given": r["given"], "done": r.get("done"),
                            "donors": [{"who": k, "name": self.eco.name_of(k), "n": n} for k, n in top]})
        return out

    def start_project(self, by: Any, i: Any) -> Result:
        if not self.eco.city.is_governor(by):
            return fail("Это может только губернатор")
        if not isinstance(i, str) or i not in T["projects"] or self.s.get("projects", i):
            return fail("Такого проекта нет или он уже начат")
        if not self.is_live(f"projects:{i}"):
            return fail(NOT_YET)
        if sum(1 for r in self.s.rows("projects") if not r.get("done")) >= 2:
            return fail("Сначала закончите начатые проекты")
        self.s.put("projects", i, {"id": i, "given": 0, "donors": {}, "t": round(self.eco.now())})
        self.eco.city._log(by, "project", T["projects"][i]["name"])
        return ok(text=f"Начат сбор: {T['projects'][i]['name']}")

    def donate(self, who: Any, i: Any, n: Any, op: Optional[str] = None, budget: bool = False) -> Result:
        """Players give own coins; the governor may add coins of the budget."""
        w = norm(who)
        r = self.s.get("projects", i) if isinstance(i, str) else None
        if not r or r.get("done"):
            return fail("Сбор сейчас не идёт")
        if budget and not self.eco.city.is_governor(w):
            return fail("Это может только губернатор")
        if not is_int(n, T["donateMin"]):
            return fail(f"Не меньше {money_text(T['donateMin'], 'g')}")

        def go() -> Result:
            goal = T["projects"][i]["price"]
            row = self.s.get("projects", i)
            k = min(n, goal - row["given"])
            src = "treasury" if budget else w
            if self.eco.balance(src) - k < (TABLE["budget"]["reserve"] if budget else 0) or not self.eco.transfer(src, "world", k, "городские проекты"):
                return fail("В бюджете не хватает монет" if budget else "Не хватает монет")
            donors = {**row["donors"], src: row["donors"].get(src, 0) + k}
            row = {**row, "given": row["given"] + k, "donors": donors}
            if row["given"] >= goal:
                row["done"] = round(self.eco.now())
                self.eco.emit("project_done", id=i, donors=list(donors))
            self.s.put("projects", i, row)
            if not budget:
                self.eco._grow(w, 0, min(10, k // 100))
            return ok(amount=k, text=f"Спасибо! Собрано {row['given']} из {goal}")
        return self.eco.run(op, "goods", w, go)

    def tick(self, dh: float) -> None:
        return

    # -- messages -------------------------------------------------------------------------------------
    def list_msg(self) -> dict:
        plain = {g: [{"id": f"{g}:{i}", "name": v["name"], "price": self.price(f"{g}:{i}"), "max": v.get("max"), "prop": v.get("prop")} for i, v in T[g].items()] for g in PLAIN}
        now = self.fashion_now()
        return {"type": "goods", "live": sorted(self.live), "tiers": [{"id": k, **v} for k, v in T["tiers"].items()], "furniture": [{"id": k, "name": NAMES.get(k, k), "price": self._taxed(v)} for k, v in T["furniture"].items()], **plain,
                "renovation": [{"id": k, "name": v["name"], "perM2": v["price"], "only": v.get("only")} for k, v in T["renovation"].items()],
                "fashion": [{**self.sets[i], "until": (int(self.eco.now() // WEEK) + 1 + n) * WEEK} for n, i in enumerate(now)], "projects": self.projects()}

    def mine_msg(self, pid: Any) -> dict:
        w = norm(pid)
        units = [r["id"] for r in self.eco.estate.mine(w)] + [u for u, x in self.eco.estate.tenants.items() if x == w]
        return {"type": "goods_mine", "own": self.owned(w), "sets": self.s.get("sets", w) or [], "wish": self.wish(w), "reno": {u: self.reno(u) for u in units}}

    def handle(self, pid: Any, d: dict) -> None:
        cmd, raw = d.get("cmd"), d.get("op")
        op = f"goods:{norm(pid)}:{raw[:40]}" if isinstance(raw, str) and raw else None
        if cmd == "list":
            self.eco.tell(pid, self.list_msg())
            return self.eco.tell(pid, self.mine_msg(pid))
        if cmd == "wish":
            r = self.set_wish(pid, d.get("id"))
            if not r:
                self.eco.toast(pid, r["error"], "warn")
            return self.eco.tell(pid, self.mine_msg(pid))
        if cmd == "buy":
            r = self.buy(pid, d.get("id"), d.get("n", 1), op)
        elif cmd == "sell":
            r = self.sell(pid, d.get("id"), op)
        elif cmd == "renovate":
            r = self.renovate(pid, d.get("unit"), d.get("work"), d.get("tier"), op)
        elif cmd == "donate":
            r = self.donate(pid, d.get("id"), d.get("n"), op, d.get("budget") is True)
        elif cmd == "project":
            r = self.start_project(pid, d.get("id"))
        else:
            r = fail("Неизвестная команда")
        if not r.get("dup"):
            self.eco.toast(pid, r.get("text") or r.get("error") or "Готово", "good" if r else "warn")
            self.eco.tell(pid, self.mine_msg(pid))
