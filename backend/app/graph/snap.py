"""Snap 朋友 positions onto the road graph through a per-analysis overlay (spec section 5).

Each friend goes to the nearest point on the nearest region edge. Unless that point is
(within 0.5 m) an existing 路口, a virtual node with a negative id is created there and
the edge is split; a two-way road's twin edge is split the same way. Splits live only in
the returned ``SnapOverlay``; the shared ``RoadGraph`` and the ``Region`` are untouched.

Line projection is done in EPSG:3826 (TWD97 / TM2, metres); reported snap distances and
piece lengths are geodesic on WGS84.
"""

from __future__ import annotations

import itertools
import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field

import numpy as np
import shapely
from pyproj import Geod, Transformer
from shapely.geometry import LineString, Point

from app.graph.store import Region, RoadGraph, buffer_degrees

_GEOD = Geod(ellps="WGS84")
_TO_TM2 = Transformer.from_crs("EPSG:4326", "EPSG:3826", always_xy=True)
_TO_LONLAT = Transformer.from_crs("EPSG:3826", "EPSG:4326", always_xy=True)

END_SNAP_M = 0.5
"""A projected point this close (along the line) to an edge end uses that 路口."""
SAME_SPOT_M = 0.01
"""Friends this close along the same edge share one virtual node."""


@dataclass(frozen=True)
class SnapResult:
    ok: bool
    reason: str | None
    """None when ok; "too_far" beyond max_snap_m; "no_road" when the region has no edge."""
    node_id: int | None
    snapped_lon: float | None
    snapped_lat: float | None
    snap_distance_m: float | None
    edge_id: int | None
    """Original edge the friend was projected onto."""


@dataclass
class SnapOverlay:
    graph: RoadGraph
    results: dict[str, SnapResult] = field(default_factory=dict)
    removed_edge_ids: set[int] = field(default_factory=set)
    added_edges: list[dict] = field(default_factory=list)
    virtual_nodes: dict[int, tuple[float, float]] = field(default_factory=dict)

    def apply(
        self, adjacency: Mapping[int, Sequence[tuple[int, int, float]]]
    ) -> dict[int, list[tuple[int, int, float]]]:
        """Return a new adjacency with the overlay applied; ``adjacency`` is not changed.

        Only the lists of nodes the overlay touches are copied; the rest are shared.
        """
        removed = self.removed_edge_ids
        touched = {int(self.graph.edge_from[e]) for e in removed}
        touched |= {e["from_node"] for e in self.added_edges}
        new = dict(adjacency)
        for n in touched:
            new[n] = [t for t in adjacency.get(n, ()) if t[0] not in removed]
        for e in self.added_edges:
            new[e["from_node"]].append((e["edge_id"], e["to_node"], e["length_m"]))
        for v in self.virtual_nodes:
            new.setdefault(v, [])
        for n in touched:
            new[n].sort()
        return new

    def edge_geometry(self, edge_id: int) -> LineString:
        for e in self.added_edges:
            if e["edge_id"] == edge_id:
                return e["geometry"]
        return self.graph.edge_geometry(edge_id)


def road_name_at(graph: RoadGraph, overlay: SnapOverlay, node_id: int) -> str | None:
    """The road name at ``node_id``: the name shared by the most incident edges.

    Edges the overlay removed are replaced by its added pieces. None when every
    incident edge is unnamed. Equal counts keep the name seen first.
    """
    names: list[str] = []
    if node_id >= 0:
        # Edge ids are positions in ``graph.edges``; only the incident rows are read.
        ids = np.flatnonzero((graph.edge_from == node_id) | (graph.edge_to == node_id))
        removed = overlay.removed_edge_ids
        for eid, name in zip(ids.tolist(), graph.edges["name"].iloc[ids].tolist(), strict=True):
            if int(eid) in removed:
                continue
            text = _attr(name)
            if isinstance(text, str) and text.strip():
                names.append(text.strip())
    for edge in overlay.added_edges:
        if edge["from_node"] == node_id or edge["to_node"] == node_id:
            text = _attr(edge.get("name"))
            if isinstance(text, str) and text.strip():
                names.append(text.strip())
    if not names:
        return None
    return max(names, key=lambda name: (names.count(name), -names.index(name)))


@dataclass
class _Line:
    """One edge's geometry in lon/lat and TM2 with cumulative TM2 distance per vertex."""

    lonlat: np.ndarray
    tm: LineString
    cum: np.ndarray

    @property
    def length(self) -> float:
        return float(self.cum[-1])

    def lonlat_at(self, along: float) -> tuple[float, float]:
        p = self.tm.interpolate(along)
        lon, lat = _TO_LONLAT.transform(p.x, p.y)
        return float(lon), float(lat)


@dataclass
class _Split:
    along: float
    node_id: int
    lonlat: tuple[float, float]


@dataclass
class _Group:
    edge_id: int
    twin_id: int | None
    splits: list[_Split] = field(default_factory=list)


class _Lines:
    def __init__(self, graph: RoadGraph) -> None:
        self.graph = graph
        self.cache: dict[int, _Line] = {}

    def __getitem__(self, edge_id: int) -> _Line:
        line = self.cache.get(edge_id)
        if line is None:
            ll = shapely.get_coordinates(self.graph.edge_geometry(edge_id))
            x, y = _TO_TM2.transform(ll[:, 0], ll[:, 1])
            xy = np.column_stack([x, y])
            step = np.hypot(*np.diff(xy, axis=0).T)
            cum = np.concatenate([[0.0], np.cumsum(step)])
            line = _Line(ll, LineString(xy), cum)
            self.cache[edge_id] = line
        return line


def _geodesic(lon1, lat1, lon2, lat2) -> float:
    return float(_GEOD.inv(lon1, lat1, lon2, lat2)[2])


def _nearest_edge(
    graph,
    region,
    lines,
    lon,
    lat,
    max_snap_m,
    allowed_edge_mask: np.ndarray | None = None,
):
    """(edge_id, distance_m, along_tm_m, (lon, lat)) of the nearest region edge, or None.

    Queries a box that is at least ``radius`` metres from the point on every side; the
    best candidate is exact once its distance is within ``radius``. All candidates are
    measured at once (``_measure``); ties keep the smallest edge id. ``lines`` is unused
    here and kept for callers that share one cache.
    """
    px, py = _TO_TM2.transform(lon, lat)
    pt = Point(px, py)
    radius = max(float(max_snap_m), 1.0)
    rb = region.bbox
    mask = region.edge_mask if allowed_edge_mask is None else (region.edge_mask & allowed_edge_mask)
    while True:
        _, dlat = buffer_degrees(radius, 0.0)
        dlon, _ = buffer_degrees(radius, min(abs(lat) + dlat, 89.0))
        box = (lon - dlon, lat - dlat, lon + dlon, lat + dlat)
        idx = np.asarray(graph.tree.query(shapely.box(*box)), dtype=np.int64)
        eids = np.sort(idx[mask[idx]])
        best = _measure(graph, eids, pt, lon, lat) if len(eids) else None
        if best is not None and best[1] <= radius:
            return best
        if best is not None:
            radius = best[1] * 1.01 + 1.0
            continue
        if box[0] <= rb[0] and box[1] <= rb[1] and box[2] >= rb[2] and box[3] >= rb[3]:
            return None
        radius *= 4.0


def _measure(graph, eids: np.ndarray, pt: Point, lon: float, lat: float):
    """The nearest of ``eids`` (ascending) to the point: project in TM2, measure geodesic.

    Vectorised form of ``_Line.tm.project`` / ``_Line.lonlat_at`` / ``_geodesic`` per edge,
    with the same operations, so the numbers are the same; ``argmin`` keeps the first
    (smallest edge id) of equal distances.
    """
    ll, part = shapely.get_coordinates(graph.edge_geoms[eids], return_index=True)
    x, y = _TO_TM2.transform(ll[:, 0], ll[:, 1])
    tm = shapely.linestrings(np.column_stack([x, y]), indices=part)
    along = shapely.line_locate_point(tm, pt)
    qx, qy = shapely.get_coordinates(shapely.line_interpolate_point(tm, along)).T
    qlon, qlat = _TO_LONLAT.transform(qx, qy)
    n = len(eids)
    d = _GEOD.inv(np.full(n, lon), np.full(n, lat), qlon, qlat)[2]
    k = int(np.argmin(d))
    return int(eids[k]), float(d[k]), float(along[k]), (float(qlon[k]), float(qlat[k]))


def _same_ways(a, b) -> bool:
    return [int(w) for w in a] == [int(w) for w in b]


def _find_twin(graph: RoadGraph, edge_id: int) -> int | None:
    """The reverse edge of a two-way road: from/to swapped, same ways, reversed geometry."""
    if graph.edge_oneway[edge_id]:
        return None
    a, b = graph.edge_from[edge_id], graph.edge_to[edge_id]
    ways = graph.edges["way_ids"]
    coords = shapely.get_coordinates(graph.edge_geometry(edge_id))
    for c in np.flatnonzero((graph.edge_from == b) & (graph.edge_to == a)).tolist():
        if c == edge_id or graph.edge_oneway[c]:
            continue
        if abs(graph.edge_length[c] - graph.edge_length[edge_id]) > 1e-6:
            continue
        if not _same_ways(ways.iat[c], ways.iat[edge_id]):
            continue
        other = shapely.get_coordinates(graph.edge_geometry(c))
        if other.shape == coords.shape and np.array_equal(other, coords[::-1]):
            return c
    return None


def _piece_coords(line: _Line, breaks: list[tuple[float, tuple[float, float]]]):
    """Split ``line`` at ``breaks`` [(along, lonlat)] sorted by along -> list of coord arrays."""
    pieces = []
    prev_along, prev_pt = 0.0, tuple(line.lonlat[0])
    for along, pt in [*breaks, (line.length, tuple(line.lonlat[-1]))]:
        inner = line.lonlat[(line.cum > prev_along) & (line.cum < along)]
        pieces.append(np.vstack([prev_pt, inner, pt]))
        prev_along, prev_pt = along, pt
    return pieces


def _scaled_lengths(geo: list[float], total: float, fractions: list[float]) -> list[float]:
    s = sum(geo)
    raw = [g * total / s for g in geo] if s > 0 else [f * total for f in fractions]
    raw[-1] = total - sum(raw[:-1])
    return raw


def _attr(value):
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return None
    return value


def _split_group(graph, line: _Line, group: _Group, next_edge_id: int):
    g = graph
    splits = sorted(group.splits, key=lambda s: s.along)
    pieces = _piece_coords(line, [(s.along, s.lonlat) for s in splits])
    geo = [float(_GEOD.line_length(p[:, 0], p[:, 1])) for p in pieces]
    alongs = [0.0, *[s.along for s in splits], line.length]
    fractions = [(b - a) / line.length for a, b in itertools.pairwise(alongs)]
    chain = [int(g.edge_from[group.edge_id]), *[s.node_id for s in splits],
             int(g.edge_to[group.edge_id])]

    def record(edge_id, src, frm, to, length, coords):
        row = g.edges.iloc[src]
        return {
            "edge_id": edge_id,
            "from_node": frm,
            "to_node": to,
            "length_m": length,
            "oneway": bool(g.edge_oneway[src]),
            "scooter_ok": bool(g.edge_scooter_ok[src]),
            "maxspeed_kmh": float(g.edge_maxspeed_kmh[src]),
            "highway": _attr(row["highway"]),
            "name": _attr(row["name"]),
            "geometry": LineString(coords),
        }

    out = []
    lengths = _scaled_lengths(geo, float(g.edge_length[group.edge_id]), fractions)
    for i, (coords, length) in enumerate(zip(pieces, lengths)):
        out.append(record(next_edge_id, group.edge_id, chain[i], chain[i + 1], length, coords))
        next_edge_id += 1
    if group.twin_id is not None:
        t = group.twin_id
        t_lengths = _scaled_lengths(geo[::-1], float(g.edge_length[t]), fractions[::-1])
        r_chain = chain[::-1]
        for i, (coords, length) in enumerate(zip(pieces[::-1], t_lengths)):
            out.append(record(next_edge_id, t, r_chain[i], r_chain[i + 1], length, coords[::-1]))
            next_edge_id += 1
    return out, next_edge_id


def snap_friends(
    graph: RoadGraph,
    region: Region,
    friends: list[tuple[str, float, float]],
    max_snap_m: float = 300,
    modes: Mapping[str, str] | None = None,
) -> SnapOverlay:
    """Snap ``friends`` [(friend_id, lon, lat)] onto region edges; see module docstring.

    When ``modes[friend_id] == "scooter"``, snapping skips edges where
    ``graph.edge_scooter_ok`` is False so scooters do not snap onto expressways.
    """
    overlay = SnapOverlay(graph)
    lines = _Lines(graph)
    groups: dict[int, _Group] = {}
    next_vid = -1

    for friend_id, lon, lat in friends:
        mode = modes.get(friend_id, "car") if modes else "car"
        allowed = graph.edge_scooter_ok if (mode == "scooter" and graph.has_scooter_mask) else None
        found = _nearest_edge(graph, region, lines, lon, lat, max_snap_m, allowed)
        if found is None:
            overlay.results[friend_id] = SnapResult(False, "no_road", None, None, None, None, None)
            continue
        eid, dist, along, (qlon, qlat) = found
        if dist > max_snap_m:
            overlay.results[friend_id] = SnapResult(False, "too_far", None, qlon, qlat, dist, eid)
            continue

        twin = _find_twin(graph, eid)
        canon = eid if twin is None or eid < twin else twin
        other = None if twin is None else (twin if canon == eid else eid)
        line = lines[canon]
        if canon != eid:
            along = lines[eid].length - along
        along = min(max(along, 0.0), line.length)

        if along < END_SNAP_M or line.length - along < END_SNAP_M:
            node = graph.edge_from[canon] if along < END_SNAP_M else graph.edge_to[canon]
            nlon, nlat = graph.node_lonlat(int(node))
            overlay.results[friend_id] = SnapResult(
                True, None, int(node), nlon, nlat, _geodesic(lon, lat, nlon, nlat), eid
            )
            continue

        group = groups.setdefault(canon, _Group(canon, other))
        split = next((s for s in group.splits if abs(s.along - along) <= SAME_SPOT_M), None)
        if split is None:
            split = _Split(along, next_vid, line.lonlat_at(along))
            group.splits.append(split)
            overlay.virtual_nodes[next_vid] = split.lonlat
            next_vid -= 1
        vlon, vlat = split.lonlat
        overlay.results[friend_id] = SnapResult(
            True, None, split.node_id, vlon, vlat, _geodesic(lon, lat, vlon, vlat), eid
        )

    next_edge_id = graph.max_edge_id + 1
    for canon, group in groups.items():
        added, next_edge_id = _split_group(graph, lines[canon], group, next_edge_id)
        overlay.added_edges.extend(added)
        overlay.removed_edge_ids.add(canon)
        if group.twin_id is not None:
            overlay.removed_edge_ids.add(group.twin_id)
    return overlay
