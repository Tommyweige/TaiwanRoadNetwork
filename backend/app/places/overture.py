"""Convert Overture Maps Places rows into the app's drop-in `places.parquet` schema.

Data quality invariants (derived from empirical Taipei/Taichung/Kaohsiung audits):
- Category whitelist first: never classify by name keyword alone (prevents Meta noise
  like lingerie stores, hair salons, furniture shops, or equipment suppliers).
- Filter Meta fan-club pages, corporate entities, bookstores, clubs, convenience/fast-food
  cafes, and equipment/wholesale listings.
- Trim SEO pipe suffixes using the shared `_clean_display_name()` helper.
- Exclude yakiniku street stalls/bento/stir-fry and hotpot-adjacent 麻辣燙/滷味/臭豆腐.
- Drop `operating_status == "permanently_closed"` whenever populated (noting Taiwan rows
  are mostly NULL today, so this stays a soft guard alongside first-party overrides).
- Deduplicate near-identical spots within 50 m, preferring CJK names over pure ASCII/English.
- Apply an optional first-party `overrides` JSON (`closed_place_ids` / `locked_places`) so
  manual edits and future #128 user reports survive monthly Overture refreshes.

Compliance:
    NEVER feed Google Places API fields (displayName, formattedAddress, businessStatus, etc.)
    into `overrides`. Only first-party user reports, manual curation, or open datasets belong here.
"""

from __future__ import annotations

import json
import math
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pandas as pd

from app.places.categories import SHOP_CATEGORIES, is_bubble_tea_cafe
from app.places.names import clean_display_name as _clean_display_name
from app.places.rank import _is_meetup_friendly

DEFAULT_MIN_CONFIDENCE = 0.7
DEDUP_RADIUS_M = 50.0

# Explicit Overture Maps `taxonomy.primary` allowlist for sit-down food/drink venues.
FOOD_TAXONOMY_ALLOWLIST: frozenset[str] = frozenset(
    {
        "restaurant",
        "chinese_restaurant",
        "japanese_restaurant",
        "korean_restaurant",
        "taiwanese_restaurant",
        "thai_restaurant",
        "italian_restaurant",
        "american_restaurant",
        "asian_restaurant",
        "seafood_restaurant",
        "steakhouse",
        "hot_pot_restaurant",
        "shabu_shabu_restaurant",
        "sukiyaki_and_shabu_shabu_restaurant",
        "fondue_restaurant",
        "barbecue_restaurant",
        "korean_barbecue_restaurant",
        "japanese_barbecue_restaurant",
        "yakiniku_restaurant",
        "bar_and_grill_restaurant",
        "noodle_restaurant",
        "ramen_restaurant",
        "sushi_restaurant",
        "buffet_restaurant",
        "diner",
        "bistro",
        "izakaya",
        "coffee_shop",
        "cafe",
        "espresso_bar",
        "coffee_roastery",
        "tea_room",
        "bakery",
        "dessert_shop",
        "breakfast_and_brunch_restaurant",
        "cocktail_bar",
        "food_and_drink",
        "fast_food_restaurant",
        "pub",
        "bar",
        "gastropub",
        "dim_sum_restaurant",
        "vietnamese_restaurant",
        "indian_restaurant",
        "french_restaurant",
        "pizza_restaurant",
        "burger_restaurant",
        "vegetarian_restaurant",
        "vegan_restaurant",
        "korean_fried_chicken_restaurant",
        "malaysian_restaurant",
        "singaporean_restaurant",
        "hong_kong_style_cafe",
        "szechuan_restaurant",
    }
)

_HOTPOT_TAXONOMIES = frozenset(
    {
        "hot_pot_restaurant",
        "shabu_shabu_restaurant",
        "fondue_restaurant",
        "sukiyaki_and_shabu_shabu_restaurant",
    }
)
_YAKINIKU_TAXONOMIES = frozenset(
    {
        "korean_barbecue_restaurant",
        "barbecue_restaurant",
        "japanese_barbecue_restaurant",
        "yakiniku_restaurant",
    }
)
_CAFE_TAXONOMIES = frozenset(
    {
        "coffee_shop",
        "cafe",
        "espresso_bar",
        "coffee_roastery",
    }
)

# Never allow bare "momo" — only full brand "mo-mo-paradise" / "momo-paradise".
_HOTPOT_KW = re.compile(
    r"火鍋|涮涮|麻辣鍋|麻辣鴛鴦|鍋物|石頭鍋|小火鍋|壽喜燒|鴛鴦鍋|酸菜魚|hot\s*pot|shabu|mo-?mo[\s-]*paradise",
    re.IGNORECASE,
)
_HOTPOT_EXCLUDE = re.compile(
    r"麻辣燙滷味|麻辣臭豆腐|臭豆腐|滷味|水餃|鍋貼|便當|商業便當",
    re.IGNORECASE,
)

_YAKINIKU_KW = re.compile(
    r"燒肉|炭火燒肉|日式燒肉|韓式燒肉|yakiniku|屋馬|茶六|碳佐麻里",
    re.IGNORECASE,
)
_YAKINIKU_EXCLUDE = re.compile(
    r"燒烤雞排|烤肉攤|黑攤|串燒|熱炒|滷味|鹹酥雞|鹽酥雞|燒肉飯|烤肉飯|便當|餐盒|燒臘|飯糰|丼飯|魯肉飯|滷肉飯|烤玉米|烤生蠔|海鮮燒烤",
    re.IGNORECASE,
)

_CAFE_KW = re.compile(
    r"咖啡|coffee|caf[eé]|espresso|珈琲|星巴克|starbucks|路易莎|cama",
    re.IGNORECASE,
)
_CAFE_EXCLUDE = re.compile(
    r"小酒館|酒館|bar\s*&\s*wine|cocktail|夜店",
    re.IGNORECASE,
)

# Global Meta/Overture spam & non-meetup noise patterns caught in Taiwan audits.
_SPAM_BLACKLIST = re.compile(
    r"粉絲俱樂部|粉絲團|粉專|社團|有限公司|股份有限公司|企業社|專賣店|器材|設備|"
    r"二手書店|行政俱樂部|俱樂部|family\s*mart|全家|7-?eleven|7-?11|萊爾富|ok超商|"
    r"mccaf[eé]|麥當勞|磨豆機|批發|烘焙材料|材料行|餐具|美髮|接髮|內衣|沙龍|家具",
    re.IGNORECASE,
)

_CJK_RE = re.compile(r"[\u3400-\u9fff]")
_CAT_LABEL = {cat.id: cat.label for cat in SHOP_CATEGORIES}
_CAT_ORDER = {cat.id: i for i, cat in enumerate(SHOP_CATEGORIES)}


@dataclass(frozen=True)
class PlaceOverrides:
    """First-party overrides that survive monthly Overture refreshes."""

    closed_place_ids: frozenset[str] = field(default_factory=frozenset)
    locked_places: Mapping[str, Mapping[str, Any]] = field(default_factory=dict)


def load_overrides(path: str | Path | None) -> PlaceOverrides:
    if path is None:
        return PlaceOverrides()
    file_path = Path(path)
    if not file_path.exists():
        return PlaceOverrides()
    data = json.loads(file_path.read_text(encoding="utf-8"))
    closed = frozenset(str(x) for x in data.get("closed_place_ids", []))
    locked = {str(k): dict(v) for k, v in (data.get("locked_places") or {}).items()}
    return PlaceOverrides(closed_place_ids=closed, locked_places=locked)


def has_cjk(text: str) -> bool:
    return bool(_CJK_RE.search(text))


def _norm_key(name: str) -> str:
    return "".join(ch for ch in name.lower() if ch.isalnum())


def _hav_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = (
        math.sin(math.radians(lat2 - lat1) / 2.0) ** 2
        + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2.0) ** 2
    )
    return 2.0 * 6_371_008.8 * math.asin(math.sqrt(a))


def classify_overture_row(name: str, primary_cat: str) -> list[str]:
    """Return matched app category IDs for a food/drink Overture row (empty = drop)."""
    cat = primary_cat.strip().lower()
    if cat not in FOOD_TAXONOMY_ALLOWLIST:
        return []
    if _SPAM_BLACKLIST.search(name):
        return []

    matched: set[str] = set()
    if (cat in _HOTPOT_TAXONOMIES or _HOTPOT_KW.search(name)) and not _HOTPOT_EXCLUDE.search(name):
        matched.add("hotpot")
    if (cat in _YAKINIKU_TAXONOMIES or _YAKINIKU_KW.search(name)) and not _YAKINIKU_EXCLUDE.search(name):
        matched.add("yakiniku")
    if (
        (cat in _CAFE_TAXONOMIES or _CAFE_KW.search(name))
        and not is_bubble_tea_cafe(name, "")
        and not (_CAFE_EXCLUDE.search(name) and not _CAFE_KW.search(name))
    ):
        matched.add("cafe")
    if cat != "cafe" and cat != "coffee_shop" and cat != "espresso_bar" and cat != "coffee_roastery":
        # Non-cafe food/drink rows are still eligible under general 餐廳.
        matched.add("restaurant")

    # Apply the existing meetup-friendly guard per matched category.
    cleaned = [
        cid
        for cid in sorted(matched, key=lambda c: _CAT_ORDER[c])
        if _is_meetup_friendly(name, {cid}, {cid})
    ]
    return cleaned


def convert_overture_frame(
    raw: pd.DataFrame,
    *,
    min_confidence: float = DEFAULT_MIN_CONFIDENCE,
    overrides: PlaceOverrides | None = None,
    prefer_cjk: bool = True,
) -> pd.DataFrame:
    """Filter, clean, classify, deduplicate, and apply first-party overrides to Overture rows.

    Expected columns on `raw`:
        id, name, primary_cat, operating_status, confidence, lon, lat
    Optional:
        node_id, geometry
    """
    ov = overrides or PlaceOverrides()
    records: list[dict[str, Any]] = []
    for row in raw.itertuples(index=False):
        place_id = f"ov/{row.id}" if not str(row.id).startswith("ov/") else str(row.id)
        if place_id in ov.closed_place_ids:
            continue

        locked = ov.locked_places.get(place_id)
        if locked is not None:
            if locked.get("status") == "permanently_closed":
                continue
            name = str(locked.get("name") or _clean_display_name(str(row.name or ""))).strip()
            cat_ids = list(locked.get("category_ids") or [])
            if not name or not cat_ids:
                continue
            records.append(
                {
                    "place_id": place_id,
                    "name": name,
                    "category": _CAT_LABEL.get(cat_ids[0], str(locked.get("category") or "餐廳")),
                    "category_ids": ",".join(cat_ids),
                    "lon": float(locked.get("lon", row.lon)),
                    "lat": float(locked.get("lat", row.lat)),
                    "confidence": float(locked.get("confidence", 1.0)),
                    "has_cjk": has_cjk(name),
                    "locked": True,
                }
            )
            continue

        op_status = "" if pd.isna(row.operating_status) else str(row.operating_status).strip().lower()
        if op_status == "permanently_closed":
            continue
        conf = 0.0 if pd.isna(row.confidence) else float(row.confidence)
        if conf < min_confidence:
            continue
        raw_name = "" if pd.isna(row.name) else str(row.name)
        name = _clean_display_name(raw_name)
        if not name:
            continue
        primary_cat = "" if pd.isna(row.primary_cat) else str(row.primary_cat)
        cat_ids = classify_overture_row(name, primary_cat)
        if not cat_ids:
            continue
        records.append(
            {
                "place_id": place_id,
                "name": name,
                "category": _CAT_LABEL[cat_ids[0]],
                "category_ids": ",".join(cat_ids),
                "lon": float(row.lon),
                "lat": float(row.lat),
                "confidence": conf,
                "has_cjk": has_cjk(name),
                "locked": False,
            }
        )

    if not records:
        return pd.DataFrame(columns=["place_id", "name", "category", "category_ids", "lon", "lat"])

    # Prioritize locked overrides, then CJK display names, then confidence, then shorter clean name.
    records.sort(
        key=lambda r: (
            0 if r["locked"] else 1,
            (0 if r["has_cjk"] else 1) if prefer_cjk else 0,
            -r["confidence"],
            len(r["name"]),
            r["place_id"],
        )
    )

    kept: list[dict[str, Any]] = []
    buckets: dict[tuple[str, int, int], list[dict[str, Any]]] = {}
    for rec in records:
        nk = _norm_key(rec["name"])
        by_lat = int(rec["lat"] / 0.0005)
        by_lon = int(rec["lon"] / 0.0005)
        is_dup = False
        for dlat in (-1, 0, 1):
            for dlon in (-1, 0, 1):
                for prev in buckets.get((nk, by_lat + dlat, by_lon + dlon), ()):
                    if _hav_m(rec["lon"], rec["lat"], prev["lon"], prev["lat"]) < DEDUP_RADIUS_M:
                        is_dup = True
                        break
                if is_dup:
                    break
            if is_dup:
                break
        if is_dup:
            continue
        buckets.setdefault((nk, by_lat, by_lon), []).append(rec)
        kept.append(
            {
                "place_id": rec["place_id"],
                "name": rec["name"],
                "category": rec["category"],
                "category_ids": rec["category_ids"],
                "lon": rec["lon"],
                "lat": rec["lat"],
            }
        )

    return pd.DataFrame(kept)


def merge_with_osm_non_food(
    overture_food: pd.DataFrame,
    osm_places: pd.DataFrame,
    keep_categories: Iterable[str] = ("便利商店", "公園", "景點"),
) -> pd.DataFrame:
    """Keep OSM's high-quality non-restaurant layers alongside cleaned Overture food venues."""
    keep_set = set(keep_categories)
    osm_keep = osm_places[osm_places["category"].isin(keep_set)].copy()
    common_cols = [c for c in ("place_id", "name", "category", "category_ids", "lon", "lat") if c in osm_keep.columns]
    return pd.concat([overture_food[common_cols], osm_keep[common_cols]], ignore_index=True)
