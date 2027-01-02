"""Private-chat /start: greeting and Mini App web_app button. python tests/test_telegram_bot.py"""
from __future__ import annotations

import asyncio
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from types import SimpleNamespace
from typing import Any, Dict, Optional

import aiohttp

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACKEND = os.path.join(ROOT, "backend")
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

import stars

WEBHOOK_SECRET = "bot-start-wh-secret"
WEBAPP = "https://town.example"


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _req(headers: Optional[Dict[str, str]] = None, host: str = "127.0.0.1:8080", scheme: str = "http") -> Any:
    return SimpleNamespace(headers=headers or {}, host=host, scheme=scheme, secure=scheme == "https")


class TestStartHelpers(unittest.TestCase):
    def tearDown(self) -> None:
        for key in ("TELEGRAM_WEBAPP_URL", "PUBLIC_URL"):
            os.environ.pop(key, None)

    def test_start_command_and_payload(self) -> None:
        self.assertEqual(stars.start_payload_of("/start"), "")
        self.assertEqual(stars.start_payload_of("/start inv_42"), "inv_42")
        self.assertEqual(stars.start_payload_of("/start@myKharkiv_bot inv_42"), "inv_42")
        self.assertEqual(stars.start_payload_of("  /start  "), "")
        self.assertEqual(stars.start_payload_of("/start bad payload!"), "")
        self.assertIsNone(stars.start_payload_of("/help"))
        self.assertIsNone(stars.start_payload_of("hello"))
        self.assertIsNone(stars.start_payload_of(None))

    def test_webapp_url_from_config_then_request(self) -> None:
        os.environ["TELEGRAM_WEBAPP_URL"] = "https://game.example/app/"
        os.environ["PUBLIC_URL"] = "https://other.example"
        self.assertEqual(stars.public_webapp_url(_req()), "https://game.example/app")

        os.environ.pop("TELEGRAM_WEBAPP_URL")
        self.assertEqual(stars.public_webapp_url(_req()), "https://other.example")

        os.environ.pop("PUBLIC_URL")
        req = _req({"Host": "play.example", "X-Forwarded-Proto": "https"}, host="play.example")
        self.assertEqual(stars.public_webapp_url(req), "https://play.example")
        self.assertEqual(stars.webapp_url_with_start("https://play.example", "inv_7"), "https://play.example?startapp=inv_7")
        self.assertEqual(stars.clean_public_url("javascript:alert(1)"), "")
        self.assertEqual(stars.clean_public_url("https://user:pass@evil.example"), "")

    def test_greeting_follows_language_code(self) -> None:
        names = {"uk": "Мій Харків", "ru": "Мой Харьков", "en": "My Kharkiv"}
        uk, uk_btn = stars.start_greeting(stars.bot_lang(None), names)
        self.assertEqual(uk, "Вітаємо у «Мій Харків»! 🏙 Натисніть кнопку нижче, щоб відкрити 3D-місто прямо в Telegram.")
        self.assertEqual(uk_btn, "🏙 Відкрити «Мій Харків»")
        ru, ru_btn = stars.start_greeting(stars.bot_lang("ru-RU"), names)
        self.assertIn("Мой Харьков", ru)
        self.assertIn("Открыть", ru_btn)
        en, en_btn = stars.start_greeting(stars.bot_lang("en"), names)
        self.assertIn("My Kharkiv", en)
        self.assertIn("Open", en_btn)
        self.assertEqual(stars.bot_lang("de"), "uk")


class _Srv:
    def __init__(self, tmpdir: str, **extra_env: str) -> None:
        self.port = _free_port()
        self.base = f"http://127.0.0.1:{self.port}"
        env = os.environ.copy()
        env.update({
            "HOST": "127.0.0.1",
            "PORT": str(self.port),
            "TOWN_WORLD": "quarter",
            "TOWN_DB_PATH": os.path.join(tmpdir, "town.db"),
            "BACKUP_DIR": os.path.join(tmpdir, "backups"),
            "TELEGRAM_WEBHOOK_SECRET": WEBHOOK_SECRET,
            "DEV_MODE": "1",
            "TELEGRAM_BOT_TOKEN": "",
            "LOGINS_PER_MIN": "500",
            "REAL_WORLD_SYNC": "0",
        })
        env.pop("TELEGRAM_WEBAPP_URL", None)
        env.pop("PUBLIC_URL", None)
        env.update(extra_env)
        self.proc = subprocess.Popen(
            [sys.executable, os.path.join(BACKEND, "server.py")],
            cwd=BACKEND,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )

    async def ready(self, http: aiohttp.ClientSession, timeout: float = 20.0) -> None:
        end = time.time() + timeout
        while time.time() < end:
            if self.proc.poll() is not None:
                out = self.proc.stdout.read() if self.proc.stdout else ""
                raise RuntimeError(f"Server exited early ({self.proc.returncode}): {out[-1500:]}")
            try:
                async with http.get(self.base + "/api/health") as r:
                    if r.status == 200:
                        return
            except Exception:
                pass
            await asyncio.sleep(0.2)
        raise TimeoutError("Server did not start in time")

    def stop(self) -> str:
        out = ""
        if self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(timeout=5)
        if self.proc.stdout:
            out = self.proc.stdout.read()
        return out


def _start_update(chat_id: int = 4242, text: str = "/start", chat_type: str = "private", language_code: str = "uk") -> dict:
    return {
        "update_id": 1,
        "message": {
            "message_id": 1,
            "from": {"id": chat_id, "is_bot": False, "first_name": "Гравець", "language_code": language_code},
            "chat": {"id": chat_id, "type": chat_type, "first_name": "Гравець"},
            "text": text,
        },
    }


class TestStartWebhook(unittest.TestCase):
    def test_private_start_returns_web_app_button(self) -> None:
        asyncio.run(self._run())

    async def _run(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            srv = _Srv(tmp, TELEGRAM_WEBAPP_URL=WEBAPP)
            try:
                async with aiohttp.ClientSession(trust_env=False) as http:
                    await srv.ready(http)
                    hdr = {"X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET}

                    async with http.post(srv.base + "/api/telegram/webhook", json=_start_update()) as r:
                        self.assertEqual(r.status, 403)

                    async with http.post(srv.base + "/api/telegram/webhook", headers=hdr, json=_start_update()) as r:
                        self.assertEqual(r.status, 200)
                        body = await r.json()
                    self.assertEqual(body["method"], "sendMessage")
                    self.assertEqual(body["chat_id"], 4242)
                    self.assertEqual(body["text"], "Вітаємо у «Мій Харків»! 🏙 Натисніть кнопку нижче, щоб відкрити 3D-місто прямо в Telegram.")
                    btn = body["reply_markup"]["inline_keyboard"][0][0]
                    self.assertEqual(btn["text"], "🏙 Відкрити «Мій Харків»")
                    self.assertEqual(btn["web_app"]["url"], WEBAPP)

                    async with http.post(srv.base + "/api/telegram/webhook", headers=hdr, json=_start_update(chat_id=4243, text="/start inv_42", language_code="ru")) as r:
                        deep = await r.json()
                    self.assertEqual(deep["method"], "sendMessage")
                    self.assertIn("Мой Харьков", deep["text"])
                    self.assertEqual(deep["reply_markup"]["inline_keyboard"][0][0]["web_app"]["url"], WEBAPP + "?startapp=inv_42")

                    async with http.post(srv.base + "/api/telegram/webhook", headers=hdr, json=_start_update(chat_id=4244, language_code="en")) as r:
                        en = await r.json()
                    self.assertIn("My Kharkiv", en["text"])
                    self.assertIn("web_app", en["reply_markup"]["inline_keyboard"][0][0])

                    async with http.post(srv.base + "/api/telegram/webhook", headers=hdr, json=_start_update(chat_id=4245, chat_type="group")) as r:
                        group = await r.json()
                    self.assertEqual(group, {"ok": True})

                    async with http.post(srv.base + "/api/telegram/webhook", headers=hdr, json=_start_update(chat_id=4246, text="привіт")) as r:
                        other = await r.json()
                    self.assertEqual(other, {"ok": True})

                    async with http.post(srv.base + "/api/telegram/webhook", headers=hdr, json=_start_update(chat_id=4242)) as r:
                        again = await r.json()
                    self.assertEqual(again, {"ok": True})

                    async with http.post(srv.base + "/api/telegram/webhook", headers=hdr, json={
                        "pre_checkout_query": {"id": "q-keep", "from": {"id": 1}, "currency": "XTR", "total_amount": 1, "invoice_payload": "missing"}
                    }) as r:
                        pay = await r.json()
                    self.assertEqual(r.status, 200)
                    self.assertIn("answered", pay)
            finally:
                log = srv.stop()
            self.assertNotIn("TEST-invented-token", log)
            self.assertNotIn(WEBHOOK_SECRET, log)

    def test_host_fallback_when_public_url_unset(self) -> None:
        asyncio.run(self._run_fallback())

    async def _run_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            srv = _Srv(tmp)
            try:
                async with aiohttp.ClientSession(trust_env=False) as http:
                    await srv.ready(http)
                    hdr = {
                        "X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET,
                        "Host": f"127.0.0.1:{srv.port}",
                        "X-Forwarded-Proto": "https",
                    }
                    async with http.post(srv.base + "/api/telegram/webhook", headers=hdr, json=_start_update(chat_id=5252)) as r:
                        self.assertEqual(r.status, 200)
                        body = await r.json()
                    self.assertEqual(body["method"], "sendMessage")
                    self.assertEqual(body["reply_markup"]["inline_keyboard"][0][0]["web_app"]["url"], f"https://127.0.0.1:{srv.port}")
            finally:
                srv.stop()


if __name__ == "__main__":
    unittest.main(verbosity=2)
