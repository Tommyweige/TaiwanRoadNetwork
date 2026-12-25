"""Tests for bounded meeting-point Dijkstra and travel-time edge weights."""

from __future__ import annotations

import numpy as np
import pytest
from app.algorithms.fast import SearchGraph, search, search_meeting_bounded
from app.algorithms.weights import (
    DEFAULT_SPEED_KMH,
    edge_travel_time_s,
    edge_travel_time_scalar_s,
    speed_kmh_for_highway,
    travel_time_graph,
)
from app.optimization.meeting_point import UnreachableFriendsError, meeting_from_results


def _random_graph(rng: np.random.Generator, n: int, extra_edges: int) -> SearchGraph:
    # Include a virtual negative node id at position 0 to verify tie-breaking & filtering.
    node_ids = np.array([-10] + list(range(1, n)), dtype=np.int64)
    u_list: list[int] = []
    v_list: list[int] = []
    w_list: list[float] = []
    # Base ring ensures strong connectivity on most nodes.
    for i in range(n):
        u_list.append(i)
        v_list.append((i + 1) % n)
        w_list.append(float(rng.integers(1, 6)))
    for _ in range(extra_edges):
        u = int(rng.integers(0, n))
        v = int(rng.integers(0, n))
        if u != v:
            u_list.append(u)
            v_list.append(v)
            w_list.append(float(rng.integers(1, 8)))
    edge_ids = np.arange(len(u_list), dtype=np.int64)
    return SearchGraph.build(
        node_ids,
        edge_ids,
        np.array(u_list, dtype=np.int64),
        np.array(v_list, dtype=np.int64),
        np.array(w_list, dtype=np.float64),
    )


@pytest.mark.parametrize("objective", ["minimax", "min_sum"])
def test_search_meeting_bounded_matches_full_dijkstra(objective: str) -> None:
    rng = np.random.default_rng(20261220)
    for _ in range(60):
        n = int(rng.integers(6, 22))
        k = int(rng.integers(2, 5))
        g = _random_graph(rng, n, extra_edges=n * 2)
        sources_pos = rng.choice(n, size=k, replace=False).tolist()
        friend_ids = [f"f{i}" for i in range(k)]

        full_results = {fid: search(g, pos) for fid, pos in zip(friend_ids, sources_pos)}
        src_map = {fid: int(g.node_ids[pos]) for fid, pos in zip(friend_ids, sources_pos)}
        try:
            ref = meeting_from_results(src_map, full_results, objective=objective)
        except UnreachableFriendsError:
            assert search_meeting_bounded(g, sources_pos, objective=objective) is None
            continue

        got = search_meeting_bounded(g, sources_pos, objective=objective)
        assert got is not None
        node_id, total_d, max_d, _pops, _total_pops = got
        assert node_id == ref.meeting_node
        assert total_d == pytest.approx(ref.total_distance_m)
        assert max_d == pytest.approx(ref.max_distance_m)


def test_search_meeting_bounded_prunes_far_nodes_on_line_graph() -> None:
    # 100-node bidirectional line; friends at 48 and 52 meet at 50 without touching ends.
    n = 100
    node_ids = np.arange(1, n + 1, dtype=np.int64)
    u, v, w = [], [], []
    for i in range(n - 1):
        u.extend([i, i + 1])
        v.extend([i + 1, i])
        w.extend([10.0, 10.0])
    g = SearchGraph.build(
        node_ids,
        np.arange(len(u), dtype=np.int64),
        np.array(u, dtype=np.int64),
        np.array(v, dtype=np.int64),
        np.array(w, dtype=np.float64),
    )

    full_pops = sum(search(g, s).visited_nodes for s in (47, 51))
    assert full_pops == 200

    for objective in ("minimax", "min_sum"):
        res = search_meeting_bounded(g, [47, 51], objective=objective)
        assert res is not None
        node_id, total_d, max_d, _pops, total_pops = res
        assert node_id == 50
        assert total_d == pytest.approx(40.0)
        assert max_d == pytest.approx(20.0)
        assert total_pops < full_pops / 4


def test_search_meeting_bounded_returns_none_when_disconnected() -> None:
    node_ids = np.array([1, 2, 3, 4], dtype=np.int64)
    g = SearchGraph.build(
        node_ids,
        np.array([0, 1], dtype=np.int64),
        np.array([0, 2], dtype=np.int64),
        np.array([1, 3], dtype=np.int64),
        np.array([5.0, 5.0], dtype=np.float64),
    )
    assert search_meeting_bounded(g, [0, 2], objective="minimax") is None
    assert search_meeting_bounded(g, [0, 2], objective="min_sum") is None


def test_highway_speeds_and_travel_time_graph() -> None:
    assert speed_kmh_for_highway("motorway") > speed_kmh_for_highway("trunk")
    assert speed_kmh_for_highway("trunk") > speed_kmh_for_highway("primary")
    assert speed_kmh_for_highway("primary") > speed_kmh_for_highway("secondary")
    assert speed_kmh_for_highway("secondary") > speed_kmh_for_highway("residential")
    assert speed_kmh_for_highway("residential") > speed_kmh_for_highway("service")
    assert speed_kmh_for_highway("unknown_type") == DEFAULT_SPEED_KMH
    assert speed_kmh_for_highway(None) == DEFAULT_SPEED_KMH

    # 1000m local service road (20 km/h -> 180s) vs 2000m motorway (90 km/h -> 80s).
    assert edge_travel_time_scalar_s(1000.0, "service") == pytest.approx(180.0)
    assert edge_travel_time_scalar_s(2000.0, "motorway") == pytest.approx(80.0)
    arr = edge_travel_time_s([1000.0, 2000.0], ["service", "motorway"])
    np.testing.assert_allclose(arr, [180.0, 80.0])

    # Graph route choice flips from short service road to faster motorway.
    g = SearchGraph.build(
        np.array([1, 2, 3], dtype=np.int64),
        np.array([0, 1, 2], dtype=np.int64),
        np.array([0, 0, 1], dtype=np.int64),
        np.array([2, 1, 2], dtype=np.int64),
        np.array([1000.0, 1000.0, 1000.0], dtype=np.float64),
    )
    tg = travel_time_graph(g, ["service", "motorway", "motorway"])
    by_dist = search(g, 0, 2).path(3)
    by_time = search(tg, 0, 2).path(3)
    assert by_dist is not None and by_dist[0] == [1, 3]
    assert by_time is not None and by_time[0] == [1, 2, 3]
    assert by_time[2] == pytest.approx(80.0)
