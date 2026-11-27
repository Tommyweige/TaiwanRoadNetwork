"""Self-implemented Dijkstra with a binary min-heap (spec section 6).

Deterministic tie-breaking:
- heap entries are ``(distance, node_id)``, so equal distances pop the smaller node id;
- a node's outgoing edges are checked in ascending edge id order;
- a tentative distance is replaced only when strictly smaller, so on ties the
  first-found predecessor stays.
Stale heap entries (node already settled) are skipped silently.
"""

from __future__ import annotations

import heapq
import time

from app.algorithms.base import Adjacency, ShortestPathAlgorithm, ShortestPathResult
from app.algorithms.trace import INF, NO_NODE, Trace


def _check_source(adjacency: Adjacency, source: int) -> None:
    if source not in adjacency:
        raise ValueError(f"unknown source node {source}")


def _negative(u: int, edge_id: int, length: float) -> ValueError:
    return ValueError(f"negative edge length {length} on edge {edge_id} from node {u}")


class Dijkstra(ShortestPathAlgorithm):
    def get_metadata(self) -> dict:
        return {
            "name": "dijkstra",
            "supports_negative_weights": False,
            "single_source_all_targets": True,
            "description": "Single-source shortest paths on non-negative edge lengths "
            "using a binary min-heap; ties broken by node id, then edge id.",
        }

    def run(
        self, adjacency: Adjacency, source: int, target: int | None = None
    ) -> ShortestPathResult:
        _check_source(adjacency, source)
        start = time.perf_counter()
        empty: tuple = ()
        get_edges = adjacency.get
        tentative: dict[int, float] = {source: 0.0}
        tentative_pred: dict[int, tuple[int, int]] = {}
        dist: dict[int, float] = {}
        pred: dict[int, tuple[int, int]] = {}
        settled_order: list[int] = []
        heap: list[tuple[float, int]] = [(0.0, source)]
        push, pop = heapq.heappush, heapq.heappop
        explored = 0
        stale = 0

        while heap:
            d, u = pop(heap)
            if u in dist:
                stale += 1
                continue
            dist[u] = d
            if u in tentative_pred:
                pred[u] = tentative_pred[u]
            settled_order.append(u)
            if u == target:
                break
            edges = sorted(get_edges(u, empty))
            explored += len(edges)
            for edge_id, v, length in edges:
                if length < 0:
                    raise _negative(u, edge_id, length)
                nd = d + length
                if nd < tentative.get(v, INF):
                    tentative[v] = nd
                    tentative_pred[v] = (u, edge_id)
                    push(heap, (nd, v))

        elapsed = (time.perf_counter() - start) * 1000.0
        return ShortestPathResult(
            source=source,
            target=target,
            dist=dist,
            pred=pred,
            settled_order=settled_order,
            visited_nodes=len(settled_order),
            explored_edges=explored,
            execution_time_ms=elapsed,
            metadata={"stale_pops": stale},
        )

    def generate_trace(
        self,
        adjacency: Adjacency,
        source: int,
        target: int | None = None,
        friend_id: str | None = None,
    ) -> tuple[ShortestPathResult, Trace]:
        # Same loop as run(), duplicated so run() pays nothing for recording.
        _check_source(adjacency, source)
        start = time.perf_counter()
        trace = Trace(source, friend_id)
        record_push = trace.record_push
        record_settle = trace.record_pop_and_settle
        record_relax = trace.record_relax
        empty: tuple = ()
        get_edges = adjacency.get
        tentative: dict[int, float] = {source: 0.0}
        tentative_pred: dict[int, tuple[int, int]] = {}
        dist: dict[int, float] = {}
        pred: dict[int, tuple[int, int]] = {}
        settled_order: list[int] = []
        heap: list[tuple[float, int]] = [(0.0, source)]
        record_push(source, 0.0, 1)
        push, pop = heapq.heappush, heapq.heappop
        explored = 0
        stale = 0

        while heap:
            d, u = pop(heap)
            if u in dist:
                stale += 1
                continue
            dist[u] = d
            p = tentative_pred.get(u)
            if p is not None:
                pred[u] = p
                record_settle(u, d, p[0])
            else:
                record_settle(u, d, NO_NODE)
            settled_order.append(u)
            if u == target:
                break
            edges = sorted(get_edges(u, empty))
            explored += len(edges)
            for edge_id, v, length in edges:
                if length < 0:
                    raise _negative(u, edge_id, length)
                nd = d + length
                old = tentative.get(v, INF)
                if nd < old:
                    tentative[v] = nd
                    tentative_pred[v] = (u, edge_id)
                    push(heap, (nd, v))
                    record_relax(u, v, edge_id, length, old, nd, True)
                    record_push(v, nd, len(heap))
                else:
                    record_relax(u, v, edge_id, length, old, nd, False)

        elapsed = (time.perf_counter() - start) * 1000.0
        result = ShortestPathResult(
            source=source,
            target=target,
            dist=dist,
            pred=pred,
            settled_order=settled_order,
            visited_nodes=len(settled_order),
            explored_edges=explored,
            execution_time_ms=elapsed,
            metadata={"stale_pops": stale},
        )
        reached = target is not None and target in dist
        trace.record_finished(
            result.visited_nodes, explored, dist[target] if reached else None, elapsed
        )
        if reached:
            trace.record_path(*result.path(target))
        return result, trace.finish()
