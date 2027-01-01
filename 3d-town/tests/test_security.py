"""Attacks on our own server: python tests/test_security.py   (under a minute, needs no network)

1. In this process: a town in DEV_MODE with a scratch database gets forged ids, wrong types and thousands of random messages.
2. A real server as in production (DEV_MODE off, an invented bot token) gets forged logins, requests for files and foreign sites.
The governor of these tests is an invented Telegram id; nothing is ever sent to Telegram.
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import os
import random
import re
import socket
import subprocess
import sys
import tempfile
import time
import traceback
from pathlib import Path
from typing import Any, Optional
from urllib.parse import quote, urlencode

ROOT = Path(__file__).resolve().parents[1]
TMP = tempfile.TemporaryDirectory(prefix="town-sec-", ignore_cleanup_errors=True)
GOVERNOR, TOKEN = 777000111, "123456:TEST-invented-token"
CLEAN = {"MAYOR_TG_ID": str(GOVERNOR), "TOWN_WORLD": "quarter", "SESSION_SECRET": "", "ALLOWED_ORIGINS": ""}
os.environ.update(CLEAN, DEV_MODE="1", TELEGRAM_BOT_TOKEN="", TOWN_DB_PATH=str(Path(TMP.name) / "a.db"), BACKUP_DIR=str(Path(TMP.name) / "a"))
sys.path.insert(0, str(ROOT / "backend"))

import aiohttp                                   # noqa: E402
from yarl import URL                             # noqa: E402
import auth                                      # noqa: E402
import server                                    # noqa: E402
from accounts import Names                       # noqa: E402
from sim.actions import Ctl                      # noqa: E402
from sim.ledger import DAY, norm, player_body    # noqa: E402

results: list[bool] = []


def check(ok: Any, name: str, info: Any = "") -> bool:
    results.append(bool(ok))
    print(("  ok   " if ok else "  FAIL ") + name + (f"   [{str(info)[:400]}]" if info != "" and not ok else ""), flush=True)
    return bool(ok)


def sign(uid: Any, token: str = TOKEN, age: float = 0, **user: Any) -> str:
    d = {"auth_date": str(int(time.time() - age)), "query_id": "AAE", "user": json.dumps({"id": uid, "first_name": "Тест", **user}, ensure_ascii=False)}
    key = hmac.new(b"WebAppData", token.encode(), hashlib.sha256).digest()
    d["hash"] = hmac.new(key, "\n".join(f"{k}={d[k]}" for k in sorted(d)).encode(), hashlib.sha256).hexdigest()
    return urlencode(d)


# -- 1. a town inside of this process ------------------------------------------------------------------------
class Ears(logging.Handler):
    """Every line of the server's log and every exception in it."""

    def __init__(self) -> None:
        super().__init__()
        self.errors: list[str] = []
        self.lines: list[str] = []

    def emit(self, r: logging.LogRecord) -> None:
        self.lines.append(r.getMessage())
        if r.exc_info and r.exc_info[0]:
            tb = traceback.extract_tb(r.exc_info[2])[-1]
            self.errors.append(f"{r.exc_info[0].__name__} {Path(tb.filename).name}:{tb.lineno} {r.exc_info[1]}")


class Wire:
    """Instead of a WebSocket and its transport."""
    closed, compress = False, 0

    async def close(self, **_: Any) -> None:
        pass

    def is_closing(self) -> bool:
        return False

    def get_write_buffer_size(self) -> int:
        return 0

    def write(self, _: bytes) -> None:
        pass


class Town:
    def __init__(self) -> None:
        self.t = server.TownServer()
        self.people: list[Any] = []

    async def start(self) -> None:
        await self.t.start({})
        self.t._task.cancel()
        for i, key in enumerate(("mayor", "one", "two")):
            tg = auth.make_dev_identity(key)["telegram_id"]
            self.t.db.login(tg, "", "Имя")
            s = server.Session(tg, Wire(), "1", Wire(), self.t.pending)
            self.t.creating[tg], s.active = s, True
            self.send(s, {"type": "create", "cmd": "finish", "name": f"Проверка {'абв'[i]}"})
            self.people.append(s)
        self.eco = self.t.sim.economy

    def body(self, s: Any) -> Any:
        return self.t.actions.body(s.pid)

    def side(self, a: Any, b: Any) -> None:
        p, q = self.body(b), self.body(a)
        p.x, p.y, p.z, p.location = q.x + 1.0, q.y, q.z, q.location

    def rich(self, s: Any, n: int = 60000) -> None:
        """A rich player long past the limits of a beginner."""
        self.eco.transfer("world", s.pid, n, "тест")
        self.body(s).level = 5
        for k, r in list(self.eco.priv.t["start"].items()):
            self.eco.priv.edit("start", k, t=r["t"] - 9 * DAY)

    def send(self, s: Any, m: dict) -> None:
        self.t.on_text(s, json.dumps(m, ensure_ascii=False))


def one_name(town: Town) -> None:
    print("One player, one name")
    a = town.people[1].pid
    far = chr(0x660 + a)                                              # the same digit in Arabic writing
    forms = [a, str(a), f"p:{a}", f"p:0{a}", f"p: {a}", f"0{a}", f"n:p:0{a}", f"p:{far}", far, f"p:+{a}"]
    check({norm(x) for x in forms} == {f"p:{a}"}, "every spelling of a town number is the same account", [(x, norm(x)) for x in forms])
    check(norm("n:anna") == "anna" and norm("biz:pub_shop") == "biz:pub_shop" and player_body(town.t.sim, "p:²") is None, "other names stay")


def fines(town: Town) -> None:
    boss, cop, victim = town.people
    sv, eco = town.eco.services, town.eco
    keep, sv.is_officer = sv.is_officer, lambda w: norm(w) == cop.who
    town.side(cop, victim)
    purse, no = eco.balance(victim.pid), victim.pid
    for to in (no, victim.who, f"p:0{no}", f"p:00{no}", f"0{no}", f"p: {no}", f"p:000{no}"):
        for reason, n in (("litter", 20), ("damage", 100)):
            town.send(cop, {"type": "svc", "cmd": "fine", "to": to, "reason": reason, "amount": n})
    lost = purse - eco.balance(no)
    check(0 < lost <= 200, "the daily limit of fines cannot be passed with «p:0…»", lost)
    for f in sv.s.rows("fines"):
        sv.s.edit("fines", f["id"], t=f["t"] - 2 * DAY)
    purse = eco.balance(no)
    town.body(victim).x += 500.0
    town.send(cop, {"type": "svc", "cmd": "fine", "to": no, "reason": "litter", "amount": 20})
    check(eco.balance(no) == purse, "no fine from the other end of the town")
    town.send(cop, {"type": "svc", "cmd": "warn", "to": no, "reason": "noise"})
    check(not sv.warned, "no warning from the other end of the town either")
    far = [m for m in heard(town, cop, {"type": "svc", "cmd": "rules", "to": no}) if m["type"] == "svc"]
    check(far and not far[0]["patrol"]["rules"], "from afar the officer does not learn how often somebody was fined")
    town.body(victim).x -= 500.0
    told = [m for _ in range(5) for m in heard(town, cop, {"type": "svc", "cmd": "warn", "to": f"p:0{no}", "reason": "noise"})]
    check(len([m for m in told if m["to"] == victim.who]) == 1 and eco.balance(no) == purse, "a warning costs nothing and cannot be repeated to pester")
    sv.is_officer = keep
    peek = [m for c in ("rules", "warn") for m in heard(town, victim, {"type": "svc", "cmd": c, "to": cop.pid, "reason": "litter"})]
    check(all(m["to"] == victim.who and not m["patrol"]["rules"] for m in peek), "an ordinary player neither warns nor sees the list")
    mine = eco.balance(cop.pid)
    town.send(victim, {"type": "svc", "cmd": "fine", "to": cop.pid, "reason": "litter", "amount": 20})
    town.send(victim, {"type": "city", "cmd": "grant", "to": f"p:0{no}", "amount": 100, "reason": "себе"})
    town.send(victim, {"type": "city", "cmd": "deputy", "who": no, "rights": ["goods"]})
    check(eco.balance(no) == purse and eco.balance(cop.pid) == mine and not eco.city.rights(no), "an ordinary player neither fines nor grants nor appoints")
    mine = eco.balance(boss.pid)
    town.send(boss, {"type": "city", "cmd": "grant", "to": f"p:0{boss.pid}", "amount": 100, "reason": "себе"})
    check(eco.balance(boss.pid) == mine, "the governor cannot take from the budget under another spelling")


def heard(town: Town, s: Any, m: dict) -> list[dict]:
    """What the message makes the economy tell to anybody."""
    out: list[dict] = []
    tell = town.eco.tell
    town.eco.tell = lambda who, x: (out.append({"to": norm(who), **x}), tell(who, x))[1]
    try:
        town.send(s, m)
    finally:
        del town.eco.tell
        if town.eco.tell != tell:
            town.eco.tell = tell
    return out


def journal(town: Town) -> None:
    """A fine is seen by the governor, the fined player gets it with everything the button of appeal needs."""
    print("Fines: journal and appeal")
    boss, cop, victim = town.people
    sv, eco = town.eco.services, town.eco
    keep, sv.is_officer = sv.is_officer, lambda w: norm(w) == cop.who
    for f in sv.s.rows("fines"):
        sv.s.edit("fines", f["id"], t=f["t"] - 2 * DAY)
    town.side(cop, victim)
    purse = eco.balance(victim.pid)
    out = heard(town, cop, {"type": "svc", "cmd": "fine", "to": victim.pid, "reason": "litter", "amount": 15})
    sv.is_officer = keep
    got = next((m for m in out if m["type"] == "svc_fines" and m["to"] == victim.who), {})
    f = max(got.get("fines") or [{}], key=lambda x: x.get("id", 0))
    check(got.get("fresh") and got.get("appealHours") and f.get("status") == "paid" and f.get("paid") == 15 and f.get("name") and f.get("byName"), "the fined player is shown the fine and may appeal", got)
    log = next(m for m in heard(town, boss, {"type": "city", "cmd": "log"}) if m["type"] == "city_log")["log"]
    line = next((x["text"] for x in reversed(log) if x["cmd"] == "fine"), "")
    check(all(w in line for w in (f"ID {victim.pid}", f"ID {cop.pid}", "15 монет", "мусор")), "the governor's journal says who fined whom, why and how much", line)
    check(not heard(town, victim, {"type": "city", "cmd": "log"}) or all(m["type"] != "city_log" for m in heard(town, victim, {"type": "city", "cmd": "log"})), "the journal is only for the governor")
    out = heard(town, victim, {"type": "svc", "cmd": "appeal", "id": f["id"], "text": "не я\x00\u202e" + "я" * 500})
    case = next((x for m in out if m["type"] == "svc_fines" and m["to"] == boss.who for x in m["fines"] if x["id"] == f["id"]), {})
    check(case.get("status") == "appeal" and "\u202e" not in case["text"] and len(case["text"]) <= 200, "the governor gets the complaint at once", case)
    own = next((x for m in out if m["type"] == "svc_fines" and m["to"] == victim.who for x in m["fines"] if x["id"] == f["id"]), {})
    check(own.get("status") == "appeal" and own.get("text"), "the player sees his complaint as the server wrote it down", own)
    sv.s.edit("fines", f["id"], status="upheld")
    again = heard(town, victim, {"type": "svc", "cmd": "appeal", "id": f["id"], "text": "ещё раз"})
    sv.s.edit("fines", f["id"], status="appeal")
    check(any(x["id"] == f["id"] and x["status"] == "upheld" for m in again if m["type"] == "svc_fines" for x in m["fines"]), "a refused complaint is not shown as sent")
    town.send(cop, {"type": "svc", "cmd": "judge", "id": f["id"], "cancel": False})
    check(sv.s.get("fines", f["id"])["status"] == "appeal", "the officer does not judge his own fine")
    for _ in range(3):
        town.send(boss, {"type": "svc", "cmd": "judge", "id": f["id"], "cancel": True})
    check(eco.balance(victim.pid) == purse, "cancelled: the coins are back, once")


def shops(town: Town) -> None:
    print("Shop of another player")
    a, b = town.people[1:]
    eco, z = town.eco, town.eco.business
    for s in (a, b):
        town.rich(s)
    z.s.put("biz", "kiosk_1", {"id": "kiosk_1", "owner": a.who, "name": "Киоск", "rent": False, "since": 0, "stock": {"coffee": 9}, "k": {}, "clerk": True, "staff": {}, "due": round(eco.now()) + DAY,
                               "day": {"d": int(eco.now() // DAY), "rev": 0, "cost": 0, "npc": 0, "out": 0}, "broke": 0, "shift": 0, "last": 0})
    keep, z.is_open = z.is_open, lambda uid: True
    me, at = town.body(b), z._way(z.units["kiosk_1"])
    buy = {"type": "biz", "cmd": "purchase", "id": "kiosk_1", "item": "coffee", "qty": 1}
    me.x, me.z, me.location = at["x"] + 60, at["z"], (None, 0, None)
    purse = eco.balance(b.pid)
    look = [m for m in heard(town, b, {"type": "biz", "cmd": "shop", "id": "kiosk_1"}) if m["type"] == "biz_shop"]
    check(look and look[0]["items"] and look[0]["here"] is False, "the goods can be seen from afar", look)
    out = heard(town, b, buy)
    check(eco.balance(b.pid) == purse and any("в самой лавке" in m.get("text", "") for m in out) and any(m["type"] == "biz_shop" and m["here"] is False and m["x"] == at["x"] for m in out),
          "but not bought: a clear word and the way there", out)
    me.x = at["x"] + 1.5
    out = heard(town, b, buy)
    check(eco.balance(b.pid) < purse and any(m["type"] == "biz_shop" and m["here"] for m in out), "at the counter it is sold", out)
    spot = town.t.sim.slots.interact(z.units["kiosk_1"]["at"])
    p = spot["slots"][0] if spot["slots"] else {"ax": spot["x"], "ay": spot["y"], "az": spot["z"]}
    me.x, me.y, me.z = p["ax"], p["ay"], p["az"]
    got: list[dict] = []
    b.send = got.append
    town.send(b, {"type": "use", "id": z.units["kiosk_1"]["at"]})
    del b.send
    check(any(m["type"] == "biz_shop" and m["id"] == "kiosk_1" and m["here"] for m in got) and not any(m["type"] == "shop" for m in got), "the counter opens the shop of its owner", got)
    z.units["b_x/2"] = {"id": "b_x/2", "kind": "cafe", "name": "Кафе", "at": "", "building": "b_x", "door": "door_shop~2"}
    was, seen = me.location, []
    for place in ((None, 0, None), ("b_x", 0, "b_x/hall"), ("b_x", 0, "b_x/sales~1"), ("b_y", 0, "b_y/sales~2"), ("b_x", 0, "b_x/sales~2")):
        me.location = place
        seen.append(z.here(b.pid, "b_x/2"))
    me.location = was
    del z.units["b_x/2"]
    check(seen == [False] * 4 + [True], "in a block only inside of that very shop, not in the one next door", seen)
    z.is_open = keep
    z.s.drop("biz", "kiosk_1")


def cleaning(town: Town) -> None:
    print("Daily cleaning")
    db, now, day = town.t.db, time.time(), 86400
    a, b = town.people[1].pid, town.people[2].pid
    with db._tx() as c:
        for t in ("chat_messages", "direct_messages", "done_ops"):
            c.execute(f"DELETE FROM {t}")
        c.executemany("INSERT INTO chat_messages (room_id, sender_id, sender_name, text, created_at) VALUES ('town', ?, 'x', ?, ?)", [(a, str(d), now - d * day) for d in range(400, -1, -1)])
        c.executemany("INSERT INTO direct_messages (sender_id, recipient_id, text, created_at, is_read) VALUES (?, ?, ?, ?, ?)", [(a, b, str(d), now - d * day, d % 2) for d in range(400, -1, -1)])
        c.executemany("INSERT INTO done_ops VALUES (?, '{}', ?)", [(k, now - 200 * day) for k in ("start:p:2", "quest:camp:d1:p:2", "holiday:ny:2026:p:2", "chest_init:p:2", "bank_close:1", "judge:1", "undo:1", "new_kind:1",
                                                                                                "trade:p:2:x", "taxi-back:2-1", "shift:p:2:5", "bizday:kiosk_1:0:1")] + [("trade:p:2:y", now - 29 * day), ("gift:p:2:z", now)])
    kept = {t: db._conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in ("operations", "coins", "users", "characters")}
    longest = 0.0
    for t in server.TIDY:
        at: Optional[int] = 0
        while at is not None:
            t0 = time.perf_counter()
            at, n = db.tidy(t, at)
            longest = max(longest, time.perf_counter() - t0)
            assert n <= 200
    rows = lambda q: [r[0] for r in db._conn.execute(q)]                            # noqa: E731
    check(sorted(map(int, rows("SELECT text FROM chat_messages"))) == list(range(30)), "public chat: thirty days stay")
    left = set(map(int, rows("SELECT text FROM direct_messages")))
    check(left == set(range(90)) | set(range(90, 401, 2)), "read letters go after ninety days, unread ones stay")
    check(set(rows("SELECT op FROM done_ops")) == {"start:p:2", "quest:camp:d1:p:2", "holiday:ny:2026:p:2", "chest_init:p:2", "bank_close:1", "judge:1", "undo:1", "new_kind:1", "trade:p:2:y", "gift:p:2:z"},
          "what is given once for ever is remembered for ever", rows("SELECT op FROM done_ops"))
    check(kept == {t: db._conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in kept}, "the ledger and the characters are not touched")
    check(longest < 0.05, "one portion is short", f"{longest * 1000:.0f} ms")


def wrong_types(town: Town, ears: Ears) -> None:
    print("Wrong types and the log")
    s = town.people[1]
    ears.errors.clear()
    secret = "личное письмо\n2027 [INFO] forged line"
    for bad in ([1], {"a": 1}, [[1]], None, True, "²"):
        for m in ({"type": "emote", "emote": bad}, {"type": "move", "a": bad}, {"type": "outfit", "outfit": {"key": bad}}, {"type": "chest", "action": "put", "item": bad},
                  {"type": "say", "npc": "n:anna", "option": f"q:step:1:{bad}"}, {"type": "say", "npc": "n:anna", "option": f"camp:a:{bad}:b"}, {"type": "transport", "cmd": "taxi", "do": "quote", "to": bad}):
            town.send(s, {**m, "text": secret})
    check(not ears.errors, "no exception from lists and objects instead of words", ears.errors[:4])
    handlers = town.t.actions.handlers
    keep, handlers["jump"] = handlers["jump"], lambda *_: 1 / 0
    ears.lines.clear()
    for _ in range(300):
        town.send(s, {"type": "jump", "text": secret})
    handlers["jump"] = keep
    check(0 < len(ears.lines) <= 25 and "личное" not in "".join(ears.lines), "a faulty message repeated does not fill the disk, its text is not in the log", (len(ears.lines), ears.lines[:1]))
    ears.errors.clear()


BAD = [None, True, False, 0, -1, 1, 2, 0.5, -0.0, 1e308, 2 ** 31, 2 ** 63, 10 ** 30, "", "1", "p:1", "p:02", "²", "x", "NaN", "__proto__", "p:-1", "a" * 200, [], [1], [[1]], {}, {"id": 1}, "q:step:1:²",
       "camp:x:²:y", "topic:", "gift:", "gift:bread", "house_01", "house_43", "pub_shop", "<script>alert(1)</script>"]
FIELDS = ("id ids item qty n to amount op shop money action kind buildingId style cash what npc option outfit look avatar text recipientId emote name targetId accept from ok on p r a slot recipe unit rate value hours "
          "reason who rights free district comment title part floor x z rot cancel share term price wage door car seat t do good").split()


async def storm(town: Town, ears: Ears, count: int) -> None:
    """Random messages about money, a third of them spoilt, while time runs on. No coin may appear or vanish."""
    print(f"{count} random messages")
    t, eco, people, rng = town.t, town.eco, town.people, random.Random(7)
    shift = [0.0]
    eco.now = lambda: time.time() + shift[0]
    for s in people:
        town.rich(s)
        for i in eco.items:
            eco.give(s.pid, i, 20, "тест")
    items, biz, things = list(eco.items), list(eco.business.units)[:4], rng.sample(list(t.sim.slots.items), 60)
    homes = [u for u in eco.estate.units if eco.estate.status(u) == "free"][:6]
    names = ["n:" + n for n in list(t.sim.npcs)[:5]]

    def any_of(*a: Any) -> Any:
        return lambda: rng.choice(a)

    def op() -> str:
        return f"o{rng.randrange(300)}"
    who, num = any_of(1, 2, 3, "p:2", "p:02", "p:03", "03"), any_of(1, 2, 20, 200, 500, 1000)
    item, shop, home, few = any_of(*items), any_of(*eco.shops), any_of(*homes), any_of(1, 2, 9)
    plan: list[tuple[str, dict]] = [
        ("pay", {"to": who, "amount": num, "op": op}), ("gift", {"to": who, "item": item, "n": num, "op": op}),
        ("buy", {"shop": shop, "item": item, "qty": few, "op": op}), ("sell", {"shop": shop, "item": item, "qty": few, "op": op}),
        ("bank", {"cmd": any_of("open", "close"), "term": any_of("week", "month"), "amount": num, "id": any_of(1, 2, 3), "op": op}),
        ("biz", {"cmd": any_of("buy", "rent", "close", "stock", "price", "deposit", "withdraw", "clerk", "hire", "fire", "purchase"), "id": any_of(*biz), "item": item, "qty": num, "k": any_of(0.5, 1, 1.5),
                 "amount": num, "on": any_of(True, False), "who": who, "wage": any_of(10, 40), "op": op}),
        ("estate", {"cmd": any_of("buy", "sell", "live", "offer", "unoffer", "undo"), "id": home, "price": any_of(5000, 8000), "op": op}),
        ("city", {"cmd": any_of("cancel", "approve", "reject", "grant", "deputy", "undeputy"), "id": lambda: rng.randint(1, 60), "to": who, "amount": num, "reason": any_of("за дело"), "who": who,
                  "rights": any_of(["goods"], ["appeals"])}),
        ("svc", {"cmd": any_of("fine", "appeal", "judge"), "to": who, "reason": any_of("litter", "damage"), "amount": any_of(10, 40), "id": any_of(1, 2, 3), "cancel": any_of(True, False)}),
        ("living", {"cmd": any_of("meal", "pay", "plan"), "amount": num}), ("chest", {"action": any_of("put", "take"), "money": num, "item": item, "qty": few}),
        ("use", {"id": any_of(*things), "slot": any_of(0, 1, None)}), ("work", {"id": any_of(*things)}), ("eat", {"item": item}), ("say", {"npc": any_of(*names), "option": any_of("hello", "gift:bread", "bye")}),
        ("apply", {"kind": any_of("repaint", "cancel", "material"), "buildingId": home, "cash": any_of(True), "id": any_of(1, 2, 3), "item": item, "qty": num}),
        ("rename", {"name": any_of("Вася 5", "Губернатор")}), ("family_create", {"name": any_of("Семья")}), ("family_invite", {"targetId": who}), ("family_leave", {})]
    kinds = [k for k in t.actions.handlers if k not in ("dev", "mayor")]
    for i in range(count):
        s = rng.choice(people)
        if rng.random() < 0.7:
            kind, fields = rng.choice(plan)
            d = {"type": kind, **{n: g() for n, g in fields.items()}}
            if rng.random() < 0.35:
                d[rng.choice(list(d)[1:] or ["x"])] = rng.choice(BAD)
        else:
            d = {"type": rng.choice(kinds), **{f: rng.choice(BAD) for f in rng.sample(FIELDS, 8)}, "cmd": rng.choice(["list", "state", "open", "get", "board", "act", "add", "taxi"])}
        town.send(s, d)
        if i % 50 == 0:
            shift[0] += 1800
            for x in people:
                x.queue.clear()
                x.bytes, x.late = 0, 0
                t.sim.vitals.ensure(x.pid).update(dead=False, idle=0, hunger=90, thirst=90, energy=90, health=90)
            await asyncio.sleep(0)
            t.sim.tick(0.1)
            t.actions.tick(0.1)
            t.flush_outbox()
        if min(eco.balance(x.pid) for x in people) < 0:
            break
    check(min(eco.balance(x.pid) for x in people) >= 0, "no purse below zero")
    check(eco.audit() == 0, "every coin is accounted for", eco.audit())
    extra = [k for d in (eco.seen, eco.known, eco.acc) for k in d if k.startswith("p:") and k not in {x.who for x in people}]
    check(not extra, "no second account appeared", extra)
    check(not ears.errors, "no exception in the handlers", ears.errors[:4])


async def inside() -> None:
    ears = Ears()
    logging.getLogger().handlers = [ears]
    town = Town()
    await town.start()
    print("Names")
    names = next((v for v in (*vars(town.t).values(), *vars(town.t.creation).values()) if isinstance(v, Names)), None) or Names([])
    for n in ("Губернатор", "Gубернатор", "Гу6ернатор", "Губеpнатop", "ГУБЕРНАТОР 2", "Aдмин", "Аdмин", "Мэр города"):
        check(names.problem(n), f"«{n}» is not for players")
    plain = ("Владислав", "Вася gaming", "Green Dragon", "Dима")
    check(not any(names.problem(n) for n in plain), "ordinary names are free", [names.problem(n) for n in plain])
    one_name(town)
    allow, Ctl.allow = Ctl.allow, lambda s, k: True                   # the limits of speed are not what is tested here
    fines(town)
    journal(town)
    shops(town)
    cleaning(town)
    wrong_types(town, ears)
    await storm(town, ears, 30000)
    Ctl.allow = allow


# -- 1b. the taxi: needs the big city ---------------------------------------------------------------------------
def taxi() -> None:
    """Orders, cancels, refunds and the driver's shift with the helpers of test_transport.py."""
    print("Taxi")
    import unittest
    sys.path.insert(0, str(ROOT / "tests"))
    from test_transport import ANN, BOB, Trams
    bad = [None, True, -1, 0, 1.5, 10 ** 30, "", "²", [], {}, {"x": "1", "z": None}, {"x": 1e308, "z": 0}, {"x": float("nan"), "z": 0}, {"x": float("inf"), "z": 1}, {"x": True, "z": 1}, "v:taxi1", "a" * 300]

    class Attack(Trams):
        def ride(self) -> Any:
            """Ann is driven to the end and still sits in the car."""
            q = self.call()
            self.cab(ANN, "order", id=q["id"])
            o = self.T.taxis.orders[f"p:{ANN}"]
            self.cabs(240, lambda: o.state == "here")
            b = self.sim.players[ANN]
            b.x, b.y, b.z = self.T.taxis.spot(o.car)
            self.cab(ANN, "board", car=o.car.id)
            self.cabs(300, lambda: o.state == "there")
            return q

        def test_free_ride(self) -> None:
            eco, w = self.eco, f"p:{ANN}"
            m0 = eco.balance(w)
            q = self.ride()
            for _ in range(5):
                self.cab(ANN, "cancel")
            check(eco.balance(w) == m0 - q["price"], "no money back for a ride that has been made", eco.balance(w) - m0 + q["price"])
            self.say(ANN, "off")
            self.cab(ANN, "cancel")
            check(eco.balance(w) == m0 - q["price"] and w not in self.T.taxis.orders, "nor after getting out")

        def test_forged_order(self) -> None:
            X, eco, w = self.T.taxis, self.eco, f"p:{ANN}"
            m0 = eco.balance(w)
            q = self.call()
            for x in (*bad, q["id"] + "0", f"{BOB}-1"):
                self.cab(ANN, "order", id=x)
            self.cab(BOB, "order", id=q["id"])
            check(not X.orders and eco.balance(w) == m0, "no car for an invented or a foreign quote")
            q = self.call()
            for _ in range(20):
                self.cab(ANN, "order", id=q["id"])
            check(eco.balance(w) == m0 - q["price"], "one order is paid once")
            o = X.orders[w]
            self.cab(BOB, "cancel")
            self.cab(BOB, "board", car=o.car.id)
            self.cab(ANN, "board", car=o.car.id)
            check(w in X.orders and not X.rides, "nobody cancels or takes the car of another, nobody boards from afar")
            for _ in range(20):
                self.cab(ANN, "cancel")
            self.cab(ANN, "order", id=q["id"])
            check(eco.balance(w) == m0 and not X.orders, "cancelled twenty times, paid back once, the old quote is dead")
            eco.transfer(w, "world", eco.balance(w), "проверка")
            self.cab(ANN, "order", id=self.call()["id"])
            check(not X.orders and eco.balance(w) == 0, "no ride on credit", (list(X.orders), eco.balance(w)))

        def test_shift_without_work(self) -> None:
            X, eco, w = self.T.taxis, self.eco, f"p:{BOB}"
            b, paid = self.sim.players[BOB], []
            eco.on_book.append(lambda src, to, n, why: paid.append((why, n)) if to == w and why != "кампания" else None)  # a story task may be done on the way
            car = X.cars["v:taxi1"]
            b.x, b.z = car.x + 50.0, car.z
            self.cab(BOB, "shift", car=car.id)
            check(car.driver is None, "no wheel from afar")
            for _ in range(5):
                b.x, b.y, b.z = X.spot(car, True)
                self.cab(BOB, "shift", car=car.id)
                self.cabs(30)
                self.say(BOB, "leave")
            check(not paid and car.driver is None, "no pay for a shift without a passenger", paid)

        def test_storm(self) -> None:
            X, eco, rng = self.T.taxis, self.eco, random.Random(11)
            cars = list(X.cars)
            for p in (ANN, BOB):
                eco.transfer("world", f"p:{p}", 20000, "проверка")
            held = [dict(r) for r in X.store.t["orders"].values()]
            for i in range(1500):
                pid = rng.choice((ANN, BOB))
                b, o = self.sim.players[pid], X.orders.get(f"p:{pid}")
                if rng.random() < 0.15 and f"p:{pid}" not in X.rides:
                    c = o.car if o is not None and o.car is not None else X.cars[rng.choice(cars)]
                    b.x, b.y, b.z = X.spot(c, rng.random() < 0.5)
                do = rng.choice(("quote", "quote", "order", "order", "board", "cancel", "out", "shift", "places"))
                q = X.quotes.get(f"p:{pid}")
                k = {"to": {"x": rng.choice((1040.0, 806.0, 600.0)), "z": rng.choice((230.0, 380.0, 500.0)), "name": "Дом"}} if do == "quote" else {"id": q["id"] if q else "x"} if do == "order" else \
                    {"car": o.car.id if o is not None and o.car is not None else rng.choice(cars)}
                if rng.random() < 0.15:
                    k = {rng.choice(("to", "id", "car")): rng.choice(bad)}
                if do != "cancel" or rng.random() < 0.3:
                    self.cab(pid, do, **k)
                if rng.random() < 0.1:
                    self.say(pid, rng.choice(("ctl", "leave", "off", "bell", "sit", "stand", "doors", "drive")), t=rng.choice((1, -1, 0, 99, "1", None)), seat=rng.choice(bad), door=rng.choice(bad))
                if rng.random() < 0.02:
                    b.online = not b.online
                if rng.random() < 0.3:
                    self.cabs(rng.choice((0.1, 1, 10)))
                    b.online = True
            check(eco.audit() == 0, "thousands of random orders: every coin is accounted for", eco.audit())
            rows = {r["who"] for r in X.store.t["orders"].values()}
            check(rows <= set(X.orders) and not held, "no paid order is left without a car", (rows, list(X.orders)))

    suite = unittest.TestSuite(Attack(n) for n in ("test_free_ride", "test_forged_order", "test_shift_without_work", "test_storm"))
    r = unittest.TextTestRunner(stream=open(os.devnull, "w")).run(suite)
    check(r.wasSuccessful() and r.testsRun == 4, "the attacks ran to the end", [e[1][-300:] for e in r.errors + r.failures])


# -- 2. a real server as in production --------------------------------------------------------------------------
ENTRY = ("import sys,os;sys.path.insert(0,'.');import server,auth;server.TownServer.tell_mayor=lambda s,t:None;auth.check_environment('127.0.0.1');"
         "server.web.run_app(server.create_app(),host='127.0.0.1',port=int(os.environ['PORT']),access_log=None)")


class Real:
    def __init__(self, name: str, **env: str) -> None:
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.base, self.log = f"http://127.0.0.1:{self.port}", Path(TMP.name) / f"{name}.log"
        env = {**os.environ, **CLEAN, "PORT": str(self.port), "HOST": "127.0.0.1", "TOWN_DB_PATH": str(Path(TMP.name) / f"{name}.db"), "BACKUP_DIR": str(Path(TMP.name) / name),
               "PYTHONIOENCODING": "utf-8", **env}
        self.p = subprocess.Popen([sys.executable, "-c", ENTRY], cwd=ROOT / "backend", env=env, stdout=open(self.log, "wb"), stderr=subprocess.STDOUT)

    async def ready(self, http: aiohttp.ClientSession) -> dict:
        end = time.time() + 120
        while time.time() < end and self.p.poll() is None:
            try:
                async with http.get(self.base + "/api/health") as r:
                    return await r.json()
            except aiohttp.ClientError:
                await asyncio.sleep(0.3)
        raise SystemExit("the server did not start: " + self.log.read_text("utf-8", "replace")[-1500:])

    def socket(self, token: str) -> URL:
        return URL(f"{self.base.replace('http', 'ws')}/ws?token={quote(token, safe='')}", encoded=True)

    def stop(self) -> None:
        self.p.kill()
        self.p.wait()


class Player:
    def __init__(self, srv: Real, http: aiohttp.ClientSession, init: str) -> None:
        self.srv, self.http, self.init = srv, http, init
        self.raw: list[str] = []

    async def enter(self, name: str) -> "Player":
        async with self.http.post(self.srv.base + "/api/auth/session", json={"initData": self.init}) as r:
            self.token = (await r.json())["token"]
        self.ws = await self.http.ws_connect(self.srv.socket(self.token), max_msg_size=0)
        self.task = asyncio.create_task(self._read())
        if (await self.wait("create", "welcome"))["type"] == "create":
            await self.ws.send_json({"type": "create", "cmd": "finish", "name": name})
        self.me = (await self.wait("welcome"))["self"]
        return self

    async def _read(self) -> None:
        async for m in self.ws:
            if m.type is aiohttp.WSMsgType.TEXT:
                self.raw.append(m.data)

    async def wait(self, *kinds: str, timeout: float = 8) -> Optional[dict]:
        end = time.time() + timeout
        while time.time() < end:
            for x in self.raw:
                m = json.loads(x)
                if m["type"] in kinds:
                    return m
            await asyncio.sleep(0.02)
        return None


async def production(http: aiohttp.ClientSession) -> None:
    print("A server as in production")
    srv = Real("prod", DEV_MODE="0", TELEGRAM_BOT_TOKEN=TOKEN, INIT_DATA_MAX_USES="3", LOGINS_PER_MIN="1000")
    try:
        h = await srv.ready(http)
        check(set(h) <= {"status", "playersOnline", "devMode", "world", "worldHash", "cityId", "city"}, "the health page tells nothing of the computer", h)

        async def login(init: Any, **more: Any) -> int:
            async with http.post(srv.base + "/api/auth/session", json={"initData": init, **more}) as r:
                return r.status
        good = sign(900100001, username="secret_nick_a", photo_url="https://t.me/i/userpic/320/secret_nick_a.jpg")
        d = dict(x.split("=", 1) for x in good.split("&"))
        bad = {"another bot's signature": sign(GOVERNOR, "1:another-token"), "a changed id": good.replace("900100001", str(GOVERNOR)),
               "a second user field": good + "&user=" + quote(json.dumps({"id": GOVERNOR})), "the same field twice": good + "&query_id=AAE",
               "a line inside of a value": f"auth_date={d['auth_date']}%0Aquery_id%3DAAE&user={d['user']}&hash={d['hash']}",
               "a day old": sign(5, age=90000), "from the future": sign(5, age=-4000), "no signature": good.split("&hash")[0], "a bot": sign(5, is_bot=True), "a negative id": sign(-5),
               "a word for an id": sign(str(GOVERNOR)), "a list": [good], "nothing": ""}
        for why, init in bad.items():
            check(await login(init, devKey="mayor", mayor=True, telegramId=GOVERNOR) == 401, f"no entry: {why}")
        again = sign(6)
        check([await login(again) for _ in range(5)] == [200] * 3 + [401] * 2, "the same login data works a few times, not without end")
        a = await Player(srv, http, good).enter("Первый гость")
        b = await Player(srv, http, sign(900100002, username="secret_nick_b")).enter("Второй гость")
        n = len(b.raw)
        for m in ({"type": "dev", "cmd": "money", "n": 9999}, {"type": "dev", "cmd": "state"}, {"type": "mayor", "cmd": "announce", "title": "x", "text": "y"}, {"type": "mayor", "cmd": "list"}):
            await b.ws.send_json(m)
        await asyncio.sleep(0.5)
        got = {json.loads(x)["type"] for x in b.raw[n:]}
        check(not got & {"dev_state", "board", "mayor"} and not b.me.get("mayor") and not a.me.get("mayor"), "no tools of the developer, no governor", got)
        await a.ws.send_json({"type": "dm", "recipientId": b.me["no"], "text": "привет"})
        check(await b.wait("dm_message"), "a letter arrives")
        seen = "".join(b.raw)
        for path in ("/api/dm", f"/api/dm/{a.me['no']}", f"/api/profile/{a.me['no']}"):
            async with http.get(srv.base + path, headers={"Authorization": "Bearer " + b.token}) as r:
                seen += await r.text()
            async with http.get(srv.base + path) as r:
                check(r.status == 401, f"{path} is closed without a login", r.status)
        leaks = re.findall(r".{60}(?:secret_nick_a|900100001|userpic|127\.0\.0\.1)", seen)
        check(not leaks, "no Telegram id, name, photo or address of another player", leaks[:2])
        open_files = []
        for path in ("/dev/serve.py", "/server.py", "/.env", "/shared/%2e%2e/backend/mayor_id.txt", "/shared/..%5cbackend%5cmayor_id.txt", "/shared/..%2f..%2fbackend/server.py", "/shared/townspeople.json",
                     "/shared/townspeople.JSON", "/shared/x/../townspeople.json", "/shared/townspeople.json::$DATA", "/shared/", "/js/", "/world/..%2f..%2f..%2fbackend/town.db", "/.git/config",
                     "/C:/Windows/win.ini", "/js/nul.js"):
            async with http.get(URL(srv.base + path, encoded=True)) as r:
                if r.status != 404:
                    open_files.append((path, r.status))
        check(not open_files, "sources, databases, secrets and folders are not served", open_files)
        async with http.get(srv.base + "/") as r:
            csp = r.headers.get("Content-Security-Policy", "")
        check("script-src 'self' https://telegram.org" in csp and "'unsafe-inline'" not in csp.split("style-src")[0] and "web.telegram.org" in csp, "the page runs only our scripts and opens only inside of Telegram", csp)
        evil = {"Origin": "https://evil.example"}
        async with http.post(srv.base + "/api/auth/session", json={"initData": ""}, headers=evil) as r:
            check(r.status == 403 and "Access-Control-Allow-Origin" not in r.headers, "another site cannot log in", r.status)
        try:
            await (await http.ws_connect(srv.socket(b.token), headers=evil)).close()
            check(False, "another site cannot open the socket")
        except aiohttp.WSServerHandshakeError as e:
            check(e.status == 403, "another site cannot open the socket", e.status)
        for w in (a, b):
            await w.ws.close()
        many = []
        for i in range(50):
            async with http.post(srv.base + "/api/auth/session", json={"initData": sign(800000000 + i)}) as r:
                token = (await r.json())["token"]
            try:
                many.append(await http.ws_connect(srv.socket(token)))
            except aiohttp.ClientError:
                pass
        check(len(many) == 40, "forty from one address may stand at the gate", len(many))
        c = await Player(srv, http, sign(900100002)).enter("")
        check(c.me["no"] == b.me["no"], "a player of the same address still enters the town")
        await many[0].send_json({"type": "create", "cmd": "finish", "name": "Третий гость"})
        await asyncio.sleep(0.5)
        async with http.post(srv.base + "/api/auth/session", json={"initData": sign(800000049)}) as r:
            token = (await r.json())["token"]
        try:
            many.append(await http.ws_connect(srv.socket(token)))
        except aiohttp.ClientError:
            pass
        check(len(many) == 41, "who has entered frees the place at the gate", len(many))
        for w in many:
            await w.close()
        windows = [await http.ws_connect(srv.socket(a.token)) for _ in range(20)]
        ends = [asyncio.create_task(w.receive()) for w in windows]

        async def drain(w: Any) -> None:
            async for _ in w:
                pass
        await asyncio.gather(*ends)
        reading = [asyncio.create_task(drain(w)) for w in windows]
        await asyncio.sleep(1.5)
        check(sum(not w.closed for w in windows) == 9 and not windows[-1].closed, "one account keeps nine windows, the newest plays", sum(not w.closed for w in windows))
        for w in (*windows, c.ws):
            await w.close()
        for t in reading:
            t.cancel()
        log = srv.log.read_text("utf-8", "replace")
        check("900100001" not in log and a.token not in log, "neither Telegram ids nor tokens in the log")
    finally:
        srv.stop()


async def behind_proxy(http: aiohttp.ClientSession) -> None:
    print("DEV_MODE behind a proxy")
    srv = Real("dev", DEV_MODE="1", TELEGRAM_BOT_TOKEN="")
    try:
        await srv.ready(http)
        for headers, want in (({}, 200), ({"Host": f"localhost:{srv.port}"}, 200), ({"X-Real-IP": "203.0.113.5"}, 403), ({"X-Forwarded-For": "203.0.113.5"}, 403), ({"Host": "town.example"}, 403)):
            async with http.post(srv.base + "/api/auth/session", json={"devKey": "mayor"}, headers=headers) as r:
                check(r.status == want, f"login as the governor with {headers or 'no proxy'} -> {want}", r.status)
    finally:
        srv.stop()


def address() -> None:
    """Without HOST the server listens only for nginx on the same machine."""
    print("Where the server listens")
    code = "import sys,runpy;sys.path.insert(0,'.');from aiohttp import web;web.run_app=lambda *a,**k:print('HOST',k['host']);runpy.run_path('server.py',run_name='__main__')"
    for host, want in ((None, "127.0.0.1"), ("", "127.0.0.1"), ("0.0.0.0", "0.0.0.0")):
        env = {**os.environ, **CLEAN, "DEV_MODE": "0", "TELEGRAM_BOT_TOKEN": TOKEN, "TOWN_DB_PATH": str(Path(TMP.name) / "h.db")}
        env.pop("HOST", None)
        if host is not None:
            env["HOST"] = host
        p = subprocess.run([sys.executable, "-c", code], cwd=ROOT / "backend", env=env, capture_output=True, text=True, timeout=90)
        check(f"HOST {want}" in p.stdout, f"HOST {'not set' if host is None else repr(host)} -> {want}", p.stdout[-200:] + p.stderr[-300:])


async def main() -> int:
    t = time.time()
    address()
    await inside()
    async with aiohttp.ClientSession() as http:
        await production(http)
        await behind_proxy(http)
    taxi()
    print(f"{sum(results)} of {len(results)} checks passed in {time.time() - t:.0f} s")
    return 0 if all(results) else 1


if __name__ == "__main__":
    code = asyncio.run(main())
    sys.stdout.flush()
    os._exit(code)
