"""Needs of residents, 0..100 (100 = fully satisfied), and illness."""
from __future__ import annotations

from typing import Any

KEYS = ("hunger", "sleep", "energy", "social", "rest", "fun")

# loss per game hour while awake
DRAIN = {"hunger": 6.5, "sleep": 5.2, "energy": 4.0, "social": 4.0, "rest": 4.5, "fun": 4.0}

# activity kind prefix -> change per game hour (added to the drain)
GAIN: dict[str, dict[str, float]] = {
    "sleep": {"sleep": 18, "energy": 17, "rest": 20, "hunger": 4.5, "social": 4, "fun": 4},
    "work": {"energy": -2.5, "rest": -2, "social": 2.5, "fun": -0.5},
    "school": {"energy": -2, "social": 6, "fun": 1},
    "read": {"rest": 16, "fun": 15, "energy": 4},
    "tv": {"rest": 18, "fun": 18, "energy": 5},
    "bench": {"rest": 24, "energy": 9, "fun": 7},
    "home": {"rest": 18, "energy": 8, "fun": 5},
    "park": {"fun": 18, "rest": 10},
    "walk": {"fun": 15, "energy": -2, "rest": -1},
    "dog": {"fun": 16, "social": 6, "energy": -2},
    "jog": {"fun": 16, "energy": -9, "rest": -6},
    "play": {"fun": 34, "social": 14, "energy": -6},
    "fish": {"fun": 24, "rest": 13},
    "garden": {"fun": 16, "energy": -3},
    "music": {"fun": 26, "social": 12, "rest": 5},
    "paint": {"fun": 26, "rest": 6}, "draw": {"fun": 26, "rest": 8},
    "chess": {"fun": 24, "social": 13, "rest": 12},
    "beach": {"fun": 26, "rest": 20},
    "plaza": {"fun": 18, "social": 10, "rest": 5},
    "event": {"fun": 32, "social": 14},
    "visit": {"social": 22, "fun": 16, "rest": 12},
    "host": {"social": 20, "fun": 14, "rest": 6},
    "clinic": {"rest": 12, "energy": 8},
    "eat": {"rest": 9, "fun": 5},
}
TALK_SOCIAL = 42.0        # per game hour of conversation


class Needs(dict):
    """dict of values with helpers; plain JSON inside."""

    def __init__(self, **v: float) -> None:
        super().__init__({k: float(v.get(k, 80.0)) for k in KEYS})

    def add(self, key: str, d: float) -> None:
        self[key] = max(0.0, min(100.0, self[key] + d))

    def tick(self, h: float, kind: str, talking: bool, eff: dict[str, float]) -> None:
        gain = GAIN.get(kind) or GAIN.get(kind.split("_")[0]) or {}
        for k in KEYS:
            d = DRAIN[k]
            if k == "social":
                d *= eff.get("socialDecay", 1.0)
            elif k == "rest" or k == "energy":
                d *= 1.0 + 0.25 * (eff.get("rest", 1.0) - 1.0)
            v = self[k] + (gain.get(k, 0.0) - d) * h
            if talking and k == "social":
                v += TALK_SOCIAL * h
            self[k] = 0.0 if v < 0 else 100.0 if v > 100 else v

    def mood(self) -> float:
        """0..1: how good the person feels."""
        w = self["hunger"] * 0.2 + self["sleep"] * 0.2 + self["energy"] * 0.15 + self["social"] * 0.15 + self["rest"] * 0.1 + self["fun"] * 0.2
        return min(1.0, max(0.0, w / 85.0))


def illness_risk(npc: Any, soaked: float, cold: bool) -> float:
    """Chance to fall ill during one game hour."""
    n = npc.needs
    p = 0.0012 + 0.02 * soaked + (0.006 if cold else 0.0)
    if n["hunger"] <= 2:
        p += 0.12
    if n["sleep"] < 8:
        p += 0.03
    if n["energy"] < 8:
        p += 0.01
    if npc.age >= 60:
        p *= 1.4
    return p
