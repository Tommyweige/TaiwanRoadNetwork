"""Dijkstra behaviour through the public ShortestPathAlgorithm interface."""

import random

import networkx as nx
import numpy as np
import pytest
from app.algorithms.dijkstra import Dijkstra
from app.algorithms.trace import NO_NODE

A, B, C, D = 1, 2, 3, 4


def undirected(edges):
    """Build an adjacency mapping; each undirected edge becomes two directed ones.

    Edge ids are assigned in order: the i-th undirected edge gives 2i (u->v)
    and 2i+1 (v->u).
    """
    adjacency = {}
    edge_id = 0
    for u, v, length in edges:
        for a, b in ((u, v), (v, u)):
            adjacency.setdefault(a, []).append((edge_id, b, length))
            edge_id += 1
    return adjacency


def spec_graph():
    return undirected([(A, B, 100), (A, C, 300), (B, C, 100), (B, D, 200), (C, D, 100)])


def test_spec_graph_shortest_path_with_deterministic_tie_break():
    # A->B->D and A->B->C->D are both 300 m. D is first reached from B
    # (settled before C) and C->D only ties, so the first-found predecessor stays.
    result = Dijkstra().run(spec_graph(), A, D)
    nodes, edges, total = result.path(D)
    assert total == 300
    assert nodes == [A, B, D]
    assert edges == [0, 6]  # A->B, B->D
    assert result.settled_order == [A, B, C, D]


def test_metadata_describes_dijkstra():
    meta = Dijkstra().get_metadata()
    assert meta["name"] == "dijkstra"
    assert meta["supports_negative_weights"] is False
    assert meta["single_source_all_targets"] is True
    assert meta["description"]


def test_source_equal_to_target():
    result, trace = Dijkstra().generate_trace(spec_graph(), A, A)
    assert result.settled_order == [A]
    assert result.explored_edges == 0
    assert trace.events(len(trace) - 1, 1)[0]["nodes"] == [A]


def test_one_way_edge_cannot_be_driven_backwards():
    X, Y = 10, 20
    result = Dijkstra().run({X: [(0, Y, 50.0)], Y: []}, Y)
    assert X not in result.dist
    assert result.path(X) is None
    assert result.path(Y) == ([Y], [], 0.0)


def test_parallel_edges_use_the_shorter_one():
    X, Y = 10, 20
    result = Dijkstra().run({X: [(7, Y, 50.0), (8, Y, 30.0)]}, X)
    assert result.dist[Y] == 30.0
    assert result.path(Y) == ([X, Y], [8], 30.0)


def test_negative_edge_length_is_rejected():
    with pytest.raises(ValueError):
        Dijkstra().run({1: [(0, 2, 5.0)], 2: [(1, 3, -1.0)]}, 1)


def test_unknown_source_is_rejected():
    with pytest.raises(ValueError):
        Dijkstra().run({1: [(0, 2, 5.0)]}, 99)


def random_multigraph(seed, n_nodes=40, n_edges=160):
    """Directed multigraph with one-way edges, parallel edges and negative node ids."""
    rng = random.Random(seed)
    nodes = list(range(-5, n_nodes - 5))
    adjacency = {u: [] for u in nodes}
    graph = nx.MultiDiGraph()
    graph.add_nodes_from(nodes)
    for edge_id in range(n_edges):
        u, v = rng.choice(nodes), rng.choice(nodes)
        length = round(rng.uniform(0.0, 500.0), 3)
        adjacency[u].append((edge_id, v, length))
        graph.add_edge(u, v, key=edge_id, length=length)
        if rng.random() < 0.15:  # parallel edge
            adjacency[u].append((edge_id + 10_000, v, length + rng.uniform(-50, 50) % 50))
            graph.add_edge(u, v, key=edge_id + 10_000, length=adjacency[u][-1][2])
    return adjacency, graph, nodes


@pytest.mark.parametrize("seed", range(25))
def test_distances_match_networkx(seed):
    adjacency, graph, nodes = random_multigraph(seed)
    source = nodes[seed % len(nodes)]
    expected = nx.single_source_dijkstra_path_length(graph, source, weight="length")
    result = Dijkstra().run(adjacency, source)
    assert set(result.dist) == set(expected)
    for node, distance in expected.items():
        assert result.dist[node] == pytest.approx(distance, abs=1e-9)
    # every reconstructed path really has the reported length
    lengths = {e: w for u in adjacency for e, _, w in adjacency[u]}
    for node in result.dist:
        _, edges, total = result.path(node)
        assert sum(lengths[e] for e in edges) == pytest.approx(total, abs=1e-9)


# --- trace -----------------------------------------------------------------


def all_events(trace):
    return trace.events(0, len(trace))


def test_trace_matches_run_result():
    graph = spec_graph()
    plain = Dijkstra().run(graph, A)
    traced, trace = Dijkstra().generate_trace(graph, A, friend_id="amy")
    assert traced.dist == plain.dist
    assert traced.pred == plain.pred
    assert traced.settled_order == plain.settled_order
    assert trace.friend_id == "amy"
    assert all(e["friend_id"] == "amy" for e in all_events(trace))


def test_trace_spec_graph_event_sequence():
    _, trace = Dijkstra().generate_trace(spec_graph(), A, D)
    events = all_events(trace)
    head = [(e["type"], e.get("node_id"), e["step"]) for e in events[:5]]
    assert head == [
        ("INIT", A, 0),
        ("QUEUE_PUSH", A, 0),
        ("QUEUE_POP", A, 1),
        ("NODE_SETTLED", A, 1),
        ("EDGE_RELAX", None, 1),
    ]
    assert events[1]["distance"] == 0 and events[1]["queue_size"] == 1
    assert events[4] == {
        "seq": 4, "step": 1, "type": "EDGE_RELAX", "friend_id": None,
        "from_node": A, "to_node": B, "edge_id": 0, "edge_length": 100,
        "old_distance": None, "candidate_distance": 100, "updated": True,
    }
    assert events[5] == {
        "seq": 5, "step": 1, "type": "DISTANCE_UPDATED", "friend_id": None,
        "node_id": B, "old_distance": None, "new_distance": 100, "predecessor": A,
    }
    assert events[6]["type"] == "QUEUE_PUSH" and events[6]["node_id"] == B
    assert events[6]["distance"] == 100
    # C->D ties B->D at 300: checked but not updated
    tie = [e for e in events if e["type"] == "EDGE_RELAX"
           and e["from_node"] == C and e["to_node"] == D]
    assert tie[0]["old_distance"] == 300 and tie[0]["updated"] is False
    assert [e["type"] for e in events[-2:]] == ["FINISHED", "PATH_RECONSTRUCTED"]
    assert events[-2]["final_distance"] == 300
    assert events[-1]["nodes"] == [A, B, D] and events[-1]["total_distance"] == 300
    assert [e["seq"] for e in events] == list(range(len(trace)))


def check_trace_invariants(result, trace):
    events = all_events(trace)
    by_type = {}
    for e in events:
        by_type.setdefault(e["type"], []).append(e)
    assert events[0]["type"] == "INIT"
    assert len(by_type.get("NODE_SETTLED", [])) == result.visited_nodes
    assert len(by_type.get("EDGE_RELAX", [])) == result.explored_edges
    assert len(by_type["FINISHED"]) == 1
    finished = by_type["FINISHED"][0]
    assert finished["visited_nodes"] == result.visited_nodes
    assert finished["explored_edges"] == result.explored_edges
    # every NODE_SETTLED directly follows its QUEUE_POP in the same step
    for i, e in enumerate(events):
        if e["type"] == "NODE_SETTLED":
            popped = events[i - 1]
            assert popped["type"] == "QUEUE_POP"
            assert popped["node_id"] == e["node_id"]
            assert popped["step"] == e["step"]
            assert popped["distance"] == e["final_distance"]
    assert [e["node_id"] for e in by_type["NODE_SETTLED"]] == result.settled_order
    # replaying DISTANCE_UPDATED reproduces dist and pred of the settled nodes
    dist = {result.source: 0.0}
    pred = {}
    for e in by_type.get("DISTANCE_UPDATED", []):
        dist[e["node_id"]] = e["new_distance"]
        pred[e["node_id"]] = e["predecessor"]
    for node, distance in result.dist.items():
        assert dist[node] == distance
    assert {n: pred[n] for n in result.dist if n != result.source} == {
        n: p for n, (p, _) in result.pred.items()
    }
    # steps are non-decreasing; step_count equals non-stale pops
    steps = [e["step"] for e in events]
    assert steps == sorted(steps)
    assert trace.step_count == len(by_type["QUEUE_POP"]) == result.visited_nodes
    # step_range covers exactly the events of those steps
    for lo, hi in [(0, 0), (1, 1), (0, trace.step_count), (2, 3)]:
        start, stop = trace.step_range(lo, hi)
        expected = [e["seq"] for e in events if lo <= e["step"] <= hi]
        assert expected == list(range(start, stop))


@pytest.mark.parametrize("seed", range(5))
def test_trace_invariants_on_random_graphs(seed):
    adjacency, _, nodes = random_multigraph(seed)
    result, trace = Dijkstra().generate_trace(adjacency, nodes[0])
    check_trace_invariants(result, trace)
    plain = Dijkstra().run(adjacency, nodes[0])
    assert (plain.dist, plain.pred, plain.settled_order) == (
        result.dist, result.pred, result.settled_order
    )


def test_trace_invariants_on_spec_graph():
    check_trace_invariants(*Dijkstra().generate_trace(spec_graph(), A))


def test_events_paging_concatenates_to_full_list():
    adjacency, _, nodes = random_multigraph(3)
    _, trace = Dijkstra().generate_trace(adjacency, nodes[0])
    full = all_events(trace)
    paged = []
    for offset in range(0, len(trace) + 7, 7):
        paged.extend(trace.events(offset, 7))
    assert paged == full
    assert trace.events(len(trace), 10) == []


def test_target_early_stop():
    adjacency, _, nodes = random_multigraph(11)
    full = Dijkstra().run(adjacency, nodes[0])
    target = full.settled_order[len(full.settled_order) // 2]
    early, trace = Dijkstra().generate_trace(adjacency, nodes[0], target)
    assert early.visited_nodes <= full.visited_nodes
    assert early.settled_order[-1] == target
    assert early.dist[target] == full.dist[target]
    check_trace_invariants(early, trace)
    last = trace.events(len(trace) - 1, 1)[0]
    assert last["type"] == "PATH_RECONSTRUCTED"
    assert last["nodes"] == early.path(target)[0]
    assert last["total_distance"] == early.dist[target]


def test_unreachable_target_has_no_path_event():
    result, trace = Dijkstra().generate_trace({1: [(0, 2, 1.0)], 3: []}, 1, 3)
    events = all_events(trace)
    assert events[-1]["type"] == "FINISHED"
    assert events[-1]["final_distance"] is None
    assert result.path(3) is None


def test_trace_rejects_negative_edge():
    with pytest.raises(ValueError):
        Dijkstra().generate_trace({1: [(0, 2, -5.0)]}, 1)


# --- trace columns -----------------------------------------------------------

EVENT_TYPES = [
    "INIT",
    "QUEUE_PUSH",
    "QUEUE_POP",
    "NODE_SETTLED",
    "EDGE_RELAX",
    "DISTANCE_UPDATED",
    "FINISHED",
    "PATH_RECONSTRUCTED",
]
COLUMNAR_TYPES = ["QUEUE_PUSH", "QUEUE_POP", "NODE_SETTLED", "EDGE_RELAX", "DISTANCE_UPDATED"]


def _as_event_value(value):
    """A raw column value in the form ``events()`` serialises it."""
    if isinstance(value, np.bool_):
        return bool(value)
    if isinstance(value, np.floating):
        return None if value == float("inf") else float(value)
    value = int(value)
    return None if value == NO_NODE else value


@pytest.mark.parametrize("etype", EVENT_TYPES)
def test_trace_columns_match_events_field_by_field(etype):
    _, trace = Dijkstra().generate_trace(spec_graph(), A, D)
    expected = [e for e in all_events(trace) if e["type"] == etype]
    assert expected, etype

    cols = trace.columns(etype)
    assert {"seq", "step"} <= cols.keys()
    for name, col in cols.items():
        assert isinstance(col, np.ndarray)
        assert len(col) == len(expected), name
    for i, event in enumerate(expected):
        for name, col in cols.items():
            assert _as_event_value(col[i]) == event[name], (etype, i, name)


@pytest.mark.parametrize("etype", COLUMNAR_TYPES)
def test_trace_columns_cover_every_payload_field(etype):
    _, trace = Dijkstra().generate_trace(spec_graph(), A, D)
    event = next(e for e in all_events(trace) if e["type"] == etype)
    assert trace.columns(etype).keys() == event.keys() - {"type", "friend_id"}


def test_trace_columns_are_read_only():
    _, trace = Dijkstra().generate_trace(spec_graph(), A, D)
    for etype in EVENT_TYPES:
        for name, col in trace.columns(etype).items():
            assert not col.flags.writeable, (etype, name)
            with pytest.raises(ValueError):
                col[...] = 0
    assert trace.columns("NODE_SETTLED")["node_id"].tolist() == [A, B, C, D]


def test_trace_columns_unknown_type_is_rejected():
    _, trace = Dijkstra().generate_trace(spec_graph(), A, D)
    with pytest.raises(ValueError):
        trace.columns("NOT_A_TYPE")
