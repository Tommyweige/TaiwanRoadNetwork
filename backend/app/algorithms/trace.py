"""Compact, replayable event trace (spec section 8.1).

Whole-Taiwan runs emit millions of events, so the trace is columnar: while
the algorithm runs, each event type appends its fields to its own typed
``array`` columns and the global order is kept as one byte per event. When
recording ends, ``finish()`` turns everything into numpy arrays; dicts are only
built on demand by ``events(offset, limit)``.

Step numbering: INIT and the initial QUEUE_PUSH are step 0. Every non-stale
QUEUE_POP starts a new expansion step (the first expansion is step 1), and
all events up to the next QUEUE_POP belong to it. FINISHED and
PATH_RECONSTRUCTED belong to the last step. ``step_count`` is the number of
expansion steps.

Infinite distances (not reached yet) are serialised as ``None``.
"""

from __future__ import annotations

from array import array
from enum import IntEnum

import numpy as np

NO_NODE = -(2**63)
"""Sentinel for "no predecessor" in int64 node columns."""

INF = float("inf")


class EventType(IntEnum):
    INIT = 0
    QUEUE_PUSH = 1
    QUEUE_POP = 2
    NODE_SETTLED = 3
    EDGE_RELAX = 4
    DISTANCE_UPDATED = 5
    FINISHED = 6
    PATH_RECONSTRUCTED = 7


_COLUMNS: dict[EventType, tuple[tuple[str, str], ...]] = {
    EventType.QUEUE_PUSH: (("node_id", "q"), ("distance", "d"), ("queue_size", "q")),
    EventType.QUEUE_POP: (("node_id", "q"), ("distance", "d")),
    EventType.NODE_SETTLED: (("node_id", "q"), ("final_distance", "d"), ("predecessor", "q")),
    EventType.EDGE_RELAX: (
        ("from_node", "q"),
        ("to_node", "q"),
        ("edge_id", "q"),
        ("edge_length", "d"),
        ("old_distance", "d"),
        ("candidate_distance", "d"),
        ("updated", "b"),
    ),
    EventType.DISTANCE_UPDATED: (
        ("node_id", "q"),
        ("old_distance", "d"),
        ("new_distance", "d"),
        ("predecessor", "q"),
    ),
}

_DISTANCE_FIELDS = {
    "distance",
    "final_distance",
    "old_distance",
    "candidate_distance",
    "new_distance",
}
_NODE_FIELDS_WITH_NONE = {"predecessor"}


def _dist(value: float) -> float | None:
    return None if value == INF else float(value)


class Trace:
    """Columnar event store. Record with the ``record_*`` methods, then ``finish()``."""

    def __init__(self, source: int, friend_id: str | None = None) -> None:
        self.source = source
        self.friend_id = friend_id
        self._order = array("b", [EventType.INIT])
        self._cols: dict[EventType, dict[str, array]] = {
            etype: {name: array(code) for name, code in cols} for etype, cols in _COLUMNS.items()
        }
        self.finished: dict | None = None
        self.path: dict | None = None
        self._finalised = False

        push = self._cols[EventType.QUEUE_PUSH]
        self._push_cols = (push["node_id"].append, push["distance"].append,
                           push["queue_size"].append)
        pop = self._cols[EventType.QUEUE_POP]
        self._pop_cols = (pop["node_id"].append, pop["distance"].append)
        settled = self._cols[EventType.NODE_SETTLED]
        self._settled_cols = (settled["node_id"].append, settled["final_distance"].append,
                              settled["predecessor"].append)
        relax = self._cols[EventType.EDGE_RELAX]
        self._relax_cols = tuple(relax[name].append for name, _ in _COLUMNS[EventType.EDGE_RELAX])
        upd = self._cols[EventType.DISTANCE_UPDATED]
        self._upd_cols = tuple(upd[name].append for name, _ in _COLUMNS[EventType.DISTANCE_UPDATED])
        self._order_append = self._order.append

    # --- recording (hot path) -------------------------------------------------

    def record_push(self, node: int, distance: float, queue_size: int) -> None:
        self._order_append(EventType.QUEUE_PUSH)
        a, b, c = self._push_cols
        a(node)
        b(distance)
        c(queue_size)

    def record_pop_and_settle(self, node: int, distance: float, predecessor: int) -> None:
        """QUEUE_POP immediately followed by NODE_SETTLED (``predecessor`` may be NO_NODE)."""
        order = self._order_append
        order(EventType.QUEUE_POP)
        order(EventType.NODE_SETTLED)
        a, b = self._pop_cols
        a(node)
        b(distance)
        a, b, c = self._settled_cols
        a(node)
        b(distance)
        c(predecessor)

    def record_relax(
        self,
        from_node: int,
        to_node: int,
        edge_id: int,
        length: float,
        old: float,
        candidate: float,
        updated: bool,
    ) -> None:
        """EDGE_RELAX, plus DISTANCE_UPDATED when ``updated`` (the caller then records the push)."""
        order = self._order_append
        order(EventType.EDGE_RELAX)
        a, b, c, d, e, f, g = self._relax_cols
        a(from_node)
        b(to_node)
        c(edge_id)
        d(length)
        e(old)
        f(candidate)
        g(updated)
        if updated:
            order(EventType.DISTANCE_UPDATED)
            a, b, c, d = self._upd_cols
            a(to_node)
            b(old)
            c(candidate)
            d(from_node)

    def record_finished(
        self,
        visited_nodes: int,
        explored_edges: int,
        final_distance: float | None,
        execution_time_ms: float,
    ) -> None:
        self._order_append(EventType.FINISHED)
        self.finished = {
            "visited_nodes": visited_nodes,
            "explored_edges": explored_edges,
            "final_distance": final_distance,
            "execution_time_ms": execution_time_ms,
        }

    def record_path(self, nodes: list[int], edge_ids: list[int], total: float) -> None:
        self._order_append(EventType.PATH_RECONSTRUCTED)
        self.path = {"nodes": list(nodes), "edge_ids": list(edge_ids), "total_distance": total}

    def finish(self) -> Trace:
        """Freeze the recorded columns into numpy arrays and build the seq indexes."""
        # Zero-copy read-only views: the numpy arrays keep the array buffers alive,
        # so finishing never doubles peak memory. Nothing appends after this.
        del self._push_cols, self._pop_cols, self._settled_cols
        del self._relax_cols, self._upd_cols, self._order_append
        dtypes = {"q": np.int64, "d": np.float64, "b": np.int8}
        self._np = {
            etype: {
                name: np.frombuffer(self._cols[etype][name], dtype=dtypes[code])
                for name, code in cols
            }
            for etype, cols in _COLUMNS.items()
        }
        del self._cols
        types = np.frombuffer(self._order, dtype=np.int8)
        del self._order
        self._types = types
        self._step = np.cumsum(types == EventType.QUEUE_POP, dtype=np.int32)
        index = np.empty(len(types), dtype=np.int32)
        for etype in EventType:
            mask = types == etype
            index[mask] = np.arange(int(mask.sum()), dtype=np.int32)
        self._index = index
        self._finalised = True
        return self

    # --- reading ---------------------------------------------------------------

    def __len__(self) -> int:
        return len(self._types)

    @property
    def step_count(self) -> int:
        return int(self._step[-1]) if len(self._step) else 0

    @property
    def nbytes(self) -> int:
        """Memory held by the finalised event columns, in bytes."""
        total = self._types.nbytes + self._step.nbytes + self._index.nbytes
        for cols in self._np.values():
            total += sum(col.nbytes for col in cols.values())
        return total

    def step_range(self, step_from: int, step_to: int) -> tuple[int, int]:
        """Half-open seq range ``[start, stop)`` of all events with step_from <= step <= step_to."""
        start = int(np.searchsorted(self._step, step_from, side="left"))
        stop = int(np.searchsorted(self._step, step_to, side="right"))
        return start, max(start, stop)

    def columns(self, event_type: str) -> dict[str, np.ndarray]:
        """Read-only numpy columns of one event type, in event order.

        Keys are ``"seq"``, ``"step"`` and, for the columnar types (QUEUE_PUSH,
        QUEUE_POP, NODE_SETTLED, EDGE_RELAX, DISTANCE_UPDATED), the same field
        names ``events()`` emits. INIT, FINISHED and PATH_RECONSTRUCTED have only
        ``seq`` and ``step``; their payload is in ``events()``.

        Values are raw, not serialised: unreached distances are ``inf``, a missing
        predecessor is ``NO_NODE`` and ``updated`` is a bool column. Payload
        columns are views of the trace (no copy); ``seq`` and ``step`` hold only
        this type's events. Unknown ``event_type`` raises ``ValueError``.
        """
        try:
            etype = EventType[event_type]
        except KeyError:
            raise ValueError(f"unknown event type: {event_type!r}") from None
        seq = np.flatnonzero(self._types == etype)
        out = {"seq": seq, "step": self._step[seq]}
        for name, code in _COLUMNS.get(etype, ()):
            col = self._np[etype][name]
            out[name] = col.view(np.bool_) if code == "b" else col.view()
        for col in out.values():
            col.flags.writeable = False
        return out

    def events(self, offset: int, limit: int) -> list[dict]:
        """Events ``offset .. offset+limit-1`` as dicts with the spec field names."""
        stop = min(len(self._types), offset + limit)
        out = []
        for seq in range(max(0, offset), stop):
            etype = EventType(int(self._types[seq]))
            event = {
                "seq": seq,
                "step": int(self._step[seq]),
                "type": etype.name,
                "friend_id": self.friend_id,
            }
            if etype is EventType.INIT:
                event["node_id"] = self.source
                event["distance"] = 0.0
            elif etype is EventType.FINISHED:
                event.update(self.finished)
            elif etype is EventType.PATH_RECONSTRUCTED:
                event.update(self.path)
            else:
                i = int(self._index[seq])
                for name, code in _COLUMNS[etype]:
                    value = self._np[etype][name][i]
                    if name in _DISTANCE_FIELDS:
                        value = _dist(value)
                    elif code == "b":
                        value = bool(value)
                    elif code == "d":
                        value = float(value)
                    else:
                        value = int(value)
                        if name in _NODE_FIELDS_WITH_NONE and value == NO_NODE:
                            value = None
                    event[name] = value
            out.append(event)
        return out
