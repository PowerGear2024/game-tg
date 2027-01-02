"""Sprint 2 verification: multi-city city_id config, backend i18n, 60-day campaign overlays, and frontend i18n key parity."""
from __future__ import annotations

import asyncio
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
import unittest

import aiohttp

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACKEND = os.path.join(ROOT, "backend")
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)

import i18n
from accounts import Names
from sim.campaign import Campaign


def _placeholders(text: str) -> set[str]:
    return set(re.findall(r"\{[a-zA-Z0-9_:]+\}", text or ""))


class TestCityAndI18n(unittest.TestCase):
    def test_city_config_default_and_override(self) -> None:
        old = {k: os.environ.get(k) for k in ("CITY_ID", "CITY_NAME_UK", "CITY_NAME_RU", "CITY_NAME_EN")}
        try:
            for k in old:
                os.environ.pop(k, None)
            cfg = i18n.get_city_config()
            self.assertEqual(cfg["id"], "kharkiv")
            self.assertEqual(cfg["name"]["uk"], "Мій Харків")
            self.assertEqual(cfg["name"]["ru"], "Мой Харьков")
            self.assertEqual(cfg["name"]["en"], "My Kharkiv")
            self.assertEqual(cfg["spawn"], {"x": 470, "z": -72})
            self.assertTrue(cfg["world"]["osmOverlay"])
            self.assertEqual(cfg["assets"]["transit"], "/shared/kharkiv_transit.json")

            os.environ["CITY_ID"] = "kyiv"
            cfg_kyiv = i18n.get_city_config()
            self.assertEqual(cfg_kyiv["id"], "kyiv")
            self.assertEqual(cfg_kyiv["name"]["uk"], "Мій Київ")
            self.assertNotIn("world", cfg_kyiv)

            os.environ["CITY_ID"] = "lviv"
            cfg2 = i18n.get_city_config()
            self.assertEqual(cfg2["id"], "lviv")
            self.assertEqual(cfg2["name"]["uk"], "Мій Львів")

            os.environ["CITY_ID"] = "poltava"
            os.environ["CITY_NAME_UK"] = "Моя Полтава"
            os.environ["CITY_NAME_EN"] = "My Poltava"
            cfg3 = i18n.get_city_config()
            self.assertEqual(cfg3["id"], "poltava")
            self.assertEqual(cfg3["name"]["uk"], "Моя Полтава")
            self.assertEqual(cfg3["name"]["en"], "My Poltava")
        finally:
            for k, v in old.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

    def test_normalize_lang_and_sys_messages(self) -> None:
        self.assertEqual(i18n.normalize_lang("uk-UA"), "uk")
        self.assertEqual(i18n.normalize_lang("EN"), "en")
        self.assertEqual(i18n.normalize_lang("ru_RU"), "ru")
        self.assertEqual(i18n.normalize_lang("fr", default="uk"), "uk")
        self.assertEqual(i18n.normalize_lang(None, default="ru"), "ru")

        names = Names(["Анна"])
        self.assertIn("щонайменше", names.problem("а", lang="uk"))
        self.assertIn("хотя бы", names.problem("а", lang="ru"))
        self.assertIn("at least", names.problem("a", lang="en"))

        self.assertEqual(i18n.tr_toast("Подойдите ближе", "uk"), "Підійдіть ближче")
        self.assertEqual(i18n.tr_toast("Подойдите ближе", "en"), "Move closer")
        self.assertEqual(i18n.tr_toast("Подойдите ближе", "ru"), "Подойдите ближе")
        self.assertEqual(i18n.tr_toast("Куплено: Хлеб · 25 монет", "uk"), "Куплено: Хлеб · 25 монет")
        self.assertEqual(i18n.tr_toast("Продано: Хлеб · 25 монет", "en"), "Sold: Хлеб · 25 coins")

    def test_campaign_uk_and_en_overlays_integrity(self) -> None:
        with open(os.path.join(ROOT, "shared", "campaign.json"), encoding="utf-8") as f:
            src = json.load(f)
        with open(os.path.join(ROOT, "shared", "i18n", "campaign_uk.json"), encoding="utf-8") as f:
            uk = json.load(f)
        with open(os.path.join(ROOT, "shared", "i18n", "campaign_en.json"), encoding="utf-8") as f:
            en = json.load(f)

        # Full Ukrainian coverage
        self.assertEqual(len(uk["days"]), 60)
        for d in src["days"]:
            ds = str(d["day"])
            self.assertIn(ds, uk["days"], f"Missing day {ds} in campaign_uk.json")
            self.assertEqual(_placeholders(d["story"]), _placeholders(uk["days"][ds]["story"]), f"Placeholder mismatch story day {ds}")
            for u in d.get("unlocks", []):
                self.assertIn(u["id"], uk["unlocks"])

        for ch in src["chapters"]:
            self.assertIn(str(ch["id"]), uk["chapters"])
            self.assertIn(str(ch["id"]), en["chapters"])
        for pg in src["pages"]:
            self.assertIn(pg["id"], uk["pages"])
            self.assertIn(pg["id"], en["pages"])
        for fin in src["finales"]:
            self.assertIn(fin["id"], uk["finales"])
            self.assertEqual(_placeholders(fin["text"]), _placeholders(uk["finales"][fin["id"]]["text"]))
            self.assertIn(fin["id"], en["finales"])
            self.assertEqual(_placeholders(fin["text"]), _placeholders(en["finales"][fin["id"]]["text"]))
        for idx, arr in enumerate(src["arrival"]):
            self.assertEqual(_placeholders(arr["text"]), _placeholders(uk["arrival"][idx]["text"]))
            self.assertEqual(_placeholders(arr["text"]), _placeholders(en["arrival"][idx]["text"]))
        for g in src["weekly"]["goals"]:
            self.assertIn(g["id"], uk["weekly"]["goals"])
            self.assertIn(g["id"], en["weekly"]["goals"])
        for t in src["holiday"]["tasks"]:
            self.assertIn(t["id"], uk["holiday"]["tasks"])
            self.assertEqual(_placeholders(t["hint"]), _placeholders(uk["holiday"]["tasks"][t["id"]]["hint"]))
            self.assertIn(t["id"], en["holiday"]["tasks"])

    def test_campaign_payload_switching_without_mutation(self) -> None:
        class _Bus:
            def on(self, *_a, **_kw): pass
            def emit(self, *_a, **_kw): pass
            def push(self, *_a, **_kw): pass

        class _Homes:
            buildings = {"h1": {"x": 0.0, "z": 0.0}}
            residents = {}
            npc_home = {}
            def assign(self, _p, _n=None): return {"building": "h1", "bed": "b1", "chest": {"money": 0, "items": {}}}
            def wake_at_home(self, _p): return {"pos": [0.0, 0.0, 0.0], "rot": 0.0}
            def address_of(self, _p): return "вул. Сумська, 1"
            def name_of(self, _p): return "Тарас"
            def home_of(self, _p): return None
            def place_of(self, _p): return "h1"

        class _Sim:
            bus = _Bus()
            homes = _Homes()
            vitals = None
            world = {"pois": [], "buildings": []}

        camp = Campaign(_Sim())
        base_title = camp.days[1]["title"]
        ru_p = camp.payload("p:1", lang="ru")
        uk_p = camp.payload("p:1", lang="uk")
        en_p = camp.payload("p:1", lang="en")
        self.assertEqual(ru_p["title"], "Ключ от квартиры")
        self.assertEqual(uk_p["title"], "Ключ від квартири")
        self.assertEqual(en_p["title"], "Apartment Key")
        self.assertEqual(ru_p["chapterTitle"], "Новосёл")
        self.assertEqual(uk_p["chapterTitle"], "Новосел")
        self.assertEqual(en_p["chapterTitle"], "Newcomer")
        # Source data was NOT mutated
        self.assertEqual(camp.days[1]["title"], base_title)

        arr_uk = camp.arrive("p:2", "Тарас", lang="uk")
        self.assertIn("ласкаво просимо", arr_uk["scene"][0]["text"].lower())

    def test_frontend_i18n_node_safe_and_key_parity(self) -> None:
        script = r"""
import assert from 'node:assert/strict';
import { getLang, setLang, t, cityName } from './frontend/js/i18n.js';
import UK from './frontend/js/i18n/uk.js';
import RU from './frontend/js/i18n/ru.js';
import EN from './frontend/js/i18n/en.js';

const keysOf = (o) => Object.keys(o).filter((k) => k !== '_phrases').sort();
const ukK = keysOf(UK), ruK = keysOf(RU), enK = keysOf(EN);
assert.deepEqual(ruK, ukK, 'ru.js keys mismatch uk.js');
assert.deepEqual(enK, ukK, 'en.js keys mismatch uk.js');

assert.equal(getLang(), 'uk', 'default frontend lang must be uk');
assert.equal(t('app.title'), 'Мій Харків');
setLang('en');
assert.equal(t('app.title'), 'My Kharkiv');
assert.equal(cityName({ id: 'kharkiv', name: { uk: 'Мій Харків', en: 'My Kharkiv' } }), 'My Kharkiv');
setLang('ru');
assert.equal(t('app.title'), 'Мой Харьков');
setLang('uk');
console.log('FRONTEND_I18N_OK', ukK.length);
"""
        res = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, msg=res.stdout + "\n" + res.stderr)
        self.assertIn("FRONTEND_I18N_OK", res.stdout)

    def test_live_ws_language_switching_and_city_id(self) -> None:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]

        async def _run() -> None:
            base = f"http://127.0.0.1:{port}"
            ws_base = f"ws://127.0.0.1:{port}"
            with tempfile.TemporaryDirectory() as tmp:
                env = {
                    **os.environ,
                    "DEV_MODE": "1",
                    "TOWN_WORLD": "quarter",
                    "TOWN_DB_PATH": os.path.join(tmp, "ws_i18n.db"),
                    "BACKUP_DIR": os.path.join(tmp, "bak"),
                    "PORT": str(port),
                    "CITY_ID": "kharkiv",
                }
                proc = subprocess.Popen(
                    [sys.executable, os.path.join(BACKEND, "server.py")],
                    env=env,
                    cwd=BACKEND,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                )
                try:
                    async with aiohttp.ClientSession(trust_env=False) as http:
                        health = None
                        for _ in range(60):
                            try:
                                async with http.get(f"{base}/api/health", timeout=aiohttp.ClientTimeout(total=2)) as r:
                                    if r.status == 200:
                                        health = await r.json()
                                        break
                            except Exception:
                                await asyncio.sleep(0.25)
                        self.assertIsNotNone(health, "server did not start")
                        self.assertEqual(health["cityId"], "kharkiv")
                        self.assertEqual(health["city"]["name"]["uk"], "Мій Харків")

                        async with http.post(f"{base}/api/auth/session", json={"devKey": "ws_lang_u1", "lang": "uk"}) as r:
                            self.assertEqual(r.status, 200)
                            auth_uk = await r.json()
                        self.assertEqual(auth_uk["cityId"], "kharkiv")
                        self.assertEqual(auth_uk["lang"], "uk")

                        async with http.post(f"{base}/api/auth/session", json={"devKey": "ws_lang_legacy"}) as r:
                            self.assertEqual(r.status, 200)
                            auth_legacy = await r.json()
                        self.assertEqual(auth_legacy["lang"], "ru")

                        async def recv_type(ws, want: str, timeout: float = 10.0):
                            end = time.monotonic() + timeout
                            while time.monotonic() < end:
                                msg = await ws.receive_json(timeout=max(0.5, end - time.monotonic()))
                                if msg.get("type") == want:
                                    return msg
                            raise AssertionError(f"timed out waiting for message type={want!r}")

                        async with http.ws_connect(f"{ws_base}/ws?token={auth_uk['token']}&lang=uk") as ws:
                            create = await recv_type(ws, "create")
                            self.assertEqual(create["cityId"], "kharkiv")
                            await ws.send_json({"type": "create", "cmd": "name", "name": "ТарасТест"})
                            await recv_type(ws, "create")
                            await ws.send_json({"type": "create", "cmd": "finish"})
                            welcome = await recv_type(ws, "welcome")
                            self.assertEqual(welcome["cityId"], "kharkiv")
                            self.assertEqual(welcome["lang"], "uk")
                            self.assertEqual(welcome["campaign"]["title"], "Ключ від квартири")

                            await ws.send_json({"type": "lang", "lang": "en"})
                            ack_en = await recv_type(ws, "lang")
                            self.assertEqual(ack_en["lang"], "en")
                            camp_en = await recv_type(ws, "campaign")
                            self.assertEqual(camp_en["title"], "Apartment Key")

                            await ws.send_json({"type": "lang", "lang": "ru"})
                            ack_ru = await recv_type(ws, "lang")
                            self.assertEqual(ack_ru["lang"], "ru")
                            camp_ru = await recv_type(ws, "campaign")
                            self.assertEqual(camp_ru["title"], "Ключ от квартиры")
                finally:
                    proc.terminate()
                    try:
                        proc.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        proc.kill()

        asyncio.run(_run())


if __name__ == "__main__":
    unittest.main(verbosity=2)
