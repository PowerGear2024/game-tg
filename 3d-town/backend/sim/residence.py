"""Резиденция губернатора: лучший частный дом города, закреплённый за ним.

Дом помечен в мире `governorHome`. Его нельзя купить, снять или отобрать. Когда у губернатора
есть персонаж, дом становится его жильём: спавн, сон и подсказки работают как у любого жителя.
Если этот дом уже принадлежит другому игроку, берётся следующий свободный частный дом, чужой не отбирается.
Telegram id губернатора сюда не передаётся: его проверяет mayor.is_mayor.
"""
from __future__ import annotations

from typing import Any, Optional

from .ledger import norm
from .vitals import pid_str

TITLE = "Резиденция губернатора"


def enabled(sim: Any) -> bool:
    return any(b.get("governorHome") for b in _buildings(sim).values())


def current(sim: Any) -> Optional[str]:
    est = getattr(sim, "estate", None)
    saved = (est.s.get("gov", "home") or {}).get("id") if est is not None and hasattr(est, "s") else None
    if isinstance(saved, str) and saved in _buildings(sim):
        return saved
    marked = next((i for i, b in _buildings(sim).items() if b.get("governorHome")), None)
    return marked


def reserved(sim: Any, building: Any) -> bool:
    bid = str(building or "").split("/")[0]
    return bool(bid) and enabled(sim) and current(sim) == bid


def title_of(sim: Any, building: Any) -> str:
    return TITLE if reserved(sim, building) else ""


def governor_no(sim: Any) -> Optional[str]:
    mayor = getattr(sim, "mayor", None)
    if mayor is None:
        return None
    seen = []
    if mayor.is_mayor(1) or mayor.is_mayor("1") or mayor.is_mayor("p:1"):
        return "1"
    homes = getattr(getattr(sim, "homes", None), "homes", None) or {}
    seen.extend(homes)
    seen.extend(str(k).removeprefix("p:") for k in (getattr(sim, "players", None) or {}))
    for p in seen:
        no = pid_str(p) or str(p).removeprefix("p:")
        if no and mayor.is_mayor(no):
            return no
    return None


def ensure(sim: Any) -> Optional[str]:
    """Закрепить резиденцию и, если персонаж губернатора уже есть, поселить его туда."""
    if not enabled(sim):
        return None
    est, homes = getattr(sim, "estate", None), getattr(sim, "homes", None)
    if est is None or homes is None:
        return None
    house = _choose(sim)
    if not house:
        return None
    if hasattr(est, "s"):
        est.s.put("gov", "home", {"id": house})
    gov = governor_no(sim)
    if gov and (homes.homes.get(gov) or {}).get("bed"):
        _settle(sim, gov, house)
    return house


def _buildings(sim: Any) -> dict:
    homes = getattr(sim, "homes", None)
    if homes is not None and getattr(homes, "buildings", None):
        return homes.buildings
    world = getattr(sim, "world", None) or {}
    return {b["id"]: b for b in world.get("buildings", ()) if b.get("id")}


def _choose(sim: Any) -> Optional[str]:
    est, homes = sim.estate, sim.homes
    gov = governor_no(sim)
    mine = f"p:{gov}" if gov else None
    saved = (est.s.get("gov", "home") or {}).get("id") if hasattr(est, "s") else None
    order = []
    if isinstance(saved, str):
        order.append(saved)
    order.extend(i for i, b in _buildings(sim).items() if b.get("governorHome") and i not in order)
    order.extend(_ranked(sim))
    for bid in order:
        if _usable(sim, bid, mine):
            return bid
    return None


def _ranked(sim: Any) -> list[str]:
    rows = []
    for bid, b in _buildings(sim).items():
        if not _private_house(b):
            continue
        rows.append((int(b.get("comfort") or 0), float(b.get("w") or 0) * float(b.get("d") or 0), bid))
    rows.sort(reverse=True)
    return [bid for _, _, bid in rows]


def _private_house(b: dict) -> bool:
    bid = str(b.get("id") or "")
    return (b.get("kind") == "house" or bid.startswith("house_")) and b.get("access") != "public" and not bid.startswith("pub_") and b.get("arch") != "block" and (b.get("free") or b.get("governorHome")) and b.get("initial", "built") == "built"


def _usable(sim: Any, bid: str, mine: Optional[str]) -> bool:
    b = _buildings(sim).get(bid)
    est, homes = sim.estate, sim.homes
    if not b or not _private_house(b) or bid not in est.units:
        return False
    if est.s.get("held", bid):
        return False
    owner = est.owner(bid)
    if owner and owner != mine:
        return False
    for p, h in homes.homes.items():
        if h.get("bed") and h.get("building") == bid and (mine is None or f"p:{p}" != mine):
            return False
    if any(v == bid for v in homes.npc_home.values()):
        return False
    return True


def _settle(sim: Any, gov: str, house: str) -> None:
    est, homes = sim.estate, sim.homes
    who = norm(gov)
    row = est.s.get("props", house)
    if not row or row.get("owner") != who:
        est.s.put("props", house, {"id": house, "owner": who, "name": (homes.homes.get(gov) or {}).get("name") or "Губернатор",
                                   "basis": 0, "spent": 0, "bought": 0, "lived": True, "listing": None})
    else:
        if row.get("listing") or not row.get("lived"):
            est.s.edit("props", house, listing=None, lived=True)
    for other in est.mine(who):
        if other["id"] != house and other.get("lived"):
            est.s.edit("props", other["id"], lived=False)
    est.release_starter(who)
    bed = f"{house}/bed_main"
    cur = homes.homes.get(gov)
    if cur and (cur.get("building") != house or cur.get("bed") != bed):
        est._settle(gov, house, bed)
    elif cur:
        cur["building"], cur["bed"] = house, bed
