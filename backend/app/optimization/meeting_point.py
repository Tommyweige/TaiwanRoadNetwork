"""Meeting intersection (集合點) over one full Dijkstra per friend (spec section 7).

Each friend gets their own single-source search, so ``d(friend, v)`` is the road
distance from that friend *to* intersection v (no return trip). A multi-source
search is never used: it would only give the distance to the nearest friend.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Literal

import numpy as np

from app.algorithms.base import Adjacency, ShortestPathAlgorithm, ShortestPathResult
from app.algorithms.dijkstra import Dijkstra
from app.algorithms.fast import SearchResult
from app.algorithms.trace import Trace

TIE_NOTE = "依規則選出的路口，可能有其他同樣好的路口"
OBJECTIVES = ("min_sum", "minimax")
METRICS = ("distance_m", "duration_s")
Metric = Literal["distance_m", "duration_s"]


class UnreachableFriendsError(Exception):
    """Some friends cannot drive to (or be reached from) the others."""

    def __init__(self, friend_ids: list[str]) -> None:
        self.friend_ids = friend_ids
        super().__init__(f"friends cut off from the others: {', '.join(friend_ids)}")


@dataclass(frozen=True)
class FriendRoute:
    source_node: int
    distance_m: float
    path_nodes: list[int]
    path_edge_ids: list[int]
    duration_s: float | None = None


@dataclass
class MeetingResult:
    objective: str
    meeting_node: int
    total_distance_m: float
    max_distance_m: float
    per_friend: dict[str, FriendRoute]
    candidate_count: int
    traces: dict[str, Trace] = field(default_factory=dict)
    results: dict[str, ShortestPathResult] = field(default_factory=dict)
    tie_note: str = TIE_NOTE
    total_duration_s: float | None = None
    max_duration_s: float | None = None
    metric: Metric = "distance_m"


def solve_meeting(
    adjacency: Adjacency,
    friend_sources: Mapping[str, int],
    objective: str = "min_sum",
    candidates: set[int] | None = None,
    algorithm: ShortestPathAlgorithm | None = None,
    trace: bool = True,
    metric: Metric = "distance_m",
    distance_fn: Callable[[str, list[int]], float] | None = None,
) -> MeetingResult:
    """Pick exactly one meeting intersection for ``friend_sources`` (friend id -> node).

    ``min_sum`` minimises the total search metric (ties: smaller max, then smaller
    node id); ``minimax`` minimises the largest search metric (ties: smaller total,
    then smaller node id). Only real intersections (node id > 0) settled by
    every friend, optionally intersected with ``candidates``, are considered.
    """
    if len(friend_sources) < 2:
        raise ValueError("need at least 2 friends")
    if objective not in OBJECTIVES:
        raise ValueError(f"unknown objective {objective!r}; expected one of {OBJECTIVES}")
    if metric not in METRICS:
        raise ValueError(f"unknown metric {metric!r}; expected one of {METRICS}")
    if algorithm is None:
        algorithm = Dijkstra()
    if not algorithm.get_metadata().get("single_source_all_targets"):
        raise ValueError("algorithm must support single-source all-targets search")

    results: dict[str, ShortestPathResult] = {}
    traces: dict[str, Trace] = {}
    for fid, source in friend_sources.items():
        if trace:
            results[fid], traces[fid] = algorithm.generate_trace(
                adjacency, source, friend_id=fid
            )
        else:
            results[fid] = algorithm.run(adjacency, source)

    return meeting_from_results(
        friend_sources,
        results,
        objective,
        candidates,
        traces,
        metric=metric,
        distance_fn=distance_fn,
    )


def meeting_from_results(
    friend_sources: Mapping[str, int],
    results: Mapping[str, ShortestPathResult | SearchResult],
    objective: str = "min_sum",
    candidates: set[int] | None = None,
    traces: dict[str, Trace] | None = None,
    allowed_mask: np.ndarray | None = None,
    metric: Metric = "distance_m",
    distance_fn: Callable[[str, list[int]], float] | None = None,
) -> MeetingResult:
    """Pick the meeting intersection from finished per-friend searches (see ``solve_meeting``).

    When ``metric`` is ``"duration_s"``, search costs are stored in ``duration_s``
    fields and real road metres are read from ``distance_fn(friend_id, edge_ids)``
    (or left ``nan`` if omitted) so seconds never masquerade as metres.
    ``SearchResult``s over one shared graph take a vectorised path with the same choice.
    """
    if objective not in OBJECTIVES:
        raise ValueError(f"unknown objective {objective!r}; expected one of {OBJECTIVES}")
    if metric not in METRICS:
        raise ValueError(f"unknown metric {metric!r}; expected one of {METRICS}")
    found = list(results.values())
    if candidates is None and found and all(
        isinstance(r, SearchResult) and r.graph.node_ids is found[0].graph.node_ids
        for r in found
    ):
        picked = _best_node_arrays(found, objective, allowed_mask=allowed_mask)
        if picked is None and allowed_mask is not None:
            picked = _best_node_arrays(found, objective, allowed_mask=None)
        if picked is None:
            raise UnreachableFriendsError(_cut_off_friends(friend_sources, results))
        node, candidate_count = picked
    else:
        dists = [r.dist for r in found]
        common = set(min(dists, key=len))
        for d in dists:
            common.intersection_update(d.keys())
        if candidates is not None:
            common.intersection_update(candidates)
        nodes = [n for n in common if n > 0]
        if not nodes:
            raise UnreachableFriendsError(_cut_off_friends(friend_sources, results))
        node = _best_node(nodes, dists, objective)
        candidate_count = len(nodes)

    per_friend: dict[str, FriendRoute] = {}
    for fid, source in friend_sources.items():
        path_nodes, path_edges, cost = results[fid].path(node)
        if metric == "duration_s":
            dist_m = distance_fn(fid, path_edges) if distance_fn is not None else math.nan
            dur_s: float | None = float(cost)
        else:
            dist_m = float(cost)
            dur_s = None
        per_friend[fid] = FriendRoute(
            source, dist_m, path_nodes, path_edges, duration_s=dur_s
        )
    distances = [route.distance_m for route in per_friend.values()]
    durations = [
        route.duration_s for route in per_friend.values() if route.duration_s is not None
    ]
    return MeetingResult(
        objective=objective,
        meeting_node=node,
        total_distance_m=sum(distances),
        max_distance_m=max(distances),
        per_friend=per_friend,
        candidate_count=candidate_count,
        traces=traces or {},
        results=dict(results),
        total_duration_s=sum(durations) if metric == "duration_s" else None,
        max_duration_s=max(durations) if metric == "duration_s" else None,
        metric=metric,
    )


def _best_node_arrays(
    results: list[SearchResult],
    objective: str,
    allowed_mask: np.ndarray | None = None,
) -> tuple[int, int] | None:
    """``_best_node`` over positions every search settled; None when there are none."""
    ids = results[0].graph.node_ids
    rows = [r.dist_by_pos for r in results]
    keep = ids > 0
    if allowed_mask is not None and len(allowed_mask) == len(ids):
        keep &= allowed_mask
    for row in rows:
        keep &= np.isfinite(row)
    if not keep.any():
        return None
    matrix = np.stack([row[keep] for row in rows])
    return _pick(ids[keep], matrix, objective), int(keep.sum())


def _best_node(nodes: list[int], dists: list[dict[int, float]], objective: str) -> int:
    n = len(nodes)
    ids = np.fromiter(nodes, dtype=np.int64, count=n)
    matrix = np.empty((len(dists), n), dtype=np.float64)
    for row, d in zip(matrix, dists, strict=True):
        row[:] = np.fromiter(map(d.__getitem__, nodes), dtype=np.float64, count=n)
    return _pick(ids, matrix, objective)


def _pick(ids: np.ndarray, matrix: np.ndarray, objective: str) -> int:
    """Row per friend, column per node: smallest primary, then secondary, then node id."""
    total = matrix.sum(axis=0)
    worst = matrix.max(axis=0)
    primary, secondary = (total, worst) if objective == "min_sum" else (worst, total)

    keep = primary == primary.min()
    secondary = secondary[keep]
    ids = ids[keep]
    keep = secondary == secondary.min()
    return int(ids[keep].min())


def _cut_off_friends(
    friend_sources: Mapping[str, int], results: Mapping[str, ShortestPathResult]
) -> list[str]:
    """Friends outside the largest mutually-connected group (ties: earliest friend's group)."""
    order = list(friend_sources)
    parent = {fid: fid for fid in order}

    def find(fid: str) -> str:
        while parent[fid] != fid:
            parent[fid] = parent[parent[fid]]
            fid = parent[fid]
        return fid

    for i, f in enumerate(order):
        for g in order[i + 1 :]:
            if (
                friend_sources[g] in results[f].dist
                and friend_sources[f] in results[g].dist
            ):
                parent[find(g)] = find(f)

    groups: dict[str, list[str]] = {}
    for fid in order:
        groups.setdefault(find(fid), []).append(fid)
    # dict keeps first-seen order, so max() returns the earliest group on ties.
    best = max(groups.values(), key=len)
    if len(best) == len(order):
        return order
    kept = set(best)
    return [fid for fid in order if fid not in kept]
