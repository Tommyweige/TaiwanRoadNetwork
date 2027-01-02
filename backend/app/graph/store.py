"""Read-only access to the cached 路口-level road graph and analysis regions (spec 4.4-4.5).

``RoadGraph`` is loaded once and shared; nothing here mutates it. ``Region`` is a cheap
view (boolean masks) over the graph for one analysis.
"""

from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
from shapely import STRtree

from app.algorithms.traffic import (
    EXPRESSWAY_HIGHWAYS,
    HIGHWAY_CONGESTION_WEIGHT,
    SIGNAL_DELAY_CAR_S,
    SIGNAL_DELAY_SCOOTER_S,
    compute_hotspot_boost,
)
from app.algorithms.weights import route_speeds_array

# Metres per degree, chosen so a buffer of ``buffer_m`` metres in degrees is never shorter
# than ``buffer_m`` on the WGS84 ellipsoid:
# - latitude: one degree is shortest at the equator, 110 574 m;
# - longitude: one degree along a parallel is (pi/180) * a * cos(phi) / sqrt(1 - e^2 sin^2 phi)
#   >= (pi/180) * a * cos(phi) = 111 320 m * cos(phi), with a = 6 378 137 m.
M_PER_DEG_LAT_MIN = 110_574.0
M_PER_DEG_LON_EQUATOR = 111_320.0


def buffer_degrees(buffer_m: float, lat: float) -> tuple[float, float]:
    """Return ``(dlon, dlat)`` in degrees covering at least ``buffer_m`` metres at ``lat``.

    ``dlat = buffer_m / 110574``; ``dlon = buffer_m / (111320 * cos(lat))``. Pass the
    latitude with the largest ``|lat|`` of the area so the longitude buffer holds everywhere.
    """
    dlat = buffer_m / M_PER_DEG_LAT_MIN
    cos = max(math.cos(math.radians(abs(lat))), 1e-9)
    dlon = buffer_m / (M_PER_DEG_LON_EQUATOR * cos)
    return dlon, dlat


def expand_bbox(
    min_lon: float, min_lat: float, max_lon: float, max_lat: float, buffer_m: float
) -> tuple[float, float, float, float]:
    """Grow a lon/lat bbox by ``buffer_m`` metres on every side (see ``buffer_degrees``)."""
    _, dlat = buffer_degrees(buffer_m, 0.0)
    lo_lat, hi_lat = min_lat - dlat, max_lat + dlat
    dlon, _ = buffer_degrees(buffer_m, max(abs(lo_lat), abs(hi_lat)))
    return (min_lon - dlon, lo_lat, max_lon + dlon, hi_lat)


def _weak_components(n: int, u: np.ndarray, v: np.ndarray) -> np.ndarray:
    """Weakly-connected component label per node position (the smallest position in it).

    Vectorised union-find: hook each root onto the smaller root across every edge, then
    compress paths fully; repeat until every edge joins two nodes with the same root.
    """
    parent = np.arange(n, dtype=np.int64)
    u, v = np.asarray(u, dtype=np.int64), np.asarray(v, dtype=np.int64)
    while True:
        pu, pv = parent[u], parent[v]
        split = pu != pv
        if not split.any():
            return parent
        u, v, pu, pv = u[split], v[split], pu[split], pv[split]
        np.minimum.at(parent, np.maximum(pu, pv), np.minimum(pu, pv))
        while True:
            grand = parent[parent]
            if np.array_equal(grand, parent):
                break
            parent = grand


class RoadGraph:
    """The whole cached graph: node/edge arrays, the edges frame and an STRtree."""

    def __init__(self, nodes: pd.DataFrame, edges: gpd.GeoDataFrame) -> None:
        nodes = nodes.sort_values("node_id").reset_index(drop=True)
        edges = edges.sort_values("edge_id").reset_index(drop=True)
        edge_id = edges["edge_id"].to_numpy(dtype=np.int64)
        if not np.array_equal(edge_id, np.arange(len(edges), dtype=np.int64)):
            raise ValueError("edge_id must be 0..n-1")

        self.nodes = nodes
        self.edges = edges
        self.node_id = nodes["node_id"].to_numpy(dtype=np.int64)
        self.lon = nodes["lon"].to_numpy(dtype=np.float64)
        self.lat = nodes["lat"].to_numpy(dtype=np.float64)
        self.edge_from = edges["from_node"].to_numpy(dtype=np.int64)
        self.edge_to = edges["to_node"].to_numpy(dtype=np.int64)
        self.edge_length = edges["length_m"].to_numpy(dtype=np.float64)
        self.edge_oneway = edges["oneway"].to_numpy(dtype=bool)
        self.has_scooter_mask = "scooter_ok" in edges.columns
        self.edge_scooter_ok = (
            edges["scooter_ok"].fillna(True).to_numpy(dtype=bool)
            if self.has_scooter_mask
            else np.ones(len(edges), dtype=bool)
        )
        self.has_maxspeed = "maxspeed_kmh" in edges.columns
        self.edge_maxspeed_kmh = (
            edges["maxspeed_kmh"].fillna(0.0).to_numpy(dtype=np.float64)
            if self.has_maxspeed
            else np.zeros(len(edges), dtype=np.float64)
        )
        self.has_signals = "has_signal" in nodes.columns
        self.node_has_signal = (
            nodes["has_signal"].fillna(False).to_numpy(dtype=bool)
            if self.has_signals
            else np.zeros(len(self.node_id), dtype=bool)
        )
        highways = edges["highway"].tolist() if "highway" in edges.columns else [""] * len(edges)
        hw_lower = [str(h or "").strip().lower() for h in highways]
        self.edge_congestion_weight = np.fromiter(
            (HIGHWAY_CONGESTION_WEIGHT.get(h, 0.50) for h in hw_lower),
            dtype=np.float64,
            count=len(hw_lower),
        )
        self.edge_speed_car_mps = route_speeds_array(highways, "car", self.edge_maxspeed_kmh) / 3.6
        self.edge_speed_scooter_mps = (
            route_speeds_array(highways, "scooter", self.edge_maxspeed_kmh) / 3.6
        )
        self.edge_time_car_s = self.edge_length / self.edge_speed_car_mps
        self.edge_time_scooter_s = np.where(
            self.edge_scooter_ok,
            self.edge_length / self.edge_speed_scooter_mps,
            np.inf,
        )
        self.edge_geoms = edges.geometry.to_numpy()
        self.edge_from_pos = self._node_pos(self.edge_from)
        self.edge_to_pos = self._node_pos(self.edge_to)
        # Smooth radial rush-hour hotspot boost per edge midpoint (0.0 .. 0.85).
        mid_lon = 0.5 * (self.lon[self.edge_from_pos] + self.lon[self.edge_to_pos])
        mid_lat = 0.5 * (self.lat[self.edge_from_pos] + self.lat[self.edge_to_pos])
        self.edge_hotspot_boost = compute_hotspot_boost(mid_lon, mid_lat)
        # Intersections touching at least one surface (non-expressway) road are valid meeting spots.
        surface_edge = np.fromiter(
            (h not in EXPRESSWAY_HIGHWAYS for h in hw_lower),
            dtype=bool,
            count=len(hw_lower),
        )
        to_signal = surface_edge & self.node_has_signal[self.edge_to_pos]
        self.edge_signal_delay_car_s = np.where(to_signal, SIGNAL_DELAY_CAR_S, 0.0)
        self.edge_signal_delay_scooter_s = np.where(to_signal, SIGNAL_DELAY_SCOOTER_S, 0.0)
        meeting_ok = np.zeros(len(self.node_id), dtype=bool)
        if surface_edge.any():
            meeting_ok[self.edge_from_pos[surface_edge]] = True
            meeting_ok[self.edge_to_pos[surface_edge]] = True
        self.node_meeting_ok = meeting_ok
        self.max_edge_id = int(edge_id[-1]) if len(edge_id) else -1
        # STRtree indices are positions in edge_geoms, which equal edge ids.
        self.tree = STRtree(self.edge_geoms)
        self.node_component = _weak_components(
            len(self.node_id), self.edge_from_pos, self.edge_to_pos
        )

    @classmethod
    def load(cls, cache_dir: str | Path) -> RoadGraph:
        cache_dir = Path(cache_dir)
        nodes = pd.read_parquet(cache_dir / "nodes.parquet")
        edges = gpd.read_parquet(cache_dir / "edges.parquet")
        return cls(nodes, edges)

    @classmethod
    def from_frames(cls, nodes: pd.DataFrame, edges: gpd.GeoDataFrame) -> RoadGraph:
        return cls(nodes, edges)

    def _node_pos(self, ids: np.ndarray) -> np.ndarray:
        pos = np.searchsorted(self.node_id, ids)
        pos = np.minimum(pos, len(self.node_id) - 1)
        if len(ids) and not np.array_equal(self.node_id[pos], ids):
            raise ValueError("edge refers to an unknown node")
        return pos

    def node_lonlat(self, node_id: int) -> tuple[float, float]:
        pos = int(np.searchsorted(self.node_id, node_id))
        if pos >= len(self.node_id) or self.node_id[pos] != node_id:
            raise KeyError(node_id)
        return float(self.lon[pos]), float(self.lat[pos])

    def component_of(self, node_ids) -> np.ndarray:
        """Weakly-connected component label of each real node id (equal label = same island)."""
        return self.node_component[self._node_pos(np.asarray(node_ids, dtype=np.int64))]

    def nearest_edge_endpoints(
        self, lon: float, lat: float, max_m: float
    ) -> list[tuple[float, float]]:
        """From/to node coordinates of the edge(s) nearest to the point, within ``max_m``.

        Distances are approximate (local equirectangular metres), so every edge within 1 %
        + 2 m of the best is included. Empty when no edge lies within ``max_m``.
        """
        _, dlat = buffer_degrees(max_m, 0.0)
        dlon, _ = buffer_degrees(max_m, min(abs(lat) + dlat, 89.0))
        idx = self.tree.query(shapely.box(lon - dlon, lat - dlat, lon + dlon, lat + dlat))
        if len(idx) == 0:
            return []
        kx = M_PER_DEG_LON_EQUATOR * max(math.cos(math.radians(lat)), 1e-9)
        ky = M_PER_DEG_LAT_MIN

        def scale(xy: np.ndarray) -> np.ndarray:
            return (xy - (lon, lat)) * (kx, ky)

        geoms = shapely.transform(self.edge_geoms[idx], scale)
        d = shapely.distance(geoms, shapely.Point(0.0, 0.0))
        best = float(d.min())
        if best > max_m:
            return []
        near = idx[d <= best * 1.01 + 2.0]
        pos = np.concatenate([self.edge_from_pos[near], self.edge_to_pos[near]])
        return list(zip(self.lon[pos].tolist(), self.lat[pos].tolist()))

    def edge_geometry(self, edge_id: int) -> shapely.LineString:
        if not 0 <= edge_id <= self.max_edge_id:
            raise KeyError(edge_id)
        return self.edge_geoms[edge_id]

    def region(
        self,
        min_lon: float,
        min_lat: float,
        max_lon: float,
        max_lat: float,
        buffer_m: float = 5000,
    ) -> Region:
        bbox = expand_bbox(min_lon, min_lat, max_lon, max_lat, buffer_m)
        lo_lon, lo_lat, hi_lon, hi_lat = bbox
        node_mask = (
            (self.lon >= lo_lon) & (self.lon <= hi_lon)
            & (self.lat >= lo_lat) & (self.lat <= hi_lat)
        )
        edge_mask = node_mask[self.edge_from_pos] & node_mask[self.edge_to_pos]
        return Region(self, bbox, node_mask, edge_mask)

    def region_for_points(
        self, points: Iterable[tuple[float, float]], buffer_m: float = 5000
    ) -> Region:
        pts = np.asarray(list(points), dtype=np.float64).reshape(-1, 2)
        if len(pts) == 0:
            raise ValueError("need at least one point")
        lons, lats = pts[:, 0], pts[:, 1]
        return self.region(lons.min(), lats.min(), lons.max(), lats.max(), buffer_m)


@dataclass(frozen=True, eq=False)
class Region:
    """Nodes inside the buffered bbox and edges with both ends inside it."""

    graph: RoadGraph
    bbox: tuple[float, float, float, float]
    node_mask: np.ndarray
    edge_mask: np.ndarray

    @property
    def node_ids(self) -> np.ndarray:
        return self.graph.node_id[self.node_mask]

    @property
    def edge_ids(self) -> np.ndarray:
        return np.flatnonzero(self.edge_mask).astype(np.int64)

    def contains_edge(self, edge_id: int) -> bool:
        return 0 <= edge_id < len(self.edge_mask) and bool(self.edge_mask[edge_id])

    def adjacency(self) -> dict[int, list[tuple[int, int, float]]]:
        """Fresh dict node_id -> [(edge_id, to_node, length_m)] sorted by edge id.

        Every region node is a key, also nodes without outgoing edges.
        """
        g = self.graph
        adj: dict[int, list[tuple[int, int, float]]] = {
            n: [] for n in self.node_ids.tolist()
        }
        ids = self.edge_ids
        for eid, u, v, length in zip(
            ids.tolist(),
            g.edge_from[ids].tolist(),
            g.edge_to[ids].tolist(),
            g.edge_length[ids].tolist(),
        ):
            adj[u].append((eid, v, length))
        return adj
