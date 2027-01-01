"""Real city clock (date, time, meteorological season) and live weather via Open-Meteo.

Designed for multi-city Ukrainian shards (Kharkiv, Kyiv, Lviv, Odesa, etc.):
- No API key required (https://api.open-meteo.com/v1/forecast).
- Works even on Windows Python builds without the optional `tzdata` package
  thanks to a built-in EET/EEST (Europe/Kyiv) DST fallback.
- Never raises into the simulation tick: network/parse failures keep the last
  known weather or fall back gracefully to the built-in seasonal model.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import logging
import math
import os
import time
from typing import Any, Awaitable, Callable, Dict, Optional

try:
    from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
except ImportError:  # pragma: no cover
    ZoneInfo = None  # type: ignore[assignment]
    ZoneInfoNotFoundError = Exception  # type: ignore[assignment,misc]

logger = logging.getLogger("town.realweather")

OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
DEFAULT_REFRESH_SECONDS = float(os.environ.get("REAL_WEATHER_REFRESH_SECONDS", "600") or 600)
DEFAULT_TIMEOUT_SECONDS = 8.0


def _last_sunday(year: int, month: int) -> dt.date:
    if month == 12:
        nxt = dt.date(year + 1, 1, 1)
    else:
        nxt = dt.date(year, month + 1, 1)
    last = nxt - dt.timedelta(days=1)
    offset = (last.weekday() + 1) % 7  # Sunday == 6 -> 0, Monday == 0 -> 1 ...
    return last - dt.timedelta(days=offset)


def _kyiv_offset_hours(utc_dt: dt.datetime) -> int:
    """EU / Ukraine DST rule: EEST (UTC+3) from last Sunday of March 01:00 UTC
    until last Sunday of October 01:00 UTC; otherwise EET (UTC+2)."""
    y = utc_dt.year
    start_day = _last_sunday(y, 3)
    end_day = _last_sunday(y, 10)
    dst_start = dt.datetime(y, 3, start_day.day, 1, 0, 0, tzinfo=dt.timezone.utc)
    dst_end = dt.datetime(y, 10, end_day.day, 1, 0, 0, tzinfo=dt.timezone.utc)
    return 3 if dst_start <= utc_dt < dst_end else 2


def _resolve_local_dt(time_zone: str, utc_dt: dt.datetime) -> dt.datetime:
    tz_name = (time_zone or "Europe/Kyiv").strip()
    if tz_name.upper() == "UTC":
        return utc_dt
    if ZoneInfo is not None:
        try:
            return utc_dt.astimezone(ZoneInfo(tz_name))
        except Exception:
            pass
    # Built-in fallback when tzdata is absent (common on Windows)
    if tz_name in ("Europe/Kyiv", "Europe/Kiev"):
        return utc_dt.astimezone(dt.timezone(dt.timedelta(hours=_kyiv_offset_hours(utc_dt))))
    return utc_dt


def season_of_month(month: int) -> str:
    if month in (12, 1, 2):
        return "winter"
    if month in (3, 4, 5):
        return "spring"
    if month in (6, 7, 8):
        return "summer"
    return "autumn"


def city_now(time_zone: str = "Europe/Kyiv", now_utc: Optional[dt.datetime] = None) -> Dict[str, Any]:
    """Return current real civil time, date, weekday and season for the city."""
    if now_utc is None:
        utc_dt = dt.datetime.now(dt.timezone.utc)
    elif now_utc.tzinfo is None:
        utc_dt = now_utc.replace(tzinfo=dt.timezone.utc)
    else:
        utc_dt = now_utc.astimezone(dt.timezone.utc)

    local = _resolve_local_dt(time_zone, utc_dt)
    hour_f = local.hour + local.minute / 60.0 + local.second / 3600.0
    return {
        "realHour": round(hour_f, 4),
        "realTime": f"{local.hour:02d}:{local.minute:02d}",
        "realDate": f"{local.day:02d}.{local.month:02d}.{local.year:04d}",
        "realSeason": season_of_month(local.month),
        "realWeekday": local.weekday(),
        "realIso": local.isoformat(timespec="seconds"),
        "realEpochMs": int(utc_dt.timestamp() * 1000),
        "timeZone": time_zone or "Europe/Kyiv",
    }


def wmo_to_kind(code: int, temp_c: float, snowfall_cm: float = 0.0) -> str:
    """Map WMO weather interpretation code (0..99) to the game's 6 weather kinds."""
    if code in (95, 96, 99):
        return "storm"
    if code in (71, 73, 75, 77, 85, 86) or snowfall_cm > 0.05:
        return "snow"
    if code in (45, 48):
        return "fog"
    if code in (51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82):
        return "snow" if temp_c <= -1.0 else "rain"
    if code in (2, 3):
        return "cloudy"
    return "sunny"


def _clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, float(v)))


def map_open_meteo(payload: Dict[str, Any], *, now_ts: Optional[float] = None) -> Optional[Dict[str, Any]]:
    """Convert an Open-Meteo `current` JSON payload to a game weather snapshot."""
    cur = payload.get("current")
    if not isinstance(cur, dict):
        return None
    try:
        temp = float(cur.get("temperature_2m", 0.0))
        feels = float(cur.get("apparent_temperature", temp))
        humidity = int(round(float(cur.get("relative_humidity_2m", 50.0))))
        wmo = int(cur.get("weather_code", 0))
        wind_kmh = max(0.0, float(cur.get("wind_speed_10m", 0.0)))
        cloud_cover = _clamp(float(cur.get("cloud_cover", 0.0)), 0.0, 100.0)
        precip_mm = max(0.0, float(cur.get("precipitation", 0.0)))
        snowfall_cm = max(0.0, float(cur.get("snowfall", 0.0)))
        snow_depth_m = max(0.0, float(cur.get("snow_depth", 0.0) or 0.0))
        is_day = bool(int(cur.get("is_day", 1)))
    except (TypeError, ValueError):
        return None

    kind = wmo_to_kind(wmo, temp, snowfall_cm)
    wind = round(_clamp(wind_kmh / 45.0, 0.05, 1.0), 3)

    if kind == "storm":
        intensity = _clamp(0.75 + precip_mm * 0.05, 0.75, 1.0)
    elif kind == "rain":
        if wmo in (51, 56, 61, 80):
            intensity = 0.45
        elif wmo in (55, 65, 82):
            intensity = 1.0
        else:
            intensity = _clamp(0.6 + precip_mm * 0.08, 0.5, 1.0)
    elif kind == "snow":
        if wmo in (71, 77, 85):
            intensity = 0.55
        elif wmo in (75, 86):
            intensity = 1.0
        else:
            intensity = _clamp(0.65 + snowfall_cm * 0.2, 0.5, 1.0)
    elif kind == "fog":
        intensity = 0.85
    elif kind == "cloudy":
        intensity = _clamp(cloud_cover / 100.0, 0.35, 1.0)
    else:
        intensity = 1.0

    wet = 0.0
    if kind == "storm":
        wet = 1.0
    elif kind == "rain":
        wet = _clamp(0.55 + intensity * 0.4, 0.5, 1.0)
    elif precip_mm > 0.1 and temp > 0.5:
        wet = _clamp(0.25 + precip_mm * 0.1, 0.2, 0.7)

    snow = 0.0
    if snow_depth_m > 0.005:
        snow = _clamp(snow_depth_m / 0.15, 0.25, 1.0)
    elif kind == "snow":
        snow = _clamp(0.55 + intensity * 0.35, 0.5, 0.95)
    elif temp <= -2.0 and cloud_cover >= 50 and snowfall_cm > 0:
        snow = 0.3

    return {
        "kind": kind,
        "temp": round(temp, 1),
        "feelsLike": round(feels, 1),
        "humidity": max(0, min(100, humidity)),
        "wind": wind,
        "windKmh": round(wind_kmh, 1),
        "cloudCover": int(round(cloud_cover)),
        "precipitation": round(precip_mm, 2),
        "wet": round(wet, 3),
        "snow": round(snow, 3),
        "intensity": round(intensity, 3),
        "wmoCode": wmo,
        "isDay": is_day,
        "source": "open-meteo",
        "updatedAt": int(now_ts if now_ts is not None else time.time()),
    }


class LiveWeatherService:
    """Periodic Open-Meteo poller for the configured city."""

    def __init__(
        self,
        city: Dict[str, Any],
        *,
        enabled: bool = True,
        refresh_seconds: float = DEFAULT_REFRESH_SECONDS,
        timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
    ) -> None:
        self.city = city
        self.enabled = bool(enabled)
        self.refresh_seconds = max(60.0, float(refresh_seconds))
        self.timeout_seconds = max(2.0, float(timeout_seconds))
        self.last: Optional[Dict[str, Any]] = None
        self.last_error: Optional[str] = None

    @property
    def lat(self) -> float:
        return float(self.city.get("lat", 49.9935))

    @property
    def lon(self) -> float:
        return float(self.city.get("lon", 36.2304))

    @property
    def time_zone(self) -> str:
        return str(self.city.get("timeZone") or "Europe/Kyiv")

    def build_url(self) -> str:
        params = (
            f"latitude={self.lat:.4f}&longitude={self.lon:.4f}"
            "&current=temperature_2m,apparent_temperature,relative_humidity_2m,"
            "is_day,precipitation,snowfall,weather_code,cloud_cover,wind_speed_10m"
            f"&timezone={self.time_zone.replace('/', '%2F')}"
        )
        return f"{OPEN_METEO_URL}?{params}"

    async def fetch_once(self) -> Optional[Dict[str, Any]]:
        if not self.enabled:
            return None
        try:
            import aiohttp
        except ImportError:
            self.last_error = "aiohttp not installed"
            return None

        url = self.build_url()
        timeout = aiohttp.ClientTimeout(total=self.timeout_seconds)
        headers = {"User-Agent": "MyKharkivTownServer/1.0 (+https://github.com/lunesko/game-tg)"}
        try:
            async with aiohttp.ClientSession(timeout=timeout, headers=headers) as session:
                async with session.get(url) as resp:
                    if resp.status != 200:
                        self.last_error = f"HTTP {resp.status}"
                        logger.warning("Live weather fetch failed for %s: HTTP %s", self.city.get("id"), resp.status)
                        return None
                    data = await resp.json()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            self.last_error = str(exc)
            logger.warning("Live weather fetch error for %s: %s", self.city.get("id"), exc)
            return None

        snap = map_open_meteo(data)
        if snap is None:
            self.last_error = "invalid payload"
            logger.warning("Live weather returned unexpected payload for %s", self.city.get("id"))
            return None

        self.last = snap
        self.last_error = None
        logger.info(
            "Live weather [%s]: %s, %.1fC (feels %.1fC), wind %.1f km/h, WMO %s",
            self.city.get("id"),
            snap["kind"],
            snap["temp"],
            snap["feelsLike"],
            snap["windKmh"],
            snap["wmoCode"],
        )
        return snap

    async def run(self, on_update: Callable[[Dict[str, Any]], Awaitable[None] | None]) -> None:
        """Fetch immediately and then refresh every `refresh_seconds`."""
        while self.enabled:
            snap = await self.fetch_once()
            if snap is not None:
                res = on_update(snap)
                if asyncio.iscoroutine(res):
                    await res
            await asyncio.sleep(self.refresh_seconds)
