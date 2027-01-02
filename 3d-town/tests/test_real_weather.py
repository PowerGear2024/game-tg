"""Unit tests for real city clock, date, season and Open-Meteo weather sync."""
from __future__ import annotations

import datetime as dt
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "backend"))

from i18n import get_city_config
from sim.clock import Clock, Weather
from sim.realweather import city_now, map_open_meteo, wmo_to_kind


class RealWeatherTests(unittest.TestCase):
    def test_city_config_has_kharkiv_geo_and_tz(self) -> None:
        cfg = get_city_config()
        self.assertEqual(cfg["id"], "kharkiv")
        self.assertEqual(cfg["timeZone"], "Europe/Kyiv")
        self.assertAlmostEqual(cfg["lat"], 49.9935, places=3)
        self.assertAlmostEqual(cfg["lon"], 36.2304, places=3)

    def test_city_now_winter_summer_midnight_and_utc(self) -> None:
        winter = city_now("Europe/Kyiv", dt.datetime(2027, 1, 1, 21, 47, 0, tzinfo=dt.timezone.utc))
        self.assertEqual(winter["realTime"], "23:47")
        self.assertEqual(winter["realDate"], "01.01.2027")
        self.assertEqual(winter["realSeason"], "winter")

        midnight = city_now("Europe/Kyiv", dt.datetime(2027, 1, 1, 23, 58, 0, tzinfo=dt.timezone.utc))
        self.assertEqual(midnight["realTime"], "01:58")
        self.assertEqual(midnight["realDate"], "02.01.2027")
        self.assertEqual(midnight["realSeason"], "winter")

        summer = city_now("Europe/Kyiv", dt.datetime(2026, 7, 1, 9, 3, 0, tzinfo=dt.timezone.utc))
        self.assertEqual(summer["realTime"], "12:03")
        self.assertEqual(summer["realDate"], "01.07.2026")
        self.assertEqual(summer["realSeason"], "summer")

        utc_res = city_now("UTC", dt.datetime(2027, 4, 15, 9, 3, 0, tzinfo=dt.timezone.utc))
        self.assertEqual(utc_res["realTime"], "09:03")
        self.assertEqual(utc_res["realDate"], "15.04.2027")
        self.assertEqual(utc_res["realSeason"], "spring")

    def test_wmo_mapping_and_open_meteo_payload(self) -> None:
        self.assertEqual(wmo_to_kind(0, 22.0), "sunny")
        self.assertEqual(wmo_to_kind(3, 12.0), "cloudy")
        self.assertEqual(wmo_to_kind(45, 4.0), "fog")
        self.assertEqual(wmo_to_kind(61, 8.0), "rain")
        self.assertEqual(wmo_to_kind(61, -2.5), "snow")
        self.assertEqual(wmo_to_kind(73, -4.0, 0.8), "snow")
        self.assertEqual(wmo_to_kind(95, 19.0), "storm")

        snap = map_open_meteo(
            {
                "current": {
                    "temperature_2m": -3.4,
                    "apparent_temperature": -7.2,
                    "relative_humidity_2m": 84,
                    "is_day": 0,
                    "precipitation": 0.6,
                    "snowfall": 0.4,
                    "weather_code": 73,
                    "cloud_cover": 95,
                    "wind_speed_10m": 18.0,
                }
            },
            now_ts=1798814000,
        )
        self.assertIsNotNone(snap)
        assert snap is not None
        self.assertEqual(snap["kind"], "snow")
        self.assertEqual(snap["temp"], -3.4)
        self.assertEqual(snap["feelsLike"], -7.2)
        self.assertEqual(snap["humidity"], 84)
        self.assertEqual(snap["windKmh"], 18.0)
        self.assertGreater(snap["snow"], 0.4)
        self.assertEqual(snap["source"], "open-meteo")

    def test_weather_apply_live_and_manual_override(self) -> None:
        clock = Clock()
        w = Weather(clock)
        snap = {
            "kind": "rain",
            "temp": 14.2,
            "feelsLike": 13.0,
            "humidity": 80,
            "wind": 0.4,
            "windKmh": 18.0,
            "cloudCover": 90,
            "wet": 0.85,
            "snow": 0.0,
            "intensity": 0.75,
            "wmoCode": 63,
            "source": "open-meteo",
            "updatedAt": 1798814000,
        }
        self.assertTrue(w.apply_live(snap))
        payload = w.payload()
        self.assertEqual(payload["kind"], "rain")
        self.assertEqual(payload["temp"], 14.2)
        self.assertTrue(payload["real"])
        self.assertEqual(payload["windKmh"], 18.0)

        # Manual dev override pauses live updates until cleared
        w.set("sunny", manual=True)
        self.assertFalse(w.apply_live({**snap, "kind": "storm"}))
        self.assertEqual(w.kind, "sunny")
        self.assertNotIn("real", w.payload())

        # Clearing manual restores latest live snapshot
        w.clear_manual()
        self.assertEqual(w.kind, "storm")
        self.assertTrue(w.payload()["real"])

    def test_season_mismatch_and_force_snow(self) -> None:
        clock = Clock()
        clock.set_season("summer")
        w = Weather(clock)
        w.set("sunny")
        snap_winter = {
            "kind": "snow",
            "season": "winter",
            "temp": -5.0,
            "wind": 0.3,
            "wet": 0.0,
            "snow": 0.7,
            "intensity": 0.8,
        }
        self.assertFalse(w.apply_live(snap_winter))
        self.assertFalse(w.real)
        self.assertEqual(w.kind, "sunny")
        self.assertNotIn("real", w.payload())

        clock.set_season("winter")
        snap_rain = {
            "kind": "rain",
            "season": "winter",
            "temp": 2.0,
            "wind": 0.2,
            "wet": 0.9,
            "snow": 0.0,
            "intensity": 0.7,
        }
        w.force_snow(0.6)
        self.assertTrue(w.apply_live(snap_rain))
        self.assertEqual(w.kind, "snow")
        self.assertEqual(w.wet, 0.0)
        self.assertGreaterEqual(w.snow, 0.6)
        self.assertLessEqual(w.temp, -3.0)


if __name__ == "__main__":
    unittest.main()
