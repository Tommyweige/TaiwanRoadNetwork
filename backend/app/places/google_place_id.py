"""Free IDs-Only Google Places resolver with persistent SQLite caching.

Billing safety invariant:
    GOOGLE_PLACES_FIELD_MASK MUST remain strictly "places.id".
    Under Google Maps Platform Places API (New), Text Search requests with ONLY
    "places.id" in X-Goog-FieldMask hit the free unlimited
    "Text Search Essentials (IDs Only)" SKU ($0 / 1,000 requests).
    Adding ANY other field (e.g. displayName, formattedAddress, location)
    escalates billing to Pro/Enterprise (~$32 / 1,000 requests after cap).
"""

from __future__ import annotations

import logging
import os
import sqlite3
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

import httpx

logger = logging.getLogger(__name__)

# HARD-LOCKED billing guard — do NOT add any additional fields!
GOOGLE_PLACES_FIELD_MASK = "places.id"
GOOGLE_PLACES_TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText"

# Google permits indefinite caching of place_id; refresh hits after 12 months.
HIT_TTL_SECONDS = 365 * 24 * 3600
MISS_TTL_SECONDS = 24 * 3600
LOCATION_BIAS_RADIUS_M = 80.0
REQUEST_TIMEOUT_SECONDS = 3.0

ResolveSource = Literal["cache", "api", "miss", "unconfigured", "error"]


@dataclass(frozen=True)
class GooglePlaceIdResult:
    google_place_id: str | None
    source: ResolveSource


def _cache_key(name: str, lat: float, lon: float) -> str:
    return f"{lat:.6f},{lon:.6f}|{name.strip().lower()}"


def _build_query(name: str, county: str | None, district: str | None) -> str:
    clean_name = name.strip()
    context = "".join(part.strip() for part in (county, district) if part and part.strip())
    if context and context.replace("台", "臺") not in clean_name.replace("台", "臺"):
        return f"{clean_name} {context}"
    return clean_name


class GooglePlaceIdResolver:
    """Resolves OSM places to Google place_id using the free IDs-Only SKU."""

    def __init__(
        self,
        *,
        api_key: str | None = None,
        cache_path: str | Path | None = None,
        client: httpx.Client | None = None,
    ) -> None:
        self._explicit_key = api_key
        self._cache_path = Path(cache_path) if cache_path is not None else None
        self._client = client
        self._owned_client: httpx.Client | None = None
        self._client_lock = threading.Lock()
        self._lock = threading.Lock()
        self._conn: sqlite3.Connection | None = None
        self._mem_cache: dict[str, tuple[str | None, float]] = {}
        self._init_db()

    @property
    def api_key(self) -> str:
        if self._explicit_key is not None:
            return self._explicit_key.strip()
        return (os.environ.get("GOOGLE_PLACES_API_KEY") or "").strip()

    def _init_db(self) -> None:
        if self._cache_path is None:
            return
        try:
            self._cache_path.parent.mkdir(parents=True, exist_ok=True)
            conn = sqlite3.connect(str(self._cache_path), check_same_thread=False)
            conn.execute("PRAGMA busy_timeout = 5000;")
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS place_id_cache (
                    cache_key TEXT PRIMARY KEY,
                    google_place_id TEXT,
                    updated_at REAL NOT NULL
                )
                """
            )
            conn.commit()
            self._conn = conn
        except (sqlite3.Error, OSError):
            logger.warning("Google place_id SQLite cache unavailable; using in-memory fallback.")
            self._conn = None

    def _get_cached(self, key: str, now: float) -> tuple[bool, str | None]:
        with self._lock:
            if self._conn is not None:
                try:
                    row = self._conn.execute(
                        "SELECT google_place_id, updated_at FROM place_id_cache WHERE cache_key = ?",
                        (key,),
                    ).fetchone()
                except sqlite3.Error:
                    logger.warning("Google place_id cache read failed.")
                    return False, None
                if row is not None:
                    place_id, updated_at = row
                    ttl = HIT_TTL_SECONDS if place_id else MISS_TTL_SECONDS
                    if now - float(updated_at) < ttl:
                        return True, place_id
            elif key in self._mem_cache:
                place_id, updated_at = self._mem_cache[key]
                ttl = HIT_TTL_SECONDS if place_id else MISS_TTL_SECONDS
                if now - updated_at < ttl:
                    return True, place_id
        return False, None

    def _set_cached(self, key: str, place_id: str | None, now: float) -> None:
        with self._lock:
            if self._conn is not None:
                try:
                    self._conn.execute(
                        """
                        INSERT INTO place_id_cache (cache_key, google_place_id, updated_at)
                        VALUES (?, ?, ?)
                        ON CONFLICT(cache_key) DO UPDATE SET
                            google_place_id = excluded.google_place_id,
                            updated_at = excluded.updated_at
                        """,
                        (key, place_id, now),
                    )
                    self._conn.commit()
                except sqlite3.Error:
                    logger.warning("Google place_id cache write failed.")
            else:
                self._mem_cache[key] = (place_id, now)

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

    def resolve(
        self,
        *,
        name: str,
        lat: float,
        lon: float,
        county: str | None = None,
        district: str | None = None,
    ) -> GooglePlaceIdResult:
        clean_name = name.strip()
        if not clean_name:
            return GooglePlaceIdResult(google_place_id=None, source="miss")

        now = time.time()
        key = _cache_key(clean_name, lat, lon)
        hit, cached_id = self._get_cached(key, now)
        if hit:
            return GooglePlaceIdResult(
                google_place_id=cached_id,
                source="cache" if cached_id else "miss",
            )

        api_key = self.api_key
        if not api_key:
            return GooglePlaceIdResult(google_place_id=None, source="unconfigured")

        payload = {
            "textQuery": _build_query(clean_name, county, district),
            "languageCode": "zh-TW",
            "maxResultCount": 1,
            "locationBias": {
                "circle": {
                    "center": {"latitude": lat, "longitude": lon},
                    "radius": LOCATION_BIAS_RADIUS_M,
                }
            },
        }
        headers = {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": api_key,
            # Strictly locked to "places.id" to guarantee the $0 IDs-Only SKU.
            "X-Goog-FieldMask": GOOGLE_PLACES_FIELD_MASK,
        }

        try:
            resp = self._http_client().post(
                GOOGLE_PLACES_TEXT_SEARCH_URL,
                headers=headers,
                json=payload,
                timeout=REQUEST_TIMEOUT_SECONDS,
            )
            if resp.status_code != 200:
                logger.warning("Google Places IDs-Only returned HTTP %s", resp.status_code)
                return GooglePlaceIdResult(google_place_id=None, source="error")
            body = resp.json()
        except (httpx.HTTPError, ValueError):
            logger.warning("Google Places IDs-Only request failed.")
            return GooglePlaceIdResult(google_place_id=None, source="error")

        places = body.get("places") if isinstance(body, dict) else None
        raw_id = None
        if isinstance(places, list) and places and isinstance(places[0], dict):
            candidate = places[0].get("id")
            if isinstance(candidate, str) and candidate.strip():
                raw_id = candidate.strip()

        self._set_cached(key, raw_id, now)
        if raw_id is None:
            return GooglePlaceIdResult(google_place_id=None, source="miss")
        return GooglePlaceIdResult(google_place_id=raw_id, source="api")

    def close(self) -> None:
        with self._client_lock:
            if self._owned_client is not None:
                self._owned_client.close()
                self._owned_client = None
        with self._lock:
            if self._conn is not None:
                self._conn.close()
                self._conn = None
