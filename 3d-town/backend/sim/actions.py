"""Everything a player can do, validated on the server: distance, walls, access, ownership, cooldowns, rate limits.

The transport calls: join / after_welcome / handle / disconnected / leave / tick, plus entities()/row()/full() for snapshots.
Player ids (`pid`) are town numbers (contract §15): ints in sessions, 'p:<no>' as entity ids. Telegram ids never get here.

Timed actions (`Act`) play an animation for some seconds, then run `done`. Walking away cancels them.
"""
from __future__ import annotations

import json
import logging
import math
import re
import time
from collections import deque
from typing import Any, Callable, Deque, Dict, List, Optional, Tuple

import database
import fastjson
from auth import DEV_MODE
from accounts import nick_key, tidy
from friends import Friends
from database import OUTFIT_KEYS, clean_text, sanitize_look
from i18n import t_sys, tr_toast
from .homes import VIEW_HOURS
from .ledger import money_text
from .objects import OPENING_HOURS, PREMISE_HOURS
from world.physics import JUMP_COST, JUMP_G, JUMP_REST, JUMP_V

log = logging.getLogger("actions")

REACH = 1.8
REACH_Y = 1.3
TALK_REACH = 3.6       # кнопка появляется с 2.3 м: запас на то, что оба идут, а сеть опаздывает
PLAYER_WALK, PLAYER_RUN = 3.0, 5.2
SPEED_SLACK = 1.18            # network jitter + frame rounding
BUDGET_MAX = 1.6              # seconds of running that may arrive in one burst after a network stall
SETTLE = 0.6                  # after sitting down / standing up late `move` packets are ignored
JUMP_AIR = 2 * JUMP_V / JUMP_G + 0.4             # flight plus network jitter
MOVE_ANIMS = {"idle", "walk", "fastwalk", "run", "jump", "umbrella_walk", "carry", "carry_walk"}
EMOTES = {"wave": ("wave", 2.6, "happy"), "cheer": ("cheer", 2.8, "happy"), "dance": ("dance", 7.0, "happy"),
          "heart": ("wave", 2.4, "love"), "laugh": ("laugh", 2.6, "laugh"), "hug": ("hug", 2.6, "love"),
          "cry": ("talk", 2.6, "sad"), "angry": ("argue", 2.6, "angry"), "sit": ("rest", 6.0, "neutral"),
          "interact": ("gesture", 2.0, "neutral")}
FREE_TEXT = "Дом свободен. Можно осмотреть, пользоваться можно после покупки"
RENAME_PERIOD = 30 * 86400.0  # one new name a month, the old one waits for its owner as long
RENAME_PRICE = 200
SEASON_NAMES = ("spring", "summer", "autumn", "winter")

# worldgen vocabulary -> what `use` does
KIND = {
    "lie": "bed", "sit": "sit", "bench": "sit", "log": "sit", "picnic": "sit", "cafe": "sit", "busstop": "sit", "swing": "swing", "chess": "chess",
    "fridge": "fridge", "chest": "chest", "stove": "cook", "grill": "cook", "campfire": "campfire", "fireplace": "fire",
    "sink": "drink", "well": "well", "shower": "shower", "toilet": "toilet", "washing": "laundry", "laundry": "laundry",
    "tv": "tv", "computer": "computer", "wardrobe": "wardrobe", "light": "light",
    "bookshelf": "read", "piano": "piano", "guitar": "music", "stage": "music", "easel": "paint", "telescope": "look", "scope": "look",
    "statue": "look", "flowers": "smell", "sew": "sew", "treadmill": "train", "weights": "train",
    "slide": "slide", "seesaw": "play", "sandbox": "play", "carousel": "play", "climber": "play", "trampoline": "play", "toys": "play",
    "aquarium": "feed", "bird_cage": "feed", "pet_bowl": "feed", "vending": "vending", "fish": "fish", "pick": "gather", "wood": "gather", "coop": "gather",
    "garden": "garden", "stall": "shop", "kiosk": "shop", "shop": "shop", "mail": "mail", "board": "board", "memorial": "memorial",
    "work": "work", "field": "work", "site": "site",
}
RULES = [(re.compile(a), b) for a, b in (
    (r"^bed|bunk|crib|sleep", "bed"), (r"sofa|chair|stool|bench|seat", "sit"), (r"oven|cook|bbq", "cook"), (r"bath", "shower"),
    (r"dresser|mirror|vanity", "wardrobe"), (r"book|library|read", "read"), (r"clinic|doctor|reception|patient|exam", "treat"),
    (r"berry|apple|mushroom|gather|herb", "gather"), (r"garden|plant|flower|crop|water", "garden"), (r"cash|counter|display|buy|sell", "shop"))]

# action: (anim standing, anim sitting, seconds, prop)
SIMPLE = {
    "slide": ("slide", "slide", 3.0, None), "play": ("play", "swing", 6.0, None), "music": ("guitar", "guitar", 8.0, "guitar"),
    "piano": ("type", "type", 8.0, None), "sew": ("repair", "repair", 8.0, None), "smell": ("examine", "examine", 2.0, None),
    "read": ("read", "sit_read", 8.0, "book"), "paint": ("paint", "paint", 9.0, "brush"), "look": ("examine", "examine", 4.0, None),
    "train": ("stretch", "stretch", 8.0, None), "dance": ("dance", "dance", 8.0, None), "memorial": ("examine", "examine", 3.0, None),
    "toilet": ("rest", "sit", 5.0, None), "laundry": ("wash", "wash", 4.0, None), "feed": ("pet", "pet", 2.5, None),
    "examine": ("examine", "examine", 2.0, None), "mail": ("examine", "examine", 1.8, None),
}
GATHER = [(r"wood|дров", "wood", 2, "saw"), (r"mushroom|гриб", "mushroom", 2, "pickup"), (r"herb|трав", "herbs", 2, "pickup"),
          (r"coop|яйц", "egg", 2, "pickup"), (r"apple|яблок", "apple", 3, "pickup"), (r"", "berries", 3, "pickup")]
GATHER_REGROW_H = 12.0
BARE = {"hat": "none", "scarf": "none", "bag": "none", "glasses": "none", "apron": "none", "gloves": False}
SWIM = {**BARE, "top": "swim", "topColor": "#2f6f9e", "topColor2": "#f4efe4", "pattern": "stripes", "bottom": "shorts", "bottomColor": "#2f6f9e", "shoes": "none"}      # nobody washes in his coat
OUTER = {"coat": "sweater", "jacket": "sweater", "mayor_coat": "mayor_suit"}                       # what stays on when the coat is hung up
GROW_H = 20.0                  # own garden bed: seeds -> vegetables, watered at least once
FISH_SEC = (6.0, 13.0)


# shelves with goods in the hall of a shop: a customer buys from them, whoever is on a shift there fills them (the same list: GOODS in frontend/js/interact.js)
GOODS = frozenset(("Раскладывать товар", "Пополнить холодильник", "Раскладывать хлеб", "Расставлять букеты", "Менять воду"))


def classify(it: Optional[dict]) -> str:
    if not it:
        return "examine"
    kind, tags = it.get("kind") or "", it.get("tags") or ()
    if "patient" in tags:
        return "treat"
    if kind == "sink" and "wash" in tags:
        return "washface"
    if kind == "fountain":
        return "sit" if it["slots"][0]["pose"] == "sit" else "well"
    if kind in KIND:
        return KIND[kind]
    if it.get("slots") and it["slots"][0]["pose"] == "sit":
        return "sit"
    for t, what in (("shop", "shop"), ("buy", "shop"), ("clinic", "treat"), ("work", "work")):
        if t in tags:
            return what
    return next((what for rx, what in RULES if rx.search(kind)), "examine")


class Bucket:
    """Token bucket; `take()` False = too often."""
    __slots__ = ("rate", "cap", "v", "t")

    def __init__(self, rate: float, cap: float) -> None:
        self.rate, self.cap, self.v, self.t = rate, cap, cap, time.monotonic()

    def take(self, n: float = 1.0) -> bool:
        now = time.monotonic()
        self.v = min(self.cap, self.v + (now - self.t) * self.rate)
        self.t = now
        if self.v < n:
            return False
        self.v -= n
        return True


LIMITS = {"move": (18.0, 30.0), "chat": (0.8, 3.0), "dm": (1.2, 4.0), "emote": (0.7, 3.0), "update_avatar": (0.5, 3.0),
          "knock": (0.4, 2.0), "light": (3.0, 6.0), "door": (3.0, 6.0), "family_invite": (0.3, 3.0), "family_create": (0.1, 2.0),
          "rename": (0.2, 3.0), "active": (0.5, 5.0), "jump": (1 / (2 * JUMP_V / JUMP_G + JUMP_REST) * 1.15, 2.0), "job": (6.0, 15.0), "ask": (4.0, 12.0), "travel": (0.6, 2.0), "dev": (100.0, 300.0)}
LIMITS.update(Friends.LIMITS)
DEFAULT_LIMIT = (5.0, 12.0)
# A client also sends these by itself (a page asks for fresh numbers, a door opens in front of the player); `active` tells of the click behind them
SELF_SENT = {"ask", "door", "living", "crew", "city", "estate", "biz", "bank", "money", "friends", "online_list"}


class Act:
    __slots__ = ("kind", "until", "done", "anim", "prop", "loop", "on_cancel")

    def __init__(self, kind: str, until: float, anim: str, prop: Optional[str], done: Optional[Callable[[], None]],
                 loop: bool, on_cancel: Optional[Callable[[], None]]) -> None:
        self.kind, self.until, self.anim, self.prop, self.done, self.loop, self.on_cancel = kind, until, anim, prop, done, loop, on_cancel


class Ctl:
    """Per-player control state that is not part of the saved body."""

    def __init__(self) -> None:
        now = time.monotonic()
        self.budget, self.budget_t = PLAYER_RUN * BUDGET_MAX, now
        self.settle = 0.0
        self.act: Optional[Act] = None
        self.emote_until = 0.0
        self.limits: Dict[str, Bucket] = {}
        self.invites: Dict[int, float] = {}      # family id -> valid until
        self.warned = 0.0
        self.wrong = 0
        self.last_use = 0.0
        self.trespass = 0.0
        self.air = 0.0                          # an accepted jump lasts until then
        self.said: Deque[Tuple[float, str]] = deque(maxlen=6)
        self.ops: Deque[str] = deque(maxlen=64)

    def allow(self, kind: str) -> bool:
        b = self.limits.get(kind)
        if b is None:
            b = self.limits[kind] = Bucket(*LIMITS.get(kind, DEFAULT_LIMIT))
        return b.take()


class Actions:
    def __init__(self, server: Any) -> None:
        self.server, self.sim, self.db = server, server.sim, server.db
        s = self.sim
        self.bus, self.physics, self.nav, self.slots, self.doors, self.objects = s.bus, s.physics, s.nav, s.slots, s.doors, s.objects
        self.vitals, self.homes, self.campaign, self.economy = s.vitals, s.homes, s.campaign, s.economy
        self.items: Dict[str, dict] = s.economy.items
        database.HAIR_STYLES = set((server.residents or {}).get("hairStyles", ())) if isinstance(server.residents, dict) else set()
        self.ctl: Dict[int, Ctl] = {}
        self.offline_users: Dict[int, dict] = {}
        self._restart_positions: set[int] = set()
        self.buildings = {b["id"]: b for b in server.world.get("buildings", ())}
        self.rooms = self.objects.rooms
        self._season = s.clock.season
        self._mayors: Dict[int, bool] = {}
        if self.sim.mayor is not None:              # modules know town numbers only; the Telegram account behind them is ours
            self.sim.mayor.tg_of = self.db.tg_of
            from sim.residence import ensure
            ensure(self.sim)
        self._ents: Dict[str, dict] = {}
        self._auto_t = 0.0
        self._weather_t = 0.0
        self.bus.on("died", self._on_died)
        self.bus.on("doze", self._on_doze)
        self.bus.on("worked", self._on_worked)
        self.homes_at: Dict[int, Optional[str]] = {}
        self.keys_sent: Dict[int, tuple] = {}
        self._texts: Dict[str, Tuple[float, bool, str]] = {}
        self.careers = getattr(self.sim, "careers", None)
        if self.careers is not None:
            self.careers.host = self
        self.fun = getattr(self.economy, "leisure", None)          # cinema and hairdresser (leisure.py)
        if self.fun is not None:
            self.fun.host = self
        self.handlers: Dict[str, Callable[[Any, Ctl, Any, dict], None]] = {
            "move": self.on_move, "use": self.on_use, "stand": self.on_stand, "door": self.on_door, "knock": self.on_knock,
            "light": self.on_light, "talk": self.on_talk, "say": self.on_say, "buy": self.on_buy, "sell": self.on_sell,
            "quest": self.on_quest, "ask": self.on_ask, "give": self.on_give, "drop": self.on_drop, "pickup": self.on_pickup,
            "eat": self.on_eat, "chest": self.on_chest, "respawn": self.on_respawn, "active": lambda *_: None, "invite_reply": self.on_invite_reply,
            "outfit": self.on_outfit, "cook": self.on_cook, "work": self.on_work, "umbrella": self.on_umbrella,
            "chat": self.on_chat, "dm": self.on_dm, "emote": self.on_emote, "update_avatar": self.on_update_avatar,
            "family_create": self.on_family_create, "family_invite": self.on_family_invite, "family_respond": self.on_family_respond,
            "family_leave": self.on_family_leave, "family_upgrade": self.on_family_upgrade, "dev": self.on_dev,
            "apply": self.on_mayor, "mayor": self.on_mayor, "rename": self.on_rename, "jump": self.on_jump,
            "logout": lambda *_: None, "job": self.on_job, "travel": self.on_travel, **{m.MSG: self.on_economy for m in getattr(self.economy, "modules", ())},
        }
        self.friends = Friends(self)
        self.handlers.update(self.friends.handlers)
        self.uses: Dict[str, Callable[[Any, Ctl, Any, dict, int], None]] = {
            "bed": self.use_bed, "sit": self.use_seat, "chess": self.use_seat, "swing": self.use_seat, "computer": self.use_computer,
            "treat": self.use_treat, "fridge": self.use_storage, "chest": self.use_storage, "cook": self.use_cook,
            "coffee": self.use_coffee, "drink": self.use_water, "well": self.use_water, "washface": self.use_water,
            "shower": self.use_water, "vending": self.use_vending, "campfire": self.use_campfire, "tv": self.use_toggle, "fire": self.use_toggle, "light": self.use_light,
            "wardrobe": self.use_wardrobe, "fish": self.use_fish, "gather": self.use_gather, "garden": self.use_garden,
            "shop": self.use_shop, "board": self.use_board, "work": self.use_work, "site": self.use_site,
        }

    # ------------------------------------------------------------------ helpers
    def body(self, pid: Any) -> Any:
        return self.sim.players.get(pid)

    # -- whose place is it: a house is one home, a block has many flats
    def unit(self, x: Any) -> Optional[str]:
        """Interact, or the id of a building, room or door -> home; None = stairs, shops, the street."""
        fn = getattr(self.homes, "unit_of", None)
        if fn is not None:
            return fn(x)
        b = x.get("b") if isinstance(x, dict) else x.split("/")[0]
        return b if b and b.startswith("house_") else None

    def zone(self, loc: Any) -> Optional[str]:
        """The home somebody stands in, else the building."""
        if not loc or not loc[0]:
            return None
        return self.unit(loc[2] or loc[0]) or loc[0]

    def mine(self, who: str, it: dict) -> bool:
        place = self.unit(it) or it["b"]
        return bool(place) and self.homes.lives_in(who, place)

    def home_unit(self, pid: Any) -> Optional[str]:
        h = self.homes.home_of(pid)
        return (h.get("unit") or h["building"]) if h else None

    def toast(self, pid: int, text: str, kind: str = "info") -> None:
        if text:
            s = self.server.sessions.get(pid)
            lang = getattr(s, "lang", "ru") if s is not None else "ru"
            self.server.send_to(pid, {"type": "toast", "text": tr_toast(text, lang), "kind": kind})

    def _entity_body(self, who: str) -> Any:
        return self.sim.body_of(who)

    def _anybody_near(self, x: float, y: float, z: float, r: float) -> bool:
        return any(abs(b.y - y) < 1.6 and (b.x - x) ** 2 + (b.z - z) ** 2 <= r * r for b in self.sim.bodies_near(x, z))

    def bodies_near(self, b: Any, r: float) -> List[Tuple[float, float, float, float]]:
        """Lag: the client walks around the full radius, the server insists only on the core. Pets give way themselves. Hulls of trams and cars are left to the
        client: here they are some metres away from where the player sees them, and he would be thrown back (giveway.py clears the lane)."""
        return [(o.x, o.y, o.z, 0.12) for o in self.sim.bodies_near(b.x, b.z)
                if o is not b and hasattr(o, "anim") and getattr(o, "species", None) is None and abs(o.y - b.y) < 1.2 and (o.x - b.x) ** 2 + (o.z - b.z) ** 2 <= r * r]

    def _set_pos(self, b: Any, x: float, y: float, z: float, rot: Optional[float] = None) -> None:
        b.x, b.y, b.z = float(x), float(y), float(z)
        if rot is not None:
            b.rot = float(rot)
        b.location = self._loc(b)

    def _loc(self, b: Any) -> Any:
        return self.physics.locate(b.x, b.y, b.z)

    def correct(self, pid: int, b: Any) -> None:
        self.server.send_to(pid, {"type": "correct", "pos": [round(b.x, 3), round(b.y, 3), round(b.z, 3)], "rot": round(b.rot, 3)})

    def _dist(self, b: Any, x: float, z: float) -> float:
        return math.hypot(b.x - x, b.z - z)

    def _reach(self, b: Any, it: dict, slot: Optional[int]) -> bool:
        """Close enough to the approach point or the slot, on the same storey, in the same building, no wall between."""
        pts = [(it["x"], it["y"], it["z"])]
        for i, s in enumerate(it["slots"]):
            if slot is None or i == slot:
                pts += [(s["ax"], s["ay"], s["az"]), (s["x"], s["ay"], s["z"])]
        ok = [p for p in pts if self._dist(b, p[0], p[2]) <= REACH and abs(p[1] - b.y) <= REACH_Y]
        if not ok:
            return False
        if self._indoors(it):
            here = self.physics.locate(b.x, b.y, b.z)
            if here[0] != it["b"] or self.zone(here) != (self.unit(it) or it["b"]) and self.unit(it) is not None:
                return False
        return any(self._dist(b, p[0], p[2]) < 0.5 or self.physics.line_clear(b.x, b.y + 1.25, b.z, p[0], p[1] + 1.25, p[2]) for p in ok)

    def no_house(self, bid: Optional[str]) -> bool:
        """An empty plot or a building site: nothing of the house in world.json exists there now."""
        return bid in self.buildings and self.sim.mayor is not None and not self.sim.mayor.is_present(bid)

    @staticmethod
    def number(v: Any) -> Optional[int]:
        """27, «27», «p:27», «ID 27» -> 27."""
        if isinstance(v, int) and not isinstance(v, bool):
            return v if v > 0 else None
        m = re.fullmatch(r"(?:p:|id ?)?(\d{1,9})", v.strip().lower()) if isinstance(v, str) and len(v) < 20 else None
        return int(m[1]) if m else None

    def is_mayor(self, pid: Optional[int]) -> bool:
        """By the verified Telegram account behind the number; nothing a client sends gets here."""
        if pid is None:
            return False
        if pid not in self._mayors:
            self._mayors[pid] = self.db.is_mayor_tg(self.db.tg_of(pid))
        return self._mayors[pid]

    # -- free houses: look, don't touch (§20.1). Who may enter and when is decided in homes.py
    def is_free(self, unit: Optional[str]) -> bool:
        return bool(unit) and self.homes.is_free(unit)

    def _hands_off(self, s: Any, b: Any, thing: Any, kind: str = "") -> bool:
        """Nothing in a free home or its yard may be used, wherever the player stands; standing inside, nothing at all."""
        if kind in ("site", "board", "sale") or not (thing and self.is_free(self.unit(thing)) or self.is_free(self.zone(b.location))):
            return False
        self.toast(s.pid, FREE_TEXT, "warn")
        return True

    def guard_look(self, pid: int, look: dict) -> dict:
        """The mayor's office strips exclusive things from everybody else and gives the mayor the preset once (§11.1)."""
        fn = getattr(self.sim.mayor, "sanitize_look", None)
        return fn(pid, look) if fn else look

    def leave_site(self, pid: int) -> None:
        """Any other action ends the help on a building site (walking away does it in mayor.tick)."""
        m = self.sim.mayor
        if m is not None and pid in m.work:
            m._work_stop(pid)

    def on_mayor(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        """`apply` and `mayor`: the office itself checks the role, the distance and every field."""
        if self.sim.mayor is None:
            return
        if d["type"] == "mayor" and self.is_mayor(s.pid) and d.get("cmd") in ("rename", "mute", "unmute", "ban", "unban"):
            return self._discipline(s, d)
        if d["type"] == "apply" and d.get("kind") == "work":
            if self.busy(ctl):
                return
            self.cancel(ctl, b)
        self.sim.mayor.handle(s.pid, d)

    def _discipline(self, s: Any, d: dict) -> None:
        """mayor {cmd: rename|mute|unmute|ban|unban, id: town ID, name?, hours?}"""
        cmd, pid = d["cmd"], self.number(d.get("id"))
        user = self.db.get_user(pid)
        if user is None or self.is_mayor(pid):
            return self.toast(s.pid, "Житель с таким ID не найден", "warn")
        hours = d.get("hours", 24)
        hours = min(24 * 365, max(1, hours)) if isinstance(hours, (int, float)) and not isinstance(hours, bool) else 24
        until = time.time() + hours * 3600
        if cmd == "rename":
            name = tidy(d.get("name")) or f"Горожанин {pid}"
            if d.get("name") and self.db.names.problem(name) or not self.db.rename(pid, name, nick_key(name), RENAME_PERIOD, forced=True):
                return self.toast(s.pid, "Этот ник не подходит или занят", "warn")
            self._renamed(pid)
            text = f"ID {pid}: «{user['nickname']}» теперь «{name}»"
            self.toast(pid, f"Администрация сменила ваш ник на «{name}». Новый можно выбрать в профиле", "warn")
        elif cmd in ("mute", "unmute"):
            self.db.set_sanction(pid, muted=until if cmd == "mute" else 0)
            o = self.server.sessions.get(pid)
            if o:
                o.user["mutedUntil"] = until if cmd == "mute" else 0
            text = f"ID {pid} ({user['nickname']}): " + (f"молчание на {hours:g} ч" if cmd == "mute" else "снова может писать")
            self.toast(pid, f"Вам запрещено писать в чат: {hours:g} ч" if cmd == "mute" else "Вы снова можете писать в чат", "warn")
        else:
            self.db.set_sanction(pid, banned=until if cmd == "ban" else 0)
            text = f"ID {pid} ({user['nickname']}): " + (f"закрыт вход на {hours:g} ч" if cmd == "ban" else "вход открыт")
            if cmd == "ban":
                self.db.drop_tokens(self.db.tg_of(pid))
                self.server.kick(pid, "Доступ в городок закрыт администрацией")
        self.sim.mayor._audit(s.pid, cmd, text)
        self.toast(s.pid, text, "good")

    # -- nickname
    def _renamed(self, pid: int) -> None:
        user = self.db.get_user(pid)
        self.offline_users.pop(pid, None)
        s, b = self.server.sessions.get(pid), self.body(pid)
        if s:
            s.user = user
        if b is not None:
            b.name = user["nickname"]
        self.homes.assign(pid, user["nickname"])
        self.server.broadcast({"type": "player_updated", "player": self.public(pid)})

    def rename_price(self) -> int:
        return self.service_price("rename", RENAME_PRICE)

    def service_price(self, service: str, default: int) -> int:
        v = ((self.server.shared_economy.get("prices") or {}).get("services") or {}).get(service)
        return v if isinstance(v, int) and v > 0 else int(default)

    def on_rename(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        """rename {name, check?}: costs coins, once in 30 days. Answer: rename {ok, name, price, error?, suggest?}."""
        lang = getattr(s, "lang", "ru")
        name, price = tidy(d.get("name")), self.rename_price()
        forced = b.name == f"Горожанин {s.pid}" or b.name == f"{t_sys('citizen_prefix', lang)} {s.pid}"  # the mayor took the old name away: a new one is free
        price = 0 if forced else price
        wait = self.db.rename_wait(s.pid, RENAME_PERIOD)
        key = nick_key(name)
        why = self.db.names.problem(name, lang)
        if not why and self.db.nick_owner(key) not in (None, self.db.tg_of(s.pid)):
            why = t_sys("nick_taken", lang)
        if not why and name == b.name:
            why = t_sys("nick_current", lang)
        if not why and wait > 0:
            why = t_sys("nick_cooldown", lang, days=math.ceil(wait / 86400))
        if not why and self.economy.balance(s.who) < price:
            why = t_sys("nick_price", lang, price=price)
        out = {"type": "rename", "name": name, "price": price, "ok": not why}
        if not why and not d.get("check"):
            if not self.db.rename(s.pid, name, key, RENAME_PERIOD):
                why, out["ok"] = t_sys("nick_taken", lang), False
            else:
                if price:
                    self.economy.transfer(s.who, "treasury", price, "смена ника")
                self._renamed(s.pid)
                self.toast(s.pid, t_sys("nick_changed", lang, name=name), "good")
        if why:
            out.update(error=why, suggest=self.db.names.suggest(name, lambda c: self.db.nick_owner(nick_key(c)) is None, lang=lang))
        s.send(out)

    def on_jump(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        """The height is only drawn and never counts for collisions: the path on the ground is checked like any other move.
        LIMITS let through as many jumps as the rules of physics.Jump (flight and rest) allow."""
        st = self.vitals.ensure(s.pid)
        if b.slot or self.busy(ctl) or b.carry == "umbrella" or st["energy"] < JUMP_COST:
            return
        st["energy"] -= JUMP_COST
        ctl.air = time.monotonic() + JUMP_AIR
        self._move_anim(ctl, b, "jump", True)

    def use_site(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        self.cancel(ctl, b)
        self._emit_used(s.who, it, "site")          # mayor.py answers: application form on a plot, a shift on a building site

    def _indoors(self, it: dict) -> bool:
        """`b` is also set for things in the yard of a house; those are open to everybody."""
        return bool(it["b"]) and it["b"] in self.buildings and self.physics.locate(it["x"], it["y"] + 0.05, it["z"])[0] == it["b"]

    def _emit_used(self, who: str, it: dict, action: str) -> None:
        self.bus.emit("interacted", who=who, id=it["id"], kind=it["kind"], action=action)

    def busy(self, ctl: Ctl) -> bool:
        return ctl.act is not None and not ctl.act.loop

    def start(self, pid: int, ctl: Ctl, b: Any, kind: str, anim: str, sec: float, done: Optional[Callable[[], None]] = None,
              prop: Optional[str] = None, loop: bool = False, label: str = "", on_cancel: Optional[Callable[[], None]] = None) -> None:
        """loop=True: `done` runs once after `sec`, the animation goes on until the player moves."""
        self.cancel(ctl, b)
        ctl.act = Act(kind, time.monotonic() + sec, anim, prop, done, loop, on_cancel)
        b.anim = anim
        b.prop = prop
        self.server.send_to(pid, {"type": "act", "anim": anim, "prop": prop, "sec": round(sec, 1), "loop": loop, "label": label})

    def cancel(self, ctl: Ctl, b: Any) -> None:
        a, ctl.act = ctl.act, None
        if a is not None:
            b.prop = None
            if a.on_cancel:
                a.on_cancel()

    def rest_anim(self, b: Any) -> str:
        if b.slot:
            it = self.slots.interact(b.slot[0])
            pose = it["slots"][b.slot[1]]["pose"] if it else "stand"
            if pose == "lie":
                return "sleep" if classify(it) == "bed" else "rest"
            if pose == "sit":
                return {"swing": "swing", "chess": "chess"}.get(classify(it), "sit")
        return "idle"

    # ------------------------------------------------------------------ session life
    def _user_to_body(self, b: Any, user: dict) -> None:
        b.name = user["nickname"]
        b.look = user["avatar"]

    def join(self, s: Any, resumed: bool) -> dict:
        pid, user = s.pid, s.user
        look = self.guard_look(pid, json.loads(json.dumps(user["avatar"])))
        if look != user["avatar"]:
            user = s.user = self.db.update_look(pid, look) or user
        b = self.body(pid)
        if b is None:
            b = self.new_body(pid, user)
            resumed = False
        self._user_to_body(b, user)
        b.online = True
        b.hidden = False
        ctl = self.ctl.get(pid)
        if ctl is None or not resumed:
            ctl = self.ctl[pid] = Ctl()
        ctl.budget, ctl.budget_t = PLAYER_RUN * BUDGET_MAX, time.monotonic()
        self.offline_users.pop(pid, None)
        inviter_no = self.db.pending_inviter(pid) if hasattr(self.db, "pending_inviter") else None
        inviter_home = self.homes.home_of(inviter_no) if inviter_no else None
        near_b = inviter_home["building"] if inviter_home else None
        try:
            self.homes.assign(pid, user["nickname"], near_building=near_b)
        except TypeError:
            self.homes.assign(pid, user["nickname"])
        if not b.startPaid:
            self._start_capital(pid, b)
        self._claim_referral(pid, s)
        if not resumed:
            self.vitals.join(pid)
            if pid not in self._restart_positions:
                self.homes.wake_at_home(pid)
            self._restart_positions.discard(pid)
            b.slot = None
            b.location = self._loc(b)
            self._wear(b, b.outfitKey, silent=True)
            ctl.emote_until = time.monotonic() + 2.0
        self.campaign.join(pid)
        self._first_look(pid, b, user)
        self.homes_at[pid] = (self.homes.home_of(pid) or {}).get("building")
        keys = self.keys_sent[pid] = self.homes.keys().get(f"p:{pid}", ([], []))
        q = getattr(self.sim, "quests", None)
        ev = getattr(self.sim, "events", None)
        me = self.public(pid)
        me.update(money=self.economy.balance(f"p:{pid}"), rep=int(b.rep or 0), items=dict(self.economy.items_of(f"p:{pid}")))
        return {"type": "welcome", "self": me, "wall": round((time.time() - time.monotonic()) * 1000) % 86400000, "clock": self.clock_msg(), "weather": self.weather_msg(),
                "doors": self.doors.snapshot(), "objects": self.objects.snapshot(), "slots": self.slots.snapshot(),
                "quests": self.quests_msg(pid) if q else {"active": [], "available": [], "done": 0},
                "events": self.events_list(ev), "recentChat": self.db.get_recent_chat(40), "online": self.server.online(),
                "vitals": self.vitals.payload(pid), "home": self.homes.payload(pid), "keys": keys[0], "guest": keys[1], "hours": {"places": OPENING_HOURS, "uses": PREMISE_HOURS, "view": VIEW_HOURS},
                "campaign": self.campaign.payload(pid, lang=getattr(s, "lang", "ru")),
                "cityId": self.server.city_id, "city": self.server.city, "lang": getattr(s, "lang", "ru"),
                "realZone": getattr(self.server, "real_zone", None),
                **self.town_state(), "resumed": resumed, "devMode": DEV_MODE}

    def arrival(self, pid: int, name: str, lang: Optional[str] = None) -> Optional[dict]:
        """The person is just created: home, day 1 and the scene of the way there (LIFE). Repeat-safe."""
        if not hasattr(self.campaign, "arrive") or self.campaign.ensure(str(pid))["arrived"]:
            return None
        m, b = self.campaign.arrive(pid, name, lang=lang), self.body(pid)
        b.location = self._loc(b)
        return m

    def _first_look(self, pid: int, b: Any, user: dict) -> None:
        """The governor's prepared look (shared/mayor_look.json): once, and again when the file gets better, as long as he
        has not changed anything himself. A look made in the studio is his own (accounts.py)."""
        m = self.sim.mayor
        if m is None or not self.is_mayor(pid):
            return
        new, was = self.db.mayor_look(pid), self.db.get_state("mayor_preset")
        if new is None or was == new:
            return
        if b.look == was if was else not m.styled:
            user["avatar"] = b.look = (self.db.update_look(pid, new) or user)["avatar"]
            b.outfit = None
            self._wear(b, None, silent=True)
            new = b.look
        m.styled = True
        self.db.set_state("mayor_preset", new)

    def _start_capital(self, pid: int, b: Any) -> None:
        """Once per account (§22). The mark is saved in one row with the money, so a crash can neither lose nor repeat it."""
        start = (self.server.shared_economy.get("start") or {}).get("money", 1000)
        b.startPaid = True
        if hasattr(self.economy, "grant_start"):
            self.economy.grant_start(f"p:{pid}")
            return
        need = int(start) - self.economy.balance(f"p:{pid}")
        if need > 0:
            self.economy.transfer("world", f"p:{pid}", need, "стартовый капитал")

    def _claim_referral(self, pid: int, s: Any) -> None:
        if not hasattr(self.db, "claim_referral"):
            return
        inviter_no = self.db.claim_referral(pid)
        if not inviter_no:
            return
        stars = getattr(self.server, "stars", None)
        cfg = getattr(stars, "referral_cfg", None) or {"inviterBonus": 150, "inviteeBonus": 120, "maxRewarded": 20}
        inv_bonus, new_bonus, max_n = int(cfg["inviterBonus"]), int(cfg["inviteeBonus"]), int(cfg["maxRewarded"])
        self.friends.add_mutual(inviter_no, pid)
        lang_new = getattr(s, "lang", "uk")
        if new_bonus > 0:
            self.economy.transfer("world", f"p:{pid}", new_bonus, "бонус по приглашению")
            self.toast(pid, {"uk": f"Ви прийшли за запрошенням! +{new_bonus} монет", "ru": f"Вы пришли по приглашению! +{new_bonus} монет", "en": f"Joined via invite! +{new_bonus} coins"}.get(lang_new, f"+{new_bonus} coins"), "good")
        if inv_bonus > 0 and self.db.referral_count(inviter_no) <= max_n:
            self.economy.transfer("world", f"p:{inviter_no}", inv_bonus, "приглашённый друг")
            inv_tg = self.db.tg_of(inviter_no)
            lang_inv = self.server.user_langs.get(inv_tg, "uk") if inv_tg is not None else "uk"
            msg = {"type": "toast", "text": {"uk": f"Друг прийшов за вашим посиланням! +{inv_bonus} монет", "ru": f"Друг пришёл по вашей ссылке! +{inv_bonus} монет", "en": f"A friend joined via your link! +{inv_bonus} coins"}.get(lang_inv, f"+{inv_bonus} coins"), "kind": "success"}
            self.friends.tell(inviter_no, msg, keep=True)

    def town_state(self) -> dict:
        m, h, out = self.sim.mayor, self.sim.holiday, {}
        if m is not None:
            out.update(buildingStates=m.building_msgs(), board=m.board_msg())
        if h is not None:
            out["holiday"] = h.payload()
        signs = getattr(getattr(self.economy, "estate", None), "signs", None)
        if signs is not None:
            out["signs"] = signs()                       # prices of what is for sale
        return out

    def after_welcome(self, s: Any) -> None:
        if self.sim.mayor is not None:
            for m in self.sim.mayor.login_messages(s.pid):
                s.send(m)
        if self.careers is not None:
            self.careers.resume(s.pid)
        st = self.vitals.ensure(s.pid)
        if st["dead"] and st["summary"]:
            s.send({"type": "death", "summary": st["summary"]})
        self.vitals.again(s.pid)
        if s.user.get("family"):
            s.send({"type": "family_update", "family": s.user["family"]})
        self.friends.welcome(s)

    def new_body(self, pid: int, user: dict, saved: Optional[dict] = None) -> Any:
        from .sim import PlayerBody
        sp = self.server.world["spawn"]
        b = PlayerBody(pid=pid, x=sp["x"], y=sp.get("y", 0.0), z=sp["z"], rot=sp.get("rotY", 0.0))
        b.xp, b.level = int(user.get("xp", 0)), int(user.get("level", 1))
        b.money, b.items, b.startPaid = 0, {}, False
        b.online, b.hidden, b.prop, b.outfitKey = False, False, None, None
        b.anim, b.emo, b.carry, b.slot, b.rep = "idle", "neutral", None, None, 0
        self._user_to_body(b, user)
        if saved:
            for k in ("x", "y", "z", "rot", "money", "rep"):
                if isinstance(saved.get(k), (int, float)):
                    setattr(b, k, saved[k])
            b.items = {i: int(n) for i, n in (saved.get("items") or {}).items() if i in self.items and int(n) > 0}
            b.carry = saved.get("carry")
            b.outfitKey = saved.get("outfitKey")
            b.startPaid = bool(saved.get("startPaid"))
            b.xp, b.level = int(saved.get("xp", b.xp)), int(saved.get("level", b.level))
        else:
            inv = user.get("inventory") or {}          # v2 resources become v3 things
            for old, new in (("wood", "wood"), ("stone", "brick"), ("fish", "fish_raw")):
                if inv.get(old) and new in self.items:
                    b.items[new] = int(inv[old])
        self._wear(b, b.outfitKey, silent=True)
        self.sim.players[pid] = b
        return b

    def player_state(self, pid: int) -> Optional[dict]:
        b = self.body(pid)
        if b is None:
            return None
        return {"x": round(b.x, 3), "y": round(b.y, 3), "z": round(b.z, 3), "rot": round(b.rot, 3), "money": int(b.money or 0),
                "xp": int(b.xp or 0), "level": int(b.level or 1), "rep": int(b.rep or 0), "items": dict(b.items or {}),
                "carry": b.carry, "outfitKey": getattr(b, "outfitKey", None), "startPaid": bool(getattr(b, "startPaid", False))}

    def players_state(self) -> Dict[int, dict]:
        return {pid: self.player_state(pid) for pid in self.sim.players}

    def fingerprint(self, pid: int) -> Any:
        """What must be in the database before the player hears about it (§18)."""
        b = self.body(pid)
        if b is None:
            return None
        h = self.homes.homes.get(str(pid)) or {}
        chest = h.get("chest") or {}
        return (b.money, b.xp, b.level, b.rep, tuple((b.items or {}).items()), chest.get("money"), tuple((chest.get("items") or {}).items()),
                h.get("building"), h.get("bed"), b.startPaid)

    def decisions(self) -> Any:
        """Changes with every decision of the mayor and every application."""
        m = self.sim.mayor
        log_ = getattr(m, "log", None)
        return (id(log_[-1]) if log_ else 0, getattr(m, "next_app", 0), getattr(m, "next_board", 0))

    def restore(self, saved: Dict[int, dict], away_seconds: float, max_hours: float) -> None:
        """A short server restart preserves a valid saved position; long absences still rest at home."""
        self.sim.players.clear()
        self._restart_positions.clear()
        for pid, st in saved.items():
            user = self.db.get_user(pid)
            if user:
                b = self.new_body(pid, user, st)
                b = b or self.sim.players[pid]
                if away_seconds <= 900 and self.physics.can_stand(b.x, b.z, b.y + 0.1):
                    self._restart_positions.add(pid)
                elif self.homes.home_of(pid):
                    self.homes.go_home_offline(pid)
        for pid, b in self.sim.players.items():
            b.location = self._loc(b)
        if away_seconds > 0:
            hours = min(max_hours, away_seconds / self.sim.clock.hour_seconds)
            self.catch_up(hours)

    def catch_up(self, hours: float) -> None:
        self.sim.advance(hours)

    def disconnected(self, pid: int) -> None:
        ctl, b = self.ctl.get(pid), self.body(pid)
        if ctl and b is not None:
            self.cancel(ctl, b)
            self.economy.stop_work(pid)
            b.anim = self.rest_anim(b)
            self.vitals.rest(pid)

    def _on_doze(self, ev: dict) -> None:
        """Three minutes without input: sits down when a free seat is at hand, otherwise just stands; where to go is the player's business."""
        pid = self.number(ev.get("who"))
        s, ctl, b = self.server.sessions.get(pid), self.ctl.get(pid), self.body(pid)
        if s is None or ctl is None or b is None or b.anim not in MOVE_ANIMS:
            return
        b.emo = "sleepy"
        if b.slot or b.carry or ctl.act is not None:
            return
        here = self.zone(self._loc(b))
        near = self.slots.items.inside(here) if here else self.slots.items.of("bench")
        seats = [(self._dist(b, it["x"], it["z"]), it["id"], it) for it in near
                 if abs(it["x"] - b.x) < 4 and abs(it["z"] - b.z) < 4 and classify(it) == "sit" and self.slots.free(it["id"])]
        for _, iid, it in sorted(seats, key=lambda t: t[:2]):
            if self._reach(b, it, None) and self.homes.may_use(s.who, it)[0]:
                return self.on_use(s, ctl, b, {"id": iid})

    def leave(self, pid: int) -> None:
        """Grace period is over: the body goes home to sleep (§8)."""
        b = self.body(pid)
        if b is None:
            return
        b.online = False
        self.ctl.pop(pid, None)
        self.offline_users.pop(pid, None)
        self._save_progress(pid, b)
        self.vitals.leave(pid)
        self._wear(b, "sleep")
        self.homes.go_home_offline(pid)
        b.location = self._loc(b)

    def _save_progress(self, pid: int, b: Any) -> None:
        try:
            self.db.set_progress(pid, int(b.xp or 0), int(b.level or 1))
        except Exception:
            log.exception("progress of %s not saved", pid)

    # ------------------------------------------------------------------ public data
    def public(self, pid: int) -> dict:
        s = self.server.sessions.get(pid)
        user = s.user if s else self.offline_users.get(pid)
        if user is None:
            user = self.offline_users[pid] = self.db.get_user(pid) or {"nickname": "Житель", "avatar": sanitize_look(None)}
        b = self.body(pid)
        fam = user.get("family")
        home = self.homes.home_of(pid)
        out = {"mayor": True, "title": getattr(self.sim.mayor, "title", None) or "Мэр"} if self.is_mayor(pid) else {}
        # `telegramId` is the town number under its old field name, for clients that still read it
        return {**out, "id": f"p:{pid}", "no": pid, "kind": "player", "telegramId": pid, "name": b.name, "nickname": b.name, "avatar": b.look, "look": b.look, "outfit": b.outfit, "level": int(b.level or 1), "xp": int(b.xp or 0),
                "supporter": bool(user.get("supporter")),
                "family": {"id": fam["id"], "name": fam["name"]} if fam and not s else fam,
                "pos": [round(b.x, 3), round(b.y, 3), round(b.z, 3)], "rot": round(b.rot, 3), "anim": b.anim, "emo": b.emo or "neutral",
                "prop": b.prop, "online": bool(b.online), "homeId": home["building"] if home else None}

    def profile(self, user: dict) -> dict:
        pid = user["no"]
        b = self.body(pid)
        home = self.homes.home_of(pid)
        online = pid in self.server.sessions
        return {"id": f"p:{pid}", "no": pid, "telegramId": pid, "mayor": self.is_mayor(pid), "supporter": bool(user.get("supporter")), "nickname": user["nickname"], "avatar": user["avatar"],
                "level": int(b.level) if b else user["level"], "xp": int(b.xp) if b else user["xp"], "rep": int(b.rep or 0) if b else 0,
                "family": user.get("family"), "online": online, "roomId": (b.location[0] or "town") if b is not None and online and b.location else None,
                "home": {"buildingId": home["building"], "address": self.buildings.get(home["building"], {}).get("address", "")} if home else None,
                "campaignDay": self.campaign.day_of(pid) if b is not None else None,
                "cityId": self.server.city_id}

    def clock_msg(self) -> dict:
        m = self.sim.clock.payload()
        if self.server.speed != 1.0:
            m["hourSeconds"] = round(m["hourSeconds"] / self.server.speed, 3)
        if getattr(self.server, "real_sync", False):
            from sim.realweather import city_now
            tz = (getattr(self.server, "city", None) or {}).get("timeZone", "Europe/Kyiv")
            m.update(city_now(tz))
            m["realClock"] = not getattr(self.server, "dev_clock_override", False)
        return m

    def weather_msg(self) -> dict:
        return self.sim.weather.payload()

    def quests_msg(self, pid: int) -> dict:
        m = dict(self.sim.quests.log(pid))
        m["type"] = "quests"
        return m

    def events_list(self, ev: Any) -> list:
        return ev.list() if ev is not None else []

    # ------------------------------------------------------------------ snapshots
    def rows(self) -> Dict[str, Tuple[str, float, float]]:
        """id -> (compact JSON row, x, z) of everybody who can be seen. Runs five times a second: players take a short cut."""
        out, ents = {}, {}
        for e in self.sim.entity_list():
            ents[e["id"]] = e
            out[e["id"]] = self.row(e)
        self._ents = ents
        for pid, b in self.sim.players.items():
            if getattr(b, "hidden", False):
                continue
            prop = b.prop or ("umbrella" if b.carry == "umbrella" else None)
            out[f"p:{pid}"] = ('["p:%d",%.2f,%.2f,%.2f,%.2f,"%s","%s",%d,%s,null]' % (
                pid, b.x, b.y, b.z, b.rot, b.anim, b.emo or "neutral", self._flags(b), f'"{prop}"' if prop else "null"), b.x, b.z)
        return out

    @staticmethod
    def _flags(b: Any) -> int:
        return (2 if b.location and b.location[0] else 0) | (4 if b.carry == "umbrella" else 0)

    def full_text(self, eid: str) -> str:
        """The `enter` payload of one body. The one of a player is kept for two seconds or until `player_updated`: in a crowd
        everybody meets everybody, and the row with the exact place follows in the next snapshot anyway."""
        e = self._ents.get(eid)
        if e is None:
            b, now = self.body(int(eid[2:])), time.monotonic()
            hit = self._texts.get(eid)
            if hit and now - hit[0] < 2 and hit[1] == b.online:
                return hit[2]
            e = self.public(b.pid)
            del e["avatar"]                      # the same as `look`
            e.update(flags=self._flags(b), lookAt=None, prop=b.prop or ("umbrella" if b.carry == "umbrella" else None))
            text = fastjson.dumps(e)
            self._texts[eid] = (now, b.online, text)
            return text
        return fastjson.dumps(e)

    def row(self, e: dict) -> Tuple[str, float, float]:
        x, y, z = e["pos"]
        row = [e["id"], round(x, 2), round(y, 2), round(z, 2), round(e["rot"], 2), e["anim"], e["emo"], e.get("flags", 0), e.get("prop"), e.get("lookAt")]
        return fastjson.dumps(row), x, z

    # ------------------------------------------------------------------ tick
    def tick(self, dt: float) -> None:
        now = time.monotonic()
        self.vitals.time_scale = self.server.speed
        for pid, ctl in list(self.ctl.items()):
            b = self.body(pid)
            if b is None:
                continue
            a = ctl.act
            if a is not None and a.done is not None and now >= a.until:
                done, a.done = a.done, None
                if not a.loop:
                    ctl.act = None
                    b.prop = None
                    b.anim = self.rest_anim(b)
                try:
                    done()
                except Exception:
                    log.exception("action %s of %s failed", a.kind, pid)
            elif a is not None and not a.loop and now >= a.until:
                self.cancel(ctl, b)
                b.anim = self.rest_anim(b)
            if ctl.emote_until and now >= ctl.emote_until:
                ctl.emote_until = 0.0
                b.emo = "neutral"
                if ctl.act is None and b.anim not in MOVE_ANIMS:
                    b.anim = self.rest_anim(b)
        self._auto_t += dt
        if self._auto_t >= 1.0:
            self._auto_t = 0.0
            for pid, b in self.sim.players.items():
                if b.carry == "umbrella" and self.economy.count(f"p:{pid}", "umbrella") < 1:
                    b.carry = None                      # sold or given away while open
            keys = self.homes.keys()
            for pid in list(self.homes_at):
                if pid in self.ctl and (k := keys.get(f"p:{pid}", ([], []))) != self.keys_sent.get(pid):
                    self.keys_sent[pid] = k             # the client decides «enter» or «knock» at a door by these
                    self.server.send_to(pid, {"type": "keys", "keys": k[0], "guest": k[1]})
                if pid not in self.ctl:
                    del self.homes_at[pid]
                    self.keys_sent.pop(pid, None)
                elif (now_at := (self.homes.home_of(pid) or {}).get("building")) != self.homes_at[pid]:
                    self.homes_at[pid] = now_at         # moved: everybody's plate over his head and on his house
                    self.server.broadcast({"type": "player_updated", "player": self.public(pid)}, exclude=pid)
            if self.sim.clock.season != self._season:
                self._season = self.sim.clock.season
                for b in self.sim.players.values():
                    if b.online and b.anim != "sleep" and (b.outfitKey is None or b.outfitKey in SEASON_NAMES):
                        self._wear(b, None)

    # ------------------------------------------------------------------ dispatch
    def handle(self, s: Any, d: dict) -> None:
        kind = d["type"]
        fn = self.handlers.get(kind)
        ctl, b = self.ctl.get(s.pid), self.body(s.pid)
        if fn is None or ctl is None or b is None:
            return
        if not ctl.allow(kind):
            now = time.monotonic()
            if kind != "move" and now - ctl.warned > 2:
                ctl.warned = now
                self.toast(s.pid, "Не так быстро", "warn")
            return
        op = d.get("op")                          # optional id of the operation: a repeated message is done once
        if isinstance(op, str) and 0 < len(op) <= 40:
            if op in ctl.ops:
                return
            ctl.ops.append(op)
        if kind not in SELF_SENT and (kind != "move" or isinstance(d.get("a"), str) and d["a"] in MOVE_ANIMS and d["a"] != "idle") and self.vitals.touch(s.pid) and b.emo == "sleepy" and not b.slot:
            b.emo = "neutral"                     # real input: awake again
        if self.vitals.ensure(s.pid)["dead"] and kind not in ("respawn", "chat", "dm", "ask", "dev", "family_leave", "family_respond", "logout"):
            if kind != "move":
                self.toast(s.pid, "Сначала придите в себя", "warn")
            return
        if kind == "logout":                      # the button «Выйти»: home to bed at once, without the minute of grace
            self.server._away.append(s.who)
            return
        tram = getattr(self.sim, "transport", None) if getattr(b, "tramcar", None) is not None else None
        if tram is not None and tram.take(s.pid, kind, d):       # aboard a tram (transport.py)
            return
        fn(s, ctl, b, d)

    # ------------------------------------------------------------------ movement
    def max_speed(self, pid: int) -> float:
        """Hungry, frozen, ill or exhausted people are slower; the client gets the same numbers in `vitals` (speed, canRun)."""
        return (PLAYER_RUN if self.vitals.can_run(pid) else PLAYER_WALK) * self.vitals.speed_mult(pid)

    def on_move(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        p = d.get("p")
        if not isinstance(p, list) or len(p) != 3 or not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in p):
            return
        r = d.get("r", b.rot)
        rot = math.remainder(float(r), 2 * math.pi) if isinstance(r, (int, float)) and math.isfinite(r) else b.rot
        x, z = float(p[0]), float(p[2])
        now = time.monotonic()
        if now < ctl.settle:
            return
        dx, dz = x - b.x, z - b.z
        dist = math.hypot(dx, dz)
        if b.slot:
            if dist < 0.35:
                return
            self.stand_up(s.pid, ctl, b)          # walking away always frees the seat (v2: stuck on the bench)
            return
        speed = self.max_speed(s.pid) * SPEED_SLACK
        ctl.budget = min(speed * BUDGET_MAX, ctl.budget + (now - ctl.budget_t) * speed + getattr(b, "pushed", 0.0))
        b.pushed = 0.0                           # a tram has led him aside (giveway.py)
        ctl.budget_t = now
        anim = d.get("a")
        anim = anim if anim in MOVE_ANIMS else "idle"
        if anim == "jump" and now > ctl.air:
            anim = "idle" if dist < 0.004 else "walk"
        if dist < 0.004:
            b.rot = rot
            self._move_anim(ctl, b, "idle" if anim != "jump" else anim, False)
            return
        if dist > ctl.budget + 0.3:
            ctl.wrong += 1
            self.correct(s.pid, b)
            return
        near = self.bodies_near(b, dist + 1.5)
        nx, ny, nz, _ = self.physics.move(b.x, b.y, b.z, dx, dz, bodies=near)
        err = math.hypot(nx - x, nz - z)
        if err > 0.02 and err < 0.4 and self._may_accept(b, ny, x, z):
            nx, nz, err = x, z, 0.0
            ny = self.physics.ground(x, z, ny)
        inside = self.physics.locate(nx, ny, nz)
        zone = self.zone(inside) if inside != b.location else None
        if zone and zone != self.zone(b.location) and not self.homes.can_enter(s.who, zone):
            if now - ctl.trespass > 3:
                ctl.trespass = now
                self.toast(s.pid, self.homes.enter_refusal(s.who, zone), "warn")
            self.correct(s.pid, b)
            return
        moved = math.hypot(nx - b.x, nz - b.z)
        ctl.budget -= moved                      # may go down to -0.3: the slack is a debt, not a gift with every packet
        b.x, b.y, b.z, b.rot, b.location = nx, ny, nz, rot, inside
        self._move_anim(ctl, b, anim if anim != "idle" or moved < 0.05 else "walk", moved > 0.03)
        if err > 0.4:
            ctl.wrong += 1
            self.correct(s.pid, b)

    def _may_accept(self, b: Any, y: float, x: float, z: float) -> bool:
        """The client slid a little differently: fine, unless the point is inside something or behind a thin wall."""
        g = self.physics.ground(x, z, y)
        return g is not None and abs(g - y) < 0.45 and self.physics.can_stand(x, z, y, 0.22) \
            and self.physics.line_clear(b.x, b.y + 0.5, b.z, x, g + 0.5, z)

    def _move_anim(self, ctl: Ctl, b: Any, anim: str, moved: bool) -> None:
        if moved and ctl.act is not None:
            self.cancel(ctl, b)
        if moved:
            ctl.emote_until = 0.0
            b.emo = "neutral" if b.emo in ("happy", "laugh", "love", "angry", "sad") else b.emo
        if ctl.act is None and not ctl.emote_until:
            if anim in ("walk", "fastwalk") and b.carry == "umbrella":
                anim = "umbrella_walk"
            elif b.carry and b.carry != "umbrella" and anim in ("idle", "walk", "fastwalk"):
                anim = "carry" if anim == "idle" else "carry_walk"
            b.anim = anim

    # ------------------------------------------------------------------ slots
    def take_slot(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> bool:
        if not self.slots.take(it["id"], slot, s.who):
            self.toast(s.pid, "Здесь уже занято")
            return False
        q = it["slots"][slot]
        b.slot = (it["id"], slot)
        self._set_pos(b, q["x"], q["y"], q["z"], q["rotY"])
        ctl.settle = time.monotonic() + SETTLE
        return True

    def stand_up(self, pid: int, ctl: Ctl, b: Any) -> None:
        """Always back to the approach point; if somebody or something is there, to the nearest free spot."""
        self.cancel(ctl, b)
        was_bed = b.slot and classify(self.slots.interact(b.slot[0])) == "bed"
        rel = self.slots.release(f"p:{pid}")
        b.slot = None
        if rel is not None:
            x, y, z = rel["pos"]
            g = self.physics.ground(x, z, y + 0.2)
            y = y if g is None else g
            if not self.physics.can_stand(x, z, y):
                free = self.nav.nearest_free(x, y, z)
                if free:
                    x, y, z = free[:3]
            self._set_pos(b, x, y, z, rel["rot"])
        b.anim, b.prop, b.emo = "idle", None, "neutral"
        ctl.settle = time.monotonic() + SETTLE
        ctl.budget = PLAYER_RUN * BUDGET_MAX
        self.correct(pid, b)
        if was_bed:
            self._wear(b, b.outfitKey)

    def _on_worked(self, who: str = "", final: bool = False, **_: Any) -> None:
        """The economy closed the shift itself (tired, closing time): stop the work animation too."""
        if not final or not str(who).startswith("p:"):
            return
        pid = int(who[2:])
        ctl, b = self.ctl.get(pid), self.body(pid)
        if ctl and b is not None and ctl.act and ctl.act.kind == "work":
            ctl.act = None
            b.anim, b.prop = self.rest_anim(b), None
            self.server.send_to(pid, {"type": "act", "anim": b.anim, "prop": None, "sec": 0, "loop": False, "label": ""})

    def on_stand(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        self.economy.stop_work(s.pid)
        self.leave_site(s.pid)
        if b.slot:
            self.stand_up(s.pid, ctl, b)
        elif ctl.act:
            self.cancel(ctl, b)
            b.anim = "idle"
            self.server.send_to(s.pid, {"type": "act", "anim": "idle", "prop": None, "sec": 0, "loop": False, "label": ""})

    # ------------------------------------------------------------------ use
    def on_use(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        iid = d.get("id")
        if not isinstance(iid, str):
            return
        if iid.startswith("a:"):
            return self.use_pet(s, ctl, b, iid)
        if iid == "q:job":
            return self.on_job(s, ctl, b, {"cmd": "act"})
        if iid.startswith("q:"):
            return self.use_quest(s, ctl, b, iid)
        it = self.slots.interact(iid)
        if it is None:
            return self.toast(s.pid, "Здесь ничего нет")
        if self.no_house(it["b"]):
            return self.toast(s.pid, "Здесь сейчас нет дома", "warn")
        if self._hands_off(s, b, it, it["kind"]):
            return
        if it.get("kind") == "metro" and getattr(getattr(self.sim, "transport", None), "metro", None) is not None:
            self.sim.transport.metro.handle(s.pid, {"do": "down"})
            return
        slot = d.get("slot")
        slot = slot if isinstance(slot, int) and not isinstance(slot, bool) and 0 <= slot < len(it["slots"]) else None
        if b.slot and b.slot[0] == iid and slot in (None, b.slot[1]):
            return self.use_again(s, ctl, b, it)
        if self.busy(ctl):
            return
        if not self._reach(b, it, slot):
            return self.toast(s.pid, "Подойдите ближе", "warn")
        if it["kind"] != "site":
            self.leave_site(s.pid)
        place = self.unit(it) or it["b"]
        if self._indoors(it) and not self.homes.can_enter(s.who, place):
            return self.toast(s.pid, self.homes.enter_refusal(s.who, place), "warn")
        ok, why = self.homes.may_use(s.who, it)
        if not ok:
            return self.toast(s.pid, why, "warn")
        if self.fun is not None and it["kind"] == "work" and s.who not in getattr(self.careers, "runs", ()) and self.fun.use(s.pid, it):       # the poster with the timetable
            return self._emit_used(s.who, it, "read")
        if it.get("label") in GOODS and s.who not in getattr(self.careers, "runs", ()) and self.sells(it):
            b.rot = math.atan2(it["x"] - b.x, it["z"] - b.z) if not b.slot else b.rot
            return self.use_shop(s, ctl, b, it, 0)
        if self.careers is not None and self.careers.use(s.pid, iid):
            return
        if slot is None or self.slots.holder(iid, slot) not in (None, s.who):
            free = self.slots.free(iid)
            if not free and classify(it) == "shop":             # the one who works there stands at the till, he does not shut it
                free = list(range(len(it["slots"])))
            if not free:
                return self.toast(s.pid, "Здесь уже занято")
            slot = min(free, key=lambda i: self._dist(b, it["slots"][i]["ax"], it["slots"][i]["az"]))
        if b.slot:
            self.stand_up(s.pid, ctl, b)
        broken = next((r for r in (it.get("ref"), iid) if r and self.objects.get(r).get("broken")), None)
        if broken:
            return self.use_repair(s, ctl, b, it, broken)
        what = classify(it)
        fn = self.uses.get(what)
        if fn:
            fn(s, ctl, b, it, slot)
        else:
            self.use_simple(s, ctl, b, it, slot, what)

    def use_again(self, s: Any, ctl: Ctl, b: Any, it: dict) -> None:
        """`use` on the thing the player already occupies: toggle it, or do nothing for plain seats."""
        what = classify(it)
        if what in ("tv", "computer"):
            self._toggle(s.who, it)

    def use_seat(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        why = self.fun.may_sit(s.pid, it) if self.fun is not None else ""
        if why:
            return self.toast(s.pid, why, "warn")
        if not self.take_slot(s, ctl, b, it, slot):
            return
        b.anim = self.rest_anim(b)
        self._emit_used(s.who, it, {"chess": "play", "swing": "swing"}.get(classify(it), "sit"))

    def use_bed(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        # a bed without the `own` tag (or with a forgotten one) is still nobody else's bed
        if not self.mine(s.who, it):
            return self.toast(s.pid, self.homes.may_use(s.who, {**it, "tags": ["own"]})[1] or "Спать можно только в своём доме", "warn")
        if not self.take_slot(s, ctl, b, it, slot):
            return
        b.anim, b.emo = "sleep", "sleepy"
        self._wear(b, "sleep", keep=True)
        self._emit_used(s.who, it, "sleep")

    def use_simple(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int, what: str) -> None:
        stand, sit, sec, prop = SIMPLE.get(what, SIMPLE["examine"])
        pose = it["slots"][slot]["pose"]
        if pose != "stand" or it.get("slots") and what in ("toilet", "slide", "play"):
            if not self.take_slot(s, ctl, b, it, slot):
                return
        else:
            b.rot = it["rotY"]
        long = what in ("music", "piano", "sew", "read", "paint", "dance", "look", "train")
        seated = b.slot is not None and not long

        def done() -> None:
            self._emit_used(s.who, it, what)
            if what == "toilet":
                self._dress(b)
            if what == "feed":
                self.objects.set(it.get("ref") or it["id"], filled=round(self.sim.clock.abs_hours, 2))
            elif what == "laundry":
                self.objects.set(it.get("ref") or it["id"], on=not self.objects.get(it.get("ref") or it["id"]).get("on", False))
            elif what == "memorial":
                self.toast(s.pid, self._memorial_text())
            elif what == "mail":
                self._mail(s, it)
            if seated and b.slot:
                self.stand_up(s.pid, ctl, b)
        self.start(s.pid, ctl, b, what, sit if pose == "sit" else stand, sec, done, prop, loop=long, label=it.get("label") or "", on_cancel=(lambda: self._dress(b)) if what == "toilet" else None)
        if what == "toilet":                       # after start(): that ends the action before, which may put clothes back on
            self._undress(b, what)

    def _memorial_text(self) -> str:
        stones = self.vitals.memorial
        return f"{stones[-1]['name']}: {stones[-1]['epitaph']}" if stones else "Здесь тихо. Пока ни одного камня"

    def _mail(self, s: Any, it: dict) -> None:
        unread = sum(c["unread"] for c in self.db.get_dm_conversations(s.pid))
        self.toast(s.pid, f"Непрочитанных писем: {unread}" if unread else "Новых писем нет")
        s.send({"type": "fun", "view": "mail"})                    # the letters to other players (ui/chat.js)

    def _toggle(self, who: str, it: dict, key: str = "on") -> bool:
        oid = it.get("ref") or it["id"]
        on = not self.objects.get(oid).get(key, False)
        self.objects.set(oid, **{key: on})
        if oid != it["id"]:
            self.objects.set(it["id"], **{key: on})
        self._emit_used(who, it, "on" if on else "off")
        return on

    def use_toggle(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        if self.fun is not None and self.fun.use(s.pid, it):       # the screen of a cinema is nobody's television
            return
        if it["slots"][slot]["pose"] == "sit":
            if not self.take_slot(s, ctl, b, it, slot):
                return
            b.anim = "sit"
            if self.objects.get(it.get("ref") or it["id"]).get("on"):
                return
        self._toggle(s.who, it)

    def use_computer(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        if self.economy.station(it["id"]) and self.economy.station(it["id"])["building"] != "pub_inn":
            return self.use_work(s, ctl, b, it, slot)
        if it["slots"][slot]["pose"] == "sit" and not self.take_slot(s, ctl, b, it, slot):
            return
        on = self._toggle(s.who, it)
        if on and b.slot:
            self.start(s.pid, ctl, b, "computer", "type", 8.0, lambda: self._emit_used(s.who, it, "computer"), loop=True, label=it.get("label") or "")

    def use_light(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        room = it.get("ref") if it.get("ref") in self.rooms else self.physics.locate(it["x"], it["y"], it["z"])[2]
        if room:
            self.objects.set_light(room, not self.objects.light(room))
            self._emit_used(s.who, it, "light")

    def use_water(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        what = classify(it)
        source = {"drink": "sink", "well": "well", "washface": "wash", "shower": "bathtub" if "bath" in it["id"] else "shower"}[what]
        sec, anim = {"shower": (7.0, "wash"), "washface": (2.5, "wash")}.get(what, (2.0, "drink"))
        if what in ("drink", "well") and self.vitals.ensure(s.pid)["thirst"] >= 97:
            return self.toast(s.pid, "Пить пока не хочется")
        if what == "shower":
            if not self.take_slot(s, ctl, b, it, slot):
                return
            self.objects.set(it.get("ref") or it["id"], on=True)
        else:
            b.rot = it["rotY"]

        def stop() -> None:
            if what == "shower":
                self._dress(b)
                self.objects.set(it.get("ref") or it["id"], on=False)

        def done() -> None:
            stop()
            r = self.vitals.use_object(s.pid, source)
            self.toast(s.pid, r["text"], "good" if r["ok"] else "info")
            self._emit_used(s.who, it, "drink" if what in ("drink", "well") else "wash")
            if b.slot:
                self.stand_up(s.pid, ctl, b)
        self.start(s.pid, ctl, b, what, anim, sec, done, "cup" if anim == "drink" else None, label=it.get("label") or "", on_cancel=stop)
        if what == "shower":
            self._undress(b, "shower")

    def use_wardrobe(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        if not self.mine(s.who, it):
            return self.toast(s.pid, "Переодеться можно только у себя дома", "warn")
        s.send({"type": "wardrobe", "id": it["id"], "outfits": list(b.look["outfits"]), "current": b.outfitKey or self.sim.clock.season})
        self._emit_used(s.who, it, "wardrobe")

    def use_storage(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        if not self.mine(s.who, it):
            return self.toast(s.pid, "Свои вещи ждут вас дома", "warn")
        self._emit_used(s.who, it, "open")
        self.send_chest(s, "fridge" if classify(it) == "fridge" else "chest")

    def send_chest(self, s: Any, at: str = "chest") -> None:
        h = self.homes.assign(s.pid)
        s.send({"type": "chest", "at": at, "money": h["chest"]["money"], "items": dict(h["chest"]["items"])})

    def use_board(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        if it.get("ref") == "board_hall" and self.sim.mayor is not None:
            self.sim.mayor.open_board(s.pid)
            return self._emit_used(s.who, it, "read")
        s.send({**self.quests_msg(s.pid), "open": True, "news": self.sim.events.board()})
        self._emit_used(s.who, it, "read")

    def use_treat(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        if it["b"] != "pub_clinic":
            if self.economy.station(it["id"]):
                return self.use_work(s, ctl, b, it, slot)
            return self.use_simple(s, ctl, b, it, slot, "examine")
        if it["slots"][slot]["pose"] in ("lie", "sit") and not self.take_slot(s, ctl, b, it, slot):
            return

        def done() -> None:
            r = self.vitals.clinic(s.pid)
            self.toast(s.pid, r["text"], "good" if r["ok"] else "info")
            self._emit_used(s.who, it, "treat")
            if b.slot:
                self.stand_up(s.pid, ctl, b)
        self.start(s.pid, ctl, b, "treat", "rest" if b.slot else "talk", 4.0, done, label="Лечение")

    # -- cooking, water, garden, gathering
    def use_cook(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        if it["b"] and it["b"].startswith("pub_"):
            return self.use_work(s, ctl, b, it, slot)
        if self._indoors(it) and not self.mine(s.who, it):
            return self.toast(s.pid, "Готовить можно на своей кухне или у костра", "warn")
        station = "oven" if "oven" in it["id"] else "stove"
        s.send({"type": "cook", "id": it["id"], "station": station, "recipes": self._recipes(s.who, it)})

    def _recipes(self, who: str, it: dict) -> list:
        return [{"id": r["id"], "name": r["name"], "icon": r["icon"], "minutes": r["minutes"], "qty": r["qty"], "can": r["can"], "locked": r["locked"],
                 "ingredients": [{"id": i, "name": self.items[i]["name"], "icon": self.items[i]["icon"], "need": n, "have": self.economy.count(who, i)}
                                 for i, n in r["ingredients"].items()]} for r in self.economy.cookable(who)]

    def on_cook(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        it = self.slots.interact(d.get("id")) if isinstance(d.get("id"), str) else None
        if it is None or self.no_house(it["b"]) or classify(it) not in ("cook", "campfire") or self.busy(ctl):
            return
        if self._hands_off(s, b, it):
            return
        if not self._reach(b, it, None):
            return self.toast(s.pid, "Подойдите к плите", "warn")
        if self._indoors(it) and not self.mine(s.who, it):
            return self.toast(s.pid, "Готовить можно на своей кухне или у костра", "warn")
        rec = next((r for r in self.economy.cookable(s.who) if r["id"] == d.get("recipe")), None)
        if rec is None:
            return self.toast(s.pid, "Неизвестный рецепт", "warn")
        if not rec["can"]:
            return self.toast(s.pid, "Вы ещё не знаете этот рецепт" if rec["locked"] else
                              "Не хватает: " + ", ".join(self.items[i]["name"] for i in rec["missing"]).lower(), "warn")
        if not self.slots.take(it["id"], 0, s.who):
            return self.toast(s.pid, "Плита занята")
        oid = it.get("ref") or it["id"]
        self.objects.set(oid, on=True)
        b.rot = it["rotY"]
        sec = max(4.0, min(20.0, rec["minutes"] / 60 * self.sim.clock.hour_seconds))

        def stop() -> None:
            self.objects.set(oid, on=False)
            if self.slots.holder(it["id"], 0) == s.who:
                self.slots._drop(s.who)          # no `unslot`: the cook never left the approach point

        def done() -> None:
            stop()
            r = self.economy.cook(s.who, rec["id"], it["id"])
            self.toast(s.pid, f"Готово: {rec['name']} × {rec['qty']}" if r else r["error"], "good" if r else "warn")
            self._emit_used(s.who, it, "cook")
        self.start(s.pid, ctl, b, "cook", "cook", sec, done, label=f"Готовим: {rec['name']}", on_cancel=stop)

    def use_coffee(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        if it["b"] and (it["b"].startswith("pub_") or self.economy.branch(it["b"], it["id"])):
            return self.use_shop(s, ctl, b, it, slot) if it["b"] in self.economy.shops or self.economy.branch(it["b"], it["id"]) else self.use_simple(s, ctl, b, it, slot, "examine")
        if it["b"] and not self.mine(s.who, it):
            return self.toast(s.pid, "Это кухня хозяев", "warn")

        def done() -> None:
            self.vitals.apply(s.pid, {"energy": 8, "warmth": 8, "thirst": 12})
            self.bus.emit("drank", who=s.who, item="coffee", source="coffee")
            self.toast(s.pid, "Чашка домашнего кофе бодрит", "good")
            self._emit_used(s.who, it, "drink")
        self.start(s.pid, ctl, b, "coffee", "drink", 4.0, done, "cup", label="Кофе")

    def use_garden(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        if self.mine(s.who, it):
            return self.own_bed(s, ctl, b, it)
        if self.economy.station(it["id"]) and "work" in it["tags"]:
            return self.use_work(s, ctl, b, it, slot)
        oid = it["id"]
        now = self.sim.clock.abs_hours
        if now - self.objects.get(oid).get("watered", -99) < 4:
            return self.toast(s.pid, "Земля ещё влажная, поливать рано")

        def done() -> None:
            self.objects.set(oid, watered=round(self.sim.clock.abs_hours, 2))
            self.economy.reward(s.who, xp=3)
            self.bus.emit("watered", who=s.who, id=oid, building=it["b"])
            self._emit_used(s.who, it, "water")
            self.toast(s.pid, "Растения политы (+3 XP)", "good")
        self.start(s.pid, ctl, b, "water", "water", 4.0, done, "wateringcan", label="Поливаем")

    def own_bed(self, s: Any, ctl: Ctl, b: Any, it: dict) -> None:
        """Garden bed at home: seeds -> watering -> vegetables."""
        oid, now = it["id"], self.sim.clock.abs_hours
        st = self.objects.get(oid)
        b.rot = it["rotY"]
        if not st.get("planted"):
            if self.economy.count(s.who, "seeds") < 1:
                return self.toast(s.pid, "Грядка пуста. Нужны семена: их продаёт лавка фермера")

            def plant() -> None:
                if self.economy.take(s.who, "seeds", 1, "посадка"):
                    crop = ("carrot", "tomato", "potato", "cabbage", "beet")[int(now) % 5]
                    self.objects.set(oid, planted=crop, at=round(self.sim.clock.abs_hours, 2), watered=-99.0)
                    self._emit_used(s.who, it, "plant")
                    self.toast(s.pid, "Посажено! Теперь полейте грядку", "good")
            return self.start(s.pid, ctl, b, "plant", "dig", 4.0, plant, label="Сажаем")
        if st.get("watered", -99) < st["at"]:
            def water() -> None:
                t = round(self.sim.clock.abs_hours, 2)
                self.objects.set(oid, watered=t, at=t)
                self.bus.emit("watered", who=s.who, id=oid, building=it["b"])
                self._emit_used(s.who, it, "water")
                self.toast(s.pid, f"Полито. Урожай поспеет через {GROW_H:.0f} ч", "good")
            return self.start(s.pid, ctl, b, "water", "water", 4.0, water, "wateringcan", label="Поливаем")
        left = st["at"] + GROW_H - now
        if left > 0:
            return self.toast(s.pid, f"Ещё зреет: около {math.ceil(left)} ч")

        def harvest() -> None:
            crop = st["planted"]
            self.objects.set(oid, planted=None, at=0)
            self.economy.give(s.who, crop, 4, "урожай")
            self.economy.reward(s.who, xp=10)
            self.bus.emit("gathered", who=s.who, item=crop, qty=4)
            self._emit_used(s.who, it, "harvest")
            self.toast(s.pid, f"Урожай: {self.items[crop]['name']} × 4 (+10 XP)", "good")
        self.start(s.pid, ctl, b, "harvest", "pickup", 4.0, harvest, "basket", label="Собираем урожай")

    def use_gather(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        now, oid = self.sim.clock.abs_hours, it["id"]
        if self.objects.get(oid).get("until", -1) > now:
            return self.toast(s.pid, "Здесь уже всё собрано, загляните позже")
        text = f"{it['kind']} {it['id']} {it.get('ref') or ''}"
        _, item, n, anim = next((g for g in GATHER if re.search(g[0], text)), GATHER[-1])
        if item in ("berries", "mushroom", "apple", "herbs") and self.sim.clock.season == "winter":
            return self.toast(s.pid, "Зимой здесь ничего не растёт")

        def done() -> None:
            if self.objects.get(oid).get("until", -1) > self.sim.clock.abs_hours:
                return self.toast(s.pid, "Кто-то успел раньше")
            self.objects.set(oid, until=round(self.sim.clock.abs_hours + GATHER_REGROW_H, 2))
            self.economy.give(s.who, item, n, "сбор")
            self.economy.reward(s.who, xp=4)
            self.bus.emit("gathered", who=s.who, item=item, qty=n, id=oid)
            self._emit_used(s.who, it, "gather")
            self.toast(s.pid, f"{self.items[item]['name']} × {n} (+4 XP)", "good")
        self.start(s.pid, ctl, b, "gather", anim, 4.0, done, label="Собираем")

    def use_fish(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        if self.economy.count(s.who, "rod") < 1:
            return self.toast(s.pid, "Нужна удочка. Её продаёт лавка фермера")
        rng = self.sim.rng
        if not self.take_slot(s, ctl, b, it, slot):
            return

        def bite() -> None:
            good = rng.random() < (0.8 if 5 <= self.sim.clock.hour < 10 or 17 <= self.sim.clock.hour < 21 else 0.6)
            if good:
                self.economy.give(s.who, "fish_raw", 1, "рыбалка")
                self.economy.reward(s.who, xp=6)
                self.bus.emit("gathered", who=s.who, item="fish_raw", qty=1, id=it["id"])
            self._emit_used(s.who, it, "fish")
            self.toast(s.pid, "Поймали рыбу! (+6 XP)" if good else "Сорвалась…", "good" if good else "info")
            if ctl.act and ctl.act.kind == "fish":          # keeps fishing until the player stands up
                ctl.act.until, ctl.act.done = time.monotonic() + rng.uniform(*FISH_SEC), bite
        self.start(s.pid, ctl, b, "fish", "fish", rng.uniform(*FISH_SEC), bite, "rod", loop=True, label="Рыбалка")

    def use_repair(self, s: Any, ctl: Ctl, b: Any, it: dict, oid: str) -> None:
        b.rot = it["rotY"]

        def done() -> None:
            if not self.objects.get(oid).get("broken"):
                return
            kind = (self.sim.events.broken.get(oid) or {}).get("kind") or it["kind"]
            if not self.sim.events.repair(oid, s.who):
                self.objects.set(oid, broken=False, repaired=True)
            self.economy.reward(s.who, xp=8, rep=1)
            self.bus.emit("repaired", who=s.who, id=oid, kind=kind, building=it["b"])
            self._emit_used(s.who, it, "repair")
            self.toast(s.pid, "Починено! (+8 XP)", "good")
        self.start(s.pid, ctl, b, "repair", "repair", 6.0, done, "wrench", label="Чиним")

    def use_quest(self, s: Any, ctl: Ctl, b: Any, oid: str) -> None:
        if self.busy(ctl) or self._hands_off(s, b, None):
            return
        if b.slot:
            self.stand_up(s.pid, ctl, b)
        self.cancel(ctl, b)
        r = self.sim.quests.use(s.pid, oid)
        if not r:
            return self.toast(s.pid, (r or {}).get("error") or "Здесь ничего нет", "warn")
        s.send({"type": "act", "anim": r["anim"], "prop": None, "sec": r["sec"], "loop": False, "label": r["text"]})

    def use_vending(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        price = self.service_price("vending_lemonade", self.items["lemonade"]["price"])

        def done() -> None:
            if self.economy.transfer(s.who, "treasury", price, "автомат"):
                self.economy.give(s.who, "lemonade", 1, "автомат")
                self.toast(s.pid, f"Лимонад · {money_text(price)}", "good")
                self._emit_used(s.who, it, "buy")
        if self.economy.balance(s.who) < price:
            return self.toast(s.pid, f"Лимонад стоит {money_text(price, 'a')}", "warn")
        self.start(s.pid, ctl, b, "vending", "examine", 1.5, done, label="Автомат")

    def use_campfire(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        if not self.objects.get(it.get("ref") or it["id"]).get("on"):
            self._toggle(s.who, it)
            return self.toast(s.pid, "Костёр горит: можно греться и готовить", "good")
        self.use_cook(s, ctl, b, it, slot)

    def use_pet(self, s: Any, ctl: Ctl, b: Any, pet_id: str) -> None:
        pet = self._entity_body(pet_id)
        if pet is None or self.busy(ctl) or b.slot:
            return
        if self._dist(b, pet.x, pet.z) > TALK_REACH or abs(pet.y - b.y) > REACH_Y:
            return self.toast(s.pid, "Подойдите ближе", "warn")
        b.rot = math.atan2(pet.x - b.x, pet.z - b.z)

        def done() -> None:
            self.sim.pets.petted(pet.id, s.who)
            self.vitals.apply(s.pid, {"energy": 1})
            self.bus.emit("interacted", who=s.who, id=pet_id, kind="pet", action="pet")
        self.start(s.pid, ctl, b, "pet", "pet", 2.5, done, label=f"Гладим: {pet.name}")

    # -- shops and work
    def sells(self, it: dict) -> bool:
        """This thing stands in a shop, of the city or of a player."""
        return it["b"] in self.economy.shops or self.economy.business.counter(it) is not None or self.economy.branch(it["b"], it["id"]) is not None

    def use_shop(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        if self.fun is not None and self.fun.use(s.pid, it):       # tickets and haircuts; the goods of such a shop are one tap further
            return self._emit_used(s.who, it, "shop")
        shop = it["shop"] if it.get("shop") in self.economy.shops else it["b"] if it["b"] in self.economy.shops else {"stall": "market", "kiosk": "pub_shop"}.get(it["kind"])
        job = self.economy.station(it["id"])
        own = self.economy.business.counter(it)
        if own is not None:                              # the shop of a player: his goods, his prices
            s.send(self.economy.business.shop_msg(own, s.pid))
            return self._emit_used(s.who, it, "shop")
        branch = None if shop else self.economy.branch(it["b"], it["id"])
        if branch:
            s.send(self.economy.branch_view(branch))
            return self._emit_used(s.who, it, "shop")
        if shop is None and it["b"].startswith("pub_post"):
            self._mail(s, it)
            return self._emit_used(s.who, it, "mail")
        if shop is None and it["b"].startswith("pub_inn"):
            return self.toast(s.pid, "Гостиница пока не принимает гостей, и кухня закрыта. Поесть можно в кафе или бесплатно в столовой")
        if shop is None:
            return self.use_work(s, ctl, b, it, slot) if job else self.use_simple(s, ctl, b, it, slot, "examine")
        if not self.economy.is_open(shop) and shop == "market":
            return self.toast(s.pid, "Прилавок пуст. Ярмарка бывает по особым дням")
        if it.get("shop") and not self.economy.is_open(shop):
            return self.toast(s.pid, "За прилавком сейчас никого. Ярмарка торгует с 9 до 23 часов, а продавцом можете стать и вы")
        m = self.economy.shop_view(shop)
        m["job"] = {"id": it["id"], "title": job["title"], "wage": job["wage"]} if job else None
        s.send(m)
        self._emit_used(s.who, it, "shop")

    def on_work(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        it = self.slots.interact(d.get("id")) if isinstance(d.get("id"), str) else None
        if it and not self.busy(ctl) and not self.no_house(it["b"]) and not self._hands_off(s, b, it):
            if not self._reach(b, it, None):
                return self.toast(s.pid, "Подойдите ближе к рабочему месту", "warn")
            self.use_work(s, ctl, b, it, 0)

    def use_work(self, s: Any, ctl: Ctl, b: Any, it: dict, slot: int) -> None:
        if self.sim.mayor is not None and it["id"] == "pub_hall/mayor_desk" and self.is_mayor(s.pid):
            self.sim.mayor.send_mayor(s.pid, "office")     # his own work: the cases of the day (office.py)
            self.take_slot(s, ctl, b, it, slot)
            return self._emit_used(s.who, it, "read")
        if self.sim.mayor is not None and it["id"] == "pub_hall/reception_desk_1":
            self.sim.mayor.open_board(s.pid)         # the desk where applications are taken
            return self._emit_used(s.who, it, "read")
        if self.careers is not None and self.careers.use(s.pid, it["id"], work=True):
            return
        if not self.economy.station(it["id"]):
            return self.use_simple(s, ctl, b, it, slot, "examine")
        r = self.economy.start_work(s.pid, it["id"])
        if not r:
            return self.toast(s.pid, r["error"], "warn")
        if it["slots"][slot]["pose"] == "sit":
            self.take_slot(s, ctl, b, it, slot)
        else:
            b.rot = it["rotY"]
        self.toast(s.pid, f"Смена началась: {r['title'].lower()}, {money_text(r['wage'])} в час. Отойдите, чтобы закончить", "good")
        self._emit_used(s.who, it, "work")
        prop = {"water": "wateringcan", "sweep": "broom", "hammer": "hammer", "repair": "wrench", "carry": "box", "examine": "clipboard"}.get(r["anim"])
        self.start(s.pid, ctl, b, "work", r["anim"], 1.0, None, prop, loop=True, label=r["title"], on_cancel=lambda: self.economy.stop_work(s.pid))

    def on_job(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        """Shifts (careers.py): place, time and answers are checked there."""
        if self.careers is not None and (d.get("cmd") != "act" or not self.busy(ctl)):
            self.careers.handle(s.pid, d)

    def _near_shop(self, b: Any, shop: str) -> bool:
        if b.location and (b.location[0] == shop or (self.economy.branch(b.location[0], b.location[2]) or ("",))[0] == shop):
            return True
        kind = {"market": "stall", "pub_shop": "kiosk"}.get(shop, "stall")
        return any(self._dist(b, i["x"], i["z"]) <= REACH + 1.2 for i in self.slots.find(kind) if i.get("shop", shop if kind == "kiosk" or shop == "market" else None) == shop)

    def on_economy(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        """Property, taxes, businesses and services check everything themselves (economy.py)."""
        fn = getattr(self.economy, "handle", None)
        if fn is not None and not self.busy(ctl):
            fn(s.pid, d)

    def on_buy(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        self._trade(s, b, d, self.economy.buy)

    def on_sell(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        self._trade(s, b, d, self.economy.sell)

    def _trade(self, s: Any, b: Any, d: dict, fn: Callable[..., Any]) -> None:
        shop, item, qty = d.get("shop"), d.get("item"), d.get("qty", 1)
        if not isinstance(shop, str) or shop not in self.economy.shops or not isinstance(item, str) or item not in self.items:
            return self.toast(s.pid, "Здесь такого не продают", "warn")
        if isinstance(qty, bool) or not isinstance(qty, int) or not 1 <= qty <= 99:
            return self.toast(s.pid, "Неверное количество", "warn")
        if not self._near_shop(b, shop):
            return self.toast(s.pid, "Подойдите к прилавку", "warn")
        op = d.get("op")
        r = fn(s.who, shop, item, qty, op=f"trade:{s.who}:{op[:40]}") if isinstance(op, str) and op else fn(s.who, shop, item, qty)
        if not r:
            return self.toast(s.pid, r["error"], "warn")
        name = self.items[item]["name"]
        self.toast(s.pid, f"{'Куплено' if fn == self.economy.buy else 'Продано'}: {name}{f' × {qty}' if qty > 1 else ''} · {money_text(r['price'])}", "good")
        at = self.economy.branch(b.location[0], b.location[2]) if b.location else None
        s.send(self.economy.branch_view(at) if at and at[0] == shop else self.economy.shop_view(shop))

    # -- eating, chest, outfit
    def on_eat(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        item = d.get("item")
        if not isinstance(item, str) or self.economy.count(s.who, item) < 1:
            return self.toast(s.pid, "Этого у вас нет", "warn")
        if self.busy(ctl):
            return
        if not self.vitals.effect_of(item) and not self.items[item].get("medicine"):
            return self.toast(s.pid, "Это нельзя съесть", "warn")
        drink = self.vitals.is_drink(item)

        def done() -> None:
            # Paid for first: whoever sees the new vitals (client, bus handlers) already sees the item gone.
            if not self.economy.take(s.who, item, 1, "еда"):
                return
            r = self.vitals.eat(s.pid, item)
            if not r["ok"]:
                self.economy.give(s.who, item, 1, "еда")
            s.send(self.economy.inventory_msg(s.who))      # goes out before the queued `vitals`
            self.toast(s.pid, r["text"], "good" if r["ok"] else "info")
        anim = "drink" if drink else "sit_eat" if b.slot and self.rest_anim(b) == "sit" else "eat"
        self.start(s.pid, ctl, b, "eat", anim, 2.6, done, "cup" if drink else "plate", label=self.items[item]["name"])

    def _at_storage(self, s: Any, b: Any) -> Optional[str]:
        home = self.home_unit(s.pid)
        if not home or self.zone(b.location) != home:
            return None
        for i in self.slots.items.inside(home):
            if classify(i) in ("chest", "fridge") and i["b"] and self.unit(i) == home and self._dist(b, i["x"], i["z"]) <= REACH + 0.6 and abs(i["y"] - b.y) < REACH_Y:
                return classify(i)
        return None

    def on_chest(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        at = self._at_storage(s, b)
        if at is None:
            return self.toast(s.pid, "Подойдите к своему сундуку или холодильнику", "warn")
        money, item, qty = d.get("money", 0), d.get("item"), d.get("qty", 1)
        if any(isinstance(v, bool) or not isinstance(v, int) for v in (money or 0, qty)) or item is not None and (not isinstance(item, str) or item not in self.items):
            return
        r = self.homes.chest(s.pid, d.get("action"), money or 0, item, qty)
        if not r["ok"]:
            return self.toast(s.pid, r["text"], "warn")
        s.send(self.economy.inventory_msg(s.who))
        self.send_chest(s, at)

    def _wear(self, b: Any, key: Optional[str], silent: bool = False, keep: bool = False) -> None:
        """key None = by season. keep=True: temporary change, the chosen outfit is remembered."""
        look = b.look or {}
        outfits = look.get("outfits") or {}
        if not keep and key != "sleep":
            b.outfitKey = key if key in outfits else None
        use = key or b.outfitKey or self.sim.clock.season
        o = outfits.get(use) or outfits.get("spring")
        if o != getattr(b, "outfit", None):
            b.outfit = o
            if not silent:
                self.bus.push("all", {"type": "outfit", "id": f"p:{b.pid}", "outfit": o})

    def _undress(self, b: Any, what: str) -> None:
        """For the time of an action: the bathing costume in shower and bath, no coat and hat on the toilet. `_dress` puts everything back."""
        o = dict(b.outfit or {})
        o = {**o, **SWIM} if what == "shower" else {**o, **BARE, "glasses": o.get("glasses", "none"), "top": OUTER.get(o.get("top"), o.get("top"))}
        if o != b.outfit:
            b.outfit = o
            self.bus.push("all", {"type": "outfit", "id": f"p:{b.pid}", "outfit": o})

    def _dress(self, b: Any) -> None:
        self._wear(b, b.outfitKey)

    def on_outfit(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        o = d.get("outfit")
        home = self.home_unit(s.pid)
        if not home or self.zone(b.location) != home:
            return self.toast(s.pid, "Переодеться можно только у себя дома", "warn")
        if isinstance(o, str) and (o == "auto" or o in b.look["outfits"]):
            self._wear(b, None if o == "auto" else o)
        elif isinstance(o, dict):
            key = o.get("key") if isinstance(o.get("key"), str) and o["key"] in OUTFIT_KEYS else self.sim.clock.season
            look = sanitize_look({"outfits": {key: o}}, b.look, s.pid, self.is_mayor(s.pid))
            user = self.db.update_look(s.pid, self.guard_look(s.pid, look))
            if user:
                s.user = user
                b.look = user["avatar"]
                b.outfit = None
                self._wear(b, key if key not in SEASON_NAMES else None)
        else:
            return
        self.bus.emit("interacted", who=s.who, id=home + "/wardrobe", kind="wardrobe", action="wear")

    def on_umbrella(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        """Opens or folds it ({on} optional). An open one is `carry`: vitals keeps its owner dry, others see prop + flag bit2."""
        on = d["on"] if isinstance(d.get("on"), bool) else b.carry != "umbrella"
        if not on:
            b.carry = None if b.carry == "umbrella" else b.carry
            return
        if self.economy.count(s.who, "umbrella") < 1:
            return self.toast(s.pid, "У вас нет зонта. Его продают в магазине")
        if b.carry and b.carry != "umbrella":
            return self.toast(s.pid, "Руки заняты")
        b.carry = "umbrella"

    # -- doors, light
    def on_door(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        did = d.get("id")
        door = self.doors.doors.get(did) if isinstance(did, str) else None
        if door is None or self.no_house(door["building"]):
            return
        if self._dist(b, door["x"], door["z"]) > REACH + 0.2 or abs(door["y"] - b.y) > REACH_Y:
            return self.toast(s.pid, "Подойдите к двери", "warn")
        if self.doors.state(did)["target"]:
            if not self._anybody_near(door["x"], door["y"], door["z"], 0.55):
                self.doors.close(did)
            return
        if not self.doors.open(did, s.who):
            self.toast(s.pid, self.doors.closed_text(did) or self.homes.enter_refusal(s.who, self.unit(did) or door["building"]) or "Закрыто", "warn")

    def on_knock(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        bid = d.get("buildingId")
        if not isinstance(bid, str) or not (bid in self.buildings and not self.no_house(bid) or self.unit(bid) == bid):
            return
        doors = [x for x in self.doors.doors.inside(bid) if x["kind"] in ("entry", "back") or x["building"] != bid]
        if not any(self._dist(b, x["x"], x["z"]) <= REACH + 0.7 for x in doors):
            return self.toast(s.pid, "Подойдите к двери", "warn")
        if self.busy(ctl) or b.slot:
            return
        self.bus.emit("door_knock", who=s.who, building=bid)

        def done() -> None:
            r = self.homes.knock(s.who, bid)
            self.toast(s.pid, r["text"], {"open": "good", "own": "good", "public": "good", "refused": "warn"}.get(r["result"], "info"))
        self.start(s.pid, ctl, b, "knock", "knock", 1.6, done, label="Стучим")

    def on_invite_reply(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        guest = d.get("from")
        if isinstance(guest, (str, int)):
            self.toast(s.pid, self.homes.invite_reply(s.pid, guest, bool(d.get("accept")))["text"])

    def on_light(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        room = d.get("roomId")
        if not isinstance(room, str) or room not in self.rooms or self.no_house(self.rooms[room]):
            return
        if self._hands_off(s, b, room):
            return
        here = self.physics.locate(b.x, b.y, b.z)
        near = any(i.get("ref") == room and classify(i) == "light" and self._reach(b, i, None) for i in self.slots.items.inside(self.unit(room) or self.rooms[room]))
        if here[2] != room and not near:
            return self.toast(s.pid, "Выключатель в другой комнате", "warn")
        on = not self.objects.light(room)
        if on and not self.sim.events.powered(self.rooms[room]):
            return self.toast(s.pid, "В доме нет электричества", "warn")
        self.objects.set_light(room, on)
        self.bus.emit("interacted", who=s.who, id=room, kind="light", action="on" if on else "off")

    # -- people
    def _npc_arg(self, b: Any, v: Any) -> Any:
        n = self._entity_body("n:" + v.removeprefix("n:")) if isinstance(v, str) else None
        if n is None or self._dist(b, n.x, n.z) > TALK_REACH or abs(n.y - b.y) > REACH_Y:
            return None
        return n if self.physics.line_clear(b.x, b.y + 1.25, b.z, n.x, n.y + 1.25, n.z) else None

    def on_talk(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        if self.careers is not None and isinstance(d.get("npc"), str) and self.careers.use(s.pid, "n:" + d["npc"].removeprefix("n:")):
            return
        n = self._npc_arg(b, d.get("npc"))
        if n is None:
            return self.toast(s.pid, "Подойдите ближе", "warn")
        if n.anim == "sleep":
            return self.toast(s.pid, f"{n.name} спит. " + ("Приходите утром" if self.sim.clock.hour >= 20 or self.sim.clock.hour < 7 else "Приходите позже"))
        self._dialog(s, b, n, None)

    def on_say(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        n = self._npc_arg(b, d.get("npc"))
        if n is None:
            return s.send({"type": "dialog_end", "npc": d.get("npc") if isinstance(d.get("npc"), str) else None})
        if isinstance(d.get("option"), str) and len(d["option"]) <= 120:
            self._dialog(s, b, n, d["option"])

    def _dialog(self, s: Any, b: Any, n: Any, option: Optional[str]) -> None:
        if not b.slot:
            b.rot = math.atan2(n.x - b.x, n.z - b.z)
        r = self.sim.player_talk(s.pid, n.id, option)
        if not r:
            return s.send({"type": "dialog_end", "npc": n.id})
        if r.get("shop") and r["shop"] in self.economy.shops:
            s.send(self.economy.shop_view(r["shop"]))
        s.send({"npc": n.id, **r, "type": r.get("type") or "dialog"})

    def on_ask(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        what, i = d.get("what"), d.get("id")
        if what == "online":
            return s.send({"type": "online_list", "total": len(self.server.sessions),
                           "players": [{"id": p, "no": o.pid, "name": o.user["nickname"], "mayor": self.is_mayor(o.pid)} for p, o in
                                       sorted((x.who, x) for x in self.server.sessions.values())[:600]]})
        if what == "player":                       # search by town ID
            user = self.db.get_user(self.number(i))
            return s.send({"type": "card", "kind": "player", "found": True, **self.profile(user)} if user else
                          {"type": "card", "kind": "player", "found": False, "text": "Житель с таким ID не найден"})
        if not isinstance(i, str):
            return
        if what == "house":
            card = self.homes.card(i, s.who)
            if card:
                s.send(card)
        elif what == "card":
            card = self.sim.npc_card(i.removeprefix("n:"), s.pid)
            if card:
                s.send({**card, "type": "card"})
        elif what == "cook":
            s.send({"type": "cook", "id": None, "station": None, "recipes": self._recipes(s.who, {})})

    def on_give(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        n, item = self._npc_arg(b, d.get("npc")), d.get("item")
        if n is None:
            return self.toast(s.pid, "Подойдите ближе", "warn")
        if not isinstance(item, str) or self.economy.count(s.who, item) < 1:
            return self.toast(s.pid, "Этого у вас нет", "warn")
        info = self.items[item]
        reply = self.sim.quests.on_give(s.pid, n.id, item)
        if reply:
            b.rot = math.atan2(n.x - b.x, n.z - b.z)
            return self.sim.npc_say(n.id, reply, 4)
        if info["kind"] == "quest":
            return self.toast(s.pid, "Это поручение, а не подарок. Поговорите с адресатом")
        if n.anim == "sleep":
            return self.toast(s.pid, f"{n.name} спит")
        r = self.sim.player_gift(s.pid, n.id, item)
        if r:
            s.send({"npc": n.id, **r, "type": "dialog"})

    def on_quest(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        action, qid = d.get("action"), d.get("id")
        if action not in ("accept", "drop") or not isinstance(qid, str):
            return
        q = self.sim.quests
        r = q.accept(s.pid, qid) if action == "accept" else q.drop(s.pid, qid)
        if isinstance(r, dict) and not r.get("ok", True):
            self.toast(s.pid, r.get("error") or r.get("text") or "Не получилось", "warn")
        s.send(self.quests_msg(s.pid))

    def on_drop(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        """Without an id: put down what is in the hands. With an item id: throw one away."""
        if not d.get("id") and not d.get("item"):
            if not self.sim.quests.put_down(s.pid):
                b.carry = None
            return
        item = d.get("id") or d.get("item")
        if isinstance(item, str) and self.items.get(item, {}).get("kind") not in (None, "quest"):
            if self.economy.take(s.who, item, 1, "выброшено"):
                self.toast(s.pid, f"Выброшено: {self.items[item]['name']}")

    def on_pickup(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        if isinstance(d.get("id"), str):
            self.on_use(s, ctl, b, d)

    # ------------------------------------------------------------------ life and death
    def _on_died(self, ev: dict) -> None:
        try:
            pid = int(str(ev["who"]).removeprefix("p:"))
        except (ValueError, KeyError):
            return
        ctl, b = self.ctl.get(pid), self.body(pid)
        if ctl and b is not None:
            self.cancel(ctl, b)
        self.economy.stop_work(pid)
        self.slots.release(f"p:{pid}")
        if b is not None:
            b.slot = None

    def on_respawn(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        if self.vitals.respawn(s.pid) is None:
            return
        b.slot = None
        b.location = self._loc(b)
        ctl.budget = PLAYER_RUN * BUDGET_MAX
        ctl.emote_until = time.monotonic() + 2.0
        self._wear(b, None)
        self.correct(s.pid, b)
        s.send(self.economy.inventory_msg(s.who))
        s.send(self.campaign.payload(s.pid, lang=getattr(s, "lang", "ru")))
        s.send({"type": "respawned", "pos": [b.x, b.y, b.z], "rot": b.rot})

    # ------------------------------------------------------------------ chat, profile, family (v2 features)
    def on_chat(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        text = clean_text(d.get("text"), 280)
        if not text or not self._may_write(s, ctl, text):
            return
        m = self.db.save_chat_message("town", s.pid, b.name, text)
        self.server.broadcast({"type": "chat_message", "message": m})
        self.bus.push(("near", b.x, b.z, 30.0), {"type": "bubble", "id": s.who, "text": text[:120], "sec": round(min(8.0, 2.5 + len(text) * 0.06), 1)})
        if b.anim in ("idle", "sit"):
            b.anim = "talk" if b.anim == "idle" else "sit_talk"
            ctl.emote_until = time.monotonic() + 2.5

    def _may_write(self, s: Any, ctl: Ctl, text: str) -> bool:
        now, key = time.time(), re.sub(r"\W+", "", text.lower()) or text
        if s.user.get("mutedUntil", 0) > now:
            self.toast(s.pid, f"Вам запрещено писать ещё {math.ceil((s.user['mutedUntil'] - now) / 3600)} ч", "warn")
            return False
        if len(key) > 3 and sum(1 for t, k in ctl.said if k == key and now - t < 60) >= 2:
            self.toast(s.pid, "Вы это уже писали", "warn")
            return False
        ctl.said.append((now, key))
        return True

    def on_dm(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        to, text = self.number(d.get("recipientId")), clean_text(d.get("text"), 500)
        if to is None or to == s.pid or not text or not self._may_write(s, ctl, text):
            return
        if not self.db.get_user(to):
            return self.toast(s.pid, "Житель с таким ID не найден", "warn")
        m = self.db.save_dm(s.pid, to, text)
        m.update(senderName=b.name, senderAvatar=b.look)
        for pid in (s.pid, to):
            self.server.send_to(pid, {"type": "dm_message", "message": m})

    def on_emote(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        e = d.get("emote")
        if not isinstance(e, str) or e not in EMOTES or self.busy(ctl):
            return
        anim, sec, emo = EMOTES[e]
        seated = b.slot is not None
        if not seated:
            self.cancel(ctl, b)
            b.anim = anim
        b.emo = emo
        ctl.emote_until = time.monotonic() + sec
        self.bus.push(("near", b.x, b.z, 70.0), {"type": "player_emote", "playerId": s.pid, "id": s.who, "emote": e, "anim": anim, "sec": sec})

    def on_update_avatar(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        """Looks only. A new nickname goes the way of `rename`: rules, price, once a month."""
        if isinstance(d.get("nickname"), str) and tidy(d["nickname"]) != b.name:
            self.on_rename(s, ctl, b, {"name": d["nickname"]})
        look = d.get("look") if isinstance(d.get("look"), dict) else d.get("avatar")
        if not isinstance(look, dict):
            return
        if self.fun is not None and not self.is_mayor(s.pid):      # hair and beard are the hairdresser's work (leisure.py), else nobody would ever pay him
            look = sanitize_look(look, b.look, s.pid)
            look["hair"], look["face"]["beard"] = dict(b.look["hair"]), b.look["face"]["beard"]
        self.new_look(s.pid, look)

    def new_look(self, pid: int, look: dict) -> bool:
        """Saves it and shows it to everybody."""
        s, b = self.server.sessions.get(pid), self.body(pid)
        user = self.db.update_look(pid, self.guard_look(pid, look))
        if not user or b is None:
            return False
        if s is not None:
            s.user = user
        self._user_to_body(b, user)
        self.homes.assign(pid, user["nickname"])
        b.outfit = None
        self._wear(b, b.outfitKey, silent=True)
        self.server.broadcast({"type": "player_updated", "player": self.public(pid)})
        return True

    def _family_changed(self, fam: Optional[dict], text: str = "", skip: Optional[int] = None) -> None:
        for m in (fam or {}).get("members", ()):
            o = self.server.sessions.get(m["no"])
            if o:
                o.user["family"] = fam
                if o.pid != skip:
                    o.send({"type": "family_update", "family": fam, "toast": text} if text else {"type": "family_update", "family": fam})

    def on_family_create(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        if s.user.get("family"):
            return self.toast(s.pid, "Вы уже состоите в семье")
        home = self.homes.assign(s.pid)["building"]
        fam = self.db.create_family(s.pid, clean_text(d.get("name"), 28) or f"Семья {b.name}"[:28], home)
        s.user["family"] = fam
        s.send({"type": "family_update", "family": fam, "toast": f"Создана семья «{fam['name']}»!"})
        self.server.broadcast({"type": "player_updated", "player": self.public(s.pid)}, exclude=s.pid)

    def on_family_invite(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        fam = s.user.get("family")
        if not fam:
            return self.toast(s.pid, "Сначала создайте семью")
        target = self.server.sessions.get(self.number(d.get("targetId")))
        if not target or target is s:
            return self.toast(s.pid, "Игрок не в сети")
        if target.user.get("family"):
            return self.toast(s.pid, "Игрок уже состоит в другой семье")
        self.ctl[target.pid].invites[fam["id"]] = time.monotonic() + 300
        target.send({"type": "family_invite_received", "familyId": fam["id"], "familyName": fam["name"], "fromId": s.pid, "fromName": b.name})
        self.toast(s.pid, f"Приглашение отправлено: {target.user['nickname']}")

    def on_family_respond(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        fid = d.get("familyId")
        if not isinstance(fid, int) or ctl.invites.pop(fid, 0) < time.monotonic():
            return self.toast(s.pid, "Приглашение устарело")
        if not d.get("accept") or s.user.get("family"):
            return
        fam = self.db.join_family(s.pid, fid)
        if not fam:
            return
        s.user["family"] = fam
        try:
            if self.homes.home_of(fam["ownerId"]):
                self.homes.share(s.pid, fam["ownerId"])
        except Exception:
            log.exception("moving in with the family failed")
        self._family_changed(fam, f"{b.name} теперь в семье!")
        self.server.broadcast({"type": "player_updated", "player": self.public(s.pid)}, exclude=s.pid)

    def on_family_leave(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        fam = s.user.get("family")
        if not fam:
            return
        self.db.leave_family(s.pid)
        s.user["family"] = None
        self.homes.unshare(s.pid)
        s.send({"type": "family_update", "family": None, "toast": "Вы покинули семью"})
        self._family_changed(self.db.get_family(fam["id"]))

    def on_family_upgrade(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        fam = s.user.get("family")
        if not fam:
            return self.toast(s.pid, "Сначала создайте семью")
        need = {"wood": 4 * fam["level"], "brick": 3 * fam["level"]}
        if any(self.economy.count(s.who, i) < n for i, n in need.items()):
            return self.toast(s.pid, "Нужно: " + ", ".join(f"{self.items[i]['name'].lower()} × {n}" for i, n in need.items()), "warn")
        for i, n in need.items():
            self.economy.take(s.who, i, n, "семейный очаг")
        fam = self.db.upgrade_family(fam["id"])
        self.economy.reward(s.who, xp=25)
        self.homes.repair(self.homes.assign(s.pid)["building"], 10)
        self._family_changed(fam, f"Семейный очаг улучшен до уровня {fam['level']}!")

    # ------------------------------------------------------------------ dev
    def on_dev(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        if not DEV_MODE:
            return
        cmd, sim = d.get("cmd"), self.sim
        if cmd == "time":
            self.server.dev_clock_override = True
            if isinstance(d.get("hours"), (int, float)):
                self.catch_up(min(240.0, max(0.0, float(d["hours"]))))
            else:
                self.catch_up((float(d.get("hour", 12)) - sim.clock.hour) % 24)
        elif cmd == "speed":
            self.server.speed = max(0.0, min(60.0, float(d.get("x", d.get("value", 1)))))
        elif cmd == "weather":
            val = str(d.get("kind") or d.get("value") or "")
            if val == "real":
                sim.weather.clear_manual()
            else:
                sim.weather.set(val, manual=True)
        elif cmd == "season":
            season = str(d.get("season") or d.get("value") or "")
            if season in ("spring", "summer", "autumn", "winter"):
                self.server.dev_clock_override = True
                sim.clock.set_season(season)
                if season == "winter":
                    sim.weather.force_snow(0.75)
                else:
                    sim.weather.force_snow(None)
                    sim.weather.snow = 0.0
                    sim.weather.temp = {"spring": 13.0, "summer": 24.0, "autumn": 11.0}[season]
                    if sim.weather.kind == "snow":
                        sim.weather.set("sunny")
        elif cmd == "real":
            self.server.dev_clock_override = False
            sim.weather.clear_manual()
            if getattr(sim, "_festive", False):
                sim.clock.force_season("winter")
                sim.weather.force_snow(0.6)
        elif cmd == "tp":
            self._dev_tp(s, ctl, b, d)
        elif cmd == "money":
            self.economy.transfer("world", s.who, int(d.get("n", 100)), "dev")
        elif cmd == "veteran":                              # as if he had lived here for a week: presents are allowed
            b.level = max(b.level or 1, 3)
            for k, r in list(self.economy.priv.t["start"].items()):
                if r["who"] == s.who:
                    self.economy.priv.edit("start", k, t=r["t"] - 7 * 86400)
        elif cmd == "item":
            self.economy.give(s.who, str(d.get("id")), int(d.get("n", 1)), "dev")
        elif cmd == "vitals":
            st = self.vitals.ensure(s.pid)
            for k in ("hunger", "thirst", "energy", "hygiene", "warmth", "health"):
                if isinstance(d.get(k), (int, float)):
                    st[k] = max(0.0, min(100.0, float(d[k])))
            for k in ("zero", "idle"):                 # seconds with a need at 0, seconds without input
                if isinstance(d.get(k), (int, float)):
                    st[k] = max(0.0, float(d[k]))
            self.vitals.send(s.pid)
        elif cmd == "quest":
            qid = sim.quests.force(str(d.get("id")), s.pid)
            self.toast(s.pid, f"quest: {qid}")
            s.send(self.quests_msg(s.pid))
        elif cmd == "event":
            sim.events.start(str(d.get("id") or d.get("kind")))
        elif cmd == "holiday" and hasattr(sim.holiday, "dev"):
            sim.holiday.dev(now=d.get("now"), left=d.get("left"), event=str(d.get("event") or "newyear"), reset=bool(d.get("reset")))
        elif cmd == "break":
            sim.events.break_thing(str(d.get("kind")), d.get("id"))
        elif cmd == "object" and isinstance(d.get("id"), str) and isinstance(d.get("state"), dict):
            self.objects.set(d["id"], **{str(k): v for k, v in d["state"].items()})
        elif cmd == "state":
            s.send({"type": "dev_state", "pos": [b.x, b.y, b.z], "rot": b.rot, "anim": b.anim, "slot": b.slot, "location": b.location, "money": b.money,
                    "items": b.items, "vitals": self.vitals.payload(s.pid), "tick": self.server.stats, "parts": self.server.last_parts,
                    "clock": self.clock_msg(), "home": self.homes.home_of(s.pid), "audit": self.economy.audit(), "residents": len(sim.npcs)})
            return
        if cmd in ("time", "speed", "weather", "season", "real"):
            self.server.broadcast(self.clock_msg())
            self.server.broadcast(self.weather_msg())

    def on_travel(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        """Fast travel between the playable city and the adjacent 1:1 OSM Kharkiv district."""
        to = str(d.get("to") or "").strip()
        lang = getattr(s, "lang", "uk")
        rz = getattr(self.server, "real_zone", None)
        x = y = z = None
        label = ""
        if to == "city":
            x, z = 470.0, -72.0
            y = self.physics.ground(x, z, 99.0) or 6.0
            label = {"uk": "Майдан Свободи", "ru": "Площадь Свободы", "en": "Freedom Square"}.get(lang, "Freedom Square")
        elif to == "home":
            home = self.homes.home_of(s.pid)
            if home and home.get("x") is not None:
                x, y, z = float(home["x"]), float(home.get("y") or 0.0), float(home["z"])
                label = {"uk": "Мій дім", "ru": "Мой дом", "en": "My home"}.get(lang, "My home")
            else:
                x, z = 470.0, -72.0
                y = self.physics.ground(x, z, 99.0) or 6.0
                label = {"uk": "Центр міста", "ru": "Центр города", "en": "City center"}.get(lang, "City center")
        elif rz and isinstance(rz.get("landmarks"), list):
            lm = next((q for q in rz["landmarks"] if q.get("id") == to), None)
            if lm is None and to == "real_center":
                lm = rz["landmarks"][0] if rz["landmarks"] else None
            if lm is not None:
                x = float(lm.get("sx", lm["x"]))
                z = float(lm.get("sz", lm["z"]))
                y = float(rz.get("y", 0.0))
                nm = lm.get("name") or {}
                label = nm.get(lang) or nm.get("uk") or nm.get("ru") or "Kharkiv 1:1"
        if x is None or y is None or z is None:
            self.toast(s.pid, {"uk": "Точку переходу не знайдено", "ru": "Точка перехода не найдена", "en": "Destination not found"}.get(lang, "Destination not found"), "warn")
            return
        if b.slot:
            self.stand_up(s.pid, ctl, b)
        b.x, b.y, b.z = x, y, z
        b.location = self._loc(b)
        ctl.budget = 0.0
        ctl.budget_t = time.monotonic()
        ctl.settle = time.monotonic() + 0.25
        self.correct(s.pid, b)
        msg = {"uk": f"Переміщено: {label}", "ru": f"Перемещено: {label}", "en": f"Traveled to {label}"}.get(lang, f"Traveled to {label}")
        self.toast(s.pid, msg, "good")

    def _dev_tp(self, s: Any, ctl: Ctl, b: Any, d: dict) -> None:
        target = d.get("id")
        rot = b.rot
        if isinstance(target, str):
            it, e = self.slots.interact(target), self._entity_body(target) if ":" in target else None
            poi = next((p for p in self.server.world.get("pois", ()) if p["id"] == target), None)
            door = next((x for x in ([self.doors.doors[target]] if target in self.doors.doors else self.doors.doors.inside(target)) if x["kind"] == "entry" or x["id"] == target), None)
            if it:
                x, y, z, rot = it["x"], it["y"], it["z"], it["rotY"]
            elif e is not None:
                x, y, z = e.x + 0.9, e.y, e.z
            elif door:
                x, y, z = door["x"] + math.sin(door["rotY"]) * 1.0, door["y"], door["z"] + math.cos(door["rotY"]) * 1.0
            elif poi:
                x, y, z = poi["x"], poi.get("y") or self.physics.ground(poi["x"], poi["z"], 99.0) or 0.0, poi["z"]
            else:
                return self.toast(s.pid, "tp: цель не найдена", "warn")
        else:
            try:
                x, y, z = float(d["x"]), float(d.get("y", 0)), float(d["z"])
            except (KeyError, TypeError, ValueError):
                return
        if b.slot:
            self.stand_up(s.pid, ctl, b)
        if not self.physics.can_stand(x, z, y + 0.3):
            free = self.nav.nearest_free(x, y, z)
            if not free:
                return self.toast(s.pid, "tp: места нет", "warn")
            x, y, z = free[:3]
        g = self.physics.ground(x, z, y + 0.3)
        self._set_pos(b, x, y if g is None else g, z, rot)
        self.cancel(ctl, b)
        b.anim = "idle"
        self.correct(s.pid, b)
