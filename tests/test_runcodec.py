"""Bundle v2 codec (app.runcodec): exact round trips on the 1e-6 degree grid."""

import numpy as np
import pytest
from app.runcodec import (
    UNIT,
    _twins,
    decode_playback,
    decode_roads,
    encode_playback,
    encode_roads,
    quantize,
    unvarints,
    varints,
)


@pytest.mark.parametrize("values", [[], [0], [1, -1, 63, -64, 64, -65], [2**40, -(2**40)],
                                    list(range(-300, 300, 7))])
def test_varints_round_trip(values):
    a = np.array(values, dtype=np.int64)
    assert unvarints(varints(a)).tolist() == a.tolist()


def test_small_values_take_one_byte():
    assert len(varints(np.array([0, 1, -1, 63, -64]))) == 5


def _roads():
    # 0 -(a)- 1 two-way with a bend (two edges, reversed geometry), 1 -> 2 one-way straight,
    # 2 -> 0 with a bend that is NOT the reverse of anything.
    lon = np.array([121.0, 121.001, 121.002])
    lat = np.array([25.0, 25.0, 25.001])
    bend = [(121.0, 25.0), (121.0005, 25.0002), (121.001, 25.0)]
    geoms = [bend, bend[::-1], [(121.001, 25.0), (121.002, 25.001)],
             [(121.002, 25.001), (121.0012345, 25.0006789), (121.0, 25.0)]]
    frm, to = np.array([0, 1, 1, 2]), np.array([1, 0, 2, 0])
    offsets = np.concatenate([[0], np.cumsum([len(g) for g in geoms])])
    coords = np.array([p for g in geoms for p in g]).ravel()
    return lon, lat, frm, to, offsets, coords


def test_roads_round_trip_on_the_grid():
    lon, lat, frm, to, offsets, coords = _roads()
    got = decode_roads(encode_roads(lon, lat, frm, to, offsets, coords))
    assert got["edgeFrom"].tolist() == frm.tolist()
    assert got["edgeTo"].tolist() == to.tolist()
    assert got["coordOffsets"].tolist() == offsets.tolist()
    assert np.allclose(got["nodeLon"], lon, rtol=0, atol=UNIT / 2 + 1e-12)
    assert np.allclose(got["coords"], coords, rtol=0, atol=UNIT / 2 + 1e-12)


def test_twin_is_the_reversed_earlier_edge_only():
    _lon, _lat, frm, to, offsets, coords = _roads()
    pts = coords.reshape(-1, 2)
    qx, qy = quantize(pts[:, 0], pts[:, 1])
    assert _twins(frm, to, offsets, qx, qy).tolist() == [-1, 0, -1, -1]


def test_hash_collisions_are_checked_point_by_point():
    # Same ends swapped and same count, different middle point: never twins.
    frm, to = np.array([0, 1]), np.array([1, 0])
    offsets = np.array([0, 3, 6])
    qx = np.array([0, 5, 10, 10, 6, 0])
    qy = np.zeros(6, dtype=np.int64)
    assert _twins(frm, to, offsets, qx, qy).tolist() == [-1, -1]


def test_playback_round_trip_and_rebuilt_discovery():
    # Edges 0:0->1, 1:0->2, 2:1->3, 3:2->3; settle 0, 1, 2, 3.
    frm, to = np.array([0, 0, 1, 2]), np.array([1, 2, 3, 3])
    friend = {"friendId": "a", "color": "#123456", "stepCount": 4,
              "settleNode": np.array([0, 1, 2, 3]), "settleDist": np.array([0, 1.5, 2.25, 3.0001]),
              "settlePredEdge": np.array([-1, 0, 1, 2])}
    (got,), meta = decode_playback(encode_playback([friend]), frm, to, 4)
    assert meta["friends"] == [{"friendId": "a", "color": "#123456", "stepCount": 4}]
    assert got["settleNode"].tolist() == [0, 1, 2, 3]
    assert got["settleStep"].tolist() == [1, 2, 3, 4]
    assert got["settleDist"].tolist() == [0, 1.5, 2.25, 3.0]
    assert got["settlePredEdge"].tolist() == [-1, 0, 1, 2]
    assert got["discoverNode"].tolist() == [0, 1, 2, 3]
    assert got["discoverStep"].tolist() == [0, 1, 1, 2]
