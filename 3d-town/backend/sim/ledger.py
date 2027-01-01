"""The town's ledger: accounts, indivisible operations, idempotency, crash-safe hook. Owner: ECON (CONTRACT §16, §18, §22).

Every coin moves through `Ledger.transfer`. 'world' is the outside of the town: coins leaving it are issued, coins entering it
are burned, so the sum over all accounts is always 0 (`audit()`).
Residents and connected players keep the money on their body (`npc.money`, `PlayerBody.money`), the rest lives in `acc`.

Operations
  run(op, kind, who, fn)   everything `fn` does (coins, things, rows of a Store) happens completely or not at all.
                           `fn` returns a Result; a falsy Result or an exception takes everything back.
                           The same `op` again does nothing and returns the first Result with dup=True.
  transfer(..., op=None)   one movement; without `op` a unique id is made.
Hook for the server (§18)
  ledger.persist = fn(batch: dict)   called BEFORE the operation is reported as done, once per operation that touches a player
                           or a Store row. It must write the batch in one DB transaction and raise on failure: then the
                           operation is taken back. batch is JSON-able:
      {"id","kind","seq","t","h","entries":[[from,to,amount,why]..],"players":{"p:5":{"money","items","xp","level","rep"}},
       "patches":[[store,table,key,value|None]..],"things":[[who,item,n]..],"ops":{id:result}}
  ledger.lookup = fn(op) -> result|None   finds an operation older than the memory (indexed SELECT in the same table of `ops`).
  replay(batches)          after load_state and before players enter: applies batches written after the last world save.
"""
from __future__ import annotations

import json
import logging
import time
import uuid
from collections import OrderedDict, deque
from pathlib import Path
from typing import Any, Callable, Iterable, Optional

log = logging.getLogger("economy")
SHARED = Path(__file__).resolve().parents[2] / "shared"
TABLE: dict[str, Any] = json.loads((SHARED / "economy.json").read_text(encoding="utf8"))
DAY = 86400.0
RETRY = "Операция не выполнена, монеты на месте. Попробуйте ещё раз"


class Result(dict):
    """dict that is falsy when the action failed."""
    def __bool__(self) -> bool:
        return bool(self.get("ok"))


def ok(**k: Any) -> Result:
    return Result(ok=True, **k)


def fail(error: str, **k: Any) -> Result:
    return Result(ok=False, error=error, **k)


def price_of(service: str) -> int:
    """Price of a service: price_of('cinema'). Unknown id = KeyError on purpose: no price outside of the table."""
    return int(TABLE["prices"]["services"][service])


def quest_reward(cls: str) -> dict[str, int]:
    r = TABLE["quest_rewards"][cls]
    return {k: int(r[k]) for k in ("money", "xp", "rep")}


def money_text(n: int, case: str = "n") -> str:
    """'122 монеты'; case: n = есть 121 монета, a = получить 121 монету, g = не хватает 121 монеты."""
    k = 2 if n % 100 in range(11, 15) or not 1 <= n % 10 <= 4 else 0 if n % 10 == 1 else 1
    return f"{n} " + {"n": ("монета", "монеты", "монет"), "a": ("монету", "монеты", "монет"), "g": ("монеты", "монет", "монет")}[case][k]


def is_int(v: Any, lo: int = 0, hi: Optional[int] = None) -> bool:
    """A number that came from a client: a real int inside of the bounds, not bool, float or string."""
    return isinstance(v, int) and not isinstance(v, bool) and lo <= v <= (TABLE["limits"]["maxOperation"] if hi is None else hi)


def num(v: Any, lo: float, hi: float, default: float) -> float:
    """Clamp a number from another module; NaN and garbage give the default."""
    try:
        f = float(v)
    except (TypeError, ValueError, OverflowError):
        return default
    return default if f != f else max(lo, min(hi, f))


def norm(who: Any) -> str:
    """'n:anna'->'anna', 5->'p:5', '5'->'p:5'. One player has one name: 'p:05', 'p: 5' and '٥' are 'p:5' too, otherwise
    a changed client could open a second account for the same body and pass the daily limits kept under the name."""
    if isinstance(who, int):
        return f"p:{who}"
    w = str(who)
    if w.startswith("n:"):
        w = w[2:]
    n = w[2:] if w.startswith("p:") else w if w.lstrip("-").isdigit() else None
    if n is None:
        return w
    if n.isascii() and n.isdigit() and n[0] != "0":
        return f"p:{n}"
    try:
        return f"p:{int(n)}"
    except ValueError:
        return f"p:{n}"


def is_player(who: Any) -> bool:
    return norm(who).startswith("p:")


def player_body(sim: Any, who: Any) -> Any:
    k = norm(who)
    if not k.startswith("p:"):
        return None
    pl = getattr(sim, "players", None) or {}
    raw = k[2:]
    for key in (raw, k):
        if key in pl:
            return pl[key]
    try:
        return pl.get(int(raw))
    except ValueError:
        return None


class Batch:
    def __init__(self, op: str, kind: str, who: str) -> None:
        self.id, self.kind, self.who = op, kind, who
        self.entries: list[list] = []
        self.patches: list[list] = []
        self.ops: dict[str, dict] = {}
        self.undo: list[Callable[[], None]] = []
        self.after: list[Callable[[], None]] = []
        self.players: set[str] = set()
        self.things: list[list] = []                    # things given to players without a body: [who, item, n]


class Store:
    """Rows of a module (tables of JSON-able dicts) that change together with the coins and come back together with them."""

    def __init__(self, ledger: "Ledger", name: str, tables: Iterable[str]) -> None:
        self.ledger, self.name = ledger, name
        self.t: dict[str, dict[str, Any]] = {k: {} for k in tables}
        ledger.stores[name] = self

    def get(self, table: str, key: Any, default: Any = None) -> Any:
        """Read only: change a row with `put` or `edit`."""
        return self.t[table].get(str(key), default)

    def rows(self, table: str) -> list[Any]:
        return list(self.t[table].values())

    def put(self, table: str, key: Any, value: Any) -> None:
        d, k = self.t[table], str(key)
        had, old = k in d, d.get(k)
        self._set(table, k, value)
        b = self.ledger.batch
        row = [self.name, table, k, value]
        if b is None:
            self.ledger.write_alone(row, lambda: self._set(table, k, old if had else None))
            return
        b.undo.append(lambda: self._set(table, k, old if had else None))
        b.patches.append(row)

    def edit(self, table: str, key: Any, **fields: Any) -> dict:
        row = {**(self.get(table, key) or {}), **fields}
        self.put(table, key, row)
        return row

    def drop(self, table: str, key: Any) -> None:
        if str(key) in self.t[table]:
            self.put(table, key, None)

    def _set(self, table: str, key: str, value: Any) -> None:
        if value is None:
            self.t.setdefault(table, {}).pop(key, None)
        else:
            self.t.setdefault(table, {})[key] = value

    def to_state(self) -> dict:
        return self.t

    def load_state(self, st: Optional[dict]) -> None:
        for k, v in (st or {}).items():
            if k in self.t and isinstance(v, dict):
                self.t[k] = dict(v)


class Ledger:
    """Accounts and operations. `Economy` builds the town on top of it."""

    def __init__(self, sim: Any) -> None:
        self.sim, self.bus = sim, sim.bus
        self.now: Callable[[], float] = time.time       # real time; tests and simulations replace it
        self.persist: Optional[Callable[[dict], Any]] = None
        self.lookup: Optional[Callable[[str], Optional[dict]]] = None
        self.on_book: list[Callable[[str, str, int, str], None]] = []
        self.stores: dict[str, Store] = {}
        self.batch: Optional[Batch] = None
        self.acc: dict[str, int] = {"world": 0, "treasury": 0}
        self.seen: dict[str, int] = {}                  # money on bodies as the ledger knows it, to catch outside changes
        self.known: dict[str, int] = {}                 # players away: what they left with
        self.inv: dict[str, dict[str, int]] = {}        # residents' and absent players' things
        self.done: "OrderedDict[str, dict]" = OrderedDict()
        self.log: deque = deque(maxlen=400)
        self.flows: dict[str, int] = {}
        self.suspicious: deque = deque(maxlen=300)
        self.seq = 0
        self.boot = uuid.uuid4().hex[:8]
        self._dirty: set[str] = set()
        self.priv = Store(self, "eco", ("start", "locked", "day"))

    # -- accounts ----------------------------------------------------------
    def _holder(self, who: str) -> Any:
        return player_body(self.sim, who)

    def balance(self, who: Any) -> int:
        w = norm(who)
        h = self._holder(w)
        return int(h.money or 0) + int(self.acc.get(w, 0)) if h is not None else int(self.acc.get(w, 0))

    def _add(self, w: str, d: int) -> None:
        h = self._holder(w)
        if h is None:
            self.acc[w] = self.acc.get(w, 0) + d
            return
        self._merge(w, h)
        h.money = int(h.money or 0) + d
        self.seen[w] = h.money
        if w.startswith("p:"):
            self._dirty.add(w)
            if self.batch is not None:
                self.batch.players.add(w)

    def _observe(self, w: str, h: Any) -> None:
        """Money arrived or changed outside of the ledger: booked against 'world', and reported when a player gained it."""
        m = int(h.money or 0)
        old = self.seen.get(w)
        first = old is None and w not in self.known
        if old is None:
            old = self.known.pop(w, 0)
            self.seen[w] = old
        if m != old:
            self.acc["world"] -= m - old
            self.seen[w] = m
            self._note("world", w, m - old, "внешнее изменение")
            if w.startswith("p:") and m > old and not first:
                self.flag(w, "coins_outside_ledger", m - old)

    def _merge(self, w: str, b: Any) -> None:
        self._observe(w, b)
        pend = self.acc.pop(w, 0)
        if pend:
            b.money = int(b.money or 0) + pend
            self.seen[w] = b.money
            self._dirty.add(w)
        if w.startswith("p:") and w in self.inv:
            things = self.inv.pop(w)
            if getattr(b, "items", None) is None:
                b.items = {}
            for it, n in things.items():
                b.items[it] = int(b.items.get(it, 0)) + n
            self._dirty.add(w)

    def transfer(self, a: Any, b: Any, amount: float, why: str = "", op: Optional[str] = None) -> bool:
        a, b = norm(a), norm(b)
        try:
            n = int(round(amount))
        except (TypeError, ValueError, OverflowError):
            return False
        if n < 0 or n > TABLE["limits"]["maxBalance"]:
            return False
        if op is not None and self.result_of(op) is not None:
            return True
        if n == 0 or a == b:
            return True
        if self.batch is not None:
            done = self._move(a, b, n, why)
            if done and op is not None:
                self._mark(op, ok(amount=n))
            return done
        if op is None and not (is_player(a) or is_player(b)):
            return self._move(a, b, n, why)             # the town's own turnover is saved with the world
        return bool(self.run(op, "transfer", a if is_player(a) else b, lambda: ok(amount=n) if self._move(a, b, n, why) else fail("Не хватает монет")))

    def _move(self, a: str, b: str, n: int, why: str) -> bool:
        if a != "world" and self.balance(a) < n:
            if a != "treasury":
                return False
            need = max(n - self.balance(a), TABLE["budget"]["subsidyStep"])
            self._book("world", "treasury", need, "дотация региона")
        if is_player(a):
            if (is_player(b) or b.startswith("biz:")) and self.free(a) < n:
                return False                            # start coins do not go to other people
            self._spend_locked(a, b, n)
        self._book(a, b, n, why)
        return True

    def _book(self, a: str, b: str, n: int, why: str) -> None:
        self._add(a, -n)
        self._add(b, n)
        if self.batch is not None:
            self.batch.entries.append([a, b, n, why])
        self._note(a, b, n, why)
        for fn in self.on_book:
            fn(a, b, n, why)

    def _note(self, a: str, b: str, n: int, why: str) -> None:
        self.seq += 1
        op = self.batch.id if self.batch is not None else f"{self.boot}-{self.seq}"
        self.log.append({"id": op, "seq": self.seq, "t": round(float(getattr(getattr(self.sim, "clock", None), "abs_hours", 0) or 0), 2),
                         "from": a, "to": b, "amount": n, "why": why})
        self.flows[why] = self.flows.get(why, 0) + n

    def audit(self) -> int:
        """Sum of everything, 0 when no coin appeared or vanished unaccounted."""
        self._scan_bodies()
        return sum(self.acc.values()) + sum(self.seen.values()) + sum(self.known.values())

    def _scan_bodies(self) -> None:
        live = set()
        for k, b in list((getattr(self.sim, "players", None) or {}).items()):
            w = norm(k)
            live.add(w)
            self._merge(w, b)
        for w in [w for w in self.seen if w.startswith("p:") and w not in live]:
            self.known[w] = self.known.get(w, 0) + self.seen.pop(w)

    def supply(self) -> int:
        """Coins inside of the town = issued - burned."""
        return -self.acc["world"]

    def flag(self, who: Any, kind: str, value: Any = None) -> None:
        self.suspicious.append({"who": norm(who), "kind": kind, "value": value, "t": round(self.now())})
        self.bus.emit("economy_alert", who=norm(who), alert=kind, value=value)

    # -- start coins ---------------------------------------------------------
    def locked(self, who: Any) -> int:
        return int(self.priv.get("locked", norm(who), 0))

    def free(self, who: Any) -> int:
        """Earned coins: the only ones that may go to another player."""
        return max(0, self.balance(who) - self.locked(who))

    def _spend_locked(self, a: str, b: str, n: int) -> None:
        cur = self.locked(a)
        if cur and not is_player(b) and not b.startswith(("chest:", "biz:", "bank:")):
            self.priv.put("locked", a, max(0, cur - n) or None)

    # -- operations ----------------------------------------------------------
    def result_of(self, op: str) -> Optional[dict]:
        """Result of an operation that is already done; older ones are asked from the server's table."""
        return self.done.get(op) or (self.lookup(op) if self.lookup is not None else None)

    def _mark(self, op: str, res: dict) -> None:
        self.done[op] = dict(res)
        while len(self.done) > TABLE["limits"]["opHistory"]:
            self.done.popitem(last=False)
        if self.batch is not None:
            self.batch.ops[op] = dict(res)

    def run(self, op: Optional[str], kind: str, who: Any, fn: Callable[[], Any]) -> Result:
        if op is not None and (first := self.result_of(op)) is not None:
            return Result({**first, "dup": True})
        outer = self.batch
        if outer is not None:                           # part of a bigger operation: takes back only its own changes on failure
            marks = (len(outer.undo), len(outer.entries), len(outer.patches), len(outer.after), len(outer.ops))
            r = fn()
            if not r:
                self._back(outer, marks)
            elif op is not None:
                self._mark(op, r)
            return r
        self._scan_players(who)
        b = self.batch = Batch(op or f"{self.boot}-{self.seq + 1}-{kind}", kind, norm(who))
        try:
            r = fn()
            if not r:
                self._back(b)
                return r if isinstance(r, Result) else fail(RETRY)
            if op is not None:
                self._mark(op, r)
            if self.persist is not None and (b.players or b.patches):
                self.persist(self._payload(b))
        except Exception:
            log.exception("operation %s (%s) is taken back", b.id, kind)
            self._back(b)
            return fail(RETRY)
        finally:
            self.batch = None
        for f in b.after:
            f()
        return r

    def write_alone(self, patch: list, undo: Callable[[], None]) -> None:
        """A row changed outside of an operation."""
        if self.persist is None:
            return
        b = Batch(f"{self.boot}-{self.seq + 1}-row", "row", "")
        self.seq += 1
        b.patches.append(patch)
        try:
            self.persist(self._payload(b))
        except Exception:
            log.exception("row %s is taken back", patch[:3])
            undo()

    def _scan_players(self, who: Any) -> None:
        """Outside changes are booked before the operation, so that taking it back does not touch them."""
        w = norm(who)
        h = self._holder(w)
        if h is not None:
            self._merge(w, h)

    def _back(self, b: Batch, marks: tuple = (0, 0, 0, 0, 0)) -> None:
        undo, entries, patches, after, ops = marks
        for f in reversed(b.undo[undo:]):
            f()
        for a, c, n, why in reversed(b.entries[entries:]):
            self._add(c, -n)
            self._add(a, n)
            self._note(c, a, n, "отмена")
            self.flows[why] = self.flows.get(why, 0) - n
            if not self.flows[why]:
                del self.flows[why]
            for fn in self.on_book:
                fn(a, c, -n, why)
        del b.undo[undo:], b.entries[entries:], b.patches[patches:], b.after[after:]
        for op in list(b.ops)[ops:]:
            del b.ops[op]
            self.done.pop(op, None)

    def emit(self, kind: str, /, **data: Any) -> None:
        """An event about an operation: told only when the operation is really done."""
        if self.batch is None:
            self.bus.emit(kind, **data)
        else:
            self.batch.after.append(lambda: self.bus.emit(kind, **data))

    def tell(self, who: Any, msg: dict) -> None:
        if self.batch is None:
            self.bus.push(("player", norm(who)), msg)
        else:
            self.batch.after.append(lambda: self.bus.push(("player", norm(who)), msg))

    def _payload(self, b: Batch) -> dict:
        self.seq += 1
        players = {}
        for w in sorted(b.players):
            h = self._holder(w)
            if h is not None:
                players[w] = {"money": int(h.money or 0), "items": dict(getattr(h, "items", None) or {}), "xp": int(getattr(h, "xp", 0) or 0),
                              "level": int(getattr(h, "level", 1) or 1), "rep": int(getattr(h, "rep", 0) or 0)}
        return {"id": b.id, "kind": b.kind, "who": b.who, "seq": self.seq, "t": round(self.now(), 3),
                "h": round(float(getattr(getattr(self.sim, "clock", None), "abs_hours", 0) or 0), 3),
                "entries": list(b.entries), "players": players, "things": [t for t in b.things if t[0] not in players], "patches": list(b.patches), "ops": dict(b.ops)}

    def replay(self, batches: Iterable[dict]) -> int:
        """Operations written after the last world save. Rows of players are already right in the DB: only the other side is applied."""
        n = 0
        for b in sorted(batches, key=lambda x: x["seq"]):
            if b["seq"] <= self.seq:
                continue
            for a, c, amount, why in b["entries"]:
                for w, d in ((a, -amount), (c, amount)):
                    box = self.known if w in b["players"] else self.acc
                    box[w] = box.get(w, 0) + d
                for fn in self.on_book:
                    fn(a, c, amount, why)
            for w, it, k in b.get("things", ()):
                box = self.inv.setdefault(w, {})
                box[it] = box.get(it, 0) + k
            for store, table, key, value in b["patches"]:
                if store in self.stores:
                    self.stores[store]._set(table, key, value)
            for op, res in b["ops"].items():
                self.done[op] = res
            self.seq = b["seq"]
            n += 1
        return n

    # -- persistence ---------------------------------------------------------
    def ledger_state(self) -> dict:
        known = dict(self.known)
        for w, m in self.seen.items():
            if w.startswith("p:"):
                known[w] = m
        return {"acc": dict(self.acc), "known": known, "seq": self.seq, "done": list(self.done.items())[-TABLE["limits"]["opsInSave"]:],
                "flows": dict(self.flows), "suspicious": list(self.suspicious), "stores": {k: s.to_state() for k, s in self.stores.items()}}

    def load_ledger(self, st: dict) -> None:
        self.acc = {k: int(v) for k, v in st.get("acc", self.acc).items()}
        self.acc["world"] = self.acc.get("world", 0) + int(st.get("players_out", 0))      # saves made before the ledger
        self.known = {k: int(v) for k, v in st.get("known", {}).items()}
        self.seq = int(st.get("seq", self.seq))
        self.done = OrderedDict((k, v) for k, v in st.get("done", ()))
        self.flows = dict(st.get("flows", self.flows))
        self.suspicious = deque(st.get("suspicious", ()), maxlen=300)
        for k, s in (st.get("stores") or {}).items():
            if k in self.stores:
                self.stores[k].load_state(s)
