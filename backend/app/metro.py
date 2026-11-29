"""捷運 route overlay: official line colors and OpenStreetMap geometries.

``metro_routes.json`` holds simplified geometries of Taiwan route relations
(``route=subway`` and ``route=light_rail``), © OpenStreetMap contributors, ODbL.
Colors come from each operator's published line color. A relation that does not
match one of these lines is left out, so nothing is drawn in a made-up color.

Regenerate the geometries with ``scripts/build_metro_routes.py``.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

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
class MetroRoute:
    id: str
    system: str
    line_id: str
    name: str
    color: str
    paths: list[list[list[float]]]

    def as_dict(self) -> dict[str, object]:
        return {
            "id": self.id,
            "system": self.system,
            "line_id": self.line_id,
            "name": self.name,
            "color": self.color,
            "paths": self.paths,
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
