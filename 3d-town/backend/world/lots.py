"""Building plots of the big city as houses that are not built yet.

index.json lists the plots, the chunks hold their `lots` (outline, centre, size, rotation, level of the prepared ground, address). From these a record of the
house is worked out at start, in the same form as house_43 of the quarter: a standard plan with initial = 'plot', which sim/builder.py changes into the house the
owner has designed. The world files stay as they are. Twin in the client: js/builder/lots.js, the numbers must agree.
"""
from __future__ import annotations

import json
import os
from typing import Any, Dict

from . import arch

PLANS = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "shared", "plans")
PLAN, PORCH = "compact", "canopy"                                # what stands on a plot as long as nothing else was designed


def source(plan: str, porch: str) -> Dict[str, Any]:
    """A plan with its porch; ids begin with `@/`."""
    with open(os.path.join(PLANS, plan + ".json"), encoding="utf8") as f:
        p = json.load(f)
    for k, v in p.pop("porches")[porch].items():
        p[k] = p[k] + v
    del p["id"]
    return p


def house(lot: Dict[str, Any], src: Dict[str, Any]) -> Dict[str, Any]:
    n = lot["houseId"]
    head = {"id": n, "number": lot["number"], "address": lot["address"], "name": "Дом " + n.split("_")[1], "kind": "house", "access": "private", "owners": [],
            "x": lot["x"], "z": lot["z"], "rotY": lot["rotY"], "condition": 100, "playerHome": True, "initial": "plot", "plot": lot["plot"],
            "district": lot["district"], "arch": "@"}
    if lot.get("y"):
        head["y"] = lot["y"]
    return arch.copy_of(head, src)


def add(town: Dict[str, Any]) -> int:
    """Puts the houses into the view of the world for the simulation; the list of plots for sale is then known from them. Physics and navigation get the walls
    when something is built (Builder._swap): an empty plot costs them nothing."""
    here = {b["id"] for b in town["buildings"]}
    src = source(PLAN, PORCH)
    things = [(c["x"], c["z"]) for c in town.get("colliders", ())]
    lots, taken = [l for l in town.get("lots", ()) if l.get("plot") and l["houseId"] not in here], set()
    for l in lots:
        if any(abs(x - l["x"]) < 4 and abs(z - l["z"]) < 4 for x, z in things):
            taken.add(l["houseId"])                              # something stands in the middle of it: no house fits, so it is not for sale either
    new = [house(l, src) for l in lots if l["houseId"] not in taken]
    done = taken | {b["id"] for b in new}
    town["buildings"] = [*town["buildings"], *new]
    town["plots"] = [p for p in town.get("plots", ()) if p["building"] not in done]
    return len(new)
