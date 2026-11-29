"""Array bundle v1: binary container for numpy arrays plus a JSON meta object."""

import json
import struct

import numpy as np
import pytest
from app.bundle import BundleError, decode_bundle, encode_bundle


def _header(data: bytes) -> dict:
    (length,) = struct.unpack_from("<I", data, 8)
    return json.loads(data[12 : 12 + length].decode("utf-8"))


def test_round_trip_keeps_names_order_dtypes_values_and_meta():
    arrays = {
        "weight": np.array([1.5, -2.25, 3.0], dtype=np.float32),
        "node": np.array([-7, 0, 2147483647, 5], dtype=np.int32),
        "edge": np.array([4294967295, 1], dtype=np.uint32),
    }
    meta = {"城市": "臺北市", "count": 3, "nested": {"ok": True}}

    got_arrays, got_meta = decode_bundle(encode_bundle(arrays, meta))

    assert list(got_arrays) == ["weight", "node", "edge"]
    assert got_arrays["weight"].dtype == np.dtype("<f4")
    assert got_arrays["node"].dtype == np.dtype("<i4")
    assert got_arrays["edge"].dtype == np.dtype("<u4")
    for name, arr in arrays.items():
        np.testing.assert_array_equal(got_arrays[name], arr)
    assert got_meta == meta


def test_decode_accepts_memoryview():
    data = encode_bundle({"a": np.arange(4, dtype=np.int32)}, {"k": 1})
    got_arrays, got_meta = decode_bundle(memoryview(data))
    np.testing.assert_array_equal(got_arrays["a"], np.arange(4))
    assert got_meta == {"k": 1}


def test_every_array_offset_is_8_aligned_and_layout_is_tight():
    arrays = {
        "a": np.arange(3, dtype=np.int32),  # 12 bytes -> needs padding
        "b": np.arange(5, dtype=np.float32),
        "c": np.arange(1, dtype=np.uint32),
    }
    data = encode_bundle(arrays, {"x": "y"})
    entries = _header(data)["arrays"]

    assert [e["name"] for e in entries] == ["a", "b", "c"]
    assert [e["dtype"] for e in entries] == ["i32", "f32", "u32"]
    assert [e["length"] for e in entries] == [3, 5, 1]
    for e in entries:
        assert e["offset"] % 8 == 0
    assert entries[1]["offset"] == entries[0]["offset"] + 16
    assert entries[2]["offset"] == entries[1]["offset"] + 24
    # Total length is the end of the last array, no trailing padding.
    assert len(data) == entries[2]["offset"] + 4


def test_exact_bytes_for_small_i32_bundle():
    """Pins the wire format. The frontend reader is checked against the same bytes."""
    data = encode_bundle({"a": np.array([1, 2, 3], dtype=np.int32)}, {})

    header = b'{"meta":{},"arrays":[{"name":"a","dtype":"i32","length":3,"offset":88}]}'
    assert len(header) == 72
    expected = (
        bytes.fromhex("54524e42" "02" "000000" "48000000")  # TRNB, v2, pad, H=72
        + header  # bytes 12..84
        + bytes(4)  # pad to 88
        + bytes.fromhex("01000000" "02000000" "03000000")
    )
    assert len(expected) == 100
    assert data == expected


def test_header_json_is_compact_and_not_ascii_escaped():
    data = encode_bundle({}, {"名": "值"})
    (length,) = struct.unpack_from("<I", data, 8)
    raw = data[12 : 12 + length]
    assert raw == '{"meta":{"名":"值"},"arrays":[]}'.encode()


def test_no_arrays_round_trips_and_is_padded_to_8():
    data = encode_bundle({}, {"empty": True})
    (length,) = struct.unpack_from("<I", data, 8)
    assert len(data) % 8 == 0
    assert len(data) == (12 + length + 7) // 8 * 8
    assert data[12 + length :] == bytes(len(data) - 12 - length)
    got_arrays, got_meta = decode_bundle(data)
    assert got_arrays == {}
    assert got_meta == {"empty": True}


def test_empty_array_round_trips():
    arrays = {
        "none": np.array([], dtype=np.float32),
        "after": np.array([9], dtype=np.uint32),
    }
    got_arrays, _ = decode_bundle(encode_bundle(arrays, {}))
    assert got_arrays["none"].dtype == np.dtype("<f4")
    assert got_arrays["none"].shape == (0,)
    np.testing.assert_array_equal(got_arrays["after"], [9])


def test_big_endian_input_is_written_little_endian():
    arr = np.array([1, 256], dtype=">i4")
    data = encode_bundle({"a": arr}, {})
    offset = _header(data)["arrays"][0]["offset"]
    assert data[offset : offset + 8] == bytes.fromhex("0100000000010000")


@pytest.mark.parametrize("dtype", [np.float64, np.int64, np.int16, np.int8, np.bool_])
def test_encode_rejects_unsupported_dtype(dtype):
    with pytest.raises(BundleError, match="bad"):
        encode_bundle({"bad": np.zeros(2, dtype=dtype)}, {})


def test_encode_rejects_multidimensional_array():
    with pytest.raises(BundleError, match="grid"):
        encode_bundle({"grid": np.zeros((2, 2), dtype=np.float32)}, {})


def _valid() -> bytes:
    return encode_bundle({"a": np.arange(3, dtype=np.int32)}, {"k": "v"})


def _with_header(header: dict | bytes) -> bytes:
    raw = header if isinstance(header, bytes) else json.dumps(header).encode()
    return b"TRNB\x02\x00\x00\x00" + struct.pack("<I", len(raw)) + raw + bytes(64)


def test_decode_rejects_wrong_magic():
    data = b"XXXX" + _valid()[4:]
    with pytest.raises(BundleError, match="TRNB"):
        decode_bundle(data)


def test_decode_rejects_wrong_version():
    data = bytearray(_valid())
    data[4] = 1
    with pytest.raises(BundleError, match="version"):
        decode_bundle(bytes(data))


@pytest.mark.parametrize("cut", [0, 3, 8, 11, 20, 90, 95, 107])
def test_decode_rejects_truncated_data(cut):
    data = _valid()
    assert len(data) == 108  # sanity: cuts below all land inside the file
    with pytest.raises(BundleError):
        decode_bundle(data[:cut])


def test_decode_rejects_array_past_end():
    data = _valid()[:-1]
    with pytest.raises(BundleError, match="a"):
        decode_bundle(data)


def test_decode_rejects_misaligned_offset():
    header = {"meta": {}, "arrays": [{"name": "a", "dtype": "i32", "length": 1, "offset": 12}]}
    with pytest.raises(BundleError, match="8"):
        decode_bundle(_with_header(header))


def test_decode_rejects_unknown_dtype():
    header = {"meta": {}, "arrays": [{"name": "a", "dtype": "f64", "length": 1, "offset": 0}]}
    with pytest.raises(BundleError, match="f64"):
        decode_bundle(_with_header(header))


def test_decode_rejects_invalid_json_header():
    with pytest.raises(BundleError, match="JSON"):
        decode_bundle(_with_header(b"{not json"))


def _with_entries(entries: list[dict]) -> bytes:
    """Bundle whose header lists ``entries``; ``offset: None`` becomes the first data slot."""

    def raw(off: int) -> bytes:
        filled = [{**e, "offset": off if e["offset"] is None else e["offset"]} for e in entries]
        return json.dumps({"meta": {}, "arrays": filled}).encode()

    data_start = 0
    while (12 + len(raw(data_start)) + 7) // 8 * 8 != data_start:
        data_start = (12 + len(raw(data_start)) + 7) // 8 * 8
    return _with_header(raw(data_start))


def test_decode_accepts_hand_built_entries():
    data = _with_entries([{"name": "a", "dtype": "i32", "length": 2, "offset": None}])
    got_arrays, _ = decode_bundle(data)
    np.testing.assert_array_equal(got_arrays["a"], [0, 0])


def test_decode_rejects_duplicate_array_names():
    entry = {"name": "a", "dtype": "i32", "length": 2, "offset": None}
    with pytest.raises(BundleError, match="duplicate"):
        decode_bundle(_with_entries([entry, entry]))


@pytest.mark.parametrize("offset", [0, 8, 16])
def test_decode_rejects_array_overlapping_header(offset):
    entry = {"name": "a", "dtype": "i32", "length": 1, "offset": offset}
    with pytest.raises(BundleError, match="header"):
        decode_bundle(_with_entries([entry]))


def test_decode_rejects_header_without_required_fields():
    with pytest.raises(BundleError):
        decode_bundle(_with_header({"meta": {}}))


def test_u8_arrays_round_trip():
    data = encode_bundle({"b": np.array([0, 127, 255], dtype=np.uint8)}, {})
    arrays, _ = decode_bundle(data)
    assert arrays["b"].dtype == np.uint8 and arrays["b"].tolist() == [0, 127, 255]
