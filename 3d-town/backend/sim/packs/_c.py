"""Short forms for the C packs (people). Every resident and pet is a text role under his own id: {zoya:d}, {bim:v}; places too: {poi_lake}."""
import json
import re

from ..quests import PETS, RESIDENTS, quest

ROLES = {**{i: i for i in RESIDENTS}, **{i: i for i in PETS}}
_USED = re.compile(r"\{(\w+)")


def scene(tid, title, g, kind="social", **opt):
    """A scenario with a fixed giver. The function returns the quest without `g`; a missing place (IndexError) means «not now»."""
    def deco(fn):
        def make(c):
            if not c.free(g):
                return None
            try:
                d = fn(c)
            except IndexError:
                return None
            if not d:
                return None
            used = set(_USED.findall(json.dumps(d, ensure_ascii=False)))
            return {**{i: i for i in used if i in ROLES}, **{i: c.name(i) for i in used if i[:4] in ("poi_", "pub_")}, **d, "g": g}
        make.__module__ = fn.__module__
        quest(tid, kind, title, **opt)(make)
        return fn
    return deco
