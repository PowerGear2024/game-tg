"""Pack D helper (not a pack: no scenarios here). Roles for texts are filled in by themselves: {boris:d}, {poi_lake}, {pub_cafe}."""
from __future__ import annotations

import json
import re

from ..quests import (PETS, RESIDENTS, carry, choice, cook, escort, find, friend, give, goto, interact, lead, meet, obtain, option, pick, quest, quiz,  # noqa: F401
                      right, search, talk, wait, work, wrong)

ROLE = re.compile(r"\{(\w+)[:}]")


def S(desc, steps, **k):
    return dict(desc=desc, steps=steps, **k)


def case(id, kind, title, g, **o):
    """quest() for a fixed giver: offered only while he is free."""
    def deco(fn):
        def make(c):
            if not c.free(g):
                return None
            d = fn(c)
            if d is None:
                return None
            d["g"] = g
            for r in set(ROLE.findall(json.dumps(d, ensure_ascii=False))) - set(d):
                if r in RESIDENTS or r in PETS:
                    d[r] = r
                elif r[:4] in ("poi_", "pub_"):
                    d[r] = c.name(r)
            return d
        make.__module__ = fn.__module__
        quest(id, kind, title, **o)(make)
        return fn
    return deco


def at(l, i=0):
    """i-th point of a list or None (the engine refuses a scenario with a hole)."""
    return l[i] if l and len(l) > i else None


def cut(l, *ns):
    """Split a list of points into parts of the given lengths; empty parts when there are not enough points."""
    out, i = [], 0
    for n in ns:
        out.append(l[i:i + n] if l and len(l) >= sum(ns) else [])
        i += n
    return out
