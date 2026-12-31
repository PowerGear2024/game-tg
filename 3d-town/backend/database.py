"""
SQLite persistence for 3D-Городок: users, looks, families, chat, DMs, player bodies and the whole world state.
Schema v3 = v2 tables + users.look_json + `players` + versioned world snapshot; v2 files are upgraded in place.
"""

from __future__ import annotations

import copy
import json
import logging
import math
import os
import re
import secrets
import sqlite3
import threading
import time
from typing import Any, Callable, Dict, List, Optional

log = logging.getLogger("db")

SCHEMA_VERSION = 3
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
    def __init__(self, db_path: Optional[str] = None) -> None:
        base_dir = os.path.dirname(os.path.abspath(__file__))
        self.db_path = db_path or os.environ.get(
            "TOWN_DB_PATH", os.path.join(base_dir, "town.db")
        )
        self.is_mayor: Callable[[int], bool] = lambda _pid: False      # set by Actions; decides about exclusive clothes
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(self.db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
            cur = self._conn.cursor()
            cur.execute("PRAGMA journal_mode=WAL;")
            cur.execute("PRAGMA synchronous=NORMAL;")   # no fsync per commit: chat must not stall the 10 Hz loop
            cur.execute("PRAGMA busy_timeout=4000;")
            cur.execute("PRAGMA foreign_keys=ON;")
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS users (
                    telegram_id INTEGER PRIMARY KEY,
                    username TEXT NOT NULL DEFAULT '',
                    nickname TEXT NOT NULL,
                    photo_url TEXT NOT NULL DEFAULT '',
                    avatar_json TEXT NOT NULL,
                    level INTEGER NOT NULL DEFAULT 1,
                    xp INTEGER NOT NULL DEFAULT 0,
                    wood INTEGER NOT NULL DEFAULT 0,
                    stone INTEGER NOT NULL DEFAULT 0,
                    fish INTEGER NOT NULL DEFAULT 0,
                    family_id INTEGER DEFAULT NULL,
                    last_room TEXT NOT NULL DEFAULT 'town_main',
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                )
                """
            )
            # Safe schema migration for existing DBs
            cols = {r[1] for r in cur.execute("PRAGMA table_info(users)").fetchall()}
            for col_name, col_def in [
                ("wood", "INTEGER NOT NULL DEFAULT 0"),
                ("stone", "INTEGER NOT NULL DEFAULT 0"),
                ("fish", "INTEGER NOT NULL DEFAULT 0"),
                ("family_id", "INTEGER DEFAULT NULL"),
                ("look_json", "TEXT DEFAULT NULL"),
            ]:
                if col_name not in cols:
                    cur.execute(f"ALTER TABLE users ADD COLUMN {col_name} {col_def}")

            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS families (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    owner_id INTEGER NOT NULL,
                    home_house_id TEXT NOT NULL DEFAULT 'house_01',
                    level INTEGER NOT NULL DEFAULT 1,
                    upgrades_json TEXT NOT NULL DEFAULT '{}',
                    created_at REAL NOT NULL
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS chat_messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    room_id TEXT NOT NULL,
                    sender_id INTEGER NOT NULL,
                    sender_name TEXT NOT NULL,
                    text TEXT NOT NULL,
                    created_at REAL NOT NULL
                )
                """
            )
            cur.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_chat_room_time
                ON chat_messages (room_id, created_at DESC)
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS direct_messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    sender_id INTEGER NOT NULL,
                    recipient_id INTEGER NOT NULL,
                    text TEXT NOT NULL,
                    created_at REAL NOT NULL,
                    is_read INTEGER NOT NULL DEFAULT 0
                )
                """
            )
            cur.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_dm_pair_time
                ON direct_messages (sender_id, recipient_id, created_at DESC)
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS world_state (
                    key TEXT PRIMARY KEY,
                    value_json TEXT NOT NULL,
                    updated_at REAL NOT NULL
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS players (
                    telegram_id INTEGER PRIMARY KEY,
                    state_json TEXT NOT NULL,
                    updated_at REAL NOT NULL
                )
                """
            )
            self._migrate(cur)
            self._conn.commit()

    def _migrate(self, cur: sqlite3.Cursor) -> None:
        version = int(cur.execute("PRAGMA user_version").fetchone()[0])
        if version >= SCHEMA_VERSION:
            return
        rows = cur.execute("SELECT telegram_id, avatar_json, look_json FROM users").fetchall()
        for r in rows:
            if r["look_json"]:
                continue
            try:
                av = json.loads(r["avatar_json"])
            except (ValueError, TypeError):
                av = None
            look = sanitize_look(av, seed=int(r["telegram_id"]))
            cur.execute("UPDATE users SET look_json = ? WHERE telegram_id = ?",
                        (json.dumps(look, ensure_ascii=False), int(r["telegram_id"])))
        cur.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
        log.info("Database upgraded v%d -> v%d (%d users)", version or 2, SCHEMA_VERSION, len(rows))

    def session_secret(self) -> bytes:
        """Random secret kept with the data, so session tokens survive a restart when SESSION_SECRET is not set."""
        val = self.get_state("session_secret")
        if not isinstance(val, str) or len(val) != 64:
            val = secrets.token_hex(32)
            self.set_state("session_secret", val)
        return bytes.fromhex(val)

    def upsert_user(
        self,
        telegram_id: int,
        username: str,
        first_name: str,
        photo_url: str = "",
    ) -> Dict[str, Any]:
        now = time.time()
        nickname = (first_name or username or "Горожанин").strip()[:32]
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM users WHERE telegram_id = ?", (telegram_id,)
            ).fetchone()
            if row is None:
                look = default_look(telegram_id)
                self._conn.execute(
                    """
                    INSERT INTO users (
                        telegram_id, username, nickname, photo_url, avatar_json, look_json,
                        level, xp, last_room, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, '{}', ?, 1, 0, 'town_main', ?, ?)
                    """,
                    (
                        telegram_id,
                        username[:48],
                        nickname,
                        photo_url[:512],
                        json.dumps(look, ensure_ascii=False),
                        now,
                        now,
                    ),
                )
            else:
                self._conn.execute(
                    """
                    UPDATE users
                    SET username = ?, photo_url = COALESCE(NULLIF(?, ''), photo_url), updated_at = ?
                    WHERE telegram_id = ?
                    """,
                    (username[:48], photo_url[:512], now, telegram_id),
                )
            self._conn.commit()
            return self.get_user(telegram_id) or {}

    def get_user(self, telegram_id: int) -> Optional[Dict[str, Any]]:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM users WHERE telegram_id = ?", (telegram_id,)
            ).fetchone()
            if not row:
                return None
            return self._row_to_user(row)

    def _row_to_user(self, row: sqlite3.Row) -> Dict[str, Any]:
        try:
            raw = json.loads(row["look_json"] or row["avatar_json"] or "{}")
        except (ValueError, TypeError):
            raw = None
        avatar = sanitize_look(raw, seed=int(row["telegram_id"]), exclusive=self.is_mayor(int(row["telegram_id"])))
        family_id = row["family_id"] if "family_id" in row.keys() else None
        family = self.get_family(family_id) if family_id else None
        return {
            "telegramId": int(row["telegram_id"]),
            "username": str(row["username"]),
            "nickname": str(row["nickname"]),
            "photoUrl": str(row["photo_url"]),
            "avatar": avatar,
            "level": int(row["level"]),
            "xp": int(row["xp"]),
            "inventory": {
                "wood": int(row["wood"]) if "wood" in row.keys() else 0,
                "stone": int(row["stone"]) if "stone" in row.keys() else 0,
                "fish": int(row["fish"]) if "fish" in row.keys() else 0,
            },
            "familyId": family_id,
            "family": family,
            "lastRoom": str(row["last_room"]),
            "createdAt": float(row["created_at"]),
        }

    def update_profile(
        self,
        telegram_id: int,
        nickname: Optional[str] = None,
        avatar: Optional[Dict[str, Any]] = None,
    ) -> Optional[Dict[str, Any]]:
        user = self.get_user(telegram_id)
        if not user:
            return None
        new_nick = clean_text(nickname, 24) or user["nickname"]
        new_avatar = sanitize_look(avatar, user["avatar"], telegram_id, self.is_mayor(telegram_id))
        with self._lock:
            self._conn.execute(
                """
                UPDATE users SET nickname = ?, look_json = ?, updated_at = ?
                WHERE telegram_id = ?
                """,
                (new_nick, json.dumps(new_avatar, ensure_ascii=False), time.time(), telegram_id),
            )
            self._conn.commit()
        return self.get_user(telegram_id)

    def set_progress(self, telegram_id: int, xp: int, level: int) -> None:
        with self._lock:
            self._conn.execute(
                "UPDATE users SET xp = ?, level = ?, updated_at = ? WHERE telegram_id = ?",
                (max(0, int(xp)), max(1, int(level)), time.time(), telegram_id),
            )
            self._conn.commit()

    def get_family(self, family_id: Optional[int]) -> Optional[Dict[str, Any]]:
        if not family_id:
            return None
        with self._lock:
            row = self._conn.execute("SELECT * FROM families WHERE id = ?", (family_id,)).fetchone()
            if not row:
                return None
            members = self._conn.execute(
                "SELECT telegram_id, nickname, level FROM users WHERE family_id = ?", (family_id,)
            ).fetchall()
            try:
                upgrades = json.loads(row["upgrades_json"])
            except json.JSONDecodeError:
                upgrades = {}
            return {
                "id": int(row["id"]),
                "name": str(row["name"]),
                "ownerId": int(row["owner_id"]),
                "homeHouseId": str(row["home_house_id"]),
                "level": int(row["level"]),
                "upgrades": upgrades,
                "members": [
                    {"telegramId": int(m["telegram_id"]), "nickname": str(m["nickname"]), "level": int(m["level"])}
                    for m in members
                ],
            }

    def create_family(self, owner_id: int, name: str, home_house_id: str = "house_01") -> Dict[str, Any]:
        clean = (name or "Семья").strip()[:28] or "Семья"
        now = time.time()
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO families (name, owner_id, home_house_id, level, upgrades_json, created_at) VALUES (?, ?, ?, 1, '{}', ?)",
                (clean, owner_id, home_house_id, now),
            )
            fid = int(cur.lastrowid)
            self._conn.execute("UPDATE users SET family_id = ?, updated_at = ? WHERE telegram_id = ?", (fid, now, owner_id))
            self._conn.commit()
        return self.get_family(fid) or {}

    def join_family(self, user_id: int, family_id: int) -> Optional[Dict[str, Any]]:
        with self._lock:
            row = self._conn.execute("SELECT id FROM families WHERE id = ?", (family_id,)).fetchone()
            if not row:
                return None
            self._conn.execute("UPDATE users SET family_id = ?, updated_at = ? WHERE telegram_id = ?", (family_id, time.time(), user_id))
            self._conn.commit()
        return self.get_family(family_id)

    def leave_family(self, user_id: int) -> None:
        with self._lock:
            row = self._conn.execute("SELECT family_id FROM users WHERE telegram_id = ?", (user_id,)).fetchone()
            self._conn.execute("UPDATE users SET family_id = NULL, updated_at = ? WHERE telegram_id = ?", (time.time(), user_id))
            if row and row["family_id"]:
                self._conn.execute(
                    """UPDATE families SET owner_id = COALESCE(
                         (SELECT telegram_id FROM users WHERE family_id = families.id ORDER BY created_at LIMIT 1), owner_id)
                       WHERE id = ? AND owner_id = ?""", (row["family_id"], user_id))
            self._conn.commit()

    def upgrade_family(self, family_id: int) -> Optional[Dict[str, Any]]:
        with self._lock:
            self._conn.execute("UPDATE families SET level = level + 1 WHERE id = ?", (family_id,))
            self._conn.commit()
        return self.get_family(family_id)

    def save_chat_message(self, room_id: str, sender_id: int, sender_name: str, text: str) -> Dict[str, Any]:
        now = time.time()
        clean = text.strip()[:280]
        with self._lock:
            cur = self._conn.execute(
                """
                INSERT INTO chat_messages (room_id, sender_id, sender_name, text, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (room_id, sender_id, sender_name[:32], clean, now),
            )
            self._conn.commit()
            msg_id = int(cur.lastrowid)
        return {
            "id": msg_id,
            "roomId": room_id,
            "senderId": sender_id,
            "senderName": sender_name[:32],
            "text": clean,
            "timestamp": now,
        }

    def get_recent_chat(self, limit: int = 30) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT id, room_id, sender_id, sender_name, text, created_at
                FROM chat_messages
                ORDER BY created_at DESC
                LIMIT ?
                """,
                (max(1, min(limit, 100)),),
            ).fetchall()
        out = [
            {
                "id": int(r["id"]),
                "roomId": str(r["room_id"]),
                "senderId": int(r["sender_id"]),
                "senderName": str(r["sender_name"]),
                "text": str(r["text"]),
                "timestamp": float(r["created_at"]),
            }
            for r in reversed(rows)
        ]
        return out

    def save_dm(self, sender_id: int, recipient_id: int, text: str) -> Dict[str, Any]:
        now = time.time()
        clean = text.strip()[:500]
        with self._lock:
            cur = self._conn.execute(
                """
                INSERT INTO direct_messages (sender_id, recipient_id, text, created_at, is_read)
                VALUES (?, ?, ?, ?, 0)
                """,
                (sender_id, recipient_id, clean, now),
            )
            self._conn.commit()
            msg_id = int(cur.lastrowid)
        return {
            "id": msg_id,
            "senderId": sender_id,
            "recipientId": recipient_id,
            "text": clean,
            "timestamp": now,
        }

    def get_dm_history(self, user_a: int, user_b: int, limit: int = 50) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT id, sender_id, recipient_id, text, created_at, is_read
                FROM direct_messages
                WHERE (sender_id = ? AND recipient_id = ?)
                   OR (sender_id = ? AND recipient_id = ?)
                ORDER BY created_at DESC
                LIMIT ?
                """,
                (user_a, user_b, user_b, user_a, max(1, min(limit, 100))),
            ).fetchall()
            # Mark received messages as read
            self._conn.execute(
                """
                UPDATE direct_messages
                SET is_read = 1
                WHERE sender_id = ? AND recipient_id = ? AND is_read = 0
                """,
                (user_b, user_a),
            )
            self._conn.commit()
        return [
            {
                "id": int(r["id"]),
                "senderId": int(r["sender_id"]),
                "recipientId": int(r["recipient_id"]),
                "text": str(r["text"]),
                "timestamp": float(r["created_at"]),
                "isRead": bool(r["is_read"]),
            }
            for r in reversed(rows)
        ]

    def get_dm_conversations(self, user_id: int) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT
                    CASE WHEN sender_id = ? THEN recipient_id ELSE sender_id END AS peer_id,
                    MAX(created_at) AS last_ts,
                    SUM(CASE WHEN recipient_id = ? AND is_read = 0 THEN 1 ELSE 0 END) AS unread_count
                FROM direct_messages
                WHERE sender_id = ? OR recipient_id = ?
                GROUP BY peer_id
                ORDER BY last_ts DESC
                LIMIT 30
                """,
                (user_id, user_id, user_id, user_id),
            ).fetchall()
        convs: List[Dict[str, Any]] = []
        for r in rows:
            peer = self.get_user(int(r["peer_id"]))
            if not peer:
                continue
            convs.append(
                {
                    "peer": {
                        "telegramId": peer["telegramId"],
                        "nickname": peer["nickname"],
                        "level": peer["level"],
                        "avatar": peer["avatar"],
                        "photoUrl": peer["photoUrl"],
                    },
                    "lastTimestamp": float(r["last_ts"]),
                    "unread": int(r["unread_count"] or 0),
                }
            )
        return convs

    def get_state(self, key: str, default: Any = None) -> Any:
        with self._lock:
            row = self._conn.execute(
                "SELECT value_json FROM world_state WHERE key = ?", (key,)
            ).fetchone()
            if not row:
                return default
            try:
                return json.loads(row["value_json"])
            except json.JSONDecodeError:
                return default

    def set_state(self, key: str, value: Any) -> None:
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO world_state (key, value_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
                """,
                (key, json.dumps(value, ensure_ascii=False), time.time()),
            )
            self._conn.commit()

    # -- world snapshot ---------------------------------------------------
    def save_world(self, sim_json: str, players: Dict[int, str]) -> None:
        """Values are ready JSON texts. One transaction on its own connection: called from a worker thread, must not hold the hot-path lock."""
        now = time.time()
        rows = [(int(pid), st, now) for pid, st in players.items()]
        blob = '{"version":%d,"savedAt":%f,"sim":%s}' % (SCHEMA_VERSION, now, sim_json)
        conn = sqlite3.connect(self.db_path, timeout=10)
        try:
            conn.execute("PRAGMA synchronous=NORMAL")
            with conn:
                conn.execute(
                    """INSERT INTO world_state (key, value_json, updated_at) VALUES ('sim', ?, ?)
                       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at""",
                    (blob, now))
                conn.executemany(
                    """INSERT INTO players (telegram_id, state_json, updated_at) VALUES (?, ?, ?)
                       ON CONFLICT(telegram_id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at""",
                    rows)
        finally:
            conn.close()

    def load_world(self) -> Optional[Dict[str, Any]]:
        st = self.get_state("sim")
        if not isinstance(st, dict) or st.get("version") != SCHEMA_VERSION:
            return None
        return st

    def load_players(self) -> Dict[int, Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT telegram_id, state_json FROM players").fetchall()
        out: Dict[int, Dict[str, Any]] = {}
        for r in rows:
            try:
                out[int(r["telegram_id"])] = json.loads(r["state_json"])
            except ValueError:
                log.error("player %s: broken state skipped", r["telegram_id"])
        return out

    def all_names(self) -> Dict[int, str]:
        with self._lock:
            return {int(r[0]): str(r[1]) for r in self._conn.execute("SELECT telegram_id, nickname FROM users")}

    def close(self) -> None:
        with self._lock:
            try:
                self._conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            except sqlite3.Error:
                pass
            self._conn.close()
