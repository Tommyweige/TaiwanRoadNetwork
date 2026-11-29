"""Taiwan island only. Penghu, Kinmen, Matsu and the mainland are outside.

Same box as frontend/src/map/island.ts. Change both together.
Shoreline extremes, with a little sea so the coast stays inside:
富貴角 25.2995, 鵝鑾鼻 21.9022, 國聖港 120.0358, 三貂角 122.0061.
"""

MIN_LNG = 120.0
MAX_LNG = 122.06
MIN_LAT = 21.85
MAX_LAT = 25.35


def bbox_string() -> str:
    return f"{MIN_LNG},{MIN_LAT},{MAX_LNG},{MAX_LAT}"


def contains(lng: float, lat: float) -> bool:
    return MIN_LNG <= lng <= MAX_LNG and MIN_LAT <= lat <= MAX_LAT
