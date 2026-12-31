"""Town events and broken things. The town lives on its own: things break, get lost, parties happen, residents sort it out
themselves unless players are faster. Owner: QUEST.

Event = plain dict in `active`:
  {id, kind, title, text, icon, place:<poi or building id>, where:<label>, x,y,z,r, start, until, invited:[resident ids], host, public, ...}
Bus: event_started(event=<dict>, id, kind, place, x, y, z, start, until, invited, host, public) · event_ended(event, id, kind, how, by)
     npc_order(npc, order, ...) — see quests.py.   Clients: {type:'event', event:{...}} · {type:'event_end', id}
For others: list() -> events for the client · board() -> news of the last days · powered(building) -> bool
  start(kind, **kw) · resolve(id, by) · break_thing(kind) · repair(object_id, by) · invite(event_id, npc)
Broken things: objects.set(id, broken=True) for real props/furniture ids; `broken` keeps the place to stand while repairing.
"""
from __future__ import annotations

import json
import logging
import math
import random
from collections import deque
from typing import Any, Optional

from .economy import RESIDENTS, activity_of, all_npcs, is_player, norm, now_h, npc_of, player_body
from .quests import PETS, Places, decl, eid, named, person

log = logging.getLogger("events")

# kind: (icon, weight per roll, cooldown in hours, life in hours)
KINDS: dict[str, tuple[str, float, float, float]] = {
    "car_breakdown": ("🚗", 1.0, 30, 14), "lost_wallet": ("👛", 1.0, 30, 14), "shop_shortage": ("📦", 0.9, 30, 10),
    "rain_help": ("🌧️", 0.0, 10, 3), "lost_pet": ("🐾", 1.0, 26, 16), "neighbours_party": ("🎉", 0.8, 36, 4), "house_breakdown": ("🔧", 1.1, 20, 10),
    "visitor": ("🧳", 0.8, 44, 20), "market_day": ("🛒", 0.0, 60, 8), "fishing_contest": ("🎣", 0.0, 60, 5), "storm_damage": ("⛈️", 0.0, 12, 22),
    "power_cut": ("🔌", 0.5, 60, 7), "birthday": ("🎂", 0.7, 40, 12), "concert": ("🎸", 0.0, 40, 3), "sick_day": ("🤒", 0.6, 40, 18), "party": ("🥳", 0.0, 0, 3)}
FIXERS = {"lamp": ("kirill", "timur"), "fence": ("timur", "khariton", "grigory"), "pipe": ("timur", "grigory"), "light": ("kirill", "alexander"), "car": ("alexander", "kirill")}
FIX_COST = {"lamp": 25, "fence": 30, "pipe": 60, "light": 35, "car": 110}
VISITORS = [("Марк", "m"), ("Элина", "f"), ("Виктор", "m"), ("Рената", "f"), ("Герман", "m"), ("Стелла", "f"), ("Лука", "m"), ("Агата", "f")]


class Events:
    def __init__(self, sim: Any, *_: Any, seed: int = 0, **__: Any) -> None:
        self.sim, self.bus = sim, sim.bus
        self.rng = random.Random(seed or 23)
        self.places = Places(sim)
        self.active: dict[str, dict] = {}
        self.broken: dict[str, dict] = {}
        self.jobs: dict[str, dict] = {}            # broken id -> {npc, at, near}
        self.unpowered: set[str] = set()
        self.news: deque = deque(maxlen=60)
        self.last: dict[str, float] = {}
        self.counts: dict[str, int] = {}
        self.seq = 0
        self._t = 0.0
        self._last_h: Optional[float] = None
        self._leaving: list[list] = []
        self._was_storm = False
        self._was_wet = False
        self.bus.on("gathered", self._on_gathered)

    # -- small helpers ---------------------------------------------------------------
    @property
    def eco(self) -> Any:
        return self.sim.economy

    def order(self, ent: str, order: str, **k: Any) -> None:
        q = getattr(self.sim, "quests", None)
        if q is not None:
            q.order(ent, order, **k)
        else:
            self.bus.emit("npc_order", npc=ent, order=order, **k)

    def say(self, npc: str, text: str, sec: float = 5) -> None:
        fn = getattr(self.sim, "npc_say", None)
        if callable(fn):
            fn(npc, text, sec)

    def write(self, text: str, icon: str = "📰") -> None:
        h = now_h(self.sim)
        self.news.append({"t": round(h, 2), "day": int(h // 24) + 1, "hour": int(h % 24), "text": text, "icon": icon})

    def board(self) -> list[dict]:
        return list(self.news)[::-1][:20]

    def _spot(self, poi: str) -> Optional[dict]:
        p = self.places.pois.get(poi)
        t = self.places.poi(poi)
        return t and {"place": poi, "where": self.places.poi_name(poi), "x": t["x"], "y": t["y"], "z": t["z"], "r": max(6.0, float(p.get("r", 6)))}

    def _house_spot(self, house: str) -> Optional[dict]:
        t = self.places.door(house)
        return t and {"place": house, "where": self.places.bname(house), "x": t["x"], "y": t["y"], "z": t["z"], "r": 8.0}

    def _adult(self, *no: str) -> Optional[str]:
        l = [i for i, r in RESIDENTS.items() if r[1] >= 18 and i not in no and npc_of(self.sim, i) is not None]
        return self.rng.choice(l) if l else None

    def _friends(self, host: str, n: int) -> list[str]:
        q = self.sim.quests
        l = [i for i, r in RESIDENTS.items() if i != host and r[1] >= 14 and npc_of(self.sim, i) is not None]
        l.sort(key=lambda i: -(q.relation(host, i) + self.rng.random() * 40))
        return l[:n]

    # -- life cycle ---------------------------------------------------------------------
    def start(self, kind: str, **kw: Any) -> Optional[dict]:
        make = getattr(self, "_make_" + kind, None)
        if make is None:
            return None
        try:
            d = make(**kw)
        except Exception:
            log.exception("event %s failed to start", kind)
            return None
        if not d:
            return None
        h = now_h(self.sim)
        self.seq += 1
        icon, _, _, life = KINDS[kind]
        e = {"id": f"e{self.seq}", "kind": kind, "icon": icon, "start": h, "until": h + float(kw.get("hours") or life), "invited": [], "host": None, "public": False, "held": 0, "r": 6.0}
        e.update(d)
        e = json.loads(json.dumps(e))
        self.active[e["id"]] = e
        self.last[kind] = h
        self.counts[kind] = self.counts.get(kind, 0) + 1
        if not kw.get("quiet"):
            self.write(e["text"], icon)
        self.bus.emit("event_started", event=e, **{k: e.get(k) for k in ("id", "kind", "title", "place", "x", "y", "z", "start", "until", "invited", "host", "public")})
        self.bus.push("all", {"type": "event", "event": self.view(e)})
        return e

    def end(self, eid_: str, how: str, by: Optional[str] = None) -> None:
        e = self.active.pop(eid_, None)
        if not e:
            return
        fn = getattr(self, "_end_" + e["kind"], None)
        if fn:
            try:
                fn(e, how, by)
            except Exception:
                log.exception("event %s failed to end", e["kind"])
        self.bus.emit("event_ended", event=e, id=e["id"], kind=e["kind"], how=how, by=by)
        self.bus.push("all", {"type": "event_end", "id": e["id"]})

    def resolve(self, eid_: str, by: Optional[str] = None) -> None:
        self.end(eid_, "solved", by)

    def hold(self, eid_: str, on: bool) -> None:
        """Players are on it: residents step back until the quest ends."""
        e = self.active.get(eid_)
        if e:
            e["held"] = max(0, e["held"] + (1 if on else -1))

    def invite(self, eid_: str, npc: str) -> None:
        e = self.active.get(eid_)
        n = norm(npc)
        if e and n not in e["invited"]:
            e["invited"].append(n)
            self.bus.emit("event_invited", event=e, id=eid_, npc="n:" + n)

    def view(self, e: dict) -> dict:
        return {"id": e["id"], "kind": e["kind"], "title": e["title"], "text": e["text"], "icon": e["icon"], "place": e.get("where", ""), "x": e.get("x"), "y": e.get("y"), "z": e.get("z"),
                "start": round(e["start"], 2), "until": round(e["until"], 2)}

    def list(self) -> list[dict]:
        return [self.view(e) for e in self.active.values()]

    # -- broken things ---------------------------------------------------------------------
    def break_thing(self, kind: str, oid: Optional[str] = None, cause: str = "износ") -> Optional[str]:
        pl = self.places
        cand: list[tuple[str, Optional[str]]] = []
        if oid:
            cand = [(oid, None)]
        elif kind == "lamp":
            cand = [(p["id"], None) for k in ("lamp_street", "lamp_park") for p in pl.props.get(k, ())]
        elif kind == "fence":
            cand = [(f, None) for f in pl.fences]
        cand = [c for c in cand if c[0] not in self.broken]
        self.rng.shuffle(cand)
        for o, _ in cand[:12]:
            p = pl.thing(o)
            if p is None:
                continue
            house = None
            if kind == "fence":
                near = sorted((math.hypot(b["x"] - p["x"], b["z"] - p["z"]), i) for i, b in pl.buildings.items() if i.startswith("house_"))
                house = near[0][1] if near and near[0][0] < 16 else None
            self._mark(o, kind, p, house, cause)
            return o
        return None

    def _mark(self, oid: str, kind: str, p: dict, house: Optional[str], cause: str) -> None:
        label = {"lamp": "Погасший фонарь", "fence": "Сломанный забор", "pipe": "Прорванная труба", "light": "Электрощиток", "car": "Сломанная машина"}[kind]
        self.broken[oid] = {"id": oid, "kind": kind, "x": p["x"], "y": p["y"], "z": p["z"], "rotY": p.get("rotY", 0), "label": label, "house": house, "cause": cause, "since": now_h(self.sim)}
        self.sim.objects.set(oid, broken=True, repaired=False, **({"on": False} if kind == "lamp" else {}))
        if kind in ("lamp", "fence"):
            self.write({"lamp": "Погас фонарь: улица просит света", "fence": "Повалился забор"}[kind] + (f" ({self.places.bname(house)})" if house else ""), "🛠️")

    def repair(self, oid: str, by: Optional[str] = None) -> bool:
        b = self.broken.pop(oid, None)
        self.jobs.pop(oid, None)
        if not b:
            return False
        self.sim.objects.set(oid, broken=False, repaired=True)
        if by and not is_player(by):                     # residents work for money, players are rewarded by the quest
            payer = "treasury" if b["kind"] in ("lamp",) or not b["house"] else self._payer(b["house"])
            cost = FIX_COST[b["kind"]]
            cost = cost if payer == "treasury" else min(cost, self.eco.balance(payer))
            self.eco.transfer(payer, "pub_garage" if b["kind"] == "car" else "pub_shop", cost // 2, "материалы для ремонта")
            self.eco.transfer(payer, by, cost - cost // 2, "ремонт")
            self.bus.emit("repaired", who="n:" + norm(by), id=oid)
        for e in list(self.active.values()):
            if e.get("obj") == oid and (not by or not is_player(by) or not e["held"]):
                self.resolve(e["id"], by)
            elif oid in e.get("things", ()) and not e["held"] and not any(t in self.broken for t in e["things"]):
                self.resolve(e["id"], by)
        return True

    def _payer(self, house: str) -> str:
        fam = [i for i, r in RESIDENTS.items() if person(i) == house]
        return max(fam, key=self.eco.balance) if fam else "treasury"

    def _repairmen(self, h: float, dh: float) -> None:
        """Residents of the right trade walk to broken things in the daytime and fix them."""
        busy = {j["npc"] for j in self.jobs.values()}
        for oid, b in list(self.broken.items()):
            e = next((e for e in self.active.values() if e.get("obj") == oid or oid in e.get("things", ())), None)
            if (e and e["held"]) or self._quested(oid):
                self._drop_job(oid)
                continue
            j = self.jobs.get(oid)
            wait = {"pipe": 3, "light": 3, "car": 5}.get(b["kind"], 16)
            if j is None:
                if h - b["since"] < wait or not 8 <= h % 24 < 19:
                    continue
                n = next((i for i in FIXERS[b["kind"]] if i not in busy and npc_of(self.sim, i) is not None), None)
                if n:
                    busy.add(n)
                    self.jobs[oid] = {"npc": n, "at": h, "near": 0.0, "sent": h, "tried": [n]}
                    self._send(n, b)
                continue
            n = npc_of(self.sim, j["npc"])
            if n is not None and math.hypot(n.x - b["x"], n.z - b["z"]) < 3.2:
                j["near"] += dh
            elif h - j["sent"] > 0.5 and getattr(n, "act_name", "order") != "order":   # breakfast or a chat got in the way
                other = next((i for i in FIXERS[b["kind"]] if i not in busy and i not in j["tried"]), None) if h - j["at"] > 2 else None
                if other:
                    busy.add(other)
                    j["npc"], j["tried"] = other, j["tried"] + [other]
                j["sent"] = h
                self._send(j["npc"], b)
            if j["near"] >= 0.4 or h - j["at"] > 7:       # 7 h: the way was blocked, somebody else helped
                self._drop_job(oid)
                self.repair(oid, by=j["npc"])

    def _send(self, npc: str, b: dict) -> None:
        self.order("n:" + npc, "goto", x=b["x"], y=b["y"], z=b["z"], hours=2.5, anim="hammer" if b["kind"] == "fence" else "repair", label="Чинит: " + b["label"].lower())

    def _drop_job(self, oid: str) -> None:
        j = self.jobs.pop(oid, None)
        if j:
            self.order("n:" + j["npc"], "unfollow")

    def _quested(self, oid: str) -> bool:
        qs = getattr(self.sim, "quests", None)
        return qs is not None and any(p.get("obj") == oid for q in qs.active.values() for s in q["steps"] if s["k"] == "points" and not s["done"] for p in s["points"])

    # -- electricity ----------------------------------------------------------------------------
    def powered(self, building: Optional[str]) -> bool:
        return building not in self.unpowered

    def _rooms(self, building: str) -> list[str]:
        return [r["id"] for lv in self.places.buildings.get(building, {}).get("levels", ()) for r in lv.get("rooms", ())]

    def power(self, building: str, on: bool) -> None:
        (self.unpowered.discard if on else self.unpowered.add)(building)
        self.sim.objects.set(building, power=on)
        if not on:
            self._dark()

    def _dark(self) -> None:
        o = self.sim.objects
        for b in self.unpowered:
            for r in self._rooms(b):
                if o.get(r).get("on"):
                    o.set(r, on=False)

    # -- kinds ------------------------------------------------------------------------------------
    def _make_car_breakdown(self, **_: Any) -> Optional[dict]:
        cars = [p for k in ("car_sedan", "car_hatch", "car_pickup") for p in self.places.props.get(k, ()) if p["id"] not in self.broken]
        self.rng.shuffle(cars)
        for c in cars:
            t = self._beside(c)
            if t is None:
                continue
            near = sorted((math.hypot(b["x"] - c["x"], b["z"] - c["z"]), i) for i, b in self.places.buildings.items() if i.startswith("house_") and int(i[6:]) <= 30)
            own = next((i for i, r in RESIDENTS.items() if r[1] >= 18 and near and person(i) == near[0][1]), None)
            if own in ("alexander", "kirill", None):
                own = self._adult("alexander", "kirill")
            self._mark(c["id"], "car", t, person(own), "мотор")
            return {"title": "Сломалась машина", "text": f"У {decl(RESIDENTS[own][0], 'r')} не заводится машина", "npc": own, "obj": c["id"], "place": near[0][1] if near else "poi_parking",
                    "where": self.places.bname(near[0][1]) if near else "Парковка", "x": t["x"], "y": t["y"], "z": t["z"], "rotY": t["rotY"]}
        return None

    def _beside(self, c: dict) -> Optional[dict]:
        """Standing spot by the bonnet or by the side of a car."""
        r = c.get("rotY", 0.0)
        for a, d in ((0, 2.7), (math.pi / 2, 1.6), (-math.pi / 2, 1.6), (math.pi, 2.7)):
            t = self.places.pt(c["x"] + math.sin(r + a) * d, c["z"] + math.cos(r + a) * d, "Машина", 0.9, r + a + math.pi)
            if t and self.places.reach(t):
                return t
        return None

    def _make_lost_wallet(self, **_: Any) -> Optional[dict]:
        n = self._adult()
        spots = [s for s in ("poi_park", "poi_plaza", "poi_lake", "poi_beach", "poi_garden", "poi_forest") if s in self.places.pois]
        self.rng.shuffle(spots)
        for s in spots if n else ():
            p = self.places.pois[s]
            l = self.places.around(p["x"], p["z"], 1, max(4.0, float(p.get("r", 6))), self.rng, self.places.poi_name(s))
            if l:
                money = min(120, int(self.eco.balance(n) * 0.4))
                self.eco.transfer(n, "lost_wallet", money, "потерянный кошелёк")
                return {"title": "Потерян кошелёк", "text": f"{RESIDENTS[n][0]} ищет потерянный кошелёк", "npc": n, "money": money, "place": s, "where": self.places.poi_name(s),
                        "x": l[0]["x"], "y": l[0]["y"], "z": l[0]["z"]}
        return None

    def _end_lost_wallet(self, e: dict, how: str, by: Optional[str]) -> None:
        self.eco.transfer("lost_wallet", e["npc"], e["money"], "кошелёк найден")
        who = "нашёлся добрый человек" if by and is_player(by) else "участковый Борис обошёл все скамейки"
        self.write(f"Кошелёк вернулся к {decl(RESIDENTS[e['npc']][0], 'd')}: {who}", "👛")

    def _make_shop_shortage(self, shop: Optional[str] = None, **_: Any) -> Optional[dict]:
        shop = shop or self.rng.choice(["pub_shop", "pub_bakery", "pub_cafe"])
        s = self._house_spot(shop)
        if not s:
            return None
        st = self.eco.stock[shop]
        gone = self.rng.sample([i for i in st if st[i] > 0], min(6, len(st)))
        lost = {i: st[i] for i in gone}
        for i in gone:                                  # the truck has them: they arrive with the next delivery
            st[i] = 0
        h = now_h(self.sim)
        self.eco.block_delivery(shop, h + KINDS["shop_shortage"][3])
        self.eco.orders.append({"shop": shop, "items": lost, "eta": h + 1})
        names = ", ".join(self.eco.items[i]["name"].lower() for i in gone[:3])
        return {**s, "title": "Товар закончился", "text": f"{self.places.bname(shop)}: закончились {names}. Машина застряла в пути", "shop": shop}

    def _end_shop_shortage(self, e: dict, how: str, by: Optional[str]) -> None:
        self.eco.deliver_now(e["shop"])
        self.write(f"{e['where']}: товар снова на полках", "📦")

    def _make_rain_help(self, **_: Any) -> Optional[dict]:
        n = self._adult()
        s = self._house_spot(person(n)) if n else None
        return s and {**s, "title": "Бельё под дождём", "text": f"У {decl(RESIDENTS[n][0], 'r')} мокнет бельё во дворе", "npc": n}

    def _end_rain_help(self, e: dict, how: str, by: Optional[str]) -> None:
        if not by:
            self.say(e["npc"], "Всё промокло… Придётся сушить у печки.", 5)

    def _make_lost_pet(self, species: Optional[str] = None, pet: Optional[str] = None, **_: Any) -> Optional[dict]:
        q = self.sim.quests
        pool = [p for p, d in PETS.items() if (pet in (None, p)) and (species in (None, d[2])) and q.ent("a:" + p) is not None
                and not any(e.get("pet") == p for e in self.active.values())]
        spots = [s for s in ("poi_forest", "poi_lake", "poi_beach", "poi_garden", "poi_field", "poi_viewpoint", "poi_park") if s in self.places.pois]
        if not pool or not spots:
            return None
        p, s = self.rng.choice(pool), self.rng.choice(spots)
        poi = self.places.pois[s]
        l = self.places.around(poi["x"], poi["z"], 1, max(5.0, float(poi.get("r", 6))), self.rng)
        if not l:
            return None
        self.order("a:" + p, "stray", x=l[0]["x"], y=l[0]["y"], z=l[0]["z"], hours=KINDS["lost_pet"][3], label="Потерялся")
        nm = named(p)
        return {"title": f"{nm:Пропал/Пропала} {nm}", "text": f"{RESIDENTS[PETS[p][1]][0]} ищет питомца: {nm}", "pet": p, "npc": PETS[p][1], "hint": self.places.poi_name(s), "place": s,
                "where": self.places.poi_name(s), "x": l[0]["x"], "y": l[0]["y"], "z": l[0]["z"], "r": 4.0}

    def _end_lost_pet(self, e: dict, how: str, by: Optional[str]) -> None:
        self.order("a:" + e["pet"], "home")
        nm = named(e["pet"])
        self.write(f"{nm} снова дома" + (". Спасибо тем, кто искал!" if by else f": {nm:нагулялся и пришёл сам/нагулялась и пришла сама}"), "🐾")

    def _make_neighbours_party(self, **_: Any) -> Optional[dict]:
        host = self._adult()
        spots = [s for s in ("poi_park", "poi_garden", "poi_plaza", "poi_beach") if s in self.places.pois]
        s = self._spot(self.rng.choice(spots)) if host and spots else None
        if not s:
            return None
        inv = self._friends(host, 7)
        cost = min(60, int(self.eco.balance(host) * 0.3))
        self.eco.transfer(host, "pub_shop", cost, "угощение для гостей")
        return {**s, "title": "Праздник у соседей", "text": f"{RESIDENTS[host][0]} зовёт на праздник. Место: {s['where']}", "host": "n:" + host, "npc": host, "invited": [host] + inv, "public": True}

    def _end_neighbours_party(self, e: dict, how: str, by: Optional[str]) -> None:
        came = [i for i in e["invited"] if i != e["npc"] and i in e.get("came", ())]
        for i in came:
            self.sim.quests.rel_change(e["npc"], i, 5, "вместе на празднике")
        self.write(f"Праздник удался, гостей пришло: {len(came)}", "🎉")

    def _make_party(self, host: str = "", at: Optional[dict] = None, invited: Any = (), title: str = "Вечеринка", **_: Any) -> Optional[dict]:
        if not at:
            return None
        poi = min(self.places.pois.values(), key=lambda p: math.hypot(p["x"] - at["x"], p["z"] - at["z"]), default=None)
        inside = poi and math.hypot(poi["x"] - at["x"], poi["z"] - at["z"]) < float(poi.get("r", 6)) + 4
        inv = list(invited) + ([norm(host)] if not is_player(host) else [])
        return {"title": title, "text": f"{title}. Место: {at.get('label', '')}", "host": host, "invited": inv, "place": poi["id"] if inside else None, "where": at.get("label", ""),
                "x": at["x"], "y": at["y"], "z": at["z"], "r": 5.0}

    def _make_house_breakdown(self, what: Optional[str] = None, **_: Any) -> Optional[dict]:
        what = what or self.rng.choice(["pipe", "light"])
        l = [i for i, r in RESIDENTS.items() if r[1] >= 18 and r[3] not in ("pub_garage", "poi_site") and person(i) in self.places.buildings and person(i) not in self.unpowered]
        self.rng.shuffle(l)
        for n in l:
            h = person(n)
            s = self._house_spot(h)
            if not s:
                continue
            if what == "pipe":
                f = next((f for f in self.places.buildings[h].get("furniture", ()) if f["kind"] == "kitchen_sink" and f["id"] not in self.broken), None)
                t = f and self.places.thing(f["id"])
                if not t:
                    continue
                self._mark(f["id"], "pipe", t, h, "труба")
                return {**s, "title": "Прорвало трубу", "text": f"{s['where']}: на кухне потоп", "npc": n, "house": h, "what": what, "obj": f["id"]}
            o = f"{h}/fuse"
            self._mark(o, "light", self.places.door(h), h, "пробки")
            self.power(h, False)
            return {**s, "title": "В доме нет света", "text": f"{s['where']}: выбило пробки", "npc": n, "house": h, "what": what, "obj": o}
        return None

    def _end_house_breakdown(self, e: dict, how: str, by: Optional[str]) -> None:
        if e["obj"] in self.broken:
            self.repair(e["obj"])
        if e["what"] == "light":
            self.power(e["house"], True)
        self.write(f"{e['where']}: всё починили", "🔧")

    def _make_visitor(self, **_: Any) -> Optional[dict]:
        s = self._house_spot("pub_inn")
        fn = getattr(self.sim, "spawn_visitor", None)
        if not s or not callable(fn):
            return None
        name, g = self.rng.choice(VISITORS)
        v = fn(name, g, KINDS["visitor"][3])
        if not v:
            return None
        self.eco.transfer("world", "pub_inn", 60, "постояльцы гостиницы")
        return {**s, "title": "Новый гость в городке", "text": f"В гостинице {'остановился' if g == 'm' else 'остановилась'} {name}", "npc": norm(v), "name": name}

    def _end_visitor(self, e: dict, how: str, by: Optional[str]) -> None:
        fn = getattr(self.sim, "remove_visitor", None)
        if callable(fn) and how != "solved":
            fn(e["npc"])
            self.write(f"{e['name']} едет дальше", "🧳")
        elif how == "solved":
            self.write(f"{e['name']}: «Какие здесь добрые люди!»", "🧳")
            e["leave"] = now_h(self.sim) + 10
            self._leaving.append([e["leave"], e["npc"]])

    def _make_market_day(self, **_: Any) -> Optional[dict]:
        s = self._spot("poi_plaza")
        if not s:
            return None
        until = now_h(self.sim) + KINDS["market_day"][3]
        self.eco.open_shops["market"] = until
        self.eco.modifiers["market"] = {"k": 0.85, "until": until}
        for i, n in self.eco.shops["market"]["assort"].items():
            lack = n - self.eco.stock["market"].get(i, 0)
            cost = lack * self.eco.items[i]["price"] * 0.55
            if lack > 0 and self.eco.transfer("market", "world", cost, "закупка товара"):
                self.eco.add_stock("market", i, lack)
        return {**s, "title": "Ярмарка", "anims": ["examine", "talk", "gesture", "laugh"], "text": "На площади ярмарка: мёд, ягоды, шарфы и всё дешевле обычного", "public": True}

    def _end_market_day(self, e: dict, how: str, by: Optional[str]) -> None:
        self.eco.open_shops.pop("market", None)
        self.write("Ярмарка закрылась до следующей недели", "🛒")

    def _make_fishing_contest(self, **_: Any) -> Optional[dict]:
        s = self._spot("poi_pier") or self._spot("poi_lake")
        return s and {**s, "title": "Рыболовный турнир", "anims": ["fish", "cheer", "talk"], "text": "Кто наловит больше всех, получит 80 монет из казны", "public": True, "npc": "mikhail",
                      "invited": ["mikhail", "alexander"], "score": {}}

    def _on_gathered(self, who: Any, item: str = "", n: int = 1, qty: Optional[int] = None, **_: Any) -> None:
        if item == "fish_raw":
            for e in self.active.values():
                if e["kind"] == "fishing_contest":
                    k = eid(who)
                    e["score"][k] = e["score"].get(k, 0) + int(qty or n or 1)

    def _end_fishing_contest(self, e: dict, how: str, by: Optional[str]) -> None:
        sc = e["score"]
        for i in e["invited"]:                           # residents who really stood by the water have their catch
            if i in e.get("came", ()):
                sc[eid(i)] = sc.get(eid(i), 0) + self.rng.randint(2, 6 if i == "mikhail" else 5)
        if not sc:
            self.write("Турнир не состоялся: рыба победила всухую", "🎣")
            return
        w = max(sc, key=sc.get)
        self.eco.transfer("treasury", w, 80, "приз турнира")
        if is_player(w):
            self.eco.reward(w, 0, 25, 4)
            self.bus.push(("player", w), {"type": "toast", "text": f"Вы выиграли турнир: {sc[w]} рыб. Приз 80 монет!", "kind": "success"})
        self.write(f"Турнир выиграл улов из {sc[w]} рыб: {self.name_of(w)}", "🏆")

    def name_of(self, who: str) -> str:
        w = norm(who)
        if is_player(w):
            b = player_body(self.sim, w)
            return str(getattr(b, "name", None) or "гость городка")
        return RESIDENTS[w][0] if w in RESIDENTS else w

    def _make_storm_damage(self, **_: Any) -> Optional[dict]:
        th = [t for t in (self.break_thing(k, cause="буря") for k in ("lamp", "fence", "fence", "lamp")) if t]
        s = self._spot("poi_park") or self._spot("poi_plaza")
        if not th or not s:
            return None
        for h in self.rng.sample(sorted(self.eco.condition), min(6, len(self.eco.condition))):
            self.eco.condition[h] = max(0.0, self.eco.condition[h] - self.rng.uniform(4, 12))
        return {**s, "title": "Последствия бури", "text": f"Буря повредила фонари и заборы, поломок: {len(th)}", "things": th}

    def _end_storm_damage(self, e: dict, how: str, by: Optional[str]) -> None:
        for t in e["things"]:
            if t in self.broken:
                self.repair(t, None if by and is_player(by) else "timur")
        self.write("Следы бури убраны", "🌤️")

    def _make_power_cut(self, **_: Any) -> Optional[dict]:
        st: dict[str, list[str]] = {}
        for b, d in self.places.buildings.items():
            if b.startswith("house_") and d.get("initial") != "plot" and self.places.street(b):
                st.setdefault(self.places.street(b), []).append(b)
        st = {k: v for k, v in st.items() if len(v) >= 2}
        if not st:                                        # no street names: a cluster of neighbours
            hs = [b for b in self.places.buildings if b.startswith("house_")]
            if len(hs) < 2:
                return None
            st = {"Дома рядом": hs[:4]}
        name = self.rng.choice(sorted(st))
        hs = sorted(st[name])[:10]
        s = self._house_spot(hs[0])
        if not s:
            return None
        for b in hs:
            self.power(b, False)
        return {**s, "title": "Отключили свет", "text": f"Без электричества: {name}", "street": name, "houses": hs, "where": name}

    def _end_power_cut(self, e: dict, how: str, by: Optional[str]) -> None:
        for b in e["houses"]:
            if f"{b}/fuse" not in self.broken:
                self.power(b, True)
        self.write(f"{e['street']}: свет снова есть", "💡")

    def _make_birthday(self, **_: Any) -> Optional[dict]:
        n = self._adult()
        s = self._house_spot(person(n)) if n else None
        return s and {**s, "title": "День рождения", "text": f"{RESIDENTS[n][0]} сегодня отмечает день рождения", "npc": n, "host": "n:" + n, "invited": self._friends(n, 4)}

    def _end_birthday(self, e: dict, how: str, by: Optional[str]) -> None:
        for i in e["invited"][:3]:
            self.sim.quests.rel_change(e["npc"], i, 4, "день рождения")

    def _make_concert(self, **_: Any) -> Optional[dict]:
        s = self._spot("poi_plaza")
        return s and {**s, "title": "Концерт на площади", "text": "Максим играет на гитаре. Вход свободный!", "anims": ["dance", "cheer", "laugh", "idle"], "npc": "maxim", "host": "n:maxim",
                      "invited": ["maxim"] + self._friends("maxim", 5), "public": True}

    def _end_concert(self, e: dict, how: str, by: Optional[str]) -> None:
        n = len(e.get("came", ()))
        self.eco.transfer("treasury", "maxim", 15 + 4 * n, "гонорар музыканта")
        self.write(f"Концерт Максима: слушателей {max(0, n - 1)}", "🎸")

    def _make_sick_day(self, **_: Any) -> Optional[dict]:
        n = self._adult("anna", "svetlana")
        s = self._house_spot(person(n)) if n else None
        o = npc_of(self.sim, n) if n else None
        if not s or o is None:
            return None
        if hasattr(o, "ill"):
            o.ill = True
        return {**s, "title": "Болеет сосед", "text": f"{RESIDENTS[n][0]} лежит с простудой", "npc": n}

    def _end_sick_day(self, e: dict, how: str, by: Optional[str]) -> None:
        o = npc_of(self.sim, e["npc"])
        if o is not None and getattr(o, "ill", None):
            o.ill = False
        self.write(f"{RESIDENTS[e['npc']][0]}: температура спала", "🌡️")

    def make_quarrel(self) -> None:
        """Two residents fall out for real."""
        a = self._adult()
        b = self._adult(*[i for i in RESIDENTS if a and RESIDENTS[i][2] == RESIDENTS[a][2]]) if a else None
        if a and b:
            q = self.sim.quests
            q.rel_change(a, b, -30 - q.relation(a, b), "ссора")
            self.write(f"{RESIDENTS[a][0]} и {RESIDENTS[b][0]} поссорились и не разговаривают", "💢")

    # -- time ---------------------------------------------------------------------------------------
    def tick(self, dt: float) -> None:
        self._t += dt
        if self._t < 0.5:
            return
        self._t = 0.0
        h = now_h(self.sim)
        if self._last_h is None or h < self._last_h:
            self._last_h = h
        dh = h - self._last_h
        self._dark()
        self._attendance()
        self._weather()
        self._repairmen(h, min(dh, 0.5))
        for hh in range(math.floor(self._last_h) + 1, math.floor(h) + 1):
            self._hour(hh)
        self._last_h = h
        for e in list(self.active.values()):       # while players are busy with it the end waits for them; their quest has its own term
            lim = e["until"] + (30 if e["held"] and e["kind"] not in ("market_day", "fishing_contest", "concert", "party") else 0)
            if h >= lim:
                self._natural(e)
        for l in list(self._leaving):
            if h >= l[0]:
                self._leaving.remove(l)
                fn = getattr(self.sim, "remove_visitor", None)
                if callable(fn):
                    fn(l[1])

    def _natural(self, e: dict) -> None:
        """Nobody helped in time: residents and life settle it."""
        for o in [e.get("obj"), *e.get("things", ())]:
            if o in self.broken:
                j = self.jobs.get(o)
                self.repair(o, by=j["npc"] if j else FIXERS[self.broken[o]["kind"]][0])
        self.end(e["id"], "natural")

    def _attendance(self) -> None:
        for e in self.active.values():
            if e["invited"] or e["public"]:
                came = e.setdefault("came", [])
                for n in all_npcs(self.sim):
                    if n.id not in came and math.hypot(n.x - e["x"], n.z - e["z"]) <= e["r"] + 4 and activity_of(n)[0] != "sleep":
                        came.append(n.id)

    def _weather(self) -> None:
        w = getattr(self.sim, "weather", None)
        k = getattr(w, "kind", "sunny")
        storm, wet = k == "storm", k in ("rain", "storm")
        if self._was_storm and not storm:
            self._try("storm_damage")
        if wet and not self._was_wet and 8 <= now_h(self.sim) % 24 <= 20:
            self._try("rain_help")
        self._was_storm, self._was_wet = storm, wet

    def _try(self, kind: str) -> bool:
        if now_h(self.sim) - self.last.get(kind, -999) < KINDS[kind][2] or any(e["kind"] == kind for e in self.active.values()):
            return False
        return self.start(kind) is not None

    def _hour(self, hh: int) -> None:
        h, day = hh % 24, hh // 24
        wd = int(getattr(self.sim.clock, "weekday", day % 7)) if day == int(now_h(self.sim) // 24) else day % 7
        if wd == 5 and h == 9:
            self._try("market_day")
        if wd == 6 and h == 10 and getattr(self.sim.weather, "kind", "") != "storm":
            self._try("fishing_contest")
        if day % 3 == 1 and h == 18:
            self._try("concert")
        if h == 11 and self.rng.random() < 0.5 and sum(b["kind"] == "lamp" for b in self.broken.values()) < 2:
            self.break_thing("lamp")
        if h == 13 and self.rng.random() < 0.45 and sum(b["kind"] == "fence" for b in self.broken.values()) < 2:
            self.break_thing("fence")
        if h == 12 and self.rng.random() < 0.25:
            self.make_quarrel()
        if h == 22:
            self._make_up()
        if 7 <= h <= 19 and len(self.active) < 5 and self.rng.random() < 0.36:
            pool = [k for k, v in KINDS.items() if v[1] > 0 and hh - self.last.get(k, -999) >= v[2] and not any(e["kind"] == k for e in self.active.values())]
            if h > 15:
                pool = [k for k in pool if k != "birthday"]
            if h < 12 or h > 18:
                pool = [k for k in pool if k != "neighbours_party"]
            while pool:
                k = self.rng.choices(pool, [KINDS[p][1] for p in pool])[0]
                if self.start(k):
                    break
                pool.remove(k)

    def _make_up(self) -> None:
        """Quarrels fade by themselves, slowly."""
        q = self.sim.quests
        ids = list(RESIDENTS)
        for i, a in enumerate(ids):
            for b in ids[i + 1:]:
                if q.relation(a, b) <= -20 and self.rng.random() < 0.15:
                    q.rel_change(a, b, 12, "остыли")

    # -- persistence -----------------------------------------------------------------------------------
    def to_state(self) -> dict:
        return json.loads(json.dumps({"active": self.active, "broken": self.broken, "unpowered": sorted(self.unpowered), "news": list(self.news), "last": self.last,
                                      "counts": self.counts, "seq": self.seq, "leaving": self._leaving}))

    def load_state(self, st: Optional[dict]) -> None:
        if not st:
            return
        st = json.loads(json.dumps(st))
        self.active, self.broken, self.last = st.get("active", {}), st.get("broken", {}), st.get("last", {})
        self.unpowered, self.seq, self.counts = set(st.get("unpowered", ())), st.get("seq", 0), st.get("counts", {})
        self.news = deque(st.get("news", ()), maxlen=60)
        self._leaving = st.get("leaving", [])
        for o, b in self.broken.items():
            self.sim.objects.set(o, broken=True, repaired=False, **({"on": False} if b["kind"] == "lamp" else {}))
        for b in self.unpowered:
            self.sim.objects.set(b, power=False)
        self.jobs.clear()
        for e in self.active.values():
            if e["kind"] == "lost_pet":
                self.order("a:" + e["pet"], "stray", x=e["x"], y=e["y"], z=e["z"], hours=max(0.5, e["until"] - now_h(self.sim)), label="Потерялся")
