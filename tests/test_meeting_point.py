"""Meeting-point solver (spec section 7) on small hand-built graphs."""

import networkx as nx
import pytest
from app.algorithms.dijkstra import Dijkstra
from app.optimization.meeting_point import (
    TIE_NOTE,
    UnreachableFriendsError,
    solve_meeting,
)


def two_way(edges):
    adjacency = {}
    edge_id = 0
    for u, v, length in edges:
        for a, b in ((u, v), (v, u)):
            adjacency.setdefault(a, []).append((edge_id, b, length))
            adjacency.setdefault(b, [])
            edge_id += 1
    return adjacency


def one_way(edges, start_id=1000):
    adjacency = {}
    for i, (u, v, length) in enumerate(edges):
        adjacency.setdefault(u, []).append((start_id + i, v, length))
        adjacency.setdefault(v, [])
    return adjacency


def merge(*adjacencies):
    out = {}
    for adjacency in adjacencies:
        for node, edges in adjacency.items():
            out.setdefault(node, []).extend(edges)
    return out


def to_nx(adjacency):
    g = nx.DiGraph()
    g.add_nodes_from(adjacency)
    for u, edges in adjacency.items():
        for _, v, length in edges:
            if not g.has_edge(u, v) or g[u][v]["weight"] > length:
                g.add_edge(u, v, weight=length)
    return g


def three_friend_graph():
    # Hand-checked sums: 1:7, 2:6, 3:7, 4:8, 5:9, 6:10 -> node 2.
    return two_way([(1, 2, 1), (2, 3, 1), (2, 4, 2), (4, 5, 1), (5, 6, 1), (3, 5, 4)])


FRIENDS3 = {"A": 1, "B": 3, "C": 6}


def test_three_friends_distances_match_networkx_and_sum_is_minimal():
    adjacency = three_friend_graph()
    result = solve_meeting(adjacency, FRIENDS3)

    g = to_nx(adjacency)
    expected = {
        fid: nx.single_source_dijkstra_path_length(g, src) for fid, src in FRIENDS3.items()
    }
    for fid in FRIENDS3:
        assert result.results[fid].dist == pytest.approx(expected[fid])

    sums = {v: sum(expected[f][v] for f in FRIENDS3) for v in adjacency}
    assert result.meeting_node == 2
    assert result.total_distance_m == min(sums.values()) == 6
    assert result.max_distance_m == 4
    assert result.objective == "min_sum"
    assert result.candidate_count == 6
    assert result.tie_note == TIE_NOTE == "依規則選出的路口，可能有其他同樣好的路口"


def test_min_sum_and_minimax_pick_different_nodes():
    # node: (dA, dB, dC) -> 1:(0,1,11) 2:(1,0,10) 4:(6,5,5) 3:(11,10,0)
    adjacency = two_way([(1, 2, 1), (2, 4, 5), (4, 3, 5)])
    friends = {"A": 1, "B": 2, "C": 3}

    by_sum = solve_meeting(adjacency, friends, "min_sum")
    assert (by_sum.meeting_node, by_sum.total_distance_m, by_sum.max_distance_m) == (2, 11, 10)

    by_max = solve_meeting(adjacency, friends, "minimax")
    assert (by_max.meeting_node, by_max.total_distance_m, by_max.max_distance_m) == (4, 16, 6)
    assert by_max.objective == "minimax"


def test_min_sum_tie_broken_by_smaller_max():
    # Every node sums to 2; node 9 has max 1, nodes 1 and 2 have max 2.
    adjacency = two_way([(1, 9, 1), (9, 2, 1)])
    result = solve_meeting(adjacency, {"A": 1, "B": 2})
    assert result.meeting_node == 9


def test_minimax_tie_broken_by_smaller_sum_then_node_id():
    # node: (dA, dB) -> 1:(1,2) 5:(0,2) 6:(2,0); every max is 2.
    adjacency = two_way([(5, 1, 1), (6, 1, 2), (5, 6, 2)])
    friends = {"A": 5, "B": 6}
    # Node 1 has the smallest id but a larger sum; 5 and 6 tie fully -> 5.
    assert solve_meeting(adjacency, friends, "minimax").meeting_node == 5
    # min_sum: 5 and 6 tie on sum and max -> smaller id.
    assert solve_meeting(adjacency, friends, "min_sum").meeting_node == 5


def test_one_way_edges_respect_direction():
    # A=1, B=2 joined two-way by 10 m. Node 3 only has outgoing edges (would be
    # best if direction were ignored). Node 4 is reached 1->4->2 only.
    adjacency = merge(
        two_way([(1, 2, 10)]),
        one_way([(3, 1, 1), (3, 2, 1), (1, 4, 1), (4, 2, 1)]),
    )
    result = solve_meeting(adjacency, {"A": 1, "B": 2})

    g = to_nx(adjacency)
    for fid, src in {"A": 1, "B": 2}.items():
        assert result.results[fid].dist == pytest.approx(nx.single_source_dijkstra_path_length(g, src))
    assert 3 not in result.results["A"].dist and 3 not in result.results["B"].dist
    assert result.results["B"].dist[4] == 11  # B->1->4, not the reversed 4->2
    assert result.meeting_node == 2
    assert result.total_distance_m == 2
    assert result.candidate_count == 3


def test_node_reached_by_only_one_friend_is_never_chosen():
    # C can drive into the network but nobody can drive to C's node 7, so 7 is
    # not a candidate even though C is there (distance counts friend -> point only).
    adjacency = merge(two_way([(1, 2, 1)]), one_way([(7, 1, 1)]))
    result = solve_meeting(adjacency, {"A": 1, "B": 2, "C": 7})
    assert result.candidate_count == 2
    assert result.meeting_node == 1  # sums: 1 -> 0+1+1, 2 -> 1+0+2


def test_island_friend_is_reported():
    adjacency = merge(two_way([(1, 2, 1), (2, 3, 1)]), two_way([(10, 11, 1)]))
    with pytest.raises(UnreachableFriendsError) as err:
        solve_meeting(adjacency, {"A": 1, "B": 3, "C": 10})
    assert err.value.friend_ids == ["C"]


def test_equal_groups_keep_the_one_with_earliest_friend():
    adjacency = merge(two_way([(1, 2, 1)]), two_way([(10, 11, 1)]))
    with pytest.raises(UnreachableFriendsError) as err:
        solve_meeting(adjacency, {"C": 10, "A": 1, "D": 11, "B": 2})
    assert err.value.friend_ids == ["A", "B"]


def test_larger_group_wins():
    adjacency = merge(two_way([(1, 2, 1), (2, 3, 1)]), two_way([(10, 11, 1)]))
    with pytest.raises(UnreachableFriendsError) as err:
        solve_meeting(adjacency, {"C": 10, "A": 1, "B": 2, "D": 3})
    assert err.value.friend_ids == ["C"]


def test_connected_but_only_negative_nodes_lists_everyone():
    adjacency = two_way([(-1, -2, 5)])
    with pytest.raises(UnreachableFriendsError) as err:
        solve_meeting(adjacency, {"A": -1, "B": -2})
    assert err.value.friend_ids == ["A", "B"]


def test_negative_nodes_never_chosen_and_candidates_filter_respected():
    # -3 sits between the snapped friends but is temporary; 5 is the best real node.
    adjacency = two_way([(-1, -3, 1), (-3, -2, 1), (-1, 5, 3), (5, -2, 3), (-1, 7, 10), (7, -2, 10)])
    friends = {"A": -1, "B": -2}

    result = solve_meeting(adjacency, friends)
    assert result.meeting_node == 5
    assert result.candidate_count == 2

    filtered = solve_meeting(adjacency, friends, candidates={7, -3, 999})
    assert filtered.meeting_node == 7
    assert filtered.candidate_count == 1


def test_routes_and_traces_per_friend():
    adjacency = three_friend_graph()
    result = solve_meeting(adjacency, FRIENDS3)

    assert list(result.per_friend) == list(FRIENDS3)
    for fid, src in FRIENDS3.items():
        route = result.per_friend[fid]
        assert route.source_node == src
        assert route.path_nodes[0] == src
        assert route.path_nodes[-1] == result.meeting_node
        assert len(route.path_edge_ids) == len(route.path_nodes) - 1
        lengths = {
            edge_id: (u, v, length)
            for u, edges in adjacency.items()
            for edge_id, v, length in edges
        }
        walked = 0.0
        for i, edge_id in enumerate(route.path_edge_ids):
            u, v, length = lengths[edge_id]
            assert (u, v) == (route.path_nodes[i], route.path_nodes[i + 1])
            walked += length
        assert walked == pytest.approx(route.distance_m)
    assert sum(r.distance_m for r in result.per_friend.values()) == result.total_distance_m

    assert list(result.traces) == list(FRIENDS3)
    for fid, tr in result.traces.items():
        assert tr.friend_id == fid

    quiet = solve_meeting(adjacency, FRIENDS3, trace=False)
    assert quiet.meeting_node == result.meeting_node
    assert quiet.traces == {}
    assert quiet.per_friend == result.per_friend


def test_friend_at_meeting_node_has_empty_route():
    adjacency = two_way([(1, 9, 1), (9, 2, 1), (9, 3, 1)])
    result = solve_meeting(adjacency, {"A": 1, "B": 2, "C": 9})
    assert result.meeting_node == 9
    route = result.per_friend["C"]
    assert (route.path_nodes, route.path_edge_ids, route.distance_m) == ([9], [], 0)


def test_invalid_inputs():
    adjacency = three_friend_graph()
    with pytest.raises(ValueError):
        solve_meeting(adjacency, {"A": 1})
    with pytest.raises(ValueError):
        solve_meeting(adjacency, FRIENDS3, objective="median")

    class NoAllTargets(Dijkstra):
        def get_metadata(self):
            return {**super().get_metadata(), "single_source_all_targets": False}

    with pytest.raises(ValueError):
        solve_meeting(adjacency, FRIENDS3, algorithm=NoAllTargets())


def test_runs_one_full_search_per_friend_in_order():
    calls = []

    class Spy(Dijkstra):
        def run(self, adjacency, source, target=None):
            calls.append(("run", source, target))
            return super().run(adjacency, source, target)

        def generate_trace(self, adjacency, source, target=None, friend_id=None):
            calls.append(("trace", source, target, friend_id))
            return super().generate_trace(adjacency, source, target, friend_id)

    adjacency = three_friend_graph()
    solve_meeting(adjacency, FRIENDS3, algorithm=Spy())
    assert calls == [("trace", 1, None, "A"), ("trace", 3, None, "B"), ("trace", 6, None, "C")]
    calls.clear()
    solve_meeting(adjacency, FRIENDS3, algorithm=Spy(), trace=False)
    assert calls == [("run", 1, None), ("run", 3, None), ("run", 6, None)]


def test_meeting_from_results_separates_duration_s_from_distance_m():
    from app.optimization.meeting_point import meeting_from_results

    # Edge weights are travel times in seconds; true road lengths are in metres.
    # Node 2 is faster overall (A:10s, B:10s => 20s) even though node 3 is shorter (A:150m, B:150m).
    time_adj = two_way([(1, 2, 10.0), (2, 4, 10.0), (1, 3, 25.0), (3, 4, 25.0)])
    edge_lengths = {
        edge_id: (1000.0 if v == 2 or u == 2 else 150.0)
        for u, edges in time_adj.items()
        for edge_id, v, _ in edges
    }
    dijkstra = Dijkstra()
    results = {
        "A": dijkstra.run(time_adj, 1),
        "B": dijkstra.run(time_adj, 4),
    }

    result = meeting_from_results(
        {"A": 1, "B": 4},
        results,
        objective="min_sum",
        metric="duration_s",
        distance_fn=lambda _fid, eids: sum(edge_lengths[eid] for eid in eids),
    )

    assert result.meeting_node == 2
    assert result.metric == "duration_s"
    assert result.total_duration_s == pytest.approx(20.0)
    assert result.max_duration_s == pytest.approx(10.0)
    assert result.total_distance_m == pytest.approx(2000.0)
    assert result.max_distance_m == pytest.approx(1000.0)
    assert result.per_friend["A"].duration_s == pytest.approx(10.0)
    assert result.per_friend["A"].distance_m == pytest.approx(1000.0)
    assert result.per_friend["B"].duration_s == pytest.approx(10.0)
    assert result.per_friend["B"].distance_m == pytest.approx(1000.0)


def test_meeting_from_results_distance_mode_leaves_duration_none():
    from app.optimization.meeting_point import meeting_from_results

    adj = two_way([(1, 2, 100.0), (2, 3, 200.0)])
    dijkstra = Dijkstra()
    results = {"A": dijkstra.run(adj, 1), "B": dijkstra.run(adj, 3)}
    result = meeting_from_results({"A": 1, "B": 3}, results, objective="min_sum")

    assert result.metric == "distance_m"
    assert result.total_distance_m == pytest.approx(300.0)
    assert result.total_duration_s is None
    assert result.max_duration_s is None
    assert result.per_friend["A"].duration_s is None
