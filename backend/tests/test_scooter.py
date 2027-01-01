"""Tests for #124 car/scooter road rules, shared-topology CSR masking, snapping, and rooms."""

from __future__ import annotations

import asyncio

import geopandas as gpd
import numpy as np
import pandas as pd
import pytest
from app.algorithms.fast import SearchGraph, search
from app.algorithms.weights import scooter_graph_view
from app.graph.build import build_graph
from app.graph.scooter import ScooterOverrides, compute_scooter_ok, is_scooter_allowed
from app.graph.snap import snap_friends
from app.graph.store import RoadGraph
from app.optimization.meeting_point import meeting_from_results
from shapely.geometry import LineString


def test_is_scooter_allowed_rules():
    assert is_scooter_allowed("motorway") is False
    assert is_scooter_allowed("motorway_link") is False
    assert is_scooter_allowed("trunk") is False
    assert is_scooter_allowed("trunk_link") is False
    assert is_scooter_allowed("primary") is True
    assert is_scooter_allowed("residential") is True

    # Explicit motorcycle tags win over highway defaults.
    assert is_scooter_allowed("trunk", motorcycle="yes") is True
    assert is_scooter_allowed("trunk", motorcycle="designated") is True
    assert is_scooter_allowed("primary", motorcycle="no") is False
    assert is_scooter_allowed("primary", motorcycle=">250 cc") is False
    assert is_scooter_allowed("primary", motorroad="yes") is False
    assert is_scooter_allowed("primary", motor_vehicle="no") is False

    # Manual overrides beat tags; deny beats allow.
    ov = ScooterOverrides(allow_way_ids=frozenset({10, 20}), deny_way_ids=frozenset({20}))
    assert is_scooter_allowed("trunk", way_id=10, overrides=ov) is True
    assert is_scooter_allowed("primary", way_id=20, overrides=ov) is False


def test_compute_scooter_ok_vectorized():
    df = pd.DataFrame(
        {
            "id": [1, 2, 3, 4],
            "highway": ["motorway", "trunk", "primary", "secondary"],
            "motorcycle": [None, "yes", "no", None],
            "motor_vehicle": [None, None, None, "private"],
            "motorroad": [None, None, None, None],
        }
    )
    assert compute_scooter_ok(df).tolist() == [False, True, False, False]


def test_build_graph_does_not_merge_mixed_scooter_segments():
    raw = gpd.GeoDataFrame(
        {
            "u": [1, 2],
            "v": [2, 3],
            "id": [101, 102],
            "highway": ["primary", "primary"],
            "motorcycle": ["yes", "no"],
            "oneway": ["no", "no"],
            "name": ["Test Bridge", "Test Bridge"],
        },
        geometry=[
            LineString([(121.50, 25.04), (121.51, 25.04)]),
            LineString([(121.51, 25.04), (121.52, 25.04)]),
        ],
        crs="EPSG:4326",
    )
    nodes, edges = build_graph(raw)
    assert 2 in set(nodes["node_id"].tolist())
    assert "scooter_ok" in edges.columns
    assert set(edges["scooter_ok"].tolist()) == {True, False}


def _two_path_graph() -> tuple[pd.DataFrame, gpd.GeoDataFrame]:
    """Node 1 -> 2 via fast expressway (100 m, scooter blocked) or surface loop (1 -> 3 -> 2, 250 m)."""
    nodes = pd.DataFrame(
        {
            "node_id": [1, 2, 3],
            "lon": [121.50, 121.52, 121.51],
            "lat": [25.04, 25.04, 25.03],
        }
    )
    edges = gpd.GeoDataFrame(
        {
            "edge_id": [0, 1, 2, 3, 4, 5],
            "from_node": [1, 2, 1, 3, 3, 2],
            "to_node": [2, 1, 3, 1, 2, 3],
            "length_m": [100.0, 100.0, 125.0, 125.0, 125.0, 125.0],
            "oneway": [False] * 6,
            "scooter_ok": [False, False, True, True, True, True],
            "highway": ["trunk", "trunk", "primary", "primary", "primary", "primary"],
            "name": ["Express", "Express", "Surface", "Surface", "Surface", "Surface"],
            "way_ids": [[1], [1], [2], [2], [3], [3]],
        },
        geometry=[
            LineString([(121.50, 25.04), (121.52, 25.04)]),
            LineString([(121.52, 25.04), (121.50, 25.04)]),
            LineString([(121.50, 25.04), (121.51, 25.03)]),
            LineString([(121.51, 25.03), (121.50, 25.04)]),
            LineString([(121.51, 25.03), (121.52, 25.04)]),
            LineString([(121.52, 25.04), (121.51, 25.03)]),
        ],
        crs="EPSG:4326",
    )
    return nodes, edges


def test_mixed_car_and_scooter_shared_topology_meeting():
    nodes, edges = _two_path_graph()
    rg = RoadGraph.from_frames(nodes, edges)
    car_g = SearchGraph.build(
        rg.node_id,
        np.arange(len(edges), dtype=np.int64),
        rg.edge_from_pos,
        rg.edge_to_pos,
        rg.edge_length,
    )
    scooter_g = scooter_graph_view(car_g, rg.edge_scooter_ok)
    assert scooter_g.node_ids is car_g.node_ids

    res_car = search(car_g, 0)  # node 1
    res_scooter = search(scooter_g, 1)  # node 2

    # Car uses the 100 m expressway; scooter must detour via node 3 (250 m).
    assert res_car.dist[2] == pytest.approx(100.0)
    assert res_scooter.dist[1] == pytest.approx(250.0)

    meeting = meeting_from_results(
        {"a": 1, "b": 2},
        {"a": res_car, "b": res_scooter},
        objective="minimax",
    )
    # Car drives 100 m along the expressway to node 2 (scooter stays at 0 m -> max 100 m < 125 m).
    assert meeting.meeting_node == 2
    assert meeting.per_friend["a"].distance_m == pytest.approx(100.0)
    assert meeting.per_friend["b"].distance_m == pytest.approx(0.0)


def test_snap_skips_expressway_for_scooter():
    nodes, edges = _two_path_graph()
    rg = RoadGraph.from_frames(nodes, edges)
    region = rg.region(121.49, 25.02, 121.53, 25.05, buffer_m=0)

    # Point sits right next to the expressway (25.04) but closer to surface edges than max_snap_m.
    overlay = snap_friends(
        rg,
        region,
        [("car", 121.51, 25.04), ("scooter", 121.51, 25.04)],
        max_snap_m=3000,
        modes={"car": "car", "scooter": "scooter"},
    )
    assert overlay.results["car"].ok and overlay.results["car"].edge_id in {0, 1}
    assert overlay.results["scooter"].ok and overlay.results["scooter"].edge_id in {2, 3, 4, 5}


def test_legacy_edges_without_scooter_column_default_true():
    nodes, edges = _two_path_graph()
    legacy = edges.drop(columns=["scooter_ok"])
    rg = RoadGraph.from_frames(nodes, legacy)
    assert rg.has_scooter_mask is False
    assert rg.edge_scooter_ok.all()


def test_room_syncs_member_travel_mode():
    from app.rooms import RoomHub

    class DummyWS:
        def __init__(self) -> None:
            self.sent: list[dict] = []

        async def send_json(self, payload: dict) -> None:
            self.sent.append(payload)

    async def scenario() -> None:
        hub = RoomHub()
        host = DummyWS()
        await hub.handle(host, {"op": "create", "name": "Host", "password": ""})
        assert host.sent[-1]["friends"][0]["mode"] == "car"

        await hub.handle(host, {"op": "set_travel_mode", "mode": "scooter"})
        assert host.sent[-1]["friends"][0]["mode"] == "scooter"

        snap = hub.snapshot()
        hub2 = RoomHub()
        hub2.restore(snap)
        room = next(iter(hub2.rooms.values()))
        member = next(iter(room.members.values()))
        assert member.travel_mode == "scooter"

    asyncio.run(scenario())


def test_parse_maxspeed_and_effective_speed():
    from app.algorithms.weights import effective_speed_kmh
    from app.graph.build import _parse_maxspeed

    assert _parse_maxspeed("50") == pytest.approx(50.0)
    assert _parse_maxspeed("50kmh") == pytest.approx(50.0)
    assert _parse_maxspeed("50|50|30") == pytest.approx(30.0)
    assert _parse_maxspeed(None) == 0.0
    assert _parse_maxspeed("signals") == 0.0

    # Motorway uses 0.88 drag factor; scooter caps explicitly-allowed trunk/motorway at 45.
    assert effective_speed_kmh("motorway", "car", 110.0) == pytest.approx(96.8)
    assert effective_speed_kmh("primary", "car", 50.0) == pytest.approx(31.0)
    assert effective_speed_kmh("trunk", "scooter", 90.0) == pytest.approx(45.0)
    assert effective_speed_kmh("primary", "scooter", 80.0) == pytest.approx(42.0)


def test_meeting_allowed_mask_skips_expressway_only_nodes():
    nodes = pd.DataFrame(
        {
            "node_id": [1, 2, 3, 4],
            "lon": [121.50, 121.51, 121.52, 121.51],
            "lat": [25.04, 25.04, 25.04, 25.03],
        }
    )
    edges = gpd.GeoDataFrame(
        {
            "edge_id": [0, 1, 2, 3, 4, 5, 6, 7],
            "from_node": [1, 2, 2, 3, 1, 4, 4, 3],
            "to_node": [2, 1, 3, 2, 4, 1, 3, 4],
            "length_m": [100.0, 100.0, 100.0, 100.0, 200.0, 200.0, 200.0, 200.0],
            "oneway": [False] * 8,
            "scooter_ok": [False, False, False, False, True, True, True, True],
            "highway": ["motorway"] * 4 + ["primary"] * 4,
            "name": ["Highway"] * 4 + ["Surface"] * 4,
            "way_ids": [[1], [1], [2], [2], [3], [3], [4], [4]],
        },
        geometry=[
            LineString([(121.50, 25.04), (121.51, 25.04)]),
            LineString([(121.51, 25.04), (121.50, 25.04)]),
            LineString([(121.51, 25.04), (121.52, 25.04)]),
            LineString([(121.52, 25.04), (121.51, 25.04)]),
            LineString([(121.50, 25.04), (121.51, 25.03)]),
            LineString([(121.51, 25.03), (121.50, 25.04)]),
            LineString([(121.51, 25.03), (121.52, 25.04)]),
            LineString([(121.52, 25.04), (121.51, 25.03)]),
        ],
        crs="EPSG:4326",
    )
    rg = RoadGraph.from_frames(nodes, edges)
    # Node 2 touches ONLY motorway edges -> cannot host a dinner meeting!
    assert bool(rg.node_meeting_ok[1]) is False
    assert bool(rg.node_meeting_ok[3]) is True
    g = SearchGraph.build(
        rg.node_id,
        np.arange(len(edges), dtype=np.int64),
        rg.edge_from_pos,
        rg.edge_to_pos,
        rg.edge_length,
    )
    r1 = search(g, 0)
    r3 = search(g, 2)
    m = meeting_from_results(
        {"a": 1, "b": 3},
        {"a": r1, "b": r3},
        objective="minimax",
        allowed_mask=rg.node_meeting_ok,
    )
    # Node 2 (motorway-only) is excluded; friends can still drive through it to reach node 1.
    assert m.meeting_node != 2
    assert m.meeting_node == 1
