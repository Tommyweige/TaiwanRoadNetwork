"""The area this app serves: Taiwan, Penghu, Kinmen and Matsu. Change it here only."""

MIN_LNG = 117.5
MAX_LNG = 122.5
MIN_LAT = 21.5
MAX_LAT = 26.5


def bbox_string() -> str:
    return f"{MIN_LNG},{MIN_LAT},{MAX_LNG},{MAX_LAT}"


def contains(lng: float, lat: float) -> bool:
    return MIN_LNG <= lng <= MAX_LNG and MIN_LAT <= lat <= MAX_LAT
