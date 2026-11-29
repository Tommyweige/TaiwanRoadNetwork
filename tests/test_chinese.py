"""Simplified input folded to the Taiwan Traditional spelling used in place names."""

from app.chinese import match_key, to_taiwan


def test_simplified_characters_become_taiwan_traditional():
    assert to_taiwan("台北") == "臺北"
    assert to_taiwan("臺北") == "臺北"
    assert to_taiwan("国父纪念馆") == "國父紀念館"
    assert to_taiwan("钟楼") == "鐘樓"
    assert to_taiwan("龙山寺") == "龍山寺"
    assert to_taiwan("捷运") == "捷運"


def test_mainland_place_words_become_the_taiwan_word():
    assert to_taiwan("地铁") == "捷運"
    assert to_taiwan("地鐵") == "捷運"
    assert to_taiwan("捷運") == "捷運"
    assert to_taiwan("地铁市政府") == "捷運市政府"
    assert to_taiwan("公交车") == "公車"
    assert to_taiwan("出租车") == "計程車"
    assert to_taiwan("小区") == "社區"
    assert to_taiwan("社區") == "社區"
    assert to_taiwan("立交桥") == "交流道"


def test_match_key_treats_simplified_and_traditional_as_the_same_place():
    assert match_key("台北") == match_key("臺北")
    assert match_key("地铁") == match_key("捷運")
    assert match_key("台北車站") == match_key("臺北車站")
    assert match_key("7-ELEVEN") == match_key("7-eleven")
