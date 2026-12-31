"""
Telegram Mini App initData validation (HMAC-SHA256) and session signing.
Never trusts a standalone telegram_id provided by the client.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import time
import urllib.parse
from typing import Any, Dict, Optional

BOT_TOKEN: str = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
DEV_MODE: bool = os.environ.get("DEV_MODE", "0").strip().lower() in ("1", "true", "yes")
INIT_DATA_MAX_AGE_SECONDS: int = int(os.environ.get("INIT_DATA_MAX_AGE", "86400"))

_SESSION_SECRET_RAW = os.environ.get("SESSION_SECRET", "").strip()
SESSION_SECRET: bytes = (
    _SESSION_SECRET_RAW.encode("utf-8")
    if _SESSION_SECRET_RAW
    else secrets.token_bytes(32)
)


def use_persistent_secret(secret: bytes) -> None:
    """Called once at start with the secret stored in the DB; an explicit SESSION_SECRET always wins."""
    global SESSION_SECRET
    if not _SESSION_SECRET_RAW:
        SESSION_SECRET = secret


def verify_telegram_init_data(init_data: str, bot_token: Optional[str] = None) -> Dict[str, Any]:
    """
    Validate Telegram WebApp initData per official specification:
    https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app

    Raises ValueError if missing, expired, malformed, or signature fails.
    """
    token = (bot_token if bot_token is not None else BOT_TOKEN).strip()
    if not token:
        raise ValueError("TELEGRAM_BOT_TOKEN is not configured")
    if not init_data or not isinstance(init_data, str):
        raise ValueError("Empty initData")

    parsed = dict(urllib.parse.parse_qsl(init_data, keep_blank_values=True))
    received_hash = parsed.pop("hash", None)
    if not received_hash:
        raise ValueError("Missing initData hash")

    data_check_string = "\n".join(
        f"{key}={parsed[key]}" for key in sorted(parsed.keys())
    )

    secret_key = hmac.new(
        b"WebAppData", token.encode("utf-8"), hashlib.sha256
    ).digest()
    computed_hash = hmac.new(
        secret_key, data_check_string.encode("utf-8"), hashlib.sha256
    ).hexdigest()

    if not hmac.compare_digest(computed_hash, received_hash):
        raise ValueError("Invalid initData HMAC signature")

    auth_date_raw = parsed.get("auth_date", "0")
    try:
        auth_date = int(auth_date_raw)
    except ValueError as exc:
        raise ValueError("Invalid auth_date") from exc

    if auth_date > time.time() + 300:
        raise ValueError("Invalid auth_date")
    if time.time() - auth_date > INIT_DATA_MAX_AGE_SECONDS:
        raise ValueError("initData expired")

    user_raw = parsed.get("user")
    if not user_raw:
        raise ValueError("Missing user payload in initData")

    try:
        user = json.loads(user_raw)
    except json.JSONDecodeError as exc:
        raise ValueError("Malformed user JSON") from exc

    if not isinstance(user, dict) or "id" not in user:
        raise ValueError("Invalid user object")

    return {
        "telegram_id": int(user["id"]),
        "username": str(user.get("username") or ""),
        "first_name": str(user.get("first_name") or "Горожанин")[:48],
        "last_name": str(user.get("last_name") or "")[:48],
        "photo_url": str(user.get("photo_url") or "")[:512],
        "is_dev": False,
    }


def make_dev_identity(dev_key: Optional[str] = None) -> Dict[str, Any]:
    """
    Create a deterministic local identity ONLY when DEV_MODE=1.
    Uses a server-side salted hash so local browser tabs can test multiplayer
    without ever allowing arbitrary Telegram ID spoofing in production.
    """
    if not DEV_MODE:
        raise ValueError("DEV_MODE is disabled")

    clean_key = (dev_key or "").strip()[:64] or secrets.token_hex(8)
    digest = hmac.new(SESSION_SECRET, clean_key.encode("utf-8"), hashlib.sha256).hexdigest()
    # Reserve negative synthetic IDs for local dev users so they never collide with real Telegram IDs
    numeric_id = -int(digest[:10], 16)
    short_tag = digest[:4].upper()
    return {
        "telegram_id": numeric_id,
        "username": f"guest_{short_tag.lower()}",
        "first_name": f"Гость {short_tag}",
        "last_name": "",
        "photo_url": "",
        "is_dev": True,
    }


def create_session_token(telegram_id: int, ttl_seconds: int = 86400 * 7) -> str:
    payload = {
        "uid": int(telegram_id),
        "exp": int(time.time()) + ttl_seconds,
        "nonce": secrets.token_hex(6),
    }
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    b64 = urllib.parse.quote_from_bytes(raw)
    sig = hmac.new(SESSION_SECRET, b64.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"


def verify_session_token(token: str) -> Optional[int]:
    if not token or "." not in token:
        return None
    b64, sig = token.rsplit(".", 1)
    expected = hmac.new(SESSION_SECRET, b64.encode("utf-8"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, sig):
        return None
    try:
        payload = json.loads(urllib.parse.unquote_to_bytes(b64).decode("utf-8"))
        if int(payload.get("exp", 0)) < time.time():
            return None
        return int(payload["uid"])
    except (ValueError, KeyError, json.JSONDecodeError, UnicodeDecodeError):
        return None
