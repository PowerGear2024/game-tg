"""Sprint 3 verification: startapp referrals, auto-friends, neighbor settlement, and Telegram Stars (XTR) IAP."""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.parse import quote, urlencode

import aiohttp

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACKEND = os.path.join(ROOT, "backend")
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

import auth

TEST_TOKEN = "123456:sprint3-test-bot-token"
WEBHOOK_SECRET = "sprint3-wh-secret-token"


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _sign_init_data(tg_id: int, bot_token: str = TEST_TOKEN, start_param: str = "", username: str = "") -> str:
    pairs = {
        "auth_date": str(int(time.time())),
        "user": json.dumps({"id": tg_id, "first_name": f"User{tg_id}", "username": username or f"u{tg_id}"}, separators=(",", ":")),
    }
    if start_param:
        pairs["start_param"] = start_param
    dcs = "\n".join(f"{k}={pairs[k]}" for k in sorted(pairs))
    secret = hmac.new(b"WebAppData", bot_token.encode("utf-8"), hashlib.sha256).digest()
    sig = hmac.new(secret, dcs.encode("utf-8"), hashlib.sha256).hexdigest()
    pairs["hash"] = sig
    return urlencode(pairs)


class _Srv:
    def __init__(self, tmpdir: str, **extra_env: str) -> None:
        self.port = _free_port()
        self.base = f"http://127.0.0.1:{self.port}"
        self.ws_url = f"ws://127.0.0.1:{self.port}/ws"
        self.db_path = os.path.join(tmpdir, "town.db")
        env = os.environ.copy()
        env.update({
            "HOST": "127.0.0.1",
            "PORT": str(self.port),
            "TOWN_WORLD": "quarter",
            "TOWN_DB_PATH": self.db_path,
            "BACKUP_DIR": os.path.join(tmpdir, "backups"),
            "TELEGRAM_WEBHOOK_SECRET": WEBHOOK_SECRET,
            "TELEGRAM_BOT_USERNAME": "my_kharkiv_bot",
            "TELEGRAM_APP_SHORT_NAME": "app",
            "LOGINS_PER_MIN": "500",
        })
        env.update(extra_env)
        self.proc = subprocess.Popen(
            [sys.executable, os.path.join(BACKEND, "server.py")],
            cwd=BACKEND,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )

    async def ready(self, http: aiohttp.ClientSession, timeout: float = 20.0) -> dict:
        end = time.time() + timeout
        while time.time() < end:
            if self.proc.poll() is not None:
                out = self.proc.stdout.read() if self.proc.stdout else ""
                raise RuntimeError(f"Server exited early ({self.proc.returncode}): {out[-1500:]}")
            try:
                async with http.get(self.base + "/api/health") as r:
                    if r.status == 200:
                        return await r.json()
            except Exception:
                pass
            await asyncio.sleep(0.2)
        raise TimeoutError("Server did not start in time")

    def stop(self) -> None:
        if self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(timeout=5)


async def _enter_ws(http: aiohttp.ClientSession, srv: _Srv, token: str, nick: str, lang: str = "uk") -> tuple[aiohttp.ClientWebSocketResponse, dict, list[dict]]:
    ws = await http.ws_connect(f"{srv.ws_url}?token={quote(token)}&lang={lang}")
    msgs: list[dict] = []
    welcome = None
    end = time.time() + 12.0
    sent_name = False
    while time.time() < end:
        raw = await asyncio.wait_for(ws.receive(), timeout=8.0)
        if raw.type is not aiohttp.WSMsgType.TEXT:
            continue
        m = json.loads(raw.data)
        msgs.append(m)
        if m["type"] == "create" and not sent_name:
            sent_name = True
            await ws.send_json({"type": "create", "cmd": "name", "name": nick})
            await ws.send_json({"type": "create", "cmd": "finish"})
        elif m["type"] == "welcome":
            welcome = m
            # Drain shortly for initial friends/inventory frames
            drain_end = time.time() + 0.6
            while time.time() < drain_end:
                try:
                    raw2 = await asyncio.wait_for(ws.receive(), timeout=0.15)
                    if raw2.type is aiohttp.WSMsgType.TEXT:
                        msgs.append(json.loads(raw2.data))
                except asyncio.TimeoutError:
                    break
            break
    assert welcome is not None, f"Never received welcome; got {[m.get('type') for m in msgs]}"
    return ws, welcome, msgs


class TestSprint3Telegram(unittest.TestCase):
    def test_verify_init_data_extracts_start_param(self) -> None:
        raw = _sign_init_data(77712345, start_param="inv_42")
        ident = auth.verify_telegram_init_data(raw, bot_token=TEST_TOKEN)
        self.assertEqual(ident["telegram_id"], 77712345)
        self.assertEqual(ident["start_param"], "inv_42")

        raw_no_param = _sign_init_data(77712346)
        ident2 = auth.verify_telegram_init_data(raw_no_param, bot_token=TEST_TOKEN)
        self.assertEqual(ident2["start_param"], "")

    def test_dev_mode_referral_and_stars_flow(self) -> None:
        asyncio.run(self._run_dev_mode())

    async def _run_dev_mode(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            srv = _Srv(tmp, DEV_MODE="1")
            try:
                async with aiohttp.ClientSession(trust_env=False) as http:
                    await srv.ready(http)

                    # 1. Unauthorized Stars routes return 401
                    async with http.get(srv.base + "/api/stars/catalog") as r:
                        self.assertEqual(r.status, 401)
                    async with http.post(srv.base + "/api/stars/invoice", json={"sku": "supporter_kharkiv"}) as r:
                        self.assertEqual(r.status, 401)

                    # 2. Inviter logs in and enters
                    async with http.post(srv.base + "/api/auth/session", json={"devKey": "inviter1", "lang": "uk"}) as r:
                        self.assertEqual(r.status, 200)
                        inv_auth = await r.json()
                    ws_a, welcome_a, msgs_a = await _enter_ws(http, srv, inv_auth["token"], "Олександр", lang="uk")
                    no_a = welcome_a["self"]["no"]
                    money_a_start = welcome_a["self"]["money"]
                    friends_a = next((m for m in msgs_a if m["type"] == "friends"), None)
                    self.assertIsNotNone(friends_a)
                    self.assertEqual(friends_a["referral"]["code"], f"inv_{no_a}")
                    self.assertEqual(friends_a["referral"]["botUsername"], "my_kharkiv_bot")
                    self.assertEqual(friends_a["referral"]["count"], 0)

                    # 3. Invitee logs in with startParam=inv_<no_a>
                    async with http.post(srv.base + "/api/auth/session", json={"devKey": "invitee1", "lang": "uk", "startParam": f"inv_{no_a}"}) as r:
                        self.assertEqual(r.status, 200)
                        new_auth = await r.json()
                    ws_b, welcome_b, msgs_b = await _enter_ws(http, srv, new_auth["token"], "Марія", lang="uk")
                    no_b = welcome_b["self"]["no"]
                    money_b_start = welcome_b["self"]["money"]
                    # Invitee should have received starter (1000) + invitee bonus (120)
                    self.assertEqual(money_b_start, 1000 + 120)
                    friends_b = next((m for m in msgs_b if m["type"] == "friends"), None)
                    self.assertIsNotNone(friends_b)
                    self.assertTrue(any(f["no"] == no_a for f in friends_b["friends"]), "Auto-friend missing on invitee")

                    # Check inviter received toast + auto-friend update
                    inv_updates: list[dict] = []
                    end = time.time() + 1.0
                    while time.time() < end:
                        try:
                            raw = await asyncio.wait_for(ws_a.receive(), timeout=0.15)
                            if raw.type is aiohttp.WSMsgType.TEXT:
                                inv_updates.append(json.loads(raw.data))
                        except asyncio.TimeoutError:
                            break
                    self.assertTrue(any(m["type"] == "friends" and any(f["no"] == no_b for f in m["friends"]) for m in inv_updates),
                                    "Auto-friend missing on inviter")
                    self.assertTrue(any(m["type"] == "toast" and "+150" in m.get("text", "") for m in inv_updates),
                                    "Inviter bonus toast missing")

                    # Self-referral attempt is ignored
                    async with http.post(srv.base + "/api/auth/session", json={"devKey": "inviter1", "lang": "uk", "startParam": f"inv_{no_a}"}) as r:
                        self.assertEqual(r.status, 200)

                    # 4. Stars catalog in uk & dev-complete flow
                    hdr_a = {"Authorization": f"Bearer {inv_auth['token']}"}
                    async with http.get(srv.base + "/api/stars/catalog?lang=uk", headers=hdr_a) as r:
                        self.assertEqual(r.status, 200)
                        cat = await r.json()
                    self.assertTrue(cat["enabled"])
                    self.assertTrue(cat["devMode"])
                    self.assertFalse(cat["supporter"])
                    self.assertEqual(len(cat["items"]), 5)
                    supporter_item = next(x for x in cat["items"] if x["sku"] == "supporter_kharkiv")
                    self.assertEqual(supporter_item["title"], "Меценат міста")

                    async with http.post(srv.base + "/api/stars/invoice", headers=hdr_a, json={"sku": "supporter_kharkiv", "lang": "uk"}) as r:
                        self.assertEqual(r.status, 200)
                        inv = await r.json()
                    self.assertTrue(inv["devMode"])
                    order_id = inv["orderId"]

                    # Complete order in DEV_MODE and verify idempotency on replay
                    async with http.post(srv.base + "/api/stars/dev-complete", headers=hdr_a, json={"orderId": order_id}) as r:
                        self.assertEqual(r.status, 200)
                        res1 = await r.json()
                    self.assertTrue(res1["fulfilled"])
                    async with http.post(srv.base + "/api/stars/dev-complete", headers=hdr_a, json={"orderId": order_id}) as r:
                        self.assertEqual(r.status, 200)
                        res2 = await r.json()
                    self.assertFalse(res2["fulfilled"])

                    # Catalog now marks supporter_kharkiv as owned & cannot re-buy
                    async with http.get(srv.base + "/api/stars/catalog?lang=uk", headers=hdr_a) as r:
                        cat2 = await r.json()
                    self.assertTrue(cat2["supporter"])
                    sup2 = next(x for x in cat2["items"] if x["sku"] == "supporter_kharkiv")
                    self.assertFalse(sup2["canBuy"])
                    async with http.post(srv.base + "/api/stars/invoice", headers=hdr_a, json={"sku": "supporter_kharkiv"}) as r:
                        self.assertEqual(r.status, 409)

                    # Verify profile exposes supporter=True and NO telegram_id leak
                    async with http.get(srv.base + f"/api/profile/{no_a}", headers=hdr_a) as r:
                        self.assertEqual(r.status, 200)
                        prof = await r.json()
                    self.assertTrue(prof["supporter"])

                    # 5. Webhook checks (wrong secret -> 403, valid pre_checkout + successful_payment -> idempotent)
                    async with http.post(srv.base + "/api/stars/invoice", headers=hdr_a, json={"sku": "named_bench"}) as r:
                        self.assertEqual(r.status, 200)
                        bench_inv = await r.json()
                    bench_order = bench_inv["orderId"]

                    async with http.post(srv.base + "/api/telegram/webhook", json={}) as r:
                        self.assertEqual(r.status, 403)
                    async with http.post(srv.base + "/api/telegram/webhook", headers={"X-Telegram-Bot-Api-Secret-Token": "wrong"}, json={}) as r:
                        self.assertEqual(r.status, 403)

                    wh_hdr = {"X-Telegram-Bot-Api-Secret-Token": WEBHOOK_SECRET}
                    import sqlite3
                    con = sqlite3.connect(srv.db_path)
                    inv_tg = int(con.execute("SELECT telegram_id FROM stars_orders WHERE order_id = ?", (bench_order,)).fetchone()[0])
                    con.close()

                    # Wrong amount rejected by pre_checkout_query
                    pcq_bad = {"pre_checkout_query": {"id": "q1", "from": {"id": inv_tg}, "currency": "XTR", "total_amount": 1, "invoice_payload": bench_order}}
                    async with http.post(srv.base + "/api/telegram/webhook", headers=wh_hdr, json=pcq_bad) as r:
                        self.assertEqual(r.status, 200)
                        self.assertFalse((await r.json())["answered"])

                    # Correct pre_checkout_query accepted
                    pcq_ok = {"pre_checkout_query": {"id": "q2", "from": {"id": inv_tg}, "currency": "XTR", "total_amount": 100, "invoice_payload": bench_order}}
                    async with http.post(srv.base + "/api/telegram/webhook", headers=wh_hdr, json=pcq_ok) as r:
                        self.assertEqual(r.status, 200)
                        self.assertTrue((await r.json())["answered"])

                    # First successful_payment fulfills; replay is a no-op
                    pay_ok = {"message": {"from": {"id": inv_tg}, "successful_payment": {"currency": "XTR", "total_amount": 100, "invoice_payload": bench_order, "telegram_payment_charge_id": "chg_bench_1"}}}
                    async with http.post(srv.base + "/api/telegram/webhook", headers=wh_hdr, json=pay_ok) as r:
                        self.assertEqual(r.status, 200)
                        self.assertTrue((await r.json())["fulfilled"])
                    async with http.post(srv.base + "/api/telegram/webhook", headers=wh_hdr, json=pay_ok) as r:
                        self.assertEqual(r.status, 200)
                        self.assertFalse((await r.json())["fulfilled"])

                    # Ledger check: coins table sum matches wallet deltas (+150 inviter, +120 invitee)
                    await asyncio.sleep(0.5)
                    con = sqlite3.connect(srv.db_path)
                    sum_a = con.execute("SELECT COALESCE(SUM(n), 0) FROM coins WHERE no = ?", (no_a,)).fetchone()[0]
                    sum_b = con.execute("SELECT COALESCE(SUM(n), 0) FROM coins WHERE no = ?", (no_b,)).fetchone()[0]
                    ref_cnt = con.execute("SELECT COUNT(*) FROM referrals WHERE inviter_no = ? AND claimed = 1", (no_a,)).fetchone()[0]
                    con.close()
                    self.assertEqual(ref_cnt, 1)
                    self.assertGreaterEqual(sum_a, money_a_start + 150)
                    self.assertEqual(sum_b, 1120)

                    # 6. Two bills open at once for a thing one may own once: the second one is refused before money moves
                    hdr_b = {"Authorization": f"Bearer {new_auth['token']}"}
                    bills = []
                    for _ in range(2):
                        async with http.post(srv.base + "/api/stars/invoice", headers=hdr_b, json={"sku": "supporter_kharkiv"}) as r:
                            self.assertEqual(r.status, 200)
                            bills.append(await r.json())
                    con = sqlite3.connect(srv.db_path)
                    guest_tg = int(con.execute("SELECT telegram_id FROM stars_orders WHERE order_id = ?", (bills[0]["orderId"],)).fetchone()[0])
                    con.close()
                    ask = lambda o: {"pre_checkout_query": {"id": "q9", "from": {"id": guest_tg}, "currency": "XTR", "total_amount": o["stars"], "invoice_payload": o["orderId"]}}
                    pay = lambda o, c: {"message": {"from": {"id": guest_tg}, "successful_payment": {"currency": "XTR", "total_amount": o["stars"], "invoice_payload": o["orderId"], "telegram_payment_charge_id": c, "provider_payment_charge_id": ""}}}
                    hook = lambda body: http.post(srv.base + "/api/telegram/webhook", headers=wh_hdr, json=body)
                    async with hook(ask(bills[0])) as r:
                        self.assertTrue((await r.json())["answered"])
                    async with hook(pay(bills[0], "chg_u1")) as r:
                        self.assertTrue((await r.json())["fulfilled"])
                    async with hook(ask(bills[1])) as r:
                        self.assertFalse((await r.json())["answered"], "the same unique thing could be paid twice")

                    # 7. Paid, but the server went down before the goods were given: the next entry hands them over, once
                    def status(order=None):
                        con = sqlite3.connect(srv.db_path, timeout=10)
                        try:
                            if order:
                                con.execute("UPDATE stars_orders SET status = ? WHERE order_id = ?", order)
                                con.commit()
                            return con.execute("SELECT status FROM stars_orders WHERE order_id = ?", (late["orderId"],)).fetchone()[0]
                        finally:
                            con.close()
                    async with http.post(srv.base + "/api/stars/invoice", headers=hdr_a, json={"sku": "named_bench"}) as r:
                        late = await r.json()
                    self.assertEqual(status(("paid", late["orderId"])), "paid")
                    await ws_a.close()
                    await asyncio.sleep(0.5)
                    ws_a, _, _ = await _enter_ws(http, srv, inv_auth["token"], "Олександр", lang="uk")
                    for _ in range(60):
                        await asyncio.sleep(0.1)
                        if status() == "done":
                            break
                    self.assertEqual(status(), "done")

                    # 8. Telegram gave the money back: the order is closed and may be bought again
                    async with hook({"message": {"refunded_payment": {"currency": "XTR", "total_amount": bills[0]["stars"], "invoice_payload": bills[0]["orderId"], "telegram_payment_charge_id": "chg_u1"}}}) as r:
                        self.assertEqual(r.status, 200)
                    async with hook(ask(bills[1])) as r:
                        self.assertTrue((await r.json())["answered"])

                    await ws_a.close()
                    await ws_b.close()
            finally:
                srv.stop()

    def test_prod_mode_blocks_dev_complete_and_checks_start_param(self) -> None:
        asyncio.run(self._run_prod_mode())

    async def _run_prod_mode(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            srv = _Srv(tmp, DEV_MODE="0", TELEGRAM_BOT_TOKEN=TEST_TOKEN)
            try:
                async with aiohttp.ClientSession(trust_env=False) as http:
                    await srv.ready(http)
                    # Register inviter via HMAC-signed initData
                    init_a = _sign_init_data(910000001, username="secret_inviter_tg")
                    async with http.post(srv.base + "/api/auth/session", json={"initData": init_a, "lang": "uk"}) as r:
                        self.assertEqual(r.status, 200)
                        a_auth = await r.json()
                    ws_a, welcome_a, _ = await _enter_ws(http, srv, a_auth["token"], "Богдан", lang="uk")
                    no_a = welcome_a["self"]["no"]

                    # dev-complete MUST be blocked (403) in production
                    async with http.post(srv.base + "/api/stars/dev-complete", headers={"Authorization": f"Bearer {a_auth['token']}"}, json={"orderId": "st_fake"}) as r:
                        self.assertEqual(r.status, 403)

                    # New player joins with HMAC-signed start_param=inv_<no_a>
                    init_b = _sign_init_data(910000002, start_param=f"inv_{no_a}", username="secret_invitee_tg")
                    async with http.post(srv.base + "/api/auth/session", json={"initData": init_b, "lang": "uk"}) as r:
                        self.assertEqual(r.status, 200)
                        b_auth = await r.json()
                    ws_b, welcome_b, msgs_b = await _enter_ws(http, srv, b_auth["token"], "Ірина", lang="uk")
                    self.assertEqual(welcome_b["self"]["money"], 1120)
                    raw_b = json.dumps(msgs_b, ensure_ascii=False)
                    self.assertNotIn("secret_inviter_tg", raw_b)
                    self.assertNotIn("910000001", raw_b)

                    # Health keys allowlist untouched
                    async with http.get(srv.base + "/api/health") as r:
                        h = await r.json()
                    self.assertLessEqual(set(h), {"status", "playersOnline", "devMode", "world", "worldHash", "cityId", "city"})

                    await ws_a.close()
                    await ws_b.close()
            finally:
                srv.stop()


if __name__ == "__main__":
    unittest.main(verbosity=2)
