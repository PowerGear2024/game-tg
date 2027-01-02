"""Мэрия: заявки, разрешения, стройка и снос домов, доска объявлений (CONTRACT §11).

Мэр один и определяется только по Telegram id, проверенному сервером; из сообщений клиента не берётся ничего.
  sim.mayor = Mayor(sim); каждый тик sim.mayor.tick(dt)
  handle(pid, msg)        сообщения `apply` и `mayor` (pid — id сессии)
  login_messages(pid)     что отправить сразу после welcome
  is_mayor(pid)           для флага `mayor: true` в публичных данных игрока
  open_board(pid)         игрок подошёл к доске
  title_of(pid)           «Мэр» или «Губернатор» для публичных данных, у остальных None
  first_look(pid, look)   образ мэра при первом входе (один раз, потом None): сервер сохраняет его в профиль
  sanitize_look(pid, look) убирает вещи `exclusive:'mayor'` у всех, кроме мэра; вызывать при каждом сохранении и загрузке
Ответы уходят через sim.bus.push. События: building_state(id, state), rehoused(who, building, bed),
announcement(id, title), application(who, kind, building, status), building_finished(building, owner).
"""
from __future__ import annotations

import copy
import json
import logging
import math
import os
import re
import time
import unicodedata
from collections import deque
from pathlib import Path
from typing import Any, Callable, Deque, Dict, List, Optional, Tuple

from .builder import Builder
from .ledger import money_text

log = logging.getLogger("mayor")

def _local_id() -> int:
    """backend/mayor_id.txt is not in git. No file = nobody is the mayor (-1 never matches a Telegram id)."""
    try:
        return int((Path(__file__).resolve().parents[1] / "mayor_id.txt").read_text().strip())
    except (OSError, ValueError):
        return -1


DEFAULT_MAYOR = _local_id()


def _env_id() -> int:
    raw = os.environ.get("MAYOR_TG_ID", "").strip()
    try:
        v = int(raw) if raw else DEFAULT_MAYOR
    except ValueError:
        v = 0
    if v <= 0:
        log.error("MAYOR_TG_ID is not a Telegram id, the default mayor is used")
        v = DEFAULT_MAYOR
    return v


MAYOR_TG_ID = _env_id()

TITLE_MAX, TEXT_MAX, LINES_MAX, COMMENT_MAX = 60, 600, 14, 200
HISTORY, PINNED_MAX, LOG_MAX = 20, 3, 300

def _table() -> Dict[str, Any]:
    """Все цены ведёт ECON в shared/economy.json."""
    try:
        return json.loads((Path(__file__).resolve().parents[2] / "shared" / "economy.json").read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        log.error("economy.json is not readable, permits use the built-in prices: %s", e)
        return {}


_TABLE = _table()
_PERMITS = _TABLE.get("permits") or {"build": {"money": 600, "items": {"plank": 24, "brick": 30, "nails": 20}}, "demolish": {"money": 150, "items": {}},
                                      "repaint": {"money": 120, "items": {"paint": 4}}}
COSTS: Dict[str, Dict[str, Any]] = {k: {"money": int(_PERMITS[k]["money"]), "items": dict(_PERMITS[k].get("items") or {})} for k in ("build", "demolish", "repaint")}
MARKUP = float(_PERMITS.get("materialMarkup", 1.25))      # недостающие материалы мэрия закупит сама, но дороже
# Часы работы одной городской бригады. Игроки и строители на площадке ускоряют дело.
WORK_HOURS = {"construction": 24.0, "demolition": 10.0, "repaint": 4.0}
NIGHT_RATE = 0.25              # с 20 до 8 работает только дежурный
PLAYER_RATE = 3.0              # час игрока = три часа бригады
BUILDER_RATE = 1.0
MATERIAL_HOURS = {"plank": 0.1, "brick": 0.08, "nails": 0.05, "paint": 0.1}
MATERIAL_MAX = 8.0             # больше восьми часов материалами не купить
HELP_WAGE = int((_TABLE.get("wages") or {}).get("buildHelpPerHour", 14))      # монет в час на чужой стройке, платит казна
EVACUATE = 45.0                # секунд, чтобы выйти из дома до сноса
MAX_PENDING, MAX_ACTIVE, MAX_QUEUE = 2, 1, 80
FENCE = 0.6                    # забор стройки: отступ от дома с крыльцом
OFFICE = "pub_hall"
TITLES = ("Губернатор", "Мэр")
LOOK_FILE = Path(__file__).resolve().parents[2] / "shared" / "mayor_look.json"
# чем заменить вещь мэра на другом человеке
PLAIN = {"top": "shirt", "bottom": "trousers", "shoes": "shoes"}

STAGES = {
    "construction": ((0.0, "fence"), (0.08, "foundation"), (0.16, "frame"), (0.42, "walls"), (0.78, "roof")),
    "demolition": ((0.0, "roof"), (0.22, "walls"), (0.58, "frame"), (0.84, "foundation"), (0.94, "clearing")),
}
STAGE_TEXT = {"evacuate": "Жильцы выходят", "fence": "Ставят забор", "foundation": "Заливают фундамент", "frame": "Поднимают каркас",
              "walls": "Кладут стены", "roof": "Кроют крышу", "clearing": "Расчищают участок", "paint": "Красят фасад"}
STAGE_DOWN = {"roof": "Снимают крышу", "walls": "Разбирают стены", "frame": "Разбирают каркас", "foundation": "Убирают фундамент"}

PALETTE = {
    "wallColor": [("#f7e7bd", "Сливочный"), ("#f2b98a", "Персиковый"), ("#e9a35f", "Медовый"), ("#f4c9c0", "Розовый"), ("#c97b4a", "Терракотовый"),
                  ("#b5382c", "Красный"), ("#cfe0b0", "Фисташковый"), ("#8fae7c", "Шалфей"), ("#9cc8c4", "Мятный"), ("#8fb7c9", "Голубой"),
                  ("#4f86a8", "Синий"), ("#c3b1dc", "Сиреневый"), ("#f4f0e6", "Белый"), ("#b9a78a", "Песчаный")],
    "roofColor": [("#c8462f", "Черепичный"), ("#8a3a2a", "Вишнёвый"), ("#c8683a", "Рыжий"), ("#6b4a34", "Каштановый"), ("#41709c", "Синий"),
                  ("#2f7a72", "Бирюзовый"), ("#4f6b4a", "Лесной"), ("#46505c", "Графитовый")],
    "doorColor": [("#7a3f2a", "Орех"), ("#c0503a", "Красный"), ("#2f6f73", "Морской"), ("#3f6f3a", "Зелёный"), ("#41709c", "Синий"),
                  ("#d8a13a", "Жёлтый"), ("#6e2f3a", "Бордовый"), ("#f4f0e6", "Белый")],
}
_ALLOWED = {k: {c for c, _ in v} for k, v in PALETTE.items()}
KIND_TEXT = {"build": "постройка дома", "demolish": "снос дома", "repaint": "покраска дома"}
_HOUSE = re.compile(r"^house_\d{2,3}$")
# переопределение направления текста и невидимые метки; ZWJ (эмодзи) остаётся
_INVISIBLE = re.compile("[\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060-\u2069\ufeff\ufff9-\uffff]")


def plain(value: Any, limit: int, lines: int = 1) -> Optional[str]:
    """Обычный текст без управляющих символов; None — слишком длинный или не строка."""
    if not isinstance(value, str) or len(value) > limit * 4:
        return None
    s = _INVISIBLE.sub("", unicodedata.normalize("NFC", value.replace("\r\n", "\n").replace("\r", "\n")))
    s = "".join(c if c == "\n" or unicodedata.category(c) not in ("Cc", "Cs") else " " for c in s)
    if lines <= 1:
        s = " ".join(s.split())
    else:
        s = "\n".join(re.sub(r"[ \t]+", " ", x).strip() for x in s.split("\n"))
        s = re.sub(r"\n{3,}", "\n\n", s).strip()
        if s.count("\n") >= lines:
            return None
    return s if len(s) <= limit else None


def exclusive(v: Any) -> bool:
    """Все вещи из набора мэра в каталоге CHAR называются mayor_*."""
    return isinstance(v, str) and v.strip().lower().startswith("mayor_")


def _pid(who: Any) -> Optional[int]:
    if isinstance(who, bool):
        return None
    if isinstance(who, int):
        return who
    s = str(who).removeprefix("p:")
    return int(s) if s.lstrip("-").isdigit() else None


class Mayor:
    def __init__(self, sim: Any) -> None:
        self.sim, self.bus = sim, sim.bus
        self.world = getattr(sim, "world", None) or {}
        self.buildings: Dict[str, Dict[str, Any]] = {b["id"]: b for b in self.world.get("buildings", ())}
        # только то, что отличается от world.json: {state, progress, need, stage, ...}
        self.states: Dict[str, Dict[str, Any]] = {b: {"state": d["initial"], "progress": 0.0} for b, d in self.buildings.items()
                                                  if d.get("initial", "built") != "built"}
        self.styles: Dict[str, Dict[str, str]] = {}
        self.jobs: Dict[str, Dict[str, Any]] = {}            # покраска: дом при этом стоит и живёт
        self.apps: Dict[int, Dict[str, Any]] = {}
        self.moved: Dict[str, List[str]] = {}                # житель -> [дом, кровать] после сноса его дома
        self.player_built: List[str] = []                    # дома жителей, отстроенные заново для игроков
        self.board: Optional[Dict[str, Any]] = None
        self.pinned: List[Dict[str, Any]] = []
        self.history: List[Dict[str, Any]] = []
        self.seen: Dict[str, int] = {}
        self.log: Deque[Dict[str, Any]] = deque(maxlen=LOG_MAX)
        self.denied: Deque[Dict[str, Any]] = deque(maxlen=50)
        self.tg_of: Optional[Callable[[int], Optional[int]]] = None
        self.next_app = self.next_board = 1
        self.title = TITLES[0]
        self.styled = False                                  # образ мэра уже надет, дальше он хозяин своему гардеробу
        self.work: Dict[int, Dict[str, Any]] = {}            # игрок -> смена на стройке
        self._stash: Dict[str, List[Dict[str, Any]]] = {}
        self._walls: Dict[str, bool] = {}
        self._spots: Dict[str, Tuple[float, float, float]] = {}
        self._sent: Dict[str, float] = {}
        self._deputies: Dict[Any, List[str]] = {}
        self._acc = 0.0
        self._last_h: Optional[float] = None
        for bid in self.states:
            self._place(bid)
        self.builder = Builder(self) if hasattr(sim.economy, "stores") else None      # проекты домов, ремонт и мебель
        self.office = None
        if hasattr(sim.economy, "stores") and getattr(sim, "events", None) is not None:
            from .office import Office                       # приём в кабинете губернатора
            self.office = Office(sim)
        self.bus.on("interacted", self._on_interacted)
        self.bus.on("site_work", self._on_builder)
        self.bus.on("property_sold", self._on_sold)

    # ------------------------------------------------------------------ кто мэр
    def is_mayor(self, who: Any) -> bool:
        """`who` — id сессии, проверенный сервером. Ничего из присланного игроком сюда не передавать.
        Если id игрока — городской номер, сервер задаёт `tg_of(no)`: сравнивается всегда Telegram id."""
        pid = _pid(who)
        if pid is not None and self.tg_of is not None:
            pid = self.tg_of(pid)
        if pid is None:
            return False
        if pid == MAYOR_TG_ID and pid > 0:
            return True
        if pid >= 0:
            return False
        try:
            import auth
        except ImportError:
            return False
        if not auth.DEV_MODE:
            return False
        return pid == int(auth.make_dev_identity("mayor")["telegram_id"])

    # ------------------------------------------------------------------ образ и титул
    def title_of(self, pid: Any) -> Optional[str]:
        return self.title if self.is_mayor(pid) else None

    def _title(self, pid: Any, d: Dict[str, Any]) -> str:
        t = d.get("title")
        if not isinstance(t, str) or t not in TITLES:
            return "Можно выбрать только «Мэр» или «Губернатор»"
        if t != self.title:
            self.title = t
            self._audit(pid, "title", f"Титул: {t}")
            self.bus.push("all", {"type": "player_updated", "player": {"id": f"p:{_pid(pid)}", "mayor": True, "title": t}})
            self.bus.push("all", self.board_msg())
        return ""

    def first_look(self, pid: Any, look: Any = None) -> Optional[Dict[str, Any]]:
        """Готовый образ при первом входе проверенного мэра; None — надевать нечего."""
        if self.styled or not self.is_mayor(pid):
            return None
        try:
            raw = json.loads(LOOK_FILE.read_text(encoding="utf-8"))
        except (OSError, ValueError) as e:
            log.warning("mayor look is not available: %s", e)
            return None
        raw = raw.get("look", raw) if isinstance(raw, dict) else None
        if not isinstance(raw, dict) or not isinstance(raw.get("outfits"), dict):
            return None
        self.styled = True
        return {**copy.deepcopy(look if isinstance(look, dict) else {}), **raw}

    def sanitize_look(self, pid: Any, look: Any) -> Any:
        """Копия без вещей мэра, если это не мэр. Подходит и целый образ, и один наряд."""
        if not isinstance(look, (dict, list)) or self.is_mayor(pid):
            return look

        def clean(v: Any) -> Any:
            if isinstance(v, dict):
                return {k: PLAIN.get(k, "none") if exclusive(x) else clean(x) for k, x in v.items() if not exclusive(k)}
            if isinstance(v, list):
                return [clean(x) for x in v if not exclusive(x)]
            return v
        return clean(look)

    # ------------------------------------------------------------------ мелочи
    def _toast(self, pid: Any, text: str, kind: str = "info") -> None:
        self.bus.push(("player", pid), {"type": "toast", "text": text, "kind": kind})

    def _name(self, pid: Any) -> str:
        homes = getattr(self.sim, "homes", None)
        return homes.name_of(f"p:{_pid(pid)}") if homes is not None else "Горожанин"

    def _body(self, pid: Any) -> Any:
        return self.sim.players.get(_pid(pid))

    def _online(self, pid: Any) -> bool:
        b = self._body(pid)
        return b is not None and bool(getattr(b, "online", False))

    def _now(self) -> float:
        return float(self.sim.clock.abs_hours)

    def _address(self, bid: str) -> str:
        b = self.buildings.get(bid) or {}
        return b.get("address") or b.get("name") or bid

    def _audit(self, pid: Any, cmd: str, text: str) -> None:
        self.log.append({"t": round(time.time()), "who": _pid(pid), "cmd": cmd, "text": text})
        log.info("mayor %s: %s", cmd, text)

    def state_of(self, bid: str) -> str:
        return (self.states.get(bid) or {}).get("state", "built")

    def is_present(self, bid: str) -> bool:
        s = self.states.get(bid)
        return s is None or s["state"] == "built" or (s["state"] == "demolition" and s.get("evacuate", 0) > 0)

    def stage(self, bid: str) -> Optional[str]:
        s = self.states.get(bid)
        if bid in self.jobs:
            return "paint"
        if s is None or s["state"] not in STAGES:
            return None
        if s.get("evacuate", 0) > 0:
            return "evacuate"
        return [n for at, n in STAGES[s["state"]] if s["progress"] >= at][-1]

    # ------------------------------------------------------------------ входящие
    def handle(self, pid: Any, msg: Dict[str, Any]) -> bool:
        t = msg.get("type")
        if t == "mayor":
            self._command(pid, msg)
        elif t == "apply":
            self._apply(pid, msg)
        else:
            return False
        return True

    def _command(self, pid: Any, d: Dict[str, Any]) -> None:
        cmd = d.get("cmd")
        cmd = cmd if isinstance(cmd, str) else ""
        if not self.is_mayor(pid):
            self.denied.append({"t": round(time.time()), "who": _pid(pid), "cmd": cmd[:20]})
            log.warning("mayor command %r refused for %s", cmd[:20], pid)
            return self._toast(pid, "Это может только губернатор", "warn")
        fn = {"approve": self._approve, "reject": self._reject, "build": self._direct, "demolish": self._direct, "repaint": self._direct,
              "announce": self._announce, "unannounce": self._unannounce, "title": self._title, "list": self._list, "case": self._case}.get(cmd)
        if fn is None:
            return self._toast(pid, "Такой команды нет", "warn")
        why = fn(pid, d)
        if why:
            self._toast(pid, why, "warn")
        self.send_mayor(pid)

    # ------------------------------------------------------------------ команды мэра
    def _list(self, pid: Any, d: Dict[str, Any]) -> str:
        return ""

    def _case(self, pid: Any, d: Dict[str, Any]) -> str:
        return self.office.decide(pid, d) if self.office is not None else "Приёма сегодня нет"

    def _pending(self, d: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        i = d.get("id")
        a = self.apps.get(i) if isinstance(i, int) and not isinstance(i, bool) else None
        return a if a and a["status"] == "pending" else None

    def _approve(self, pid: Any, d: Dict[str, Any]) -> str:
        a, comment = self._pending(d), plain(d.get("comment") or "", COMMENT_MAX)
        if a is None:
            return "Эта заявка уже рассмотрена"
        if comment is None:
            return f"Комментарий не длиннее {COMMENT_MAX} знаков"
        why = self._startable(a["kind"], a["building"], a["pid"])
        if not why and a.get("design") and a["design"]["plan"] not in self.builder.fits(a["building"]):
            why = "Такой дом больше не помещается на участке"
        if why:
            self._close(a, "rejected", why)
            self._audit(pid, "approve", f"Заявка №{a['id']} возвращена: {why}")
            return f"{why}. Заявка закрыта, деньги возвращены"
        self._pay_out(a)
        self._close(a, "approved", comment)
        self._audit(pid, "approve", f"Одобрена заявка №{a['id']}: {KIND_TEXT[a['kind']]}, {self._address(a['building'])}")
        self._start(a["kind"], a["building"], a.get("style"), a["pid"], a["id"], a.get("design"))
        return ""

    def _reject(self, pid: Any, d: Dict[str, Any]) -> str:
        a, comment = self._pending(d), plain(d.get("comment") or "", COMMENT_MAX)
        if a is None:
            return "Эта заявка уже рассмотрена"
        if comment is None:
            return f"Комментарий не длиннее {COMMENT_MAX} знаков"
        self._close(a, "rejected", comment)
        self._audit(pid, "reject", f"Отклонена заявка №{a['id']}: {KIND_TEXT[a['kind']]}, {self._address(a['building'])}")
        return ""

    def _direct(self, pid: Any, d: Dict[str, Any]) -> str:
        kind, bid = d["cmd"], d.get("buildingId")
        style = self._style(d.get("style"))
        if style is None or kind == "repaint" and not style:
            return "Выберите цвета из палитры"
        why = self._startable(kind, bid, None)
        if why:
            return why
        design = self._design(kind, bid, d)
        if isinstance(design, str):
            return design
        for a in [a for a in self.apps.values() if a["status"] == "pending" and a["building"] == bid]:
            self._close(a, "rejected", "Мэрия сама начала работы в этом доме")
        self._audit(pid, kind, f"{KIND_TEXT[kind].capitalize()}: {self._address(bid)}")
        owner = self._owner(bid) if kind == "build" else None
        self._start(kind, bid, style, _pid(owner) if owner else None, None, design)
        return ""

    # ------------------------------------------------------------------ заявки
    def _style(self, raw: Any) -> Optional[Dict[str, str]]:
        """Только цвета из палитры. {} — не выбрано, None — прислана ерунда."""
        if raw in (None, {}):
            return {}
        if not isinstance(raw, dict) or not set(raw) <= set(_ALLOWED):
            return None
        out = {k: v.lower() for k, v in raw.items() if isinstance(v, str)}
        return out if len(out) == len(raw) and all(v in _ALLOWED[k] for k, v in out.items()) else None

    def _design(self, kind: str, bid: str, d: Dict[str, Any]) -> Any:
        """Проект дома из заявки: None — типовой дом этого участка, строка — почему так построить нельзя."""
        return self.builder.clean(bid, d.get("design")) if kind == "build" and self.builder is not None else None

    def _startable(self, kind: str, bid: Any, pid: Any) -> str:
        """Пустая строка — работы можно начинать."""
        if not isinstance(bid, str) or bid not in self.buildings:
            return "Такого дома нет"
        if not _HOUSE.match(bid):
            return "Общественные здания не перестраивают"
        st, est = self.state_of(bid), self._estate
        if est is not None and est.s.get("held", bid):
            return "По этому адресу ждёт ответа покупка"
        if kind == "build":
            if st != "plot":
                return "Участок уже занят"
            return est.can_build(f"p:{pid}", bid) if est is not None and pid is not None else ""
        if st != "built":
            return "Дома здесь сейчас нет"
        if bid in self.jobs:
            return "Дом сейчас красят, подождите"
        if pid is not None:
            h, owner = self.sim.homes.home_of(pid), self._owner(bid)
            if owner != f"p:{pid}" if owner else not h or h["building"] != bid:
                return "Это не ваш дом"
        return ""

    @property
    def _estate(self) -> Any:
        """Собственность (estate.py): чей участок и сколько в дом вложено."""
        return getattr(self.sim, "estate", None)

    def _owner(self, bid: str) -> Optional[str]:
        return self._estate.owner_of(bid) if self._estate is not None else None

    def at_office(self, pid: Any, bid: Any = None) -> bool:
        """Заявки принимают в ратуше, у доски объявлений у таблички участка, а хозяин — где угодно на своём участке."""
        b = self._body(pid)
        if b is None:
            return False
        if self.sim.physics.locate(b.x, b.y, b.z)[0] == OFFICE:
            return True
        near = lambda x, z, r: (b.x - x) ** 2 + (b.z - z) ** 2 <= r * r
        if any(i["kind"] == "board" and near(i["x"], i["z"], 3.5) for i in self.sim.slots.items.values()):
            return True
        q = self._spots.get(bid) if isinstance(bid, str) else None
        if q is not None and near(q[0], q[1], 4.0):
            return True
        if not isinstance(bid, str) or bid not in self.buildings or self._owner(bid) != f"p:{_pid(pid)}":
            return False
        c, lot = self.buildings[bid], (self._estate.units.get(bid) or {}).get("lot") or 300
        return near(c["x"], c["z"], 0.7 * math.sqrt(lot) + 4.0)

    def _apply(self, pid: Any, d: Dict[str, Any]) -> None:
        kind = d.get("kind")
        if kind == "list":
            return self.send_apps(pid)
        if kind == "work":
            return self._work_start(pid, d.get("buildingId"))
        if kind == "material":
            return self._material(pid, d)
        if kind == "cancel":
            a = self._pending(d)
            if a is None or a["pid"] != _pid(pid):
                return self._toast(pid, "Эту заявку уже не отозвать", "warn")
            self._close(a, "cancelled", "")
            return self._to_mayor()
        why = self._file(pid, kind, d)
        if why:
            self._toast(pid, why, "warn")

    def _file(self, pid: Any, kind: Any, d: Dict[str, Any]) -> str:
        if not isinstance(kind, str) or kind not in COSTS:
            return "Такую заявку мэрия не принимает"
        bid, me, style = d.get("buildingId"), _pid(pid), self._style(d.get("style"))
        if style is None or kind == "repaint" and not style:
            return "Выберите цвета из палитры"
        if not self.at_office(pid, bid):
            return "Заявки подают в ратуше или у доски объявлений"
        why = self._startable(kind, bid, pid)
        if why:
            return why
        design = self._design(kind, bid, d)
        if isinstance(design, str):
            return design
        mine = [a for a in self.apps.values() if a["pid"] == me]
        if sum(a["status"] == "pending" for a in mine) >= MAX_PENDING:
            return "Сначала дождитесь ответа на прежние заявки"
        if kind == "build" and any(s.get("owner") == me for s in self.states.values() if s["state"] == "construction"):
            return "Ваш дом уже строится. Второй начнём после новоселья"
        if any(a["status"] == "pending" and a["building"] == bid for a in self.apps.values()):
            return "На этот адрес заявка уже подана"
        if sum(a["status"] == "pending" for a in self.apps.values()) >= MAX_QUEUE:
            return "В мэрии слишком много заявок, приходите позже"
        eco, who, cost = self.sim.economy, f"p:{me}", COSTS[kind]
        have = {i: min(n, eco.count(who, i)) for i, n in cost["items"].items()}
        lack = {i: n - have[i] for i, n in cost["items"].items() if n > have[i]}
        extra = self._price(lack)
        if lack and d.get("cash") is not True:
            return "Не хватает материалов: " + ", ".join(f"{eco.items[i]['name'].lower()} × {n}" for i, n in lack.items())
        money = cost["money"] + extra
        if eco.balance(who) < money or not eco.transfer(who, "city_permits", money, "заявка в мэрию"):
            return f"Нужно {money_text(money)}"
        for i, n in have.items():
            if n:
                eco.take(who, i, n, "заявка в мэрию")
        a = {"id": self.next_app, "pid": me, "kind": kind, "building": bid, "style": style, "status": "pending", "comment": "", "t": round(time.time()),
             "money": money, "items": {i: n for i, n in have.items() if n}, **({"design": design} if design else {})}
        self.next_app += 1
        self.apps[a["id"]] = a
        self._trim()
        self._toast(pid, f"Заявка №{a['id']} подана. Мэрия рассмотрит её", "good")
        self.bus.emit("application", who=who, kind=kind, building=bid, status="pending")
        self.send_apps(pid)
        self._to_mayor(f"Новая заявка: {KIND_TEXT[kind]}, {self._address(bid)}")
        return ""

    def _price(self, items: Dict[str, int]) -> int:
        return math.ceil(sum(int(self.sim.economy.items[i].get("price", 0)) * n for i, n in items.items()) * MARKUP)

    def _trim(self) -> None:
        old = sorted((a for a in self.apps.values() if a["status"] != "pending"), key=lambda a: a["id"])
        for a in old[:-120]:
            del self.apps[a["id"]]

    def _pay_out(self, a: Dict[str, Any]) -> None:
        self.sim.economy.transfer("city_permits", "treasury", a["money"], "разрешение на работы")

    def _close(self, a: Dict[str, Any], status: str, comment: str) -> None:
        eco, who = self.sim.economy, f"p:{a['pid']}"
        if status in ("rejected", "cancelled") and a["status"] == "pending":
            eco.transfer("city_permits", who, a["money"], "возврат по заявке")
            for i, n in a["items"].items():
                eco.give(who, i, n, "возврат по заявке")
        a.update(status=status, comment=comment, decided=round(time.time()), news=not self._online(a["pid"]))
        self.bus.emit("application", who=who, kind=a["kind"], building=a["building"], status=status)
        self.bus.push(("player", a["pid"]), {"type": "application", **self._app_view(a), "changed": True})
        if self._online(a["pid"]):
            self._toast(a["pid"], self._verdict(a), "good" if status == "approved" else "info")

    def _verdict(self, a: Dict[str, Any]) -> str:
        head = f"Заявка №{a['id']}: " + {"approved": "мэрия согласна, работы начинаются", "rejected": "мэрия отказала, всё возвращено",
                                         "cancelled": "отозвана, всё возвращено", "done": "работы закончены"}.get(a["status"], "на рассмотрении")
        return head + (f". {a['comment']}" if a["comment"] else "")

    # ------------------------------------------------------------------ исходящие
    def _app_view(self, a: Dict[str, Any], who: bool = False) -> Dict[str, Any]:
        v = {"id": a["id"], "kind": a["kind"], "buildingId": a["building"], "address": self._address(a["building"]), "status": a["status"],
             "comment": a["comment"], "t": a["t"], "decided": a.get("decided"), "style": a.get("style") or None, "money": a["money"], "items": a["items"]}
        if a.get("design"):                                     # какой дом хотят построить
            v["design"], v["project"] = a["design"], self.builder.title(a["design"])
        if who:
            v.update(**{"from": f"p:{a['pid']}", "name": self._name(a["pid"]), "residents": self._residents(a["building"])})
        return v

    def _residents(self, bid: str) -> List[str]:
        homes = self.sim.homes
        return [homes.name_of(w) for w in homes.residents_of(bid)]

    def send_mayor(self, pid: Any, page: str = "") -> None:
        if not self.is_mayor(pid):
            return
        done = sorted((a for a in self.apps.values() if a["status"] != "pending"), key=lambda a: -(a.get("decided") or 0))[:15]
        wait = sorted((a for a in self.apps.values() if a["status"] == "pending"), key=lambda a: a["id"])
        self.bus.push(("player", pid), {"type": "mayor", "title": self.title, "titles": list(TITLES), "applications": [self._app_view(a, True) for a in wait + done],
                                        "log": [{"t": e["t"], "cmd": e["cmd"], "text": e["text"]} for e in list(self.log)[-30:]][::-1],
                                        **({"office": self.office.view(pid)} if self.office is not None else {}), **({"open": page} if page else {})})

    def _to_mayor(self, note: str = "") -> None:
        for pid in list(self.sim.players):
            if self.is_mayor(pid) and self._online(pid):
                self.send_mayor(pid)
                if note:
                    self._toast(pid, note, "info")

    def apps_msg(self, pid: Any) -> Dict[str, Any]:
        me, eco = _pid(pid), self.sim.economy
        mine = sorted((a for a in self.apps.values() if a["pid"] == me), key=lambda a: -a["id"])[:12]
        items, lots = sorted({i for c in COSTS.values() for i in c["items"]}), self._lots(pid)
        return {"type": "application", "list": [self._app_view(a) for a in mine], "lots": lots, "buildings": [{k: v for k, v in b.items() if k != "type"} for b in self.building_msgs() if b["state"] != "plot" or b["id"] in lots],
                "rules": {"costs": COSTS, "prices": {i: int(eco.items[i].get("price", 0)) for i in items}, "markup": MARKUP, "names": {i: eco.items[i]["name"] for i in items},
                          "palette": {k: [{"c": c, "n": n} for c, n in v] for k, v in PALETTE.items()}, "titleMax": TITLE_MAX, "textMax": TEXT_MAX, "linesMax": LINES_MAX,
                          "commentMax": COMMENT_MAX}}

    def _deed(self, bid: str) -> None:
        """Участок на месте дома жителя тоже продаётся: без записи в estate.py его застроили бы за одно разрешение."""
        est, b = self._estate, self.buildings[bid]
        if est is None or bid in est.units or not _HOUSE.match(bid):
            return
        poly = next((l["poly"] for l in self.sim.world.get("lots", ()) if l.get("houseId") == bid and l.get("poly")), None)
        lot = abs(sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(poly, poly[1:] + poly[:1]))) / 2 if poly else 300
        floors = int(b.get("floors_count") or 2)
        est.register({"id": bid, "kind": "house", "building": bid, "district": b.get("district") or est._district(bid), "m2": round(b["w"] * b["d"] * floors),
                      "floors": floors, "rooms": int(b.get("rooms_count") or 6), "address": b.get("address", ""), "lot": round(lot)})

    def _lots(self, pid: Any) -> Dict[str, Any]:
        """Участки: мой, свободный с ценой или занятый кем-то."""
        est, out, me = self._estate, {}, self.sim.players.get(_pid(pid))
        for bid, s in self.states.items():
            if s["state"] == "plot" and est is not None and bid in est.units:
                b = self.buildings[bid]
                if b.get("plot") and self._owner(bid) != f"p:{_pid(pid)}" and (me is None or math.hypot(me.x - b["x"], me.z - b["z"]) > 60):
                    continue                                     # участков в городе сотни: чужие и свободные видны на карте и у таблички
                st = est.status(bid)
                out[bid] = {"own": self._owner(bid) == f"p:{_pid(pid)}", "sale": st in ("free", "listed"), "wait": st == "held", "price": est.price(bid),
                            "address": b.get("address", ""), "x": b["x"], "z": b["z"]}
        return out

    def send_apps(self, pid: Any) -> None:
        self.bus.push(("player", pid), self.apps_msg(pid))

    def building_msg(self, bid: str) -> Dict[str, Any]:
        s, job = self.states.get(bid) or {"state": "built", "progress": 1.0}, self.jobs.get(bid)
        built = s["state"] == "built"
        m: Dict[str, Any] = {"type": "building_state", "id": bid, "state": s["state"], "progress": 1.0 if built else round(s["progress"], 3),
                             "present": self.is_present(bid), "stage": self.stage(bid)}
        if self.styles.get(bid):
            m["style"] = self.styles[bid]
        if s["state"] in STAGES or job:
            w = job or s
            st = m["stage"]
            m.update(label=(STAGE_DOWN if s["state"] == "demolition" else {}).get(st) or STAGE_TEXT[st], hours=round(max(0.0, w["need"] - w["work"]), 1))
            if job:
                m["paint"] = round(job["progress"], 3)
            if w.get("owner"):
                m["for"] = self._name(w["owner"])
        if s["state"] == "plot" and self._owner(bid):
            m["sold"] = True
        q = self._spots.get(bid)
        if q and not (built and not job):
            m["spot"] = {"x": round(q[0], 3), "z": round(q[1], 3), "rotY": round(q[2], 3)}
        return m

    def building_msgs(self) -> List[Dict[str, Any]]:
        ids = dict.fromkeys([*self.states, *self.styles, *self.jobs])
        return [self.building_msg(b) for b in ids]

    def _send_building(self, bid: str) -> None:
        self._sent[bid] = (self.jobs.get(bid) or self.states.get(bid) or {}).get("progress", 1.0)
        self.bus.push("all", self.building_msg(bid))

    def _on_sold(self, building: str = "", **_: Any) -> None:
        """Табличка на участке: свободен или продан."""
        if self.state_of(building) == "plot":
            self._send_building(building)

    def _changed(self, bid: str) -> None:
        self.bus.emit("building_state", id=bid, state=self.state_of(bid))
        self._send_building(bid)

    def login_messages(self, pid: Any) -> List[Dict[str, Any]]:
        """После welcome, по порядку. Объявление, которого игрок ещё не видел, помечено `unread` ровно один раз."""
        out = ([self.builder.list_msg()] if self.builder is not None else []) + self.building_msgs()
        b = self.board_msg()
        if self.board and self.seen.get(str(_pid(pid)), 0) < self.board["id"]:
            b["unread"] = True
            self.seen[str(_pid(pid))] = self.board["id"]
        out += [b, self.apps_msg(pid)]
        for a in self.apps.values():
            if a["pid"] == _pid(pid) and a.get("news"):
                a["news"] = False
                out.append({"type": "toast", "text": self._verdict(a), "kind": "info"})
        if self.is_mayor(pid):
            mark = len(self.bus.outbox)
            self.send_mayor(pid)
            out += [m for _, m in self.bus.outbox[mark:]]
            del self.bus.outbox[mark:]
        elif self._deputy(pid):
            out.append(self._city_apps(pid))
        return out

    # ------------------------------------------------------------------ заместители (права даёт и проверяет city.py)
    def _deputy(self, pid: Any) -> List[str]:
        city = getattr(self.sim, "city", None)
        return city.rights(pid) if city is not None and not self.is_mayor(pid) else []

    def _city_apps(self, pid: Any) -> Dict[str, Any]:
        mark = len(self.bus.outbox)
        self.sim.city.send_apps(pid)
        m = self.bus.outbox[mark][1]
        del self.bus.outbox[mark:]
        return m

    def _watch_deputies(self) -> None:
        """Назначенный или снятый заместитель сразу видит свой кабинет или теряет его."""
        for pid in list(self.sim.players):
            r = self._deputy(pid)
            if r != self._deputies.get(pid, []):
                self._deputies[pid] = r
                if self._online(pid) and not self.is_mayor(pid):
                    self.sim.city.send_apps(pid)

    # ------------------------------------------------------------------ доска объявлений
    def board_msg(self) -> Dict[str, Any]:
        b = self.board or {"id": 0, "title": "", "text": "", "by": "", "at": 0}
        view = lambda x: {k: x[k] for k in ("id", "title", "text", "by", "at")}
        return {"type": "board", **view(b), "head": "Объявления мэра" if self.title == TITLES[1] else "Объявления губернатора", "pinned": [view(x) for x in self.pinned], "history": [view(x) for x in reversed(self.history)]}

    def open_board(self, pid: Any) -> None:
        """Игрок читает доску: текст, свои заявки, у мэра — очередь."""
        if self.board:
            self.seen[str(_pid(pid))] = self.board["id"]
        self.send_apps(pid)
        self.send_mayor(pid)
        self.bus.push(("player", pid), {**self.board_msg(), "open": True})

    def _announce(self, pid: Any, d: Dict[str, Any]) -> str:
        title, text = plain(d.get("title"), TITLE_MAX), plain(d.get("text"), TEXT_MAX, LINES_MAX)
        if title is None:
            return f"Заголовок не длиннее {TITLE_MAX} знаков"
        if text is None:
            return f"Текст не длиннее {TEXT_MAX} знаков и {LINES_MAX} строк"
        if not title or not text:
            return "Напишите заголовок и текст"
        b = {"id": self.next_board, "title": title, "text": text, "by": self._name(pid), "at": round(time.time())}
        self.next_board += 1
        self.board = b
        self.history = (self.history + [b])[-HISTORY:]
        if d.get("pin") is True:
            self.pinned = ([b] + self.pinned)[:PINNED_MAX]
        for p in self.sim.players:
            if self._online(p):
                self.seen[str(p)] = b["id"]
        self._audit(pid, "announce", f"Объявление: {title}")
        self.bus.push("all", {**self.board_msg(), "fresh": True})
        at = next((i for i in self.sim.slots.items.values() if i.get("ref") == "board_hall"), None)
        ev = {"type": "event", "id": f"board_{b['id']}", "kind": "announcement", "title": title, "text": "У ратуши висит новое объявление", "icon": "scroll", "place": "Доска объявлений"}
        if at:
            ev.update(x=at["x"], z=at["z"])
        self.bus.push("all", ev)
        self.bus.emit("announcement", id=b["id"], title=title)
        return ""

    def _unannounce(self, pid: Any, d: Dict[str, Any]) -> str:
        i = d.get("id", self.board["id"] if self.board else None)
        x = next((h for h in [*self.history, *self.pinned] if h["id"] == i), None) if isinstance(i, int) and not isinstance(i, bool) else None
        if x is None:
            return "Такого объявления уже нет"
        self.history = [h for h in self.history if h["id"] != i]
        self.pinned = [h for h in self.pinned if h["id"] != i]
        if self.board and self.board["id"] == i:
            self.board = None
        self._audit(pid, "unannounce", f"Снято объявление: {x['title']}")
        self.bus.push("all", self.board_msg())
        return ""

    # ------------------------------------------------------------------ площадка
    def bounds(self, bid: str) -> Tuple[float, float, float, float]:
        """Дом с крыльцом и пристройками, локальные x0, z0, x1, z1. Так же считает frontend/js/board/index.js."""
        b = self.buildings[bid]
        x0, z0, x1, z1 = -b["w"] / 2, -b["d"] / 2, b["w"] / 2, b["d"] / 2
        for q in [*b.get("supports", ()), *b.get("colliders", ())]:
            r = q.get("r")
            c, s = abs(math.cos(q.get("rotY") or 0)), abs(math.sin(q.get("rotY") or 0))
            ex, ez = (r, r) if r else (q["hw"] * c + q["hd"] * s, q["hw"] * s + q["hd"] * c)
            x0, z0, x1, z1 = min(x0, q["x"] - ex), min(z0, q["z"] - ez), max(x1, q["x"] + ex), max(z1, q["z"] + ez)
        return x0, z0, x1, z1

    def _world(self, bid: str, lx: float, lz: float) -> Tuple[float, float]:
        b = self.buildings[bid]
        c, s = math.cos(b["rotY"]), math.sin(b["rotY"])
        return b["x"] + lx * c + lz * s, b["z"] - lx * s + lz * c

    def _local(self, bid: str, x: float, z: float) -> Tuple[float, float]:
        b = self.buildings[bid]
        c, s, dx, dz = math.cos(b["rotY"]), math.sin(b["rotY"]), x - b["x"], z - b["z"]
        return dx * c - dz * s, dx * s + dz * c

    def _on_lot(self, bid: str, x: float, z: float, pad: float) -> bool:
        x0, z0, x1, z1 = self.bounds(bid)
        lx, lz = self._local(bid, x, z)
        return x0 - pad < lx < x1 + pad and z0 - pad < lz < z1 + pad

    def _fence(self, bid: str, on: bool) -> bool:
        """Огороженная площадка — сплошное препятствие: внутрь не войти ни игроку, ни жителю. True — что-то изменилось."""
        if bool(self._walls.get(bid)) == on:
            return False
        ph, key, b = self.sim.physics, "site:" + bid, self.buildings[bid]
        self._walls[bid] = on
        if on and key in ph._parts:
            ph.set_building(key, True)
            return True
        if on:
            x0, z0, x1, z1 = self.bounds(bid)
            q = {"t": "b", "x": (x0 + x1) / 2, "z": (z0 + z1) / 2, "hw": (x1 - x0) / 2 + FENCE, "hd": (z1 - z0) / 2 + FENCE, "rotY": 0.0, "y0": (b.get("y") or 0.0) - 0.5, "y1": (b.get("y") or 0.0) + 1.6}
            ph._add_collider(q, b["x"], b["z"], math.cos(b["rotY"]), math.sin(b["rotY"]), b["rotY"], key)
            return True
        ph.set_building(key, False)
        return True

    def _land(self, x: float, z: float) -> float:
        """Высота земли: в большом городе участки бывают на склоне."""
        ph = self.sim.physics
        return ph.height(x, z) if getattr(ph, "relief", None) else 0.0

    def _spot(self, bid: str) -> Tuple[float, float, float]:
        """Где стоять перед табличкой участка, лицом к ней."""
        x0, _, x1, z1 = self.bounds(bid)
        rot = self.buildings[bid]["rotY"] + math.pi
        for lx in (x1 * 0.45, x0 * 0.45, 0.0, x1 * 0.8, x0 * 0.8):
            for dz in (0.75, 0.6, 1.0):
                x, z = self._world(bid, lx, z1 + FENCE + dz)
                if self.sim.physics.can_stand(x, z, self._land(x, z), 0.3):
                    return x, z, rot
        x, z = self._world(bid, x1 * 0.45, z1 + FENCE + 0.75)
        p = self.sim.nav.nearest_free(x, self._land(x, z), z, 4.0)
        return (p[0], p[2], rot) if p else (x, z, rot)

    def _place(self, bid: str) -> None:
        """Физика, навигация, предметы и табличка — по текущему состоянию дома."""
        here, st, sim = self.is_present(bid), self.state_of(bid), self.sim
        items = sim.slots.items
        if not here:
            for who in [w for w, (i, _) in list(getattr(sim.slots, "_by", {}).items()) if (items.get(i) or {}).get("b") == bid]:
                sim.slots.release(who)
        changed = self._fence(bid, st in STAGES and not here)
        doors = getattr(sim, "doors", None)
        if not here and doors is not None:
            for d in self.buildings[bid].get("doors", ()):
                doors._st.pop(d["id"], None)
            doors.guests = {k: g for k, g in doors.guests.items() if k[1] != bid}
        if here and self.builder is not None:
            self.builder.enter(bid)
        if not sim.nav.set_building(bid, here) and changed:      # тот же пустырь, но с забором или уже без него
            sim.nav.set_building(bid, not here)
            sim.nav.set_building(bid, here)
        if here:
            for it in self._stash.pop(bid, ()):
                items.setdefault(it["id"], it)
        elif bid not in self._stash:
            self._stash[bid] = [i for i in items.values() if i.get("b") == bid]
            for it in self._stash[bid]:
                items.pop(it["id"], None)
        sid = "site/" + bid
        items.pop(sid, None)
        if st != "built" or bid in self.jobs:
            x, z, rot = self._spots[bid] = self._spots.get(bid) or self._spot(bid)
            label = "Подать заявку на участок" if st == "plot" else "Поработать на площадке"
            sim.slots._add({"id": sid, "kind": "site", "label": label, "x": x, "y": self._land(x, z), "z": z, "rotY": rot, "ref": sid, "tags": ["site"], "slots": []}, None)
        self._sync_houses()
        if changed and self._walls.get(bid):
            self._free_yard(bid)

    def _free_yard(self, bid: str) -> None:
        """Забор может отрезать задний двор: тех, кто остался в нём, выводим к улице."""
        la, b = self.sim.nav.layers[0], self.buildings[bid]
        x, z, _ = self._spots[bid]
        street = la.comp[la.cell(x, z)]
        for who, o in self._everybody():
            if o.y > (b.get("y") or 0.0) + 3 or (o.x - b["x"]) ** 2 + (o.z - b["z"]) ** 2 > 400 or self.sim.physics.locate(o.x, o.y, o.z)[0] is not None:
                continue
            p = self.sim.nav.nearest_free(o.x, o.y, o.z, 1.5)
            if p is None or la.comp[la.cell(p[0], p[2])] != street:
                self._carry(who, o, (x, self._land(x, z), z), bid)

    def _sync_houses(self) -> None:
        """Новичкам раздают только построенные дома, где не живут жители."""
        homes = getattr(self.sim, "homes", None)
        if homes is None:
            return
        busy = set(homes.npc_home.values())
        ids = [b for b, v in self.buildings.items() if v.get("playerHome") or b in self.player_built]
        homes.player_houses = sorted(b for b in ids if self.state_of(b) == "built" and b not in busy)

    # ------------------------------------------------------------------ ход работ
    def _start(self, kind: str, bid: str, style: Optional[Dict[str, str]], owner: Optional[int], app: Optional[int],
               design: Optional[Dict[str, Any]] = None) -> None:
        base = {"progress": 0.0, "work": 0.0, "owner": owner, "app": app, "material": 0.0, "helpers": {}}
        if kind == "repaint":
            self.jobs[bid] = {**base, "need": WORK_HOURS["repaint"], "style": dict(style or {})}
            self._place(bid)
            return self._send_building(bid)
        if kind == "build":
            if self.builder is not None:
                self.builder.build(bid, design)
                if design:
                    self.styles.pop(bid, None)                  # цвета прежнего дома
            if style and not design:
                self.styles[bid] = dict(style)
            else:
                self.styles.pop(bid, None)
            self.states[bid] = {**base, "state": "construction", "need": WORK_HOURS["construction"]}
            self._clear(bid)
            self._place(bid)
        else:
            self.states[bid] = {**base, "state": "demolition", "need": WORK_HOURS["demolition"], "evacuate": EVACUATE}
            self._sync_houses()                       # сюда больше никого не заселяют
            self._rehouse(bid)
            for p, b in list(self.sim.players.items()):
                if self._online(p) and self.sim.physics.locate(b.x, b.y, b.z)[0] == bid:
                    self._toast(p, "Дом сносят. Выходите, у вас меньше минуты", "warn")
        self._changed(bid)

    def tick(self, dt: float) -> None:
        if self.office is not None:
            self.sim.guard.run("office", self.office.tick, dt)
        for bid, s in list(self.states.items()):
            if s["state"] == "demolition" and s.get("evacuate", 0) > 0:
                s["evacuate"] = max(0.0, s["evacuate"] - dt)
                if s["evacuate"] == 0 or s["evacuate"] < EVACUATE - 8 and not self._inside(bid):
                    s["evacuate"] = 0
                    self._clear(bid)
                    self._place(bid)
                    self._send_building(bid)
        self._acc += dt
        if self._acc < 1.0:
            return
        sec, self._acc = self._acc, 0.0
        now = self._now()
        dh = 0.0 if self._last_h is None else max(0.0, min(48.0, now - self._last_h))
        self._last_h = now
        crew = dh * (1.0 if 8 <= self.sim.clock.hour < 20 else NIGHT_RATE)
        for bid in [b for b, s in self.states.items() if s["state"] in STAGES and not s.get("evacuate")] + list(self.jobs):
            self._add(bid, crew)
        self._work_tick(dh, sec)
        self._watch_deputies()

    def _job(self, bid: Any) -> Optional[Dict[str, Any]]:
        if not isinstance(bid, str):
            return None
        s = self.states.get(bid)
        return self.jobs.get(bid) or (s if s and s["state"] in STAGES and not s.get("evacuate") else None)

    def _add(self, bid: str, hours: float) -> None:
        w = self._job(bid)
        if w is None or hours <= 0:
            return
        before = self.stage(bid)
        w["work"] = min(w["need"], w["work"] + hours)
        w["progress"] = w["work"] / w["need"]
        if w["work"] >= w["need"] - 1e-6:
            self._finish(bid)
        elif self.stage(bid) != before or w["progress"] - self._sent.get(bid, 0.0) >= 0.01:
            self._send_building(bid)

    def _finish(self, bid: str) -> None:
        job, s = self.jobs.pop(bid, None), self.states.get(bid)
        w, addr = job or s, self._address(bid)
        for p in [p for p, q in self.work.items() if q["b"] == bid]:
            self._work_stop(p)
        if job:
            self.styles.setdefault(bid, {}).update(job["style"])
            self._place(bid)
            self._send_building(bid)
            text = f"Дом покрашен: {addr}"
        elif s["state"] == "construction":
            self._clear(bid)
            self.states[bid] = {"state": "built", "progress": 1.0}
            b = self.buildings[bid]
            if not b.get("playerHome") and bid not in self.player_built:
                self.player_built.append(bid)
            self._place(bid)
            for src in (getattr(self.sim.economy, "condition", None), self.sim.homes._condition):
                if isinstance(src, dict):
                    src[bid] = 100.0
            self._changed(bid)
            if w["owner"] is not None:
                who, est = f"p:{w['owner']}", self._estate
                stays = est is not None and self._owner(bid) == who and any(r.get("lived") for r in est.mine(who))
                if est is None or self._owner(bid) != who:     # купленный участок заселяет estate.py по building_finished
                    self._settle(w["owner"], bid, f"{bid}/bed_main")
                if self._online(w["owner"]):
                    self._toast(w["owner"], f"Ваш второй дом готов: {addr}" if stays else f"Новоселье! Ваш новый дом: {addr}", "good")
            self.bus.emit("building_finished", building=bid, owner=None if w["owner"] is None else f"p:{w['owner']}")
            text = f"Построен новый дом: {addr}"
        else:
            self.states[bid] = {"state": "plot", "progress": 0.0}
            if self.builder is not None:
                self.builder.cleared(bid)
            self.styles.pop(bid, None)
            self._deed(bid)
            self._place(bid)
            self._changed(bid)
            text = f"Участок свободен: {addr}"
        for p, h in w["helpers"].items():
            self.sim.economy.reward(p, xp=10 + round(h * 5), rep=1, why="помощь на стройке")
        self.log.append({"t": round(time.time()), "who": None, "cmd": "finish", "text": text})
        a = self.apps.get(w.get("app") or 0)
        if a:
            if a["kind"] != "demolish" and self._estate is not None and self._owner(bid) == f"p:{a['pid']}":
                self._estate.add_spent(bid, a["money"])
            self._close(a, "done", a["comment"])
        else:
            self.bus.push("all", {"type": "toast", "text": text, "kind": "info"})
        self._to_mayor()

    # ------------------------------------------------------------------ люди
    def _everybody(self) -> List[Tuple[str, Any]]:
        s = self.sim
        return [(f"p:{p}", b) for p, b in s.players.items()] + [(o.eid, o) for q in (s.npcs, s.pets) for o in q.values()]

    def _inside(self, bid: str) -> List[Tuple[str, Any]]:
        loc = self.sim.physics.locate
        return [(w, b) for w, b in self._everybody() if loc(b.x, b.y, b.z)[0] == bid]

    def _clear(self, bid: str) -> None:
        """Вывести всех из дома и с площадки. После этого внутри не остаётся никого."""
        ph, nav = self.sim.physics, self.sim.nav
        _, _, _, z1 = self.bounds(bid)
        ox, oz = self._world(bid, 0.0, z1 + FENCE + 1.1)
        oy = self._land(ox, oz)
        out = nav.nearest_free(ox, oy, oz, 5.0) or (ox, oy, oz)
        for who, b in self._everybody():
            if ph.locate(b.x, b.y, b.z)[0] != bid and not (b.y < (self.buildings[bid].get("y") or 0.0) + 4 and self._on_lot(bid, b.x, b.z, FENCE + 0.35)):
                continue
            if who.startswith("p:") and not self._online(who) and self.sim.homes.home_of(who) and self.sim.homes.home_of(who)["building"] != bid:
                self.sim.homes._lay(str(_pid(who)))
                if ph.locate(b.x, b.y, b.z)[0] != bid:
                    continue
            self._carry(who, b, out, bid)

    def _carry(self, who: str, b: Any, near: Tuple[float, float, float], bid: str) -> None:
        """Переставить тело рядом с точкой, но не на площадку."""
        ph, nav, p = self.sim.physics, self.sim.nav, near
        for _ in range(8):
            q = nav.random_point(near, 2.5)
            if ph.locate(*q[:3])[0] is None and not self._on_lot(bid, q[0], q[2], FENCE + 0.35):
                p = q
                break
        self.sim.slots.release(who)
        b.x, b.y, b.z = p[:3]
        if who.startswith("p:"):
            b.slot, b.anim, b.location = None, "idle", ph.locate(*p[:3])
            self.bus.push(("player", who), {"type": "correct", "pos": [round(v, 3) for v in p[:3]], "rot": round(b.rot, 3)})
            return
        if who.startswith("n:"):
            self.sim._free(b)
        b.seated = b._exit = None
        b.stop()
        b.locate()
        b.end_act() if hasattr(b, "end_act") else b._restart()

    def _free_house(self) -> Optional[str]:
        homes = self.sim.homes
        taken = homes._taken()
        free = [h for h in homes.player_houses if not any(b in taken for b in homes.beds(h))]
        return free[-1] if free else None

    def _rehouse(self, bid: str) -> None:
        """Сначала новый дом каждому жильцу, потом снос: своя кровать остаётся у всех."""
        homes = self.sim.homes
        npcs = [w[2:] for w in homes.residents_of(bid) if w.startswith("n:")]
        if npcs:
            home = self._free_house()
            for i, rid in enumerate(npcs):
                bed = f"{home}/{('bed_main', 'bed_2')[i]}" if home and i < 2 else self._inn_bed()
                self._move_npc(rid, bed.split("/")[0], bed)
            self._sync_houses()
        for p, h in homes.homes.items():
            if (h.get("own") or {}).get("building") == bid:
                h["own"]["building"], h["own"]["bed"] = homes._pick_bed()
            if h.get("building") == bid and h.get("bed"):
                h["bed"] = None
                b, bed = homes._pick_bed()
                self._settle(int(p), b, bed)
                if self._online(p):
                    self._toast(p, f"Ваш дом сносят. Теперь вы живёте здесь: {self._address(b)}", "warn")

    def _inn_bed(self) -> str:
        homes = self.sim.homes
        taken = set(homes._taken()) | {b for b, w in homes.npc_beds.items() if w}
        beds = homes.beds("pub_inn")
        return next((b for b in beds if b not in taken), beds[-1])

    def _move_npc(self, rid: str, building: str, bed: str) -> None:
        homes, old = self.sim.homes, self.sim.homes.npc_home.get(rid)
        homes.npc_home[rid] = building
        for w in homes.npc_beds.values():
            if rid in w:
                w.remove(rid)
        homes.npc_beds.setdefault(bed, []).append(rid)
        self.moved[rid] = [building, bed]
        for b, add in ((old, False), (building, True)):
            q = self.buildings.get(b)
            if q is not None and b != "pub_inn":
                q["owners"] = [o for o in q.get("owners") or () if o != rid] + ([rid] if add else [])
                self.bus.push("all", {"type": "home_owners", "buildingId": b, "names": homes.owner_names(b)})
        self.bus.emit("rehoused", who="n:" + rid, building=building, bed=bed)

    def _settle(self, pid: int, building: str, bed: str) -> None:
        homes, p = self.sim.homes, str(pid)
        h = homes.homes.get(p)
        if h is None:
            homes.assign(pid)
            h = homes.homes[p]
        old = h.get("building")
        h.update(building=building, bed=bed)
        for k in ("own", "family"):
            h.pop(k, None)
        if old and old != building:
            self.bus.push("all", {"type": "home_owners", "buildingId": old, "names": homes.owner_names(old)})
        homes._announce(p)
        if self._body(pid) is not None and not self._online(pid):
            homes.go_home_offline(pid)

    # ------------------------------------------------------------------ помощь на стройке
    def _on_interacted(self, who: Any = None, id: Any = None, action: Any = None, **_: Any) -> None:
        if not isinstance(id, str) or not id.startswith("site/") or not str(who).startswith("p:"):
            return
        bid = id[5:]
        if self.state_of(bid) == "plot":
            self.bus.push(("player", who), {**self.apps_msg(who), "open": True, "buildingId": bid})
        else:
            self._work_start(who, bid)

    def _on_builder(self, building: Any = None, who: Any = None, hours: float = 0.0, **_: Any) -> None:
        if str(who).startswith("n:"):
            self._add(building, min(2.0, float(hours or 0)) * BUILDER_RATE)

    def _work_start(self, pid: Any, bid: Any) -> None:
        me, b, w = _pid(pid), self._body(pid), self._job(bid)
        if w is None or b is None:
            return self._toast(pid, "Здесь сейчас нет работ", "warn")
        x, z, rot = self._spots[bid]
        if self.sim.physics.locate(b.x, b.y, b.z)[0] is not None or not self._on_lot(bid, b.x, b.z, FENCE + 2.2) and math.hypot(b.x - x, b.z - z) > 2.5:
            return self._toast(pid, "Подойдите к площадке", "warn")
        if me in self.work:
            return
        if b.slot or getattr(b, "carry", None) not in (None, "umbrella"):
            return self._toast(pid, "Сначала освободите руки", "warn")
        q = self.buildings[bid]
        b.rot = math.atan2(q["x"] - b.x, q["z"] - b.z)
        b.anim, b.prop = "hammer", "hammer"
        self.work[me] = {"b": bid, "x": b.x, "z": b.z, "h": 0.0, "own": w.get("owner") == me}
        self.bus.push(("player", pid), {"type": "act", "anim": "hammer", "prop": "hammer", "sec": 0, "loop": True, "label": "Работа на площадке"})
        self._toast(pid, "Вы помогаете бригаде. Отойдите, чтобы закончить", "good")

    def _work_tick(self, dh: float, sec: float) -> None:
        for p, w in list(self.work.items()):
            b, job = self._body(p), self._job(w["b"])
            v = getattr(self.sim, "vitals", None)
            tired = v is not None and v.ensure(p)["energy"] <= 5
            if b is None or job is None or tired or not self._online(p) or math.hypot(b.x - w["x"], b.z - w["z"]) > 0.6:
                self._work_stop(p, "Вы слишком устали, отдохните" if tired else "")
                continue
            b.anim, b.prop = "hammer", "hammer"
            w["h"] += dh
            job["helpers"][f"p:{p}"] = job["helpers"].get(f"p:{p}", 0.0) + dh
            self._add(w["b"], dh * PLAYER_RATE)

    def _work_stop(self, pid: int, text: str = "") -> None:
        w = self.work.pop(pid, None)
        if w is None:
            return
        b = self._body(pid)
        if b is not None and b.anim == "hammer":
            b.anim, b.prop = "idle", None
        self.bus.push(("player", pid), {"type": "act", "anim": "idle", "prop": None, "sec": 0, "loop": False, "label": ""})
        pay = 0 if w["own"] else int(round(w["h"] * HELP_WAGE))
        self.sim.economy.reward(pid, money=pay, xp=int(w["h"] * 4), why="работа на стройке")
        self.bus.emit("worked", who=f"p:{pid}", building="poi_site", station="site/" + w["b"], minutes=round(w["h"] * 60, 1), pay=pay, final=True)
        done = f"Отработано {round(w['h'] * 60)} мин" + (f", заработано {money_text(pay)}" if pay else "")
        self._toast(pid, f"{text}. {done}" if text else done, "good")

    def _material(self, pid: Any, d: Dict[str, Any]) -> None:
        bid, item, n = d.get("buildingId"), d.get("item"), d.get("qty", 1)
        w, eco, who = self._job(bid), self.sim.economy, f"p:{_pid(pid)}"
        if w is None or not isinstance(item, str) or item not in MATERIAL_HOURS or isinstance(n, bool) or not isinstance(n, int) or not 1 <= n <= 99:
            return self._toast(pid, "Этот материал здесь не нужен", "warn")
        if (item == "paint") != (bid in self.jobs) or self.state_of(bid) == "demolition":
            return self._toast(pid, "Этот материал здесь не нужен", "warn")
        b = self._body(pid)
        if b is None or not self._on_lot(bid, b.x, b.z, FENCE + 3.0):
            return self._toast(pid, "Принесите материалы к площадке", "warn")
        room = MATERIAL_MAX - w["material"]
        n = min(n, eco.count(who, item), math.ceil(room / MATERIAL_HOURS[item] - 1e-6))
        if n <= 0:
            return self._toast(pid, "Материалов на площадке достаточно" if room <= 1e-6 else "У вас нет такого материала", "info")
        eco.take(who, item, n, "материалы на стройку")
        h = n * MATERIAL_HOURS[item]
        w["material"] += h
        w["helpers"][who] = w["helpers"].get(who, 0.0) + h / 4
        self._toast(pid, f"Передано бригаде: {eco.items[item]['name'].lower()} × {n}", "good")
        self._add(bid, h)

    # ------------------------------------------------------------------ сохранение
    def to_state(self) -> Dict[str, Any]:
        return {"states": self.states, "styles": self.styles, "jobs": self.jobs, "apps": list(self.apps.values()), "moved": self.moved, "player_built": self.player_built,
                "board": self.board, "pinned": self.pinned, "history": self.history, "seen": self.seen, "log": list(self.log), "denied": list(self.denied),
                "title": self.title, "styled": self.styled, "next": [self.next_app, self.next_board]}

    def load_state(self, st: Optional[Dict[str, Any]]) -> None:
        st = st or {}
        known = lambda d: {k: dict(v) for k, v in (d or {}).items() if k in self.buildings}
        if self.builder is not None:
            self.builder.restore()
        before = set(self.states)
        self.states.update(known(st.get("states")))
        self.styles, self.jobs = known(st.get("styles")), known(st.get("jobs"))
        self.apps = {int(a["id"]): dict(a) for a in st.get("apps", ()) if a.get("building") in self.buildings}
        self.player_built = [b for b in st.get("player_built", ()) if b in self.buildings]
        self.board, self.pinned, self.history = st.get("board"), list(st.get("pinned", ())), list(st.get("history", ()))
        self.seen = {str(k): int(v) for k, v in (st.get("seen") or {}).items()}
        self.log, self.denied = deque(st.get("log", ()), maxlen=LOG_MAX), deque(st.get("denied", ()), maxlen=50)
        self.next_app, self.next_board = st.get("next", (1, 1))
        self.title = st.get("title") if st.get("title") in TITLES else TITLES[0]
        self.styled = bool(st.get("styled"))
        for rid, (building, bed) in (st.get("moved") or {}).items():
            if rid in self.sim.homes.npc_home and building in self.buildings:
                self._move_npc(rid, building, bed)
        for bid in [b for b, s in self.states.items() if s["state"] in ("plot", "construction")] + self.player_built:
            self._deed(bid)
        for bid in before | set(self.states) | set(self.jobs):
            self._place(bid)
        for bid in self.states:
            self.bus.emit("building_state", id=bid, state=self.state_of(bid))
