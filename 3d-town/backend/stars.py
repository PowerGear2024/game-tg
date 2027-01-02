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
from typing import Any, Dict, List, Optional, Tuple

from aiohttp import ClientSession, ClientTimeout, web

import auth
from i18n import normalize_lang

logger = logging.getLogger("stars")
SHARED_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "shared")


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

    @property
    def enabled(self) -> bool:
        return bool(auth.BOT_TOKEN or auth.DEV_MODE)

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
            return False, None
        player_no = int(paid["player_no"])
        sku = str(paid["sku"])
        item = self.by_sku.get(sku)
        if not item:
            logger.error("Paid order %s has unknown sku %r", order_id, sku)
            return False, paid
        grants = item.get("grants") or {}
        who = f"p:{player_no}"
        sim = getattr(self.server, "sim", None)
        goods = getattr(sim, "goods", None) if sim else None
        for gid in grants.get("goods", ()):
            if goods is not None:
                goods._give(who, str(gid), 1)
            if sim is not None:
                sim.bus.emit("good_bought", who=who, id=str(gid), n=1, price=0)
        supporter = bool(grants.get("supporter"))
        if supporter:
            self.db.set_supporter(player_no, True)
            s = self.server.sessions.get(player_no)
            if s is not None:
                s.user["supporter"] = True

        lang = self.server.user_langs.get(int(paid["telegram_id"]), "uk")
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
        return True, paid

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

    async def _send_start_webapp(self, chat_id: int, start_arg: str = "") -> None:
        url = os.environ.get("TELEGRAM_WEBAPP_URL", "").strip()
        if not auth.BOT_TOKEN or not url.startswith("https://"):
            return
        if re.fullmatch(r"inv_\d{1,9}", start_arg or ""):
            sep = "&" if "?" in url else "?"
            url = f"{url}{sep}startapp={start_arg}"
        body: Dict[str, Any] = {
            "chat_id": chat_id,
            "text": "Вітаємо у «Мій Харків»! 🏙\nНатисніть кнопку нижче, щоб відкрити 3D-місто прямо в Telegram.",
            "reply_markup": {
                "inline_keyboard": [[{
                    "text": "🏙 Відкрити «Мій Харків»",
                    "web_app": {"url": url},
                }]]
            },
        }
        try:
            async with ClientSession(timeout=ClientTimeout(total=8)) as http:
                async with http.post(f"https://api.telegram.org/bot{auth.BOT_TOKEN}/sendMessage", json=body) as r:
                    if r.status != 200:
                        logger.warning("sendMessage /start failed: %s", r.status)
        except Exception as exc:
            logger.warning("sendMessage /start error: %s", type(exc).__name__)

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
            )
            await self._answer_pre_checkout(qid, valid, "" if valid else "Order invalid or already paid")
            return web.json_response({"ok": True, "answered": valid})

        msg = update.get("message")
        sp = msg.get("successful_payment") if isinstance(msg, dict) else None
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

        if isinstance(msg, dict) and isinstance(msg.get("text"), str):
            text = msg["text"].strip()
            if text.startswith("/start"):
                parts = text.split(maxsplit=1)
                start_arg = parts[1].strip() if len(parts) > 1 else ""
                chat_id = (msg.get("chat") or {}).get("id")
                if isinstance(chat_id, int) and not isinstance(chat_id, bool):
                    await self._send_start_webapp(chat_id, start_arg)
                    return web.json_response({"ok": True, "started": True})

        return web.json_response({"ok": True})
