"""snap_friends: put each 朋友 onto the nearest road via an overlay of virtual nodes."""

import copy

import geopandas as gpd
import numpy as np
import pytest
from app.algorithms.dijkstra import Dijkstra
from app.graph.build import build_graph
from app.graph.snap import SnapOverlay, road_name_at, snap_friends
from app.graph.store import RoadGraph
from pyproj import Geod
from shapely.geometry import LineString

GEOD = Geod(ellps="WGS84")
M_PER_DEG_LAT = 110_770.0  # about right at 25N; only used to place test points

COORDS = {
    1: (121.000, 25.000),
    2: (121.001, 25.000),  # shape point, merged into edge 1<->3
    3: (121.002, 25.000),
    4: (121.000, 25.010),
    5: (121.002, 25.010),
}


def seg(u, v, way, **tags):
    row = {"u": u, "v": v, "id": way, "highway": "residential", "name": f"road {way}"}
    row.update(tags)
    row["geometry"] = LineString([COORDS[u], COORDS[v]])
    return row


@pytest.fixture
def graph(tmp_path):
    rows = [seg(1, 2, 10), seg(2, 3, 10), seg(4, 5, 20, oneway="yes")]
    nodes, edges = build_graph(gpd.GeoDataFrame(rows, geometry="geometry", crs="EPSG:4326"))
    nodes.to_parquet(tmp_path / "nodes.parquet", index=False)
    edges.to_parquet(tmp_path / "edges.parquet", index=False)
    return RoadGraph.load(tmp_path)


def geodesic(p, q):
    return GEOD.inv(p[0], p[1], q[0], q[1])[2]


def edge_ids_between(graph, a, b):
    e = graph.edges
    return e.loc[(e["from_node"] == a) & (e["to_node"] == b), "edge_id"].tolist()


def snap(graph, friends, **kw):
    region = graph.region_for_points([(lon, lat) for _, lon, lat in friends])
    return region, snap_friends(graph, region, friends, **kw)


def added_pairs(overlay):
    return sorted((e["from_node"], e["to_node"]) for e in overlay.added_edges)


def test_road_name_follows_the_split_edge_and_is_absent_when_unnamed(graph):
    _, ov = snap(graph, [("f1", 121.0007, 25.0002)])

    assert road_name_at(graph, ov, -1) == "road 10"
    assert road_name_at(graph, ov, 1) == "road 10"
    assert road_name_at(graph, SnapOverlay(graph), 999) is None


def test_snap_middle_of_two_way_edge_splits_both_directions(graph):
    region, ov = snap(graph, [("f1", 121.0007, 25.0002)])
    r = ov.results["f1"]
    full = graph.edge_length[edge_ids_between(graph, 1, 3)[0]]

    assert r.ok and r.reason is None
    assert r.node_id == -1
    assert ov.virtual_nodes == {-1: (r.snapped_lon, r.snapped_lat)}
    assert r.snapped_lat == pytest.approx(25.0, abs=1e-9)
    assert r.snapped_lon == pytest.approx(121.0007, abs=1e-7)
    assert r.snap_distance_m == pytest.approx(0.0002 * M_PER_DEG_LAT, rel=0.01)
    assert r.edge_id in edge_ids_between(graph, 1, 3) + edge_ids_between(graph, 3, 1)
    assert ov.removed_edge_ids == set(edge_ids_between(graph, 1, 3) + edge_ids_between(graph, 3, 1))
    assert added_pairs(ov) == [(-1, 1), (-1, 3), (1, -1), (3, -1)]
    assert [e["edge_id"] for e in ov.added_edges] == list(
        range(graph.max_edge_id + 1, graph.max_edge_id + 5)
    )
    by_pair = {(e["from_node"], e["to_node"]): e for e in ov.added_edges}
    assert by_pair[(1, -1)]["length_m"] + by_pair[(-1, 3)]["length_m"] == pytest.approx(full, abs=1e-9)
    assert by_pair[(3, -1)]["length_m"] + by_pair[(-1, 1)]["length_m"] == pytest.approx(full, abs=1e-9)
    for e in ov.added_edges:
        assert not e["oneway"]
        assert e["highway"] == "residential" and e["name"] == "road 10"
        geom = e["geometry"]
        start = graph.node_lonlat(e["from_node"]) if e["from_node"] > 0 else ov.virtual_nodes[-1]
        assert geom.coords[0] == pytest.approx(start)
        assert ov.edge_geometry(e["edge_id"]).equals(geom)
    # The 1 -> v piece keeps the shape point only if it lies before v; here it does not.
    assert len(by_pair[(1, -1)]["geometry"].coords) == 2
    assert len(by_pair[(-1, 3)]["geometry"].coords) == 3

    adj = ov.apply(region.adjacency())
    res = Dijkstra().run(adj, -1)
    to_1 = geodesic(COORDS[1], (r.snapped_lon, r.snapped_lat))
    assert res.dist[1] == pytest.approx(to_1, rel=1e-6)
    assert res.dist[3] == pytest.approx(full - to_1, rel=1e-6)
    assert res.dist[1] + res.dist[3] == pytest.approx(full, abs=1e-9)
    # Unchanged edges still resolve through the graph.
    one_way = edge_ids_between(graph, 4, 5)[0]
    assert ov.edge_geometry(one_way).equals(graph.edge_geometry(one_way))


def test_snap_one_way_edge_keeps_only_legal_direction(graph):
    region, ov = snap(graph, [("f1", 121.0013, 25.0101)])
    r = ov.results["f1"]

    assert r.ok
    assert ov.removed_edge_ids == set(edge_ids_between(graph, 4, 5))
    assert added_pairs(ov) == [(-1, 5), (4, -1)]
    assert all(e["oneway"] for e in ov.added_edges)
    res = Dijkstra().run(ov.apply(region.adjacency()), r.node_id)
    assert 5 in res.dist
    assert 4 not in res.dist


def test_too_far_friend_is_reported_and_others_still_snap(graph):
    far = 400 / M_PER_DEG_LAT
    near = 250 / M_PER_DEG_LAT
    friends = [("far", 121.001, 25.0 - far), ("near", 121.001, 25.0 - near)]
    _, ov = snap(graph, friends, max_snap_m=300)

    f = ov.results["far"]
    assert not f.ok and f.reason == "too_far" and f.node_id is None
    assert f.snap_distance_m == pytest.approx(400, rel=0.01)
    assert f.edge_id in edge_ids_between(graph, 1, 3) + edge_ids_between(graph, 3, 1)
    n = ov.results["near"]
    assert n.ok and n.node_id == -1
    assert n.snap_distance_m == pytest.approx(250, rel=0.01)
    assert list(ov.virtual_nodes) == [-1]


def test_point_next_to_edge_end_uses_existing_node(graph):
    _, ov = snap(graph, [("a", 121.000002, 25.0001), ("b", 120.9999, 25.0)])

    for fid in ("a", "b"):
        r = ov.results[fid]
        assert r.ok and r.node_id == 1
        assert (r.snapped_lon, r.snapped_lat) == pytest.approx(COORDS[1])
    assert ov.results["b"].snap_distance_m == pytest.approx(geodesic((120.9999, 25.0), COORDS[1]))
    assert ov.virtual_nodes == {}
    assert ov.removed_edge_ids == set()
    assert ov.added_edges == []


def test_two_friends_on_one_edge_split_into_consecutive_pieces(graph):
    # Listed out of order along the road: the second friend is nearer node 1.
    region, ov = snap(graph, [("f2", 121.0015, 25.0001), ("f1", 121.0005, 24.9999)])
    v2, v1 = ov.results["f2"].node_id, ov.results["f1"].node_id
    full = graph.edge_length[edge_ids_between(graph, 1, 3)[0]]

    assert (v2, v1) == (-1, -2)
    assert len(ov.removed_edge_ids) == 2
    assert added_pairs(ov) == sorted([(1, v1), (v1, v2), (v2, 3), (3, v2), (v2, v1), (v1, 1)])
    assert sum(e["length_m"] for e in ov.added_edges) == pytest.approx(2 * full, abs=1e-9)
    assert [e["edge_id"] for e in ov.added_edges] == list(
        range(graph.max_edge_id + 1, graph.max_edge_id + 7)
    )

    adj = ov.apply(region.adjacency())
    p1 = (ov.results["f1"].snapped_lon, ov.results["f1"].snapped_lat)
    p2 = (ov.results["f2"].snapped_lon, ov.results["f2"].snapped_lat)
    res = Dijkstra().run(adj, v1)
    assert res.dist[v2] == pytest.approx(geodesic(p1, p2), rel=1e-6)
    assert res.dist[1] == pytest.approx(geodesic(COORDS[1], p1), rel=1e-6)
    assert res.dist[1] + res.dist[3] == pytest.approx(full, abs=1e-9)
    back = Dijkstra().run(adj, v2)
    assert back.dist[v1] == pytest.approx(res.dist[v2], rel=1e-9)


def test_two_friends_at_the_same_spot_share_one_virtual_node(graph):
    _, ov = snap(graph, [("a", 121.0007, 25.0001), ("b", 121.0007, 24.9999)])

    assert ov.results["a"].node_id == ov.results["b"].node_id == -1
    assert list(ov.virtual_nodes) == [-1]
    assert len(ov.added_edges) == 4


def test_apply_and_snapping_mutate_nothing(graph):
    edges_before = graph.edges.copy()
    region = graph.region_for_points([(121.0007, 25.0002)])
    edge_ids_before = region.edge_ids.copy()
    adj = region.adjacency()
    adj_before = copy.deepcopy(adj)

    ov = snap_friends(graph, region, [("f1", 121.0007, 25.0002), ("f2", 121.0013, 25.0101)])
    new = ov.apply(adj)

    assert adj == adj_before
    assert new is not adj
    assert -1 in new and -2 in new
    for lst in new.values():
        assert [e for e, _, _ in lst] == sorted(e for e, _, _ in lst)
    removed = ov.removed_edge_ids
    assert not any(e in removed for lst in new.values() for e, _, _ in lst)
    assert np.array_equal(region.edge_ids, edge_ids_before)
    assert region.adjacency() == adj_before
    assert graph.edges.drop(columns="way_ids").equals(edges_before.drop(columns="way_ids"))
    assert len(graph.edges) == len(edges_before)


def _reference_nearest(graph, region, lon, lat, max_snap_m):
    """The per-edge loop ``_nearest_edge`` used before it was vectorised (the oracle)."""
    from app.graph.snap import _TO_TM2, _geodesic, _Lines
    from app.graph.store import buffer_degrees
    from shapely.geometry import Point

    lines = _Lines(graph)
    pt = Point(*_TO_TM2.transform(lon, lat))
    radius = max(float(max_snap_m), 1.0)
    rb = region.bbox
    while True:
        _, dlat = buffer_degrees(radius, 0.0)
        dlon, _ = buffer_degrees(radius, min(abs(lat) + dlat, 89.0))
        box = (lon - dlon, lat - dlat, lon + dlon, lat + dlat)
        import shapely

        idx = graph.tree.query(shapely.box(*box))
        best = None
        for eid in sorted(int(i) for i in idx if region.edge_mask[i]):
            line = lines[eid]
            along = float(line.tm.project(pt))
            qlon, qlat = line.lonlat_at(along)
            d = _geodesic(lon, lat, qlon, qlat)
            if best is None or d < best[1]:
                best = (eid, d, along, (qlon, qlat))
        if best is not None and best[1] <= radius:
            return best
        if best is not None:
            radius = best[1] * 1.01 + 1.0
            continue
        if box[0] <= rb[0] and box[1] <= rb[1] and box[2] >= rb[2] and box[3] >= rb[3]:
            return None
        radius *= 4.0


def test_vectorised_nearest_edge_matches_the_per_edge_loop(graph):
    from app.graph.snap import _Lines, _nearest_edge

    rng = np.random.default_rng(7)
    region = graph.region(120.99, 24.99, 121.01, 25.02, buffer_m=0)
    points = [(121.000 + 0.002 * x, 25.000 + 0.01 * y) for x in (0, 0.5, 1) for y in (0, 0.5, 1)]
    points += [tuple(p) for p in rng.uniform((120.995, 24.995), (121.007, 25.015), (200, 2))]
    for lon, lat in points:
        for max_m in (5.0, 300.0, 2000.0):
            got = _nearest_edge(graph, region, _Lines(graph), lon, lat, max_m)
            assert got == _reference_nearest(graph, region, lon, lat, max_m)
