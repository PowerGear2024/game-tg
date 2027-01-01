"""Cinema and hairdresser: two services of the shops in blocks of flats. Owner: LEISURE.

Cinema   shows follow the wall clock, not the game's: show n begins at n * slot seconds (shared/cinema.json), its film is films[n % len]. The slots of all
         films together divide a day, so the browser knows the picture from `welcome.wall` alone and a restart changes nothing.
         A ticket is for one show in one cinema. Only he who sits in a seat of the hall with it gets `fun` (vitals), by seconds really watched and for
         one whole film at most. When the server was away during his show, a ticket less than half used is good for any other show there.
Haircut  hair style, hair colour and beard, nothing else of the look. The styles are those of the wardrobe, paid and saved in one operation.
Money    economy.json prices.services cinema and haircut: to the city, or to the shop's owner less the sales tax, if it is paid with earned coins
         (start coins never reach a business, business.py).
C->S {type:'fun', cmd:'ticket', id, show, op} · {cmd:'cut', id, hair:{style,color}, beard, op} · {cmd:'see'|'goods', id}     id = the counter
S->C {type:'fun', view:'cinema', id, desk, name, price, open, hours, slot, films, now, shows:[{n, film, in, left}], ticket, fun, said?}
     {type:'fun', view:'salon', id, name, price, open, hours} · {type:'fun', view:'cut', ok, text}
"""
from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import Any, Callable, Optional

import database

from .ledger import Result, Store, fail, money_text, norm, ok, player_body, price_of

SHOWS = json.loads((Path(__file__).resolve().parents[2] / "shared" / "cinema.json").read_text(encoding="utf8"))
SLOT, FILMS = int(SHOWS["slot"]), SHOWS["films"]
assert 86400 % (SLOT * len(FILMS)) == 0 and all(f["sec"] < SLOT for f in FILMS)
LATE = 15.0                      # s after the beginning a ticket for the running show is still sold
FUN = 40.0                       # for a whole film
OPEN_TICKET = 7 * 86400          # s a ticket is kept after a stop of the server
SEAT = re.compile(r"^([^/]+)/cinema_seat_\d+~(\d+)$")
WATCH = re.compile(r"^([^/]+)/(?:poster|screen)_\d+~(\d+)$")


def film_of(n: int) -> dict:
    return FILMS[n % len(FILMS)]


class Leisure:
    MSG = "fun"

    def __init__(self, eco: Any) -> None:
        self.eco, self.sim = eco, eco.sim
        self.s = Store(eco, "leisure", ("tickets",))
        self.host: Any = None                                # Actions: places, looks and seats
        self.time: Callable[[], float] = time.time
        self._last: Optional[float] = None
        self._n = 0
        self._seats: dict[str, int] = {}

    # -- places ------------------------------------------------------------------------
    def unit(self, thing: str, use: str) -> Optional[str]:
        """'b_048/shop_1~5' -> 'b_048/5' when that shop is a cinema (salon)."""
        b, _, n = str(thing).partition("~")
        uid = f"{b.split('/')[0]}/{n}"
        return uid if n and self.sim.doors.premises.get(uid) == use else None

    def hours(self, uid: str) -> tuple[float, float]:
        return self.sim.doors.hours(uid)

    def is_open(self, uid: str, ahead: float = 0.0) -> bool:
        """Now, and still in `ahead` real seconds."""
        a, b = self.hours(uid)
        h = float(self.sim.clock.hour)
        return a <= h and h + self.sim.clock.hours(ahead) < b

    def seats(self, uid: str) -> int:
        if uid not in self._seats:
            b, n = uid.split("/")
            self._seats[uid] = sum(1 for i in self.sim.slots.items.inside(b) if SEAT.match(i["id"]) and i["id"].endswith("~" + n))
        return self._seats[uid]

    def _name(self, uid: str) -> str:
        b = self.eco.business.s.get("biz", uid)
        return b["name"] if b else (self.eco.business.units.get(uid) or {}).get("name") or "Город"

    def _desk(self, pid: Any, iid: Any, use: str) -> tuple[Any, Optional[str]]:
        """The counter he names and the shop it belongs to, if he really stands at it."""
        b = player_body(self.sim, pid)
        it = self.sim.slots.interact(iid) if isinstance(iid, str) and len(iid) < 80 else None
        uid = self.unit(it["id"], use) if it and it["kind"] == "shop" else None
        return it, uid if uid and b is not None and self.host is not None and self.host._reach(b, it, None) else None

    def use(self, pid: Any, it: dict) -> bool:
        """A counter, the poster or the screen was touched: True = it is ours and the window is open."""
        desk = it["kind"] == "shop"
        uid = self.unit(it["id"], "cinema") if desk or WATCH.match(it["id"]) else None
        if uid:
            self.eco.tell(pid, self.cinema_msg(pid, uid, it["id"], desk))
            return True
        uid = self.unit(it["id"], "salon") if desk else None
        if uid:
            self.eco.tell(pid, {"type": "fun", "view": "salon", "id": it["id"], "name": self._name(uid), "price": price_of("haircut"), "open": self.is_open(uid), "hours": list(self.hours(uid)),
                                "goods": self.eco.business.counter(it) is not None})
        return bool(uid)

    # -- cinema ------------------------------------------------------------------------
    def now(self) -> tuple[int, float]:
        """(number of the show, seconds since its beginning)"""
        t = self.time()
        return int(t // SLOT), t % SLOT

    def ticket(self, who: Any) -> Optional[dict]:
        return self.s.get("tickets", norm(who))

    def _sold(self, uid: str, n: int) -> int:
        return sum(1 for t in self.s.rows("tickets") if t["uid"] == uid and t["show"] == n)

    def shows(self, uid: str) -> list[dict]:
        cur, at = self.now()
        out = [{"n": n, "film": film_of(n)["id"], "in": round(n * SLOT - self.time(), 1), "left": max(0, self.seats(uid) - self._sold(uid, n))} for n in range(cur if at <= LATE else cur + 1, cur + 5)]
        return [s for s in out if self.is_open(uid, max(0.0, s["in"]))][:4]

    def cinema_msg(self, pid: Any, uid: str, iid: str, desk: bool, said: str = "") -> dict:
        cur, at = self.now()
        t, v = self.ticket(pid), getattr(self.sim, "vitals", None)
        mine = {"show": t["show"], "film": film_of(t["show"])["id"] if t["show"] is not None else None, "here": t["uid"] == uid, "name": self._name(t["uid"]),
                "in": round(t["show"] * SLOT - self.time(), 1) if t["show"] is not None else None} if t else None
        return {"type": "fun", "view": "cinema", "id": iid, "desk": desk, "name": self._name(uid), "price": price_of("cinema"), "open": self.is_open(uid), "hours": list(self.hours(uid)), "slot": SLOT,
                "films": FILMS, "now": {"film": film_of(cur)["id"], "left": round(max(0.0, film_of(cur)["sec"] - at), 1)}, "shows": self.shows(uid), "ticket": mine,
                "fun": round(v.ensure(pid)["fun"]) if v is not None else None, **({"said": said} if said else {})}

    def buy(self, pid: Any, iid: Any, n: Any, op: Optional[str] = None) -> Result:
        w = norm(pid)
        it, uid = self._desk(pid, iid, "cinema")
        if uid is None:
            return fail("Билеты продают в кассе кинотеатра, подойдите к ней")

        def go() -> Result:
            if not self.is_open(uid):
                return fail("Касса закрыта")
            have = self.ticket(w)
            if have:
                return fail("У вас уже есть билет. Сначала посмотрите этот фильм")
            show = next((s for s in self.shows(uid) if s["n"] == n and not isinstance(n, bool)), None)
            if show is None:
                return fail("На этот сеанс билеты уже не продают")
            if show["left"] <= 0:
                return fail("На этот сеанс мест не осталось")
            r = self._pay(w, uid, "cinema", "билет в кино")
            if r:
                self.s.put("tickets", w, {"show": n, "uid": uid, "seen": 0.0})
                r.update(show=n, text=f"Билет на «{film_of(n)['title']}» у вас. Садитесь в любое кресло в зале")
            return r
        return self.eco.run(op, "service", w, go)

    def _pay(self, w: str, uid: str, service: str, why: str) -> Result:
        """Inside of an operation: to the owner of the shop, less the sales tax, or to the city."""
        eco, n = self.eco, price_of(service)
        b = eco.business.s.get("biz", uid)
        if b and b["owner"] != w and eco.free(w) >= n:
            if not eco.transfer(w, "biz:" + uid, n, why):
                return fail("Не хватает монет")
            tax = n * eco.city.rate("sales")
            eco.transfer("biz:" + uid, "treasury", tax, "налог с продаж")
            eco.money.tax(w, tax)
            eco.business.s.edit("biz", uid, day={**b["day"], "rev": b["day"]["rev"] + n})
        elif not eco.transfer(w, "treasury", n, why):
            return fail(f"Это стоит {money_text(n, 'a')}, у вас не хватает")
        return ok(price=n)

    def may_sit(self, pid: Any, it: dict) -> str:
        """Why he may not take this seat; '' = he may, or it is no seat of a cinema."""
        m = SEAT.match(it["id"])
        uid = m and f"{m[1]}/{m[2]}"
        if not uid or self.sim.doors.premises.get(uid) != "cinema":
            return ""
        t, (cur, at) = self.ticket(pid), self.now()
        if not t:
            return "В зал нужен билет, он продаётся в кассе в фойе"
        if t["uid"] != uid:
            return f"Ваш билет в другой кинотеатр: {self._name(t['uid'])}"
        sec = film_of(cur)["sec"]
        if t["show"] is None:                                # kept after a stop of the server: this show, or the next one
            if sec / 2 < at < sec:
                return "Фильм уже заканчивается. Ваш билет действует на следующий сеанс"
            self.s.edit("tickets", norm(pid), show=cur if at <= sec / 2 else cur + 1)
            return ""
        if t["show"] == cur or t["show"] == cur + 1 and at >= sec:
            return ""
        wait = int(t["show"] * SLOT - self.time())
        return f"Сейчас идёт другой фильм. Ваш начнётся через {wait // 60}:{wait % 60:02d}"

    def _watching(self, w: str, t: dict) -> bool:
        b = player_body(self.sim, w)
        m = SEAT.match(b.slot[0]) if b is not None and getattr(b, "online", True) and getattr(b, "slot", None) else None
        return bool(m) and f"{m[1]}/{m[2]}" == t["uid"]

    def tick(self, dh: float) -> None:
        now, (cur, at) = self.time(), self.now()
        first, dt = self._last is None, max(0.0, min(3.0, now - (self._last or now)))
        self._last = now
        for w, t in list(self.s.t["tickets"].items()):
            if t["show"] is None:
                if now > t.get("keep", 0):
                    self.s.drop("tickets", w)
                continue
            start, sec = t["show"] * SLOT, film_of(t["show"])["sec"]
            if first and start <= now and not t.get("again"):  # the server was away during this show
                t = self.s.edit("tickets", w, again=True)
            if start <= now < start + sec and dt and self._watching(w, t):
                d = min(dt, sec - t["seen"], now - start)
                if d > 0:
                    self.s.t["tickets"][w] = t = {**t, "seen": t["seen"] + d}     # saved with the world: half a minute of a film is no loss
                    if getattr(self.sim, "vitals", None) is not None:
                        self.sim.vitals.cheer(w, FUN * d / sec)
            elif now >= start + sec:
                self._over(w, t, sec, now)
        if cur != self._n:
            self._n = cur
            if not first:
                self._clear(cur)

    def _over(self, w: str, t: dict, sec: float, now: float) -> None:
        title = film_of(t["show"])["title"]
        if t.get("again") and t["seen"] < sec / 2:
            self.s.put("tickets", w, {"show": None, "uid": t["uid"], "seen": t["seen"], "keep": now + OPEN_TICKET})
            return self.eco.toast(w, "Сеанс прервался не по вашей вине. Билет действует на любой другой сеанс в этом кинотеатре")
        self.s.drop("tickets", w)
        if t["seen"] >= sec / 2:
            self.eco.toast(w, f"Конец фильма «{title}». Настроение стало лучше", "good")
        elif player_body(self.sim, w) is not None:
            self.eco.toast(w, f"Сеанс «{title}» закончился, билет использован")

    def _clear(self, cur: int) -> None:
        """A new film begins: the seats are for those who have a ticket for it."""
        for pid, b in list((getattr(self.sim, "players", None) or {}).items()):
            m = SEAT.match(b.slot[0]) if getattr(b, "slot", None) else None
            t = self.ticket(pid)
            if m and self.host is not None and pid in self.host.ctl and not (t and t["show"] in (cur, None) and t["uid"] == f"{m[1]}/{m[2]}"):
                self.host.stand_up(pid, self.host.ctl[pid], b)
                self.eco.toast(pid, "Начинается следующий сеанс. Билет на него можно купить в кассе")

    # -- hairdresser -------------------------------------------------------------------
    def cut(self, pid: Any, d: dict, op: Optional[str] = None) -> Result:
        w, h = norm(pid), self.host
        it, uid = self._desk(pid, d.get("id"), "salon")
        b = player_body(self.sim, pid)
        if uid is None:
            return fail("Стригут только в парикмахерской, подойдите к стойке")
        if not self.is_open(uid):
            return fail("Парикмахерская закрыта")
        hair, beard = d.get("hair"), d.get("beard")
        old = b.look
        style, color = (hair.get("style"), hair.get("color")) if isinstance(hair, dict) else (None, None)
        if not isinstance(style, str) or style not in database.HAIR_STYLES:
            return fail("Такой причёски мастер не знает")
        if not database._hex(color):
            return fail("Такой краски нет")
        if not isinstance(beard, str) or beard not in database.FACE_ENUMS["beard"] or beard not in ("none", old["face"]["beard"]) and old["gender"] == "f":
            return fail("Такой бороды мастер не сделает")
        color = color.lower()

        def go() -> Result:
            if (style, color, beard) == (old["hair"]["style"], old["hair"]["color"], old["face"]["beard"]):
                return fail("Вы ничего не поменяли, платить не за что")
            r = self._pay(w, uid, "haircut", "парикмахерская")
            if r:
                self.eco.batch.undo.append(lambda: h.new_look(int(w[2:]), old))      # the coins come back: so does the old hair
                if not h.new_look(int(w[2:]), {"hair": {"style": style, "color": color}, "face": {"beard": beard}}):
                    return fail("Не получилось. Попробуйте ещё раз")
                r["text"] = "Готово! Новая причёска вам к лицу"
            return r
        return self.eco.run(op, "service", w, go)

    # -- messages ----------------------------------------------------------------------
    def handle(self, pid: Any, d: dict) -> None:
        cmd, raw = d.get("cmd"), d.get("op")
        op = f"fun:{norm(pid)}:{raw[:40]}" if isinstance(raw, str) and raw else None
        if cmd == "ticket":
            r = self.buy(pid, d.get("id"), d.get("show"), op)
            it, uid = self._desk(pid, d.get("id"), "cinema")
            if not r.get("dup"):
                self.eco.toast(pid, r.get("text") or r.get("error"), "good" if r else "warn")
            if uid:
                self.eco.tell(pid, self.cinema_msg(pid, uid, it["id"], True))
        elif cmd == "cut":
            r = self.cut(pid, d, op)
            self.eco.tell(pid, {"type": "fun", "view": "cut", "ok": bool(r), "text": r.get("text") or r.get("error")})
        elif cmd in ("see", "goods"):
            for use in ("cinema", "salon"):
                it, uid = self._desk(pid, d.get("id"), use)
                if uid and cmd == "see":
                    self.use(pid, it)
                elif uid:
                    own = self.eco.business.counter(it)
                    branch = None if own else self.eco.branch(it["b"], it["id"])
                    if own or branch:
                        self.eco.tell(pid, self.eco.business.shop_msg(own, pid) if own else self.eco.branch_view(branch))
