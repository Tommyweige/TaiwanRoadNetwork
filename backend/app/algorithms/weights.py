"""Estimated driving-time edge weights derived from OSM ``highway`` classes.

Purely additive: the default meeting-point solver continues to use road length
(``length_m``) unless a caller explicitly builds a travel-time ``SearchGraph``.
Speeds reflect typical urban/highway average speeds in Taiwan (including light
traffic/signal drag, not legal maximums).
"""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np

from app.algorithms.fast import SearchGraph

DEFAULT_SPEED_KMH = 30.0

HIGHWAY_SPEED_KMH: dict[str, float] = {
    "motorway": 90.0,
    "motorway_link": 55.0,
    "trunk": 65.0,
    "trunk_link": 40.0,
    "primary": 50.0,
    "primary_link": 35.0,
    "secondary": 40.0,
    "secondary_link": 30.0,
    "tertiary": 35.0,
    "tertiary_link": 25.0,
    "unclassified": 30.0,
    "residential": 25.0,
    "service": 20.0,
    "living_street": 15.0,
    "road": 30.0,
}


def speed_kmh_for_highway(highway: object) -> float:
    """Return the estimated average speed (km/h) for an OSM highway tag."""
    if not isinstance(highway, str):
        return DEFAULT_SPEED_KMH
    return HIGHWAY_SPEED_KMH.get(highway.strip().lower(), DEFAULT_SPEED_KMH)


def edge_travel_time_scalar_s(length_m: float, highway: object) -> float:
    """Estimated driving time in seconds for a single road segment."""
    if length_m < 0:
        raise ValueError(f"negative edge length {length_m}")
    speed_mps = speed_kmh_for_highway(highway) / 3.6
    return float(length_m) / speed_mps


def edge_travel_time_s(
    lengths_m: np.ndarray | Sequence[float],
    highways: Sequence[object],
) -> np.ndarray:
    """Vectorized estimated driving times (seconds) for parallel edge arrays."""
    lengths = np.asarray(lengths_m, dtype=np.float64)
    if len(lengths) != len(highways):
        raise ValueError("lengths_m and highways must have the same length")
    if len(lengths) and np.any(lengths < 0):
        raise ValueError("negative edge length")
    speeds_kmh = np.fromiter(
        (speed_kmh_for_highway(h) for h in highways),
        dtype=np.float64,
        count=len(highways),
    )
    return lengths / (speeds_kmh / 3.6)


def travel_time_graph(graph: SearchGraph, highways: Sequence[object]) -> SearchGraph:
    """Return a view of ``graph`` weighted by estimated driving time (seconds).

    Topology and tie-breaking metadata stay identical to ``graph``.
    """
    edge_times = edge_travel_time_s(graph.csr_len[np.argsort(graph.csr_edge)], highways)
    csr_time = np.ascontiguousarray(edge_times[graph.csr_edge], dtype=np.float64)
    return SearchGraph(
        node_ids=graph.node_ids,
        edge_from=graph.edge_from,
        edge_ids=graph.edge_ids,
        indptr=graph.indptr,
        csr_edge=graph.csr_edge,
        csr_to=graph.csr_to,
        csr_len=csr_time,
    )


def scooter_graph_view(graph: SearchGraph, scooter_ok: np.ndarray) -> SearchGraph:
    """Return a shared-topology ``SearchGraph`` view that blocks ``~scooter_ok`` edges.

    ``scooter_ok`` is aligned with the caller's edge array (indexed by ``graph.csr_edge``).
    Blocked edges get ``np.inf`` weight, which ``fast._search`` skips during relaxation.
    """
    mask = np.asarray(scooter_ok, dtype=bool)
    if len(mask) != len(graph.edge_ids):
        raise ValueError("scooter_ok and graph.edge_ids must have the same length")
    csr_len = np.where(mask[graph.csr_edge], graph.csr_len, np.inf)
    return SearchGraph(
        node_ids=graph.node_ids,
        edge_from=graph.edge_from,
        edge_ids=graph.edge_ids,
        indptr=graph.indptr,
        csr_edge=graph.csr_edge,
        csr_to=graph.csr_to,
        csr_len=np.ascontiguousarray(csr_len, dtype=np.float64),
    )
