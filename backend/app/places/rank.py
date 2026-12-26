"""Rank real shops by a fairness objective using distances already on intersections.

No search happens here. Each shop was snapped to a road node at preprocess time;
this only looks those nodes up in the per-friend distance maps.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence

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
        place_id = str(rec.place_id)
        if place_id in _CLOSED_PLACE_IDS:
            continue
        matched = _ids(getattr(rec, "category_ids", ""))
        if not matched & selected:
            continue
        name = str(rec.name)
        if not _is_helpful_name(name):
            continue
        if not _is_meetup_friendly(name, matched, selected):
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
                "name": name,
                "category": label,
                "lon": float(rec.lon),
                "lat": float(rec.lat),
                "node_id": node,
                "total_distance_m": total,
                "max_distance_m": worst,
                "distances": dict(zip(friend_ids, legs, strict=True)),
                "_matched": matched,
            }
        )

    def _sort_key(row: dict):
        if objective == "min_sum":
            return (row["total_distance_m"], row["max_distance_m"], row["place_id"])
        return (row["max_distance_m"], row["total_distance_m"], row["place_id"])

    rows.sort(key=_sort_key)

    deduped: list[dict] = []
    for row in rows:
        duplicate = False
        for other in deduped:
            if other["name"] != row["name"]:
                continue
            if _metres(other["lon"], other["lat"], row["lon"], row["lat"]) <= SAME_SHOP_M:
                duplicate = True
                break
        if not duplicate:
            deduped.append(row)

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
