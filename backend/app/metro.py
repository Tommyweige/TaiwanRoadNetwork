"""捷運 route overlay: official line colors, OpenStreetMap geometries, and station names.

``metro_routes.json`` holds simplified geometries of Taiwan route relations
(``route=subway`` and ``route=light_rail``), © OpenStreetMap contributors, ODbL.
Colors come from each operator's published line color. A relation that does not
match one of these lines is left out, so nothing is drawn in a made-up color.

Regenerate the geometries with ``scripts/build_metro_routes.py``.
"""

from __future__ import annotations

import itertools
import json
import math
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from app.chinese import match_key

_ROUTES_PATH = Path(__file__).with_name("metro_routes.json")


@dataclass(frozen=True)
class OfficialLine:
    """One operating line and the color its operator publishes."""

    id: str
    system: str
    line_id: str
    name: str
    color: str
    source: str


# Hex values are copied from the cited publication. They are not a palette
# chosen for this map. Where the national TDX feed disagrees with the
# operator's own line list, the operator's list wins.
OFFICIAL_LINES: tuple[OfficialLine, ...] = (
    OfficialLine(
        "TRTC-BR",
        "臺北捷運",
        "BR",
        "文湖線",
        "#b57a25",
        "臺北捷運公司開放資料 LineColor（data.taipei）與 TDX TRTC",
    ),
    OfficialLine(
        "TRTC-R",
        "臺北捷運",
        "R",
        "淡水信義線",
        "#d90023",
        "臺北捷運公司開放資料 LineColor（data.taipei）與 TDX TRTC",
    ),
    OfficialLine(
        "TRTC-R3",
        "臺北捷運",
        "R-3",
        "新北投支線",
        "#ef9298",
        "臺北捷運公司開放資料 LineColor（data.taipei，2016-08-24）",
    ),
    OfficialLine(
        "TRTC-G",
        "臺北捷運",
        "G",
        "松山新店線",
        "#107547",
        "臺北捷運公司開放資料 LineColor（data.taipei）與 TDX TRTC",
    ),
    OfficialLine(
        "TRTC-G3",
        "臺北捷運",
        "G-3",
        "小碧潭支線",
        "#d2de1a",
        "臺北捷運公司開放資料 LineColor（data.taipei，2016-08-24）",
    ),
    OfficialLine(
        "TRTC-O",
        "臺北捷運",
        "O",
        "中和新蘆線",
        "#f5a818",
        "臺北捷運公司開放資料 LineColor（data.taipei）與 TDX TRTC",
    ),
    OfficialLine(
        "TRTC-BL",
        "臺北捷運",
        "BL",
        "板南線",
        "#0a59ae",
        "臺北捷運公司開放資料 LineColor（data.taipei）與 TDX TRTC",
    ),
    OfficialLine(
        "TRTC-Y",
        "臺北捷運",
        "Y",
        "環狀線",
        "#FFDB00",
        "新北捷運公司 MRTLineListMCT.xml LineColor（2026-11-29）；營運網路為臺北捷運",
    ),
    OfficialLine(
        "NTMC-V",
        "新北捷運",
        "V",
        "淡海輕軌",
        "#E5554F",
        "新北捷運公司 MRTLineListLRT.xml LineColor（2026-11-29）",
    ),
    OfficialLine(
        "NTMC-K",
        "新北捷運",
        "K",
        "安坑輕軌",
        "#C3B091",
        "新北捷運公司 MRTLineListLRT.xml LineColor（2026-11-29）",
    ),
    OfficialLine(
        "NTMC-LB",
        "新北捷運",
        "LB",
        "三鶯線",
        "#79BCE8",
        "新北捷運公司 MRTLineListMCT.xml LineColor（2026-11-29）",
    ),
    OfficialLine(
        "TYMC-A",
        "桃園捷運",
        "A",
        "桃園機場捷運線",
        "#8246AF",
        "TDX TYMC LineColor 與桃園市開放資料路線基本資料",
    ),
    OfficialLine(
        "TMRT-G",
        "臺中捷運",
        "G",
        "烏日文心北屯線",
        "#84BD00",
        "TDX TMRT LineColor",
    ),
    OfficialLine(
        "KRTC-R",
        "高雄捷運",
        "R",
        "紅線",
        "#e30964",
        "高雄捷運公司網站 home.css，紅線車站（.stationNO.line1）",
    ),
    OfficialLine(
        "KRTC-O",
        "高雄捷運",
        "O",
        "橘線",
        "#ff9500",
        "高雄捷運公司網站 home.css，橘線車站（.stationNO.line2）",
    ),
    OfficialLine(
        "KLRT-C",
        "高雄捷運",
        "C",
        "環狀輕軌",
        "#8fc31f",
        "高雄捷運公司網站 home.css，環狀輕軌車站（.stationNO.line3）",
    ),
)

_BY_ID = {line.id: line for line in OFFICIAL_LINES}


def line_for_tags(tags: dict[str, str]) -> str | None:
    """Official line id for an OSM route relation, or None when it is not one of these lines.

    The OSM ``colour`` tag is ignored. Several Taiwan routes carry a colour that
    is not the operator's published line color.
    """
    if tags.get("route") not in {"subway", "light_rail"}:
        return None
    name = tags.get("name") or ""
    ref = tags.get("ref") or ""
    network = tags.get("network") or ""
    operator = tags.get("operator") or ""
    if "臺糖" in operator or "台糖" in operator or "臺糖" in name or "台糖" in name:
        return None
    if "小碧潭" in name:
        return "TRTC-G3"
    if "新北投" in name:
        return "TRTC-R3"
    if ref == "BR":
        return "TRTC-BR"
    if ref == "BL":
        return "TRTC-BL"
    if ref == "Y":
        return "TRTC-Y"
    if ref == "V":
        return "NTMC-V"
    if ref == "K":
        return "NTMC-K"
    if ref == "LB":
        return "NTMC-LB"
    if ref == "A" or network == "桃園捷運":
        return "TYMC-A"
    if network == "臺中捷運":
        return "TMRT-G"
    kaohsiung = network == "高雄捷運" or "高雄捷運" in operator
    if kaohsiung and ref == "R":
        return "KRTC-R"
    if kaohsiung and ref == "O":
        return "KRTC-O"
    if network == "環狀輕軌" or "環狀輕軌" in name:
        return "KLRT-C"
    taipei = network == "臺北捷運" or "臺北捷運" in operator or "台北捷運" in operator or "台北捷運" in name
    if ref == "R" and (taipei or "淡水" in name or "信義" in name):
        return "TRTC-R"
    if ref == "G" and (taipei or "松山" in name or "新店" in name):
        return "TRTC-G"
    if ref == "O" and (taipei or "中和" in name or "新蘆" in name):
        return "TRTC-O"
    return None


@dataclass(frozen=True)
class MetroStation:
    name: str
    lon: float
    lat: float


@dataclass(frozen=True)
class MetroRoute:
    id: str
    system: str
    line_id: str
    name: str
    color: str
    paths: list[list[list[float]]]
    stations: tuple[MetroStation, ...] = ()

    def as_dict(self) -> dict[str, object]:
        return {
            "id": self.id,
            "system": self.system,
            "line_id": self.line_id,
            "name": self.name,
            "color": self.color,
            "paths": self.paths,
            "stations": [{"name": station.name, "lon": station.lon, "lat": station.lat} for station in self.stations],
        }


def _as_coord(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value)


def _clean_paths(raw: object) -> list[list[list[float]]]:
    """Linestrings of [lon, lat] pairs. Anything else is dropped, not drawn in a stand-in color."""
    if not isinstance(raw, list):
        return []
    paths: list[list[list[float]]] = []
    for path in raw:
        if not isinstance(path, list):
            continue
        points: list[list[float]] = []
        valid = True
        for point in path:
            if not isinstance(point, list) or len(point) != 2:
                valid = False
                break
            lon = _as_coord(point[0])
            lat = _as_coord(point[1])
            if lon is None or lat is None:
                valid = False
                break
            points.append([lon, lat])
        if valid and len(points) >= 2:
            paths.append(points)
    return paths


# A label farther than this from every drawn line is not that line's station.
_STATION_NEAR_M = 150.0


def _clean_stations(raw: object) -> list[MetroStation]:
    """Named points inside Taiwan. Anything else is dropped, not labelled."""
    if not isinstance(raw, list):
        return []
    stations: list[MetroStation] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        name = item.get("name")
        if not isinstance(name, str) or not name.strip():
            continue
        lon = _as_coord(item.get("lon"))
        lat = _as_coord(item.get("lat"))
        if lon is None or lat is None:
            continue
        if not (120.0 <= lon <= 122.1 and 22.4 <= lat <= 25.3):
            continue
        stations.append(MetroStation(name.strip(), lon, lat))
    return stations


def _distance_to_paths_m(lon: float, lat: float, paths: list[list[list[float]]]) -> float:
    """Meters from a point to the nearest segment, in a local equirectangular plane."""
    lat_m = 111_320.0
    lon_m = 111_320.0 * math.cos(math.radians(lat))
    best = float("inf")
    for path in paths:
        for start, end in itertools.pairwise(path):
            ax = (start[0] - lon) * lon_m
            ay = (start[1] - lat) * lat_m
            bx = (end[0] - lon) * lon_m
            by = (end[1] - lat) * lat_m
            dx, dy = bx - ax, by - ay
            if dx == 0.0 and dy == 0.0:
                dist = math.hypot(ax, ay)
            else:
                along = max(0.0, min(1.0, -((ax * dx) + (ay * dy)) / ((dx * dx) + (dy * dy))))
                dist = math.hypot(ax + along * dx, ay + along * dy)
            best = min(best, dist)
    return best


def _assign_stations(
    paths_by_id: dict[str, list[list[list[float]]]],
    stations: list[MetroStation],
) -> dict[str, list[MetroStation]]:
    """Each station is listed once, on the official line whose track it sits nearest."""
    assigned: dict[str, list[MetroStation]] = {line_id: [] for line_id in paths_by_id}
    for station in stations:
        best_id: str | None = None
        best = _STATION_NEAR_M
        for line_id, paths in paths_by_id.items():
            dist = _distance_to_paths_m(station.lon, station.lat, paths)
            if dist < best:
                best = dist
                best_id = line_id
        if best_id is not None:
            assigned[best_id].append(station)
    return assigned


def routes_from_payload(payload: dict[str, object]) -> list[MetroRoute]:
    """Paint stored geometries with the official color. Unknown line ids are dropped."""
    lines = payload.get("lines")
    if not isinstance(lines, list):
        return []
    found: dict[str, list[list[list[float]]]] = {}
    for item in lines:
        if not isinstance(item, dict):
            continue
        line_id = item.get("id")
        if not isinstance(line_id, str) or line_id not in _BY_ID:
            continue
        paths = _clean_paths(item.get("paths"))
        if paths:
            found[line_id] = paths
    stations_for = _assign_stations(found, _clean_stations(payload.get("stations")))
    painted: list[MetroRoute] = []
    for official in OFFICIAL_LINES:
        paths = found.get(official.id)
        if not paths:
            continue
        painted.append(
            MetroRoute(
                id=official.id,
                system=official.system,
                line_id=official.line_id,
                name=official.name,
                color=official.color,
                paths=paths,
                stations=tuple(stations_for.get(official.id, [])),
            )
        )
    return painted


@lru_cache(maxsize=1)
def _stored_routes() -> tuple[MetroRoute, ...]:
    payload = json.loads(_ROUTES_PATH.read_text(encoding="utf-8"))
    return tuple(routes_from_payload(payload))


def metro_routes() -> list[dict[str, object]]:
    """Routes to draw, in official-line order, each with that line's published color."""
    return [route.as_dict() for route in _stored_routes()]


def _station_search_keys(name: str) -> tuple[str, ...]:
    base = name.strip()
    if base.endswith("站"):
        return (base, f"捷運{base}")
    return (base, f"{base}站", f"捷運{base}站", f"捷運{base}")


@lru_cache(maxsize=1)
def _metro_station_index() -> dict[str, MetroStation]:
    """One entry per match_key(name); first route wins on duplicates."""
    index: dict[str, MetroStation] = {}
    for route in _stored_routes():
        for station in route.stations:
            index.setdefault(match_key(station.name), station)
    return index


def suggest_metro_stations(q: str, center_lon: float, center_lat: float, limit: int = 8) -> list[dict]:
    """Local 捷運站 matches, ranked by distance to ``center``."""
    collapsed = " ".join(q.split())
    if collapsed == "":
        return []
    norm = match_key(collapsed)
    # Taiwanese users frequently type "松山車站" / "南港車站" for stations indexed as "松山" / "南港".
    alt_norm = norm.removesuffix("車站") if norm.endswith("車站") and len(norm) > 2 else norm
    queries = {norm, alt_norm}
    lat0 = math.radians(center_lat)
    cos_lat = math.cos(lat0)
    hits: list[tuple[float, dict]] = []
    for station in _metro_station_index().values():
        keys = {match_key(label) for label in _station_search_keys(station.name)}
        if not any(k.startswith(q_key) or q_key in k for q_key in queries for k in keys):
            continue
        dx = math.radians(station.lon - center_lon) * cos_lat
        dy = math.radians(station.lat - center_lat)
        dist = dx * dx + dy * dy
        display = station.name if station.name.endswith("站") else f"{station.name}站"
        hits.append(
            (
                dist,
                {
                    "name": display,
                    "category": "捷運站",
                    "lng": station.lon,
                    "lat": station.lat,
                },
            )
        )
    hits.sort(key=lambda row: row[0])
    return [row[1] for row in hits[:limit]]
