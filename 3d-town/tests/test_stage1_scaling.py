"""Unit tests for Stage 1 backend scaling: fastjson (orjson + fallback) and adaptive Interest tiers."""
from __future__ import annotations

import json
import os
import sys

BACKEND_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "backend")
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import fastjson
from interest import CROWD, NEAR_MAX, SEEN_MAX, Interest, View


def test_fastjson_roundtrip_and_utf8() -> None:
    sample = {
        "city": "Мій Харків",
        "coords": [10.5, -2.25],
        "players": {1: "Тарас", 2: "Олена"},
        "nested": {"ok": True, "empty": None},
    }
    encoded = fastjson.dumps(sample)
    assert "Мій Харків" in encoded
    assert "Тарас" in encoded
    assert ", " not in encoded
    assert json.loads(encoded) == {"city": "Мій Харків", "coords": [10.5, -2.25], "players": {"1": "Тарас", "2": "Олена"}, "nested": {"ok": True, "empty": None}}
    assert fastjson.loads(encoded) == json.loads(encoded)


def test_fastjson_fallback_non_native_type() -> None:
    class Weird:
        pass

    try:
        fastjson.dumps({"x": Weird()})
        assert False, "Expected TypeError for unserializable object"
    except TypeError:
        pass

    # Big integer (>64-bit) triggers orjson TypeError -> stdlib fallback
    huge = {"id": 10 ** 30}
    encoded = fastjson.dumps(huge)
    assert json.loads(encoded) == huge


def test_interest_adaptive_tiers_and_caps() -> None:
    hub = Interest(120.0)
    assert hub.status() == {"tier": 0, "seenMax": SEEN_MAX, "nearMax": NEAR_MAX, "farMod": 3, "nearSkip": 1}

    # Build 220 bodies clustered within NEAR_R
    rows = {f"p:{i}": (f'["p:{i}",{i * 0.1:.2f},0,0,0,"idle","neutral",0,null,null]', i * 0.1, 0.0) for i in range(220)}
    hub.refresh(rows)

    v = View()
    assert hub.set_load(100, 8.0) == 1
    assert hub.status() == {"tier": 1, "seenMax": 90, "nearMax": 40, "farMod": 4, "nearSkip": 1}
    entered = []
    left = []
    hub.look(v, "p:0", 0.0, 0.0, entered.append, left.append, 0)
    assert len(v.known) <= 90
    assert len(v.near) <= 40

    # Escalate to Tier 2 by online count
    assert hub.set_load(250, 10.0) == 2
    assert hub.status() == {"tier": 2, "seenMax": 55, "nearMax": 35, "farMod": 5, "nearSkip": 2}
    hub.look(v, "p:0", 0.0, 0.0, entered.append, left.append, 1)
    assert len(v.known) <= 55
    assert len(v.near) <= 35

    # Escalate to Tier 2 by tick duration
    assert hub.set_load(10, 18.0) == 2

    # Drop back to Tier 0 defaults
    assert hub.set_load(8, 6.0) == 0
    assert hub.seen_max == SEEN_MAX
    assert hub.near_max == NEAR_MAX
    assert hub.crowd_at == CROWD
    assert hub.far_mod == 3
    assert hub.near_skip == 1


def test_interest_crowd_far_staggering() -> None:
    hub = Interest(120.0)
    hub.set_load(250, 12.0)
    rows = {f"p:{i}": (f'["p:{i}",{60 + (i % 20):.1f},0,{i // 20:.1f},0,"idle","neutral",0,null,null]', 60.0 + (i % 20), float(i // 20)) for i in range(80)}
    hub.refresh(rows)
    v = View()
    hub.look(v, "p:999", 0.0, 0.0, lambda _: None, lambda _: None, 0)
    assert 0 < len(v.known) <= 55

    # Move all bodies -> ver advances; Tier 2 staggers far updates across 5 buckets
    rows2 = {k: (val[0].replace("idle", "walk"), val[1], val[2]) for k, val in rows.items()}
    hub.refresh(rows2)
    out = hub.look(v, "p:999", 0.0, 0.0, lambda _: None, lambda _: None, 1)
    # Only a subset (~1/5) of far bodies are emitted on a single turn
    assert 0 < len(out) < len(v.known)
