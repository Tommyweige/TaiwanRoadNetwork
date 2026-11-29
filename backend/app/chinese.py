"""Fold place text to the Traditional spelling used in Taiwan.

OpenCC ``s2tw`` converts simplified characters, including 台 to 臺, and
resolves phrase choices such as 钟楼 to 鐘樓. It does not retarget mainland
place words, so 地鐵 stays 地鐵. Those words are then written the way the
same places are named in Taiwan (捷運, 公車, …).
"""

from __future__ import annotations

from opencc import OpenCC

_s2tw = OpenCC("s2tw")

# After s2tw, so keys are already Taiwan Traditional characters. Longest first:
# 公交車 must be replaced before 公交, or it becomes 公車車.
_TAIWAN_PLACE_WORDS = (
    ("出租車", "計程車"),
    ("公交車", "公車"),
    ("立交橋", "交流道"),
    ("地鐵", "捷運"),
    ("小區", "社區"),
    ("公交", "公車"),
)


def to_taiwan(text: str) -> str:
    """Taiwan Traditional form of ``text``. Letters keep their case."""
    converted = _s2tw.convert(text)
    for mainland, taiwan in _TAIWAN_PLACE_WORDS:
        if mainland in converted:
            converted = converted.replace(mainland, taiwan)
    return converted


def match_key(text: str) -> str:
    """``to_taiwan`` plus casefold, for comparing a query with a stored name."""
    return to_taiwan(text).casefold()
