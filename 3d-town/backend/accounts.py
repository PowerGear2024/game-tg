"""First entry and nicknames (contract §15, §17).

Until creation is finished an account has no town number and no body; the only messages accepted are `ping` and `create`.

C→S  create {cmd:'check', name} | {cmd:'name', name} | {cmd:'look', look} | {cmd:'back'} | {cmd:'finish', name?, look?, quarter?}
S→C  create {step:'name'|'look'|'done', name, look, suggest:[name…], mayor:bool, min, max, cmd?, ok?, free?, error?}
     The first one comes right after connecting, also after a reconnect: `step`, `name` and `look` are what was saved.
     check → {cmd:'check', name, free, error?, suggest}. name → step 'look' or an error. finish → {step:'done', done:true, id:'p:27', no:27}, then `welcome` with firstEntry:true.
"""
from __future__ import annotations

import json
import re
import time
import unicodedata
from typing import Any, Dict, Iterable, List, Optional, Set

from i18n import t_sys

NICK_MIN, NICK_MAX = 3, 16
NICK_RE = re.compile(r"^[A-Za-zА-Яа-яЁёІіЇїЄєҐґ0-9 _-]+$")
HOLD_SECONDS = 3600.0             # an unfinished entry keeps its nickname this long

# Everything that looks alike becomes one character, after lowercasing
_ALIKE = str.maketrans({"а": "a", "в": "b", "е": "e", "ё": "e", "є": "e", "з": "3", "и": "u", "й": "u", "і": "i", "ї": "i", "к": "k", "м": "m", "н": "h",
                        "о": "o", "р": "p", "с": "c", "т": "t", "у": "y", "х": "x", "г": "r", "ґ": "r", "п": "n", "б": "6", "ч": "4", "ь": "b", "0": "o", "1": "i", "l": "i"})

_OFFICE = ("губернатор", "администрат", "админ", "модератор", "техподдержк", "поддержка", "разработчик", "governor", "administrator", "admin", "moderator", "support",
           "telegram", "телеграм", "gubernator")
_WORDS = ("мэр", "мер", "мэрия", "мер города", "мэр города", "mayor", "mer", "ратуша", "сервер", "server", "система", "system", "бот", "bot", "гм", "gm", "житель", "горожанин",
          "null", "undefined", "none")
_BAD = re.compile("|".join((
    "ху[йияеёю]", "пизд", "пезд", "[её]ба[нтлшр]", "[её]б(?:ыр|ну|уч|еш|ет|ись)", "(?:за|вы|у|на|от|про|съ|въ|долбо)[её]б", "^бля", "муд[аио][кл]", "пид[оа]р", "педик", "г[ао]ндон",
    "^сук[аи]$", "^сучк", "шлюх", "залуп", "дроч", "мошонк", "говн", "^жоп", "гитлер", "нацист", "^чмо", "уеб", "выеб", "^ебл",
    "fuck", "shit", "bitch", "cunt", "nigg", "faggot", "asshole", "whore", "hitler", "pizd", "blyad", "xuy", "^huy", "^ebat", "mudak", "pidor", "suka", "penis", "porn")))
_CYR = re.compile("[а-яё]", re.I)
_SOUNDS = str.maketrans({"g": "г", "r": "р", "d": "д", "n": "н", "s": "с", "v": "в", "f": "ф", "z": "з", "u": "у", "i": "и", "l": "л", "j": "ж", "6": "б"})
_LATIN_TO_CYR = str.maketrans({"a": "а", "b": "в", "e": "е", "k": "к", "m": "м", "h": "н", "o": "о", "p": "р", "c": "с", "t": "т", "y": "у", "x": "х", "0": "о", "3": "з", "6": "б", "i": "і"})


def tidy(name: Any) -> str:
    if not isinstance(name, str):
        return ""
    return " ".join(unicodedata.normalize("NFC", name[:64]).split())


def nick_key(name: str) -> str:
    """Two names with the same key are the same name for people."""
    return re.sub(r"[\s_-]", "", tidy(name).lower()).translate(_ALIKE)


class Names:
    def __init__(self, reserved: Iterable[str] = ()) -> None:
        self.people: Set[str] = {nick_key(n) for n in reserved if n}          # «Анна» is a resident, «Анна 2» is free
        self.words: Set[str] = {nick_key(w) for w in _WORDS}
        self.office = tuple(nick_key(w) for w in _OFFICE)

    @classmethod
    def of_town(cls, residents: Any) -> "Names":
        d = residents if isinstance(residents, dict) else {}
        people, pets = d.get("residents", []), d.get("pets", [])
        return cls([r.get("name", "") for r in people] + [f"{r.get('name', '')} {r.get('surname', '')}" for r in people] + [p.get("name", "") for p in pets])

    def problem(self, name: str, lang: str = "ru") -> str:
        """Empty string = the name follows the rules (being taken is another question)."""
        if len(name) < NICK_MIN:
            return t_sys("nick_short", lang, min=NICK_MIN)
        if len(name) > NICK_MAX:
            return t_sys("nick_long", lang, max=NICK_MAX)
        if not NICK_RE.match(name):
            return t_sys("nick_chars", lang)
        if not any(c.isalpha() for c in name):
            return t_sys("nick_letter", lang)
        key = nick_key(name)
        if len(key) < 2:
            return t_sys("nick_short_plain", lang)
        bare = re.sub(r"[0-9oi]+$", "", key)
        sounds = nick_key(name.lower().translate(_SOUNDS)) if _CYR.search(name) else key      # «Gубернатор»: one Latin letter among Russian ones
        if key in self.people or key in self.words or bare in self.words or any(w in k for w in self.office for k in (key, sounds)) or any(nick_key(w) in _TITLE_KEYS for w in re.split(r"[\s_-]+", name)):
            return t_sys("nick_reserved", lang)
        low = re.sub(r"[\s_-]", "", name.lower())
        for v in (low, low.translate(_LATIN_TO_CYR), re.sub(r"(.)\1+", r"\1", low)):
            if _BAD.search(v):
                return t_sys("nick_bad", lang)
        return ""

    def base(self, raw: str) -> str:
        """The usable part of a Telegram first name."""
        t = tidy("".join(c for c in unicodedata.normalize("NFC", raw or "") if NICK_RE.match(c)))
        return t[:NICK_MAX].strip(" _-")

    def suggest(self, raw: str, free: Any, n: int = 3, lang: str = "ru") -> List[str]:
        base = self.base(raw)
        if self.problem(base, lang) and nick_key(base) not in self.people:
            base = t_sys("default_neighbor", lang)
        out: List[str] = []
        cut = base[:NICK_MAX - 5].strip(" _-")
        k = int(time.time()) % 89 + 10
        suffix = {"uk": "із саду", "en": "park"}.get(lang, "из сада")
        for c in [base] + [f"{cut} {x}" for x in ("2", str(k), str(k + 7), suffix)] + [f"{cut}{i}" for i in range(3, 60)]:
            if len(c) <= NICK_MAX and not self.problem(c, lang) and free(c) and c not in out:
                out.append(c)
                if len(out) >= n:
                    break
        return out


_TITLE_KEYS = {nick_key(w) for w in ("мэр", "мер", "mayor", "губернатор", "governor", "админ", "admin")}


class Creation:
    """Accounts that have not entered the world yet. Everything is saved at once, so any device continues at the same step."""

    def __init__(self, server: Any) -> None:
        self.server, self.db = server, server.db
        self.names = self.db.names

    def free(self, tg: int, name: str) -> bool:
        return self.db.nick_owner(nick_key(name)) in (None, tg)

    def state(self, tg: int, lang: str = "ru", **extra: Any) -> Dict[str, Any]:
        a = self.db.account(tg)
        name = a["nickname"]
        if a["step"] == "name" and (self.names.problem(name, lang) or not self.free(tg, name)):
            name = ""
        sug = self.names.suggest(a["nickname"], lambda c: self.free(tg, c), lang=lang) if a["step"] == "name" else []
        if not name and a["step"] == "name":
            name = sug[0] if sug else ""
        city = getattr(self.server, "city", None)
        out = {"type": "create", "step": a["step"], "name": name, "look": a["look"], "suggest": sug, "mayor": a["mayor"], "min": NICK_MIN, "max": NICK_MAX, **extra}
        if a["step"] == "look" and not a["mayor"]:          # the governor has his residence
            out["quarters"] = self._estate().start_quarters() if self._estate() else []
        if city:
            out["cityId"] = city["id"]
            out["city"] = city
        return out

    def _estate(self) -> Any:
        return getattr(getattr(self.server, "sim", None), "estate", None)

    def _refuse(self, s: Any, cmd: str, name: str, error: str) -> None:
        lang = getattr(s, "lang", "ru")
        s.send({"type": "create", "step": "name", "cmd": cmd, "ok": False, "free": False, "name": name, "error": error,
                "suggest": self.names.suggest(name, lambda c: self.free(s.tg, c), lang=lang)})

    def _name(self, s: Any, raw: Any, cmd: str) -> bool:
        lang = getattr(s, "lang", "ru")
        name = tidy(raw)
        why = self.names.problem(name, lang) or ("" if self.free(s.tg, name) else t_sys("nick_taken", lang))
        if not why and cmd != "check" and not self.db.hold_nick(s.tg, name, nick_key(name)):
            why = t_sys("nick_taken", lang)
        if why:
            self._refuse(s, cmd, name, why)
            return False
        return True

    def handle(self, s: Any, d: Dict[str, Any]) -> bool:
        """True = finished, the session may enter the world."""
        cmd, lang = d.get("cmd"), getattr(s, "lang", "ru")
        if cmd == "check":
            if self._name(s, d.get("name"), "check"):
                s.send({"type": "create", "step": "name", "cmd": "check", "ok": True, "free": True, "name": tidy(d.get("name")), "suggest": []})
        elif cmd == "name":
            if self._name(s, d.get("name"), "name"):
                self.db.set_step(s.tg, "look")
                s.send(self.state(s.tg, lang=lang, cmd="name", ok=True))
        elif cmd == "back":
            self.db.set_step(s.tg, "name")
            s.send(self.state(s.tg, lang=lang, cmd="back", ok=True))
        elif cmd == "look":
            if isinstance(d.get("look"), dict):
                self.db.set_draft_look(s.tg, d["look"])
                s.send(self.state(s.tg, lang=lang, cmd="look", ok=True))
        elif cmd == "finish":
            if d.get("name") is not None and not self._name(s, d["name"], "finish"):
                return False
            if isinstance(d.get("look"), dict):
                self.db.set_draft_look(s.tg, d["look"])
            a = self.db.account(s.tg)
            if self.names.problem(a["nickname"], lang) or not a["held"]:
                self._refuse(s, "finish", a["nickname"], t_sys("nick_first", lang))
                return False
            no = self.db.finish_creation(s.tg)
            q = d.get("quarter")
            if isinstance(q, str) and not a["mayor"] and self._estate() and any(r["id"] == q for r in self._estate().start_quarters()):
                self._estate().wish[f"p:{no}"] = q
            if a["mayor"] and self.server.sim.mayor is not None:
                self.server.sim.mayor.styled = True         # he began with the prepared look and made it his own
            s.send({"type": "create", "step": "done", "done": True, "ok": True, "cmd": "finish", "id": f"p:{no}", "no": no, "name": a["nickname"]})
            return True
        return False


def depth_ok(v: Any, limit: int = 8) -> bool:
    if limit <= 0:
        return False
    if isinstance(v, (dict, list)):
        if len(v) > 80:
            return False
        for x in v.values() if isinstance(v, dict) else v:
            if isinstance(x, (dict, list)):
                if not depth_ok(x, limit - 1):
                    return False
            elif limit <= 1:
                return False
    return True


def _no_constant(name: str) -> float:
    raise ValueError(name)


def parse_message(raw: Any) -> Optional[Dict[str, Any]]:
    """NaN and Infinity do not exist in JSON; python would accept them."""
    try:
        d = json.loads(raw, parse_constant=_no_constant)
    except (ValueError, TypeError, RecursionError):
        return None
    return d if isinstance(d, dict) and isinstance(d.get("type"), str) and depth_ok(d) else None
