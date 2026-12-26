"""Live Google Places Text Search (New) Pro client with hard SQLite quota caps.

Billing safety invariant:
    GOOGLE_PRO_FIELD_MASK is locked strictly to Pro-tier fields:
      places.id,places.displayName,places.location,places.businessStatus,places.formattedAddress
    Do NOT add Enterprise fields (rating, userRatingCount, priceLevel,
    currentOpeningHours, regularOpeningHours, photos, websiteUri, nationalPhoneNumber)
    or wildcards ("*"), which would drop the free monthly cap from 5,000 to 1,000.

Compliance invariant:
    Pro-tier fields (displayName, businessStatus, location, formattedAddress) are NEVER
    persisted to SQLite. Only anonymous daily/monthly request counters are stored so
    the hard cap holds across restarts and concurrent requests.
"""

from __future__ import annotations

import logging
import math
import os
import sqlite3
import threading
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import httpx

from app.places.categories import SHOP_CATEGORIES
from app.places.rank import _is_meetup_friendly
from app.ratelimit import SlidingWindowLimiter

logger = logging.getLogger(__name__)

# HARD-LOCKED Pro-tier field mask (5,000 free calls/month; never escalate to Enterprise!).
GOOGLE_PRO_FIELD_MASK = (
    "places.id,places.displayName,places.location,"
    "places.businessStatus,places.formattedAddress"
)
GOOGLE_PLACES_TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText"

# Default hard caps allow launch-day bursts up to 950/day (Console cap: 1,000/day)
# while strictly locking monthly Pro usage at 4,500/month (below the 5,000 free tier).
DEFAULT_DAILY_CAP = 950
DEFAULT_MONTHLY_CAP = 4500
DEFAULT_PER_IP_HOURLY_CAP = 15
MAX_RESULT_COUNT = 20
MAX_PRO_CALLS_PER_SOLVE = 3
REQUEST_TIMEOUT_SECONDS = 3.5

CATEGORY_QUERY: dict[str, str] = {
    "hotpot": "火鍋",
    "yakiniku": "燒肉",
    "cafe": "咖啡廳",
    "convenience": "便利商店",
    "restaurant": "餐廳",
}
_CATEGORY_LABEL: dict[str, str] = {cat.id: cat.label for cat in SHOP_CATEGORIES}
_CATEGORY_ORDER: dict[str, int] = {cat.id: i for i, cat in enumerate(SHOP_CATEGORIES)}


@dataclass(frozen=True)
class LiveGooglePlace:
    place_id: str
    google_place_id: str
    name: str
    category: str
    category_id: str
    lon: float
    lat: float
    formatted_address: str | None = None


def _env_int(name: str, default: int) -> int:
    raw = (os.environ.get(name) or "").strip()
    if not raw:
        return default
    try:
        return max(0, int(raw))
    except ValueError:
        return default


def _env_enabled(name: str, default: bool = True) -> bool:
    raw = (os.environ.get(name) or "").strip().lower()
    if not raw:
        return default
    return raw not in {"0", "false", "no", "off"}


def _clean_display_name(raw: str) -> str:
    """Trim SEO pipe suffixes from Google display names while keeping the branch name."""
    name = raw.strip()
    for sep in ("|", "｜"):
        if sep in name:
            head = name.split(sep, 1)[0].strip(" -–—·")
            if head:
                name = head
    return name


def _utc_keys(now: float) -> tuple[str, str]:
    dt = datetime.fromtimestamp(now, tz=UTC)
    return dt.strftime("%Y-%m-%d"), dt.strftime("%Y-%m")


class GoogleProTextSearch:
    """Fetches live, OPERATIONAL shops via Google Text Search (New) Pro with hard caps."""

    def __init__(
        self,
        *,
        api_key: str | None = None,
        quota_db_path: str | Path | None = None,
        daily_cap: int | None = None,
        monthly_cap: int | None = None,
        per_ip_hourly_cap: int | None = None,
        enabled: bool | None = None,
        client: httpx.Client | None = None,
    ) -> None:
        self._explicit_key = api_key
        self._explicit_daily_cap = daily_cap
        self._explicit_monthly_cap = monthly_cap
        self._explicit_enabled = enabled
        self._quota_db_path = Path(quota_db_path) if quota_db_path is not None else None
        self._client = client
        self._owned_client: httpx.Client | None = None
        self._client_lock = threading.Lock()
        ip_cap = (
            per_ip_hourly_cap
            if per_ip_hourly_cap is not None
            else _env_int("GOOGLE_PRO_PER_IP_HOURLY_CAP", DEFAULT_PER_IP_HOURLY_CAP)
        )
        self._ip_limiter = SlidingWindowLimiter(ip_cap, 3600.0) if ip_cap > 0 else None
        self._lock = threading.Lock()
        self._conn: sqlite3.Connection | None = None
        self._mem_counts: dict[str, int] = {}
        self._init_db()

    @property
    def api_key(self) -> str:
        if self._explicit_key is not None:
            return self._explicit_key.strip()
        return (os.environ.get("GOOGLE_PLACES_API_KEY") or "").strip()

    @property
    def enabled(self) -> bool:
        if self._explicit_enabled is not None:
            return self._explicit_enabled
        return _env_enabled("GOOGLE_PRO_SEARCH_ENABLED", default=True)

    @property
    def daily_cap(self) -> int:
        if self._explicit_daily_cap is not None:
            return self._explicit_daily_cap
        return _env_int("GOOGLE_PRO_DAILY_CAP", DEFAULT_DAILY_CAP)

    @property
    def monthly_cap(self) -> int:
        if self._explicit_monthly_cap is not None:
            return self._explicit_monthly_cap
        return _env_int("GOOGLE_PRO_MONTHLY_CAP", DEFAULT_MONTHLY_CAP)

    def _init_db(self) -> None:
        if self._quota_db_path is None:
            return
        try:
            self._quota_db_path.parent.mkdir(parents=True, exist_ok=True)
            conn = sqlite3.connect(str(self._quota_db_path), check_same_thread=False)
            conn.execute("PRAGMA busy_timeout = 5000;")
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS pro_search_quota (
                    period_key TEXT PRIMARY KEY,
                    count INTEGER NOT NULL
                )
                """
            )
            conn.commit()
            self._conn = conn
        except (sqlite3.Error, OSError):
            logger.warning("Google Pro quota SQLite unavailable; using in-memory fallback.")
            self._conn = None

    def _reserve_calls(self, n: int, now: float) -> bool:
        """Atomically reserve ``n`` Pro API calls against daily and monthly hard caps."""
        if n <= 0:
            return False
        d_cap = self.daily_cap
        m_cap = self.monthly_cap
        if d_cap <= 0 or m_cap <= 0 or n > d_cap or n > m_cap:
            return False
        day_key, month_key = _utc_keys(now)
        with self._lock:
            if self._conn is not None:
                try:
                    self._conn.execute("BEGIN IMMEDIATE")
                    row_d = self._conn.execute(
                        "SELECT count FROM pro_search_quota WHERE period_key = ?",
                        (f"day:{day_key}",),
                    ).fetchone()
                    row_m = self._conn.execute(
                        "SELECT count FROM pro_search_quota WHERE period_key = ?",
                        (f"month:{month_key}",),
                    ).fetchone()
                    used_d = int(row_d[0]) if row_d else 0
                    used_m = int(row_m[0]) if row_m else 0
                    if used_d + n > d_cap or used_m + n > m_cap:
                        self._conn.rollback()
                        return False
                    self._conn.execute(
                        """
                        INSERT INTO pro_search_quota (period_key, count) VALUES (?, ?)
                        ON CONFLICT(period_key) DO UPDATE SET count = count + excluded.count
                        """,
                        (f"day:{day_key}", n),
                    )
                    self._conn.execute(
                        """
                        INSERT INTO pro_search_quota (period_key, count) VALUES (?, ?)
                        ON CONFLICT(period_key) DO UPDATE SET count = count + excluded.count
                        """,
                        (f"month:{month_key}", n),
                    )
                    self._conn.commit()
                    return True
                except sqlite3.Error:
                    try:
                        self._conn.rollback()
                    except sqlite3.Error:
                        pass
                    logger.warning("Google Pro quota reservation failed; failing closed.")
                    return False

            used_d = self._mem_counts.get(f"day:{day_key}", 0)
            used_m = self._mem_counts.get(f"month:{month_key}", 0)
            if used_d + n > d_cap or used_m + n > m_cap:
                return False
            self._mem_counts[f"day:{day_key}"] = used_d + n
            self._mem_counts[f"month:{month_key}"] = used_m + n
            return True

    def usage(self, now: float | None = None) -> dict[str, int]:
        """Current UTC daily and monthly Pro call counts alongside configured caps."""
        day_key, month_key = _utc_keys(time.time() if now is None else now)
        with self._lock:
            if self._conn is not None:
                try:
                    row_d = self._conn.execute(
                        "SELECT count FROM pro_search_quota WHERE period_key = ?",
                        (f"day:{day_key}",),
                    ).fetchone()
                    row_m = self._conn.execute(
                        "SELECT count FROM pro_search_quota WHERE period_key = ?",
                        (f"month:{month_key}",),
                    ).fetchone()
                    used_d = int(row_d[0]) if row_d else 0
                    used_m = int(row_m[0]) if row_m else 0
                except sqlite3.Error:
                    logger.warning("Google Pro quota read failed.")
                    used_d = 0
                    used_m = 0
            else:
                used_d = self._mem_counts.get(f"day:{day_key}", 0)
                used_m = self._mem_counts.get(f"month:{month_key}", 0)
        return {
            "daily_used": used_d,
            "daily_cap": self.daily_cap,
            "monthly_used": used_m,
            "monthly_cap": self.monthly_cap,
        }

    def _http_client(self) -> httpx.Client:
        if self._client is not None:
            return self._client
        with self._client_lock:
            if self._owned_client is None:
                self._owned_client = httpx.Client(
                    timeout=REQUEST_TIMEOUT_SECONDS,
                    limits=httpx.Limits(max_connections=8, max_keepalive_connections=4),
                )
            return self._owned_client

    def _post(self, headers: dict[str, str], payload: dict) -> tuple[dict | None, int | None]:
        try:
            resp = self._http_client().post(
                GOOGLE_PLACES_TEXT_SEARCH_URL,
                headers=headers,
                json=payload,
                timeout=REQUEST_TIMEOUT_SECONDS,
            )
            if resp.status_code != 200:
                logger.warning("Google Text Search Pro returned HTTP %s", resp.status_code)
                return None, resp.status_code
            body = resp.json()
            return (body if isinstance(body, dict) else None), 200
        except (httpx.HTTPError, ValueError):
            logger.warning("Google Text Search Pro request failed.")
            return None, None

    def search(
        self,
        categories: list[str],
        center_lon: float,
        center_lat: float,
        *,
        radius_m: float = 3000.0,
        client_ip: str | None = None,
    ) -> list[LiveGooglePlace] | None:
        """Query live OPERATIONAL places near ``(center_lon, center_lat)``.

        Returns ``None`` when disabled, unconfigured, over quota, above the per-solve
        category limit, or when upstream fails — signaling callers to fall back to local OSM.
        """
        if not self.enabled or not self.api_key:
            return None
        chosen = [cid for cid in categories if cid in CATEGORY_QUERY]
        if not chosen or len(chosen) > MAX_PRO_CALLS_PER_SOLVE:
            return None
        chosen.sort(key=lambda cid: _CATEGORY_ORDER.get(cid, 999))

        if client_ip and self._ip_limiter is not None:
            allowed, _retry = self._ip_limiter.allow(client_ip)
            if not allowed:
                logger.info("Google Text Search Pro per-IP cap hit; falling back to local cache.")
                return None

        if not self._reserve_calls(len(chosen), time.time()):
            logger.info("Google Text Search Pro quota reached; falling back to local cache.")
            return None

        clamped_radius = float(max(1000.0, min(10_000.0, radius_m)))
        headers = {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": self.api_key,
            "X-Goog-FieldMask": GOOGLE_PRO_FIELD_MASK,
        }

        by_id: dict[str, LiveGooglePlace] = {}
        any_ok = False
        for cid in chosen:
            payload = {
                "textQuery": CATEGORY_QUERY[cid],
                "languageCode": "zh-TW",
                "maxResultCount": MAX_RESULT_COUNT,
                "locationBias": {
                    "circle": {
                        "center": {"latitude": float(center_lat), "longitude": float(center_lon)},
                        "radius": clamped_radius,
                    }
                },
            }
            body, status = self._post(headers, payload)
            if status in {401, 403, 429}:
                break
            if body is None:
                continue
            any_ok = True
            places = body.get("places")
            if not isinstance(places, list):
                continue
            for item in places:
                if not isinstance(item, dict):
                    continue
                if item.get("businessStatus") != "OPERATIONAL":
                    continue
                gid = item.get("id")
                display = item.get("displayName")
                name = display.get("text") if isinstance(display, dict) else None
                loc = item.get("location")
                lat = loc.get("latitude") if isinstance(loc, dict) else None
                lon = loc.get("longitude") if isinstance(loc, dict) else None
                if (
                    not isinstance(gid, str)
                    or not gid.strip()
                    or not isinstance(name, str)
                    or not name.strip()
                    or isinstance(lat, bool)
                    or isinstance(lon, bool)
                    or not isinstance(lat, (int, float))
                    or not isinstance(lon, (int, float))
                    or not math.isfinite(lat)
                    or not math.isfinite(lon)
                ):
                    continue
                gid_clean = gid.strip()
                if gid_clean in by_id:
                    continue
                clean_name = _clean_display_name(name)
                if not clean_name or not _is_meetup_friendly(clean_name, {cid}, {cid}):
                    continue
                addr = item.get("formattedAddress")
                by_id[gid_clean] = LiveGooglePlace(
                    place_id=f"google/{gid_clean}",
                    google_place_id=gid_clean,
                    name=clean_name,
                    category=_CATEGORY_LABEL.get(cid, cid),
                    category_id=cid,
                    lon=float(lon),
                    lat=float(lat),
                    formatted_address=addr.strip() if isinstance(addr, str) and addr.strip() else None,
                )

        if not any_ok or not by_id:
            return None
        return list(by_id.values())

    def close(self) -> None:
        with self._client_lock:
            if self._owned_client is not None:
                self._owned_client.close()
                self._owned_client = None
        with self._lock:
            if self._conn is not None:
                self._conn.close()
                self._conn = None
