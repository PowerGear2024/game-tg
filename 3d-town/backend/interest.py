"""Who is near whom (CONTRACT §24). One grid for everybody: a body changes its square only when it crosses a border, the bodies around a
square are collected once for all who stand in it, and a body has a version, so that "what is new since I looked" needs no text compared.

  near   the closest bodies within NEAR_R (vehicles within CAR_R): five times a second (2.5 Hz in Tier 2 crowd)
  far    everybody else who is known, up to AOI_R: once a second (staggered across 3/4/5 seconds in crowds)
Nothing is sent of a body that did not change."""
from __future__ import annotations

from operator import itemgetter
from typing import Callable, Dict, Iterable, List, Set, Tuple

NEAR_R, CAR_R, NEAR_MAX = 40.0, 90.0, 60
CROWD = 160                    # more visible bodies than this: a smaller NEAR_MAX, far ones staggered
SEEN_MAX = 150                 # a client is told about this many bodies at most, the closest; one more than 40 places behind is let go
ENTER_MAX = 60                 # new faces per second and client, closest first
FIRST = itemgetter(0)


class Thing:
    __slots__ = ("id", "text", "x", "z", "ver", "cell", "car", "turn")

    def __init__(self, eid: str, text: str, x: float, z: float, ver: int, cell: Tuple[int, int]) -> None:
        self.id, self.text, self.x, self.z, self.ver, self.cell, self.car = eid, text, x, z, ver, cell, eid.startswith("v:")
        self.turn = sum(eid.encode()) % 60       # divisible by 3, 4, and 5 for even staggering across adaptive tiers


class View:
    """What one client knows."""
    __slots__ = ("known", "near", "near_at", "far_at", "fresh")

    def __init__(self) -> None:
        self.known: Dict[str, Thing] = {}
        self.near: List[Thing] = []
        self.near_at = 0                     # versions up to this one were sent: of the near ones,
        self.far_at = [0, 0, 0, 0, 0]        # and of everybody, by Thing.turn % far_mod (up to 5 buckets)
        self.fresh: List[Thing] = []         # just introduced: the exact place follows with the next snapshot


class Interest:
    def __init__(self, radius: float) -> None:
        self.radius, self.keep = radius, radius + 20.0            # m: known from here on, forgotten from there on
        self.size = self.keep / 2
        self.things: Dict[str, Thing] = {}
        self.cells: Dict[Tuple[int, int], Dict[str, Thing]] = {}
        self.ver = 0
        self._around: Dict[Tuple[int, int], List[Thing]] = {}
        self.load_tier = 0
        self.seen_max = SEEN_MAX
        self.near_max = NEAR_MAX
        self.crowd_at = CROWD
        self.far_mod = 3
        self.near_skip = 1

    def set_load(self, online: int, tick_ms: float = 0.0) -> int:
        """Adapt visibility caps and update cadences to player count and average tick duration."""
        if online > 180 or tick_ms >= 17.0:
            self.load_tier = 2
            self.seen_max = 55
            self.near_max = 35
            self.crowd_at = 60
            self.far_mod = 5
            self.near_skip = 2
        elif online >= 80 or tick_ms >= 14.0:
            self.load_tier = 1
            self.seen_max = 90
            self.near_max = 40
            self.crowd_at = 90
            self.far_mod = 4
            self.near_skip = 1
        else:
            self.load_tier = 0
            self.seen_max = SEEN_MAX
            self.near_max = NEAR_MAX
            self.crowd_at = CROWD
            self.far_mod = 3
            self.near_skip = 1
        return self.load_tier

    def status(self) -> Dict[str, int]:
        return {
            "tier": self.load_tier,
            "seenMax": self.seen_max,
            "nearMax": self.near_max,
            "farMod": self.far_mod,
            "nearSkip": self.near_skip,
        }

    def refresh(self, rows: Dict[str, Tuple[str, float, float]]) -> Tuple[List[Thing], Set[str]]:
        """New rows of all bodies. Returns (appeared, ids of the vanished)."""
        self.ver += 1
        self._around.clear()
        ver, size, things, cells, appeared = self.ver, self.size, self.things, self.cells, []
        for eid, (text, x, z) in rows.items():
            t = things.get(eid)
            if t is None:
                cell = (int(x // size), int(z // size))
                t = things[eid] = Thing(eid, text, x, z, ver, cell)
                cells.setdefault(cell, {})[eid] = t
                appeared.append(t)
            elif t.text != text:
                t.text, t.ver = text, ver
                if t.x != x or t.z != z:
                    t.x, t.z = x, z
                    cell = (int(x // size), int(z // size))
                    if cell != t.cell:
                        del cells[t.cell][eid]
                        t.cell = cell
                        cells.setdefault(cell, {})[eid] = t
        gone: Set[str] = set()
        if len(things) != len(rows):
            gone = things.keys() - rows.keys()
            for eid in gone:
                t = things.pop(eid)
                del cells[t.cell][eid]
        return appeared, gone

    def around(self, x: float, z: float) -> List[Thing]:
        """Everybody who may be within `keep` of a point, shared by all who stand in the same square. In a crowd only those
        closest to the middle of the square are left."""
        at = (int(x // self.size), int(z // self.size))
        out = self._around.get(at)
        if out is None:
            cells, out = self.cells, []
            for i in range(at[0] - 2, at[0] + 3):
                for j in range(at[1] - 2, at[1] + 3):
                    here = cells.get((i, j))
                    if here:
                        out.extend(here.values())
            most = (self.seen_max + 40) * 2
            if len(out) > most:
                cx, cz = (at[0] + 0.5) * self.size, (at[1] + 0.5) * self.size
                out.sort(key=lambda t: (t.x - cx) ** 2 + (t.z - cz) ** 2)
                del out[most:]
            self._around[at] = out
        return out

    def seen(self, x: float, z: float, r: float) -> List[Tuple[float, Thing]]:
        """(distance², body), closest first."""
        q = r * r
        out = [(d, t) for t in self.around(x, z) if (d := (t.x - x) * (t.x - x) + (t.z - z) * (t.z - z)) <= q]
        out.sort(key=FIRST)
        return out

    def look(self, v: View, me: str, x: float, z: float, enter: Callable[[str], None], leave: Callable[[str], None], turn: int) -> List[str]:
        """Once a second: who came into sight, who left it, who is close. Returns the rows that are due now."""
        seen = self.seen(x, z, self.keep)
        everybody = len(seen)
        over_crowd = everybody > self.crowd_at
        crowd = over_crowd or self.load_tier >= 1
        seen_max = self.seen_max
        del seen[seen_max + 40:]
        known = v.known
        ids = {t.id for _, t in seen}
        for eid in known.keys() - ids:
            del known[eid]
            leave(eid)
        if len(known) > seen_max:
            keep_ids = {t.id for _, t in seen[:seen_max]}
            for eid in list(known.keys() - keep_ids):
                if len(known) <= seen_max:
                    break
                del known[eid]
                leave(eid)
        if ids - known.keys() - {me}:
            left, limit = ENTER_MAX // 4 if crowd else ENTER_MAX, self.radius ** 2
            for d, t in seen[:seen_max]:
                if d > limit or not left or len(known) >= seen_max:
                    break
                if t.id not in known and t.id != me:
                    known[t.id] = t
                    v.fresh.append(t)
                    enter(t.id)
                    left -= 1
        most = self.near_max // 2 if over_crowd else self.near_max
        r2, c2 = NEAR_R ** 2, CAR_R ** 2
        v.near = [t for d, t in seen[:most] if (d <= r2 or t.car and d <= c2) and t.id in known]
        mod = self.far_mod
        since, slot = min(v.far_at[:mod]), turn % mod
        if crowd:
            third = v.far_at[slot]
            out = [t.text for t in v.near if t.ver > since]
            near = {t.id for t in v.near}
            out += [t.text for t in known.values() if t.turn % mod == slot and t.ver > third and t.id not in near]
            v.far_at[slot] = self.ver
        else:
            out = [t.text for t in known.values() if t.ver > since]
            for i in range(len(v.far_at)):
                v.far_at[i] = self.ver
        return self._fresh(v, out, since)

    def introduce(self, v: View, me: str, x: float, z: float) -> List[str]:
        """The welcome: ids of the closest bodies, they count as known from now on."""
        seen = [(d, t) for d, t in self.seen(x, z, self.radius) if t.id != me][:min(ENTER_MAX, self.seen_max)]
        v.known = {t.id: t for _, t in seen}
        v.near = [t for d, t in seen[:self.near_max] if d <= NEAR_R ** 2]
        v.fresh = [t for _, t in seen]
        return list(v.known)

    def meet(self, v: View, me: str, x: float, z: float, appeared: Iterable[Thing], enter: Callable[[str], None]) -> None:
        """Somebody stepped out of a door next to the player: do not wait for the next look."""
        for t in appeared:
            if t.id != me and t.id not in v.known and (t.x - x) ** 2 + (t.z - z) ** 2 < NEAR_R ** 2:
                if len(v.known) >= self.seen_max:
                    break
                v.known[t.id] = t
                if len(v.near) < self.near_max:
                    v.near.append(t)
                v.fresh.append(t)
                enter(t.id)

    def news(self, v: View) -> List[str]:
        """Between two looks: what the near ones did."""
        since = v.near_at
        return self._fresh(v, [t.text for t in v.near if t.ver > since], since)

    def _fresh(self, v: View, out: List[str], since: int) -> List[str]:
        if v.fresh:
            out += [t.text for t in v.fresh if t.text not in out]
            v.fresh = []
        v.near_at = self.ver
        return out
