"""Unit tests for Taiwan bell-curve traffic multipliers, holiday detection, and signal delay."""

from __future__ import annotations

from datetime import date, datetime

import pytest
from app.algorithms.traffic import (
    TAIPEI_TZ,
    classify_day,
    describe_traffic,
    highway_traffic_multiplier,
    sample_curve,
    traffic_multiplier,
)


def test_weekday_curve_peaks_between_17_and_18_and_stays_flat_offpeak():
    pts = sample_curve("weekday", step_minutes=30)
    peak = max(pts, key=lambda p: p["car"])
    assert 17.0 <= peak["hour"] <= 18.0
    assert peak["car"] >= 1.55
    assert peak["scooter"] < peak["car"]
    assert 1.15 <= peak["scooter"] <= 1.25

    # Off-peak hours remain essentially flat at 1.0.
    assert traffic_multiplier(3.0, "weekday", "car") == pytest.approx(1.0, abs=0.01)
    assert traffic_multiplier(13.0, "weekday", "car") == pytest.approx(1.0, abs=0.01)
    assert traffic_multiplier(22.5, "weekday", "car") == pytest.approx(1.0, abs=0.01)


def test_weekend_and_holiday_curves_differ_from_weekday():
    # Morning commute spike disappears on weekends.
    assert traffic_multiplier(8.25, "weekend", "car") < 1.05
    assert traffic_multiplier(8.25, "weekday", "car") > 1.30
    # Holiday 2027-01-02 (元旦連假) emits a prominent warning.
    info = describe_traffic(now=datetime(2027, 1, 2, 17, 30, tzinfo=TAIPEI_TZ))
    assert info["day_type"] == "holiday"
    assert info["is_holiday"] is True
    assert info["holiday_name"] == "元旦連假"
    assert info["warning"] and "國定假日" in info["warning"]


def test_holiday_calendar_2027():
    assert classify_day(date(2027, 2, 6)) == ("holiday", "春節連假")
    assert classify_day(date(2027, 6, 9)) == ("holiday", "端午節")
    assert classify_day(date(2027, 9, 15)) == ("holiday", "中秋節")
    assert classify_day(date(2027, 1, 6)) == ("weekday", None)
    assert classify_day(date(2027, 1, 9)) == ("weekend", None)
    assert classify_day(date(2027, 1, 6), "holiday")[0] == "holiday"


def test_highway_congestion_weight_scales_excess():
    # Expressway ramps feel full+ congestion; residential lanes barely change.
    assert highway_traffic_multiplier("motorway_link", 1.6) == pytest.approx(1.69)
    assert highway_traffic_multiplier("motorway", 1.6) == pytest.approx(1.60)
    assert highway_traffic_multiplier("residential", 1.6) == pytest.approx(1.15)
    assert highway_traffic_multiplier("primary", 1.0) == pytest.approx(1.0)


def test_10min_bucket_and_hotspot_boost():
    import numpy as np
    from app.algorithms.traffic import compute_hotspot_boost, parse_departure_hour

    fallback = datetime(2027, 1, 6, 17, 29, tzinfo=TAIPEI_TZ)
    # 17:29 floors to 17:20; 17:39 floors to 17:30 (distinct 10-minute slots).
    assert parse_departure_hour(None, fallback) == pytest.approx(17 + 20 / 60)
    assert parse_departure_hour("17:39", fallback) == pytest.approx(17 + 30 / 60)

    # Hsinchu Science Park, Taichung core, Kaohsiung core & Neihu get strong boosts; rural Taitung gets 0.
    boosts = compute_hotspot_boost(
        np.array([121.0070, 120.6400, 120.3050, 121.5680, 121.1400]),
        np.array([24.7820, 24.1620, 22.6350, 25.0802, 22.7600]),
    )
    assert boosts[0] == pytest.approx(0.85, abs=0.01)
    assert boosts[1] == pytest.approx(0.80, abs=0.01)
    assert boosts[2] == pytest.approx(0.78, abs=0.01)
    assert boosts[3] == pytest.approx(0.75, abs=0.01)
    assert boosts[4] == pytest.approx(0.0, abs=0.01)
