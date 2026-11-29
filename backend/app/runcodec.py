"""Compact encodings of a run's ``roads`` and ``playback`` bundles (bundle format v2).

Both are array bundles (``app.bundle``) whose arrays are mostly ``u8`` byte streams of
zigzag LEB128 varints, usually of deltas. The frontend reader (``api/bundle.ts``)
mirrors ``decode_roads`` / ``decode_playback`` here, which tests use.

Roads (``meta.kind == "roads"``):
- coordinates are integers in ``UNIT`` degrees (1e-6, about 0.1 m) from ``ORIGIN``;
  that is finer than the float32 of v1 (about 0.8 m at longitude 121);
- ``nodeX`` / ``nodeY``: delta-coded node coordinates;
- ``edgeFrom`` / ``edgeTo``: delta-coded node indices;
- ``edgeTwin``: per edge, 0 when the edge carries its own geometry, else ``k`` > 0 when
  its geometry is exactly edge ``e - k``'s reversed (the other direction of a two-way
  road); checked point by point before it is used;
- ``innerCount`` / ``innerX`` / ``innerY``: for each edge with its own geometry, the
  shape points between its end nodes, each a delta from the previous point (the first
  from the from-node). The end points are the end nodes' coordinates.

Playback (``meta.kind == "playback"``), per friend ``i``:
- ``i.settleNode``: delta-coded node indices in settle order;
- ``i.settleDist``: delta-coded distances in millimetres (rounded);
- ``i.settlePredEdge``: delta-coded predecessor edge index + 1 (0 for the source).
The settle step of the k-th settled node is k + 1. The first discovery of each node is
not sent: expanding the settled nodes in order (all but the last), out-edges in edge
order, every node seen for the first time is discovered at that step; the source at 0.
"""

from __future__ import annotations

import numpy as np

from app.bundle import decode_bundle, encode_bundle

ORIGIN = (119.0, 21.0)
UNIT = 1e-6
DIST_SCALE = 1000.0  # millimetres

_HASH_BASE = np.uint64(0x9E3779B97F4A7C15)


# --- varints ---------------------------------------------------------------------------


def varints(values: np.ndarray) -> np.ndarray:
    """Zigzag LEB128 bytes of int64 ``values`` (uint8 array)."""
    v = np.asarray(values, dtype=np.int64)
    z = ((v << 1) ^ (v >> 63)).astype(np.uint64)
    nbytes = np.ones(len(z), dtype=np.int64)
    rest = z >> np.uint64(7)
    while rest.any():
        nbytes += rest > 0
        rest >>= np.uint64(7)
    out = np.zeros(int(nbytes.sum()), dtype=np.uint8)
    start = np.cumsum(nbytes) - nbytes
    i = 0
    while True:
        live = nbytes > i
        if not live.any():
            return out
        byte = (z[live] & np.uint64(0x7F)).astype(np.uint8)
        byte |= np.where(nbytes[live] > i + 1, 0x80, 0).astype(np.uint8)
        out[start[live] + i] = byte
        z[live] >>= np.uint64(7)
        i += 1


def unvarints(data: np.ndarray) -> np.ndarray:
    """Inverse of ``varints`` (int64 array)."""
    b = np.asarray(data, dtype=np.uint8)
    ends = np.flatnonzero(b < 0x80)
    starts = np.concatenate([[0], ends[:-1] + 1]).astype(np.int64)
    z = np.zeros(len(ends), dtype=np.uint64)
    shift = 0
    for k in range(int((ends - starts).max(initial=-1)) + 1):
        live = starts + k <= ends
        part = (b[starts[live] + k] & 0x7F).astype(np.uint64)
        z[live] |= part << np.uint64(shift)
        shift += 7
    return ((z >> np.uint64(1)).astype(np.int64)) ^ -((z & np.uint64(1)).astype(np.int64))


def _delta(a: np.ndarray) -> np.ndarray:
    return np.diff(np.asarray(a, dtype=np.int64), prepend=0)


def _undelta(a: np.ndarray) -> np.ndarray:
    return np.cumsum(a, dtype=np.int64)


# --- roads -----------------------------------------------------------------------------


def quantize(lon: np.ndarray, lat: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    return (np.round((np.asarray(lon) - ORIGIN[0]) / UNIT).astype(np.int64),
            np.round((np.asarray(lat) - ORIGIN[1]) / UNIT).astype(np.int64))


def _twins(frm, to, offsets, qx, qy) -> np.ndarray:
    """Per edge, the earlier edge whose geometry is this one's reversed (else -1)."""
    n_edges = len(frm)
    twin = np.full(n_edges, -1, dtype=np.int64)
    if n_edges == 0:
        return twin
    counts = np.diff(offsets)
    edge_of = np.repeat(np.arange(n_edges), counts)
    i = np.arange(len(qx)) - offsets[:-1][edge_of]
    rev_i = counts[edge_of] - 1 - i
    powers = np.cumprod(np.full(int(counts.max()), _HASH_BASE, dtype=np.uint64), dtype=np.uint64)
    val = (qx.astype(np.uint64) * np.uint64(1_000_003)) ^ qy.astype(np.uint64)
    with np.errstate(over="ignore"):
        fwd = np.add.reduceat(val * powers[i], offsets[:-1])
        rev = np.add.reduceat(val * powers[rev_i], offsets[:-1])

        def key(a, b, h):
            k = a.astype(np.uint64) * np.uint64(0x100000001B3) + b.astype(np.uint64)
            k = k * np.uint64(0x100000001B3) + counts.astype(np.uint64)
            return k * np.uint64(0x100000001B3) + h

        own, flipped = key(frm, to, fwd), key(to, frm, rev)
    order = np.argsort(own, kind="stable")  # equal keys keep edge order: first is smallest
    found = np.minimum(np.searchsorted(own[order], flipped), n_edges - 1)
    cand = order[found]
    e = np.flatnonzero((own[order][found] == flipped) & (cand < np.arange(n_edges)))
    t = cand[e]
    # Exact check (hashes can collide): same ends swapped, same count, reversed points.
    ok = (frm[e] == to[t]) & (to[e] == frm[t]) & (counts[e] == counts[t])
    e, t = e[ok], t[ok]
    pe = np.repeat(offsets[e], counts[e]) + _ramp(counts[e])
    pt = np.repeat(offsets[t] + counts[t] - 1, counts[t]) - _ramp(counts[t])
    same = (qx[pe] == qx[pt]) & (qy[pe] == qy[pt])
    bad = np.zeros(len(e), dtype=bool)
    np.logical_or.at(bad, np.repeat(np.arange(len(e)), counts[e]), ~same)
    twin[e[~bad]] = t[~bad]
    return twin


def _ramp(counts: np.ndarray) -> np.ndarray:
    """0..c-1 for each count, concatenated."""
    total = int(counts.sum())
    starts = np.cumsum(counts) - counts
    return np.arange(total) - np.repeat(starts, counts)


def encode_roads(lon, lat, edge_from, edge_to, offsets, coords) -> bytes:
    """``coords`` is flat lon, lat per point; ``offsets`` counts points (n_edges + 1)."""
    nx, ny = quantize(lon, lat)
    pts = np.asarray(coords, dtype=np.float64).reshape(-1, 2)
    qx, qy = quantize(pts[:, 0], pts[:, 1])
    frm = np.asarray(edge_from, dtype=np.int64)
    to = np.asarray(edge_to, dtype=np.int64)
    offsets = np.asarray(offsets, dtype=np.int64)
    counts = np.diff(offsets)
    if (counts < 2).any():
        raise ValueError("every edge needs at least two points")
    # End points are taken from the end nodes.
    qx[offsets[:-1]], qy[offsets[:-1]] = nx[frm], ny[frm]
    qx[offsets[1:] - 1], qy[offsets[1:] - 1] = nx[to], ny[to]

    twin = _twins(frm, to, offsets, qx, qy)
    own = twin < 0
    inner = np.ones(len(qx), dtype=bool)
    inner[offsets[:-1]] = False
    inner[offsets[1:] - 1] = False
    inner &= np.repeat(own, counts)
    dx = np.diff(qx, prepend=0)[inner]
    dy = np.diff(qy, prepend=0)[inner]
    arrays = {
        "nodeX": varints(_delta(nx)),
        "nodeY": varints(_delta(ny)),
        "edgeFrom": varints(_delta(frm)),
        "edgeTo": varints(_delta(to)),
        "edgeTwin": varints(np.where(own, 0, np.arange(len(frm)) - twin)),
        "innerCount": varints(counts[own] - 2),
        "innerX": varints(dx),
        "innerY": varints(dy),
    }
    meta = {"kind": "roads", "origin": list(ORIGIN), "unit": UNIT,
            "nodes": len(nx), "edges": len(frm)}
    return encode_bundle(arrays, meta)


def decode_roads(data: bytes) -> dict[str, np.ndarray]:
    """Arrays shaped like v1: nodeLon/Lat, edgeFrom/To, coordOffsets, coords (float64)."""
    a, meta = decode_bundle(data)
    (ox, oy), unit = meta["origin"], meta["unit"]
    nx, ny = _undelta(unvarints(a["nodeX"])), _undelta(unvarints(a["nodeY"]))
    frm, to = _undelta(unvarints(a["edgeFrom"])), _undelta(unvarints(a["edgeTo"]))
    twin_gap = unvarints(a["edgeTwin"])
    inner_count = iter(unvarints(a["innerCount"]).tolist())
    dx, dy = unvarints(a["innerX"]), unvarints(a["innerY"])
    pos = 0
    geoms: list[np.ndarray] = []
    for e in range(len(frm)):
        if twin_gap[e]:
            geoms.append(geoms[e - int(twin_gap[e])][::-1])
            continue
        c = next(inner_count)
        x = nx[frm[e]] + np.cumsum(dx[pos:pos + c])
        y = ny[frm[e]] + np.cumsum(dy[pos:pos + c])
        pos += c
        geoms.append(np.column_stack([
            np.concatenate([[nx[frm[e]]], x, [nx[to[e]]]]),
            np.concatenate([[ny[frm[e]]], y, [ny[to[e]]]]),
        ]))
    q = np.concatenate(geoms) if geoms else np.zeros((0, 2), dtype=np.int64)
    offsets = np.concatenate([[0], np.cumsum([len(g) for g in geoms])]).astype(np.int64)
    return {
        "nodeLon": ox + nx * unit, "nodeLat": oy + ny * unit,
        "edgeFrom": frm, "edgeTo": to, "coordOffsets": offsets,
        "coords": np.column_stack([ox + q[:, 0] * unit, oy + q[:, 1] * unit]).ravel(),
    }


# --- playback --------------------------------------------------------------------------


def encode_playback(friends: list[dict]) -> bytes:
    """``friends``: friendId, color, stepCount, settleNode, settleDist, settlePredEdge."""
    arrays = {}
    for i, f in enumerate(friends):
        mm = np.round(np.asarray(f["settleDist"], dtype=np.float64) * DIST_SCALE)
        arrays[f"{i}.settleNode"] = varints(_delta(f["settleNode"]))
        arrays[f"{i}.settleDist"] = varints(_delta(mm.astype(np.int64)))
        arrays[f"{i}.settlePredEdge"] = varints(_delta(np.asarray(f["settlePredEdge"]) + 1))
    meta = {"kind": "playback", "distScale": DIST_SCALE, "friends": [
        {"friendId": f["friendId"], "color": f["color"], "stepCount": f["stepCount"]}
        for f in friends
    ]}
    return encode_bundle(arrays, meta)


def decode_playback(data: bytes, edge_from: np.ndarray, edge_to: np.ndarray,
                    node_count: int) -> tuple[list[dict], dict]:
    """Friends' arrays (with settleStep and discovery rebuilt) and the meta."""
    a, meta = decode_bundle(data)
    order = np.argsort(np.asarray(edge_from), kind="stable")
    indptr = np.concatenate([[0], np.cumsum(np.bincount(edge_from, minlength=node_count))])
    out = []
    for i, f in enumerate(meta["friends"]):
        settle = _undelta(unvarints(a[f"{i}.settleNode"]))
        seen = np.zeros(node_count, dtype=bool)
        disc_node, disc_step = [], []
        if len(settle):
            seen[settle[0]] = True
            disc_node.append(int(settle[0]))
            disc_step.append(0)
        for k in range(len(settle) - 1):
            u = settle[k]
            for e in order[indptr[u]:indptr[u + 1]]:
                v = edge_to[e]
                if not seen[v]:
                    seen[v] = True
                    disc_node.append(int(v))
                    disc_step.append(k + 1)
        out.append({
            **f,
            "settleNode": settle,
            "settleStep": np.arange(1, len(settle) + 1),
            "settleDist": _undelta(unvarints(a[f"{i}.settleDist"])) / meta["distScale"],
            "settlePredEdge": _undelta(unvarints(a[f"{i}.settlePredEdge"])) - 1,
            "discoverNode": np.array(disc_node, dtype=np.int64),
            "discoverStep": np.array(disc_step, dtype=np.int64),
        })
    return out, meta
