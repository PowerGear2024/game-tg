"""The stalls of the New Year fair on Freedom Square sell (CONTRACT §26): tea, gingerbread, toys, sparklers. Owner: WORK.

    fair = Fair(eco)      city only, data `fair` of shared/holiday.json; an empty town without it
    fair.active -> bool   the holiday is on · fair.open(shop) -> bool: season, hours and somebody behind the counter (a player or a townsperson)

Every stall is a shop (`fair_1`.. in Economy.shops), a workplace of the same id (job `fair_seller`, careers.py and workforce.py) and two things to use:
`w/fair_N` for buyers, `w/fair_till_N` for the seller. The client takes the same things from the same file (holiday/index.js).
"""
from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from .ledger import TABLE

log = logging.getLogger("fair")
FILE = Path(__file__).resolve().parents[2] / "shared" / "holiday.json"
JOB = "fair_seller"


class Fair:
    def __init__(self, eco: Any) -> None:
        self.eco, self.sim = eco, eco.sim
        self.pois: dict[str, dict] = {}
        self._was, self._h = False, -1
        if not (getattr(self.sim, "world", None) or {}).get("relief"):
            return
        try:
            plan = json.loads(FILE.read_text(encoding="utf-8"))["city"]["fair"]
        except (OSError, ValueError, KeyError) as e:
            return log.error("no fair: %s", e)
        self.pois = {p["id"]: p for p in plan["places"]}
        for p in self.pois.values():
            eco.shops[p["id"]] = {"name": p["name"], "open": plan["open"], "event": "fair", "assort": p["assort"], "suppliers": {}}
            eco.stock[p["id"]], eco.acc[p["id"]] = dict(p["assort"]), 0
        slots, places = getattr(self.sim, "slots", None), getattr(self.sim, "places", None)
        if slots is not None and places is not None:
            for i in plan["interact"]:
                slots._add(i, None)
            places.pois.update(self.pois)

    @property
    def active(self) -> bool:
        return bool(self.pois) and bool(getattr(getattr(self.sim, "holiday", None), "active", False))

    def open(self, shop: str) -> bool:
        if shop not in self.pois or not self.active:
            return False
        a, b = self.eco.shops[shop]["open"]
        return a <= float(self.sim.clock.hour) < b and self.eco.work.served(shop, JOB)

    def tick(self, dh: float) -> None:
        """Goods come every game hour; the till pays for them, the city lends the first coins."""
        on, h = self.active, int(float(self.sim.clock.abs_hours)) if self.pois else 0
        if not on or on == self._was and h == self._h:
            self._was = on
            return
        self._was, self._h = on, h
        eco = self.eco
        for s in self.pois:
            eco.acc.setdefault(s, 0)
            lack = {i: n - eco.stock[s].get(i, 0) for i, n in eco.shops[s]["assort"].items() if eco.stock[s].get(i, 0) < n * 0.75}
            for i, n in lack.items():
                cost = n * eco.items[i]["price"] * 0.55
                if eco.balance(s) < cost and eco.balance("treasury") > 800:
                    eco.transfer("treasury", s, TABLE["budget"]["shopLoan"], "заём магазину")
                if eco.transfer(s, "world", cost, "закупка товара"):
                    eco.add_stock(s, i, n)
