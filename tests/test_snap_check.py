"""POST /api/snap/check: distance to the nearest drivable road and its island."""

import json

import geopandas as gpd
import numpy as np
import pytest
from app.graph.build import build_graph
from app.graph.store import RoadGraph
from app.main import app
from app.places.build import save_admin_areas, save_places
from fastapi.testclient import TestClient
from pyproj import Geod
from shapely.geometry import LineString, Point, box

DATA_VERSION = "2026-01-01T00:00:00+00:00"
_GEOD = Geod(ellps="WGS84")

# A 3x3 grid of two-way roads, about 500 m apart, plus a separate road (an "island")
# about 2 km east that no road connects to the grid. Same layout as tests/test_api.py.
GRID = {
    (i, j): (121.000 + 0.005 * i, 25.000 + 0.005 * j) for i in range(3) for j in range(3)
}
ISLAND = [(121.030, 25.000), (121.032, 25.000)]
ON_GRID = (121.0025, 25.000)  # midpoint of the southern grid road
ON_ISLAND = (121.031, 25.000)


def _north_of(lon, lat, metres):
    lon2, lat2, _ = _GEOD.fwd(lon, lat, 0, metres)
    return float(lon2), float(lat2)


# 1 km and 3 km due north of the grid's northern edge (node at i=1, j=2).
KM_AWAY = _north_of(*GRID[(1, 2)], 1000)
FAR_AWAY = _north_of(*GRID[(1, 2)], 3000)


def _rows():
    rows = []
    way = 1
    node_id = {key: n for n, key in enumerate(sorted(GRID), start=1)}
    for (i, j), p in sorted(GRID.items()):
        for di, dj in ((1, 0), (0, 1)):
            q_key = (i + di, j + dj)
            if q_key not in GRID:
                continue
            rows.append(
                {
                    "u": node_id[(i, j)],
                    "v": node_id[q_key],
                    "id": way,
                    "highway": "residential",
                    "name": f"road {way}",
                    "geometry": LineString([p, GRID[q_key]]),
                }
            )
            way += 1
    rows.append(
        {
            "u": 100,
            "v": 101,
            "id": way,
            "highway": "residential",
            "name": "island road",
            "geometry": LineString(ISLAND),
        }
    )
    return rows


def _write_cache(path):
    nodes, edges = build_graph(gpd.GeoDataFrame(_rows(), geometry="geometry", crs="EPSG:4326"))
    path.mkdir(parents=True, exist_ok=True)
    nodes.to_parquet(path / "nodes.parquet", index=False)
    edges.to_parquet(path / "edges.parquet", index=False)
    admin = gpd.GeoDataFrame(
        {"county": ["臺北市"], "district": ["信義區"]},
        geometry=[box(120.99, 24.99, 121.02, 25.02)],
        crs="EPSG:4326",
    )
    save_admin_areas(admin, path / "admin_areas.parquet")
    places = gpd.GeoDataFrame(
        {
            "place_id": ["node/1"],
            "name": ["咖啡甲"],
            "category": ["咖啡店"],
            "lon": [121.0052],
            "lat": [25.0051],
        },
        geometry=[Point(121.0052, 25.0051)],
        crs="EPSG:4326",
    )
    save_places(places, path / "places.parquet")
    meta = {
        "pbf_mtime_iso": DATA_VERSION,
        "node_count": len(nodes),
        "edge_count": len(edges),
    }
    (path / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
    return path


@pytest.fixture
def cache(tmp_path):
    return _write_cache(tmp_path / "cache")


@pytest.fixture
def client(cache, monkeypatch):
    monkeypatch.setenv("TRN_CACHE_DIR", str(cache))
    with TestClient(app) as c:
        yield c


def _component(cache, node_id):
    """Component label of a node the builder keeps (grid intersection 2, island end 100)."""
    graph = RoadGraph.load(cache)
    return int(graph.component_of(np.array([node_id], dtype=np.int64))[0])


def _check(client, points):
    return client.post("/api/snap/check", json={"points": points})


def _point(pid, lon, lat):
    return {"id": pid, "lng": lon, "lat": lat}


def test_point_on_a_grid_road_is_ok_on_that_island(client, cache):
    body = _check(client, [_point("grid", *ON_GRID)]).json()
    point = body["points"][0]

    assert point["ok"] is True
    assert point["snap_distance_m"] == pytest.approx(0, abs=1)
    assert point["snapped_lng"] == pytest.approx(ON_GRID[0], abs=1e-4)
    assert point["snapped_lat"] == pytest.approx(ON_GRID[1], abs=1e-4)
    assert point["island"] == _component(cache, 2)


def test_point_on_the_island_road_reports_a_different_island(client, cache):
    body = _check(client, [_point("isle", *ON_ISLAND)]).json()
    point = body["points"][0]

    assert point["ok"] is True
    assert point["island"] == _component(cache, 100)
    assert point["island"] != _component(cache, 2)


def test_point_about_1km_from_a_road_is_not_ok_but_snapped(client):
    body = _check(client, [_point("km", *KM_AWAY)]).json()
    point = body["points"][0]

    assert point["ok"] is False
    assert point["snap_distance_m"] == pytest.approx(1000, abs=50)
    assert point["snapped_lng"] is not None
    assert point["snapped_lat"] is not None
    assert point["island"] is not None


def test_point_beyond_2km_has_null_snap_fields(client):
    body = _check(client, [_point("far", *FAR_AWAY)]).json()
    point = body["points"][0]

    assert point["ok"] is False
    assert point["snap_distance_m"] is None
    assert point["snapped_lng"] is None
    assert point["snapped_lat"] is None
    assert point["island"] is None


def test_results_follow_request_order_and_echo_ids(client):
    points = [
        _point("far", *FAR_AWAY),
        _point("grid", *ON_GRID),
        _point("isle", *ON_ISLAND),
        _point("km", *KM_AWAY),
    ]
    body = _check(client, points).json()

    assert [p["id"] for p in body["points"]] == ["far", "grid", "isle", "km"]
    assert [p["ok"] for p in body["points"]] == [False, True, True, False]


def test_bad_requests_are_422(client):
    ok = _point("a", *ON_GRID)
    empty = _check(client, [])
    twelve = _check(client, [_point(str(i), *ON_GRID) for i in range(12)])
    blank_id = _check(client, [{"id": "", "lng": ON_GRID[0], "lat": ON_GRID[1]}])
    long_id = _check(client, [{"id": "x" * 41, "lng": ON_GRID[0], "lat": ON_GRID[1]}])
    out_of_range = [
        _check(client, [_point("a", 117.4, 25.0)]),
        _check(client, [_point("a", 122.6, 25.0)]),
        _check(client, [_point("a", 121.0, 21.4)]),
        _check(client, [_point("a", 121.0, 26.6)]),
    ]

    assert empty.status_code == 422
    assert twelve.status_code == 422
    assert blank_id.status_code == 422
    assert long_id.status_code == 422
    assert all(r.status_code == 422 for r in out_of_range)
    assert _check(client, [ok]).status_code == 200


def test_graph_not_loaded_is_503(tmp_path, monkeypatch):
    monkeypatch.setenv("TRN_CACHE_DIR", str(tmp_path / "nothing"))
    with TestClient(app) as c:
        response = _check(c, [_point("a", *ON_GRID)])
        assert response.status_code == 503
        assert "python -u scripts/preprocess_osm.py" in response.json()["detail"]


def test_kinmen_longitude_is_accepted(client):
    # Kinmen sits around 118.3°E; it must reach the check (and get a far / island answer), not a 422.
    r = _check(client, [_point("kinmen", 118.32, 24.44)])
    assert r.status_code == 200
