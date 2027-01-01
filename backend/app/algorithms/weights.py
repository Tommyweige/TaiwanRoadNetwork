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


CAR_MAXSPEED_FACTOR: dict[str, float] = {
    "motorway": 0.88,
    "motorway_link": 0.80,
    "trunk": 0.80,
    "trunk_link": 0.78,
    "primary": 0.62,
    "primary_link": 0.62,
    "secondary": 0.60,
    "secondary_link": 0.60,
    "tertiary": 0.58,
    "tertiary_link": 0.58,
    "unclassified": 0.58,
    "road": 0.58,
    "residential": 0.55,
    "service": 0.55,
    "living_street": 0.55,
}


def effective_speed_kmh(
    highway: object,
    mode: str = "car",
    maxspeed_kmh: float = 0.0,
) -> float:
    """Effective average speed (km/h), using OSM ``maxspeed`` with drag factor when present."""
    hw = highway.strip().lower() if isinstance(highway, str) else ""
    if maxspeed_kmh and np.isfinite(maxspeed_kmh) and maxspeed_kmh > 0:
        if mode == "scooter":
            factor = 0.55 if hw in {"residential", "service", "living_street"} else 0.60
            cap = 45.0 if hw in {"motorway", "motorway_link", "trunk", "trunk_link"} else 42.0
            return float(max(8.0, min(maxspeed_kmh * factor, cap)))
        factor = CAR_MAXSPEED_FACTOR.get(hw, 0.58)
        return float(max(8.0, maxspeed_kmh * factor))
    return route_speed_kmh(hw, mode)


def route_speeds_array(
    highways: Sequence[object],
    mode: str = "car",
    maxspeeds: np.ndarray | Sequence[float] | None = None,
) -> np.ndarray:
    """Vectorized float64 speed array (km/h) for ``mode`` aligned with ``highways``."""
    if maxspeeds is None:
        return np.fromiter(
            (route_speed_kmh(h, mode) for h in highways),
            dtype=np.float64,
            count=len(highways),
        )
    ms = np.asarray(maxspeeds, dtype=np.float64)
    return np.fromiter(
        (effective_speed_kmh(h, mode, float(s)) for h, s in zip(highways, ms, strict=True)),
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
