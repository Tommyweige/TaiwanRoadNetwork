"""Rank real shops by a fairness objective using distances already on intersections.

No search happens here. Each shop was snapped to a road node at preprocess time;
this only looks those nodes up in the per-friend distance maps.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from typing import Literal

import pandas as pd

from app.places.categories import display_label

TOP_SHOPS = 30
SAME_SHOP_M = 100.0
_M_PER_DEG = 111_320.0

# Generic OSM tags / bare city names that do not identify a real shop.
_UNHELPFUL_NAMES = frozenset(
    {
        "餐廳",
        "素食",
        "早點",
        "早餐",
        "早餐店",
        "麵店",
        "麵攤",
        "便當",
        "滷味",
        "炒麵",
        "肉圓",
        "肉粽",
        "水餃",
        "豆花",
        "食堂",
        "小吃",
        "小吃店",
        "美食",
        "咖啡",
        "咖啡店",
        "咖啡廳",
        "飲料",
        "飲料店",
        "自助餐",
        "無名",
        "路邊攤",
        "火鍋",
        "燒肉",
        "燒烤",
        "便利商店",
        "超商",
        "居酒屋",
        "簡餐",
        "快餐",
        "冰店",
        "上海",
        "台北",
        "臺北",
        "新北",
        "桃園",
        "新竹",
        "苗栗",
        "台中",
        "臺中",
        "彰化",
        "南投",
        "雲林",
        "嘉義",
        "台南",
        "臺南",
        "高雄",
        "屏東",
        "宜蘭",
        "花蓮",
        "台東",
        "臺東",
        "台灣",
        "臺灣",
        "日本",
        "韓國",
        "香港",
        "北京",
    }
)


def _is_helpful_name(name: str) -> bool:
    stripped = name.strip()
    return stripped != "" and stripped not in _UNHELPFUL_NAMES


_PARCEL_LOCKER_MARKERS = (
    "蝦皮店到店",
    "蝦皮",
    "智取店",
    "momo店",
    "pchome",
    "包裹",
    "台灣菸酒",
    "臺灣菸酒",
    "台灣煙酒",
    "臺灣煙酒",
    "檳榔",
    "五金",
)
_BENTO_YAKINIKU_MARKERS = (
    "烤肉飯",
    "燒肉飯",
    "燒肉丼",
    "便當",
    "自助餐",
)
_CAFE_NOISE_MARKERS = (
    "豬腳",
    "麵線",
    "牛肉麵",
    "滷肉",
    "控肉",
    "爌肉",
    "雞排",
    "鹽酥雞",
    "鹹酥雞",
    "便當",
    "自助餐",
    "快餐",
    "水餃",
    "鍋貼",
    "臭豆腐",
    "蚵仔",
    "肉圓",
    "潤餅",
    "炒飯",
    "炒麵",
    "熱炒",
    "滷味",
    "關東煮",
    "早餐",
    "早點",
    "豆漿",
    "弘爺",
    "吉得堡",
    "美而美",
    "拉亞",
    "麥味登",
    "豆花",
    "挫冰",
    "刨冰",
    "雪花冰",
    "嫩仙草",
    "湯圓",
    "愛玉",
    "紅茶冰",
    "泡沫紅茶",
    "茶飲",
    "飲料店",
    "飲料",
)
_CAFE_KEEP_MARKERS = ("咖啡", "coffee", "café", "cafe", "espresso", "珈琲", "早午餐", "brunch")


# Verified permanently closed places still marked open in the OSM snapshot.
_CLOSED_PLACE_IDS = frozenset(
    {
        "way/926955940",   # 山姐姐海鮮燒烤 (高雄鼓山) — 已歇業
        "way/926953490",   # 鹿・燒肉屋 (高雄鼓山) — 已歇業
        "node/4123045289", # 小蒙牛頂級麻辣養生鍋 (台北站前/中正) — 台北市已全數歇業
        "node/4118443952", # 精彩火鍋-館前店 (台北館前) — 2016 已歇業
    }
)


def _is_meetup_friendly(name: str, matched: set[str], selected: set[str]) -> bool:
    """Drop obvious OSM mis-tags from convenience, yakiniku, and cafe rankings."""
    low = name.strip().lower()
    active = matched & selected
    if active == {"convenience"} and any(marker in low for marker in _PARCEL_LOCKER_MARKERS):
        return False
    if active == {"yakiniku"} and any(marker in low for marker in _BENTO_YAKINIKU_MARKERS):
        return False
    return not (
        active == {"cafe"}
        and not any(keep in low for keep in _CAFE_KEEP_MARKERS)
        and any(marker in low for marker in _CAFE_NOISE_MARKERS)
    )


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
    dists: Mapping[str, Mapping[int, float]] | None,
    category_ids: Sequence[str],
    objective: str,
    limit: int = TOP_SHOPS,
    *,
    durations: Mapping[str, Mapping[int, float]] | None = None,
    source: Literal["osm", "google"] = "osm",
) -> list[dict]:
    """Shops in ``category_ids`` that every friend can reach, fairest first.

    ``durations`` (when given) maps friend id to ``{node_id: seconds}`` and is
    the ranking metric; ``dists`` maps friend id to ``{node_id: metres}``.
    Seconds are never stored under ``*_distance_m``. Both OSM fallback shops and
    live Google shops run through the same reachability, name/meetup-friendliness
    filtering, ``SAME_SHOP_M`` deduplication, and multi-category quota.
    """
    if objective not in {"min_sum", "minimax"}:
        raise ValueError(f"unknown objective {objective!r}")
    selected = set(category_ids)
    use_durations = durations is not None
    primary_source = durations if use_durations else dists
    if not selected or len(places) == 0 or not primary_source:
        return []

    friend_ids = list(primary_source)
    duration_maps = [durations[fid] for fid in friend_ids] if durations is not None else None
    dist_maps = (
        [dists[fid] for fid in friend_ids]
        if dists is not None and all(fid in dists for fid in friend_ids)
        else None
    )
    if use_durations and duration_maps is None:
        return []
    if not use_durations and dist_maps is None:
        return []

    rows: list[dict] = []
    cat_ids_col = (
        places["category_ids"].tolist()
        if "category_ids" in places.columns
        else [""] * len(places)
    )
    cat_label_col = (
        places["category"].tolist() if "category" in places.columns else [None] * len(places)
    )
    google_id_col = (
        places["google_place_id"].tolist()
        if "google_place_id" in places.columns
        else [None] * len(places)
    )
    node_col = places["node_id"].tolist() if "node_id" in places.columns else [-1] * len(places)
    place_id_col = places["place_id"].tolist()
    name_col = places["name"].tolist()
    lon_col = places["lon"].tolist()
    lat_col = places["lat"].tolist()
    selected_is_single = len(selected) == 1
    single_label = display_label(selected, selected) if selected_is_single else ""
    for (
        place_id_raw,
        name_raw,
        cat_raw,
        cat_label_raw,
        google_id_raw,
        lon_raw,
        lat_raw,
        node_raw,
    ) in zip(
        place_id_col,
        name_col,
        cat_ids_col,
        cat_label_col,
        google_id_col,
        lon_col,
        lat_col,
        node_col,
        strict=True,
    ):
        place_id = str(place_id_raw)
        if place_id in _CLOSED_PLACE_IDS:
            continue
        matched = _ids(cat_raw)
        if not matched & selected:
            continue
        name = str(name_raw)
        if not _is_helpful_name(name):
            continue
        if not _is_meetup_friendly(name, matched, selected):
            continue
        node = int(node_raw)
        if node < 0:
            continue
        dur_legs: list[float] | None = None
        if duration_maps is not None:
            dur_legs = []
            reachable = True
            for dur_map in duration_maps:
                sec = dur_map.get(node)
                if sec is None:
                    reachable = False
                    break
                dur_legs.append(float(sec))
            if not reachable:
                continue
        dist_legs: list[float] | None = None
        if dist_maps is not None:
            dist_legs = []
            reachable = True
            for dist_map in dist_maps:
                metres = dist_map.get(node)
                if metres is None:
                    reachable = False
                    break
                dist_legs.append(float(metres))
            if not reachable:
                continue
        custom_label = (
            str(cat_label_raw).strip()
            if source == "google"
            and cat_label_raw is not None
            and not (isinstance(cat_label_raw, float) and math.isnan(cat_label_raw))
            else ""
        )
        label = (
            custom_label
            if custom_label
            else (single_label if selected_is_single else display_label(matched, selected))
        )
        if not label:
            continue
        row: dict = {
            "place_id": place_id,
            "name": name,
            "category": label,
            "lon": float(lon_raw),
            "lat": float(lat_raw),
            "node_id": node,
            "_matched": matched,
        }
        if (
            google_id_raw is not None
            and not (isinstance(google_id_raw, float) and math.isnan(google_id_raw))
            and str(google_id_raw).strip()
        ):
            row["google_place_id"] = str(google_id_raw)
        if dur_legs is not None:
            row["total_duration_s"] = sum(dur_legs)
            row["max_duration_s"] = max(dur_legs)
            row["durations"] = dict(zip(friend_ids, dur_legs, strict=True))
        if dist_legs is not None:
            row["total_distance_m"] = sum(dist_legs)
            row["max_distance_m"] = max(dist_legs)
            row["distances"] = dict(zip(friend_ids, dist_legs, strict=True))
        rows.append(row)

    total_key = "total_duration_s" if use_durations else "total_distance_m"
    max_key = "max_duration_s" if use_durations else "max_distance_m"

    def _sort_key(row: dict):
        if objective == "min_sum":
            return (row[total_key], row[max_key], row["place_id"])
        return (row[max_key], row[total_key], row["place_id"])

    rows.sort(key=_sort_key)

    # Hash by shop name for O(1) dedup instead of O(N^2) scanning over 10k+ restaurants.
    deduped: list[dict] = []
    seen_by_name: dict[str, list[dict]] = {}
    for row in rows:
        bucket = seen_by_name.get(row["name"])
        if bucket is not None and any(
            _metres(other["lon"], other["lat"], row["lon"], row["lat"]) <= SAME_SHOP_M
            for other in bucket
        ):
            continue
        deduped.append(row)
        if bucket is None:
            seen_by_name[row["name"]] = [row]
        else:
            bucket.append(row)
        if selected_is_single and len(deduped) >= limit:
            break

    if len(selected) > 1 and len(deduped) > limit:
        quota = max(2, min(10, limit // len(selected)))
        chosen: list[dict] = []
        chosen_ids: set[str] = set()
        for cat_id in category_ids:
            if cat_id not in selected:
                continue
            count = 0
            for row in deduped:
                if row["place_id"] in chosen_ids:
                    continue
                if cat_id in row["_matched"]:
                    chosen.append(row)
                    chosen_ids.add(row["place_id"])
                    count += 1
                    if count >= quota:
                        break
        for row in deduped:
            if len(chosen) >= limit:
                break
            if row["place_id"] not in chosen_ids:
                chosen.append(row)
                chosen_ids.add(row["place_id"])
        chosen.sort(key=_sort_key)
        kept = chosen[:limit]
    else:
        kept = deduped[:limit]

    for row in kept:
        row.pop("_matched", None)
    return kept
