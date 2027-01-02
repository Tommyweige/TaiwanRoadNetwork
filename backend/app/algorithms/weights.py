"""Estimated driving-time edge weights derived from OSM ``highway`` classes.

Speeds reflect typical urban/highway average speeds in Taiwan (including light
traffic/signal drag, not legal maximums).
"""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np

from app.algorithms.fast import SearchGraph

CAR_ROUTE_DEFAULT_KMH = 22.0
SCOOTER_ROUTE_DEFAULT_KMH = 22.0

# Realistic Taiwan average speeds (km/h, including traffic lights/interchange drag)
# tuned so cars naturally take freeways (國道) and expressways (快速道路) when faster.
CAR_ROUTE_SPEED_KMH: dict[str, float] = {
    "motorway": 95.0,
    "motorway_link": 45.0,
    "trunk": 65.0,
    "trunk_link": 35.0,
    "primary": 32.0,
    "primary_link": 25.0,
    "secondary": 28.0,
    "secondary_link": 22.0,
    "tertiary": 24.0,
    "tertiary_link": 20.0,
    "unclassified": 22.0,
    "road": 22.0,
    "residential": 18.0,
    "service": 12.0,
    "living_street": 10.0,
}

# Ordinary heavy scooter (白牌普通重機): expressways/freeways are masked out via
# ``scooter_ok``; segments explicitly allowed by OSM tags are capped at 45 km/h.
SCOOTER_ROUTE_SPEED_KMH: dict[str, float] = {
    "motorway": 45.0,
    "motorway_link": 35.0,
    "trunk": 45.0,
    "trunk_link": 30.0,
    "primary": 30.0,
    "primary_link": 24.0,
    "secondary": 28.0,
    "secondary_link": 22.0,
    "tertiary": 25.0,
    "tertiary_link": 20.0,
    "unclassified": 22.0,
    "road": 22.0,
    "residential": 18.0,
    "service": 14.0,
    "living_street": 12.0,
}


def route_speed_kmh(highway: object, mode: str = "car") -> float:
    """Realistic average speed (km/h) for ``mode`` ('car' or 'scooter')."""
    table = SCOOTER_ROUTE_SPEED_KMH if mode == "scooter" else CAR_ROUTE_SPEED_KMH
    default = SCOOTER_ROUTE_DEFAULT_KMH if mode == "scooter" else CAR_ROUTE_DEFAULT_KMH
    if not isinstance(highway, str):
        return default
    return table.get(highway.strip().lower(), default)


def route_speeds_array(highways: Sequence[object], mode: str = "car") -> np.ndarray:
    """Vectorized float64 speed array (km/h) for ``mode`` aligned with ``highways``."""
    return np.fromiter(
        (route_speed_kmh(h, mode) for h in highways),
        dtype=np.float64,
        count=len(highways),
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


def weighted_graph_view(graph: SearchGraph, edge_weights: np.ndarray) -> SearchGraph:
    """Return a shared-topology ``SearchGraph`` view using caller-order ``edge_weights``."""
    weights = np.asarray(edge_weights, dtype=np.float64)
    if len(weights) != len(graph.edge_ids):
        raise ValueError("edge_weights and graph.edge_ids must have the same length")
    return SearchGraph(
        node_ids=graph.node_ids,
        edge_from=graph.edge_from,
        edge_ids=graph.edge_ids,
        indptr=graph.indptr,
        csr_edge=graph.csr_edge,
        csr_to=graph.csr_to,
        csr_len=np.ascontiguousarray(weights[graph.csr_edge], dtype=np.float64),
    )
