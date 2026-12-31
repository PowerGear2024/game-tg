"""Town economy: accounts, shops, wages, taxes, player jobs, cooking. Owner: QUEST.

Every coin moves through `transfer`. 'world' is the outside of the town (imports, exports, regional subsidy,
pensions) and may go negative, so the sum over all accounts is always 0 — see `audit()`.
Accounts: resident id ('anna', also 'n:anna'), player ('p:<pid>', or a bare pid), shop/building id, 'treasury', 'world'.
Residents and connected players keep the money on their body (`npc.money`, `PlayerBody.money`), the rest lives here.

For other modules:
  shop_view(shop_id) -> message `shop`          buy(who, shop, item, qty) / sell(...) -> Result (falsy on failure, ['error'])
  give(who,item,n) take(who,item,n) count(who,item) items_of(who)      cook(who, recipe_id, interact_id=None) -> Result
  station(interact_id) -> job|None      start_work(pid, interact_id) -> Result      stop_work(pid) -> Result
  reward(pid, money, xp, rep, items, payer)     inventory_msg(pid)
Emits: item_bought(who,shop,item,qty,price) item_sold cooked(who,recipe,item,qty) worked(who,building,station,minutes,pay)
       delivery(shop,items) wage_paid(who,amount)
"""
from __future__ import annotations

import json
import math
import random
from collections import deque
from pathlib import Path
from typing import Any, Iterable, Optional

ITEMS_FILE = Path(__file__).resolve().parents[2] / "shared" / "items.json"

# id: (name, age, house, work, gender) — fixed by the contract
RESIDENTS: dict[str, tuple[str, int, int, Optional[str], str]] = {}
for _row in """anna Анна 42 1 pub_clinic f|boris Борис 51 2 pub_police m|vera Вера 38 3 pub_school f|grigory Григорий 47 4 poi_site m
darya Дарья 26 5 pub_cafe f|egor Егор 33 6 pub_cafe m|alexander Александр 35 7 pub_garage m|mikhail Михаил 37 8 poi_pier m
zoya Зоя 68 9 - f|igor Игорь 45 10 pub_hall m|ksenia Ксения 31 11 pub_post f|maria Мария 29 12 pub_shop f|leonid Леонид 55 13 pub_farm m
nina Нина 49 14 pub_bakery f|oleg Олег 40 15 pub_garage m|polina Полина 27 16 pub_flowers f|roman Роман 30 17 pub_police m
svetlana Светлана 36 18 pub_clinic f|petr Пётр 64 19 - m|timur Тимур 28 20 poi_site m|ulyana Ульяна 24 21 poi_plaza f|fedor Фёдор 71 22 - m
khariton Харитон 58 23 poi_park m|tsvetana Цветана 34 24 pub_hall f|emma Эмма 44 25 pub_inn f|yulia Юлия 32 26 pub_farm f
yakov Яков 39 27 pub_post m|kirill Кирилл 22 28 pub_garage m|lidia Лидия 61 29 pub_bakery f|maxim Максим 25 30 poi_plaza m
sonya Соня 8 3 pub_school f|misha Миша 10 8 pub_school m|alisa Алиса 6 18 pub_school f|danila Данила 9 26 pub_school m|kolya Коля 11 4 pub_school m
artem Артём 15 10 pub_school m|liza Лиза 16 1 pub_school f|nikita Никита 14 14 pub_school m|varya Варя 17 13 pub_school f|tamara Тамара 66 22 - f
""".replace("\n", "|").strip("|").split("|"):
    _i, _n, _a, _h, _w, _g = _row.split()
    RESIDENTS[_i] = (_n, int(_a), int(_h), None if _w == "-" else _w, _g)

WAGE = {"anna": 20, "boris": 17, "vera": 15, "grigory": 17, "darya": 11, "egor": 14, "alexander": 16, "igor": 19, "ksenia": 12,
        "maria": 13, "leonid": 14, "nina": 14, "oleg": 14, "polina": 12, "roman": 15, "svetlana": 15, "timur": 15, "khariton": 12,
        "tsvetana": 12, "emma": 14, "yulia": 13, "yakov": 12, "kirill": 10, "lidia": 11, "maxim": 9, "ulyana": 10, "mikhail": 10}
PENSION = 75
SHOP_ACCOUNTS = ("pub_shop", "pub_cafe", "pub_bakery", "pub_flowers", "pub_garage", "pub_farm", "pub_inn", "market")

# player jobs: where -> (title, coins per game hour, anim, extra interact kinds that count as a work station there)
JOBS: dict[str, tuple[str, int, str, tuple[str, ...]]] = {
    "pub_shop": ("Помощник продавца", 13, "sell", ("cash_desk", "shop_shelf", "crate", "work", "sell")),
    "pub_cafe": ("Помощник на кухне", 13, "cook", ("stove", "counter", "coffee_machine", "kitchen_island", "cook", "work", "sell")),
    "pub_bakery": ("Подмастерье пекаря", 13, "cook", ("bakery_oven", "work_table", "bread_rack", "cook", "work", "sell")),
    "pub_flowers": ("Помощник флориста", 12, "water", ("planter_table", "flower_shelf", "counter", "water", "work", "sell")),
    "pub_garage": ("Ученик механика", 15, "repair", ("workbench", "car_lift", "tool_cabinet", "repair", "work")),
    "pub_farm": ("Работник фермы", 13, "dig", ("crop", "crop_row", "hay_bale", "planter_table", "harvest", "dig", "work", "chicken_coop")),
    "pub_post": ("Сортировщик писем", 12, "carry", ("sorting_table", "parcel_shelf", "work", "sort")),
    "pub_clinic": ("Санитар", 14, "examine", ("reception_desk", "medicine_cabinet", "examine", "work")),
    "pub_school": ("Помощник учителя", 13, "teach", ("teacher_desk", "blackboard", "teach", "work")),
    "pub_hall": ("Делопроизводитель", 14, "type", ("desk", "computer", "library_shelf", "work", "type")),
    "pub_inn": ("Помощник в гостинице", 12, "sweep", ("reception_desk", "counter", "work", "sweep")),
    "poi_site": ("Подсобник на стройке", 16, "hammer", ("build", "hammer", "work", "brick_pile", "plank_pile", "cement_mixer", "scaffold")),
    "poi_park": ("Помощник садовника", 12, "sweep", ("sweep", "water", "work", "rake")),
}
WHOLESALE = 0.55
SALES_TAX = 0.10
INCOME_TAX = 0.10
MAX_SHIFT_MIN = 480
WORK_R = 2.4


class Result(dict):
    """dict that is falsy when the action failed."""
    def __bool__(self) -> bool:
        return bool(self.get("ok"))


def ok(**k: Any) -> Result:
    return Result(ok=True, **k)


def fail(error: str, **k: Any) -> Result:
    return Result(ok=False, error=error, **k)


def norm(who: Any) -> str:
    """'n:anna'->'anna', 5->'p:5', '5'->'p:5'."""
    if isinstance(who, int):
        return f"p:{who}"
    w = str(who)
    if w.startswith("n:"):
        return w[2:]
    return f"p:{w}" if w.lstrip("-").isdigit() else w


def is_player(who: Any) -> bool:
    return norm(who).startswith("p:")


def player_body(sim: Any, who: Any) -> Any:
    k = norm(who)
    if not k.startswith("p:"):
        return None
    pl = getattr(sim, "players", None) or {}
    raw = k[2:]
    for key in (raw, k):
        if key in pl:
            return pl[key]
    try:
        return pl.get(int(raw))
    except ValueError:
        return None


def online(sim: Any) -> list[str]:
    """'p:<id>' of connected players; bodies of sleeping offline players are not counted."""
    return [norm(k) for k, b in (getattr(sim, "players", None) or {}).items() if getattr(b, "online", True)]


def npc_of(sim: Any, who: Any) -> Any:
    ns = getattr(sim, "npcs", None) or {}
    k = norm(who)
    if isinstance(ns, dict):
        return ns.get(k) or ns.get("n:" + k)
    return next((n for n in ns if n.id == k), None)


def all_npcs(sim: Any) -> Iterable[Any]:
    ns = getattr(sim, "npcs", None) or {}
    return list(ns.values()) if isinstance(ns, dict) else list(ns)


def now_h(sim: Any) -> float:
    return float(getattr(getattr(sim, "clock", None), "abs_hours", 0.0) or 0.0)


def building_of(body: Any) -> Optional[str]:
    loc = getattr(body, "location", None)
    if isinstance(loc, dict):
        return loc.get("building") or loc.get("b")
    if isinstance(loc, (list, tuple)):
        return loc[0] if loc else None
    return loc.split("/")[0] if isinstance(loc, str) else None


def activity_of(npc: Any) -> tuple[str, Any]:
    a = getattr(npc, "activity", None)
    if a is None:
        return "", None
    if isinstance(a, dict):
        return str(a.get("kind") or ""), a.get("until")
    return str(getattr(a, "kind", "") or ""), getattr(a, "until", None)


class Economy:
    def __init__(self, sim: Any, *_: Any, seed: int = 0, **__: Any) -> None:
        self.sim = sim
        self.bus = sim.bus
        data = json.loads(ITEMS_FILE.read_text(encoding="utf8"))
        self.items: dict[str, dict] = data["items"]
        self.recipes: dict[str, dict] = {r["id"]: r for r in data["recipes"]}
        self.shops: dict[str, dict] = data["shops"]
        self.rng = random.Random(seed or 7)
        self.stock = {s: dict(d["assort"]) for s, d in self.shops.items()}
        self.acc: dict[str, int] = {"world": 0, "treasury": 0}
        self.seen: dict[str, int] = {}              # last known money on bodies, to catch outside changes
        self.inv: dict[str, dict[str, int]] = {}    # residents' and offline players' things
        self.pantry: dict[str, int] = {}            # house -> meals in stock
        self.condition: dict[str, float] = {}       # house -> 0..100
        self.minutes: dict[str, float] = {}         # resident -> unpaid worked minutes
        self.idle: dict[str, float] = {}
        self.shifts: dict[str, dict] = {}           # player -> running shift
        self.worked_today: dict[str, float] = {}
        self.orders: list[dict] = []
        self.blocked: dict[str, float] = {}         # shop -> no deliveries until abs hour
        self.modifiers: dict[str, dict] = {}        # shop -> {'k':factor,'until':h}
        self.open_shops: dict[str, float] = {}      # event shops (market) -> open until
        self.log: deque = deque(maxlen=400)
        self.flows: dict[str, int] = {}
        self._visit: dict[str, Any] = {}
        self._last_shop: dict[str, float] = {}
        self._last_got: dict[str, list[str]] = {}
        self._dirty: set[str] = set()
        self._t = 0.0
        self._last_h: Optional[float] = None
        for s in SHOP_ACCOUNTS:
            self.acc[s] = 0
            self.transfer("world", s, 1500, "стартовый капитал")
        self.transfer("world", "treasury", 6000, "стартовый бюджет")
        for b in (getattr(sim, "world", None) or {}).get("buildings", ()):
            self.condition[b["id"]] = float(b.get("condition", 80))
        self._scan_bodies()

    # -- accounts ----------------------------------------------------------
    def _holder(self, who: str) -> Any:
        b = player_body(self.sim, who) if who.startswith("p:") else npc_of(self.sim, who) if who in RESIDENTS else None
        return b if b is not None and hasattr(b, "money") else None

    def balance(self, who: Any) -> int:
        w = norm(who)
        h = self._holder(w)
        return int(h.money or 0) if h is not None else int(self.acc.get(w, 0))

    def _add(self, w: str, d: int) -> None:
        h = self._holder(w)
        if h is None:
            self.acc[w] = self.acc.get(w, 0) + d
            return
        self._observe(w, h)
        h.money = int(h.money or 0) + d
        self.seen[w] = h.money
        if w.startswith("p:"):
            self._dirty.add(w)

    def _observe(self, w: str, h: Any) -> None:
        """Money changed or arrived outside of `transfer` (login, death, another module): book it against 'world'."""
        m = int(h.money or 0)
        old = self.seen.get(w, 0)
        if m != old:
            self.acc["world"] -= m - old
            self.seen[w] = m
            self._note("world", w, m - old, "внешнее изменение")

    def _scan_bodies(self) -> None:
        live = set()
        for n in all_npcs(self.sim):
            if n.id in RESIDENTS and hasattr(n, "money"):
                live.add(n.id)
                self._merge(n.id, n)
        for k, b in list((getattr(self.sim, "players", None) or {}).items()):
            w = norm(k)
            live.add(w)
            self._merge(w, b)
        for w in [w for w in self.seen if w not in live]:
            m = self.seen.pop(w)
            self.acc["world"] += m
            self.shifts.pop(w, None)

    def _merge(self, w: str, b: Any) -> None:
        self._observe(w, b)
        pend = self.acc.pop(w, 0)
        if pend:
            b.money = int(b.money or 0) + pend
            self.seen[w] = b.money
            self._dirty.add(w)
        if w.startswith("p:"):
            for it, n in self.inv.pop(w, {}).items():
                self.give(w, it, n)

    def transfer(self, a: Any, b: Any, amount: float, why: str = "") -> bool:
        a, b, n = norm(a), norm(b), int(round(amount))
        if n < 0:
            return False
        if n == 0 or a == b:
            return True
        if a != "world" and self.balance(a) < n:
            if a != "treasury":
                return False
            need = max(n - self.balance(a), 1500)
            self._add("world", -need)
            self._add("treasury", need)
            self._note("world", "treasury", need, "дотация региона")
        self._add(a, -n)
        self._add(b, n)
        self._note(a, b, n, why)
        return True

    def _note(self, a: str, b: str, n: int, why: str) -> None:
        self.log.append({"t": round(now_h(self.sim), 2), "from": a, "to": b, "amount": n, "why": why})
        self.flows[why] = self.flows.get(why, 0) + n

    def audit(self) -> int:
        """Sum of everything, 0 when no coin appeared or vanished unaccounted."""
        self._scan_bodies()
        return sum(self.acc.values()) + sum(self.seen.values())

    # -- things ------------------------------------------------------------
    def items_of(self, who: Any) -> dict[str, int]:
        w = norm(who)
        b = player_body(self.sim, w)
        if b is not None:
            if getattr(b, "items", None) is None:
                b.items = {}
            return b.items
        return self.inv.setdefault(w, {})

    def count(self, who: Any, item: str) -> int:
        return int(self.items_of(who).get(item, 0))

    def give(self, who: Any, item: str, n: int = 1, why: str = "") -> None:
        if item not in self.items or n <= 0:
            return
        d = self.items_of(who)
        d[item] = int(d.get(item, 0)) + int(n)
        self._dirty.add(norm(who))

    def take(self, who: Any, item: str, n: int = 1, why: str = "") -> bool:
        d = self.items_of(who)
        if d.get(item, 0) < n:
            return False
        d[item] -= n
        if d[item] <= 0:
            del d[item]
        self._dirty.add(norm(who))
        return True

    def inventory_msg(self, who: Any) -> dict:
        b = player_body(self.sim, who)
        g = lambda k, d=0: getattr(b, k, d) if b is not None else d
        return {"type": "inventory", "money": self.balance(who), "xp": g("xp"), "level": g("level", 1), "rep": g("rep"),
                "items": dict(self.items_of(who))}

    def reward(self, who: Any, money: int = 0, xp: int = 0, rep: int = 0, items: Optional[dict] = None,
               payer: str = "treasury", why: str = "награда") -> None:
        w = norm(who)
        if money > 0:
            if not self.transfer(payer, w, money, why):
                self.transfer("treasury", w, money, why)
        for it, n in (items or {}).items():
            self.give(w, it, n, why)
        b = player_body(self.sim, w)
        if b is not None:
            b.xp = int(getattr(b, "xp", 0) or 0) + xp
            b.rep = int(getattr(b, "rep", 0) or 0) + rep
            old = int(getattr(b, "level", 1) or 1)
            b.level = max(old, 1 + b.xp // 100) if xp >= 0 else 1 + max(0, b.xp) // 100
            if b.level > old:
                self.bus.push(("player", w), {"type": "toast", "text": f"Новый уровень: {b.level}!", "kind": "success"})
            self._dirty.add(w)

    # -- shops -------------------------------------------------------------
    def is_open(self, shop: str) -> bool:
        s = self.shops.get(shop)
        if not s:
            return False
        if "event" in s:
            return self.open_shops.get(shop, -1) > now_h(self.sim)
        a, b = s["open"]
        h = float(getattr(self.sim.clock, "hour", now_h(self.sim) % 24))
        return (a <= 0 and b >= 24) or a <= h < b

    def price(self, shop: str, item: str) -> int:
        base = self.items[item]["price"]
        target = max(1, self.shops[shop]["assort"].get(item, 1))
        ratio = min(1.0, self.stock[shop].get(item, 0) / target)
        m = self.modifiers.get(shop)
        k = m["k"] if m and m["until"] > now_h(self.sim) else 1.0
        return max(1, int(round(base * (1.35 - 0.4 * ratio) * k)))

    def shop_view(self, shop: str) -> dict:
        s = self.shops[shop]
        return {"type": "shop", "id": shop, "name": s["name"], "open": self.is_open(shop), "items": [
            {"id": i, "name": self.items[i]["name"], "icon": self.items[i]["icon"], "price": self.price(shop, i),
             "stock": self.stock[shop].get(i, 0)} for i in s["assort"]]}

    def shop_for(self, item: str, only_open: bool = False, n: int = 1) -> Optional[str]:
        """Cheapest shop that has the item, one with at least `n` pieces first."""
        c = [s for s in self.shops if self.stock[s].get(item, 0) > 0 and (self.is_open(s) if only_open or "event" in self.shops[s] else True)]
        return min(c, key=lambda s: (self.stock[s][item] < n, self.price(s, item))) if c else None

    def buy(self, who: Any, shop: str, item: str, qty: int = 1) -> Result:
        try:
            qty = int(qty)
        except (TypeError, ValueError):
            return fail("Неверное количество")
        if shop not in self.shops or item not in self.shops[shop]["assort"]:
            return fail("Здесь такого не продают")
        if not 1 <= qty <= 99:
            return fail("Неверное количество")
        if not self.is_open(shop):
            return fail("Сейчас закрыто")
        if self.stock[shop].get(item, 0) < qty:
            return fail("Закончилось, привезут позже")
        cost = sum_price = 0
        for _ in range(qty):                      # the price climbs while the shelf empties
            sum_price += self.price(shop, item)
            self.stock[shop][item] -= 1
        cost = sum_price
        if not self.transfer(who, shop, cost, "покупка"):
            self.stock[shop][item] += qty
            return fail("Не хватает монет")
        self.transfer(shop, "treasury", cost * SALES_TAX, "налог с продаж")
        self.give(who, item, qty)
        w = norm(who)
        self.bus.emit("item_bought", who=w if w.startswith("p:") else "n:" + w, shop=shop, item=item, qty=qty, price=cost)
        return ok(item=item, qty=qty, price=cost, balance=self.balance(who))

    def accepts(self, shop: str, item: str) -> bool:
        s = self.shops.get(shop)
        return bool(s) and (item in s["assort"] or (item == "fish_raw" and shop in ("pub_cafe", "pub_shop")) or
                            (self.items.get(item, {}).get("veg") and shop in ("pub_shop", "pub_cafe")) or
                            (item in ("berries", "mushroom", "herbs") and shop in ("pub_shop", "pub_cafe", "pub_farm")))

    def sell(self, who: Any, shop: str, item: str, qty: int = 1) -> Result:
        qty = int(qty)
        if qty < 1 or not self.accepts(shop, item):
            return fail("Здесь это не купят")
        if not self.is_open(shop):
            return fail("Сейчас закрыто")
        if self.count(who, item) < qty:
            return fail("У вас столько нет")
        cost = int(max(1, self.items[item]["price"] * WHOLESALE) * qty)
        if not self.transfer(shop, who, cost, "скупка"):
            return fail("В кассе нет денег")
        self.take(who, item, qty)
        self.stock[shop][item] = self.stock[shop].get(item, 0) + qty
        self.bus.emit("item_sold", who=norm(who), shop=shop, item=item, qty=qty, price=cost)
        return ok(price=cost)

    def add_stock(self, shop: str, item: str, qty: int) -> None:
        self.stock[shop][item] = self.stock[shop].get(item, 0) + qty

    # -- cooking -----------------------------------------------------------
    def cookable(self, who: Any, station: Optional[str] = None) -> list[dict]:
        out = []
        for r in self.recipes.values():
            if station and r["station"] != "table" and r["station"] != station:
                continue
            miss = {i: n - self.count(who, i) for i, n in r["ingredients"].items() if self.count(who, i) < n}
            q = getattr(self.sim, "quests", None)
            locked = bool(r.get("unlock")) and not (q and q.unlocked(who, r["unlock"]))
            out.append({**r, "missing": miss, "locked": locked, "can": not miss and not locked})
        return sorted(out, key=lambda r: (not r["can"], r["locked"], len(r["missing"])))

    def cook(self, who: Any, recipe: str, interact_id: Optional[str] = None) -> Result:
        r = self.recipes.get(recipe)
        if not r:
            return fail("Неизвестный рецепт")
        q = getattr(self.sim, "quests", None)
        if r.get("unlock") and not (q and q.unlocked(who, r["unlock"])):
            return fail("Вы ещё не знаете этот рецепт")
        miss = [self.items[i]["name"] for i, n in r["ingredients"].items() if self.count(who, i) < n]
        if miss:
            return fail("Не хватает: " + ", ".join(miss).lower())
        for i, n in r["ingredients"].items():
            self.take(who, i, n)
        self.give(who, r["result"], r["qty"])
        self.reward(who, xp=4)
        self.bus.emit("cooked", who=norm(who), recipe=recipe, item=r["result"], qty=r["qty"], minutes=r["minutes"])
        return ok(item=r["result"], qty=r["qty"], minutes=r["minutes"], name=r["name"])

    # -- player jobs -------------------------------------------------------
    def _interact(self, iid: str) -> Optional[dict]:
        sl = getattr(self.sim, "slots", None)
        return sl.interact(iid) if sl is not None and hasattr(sl, "interact") else None

    def station(self, iid: str) -> Optional[dict]:
        """The job offered at this interact, or None."""
        it = self._interact(iid)
        if not it:
            return None
        where = it.get("b")
        if where is None:
            where = next((p["id"] for p in self.sim.world.get("pois", ()) if p["id"] in ("poi_site", "poi_park", "poi_field")
                          and math.hypot(p["x"] - it["x"], p["z"] - it["z"]) <= p.get("r", 8) + 4), None)
            where = "pub_farm" if where == "poi_field" else where
        j = JOBS.get(where or "")
        if not j:
            return None
        tags = it.get("tags") or ()
        if it["kind"] not in j[3] and "work" not in tags and not any(it["kind"].startswith(k) for k in j[3]):
            return None
        return {"building": where, "title": j[0], "wage": j[1], "anim": j[2], "station": iid, "x": it["x"], "z": it["z"], "y": it["y"]}

    def start_work(self, pid: Any, iid: str) -> Result:
        w = norm(pid)
        st = self.station(iid)
        b = player_body(self.sim, w)
        if not st or b is None:
            return fail("Здесь нет работы")
        if w in self.shifts:
            return fail("Вы уже на смене")
        if self.worked_today.get(w, 0) >= MAX_SHIFT_MIN:
            return fail("На сегодня хватит: вы отработали полный день")
        h = float(self.sim.clock.hour)
        if st["building"] not in ("pub_clinic", "pub_inn") and not 6 <= h < 22:
            return fail("Смены идут с 6 до 22")
        if math.hypot(b.x - st["x"], b.z - st["z"]) > WORK_R:
            return fail("Подойдите ближе к рабочему месту")
        self.shifts[w] = {**st, "min": 0.0}
        self.bus.emit("work_started", who=w, building=st["building"], station=iid)
        return ok(**{k: st[k] for k in ("title", "wage", "anim", "building")})

    def stop_work(self, pid: Any) -> Result:
        w = norm(pid)
        s = self.shifts.pop(w, None)
        if not s:
            return fail("Вы не на смене")
        q = getattr(self.sim, "quests", None)
        skill = 1.2 if q and q.unlocked(w, "skill_" + s["building"].split("_")[1]) else 1.0
        pay = int(round(s["min"] / 60 * s["wage"] * skill))
        emp = self._employer(s["building"])
        if pay and not self.transfer(emp, w, pay, "смена игрока"):
            self.transfer("treasury", w, pay, "смена игрока")
        self.reward(w, xp=int(s["min"] // 15))
        if s["building"] == "pub_farm":
            for i in ("carrot", "potato", "tomato"):
                self.add_stock("pub_farm", i, int(s["min"] // 30))
        self.bus.emit("worked", who=w, building=s["building"], station=s["station"], minutes=round(s["min"], 1), pay=pay, final=True)
        if s["min"] >= 1:
            self.bus.push(("player", w), {"type": "toast", "text": f"Смена окончена: {int(s['min'])} мин, заработано {pay} монет", "kind": "success"})
        return ok(minutes=s["min"], pay=pay)

    def _tick_shifts(self, dh: float) -> None:
        for w, s in list(self.shifts.items()):
            b = player_body(self.sim, w)
            if b is None:
                self.stop_work(w)
                continue
            if math.hypot(b.x - s["x"], b.z - s["z"]) > WORK_R:
                self.stop_work(w)
                continue
            m = dh * 60
            before = int(s["min"] // 10)
            s["min"] += m
            self.worked_today[w] = self.worked_today.get(w, 0) + m
            if int(s["min"] // 10) > before:
                self.bus.emit("work_progress", who=w, building=s["building"], station=s["station"], minutes=s["min"])
            if self.worked_today[w] >= MAX_SHIFT_MIN:
                self.stop_work(w)

    def _employer(self, where: Optional[str]) -> str:
        return where if where in SHOP_ACCOUNTS else "treasury"

    # -- time --------------------------------------------------------------
    def tick(self, dt: float) -> None:
        self._t += dt
        if self._t < 0.5:
            self._flush()
            return
        self._t = 0.0
        h = now_h(self.sim)
        if self._last_h is None or h < self._last_h:
            self._last_h = h
        dh = min(h - self._last_h, 48.0)
        self._scan_bodies()
        if dh > 0:
            self._tick_shifts(dh)
            self._residents(dh)
            for hh in range(math.floor(self._last_h) + 1, math.floor(h) + 1):
                self._hour(hh)
            self._last_h = h
        self._arrivals(h)
        self._flush()

    def _flush(self) -> None:
        for w in self._dirty:
            if w.startswith("p:") and player_body(self.sim, w) is not None:
                self.bus.push(("player", w), self.inventory_msg(w))
        self._dirty.clear()

    def _residents(self, dh: float) -> None:
        for n in all_npcs(self.sim):
            if n.id not in RESIDENTS:
                continue
            kind, until = activity_of(n)
            if n.id in WAGE and kind.startswith("work"):
                self.minutes[n.id] = self.minutes.get(n.id, 0) + dh * 60
                self.idle[n.id] = 0
            elif self.minutes.get(n.id, 0) > 0:
                self.idle[n.id] = self.idle.get(n.id, 0) + dh
                if self.idle[n.id] > 1.6:         # longer than a lunch break: the shift is over
                    self.pay_wage(n.id)
            b = building_of(n)
            if b in self.shops and (kind.startswith(("shop", "buy", "eat", "drink", "cafe"))):
                key = (kind, until)
                if self._visit.get(n.id) != key:
                    self._visit[n.id] = key
                    self.visit(n.id, b)
            elif b not in self.shops:
                self._visit.pop(n.id, None)

    def pay_wage(self, nid: str) -> int:
        m = self.minutes.pop(nid, 0)
        self.idle.pop(nid, None)
        gross = int(round(min(m, 600) / 60 * WAGE.get(nid, 0)))
        if gross <= 0:
            return 0
        emp = self._employer(RESIDENTS[nid][3])
        if nid in ("mikhail", "ulyana"):          # self-employed: sell to visitors from outside
            emp = "world"
        if not self.transfer(emp, nid, gross, "зарплата"):
            self.transfer("treasury", nid, gross, "зарплата")
        self.transfer(nid, "treasury", gross * INCOME_TAX, "подоходный налог")
        self.bus.emit("wage_paid", who="n:" + nid, amount=gross)
        return gross

    # -- residents' purchases ------------------------------------------------
    def visit(self, nid: str, shop: str) -> list[str]:
        """A resident stands in a shop: buy what the household really lacks."""
        nid = norm(nid)
        if now_h(self.sim) - self._last_shop.get(nid, -99) < 0.4:
            return self._last_got.get(nid, [])        # already served during this visit
        if not self.is_open(shop) or nid not in RESIDENTS:
            return []
        got: list[str] = []
        budget = self.balance(nid) * 0.4
        house = f"house_{RESIDENTS[nid][2]:02d}"
        meals_only = shop in ("pub_cafe", "market")
        want = [i for i in self.shops[shop]["assort"] if self.items[i]["kind"] in ("food", "drink") and self.stock[shop].get(i, 0) > 0
                and not self.items[i].get("medicine")]
        self.rng.shuffle(want)
        if meals_only:
            foods = [i for i in want if self.items[i]["kind"] == "food"][:1] + [i for i in want if self.items[i]["kind"] == "drink"][:1]
            limit = 2
        elif shop in ("pub_shop", "pub_bakery", "pub_farm"):
            foods, limit = want, max(0, min(6, 8 - self.pantry.get(house, 0)))
        else:
            foods, limit = [], 0
        for i in foods:
            if len(got) >= limit:
                break
            p = self.price(shop, i)
            if p <= budget and self.buy(nid, shop, i, 1):
                budget -= p
                got.append(i)
                self.take(nid, i, 1)
                if not meals_only:
                    self.pantry[house] = self.pantry.get(house, 0) + 1
        # wealth is spent on the home, the wardrobe and small joys
        if self.balance(nid) > 350 and self.rng.random() < 0.3:
            extra = [i for i in self.shops[shop]["assort"] if self.items[i]["kind"] in ("furniture", "clothes", "gift")
                     and self.stock[shop].get(i, 0) > 0 and self.price(shop, i) < self.balance(nid) * 0.35]
            if extra:
                i = self.rng.choice(extra)
                if self.buy(nid, shop, i, 1):
                    got.append(i)
                    if self.items[i]["kind"] == "furniture":
                        self.condition[house] = min(100.0, self.condition.get(house, 80) + 1)
        self._last_shop[nid], self._last_got[nid] = now_h(self.sim), got
        return got

    def _hour(self, hh: int) -> None:
        h, day = hh % 24, hh // 24
        if h == 5:
            self._farm()
        if h in (7, 14):
            self._order(hh)
        if h == 19:
            self._household_orders(hh)
        if h == 23:
            self._night(day)
        if h == 0:
            self.worked_today.clear()

    def _farm(self) -> None:
        """Crops, eggs and milk grown overnight; seeds and fodder are bought outside."""
        season = str(getattr(self.sim.clock, "season", "summer"))
        k = {"winter": 0.35, "spring": 0.6, "autumn": 0.9}.get(season, 0.75)
        cost = 0
        for i, t in self.shops["pub_farm"]["assort"].items():
            if i in ("seeds", "rod"):
                continue
            add = min(int(t * k), max(0, int(t * 1.5) - self.stock["pub_farm"].get(i, 0)))
            if add:
                self.add_stock("pub_farm", i, add)
                cost += add * self.items[i]["price"] * 0.12
        self.transfer("pub_farm", "world", min(cost, self.balance("pub_farm")), "корма и семена")

    def _order(self, hh: int) -> None:
        for s, d in self.shops.items():
            if "event" in d:
                continue
            lines: dict[str, int] = {}
            for i, t in d["assort"].items():
                pend = sum(o["items"].get(i, 0) for o in self.orders if o["shop"] == s)
                lack = t - self.stock[s].get(i, 0) - pend
                if lack <= 0 or lack < t * 0.25 or (s == "pub_farm" and i not in ("seeds", "rod")):
                    continue
                sup = d["suppliers"].get(i, "world")
                own = s == "pub_bakery" and self.items[i]["kind"] == "food" or s == "pub_cafe" and "cook" in self.items[i]
                if sup != "world":
                    lack = min(lack, self.stock[sup].get(i, 0) // 2)
                unit = self.items[i]["price"] * (0.35 if own else WHOLESALE)
                bal = self.balance(s)
                if bal < 200:
                    if self.balance("treasury") > 800:
                        self.transfer("treasury", s, 400, "заём магазину")
                        bal = self.balance(s)
                lack = min(lack, int(bal * 0.8 // max(unit, 1)))
                if lack <= 0:
                    continue
                self.transfer(s, sup, unit * lack, "закупка сырья" if own else "закупка товара")
                if sup != "world":
                    self.stock[sup][i] -= lack
                lines[i] = lack
            if lines:
                self.orders.append({"shop": s, "items": lines, "eta": hh + 1.0})

    def _arrivals(self, h: float) -> None:
        for o in list(self.orders):
            if h >= o["eta"] and self.blocked.get(o["shop"], -1) <= h:
                self.orders.remove(o)
                for i, n in o["items"].items():
                    self.add_stock(o["shop"], i, n)
                self.bus.emit("delivery", shop=o["shop"], items=dict(o["items"]))

    def block_delivery(self, shop: str, until: float) -> None:
        self.blocked[shop] = until

    def deliver_now(self, shop: str) -> None:
        self.blocked.pop(shop, None)
        for o in self.orders:
            if o["shop"] == shop:
                o["eta"] = now_h(self.sim)
        self._arrivals(now_h(self.sim))

    def _household_orders(self, hh: int) -> None:
        """Families that did not get to the shop today phone in an order; the courier brings it."""
        for house in range(1, 31):
            hid = f"house_{house:02d}"
            if self.pantry.get(hid, 0) >= 3:
                continue
            fam = [i for i, r in RESIDENTS.items() if r[2] == house]
            payer = max(fam, key=self.balance)
            for shop in ("pub_shop", "pub_farm"):
                if self.balance(payer) < 20:
                    break
                for i in ("bread", "potato", "milk", "egg", "carrot", "sausage"):
                    if self.pantry.get(hid, 0) >= 3 + len(fam):
                        break
                    if self.stock[shop].get(i, 0) > self.shops[shop]["assort"].get(i, 0) * 0.3 and self.is_open(shop) and self.buy(payer, shop, i, 1):
                        self.take(payer, i, 1)
                        self.pantry[hid] = self.pantry.get(hid, 0) + 1

    def _night(self, day: int) -> None:
        for i, r in RESIDENTS.items():
            hid = f"house_{r[2]:02d}"
            self.pantry[hid] = max(0, self.pantry.get(hid, 0) - 2)
            if r[3] is None:
                self.transfer("world", i, PENSION, "пенсия")
            elif r[3] == "pub_school" and r[1] < 18 and self.balance(i) < 25:
                adult = max((a for a, q in RESIDENTS.items() if q[2] == r[2] and q[1] >= 18), key=self.balance)
                self.transfer(adult, i, 12, "карманные деньги")
        for nid in list(self.minutes):
            self.pay_wage(nid)
        self.transfer("world", "pub_inn", 70, "постояльцы гостиницы")
        self.transfer("world", "pub_garage", 60, "проезжие автомобили")
        fish = self.rng.randint(3, 8)
        if self.transfer("pub_cafe", "mikhail", fish * 9, "рыба для кафе"):
            self.add_stock("pub_cafe", "fried_fish", fish // 2)
        for s in SHOP_ACCOUNTS:                   # profit above the working capital goes back to the town
            extra = self.balance(s) - 3500
            if extra > 0:
                self.transfer(s, "treasury", extra * 0.5, "налог на прибыль")
        extra = self.balance("treasury") - 15000
        if extra > 0:
            self.transfer("treasury", "world", extra, "благоустройство города")
        if day % 7 == 6:
            self._weekly()
        self._repairs()

    def utilities(self, building: str) -> int:
        b = next((b for b in self.sim.world.get("buildings", ()) if b["id"] == building), {})
        return 40 + 15 * int(b.get("comfort", 3))

    def _weekly(self) -> None:
        for house in range(1, 31):
            hid = f"house_{house:02d}"
            fam = sorted((i for i, r in RESIDENTS.items() if r[2] == house), key=self.balance, reverse=True)
            bill = self.utilities(hid)
            for i in fam:
                part = min(bill, max(0, self.balance(i)))
                self.transfer(i, "treasury", part, "аренда и коммунальные")
                bill -= part
        for w in online(self.sim):
            part = min(45, self.balance(w))
            if part > 0:
                self.transfer(w, "treasury", part, "аренда и коммунальные")
                self.bus.push(("player", w), {"type": "toast", "text": f"Счёт за дом оплачен: {part} монет"})
        self.transfer("treasury", "world", 1200, "энергия и вода для города")

    def _repairs(self) -> None:
        for hid in list(self.condition):
            self.condition[hid] = max(0.0, self.condition[hid] - 0.4)
            if self.condition[hid] < 55 and hid.startswith("house_") and int(hid[6:]) <= 30:
                self.repair_house(hid)

    def repair_house(self, hid: str, cost: int = 140) -> bool:
        payer = max((i for i, r in RESIDENTS.items() if f"house_{r[2]:02d}" == hid), key=self.balance, default=None)
        if payer is None or not self.transfer(payer, "timur", cost * 0.6, "ремонт дома"):
            return False
        self.transfer(payer, "pub_shop", min(cost * 0.4, self.balance(payer)), "материалы для ремонта")
        self.condition[hid] = min(100.0, self.condition.get(hid, 50) + 35)
        self.bus.emit("house_repaired", building=hid, by="n:timur")
        return True

    # -- persistence ---------------------------------------------------------
    def to_state(self) -> dict:
        off = {w: d for w, d in self.inv.items() if d}
        return {"stock": self.stock, "acc": dict(self.acc), "seen": {w: m for w, m in self.seen.items() if not w.startswith("p:")},
                "players_out": sum(m for w, m in self.seen.items() if w.startswith("p:")),
                "inv": off, "pantry": self.pantry, "condition": self.condition, "minutes": self.minutes, "orders": self.orders,
                "blocked": self.blocked, "modifiers": self.modifiers, "open": self.open_shops, "worked": self.worked_today,
                "log": list(self.log)[-80:]}

    def load_state(self, st: Optional[dict]) -> None:
        if not st:
            return
        st = json.loads(json.dumps(st))
        for s, d in st.get("stock", {}).items():
            if s in self.stock:
                self.stock[s].update({i: n for i, n in d.items() if i in self.items})
        self.acc = st.get("acc", self.acc)
        self.acc["world"] = self.acc.get("world", 0) + st.get("players_out", 0)   # players re-enter with their own money
        self.seen = st.get("seen", {})
        for w, m in self.seen.items():            # SIM restores npc.money itself; if it does not, use ours
            h = self._holder(w)
            if h is not None:
                h.money = m
        for k, a in (("inv", "inv"), ("pantry", "pantry"), ("condition", "condition"), ("minutes", "minutes"), ("orders", "orders"),
                     ("blocked", "blocked"), ("modifiers", "modifiers"), ("open", "open_shops"), ("worked", "worked_today")):
            if k in st:
                setattr(self, a, st[k])
        self.log = deque(st.get("log", ()), maxlen=400)
        self._last_h = None
        self._scan_bodies()
