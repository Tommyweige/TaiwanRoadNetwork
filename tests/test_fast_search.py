"""The compiled search must match the reference ``Dijkstra`` exactly, not just in distance."""

import random

import numpy as np
import pytest
from app.algorithms.dijkstra import Dijkstra
from app.algorithms.fast import SearchGraph, search


def _random_graph(rng: random.Random):
    """Adjacency with integer-ish lengths (many ties), parallel edges, virtual ids, islands."""
    n_real = rng.randint(2, 40)
    n_virtual = rng.randint(0, 3)
    real = sorted(rng.sample(range(1, 10_000), n_real))
    virtual = [-(i + 1) for i in range(n_virtual)]
    ids = real + virtual  # real ascending, then -1, -2, ... (the service's node order)
    edges = []
    for eid in range(rng.randint(0, 4 * len(ids))):
        u, v = rng.choice(ids), rng.choice(ids)
        length = float(rng.choice([0, 1, 1, 2, 3, 2.5, rng.random() * 5]))
        edges.append((eid * rng.randint(1, 3) + eid, u, v, length))
    edges.sort()
    # make edge ids strictly ascending and unique
    edges = [(i * 3 + (e[0] % 3), e[1], e[2], e[3]) for i, e in enumerate(edges)]
    return ids, edges


def _adjacency(ids, edges):
    adj = {n: [] for n in ids}
    for eid, u, v, length in edges:
        adj[u].append((eid, v, length))
    return adj


def _graph(ids, edges):
    pos = {n: i for i, n in enumerate(ids)}
    return SearchGraph.build(
        np.array(ids, dtype=np.int64),
        np.array([e[0] for e in edges], dtype=np.int64),
        np.array([pos[e[1]] for e in edges], dtype=np.int64),
        np.array([pos[e[2]] for e in edges], dtype=np.int64),
        np.array([e[3] for e in edges], dtype=np.float64),
    )


def _discovered(trace):
    push = trace.columns("QUEUE_PUSH")
    nodes, steps = push["node_id"], push["step"]
    _, first = np.unique(nodes, return_index=True)
    first.sort()
    return nodes[first].tolist(), steps[first].tolist()


@pytest.mark.parametrize("seed", range(300))
def test_matches_reference_dijkstra(seed):
    rng = random.Random(seed)
    ids, edges = _random_graph(rng)
    adj = _adjacency(ids, edges)
    g = _graph(ids, edges)
    source = rng.choice(ids)
    target = rng.choice([None, rng.choice(ids)])

    ref, trace = Dijkstra().generate_trace(adj, source, target=target)
    got = search(g, ids.index(source), ids.index(target) if target is not None else -1)

    assert got.settled_order == ref.settled_order
    assert got.settle_dist.tolist() == [ref.dist[n] for n in ref.settled_order]
    assert got.dist == ref.dist
    assert got.pred == ref.pred
    assert got.visited_nodes == ref.visited_nodes
    assert got.explored_edges == ref.explored_edges
    assert got.metadata == ref.metadata
    assert got.step_count == trace.step_count

    settled = trace.columns("NODE_SETTLED")
    assert settled["step"].tolist() == list(range(1, got.visited_nodes + 1))
    nodes, steps = _discovered(trace)
    assert g.node_ids[got.discover_pos].tolist() == nodes
    assert got.discover_step.tolist() == steps

    for node in ids:
        assert got.path(node) == ref.path(node)
    pred_edges = got.pred_edge_ids().tolist()
    assert pred_edges == [ref.pred[n][1] if n in ref.pred else -1 for n in ref.settled_order]


def test_rejects_unsorted_edge_ids():
    with pytest.raises(ValueError):
        SearchGraph.build(np.array([1, 2]), np.array([5, 3]), np.array([0, 1]),
                          np.array([1, 0]), np.array([1.0, 1.0]))


def derive_discovery(settle_pos, indptr_from, to_by_edge):
    """The client's rule (frontend api/bundle.ts): expand every settled node but the last,
    in settle order, scanning out-edges in edge order; each first-seen node is discovered
    at that node's step. Needs no distances."""
    seen = {int(settle_pos[0])} if len(settle_pos) else set()
    nodes = [int(settle_pos[0])] if len(settle_pos) else []
    steps = [0] if len(settle_pos) else []
    for k in range(len(settle_pos) - 1):
        u = int(settle_pos[k])
        for e in indptr_from[u]:
            v = int(to_by_edge[e])
            if v not in seen:
                seen.add(v)
                nodes.append(v)
                steps.append(k + 1)
    return nodes, steps


@pytest.mark.parametrize("seed", range(300))
def test_discovery_order_follows_from_settle_order_and_edges(seed):
    rng = random.Random(seed)
    ids, edges = _random_graph(rng)
    g = _graph(ids, edges)
    source = rng.choice(ids)
    target = rng.choice([None, rng.choice(ids)])
    got = search(g, ids.index(source), ids.index(target) if target is not None else -1)
    out_edges = {p: [] for p in range(len(ids))}
    to_by_edge = []
    for k, (_eid, u, v, _len) in enumerate(edges):
        out_edges[ids.index(u)].append(k)
        to_by_edge.append(ids.index(v))
    nodes, steps = derive_discovery(got.settle_pos, out_edges, to_by_edge)
    assert nodes == got.discover_pos.tolist()
    assert steps == got.discover_step.tolist()
