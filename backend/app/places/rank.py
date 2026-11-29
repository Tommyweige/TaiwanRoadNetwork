"""Rank real shops by a fairness objective using distances already on intersections.

No search happens here. Each shop was snapped to a road node at preprocess time;
this only looks those nodes up in the per-friend distance maps.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence

import pandas as pd

from app.places.categories import display_label

TOP_SHOPS = 10
SAME_SHOP_M = 100.0
_M_PER_DEG = 111_320.0


def _ids(value: object) -> set[str]:
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return set()
    return {part for part in str(value).split(",") if part}


def _metres(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    lat = math.radians((lat1 + lat2) / 2.0)
    dx = math.radians(lon2 - lon1) * math.cos(lat) * 6_371_008.8
    dy = math.radians(lat2 - lat1) * 6_371_008.8
    return math.hypot(dx, dy)


def rank_shops(
    places: pd.DataFrame,
    dists: Mapping[str, Mapping[int, float]],
    category_ids: Sequence[str],
    objective: str,
    limit: int = TOP_SHOPS,
) -> list[dict]:
    """Shops in ``category_ids`` that every friend can drive to, fairest first.

    ``dists`` maps friend id to ``{node_id: metres}``. A shop whose ``node_id``
    is missing from any friend, or is negative, is dropped. Same name within
    ``SAME_SHOP_M`` keeps the fairer row. At most ``limit`` shops are returned.
    """
    if objective not in {"min_sum", "minimax"}:
        raise ValueError(f"unknown objective {objective!r}")
    selected = set(category_ids)
    if not selected or len(places) == 0 or not dists:
        return []

    friend_ids = list(dists)
    maps = [dists[fid] for fid in friend_ids]
    rows: list[dict] = []
    for rec in places.itertuples(index=False):
        matched = _ids(getattr(rec, "category_ids", ""))
        if not matched & selected:
            continue
        node = int(getattr(rec, "node_id", -1))
        if node < 0:
            continue
        legs: list[float] = []
        reachable = True
        for dist in maps:
            metres = dist.get(node)
            if metres is None:
                reachable = False
                break
            legs.append(float(metres))
        if not reachable:
            continue
        label = display_label(matched, selected)
        if not label:
            continue
        total = sum(legs)
        worst = max(legs)
        rows.append(
            {
                "place_id": str(rec.place_id),
                "name": str(rec.name),
                "category": label,
                "lon": float(rec.lon),
                "lat": float(rec.lat),
                "node_id": node,
                "total_distance_m": total,
                "max_distance_m": worst,
                "distances": dict(zip(friend_ids, legs, strict=True)),
            }
        )

    if objective == "min_sum":
        rows.sort(key=lambda row: (row["total_distance_m"], row["max_distance_m"], row["place_id"]))
    else:
        rows.sort(key=lambda row: (row["max_distance_m"], row["total_distance_m"], row["place_id"]))

    kept: list[dict] = []
    for row in rows:
        if len(kept) == limit:
            break
        duplicate = False
        for other in kept:
            if other["name"] != row["name"]:
                continue
            if _metres(other["lon"], other["lat"], row["lon"], row["lat"]) <= SAME_SHOP_M:
                duplicate = True
                break
        if not duplicate:
            kept.append(row)
    return kept
