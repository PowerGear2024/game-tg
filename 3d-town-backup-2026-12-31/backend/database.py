"""
SQLite persistence layer for 3D-Городок.
Stores user profiles, avatar customization, XP/level, chat logs, DM history,
and persistent room object states (fireplaces, decor toggles).
"""

from __future__ import annotations

import json
import os
import sqlite3
import threading
import time
from typing import Any, Dict, List, Optional

DEFAULT_AVATAR: Dict[str, str] = {
    "hairStyle": "short",
    "hairColor": "#4a3222",
    "topStyle": "sweater",
    "topColor": "#4c7a96",
    "pantsColor": "#3d4652",
    "shoesColor": "#5c3d28",
    "hat": "none",
    "accessory": "none",
    "skinColor": "#f4cbb0",
}

ALLOWED_AVATAR_KEYS = set(DEFAULT_AVATAR.keys())
ALLOWED_HAIR_STYLES = {"short", "bob", "ponytail", "curly", "spiky"}
ALLOWED_TOP_STYLES = {"sweater", "hoodie", "jacket", "vest", "dress"}
ALLOWED_HATS = {"none", "beanie", "straw", "beret", "wizard"}
ALLOWED_ACCESSORIES = {"none", "glasses", "scarf", "backpack"}


def _is_hex_color(value: Any) -> bool:
    if not isinstance(value, str) or len(value) != 7 or not value.startswith("#"):
        return False
    try:
        int(value[1:], 16)
        return True
    except ValueError:
        return False


def sanitize_avatar(raw: Optional[Dict[str, Any]], fallback: Optional[Dict[str, str]] = None) -> Dict[str, str]:
    base = dict(fallback or DEFAULT_AVATAR)
    if not isinstance(raw, dict):
        return base

    for key, val in raw.items():
        if key not in ALLOWED_AVATAR_KEYS or not isinstance(val, str):
            continue
        if key == "hairStyle" and val in ALLOWED_HAIR_STYLES:
            base[key] = val
        elif key == "topStyle" and val in ALLOWED_TOP_STYLES:
            base[key] = val
        elif key == "hat" and val in ALLOWED_HATS:
            base[key] = val
        elif key == "accessory" and val in ALLOWED_ACCESSORIES:
            base[key] = val
        elif key.endswith("Color") and _is_hex_color(val):
            base[key] = val.lower()
    return base


class TownDatabase:
    def __init__(self, db_path: Optional[str] = None) -> None:
        base_dir = os.path.dirname(os.path.abspath(__file__))
        self.db_path = db_path or os.environ.get(
            "TOWN_DB_PATH", os.path.join(base_dir, "town.db")
        )
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(self.db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
            cur = self._conn.cursor()
            cur.execute("PRAGMA journal_mode=WAL;")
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
            self._conn.commit()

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
                # Give each new user a distinct cozy default shirt color based on ID
                palette = ["#4c7a96", "#c46b4c", "#5d8c68", "#8d6496", "#c4944c", "#4c8f88"]
                avatar = dict(DEFAULT_AVATAR)
                avatar["topColor"] = palette[abs(telegram_id) % len(palette)]
                hair_palette = ["#3b271c", "#6e472b", "#b8844c", "#242126", "#9a432b"]
                avatar["hairColor"] = hair_palette[abs(telegram_id) % len(hair_palette)]
                self._conn.execute(
                    """
                    INSERT INTO users (
                        telegram_id, username, nickname, photo_url, avatar_json,
                        level, xp, last_room, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, 1, 0, 'town_main', ?, ?)
                    """,
                    (
                        telegram_id,
                        username[:48],
                        nickname,
                        photo_url[:512],
                        json.dumps(avatar, ensure_ascii=False),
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
            avatar = sanitize_avatar(json.loads(row["avatar_json"]))
        except (ValueError, json.JSONDecodeError):
            avatar = dict(DEFAULT_AVATAR)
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
        new_nick = user["nickname"]
        if isinstance(nickname, str) and nickname.strip():
            new_nick = nickname.strip()[:24]
        new_avatar = sanitize_avatar(avatar, user["avatar"])
        with self._lock:
            self._conn.execute(
                """
                UPDATE users SET nickname = ?, avatar_json = ?, updated_at = ?
                WHERE telegram_id = ?
                """,
                (new_nick, json.dumps(new_avatar, ensure_ascii=False), time.time(), telegram_id),
            )
            self._conn.commit()
        return self.get_user(telegram_id)

    def add_xp(self, telegram_id: int, delta: int) -> Optional[Dict[str, Any]]:
        if delta <= 0:
            return self.get_user(telegram_id)
        with self._lock:
            row = self._conn.execute(
                "SELECT level, xp FROM users WHERE telegram_id = ?", (telegram_id,)
            ).fetchone()
            if not row:
                return None
            xp = int(row["xp"]) + int(delta)
            level = 1 + xp // 100
            self._conn.execute(
                "UPDATE users SET xp = ?, level = ?, updated_at = ? WHERE telegram_id = ?",
                (xp, level, time.time(), telegram_id),
            )
            self._conn.commit()
        return self.get_user(telegram_id)

    def add_resources(self, telegram_id: int, wood: int = 0, stone: int = 0, fish: int = 0) -> Optional[Dict[str, Any]]:
        with self._lock:
            self._conn.execute(
                """
                UPDATE users
                SET wood = MAX(0, wood + ?),
                    stone = MAX(0, stone + ?),
                    fish = MAX(0, fish + ?),
                    updated_at = ?
                WHERE telegram_id = ?
                """,
                (wood, stone, fish, time.time(), telegram_id),
            )
            self._conn.commit()
        return self.get_user(telegram_id)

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
            self._conn.execute("UPDATE users SET family_id = NULL, updated_at = ? WHERE telegram_id = ?", (time.time(), user_id))
            self._conn.commit()

    def upgrade_family(self, family_id: int) -> Optional[Dict[str, Any]]:
        with self._lock:
            self._conn.execute("UPDATE families SET level = level + 1 WHERE id = ?", (family_id,))
            self._conn.commit()
        return self.get_family(family_id)

    def save_last_room(self, telegram_id: int, room_id: str) -> None:
        with self._lock:
            self._conn.execute(
                "UPDATE users SET last_room = ?, updated_at = ? WHERE telegram_id = ?",
                (room_id, time.time(), telegram_id),
            )
            self._conn.commit()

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

    def get_recent_chat(self, room_id: str, limit: int = 30) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT id, room_id, sender_id, sender_name, text, created_at
                FROM chat_messages
                WHERE room_id = ?
                ORDER BY created_at DESC
                LIMIT ?
                """,
                (room_id, max(1, min(limit, 100))),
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

    def close(self) -> None:
        with self._lock:
            self._conn.close()
