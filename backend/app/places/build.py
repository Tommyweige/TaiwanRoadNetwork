"""Build the admin-area and nearby-place caches from Taiwan OSM data.

The functions here take the GeoDataFrames that pyrosm returns
(`get_boundaries` / `get_pois`) and turn them into two small tables:

- admin areas: one row per district/township with its county, used to say
  which 縣市/區 the 集合點 is in;
- places: named 附近地點 candidates with a Traditional Chinese category.
"""

from __future__ import annotations

from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
from pyproj import Geod
from shapely.geometry import Point, Polygon, box

from app import coverage
from app.chinese import match_key

WGS84 = "EPSG:4326"
GEOD = Geod(ellps="WGS84")

COUNTY_LEVEL = "4"
DISTRICT_LEVELS = ("7", "8")

# (OSM tag, accepted values, label). Order is priority: first match wins.
CATEGORY_RULES = (
    ("amenity", ("restaurant", "fast_food"), "餐廳"),
    ("amenity", ("cafe",), "咖啡店"),
    ("shop", ("coffee",), "咖啡店"),
    ("shop", ("convenience",), "便利商店"),
    ("leisure", ("park",), "公園"),
    ("tourism", ("attraction", "viewpoint", "museum"), "景點"),
)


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


def _category(pois: pd.DataFrame) -> pd.Series:
    """First matching label from CATEGORY_RULES per row; NA when none match."""
    category = pd.Series(pd.NA, index=pois.index, dtype="object")
    for tag, values, label in CATEGORY_RULES:
        if tag not in pois.columns:
            continue
        matches = pois[tag].isin(values) & category.isna()
        category[matches] = label
    return category


def build_places(pois: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Named 附近地點 candidates: place_id, name, category, lon, lat, geometry."""
    pois = pois.to_crs(WGS84)
    category = _category(pois)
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
            "lon": points.x.astype(float).to_numpy(),
            "lat": points.y.astype(float).to_numpy(),
        },
        geometry=gpd.GeoSeries(points.to_numpy(), crs=WGS84),
        crs=WGS84,
    )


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


def _match_names(places: gpd.GeoDataFrame) -> pd.Series:
    """Taiwan Traditional match key for each name, cached on the frame."""
    cached = places.attrs.get("match_names")
    if isinstance(cached, pd.Series) and cached.index.equals(places.index):
        return cached
    keys = places["name"].astype(str).map(match_key)
    places.attrs["match_names"] = keys
    return keys


def cache_match_names(places: gpd.GeoDataFrame) -> None:
    """Fill the match-key cache so the first typed suggestion does not pay for it."""
    if len(places) == 0:
        return
    _match_names(places)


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

    lon = places["lon"].to_numpy(dtype=np.float64)
    lat = places["lat"].to_numpy(dtype=np.float64)
    lat0 = np.deg2rad(center_lat)
    dx = np.deg2rad(lon - center_lon) * np.cos(lat0)
    dy = np.deg2rad(lat - center_lat)
    dist = dx * dx + dy * dy

    on_island = (
        (lon >= coverage.MIN_LNG)
        & (lon <= coverage.MAX_LNG)
        & (lat >= coverage.MIN_LAT)
        & (lat <= coverage.MAX_LAT)
    )
    norm_q = _normalize_query(q)
    if norm_q == "":
        attraction = (places["category"].to_numpy() == "景點") & on_island
        mask = attraction
        if viewbox is not None:
            min_lng, min_lat, max_lng, max_lat = viewbox
            inside = (
                attraction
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
        idx = idx[np.argsort(dist[idx], kind="mergesort")]
    else:
        folded = _match_names(places)
        contains = folded.str.contains(norm_q, regex=False).to_numpy() & on_island
        idx = np.flatnonzero(contains)
        if len(idx) == 0:
            return []
        prefix = folded.str.startswith(norm_q).to_numpy()
        attraction = places["category"].to_numpy() == "景點"
        order = np.lexsort((dist[idx], ~attraction[idx], ~prefix[idx]))
        idx = idx[order]

    names = places["name"].to_numpy()
    kept: list[int] = []
    for i in idx:
        if len(kept) == limit:
            break
        if any(names[k] == names[i] and _metres(lon[k], lat[k], lon[i], lat[i]) < SUGGEST_SAME_PLACE_M for k in kept):
            continue
        kept.append(int(i))

    picked = places.iloc[kept]
    return [
        {
            "name": str(name),
            "category": str(category),
            "lng": float(p_lon),
            "lat": float(p_lat),
        }
        for name, category, p_lon, p_lat in zip(
            picked["name"].to_numpy(),
            picked["category"].to_numpy(),
            picked["lon"].to_numpy(),
            picked["lat"].to_numpy(),
            strict=True,
        )
    ]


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
