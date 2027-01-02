"""Telegram Stars (XTR) cosmetic IAP service and webhook handler.

Catalog lives in shared/stars.json. Purely cosmetic, zero pay-to-win.
All webhooks fail closed when TELEGRAM_WEBHOOK_SECRET is missing or mismatched in production.
Fulfillment is atomic and idempotent on both order_id and tg_charge_id.
"""
from __future__ import annotations

import hmac
import json
import logging
import os
import re
import secrets
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote, urlsplit, urlunsplit

from aiohttp import ClientSession, ClientTimeout, web

import auth
from i18n import get_city_config, normalize_lang, t_sys
from sim.ledger import ok

logger = logging.getLogger("stars")
SHARED_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "shared")
START_COOLDOWN = 1.5
START_CMD_RE = re.compile(r"^/start(?:@[A-Za-z0-9_]{5,32})?(?:[ \t]+(.*))?$", re.DOTALL)
START_PAYLOAD_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
HOST_RE = re.compile(r"^(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9.-]+)(?::\d{1,5})?$")
LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1", "[::1]"}


def _load_catalog() -> Dict[str, Any]:
    path = os.path.join(SHARED_DIR, "stars.json")
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        logger.exception("Failed to load shared/stars.json")
        return {"currency": "XTR", "referral": {"inviterBonus": 150, "inviteeBonus": 120, "maxRewarded": 20}, "items": []}


def _loc(val: Any, lang: str) -> str:
    if isinstance(val, dict):
        return str(val.get(lang) or val.get("uk") or val.get("ru") or val.get("en") or "")
    return str(val or "")


def _int_id(val: Any) -> Optional[int]:
    return val if isinstance(val, int) and not isinstance(val, bool) else None


def clean_public_url(raw: Any) -> str:
    """HTTPS Mini App origin from config. Empty when the value is not a usable http(s) URL."""
    if not isinstance(raw, str):
        return ""
    text = raw.strip()
    if not text:
        return ""
    parts = urlsplit(text)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username or parts.password:
        return ""
    host = parts.hostname
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    netloc = host if parts.port is None else f"{host}:{parts.port}"
    path = parts.path.rstrip("/")
    return urlunsplit((parts.scheme, netloc, path, "", ""))


def public_webapp_url(request: Optional[web.Request] = None) -> str:
    """Mini App URL: TELEGRAM_WEBAPP_URL, then PUBLIC_URL, then Host + X-Forwarded-Proto."""
    for key in ("TELEGRAM_WEBAPP_URL", "PUBLIC_URL"):
        cleaned = clean_public_url(os.environ.get(key, ""))
        if cleaned:
            return cleaned
    if request is None:
        return ""
    proto = (request.headers.get("X-Forwarded-Proto") or "").split(",", 1)[0].strip().lower()
    host = (request.headers.get("Host") or request.host or "").split(",", 1)[0].strip()
    if not HOST_RE.match(host):
        return ""
    hostname = host[1:host.index("]")] if host.startswith("[") and "]" in host else host.split(":", 1)[0]
    if proto not in ("http", "https"):
        proto = "http" if hostname.lower() in LOCAL_HOSTS else "https"
    return clean_public_url(f"{proto}://{host}")


def start_payload_of(text: Any) -> Optional[str]:
    """None if this is not /start; otherwise the deep-link payload (may be empty)."""
    if not isinstance(text, str):
        return None
    m = START_CMD_RE.match(text.strip())
    if not m:
        return None
    payload = (m.group(1) or "").strip()
    return payload if START_PAYLOAD_RE.fullmatch(payload) else ""


def webapp_url_with_start(base: str, payload: str) -> str:
    if not base:
        return ""
    if not payload:
        return base
    sep = "&" if "?" in base else "?"
    return f"{base}{sep}startapp={quote(payload, safe='')}"


def bot_lang(language_code: Any) -> str:
    return normalize_lang(language_code, default="uk")


def start_greeting(lang: str, city_name: Optional[Dict[str, str]] = None) -> Tuple[str, str]:
    names = city_name or get_city_config()["name"]
    city = str(names.get(lang) or names.get("uk") or names.get("ru") or names.get("en") or "Мій Харків")
    return t_sys("bot_start", lang, city=city), t_sys("bot_start_btn", lang, city=city)


class StarsService:
    def __init__(self, server: Any) -> None:
        self.server = server
        self.db = server.db
        self.raw = _load_catalog()
        self.currency = str(self.raw.get("currency") or "XTR")
        self.items: List[Dict[str, Any]] = list(self.raw.get("items") or [])
        self.by_sku: Dict[str, Dict[str, Any]] = {str(x["sku"]): x for x in self.items if isinstance(x, dict) and x.get("sku")}
        ref = self.raw.get("referral") or {}
        self.referral_cfg = {
            "inviterBonus": int(ref.get("inviterBonus", 150)),
            "inviteeBonus": int(ref.get("inviteeBonus", 120)),
            "maxRewarded": int(ref.get("maxRewarded", 20)),
        }
        self._start_seen: Dict[int, float] = {}

    @property
    def enabled(self) -> bool:
        """Real money only when the owner has switched it on: STARS_ENABLED=1, the bot and the secret of the webhook (without it no payment could be accepted)."""
        on = os.environ.get("STARS_ENABLED", "").strip() == "1"
        return bool(auth.DEV_MODE or (on and auth.BOT_TOKEN and getattr(self.server, "webhook_secret", "")))

    def can_buy(self, player_no: int, sku: str) -> bool:
        item, user = self.by_sku.get(sku), self.db.get_user(player_no)
        return bool(item and user and self._item_view(item, "ru", self.db.paid_stars_skus(player_no).get(sku, 0), bool(user.get("supporter")))["canBuy"])

    def _item_view(self, item: Dict[str, Any], lang: str, owned_count: int, supporter: bool) -> Dict[str, Any]:
        sku = str(item["sku"])
        max_n = int(item.get("max", 1 if item.get("unique") else 99))
        unique = bool(item.get("unique", False))
        already_supporter = bool((item.get("grants") or {}).get("supporter") and supporter)
        can_buy = not already_supporter and owned_count < max_n
        return {
            "sku": sku,
            "stars": int(item["stars"]),
            "icon": str(item.get("icon") or "star3"),
            "title": _loc(item.get("title"), lang),
            "desc": _loc(item.get("desc"), lang),
            "unique": unique,
            "max": max_n,
            "owned": owned_count,
            "canBuy": can_buy,
            "supporterBadge": bool((item.get("grants") or {}).get("supporter")),
        }

    def catalog_for(self, player_no: int, lang: str = "ru") -> Dict[str, Any]:
        l = normalize_lang(lang, default="ru")
        counts = self.db.paid_stars_skus(player_no)
        user = self.db.get_user(player_no) or {}
        supporter = bool(user.get("supporter"))
        return {
            "currency": self.currency,
            "enabled": self.enabled,
            "devMode": bool(auth.DEV_MODE),
            "supporter": supporter,
            "items": [self._item_view(it, l, counts.get(str(it["sku"]), 0), supporter) for it in self.items],
        }

    async def create_invoice(self, player_no: int, sku: Any, lang: str = "ru") -> Tuple[int, Dict[str, Any]]:
        l = normalize_lang(lang, default="ru")
        if not self.enabled:
            return 503, {"error": "Telegram Stars not configured"}
        if not isinstance(sku, str) or sku not in self.by_sku:
            return 400, {"error": "Unknown item"}
        item = self.by_sku[sku]
        counts = self.db.paid_stars_skus(player_no)
        user = self.db.get_user(player_no)
        tg = self.db.tg_of(player_no)
        if not user or tg is None:
            return 404, {"error": "Player not found"}
        view = self._item_view(item, l, counts.get(sku, 0), bool(user.get("supporter")))
        if not view["canBuy"]:
            msg = {"uk": "Цей набір уже придбано", "en": "Already owned", "ru": "Этот набор уже приобретён"}.get(l, "Already owned")
            return 409, {"error": msg}

        stars_price = int(item["stars"])
        order_id = f"st_{secrets.token_urlsafe(12)}"
        self.db.create_stars_order(order_id, tg, player_no, sku, stars_price)

        if auth.BOT_TOKEN:
            payload = {
                "title": view["title"][:32],
                "description": view["desc"][:255] or view["title"],
                "payload": order_id,
                "provider_token": "",
                "currency": "XTR",
                "prices": [{"label": view["title"][:32], "amount": stars_price}],
            }
            try:
                async with ClientSession(timeout=ClientTimeout(total=10)) as http:
                    async with http.post(f"https://api.telegram.org/bot{auth.BOT_TOKEN}/createInvoiceLink", json=payload) as r:
                        data = await r.json(content_type=None)
                        if r.status != 200 or not data.get("ok") or not data.get("result"):
                            logger.warning("createInvoiceLink failed: %s %s", r.status, data)
                            return 502, {"error": "Telegram invoice failed"}
                        return 200, {"orderId": order_id, "invoiceUrl": str(data["result"]), "stars": stars_price, "sku": sku}
            except Exception as exc:
                logger.warning("createInvoiceLink error: %s", type(exc).__name__)
                return 502, {"error": "Telegram unavailable"}

        if auth.DEV_MODE:
            return 200, {"orderId": order_id, "devMode": True, "stars": stars_price, "sku": sku}

        return 503, {"error": "Telegram Stars not configured"}

    def fulfill_order(self, order_id: str, tg_charge_id: str) -> Tuple[bool, Optional[Dict[str, Any]]]:
        paid = self.db.mark_stars_order_paid(order_id, tg_charge_id)
        if paid is None:
            old = self.db.get_stars_order(order_id)
            if old and old["tg_charge_id"] not in (None, tg_charge_id):
                logger.error("Order %s was paid twice, the second payment %s has to be given back", order_id, tg_charge_id)
            return False, None
        return self._deliver(paid), paid

    def settle(self, player_no: Optional[int] = None) -> int:
        """Hands over what was paid for while the server went down. The ledger knows each order, so nothing is given twice."""
        return sum(self._deliver(o) for o in self.db.undelivered_stars(player_no))

    def _deliver(self, paid: Dict[str, Any]) -> bool:
        order_id = str(paid["order_id"])
        player_no = int(paid["player_no"])
        sku = str(paid["sku"])
        item = self.by_sku.get(sku)
        if not item:
            logger.error("Paid order %s has unknown sku %r", order_id, sku)
            return False
        grants = item.get("grants") or {}
        who = f"p:{player_no}"
        sim = getattr(self.server, "sim", None)
        goods = getattr(sim, "goods", None) if sim else None
        ids = [str(g) for g in grants.get("goods", ())]
        if ids:
            if goods is None:
                return False

            def give() -> Any:
                for gid in ids:
                    goods._give(who, gid, 1)
                return ok()
            done = sim.economy.run(f"stars:{order_id}", "service", who, give)
            if not done:
                logger.error("Paid order %s could not be handed over, it stays open", order_id)
                return False
            if not done.get("dup"):
                for gid in ids:
                    sim.bus.emit("good_bought", who=who, id=gid, n=1, price=0)
        supporter = bool(grants.get("supporter"))
        if supporter:
            self.db.set_supporter(player_no, True)
            s = self.server.sessions.get(player_no)
            if s is not None:
                s.user["supporter"] = True

        self.db.set_stars_status(order_id, ("paid",), "done")
        lang = self.server.user_langs.get(int(paid["telegram_id"]), "ru")
        title = _loc(item.get("title"), lang)
        msg_ok = {"type": "stars_ok", "orderId": order_id, "sku": sku, "title": title, "supporter": supporter}
        s = self.server.sessions.get(player_no)
        if s is not None:
            s.send(msg_ok)
            if goods is not None:
                s.send(goods.mine_msg(player_no))
            if supporter:
                s.send({"type": "player_updated", "player": self.server.actions.public(player_no)})
            toast_txt = {
                "uk": f"Дякуємо! Отримано: {title}",
                "ru": f"Спасибо! Получено: {title}",
                "en": f"Thank you! Unlocked: {title}",
            }.get(lang, f"Unlocked: {title}")
            s.send({"type": "toast", "text": toast_txt, "kind": "success"})
        elif getattr(self.server, "actions", None) is not None:
            self.server.actions.friends.tell(player_no, msg_ok, keep=True)
        return True

    def _check_webhook_secret(self, request: web.Request) -> bool:
        expected = getattr(self.server, "webhook_secret", "") or ""
        provided = request.headers.get("X-Telegram-Bot-Api-Secret-Token", "")
        if not expected:
            return bool(auth.DEV_MODE)
        return hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))

    async def _answer_pre_checkout(self, query_id: str, ok: bool, error_message: str = "") -> None:
        if not auth.BOT_TOKEN:
            return
        body: Dict[str, Any] = {"pre_checkout_query_id": query_id, "ok": ok}
        if not ok and error_message:
            body["error_message"] = error_message[:120]
        try:
            async with ClientSession(timeout=ClientTimeout(total=8)) as http:
                async with http.post(f"https://api.telegram.org/bot{auth.BOT_TOKEN}/answerPreCheckoutQuery", json=body) as r:
                    if r.status != 200:
                        logger.warning("answerPreCheckoutQuery failed: %s", r.status)
        except Exception as exc:
            logger.warning("answerPreCheckoutQuery error: %s", type(exc).__name__)

    async def handle_webhook(self, request: web.Request) -> web.Response:
        if not self._check_webhook_secret(request):
            return web.json_response({"error": "Forbidden"}, status=403)
        try:
            update = await request.json()
        except Exception:
            return web.json_response({"error": "Invalid JSON"}, status=400)
        if not isinstance(update, dict):
            return web.json_response({"error": "Invalid payload"}, status=400)

        pcq = update.get("pre_checkout_query")
        if isinstance(pcq, dict):
            qid = str(pcq.get("id") or "")
            order_id = str(pcq.get("invoice_payload") or "")
            currency = str(pcq.get("currency") or "")
            amount = pcq.get("total_amount")
            from_id = (pcq.get("from") or {}).get("id")
            order = self.db.get_stars_order(order_id) if order_id else None
            valid = bool(
                order
                and order["status"] == "pending"
                and currency == "XTR"
                and isinstance(amount, int) and not isinstance(amount, bool) and amount == order["stars"]
                and isinstance(from_id, int) and not isinstance(from_id, bool) and from_id == order["telegram_id"]
                and self.enabled and self.can_buy(int(order["player_no"]), str(order["sku"]))      # several bills may be open at once
            )
            await self._answer_pre_checkout(qid, valid, "" if valid else "Order invalid or already paid")
            return web.json_response({"ok": True, "answered": valid})

        msg = update.get("message")
        sp = msg.get("successful_payment") if isinstance(msg, dict) else None
        back = msg.get("refunded_payment") if isinstance(msg, dict) else None
        if isinstance(back, dict):
            order = self.db.stars_order_by_charge(str(back.get("telegram_payment_charge_id") or ""))
            if order and self.db.set_stars_status(order["order_id"], ("paid", "done"), "refunded"):
                logger.warning("Order %s is refunded", order["order_id"])
                if ((self.by_sku.get(str(order["sku"])) or {}).get("grants") or {}).get("supporter"):
                    self.db.set_supporter(int(order["player_no"]), False)      # the badge goes back with the money
            return web.json_response({"ok": True})
        if isinstance(sp, dict):
            order_id = str(sp.get("invoice_payload") or "")
            currency = str(sp.get("currency") or "")
            amount = sp.get("total_amount")
            charge_id = str(sp.get("telegram_payment_charge_id") or "")
            from_id = (msg.get("from") or {}).get("id")
            order = self.db.get_stars_order(order_id) if order_id else None
            if (
                not order
                or currency != "XTR"
                or not charge_id
                or not isinstance(amount, int) or isinstance(amount, bool) or amount != order["stars"]
                or (isinstance(from_id, int) and not isinstance(from_id, bool) and from_id != order["telegram_id"])
            ):
                return web.json_response({"ok": False, "error": "Payment mismatch"}, status=400)
            fulfilled, _ = self.fulfill_order(order_id, charge_id)
            return web.json_response({"ok": True, "fulfilled": fulfilled})

        reply = self._start_reply(request, msg if isinstance(msg, dict) else None)
        if reply is not None:
            return web.json_response(reply)
        return web.json_response({"ok": True})

    def _allow_start(self, chat_id: int) -> bool:
        now = time.monotonic()
        last = self._start_seen.get(chat_id, 0.0)
        if now - last < START_COOLDOWN:
            return False
        self._start_seen[chat_id] = now
        if len(self._start_seen) > 4000:
            cutoff = now - 60.0
            self._start_seen = {k: v for k, v in self._start_seen.items() if v >= cutoff}
        return True

    def _start_reply(self, request: web.Request, msg: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        """Private-chat /start: greet and open the Mini App. Other chats and messages stay silent."""
        if not isinstance(msg, dict):
            return None
        chat = msg.get("chat") if isinstance(msg.get("chat"), dict) else {}
        if str(chat.get("type") or "") != "private":
            return None
        payload = start_payload_of(msg.get("text"))
        if payload is None:
            return None
        chat_id = _int_id(chat.get("id"))
        if chat_id is None:
            return None
        if not self._allow_start(chat_id):
            return None
        base = public_webapp_url(request)
        if not base:
            logger.warning("Mini App URL is not configured: /start cannot open the game")
            return None
        sender = msg.get("from") if isinstance(msg.get("from"), dict) else {}
        lang = bot_lang(sender.get("language_code") or chat.get("language_code"))
        names = (getattr(self.server, "city", None) or {}).get("name")
        text, button = start_greeting(lang, names if isinstance(names, dict) else None)
        url = webapp_url_with_start(base, payload)
        return {
            "method": "sendMessage",
            "chat_id": chat_id,
            "text": text,
            "reply_markup": {"inline_keyboard": [[{"text": button, "web_app": {"url": url}}]]},
        }
