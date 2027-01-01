"""Town economy: shops, wages, taxes, player jobs, cooking, rewards. Owner: ECON (CONTRACT §22). Numbers: shared/economy.json.

Money moves only through the ledger (ledger.py: operations, idempotency, the server's `persist` hook, `audit()`).
Accounts: resident id ('anna', also 'n:anna'), player ('p:<no>', or a bare number), shop/building id, 'treasury' (the city budget),
'reserve' (coins waiting for the governor), 'biz:<id>' (players' businesses), 'world' (outside; may go negative).
Economy also owns the parts that need no wiring of their own: .city (taxes, budget, governor), .estate (property), .services, .business,
.goods (furniture, renovation, fashion, pets, vehicles, parties, city projects), .bank (term deposits), .money (the money page of a player).

For other modules:
  shop_view(shop_id) -> message `shop`          buy(who, shop, item, qty, op=None) / sell(...) -> Result (falsy on failure, ['error'])
  give(who,item,n) take(who,item,n) count(who,item) items_of(who)      cook(who, recipe_id, interact_id=None) -> Result
  station(interact_id) -> job|None      start_work(pid, interact_id) -> Result      stop_work(pid) -> Result
  pay_shift(who, job, minutes, quality, rank, demand, tip, tired, op) -> Result(pay,tips,tax,net,capped)
  reward(pid, money, xp, rep, items, payer, why, op)     charge(who, service, op)     pay_player(a, b, amount, op)
  grant_start(who)              once per account: the start capital, or a top-up of an account from v2
  handle(pid, msg) -> bool      client messages `city` `estate` `biz` `svc` `goods` `bank` `money` `pay`; True when the message was ours
Emits: item_bought(who,shop,item,qty,price) item_sold cooked(who,recipe,item,qty) worked(who,building,station,minutes,pay)
       delivery(shop,items) wage_paid(who,amount) economy_alert(who,alert,value)
"""
from __future__ import annotations

import json
import logging
import math
import random
from collections import deque
from pathlib import Path
from typing import Any, Iterable, Optional

from .living import ONCE, WORK_WHY
from .ledger import (DAY, TABLE, Ledger, Result, fail, money_text, is_int, is_player, norm, num, ok, player_body, price_of,  # noqa: F401
                     quest_reward)

log = logging.getLogger("economy")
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

W, B = TABLE["wages"], TABLE["budget"]
WAGE: dict[str, int] = W["npcPerHour"]
PENSION = W["pensionPerDay"]
SHOP_ACCOUNTS = ("pub_shop", "pub_cafe", "pub_bakery", "pub_flowers", "pub_garage", "pub_farm", "pub_inn", "market")

JOB_AT = {"pub_shop": "shop_assistant", "pub_cafe": "barista", "pub_bakery": "baker", "pub_flowers": "florist",
          "pub_garage": "mechanic", "pub_farm": "farmer", "pub_post": "postman", "pub_clinic": "nurse", "pub_school": "teacher_helper", "pub_hall": "clerk",
          "pub_inn": "hotel_helper", "poi_site": "builder", "poi_park": "gardener"}


def _wage(job: str) -> int:
    return int(W["playerJobs"][job]["perHour"])


# simple shifts until careers.py is wired: where -> (title, coins per game hour, anim, extra interact kinds that count as a work station there)
JOBS: dict[str, tuple[str, int, str, tuple[str, ...]]] = {
    "pub_shop": ("Помощник продавца", _wage("shop_assistant"), "sell", ("cash_desk", "shop_shelf", "crate", "work", "sell")),
    "pub_cafe": ("Помощник на кухне", _wage("barista"), "cook", ("stove", "counter", "coffee_machine", "kitchen_island", "cook", "work", "sell")),
    "pub_bakery": ("Подмастерье пекаря", _wage("baker"), "cook", ("bakery_oven", "work_table", "bread_rack", "cook", "work", "sell")),
    "pub_flowers": ("Помощник флориста", _wage("florist"), "water", ("planter_table", "flower_shelf", "counter", "water", "work", "sell")),
    "pub_garage": ("Ученик механика", _wage("mechanic"), "repair", ("workbench", "car_lift", "tool_cabinet", "repair", "work")),
    "pub_farm": ("Работник фермы", _wage("farmer"), "dig", ("crop", "crop_row", "hay_bale", "planter_table", "harvest", "dig", "work", "chicken_coop")),
    "pub_post": ("Сортировщик писем", _wage("postman"), "carry", ("sorting_table", "parcel_shelf", "work", "sort")),
    "pub_clinic": ("Санитар", _wage("nurse"), "examine", ("reception_desk", "medicine_cabinet", "examine", "work")),
    "pub_school": ("Помощник учителя", _wage("teacher_helper"), "teach", ("teacher_desk", "blackboard", "teach", "work")),
    "pub_hall": ("Делопроизводитель", _wage("clerk"), "type", ("desk", "computer", "library_shelf", "work", "type")),
    "pub_inn": ("Помощник в гостинице", _wage("hotel_helper"), "sweep", ("reception_desk", "counter", "work", "sweep")),
    "poi_site": ("Подсобник на стройке", _wage("builder"), "hammer", ("build", "hammer", "work", "brick_pile", "plank_pile", "cement_mixer", "scaffold")),
    "poi_park": ("Помощник садовника", _wage("gardener"), "sweep", ("sweep", "water", "work", "rake")),
}
WAGE_MID = sum(j["perHour"] for j in W["playerJobs"].values()) / len(W["playerJobs"])
WHOLESALE = TABLE["sales"]["wholesale"]
MAX_SHIFT_MIN = W["maxGameMinutesPerDay"]
WORK_R = 2.4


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


# what a shop on the ground floor of a block sells: the goods of this shop of the town
BRANCHES = {"cafe": "pub_cafe", "bakery": "pub_bakery", "flowers": "pub_flowers", "grocery": "pub_shop", "clothes": "pub_shop", "furniture": "pub_shop",
            "workshop": "pub_garage", "cinema": "pub_shop"}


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


class Economy(Ledger):
    def __init__(self, sim: Any, *_: Any, seed: int = 0, **__: Any) -> None:
        super().__init__(sim)
        data = json.loads(ITEMS_FILE.read_text(encoding="utf8"))
        self.items: dict[str, dict] = data["items"]
        for i, p in TABLE["prices"]["items"].items():
            if i in self.items:
                self.items[i]["price"] = int(p)
        self.recipes: dict[str, dict] = {r["id"]: r for r in data["recipes"]}
        self.shops: dict[str, dict] = data["shops"]
        self.rng = random.Random(seed or 7)
        self.stock = {s: dict(d["assort"]) for s, d in self.shops.items()}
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
        self.opened: dict[str, int] = {}            # shop -> balance at the last closing, for the business tax
        self._visit: dict[str, Any] = {}
        self._last_shop: dict[str, float] = {}
        self._last_got: dict[str, list[str]] = {}
        self._t = 0.0
        self._last_h: Optional[float] = None
        w = getattr(sim, "world", None) or {}
        self._sites = {b["id"]: b for k in ("buildings", "plots") for b in w.get(k, ()) if "x" in b}
        self._modules()
        for s in SHOP_ACCOUNTS:
            self.acc[s] = 0
            self.transfer("world", s, B["shopStart"], "стартовый капитал")
        self.transfer("world", "treasury", B["start"], "стартовый бюджет")
        for b in (getattr(sim, "world", None) or {}).get("buildings", ()):
            self.condition[b["id"]] = float(b.get("condition", 80))
        self._scan_bodies()

    def _modules(self) -> None:
        """city, estate, services, business live inside of the economy: they need no other wiring than `handle`."""
        from .bank import Bank
        from .business import Business
        from .city import City
        from .estate import Estate
        from .fair import Fair
        from .goods import Goods
        from .leisure import Leisure
        from .living import Living
        from .money import Money
        from .services import Services
        from .workforce import Workforce
        self.city = self.sim.city = City(self)
        self.work = self.sim.work = Workforce(self)
        self.estate = self.sim.estate = Estate(self)
        self.services = self.sim.services = Services(self)
        self.business = self.sim.business = Business(self)
        self.goods = self.sim.goods = Goods(self)
        self.bank = self.sim.bank = Bank(self)
        self.money = Money(self)
        self.living = self.sim.living = Living(self)
        self.fair = Fair(self)
        self.leisure = Leisure(self)
        self.modules = (self.city, self.estate, self.services, self.business, self.goods, self.bank, self.money, self.work, self.living, self.leisure)

    # -- accounts ----------------------------------------------------------
    def _holder(self, who: str) -> Any:
        b = player_body(self.sim, who) if who.startswith("p:") else npc_of(self.sim, who) if who in RESIDENTS else None
        return b if b is not None and hasattr(b, "money") else None

    def _scan_bodies(self) -> None:
        live = set()
        for n in all_npcs(self.sim):
            if n.id in RESIDENTS and hasattr(n, "money"):
                live.add(n.id)
                self._merge(n.id, n)
        super()._scan_bodies()
        for w in [w for w in self.seen if not w.startswith("p:") and w not in live]:
            self.acc["world"] += self.seen.pop(w)
        for w in [w for w in self.shifts if player_body(self.sim, w) is None]:
            self.shifts.pop(w)

    # -- start capital, payments of players -----------------------------------
    def grant_start(self, who: Any, account: Any = None) -> Result:
        """Once per account, for ever: a newcomer gets the start capital, an old account is topped up to it.
        `account` is a stable key of the account when it is not `who` itself. Start coins cannot be given to other players."""
        w, s = norm(who), TABLE["start"]
        key = str(account if account is not None else w)

        def go() -> Result:
            if self.priv.get("start", key):
                return fail("Стартовый капитал уже получен", dup=True)
            have = self.balance(w)
            n = max(0, int(s["money"]) - have)
            if n and not self.transfer("world", w, n, s["why"]):
                return fail("Не удалось")
            self.priv.put("start", key, {"who": w, "t": round(self.now()), "n": n})
            if n:
                self.priv.put("locked", w, self.locked(w) + n)
            return ok(amount=n, balance=self.balance(w))
        return self.run(f"start:{key}", "start", w, go)

    def may_send(self, who: Any) -> Result:
        """May this player give coins or bought things to other players? Against farms of new accounts."""
        w, s = norm(who), TABLE["start"]
        row = next((r for r in self.priv.rows("start") if r["who"] == w), None)
        b = player_body(self.sim, w)
        days = (self.now() - row["t"]) / DAY if row else 0.0
        if row is None or days < s["transferUnlockDays"]:
            return fail(f"Дарить монеты и вещи можно через {s['transferUnlockDays']} дня после первого входа")
        if int(getattr(b, "level", 1) or 1) < s["transferUnlockLevel"]:
            return fail(f"Дарить монеты и вещи можно с {s['transferUnlockLevel']}-го уровня")
        return ok(free=self.free(w))

    def _today(self, w: str) -> dict:
        d = int(self.now() // DAY)
        row = self.priv.get("day", w)
        return dict(row) if row and row.get("d") == d else {"d": d}

    def _count_day(self, w: str, **add: int) -> dict:
        row = self._today(w)
        for k, n in add.items():
            row[k] = row.get(k, 0) + n
        self.priv.put("day", w, row)
        got = sum(row.get(k, 0) for k in ("job", "sell", "quest"))
        if got > TABLE["limits"]["anomalyPerDay"] and not row.get("flag"):
            row["flag"] = 1
            self.flag(w, "earned_too_much_today", got)
        return row

    def pay_player(self, a: Any, b: Any, amount: Any, op: Optional[str] = None) -> Result:
        """A gift of earned coins to another player."""
        a, b, s = norm(a), norm(b), TABLE["social"]
        if not is_int(amount, s["transferMin"]):
            return fail("Неверная сумма")
        if not (is_player(a) and is_player(b)) or a == b or player_body(self.sim, b) is None:
            return fail("Такого игрока нет")

        def go() -> Result:
            may = self.may_send(a)
            if not may:
                return may
            if self._today(a).get("sent", 0) + amount > s["transferPerDay"]:
                return fail(f"В день можно подарить не больше {money_text(s['transferPerDay'], 'g')}")
            if not self.living.fresh(b):
                left = self.living.side_left(b)
                if amount > left:
                    return fail(f"Этот игрок сегодня не работал: пока ему можно подарить не больше {money_text(left, 'g')}")
            if self.free(a) < amount:
                return fail("Стартовые монеты дарить нельзя, только заработанные")
            if not self.transfer(a, b, amount, "подарок игроку"):
                return fail("Не хватает монет")
            self._count_day(a, sent=amount)
            self.living.side(b, amount)
            return ok(amount=amount, balance=self.balance(a))
        return self.run(op, "gift", a, go)

    def charge(self, who: Any, service: str, op: Optional[str] = None, to: str = "treasury") -> Result:
        """A paid service from prices.services: cinema, tram, haircut..."""
        n = price_of(service)
        r = self.run(op, "service", who, lambda: ok(price=n) if self.transfer(who, to, n, "услуги") else fail(f"Нужно {money_text(n)}"))
        return r

    def handle(self, pid: Any, msg: dict) -> bool:
        """Client messages. Every module checks rights and values itself; the client sends intentions only."""
        kind = msg.get("type")
        if kind == "pay":
            to = msg.get("to")
            op = msg.get("op")
            r = self.pay_player(pid, to, msg.get("amount"), f"gift:{norm(pid)}:{op[:40]}" if isinstance(op, str) else None) \
                if isinstance(to, (int, str)) and not isinstance(to, bool) else fail("Такого игрока нет")
            self.toast(pid, f"Подарено: {money_text(r['amount'])}" if r else r["error"], "good" if r else "warn")
            return True
        for m in self.modules:
            if kind == m.MSG:
                try:
                    m.handle(pid, msg)
                except Exception:
                    log.exception("message %s from %s", kind, norm(pid))
                    self.toast(pid, "Не получилось. Попробуйте ещё раз", "warn")
                return True
        return False

    def toast(self, who: Any, text: str, kind: str = "info") -> None:
        self.tell(who, {"type": "toast", "text": text, "kind": kind})

    def name_of(self, who: Any) -> str:
        w = norm(who)
        if w in RESIDENTS:
            return RESIDENTS[w][0]
        n = getattr(player_body(self.sim, w), "name", "") if is_player(w) else ""
        return str(n or (f"ID {w[2:]}" if is_player(w) else w))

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
        self._things(who, item, int(n))

    def take(self, who: Any, item: str, n: int = 1, why: str = "") -> bool:
        d = self.items_of(who)
        if n <= 0 or d.get(item, 0) < n:
            return False
        self._things(who, item, -n)
        return True

    def _things(self, who: Any, item: str, n: int) -> None:
        w = norm(who)
        if self.batch is None and self.persist is not None and is_player(w):
            self.run(None, "things", w, lambda: self._things(w, item, n) or ok())
            return
        d = self.items_of(w)
        d[item] = int(d.get(item, 0)) + n
        if d[item] <= 0:
            del d[item]
        self._dirty.add(w)
        if self.batch is not None:
            row = [w, item, n]
            if is_player(w):
                self.batch.players.add(w)
                self.batch.things.append(row)

            def back() -> None:
                if row in self.batch.things:
                    self.batch.things.remove(row)
                q = self.items_of(w)
                q[item] = int(q.get(item, 0)) - n
                if q[item] <= 0:
                    del q[item]
            self.batch.undo.append(back)

    def inventory_msg(self, who: Any) -> dict:
        b = player_body(self.sim, who)
        g = lambda k, d=0: getattr(b, k, d) if b is not None else d
        return {"type": "inventory", "money": self.balance(who), "xp": g("xp"), "level": g("level", 1), "rep": g("rep"),
                "items": dict(self.items_of(who))}

    def reward(self, who: Any, money: int = 0, xp: int = 0, rep: int = 0, items: Optional[dict] = None,
               payer: str = "treasury", why: str = "награда", op: Optional[str] = None, refund: int = 0) -> Result:
        """Coins, experience, reputation and things at once. A payer who is short is helped by the region's fund.
        Who has not worked lately gets only a part now, the rest waits for his next shift (living.py); `refund` (of `money`) = spent on materials.
        -> Result(money = really paid now, held = waits)"""
        w = norm(who)

        def go() -> Result:
            pay, held = int(money), 0
            if money > 0:
                side = is_player(w) and why not in WORK_WHY
                if side:
                    back = max(0, min(int(refund), pay))
                    now, held = (pay - back, 0) if why in ONCE else self.living.side(w, pay - back)
                    pay = now + back
                self.transfer(self._able(payer, pay), w, pay, why)
                if is_player(w):
                    self._count_day(w, quest=pay)
                    if side:
                        self.living.skim(w, now, False)
                    else:
                        self.living.did_work(w, 60 * pay / WAGE_MID)
            for it, n in (items or {}).items():
                self.give(w, it, n, why)
            self._grow(w, int(xp), int(rep))
            return ok(money=pay, held=held, xp=xp, rep=rep)
        return self.run(op, "reward", w, go)

    def _able(self, payer: Any, n: int) -> str:
        p = norm(payer)
        keep = B["reserve"] if p == "treasury" else 100 if p in RESIDENTS else 300
        return p if p == "world" or self.balance(p) - n >= keep else "world"

    def _grow(self, w: str, xp: int, rep: int) -> None:
        b = player_body(self.sim, w)
        if b is None or not (xp or rep):
            return
        old = (int(getattr(b, "xp", 0) or 0), int(getattr(b, "rep", 0) or 0), int(getattr(b, "level", 1) or 1))
        b.xp, b.rep = old[0] + xp, old[1] + rep
        b.level = max(old[2], 1 + b.xp // 100) if xp >= 0 else 1 + max(0, b.xp) // 100
        self._dirty.add(w)
        if self.batch is not None:
            self.batch.players.add(w)

            def back() -> None:
                b.xp, b.rep, b.level = old
            self.batch.undo.append(back)
        if b.level > old[2]:
            self.toast(w, f"Новый уровень: {b.level}!", "success")

    def entrance(self, building: str, door: str = "") -> dict:
        """Where to walk to: the door `door` of a building, otherwise its main one, otherwise the building; for the routes of the client."""
        doors = getattr(getattr(self.sim, "doors", None), "doors", None) or {}
        q = (doors.get(f"{building}/{door}") if door else None) or (getattr(getattr(self.sim, "places", None), "entry", None) or {}).get(building) or self._sites.get(building)
        return {"x": round(q["x"], 1), "z": round(q["z"], 1)} if q else {"x": None, "z": None}

    # -- shops -------------------------------------------------------------
    def branch(self, building: Any, thing: Any) -> Optional[tuple[str, str, Optional[dict]]]:
        """A shop in a block or a shop of another district sells the goods of the town's shop of its trade: (shop, its own name, which goods or None = all).
        thing: id of a counter or a room in it. None = no shop, or the shop of a player (business.py)."""
        if not isinstance(building, str):
            return None
        if building.startswith("pub_"):
            shop = building.rstrip("0123456789").rstrip("_")
            return (shop, (self.sim.doors.buildings.get(building) or {}).get("name") or self.shops[shop]["name"], None) if building not in self.shops and shop in self.shops else None
        uid = f"{building}/{str(thing or '').rpartition('~')[2]}"
        use = self.sim.doors.premises.get(uid)
        if use not in BRANCHES or self.business.s.get("biz", uid):
            return None
        u, rule = self.business.units.get(uid), TABLE["business"]["assort"].get(use)
        return BRANCHES[use], (u or {}).get("name") or "Магазин", rule if use in ("clothes", "furniture", "cinema") else None

    def branch_view(self, b: tuple[str, str, Optional[dict]]) -> dict:
        m, rule = self.shop_view(b[0]), b[2]
        return {**m, "name": b[1], "items": [i for i in m["items"] if rule is None or self.items[i["id"]]["kind"] in rule["kinds"] or i["id"] in rule.get("items", ())]}

    def is_open(self, shop: str) -> bool:
        s = self.shops.get(shop)
        if not s:
            return False
        if s.get("event") == "fair":
            return self.fair.open(shop)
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
        k *= 1 + self.city.rate("sales") - TABLE["taxes"]["sales"]["default"]        # a changed sales tax reaches the shelf
        return max(1, int(round(base * (1.35 - 0.4 * ratio) * k)))

    def shop_view(self, shop: str) -> dict:
        from .objects import hours_of
        s = self.shops[shop]
        return {"type": "shop", "id": shop, "name": s["name"], "open": self.is_open(shop), "hours": [int(x) for x in hours_of(shop)], "items": [
            {"id": i, "name": self.items[i]["name"], "icon": self.items[i]["icon"], "price": self.price(shop, i),
             "stock": self.stock[shop].get(i, 0)} for i in s["assort"]]}

    def shop_for(self, item: str, only_open: bool = False, n: int = 1) -> Optional[str]:
        """Cheapest shop that has the item, one with at least `n` pieces first."""
        c = [s for s in self.shops if self.stock[s].get(item, 0) > 0 and (self.is_open(s) if only_open or "event" in self.shops[s] else True)]          # a stall of the fair counts only while it sells
        return min(c, key=lambda s: (self.stock[s][item] < n, self.price(s, item))) if c else None

    def _shut(self, shop: str) -> str:
        """The refusal says when to come back."""
        from .objects import hours_of, hours_text
        h = hours_of(shop)
        return "Сейчас закрыто" + ("" if h == (0, 24) else f". {hours_text(h)}")

    def buy(self, who: Any, shop: str, item: str, qty: int = 1, op: Optional[str] = None) -> Result:
        if not is_int(qty, 1, 99):
            return fail("Неверное количество")
        if shop not in self.shops or item not in self.shops[shop]["assort"]:
            return fail("Здесь такого не продают")
        if not self.is_open(shop):
            return fail(self._shut(shop))
        if self.stock[shop].get(item, 0) < qty:
            return fail("Закончилось, привезут позже")
        w = norm(who)

        def go() -> Result:
            cost = 0
            for _ in range(qty):                      # the price climbs while the shelf empties
                cost += self.price(shop, item)
                self._shelf(shop, item, -1)
            if self.balance(w) < cost:
                return fail("Не хватает монет")
            if is_player(w) and self.city.needs_approval(self.items[item], cost):
                return self.city.request(w, "shop", cost, f"{self.items[item]['name']} × {qty}", {"shop": shop, "item": item, "qty": qty})
            return self.sale(w, w, shop, item, qty, cost)
        r = self.run(op, "purchase", w, go)
        if r.get("pending"):                          # not bought yet: callers that only know yes/no must not say "bought"
            return Result({**r, "ok": False, "error": r["text"]})
        return r

    def sale(self, payer: str, w: str, shop: str, item: str, qty: int, cost: int) -> Result:
        """Coins to the till, the tax to the city, the thing to its new owner. Runs inside of an operation."""
        if not self.transfer(payer, shop, cost, "покупка"):
            return fail("Не хватает монет")
        self.transfer(shop, "treasury", cost * self.city.rate("sales"), "налог с продаж")
        self.money.tax(w, cost * self.city.rate("sales"))
        self.give(w, item, qty)
        self.work.customer(shop, cost, w)
        self.emit("item_bought", who=w if is_player(w) else "n:" + w, shop=shop, item=item, qty=qty, price=cost)
        return ok(item=item, qty=qty, price=cost, balance=self.balance(w))

    def _shelf(self, shop: str, item: str, n: int) -> None:
        self.stock[shop][item] = self.stock[shop].get(item, 0) + n
        if self.batch is not None:
            self.batch.undo.append(lambda: self.stock[shop].__setitem__(item, self.stock[shop].get(item, 0) - n))

    def accepts(self, shop: str, item: str) -> bool:
        s = self.shops.get(shop)
        return bool(s) and s.get("event") != "fair" and (item in s["assort"] or (item == "fish_raw" and shop in ("pub_cafe", "pub_shop")) or
                            (self.items.get(item, {}).get("veg") and shop in ("pub_shop", "pub_cafe")) or
                            (item in ("berries", "mushroom", "herbs") and shop in ("pub_shop", "pub_cafe", "pub_farm")))

    def sell(self, who: Any, shop: str, item: str, qty: int = 1, op: Optional[str] = None) -> Result:
        if not is_int(qty, 1, 999) or not self.accepts(shop, item):
            return fail("Здесь это не купят")
        if not self.is_open(shop):
            return fail(self._shut(shop))
        if self.count(who, item) < qty:
            return fail("У вас столько нет")
        w, s = norm(who), TABLE["sales"]

        def go() -> Result:
            full = int(max(1, self.items[item]["price"] * WHOLESALE) * qty)
            cost = full
            if is_player(w):                          # a shop buys only so much from one person a day at the full price
                left = max(0, s["playerSalesPerDay"] - self._today(w).get("sell", 0))
                cost = max(1, min(full, left) + int(max(0, full - left) * s["overCapShare"]))
                self._count_day(w, sell=full)
                may = self.living.sold(w, item, qty, cost)
                if not may:
                    return may
            if not self.transfer(shop, w, cost, "скупка"):
                return fail("В кассе нет денег")
            self.take(w, item, qty)
            self._shelf(shop, item, qty)
            self.emit("item_sold", who=w, shop=shop, item=item, qty=qty, price=cost)
            return ok(price=cost)
        return self.run(op, "sale", w, go)

    def add_stock(self, shop: str, item: str, qty: int) -> None:
        self._shelf(shop, item, qty)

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

        def go() -> Result:
            for i, n in r["ingredients"].items():
                if not self.take(who, i, n):
                    return fail("Не хватает продуктов")
            self.give(who, r["result"], r["qty"])
            if is_player(norm(who)):
                self.living.made(who, r["result"], r["qty"])
            self._grow(norm(who), 4, 0)
            self.emit("cooked", who=norm(who), recipe=recipe, item=r["result"], qty=r["qty"], minutes=r["minutes"])
            return ok(item=r["result"], qty=r["qty"], minutes=r["minutes"], name=r["name"])
        return self.run(None, "cook", who, go)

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
            return fail("На сегодня хватит: вы отработали полный день. Следующая смена завтра")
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
        skilled = bool(q and q.unlocked(w, "skill_" + s["building"].split("_")[1]))
        v = getattr(self.sim, "vitals", None)
        tired = v.reward_mult(w[2:]) if v is not None and hasattr(v, "reward_mult") else 1.0
        r = self.pay_shift(w, JOB_AT[s["building"]], s["min"], rank=2 if skilled else 1, tip=0.5, tired=tired, counted=True) if s["min"] >= 1 else None
        pay = r["net"] if r else 0
        if r:                                                # as much a real minute as a quest of the middle class
            c = TABLE["quest_rewards"]["medium"]
            self.reward(w, xp=round(s["min"] / 60 * TABLE["time"]["gameHourSeconds"] / 60 * c["xp"] / (sum(c["minutes"]) / 2)))
        if s["building"] == "pub_farm":
            for i in ("carrot", "potato", "tomato"):
                self.add_stock("pub_farm", i, int(s["min"] // 30))
        self.bus.emit("worked", who=w, building=s["building"], station=s["station"], minutes=round(s["min"], 1), pay=pay, final=True)
        if s["min"] >= 1:
            self.bus.push(("player", w), {"type": "toast", "text": f"Смена окончена: {int(s['min'])} мин, заработано {money_text(pay, 'a')}", "kind": "success"})
        return ok(minutes=s["min"], pay=pay)

    def pay_shift(self, who: Any, job: str, minutes: float, quality: float = 1.0, rank: int = 1, demand: float = 1.0, tip: float = 1.0,
                  tired: float = 1.0, op: Optional[str] = None, employer: Optional[str] = None, counted: bool = False) -> Result:
        """Pay for a finished shift; `minutes` are game minutes. Daily limits, tips and the income tax are applied here."""
        w, j = norm(who), W["playerJobs"].get(job)
        if j is None or not is_player(w):
            return fail("Такой работы нет")
        m, q, ranks = num(minutes, 0, MAX_SHIFT_MIN, 0), W["quality"], W["ranks"]
        rank = rank if is_int(rank, 1, len(ranks)) else 1

        def go() -> Result:
            left = m if counted else min(m, max(0.0, MAX_SHIFT_MIN - self.worked_today.get(w, 0)))
            if left < 1:
                return fail("На сегодня хватит: вы отработали полный день. Следующая смена завтра")
            if not counted:
                was = self.worked_today.get(w, 0)
                self.worked_today[w] = was + left
                self.batch.undo.append(lambda: self.worked_today.__setitem__(w, was))
            wage = self.business.wage_of(employer, w) if employer else j["perHour"] * (self.city.wage_factor if j["payer"] == "city" else 1.0)
            if wage <= 0:
                return fail("Вы здесь не работаете")
            raw = left / 60 * wage * ranks[rank - 1] * num(tired, W["tiredMin"], 1, 1)
            raw *= num(quality, q["min"], q["max"], 1) * num(demand, W["demand"]["min"], W["demand"]["max"], 1)
            tips = raw * j["tips"] * num(tip, 0, 1, 0)
            base = self.living.basic(w, left) / left                    # the ordinary shift of a day is always paid in full; the limits are for the rest
            over = (raw + tips) * (1 - base)
            k = base + (1 - base) * self._soft_cap(self._today(w).get("job", 0), over)
            self._count_day(w, job=int(round(over)))
            pay, tips = int(round(raw * k)), int(round(tips * k))
            if not self._employ(employer or j["payer"], j["place"], w, pay, left / 60 * k):
                return fail("У работодателя нет денег на зарплату")
            self.transfer("world", w, tips, "чаевые")
            self.services.worked(job, left)
            tax = int((pay + tips) * self.city.rate("income"))
            self.transfer(w, "treasury", tax, "подоходный налог")
            self.living.did_work(w, left)
            debt = self.living.skim(w, pay + tips - tax, True)
            return ok(pay=pay, tips=tips, tax=tax, net=pay + tips - tax, debt=debt, capped=k < 1 or left < m)
        return self.run(op, "shift", w, go)

    @staticmethod
    def _soft_cap(had: float, add: float) -> float:
        """Share of the pay that is left after the daily limits: [[700,1],[1500,.6],[2500,.25]], nothing beyond the last one."""
        paid, lo = 0.0, 0.0
        for hi, k in W["dailySoftCaps"]:
            paid += max(0.0, min(had + add, hi) - max(had, lo)) * k
            lo = hi
        return paid / add if add > 0 else 1.0

    def _employ(self, payer: str, place: str, w: str, pay: int, hours: float) -> bool:
        """Work of players makes goods and services: customers from outside pay the shop, the region co-pays the city services."""
        if payer.startswith("biz:"):
            return self.business.pay_staff(payer, w, pay, hours)
        if payer == "city":
            region = int(round(pay * self.city.region_share()))
            self.transfer("world", "treasury", region, "доля региона в зарплатах")
            return self.transfer("treasury", w, pay, "зарплата городских служб")
        emp = place if place in SHOP_ACCOUNTS else "pub_shop"
        self.transfer("world", emp, pay * W["businessOutput"], "выручка смены")
        return self.transfer(emp, w, pay, "смена игрока")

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
        for m in self.modules:
            m.tick(dh)
        self.fair.tick(dh)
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
        if emp == "treasury":                     # clinic, school, police...: the region pays its share, as for players
            self.transfer("world", "treasury", gross * self.city.region_share(), "доля региона в зарплатах")
        if not self.transfer(emp, nid, gross, "зарплата"):
            self.transfer("treasury", nid, gross, "зарплата")
        self.transfer(nid, "treasury", gross * self.city.rate("income"), "подоходный налог")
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
        budget = self.balance(nid) * 0.4 * self.city.demand()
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
        if self.balance(nid) > 350 and self.rng.random() < 0.3 * self.city.demand():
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
                t = self._target(s, i, t)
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
                        self.transfer("treasury", s, B["shopLoan"], "заём магазину")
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

    def _target(self, shop: str, item: str, base: int) -> int:
        """Shelves grow with the number of players who eat from them."""
        n = len(online(self.sim))
        return base if self.items[item]["kind"] not in ("food", "drink", "ingredient") else int(base * max(1.0, n / B["playersPerShelf"]))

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
            elif r[3] == "pub_school" and r[1] < 18 and self.balance(i) < W["kidsPocketBelow"]:
                adult = max((a for a, q in RESIDENTS.items() if q[2] == r[2] and q[1] >= 18), key=self.balance)
                self.transfer(adult, i, W["pocketMoney"], "карманные деньги")
        for nid in list(self.minutes):
            self.pay_wage(nid)
        for i in RESIDENTS:                       # savings are spent, or the coins of the town would pile up at the residents
            spend = (self.balance(i) - B["residentSavings"]) * B["residentSpendShare"]
            if spend >= 1:
                local = int(spend * B["residentLocalShare"] * self.city.demand())
                shop = min(SHOP_ACCOUNTS[:5], key=self.balance)       # where the till is emptiest: they come for the discounts
                self.transfer(i, shop, local, "крупные покупки жителей")
                self.transfer(shop, "treasury", local * self.city.rate("sales"), "налог с продаж")
                self.transfer(i, "world", spend - local, "поездки и отпуск жителей")
        self.transfer("world", "pub_inn", 70, "постояльцы гостиницы")
        self.transfer("world", "pub_garage", 60, "проезжие автомобили")
        fish = self.rng.randint(3, 8)
        if self.transfer("pub_cafe", "mikhail", fish * 9, "рыба для кафе"):
            self.add_stock("pub_cafe", "fried_fish", fish // 2)
        busy = len(online(self.sim))
        for s in SHOP_ACCOUNTS:
            profit = self.balance(s) - self.opened.get(s, self.balance(s))
            if profit > 0:
                self.transfer(s, "treasury", profit * self.city.rate("business"), "налог на прибыль")
            extra = self.balance(s) - B["shopWorkingCapital"] * max(1.0, busy / B["playersPerShelf"])
            if extra > 0:                         # these shops belong to the city: spare profit is its income
                self.transfer(s, "treasury", extra * 0.5, "прибыль городских магазинов")
            self.opened[s] = self.balance(s)
        extra = self.balance("treasury") - B["cap"] - B["perPlayerCap"] * busy
        if extra > 0:
            self.transfer("treasury", "world", extra, "благоустройство города")
        self.city.night(day)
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
        self.transfer("treasury", "world", B["energyPerWeek"], "энергия и вода для города")

    def _repairs(self) -> None:
        for hid in list(self.condition):
            self.condition[hid] = max(0.0, self.condition[hid] - 0.4)
            if self.condition[hid] < 55 and hid.startswith("house_") and int(hid[6:]) <= 30:
                self.repair_house(hid)

    def repair_house(self, hid: str, cost: int = TABLE["prices"]["repairs"]["house"]) -> bool:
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
        return {**self.ledger_state(), "stock": self.stock, "seen": {w: m for w, m in self.seen.items() if not w.startswith("p:")},
                "opened": self.opened, "city": self.city.to_state(), "money": self.money.to_state(),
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
        self.load_ledger(st)
        self.city.load_state(st.get("city"))
        self.money.load_state(st.get("money"))
        self.seen = st.get("seen", {})
        for w, m in self.seen.items():            # SIM restores npc.money itself; if it does not, use ours
            h = self._holder(w)
            if h is not None:
                h.money = m
        for k, a in (("inv", "inv"), ("pantry", "pantry"), ("condition", "condition"), ("minutes", "minutes"), ("orders", "orders"),
                     ("blocked", "blocked"), ("modifiers", "modifiers"), ("open", "open_shops"), ("worked", "worked_today"), ("opened", "opened")):
            if k in st:
                setattr(self, a, st[k])
        self.log = deque(st.get("log", ()), maxlen=400)
        self._last_h = None
        self._scan_bodies()
