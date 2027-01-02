"""Array Dijkstra for the service: the same search as ``Dijkstra``, compiled with numba.

``Dijkstra.generate_trace`` stays the reference (and the source of ``/events``). This
module runs the identical search on a compressed adjacency (CSR) and keeps only what the
service needs: settle order, distances, predecessors and the first-discovery order.

Same rules as ``Dijkstra``, so results are identical, not just equal in distance:
- the heap key is ``(distance, node_id)`` with the original node id (virtual ids are
  negative and win ties the same way);
- a node's outgoing edges are checked in ascending edge id order;
- a tentative distance is replaced only when strictly smaller;
- distances are float64 sums in the same order (no fastmath).
Every push of a node carries a strictly smaller distance, so heap keys are unique and any
correct min-heap pops the same sequence as ``heapq``.

Steps match the trace: settling the k-th node (k from 0) is step k + 1; a node discovered
while expanding that node gets that step; the source is discovered at step 0.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field

import numpy as np

try:  # numba is in requirements; the plain-Python fallback only keeps imports working.
    from numba import njit
except ImportError:  # pragma: no cover
    def njit(*_args, **_kwargs):
        return lambda fn: fn


@dataclass(frozen=True, eq=False)
class SearchGraph:
    """Directed graph over node positions ``0..n-1``; edges grouped by from-node in CSR.

    ``node_ids[pos]`` is the original node id. Edge ``k`` (a position in the caller's edge
    list, which must be in ascending edge id order) goes ``edge_from[k] -> edge_to[k]``.
    """

    node_ids: np.ndarray  # int64, pos -> node id
    edge_from: np.ndarray  # int64, from-node position per caller edge
    edge_ids: np.ndarray  # int64, edge id per caller edge
    indptr: np.ndarray  # int64, n + 1
    csr_edge: np.ndarray  # int64, caller edge index, grouped by from-node, ascending within
    csr_to: np.ndarray  # int64, to-node position per CSR slot
    csr_len: np.ndarray  # float64, length per CSR slot

    @classmethod
    def build(cls, node_ids: np.ndarray, edge_ids: np.ndarray, edge_from: np.ndarray,
              edge_to: np.ndarray, edge_len: np.ndarray) -> SearchGraph:
        """``edge_from`` / ``edge_to`` are node positions; ``edge_ids`` must be ascending."""
        node_ids = np.ascontiguousarray(node_ids, dtype=np.int64)
        edge_ids = np.asarray(edge_ids, dtype=np.int64)
        if len(edge_ids) > 1 and not np.all(edge_ids[1:] > edge_ids[:-1]):
            raise ValueError("edge ids must be strictly ascending")
        edge_from = np.asarray(edge_from, dtype=np.int64)
        order = np.argsort(edge_from, kind="stable")  # keeps edge id order per node
        counts = np.bincount(edge_from, minlength=len(node_ids))
        indptr = np.zeros(len(node_ids) + 1, dtype=np.int64)
        np.cumsum(counts, out=indptr[1:])
        return cls(
            node_ids=node_ids,
            edge_from=edge_from,
            edge_ids=edge_ids,
            indptr=indptr,
            csr_edge=order.astype(np.int64),
            csr_to=np.ascontiguousarray(np.asarray(edge_to, dtype=np.int64)[order]),
            csr_len=np.ascontiguousarray(np.asarray(edge_len, dtype=np.float64)[order]),
        )

    @property
    def node_count(self) -> int:
        return len(self.node_ids)


@njit(cache=True, nogil=True)
def _less(d1, i1, d2, i2):
    return d1 < d2 or (d1 == d2 and i1 < i2)


@njit(cache=True, nogil=True)
def _search(node_ids, indptr, csr_edge, csr_to, csr_len, source, target):
    n = len(node_ids)
    m = len(csr_to)
    inf = np.inf
    tentative = np.full(n, inf)
    tent_pred = np.full(n, -1, dtype=np.int64)  # CSR slot that set the tentative distance
    settled = np.zeros(n, dtype=np.bool_)
    settle_pos = np.empty(n, dtype=np.int64)
    settle_dist = np.empty(n, dtype=np.float64)
    settle_slot = np.empty(n, dtype=np.int64)
    disc_pos = np.empty(n, dtype=np.int64)
    disc_step = np.empty(n, dtype=np.int64)
    heap_d = np.empty(m + 1, dtype=np.float64)
    heap_i = np.empty(m + 1, dtype=np.int64)  # node id (tie-break)
    heap_p = np.empty(m + 1, dtype=np.int64)  # node position

    tentative[source] = 0.0
    heap_d[0] = 0.0
    heap_i[0] = node_ids[source]
    heap_p[0] = source
    size = 1
    disc_pos[0] = source
    disc_step[0] = 0
    n_disc = 1
    n_settled = 0
    explored = 0
    stale = 0

    while size > 0:
        d = heap_d[0]
        u = heap_p[0]
        # pop: move the last entry to the root and sift down
        size -= 1
        if size > 0:
            ld = heap_d[size]
            li = heap_i[size]
            lp = heap_p[size]
            k = 0
            while True:
                c = 2 * k + 1
                if c >= size:
                    break
                r = c + 1
                if r < size and _less(heap_d[r], heap_i[r], heap_d[c], heap_i[c]):
                    c = r
                if _less(heap_d[c], heap_i[c], ld, li):
                    heap_d[k] = heap_d[c]
                    heap_i[k] = heap_i[c]
                    heap_p[k] = heap_p[c]
                    k = c
                else:
                    break
            heap_d[k] = ld
            heap_i[k] = li
            heap_p[k] = lp
        if settled[u]:
            stale += 1
            continue
        settled[u] = True
        settle_pos[n_settled] = u
        settle_dist[n_settled] = d
        settle_slot[n_settled] = tent_pred[u]
        n_settled += 1
        if u == target:
            break
        step = n_settled
        lo = indptr[u]
        hi = indptr[u + 1]
        explored += hi - lo
        for s in range(lo, hi):
            w = csr_len[s]
            if w == inf:
                continue
            v = csr_to[s]
            nd = d + w
            if nd < tentative[v]:
                if tentative[v] == inf:
                    disc_pos[n_disc] = v
                    disc_step[n_disc] = step
                    n_disc += 1
                tentative[v] = nd
                tent_pred[v] = s
                # push and sift up
                vid = node_ids[v]
                k = size
                size += 1
                while k > 0:
                    p = (k - 1) // 2
                    if _less(nd, vid, heap_d[p], heap_i[p]):
                        heap_d[k] = heap_d[p]
                        heap_i[k] = heap_i[p]
                        heap_p[k] = heap_p[p]
                        k = p
                    else:
                        break
                heap_d[k] = nd
                heap_i[k] = vid
                heap_p[k] = v

    return (settle_pos[:n_settled].copy(), settle_dist[:n_settled].copy(),
            settle_slot[:n_settled].copy(), disc_pos[:n_disc].copy(),
            disc_step[:n_disc].copy(), explored, stale)


@dataclass(eq=False)
class SearchResult:
    """One single-source search on a ``SearchGraph``; ids are original node ids.

    ``settle_*`` are in settle order; ``settle_edge`` is the caller's edge index of each
    node's predecessor edge (-1 for the source). ``dist`` / ``pred`` are dicts built on
    first use, shaped like ``ShortestPathResult``'s.
    """

    graph: SearchGraph
    source: int
    target: int | None
    settle_pos: np.ndarray
    settle_dist: np.ndarray
    settle_edge: np.ndarray
    discover_pos: np.ndarray
    discover_step: np.ndarray
    explored_edges: int
    execution_time_ms: float
    metadata: dict = field(default_factory=dict)
    _dist: dict | None = None
    _dist_by_pos: np.ndarray | None = None
    _pred_pos: np.ndarray | None = None

    @property
    def visited_nodes(self) -> int:
        return len(self.settle_pos)

    @property
    def step_count(self) -> int:
        return len(self.settle_pos)

    @property
    def settled_ids(self) -> np.ndarray:
        return self.graph.node_ids[self.settle_pos]

    @property
    def settled_order(self) -> list[int]:
        return self.settled_ids.tolist()

    @property
    def dist_by_pos(self) -> np.ndarray:
        """Distance per node position; inf where not settled."""
        if self._dist_by_pos is None:
            out = np.full(self.graph.node_count, np.inf)
            out[self.settle_pos] = self.settle_dist
            self._dist_by_pos = out
        return self._dist_by_pos

    @property
    def dist(self) -> dict[int, float]:
        if self._dist is None:
            self._dist = dict(zip(self.settled_ids.tolist(), self.settle_dist.tolist()))
        return self._dist

    def _pred_slots(self) -> np.ndarray:
        if self._pred_pos is None:
            out = np.full(self.graph.node_count, -1, dtype=np.int64)
            out[self.settle_pos] = self.settle_edge
            self._pred_pos = out
        return self._pred_pos

    def pred_edge_ids(self) -> np.ndarray:
        """Predecessor edge id per settled node (settle order), -1 for the source."""
        out = np.full(len(self.settle_edge), -1, dtype=np.int64)
        has = self.settle_edge >= 0
        out[has] = self.graph.edge_ids[self.settle_edge[has]]
        return out

    def path(self, target: int) -> tuple[list[int], list[int], float] | None:
        """Like ``ShortestPathResult.path``: (node ids, edge ids, distance) or None."""
        pos = self.position(target)
        if pos is None:
            return None
        d = float(self.dist_by_pos[pos])
        if d == np.inf:
            return None
        g = self.graph
        pred = self._pred_slots()
        nodes = [pos]
        edges: list[int] = []
        while (k := int(pred[pos])) >= 0:
            edges.append(k)
            pos = int(g.edge_from[k])
            nodes.append(pos)
        nodes.reverse()
        edges.reverse()
        return g.node_ids[nodes].tolist(), g.edge_ids[edges].tolist(), d

    def position(self, node_id: int) -> int | None:
        """Position of ``node_id`` in the graph, or None."""
        hits = np.flatnonzero(self.graph.node_ids == node_id)
        return int(hits[0]) if len(hits) else None

    def reaches(self, node_id: int) -> bool:
        pos = self.position(node_id)
        return pos is not None and bool(np.isfinite(self.dist_by_pos[pos]))

    def release(self) -> None:
        """Drop the dicts built on demand (``dist``); the arrays stay."""
        self._dist = None

    @property
    def pred(self) -> dict[int, tuple[int, int]]:
        g = self.graph
        has = self.settle_edge >= 0
        k = self.settle_edge[has]
        return dict(zip(
            g.node_ids[self.settle_pos[has]].tolist(),
            zip(g.node_ids[g.edge_from[k]].tolist(), g.edge_ids[k].tolist()),
        ))


def search(graph: SearchGraph, source_pos: int, target_pos: int = -1) -> SearchResult:
    """Run the search from ``source_pos`` (stop once ``target_pos`` settles, when >= 0)."""
    start = time.perf_counter()
    settle_pos, settle_dist, settle_slot, disc_pos, disc_step, explored, stale = _search(
        graph.node_ids, graph.indptr, graph.csr_edge, graph.csr_to, graph.csr_len,
        int(source_pos), int(target_pos),
    )
    settle_edge = np.full(len(settle_slot), -1, dtype=np.int64)
    has = settle_slot >= 0
    settle_edge[has] = graph.csr_edge[settle_slot[has]]
    elapsed = (time.perf_counter() - start) * 1000.0
    ids = graph.node_ids
    return SearchResult(
        graph=graph,
        source=int(ids[source_pos]),
        target=int(ids[target_pos]) if target_pos >= 0 else None,
        settle_pos=settle_pos,
        settle_dist=settle_dist,
        settle_edge=settle_edge,
        discover_pos=disc_pos,
        discover_step=disc_step,
        explored_edges=int(explored),
        execution_time_ms=elapsed,
        metadata={"stale_pops": int(stale)},
    )


def warm_up() -> None:
    """Compile (or load the cached) kernel now so the first request does not pay for it."""
    g = SearchGraph.build(np.array([1, 2]), np.array([0]), np.array([0]), np.array([1]),
                          np.array([1.0]))
    search(g, 0)


@njit(cache=True, nogil=True)
def _heap_push(heap_d, heap_i, heap_p, size, d, vid, pos):
    k = size
    size += 1
    while k > 0:
        p = (k - 1) // 2
        if _less(d, vid, heap_d[p], heap_i[p]):
            heap_d[k] = heap_d[p]
            heap_i[k] = heap_i[p]
            heap_p[k] = heap_p[p]
            k = p
        else:
            break
    heap_d[k] = d
    heap_i[k] = vid
    heap_p[k] = pos
    return size


@njit(cache=True, nogil=True)
def _heap_pop(heap_d, heap_i, heap_p, size):
    d = heap_d[0]
    u = heap_p[0]
    size -= 1
    if size > 0:
        ld = heap_d[size]
        li = heap_i[size]
        lp = heap_p[size]
        k = 0
        while True:
            c = 2 * k + 1
            if c >= size:
                break
            r = c + 1
            if r < size and _less(heap_d[r], heap_i[r], heap_d[c], heap_i[c]):
                c = r
            if _less(heap_d[c], heap_i[c], ld, li):
                heap_d[k] = heap_d[c]
                heap_i[k] = heap_i[c]
                heap_p[k] = heap_p[c]
                k = c
            else:
                break
        heap_d[k] = ld
        heap_i[k] = li
        heap_p[k] = lp
    return d, u, size


@njit(cache=True, nogil=True)
def _search_meeting_bounded(node_ids, indptr, csr_to, csr_len, sources, is_minimax):
    """Synchronized lockstep min-frontier Dijkstra with exact lower-bound pruning.

    ``is_minimax=True`` minimises ``max_f d(f, v)`` (ties: total, then node id);
    ``is_minimax=False`` minimises ``sum_f d(f, v)`` (ties: max, then node id).
    Returns ``(best_node_pos, best_total, best_max, pops_per_friend, total_pops)``.
    """
    k_friends = len(sources)
    n = len(node_ids)
    m = len(csr_to)
    inf = np.inf
    cap = m + 1

    tentative = np.full((k_friends, n), inf, dtype=np.float64)
    settled = np.zeros((k_friends, n), dtype=np.bool_)
    heap_d = np.empty((k_friends, cap), dtype=np.float64)
    heap_i = np.empty((k_friends, cap), dtype=np.int64)
    heap_p = np.empty((k_friends, cap), dtype=np.int64)
    heap_size = np.zeros(k_friends, dtype=np.int64)
    pops = np.zeros(k_friends, dtype=np.int64)
    front_d = np.full(k_friends, inf, dtype=np.float64)
    active = np.ones(k_friends, dtype=np.bool_)

    # Per-node aggregate state for nodes settled by >= 1 friend
    settled_count = np.zeros(n, dtype=np.int64)
    partial_sum = np.zeros(n, dtype=np.float64)
    partial_max = np.zeros(n, dtype=np.float64)
    touched = np.empty(n, dtype=np.int64)
    n_touched = 0

    for f in range(k_friends):
        src = sources[f]
        tentative[f, src] = 0.0
        heap_size[f] = _heap_push(heap_d[f], heap_i[f], heap_p[f], 0, 0.0, node_ids[src], src)
        front_d[f] = 0.0

    best_pos = -1
    best_id = 0
    best_total = inf
    best_max = inf
    total_pops = 0
    check_interval = 64

    while True:
        # Pick active friend with smallest frontier distance (ties by index)
        chosen = -1
        min_front = inf
        for f in range(k_friends):
            if not active[f]:
                continue
            # Discard stale heap entries at top so front_d[f] is always exact
            while heap_size[f] > 0 and settled[f, heap_p[f, 0]]:
                _, _, heap_size[f] = _heap_pop(heap_d[f], heap_i[f], heap_p[f], heap_size[f])
            if heap_size[f] == 0:
                active[f] = False
                front_d[f] = inf
                continue
            fd = heap_d[f, 0]
            front_d[f] = fd
            if chosen == -1 or fd < min_front:
                min_front = fd
                chosen = f

        if chosen == -1:
            break

        # Exact early stopping
        if best_pos >= 0:
            if is_minimax:
                if min_front > best_max:
                    break
            else:
                # Per-friend safe upper bound: any friend with top > best_sum cannot improve best_sum
                for f in range(k_friends):
                    if active[f] and front_d[f] > best_sum_guard(best_total):
                        active[f] = False
                        front_d[f] = inf
                if not active[chosen]:
                    continue
                if total_pops % check_interval == 0:
                    all_top_sum = 0.0
                    for f in range(k_friends):
                        if not active[f]:
                            all_top_sum = inf
                            break
                        all_top_sum += front_d[f]
                    can_improve = all_top_sum <= best_total
                    if not can_improve:
                        for ti in range(n_touched):
                            v = touched[ti]
                            if settled_count[v] >= k_friends or node_ids[v] <= 0:
                                continue
                            lb = partial_sum[v]
                            for f in range(k_friends):
                                if not settled[f, v]:
                                    if not active[f]:
                                        lb = inf
                                        break
                                    lb += front_d[f]
                            if lb <= best_total:
                                can_improve = True
                                break
                    if not can_improve:
                        break

        d, u, heap_size[chosen] = _heap_pop(
            heap_d[chosen], heap_i[chosen], heap_p[chosen], heap_size[chosen]
        )
        if settled[chosen, u]:
            continue
        settled[chosen, u] = True
        pops[chosen] += 1
        total_pops += 1

        prev_cnt = settled_count[u]
        if prev_cnt == 0:
            touched[n_touched] = u
            n_touched += 1
            partial_sum[u] = d
            partial_max[u] = d
        else:
            partial_sum[u] += d
            partial_max[u] = max(partial_max[u], d)
        cnt = prev_cnt + 1
        settled_count[u] = cnt

        if cnt == k_friends and node_ids[u] > 0:
            tot = partial_sum[u]
            mx = partial_max[u]
            uid = node_ids[u]
            better = False
            if best_pos == -1:
                better = True
            elif is_minimax:
                if mx < best_max or (mx == best_max and (tot < best_total or (tot == best_total and uid < best_id))):
                    better = True
            else:
                if tot < best_total or (tot == best_total and (mx < best_max or (mx == best_max and uid < best_id))):
                    better = True
            if better:
                best_pos = u
                best_id = uid
                best_total = tot
                best_max = mx

        lo = indptr[u]
        hi = indptr[u + 1]
        for s in range(lo, hi):
            v = csr_to[s]
            if settled[chosen, v]:
                continue
            nd = d + csr_len[s]
            if nd < tentative[chosen, v]:
                tentative[chosen, v] = nd
                heap_size[chosen] = _heap_push(
                    heap_d[chosen], heap_i[chosen], heap_p[chosen],
                    heap_size[chosen], nd, node_ids[v], v,
                )

    return best_pos, best_total, best_max, pops, total_pops


@njit(cache=True, nogil=True)
def best_sum_guard(best_total):
    return best_total


def search_meeting_bounded(
    graph: SearchGraph,
    source_positions: list[int] | np.ndarray,
    objective: str = "minimax",
) -> tuple[int, float, float, np.ndarray, int] | None:
    """Find the exact optimal meeting node using lower-bound early stopping.

    Matches ``meeting_from_results`` tie-breaking exactly:
    - ``minimax``: minimise max distance, then total, then node id.
    - ``min_sum``: minimise total distance, then max, then node id.

    Returns ``(meeting_node_id, total_distance, max_distance, pops_per_friend, total_pops)``
    or ``None`` if no real intersection (``node_id > 0``) is reachable by all friends.
    """
    if len(source_positions) < 2:
        raise ValueError("need at least 2 friends")
    if objective not in ("min_sum", "minimax"):
        raise ValueError(f"unknown objective {objective!r}")
    sources = np.ascontiguousarray(source_positions, dtype=np.int64)
    best_pos, best_total, best_max, pops, total_pops = _search_meeting_bounded(
        graph.node_ids, graph.indptr, graph.csr_to, graph.csr_len,
        sources, objective == "minimax",
    )
    if best_pos < 0:
        return None
    return int(graph.node_ids[best_pos]), float(best_total), float(best_max), pops, int(total_pops)
