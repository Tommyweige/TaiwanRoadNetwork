"""Taiwan main island coastline. Ocean, Penghu, Kinmen, Matsu and the mainland are outside.

Same ring as frontend/src/map/taiwanMainIsland.json: derived from the OpenStreetMap
Taiwan main-island township boundary union (largest polygon only, +~33m coastal pad
for seawall/harbor roads, simplified to ~28m, 3,754 vertices). The bounding box is
only a fast reject and the search window. A point in that box can still be open sea.
"""

from __future__ import annotations

import json
from pathlib import Path

from shapely import contains_xy
from shapely.geometry import Polygon

_RING_PATH = Path(__file__).resolve().parents[2] / "frontend" / "src" / "map" / "taiwanMainIsland.json"
_ISLAND = Polygon(json.loads(_RING_PATH.read_text()))

MIN_LNG, MIN_LAT, MAX_LNG, MAX_LAT = (float(value) for value in _ISLAND.bounds)


def bbox_string() -> str:
    return f"{MIN_LNG},{MIN_LAT},{MAX_LNG},{MAX_LAT}"


def contains(lng: float, lat: float) -> bool:
    return bool(contains_xy(_ISLAND, lng, lat))


def on_island(lon, lat):
    """Boolean mask for arrays of longitudes and latitudes."""
    return contains_xy(_ISLAND, lon, lat)
