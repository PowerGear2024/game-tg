"""Ближайшие места для дел кампании в большом городе: магазин, работа, столовая, собеседник, трамвай. Владелец NEWBIE.

Квартиры новичков разбросаны по всему городу, поэтому дело первых дней не называет дом, а просит «ближайший магазин». Выбор держится, пока место
подходит: стрелка не прыгает, когда игрок подходит к другому дому.

  Nearby(sim).target(pid, cond, skip) -> {x, y, z, label} | {wait: "Откроется в 8:00"} | None
  Nearby(sim).by_tram(pid, target)    -> цель на остановке или там, где выходить, если идти пешком далеко
  Nearby(sim).at_stop(body)           -> стоит ли игрок на остановке
"""
from __future__ import annotations

import math
from typing import Any, Dict, Iterable, List, Optional, Tuple

from .vitals import pget, player_of, who_of

FAR = 450.0                 # дальше этого по прямой предлагаем трамвай
AHEAD = 150.0               # настолько ближе должно быть другое место, чтобы передумать
TALK = 45.0                 # м до собеседника на улице; дальше зовёт магазин
NOTICE = 12.0               # м, с которых прохожий замечает новичка и ждёт
STOP_R = 12.0
FOOD_USES = ("grocery", "bakery", "cafe")
FOOD_SHOPS = ("pub_shop", "pub_bakery", "pub_cafe", "pub_farm")
LATER = {"transport_driver", "taxi_driver"}         # не первая работа: сначала надо знать город
VERBS = {"buy", "talk", "earn", "work", "meal", "tram"}


class Nearby:
    def __init__(self, sim: Any) -> None:
        self.sim = sim
        self._keep: Dict[Tuple[str, str], str] = {}
        self._waited: Dict[Tuple[str, str], float] = {}
        self._shops: Optional[List[Dict[str, Any]]] = None
        self._sells: Dict[Tuple[str, str], bool] = {}

    @property
    def on(self) -> bool:
        """Только большой город: в маленьком квартале всё рядом и названо по имени."""
        return any(t.get("kind") == "tram" for t in (getattr(self.sim, "world", None) or {}).get("transit") or ())

    # ---- магазины
    def shops(self) -> List[Dict[str, Any]]:
        if self._shops is None:
            eco, out = self.sim.economy, []
            for b in self.sim.world.get("buildings", ()):
                if b["id"].startswith("pub_"):
                    shop = b["id"] if b["id"] in eco.shops else (eco.branch(b["id"], None) or (None,))[0]
                    if shop:
                        out.append({"id": b["id"], "shop": shop, "use": "", "name": b.get("name") or "Магазин", **eco.entrance(b["id"])})
                for p in b.get("premises", ()):
                    n = p["id"].rpartition("/")[2]
                    got = eco.branch(b["id"], f"{b['id']}/sales~{n}")
                    if got:
                        out.append({"id": p["id"], "shop": got[0], "use": p["use"], "name": got[1], **eco.entrance(b["id"], f"door_shop~{n}")})
            self._shops = [q for q in out if q["x"] is not None]
        return self._shops

    def _has(self, q: Dict[str, Any], c: Dict[str, Any]) -> bool:
        k = (q["id"], repr([c.get("item"), c.get("cat")]))
        if k not in self._sells:
            eco, camp = self.sim.economy, self.sim.campaign
            if "item" not in c and (q["use"] not in FOOD_USES if q["use"] else q["shop"] not in FOOD_SHOPS):
                self._sells[k] = False                          # за едой не посылают в мебельный или в поликлинику
            else:
                goods = [i["id"] for i in eco.branch_view(eco.branch(q["id"].split("/")[0], "~" + q["id"].rpartition("/")[2]))["items"]] if q["use"] else list(eco.shops[q["shop"]]["assort"])
                f = {x: c[x] for x in ("item", "cat") if x in c}
                self._sells[k] = any(camp._fits(f, {"item": i}) for i in goods)
        return self._sells[k]

    # ---- выбор
    def _stick(self, pid: str, key: str, b: Any, L: Iterable[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        d = lambda q: math.hypot(q["x"] - b.x, q["z"] - b.z)
        L = list(L)
        best = min(L, key=d, default=None)
        old = next((q for q in L if q["id"] == self._keep.get((pid, key))), None)
        if old is not None and d(old) <= d(best) + AHEAD:
            best = old
        if best is not None:
            self._keep[pid, key] = best["id"]
        return best

    def _open(self, place: str) -> bool:
        return self.sim.doors.is_open_hours(place) and (not hasattr(self.sim, "usable") or self.sim.usable(place.split("/")[0]))

    def target(self, pid: str, c: Dict[str, Any], skip: Iterable[str] = ()) -> Optional[Dict[str, Any]]:
        b, do = player_of(self.sim, pid), c["do"]
        if b is None or not self.on:
            return None
        if do == "tram" and c.get("to"):
            return self.by_tram(pid, self.sim.campaign.place_target(c["to"]), must=True)
        if c.get("near") == "stop" or do == "tram":
            q = self._stick(pid, "stop", b, self.stops())
            return self._at(q, f"Остановка «{q['name']}»") if q else None
        if do == "buy":
            L = [q for q in self.shops() if self._has(q, c)]
            return self._shop(pid, b, L, "buy" + repr(c.get("item")))
        if do in ("earn", "work"):
            L = [{"id": f"{j['place']}:{j['job']}", "job": j["job"], "title": j["title"], "easy": j["easy"], "x": j["x"], "z": j["z"], "label": f"{j['title']}: {j['placeName']}"}
                 for j in self.sim.work.offers(who_of(pid), 5) if j["job"] == c.get("job", j["job"]) and j["job"] not in LATER]
            q = self._stick(pid, "job", b, [x for x in L if x["easy"]] or L)          # первая смена там, где берут без опыта, уставших и голодных
            return {**self._at(q, q["label"]), "job": q["job"], "title": q["title"]} if q else None      # на месте по job появляется кнопка «Выйти на смену»
        if do == "meal":
            L = self.sim.living.canteens(who_of(pid), 3)
            q = self._stick(pid, "meal", b, L)
            return {**self._at(q, f"Столовая: {q['name']}"), "door": True, "meal": True} if q else None
        if do == "talk":
            return self._talk(pid, b, set(skip))
        return None

    @staticmethod
    def _at(q: Dict[str, Any], label: str) -> Dict[str, Any]:
        return {"x": round(q["x"], 1), "y": 0.0, "z": round(q["z"], 1), "label": label, "near": True}

    def _shop(self, pid: str, b: Any, L: List[Dict[str, Any]], key: str) -> Optional[Dict[str, Any]]:
        eco = self.sim.economy                      # дверь лавки открыта дольше, чем касса: вечером купить уже нельзя
        q = self._stick(pid, key, b, [x for x in L if self._open(x["id"]) and eco.is_open(x["shop"])])
        if q is not None:
            return {**self._at(q, q["name"]), "door": True}
        near = sorted(L, key=lambda x: math.hypot(x["x"] - b.x, x["z"] - b.z))[:3]
        if not near:
            return None
        h = self.sim.clock.hour
        opens = lambda x: max(self.sim.doors.hours(x["id"])[0], eco.shops[x["shop"]]["open"][0])
        q = min(near, key=lambda x: (opens(x) - h) % 24)
        return {"wait": f"{q['name']} откроется в {int(opens(q))}:00"}

    def _talk(self, pid: str, b: Any, seen: set) -> Optional[Dict[str, Any]]:
        """Кто-то рядом на улице или за прилавком, с кем ещё не говорили; иначе ближайший магазин, где сейчас есть продавец."""
        folk, L = self.sim.folk, []
        for n in [*self.sim.npcs.values(), *(folk.active.values() if folk is not None else ())]:
            if n.id in seen or getattr(n, "asleep", False) or abs(n.y - b.y) > 2.5 or math.hypot(n.x - b.x, n.z - b.z) > TALK or getattr(n, "tramcar", None) is not None:
                continue
            at = self.sim.physics.locate(n.x, n.y + 0.05, n.z)[0]
            if at is None or self.sim.doors.is_public(at) or self.sim.homes.unit_of(n) is None and at == getattr(b, "building", None):
                L.append({"id": n.id, "x": n.x, "z": n.z, "y": n.y, "name": n.name})
        q = self._stick(pid, "talk", b, L)
        if q is not None:
            self._notice(pid, b, q["id"])
            return {"x": round(q["x"], 1), "y": round(q["y"], 1), "z": round(q["z"], 1), "label": q["name"], "who": f"n:{q['id']}"}
        if folk is None:
            return None
        open_ = []
        for s in self.shops():
            if math.hypot(s["x"] - b.x, s["z"] - b.z) < FAR and self._open(s["id"]):
                who = folk.on_duty(s["id"])
                if who is not None and who not in seen:
                    open_.append(s)
        q = self._stick(pid, "seller", b, open_)
        return {**self._at(q, q["name"]), "door": True} if q else None

    def _notice(self, pid: str, b: Any, nid: str) -> None:
        """За идущим прохожим не надо гнаться: вблизи он сам остановится и подождёт, но не чаще раза в полминуты."""
        n = self.sim.npcs.get(nid) or self.sim.folk.active.get(nid)
        now = self.sim.clock.abs_hours
        if n is not None and n.speed > 0.3 and math.hypot(n.x - b.x, n.z - b.z) < NOTICE and now - self._waited.get((pid, nid), -9.0) > 0.25 and self.sim.social.wait_for(n, who_of(pid)):
            self._waited = {k: v for k, v in self._waited.items() if now - v < 1.0}
            self._waited[pid, nid] = now

    # ---- трамвай
    def stops(self) -> List[Dict[str, Any]]:
        return list({q["id"]: q for ln in self.sim.transport.lines for q in ln.stops}.values())

    def at_stop(self, body: Any) -> bool:
        return self.on and any(math.hypot(q["x"] - body.x, q["z"] - body.z) <= STOP_R for q in self.stops())

    def by_tram(self, pid: str, t: Optional[Dict[str, Any]], must: bool = False) -> Optional[Dict[str, Any]]:
        """Далёкая цель: сначала остановка, в вагоне остановка, где выходить. Близкая или неудобная для трамвая цель не меняется (must: всё равно ехать)."""
        b = player_of(self.sim, pid)
        if not t or t.get("x") is None or b is None or not self.on:
            return t
        to = lambda q: math.hypot(q["x"] - t["x"], q["z"] - t["z"])
        ride = self.sim.transport.rides.get(who_of(pid))
        if ride is not None:
            q = min(ride.car.line.stops, key=to)
            return {**self._at(q, f"Выйти: «{q['name']}»"), "tram": ride.car.line.number, "goal": t["label"]}
        d = math.hypot(t["x"] - b.x, t["z"] - b.z)
        if d < FAR and not must:
            return t
        here = lambda q: math.hypot(q["x"] - b.x, q["z"] - b.z)
        ways = []
        for ln in self.sim.transport.lines:
            z = min(ln.stops, key=to)
            ways.append((ln, min((q for q in ln.stops if not must or q["id"] != z["id"]), key=here), z))
        ln, a, z = min(ways, key=lambda r: here(r[1]) + to(r[2]))
        if not must and (a["id"] == z["id"] or here(a) + to(z) > d):
            return t
        return {**self._at(a, f"Трамвай {ln.number} до «{z['name']}»"), "tram": ln.number, "goal": t["label"]}
