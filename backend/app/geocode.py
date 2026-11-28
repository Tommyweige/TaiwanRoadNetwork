"""Place/address search for placing points (issue #45).

OSM Nominatim first (at most one request per second for the whole process, per its
usage policy), then Photon when Nominatim errors or finds nothing. Taiwanese house
numbers are rare in OSM, so a query ending in a house number that finds nothing is
retried once without it, which usually finds the street. Results are cached per query.
"""

from __future__ import annotations

import math
import re
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from typing import Any

import requests

NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
PHOTON_URL = "https://photon.komoot.io/api/"
TAIWAN_BBOX = "119.3,21.8,122.1,25.4"
USER_AGENT = "TaiwanRoadNetwork-playground/0.1"
MAX_RESULTS = 5
CACHE_SIZE = 256
NOMINATIM_INTERVAL_S = 1.0
TIMEOUT_S = 8
SAME_PLACE_M = 500

# A trailing house number such as 1號, 1之2號, 45 號5樓.
# Network/HTTP errors, and malformed answers that fail to parse.
UPSTREAM_ERRORS = (requests.RequestException, ValueError, KeyError, TypeError, IndexError)

HOUSE_NUMBER = re.compile(r"\d+(?:\s*之\s*\d+)?\s*號.*$")


class GeocodeUnavailable(Exception):
    """Both upstream services failed."""


def _fetch_json(url: str, params: dict) -> Any:
    response = requests.get(
        url,
        params=params,
        headers={"User-Agent": USER_AGENT, "Accept-Language": "zh-TW"},
        timeout=TIMEOUT_S,
    )
    response.raise_for_status()
    return response.json()


def _join(parts) -> str:
    seen: list[str] = []
    for part in parts:
        part = (part or "").strip()
        if part and part not in seen:
            seen.append(part)
    return " ".join(seen)


def _first(mapping: dict, keys: tuple[str, ...]) -> str | None:
    return next((mapping[k] for k in keys if mapping.get(k)), None)


def _from_nominatim(item: dict) -> dict:
    display = [p.strip() for p in (item.get("display_name") or "").split(",")]
    address_dict = item.get("address") or {}
    address = _join(
        [
            _first(address_dict, ("city", "county", "town")),
            _first(address_dict, ("suburb", "city_district", "district", "village")),
        ]
    ) or _join(display[1:4])
    return {
        "name": item.get("name") or display[0],
        "address": address,
        "lat": float(item["lat"]),
        "lng": float(item["lon"]),
    }


def _from_photon(feature: dict) -> dict:
    props = feature.get("properties") or {}
    lng, lat = feature["geometry"]["coordinates"][:2]
    name = props.get("name") or f"{props.get('street', '')}{props.get('housenumber', '')}"
    return {
        "name": name,
        "address": _join([props.get("city"), props.get("district")]),
        "lat": float(lat),
        "lng": float(lng),
    }


def _same_place(a: dict, b: dict) -> bool:
    """Same name (台/臺 alike) within ``SAME_PLACE_M``: station exits, street segments."""
    if a["name"].replace("台", "臺") != b["name"].replace("台", "臺"):
        return False
    dy = (a["lat"] - b["lat"]) * 110_574
    dx = (a["lng"] - b["lng"]) * 111_320 * math.cos(math.radians(a["lat"]))
    return math.hypot(dx, dy) <= SAME_PLACE_M


def _dedupe(results: list[dict]) -> list[dict]:
    out: list[dict] = []
    for r in results:
        if any(_same_place(r, kept) for kept in out):
            continue
        out.append(r)
        if len(out) == MAX_RESULTS:
            break
    return out


class Geocoder:
    def __init__(
        self,
        fetch_json: Callable[[str, dict], Any] | None = None,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ):
        self._fetch = fetch_json or _fetch_json
        self._clock = clock
        self._sleep = sleep
        self._throttle_lock = threading.Lock()
        self._last_nominatim: float | None = None
        self._cache: OrderedDict[str, list[dict]] = OrderedDict()
        self._cache_lock = threading.Lock()

    def search(self, q: str) -> list[dict]:
        key = q.strip()
        with self._cache_lock:
            if key in self._cache:
                self._cache.move_to_end(key)
                return [dict(r) for r in self._cache[key]]

        results, failures = self._lookup(key)
        if failures == 2:
            raise GeocodeUnavailable
        if not results:
            street = HOUSE_NUMBER.sub("", key).strip()
            if street and street != key:
                results, _ = self._lookup(street)

        results = _dedupe(results)
        with self._cache_lock:
            self._cache[key] = results
            self._cache.move_to_end(key)
            while len(self._cache) > CACHE_SIZE:
                self._cache.popitem(last=False)
        return [dict(r) for r in results]

    def _lookup(self, q: str) -> tuple[list[dict], int]:
        """Results from Nominatim, else Photon; and how many of the two raised."""
        failures = 0
        try:
            results = self._nominatim(q)
            if results:
                return results, 0
        except UPSTREAM_ERRORS:
            failures += 1
        try:
            return self._photon(q), failures
        except UPSTREAM_ERRORS:
            return [], failures + 1

    def _nominatim(self, q: str) -> list[dict]:
        with self._throttle_lock:
            if self._last_nominatim is not None:
                wait = NOMINATIM_INTERVAL_S - (self._clock() - self._last_nominatim)
                if wait > 0:
                    self._sleep(wait)
            try:
                data = self._fetch(
                    NOMINATIM_URL,
                    {
                        "q": q,
                        "format": "jsonv2",
                        "countrycodes": "tw",
                        "limit": MAX_RESULTS,
                        "accept-language": "zh-TW",
                        "addressdetails": 1,
                    },
                )
            finally:
                self._last_nominatim = self._clock()
        return [_from_nominatim(item) for item in data or []]

    def _photon(self, q: str) -> list[dict]:
        data = self._fetch(PHOTON_URL, {"q": q, "limit": MAX_RESULTS, "bbox": TAIWAN_BBOX})
        return [_from_photon(f) for f in (data or {}).get("features", [])]
