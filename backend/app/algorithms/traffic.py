"""Taiwan smooth bell-curve traffic multiplier and official 2026–2027 holiday calendar.

Pure, zero-external-API congestion model using ``Asia/Taipei`` (UTC+8):
  - Weekday: flat off-peak baseline (1.0×), smaller morning peak (~08:15), and the
    highest evening peak at 17:00–18:00 (center 17:30).
  - Weekend / Holiday: no commuter morning peak; gentler midday/afternoon outing swell.
  - National holidays return a prominent Traditional Chinese warning explaining that
    holiday traffic patterns differ from normal days and ETAs may be less accurate.
"""

from __future__ import annotations

import math
from datetime import date, datetime, timedelta, timezone
from typing import Literal

TAIPEI_TZ = timezone(timedelta(hours=8))

DayType = Literal["weekday", "weekend", "holiday"]
DayTypeOverride = Literal["auto", "weekday", "weekend", "holiday"]

# Official Taiwan national holidays & consecutive holidays (DGPA calendar).
# Format: (month, day) or exact ISO dates for lunar / adjusted long weekends.
_FIXED_HOLIDAYS: dict[tuple[int, int], str] = {
    (1, 1): "元旦",
    (2, 28): "和平紀念日",
    (4, 4): "兒童節",
    (4, 5): "清明節",
    (5, 1): "勞動節",
    (10, 10): "國慶日",
    (10, 25): "臺灣光復節",
    (12, 25): "行憲紀念日",
}


def _date_range(start: str, end: str, label: str) -> dict[date, str]:
    d = date.fromisoformat(start)
    stop = date.fromisoformat(end)
    out: dict[date, str] = {}
    while d <= stop:
        out[d] = label
        d += timedelta(days=1)
    return out


EXACT_HOLIDAYS: dict[date, str] = {
    # 2026 notable lunar / fixed long weekends
    **_date_range("2026-02-14", "2026-02-22", "春節連假"),
    date(2026, 6, 19): "端午節",
    date(2026, 9, 25): "中秋節",
    # 2027 official DGPA calendar (116年)
    **_date_range("2027-01-01", "2027-01-03", "元旦連假"),
    **_date_range("2027-02-04", "2027-02-10", "春節連假"),
    **_date_range("2027-02-27", "2027-03-01", "和平紀念日連假"),
    **_date_range("2027-04-03", "2027-04-06", "兒童節及清明連假"),
    **_date_range("2027-04-30", "2027-05-02", "勞動節連假"),
    date(2027, 6, 9): "端午節",
    date(2027, 9, 15): "中秋節",
    **_date_range("2027-10-09", "2027-10-11", "國慶連假"),
    **_date_range("2027-10-23", "2027-10-25", "光復節連假"),
    **_date_range("2027-12-24", "2027-12-26", "行憲紀念日連假"),
    **_date_range("2027-12-31", "2028-01-02", "2028 元旦連假"),
}

# Highway sensitivity to the base congestion swell (m - 1.0).
# Freeways/ramps/arterials feel the full curve; residential lanes barely shift.
HIGHWAY_CONGESTION_WEIGHT: dict[str, float] = {
    "motorway": 1.00,
    "motorway_link": 1.15,
    "trunk": 1.00,
    "trunk_link": 1.10,
    "primary": 1.00,
    "primary_link": 0.90,
    "secondary": 0.90,
    "secondary_link": 0.80,
    "tertiary": 0.70,
    "tertiary_link": 0.65,
    "unclassified": 0.45,
    "road": 0.45,
    "residential": 0.25,
    "service": 0.15,
    "living_street": 0.10,
}

# Per-approach traffic-signal wait penalty (seconds) for surface roads.
SIGNAL_DELAY_CAR_S = 18.0
SIGNAL_DELAY_SCOOTER_S = 14.0
EXPRESSWAY_HIGHWAYS = frozenset({"motorway", "motorway_link", "trunk", "trunk_link"})


def _gaussian(x: float, center: float, sigma: float, amp: float) -> float:
    z = (x - center) / sigma
    return amp * math.exp(-0.5 * z * z)


def _cyclic_gaussian(hour: float, center: float, sigma: float, amp: float) -> float:
    """Wrap-aware Gaussian over the 24-hour clock."""
    diff = ((hour - center + 12.0) % 24.0) - 12.0
    z = diff / sigma
    return amp * math.exp(-0.5 * z * z)


def holiday_name_for(d: date) -> str | None:
    """Return the Traditional Chinese holiday label for ``d``, or None."""
    exact = EXACT_HOLIDAYS.get(d)
    if exact is not None:
        return exact
    return _FIXED_HOLIDAYS.get((d.month, d.day))


def classify_day(d: date, override: DayTypeOverride = "auto") -> tuple[DayType, str | None]:
    """Determine ``(day_type, holiday_name)`` for ``d`` respecting optional override."""
    if override == "weekday":
        return "weekday", None
    if override == "weekend":
        return "weekend", None
    if override == "holiday":
        return "holiday", holiday_name_for(d) or "國定假日"
    hname = holiday_name_for(d)
    if hname is not None:
        return "holiday", hname
    if d.weekday() >= 5:
        return "weekend", None
    return "weekday", None


def traffic_multiplier(hour: float, day_type: DayType, mode: str = "car") -> float:
    """Smooth bell-curve travel-time multiplier (>= 1.0) at fractional ``hour`` [0, 24)."""
    h = float(hour) % 24.0
    is_scooter = mode == "scooter"
    if day_type == "weekday":
        # Flat baseline 1.0; smaller morning bump (~08:15); highest bump at 17:00–18:00 (17:30).
        morning = _cyclic_gaussian(h, 8.25, 0.85, 0.14 if is_scooter else 0.34)
        evening = _cyclic_gaussian(h, 17.5, 1.05, 0.20 if is_scooter else 0.60)
        return round(1.0 + morning + evening, 4)
    if day_type == "weekend":
        # Gentler afternoon outing swell; early morning & late night stay flat near 1.0.
        midday = _cyclic_gaussian(h, 14.5, 2.2, 0.09 if is_scooter else 0.26)
        dinner = _cyclic_gaussian(h, 17.75, 1.3, 0.05 if is_scooter else 0.12)
        return round(1.0 + midday + dinner, 4)
    # National holiday: slightly broader midday & late-afternoon travel swells.
    outbound = _cyclic_gaussian(h, 11.25, 1.8, 0.09 if is_scooter else 0.28)
    returning = _cyclic_gaussian(h, 16.75, 2.0, 0.12 if is_scooter else 0.34)
    return round(1.0 + outbound + returning, 4)


def highway_traffic_multiplier(highway: object, base_multiplier: float) -> float:
    """Scale the excess congestion ``(base_multiplier - 1)`` by road class."""
    if base_multiplier <= 1.0:
        return 1.0
    hw = highway.strip().lower() if isinstance(highway, str) else ""
    weight = HIGHWAY_CONGESTION_WEIGHT.get(hw, 0.50)
    return 1.0 + (base_multiplier - 1.0) * weight


def parse_departure_hour(departure_time: str | None, fallback_dt: datetime) -> float:
    """Parse ``'HH:MM'`` (or float hour string) into fractional hour [0, 24)."""
    if not departure_time:
        return fallback_dt.hour + fallback_dt.minute / 60.0
    text = departure_time.strip()
    if ":" in text:
        parts = text.split(":", 1)
        try:
            hh = int(parts[0])
            mm = int(parts[1])
            if 0 <= hh <= 23 and 0 <= mm <= 59:
                return hh + mm / 60.0
        except ValueError:
            pass
    try:
        val = float(text)
        if 0.0 <= val < 24.0:
            return val
    except ValueError:
        pass
    return fallback_dt.hour + fallback_dt.minute / 60.0


def format_hour_label(hour: float) -> str:
    total_min = round((float(hour) % 24.0) * 60.0) % (24 * 60)
    return f"{total_min // 60:02d}:{total_min % 60:02d}"


def sample_curve(day_type: DayType, step_minutes: int = 30) -> list[dict[str, float]]:
    """Return 24h curve samples for frontend rendering."""
    points = []
    steps = (24 * 60) // step_minutes
    for i in range(steps + 1):
        hour = (i * step_minutes) / 60.0
        eval_hour = min(hour, 23.999) if i == steps else hour
        points.append(
            {
                "hour": round(hour, 2),
                "car": traffic_multiplier(eval_hour, day_type, "car"),
                "scooter": traffic_multiplier(eval_hour, day_type, "scooter"),
            }
        )
    return points


def describe_traffic(
    *,
    now: datetime | None = None,
    departure_time: str | None = None,
    day_type_override: DayTypeOverride = "auto",
) -> dict:
    """Build API-ready ``traffic_info`` payload for the given time and day type."""
    dt = (now or datetime.now(TAIPEI_TZ)).astimezone(TAIPEI_TZ)
    day_type, holiday_name = classify_day(dt.date(), day_type_override)
    hour = parse_departure_hour(departure_time, dt)
    car_mult = traffic_multiplier(hour, day_type, "car")
    scooter_mult = traffic_multiplier(hour, day_type, "scooter")

    warning: str | None = None
    if day_type == "holiday":
        label = holiday_name or "國定假日"
        warning = f"今日為國定假日（{label}），車流與平常不同，預估時間可能不準"

    return {
        "day_type": day_type,
        "holiday_name": holiday_name,
        "is_holiday": day_type == "holiday",
        "hour": round(hour, 2),
        "time_label": format_hour_label(hour),
        "car_multiplier": car_mult,
        "scooter_multiplier": scooter_mult,
        "warning": warning,
    }
