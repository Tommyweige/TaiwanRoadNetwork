"""Build the admin-area and nearby-place caches from Taiwan OSM data.

The functions here take the GeoDataFrames that pyrosm returns
(`get_boundaries` / `get_pois`) and turn them into two small tables:

- admin areas: one row per district/township with its county, used to say
  which 縣市/區 the 集合點 is in;
- places: named 附近地點 candidates with a Traditional Chinese category.
"""

from __future__ import annotations

import math
import weakref
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
from pyproj import Geod
from shapely.geometry import Point, Polygon, box

from app import coverage
from app.chinese import match_key
from app.places.categories import matching_shop_ids, shop_label

WGS84 = "EPSG:4326"
GEOD = Geod(ellps="WGS84")

COUNTY_LEVEL = "4"
DISTRICT_LEVELS = ("7", "8")

# Labels that are not fair-shop categories. Shop kinds come from categories.py.
# Order is priority, and only applies when no shop category matched.
OTHER_RULES = (
    ("leisure", ("park",), "公園"),
    ("tourism", ("attraction", "viewpoint", "museum"), "景點"),
)

# A shop farther than this from every driving intersection is not drivable.
SNAP_MAX_M = 800.0
_M_PER_DEG = 111_320.0
_SNAP_LAT = 23.5


def _has_name(names: pd.Series) -> pd.Series:
    return names.notna() & (names.astype("string").str.strip() != "")


def build_admin_areas(boundaries: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """One row per district/township: `county`, `district`, `geometry`."""
    boundaries = boundaries.to_crs(WGS84)
    relations = boundaries[boundaries["osm_type"] == "relation"]
    levels = relations["admin_level"].astype("string")
    names = relations["name"]

    county_mask = (levels == COUNTY_LEVEL) & _has_name(names)
    county_mask &= names.astype("string").str.endswith(("市", "縣")).fillna(False)
    counties = relations[county_mask]

    districts = relations[levels.isin(DISTRICT_LEVELS) & _has_name(names)]

    points = gpd.GeoDataFrame(
        {"district": districts["name"].to_numpy()},
        geometry=districts.geometry.representative_point().to_numpy(),
        crs=WGS84,
    )
    points["district_geometry"] = districts.geometry.to_numpy()
    county_polys = gpd.GeoDataFrame(
        {"county": counties["name"].to_numpy()},
        geometry=counties.geometry.to_numpy(),
        crs=WGS84,
    )
    joined = gpd.sjoin(points, county_polys, how="inner", predicate="within")
    joined = joined[~joined.index.duplicated(keep="first")]

    return gpd.GeoDataFrame(
        {
            "county": joined["county"].astype(str).to_numpy(),
            "district": joined["district"].astype(str).to_numpy(),
        },
        geometry=gpd.GeoSeries(joined["district_geometry"].to_numpy(), crs=WGS84),
        crs=WGS84,
    ).reset_index(drop=True)


def _column(pois: pd.DataFrame, name: str) -> pd.Series:
    if name not in pois.columns:
        return pd.Series([None] * len(pois), index=pois.index, dtype="object")
    return pois[name]


def _other_label(pois: pd.DataFrame) -> pd.Series:
    """Park / attraction label; NA when none of OTHER_RULES match."""
    label = pd.Series(pd.NA, index=pois.index, dtype="object")
    for tag, values, text in OTHER_RULES:
        if tag not in pois.columns:
            continue
        matches = pois[tag].isin(values) & label.isna()
        label[matches] = text
    return label


def _shop_columns(pois: pd.DataFrame) -> tuple[pd.Series, pd.Series]:
    """(category_ids joined by comma, shop label or NA) in table order."""
    amenity = _column(pois, "amenity")
    shop = _column(pois, "shop")
    cuisine = _column(pois, "cuisine")
    names = _column(pois, "name")
    ids: list[str] = []
    labels: list[object] = []
    for a, s, c, n in zip(amenity.tolist(), shop.tolist(), cuisine.tolist(), names.tolist(), strict=True):
        matched = matching_shop_ids(a, s, c, n)
        ids.append(",".join(matched))
        labels.append(shop_label(matched) or pd.NA)
    return (
        pd.Series(ids, index=pois.index, dtype="object"),
        pd.Series(labels, index=pois.index, dtype="object"),
    )


def build_places(pois: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Named 附近地點 candidates: place_id, name, category, lon, lat, geometry."""
    pois = pois.to_crs(WGS84)
    category_ids, shop_labels = _shop_columns(pois)
    category = shop_labels.fillna(_other_label(pois))
    place_id = pois["osm_type"].astype(str) + "/" + pois["id"].astype(str)
    keep = category.notna() & _has_name(pois["name"])
    keep &= ~(place_id.where(keep).duplicated() & keep)
    pois = pois[keep]

    points = pois.geometry.representative_point()
    return gpd.GeoDataFrame(
        {
            "place_id": place_id[keep].to_numpy(),
            "name": pois["name"].astype(str).to_numpy(),
            "category": category[keep].astype(str).to_numpy(),
            "category_ids": category_ids[keep].astype(str).to_numpy(),
            "lon": points.x.astype(float).to_numpy(),
            "lat": points.y.astype(float).to_numpy(),
        },
        geometry=gpd.GeoSeries(points.to_numpy(), crs=WGS84),
        crs=WGS84,
    )


def snap_places_to_nodes(
    places: gpd.GeoDataFrame,
    node_ids: np.ndarray,
    node_lon: np.ndarray,
    node_lat: np.ndarray,
    max_m: float = SNAP_MAX_M,
) -> gpd.GeoDataFrame:
    """Nearest driving intersection within ``max_m``. ``node_id`` is -1 when none is close enough.

    Nodes are dropped into a grid of ``max_m`` so this never builds an index of road
    geometries. The grid and the distance use the same equirectangular scale at
    ``_SNAP_LAT``, so a 3 by 3 neighbourhood covers every node inside ``max_m``.
    """
    out = places.copy()
    snapped = np.full(len(places), -1, dtype=np.int64)
    node_ids = np.asarray(node_ids, dtype=np.int64)
    node_lon = np.asarray(node_lon, dtype=np.float64)
    node_lat = np.asarray(node_lat, dtype=np.float64)
    if len(places) == 0 or len(node_ids) == 0 or max_m <= 0:
        out["node_id"] = snapped
        return out

    lon_scale = _M_PER_DEG * math.cos(math.radians(_SNAP_LAT))

    def cell_of(lon: float, lat: float) -> tuple[int, int]:
        return (math.floor(lon * lon_scale / max_m), math.floor(lat * _M_PER_DEG / max_m))

    buckets: dict[tuple[int, int], list[int]] = {}
    for index, (lon, lat) in enumerate(zip(node_lon.tolist(), node_lat.tolist(), strict=True)):
        buckets.setdefault(cell_of(lon, lat), []).append(index)

    place_lon = places["lon"].to_numpy(dtype=np.float64)
    place_lat = places["lat"].to_numpy(dtype=np.float64)
    limit = max_m * max_m
    for row in range(len(places)):
        ix, iy = cell_of(float(place_lon[row]), float(place_lat[row]))
        best = limit
        best_index = -1
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for index in buckets.get((ix + dx, iy + dy), ()):
                    ddx = (float(node_lon[index]) - float(place_lon[row])) * lon_scale
                    ddy = (float(node_lat[index]) - float(place_lat[row])) * _M_PER_DEG
                    dist2 = ddx * ddx + ddy * ddy
                    nearer = dist2 < best or (
                        dist2 == best and best_index >= 0 and int(node_ids[index]) < int(node_ids[best_index])
                    )
                    if dist2 <= limit and (best_index < 0 or nearer):
                        best = dist2
                        best_index = index
        if best_index >= 0:
            snapped[row] = int(node_ids[best_index])
    out["node_id"] = snapped
    return out


def _bbox_around(lon: float, lat: float, radius_m: float) -> Polygon:
    """A lon/lat box that contains every point within radius_m (with margin)."""
    reach = radius_m * 1.01 + 1.0
    lons, lats, _ = GEOD.fwd([lon] * 4, [lat] * 4, [0, 90, 180, 270], [reach] * 4)
    return box(min(lons), min(lats), max(lons), max(lats))


SAME_PLACE_M = 100.0


def _drop_same_name_nearby(found: pd.DataFrame) -> pd.DataFrame:
    """OSM often maps one place twice (e.g. two ways for 台北101); keep the nearest copy
    and drop later rows with the same name within SAME_PLACE_M of a kept one."""
    kept: list[int] = []
    for i, row in enumerate(found.itertuples(index=False)):
        duplicate = False
        for j in kept:
            other = found.iloc[j]
            if other["name"] != row.name:
                continue
            _, _, d = GEOD.inv(other["lon"], other["lat"], row.lon, row.lat)
            if d <= SAME_PLACE_M:
                duplicate = True
                break
        if not duplicate:
            kept.append(i)
    return found.iloc[kept]


# Nearest places inside the 500 m radius. Twenty covers a dense block and stays nearest-first.
DEFAULT_NEAREST_LIMIT = 20


def nearest_places(
    places: gpd.GeoDataFrame,
    lon: float,
    lat: float,
    radius_m: float = 500,
    limit: int = DEFAULT_NEAREST_LIMIT,
) -> list[dict]:
    """Places within radius_m (geodesic metres), nearest first, at most limit."""
    hits = places.sindex.query(_bbox_around(lon, lat, radius_m), predicate="intersects")
    if len(hits) == 0:
        return []
    candidates = places.iloc[hits]
    n = len(candidates)
    _, _, distances = GEOD.inv(
        [lon] * n, [lat] * n, candidates["lon"].to_numpy(), candidates["lat"].to_numpy()
    )
    found = pd.DataFrame(
        {
            "place_id": candidates["place_id"].to_numpy(),
            "name": candidates["name"].to_numpy(),
            "category": candidates["category"].to_numpy(),
            "lon": candidates["lon"].to_numpy(),
            "lat": candidates["lat"].to_numpy(),
            "distance_m": distances,
        }
    )
    found = found[found["distance_m"] <= radius_m]
    found = found.sort_values(["distance_m", "place_id"], kind="mergesort")
    found = _drop_same_name_nearby(found).head(limit)
    return [
        {
            "place_id": str(r.place_id),
            "name": str(r.name),
            "category": str(r.category),
            "lon": float(r.lon),
            "lat": float(r.lat),
            "distance_m": float(r.distance_m),
        }
        for r in found.itertuples(index=False)
    ]


# OSM often maps one landmark twice (a node and a building); same name this close is one place.
SUGGEST_SAME_PLACE_M = 200.0


def _metres(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    """Equirectangular distance; fine at the few-hundred-metre scale it is used for."""
    dx = np.deg2rad(lon2 - lon1) * np.cos(np.deg2rad((lat1 + lat2) / 2)) * 6_371_008.8
    dy = np.deg2rad(lat2 - lat1) * 6_371_008.8
    return float(np.hypot(dx, dy))


def _normalize_query(q: str) -> str:
    """Trimmed, internal whitespace collapsed, then a Taiwan Traditional match key.

    Blank means no query. Simplified characters and mainland place words share
    a key with the Traditional name, so 台北 matches 臺北 and 地铁 matches 捷運.
    """
    collapsed = " ".join(q.split())
    if collapsed == "":
        return ""
    return match_key(collapsed)


# Key by object id with weakref cleanup so GeoDataFrame stays unhashable AND
# pandas `.iloc` / `.copy()` never deep-copies large arrays from `df.attrs`.
_MATCH_NAMES_CACHE: dict[
    int, tuple[weakref.ReferenceType[gpd.GeoDataFrame], int, pd.Series, tuple[str, ...]]
] = {}
_SUGGEST_CACHE: dict[
    int,
    tuple[
        weakref.ReferenceType[gpd.GeoDataFrame],
        tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray],
    ],
] = {}


def _match_data(places: gpd.GeoDataFrame) -> tuple[pd.Series, tuple[str, ...]]:
    """Taiwan Traditional match key Series + plain tuple cached without mutating df.attrs."""
    key = id(places)
    entry = _MATCH_NAMES_CACHE.get(key)
    if entry is not None and entry[0]() is places and entry[1] == len(places):
        return entry[2], entry[3]
    memo: dict[str, str] = {}
    raw_names = places["name"].astype(str).tolist()
    folded = [memo.setdefault(s, match_key(s)) for s in raw_names]
    keys = pd.Series(folded, index=places.index)
    folded_tuple = tuple(folded)
    ref = weakref.ref(places, lambda _dead, k=key: _MATCH_NAMES_CACHE.pop(k, None))
    _MATCH_NAMES_CACHE[key] = (ref, len(places), keys, folded_tuple)
    return keys, folded_tuple


def _match_names(places: gpd.GeoDataFrame) -> pd.Series:
    return _match_data(places)[0]


def _suggest_cache(
    places: gpd.GeoDataFrame,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Cached (lon, lat, on_island, is_attraction, names, categories) arrays aligned with `places`."""
    key = id(places)
    entry = _SUGGEST_CACHE.get(key)
    if entry is not None and entry[0]() is places and len(entry[1][0]) == len(places):
        return entry[1]
    lon = places["lon"].to_numpy(dtype=np.float64)
    lat = places["lat"].to_numpy(dtype=np.float64)
    on_island = coverage.on_island(lon, lat)
    categories = places["category"].to_numpy()
    is_attraction = (categories == "景點") & on_island
    names = places["name"].to_numpy()
    arrays = (lon, lat, on_island, is_attraction, names, categories)
    ref = weakref.ref(places, lambda _dead, k=key: _SUGGEST_CACHE.pop(k, None))
    _SUGGEST_CACHE[key] = (ref, arrays)
    return arrays


def cache_match_names(places: gpd.GeoDataFrame) -> None:
    """Fill match-key & spatial suggestion caches so the first typed query is instant."""
    if len(places) == 0:
        return
    _match_names(places)
    _suggest_cache(places)


def suggest_places(
    places: gpd.GeoDataFrame,
    q: str,
    center_lon: float,
    center_lat: float,
    viewbox: tuple[float, float, float, float] | None = None,
    limit: int = 8,
) -> list[dict]:
    """Up to `limit` suggestions, nearest `center` by an equirectangular ranking.

    A blank `q` returns 景點 inside `viewbox` (min_lng, min_lat, max_lng, max_lat)
    when any are there, and otherwise every 景點. A typed `q` keeps names that
    contain it after folding simplified characters to Taiwan Traditional
    (台北 matches 臺北, 地铁 matches 捷運): a prefix match ranks first, then
    景點, then distance. Places outside Taiwan island are left out.
    """
    if len(places) == 0:
        return []

    lon, lat, on_island, is_attraction, names, categories = _suggest_cache(places)
    norm_q = _normalize_query(q)
    if norm_q == "":
        mask = is_attraction
        if viewbox is not None:
            min_lng, min_lat, max_lng, max_lat = viewbox
            inside = (
                is_attraction
                & (lon >= min_lng)
                & (lon <= max_lng)
                & (lat >= min_lat)
                & (lat <= max_lat)
            )
            if bool(inside.any()):
                mask = inside
        idx = np.flatnonzero(mask)
        if len(idx) == 0:
            return []
        lat0 = np.deg2rad(center_lat)
        cos_lat = math.cos(lat0)
        dx = np.deg2rad(lon[idx] - center_lon) * cos_lat
        dy = np.deg2rad(lat[idx] - center_lat)
        dist_sub = dx * dx + dy * dy
        idx = idx[np.argsort(dist_sub, kind="mergesort")]
    else:
        folded, folded_tuple = _match_data(places)
        contains = folded.str.contains(norm_q, regex=False).to_numpy() & on_island
        idx = np.flatnonzero(contains)
        if len(idx) == 0:
            return []
        # Compute prefix, attraction flag, and distance ONLY on matching rows!
        prefix_sub = np.fromiter(
            (folded_tuple[i].startswith(norm_q) for i in idx.tolist()),
            dtype=bool,
            count=len(idx),
        )
        attraction_sub = is_attraction[idx]
        lat0 = np.deg2rad(center_lat)
        cos_lat = math.cos(lat0)
        dx = np.deg2rad(lon[idx] - center_lon) * cos_lat
        dy = np.deg2rad(lat[idx] - center_lat)
        dist_sub = dx * dx + dy * dy
        order = np.lexsort((dist_sub, ~attraction_sub, ~prefix_sub))
        idx = idx[order]

    kept: list[int] = []
    for i in idx:
        if len(kept) == limit:
            break
        if any(names[k] == names[i] and _metres(lon[k], lat[k], lon[i], lat[i]) < SUGGEST_SAME_PLACE_M for k in kept):
            continue
        kept.append(int(i))

    return [
        {
            "name": str(names[i]),
            "category": str(categories[i]),
            "lng": float(lon[i]),
            "lat": float(lat[i]),
        }
        for i in kept
    ]


def suggest_admin_areas(
    admin_areas: gpd.GeoDataFrame,
    q: str,
    center_lon: float,
    center_lat: float,
    limit: int = 3,
) -> list[dict]:
    """Match county or district names for map search."""
    if len(admin_areas) == 0:
        return []
    norm_q = _normalize_query(q)
    if norm_q == "":
        return []

    counties = admin_areas["county"].astype(str).to_numpy()
    districts = admin_areas["district"].astype(str).to_numpy()
    points = admin_areas.geometry.representative_point()
    lon = points.x.to_numpy(dtype=np.float64)
    lat = points.y.to_numpy(dtype=np.float64)
    lat0 = np.deg2rad(center_lat)
    dx = np.deg2rad(lon - center_lon) * np.cos(lat0)
    dy = np.deg2rad(lat - center_lat)
    dist = dx * dx + dy * dy

    hits: list[tuple[float, dict]] = []
    for i in range(len(admin_areas)):
        keys = {match_key(counties[i]), match_key(districts[i]), match_key(f"{counties[i]}{districts[i]}")}
        if not any(norm_q in key or key.startswith(norm_q) for key in keys):
            continue
        hits.append(
            (
                float(dist[i]),
                {
                    "name": f"{counties[i]}{districts[i]}",
                    "category": "區域",
                    "lng": float(lon[i]),
                    "lat": float(lat[i]),
                },
            )
        )
    hits.sort(key=lambda row: row[0])
    return [row[1] for row in hits[:limit]]


def _save(frame: gpd.GeoDataFrame, path: str | Path) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    frame.to_parquet(path, index=False)


def save_admin_areas(admin_areas: gpd.GeoDataFrame, path: str | Path) -> None:
    _save(admin_areas, path)


def load_admin_areas(path: str | Path) -> gpd.GeoDataFrame:
    return gpd.read_parquet(path)


def save_places(places: gpd.GeoDataFrame, path: str | Path) -> None:
    _save(places, path)


def load_places(path: str | Path) -> gpd.GeoDataFrame:
    return gpd.read_parquet(path)


def locate(
    admin_areas: gpd.GeoDataFrame, lon: float, lat: float
) -> tuple[str, str] | None:
    """(county, district) of the area containing the point, or None.

    A point exactly on a shared border belongs to the lower-indexed area.
    """
    hits = admin_areas.sindex.query(Point(lon, lat), predicate="intersects")
    if len(hits) == 0:
        return None
    row = admin_areas.iloc[int(min(hits))]
    return str(row["county"]), str(row["district"])
