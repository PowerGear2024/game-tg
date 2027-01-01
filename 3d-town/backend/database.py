"""
SQLite persistence for 3D-Городок: accounts, looks, families, chat, DMs, characters and the whole world state.

The Telegram id lives in `users`, `tokens` and `old_names` only and never leaves the server. Everything else, and every
method without `tg` in its arguments, works with the town number `no` (contract §15).
Schema: v2 (old game) -> v3 (look_json, players) -> v4 (town numbers, nicknames, characters with revisions). Files are upgraded in place,
a copy is put into the backups folder first.
"""

from __future__ import annotations

import contextlib
import copy
import hashlib
import json
import logging
import math
import os
import re
import secrets
import sqlite3
import threading
import time
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple

import backup
from accounts import HOLD_SECONDS, NICK_MAX, Names, nick_key, tidy

log = logging.getLogger("db")

SCHEMA_VERSION = 4
# What the daily cleaning may remove: table -> (column with the time, days, condition). Ledger, property and purchases are not here.
# Finished operations: the same id can come again only while the page that made it is open and its token alive (24 h), or after a crash
# within the time since the last save (half a minute); shifts, fares, bills and days of a business carry their moment in the id. So 30 days
# is far beyond any replay. Ids that guard something given once for ever (start:, quest:camp:, holiday:, chest_init:) or a numbered row
# (bank_close:, judge:, undo:) are not in the list and stay. A new kind of id stays too until it is added here.
SHORT_OPS = ("trade", "things", "gift", "bank", "biz", "home", "goods", "estate", "shift", "drive", "cab", "tram", "taxi", "taxi-back", "live", "bill", "bizday", "bots", "fun")
TIDY = {"chat_messages": ("created_at", 30, "1"), "direct_messages": ("created_at", 90, "is_read = 1"),
        "done_ops": ("at", 30, "substr(op, 1, instr(op, ':') - 1) IN (%s)" % ", ".join(f"'{k}'" for k in SHORT_OPS))}
HEX_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
NAME_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,23}$")

# --- character look (contract §4). Tuples = allowed values, first one is the default ---
BODY = ("normal", "slim", "stout", "athletic")
AGE = ("young", "child", "teen", "adult", "senior")
GENDER = ("f", "m")
FACE_ENUMS = {
    "shape": ("round", "oval", "square", "heart", "long"),
    "eyeShape": ("round", "almond", "sleepy", "wide"),
    "brows": ("thin", "thick", "arched", "flat"),
    "nose": ("button", "long", "wide", "hook", "small"),
    "mouth": ("small", "wide", "full"),
    "beard": ("none", "stubble", "short", "full", "mustache", "goatee"),
}
OUTFIT_ENUMS = {
    "top": ("tshirt", "shirt", "sweater", "hoodie", "jacket", "coat", "vest", "blouse", "dress", "uniform", "pajama", "overalls"),
    "pattern": ("none", "stripes", "check", "dots", "logo"),
    "bottom": ("trousers", "jeans", "shorts", "skirt", "leggings", "none"),
    "shoes": ("sneakers", "boots", "shoes", "sandals", "slippers"),
    "hat": ("none", "cap", "beanie", "straw", "beret", "chef", "police", "helmet", "headscarf", "fedora", "earflap"),
    "glasses": ("none", "round", "square", "sun"),
    "bag": ("none", "backpack", "handbag", "messenger"),
}
# Things only the mayor may wear (§11.1): `mayor_*` values of the usual fields plus these extra fields.
EXCLUSIVE_RE = re.compile(r"^mayor_[a-z_]{2,24}$")
EXCLUSIVE_FIELDS = ("chain", "watch", "cane", "accessory", "accessories")
HAIR_STYLES: set = set()     # filled by the server from residents.json
OUTFIT_COLORS = ("topColor", "topColor2", "bottomColor", "shoesColor", "hatColor", "bagColor")
OUTFIT_COLOR_OR_NONE = ("scarf", "apron")
OUTFIT_KEYS = ("spring", "summer", "autumn", "winter", "home", "sleep", "work", "rain")
OUTFIT_REQUIRED = OUTFIT_KEYS[:6]


def _hex(value: Any) -> bool:
    return isinstance(value, str) and bool(HEX_RE.match(value))


def _unit(value: Any, default: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return default
    return round(max(0.0, min(1.0, float(value))), 3)


def _outfit(top: str, tc: str, bottom: str, bc: str, shoes: str, sc: str, **kw: Any) -> Dict[str, Any]:
    out = {"top": top, "topColor": tc, "topColor2": "#f2e8d8", "pattern": "none", "bottom": bottom, "bottomColor": bc,
           "shoes": shoes, "shoesColor": sc, "hat": "none", "hatColor": "#8a4f3a", "glasses": "none", "bag": "none",
           "bagColor": "#7a5236", "scarf": "none", "apron": "none", "gloves": False}
    out.update(kw)
    return out


# Far from any skin tone: an orange or sand top reads as a bare body from a distance.
DEFAULT_TOPS = ("#4c7a96", "#b03a4a", "#5d8c68", "#8d6496", "#3f5fa8", "#2f8f83")
V2_SKINLIKE = {"#c46b4c": "#b03a4a", "#c4944c": "#3f5fa8"}      # tops the v2 game handed out by itself


def default_look(seed: int = 0) -> Dict[str, Any]:
    n = abs(int(seed))
    top = DEFAULT_TOPS[n % len(DEFAULT_TOPS)]
    hair = ["#3b271c", "#6e472b", "#b8844c", "#242126", "#9a432b"][n % 5]
    return {
        "body": "normal", "height": 1.65, "age": "young", "gender": "m" if n % 2 else "f", "skin": "#f4cbb0",
        "face": {"shape": "round", "eyes": "#5b4030", "eyeShape": "round", "brows": "thin", "nose": "button",
                 "mouth": "small", "freckles": False, "wrinkles": 0.0, "blush": 0.35, "beard": "none"},
        "hair": {"style": "short" if n % 2 else "bob", "color": hair},
        "outfits": {
            "spring": _outfit("sweater", top, "jeans", "#3d4f6b", "sneakers", "#e8e2d6"),
            "summer": _outfit("tshirt", top, "shorts", "#56708a", "sneakers", "#e8e2d6"),
            "autumn": _outfit("jacket", top, "jeans", "#3d4652", "boots", "#5c3d28", scarf="#c9763f"),
            "winter": _outfit("coat", top, "trousers", "#3a3f4a", "boots", "#4a3222", hat="beanie", hatColor="#c8553d",
                              scarf="#d9a441", gloves=True),
            "home": _outfit("tshirt", "#8fb3a0", "trousers", "#7b8794", "slippers", "#b5654a"),
            "sleep": _outfit("pajama", "#8fb1cc", "trousers", "#8fb1cc", "slippers", "#b5654a", pattern="stripes"),
        },
    }


def sanitize_outfit(raw: Any, base: Dict[str, Any], exclusive: bool = False) -> Dict[str, Any]:
    out = dict(base)
    if not isinstance(raw, dict):
        return out
    for k, allowed in OUTFIT_ENUMS.items():
        if isinstance(raw.get(k), str) and (raw[k] in allowed or exclusive and k != "pattern" and EXCLUSIVE_RE.match(raw[k])):
            out[k] = raw[k]
    for k in EXCLUSIVE_FIELDS if exclusive else ():
        v = raw.get(k)
        if isinstance(v, bool) or v == "none" or isinstance(v, str) and EXCLUSIVE_RE.match(v):
            out[k] = v
        elif isinstance(v, list) and all(isinstance(x, str) and EXCLUSIVE_RE.match(x) for x in v):
            out[k] = list(dict.fromkeys(v))[:6]
    for k in OUTFIT_COLORS:
        if _hex(raw.get(k)):
            out[k] = raw[k].lower()
    for k in OUTFIT_COLOR_OR_NONE:
        if raw.get(k) == "none" or _hex(raw.get(k)):
            out[k] = raw[k].lower()
    if isinstance(raw.get("gloves"), bool):
        out["gloves"] = raw["gloves"]
    return out


def look_from_v2(av: Dict[str, Any], seed: int = 0) -> Dict[str, Any]:
    """v2 avatar {hairStyle, topStyle, pantsColor, ...} -> v3 look, keeping what the player had chosen."""
    look = default_look(seed)

    def col(key: str, default: str) -> str:
        return av[key].lower() if _hex(av.get(key)) else default
    look["skin"] = col("skinColor", look["skin"])
    style = {"bob": "bob", "ponytail": "high_ponytail", "curly": "curly_short", "spiky": "spiky"}.get(av.get("hairStyle"), "short")
    look["hair"] = {"style": style, "color": col("hairColor", look["hair"]["color"])}
    top = av.get("topStyle") if av.get("topStyle") in ("sweater", "hoodie", "jacket", "vest", "dress") else "sweater"
    look["gender"] = "f" if top == "dress" or style in ("bob", "high_ponytail") else "m"
    hat = {"beanie": "beanie", "straw": "straw", "beret": "beret", "wizard": "fedora"}.get(av.get("hat"), "none")
    acc = av.get("accessory")
    for key in ("spring", "summer", "autumn", "winter"):
        o = look["outfits"][key]
        o["topColor"] = col("topColor", o["topColor"])
        o["topColor"] = V2_SKINLIKE.get(o["topColor"], o["topColor"])
        o["bottomColor"] = col("pantsColor", o["bottomColor"])
        o["shoesColor"] = col("shoesColor", o["shoesColor"])
        if key in ("spring", "autumn"):
            o["top"] = top
            if top == "dress":
                o["bottom"] = "leggings"
        if hat != "none" and not (key == "winter" and hat in ("straw", "fedora")):
            o["hat"] = hat
        if acc == "glasses":
            o["glasses"] = "round"
        elif acc == "backpack":
            o["bag"] = "backpack"
        elif acc == "scarf" and key != "summer":
            o["scarf"] = "#c8553d"
    return look


def sanitize_look(raw: Any, base: Optional[Dict[str, Any]] = None, seed: int = 0, exclusive: bool = False) -> Dict[str, Any]:
    """Merge untrusted `raw` over `base`; every field is checked, unknown fields are dropped."""
    out = copy.deepcopy(base) if base else default_look(seed)
    if not isinstance(raw, dict):
        return out
    if "outfits" not in raw and "face" not in raw and ("hairStyle" in raw or "topStyle" in raw or "skinColor" in raw):
        return look_from_v2(raw, seed)
    for k, allowed in (("body", BODY), ("age", AGE), ("gender", GENDER)):
        if isinstance(raw.get(k), str) and raw[k] in allowed:
            out[k] = raw[k]
    h = raw.get("height")
    if isinstance(h, (int, float)) and not isinstance(h, bool) and math.isfinite(h):
        out["height"] = round(max(1.05, min(1.8, float(h))), 3)
    if _hex(raw.get("skin")):
        out["skin"] = raw["skin"].lower()
    face = raw.get("face")
    if isinstance(face, dict):
        for k, allowed in FACE_ENUMS.items():
            if isinstance(face.get(k), str) and face[k] in allowed:
                out["face"][k] = face[k]
        if _hex(face.get("eyes")):
            out["face"]["eyes"] = face["eyes"].lower()
        if isinstance(face.get("freckles"), bool):
            out["face"]["freckles"] = face["freckles"]
        for k in ("wrinkles", "blush"):
            out["face"][k] = _unit(face.get(k), out["face"][k])
    hair = raw.get("hair")
    if isinstance(hair, dict):
        if isinstance(hair.get("style"), str) and NAME_RE.match(hair["style"]) and (not HAIR_STYLES or hair["style"] in HAIR_STYLES):
            out["hair"]["style"] = hair["style"]
        if _hex(hair.get("color")):
            out["hair"]["color"] = hair["color"].lower()
    outfits = raw.get("outfits")
    if isinstance(outfits, dict):
        for k in OUTFIT_KEYS:
            if isinstance(outfits.get(k), dict):
                out["outfits"][k] = sanitize_outfit(outfits[k], out["outfits"].get(k) or out["outfits"]["spring"], exclusive)
    return out


def clean_text(value: Any, limit: int) -> str:
    """Strip control characters, collapse blanks, cut."""
    if not isinstance(value, str):
        return ""
    t = "".join(ch if ch.isprintable() else " " for ch in value[: limit * 4])
    return " ".join(t.split())[:limit]


class TownDatabase:
    def __init__(self, db_path: Optional[str] = None, is_mayor_tg: Callable[[int], bool] = lambda _tg: False, names: Optional[Names] = None) -> None:
        self.db_path = db_path or backup.default_db()
        self.is_mayor_tg = is_mayor_tg              # the only place where the mayor's Telegram id is compared
        self.names = names or Names()
        self._no: Dict[int, int] = {}               # tg -> no, never changes once given
        self._tg: Dict[int, int] = {}
        self._tokens: Dict[str, Tuple[int, float]] = {}
        self._lock = threading.RLock()
        self._depth = 0
        self._conn = sqlite3.connect(self.db_path, check_same_thread=False, isolation_level=None)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    @contextlib.contextmanager
    def _tx(self) -> Iterator[sqlite3.Connection]:
        """All or nothing. Nested use joins the outer transaction."""
        with self._lock:
            if self._depth == 0:
                self._conn.execute("BEGIN IMMEDIATE")
            self._depth += 1
            try:
                yield self._conn
            except BaseException:
                self._depth -= 1
                if self._depth == 0:
                    self._conn.execute("ROLLBACK")
                raise
            self._depth -= 1
            if self._depth == 0:
                self._conn.execute("COMMIT")

    # -- schema -------------------------------------------------------------
    def _init_schema(self) -> None:
        c = self._conn
        c.execute("PRAGMA journal_mode=WAL")
        c.execute("PRAGMA synchronous=NORMAL")      # survives kill -9; the autosave thread syncs the file against power loss
        c.execute("PRAGMA wal_autocheckpoint=0")     # copying the log into the file means syncing: never in the game loop
        c.execute("PRAGMA busy_timeout=4000")
        version = int(c.execute("PRAGMA user_version").fetchone()[0])
        old = bool(c.execute("SELECT 1 FROM sqlite_master WHERE name = 'users'").fetchone())
        if version > SCHEMA_VERSION:
            raise RuntimeError(f"the database is of a newer version ({version}) than the server ({SCHEMA_VERSION})")
        if old and version < SCHEMA_VERSION:
            backup.make(self.db_path, "upgrade")
        with self._tx():
            c.execute("""CREATE TABLE IF NOT EXISTS users (
                telegram_id INTEGER PRIMARY KEY, username TEXT NOT NULL DEFAULT '', nickname TEXT NOT NULL, photo_url TEXT NOT NULL DEFAULT '',
                avatar_json TEXT NOT NULL, level INTEGER NOT NULL DEFAULT 1, xp INTEGER NOT NULL DEFAULT 0, wood INTEGER NOT NULL DEFAULT 0,
                stone INTEGER NOT NULL DEFAULT 0, fish INTEGER NOT NULL DEFAULT 0, family_id INTEGER DEFAULT NULL,
                last_room TEXT NOT NULL DEFAULT 'town_main', created_at REAL NOT NULL, updated_at REAL NOT NULL)""")
            cols = {r[1] for r in c.execute("PRAGMA table_info(users)")}
            for name, spec in (("wood", "INTEGER NOT NULL DEFAULT 0"), ("stone", "INTEGER NOT NULL DEFAULT 0"), ("fish", "INTEGER NOT NULL DEFAULT 0"),
                               ("family_id", "INTEGER DEFAULT NULL"), ("look_json", "TEXT DEFAULT NULL"),
                               ("no", "INTEGER DEFAULT NULL"),                      # town number, given once
                               ("nick_key", "TEXT DEFAULT NULL"),                   # held nickname in comparable form
                               ("held_at", "REAL NOT NULL DEFAULT 0"), ("renamed_at", "REAL NOT NULL DEFAULT 0"),
                               ("created", "INTEGER NOT NULL DEFAULT 0"),           # creation finished
                               ("step", "TEXT NOT NULL DEFAULT 'name'"),
                               ("muted_until", "REAL NOT NULL DEFAULT 0"), ("banned_until", "REAL NOT NULL DEFAULT 0"),
                               ("supporter", "INTEGER NOT NULL DEFAULT 0")):
                if name not in cols:
                    c.execute(f"ALTER TABLE users ADD COLUMN {name} {spec}")
            for sql in (
                "CREATE UNIQUE INDEX IF NOT EXISTS u_users_no ON users (no) WHERE no IS NOT NULL",
                "CREATE UNIQUE INDEX IF NOT EXISTS u_users_nick ON users (nick_key) WHERE nick_key IS NOT NULL",
                """CREATE TABLE IF NOT EXISTS families (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, owner_id INTEGER NOT NULL,
                   home_house_id TEXT NOT NULL DEFAULT 'house_01', level INTEGER NOT NULL DEFAULT 1, upgrades_json TEXT NOT NULL DEFAULT '{}', created_at REAL NOT NULL)""",
                """CREATE TABLE IF NOT EXISTS chat_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL, sender_id INTEGER NOT NULL,
                   sender_name TEXT NOT NULL, text TEXT NOT NULL, created_at REAL NOT NULL)""",
                "CREATE INDEX IF NOT EXISTS idx_chat_time ON chat_messages (created_at DESC)",
                """CREATE TABLE IF NOT EXISTS direct_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, sender_id INTEGER NOT NULL, recipient_id INTEGER NOT NULL,
                   text TEXT NOT NULL, created_at REAL NOT NULL, is_read INTEGER NOT NULL DEFAULT 0)""",
                "CREATE INDEX IF NOT EXISTS idx_dm_pair_time ON direct_messages (sender_id, recipient_id, created_at DESC)",
                "CREATE INDEX IF NOT EXISTS idx_dm_to ON direct_messages (recipient_id, created_at DESC)",
                "CREATE TABLE IF NOT EXISTS world_state (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at REAL NOT NULL)",
                "CREATE TABLE IF NOT EXISTS characters (no INTEGER PRIMARY KEY, state_json TEXT NOT NULL, rev INTEGER NOT NULL, updated_at REAL NOT NULL)",
                "CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL)",
                "CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, telegram_id INTEGER NOT NULL, expires REAL NOT NULL)",
                """CREATE TABLE IF NOT EXISTS operations (id INTEGER PRIMARY KEY AUTOINCREMENT, seq INTEGER NOT NULL, op TEXT NOT NULL, kind TEXT NOT NULL,
                   who TEXT NOT NULL, at REAL NOT NULL, batch_json TEXT NOT NULL)""",
                "CREATE TABLE IF NOT EXISTS done_ops (op TEXT PRIMARY KEY, result_json TEXT NOT NULL, at REAL NOT NULL)",
                "CREATE TABLE IF NOT EXISTS coins (id INTEGER PRIMARY KEY AUTOINCREMENT, no INTEGER NOT NULL, at REAL NOT NULL, n INTEGER NOT NULL, why TEXT NOT NULL)",
                "CREATE INDEX IF NOT EXISTS idx_coins ON coins (no, at)",
                "CREATE INDEX IF NOT EXISTS idx_operations_who ON operations (who, at)",
                "CREATE TABLE IF NOT EXISTS old_names (nick_key TEXT PRIMARY KEY, telegram_id INTEGER NOT NULL, until REAL NOT NULL)",
                """CREATE TABLE IF NOT EXISTS referrals (invitee_tg INTEGER PRIMARY KEY, invitee_no INTEGER, inviter_no INTEGER NOT NULL,
                   claimed INTEGER NOT NULL DEFAULT 0, created_at REAL NOT NULL, claimed_at REAL)""",
                "CREATE INDEX IF NOT EXISTS idx_referrals_inviter ON referrals (inviter_no)",
                """CREATE TABLE IF NOT EXISTS stars_orders (order_id TEXT PRIMARY KEY, telegram_id INTEGER NOT NULL, player_no INTEGER NOT NULL,
                   sku TEXT NOT NULL, stars INTEGER NOT NULL, status TEXT NOT NULL, tg_charge_id TEXT UNIQUE, created_at REAL NOT NULL, paid_at REAL)""",
                "CREATE INDEX IF NOT EXISTS idx_stars_orders_player ON stars_orders (player_no)",
                "INSERT OR IGNORE INTO counters VALUES ('next_no', 2)",     # 1 is the mayor
                "INSERT OR IGNORE INTO counters VALUES ('rev', 1)",
            ):
                c.execute(sql)
            if old and version < 3:
                self._looks_from_v2()
            if old and version < 4:
                self._numbers_from_v3()
            c.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
            c.execute("DELETE FROM tokens WHERE expires < ?", (time.time(),))
            c.execute("DELETE FROM operations WHERE at < ?", (time.time() - 90 * 86400,))
            c.execute("DELETE FROM coins WHERE at < ?", (time.time() - 8 * 86400,))
        for r in c.execute("SELECT telegram_id, no FROM users WHERE no IS NOT NULL"):
            self._no[int(r[0])], self._tg[int(r[1])] = int(r[1]), int(r[0])
        self.rev = max(int(c.execute("SELECT value FROM counters WHERE name = 'rev'").fetchone()[0]), int((self.get_state("live") or {}).get("rev", 0)),
                       int(c.execute("SELECT COALESCE(MAX(rev), 0) FROM characters").fetchone()[0]))

    def _looks_from_v2(self) -> None:
        for r in self._conn.execute("SELECT telegram_id, avatar_json, look_json FROM users").fetchall():
            if not r["look_json"]:
                try:
                    av = json.loads(r["avatar_json"])
                except (ValueError, TypeError):
                    av = None
                self._conn.execute("UPDATE users SET look_json = ? WHERE telegram_id = ?", (_text(sanitize_look(av, seed=int(r["telegram_id"]))), int(r["telegram_id"])))

    def _numbers_from_v3(self) -> None:
        """Everybody who ever played gets a number in the order of arrival; all references change from Telegram ids to numbers."""
        c, n = self._conn, 2
        rows = c.execute("SELECT telegram_id, nickname FROM users WHERE no IS NULL ORDER BY created_at, rowid").fetchall()
        mayor = next((int(r[0]) for r in rows if self.is_mayor_tg(int(r[0]))), None)
        for r in rows:
            tg = int(r["telegram_id"])
            no = 1 if tg == mayor else n
            n += no != 1
            c.execute("UPDATE users SET no = ? WHERE telegram_id = ?", (no, tg))
            key = nick_key(r["nickname"])
            if key and not self.names.problem(tidy(r["nickname"])) and not c.execute("SELECT 1 FROM users WHERE nick_key = ?", (key,)).fetchone():
                c.execute("UPDATE users SET nick_key = ?, held_at = ? WHERE telegram_id = ?", (key, time.time(), tg))
        c.execute("UPDATE counters SET value = ? WHERE name = 'next_no'", (n,))
        ids = {int(r[0]): int(r[1]) for r in c.execute("SELECT telegram_id, no FROM users")}
        for table, col in (("families", "owner_id"), ("chat_messages", "sender_id"), ("direct_messages", "sender_id"), ("direct_messages", "recipient_id")):
            c.execute(f"UPDATE {table} SET {col} = COALESCE((SELECT no FROM users WHERE telegram_id = {table}.{col}), 0)")
        if c.execute("SELECT 1 FROM sqlite_master WHERE name = 'players'").fetchone():
            for r in c.execute("SELECT telegram_id, state_json, updated_at FROM players").fetchall():
                if int(r[0]) in ids:
                    c.execute("INSERT OR REPLACE INTO characters VALUES (?, ?, 0, ?)", (ids[int(r[0])], r[1], r[2]))
                    c.execute("UPDATE users SET created = 1 WHERE telegram_id = ? AND nick_key IS NOT NULL", (int(r[0]),))
            c.execute("DROP TABLE players")
        row = c.execute("SELECT value_json FROM world_state WHERE key = 'sim'").fetchone()
        if row:
            world = rekey(json.loads(row[0]), ids)
            world.update(version=SCHEMA_VERSION, rev=0)
            c.execute("UPDATE world_state SET value_json = ? WHERE key = 'sim'", (_text(world),))
        log.info("Town numbers given to %d old players", len(rows))

    def session_secret(self) -> bytes:
        """Only for the local test logins of DEV_MODE: the same key stays the same person after a restart."""
        val = self.get_state("session_secret")
        if not isinstance(val, str) or len(val) != 64:
            val = secrets.token_hex(32)
            self.set_state("session_secret", val)
        return bytes.fromhex(val)

    # -- login ----------------------------------------------------------------
    def no_of(self, tg: int) -> Optional[int]:
        return self._no.get(tg)

    def tg_of(self, no: Any) -> Optional[int]:
        return self._tg.get(no) if isinstance(no, int) else None

    def login(self, tg: int, username: str, first_name: str, photo_url: str = "") -> Dict[str, Any]:
        """Finds or opens the one account of a verified Telegram user."""
        now = time.time()
        with self._tx() as c:
            c.execute("""INSERT INTO users (telegram_id, username, nickname, photo_url, avatar_json, look_json, created_at, updated_at)
                         VALUES (?, ?, ?, ?, '{}', ?, ?, ?)
                         ON CONFLICT(telegram_id) DO UPDATE SET username = excluded.username, updated_at = excluded.updated_at,
                         photo_url = COALESCE(NULLIF(excluded.photo_url, ''), photo_url)""",
                      (tg, username[:48], tidy(first_name)[:NICK_MAX * 2], photo_url[:512], _text(self._start_look(tg)), now, now))
        return self.account(tg) or {}

    def _start_look(self, tg: int) -> Dict[str, Any]:
        """What the studio opens with: the governor gets the look prepared for him."""
        return self.is_mayor_tg(tg) and self._mayor_look(tg) or default_look(tg)

    def mayor_look(self, no: int) -> Optional[Dict[str, Any]]:
        return self._mayor_look(self.tg_of(no) or 0)

    @staticmethod
    def _mayor_look(seed: int) -> Optional[Dict[str, Any]]:
        try:
            with open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "shared", "mayor_look.json"), encoding="utf-8") as f:
                return sanitize_look(json.load(f)["look"], default_look(seed), seed, True)
        except (OSError, ValueError, KeyError) as exc:
            log.warning("The governor's look is not available: %s", exc)
            return None

    def account(self, tg: int) -> Optional[Dict[str, Any]]:
        r = self._row(tg)
        if r is None:
            return None
        mayor = self.is_mayor_tg(tg)
        return {"tg": tg, "no": r["no"], "created": bool(r["created"]), "step": r["step"], "nickname": r["nickname"], "held": bool(r["nick_key"]),
                "look": self._look(r), "mayor": mayor, "banned": float(r["banned_until"])}

    def _row(self, tg: int) -> Optional[sqlite3.Row]:
        with self._lock:
            return self._conn.execute("SELECT * FROM users WHERE telegram_id = ?", (tg,)).fetchone()

    def _look(self, r: sqlite3.Row) -> Dict[str, Any]:
        try:
            raw = json.loads(r["look_json"] or r["avatar_json"] or "{}")
        except (ValueError, TypeError):
            raw = None
        return sanitize_look(raw, seed=int(r["telegram_id"]), exclusive=self.is_mayor_tg(int(r["telegram_id"])))

    # tokens: random, only a hash is stored, sliding expiry
    def new_token(self, tg: int, ttl: float) -> str:
        token, now = secrets.token_urlsafe(32), time.time()
        h = hashlib.sha256(token.encode()).hexdigest()
        with self._tx() as c:
            c.execute("INSERT INTO tokens VALUES (?, ?, ?)", (h, tg, now + ttl))
            for r in c.execute("SELECT hash FROM tokens WHERE telegram_id = ? ORDER BY expires DESC LIMIT -1 OFFSET 5", (tg,)).fetchall():
                c.execute("DELETE FROM tokens WHERE hash = ?", (r[0],))
                self._tokens.pop(r[0], None)
        self._tokens[h] = (tg, now + ttl)
        return token

    def check_token(self, token: Any, extend: float = 0.0) -> Optional[int]:
        if not isinstance(token, str) or not 20 <= len(token) <= 100:
            return None
        h = hashlib.sha256(token.encode("utf-8", "replace")).hexdigest()
        hit = self._tokens.get(h)
        if hit is None:
            with self._lock:
                r = self._conn.execute("SELECT telegram_id, expires FROM tokens WHERE hash = ?", (h,)).fetchone()
            if r is None:
                return None
            hit = self._tokens[h] = (int(r[0]), float(r[1]))
        now = time.time()
        if hit[1] < now:
            self._tokens.pop(h, None)
            return None
        if extend and hit[1] < now + extend * 0.9:
            self._tokens[h] = (hit[0], now + extend)
            with self._tx() as c:
                c.execute("UPDATE tokens SET expires = ? WHERE hash = ?", (now + extend, h))
        return hit[0]

    def drop_tokens(self, tg: int) -> None:
        with self._tx() as c:
            c.execute("DELETE FROM tokens WHERE telegram_id = ?", (tg,))
        self._tokens = {h: v for h, v in self._tokens.items() if v[0] != tg}

    # -- creation and nicknames -------------------------------------------------
    def nick_owner(self, key: str) -> Optional[int]:
        """Telegram id of whoever holds the name now. An entry abandoned before getting a number loses it after an hour."""
        now = time.time()
        with self._lock:
            r = self._conn.execute("SELECT telegram_id, no, held_at FROM users WHERE nick_key = ?", (key,)).fetchone()
            if r is not None and (r["no"] is not None or now - r["held_at"] < HOLD_SECONDS):
                return int(r["telegram_id"])
            r = self._conn.execute("SELECT telegram_id FROM old_names WHERE nick_key = ? AND until > ?", (key, now)).fetchone()
            return int(r[0]) if r else None

    def hold_nick(self, tg: int, name: str, key: str) -> bool:
        """The unique index decides; two players in the same millisecond get exactly one winner."""
        try:
            with self._tx() as c:
                if self.nick_owner(key) not in (None, tg):
                    return False
                c.execute("UPDATE users SET nick_key = NULL WHERE nick_key = ? AND telegram_id != ?", (key, tg))
                c.execute("UPDATE users SET nickname = ?, nick_key = ?, held_at = ?, updated_at = ? WHERE telegram_id = ?", (name, key, time.time(), time.time(), tg))
            return True
        except sqlite3.IntegrityError:
            return False

    def set_step(self, tg: int, step: str) -> None:
        with self._tx() as c:
            c.execute("UPDATE users SET step = ? WHERE telegram_id = ? AND created = 0", (step, tg))

    def set_draft_look(self, tg: int, raw: Dict[str, Any]) -> None:
        r = self._row(tg)
        if r is not None:
            look = sanitize_look(raw, self._look(r), tg, self.is_mayor_tg(tg))
            with self._tx() as c:
                c.execute("UPDATE users SET look_json = ?, updated_at = ? WHERE telegram_id = ? AND created = 0", (_text(look), time.time(), tg))

    def finish_creation(self, tg: int) -> int:
        """Gives the town number. Calling it again returns the same one."""
        with self._tx() as c:
            r = c.execute("SELECT no FROM users WHERE telegram_id = ?", (tg,)).fetchone()
            no = r["no"]
            if no is None and self.is_mayor_tg(tg) and not c.execute("SELECT 1 FROM users WHERE no = 1").fetchone():
                no = 1
            if no is None:
                no = int(c.execute("SELECT value FROM counters WHERE name = 'next_no'").fetchone()[0])
                c.execute("UPDATE counters SET value = ? WHERE name = 'next_no'", (no + 1,))
            c.execute("UPDATE users SET no = ?, created = 1, step = 'done', updated_at = ? WHERE telegram_id = ?", (no, time.time(), tg))
        self._no[tg], self._tg[int(no)] = int(no), tg
        return int(no)

    def rename_wait(self, no: int, period: float) -> float:
        """Seconds until the next free choice of a name."""
        r = self._row(self._tg[no])
        return max(0.0, float(r["renamed_at"]) + period - time.time())

    def rename(self, no: int, name: str, key: str, reserve: float, forced: bool = False) -> bool:
        tg = self._tg[no]
        try:
            with self._tx() as c:
                if self.nick_owner(key) not in (None, tg):
                    return False
                old, now = self._row(tg), time.time()
                if old["nick_key"] and old["nick_key"] != key:
                    # a name taken away by the mayor is nobody's for the same time, its former owner included
                    c.execute("INSERT OR REPLACE INTO old_names VALUES (?, ?, ?)", (old["nick_key"], 0 if forced else tg, now + reserve))
                c.execute("DELETE FROM old_names WHERE nick_key = ? AND telegram_id = ?", (key, tg))
                c.execute("UPDATE users SET nick_key = NULL WHERE nick_key = ? AND telegram_id != ? AND no IS NULL", (key, tg))
                c.execute("UPDATE users SET nickname = ?, nick_key = ?, renamed_at = ?, updated_at = ? WHERE telegram_id = ?",
                          (name, key, 0 if forced else now, now, tg))
            return True
        except sqlite3.IntegrityError:
            return False

    def set_sanction(self, no: int, muted: Optional[float] = None, banned: Optional[float] = None) -> None:
        with self._tx() as c:
            if muted is not None:
                c.execute("UPDATE users SET muted_until = ? WHERE no = ?", (muted, no))
            if banned is not None:
                c.execute("UPDATE users SET banned_until = ? WHERE no = ?", (banned, no))

    # -- players ------------------------------------------------------------------
    def get_user(self, no: Any) -> Optional[Dict[str, Any]]:
        tg = self.tg_of(no)
        r = self._row(tg) if tg is not None else None
        if r is None:
            return None
        family = self.get_family(r["family_id"]) if r["family_id"] else None
        # `telegramId` is an old field name of the client; it carries the town number
        return {"id": f"p:{no}", "no": no, "telegramId": no, "nickname": str(r["nickname"]), "username": str(r["username"]), "photoUrl": str(r["photo_url"]),
                "avatar": self._look(r), "level": int(r["level"]), "xp": int(r["xp"]), "created": bool(r["created"]), "mutedUntil": float(r["muted_until"]),
                "inventory": {"wood": int(r["wood"]), "stone": int(r["stone"]), "fish": int(r["fish"])},
                "supporter": bool(r["supporter"]),
                "familyId": r["family_id"], "family": family, "createdAt": float(r["created_at"])}

    def update_look(self, no: int, look: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        tg = self.tg_of(no)
        r = self._row(tg) if tg is not None else None
        if r is None:
            return None
        new = sanitize_look(look, self._look(r), tg, self.is_mayor_tg(tg))
        with self._tx() as c:
            c.execute("UPDATE users SET look_json = ?, updated_at = ? WHERE no = ?", (_text(new), time.time(), no))
        return self.get_user(no)

    def set_progress(self, no: int, xp: int, level: int) -> None:
        with self._tx() as c:
            c.execute("UPDATE users SET xp = ?, level = ?, updated_at = ? WHERE no = ?", (max(0, int(xp)), max(1, int(level)), time.time(), no))

    def get_family(self, family_id: Optional[int]) -> Optional[Dict[str, Any]]:
        if not family_id:
            return None
        with self._lock:
            row = self._conn.execute("SELECT * FROM families WHERE id = ?", (family_id,)).fetchone()
            if not row:
                return None
            members = self._conn.execute("SELECT no, nickname, level FROM users WHERE family_id = ? AND no IS NOT NULL", (family_id,)).fetchall()
        try:
            upgrades = json.loads(row["upgrades_json"])
        except json.JSONDecodeError:
            upgrades = {}
        return {"id": int(row["id"]), "name": str(row["name"]), "ownerId": int(row["owner_id"]), "homeHouseId": str(row["home_house_id"]),
                "level": int(row["level"]), "upgrades": upgrades,
                "members": [{"id": f"p:{m['no']}", "no": int(m["no"]), "telegramId": int(m["no"]), "nickname": str(m["nickname"]), "level": int(m["level"])} for m in members]}

    def create_family(self, owner: int, name: str, home_house_id: str = "house_01") -> Dict[str, Any]:
        with self._tx() as c:
            fid = int(c.execute("INSERT INTO families (name, owner_id, home_house_id, created_at) VALUES (?, ?, ?, ?)",
                                ((name or "Семья").strip()[:28] or "Семья", owner, home_house_id, time.time())).lastrowid)
            c.execute("UPDATE users SET family_id = ? WHERE no = ?", (fid, owner))
        return self.get_family(fid) or {}

    def join_family(self, no: int, family_id: int) -> Optional[Dict[str, Any]]:
        with self._tx() as c:
            if not c.execute("SELECT 1 FROM families WHERE id = ?", (family_id,)).fetchone():
                return None
            c.execute("UPDATE users SET family_id = ? WHERE no = ?", (family_id, no))
        return self.get_family(family_id)

    def leave_family(self, no: int) -> None:
        with self._tx() as c:
            row = c.execute("SELECT family_id FROM users WHERE no = ?", (no,)).fetchone()
            c.execute("UPDATE users SET family_id = NULL WHERE no = ?", (no,))
            if row and row["family_id"]:
                c.execute("""UPDATE families SET owner_id = COALESCE((SELECT no FROM users WHERE family_id = families.id ORDER BY created_at LIMIT 1), owner_id)
                             WHERE id = ? AND owner_id = ?""", (row["family_id"], no))

    def upgrade_family(self, family_id: int) -> Optional[Dict[str, Any]]:
        with self._tx() as c:
            c.execute("UPDATE families SET level = level + 1 WHERE id = ?", (family_id,))
        return self.get_family(family_id)

    # -- chat and letters -------------------------------------------------------------
    def save_chat_message(self, room_id: str, sender: int, sender_name: str, text: str) -> Dict[str, Any]:
        now, clean = time.time(), text.strip()[:280]
        with self._tx() as c:
            mid = c.execute("INSERT INTO chat_messages (room_id, sender_id, sender_name, text, created_at) VALUES (?, ?, ?, ?, ?)",
                            (room_id, sender, sender_name[:32], clean, now)).lastrowid
        return {"id": int(mid), "roomId": room_id, "senderId": sender, "senderName": sender_name[:32], "text": clean, "timestamp": now}

    def get_recent_chat(self, limit: int = 30) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM chat_messages ORDER BY created_at DESC LIMIT ?", (max(1, min(limit, 100)),)).fetchall()
        return [{"id": int(r["id"]), "roomId": str(r["room_id"]), "senderId": int(r["sender_id"]), "senderName": str(r["sender_name"]),
                 "text": str(r["text"]), "timestamp": float(r["created_at"])} for r in reversed(rows)]

    def save_dm(self, sender: int, recipient: int, text: str) -> Dict[str, Any]:
        now, clean = time.time(), text.strip()[:500]
        with self._tx() as c:
            mid = c.execute("INSERT INTO direct_messages (sender_id, recipient_id, text, created_at) VALUES (?, ?, ?, ?)", (sender, recipient, clean, now)).lastrowid
        return {"id": int(mid), "senderId": sender, "recipientId": recipient, "text": clean, "timestamp": now}

    def get_dm_history(self, me: int, peer: int, limit: int = 50) -> List[Dict[str, Any]]:
        with self._tx() as c:
            rows = c.execute("""SELECT * FROM direct_messages WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
                                ORDER BY created_at DESC LIMIT ?""", (me, peer, peer, me, max(1, min(limit, 100)))).fetchall()
            c.execute("UPDATE direct_messages SET is_read = 1 WHERE sender_id = ? AND recipient_id = ? AND is_read = 0", (peer, me))
        return [{"id": int(r["id"]), "senderId": int(r["sender_id"]), "recipientId": int(r["recipient_id"]), "text": str(r["text"]),
                 "timestamp": float(r["created_at"]), "isRead": bool(r["is_read"])} for r in reversed(rows)]

    def get_dm_conversations(self, me: int) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """SELECT CASE WHEN sender_id = ? THEN recipient_id ELSE sender_id END AS peer, MAX(created_at) AS last_ts,
                          SUM(CASE WHEN recipient_id = ? AND is_read = 0 THEN 1 ELSE 0 END) AS unread
                   FROM direct_messages WHERE sender_id = ? OR recipient_id = ? GROUP BY peer ORDER BY last_ts DESC LIMIT 30""", (me, me, me, me)).fetchall()
        out: List[Dict[str, Any]] = []
        for r in rows:
            p = self.get_user(int(r["peer"]))
            if p:
                out.append({"peer": {k: p[k] for k in ("id", "no", "telegramId", "nickname", "level", "avatar")},
                            "lastTimestamp": float(r["last_ts"]), "unread": int(r["unread"] or 0)})
        return out

    def tidy(self, table: str, after: int, now: Optional[float] = None, portion: int = 200) -> tuple[Optional[int], int]:
        """One portion of the daily cleaning behind row `after` -> (where to go on or None at the end, rows removed). Rows are in order of time."""
        col, days, rule = TIDY[table]
        old = (time.time() if now is None else now) - days * 86400
        with self._lock:
            rows = self._conn.execute(f"SELECT rowid, {col}, {rule} FROM {table} WHERE rowid > ? ORDER BY rowid LIMIT ?", (after, portion)).fetchall()
        dead = [(r[0],) for r in rows if r[1] < old and r[2]]
        if dead:
            with self._tx() as c:
                c.executemany(f"DELETE FROM {table} WHERE rowid = ?", dead)
        return (int(rows[-1][0]) if len(rows) == portion and rows[-1][1] < old else None), len(dead)

    # -- world ----------------------------------------------------------------------------
    def get_state(self, key: str, default: Any = None) -> Any:
        with self._lock:
            row = self._conn.execute("SELECT value_json FROM world_state WHERE key = ?", (key,)).fetchone()
        try:
            return json.loads(row["value_json"]) if row else default
        except json.JSONDecodeError:
            return default

    def set_state(self, key: str, value: Any) -> None:
        with self._tx() as c:
            c.execute(_PUT_STATE, (key, _text(value), time.time()))

    def next_rev(self) -> int:
        self.rev += 1
        return self.rev

    def commit_live(self, rows: Dict[int, str], live: str, batches: List[Dict[str, Any]] = ()) -> None:
        """Money, things and decisions, at once, in one transaction: the changed characters, the shared sections they depend on and
        the operations of the ledger behind them. After a crash either all of it is there or nothing, so there is nothing to replay."""
        rev, now = self.next_rev(), time.time()
        with self._tx() as c:
            c.executemany(_PUT_CHAR, [(no, st, rev, now) for no, st in rows.items()])
            c.execute(_PUT_STATE, ("live", '{"rev":%d,"savedAt":%f,"s":%s}' % (rev, now, live), now))
            c.executemany("INSERT INTO operations (seq, op, kind, who, at, batch_json) VALUES (?, ?, ?, ?, ?, ?)",
                          [(b["seq"], b["id"], b["kind"], b["who"], now, _text({k: b[k] for k in ("entries", "things", "patches", "h")})) for b in batches])
            c.executemany("INSERT INTO coins (no, at, n, why) VALUES (?, ?, ?, ?)",
                          [(int(w[2:]), now, n * sign, why) for b in batches for a, z, n, why in b["entries"] for w, sign in ((a, -1), (z, 1)) if n and w[:2] == "p:" and w[2:].isdigit()])
            c.executemany("INSERT OR IGNORE INTO done_ops VALUES (?, ?, ?)", [(op, _text(res), now) for b in batches for op, res in b["ops"].items()])

    def done_op(self, op: str) -> Optional[Dict[str, Any]]:
        """Result of an operation however old it is: the same one is never done twice."""
        with self._lock:
            r = self._conn.execute("SELECT result_json FROM done_ops WHERE op = ?", (op,)).fetchone()
        return json.loads(r[0]) if r else None

    def save_world(self, rev: int, sim_json: str, rows: Dict[int, str]) -> None:
        """Everything, from a worker thread on its own connection. Newer characters written meanwhile are kept."""
        now = time.time()
        conn = sqlite3.connect(self.db_path, timeout=10, isolation_level=None)
        try:
            conn.execute("PRAGMA synchronous=NORMAL")
            conn.execute("PRAGMA wal_autocheckpoint=0")
            conn.execute("BEGIN IMMEDIATE")
            try:
                conn.execute(_PUT_STATE, ("sim", '{"version":%d,"rev":%d,"savedAt":%f,"sim":%s}' % (SCHEMA_VERSION, rev, now, sim_json), now))
                conn.executemany(_PUT_CHAR, [(no, st, rev, now) for no, st in rows.items()])
                conn.execute("UPDATE counters SET value = MAX(value, ?) WHERE name = 'rev'", (rev,))
                conn.execute("COMMIT")
            except BaseException:
                conn.execute("ROLLBACK")
                raise
            conn.execute("PRAGMA wal_checkpoint(PASSIVE)")          # syncs log and file without holding up the players' purchases
        finally:
            conn.close()

    def load_world(self) -> Dict[str, Any]:
        """{sim, savedAt, players}: the last full save with everything that was committed after it laid over."""
        full, live = self.get_state("sim") or {}, self.get_state("live") or {}
        sim, rev, chars = full.get("sim"), int(full.get("rev", -1)), {}
        with self._lock:
            rows = self._conn.execute("SELECT no, state_json, rev FROM characters").fetchall()
        newer = live.get("s") if int(live.get("rev", -1)) > rev else None
        if sim is None:
            sim_new: Dict[str, Any] = {}
        else:
            sim_new = sim
        if newer:
            sim_new.update(newer)
            for rid, money in ((newer.get("economy") or {}).get("seen") or {}).items():      # residents' purses are as new as the shops' tills
                if isinstance((sim_new.get("npcs") or {}).get(rid), dict) and "money" in sim_new["npcs"][rid]:
                    sim_new["npcs"][rid]["money"] = money
        q, offers = sim_new.get("quests"), sim_new.pop("offers", None) or {}
        if isinstance(q, dict) and "open" in q:                  # an errand that was taken or paid is not on offer again
            still = {str(i) for i in q.pop("open")}
            q["offers"] = {i: o for i, o in offers.items() if i in still}
        for r in rows:
            try:
                st = json.loads(r["state_json"])
            except ValueError:
                log.error("character %s: broken state skipped", r["no"])
                continue
            own = st.pop("sys", None) or {}
            if int(r["rev"]) > rev:
                for name, part in own.items():
                    sim_new.setdefault(name, {}).setdefault("players", {})[str(r["no"])] = part
            chars[int(r["no"])] = st
        return {"sim": sim, "loose": sim_new if sim is None and sim_new else None, "savedAt": float(full.get("savedAt") or time.time()), "players": chars}

    # -- referrals & Telegram Stars -----------------------------------------
    def record_referral(self, invitee_tg: int, inviter_no: int) -> bool:
        """Bind a new (not yet created) Telegram account to its inviter town number."""
        inviter_tg = self.tg_of(inviter_no)
        if inviter_tg is None or inviter_tg == invitee_tg:
            return False
        with self._tx() as c:
            row = c.execute("SELECT created FROM users WHERE telegram_id = ?", (invitee_tg,)).fetchone()
            if row is not None and row["created"]:
                return False
            cur = c.execute("INSERT OR IGNORE INTO referrals (invitee_tg, invitee_no, inviter_no, claimed, created_at) VALUES (?, NULL, ?, 0, ?)",
                            (int(invitee_tg), int(inviter_no), time.time()))
            return cur.rowcount > 0

    def pending_inviter(self, player_no: int) -> Optional[int]:
        tg = self.tg_of(player_no)
        if tg is None:
            return None
        with self._lock:
            row = self._conn.execute("SELECT inviter_no FROM referrals WHERE invitee_tg = ? AND claimed = 0 AND inviter_no != ?", (tg, int(player_no))).fetchone()
            return int(row["inviter_no"]) if row else None

    def claim_referral(self, player_no: int) -> Optional[int]:
        """Atomically mark a pending referral as claimed and return inviter_no once."""
        tg = self.tg_of(player_no)
        if tg is None:
            return None
        with self._tx() as c:
            row = c.execute("SELECT inviter_no FROM referrals WHERE invitee_tg = ? AND claimed = 0 AND inviter_no != ?", (tg, int(player_no))).fetchone()
            if row is None:
                return None
            cur = c.execute("UPDATE referrals SET claimed = 1, invitee_no = ?, claimed_at = ? WHERE invitee_tg = ? AND claimed = 0",
                            (int(player_no), time.time(), tg))
            return int(row["inviter_no"]) if cur.rowcount > 0 else None

    def referral_count(self, inviter_no: int) -> int:
        with self._lock:
            row = self._conn.execute("SELECT COUNT(*) FROM referrals WHERE inviter_no = ? AND claimed = 1", (int(inviter_no),)).fetchone()
            return int(row[0]) if row else 0

    def set_supporter(self, player_no: int, on: bool = True) -> None:
        with self._tx() as c:
            c.execute("UPDATE users SET supporter = ?, updated_at = ? WHERE no = ?", (1 if on else 0, time.time(), int(player_no)))

    def create_stars_order(self, order_id: str, tg: int, player_no: int, sku: str, stars: int) -> Dict[str, Any]:
        now = time.time()
        with self._tx() as c:
            c.execute("INSERT INTO stars_orders (order_id, telegram_id, player_no, sku, stars, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)",
                      (order_id, int(tg), int(player_no), sku, int(stars), now))
        return {"order_id": order_id, "telegram_id": int(tg), "player_no": int(player_no), "sku": sku, "stars": int(stars), "status": "pending", "created_at": now}

    def get_stars_order(self, order_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            r = self._conn.execute("SELECT * FROM stars_orders WHERE order_id = ?", (order_id,)).fetchone()
            return dict(r) if r else None

    def mark_stars_order_paid(self, order_id: str, tg_charge_id: str) -> Optional[Dict[str, Any]]:
        """Atomic idempotent transition pending -> paid. Returns order dict ONLY on first transition."""
        now = time.time()
        try:
            with self._tx() as c:
                r = c.execute("SELECT * FROM stars_orders WHERE order_id = ?", (order_id,)).fetchone()
                if r is None or r["status"] != "pending":
                    return None
                cur = c.execute("UPDATE stars_orders SET status = 'paid', tg_charge_id = ?, paid_at = ? WHERE order_id = ? AND status = 'pending'",
                                (str(tg_charge_id), now, order_id))
                if cur.rowcount <= 0:
                    return None
                out = dict(r)
                out["status"] = "paid"
                out["tg_charge_id"] = str(tg_charge_id)
                out["paid_at"] = now
                return out
        except sqlite3.IntegrityError:
            return None

    def undelivered_stars(self, player_no: Optional[int] = None) -> List[Dict[str, Any]]:
        """Paid, but the goods are not handed over yet: the server went down in between."""
        with self._lock:
            q, a = "SELECT * FROM stars_orders WHERE status = 'paid'", ()
            if player_no is not None:
                q, a = q + " AND player_no = ?", (int(player_no),)
            return [dict(r) for r in self._conn.execute(q, a).fetchall()]

    def set_stars_status(self, order_id: str, old: Tuple[str, ...], new: str) -> bool:
        with self._tx() as c:
            return c.execute(f"UPDATE stars_orders SET status = ? WHERE order_id = ? AND status IN ({','.join('?' * len(old))})", (new, order_id, *old)).rowcount > 0

    def stars_order_by_charge(self, charge: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            r = self._conn.execute("SELECT * FROM stars_orders WHERE tg_charge_id = ?", (charge,)).fetchone()
            return dict(r) if r else None

    def paid_stars_skus(self, player_no: int) -> Dict[str, int]:
        with self._lock:
            rows = self._conn.execute("SELECT sku, COUNT(*) AS n FROM stars_orders WHERE player_no = ? AND status IN ('paid', 'done') GROUP BY sku", (int(player_no),)).fetchall()
            return {str(r["sku"]): int(r["n"]) for r in rows}

    def close(self) -> None:
        with self._lock:
            try:
                self._conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            except sqlite3.Error:
                pass
            self._conn.close()


_PUT_STATE = """INSERT INTO world_state (key, value_json, updated_at) VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at"""
_PUT_CHAR = """INSERT INTO characters (no, state_json, rev, updated_at) VALUES (?, ?, ?, ?)
               ON CONFLICT(no) DO UPDATE SET state_json = excluded.state_json, rev = excluded.rev, updated_at = excluded.updated_at WHERE excluded.rev >= rev"""


def _text(v: Any) -> str:
    return json.dumps(v, ensure_ascii=False, separators=(",", ":"))


def rekey(v: Any, ids: Dict[int, int]) -> Any:
    """Telegram ids -> town numbers everywhere in a saved world: keys, 'p:<id>' strings and plain numbers."""
    names = {str(tg): str(no) for tg, no in ids.items()}
    rx = re.compile(r"(?<![\d-])(?:" + "|".join(re.escape(n) for n in names) + r")(?!\d)") if names else None

    def text(s: str) -> str:
        return rx.sub(lambda m: names[m.group()], s) if rx and any(ch.isdigit() for ch in s) else s

    def walk(x: Any) -> Any:
        if isinstance(x, dict):
            return {text(k): walk(y) for k, y in x.items()}
        if isinstance(x, list):
            return [walk(y) for y in x]
        if isinstance(x, str):
            return text(x)
        if isinstance(x, int) and not isinstance(x, bool) and x in ids and abs(x) > 10 ** 6:
            return ids[x]
        return x
    return walk(v)
