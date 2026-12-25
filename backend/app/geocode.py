"""Place/address search for placing points (issue #45).

OSM Nominatim first (at most one request per second for the whole process, per its
usage policy), then Photon when Nominatim errors or finds nothing. Taiwanese house
numbers are rare in OSM, so a query ending in a house number that finds nothing is
retried once without it, which usually finds the street. Results are cached per query
and visible-map viewbox. Landmarks rank above parking, entrances and stops.
A query that finds nothing is tried once more in Taiwan Traditional spelling,
so simplified input reaches the same places (台北 as 臺北, 地铁 as 捷運).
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

from app import coverage
from app.chinese import match_key, to_taiwan

NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
PHOTON_URL = "https://photon.komoot.io/api/"
USER_AGENT = "TaiwanRoadNetwork-playground/0.1"
MAX_RESULTS = 5
UPSTREAM_LIMIT = 10
CACHE_SIZE = 256
NOMINATIM_INTERVAL_S = 1.0
TIMEOUT_S = 8
SAME_PLACE_M = 500

# A trailing house number such as 1號, 1之2號, 45 號5樓.
# Network/HTTP errors, and malformed answers that fail to parse.
UPSTREAM_ERRORS = (requests.RequestException, ValueError, KeyError, TypeError, IndexError)

HOUSE_NUMBER = re.compile(
    r"(?<!\d)(?<!國道)(?<!省道)(?<!縣道)(?<!鄉道)(?<![台臺])\d+(?:\s*之\s*\d+)?\s*號.*$"
)
_ROAD_NUMBER_PREFIX = re.compile(r"(?:國道|省道|縣道|鄉道|[台臺])\s*$")
_CN_DIGITS = {
    "一": "1",
    "二": "2",
    "三": "3",
    "四": "4",
    "五": "5",
    "六": "6",
    "七": "7",
    "八": "8",
    "九": "9",
}
_CN_TENS_ONES = re.compile(r"([二三四五六七八九])十([一二三四五六七八九])")
_CN_TENS = re.compile(r"([二三四五六七八九])十")
_CN_TEEN = re.compile(r"十([一二三四五六七八九])")
_CN_SINGLE = re.compile(r"[一二三四五六七八九]")
Viewbox = tuple[float, float, float, float]

# Landmarks and places first; parking, entrances and stops last. Everything else, and a
# missing kind, sits in the middle so a stable sort can keep the upstream order.
_TIER0 = {
    "railway:station",
    "railway:halt",
    "public_transport:station",
    "building:train_station",
    "amenity:school",
    "amenity:university",
    "amenity:college",
    "boundary:administrative",
}
_TIER0_PREFIXES = ("tourism:", "historic:", "place:")
_TIER2 = {
    "amenity:parking",
    "amenity:parking_entrance",
    "amenity:bicycle_parking",
    "amenity:motorcycle_parking",
    "railway:subway_entrance",
    "railway:train_station_entrance",
    "highway:bus_stop",
    "highway:construction",
    "highway:proposed",
    "information:board",
    "public_transport:platform",
    "public_transport:stop_position",
}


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


def _kind(mapping: dict, left: str, right: str) -> str | None:
    if left in mapping and right in mapping:
        return f"{mapping[left]}:{mapping[right]}"
    return None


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
        "kind": _kind(item, "category", "type"),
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
        "kind": _kind(props, "osm_key", "osm_value"),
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


def _normalize_name(text: str) -> str:
    """Fold via ``match_key``, strip whitespace, and normalize Chinese numerals to digits."""
    folded = re.sub(r"\s+", "", match_key(text))
    folded = _CN_TENS_ONES.sub(
        lambda m: _CN_DIGITS[m.group(1)] + _CN_DIGITS[m.group(2)], folded
    )
    folded = _CN_TENS.sub(lambda m: _CN_DIGITS[m.group(1)] + "0", folded)
    folded = _CN_TEEN.sub(lambda m: "1" + _CN_DIGITS[m.group(1)], folded)
    folded = folded.replace("十", "10")
    return _CN_SINGLE.sub(lambda m: _CN_DIGITS[m.group(0)], folded)


def _strip_house_number(query: str) -> str:
    match = HOUSE_NUMBER.search(query)
    if match is None:
        return query
    if _ROAD_NUMBER_PREFIX.search(query[: match.start()]):
        return query
    return query[: match.start()].strip()


def name_relevance_bucket(name: str, q: str) -> int:
    """0=exact, 1=prefix, 2=substring containment (len>=2), 3=unrelated."""
    norm_q = _normalize_name(q)
    norm_name = _normalize_name(name)
    if not norm_q or not norm_name:
        return 3
    if norm_name == norm_q:
        return 0
    if norm_name.startswith(norm_q):
        return 1
    if (len(norm_q) >= 2 and norm_q in norm_name) or (
        len(norm_name) >= 2 and norm_name in norm_q
    ):
        return 2
    return 3


def _tier(kind: str | None) -> int:
    if kind is not None and (kind in _TIER0 or kind.startswith(_TIER0_PREFIXES)):
        return 0
    if kind is not None and (kind in _TIER2 or kind.startswith("entrance:")):
        return 2
    return 1


def _rank(results: list[dict], q: str = "") -> list[dict]:
    """Stable by (name relevance, tier) so exact/prefix matches outrank unrelated landmarks."""
    return sorted(
        results,
        key=lambda result: (
            name_relevance_bucket(result.get("name", ""), q),
            _tier(result.get("kind")),
        ),
    )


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
        self._cache: OrderedDict[tuple[str, Viewbox | None], list[dict]] = OrderedDict()
        self._cache_lock = threading.Lock()

    def search(self, q: str, viewbox: Viewbox | None = None) -> list[dict]:
        stripped = q.strip()
        rounded = None if viewbox is None else tuple(round(part, 2) for part in viewbox)
        key = (stripped, rounded)
        with self._cache_lock:
            if key in self._cache:
                self._cache.move_to_end(key)
                return [dict(r) for r in self._cache[key]]

        results, failures = self._lookup(stripped, viewbox)
        if failures == 2:
            raise GeocodeUnavailable
        if not results:
            street = _strip_house_number(stripped)
            if street and street != stripped:
                results, _ = self._lookup(street, viewbox)
        if not results:
            taiwan = to_taiwan(stripped)
            if taiwan != stripped:
                results, retry_failures = self._lookup(taiwan, viewbox)
                if retry_failures == 2:
                    raise GeocodeUnavailable
                if not results:
                    street = _strip_house_number(taiwan)
                    if street and street != taiwan:
                        results, _ = self._lookup(street, viewbox)

        results = _rank(results, stripped)
        results = _dedupe(results)
        results = [item for item in results if coverage.contains(item["lng"], item["lat"])]
        with self._cache_lock:
            self._cache[key] = results
            self._cache.move_to_end(key)
            while len(self._cache) > CACHE_SIZE:
                self._cache.popitem(last=False)
        return [dict(r) for r in results]

    def _lookup(self, q: str, viewbox: Viewbox | None) -> tuple[list[dict], int]:
        """Results from Nominatim, else Photon; and how many of the two raised."""
        failures = 0
        try:
            results = self._nominatim(q, viewbox)
            if results:
                return results, 0
        except UPSTREAM_ERRORS:
            failures += 1
        try:
            return self._photon(q, viewbox), failures
        except UPSTREAM_ERRORS:
            return [], failures + 1

    def _nominatim(self, q: str, viewbox: Viewbox | None) -> list[dict]:
        params: dict[str, Any] = {
            "q": q,
            "format": "jsonv2",
            "countrycodes": "tw",
            "limit": UPSTREAM_LIMIT,
            "accept-language": "zh-TW",
            "addressdetails": 1,
        }
        if viewbox is not None:
            min_lng, min_lat, max_lng, max_lat = viewbox
            params["viewbox"] = f"{min_lng},{min_lat},{max_lng},{max_lat}"
            params["bounded"] = 0
        with self._throttle_lock:
            if self._last_nominatim is not None:
                wait = NOMINATIM_INTERVAL_S - (self._clock() - self._last_nominatim)
                if wait > 0:
                    self._sleep(wait)
            try:
                data = self._fetch(NOMINATIM_URL, params)
            finally:
                self._last_nominatim = self._clock()
        return [_from_nominatim(item) for item in data or []]

    def _photon(self, q: str, viewbox: Viewbox | None) -> list[dict]:
        params: dict[str, Any] = {"q": q, "limit": UPSTREAM_LIMIT, "bbox": coverage.bbox_string()}
        if viewbox is not None:
            min_lng, min_lat, max_lng, max_lat = viewbox
            params["lat"] = (min_lat + max_lat) / 2
            params["lon"] = (min_lng + max_lng) / 2
        data = self._fetch(PHOTON_URL, params)
        return [_from_photon(f) for f in (data or {}).get("features", [])]
