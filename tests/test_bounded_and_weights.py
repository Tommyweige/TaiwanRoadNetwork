"""Tests for bounded meeting-point Dijkstra and travel-time edge weights."""

from __future__ import annotations

import numpy as np
import pytest
from app.algorithms.fast import SearchGraph, search, search_meeting_bounded
from app.algorithms.weights import (
    CAR_ROUTE_DEFAULT_KMH,
    CAR_ROUTE_SPEED_KMH,
    SCOOTER_ROUTE_DEFAULT_KMH,
    SCOOTER_ROUTE_SPEED_KMH,
    route_speed_kmh,
    route_speeds_array,
    scooter_graph_view,
    weighted_graph_view,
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


def test_route_speed_tables_and_weighted_views() -> None:
    assert set(CAR_ROUTE_SPEED_KMH) == set(SCOOTER_ROUTE_SPEED_KMH)
    assert route_speed_kmh("motorway", "car") > route_speed_kmh("trunk", "car")
    assert route_speed_kmh("trunk", "car") > route_speed_kmh("primary", "car")
    assert route_speed_kmh("primary", "car") > route_speed_kmh("secondary", "car")
    assert route_speed_kmh("secondary", "car") > route_speed_kmh("residential", "car")
    assert route_speed_kmh("residential", "car") > route_speed_kmh("service", "car")
    assert route_speed_kmh("unknown_type", "car") == CAR_ROUTE_DEFAULT_KMH
    assert route_speed_kmh(None, "car") == CAR_ROUTE_DEFAULT_KMH
    assert route_speed_kmh("motorway", "scooter") == pytest.approx(45.0)
    assert route_speed_kmh("unknown_type", "scooter") == SCOOTER_ROUTE_DEFAULT_KMH
    assert route_speed_kmh(None, "scooter") == SCOOTER_ROUTE_DEFAULT_KMH

    car_speeds = route_speeds_array(["service", "motorway"], "car")
    np.testing.assert_allclose(car_speeds, [12.0, 95.0])
    scooter_speeds = route_speeds_array(["service", "motorway"], "scooter")
    np.testing.assert_allclose(scooter_speeds, [14.0, 45.0])

    # Weighted graph route choice flips from short service road to faster motorway.
    g = SearchGraph.build(
        np.array([1, 2, 3], dtype=np.int64),
        np.array([0, 1, 2], dtype=np.int64),
        np.array([0, 0, 1], dtype=np.int64),
        np.array([2, 1, 2], dtype=np.int64),
        np.array([1000.0, 1000.0, 1000.0], dtype=np.float64),
    )
    lengths = np.array([1000.0, 1000.0, 1000.0], dtype=np.float64)
    car_times = lengths / (route_speeds_array(["service", "motorway", "motorway"], "car") / 3.6)
    tg = weighted_graph_view(g, car_times)
    by_dist = search(g, 0, 2).path(3)
    by_time = search(tg, 0, 2).path(3)
    assert by_dist is not None and by_dist[0] == [1, 3]
    assert by_time is not None and by_time[0] == [1, 2, 3]
    assert by_time[2] == pytest.approx(2000.0 / (95.0 / 3.6))

    # Scooter mask blocks the motorway edges, forcing the service road.
    scooter_tg = scooter_graph_view(tg, np.array([True, False, False]))
    by_scooter = search(scooter_tg, 0, 2).path(3)
    assert by_scooter is not None and by_scooter[0] == [1, 3]
    assert by_scooter[2] == pytest.approx(1000.0 / (12.0 / 3.6))
