"""Shared by the a_* packs (SCEN_A): `tale` = `quest` that skips a busy giver and a town without the needed places."""
import functools

from ..quests import quest

PLACES = {"spread", "yard", "prop", "inside", "door", "poi", "trail", "near", "beds"}


class NoPlace(Exception):
    pass


class Town:
    """The Caster, but an empty answer about a place cancels the scenario at once."""

    def __init__(self, c):
        self._c = c

    def __getattr__(self, k):
        v = getattr(self._c, k)
        if k not in PLACES:
            return v

        def ask(*a, **kw):
            r = v(*a, **kw)
            if not r:
                raise NoPlace(k, a)
            return r
        return ask


def tale(id, kind, title, g, **opt):
    def deco(fn):
        @functools.wraps(fn)
        def make(c):
            if not c.free(g):
                return None
            try:
                d = fn(Town(c))
            except NoPlace:
                return None
            return d and {"g": g, **d}
        return quest("a_" + id, kind, title, **opt)(make)
    return deco
