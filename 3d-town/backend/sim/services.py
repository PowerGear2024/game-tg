"""City services: how clean, lit and safe the town is, and fines (CONTRACT §21). Owner: ECON.

Every service has a level 0..100. City crews hold it near 60 at normal funding; shifts of players lift it, neglect lets it fall.
  level(id) · effects() -> what others may show (litter on streets, dark lamps, late mail) · worked(job, minutes) is called by pay_shift
Fines: only a player on a patrol shift or the governor, only for a listed reason, within the limit; appeal to the governor.
C->S {type:'svc', cmd:'state'|'rules'|'warn'|'fine'|'appeal'|'judge'|'mine', ...}   S->C {type:'svc', levels, effects} · {type:'svc', patrol:{to, rules, left, dayMax, did?, ok?, text?}} · {type:'svc_fines', fines}
Emits: service_changed(id, level, band) · fined(who, by, amount, reason)
"""
from __future__ import annotations

import math
from typing import Any, Optional

from database import clean_text

from .ledger import DAY, TABLE, Result, Store, fail, is_int, is_player, money_text, norm, ok, player_body

FINE_REACH = 12.0                # m

T = TABLE["services"]
# id: (title, jobs that serve it)
SERVICES: dict[str, tuple[str, tuple[str, ...]]] = {
    "streets": ("Чистота улиц", ("street_cleaner", "refuse_collector")), "lamps": ("Освещение", ("lamplighter", "electrician")),
    "water": ("Водопровод", ("plumber",)), "post": ("Почта", ("postman",)), "order": ("Порядок", ("police_helper",)), "fire": ("Пожарная служба", ("firefighter",)),
    "health": ("Медицина", ("nurse", "doctor_helper", "vet_helper")), "school": ("Школа и библиотека", ("teacher_helper", "librarian")),
    "gardens": ("Парки", ("gardener",)), "transport": ("Транспорт", ("transport_driver", "taxi_driver")), "hall": ("Ратуша", ("clerk",))}
BY_JOB = {j: s for s, (_, js) in SERVICES.items() for j in js}


def band(v: float) -> str:
    return "плохо" if v < 30 else "терпимо" if v < 50 else "хорошо" if v < 80 else "отлично"


class Services:
    MSG = "svc"

    def __init__(self, eco: Any) -> None:
        self.eco, self.sim, self.bus = eco, eco.sim, eco.bus
        self.s = Store(eco, "services", ("fines", "levels"))
        for k in SERVICES:
            self.s.t["levels"][k] = 60.0
        self._day: Any = None
        self.warned: dict[tuple[str, str, str], float] = {}  # (officer, player, reason) -> when

    def level(self, sid: str) -> float:
        return float(self.s.get("levels", sid, 60.0))

    def worked(self, job: str, minutes: float) -> None:
        """A finished shift of a player."""
        sid = BY_JOB.get(job)
        if sid:
            self._set(sid, self.level(sid) + minutes / 60 * T["liftPerHour"])

    def _set(self, sid: str, v: float) -> None:
        old, v = self.level(sid), round(max(0.0, min(100.0, v)), 1)
        self.s.t["levels"][sid] = v                      # saved with the world: a lost half minute of cleaning is no loss
        if band(old) != band(v):
            self.bus.emit("service_changed", id=sid, level=v, band=band(v))

    def tick(self, dh: float) -> None:
        day = int(float(self.sim.clock.abs_hours) // 24)
        if self._day is None:
            self._day = day
        for _ in range(min(3, day - self._day)):
            # an empty budget cannot pay the crews: the town gets dirty and dark until taxes come back
            fund = self.eco.city.funding * min(1.0, self.eco.balance("treasury") / TABLE["budget"]["reserve"])
            for sid in SERVICES:
                self._set(sid, self.level(sid) + (T["crewLevel"] * fund * (0.5 + 0.5 * self.eco.work.staffing(SERVICES[sid][1])) - self.level(sid)) * T["neglectPerDay"])
            self.eco.transfer("treasury", "world", T["crewPerDay"] * fund, "городские бригады")
        self._day = day

    def effects(self) -> dict:
        lack = lambda s: max(0.0, (60 - self.level(s)) / 60)
        return {"litter": int(round(40 * lack("streets"))), "darkLamps": round(0.5 * lack("lamps"), 2), "mailDelayHours": round(24 * lack("post"), 1),
                "leaks": round(lack("water"), 2), "busDelayMinutes": int(20 * lack("transport")), "weeds": round(lack("gardens"), 2),
                "mood": round(-6 * (lack("streets") + lack("lamps") + lack("order")) / 3, 1)}

    def summary(self) -> list[dict]:
        return [{"id": k, "name": n, "level": round(self.level(k)), "band": band(self.level(k))} for k, (n, _) in SERVICES.items()]

    # -- fines -------------------------------------------------------------------------
    def is_officer(self, who: Any) -> bool:
        run = (getattr(getattr(self.sim, "careers", None), "runs", None) or {}).get(norm(who))
        return bool(run) and run.get("job") == "police_helper"

    def fine(self, by: Any, to: Any, reason: Any, amount: Any, note: str = "") -> Result:
        a, w = norm(by), norm(to)
        rule = T["fines"].get(reason) if isinstance(reason, str) else None
        if not (self.is_officer(a) or self.eco.city.is_governor(a)):
            return fail("Штраф может выписать только патрульный на смене")
        if rule is None:
            return fail("Для штрафа нужна причина из правил")
        if a == w or not is_player(w) or self.eco._holder(w) is None:
            return fail("Такого игрока нет")
        if not is_int(amount, 1, rule["max"]):
            return fail(f"{rule['title']}: не больше {money_text(rule['max'], 'g')}")
        now = self.eco.now()
        day = [f for f in self.s.rows("fines") if f["who"] == w and now - f["t"] < DAY]
        if sum(f["amount"] for f in day) + amount > T["finesPerDayMax"]:
            return fail("Сегодня этого игрока уже достаточно оштрафовали")
        if any(f["by"] == a and f["reason"] == reason for f in day):
            return fail("За это вы его сегодня уже штрафовали")

        def go() -> Result:
            n = max([int(k) for k in self.s.t["fines"]] or [0]) + 1
            paid = min(amount, self.eco.balance(w))
            self.eco.transfer(w, "treasury", paid, "штрафы")
            self.s.put("fines", n, {"id": n, "who": w, "by": a, "reason": reason, "title": rule["title"], "amount": amount, "paid": paid, "t": round(now),
                                    "note": str(note)[:120], "status": "paid"})
            self.eco.emit("fined", who=w, by=a, amount=paid, reason=reason)
            self.eco.toast(w, f"Штраф {money_text(paid)}: {rule['title'].lower()}. Можно обжаловать у губернатора", "warn")
            return ok(id=n, amount=paid, text="Штраф выписан")
        r = self.eco.run(None, "fine", w, go)
        if r:
            name = self.eco.name_of
            self.eco.city._log(a, "fine", f"Штраф №{r['id']}: {name(w)} (ID {w[2:]}), {rule['title'].lower()}, {money_text(r['amount'])}. Выписал: {name(a)} (ID {a[2:]})")
            self.send_fines(w, fresh=True)
        return r

    def warn(self, by: Any, to: Any, reason: Any) -> Result:
        """The friendly way: a word instead of a fine. Once a day for one reason, so that it cannot be used to pester."""
        a, w, now = norm(by), norm(to), self.eco.now()
        rule = T["fines"].get(reason) if isinstance(reason, str) else None
        if not (self.is_officer(a) or self.eco.city.is_governor(a)):
            return fail("Предупреждает только патрульный на смене")
        if rule is None:
            return fail("Выберите причину из правил")
        if a == w or not is_player(w) or self.eco._holder(w) is None:
            return fail("Такого игрока нет")
        self.warned = {k: t for k, t in self.warned.items() if now - t < DAY}
        if (a, w, reason) in self.warned:
            return fail("Об этом вы сегодня уже предупреждали")
        self.warned[(a, w, reason)] = now
        name = self.eco.name_of
        self.eco.toast(w, f"Патруль, {name(a)}: предупреждение, {rule['title'].lower()}. Монеты не сняты", "warn")
        self.eco.city._log(a, "warn", f"Предупреждение: {name(w)} (ID {w[2:]}), {rule['title'].lower()}. Патрульный: {name(a)} (ID {a[2:]})")
        return ok(text="Предупреждение передано, монеты не сняты")

    def _patrol(self, by: Any, to: Any, **more: Any) -> None:
        """What the officer may do with this player today, and how his last step ended."""
        a, w, now = norm(by), norm(to), self.eco.now()
        out: dict = {"to": w, "rules": [], "left": 0, "dayMax": T["finesPerDayMax"], **more}
        if (self.is_officer(a) or self.eco.city.is_governor(a)) and self._in_sight(a, w) is None:
            day = [f for f in self.s.rows("fines") if f["who"] == w and now - f["t"] < DAY]
            out["left"] = max(0, T["finesPerDayMax"] - sum(f["amount"] for f in day))
            out["rules"] = [{"id": k, "title": r["title"], "max": r["max"], "fined": any(f["by"] == a and f["reason"] == k for f in day),
                             "warned": now - self.warned.get((a, w, k), -DAY) < DAY} for k, r in T["fines"].items()]
        self.eco.tell(by, {"type": "svc", "patrol": out})

    def send_fines(self, pid: Any, fresh: bool = False) -> None:
        """His own fines; those who decide on complaints see all. fresh = the window opens by itself: he has just been fined."""
        w, name = norm(pid), self.eco.name_of
        seen = [f for f in self.s.rows("fines") if f["who"] == w or "appeals" in self.eco.city.rights(w)]
        keep = {f["id"] for f in seen[-60:]} | {f["id"] for f in seen if f["status"] == "appeal"}
        self.eco.tell(pid, {"type": "svc_fines", "fines": [{**f, "name": name(f["who"]), "byName": name(f["by"])} for f in seen if f["id"] in keep], "appealHours": T["appealHours"], **({"fresh": True} if fresh else {})})

    def _tell_judges(self) -> None:
        for no in list(getattr(self.eco.sim, "players", None) or {}):
            if "appeals" in self.eco.city.rights(no):
                self.send_fines(no)

    def appeal(self, who: Any, n: Any, text: str = "") -> Result:
        f = self.s.get("fines", n)
        if not f or f["who"] != norm(who) or f["status"] != "paid":
            return fail("Этот штраф нельзя обжаловать")
        if self.eco.now() - f["t"] > T["appealHours"] * 3600:
            return fail("Срок обжалования прошёл")
        self.s.edit("fines", n, status="appeal", text=clean_text(str(text), 200))
        self._tell_judges()
        return ok(text="Жалоба отправлена губернатору")

    def judge(self, by: Any, n: Any, cancel: bool) -> Result:
        f = self.s.get("fines", n)
        if "appeals" not in self.eco.city.rights(by) or not f or f["by"] == norm(by) and not self.eco.city.is_governor(by):
            return fail("Жалобы решает губернатор")
        if f["status"] != "appeal":
            return fail("По этому штрафу нет жалобы")

        def go() -> Result:
            if cancel:
                self.eco.transfer("treasury", f["who"], f["paid"], "возврат штрафа")
            self.s.edit("fines", n, status="cancelled" if cancel else "upheld")
            self.eco.toast(f["who"], "Штраф отменён, монеты вернулись" if cancel else "Губернатор оставил штраф в силе", "success" if cancel else "warn")
            return ok(text="Решение принято")
        r = self.eco.run(f"judge:{n}", "fine", f["who"], go)
        self.eco.city._log(by, "judge", f"Жалоба на штраф №{n}: {'штраф отменён, монеты вернулись' if cancel else 'штраф оставлен'}" if r else f"Жалоба на штраф №{n}: {r['error']}")
        if r:
            self.send_fines(f["who"])
            self._tell_judges()
        return r

    def _in_sight(self, by: Any, to: Any) -> Optional[Result]:
        """A patrol officer fines whom he sees, not the whole city from a bench. None = all right."""
        if self.eco.city.is_governor(by):
            return None
        a, b = player_body(self.eco.sim, by), player_body(self.eco.sim, to)
        near = a is not None and b is not None and getattr(b, "online", True) and math.hypot(a.x - b.x, a.z - b.z) <= FINE_REACH and abs(a.y - b.y) <= 3.0
        return None if near else fail("Подойдите к нарушителю ближе")

    def handle(self, pid: Any, d: dict) -> None:
        cmd, n = d.get("cmd"), d.get("id")
        if cmd == "state":
            return self.eco.tell(pid, {"type": "svc", "levels": self.summary(), "effects": self.effects()})
        if cmd == "mine":
            return self.send_fines(pid)
        if cmd in ("rules", "warn", "fine") and isinstance(d.get("to"), (int, str)):
            if not (self.is_officer(pid) or self.eco.city.is_governor(pid)):
                return self._patrol(pid, d["to"], did=cmd, ok=False, text="Смена в патруле закончилась" if cmd != "rules" else "Это может только патрульный на смене")
            far = self._in_sight(pid, d["to"])              # a refusal is a falsy Result, so «or» would not do
            if cmd == "rules":
                return self._patrol(pid, d["to"], **({} if far is None else {"did": cmd, "ok": False, "text": far["error"]}))
            r = far if far is not None else self.warn(pid, d["to"], d.get("reason")) if cmd == "warn" else self.fine(pid, d["to"], d.get("reason"), d.get("amount"), d.get("note") if isinstance(d.get("note"), str) else "")
            return self._patrol(pid, d["to"], did=cmd, ok=bool(r), text=r.get("text") or r.get("error"))  # his window says it, no second notice
        elif cmd == "appeal" and is_int(n, 1):
            r = self.appeal(pid, n, d.get("text") if isinstance(d.get("text"), str) else "")
            self.send_fines(pid)                             # accepted or not, his window shows what is really written
        elif cmd == "judge" and is_int(n, 1):
            r = self.judge(pid, n, d.get("cancel") is True)
        else:
            r = fail("Неизвестная команда")
        self.eco.toast(pid, r.get("text") or r.get("error") or "Готово", "good" if r else "warn")
