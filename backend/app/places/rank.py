"""Rank real shops by a fairness objective using distances already on intersections.

No search happens here. Each shop was snapped to a road node at preprocess time;
this only looks those nodes up in the per-friend distance maps.
"""

from __future__ import annotations

import math
import weakref
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

import numpy as np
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


@dataclass(frozen=True)
class _RankIndex:
    """Lazily cached, column-oriented index on a places DataFrame for fast exact ranking."""

    size: int
    place_ids: tuple[str, ...]
    names: tuple[str, ...]
    lons: np.ndarray  # float64
    lats: np.ndarray  # float64
    nodes: np.ndarray  # int64
    matched_sets: tuple[frozenset[str], ...]
    cat_bits: np.ndarray  # int32 bitmask aligned with cat_to_bit
    cat_to_bit: dict[str, int]
    # Pre-filtered candidate row indices per category (valid name, not closed, node >= 0).
    cat_rows: dict[str, np.ndarray]
    # Same, additionally filtered by `_is_meetup_friendly(name, {cat}, {cat})`.
    cat_rows_single_ok: dict[str, np.ndarray]


def _build_rank_index(places: pd.DataFrame) -> _RankIndex:
    n = len(places)
    place_id_col = places["place_id"].tolist()
    name_col = places["name"].tolist()
    cat_ids_col = (
        places["category_ids"].tolist()
        if "category_ids" in places.columns
        else [""] * n
    )
    lons = places["lon"].to_numpy(dtype=np.float64, copy=True)
    lats = places["lat"].to_numpy(dtype=np.float64, copy=True)
    nodes = (
        places["node_id"].to_numpy(dtype=np.int64, copy=True)
        if "node_id" in places.columns
        else np.full(n, -1, dtype=np.int64)
    )

    place_ids: list[str] = [""] * n
    names: list[str] = [""] * n
    matched_sets: list[frozenset[str]] = [frozenset()] * n
    cat_to_bit: dict[str, int] = {}
    cat_bits = np.zeros(n, dtype=np.int32)
    by_cat: dict[str, list[int]] = {}
    by_cat_single: dict[str, list[int]] = {}

    for i in range(n):
        node = int(nodes[i])
        if node < 0:
            continue
        pid = str(place_id_col[i])
        if pid in _CLOSED_PLACE_IDS:
            continue
        raw_cat = cat_ids_col[i]
        matched_set = _ids(raw_cat)
        if not matched_set:
            continue
        name = str(name_col[i])
        if not _is_helpful_name(name):
            continue
        place_ids[i] = pid
        names[i] = name
        frozen = frozenset(matched_set)
        matched_sets[i] = frozen
        mask = 0
        for cid in frozen:
            bit = cat_to_bit.get(cid)
            if bit is None:
                if len(cat_to_bit) >= 30:
                    continue
                bit = 1 << len(cat_to_bit)
                cat_to_bit[cid] = bit
            mask |= bit
            by_cat.setdefault(cid, []).append(i)
            if _is_meetup_friendly(name, {cid}, {cid}):
                by_cat_single.setdefault(cid, []).append(i)
        cat_bits[i] = mask

    return _RankIndex(
        size=n,
        place_ids=tuple(place_ids),
        names=tuple(names),
        lons=lons,
        lats=lats,
        nodes=nodes,
        matched_sets=tuple(matched_sets),
        cat_bits=cat_bits,
        cat_to_bit=cat_to_bit,
        cat_rows={cid: np.asarray(rows, dtype=np.int32) for cid, rows in by_cat.items()},
        cat_rows_single_ok={
            cid: np.asarray(rows, dtype=np.int32) for cid, rows in by_cat_single.items()
        },
    )


# Key by object id with a weakref finalizer so DataFrame remains unhashable AND
# pandas `.iloc` / `.copy()` never deep-copies the cached index from `df.attrs`.
_RANK_INDEX_CACHE: dict[int, tuple[weakref.ReferenceType[pd.DataFrame], _RankIndex]] = {}


def _get_rank_index(places: pd.DataFrame) -> _RankIndex:
    key = id(places)
    entry = _RANK_INDEX_CACHE.get(key)
    if entry is not None and entry[0]() is places and entry[1].size == len(places):
        return entry[1]
    index = _build_rank_index(places)
    ref = weakref.ref(places, lambda _dead, k=key: _RANK_INDEX_CACHE.pop(k, None))
    _RANK_INDEX_CACHE[key] = (ref, index)
    return index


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

    idx = _get_rank_index(places)
    friend_ids = list(dists)
    maps = [dists[fid] for fid in friend_ids]
    selected_is_single = len(selected) == 1

    if selected_is_single:
        only_cat = next(iter(selected))
        single_label = display_label(selected, selected)
        if not single_label:
            return []
        cand_rows = idx.cat_rows_single_ok.get(only_cat)
        if cand_rows is None or len(cand_rows) == 0:
            return []
    else:
        pieces = [idx.cat_rows[cid] for cid in selected if cid in idx.cat_rows]
        if not pieces:
            return []
        cand_rows = pieces[0] if len(pieces) == 1 else np.unique(np.concatenate(pieces))
        single_label = ""

    # Score only candidate rows without allocating per-shop dicts for losing rows.
    scored: list[tuple[float, float, str, int]] = []
    place_ids = idx.place_ids
    names = idx.names
    nodes = idx.nodes
    matched_sets = idx.matched_sets
    is_min_sum = objective == "min_sum"
    n_friends = len(maps)
    if n_friends == 1:
        m0 = maps[0]
        for row_i in cand_rows.tolist():
            metres = m0.get(int(nodes[row_i]))
            if metres is None:
                continue
            if not selected_is_single:
                matched = matched_sets[row_i]
                if not _is_meetup_friendly(names[row_i], matched, selected):
                    continue
                if not display_label(matched, selected):
                    continue
            d0 = float(metres)
            scored.append((d0, d0, place_ids[row_i], row_i))
    else:
        for row_i in cand_rows.tolist():
            node = int(nodes[row_i])
            total = 0.0
            worst = 0.0
            ok = True
            for dist in maps:
                metres = dist.get(node)
                if metres is None:
                    ok = False
                    break
                val = float(metres)
                total += val
                worst = max(worst, val)
            if not ok:
                continue
            if not selected_is_single:
                matched = matched_sets[row_i]
                if not _is_meetup_friendly(names[row_i], matched, selected):
                    continue
                if not display_label(matched, selected):
                    continue
            if is_min_sum:
                scored.append((total, worst, place_ids[row_i], row_i))
            else:
                scored.append((worst, total, place_ids[row_i], row_i))

    if not scored:
        return []

    scored.sort()

    # Hash by shop name for O(1) dedup; stop early for single-category queries.
    lons = idx.lons
    lats = idx.lats
    deduped_entries: list[tuple[float, float, str, int]] = []
    seen_by_name: dict[str, list[tuple[float, float]]] = {}
    for entry in scored:
        row_i = entry[3]
        name = names[row_i]
        lon = float(lons[row_i])
        lat = float(lats[row_i])
        bucket = seen_by_name.get(name)
        if bucket is not None and any(
            _metres(olon, olat, lon, lat) <= SAME_SHOP_M for olon, olat in bucket
        ):
            continue
        deduped_entries.append(entry)
        if bucket is None:
            seen_by_name[name] = [(lon, lat)]
        else:
            bucket.append((lon, lat))
        if selected_is_single and len(deduped_entries) >= limit:
            break

    if len(selected) > 1 and len(deduped_entries) > limit:
        quota = max(2, min(10, limit // len(selected)))
        chosen: list[tuple[float, float, str, int]] = []
        chosen_ids: set[str] = set()
        for cat_id in category_ids:
            if cat_id not in selected:
                continue
            count = 0
            for entry in deduped_entries:
                pid = entry[2]
                if pid in chosen_ids:
                    continue
                if cat_id in matched_sets[entry[3]]:
                    chosen.append(entry)
                    chosen_ids.add(pid)
                    count += 1
                    if count >= quota:
                        break
        for entry in deduped_entries:
            if len(chosen) >= limit:
                break
            if entry[2] not in chosen_ids:
                chosen.append(entry)
                chosen_ids.add(entry[2])
        chosen.sort()
        kept_entries = chosen[:limit]
    else:
        kept_entries = deduped_entries[:limit]

    # Build output dicts ONLY for the final winning shops.
    results: list[dict] = []
    for primary, secondary, pid, row_i in kept_entries:
        node = int(nodes[row_i])
        total = primary if is_min_sum else secondary
        worst = secondary if is_min_sum else primary
        label = single_label if selected_is_single else display_label(matched_sets[row_i], selected)
        distances = {fid: float(dist[node]) for fid, dist in zip(friend_ids, maps, strict=True)}
        results.append(
            {
                "place_id": pid,
                "name": names[row_i],
                "category": label,
                "lon": float(lons[row_i]),
                "lat": float(lats[row_i]),
                "node_id": node,
                "total_distance_m": total,
                "max_distance_m": worst,
                "distances": distances,
            }
        )
    return results
