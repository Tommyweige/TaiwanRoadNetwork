"""Behaviour of build_graph: pyrosm-shaped OSM segment rows -> 路口-level directed graph."""

import itertools
import math

import geopandas as gpd
import networkx as nx
import pandas as pd
import pytest
from app.graph.build import build_graph, prune_to_strong_cores
from pyproj import Geod
from shapely.geometry import LineString

GEOD = Geod(ellps="WGS84")

# OSM node id -> (lon, lat). Small synthetic street grid around 121E 25N.
COORDS = {
    1: (121.000, 25.000),
    2: (121.001, 25.000),
    3: (121.002, 25.000),
    4: (121.003, 25.000),
    5: (121.004, 25.000),
    6: (121.002, 25.001),
    7: (121.002, 25.002),
    8: (121.001, 25.001),
}


def seg(u, v, way=100, highway="residential", **tags):
    row = {"u": u, "v": v, "id": way, "highway": highway, "length": 0.001}
    row.update(tags)
    return row


def frame(rows, coords=COORDS):
    for r in rows:
        r["geometry"] = LineString([coords[r["u"]], coords[r["v"]]])
    return gpd.GeoDataFrame(rows, geometry="geometry", crs="EPSG:4326")


def geodesic(*node_ids, coords=COORDS):
    total = 0.0
    for a, b in itertools.pairwise(node_ids):
        (lon1, lat1), (lon2, lat2) = coords[a], coords[b]
        total += GEOD.inv(lon1, lat1, lon2, lat2)[2]
    return total


def pairs(edges):
    return sorted(zip(edges["from_node"], edges["to_node"]))


def test_two_way_chain_collapses_to_two_edges_between_end_nodes():
    nodes, edges = build_graph(frame([seg(1, 2), seg(2, 3), seg(3, 4)]))

    assert sorted(nodes["node_id"]) == [1, 4]
    assert pairs(edges) == [(1, 4), (4, 1)]
    for _, e in edges.iterrows():
        assert e["length_m"] == pytest.approx(geodesic(1, 2, 3, 4), abs=1e-6)
        assert not e["oneway"]
        start = COORDS[e["from_node"]]
        end = COORDS[e["to_node"]]
        assert e["geometry"].coords[0] == pytest.approx(start)
        assert e["geometry"].coords[-1] == pytest.approx(end)
        assert len(e["geometry"].coords) == 4
        assert e["way_ids"] == [100]
    assert sorted(edges["edge_id"]) == [0, 1]
    row = nodes.set_index("node_id").loc[1]
    assert (row["lon"], row["lat"]) == pytest.approx(COORDS[1])


@pytest.mark.parametrize(
    "tags, expected",
    [
        ({"oneway": "yes"}, [(1, 3)]),
        ({"oneway": "-1"}, [(3, 1)]),
        ({"junction": "roundabout"}, [(1, 3)]),
        ({"highway": "motorway"}, [(1, 3)]),
        ({"highway": "motorway_link"}, [(1, 3)]),
        ({"highway": "motorway", "oneway": "no"}, [(1, 3), (3, 1)]),
        ({"oneway": "reversible"}, []),
        ({"oneway": "alternating"}, []),
        ({}, [(1, 3), (3, 1)]),
    ],
)
def test_direction_follows_oneway_rules(tags, expected):
    rows = [seg(1, 2, **dict(tags)), seg(2, 3, **dict(tags))]
    _, edges = build_graph(frame(rows))

    assert pairs(edges) == expected
    one_directional = len(expected) == 1
    assert list(edges["oneway"]) == [one_directional] * len(expected)


def test_reverse_oneway_geometry_runs_in_travel_direction():
    _, edges = build_graph(frame([seg(1, 2, oneway="-1"), seg(2, 3, oneway="-1")]))

    (geom,) = edges["geometry"]
    assert list(geom.coords) == [COORDS[3], COORDS[2], COORDS[1]]


@pytest.mark.parametrize(
    "tags",
    [
        {"access": "private"},
        {"access": "no"},
        {"motor_vehicle": "no"},
        {"motorcar": "private"},
        {"highway": "bus_stop"},
        {"highway": "footway"},
    ],
)
def test_non_drivable_rows_are_dropped(tags):
    rows = [seg(1, 2), seg(2, 3, way=200, **tags)]
    nodes, edges = build_graph(frame(rows))

    assert pairs(edges) == [(1, 2), (2, 1)]
    assert sorted(nodes["node_id"]) == [1, 2]


def test_parallel_ways_between_same_pair_stay_separate():
    # Way 100 goes 1-2-3 straight, way 200 goes 1-8-3 via a detour.
    # Spurs 1-6 and 3-4 make 1 and 3 real 路口 (otherwise it is an isolated ring).
    rows = [seg(1, 2), seg(2, 3), seg(1, 8, way=200), seg(8, 3, way=200),
            seg(1, 6, way=300), seg(3, 4, way=400)]
    _, edges = build_graph(frame(rows))
    edges = edges[edges["from_node"].isin([1, 3]) & edges["to_node"].isin([1, 3])]

    assert pairs(edges) == [(1, 3), (1, 3), (3, 1), (3, 1)]
    forward = edges[edges["from_node"] == 1].sort_values("length_m")
    assert [w[0] for w in forward["way_ids"]] == [100, 200]
    assert forward["length_m"].iloc[0] == pytest.approx(geodesic(1, 2, 3))
    assert forward["length_m"].iloc[1] == pytest.approx(geodesic(1, 8, 3))


def test_t_junction_node_is_kept():
    # 1-2-3-4-5 along one street, 3-6-7 branching off.
    rows = [seg(1, 2), seg(2, 3), seg(3, 4), seg(4, 5), seg(3, 6, way=200), seg(6, 7, way=200)]
    nodes, edges = build_graph(frame(rows))

    assert sorted(nodes["node_id"]) == [1, 3, 5, 7]
    assert pairs(edges) == [(1, 3), (3, 1), (3, 5), (3, 7), (5, 3), (7, 3)]


def test_merged_edge_collects_way_ids_and_first_name():
    rows = [seg(1, 2, way=100), seg(2, 3, way=200, name="中正路"), seg(3, 4, way=200)]
    _, edges = build_graph(frame(rows))

    forward = edges[edges["from_node"] == 1].iloc[0]
    backward = edges[edges["from_node"] == 4].iloc[0]
    assert forward["way_ids"] == [100, 200]
    assert backward["way_ids"] == [200, 100]
    assert forward["name"] == "中正路"
    assert backward["name"] == "中正路"


def test_oneway_meeting_two_way_of_same_highway_keeps_node():
    rows = [seg(1, 2), seg(2, 3, way=200, oneway="yes")]
    nodes, edges = build_graph(frame(rows))

    assert sorted(nodes["node_id"]) == [1, 2, 3]
    assert pairs(edges) == [(1, 2), (2, 1), (2, 3)]


def test_oneways_flowing_against_each_other_keep_node():
    rows = [seg(1, 2, oneway="yes"), seg(3, 2, way=200, oneway="yes")]
    nodes, _ = build_graph(frame(rows))

    assert 2 in set(nodes["node_id"])


def test_consistent_oneway_chain_merges_across_ways():
    rows = [seg(1, 2, oneway="yes"), seg(3, 2, way=200, oneway="-1")]
    nodes, edges = build_graph(frame(rows))

    assert sorted(nodes["node_id"]) == [1, 3]
    assert pairs(edges) == [(1, 3)]


def test_highway_change_keeps_node():
    rows = [seg(1, 2, highway="primary"), seg(2, 3, way=200, highway="secondary")]
    nodes, edges = build_graph(frame(rows))

    assert sorted(nodes["node_id"]) == [1, 2, 3]
    assert set(edges["highway"]) == {"primary", "secondary"}


def test_isolated_ring_uses_smallest_node_id():
    rows = [seg(3, 6), seg(6, 8), seg(8, 2), seg(2, 3)]
    nodes, edges = build_graph(frame(rows))

    assert list(nodes["node_id"]) == [2]
    assert pairs(edges) == [(2, 2), (2, 2)]
    for _, e in edges.iterrows():
        assert e["length_m"] == pytest.approx(geodesic(2, 3, 6, 8, 2))
        assert e["geometry"].coords[0] == pytest.approx(COORDS[2])
        assert e["geometry"].coords[-1] == pytest.approx(COORDS[2])
        assert len(e["geometry"].coords) == 5


def test_isolated_oneway_roundabout_is_one_loop_in_travel_direction():
    rows = [
        seg(3, 6, junction="roundabout"),
        seg(6, 8, junction="roundabout"),
        seg(8, 2, junction="roundabout"),
        seg(2, 3, junction="roundabout"),
    ]
    _, edges = build_graph(frame(rows))

    (geom,) = edges["geometry"]
    assert list(geom.coords) == [COORDS[2], COORDS[3], COORDS[6], COORDS[8], COORDS[2]]


def test_ring_attached_at_one_junction_is_a_self_loop():
    # Spur 1-2, then loop 2-3-6-8-2.
    rows = [seg(1, 2, way=200), seg(2, 3), seg(3, 6), seg(6, 8), seg(8, 2)]
    nodes, edges = build_graph(frame(rows))

    assert sorted(nodes["node_id"]) == [1, 2]
    assert pairs(edges) == [(1, 2), (2, 1), (2, 2), (2, 2)]


def test_length_is_geodesic_metres_not_degrees():
    coords = {1: (121.0, 25.0), 2: (121.0, 25.001)}
    _, edges = build_graph(frame([seg(1, 2)], coords=coords))

    expected = GEOD.inv(121.0, 25.0, 121.0, 25.001)[2]
    assert expected == pytest.approx(110.7, abs=0.5)
    assert all(math.isclose(x, expected, abs_tol=0.5) for x in edges["length_m"])


def test_edge_ids_are_deterministic_and_sorted():
    rows = [seg(1, 2), seg(2, 3), seg(3, 4), seg(4, 5), seg(3, 6, way=200), seg(6, 7, way=200)]
    _, first = build_graph(frame(rows))
    _, second = build_graph(frame(list(reversed(rows))))

    assert list(first["edge_id"]) == list(range(len(first)))
    key = ["from_node", "to_node", "length_m"]
    assert first[key].equals(second[key])


@pytest.mark.parametrize("service", ["parking_aisle", "drive-through"])
def test_parking_and_drive_through_service_roads_are_dropped(service):
    rows = [seg(1, 2), seg(2, 3, way=200, highway="service", service=service)]
    _, edges = build_graph(frame(rows))

    assert pairs(edges) == [(1, 2), (2, 1)]


def test_plain_and_other_service_roads_are_kept():
    rows = [seg(1, 2, highway="service"), seg(2, 3, way=200, highway="service", service="alley")]
    _, edges = build_graph(frame(rows))

    assert pairs(edges) == [(1, 3), (3, 1)]


# --- prune_to_strong_cores -------------------------------------------------------------


def graph(arcs, coords=None):
    """Hand-made graph in build_graph's output schema; arcs are (from, to) or (from, to, len)."""
    rows = []
    for arc in arcs:
        u, v, length = (*arc, 1.0) if len(arc) == 2 else arc
        rows.append(
            {
                "from_node": u, "to_node": v, "length_m": float(length), "oneway": False,
                "highway": "residential", "name": None, "way_ids": [100 + u],
                "geometry": LineString([(121 + u / 1000, 25.0), (121 + v / 1000, 25.001)]),
            }
        )
    edges = gpd.GeoDataFrame(rows, geometry="geometry", crs="EPSG:4326")
    edges.insert(0, "edge_id", range(len(edges)))
    ids = sorted(set(edges["from_node"]) | set(edges["to_node"]))
    nodes = pd.DataFrame({"node_id": ids, "lon": [121 + i / 1000 for i in ids],
                          "lat": [25.0] * len(ids)})
    return nodes, edges


def two_way(*pairs_):
    return [arc for u, v in pairs_ for arc in ((u, v), (v, u))]


GRID = two_way((1, 2), (2, 3), (3, 4), (4, 1), (2, 5), (5, 6), (6, 3))


def test_oneway_spur_with_no_way_back_is_pruned():
    nodes, edges = prune_to_strong_cores(*graph(GRID + [(3, 7), (7, 8)]))

    assert sorted(nodes["node_id"]) == [1, 2, 3, 4, 5, 6]
    assert pairs(edges) == sorted(GRID)


def test_source_trap_with_only_outgoing_edges_is_pruned():
    nodes, edges = prune_to_strong_cores(*graph(GRID + [(9, 1), (9, 4)]))

    assert 9 not in set(nodes["node_id"])
    assert pairs(edges) == sorted(GRID)


def test_each_island_keeps_its_own_largest_strong_core():
    island = two_way((20, 21), (21, 22)) + [(22, 23)]
    nodes, edges = prune_to_strong_cores(*graph(GRID + island))

    assert sorted(nodes["node_id"]) == [1, 2, 3, 4, 5, 6, 20, 21, 22]
    assert pairs(edges) == sorted(GRID + two_way((20, 21), (21, 22)))


def test_equal_sized_strong_cores_tie_break_to_smallest_node_id():
    # Two 2-node cores joined one way: {30, 31} -> {10, 11}. Keep the one holding 10.
    arcs = two_way((30, 31), (10, 11)) + [(31, 10)]
    nodes, _ = prune_to_strong_cores(*graph(arcs))

    assert sorted(nodes["node_id"]) == [10, 11]


def test_pruned_graph_is_strongly_connected_per_island_with_dense_edge_ids():
    arcs = (GRID + [(3, 7), (7, 8), (9, 1), (9, 4), (6, 9)]
            + two_way((20, 21), (21, 22)) + [(22, 23), (24, 20)] + [(40, 40)])
    nodes, edges = prune_to_strong_cores(*graph(arcs))

    assert list(edges["edge_id"]) == list(range(len(edges)))
    assert list(nodes["node_id"]) == sorted(nodes["node_id"])
    assert set(nodes["node_id"]) == set(edges["from_node"]) | set(edges["to_node"])
    g = nx.MultiDiGraph(list(zip(edges["from_node"], edges["to_node"])))
    weak = list(nx.weakly_connected_components(g))
    assert len(weak) == 3
    for comp in weak:
        assert nx.is_strongly_connected(g.subgraph(comp))


def test_pruned_edges_are_renumbered_in_build_graph_order():
    arcs = [(2, 1, 5.0), (1, 2, 9.0), (1, 2, 3.0), (2, 1, 1.0), (1, 3)]
    _, edges = prune_to_strong_cores(*graph(arcs))

    assert list(edges["edge_id"]) == [0, 1, 2, 3]
    assert list(zip(edges["from_node"], edges["to_node"], edges["length_m"])) == [
        (1, 2, 3.0), (1, 2, 9.0), (2, 1, 1.0), (2, 1, 5.0)
    ]
    assert list(edges.columns) == list(graph(arcs)[1].columns)
