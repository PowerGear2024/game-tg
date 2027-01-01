"""Doors, stateful objects and interaction slots — one authority for players and residents.

`who` is an entity id: 'p:<telegramId>' | 'n:<residentId>' | 'a:<petId>'.
Construction (by Sim):  doors = Doors(world, physics, bus, clock); objects = Objects(world, bus); slots = Slots(world, bus)
"""
from __future__ import annotations

import math
import re
from typing import Any, Callable, Iterable, Optional

DOOR_TIME = 0.45          # s for a full swing
DOOR_HOLD = 2.5           # s before auto-close
DOOR_CLEAR_R = 1.0

# public buildings: [open, close) for players; 0..24 = always. Residents may enter at any time.
OPENING_HOURS: dict[str, tuple[float, float]] = {
    "pub_shop": (8, 21), "pub_cafe": (8, 23), "pub_bakery": (7, 20), "pub_clinic": (0, 24),
    "pub_school": (8, 18), "pub_garage": (8, 20), "pub_police": (0, 24), "pub_post": (8, 19),
    "pub_farm": (6, 21), "pub_flowers": (9, 20), "pub_hall": (8, 21), "pub_inn": (0, 24),
}
# Shops on the ground floor of blocks of flats (`premises`, id 'b_172/2') keep the hours of the people who work there.
PREMISE_HOURS: dict[str, tuple[float, float]] = {
    "cafe": (8, 23), "bakery": (7, 20), "flowers": (9, 20), "salon": (9, 20), "workshop": (8, 20), "cinema": (8, 21),
    "grocery": (8, 21), "clothes": (8, 21), "furniture": (8, 21),
}
SHOP_DOOR = re.compile(r"^([^/]+)/door_shop~(\d+)$")


def hours_of(place: str, use: Optional[str] = None) -> tuple[float, float]:
    """The same table goes to the client (`welcome.hours`), whose rule is frontend/js/access.js; tests/test_access.py compares both."""
    if use is not None:
        return PREMISE_HOURS.get(use, (8, 21))
    return OPENING_HOURS.get(place) or OPENING_HOURS.get(re.sub(r"_\d+$", "", place), (0, 24))     # pub_shop_5 keeps the hours of pub_shop


def hours_text(h: tuple[float, float]) -> str:
    return f"Откроется в {int(h[0])}:00, работает до {int(h[1])}:00"


def to_world(b: dict, lx: float, lz: float, rot: float = 0.0) -> tuple[float, float, float]:
    r = b.get("rotY", 0.0)
    c, s = math.cos(r), math.sin(r)
    return b["x"] + lx * c + lz * s, b["z"] - lx * s + lz * c, rot + r


class Things(dict):
    """id -> record of everything that has a place in the world. Things of a flat in a block (id `b_012/17/...`) and of the upper landings
    (`...~e2f3`) are made when somebody asks for one of them; going through all shows those of flats in use only.
    `inside(place)`: a building without its flats, or one flat; `of(kind)`."""

    def __init__(self, blocks: dict, make: Callable[[Any, Any, Any], Iterable[tuple[str, dict]]]) -> None:
        super().__init__()
        self._blocks, self._make, self._done = blocks, make, set()
        self._at: dict[Any, dict] = {}
        self._kind: dict[Any, dict] = {}

    def _open(self, i: Any) -> None:
        if not isinstance(i, str) or len(i) > 80:
            return
        head, _, rest = i.partition("/")
        b = self._blocks.get(head)
        if b is None:
            return
        no, inner, _ = rest.partition("/")
        if inner:
            if not no.isdecimal() or not no.isascii() or len(no) > 4 or no[0] == "0":
                return
            key = (head, int(no))
        else:
            e, _, f = rest.rpartition("~e")[2].partition("f")
            if not (e.isdecimal() and f.isdecimal() and e.isascii() and f.isascii() and len(e) < 3 and len(f) < 3):
                return
            key = (head, int(e) - 1, int(f))
        if key in self._done:
            return
        self._done.add(key)
        for k, v in self._make(b, key[1:], len(key) == 2):
            if not dict.__contains__(self, k):
                self[k] = v

    def __missing__(self, i: Any) -> dict:
        self._open(i)
        if dict.__contains__(self, i):
            return dict.__getitem__(self, i)
        raise KeyError(i)

    def __contains__(self, i: Any) -> bool:
        if not dict.__contains__(self, i):
            self._open(i)
        return dict.__contains__(self, i)

    def get(self, i: Any, default: Any = None) -> Any:
        return dict.__getitem__(self, i) if i in self else default

    @staticmethod
    def _place(i: str, v: Any) -> Any:
        a = i.split("/")
        return f"{a[0]}/{a[1]}" if len(a) == 3 and a[1].isdecimal() else v.get("b") or v.get("building") if isinstance(v, dict) else v

    def __setitem__(self, i: str, v: Any) -> None:
        if dict.__contains__(self, i):
            del self[i]
        dict.__setitem__(self, i, v)
        self._at.setdefault(self._place(i, v), {})[i] = v
        if isinstance(v, dict):
            self._kind.setdefault(v.get("kind"), {})[i] = v

    def __delitem__(self, i: str) -> None:
        v = dict.pop(self, i)
        self._at.get(self._place(i, v), {}).pop(i, None)
        if isinstance(v, dict):
            self._kind.get(v.get("kind"), {}).pop(i, None)

    def pop(self, i: str, *default: Any) -> Any:
        if not dict.__contains__(self, i) and default:
            return default[0]
        v = self[i]
        del self[i]
        return v

    def inside(self, place: Any) -> list:
        if isinstance(place, str) and "/" in place:
            self._open(place + "/")
        return list(self._at.get(place, {}).values())

    def of(self, kind: str) -> list:
        return list(self._kind.get(kind, {}).values())


def blocks_of(world: dict) -> dict:
    return {b["id"]: b for b in world.get("buildings", ()) if hasattr(b, "flat")}


def _part(b: Any, at: tuple, flat: bool, key: str) -> list:
    return b.flat(*at, key) if flat else b.landing(*at, key)


class Doors:
    """Hooks a glue module may set:
      near(x, y, z, r) -> bool       is any body close to the door (keeps it open)
      whereis(who) -> building_id    lets people inside always get out, whatever their rights are
      access_rules: list[fn(who, building_id) -> bool]   extra permissions (homes.py adds player homes here)
    """

    def __init__(self, world: dict, physics: Any = None, bus: Any = None, clock: Any = None) -> None:
        self.physics, self.bus, self.clock = physics, bus, clock
        self.near: Optional[Callable[[float, float, float, float], bool]] = None
        self.whereis: Optional[Callable[[str], Optional[str]]] = None
        self.unit_of: Optional[Callable[[str], Optional[str]]] = None         # door id -> home (homes.py): a block has many
        self.inside_unit: Optional[Callable[[str], Optional[str]]] = None     # who -> the home he stands in
        self.access_rules: list[Callable[[str, str], bool]] = []
        self.has_key: Optional[Callable[[str, str], bool]] = None             # (who, premises) -> his own business: in at any hour
        self.premises: dict[str, str] = {p["id"]: p["use"] for b in world.get("buildings", ()) for p in b.get("premises", ())}
        self.doors: dict[str, dict] = Things(blocks_of(world), lambda b, at, flat: ((d["id"], self._door(b, d)) for d in _part(b, at, flat, "doors")))        # static info with WORLD x,y,z,rotY
        self.buildings: dict[str, dict] = {}
        self.members: dict[str, set[str]] = {}  # building -> who (owners + family)
        self.guests: dict[tuple[str, str], dict] = {}
        self._st: dict[str, dict] = {}          # only doors that are not in the default state
        self._last_hours_check: Any = None
        for b in world.get("buildings", ()):
            self.buildings[b["id"]] = b
            self.members[b["id"]] = {f"n:{o}" for o in b.get("owners", ())}
            for d in b.get("doors", ()):
                self.doors[d["id"]] = self._door(b, d)
                if physics is not None:
                    physics.set_door(d["id"], 0.0)              # every leaf starts closed, whatever the last town left in the same physics

    @staticmethod
    def _door(b: dict, d: dict) -> dict:
        x, z, rot = to_world(b, d["x"], d["z"], d.get("rotY", 0.0))
        return {**d, "building": b["id"], "x": x, "z": z, "rotY": rot}

    # -- access -----------------------------------------------------------
    def add_member(self, building_id: str, who: str) -> None:
        self.members.setdefault(building_id, set()).add(who)

    def remove_member(self, building_id: str, who: str) -> None:
        self.members.get(building_id, set()).discard(who)

    def is_public(self, building_id: str) -> bool:
        return building_id.startswith("pub_") or self.buildings.get(building_id, {}).get("access") == "public"

    def hours(self, place: str) -> tuple[float, float]:
        return hours_of(place, self.premises.get(place))

    def premise_of(self, door_id: str) -> Optional[str]:
        """'b_172/door_shop~2' -> 'b_172/2'."""
        m = SHOP_DOOR.match(door_id)
        p = f"{m[1]}/{m[2]}" if m else None
        return p if p in self.premises else None

    def closed_text(self, door_id: str) -> str:
        """Why a shop or a public building does not open now; empty for homes and for what is open."""
        d = self.doors.get(door_id)
        place = self.premise_of(door_id) or (d["building"] if d and self.is_public(d["building"]) else None)
        return "" if place is None or self.is_open_hours(place) else f"Сейчас закрыто. {hours_text(self.hours(place))}"

    def is_open_hours(self, building_id: str) -> bool:
        a, b = self.hours(building_id)
        if self.clock is None or (a <= 0 and b >= 24):
            return True
        return a <= self.clock.hour < b

    def is_member(self, who: str, building_id: str) -> bool:
        return who in self.members.get(building_id, ()) or any(r(who, building_id) for r in self.access_rules)

    def can_enter(self, who: Optional[str], building_id: Optional[str]) -> bool:
        if who is None or building_id is None or self.is_member(who, building_id):
            return True
        if self.is_public(building_id):
            return not who.startswith("p:") or self.is_open_hours(building_id)
        g = self.guests.get((who, building_id))
        return bool(g) and g["until"] > self._now()

    def is_guest(self, who: str, building_id: str) -> bool:
        g = self.guests.get((who, building_id))
        return bool(g) and g["until"] > self._now() and not self.is_member(who, building_id)

    def grant_guest(self, who: str, building_id: str, until_abs_hours: float, by: Optional[str] = None) -> None:
        self.guests[(who, building_id)] = {"until": float(until_abs_hours), "by": by}

    def revoke(self, who: str, building_id: str) -> None:
        self.guests.pop((who, building_id), None)

    def _now(self) -> float:
        return float(getattr(self.clock, "abs_hours", 0.0) or 0.0)

    # -- state ------------------------------------------------------------
    def _s(self, door_id: str) -> dict:
        return self._st.setdefault(door_id, {"open01": 0.0, "target": 0, "locked": False, "hold": 0.0})

    def state(self, door_id: str) -> dict:
        s = self._st.get(door_id)
        if not s:
            return {"open01": 0.0, "target": 0, "locked": False}
        return {"open01": s["open01"], "target": s["target"], "locked": s["locked"]}

    def is_open(self, door_id: str) -> bool:
        return self.state(door_id)["open01"] >= 0.6

    def may_open(self, door_id: str, by: Optional[str]) -> bool:
        d = self.doors.get(door_id)
        if d is None:
            return False
        if by is None:
            return True
        unit = self.unit_of(door_id) if self.unit_of is not None else None
        if unit and unit != d["building"]:               # the front door of a flat or a door inside of it
            return self.inside_unit is not None and self.inside_unit(by) == unit or self.can_enter(by, unit)
        if d["kind"] not in ("entry", "back"):
            return True
        if self.whereis is not None and self.whereis(by) == d["building"]:
            return True
        shop = self.premise_of(door_id)
        if shop and by.startswith("p:") and not self.is_open_hours(shop) and not (self.has_key is not None and self.has_key(by, shop)):
            return False
        return self.can_enter(by, d["building"])

    def open(self, door_id: str, by: Optional[str] = None) -> bool:
        """Start opening. False = unknown door or `by` has no right to enter. by=None forces."""
        if not self.may_open(door_id, by):
            return False
        s = self._s(door_id)
        s["hold"] = DOOR_HOLD
        if not s["target"]:
            s["target"] = 1
            self._push(door_id)
        return True

    def close(self, door_id: str) -> None:
        s = self._st.get(door_id)
        if s and s["target"]:
            s["target"] = 0
            self._push(door_id)

    def lock(self, door_id: str) -> None:
        self._set_lock(door_id, True)

    def unlock(self, door_id: str) -> None:
        self._set_lock(door_id, False)

    def _set_lock(self, door_id: str, v: bool) -> None:
        if door_id in self.doors and self.state(door_id)["locked"] != v:
            self._s(door_id)["locked"] = v
            self._push(door_id)

    def _push(self, door_id: str) -> None:
        if self.bus:
            s = self._st[door_id]
            self.bus.push("all", {"type": "door", "id": door_id, "open": int(s["target"]), "locked": s["locked"]})

    def tick(self, dt: float) -> None:
        leaves = getattr(self.physics, "doors", None) or {}
        for did, s in list(self._st.items()):
            t, o = s["target"], s["open01"]
            if o == t and did in leaves and leaves[did].open != o:      # the house was rebuilt around an open door
                self.physics.set_door(did, o)
            if o != t:
                o = min(1.0, o + dt / DOOR_TIME) if t else max(0.0, o - dt / DOOR_TIME)
                s["open01"] = o
                if self.physics is not None:
                    self.physics.set_door(did, o)
            if t:
                s["hold"] -= dt
                if s["hold"] <= 0:
                    d = self.doors[did]
                    if self.near is not None and self.near(d["x"], d["y"], d["z"], DOOR_CLEAR_R):
                        s["hold"] = 0.3
                    else:
                        self.close(did)
            elif o == 0.0 and not s["locked"]:
                del self._st[did]
        if self.clock is not None:
            q = int(self._now() * 4)
            if q != self._last_hours_check:
                self._last_hours_check = q
                self._apply_hours()

    def _apply_hours(self) -> None:
        now = self._now()
        self.guests = {k: g for k, g in self.guests.items() if g["until"] > now}
        for bid, (a, b) in OPENING_HOURS.items():
            if a <= 0 and b >= 24:
                continue
            want = not self.is_open_hours(bid)
            for d in self.buildings.get(bid, {}).get("doors", ()):
                if d["kind"] in ("entry", "back"):
                    self._set_lock(d["id"], want)

    def snapshot(self) -> dict[str, dict]:
        return {k: {"open": int(s["target"]), "locked": s["locked"]}
                for k, s in self._st.items() if s["target"] or s["locked"]}

    def to_state(self) -> dict:
        return {"locked": [k for k, s in self._st.items() if s["locked"]],
                "guests": [[w, b, g["until"], g["by"]] for (w, b), g in self.guests.items()]}

    def load_state(self, st: Optional[dict]) -> None:
        for did in (st or {}).get("locked", ()):
            if did in self.doors:
                self._s(did)["locked"] = True
        for w, b, until, by in (st or {}).get("guests", ()):
            self.guests[(w, b)] = {"until": until, "by": by}


class Objects:
    """Arbitrary JSON state per object id. Room lights: id '<buildingId>/<room>' with {'on': bool}."""

    def __init__(self, world: dict, bus: Any = None) -> None:
        self.bus = bus
        self.rooms: dict[str, str] = Things(blocks_of(world), lambda b, at, flat: ((r["id"], b["id"]) for r in _part(b, at, flat, "rooms")))   # room id -> building id
        for b in world.get("buildings", ()):
            for lv in b.get("levels", ()):
                for r in lv.get("rooms", ()):
                    self.rooms[r["id"]] = b["id"]
        self._st: dict[str, dict] = {}

    def get(self, oid: str) -> dict:
        return dict(self._st.get(oid, ()))

    # positional-only id; the state itself must not use the reserved keys 'id' and 'type'
    def set(self, oid: str, /, **state: Any) -> bool:
        cur = self._st.setdefault(oid, {})
        delta = {k: v for k, v in state.items() if k not in ("id", "type") and (k not in cur or cur[k] != v)}
        if not delta:
            return False
        cur.update(delta)
        if self.bus:
            self.bus.push("all", {**delta, "type": "object", "id": oid})
        return True

    def light(self, room_id: str) -> bool:
        return bool(self._st.get(room_id, {}).get("on", False))

    def set_light(self, room_id: str, on: bool) -> bool:
        return self.set(room_id, on=bool(on))

    def tick(self, dt: float) -> None:
        pass

    def snapshot(self) -> dict[str, dict]:
        return {k: dict(v) for k, v in self._st.items() if v}

    def to_state(self) -> dict:
        return self.snapshot()

    def load_state(self, st: Optional[dict]) -> None:
        self._st = {k: dict(v) for k, v in (st or {}).items()}


class Slots:
    """Seats, beds, work spots. `interact(id)` gives every Interact (outdoor and indoor) in WORLD coordinates:
    {id,kind,label,b,level,x,y,z,rotY,ref,tags,slots:[{x,y,z,rotY,pose,ax,ay,az,arot}]} (a* = approach point of the slot).
    An Interact without slots gets one virtual 'stand' slot at its approach point, so stations can be occupied too.
    take/release broadcast `slot`/`unslot`; the caller moves the body: take -> slot pos, release -> returned approach pos.
    """

    def __init__(self, world: dict, bus: Any = None) -> None:
        self.bus = bus
        self.items: dict[str, dict] = Things(blocks_of(world), lambda b, at, flat: ((i["id"], self._item(i, b)) for i in _part(b, at, flat, "interact")))
        self._held: dict[tuple[str, int], str] = {}
        self._by: dict[str, tuple[str, int]] = {}
        for it in world.get("interact", ()):
            self._add(it, None)
        for b in world.get("buildings", ()):
            for it in b.get("interact", ()):
                self._add(it, b)

    def _add(self, it: dict, b: Optional[dict]) -> None:
        self.items[it["id"]] = self._item(it, b)

    @staticmethod
    def _item(it: dict, b: Optional[dict]) -> dict:
        def w(x: float, z: float, r: float) -> tuple[float, float, float]:
            return to_world(b, x, z, r) if b else (x, z, r)
        x, z, rot = w(it["x"], it["z"], it.get("rotY", 0.0))
        y = it.get("y", 0.0)
        out = {**it, "b": it.get("b") or (b["id"] if b else None), "level": it.get("level", 0),
               "x": x, "y": y, "z": z, "rotY": rot, "tags": list(it.get("tags") or ()), "slots": []}
        for s in it.get("slots") or ():
            sx, sz, sr = w(s["x"], s["z"], s.get("rotY", 0.0))
            ax, az = x, z
            if s.get("ax") is not None and s.get("az") is not None:
                ax, az, _ = w(s["ax"], s["az"], 0.0)
            out["slots"].append({"x": sx, "y": s.get("y", y), "z": sz, "rotY": sr, "pose": s.get("pose", "stand"),
                                 "ax": ax, "ay": s.get("ay", y), "az": az, "arot": rot})
        if not out["slots"]:
            out["slots"].append({"x": x, "y": y, "z": z, "rotY": rot, "pose": "stand",
                                 "ax": x, "ay": y, "az": z, "arot": rot})
        return out

    def interact(self, interact_id: str) -> Optional[dict]:
        return self.items.get(interact_id)

    def find(self, kinds: Iterable[str] | str, building: Optional[str] = None) -> list[dict]:
        ks = {kinds} if isinstance(kinds, str) else set(kinds)
        if building is not None:
            return [i for i in self.items.inside(building) if i["kind"] in ks]
        return [i for k in sorted(ks) for i in self.items.of(k)]

    def free(self, interact_id: str) -> list[int]:
        it = self.items.get(interact_id)
        return [i for i in range(len(it["slots"])) if (interact_id, i) not in self._held] if it else []

    def holder(self, interact_id: str, slot: int = 0) -> Optional[str]:
        return self._held.get((interact_id, slot))

    def of(self, who: str) -> Optional[tuple[str, int]]:
        return self._by.get(who)

    def take(self, interact_id: str, slot: int, who: str) -> bool:
        it = self.items.get(interact_id)
        if it is None or not 0 <= slot < len(it["slots"]):
            return False
        cur = self._held.get((interact_id, slot))
        if cur is not None:
            return cur == who
        if who in self._by:
            self._drop(who)
        self._held[(interact_id, slot)] = who
        self._by[who] = (interact_id, slot)
        s = it["slots"][slot]
        if self.bus:
            self.bus.push("all", {"type": "slot", "who": who, "interactId": interact_id, "slot": slot,
                                  "pos": [round(s["x"], 3), round(s["y"], 3), round(s["z"], 3)],
                                  "rot": round(s["rotY"], 3), "pose": s["pose"]})
        return True

    def _drop(self, who: str) -> Optional[dict]:
        key = self._by.pop(who, None)
        if key is None:
            return None
        self._held.pop(key, None)
        return self.items[key[0]]["slots"][key[1]]

    def release(self, who: str) -> Optional[dict]:
        """Free the slot of `who`. Returns {'id','slot','pos':(x,y,z),'rot'} = approach point to stand on, or None."""
        key = self._by.get(who)
        s = self._drop(who)
        if s is None:
            return None
        pos, rot = (s["ax"], s["ay"], s["az"]), s["arot"]
        if self.bus:
            self.bus.push("all", {"type": "unslot", "who": who, "pos": [round(v, 3) for v in pos], "rot": round(rot, 3)})
        return {"id": key[0], "slot": key[1], "pos": pos, "rot": rot}

    def snapshot(self) -> list[dict]:
        out = []
        for who, (iid, i) in self._by.items():
            s = self.items[iid]["slots"][i]
            out.append({"who": who, "interactId": iid, "slot": i, "pos": [s["x"], s["y"], s["z"]],
                        "rot": s["rotY"], "pose": s["pose"]})
        return out

    def to_state(self) -> dict:
        return {w: [i, s] for w, (i, s) in self._by.items()}

    def load_state(self, st: Optional[dict]) -> None:
        for who, (iid, slot) in (st or {}).items():
            if iid in self.items and slot < len(self.items[iid]["slots"]) and (iid, slot) not in self._held:
                self._held[(iid, slot)] = who
                self._by[who] = (iid, slot)
