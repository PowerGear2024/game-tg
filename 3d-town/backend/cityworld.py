"""The big city for the server (CONTRACT §24): shared/world/ -> one world.

    world, town = load(folder)
world   for Physics and Nav: index and all chunks joined; blocks of flats stay compact (world/arch.py works a storey out when needed)
town    the same for the simulation: its blocks are `Block` records. 7600 flats are 100 000 things, so a Block shows only what is
        common in its lists (staircases, shops and the way in on the ground floor); the things of one flat come from `Block.flat(number, key)`.
Houses are full plain records in both, and the same objects: the building bureau rebuilds them in place.
"""
from __future__ import annotations

import json
import os
from typing import Any, Dict, List, Tuple

from world import areas, arch, lots


class Block(arch.House):
    """A block of flats as the simulation sees it."""
    __slots__ = ()

    def __init__(self, b: arch.House) -> None:
        super().__init__(b, b.lib)
        self.setdefault("floors_count", b["floors"])

    def __missing__(self, key: str) -> Any:
        if key not in arch.HEAVY:
            raise KeyError(key)
        tpl = self.lib["templates"]
        if key == "levels":
            lv = arch.block_level(self, 0, tpl)
            lv["rooms"] = [r for r in lv["rooms"] if arch.flat_of(r["id"]) is None]
            return [lv]
        return [o for o in arch.block_list(self, key, tpl, (0,)) if arch.flat_of(o["id"]) is None]

    def flats(self) -> List[str]:
        return arch.flats_of(self)

    def place(self, number: int) -> Tuple[int, int]:
        """(entrance from 0, floor from 0) of a flat or premises."""
        landing = (number - 1) // len(arch.TYPES[self["type"]][2])
        return landing // self["floors"], landing % self["floors"]

    def flat(self, number: Any, key: str) -> List[Dict[str, Any]]:
        """Doors, furniture, interact, rooms ... of one flat; heights are absolute, x and z local like in every building."""
        head = f"{self['id']}/{number}/"
        e, f = self.place(int(number))
        if e >= self["entrances"] or int(number) < 1:
            return []
        tpl = self.lib["templates"]
        if key == "rooms":
            return [{**r, "level": f} for r in arch.block_level(self, f, tpl)["rooms"] if r["id"].startswith(head)]
        return [o for o in arch.block_list(self, key, tpl, (f,), e) if o["id"].startswith(head)]

    def landing(self, e: int, f: int, key: str) -> List[Dict[str, Any]]:
        """Things of the staircase of entrance e on floor f, both from 0."""
        if key == "rooms" or not (0 <= e < self["entrances"] and 0 <= f < self["floors"]):
            return []
        return [o for o in arch.block_list(self, key, self.lib["templates"], (f,), e) if arch.flat_of(o["id"]) is None]


def walked(world: Dict[str, Any]) -> Dict[str, Any]:
    """What the residents' navigation has to know: all of a small city, and only the lived-in part (`walked`) of one with real-scale districts.
    A grid of half-metre cells over the real centre would need 2.5 GB and minutes; players there need physics alone."""
    part = world.get("walked")
    if not part:
        return world
    x0, z0, x1, z1 = part["bounds"]

    def near(o: Dict[str, Any]) -> bool:
        pts = o.get("points") or o.get("poly")
        return any(x0 <= p[0] <= x1 and z0 <= p[1] <= z1 for p in pts) if pts else x0 <= o["x"] <= x1 and z0 <= o["z"] <= z1
    lists = {k: [o for o in world[k] if near(o)] for k in ("roads", "plazas", "forbid", "crossings", "colliders", "supports", "hills") if world.get(k)}
    lists["transit"] = [t for t in world.get("transit") or () if not t.get("real")]
    return {**world, **lists, "edge": part["edge"], "bounds": part["bounds"]}


def load(folder: str) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    world = areas.load(folder)
    full = []
    for b in world["buildings"]:
        if isinstance(b, arch.House) and b["arch"] != "block":
            rec = arch.copy_of(b, b.lib["arch"][b["arch"]])
            rec.pop("arch", None)
            b = rec
        full.append(b)
    world["buildings"] = full
    town = {**world, "buildings": [Block(b) if b.get("arch") == "block" else b for b in full]}
    for key, name in (("streets", "walk.json"), ("settlers", "real_people.json")):      # the ways on foot and the residents of the real-scale districts
        path = os.path.join(folder, name)
        if os.path.exists(path):
            with open(path, encoding="utf8") as f:
                town[key] = json.load(f)
    lots.add(town)                # building plots as houses still to be built
    return world, town
