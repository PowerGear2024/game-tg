"""Game time, seasons and weather. 1 game hour = GAME_HOUR_SECONDS real seconds; a season lasts 3 game days."""
from __future__ import annotations

import math
import os
import random
from typing import Any, Optional

SEASONS = ("spring", "summer", "autumn", "winter")
SEASON_DAYS = 3
HOUR_SECONDS = float(os.environ.get("GAME_HOUR_SECONDS", "120") or 120)
START_HOUR = 7.0


class Clock:
    def __init__(self, bus: Any = None, hour_seconds: float = HOUR_SECONDS, start: float = START_HOUR) -> None:
        self.bus = bus
        self.hour_seconds = max(1.0, float(hour_seconds))
        self.abs_hours = float(start)
        self.speed = 1.0
        self.forced: Optional[str] = None          # holiday mode keeps one season whatever the day is

    @property
    def hour(self) -> float:
        return self.abs_hours % 24.0

    @property
    def day(self) -> int:
        return int(self.abs_hours // 24)

    @property
    def weekday(self) -> int:
        return self.day % 7

    @property
    def is_weekend(self) -> bool:
        return self.weekday >= 5

    @property
    def season(self) -> str:
        return SEASONS[self.season_index]

    @property
    def season_index(self) -> int:
        return SEASONS.index(self.forced) if self.forced else (self.day // SEASON_DAYS) % 4

    def force_season(self, season: Optional[str]) -> None:
        """'winter' = it is winter until force_season(None). Not saved: whoever forces it does so again after a restart."""
        old, self.forced = self.season, season if season in SEASONS else None
        if self.season != old and self.bus is not None:
            self.bus.emit("season", season=self.season, old=old)
            self.bus.push("all", self.payload())

    @property
    def season_progress(self) -> float:
        if self.forced:
            return 0.5
        return (self.abs_hours / 24.0 % SEASON_DAYS) / SEASON_DAYS

    def is_dark(self) -> bool:
        a, b = {"summer": (4.8, 21.3), "winter": (7.8, 17.2)}.get(self.season, (6.2, 19.4))
        return not a <= self.hour < b

    def hours(self, seconds: float) -> float:
        """Real seconds -> game hours."""
        return seconds * self.speed / self.hour_seconds

    def tick(self, dt: float) -> None:
        a = self.abs_hours
        self.abs_hours = a + self.hours(dt)
        if self.bus is None:
            return
        for h in range(math.floor(a) + 1, math.floor(self.abs_hours) + 1):
            self.bus.emit("hour", hour=h % 24, day=h // 24, abs_hours=float(h))
            if h % 24 == 0:
                self.bus.emit("day", day=h // 24, weekday=(h // 24) % 7, season=self.season)

    def set_hour(self, hour: float) -> None:
        """Jump forward to the next time the clock shows `hour`."""
        d = (float(hour) - self.hour) % 24.0
        self.abs_hours += d

    def set_season(self, season: str) -> None:
        if season in SEASONS:
            self.forced = None
            while self.season != season:
                self.abs_hours += 24.0

    def payload(self) -> dict:
        return {"type": "clock", "absHours": round(self.abs_hours, 4), "hour": round(self.hour, 4), "day": self.day,
                "weekday": self.weekday, "season": self.season, "hourSeconds": round(self.hour_seconds / self.speed, 3)}

    def to_state(self) -> dict:
        return {"abs_hours": self.abs_hours}

    def load_state(self, st: Optional[dict]) -> None:
        if st and "abs_hours" in st:
            self.abs_hours = float(st["abs_hours"])


# season -> kind -> next kinds with weights. Rain and storm turn to snow only when it is really cold.
_NEXT: dict[str, dict[str, dict[str, float]]] = {
    "spring": {"sunny": {"sunny": 4, "cloudy": 5, "fog": 1}, "cloudy": {"sunny": 5, "rain": 4, "cloudy": 2},
               "rain": {"cloudy": 6, "sunny": 2, "storm": 1, "fog": 1}, "storm": {"rain": 5, "cloudy": 4},
               "fog": {"sunny": 5, "cloudy": 4}, "snow": {"cloudy": 6, "rain": 3}},
    "summer": {"sunny": {"sunny": 7, "cloudy": 4}, "cloudy": {"sunny": 6, "rain": 2, "storm": 1.4, "cloudy": 1},
               "rain": {"cloudy": 4, "sunny": 5, "storm": 1}, "storm": {"rain": 5, "cloudy": 3, "sunny": 1},
               "fog": {"sunny": 7, "cloudy": 2}, "snow": {"cloudy": 1}},
    "autumn": {"sunny": {"sunny": 3, "cloudy": 6, "fog": 2}, "cloudy": {"sunny": 3, "rain": 6, "cloudy": 2, "fog": 1},
               "rain": {"cloudy": 6, "rain": 2, "storm": 1.2, "fog": 1}, "storm": {"rain": 6, "cloudy": 3},
               "fog": {"cloudy": 5, "sunny": 3, "rain": 1}, "snow": {"cloudy": 5, "rain": 2}},
    "winter": {"sunny": {"sunny": 4, "cloudy": 5, "snow": 2}, "cloudy": {"snow": 7, "sunny": 3, "cloudy": 1, "fog": 1},
               "snow": {"cloudy": 5, "snow": 3, "sunny": 2}, "rain": {"snow": 5, "cloudy": 3}, "storm": {"snow": 5, "cloudy": 3},
               "fog": {"cloudy": 4, "snow": 3, "sunny": 2}},
}
_DURATION = {"sunny": (4, 10), "cloudy": (2, 5), "rain": (1.5, 5), "storm": (0.7, 2), "fog": (1.5, 3.5), "snow": (2, 7)}
_WIND = {"sunny": 0.18, "cloudy": 0.35, "rain": 0.45, "storm": 0.95, "fog": 0.05, "snow": 0.3}
_TEMP = {"spring": 11.0, "summer": 23.0, "autumn": 9.0, "winter": -5.0}
_TEMP_KIND = {"sunny": 2.5, "cloudy": -1.0, "rain": -3.0, "storm": -4.5, "fog": -2.0, "snow": -2.0}
KINDS = tuple(_DURATION)
NAMES_RU = {"sunny": "ясно", "cloudy": "облачно", "rain": "дождь", "storm": "гроза", "fog": "туман", "snow": "снег"}


def _ease(v: float, to: float, dt: float, tau: float) -> float:
    return to + (v - to) * math.exp(-dt / tau)


class Weather:
    """`kind` is the current state; everything numeric moves smoothly towards the values this kind implies.
    `intensity` 0..1 fades precipitation in and out, `wet`/`snow` accumulate on the ground."""

    def __init__(self, clock: Clock, bus: Any = None, seed: int = 0) -> None:
        self.clock, self.bus = clock, bus
        self.rng = random.Random(seed * 7919 + 17)
        self.kind = "sunny"
        self.wind, self.wet, self.snow, self.intensity = 0.2, 0.0, 0.0, 1.0
        self.gust = 0.0
        self.temp = _TEMP[clock.season]
        self.next_at = clock.abs_hours + 7.0
        self.forced_snow: Optional[float] = None   # least depth of snow while a holiday asks for it
        self.live: Optional[dict] = None           # real city weather snapshot (Open-Meteo)
        self.manual_override: bool = False         # dev override pauses live weather updates

    @property
    def precipitation(self) -> bool:
        return self.kind in ("rain", "storm", "snow")

    @property
    def raining(self) -> bool:
        return self.kind in ("rain", "storm") and self.intensity > 0.25

    def base_temp(self) -> float:
        """Mean of the season blended over its borders, plus the daily wave (coldest at 5, warmest at 15)."""
        c = self.clock
        i, p = c.season_index, c.season_progress
        t = _TEMP[SEASONS[i]]
        if p < 0.2:
            t += (_TEMP[SEASONS[i - 1]] - t) * 0.5 * (1 - p / 0.2)
        elif p > 0.8:
            t += (_TEMP[SEASONS[(i + 1) % 4]] - t) * 0.5 * (p - 0.8) / 0.2
        return t - 4.5 * math.cos((c.hour - 3.0) / 24 * 2 * math.pi)

    @property
    def real(self) -> bool:
        """The weather of the real city is shown: it is known, no dev command holds the weather and the season of the game is the one outside."""
        return self.live is not None and not self.manual_override and self.live.get("season", self.clock.season) == self.clock.season

    def _cold(self, temp: float) -> float:
        return temp if self.forced_snow is None else min(temp, -3.0)

    def force_snow(self, depth: Optional[float]) -> None:
        """Snow lies (>= depth), frost holds, it snows instead of raining. None = back to nature."""
        self.forced_snow = None if depth is None else max(0.0, min(1.0, float(depth)))
        if self.forced_snow is not None:
            self.snow, self.wet, self.temp = max(self.snow, self.forced_snow), 0.0, min(self.temp, -3.0)
            self.set("snow" if self.kind in ("rain", "storm") else self.kind)
            if self.bus:
                self.bus.push("all", self.payload())

    def apply_live(self, snap: dict, *, force: bool = False) -> bool:
        """Apply real city weather snapshot. Ignored while dev manual_override is active unless force=True."""
        if not isinstance(snap, dict):
            return False
        if self.manual_override and not force:
            self.live = dict(snap)
            return False
        if force:
            self.manual_override = False
        self.live = dict(snap)
        if not self.real:                          # the game has another season now: its own weather goes on, rain from the window would not fit
            return False
        kind = str(snap.get("kind") or "sunny")
        if kind not in _DURATION:
            kind = "sunny"
        if self.forced_snow is not None and kind in ("rain", "storm"):
            kind = "snow"
        old = self.kind
        self.kind = kind
        self.temp = self._cold(float(snap.get("temp", self.temp)))
        self.wind = min(1.0, max(0.0, float(snap.get("wind", self.wind))))
        self.wet = 0.0 if self.forced_snow is not None else min(1.0, max(0.0, float(snap.get("wet", self.wet))))
        self.snow = max(self.forced_snow or 0.0, min(1.0, max(0.0, float(snap.get("snow", self.snow)))))
        self.intensity = min(1.0, max(0.0, float(snap.get("intensity", 1.0))))
        if self.bus:
            if old != kind:
                self.bus.emit("weather", kind=kind, old=old)
            self.bus.push("all", self.payload())
        return True

    def clear_manual(self) -> None:
        self.manual_override = False
        if self.live is not None:
            self.apply_live(self.live, force=True)

    def set(self, kind: str, hours: Optional[float] = None, *, manual: bool = False) -> None:
        if kind not in _DURATION:
            return
        if manual:
            self.manual_override = True
        if self.forced_snow is not None and kind in ("rain", "storm"):
            kind = "snow"
        old, self.kind = self.kind, kind
        self.next_at = self.clock.abs_hours + (hours or self.rng.uniform(*_DURATION[kind]))
        if old != kind:
            self.intensity = 0.0
            if self.bus:
                self.bus.emit("weather", kind=kind, old=old)
                self.bus.push("all", self.payload())

    def _roll(self) -> None:
        table = _NEXT[self.clock.season].get(self.kind) or {"sunny": 1.0}
        kinds, weights = list(table), []
        t = self.base_temp()
        for k in kinds:
            w = table[k]
            if k == "snow" and t > 1.0:
                w = 0.0
            if k == "fog" and not 3 <= self.clock.hour <= 10:
                w *= 0.15
            if k == "storm" and self.clock.season == "summer" and 14 <= self.clock.hour <= 21:
                w *= 2
            weights.append(w)
        k = self.rng.choices(kinds, weights)[0] if sum(weights) > 0 else "cloudy"
        if k in ("rain", "storm") and t < -1.0:
            k = "snow"
        self.set(k)
        self.next_at = self.clock.abs_hours + self.rng.uniform(*_DURATION[k])

    def tick(self, dt: float) -> None:
        h = self.clock.hours(dt)
        if self.real:
            # Keep live city weather steady with gentle natural wind gusts
            target_wind = float(self.live.get("wind", _WIND.get(self.kind, 0.25)))
            self.gust = _ease(self.gust, self.rng.uniform(-1, 1), h, 0.05)
            self.wind = min(1.0, max(0.0, _ease(self.wind, target_wind * (1 + 0.18 * self.gust), h, 0.35)))
            self.intensity = _ease(self.intensity, float(self.live.get("intensity", 1.0)), h, 0.2)
            self.temp = _ease(self.temp, self._cold(float(self.live.get("temp", self.temp))), h, 0.3)
            self.wet = _ease(self.wet, 0.0 if self.forced_snow is not None else float(self.live.get("wet", 0.0)), h, 0.3)
            self.snow = max(self.forced_snow or 0.0, _ease(self.snow, float(self.live.get("snow", 0.0)), h, 0.3))
            return
        if self.clock.abs_hours >= self.next_at:
            self._roll()
        if self.kind == "snow" and self.temp > 3.0:      # season changed under the snowfall
            self.set("cloudy")
        self.intensity = _ease(self.intensity, 1.0, h, 0.25)
        self.temp = _ease(self.temp, self.base_temp() + _TEMP_KIND[self.kind] * self.intensity, h, 0.8)
        self.gust = _ease(self.gust, self.rng.uniform(-1, 1), h, 0.05)
        self.wind = min(1.0, max(0.0, _ease(self.wind, _WIND[self.kind] * (1 + 0.25 * self.gust), h, 0.35)))
        k = self.intensity
        if self.kind in ("rain", "storm"):
            self.wet = min(1.0, self.wet + h * k * (2.4 if self.kind == "storm" else 1.5))
            self.snow = max(0.0, self.snow - h * k * 0.25)
        else:
            dry = {"sunny": 0.42, "cloudy": 0.22, "fog": 0.03, "snow": 0.1}[self.kind] * (1 + self.wind) * max(0.3, min(1.5, self.temp / 15))
            self.wet = max(0.0, self.wet - h * dry)
        if self.kind == "snow":
            self.snow = min(1.0, self.snow + h * k * 0.22)
        if self.forced_snow is not None:
            self.temp, self.snow = min(self.temp, -1.0), max(self.snow, self.forced_snow)
        if self.temp > 0.5 and self.snow > 0:
            melt = min(self.snow, h * 0.035 * self.temp)
            self.snow -= melt
            self.wet = min(1.0, self.wet + melt * 1.2)

    def payload(self) -> dict:
        out = {"type": "weather", "kind": self.kind, "wind": round(self.wind, 3), "wet": round(self.wet, 3),
               "snow": round(self.snow, 3), "temp": round(self.temp, 1), "intensity": round(self.intensity, 3)}
        if self.real:
            out["real"] = True
            for k in ("feelsLike", "humidity", "windKmh", "cloudCover", "wmoCode", "source", "updatedAt"):
                if k in self.live:
                    out[k] = self.live[k]
        return out

    def to_state(self) -> dict:
        return {k: getattr(self, k) for k in ("kind", "wind", "wet", "snow", "temp", "intensity", "next_at")}

    def load_state(self, st: Optional[dict]) -> None:
        for k in ("kind", "wind", "wet", "snow", "temp", "intensity", "next_at"):
            if st and k in st:
                setattr(self, k, st[k])
