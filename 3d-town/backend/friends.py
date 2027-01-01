"""Friends, presents of things, invitations home, the page about own money. All ids are town numbers.

C->S  friend {cmd: list|add|accept|decline|remove|cancel, id?} · gift {to, item, n, op} · invite_home {to} · invite_home_reply {from, ok}
      money {cmd:'mine'}
S->C  friends {friends:[P], in:[P], out:[P], max} · friend_request {from:P} · gift_ok {to:{no,name}, item, n}
      gift_in {from:P, item, n} | {from:P, money} · home_invite {from:P, buildingId, address, sec}
      money_page {today:{in,out,tax}, week:{in,out,tax}, in:[{why,n}], out:[{why,n}], last:[{t,n,why}], gift:{free,left}}
P = {no, name, look, level, mayor?, title?, online, home?:{buildingId,address}}
"""
from __future__ import annotations

import json
import logging
import time
from typing import Any, Dict, List, Optional, Tuple

from sim.homes import GUEST_HOURS, abs_hours

log = logging.getLogger("friends")
MAX_FRIENDS, MAX_ASKED = 100, 20
INVITE_SEC = 60
DAY = 86400.0
GIFT_KINDS = {"food", "drink", "gift", "ingredient", "resource", "tool", "clothes", "furniture"}


class Friends:
    LIMITS = {"friend": (1.0, 8.0), "gift": (1.0, 4.0), "invite_home": (0.2, 3.0), "invite_home_reply": (1.0, 4.0), "money": (0.5, 4.0)}

    def __init__(self, actions: Any) -> None:
        self.a, self.server, self.db, self.sim = actions, actions.server, actions.db, actions.sim
        self.invites: Dict[Tuple[int, int], float] = {}          # (guest, host) -> valid until
        with self.db._tx() as c:
            c.execute("CREATE TABLE IF NOT EXISTS friends (a INTEGER NOT NULL, b INTEGER NOT NULL, state TEXT NOT NULL, at REAL NOT NULL, PRIMARY KEY (a, b))")
            c.execute("CREATE INDEX IF NOT EXISTS idx_friends_b ON friends (b)")
            c.execute("CREATE TABLE IF NOT EXISTS mail (id INTEGER PRIMARY KEY AUTOINCREMENT, no INTEGER NOT NULL, text TEXT NOT NULL, at REAL NOT NULL)")
        self.handlers = {"friend": self.on_friend, "gift": self.on_gift, "pay": self.on_pay, "invite_home": self.on_invite,
                         "invite_home_reply": self.on_reply, "money": self.on_money}

    # -- who
    def person(self, no: int) -> Optional[Dict[str, Any]]:
        u, home = self.db.get_user(no), self.a.homes.home_of(no)
        if not u:
            return None
        out = {"no": no, "name": u["nickname"], "look": u["avatar"], "level": u["level"], "online": no in self.server.sessions}
        if self.a.is_mayor(no):
            out.update(mayor=True, title=getattr(self.sim.mayor, "title", None) or "Мэр")
        if home:
            out["home"] = {"buildingId": home["building"], "address": (self.a.buildings.get(home["building"]) or {}).get("address", "")}
        return out

    def _pairs(self, no: int) -> Tuple[List[int], List[int], List[int]]:
        with self.db._lock:
            rows = self.db._conn.execute("SELECT a, b, state FROM friends WHERE a = ? OR b = ? ORDER BY at DESC", (no, no)).fetchall()
        ok = [r["b"] if r["a"] == no else r["a"] for r in rows if r["state"] == "ok"]
        return ok, [r["a"] for r in rows if r["state"] == "ask" and r["b"] == no], [r["b"] for r in rows if r["state"] == "ask" and r["a"] == no]

    def referral_info(self, no: int) -> Dict[str, Any]:
        stars = getattr(self.server, "stars", None)
        cfg = getattr(stars, "referral_cfg", None) or {"inviterBonus": 150, "inviteeBonus": 120, "maxRewarded": 20}
        return {
            "code": f"inv_{no}",
            "count": self.db.referral_count(no),
            "maxRewarded": int(cfg["maxRewarded"]),
            "inviterBonus": int(cfg["inviterBonus"]),
            "inviteeBonus": int(cfg["inviteeBonus"]),
            "botUsername": getattr(self.server, "bot_username", "") or "",
            "appShortName": getattr(self.server, "app_short_name", "") or "",
        }

    def add_mutual(self, a: int, b: int) -> bool:
        """Make two players friends automatically (e.g. via referral link)."""
        if a == b or not self.db.get_user(a) or not self.db.get_user(b):
            return False
        ok_a, _, _ = self._pairs(a)
        ok_b, _, _ = self._pairs(b)
        if b in ok_a:
            return True
        if len(ok_a) >= MAX_FRIENDS or len(ok_b) >= MAX_FRIENDS:
            return False
        with self.db._tx() as c:
            c.execute("DELETE FROM friends WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)", (a, b, b, a))
            c.execute("INSERT INTO friends VALUES (?, ?, 'ok', ?)", (a, b, time.time()))
        for p in (a, b):
            if p in self.server.sessions:
                self.tell(p, self.list_msg(p))
        return True

    def list_msg(self, no: int) -> Dict[str, Any]:
        who = lambda ids: [p for p in map(self.person, ids) if p]
        ok, asked, asks = self._pairs(no)
        return {"type": "friends", "friends": who(ok), "in": who(asked), "out": who(asks), "max": MAX_FRIENDS, "referral": self.referral_info(no)}

    def tell(self, no: int, msg: Dict[str, Any], keep: bool = False) -> None:
        if no in self.server.sessions:
            self.server.send_to(no, msg)
        elif keep:
            with self.db._tx() as c:
                c.execute("INSERT INTO mail (no, text, at) VALUES (?, ?, ?)", (no, json.dumps(msg, ensure_ascii=False), time.time()))
                c.execute("DELETE FROM mail WHERE no = ? AND id NOT IN (SELECT id FROM mail WHERE no = ? ORDER BY id DESC LIMIT 50)", (no, no))

    def welcome(self, s: Any) -> None:
        s.send(self.list_msg(s.pid))
        with self.db._lock:
            rows = self.db._conn.execute("SELECT id, text FROM mail WHERE no = ? ORDER BY id", (s.pid,)).fetchall()
        for r in rows:
            s.send(json.loads(r["text"]))
        if rows:
            with self.db._tx() as c:
                c.execute("DELETE FROM mail WHERE no = ? AND id <= ?", (s.pid, rows[-1]["id"]))

    # -- friends
    def on_friend(self, s: Any, ctl: Any, b: Any, d: dict) -> None:
        cmd, me = d.get("cmd"), s.pid
        if cmd == "list":
            return s.send(self.list_msg(me))
        no = self.a.number(d.get("id"))
        if cmd not in ("add", "accept", "decline", "remove", "cancel"):
            return
        if no is None or no == me or not self.db.get_user(no):
            return self.a.toast(me, "Житель с таким ID не найден", "warn")
        ok, asked, asks = self._pairs(me)
        ask = False
        with self.db._tx() as c:
            if cmd in ("add", "accept"):
                if no in ok:
                    return self.a.toast(me, "Вы уже друзья")
                if no in asked:
                    if len(ok) >= MAX_FRIENDS or len(self._pairs(no)[0]) >= MAX_FRIENDS:
                        return self.a.toast(me, "Список друзей заполнен", "warn")
                    c.execute("UPDATE friends SET state = 'ok', at = ? WHERE a = ? AND b = ?", (time.time(), no, me))
                elif cmd == "accept":
                    return self.a.toast(me, "Этого приглашения уже нет", "warn")
                elif no in asks:
                    return self.a.toast(me, "Приглашение уже отправлено")
                elif len(asks) >= MAX_ASKED or len(ok) >= MAX_FRIENDS:
                    return self.a.toast(me, "Слишком много приглашений ждут ответа", "warn")
                else:
                    ask = True
                    c.execute("INSERT INTO friends VALUES (?, ?, 'ask', ?)", (me, no, time.time()))
            elif cmd == "decline":
                c.execute("DELETE FROM friends WHERE a = ? AND b = ? AND state = 'ask'", (no, me))
            elif cmd == "cancel":
                c.execute("DELETE FROM friends WHERE a = ? AND b = ? AND state = 'ask'", (me, no))
            else:
                c.execute("DELETE FROM friends WHERE state = 'ok' AND (a = ? AND b = ? OR a = ? AND b = ?)", (me, no, no, me))
        if ask:
            self.tell(no, {"type": "friend_request", "from": self.person(me)})
        elif cmd in ("add", "accept"):
            self.a.toast(me, f"{self.db.get_user(no)['nickname']} теперь ваш друг", "good")
            self.a.toast(no, f"{b.name} теперь ваш друг", "good")
        for p in (me, no):
            if p in self.server.sessions:
                self.tell(p, self.list_msg(p))

    # -- presents
    def _op(self, s: Any, d: dict, kind: str) -> Optional[str]:
        op = d.get("op")
        return f"{kind}:{s.who}:{op[:40]}" if isinstance(op, str) and op else None

    def on_gift(self, s: Any, ctl: Any, b: Any, d: dict) -> None:
        eco, to, item, n = self.a.economy, self.a.number(d.get("to")), d.get("item"), d.get("n", 1)
        if to is None or to == s.pid or self.a.body(to) is None:
            return self.a.toast(s.pid, "Житель с таким ID не найден", "warn")
        info = eco.items.get(item) if isinstance(item, str) else None
        if info is None or isinstance(n, bool) or not isinstance(n, int) or not 1 <= n <= 99:
            return self.a.toast(s.pid, "Этого подарить нельзя", "warn")
        if info.get("kind") not in GIFT_KINDS:
            return self.a.toast(s.pid, "Вещи для поручений не дарят", "warn")
        most = int((self.server.shared_economy.get("social") or {}).get("giftItemsPerDay", 10))

        def go() -> Any:
            from sim.ledger import fail, ok
            may = eco.may_send(s.who)
            if not may:
                return may
            if eco._today(s.who).get("gave", 0) + n > most:
                return fail(f"В день можно подарить не больше {most} вещей")
            if not eco.take(s.who, item, n, "подарок"):
                return fail("Этого у вас нет")
            eco.give(to, item, n, "подарок")
            eco._count_day(s.who, gave=n)
            return ok()
        r = eco.run(self._op(s, d, "things"), "gift", s.who, go)
        if not r:
            return self.a.toast(s.pid, r["error"], "warn")
        s.send({"type": "gift_ok", "to": {"no": to, "name": self.a.body(to).name}, "item": item, "n": n})
        if not r.get("dup"):
            self.tell(to, {"type": "gift_in", "from": self.person(s.pid), "item": item, "n": n}, keep=True)

    def on_pay(self, s: Any, ctl: Any, b: Any, d: dict) -> None:
        eco, to = self.a.economy, self.a.number(d.get("to"))
        if to is None:
            return self.a.toast(s.pid, "Житель с таким ID не найден", "warn")
        r = eco.pay_player(s.pid, f"p:{to}", d.get("amount"), self._op(s, d, "gift"))
        self.a.toast(s.pid, f"Подарено: {r['amount']} монет" if r else r["error"], "good" if r else "warn")
        if r and not r.get("dup"):
            self.tell(to, {"type": "gift_in", "from": self.person(s.pid), "money": r["amount"]}, keep=True)

    # -- guests
    def on_invite(self, s: Any, ctl: Any, b: Any, d: dict) -> None:
        to, home, now = self.a.number(d.get("to")), self.a.homes.home_of(s.pid), time.time()
        if to is None or to == s.pid or to not in self.server.sessions:
            return self.a.toast(s.pid, "Этого жителя сейчас нет в городе", "warn")
        if not home:
            return self.a.toast(s.pid, "Сначала нужен свой дом", "warn")
        self.invites = {k: t for k, t in self.invites.items() if t > now}
        if (to, s.pid) in self.invites:
            return self.a.toast(s.pid, "Приглашение уже отправлено")
        self.invites[(to, s.pid)] = now + INVITE_SEC
        self.tell(to, {"type": "home_invite", "from": self.person(s.pid), "buildingId": home.get("unit") or home["building"],
                       "address": self.a.homes.address_of(s.pid), "sec": INVITE_SEC})
        self.a.toast(s.pid, "Приглашение отправлено", "good")

    def on_reply(self, s: Any, ctl: Any, b: Any, d: dict) -> None:
        host = self.a.number(d.get("from"))
        until, home = self.invites.pop((s.pid, host), 0), self.a.homes.home_of(host) if host else None
        if until < time.time() or not home:
            return self.a.toast(s.pid, "Приглашение уже не действует", "warn")
        if d.get("ok") is not True:
            return self.a.toast(host, f"{b.name} не сможет прийти")
        self.a.doors.grant_guest(s.who, home.get("unit") or home["building"], abs_hours(self.sim) + GUEST_HOURS, f"p:{host}")
        self.a.toast(host, f"{b.name} скоро придёт к вам в гости", "good")
        self.a.toast(s.pid, "Дверь для вас открыта. Приходите!", "good")

    # -- money
    def on_money(self, s: Any, ctl: Any, b: Any, d: dict) -> None:
        eco, now = self.a.economy, time.time()
        day = now // DAY * DAY
        with self.db._lock:
            rows = self.db._conn.execute("SELECT at, n, why FROM coins WHERE no = ? AND at > ? ORDER BY id DESC", (s.pid, now - 7 * DAY)).fetchall()
        spans = {"today": {"in": 0, "out": 0, "tax": 0}, "week": {"in": 0, "out": 0, "tax": 0}}
        flows: Dict[str, Dict[str, int]] = {"in": {}, "out": {}}
        for at, n, why in rows:
            side = "in" if n > 0 else "out"
            flows[side][why] = flows[side].get(why, 0) + abs(n)
            for span in ("week", "today") if at >= day else ("week",):
                spans[span][side] += abs(n)
                if n < 0 and "налог" in why:
                    spans[span]["tax"] -= n
        most = int((self.server.shared_economy.get("social") or {}).get("transferPerDay", 0))
        top = lambda side: [{"why": w, "n": n} for w, n in sorted(flows[side].items(), key=lambda x: -x[1])]
        s.send({"type": "money_page", **spans, "in": top("in"), "out": top("out"), "last": [{"t": round(at), "n": n, "why": why} for at, n, why in rows[:30]],
                "gift": {"free": max(0, eco.free(s.who)) if eco.may_send(s.who) else 0, "left": max(0, most - eco._today(s.who).get("sent", 0))}})
