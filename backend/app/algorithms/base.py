"""Common interface for shortest-path algorithms (spec section 9).

Algorithms take a plain adjacency mapping so they never depend on how the
road graph is stored:

    adjacency[node_id] -> sequence of (edge_id, to_node, length_m)

Edges are directed; parallel edges are separate entries; a node with no
outgoing edges may be missing as a key (but a *source* must be a key).
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.algorithms.trace import Trace

Adjacency = Mapping[int, Sequence[tuple[int, int, float]]]


@dataclass
class ShortestPathResult:
    source: int
    target: int | None
    dist: dict[int, float]
    """Final distance of every settled node."""
    pred: dict[int, tuple[int, int]]
    """Settled node -> (previous node, edge id). The source has no entry."""
    settled_order: list[int]
    visited_nodes: int
    """Number of settled nodes."""
    explored_edges: int
    """Number of outgoing edges checked (one per EDGE_RELAX event)."""
    execution_time_ms: float
    metadata: dict = field(default_factory=dict)

    def path(self, target: int) -> tuple[list[int], list[int], float] | None:
        """Return (nodes, edge_ids, total_length) to ``target``, or None if not settled."""
        if target not in self.dist:
            return None
        nodes = [target]
        edges: list[int] = []
        node = target
        pred = self.pred
        while node in pred:
            node, edge_id = pred[node]
            nodes.append(node)
            edges.append(edge_id)
        nodes.reverse()
        edges.reverse()
        return nodes, edges, self.dist[target]


class ShortestPathAlgorithm(ABC):
    @abstractmethod
    def run(
        self, adjacency: Adjacency, source: int, target: int | None = None
    ) -> ShortestPathResult:
        """Compute shortest paths without recording a trace (fast path)."""

    @abstractmethod
    def generate_trace(
        self,
        adjacency: Adjacency,
        source: int,
        target: int | None = None,
        friend_id: str | None = None,
    ) -> tuple[ShortestPathResult, Trace]:
        """Compute shortest paths and record a replayable event trace.

        The result must equal ``run()``'s (dist, pred, settled_order).
        """

    @abstractmethod
    def get_metadata(self) -> dict:
        """Return name, supports_negative_weights, single_source_all_targets, description."""
