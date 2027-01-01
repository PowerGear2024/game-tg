"""Скорая помощь: где ближайшие вода, еда, тепло и постель и в какой клинике игрок придёт в себя (CONTRACT §8). Владелец LIFE.

  Aid(sim).nearest(pid, need) -> {label, x, y, z, dist, door?, tap?, lift?} | {label, item} (еда уже в сумке) | None
  Aid(sim).clinic(body)       -> {name, building, pos, rot} ближайшей клиники в CLINIC_NEAR метрах | None
"""
from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Tuple

CLINIC_NEAR = 500.0
MEAL_COINS = 12            # с такими деньгами уже можно поесть
FOOD_PLACES = ("cafe", "bakery", "shop")
Spot = Tuple[float, float, float, str, Optional[str]]          # x, y, z, подпись, здание (или None на улице)


class Aid:
    def __init__(self, sim: Any) -> None:
        self.sim = sim
        self._water: Optional[List[Spot]] = None
        self._pubs: Optional[Dict[str, Dict[str, Any]]] = None

    # ---- места
    def pubs(self) -> Dict[str, Dict[str, Any]]:
        if self._pubs is None:
            self._pubs = {b["id"]: b for b in (getattr(self.sim, "world", None) or {}).get("buildings", ()) if b["id"].startswith("pub_")}
        return self._pubs

    def _entry(self, b: Dict[str, Any]) -> Tuple[float, float, float]:
        q = (getattr(getattr(self.sim, "places", None), "entry", None) or {}).get(b["id"])
        return (q["x"], q["y"], q["z"]) if q else (b["x"], b.get("y", 0.0), b["z"])

    def _open(self, bid: Optional[str]) -> bool:
        s = self.sim
        return bid is None or (not hasattr(s, "usable") or s.usable(bid)) and (not hasattr(s, "is_open") or s.is_open(bid))

    def _sells(self, bid: str) -> bool:
        """The till closes before the door does."""
        eco = getattr(self.sim, "economy", None)
        if not hasattr(eco, "branch"):
            return True
        shop = bid if bid in eco.shops else (eco.branch(bid, None) or (None,))[0]
        return shop is None or eco.is_open(shop)

    @staticmethod
    def _gives_water(it: Dict[str, Any]) -> bool:
        from .actions import classify
        return classify(it) in ("drink", "well") and "own" not in (it.get("tags") or ())

    def water(self) -> List[Spot]:
        """Колодцы на улице и краны в общественных зданиях."""
        if self._water is None:
            w = getattr(self.sim, "world", None) or {}
            self._water = [(i["x"], i.get("y", 0.0), i["z"], "Колодец" if i.get("kind") == "well" else "Питьевой фонтанчик", None) for i in w.get("interact", ()) if self._gives_water(i)]
            for b in self.pubs().values():
                if any(self._gives_water(i) for i in b.get("interact", ())):
                    self._water.append((*self._entry(b), f"Кран: {b.get('name') or 'здание рядом'}", b["id"]))
        return self._water

    def _home(self, pid: Any, kind: str, label: str) -> List[Spot]:
        """Своё жильё; если игрок уже внутри — сам кран или кровать."""
        homes, body = getattr(self.sim, "homes", None), self._body(pid)
        h = homes.home_of(pid) if homes is not None else None
        if not h or body is None:
            return []
        place, slots = homes.place_of(pid), getattr(self.sim, "slots", None)
        if kind == "bed":
            at = homes.bed_place(str(h["bed"]))
            if at is not None and homes.unit_of(body) == place:
                return [(*at["stand"], label, None)]
        elif homes.unit_of(body) == place and slots is not None:
            from .actions import classify
            for it in slots.items.inside(place):
                if classify(it) == "drink":
                    return [(it["x"], it["y"], it["z"], label, None)]
        b = homes.buildings.get(h["building"])
        return [(*self._entry(b), label, None)] if b else []

    def _mine(self, pid: Any, need: str) -> List[Dict[str, Any]]:
        """Своя кровать или кран, как их видит задание: из подъезда на свой этаж, с улицы к двери своего подъезда."""
        camp, (kind, do, label) = getattr(self.sim, "campaign", None), {"energy": ("bed", "sleep_own", "Ваша кровать"), "thirst": ("sink", "drink", "Кран у вас дома"), "warmth": ("sink", "drink", "Ваш дом")}[need]
        q = camp._own(str(pid).removeprefix("p:"), do) if camp is not None and self._body(pid) is not None else None
        if q:
            return [{k: q[k] for k in ("x", "y", "z", "door", "lift") if k in q} | {"label": label}]
        return [dict(zip(("x", "y", "z", "label"), s)) for s in self._home(pid, kind, label)]

    def _fridge(self, pid: Any) -> List[Dict[str, Any]]:
        """Еда, что лежит дома: ночью она выручает, когда всё закрыто."""
        homes, camp = getattr(self.sim, "homes", None), getattr(self.sim, "campaign", None)
        h, known = homes.home_of(pid) if homes is not None else None, self.sim.vitals.items
        if not h or camp is None or not any(n > 0 and (known.get(i) or {}).get("kind") == "food" for i, n in (h.get("chest") or {}).get("items", {}).items()):
            return []
        q = camp._own(str(pid).removeprefix("p:"), "eat")
        return [{k: q[k] for k in ("x", "y", "z", "door", "lift") if k in q} | {"label": "Ваш холодильник"}] if q else []

    def _shops(self, pid: Any, need: str) -> List[Dict[str, Any]]:
        """Открытые сейчас лавки, где продают еду или воду: в большом городе они на первых этажах, а не только в отдельных зданиях."""
        from .vitals import balance
        near = getattr(getattr(self.sim, "campaign", None), "near", None)
        if near is None or not near.on or balance(self.sim, pid) < MEAL_COINS:
            return []
        c = {"cat": ["food"]} if need == "hunger" else {"item": "water"}
        return [{"x": q["x"], "y": 0.0, "z": q["z"], "label": q["name"], "door": True} for q in near.shops() if near._has(q, c) and near._open(q["id"]) and self.sim.economy.is_open(q["shop"]) and self._open(q["id"].split("/")[0] if q["id"].startswith("pub_") else None)]

    def _body(self, pid: Any) -> Any:
        from .vitals import player_of
        return player_of(self.sim, pid)

    # ---- ответ
    def nearest(self, pid: Any, need: str) -> Optional[Dict[str, Any]]:
        b = self._body(pid)
        if b is None:
            return None
        spots: List[Spot] = []
        if need in ("thirst", "hunger"):
            bag = self._bag(b, "drink" if need == "thirst" else "food")
            if bag:
                return bag
        more: List[Dict[str, Any]] = []
        if need == "thirst":
            spots, more = self.water(), self._mine(pid, need) + self._shops(pid, need)
        elif need == "hunger":
            more = self._shops(pid, need) + self._fridge(pid)
            spots = [] if more else self._food(pid)
        elif need == "energy":
            more = self._mine(pid, need)
        elif need == "warmth":
            spots, more = self._warm(), self._mine(pid, need)
        L = more + [{"x": x, "y": y, "z": z, "label": label, **({"door": True, "tap": need == "thirst"} if at else {}), **({"door": True, "meal": True} if label.startswith("Бесплатный обед") else {})} for x, y, z, label, at in spots if self._open(at)]
        if not L:
            return None
        d = lambda q: math.hypot(q["x"] - b.x, q["z"] - b.z)
        q = min(L, key=d)
        return {**q, **{k: round(q[k], 1) for k in "xyz"}, "dist": round(d(q))}

    def _bag(self, body: Any, kind: str) -> Optional[Dict[str, Any]]:
        things, known = getattr(body, "items", None) or {}, self.sim.vitals.items
        for i, n in things.items() if isinstance(things, dict) else ():
            d = known.get(i) or {}
            if n > 0 and d.get("kind") == kind and not d.get("medicine") and (d.get("restores") or {}).get("hunger" if kind == "food" else "thirst", 0) > 0:
                return {"label": f"{d.get('name', i)} у вас в сумке", "item": i}
        return None

    def _food(self, pid: Any) -> List[Spot]:
        from .vitals import balance, who_of
        if balance(self.sim, pid) >= MEAL_COINS:
            out = [(*self._entry(b), b.get("name") or "Еда", b["id"]) for b in self.pubs().values() if b.get("kind") in FOOD_PLACES and self._open(b["id"]) and self._sells(b["id"])]
            if out:
                return out
        living = getattr(getattr(self.sim, "economy", None), "living", None)
        if living is None:
            return []
        who, row = who_of(pid), living.row(who_of(pid))
        from .living import T
        if row["meals"] < T["freeMeals"] and row["mealDay"] != int(float(self.sim.clock.abs_hours) // 24):
            return [(q["x"], 0.0, q["z"], f"Бесплатный обед: {q['name']}", None) for q in living.canteens(who) if q.get("x") is not None]
        j = self.job(pid)
        return [(j["x"], 0.0, j["z"], f"Работа и обед после смены: {j['placeName']}", None)] if j else []

    def job(self, pid: Any) -> Optional[Dict[str, Any]]:
        """Ближайшая простая работа: берут и голодных, и без опыта."""
        from .vitals import who_of
        work = getattr(getattr(self.sim, "economy", None), "work", None)
        jobs = work.offers(who_of(pid), 3) if work is not None else []
        j = next((j for j in jobs if j["easy"]), jobs[0] if jobs else None)
        if not j:
            return None
        door, b = self.sim.economy.entrance(j["place"]), self._body(pid)           # ведём к двери, а не в середину здания
        at = door if door["x"] is not None else j
        return {**{k: j[k] for k in ("title", "placeName", "shiftPay")}, "x": at["x"], "z": at["z"], "dist": round(math.hypot(at["x"] - b.x, at["z"] - b.z))}

    def _warm(self) -> List[Spot]:
        """Открытые здания и подъезды."""
        homes, out = getattr(self.sim, "homes", None), []
        for b in self.pubs().values():
            out.append((*self._entry(b), b.get("name") or "Тёплое здание", b["id"]))
        for i in getattr(homes, "blocks", ()):
            b = homes.buildings[i]
            out.append((*self._entry(b), f"Тёплый подъезд: {b.get('address') or 'дом рядом'}", i))
        return out

    def clinic(self, body: Any) -> Optional[Dict[str, Any]]:
        """Койка в ближайшей клинике: место рядом с ней, где можно встать."""
        s, near = self.sim, []
        for b in self.pubs().values():
            d = math.hypot(b["x"] - body.x, b["z"] - body.z)
            if b.get("kind") == "clinic" and d <= CLINIC_NEAR and (not hasattr(s, "usable") or s.usable(b["id"])):
                near.append((d, b["id"]))
        slots, phys = getattr(s, "slots", None), getattr(s, "physics", None)
        for _, bid in sorted(near):
            b = self.pubs()[bid]
            out = {"name": b.get("name") or "Клиника", "building": bid}
            for i in b.get("interact", ()):
                it = slots.interact(i["id"]) if slots is not None and i["kind"] == "lie" else None
                for n in slots.free(it["id"]) if it else ():
                    q = it["slots"][n]
                    if phys is None or not hasattr(phys, "can_stand") or phys.can_stand(q["ax"], q["az"], q["ay"]):
                        return {**out, "pos": (q["ax"], q["ay"], q["az"]), "rot": q["arot"]}
            if hasattr(s, "inner_point") and bid in s.places.entry:
                try:
                    return {**out, "pos": tuple(s.inner_point(bid)[:3]), "rot": 0.0}
                except IndexError:
                    continue
        return None
