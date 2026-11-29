"""捷運 routes use each operator's published line color, and only those lines."""

import math

from app.main import app
from app.metro import (
    OFFICIAL_LINES,
    line_for_tags,
    metro_routes,
    routes_from_payload,
    suggest_metro_stations,
)
from fastapi.testclient import TestClient

# Published colors. A change here has to come from the operator, not from a new palette.
EXPECTED_COLORS = {
    "TRTC-BR": "#b57a25",
    "TRTC-R": "#d90023",
    "TRTC-R3": "#ef9298",
    "TRTC-G": "#107547",
    "TRTC-G3": "#d2de1a",
    "TRTC-O": "#f5a818",
    "TRTC-BL": "#0a59ae",
    "TRTC-Y": "#FFDB00",
    "NTMC-V": "#E5554F",
    "NTMC-K": "#C3B091",
    "NTMC-LB": "#79BCE8",
    "TYMC-A": "#8246AF",
    "TMRT-G": "#84BD00",
    "KRTC-R": "#e30964",
    "KRTC-O": "#ff9500",
    "KLRT-C": "#8fc31f",
}


def _haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    radius = 6_371_000
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    h = math.sin(dlat / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlon / 2) ** 2
    return 2 * radius * math.asin(min(1.0, math.sqrt(h)))


def _nearest_m(route: dict, lon: float, lat: float) -> float:
    best = float("inf")
    for path in route["paths"]:
        for point in path:
            best = min(best, _haversine_m(point[0], point[1], lon, lat))
    return best


def test_official_colors_are_the_published_ones():
    assert {line.id: line.color for line in OFFICIAL_LINES} == EXPECTED_COLORS
    systems = {line.system for line in OFFICIAL_LINES}
    assert systems == {"臺北捷運", "新北捷運", "桃園捷運", "臺中捷運", "高雄捷運"}


def test_osm_colour_tag_does_not_choose_the_color():
    # OSM paints the Kaohsiung red line #FF0000 and the Taipei orange line "orange".
    # Neither is the operator's published color.
    assert line_for_tags(
        {"route": "subway", "ref": "R", "network": "高雄捷運", "colour": "#FF0000", "name": "高雄捷運紅線"}
    ) == "KRTC-R"
    assert line_for_tags(
        {
            "route": "subway",
            "ref": "O",
            "network": "臺北捷運",
            "colour": "orange",
            "name": "台北捷運中和新蘆線",
        }
    ) == "TRTC-O"
    colors = {line.id: line.color for line in OFFICIAL_LINES}
    assert colors["KRTC-R"] == "#e30964"
    assert colors["TRTC-O"] == "#f5a818"


def test_line_for_tags_covers_the_mapped_systems_and_skips_the_sugar_railway():
    cases = {
        "TRTC-BR": {"route": "subway", "ref": "BR", "name": "捷運文湖線(順向)", "colour": "#A74C00"},
        "TRTC-R": {"route": "subway", "ref": "R", "name": "淡水信義線", "colour": "#FF0000"},
        "TRTC-R3": {"route": "subway", "ref": "捷運紅線 (新北投支線)", "name": "捷運紅線 (新北投支線)"},
        "TRTC-G": {"route": "subway", "ref": "G", "network": "臺北捷運", "name": "台北捷運松山新店線(順向)"},
        "TRTC-G3": {"route": "subway", "ref": "G", "network": "臺北捷運", "name": "台北捷運小碧潭支線(順向)"},
        "TRTC-BL": {"route": "subway", "ref": "BL", "name": "南港-板橋-土城線"},
        "TRTC-Y": {"route": "subway", "ref": "Y", "network": "臺北捷運", "name": "臺北捷運環狀線"},
        "NTMC-V": {"route": "light_rail", "ref": "V", "network": "新北捷運", "name": "淡海輕軌藍海線"},
        "NTMC-K": {"route": "light_rail", "ref": "K", "network": "新北捷運", "name": "安坑輕軌(東向)"},
        "NTMC-LB": {"route": "subway", "ref": "LB", "network": "新北捷運", "name": "捷運三鶯線"},
        "TYMC-A": {"route": "subway", "ref": "A", "network": "桃園捷運", "name": "桃園機場捷運 普通車"},
        "TMRT-G": {"route": "subway", "ref": "1", "network": "臺中捷運", "name": "臺中捷運綠線"},
        "KRTC-O": {"route": "subway", "ref": "O", "network": "高雄捷運", "name": "高雄捷運橘線"},
        "KLRT-C": {"route": "light_rail", "network": "環狀輕軌", "name": "高雄環狀輕軌 (順行)"},
    }
    assert {line_for_tags(tags): line_id for line_id, tags in cases.items()} == {
        line_id: line_id for line_id in cases
    }
    assert line_for_tags({"route": "light_rail", "name": "新港東線", "operator": "臺糖"}) is None
    assert line_for_tags({"route": "train", "ref": "R", "name": "淡水信義線"}) is None


def test_unknown_line_is_dropped_instead_of_given_a_color():
    painted = routes_from_payload(
        {
            "lines": [
                {"id": "NOPE", "paths": [[[121.5, 25.0], [121.6, 25.1]]]},
                {"id": "TRTC-BR", "paths": [[[121.5, 25.0], [121.6, 25.1]], "not-a-path", [[1]]]},
                {"id": "TRTC-R", "paths": "nope"},
            ]
        }
    )
    assert [route.id for route in painted] == ["TRTC-BR"]
    assert painted[0].color == "#b57a25"
    assert painted[0].paths == [[[121.5, 25.0], [121.6, 25.1]]]
    assert painted[0].stations == ()


def test_station_names_stay_with_the_nearest_line_and_bad_ones_are_dropped():
    painted = routes_from_payload(
        {
            "lines": [
                {"id": "TRTC-BR", "paths": [[[121.50, 25.00], [121.60, 25.00]]]},
                {"id": "TRTC-R", "paths": [[[121.50, 25.01], [121.60, 25.01]]]},
            ],
            "stations": [
                {"name": "中山", "lon": 121.55, "lat": 25.0001},
                {"name": "  ", "lon": 121.55, "lat": 25.0},
                {"name": "遠方", "lon": 120.3, "lat": 22.6},
                {"lon": 121.55, "lat": 25.0},
                {"name": "壞座標", "lon": "x", "lat": 25.0},
            ],
        }
    )
    by_id = {route.id: route for route in painted}
    assert [(station.name, station.lon, station.lat) for station in by_id["TRTC-BR"].stations] == [
        ("中山", 121.55, 25.0001)
    ]
    assert by_id["TRTC-R"].stations == ()


def test_served_routes_use_only_official_colors_and_real_corridors():
    routes = metro_routes()
    by_id = {route["id"]: route for route in routes}
    assert list(by_id) == [line.id for line in OFFICIAL_LINES]
    for line in OFFICIAL_LINES:
        route = by_id[line.id]
        assert route["color"] == line.color
        assert route["system"] == line.system
        assert route["name"] == line.name
        assert route["line_id"] == line.line_id
        for path in route["paths"]:
            assert len(path) >= 2
            for lon, lat in path:
                assert 120.0 <= lon <= 122.1
                assert 22.4 <= lat <= 25.3
    # A point on each system, so a swapped geometry file fails even if the colors are right.
    assert _nearest_m(by_id["TRTC-R"], 121.517, 25.0478) < 500  # 台北車站
    assert _nearest_m(by_id["NTMC-V"], 121.459, 25.154) < 400  # 紅樹林
    assert _nearest_m(by_id["TYMC-A"], 121.232, 25.077) < 200  # 桃園機場第二航廈
    assert _nearest_m(by_id["TMRT-G"], 120.648, 24.163) < 400  # 臺中市市政府站附近
    assert _nearest_m(by_id["KRTC-R"], 120.302, 22.639) < 400  # 高雄車站
    stations = [station for route in routes for station in route["stations"]]
    names = {station["name"] for station in stations}
    assert {"動物園", "高雄車站", "臺北車站"} <= names
    assert len(stations) == len({(s["name"], round(s["lon"], 4), round(s["lat"], 4)) for s in stations})
    for station in stations:
        assert station["name"].strip()
        assert 120.0 <= station["lon"] <= 122.1
        assert 22.4 <= station["lat"] <= 25.3


def test_metro_routes_endpoint_returns_the_official_colors():
    with TestClient(app) as client:
        response = client.get("/api/metro/routes")
    assert response.status_code == 200
    body = response.json()
    assert [route["id"] for route in body["routes"]] == [line.id for line in OFFICIAL_LINES]
    assert [route["color"] for route in body["routes"]] == [line.color for line in OFFICIAL_LINES]
    assert body["routes"][0]["system"] == "臺北捷運"
    assert len(body["routes"][0]["paths"][0]) >= 2
    served = [station["name"] for route in body["routes"] for station in route["stations"]]
    assert "動物園" in served


def test_suggest_metro_stations_finds_ximen_spelling_variants():
    hits = suggest_metro_stations("西門", 121.5, 25.04)
    names = [row["name"] for row in hits]
    assert any("西門" in name for name in names)
    hits2 = suggest_metro_stations("捷運西門站", 121.5, 25.04)
    assert len(hits2) >= 1
