"""Array bundle v1: a binary container for 1-D numpy arrays plus a JSON meta object.

Layout (all integers little-endian):

- bytes 0-3: ASCII ``TRNB``
- byte 4: uint8 version (2: adds ``u8``); bytes 5-7: zero
- bytes 8-11: uint32 header length H
- bytes 12..12+H: UTF-8 JSON header, compact, not ASCII-escaped::

      {"meta": {...}, "arrays": [{"name", "dtype", "length", "offset"}, ...]}

  ``dtype`` is ``f32``, ``i32``, ``u32`` or ``u8``; ``length`` counts elements;
  ``offset`` is the absolute byte position in the file, a multiple of 8.
- zero padding to a multiple of 8, then each array's raw bytes in header order,
  each starting on an 8-byte boundary (zero padding between arrays).
- the file ends at the last array's end; with no arrays it ends at the padded
  header end.

The frontend reader depends on this exact layout.
"""

import json
from collections.abc import Mapping

import numpy as np

MAGIC = b"TRNB"
VERSION = 2
PREFIX_SIZE = 12
ALIGN = 8

_CODES = {"f32": np.dtype("<f4"), "i32": np.dtype("<i4"), "u32": np.dtype("<u4"),
          "u8": np.dtype("u1")}
_KIND_TO_CODE = {("f", 4): "f32", ("i", 4): "i32", ("u", 4): "u32", ("u", 1): "u8"}


class BundleError(ValueError):
    """Raised when a bundle cannot be encoded or decoded."""


def _align(n: int) -> int:
    return -(-n // ALIGN) * ALIGN


def _code_for(name: str, arr: np.ndarray) -> str:
    code = _KIND_TO_CODE.get((arr.dtype.kind, arr.dtype.itemsize))
    if code is None:
        raise BundleError(
            f"array {name!r} has unsupported dtype {arr.dtype}; use float32, int32, uint32 or uint8"
        )
    if arr.ndim != 1:
        raise BundleError(f"array {name!r} must be 1-D, got shape {arr.shape}")
    return code


def _header_bytes(meta: Mapping, entries: list[dict]) -> bytes:
    header = {"meta": dict(meta), "arrays": entries}
    return json.dumps(header, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def encode_bundle(arrays: Mapping[str, np.ndarray], meta: Mapping) -> bytes:
    """Pack 1-D float32/int32/uint32/uint8 arrays (in mapping order) and a JSON meta object."""
    items = []
    for name, arr in arrays.items():
        arr = np.asarray(arr)
        code = _code_for(name, arr)
        items.append((name, code, arr.astype(_CODES[code], copy=False)))

    # Offsets depend on the header length, which depends on the offsets' digits.
    # Iterate until the layout stops moving (converges in a few rounds).
    offsets = [0] * len(items)
    while True:
        entries = [
            {"name": name, "dtype": code, "length": int(arr.size), "offset": off}
            for (name, code, arr), off in zip(items, offsets, strict=True)
        ]
        header = _header_bytes(meta, entries)
        pos = _align(PREFIX_SIZE + len(header))
        new_offsets = []
        for _, _, arr in items:
            new_offsets.append(pos)
            pos = _align(pos + arr.nbytes)
        if new_offsets == offsets:
            break
        offsets = new_offsets

    header_end = PREFIX_SIZE + len(header)
    if items:
        total = offsets[-1] + items[-1][2].nbytes
    else:
        total = _align(header_end)

    out = bytearray(total)
    out[0:4] = MAGIC
    out[4] = VERSION
    out[8:12] = len(header).to_bytes(4, "little")
    out[PREFIX_SIZE:header_end] = header
    for (_, _, arr), off in zip(items, offsets, strict=True):
        out[off : off + arr.nbytes] = arr.tobytes()
    return bytes(out)


def decode_bundle(data: bytes | memoryview) -> tuple[dict[str, np.ndarray], dict]:
    """Unpack a bundle into ``({name: array}, meta)``; arrays are <f4, <i4, <u4 or u1."""
    buf = memoryview(data).cast("B")
    size = len(buf)
    if size < PREFIX_SIZE:
        raise BundleError(f"data too short for bundle prefix: {size} bytes, need {PREFIX_SIZE}")
    if bytes(buf[0:4]) != MAGIC:
        raise BundleError(f"not a bundle: expected magic {MAGIC!r}, got {bytes(buf[0:4])!r}")
    if buf[4] != VERSION:
        raise BundleError(f"unsupported bundle version {buf[4]}, expected {VERSION}")

    header_len = int.from_bytes(buf[8:12], "little")
    header_end = PREFIX_SIZE + header_len
    if header_end > size:
        raise BundleError(f"header length {header_len} runs past end of data ({size} bytes)")
    try:
        header = json.loads(bytes(buf[PREFIX_SIZE:header_end]).decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise BundleError(f"bundle header is not valid UTF-8 JSON: {exc}") from exc
    if (
        not isinstance(header, dict)
        or not isinstance(header.get("meta"), dict)
        or not isinstance(header.get("arrays"), list)
    ):
        raise BundleError("bundle header must be an object with 'meta' object and 'arrays' list")

    arrays: dict[str, np.ndarray] = {}
    for i, entry in enumerate(header["arrays"]):
        try:
            name, code = entry["name"], entry["dtype"]
            length, offset = entry["length"], entry["offset"]
        except (TypeError, KeyError) as exc:
            raise BundleError(f"array entry {i} is missing a field: {exc}") from exc
        if not isinstance(name, str):
            raise BundleError(f"array entry {i} name must be a string")
        if name in arrays:
            raise BundleError(f"duplicate array name {name!r}")
        if code not in _CODES:
            raise BundleError(f"array {name!r} has unknown dtype {code!r}; expected f32, i32, u32 or u8")
        if not all(isinstance(v, int) and not isinstance(v, bool) for v in (length, offset)):
            raise BundleError(f"array {name!r} length and offset must be integers")
        if length < 0 or offset < 0:
            raise BundleError(f"array {name!r} has negative length or offset")
        if offset % ALIGN:
            raise BundleError(f"array {name!r} offset {offset} is not a multiple of {ALIGN}")
        if offset < header_end:
            raise BundleError(
                f"array {name!r} offset {offset} overlaps the header (data starts at {header_end})"
            )
        dtype = _CODES[code]
        end = offset + length * dtype.itemsize
        if end > size:
            raise BundleError(
                f"array {name!r} (bytes {offset}..{end}) runs past end of data ({size} bytes)"
            )
        arrays[name] = np.frombuffer(buf, dtype=dtype, count=length, offset=offset).copy()
    return arrays, header["meta"]
