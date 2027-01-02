"""Build the 路口-level directed road graph from pyrosm driving-network segment rows.

Input rows are single OSM segments (consecutive nodes ``u`` -> ``v`` of a way, geometry
oriented u -> v). Output keeps only 路口 (intersections and road ends) as nodes and
merges the shape points in between into the edge geometry. See docs/spec.md 4.3-4.4.
"""

from __future__ import annotations

import re

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
from pyproj import Geod

from app.graph.scooter import compute_scooter_ok, load_scooter_overrides

DRIVABLE_HIGHWAYS = frozenset(
    {
        "motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link",
        "secondary", "secondary_link", "tertiary", "tertiary_link", "unclassified",
        "residential", "living_street", "road", "service",
    }
)
BLOCKED_ACCESS = frozenset({"no", "private", "permit", "bus"})
BLOCKED_MOTOR = frozenset({"no", "private"})
ONEWAY_FORWARD = frozenset({"yes", "true", "1"})
ONEWAY_DROP = frozenset({"reversible", "alternating"})
IMPLIED_ONEWAY_JUNCTION = frozenset({"roundabout", "circular"})
IMPLIED_ONEWAY_HIGHWAY = frozenset({"motorway", "motorway_link"})
EXCLUDED_SERVICE = frozenset({"parking_aisle", "drive-through"})

_GEOD = Geod(ellps="WGS84")

NODE_COLUMNS = ["node_id", "lon", "lat"]
EDGE_COLUMNS = [
    "edge_id", "from_node", "to_node", "length_m", "oneway", "scooter_ok",
    "maxspeed_kmh", "highway", "name", "way_ids", "geometry",
]

_MAXSPEED_NUM = re.compile(r"(\d+(?:\.\d+)?)")


def _parse_maxspeed(value: object) -> float:
    """Parse OSM ``maxspeed`` (e.g. '50', '50kmh', '50|50|30') to km/h; 0.0 if absent/invalid."""
    if value is None or (isinstance(value, float) and np.isnan(value)):
        return 0.0
    text = str(value).strip().lower()
    if not text:
        return 0.0
    nums = [float(m.group(1)) for m in _MAXSPEED_NUM.finditer(text)]
    valid = [n for n in nums if 5.0 <= n <= 130.0]
    if not valid:
        return 0.0
    # When multi-lane values differ (e.g. '50|50|30'), use the conservative median/min.
    return float(min(valid))


def _maxspeed_array(edges: pd.DataFrame) -> np.ndarray:
    if "maxspeed" not in edges.columns:
        return np.zeros(len(edges), dtype=np.float32)
    return np.fromiter(
        (_parse_maxspeed(v) for v in edges["maxspeed"].tolist()),
        dtype=np.float32,
        count=len(edges),
    )


def _tag(edges: pd.DataFrame, column: str) -> pd.Series:
    """Lower-cased string tag, '' where the column is missing or NaN."""
    if column not in edges.columns:
        return pd.Series("", index=edges.index)
    return edges[column].astype("string").str.strip().str.lower().fillna("")


def _filter_and_orient(edges: gpd.GeoDataFrame) -> pd.DataFrame:
    """Drop non-drivable rows and return segments as (a, b, oneway) with a -> b legal.

    Reverse-only (oneway=-1) segments are flipped so every oneway segment flows a -> b.
    """
    highway = _tag(edges, "highway")
    keep = highway.isin(DRIVABLE_HIGHWAYS)
    keep &= ~_tag(edges, "access").isin(BLOCKED_ACCESS)
    keep &= ~_tag(edges, "motor_vehicle").isin(BLOCKED_MOTOR)
    keep &= ~_tag(edges, "motorcar").isin(BLOCKED_MOTOR)
    keep &= ~((highway == "service") & _tag(edges, "service").isin(EXCLUDED_SERVICE))

    oneway_tag = _tag(edges, "oneway")
    keep &= ~oneway_tag.isin(ONEWAY_DROP)

    forward = oneway_tag.isin(ONEWAY_FORWARD)
    reverse = oneway_tag == "-1"
    implied = (oneway_tag != "no") & ~forward & ~reverse & (
        _tag(edges, "junction").isin(IMPLIED_ONEWAY_JUNCTION)
        | highway.isin(IMPLIED_ONEWAY_HIGHWAY)
    )
    oneway = forward | reverse | implied

    kept = keep.to_numpy()
    rev = reverse.to_numpy()[kept]
    u = edges["u"].to_numpy(dtype=np.int64)[kept]
    v = edges["v"].to_numpy(dtype=np.int64)[kept]
    geoms = edges.geometry.to_numpy()[kept]
    if rev.any():
        geoms = geoms.copy()
        geoms[rev] = shapely.reverse(geoms[rev])
    scooter_ok = compute_scooter_ok(edges, load_scooter_overrides())[kept]
    maxspeed_kmh = _maxspeed_array(edges)[kept]
    name = edges["name"] if "name" in edges.columns else pd.Series(None, index=edges.index)
    return pd.DataFrame(
        {
            "a": np.where(rev, v, u),
            "b": np.where(rev, u, v),
            "oneway": oneway.to_numpy()[kept],
            "scooter_ok": scooter_ok,
            "maxspeed_kmh": maxspeed_kmh,
            "highway": highway.to_numpy()[kept],
            "name": name.to_numpy(dtype=object)[kept],
            "way_id": edges["id"].to_numpy(dtype=np.int64)[kept],
            "geometry": geoms,
        }
    )


def _segment_lengths(coords: np.ndarray, index: np.ndarray, n: int) -> np.ndarray:
    """Geodesic length in metres of each linestring given flat coords and their owner index."""
    same = index[1:] == index[:-1]
    lon1, lat1 = coords[:-1][same, 0], coords[:-1][same, 1]
    lon2, lat2 = coords[1:][same, 0], coords[1:][same, 1]
    _, _, dist = _GEOD.inv(lon1, lat1, lon2, lat2)
    return np.bincount(index[1:][same], weights=dist, minlength=n)


def _mergeable_nodes(segs: pd.DataFrame) -> pd.Series:
    """Per OSM node: True if it is a pure shape point that a chain may pass through."""
    n = len(segs)
    seg_idx = np.arange(n)
    ends = pd.DataFrame(
        {
            "node": np.concatenate([segs["a"].to_numpy(), segs["b"].to_numpy()]),
            "other": np.concatenate([segs["b"].to_numpy(), segs["a"].to_numpy()]),
            "seg": np.concatenate([seg_idx, seg_idx]),
            "oneway": np.concatenate([segs["oneway"].to_numpy()] * 2),
            "scooter_ok": np.concatenate([segs["scooter_ok"].to_numpy()] * 2),
            "maxspeed_kmh": np.concatenate([segs["maxspeed_kmh"].to_numpy()] * 2),
            "is_tail": np.concatenate([np.ones(n, bool), np.zeros(n, bool)]),
            "highway": np.concatenate([segs["highway"].to_numpy()] * 2),
        }
    )
    g = ends.groupby("node", sort=False)
    stats = pd.DataFrame(
        {
            "count": g.size(),
            "neighbours": g["other"].nunique(),
            "highways": g["highway"].nunique(),
            "scooter_oks": g["scooter_ok"].nunique(),
            "maxspeeds": g["maxspeed_kmh"].nunique(),
            "oneways": g["oneway"].sum(),
            "tails": g["is_tail"].sum(),
        }
    )
    self_loop_nodes = segs.loc[segs["a"] == segs["b"], "a"].unique()
    consistent = (stats["oneways"] == 0) | ((stats["oneways"] == 2) & (stats["tails"] == 1))
    merge = (
        (stats["count"] == 2)
        & (stats["neighbours"] == 2)
        & (stats["highways"] == 1)
        & (stats["scooter_oks"] == 1)
        & (stats["maxspeeds"] == 1)
    )
    merge &= consistent
    merge[merge.index.isin(self_loop_nodes)] = False
    return merge, ends


def build_graph(edges: gpd.GeoDataFrame) -> tuple[pd.DataFrame, gpd.GeoDataFrame]:
    """Collapse OSM segment rows into a directed multigraph whose nodes are 路口 only."""
    segs = _filter_and_orient(edges)
    n = len(segs)
    if n == 0:
        empty_nodes = pd.DataFrame({c: pd.Series(dtype=t) for c, t in
                                    [("node_id", "int64"), ("lon", "float64"), ("lat", "float64")]})
        empty_edges = gpd.GeoDataFrame(
            {c: [] for c in EDGE_COLUMNS[:-1]}, geometry=gpd.GeoSeries([], crs="EPSG:4326")
        )
        return empty_nodes, empty_edges

    coords, cidx = shapely.get_coordinates(segs["geometry"].to_numpy(), return_index=True)
    coords = coords[:, :2]
    seg_len = _segment_lengths(coords, cidx, n)
    starts = np.searchsorted(cidx, np.arange(n))
    stops = np.searchsorted(cidx, np.arange(n), side="right")

    merge_s, ends = _mergeable_nodes(segs)
    merge = dict(zip(merge_s.index.tolist(), merge_s.to_numpy().tolist()))

    # Two incident segments for each mergeable node.
    m_ends = ends[ends["node"].map(merge_s).to_numpy()].sort_values(["node", "seg"])
    m_nodes = m_ends["node"].to_numpy()[::2].tolist()
    m_segs = m_ends["seg"].to_numpy().reshape(-1, 2).tolist()
    adj = dict(zip(m_nodes, m_segs))

    a = segs["a"].to_numpy().tolist()
    b = segs["b"].to_numpy().tolist()
    used = np.zeros(n, dtype=bool)
    chains: list[tuple[int, list[tuple[int, bool]]]] = []

    def walk(start: int, s: int) -> None:
        path = []
        node = start
        while True:
            used[s] = True
            fwd = a[s] == node
            nxt = b[s] if fwd else a[s]
            path.append((s, fwd))
            if not merge[nxt]:
                break
            pair = adj[nxt]
            s = pair[0] if pair[1] == s else pair[1]
            node = nxt
        chains.append((start, path))

    junction_ends = ends[~ends["node"].map(merge_s).to_numpy()]
    for node, s in zip(junction_ends["node"].tolist(), junction_ends["seg"].tolist()):
        if not used[s]:
            walk(node, s)

    # Isolated rings: every node on them is mergeable. Promote the smallest node id.
    oneway_arr = segs["oneway"].to_numpy()
    for s0 in np.flatnonzero(~used).tolist():
        if used[s0]:
            continue
        ring_nodes = [a[s0]]
        node, s = b[s0], s0
        while node != a[s0]:
            ring_nodes.append(node)
            pair = adj[node]
            s = pair[0] if pair[1] == s else pair[1]
            node = b[s] if a[s] == node else a[s]
        m = min(ring_nodes)
        merge[m] = False
        first, second = adj[m]
        start_seg = first if (not oneway_arr[first] or a[first] == m) else second
        walk(m, start_seg)

    return _assemble(chains, segs, coords, starts, stops, seg_len)


def _number_edges(edges: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Sort edges deterministically and assign edge_id 0..n-1 (needs a first_way column)."""
    out = edges.sort_values(
        ["from_node", "to_node", "length_m", "first_way"], kind="stable"
    ).reset_index(drop=True)
    out.insert(0, "edge_id", np.arange(len(out), dtype=np.int64))
    cols = [c for c in EDGE_COLUMNS if c in out.columns]
    return out[cols]


def _assemble(chains, segs, coords, starts, stops, seg_len):
    oneway_arr = segs["oneway"].to_numpy()
    scooter_arr = segs["scooter_ok"].to_numpy()
    maxspeed_arr = segs["maxspeed_kmh"].to_numpy()
    highway_arr = segs["highway"].to_numpy()
    name_arr = segs["name"].to_numpy()
    way_arr = segs["way_id"].to_numpy()
    a = segs["a"].to_numpy()
    b = segs["b"].to_numpy()

    rows_from, rows_to, rows_len, rows_oneway, rows_scooter, rows_ms, rows_hw, rows_name, rows_ways = (
        [], [], [], [], [], [], [], [], []
    )
    coord_parts: list[np.ndarray] = []

    def emit(path, oneway):
        first_seg, first_fwd = path[0]
        last_seg, last_fwd = path[-1]
        rows_from.append(int(a[first_seg] if first_fwd else b[first_seg]))
        rows_to.append(int(b[last_seg] if last_fwd else a[last_seg]))
        parts = []
        length = 0.0
        name = None
        ways: list[int] = []
        for i, (s, fwd) in enumerate(path):
            c = coords[starts[s]:stops[s]]
            if not fwd:
                c = c[::-1]
            parts.append(c if i == 0 else c[1:])
            length += seg_len[s]
            nm = name_arr[s]
            if name is None and isinstance(nm, str) and nm:
                name = nm
            w = int(way_arr[s])
            if w not in ways:
                ways.append(w)
        coord_parts.append(np.concatenate(parts))
        rows_len.append(length)
        rows_oneway.append(oneway)
        rows_scooter.append(bool(scooter_arr[first_seg]))
        rows_ms.append(float(maxspeed_arr[first_seg]))
        rows_hw.append(highway_arr[first_seg])
        rows_name.append(name)
        rows_ways.append(ways)

    for _start, path in chains:
        s0, fwd0 = path[0]
        if oneway_arr[s0]:
            if not fwd0:
                path = [(s, not f) for s, f in reversed(path)]
            emit(path, True)
        else:
            emit(path, False)
            emit([(s, not f) for s, f in reversed(path)], False)

    lengths = np.array([len(p) for p in coord_parts])
    flat = np.concatenate(coord_parts)
    geoms = shapely.linestrings(flat, indices=np.repeat(np.arange(len(coord_parts)), lengths))

    out = gpd.GeoDataFrame(
        {
            "from_node": np.array(rows_from, dtype=np.int64),
            "to_node": np.array(rows_to, dtype=np.int64),
            "length_m": np.array(rows_len, dtype=np.float64),
            "oneway": np.array(rows_oneway, dtype=bool),
            "scooter_ok": np.array(rows_scooter, dtype=bool),
            "maxspeed_kmh": np.array(rows_ms, dtype=np.float32),
            "highway": pd.Series(rows_hw, dtype=object),
            "name": pd.Series(rows_name, dtype=object),
            "way_ids": pd.Series(rows_ways, dtype=object),
            "first_way": np.array([w[0] for w in rows_ways], dtype=np.int64),
        },
        geometry=geoms,
        crs="EPSG:4326",
    )
    out = _number_edges(out)

    # Node coordinates come from edge endpoints (start for sources, end for sink-only nodes).
    line_geoms = out.geometry.to_numpy()
    first_pt = shapely.get_point(line_geoms, 0)
    last_pt = shapely.get_point(line_geoms, -1)
    node_xy = pd.DataFrame(
        {
            "node_id": np.concatenate([out["from_node"].to_numpy(), out["to_node"].to_numpy()]),
            "lon": np.concatenate([shapely.get_x(first_pt), shapely.get_x(last_pt)]),
            "lat": np.concatenate([shapely.get_y(first_pt), shapely.get_y(last_pt)]),
        }
    )
    nodes = (
        node_xy.drop_duplicates("node_id")
        .sort_values("node_id")
        .reset_index(drop=True)[NODE_COLUMNS]
    )
    nodes["node_id"] = nodes["node_id"].astype(np.int64)
    return nodes, out


def prune_to_strong_cores(
    nodes: pd.DataFrame, edges: gpd.GeoDataFrame
) -> tuple[pd.DataFrame, gpd.GeoDataFrame]:
    """Keep only the largest strongly connected component of each weak component.

    Weak components are islands (本島、澎湖、金門 ...); none is dropped. Inside each, nodes
    that cannot both reach and be reached from the core (one-way dead ends, sources, sinks)
    are removed with every edge touching them. Ties go to the core holding the smallest
    node id. Edge ids are renumbered with build_graph's sort rule.
    """
    import networkx as nx

    if len(edges) == 0:
        return nodes.copy(), edges.copy()

    g = nx.DiGraph()
    g.add_nodes_from(nodes["node_id"].tolist())
    g.add_edges_from(zip(edges["from_node"].tolist(), edges["to_node"].tolist()))

    weak_of: dict[int, int] = {}
    for i, comp in enumerate(nx.weakly_connected_components(g)):
        for n in comp:
            weak_of[n] = i
    best: dict[int, tuple[int, int, set]] = {}
    for comp in nx.strongly_connected_components(g):
        any_node = next(iter(comp))
        w = weak_of[any_node]
        key = (len(comp), -min(comp))
        if w not in best or key > best[w][:2]:
            best[w] = (*key, comp)
    keep = set().union(*(c for _, _, c in best.values()))

    node_mask = nodes["node_id"].isin(keep)
    edge_mask = edges["from_node"].isin(keep) & edges["to_node"].isin(keep)
    kept_nodes = nodes[node_mask].sort_values("node_id").reset_index(drop=True)
    kept_edges = edges[edge_mask].drop(columns="edge_id")
    kept_edges["first_way"] = [int(w[0]) for w in kept_edges["way_ids"]]
    return kept_nodes, _number_edges(kept_edges)
