"""RoadGraph: load the cached graph, cut analysis regions, look up nodes and edges."""

import geopandas as gpd
import numpy as np
import pytest
from app.graph.build import build_graph
from app.graph.store import RoadGraph, buffer_degrees
from pyproj import Geod
from shapely.geometry import LineString

GEOD = Geod(ellps="WGS84")

# OSM node id -> (lon, lat).
COORDS = {
    1: (121.000, 25.000),
    2: (121.010, 25.000),
    3: (121.010, 25.010),
    4: (121.040, 25.000),  # ~3 km east of node 2: inside a 5 km buffer
    5: (121.100, 25.000),  # ~9 km east of node 2: outside
    6: (121.300, 25.300),  # far away
    7: (121.301, 25.300),
}


def seg(u, v, way, highway="residential", **tags):
    row = {"u": u, "v": v, "id": way, "highway": highway, "name": f"road {way}"}
    row.update(tags)
    row["geometry"] = LineString([COORDS[u], COORDS[v]])
    return row


def save_and_load(tmp_path, rows):
    nodes, edges = build_graph(gpd.GeoDataFrame(rows, geometry="geometry", crs="EPSG:4326"))
    nodes.to_parquet(tmp_path / "nodes.parquet", index=False)
    edges.to_parquet(tmp_path / "edges.parquet", index=False)
    return RoadGraph.load(tmp_path)


@pytest.fixture
def graph(tmp_path):
    return save_and_load(
        tmp_path,
        [
            seg(1, 2, 10),
            seg(2, 3, 11, oneway="yes"),
            seg(2, 4, 12),
            seg(4, 5, 13, highway="tertiary"),
            seg(6, 7, 14),
        ],
    )


def test_load_keeps_arrays_and_lookups(graph):
    assert len(graph.nodes) == 7
    assert len(graph.edges) == 9  # 4 two-way roads x 2 + 1 one-way
    assert graph.max_edge_id == 8
    assert graph.node_lonlat(4) == pytest.approx(COORDS[4])
    e = graph.edges.iloc[3]
    geom = graph.edge_geometry(int(e["edge_id"]))
    assert geom.equals(e.geometry)
    assert len(graph.tree) == 9


def test_from_frames_matches_load(tmp_path, graph):
    nodes, edges = build_graph(
        gpd.GeoDataFrame([seg(1, 2, 10)], geometry="geometry", crs="EPSG:4326")
    )
    g = RoadGraph.from_frames(nodes, edges)
    assert g.max_edge_id == 1
    assert g.node_lonlat(2) == pytest.approx(COORDS[2])


def test_buffer_degrees_covers_at_least_the_buffer_distance():
    dlon, dlat = buffer_degrees(5000, 25.0)
    north = GEOD.inv(121.0, 25.0, 121.0, 25.0 + dlat)[2]
    east = GEOD.inv(121.0, 25.0, 121.0 + dlon, 25.0)[2]
    assert 5000 <= north < 5050
    assert 5000 <= east < 5050


def test_region_keeps_nodes_in_buffered_bbox_and_edges_with_both_ends(graph):
    region = graph.region(121.0, 25.0, 121.01, 25.01, buffer_m=5000)

    assert sorted(region.node_ids.tolist()) == [1, 2, 3, 4]
    kept = graph.edges.set_index("edge_id").loc[region.edge_ids]
    pairs = sorted(zip(kept["from_node"], kept["to_node"]))
    assert pairs == [(1, 2), (2, 1), (2, 3), (2, 4), (4, 2)]
    min_lon, min_lat, max_lon, max_lat = region.bbox
    assert min_lon < 121.0 and max_lon > 121.01 and min_lat < 25.0 and max_lat > 25.01


def test_region_adjacency_has_every_node_and_sorted_lists(graph):
    region = graph.region(121.0, 25.0, 121.01, 25.01)
    adj = region.adjacency()

    assert set(adj) == {1, 2, 3, 4}
    assert adj[3] == []  # one-way 2->3 leaves 3 with no outgoing edge
    for lst in adj.values():
        ids = [e for e, _, _ in lst]
        assert ids == sorted(ids)
    targets = sorted(v for _, v, _ in adj[2])
    assert targets == [1, 3, 4]
    _, to, length = adj[1][0]
    assert to == 2
    assert length == pytest.approx(GEOD.inv(*COORDS[1], *COORDS[2])[2])
    # 4->5 is cut because node 5 lies outside the region.
    assert all(v != 5 for _, v, _ in adj[4])


def test_region_adjacency_returns_fresh_dict(graph):
    region = graph.region(121.0, 25.0, 121.01, 25.01)
    a = region.adjacency()
    a[1].clear()
    assert region.adjacency()[1] != []


def test_region_for_points_uses_their_bounding_box(graph):
    r1 = graph.region_for_points([(121.0, 25.01), (121.01, 25.0)], buffer_m=1000)
    r2 = graph.region(121.0, 25.0, 121.01, 25.01, buffer_m=1000)
    assert r1.bbox == r2.bbox
    assert np.array_equal(r1.edge_ids, r2.edge_ids)
    assert sorted(r1.node_ids.tolist()) == [1, 2, 3]
