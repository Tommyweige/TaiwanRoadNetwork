"""Well-known points for search when the query is short and OSM names lag."""

from __future__ import annotations

import re

from app.places.build import match_key

# lng/lat are representative entrances or centres near the road network.
LANDMARKS: list[dict] = [
    {
        "name": "國立臺灣大學",
        "category": "學校",
        "lng": 121.5397,
        "lat": 25.0173,
        "aliases": ["臺灣大學", "台湾大学", "台大", "ntu", "國立台灣大學"],
    },
    {
        "name": "公館",
        "category": "地標",
        "lng": 121.5345,
        "lat": 25.0142,
        "aliases": ["公館公園", "臺北市公館"],
    },
    {
        "name": "板橋車站",
        "category": "車站",
        "lng": 121.4625,
        "lat": 25.0139,
        "aliases": ["板橋", "新北市板橋"],
    },
    {
        "name": "臺中車站",
        "category": "車站",
        "lng": 120.6848,
        "lat": 24.1369,
        "aliases": ["台中車站", "臺中火車站", "台中火車站"],
    },
    {
        "name": "勤美誠品綠園道",
        "category": "景點",
        "lng": 120.6641,
        "lat": 24.1511,
        "aliases": ["勤美", "勤美誠品", "草悟道", "綠園道"],
    },
    {
        "name": "駁二藝術特區",
        "category": "景點",
        "lng": 120.2816,
        "lat": 22.6200,
        "aliases": ["駁二", "高雄駁二", "駁二特區"],
    },
]


def _normalize(q: str) -> str:
    return re.sub(r"\s+", "", match_key(q))


def suggest_landmarks(q: str, center_lon: float, center_lat: float, limit: int = 3) -> list[dict]:
    norm_q = _normalize(q)
    if norm_q == "":
        return []
    hits: list[tuple[float, dict]] = []
    lat0 = center_lat * 0.017453292519943295
    import math

    cos_lat = math.cos(lat0)
    for row in LANDMARKS:
        keys = {_normalize(row["name"]), *(_normalize(alias) for alias in row.get("aliases", ()))}
        if not any(norm_q in key or key.startswith(norm_q) or norm_q.startswith(key) for key in keys):
            continue
        dlng = (row["lng"] - center_lon) * cos_lat
        dlat = row["lat"] - center_lat
        dist = dlng * dlng + dlat * dlat
        hits.append((dist, {k: v for k, v in row.items() if k != "aliases"}))
    hits.sort(key=lambda item: item[0])
    return [item[1] for item in hits[:limit]]