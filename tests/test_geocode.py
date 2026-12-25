"""Place/address search: Nominatim then Photon, house-number retry, cache, throttle."""

import pytest
import requests
from app.coverage import bbox_string
from app.geocode import (
    HOUSE_NUMBER,
    NOMINATIM_URL,
    PHOTON_URL,
    Geocoder,
    GeocodeUnavailable,
    name_relevance_bucket,
)
from app.main import app, get_geocoder
from fastapi.testclient import TestClient


def nominatim_item(name, lat, lng, address=None, display_name=None, **extra):
    item = {
        "name": name,
        "display_name": display_name or f"{name}, 中正區, 臺北市, 臺灣",
        "lat": str(lat),
        "lon": str(lng),
        "address": address if address is not None else {"city": "臺北市", "suburb": "中正區"},
    }
    item.update(extra)
    return item


def placed(name, lat, kind):
    """A Nominatim hit whose category/type is ``kind`` (``"railway:station"``)."""
    if kind is None:
        return nominatim_item(name, lat, 121.5)
    category, value = kind.split(":", 1)
    return nominatim_item(name, lat, 121.5, category=category, type=value)


def photon_feature(lng, lat, **props):
    return {"geometry": {"type": "Point", "coordinates": [lng, lat]}, "properties": props}


class FakeFetch:
    """Answers by URL (and optionally query) from a table; records every call."""

    def __init__(self, nominatim=None, photon=None):
        self.calls = []
        self.nominatim = nominatim if nominatim is not None else {}
        self.photon = photon if photon is not None else {}

    def __call__(self, url, params):
        self.calls.append((url, dict(params)))
        table = self.nominatim if url == NOMINATIM_URL else self.photon
        answer = table.get(params["q"], table.get("*", []))
        if isinstance(answer, Exception):
            raise answer
        if url == PHOTON_URL:
            return {"type": "FeatureCollection", "features": answer}
        return answer

    def urls(self):
        return [url for url, _ in self.calls]


class FakeClock:
    def __init__(self):
        self.now = 100.0
        self.sleeps = []

    def clock(self):
        return self.now

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.now += seconds


def make(fetch, clock=None):
    clock = clock or FakeClock()
    return Geocoder(fetch_json=fetch, clock=clock.clock, sleep=clock.sleep)


# --- Geocoder -------------------------------------------------------------------------


def test_nominatim_results_are_parsed():
    fetch = FakeFetch(
        nominatim={
            "台北車站": [
                nominatim_item("臺北車站", 25.0478, 121.5170),
                nominatim_item(
                    "",
                    25.1,
                    121.6,
                    address={"county": "新北市", "town": "板橋區", "village": "板橋區"},
                    display_name="府中站, 板橋區, 新北市, 臺灣",
                ),
            ]
        }
    )
    results = make(fetch).search("台北車站")
    assert results == [
        {
            "name": "臺北車站",
            "address": "臺北市 中正區",
            "lat": 25.0478,
            "lng": 121.5170,
            "kind": None,
        },
        {
            "name": "府中站",
            "address": "新北市 板橋區",
            "lat": 25.1,
            "lng": 121.6,
            "kind": None,
        },
    ]
    url, params = fetch.calls[0]
    assert url == NOMINATIM_URL
    assert params == {
        "q": "台北車站",
        "format": "jsonv2",
        "countrycodes": "tw",
        "limit": 10,
        "accept-language": "zh-TW",
        "addressdetails": 1,
    }
    assert len(fetch.calls) == 1


def test_nominatim_address_falls_back_to_display_name():
    item = nominatim_item("台北101", 25.0339, 121.5645, address={},
                          display_name="台北101, 信義路五段, 信義區, 臺北市, 臺灣")
    results = make(FakeFetch(nominatim={"台北101": [item]})).search("台北101")
    assert results[0]["address"] == "信義路五段 信義區 臺北市"


@pytest.mark.parametrize("nominatim_answer", [requests.ConnectionError("down"), []])
def test_falls_back_to_photon_on_error_or_empty(nominatim_answer):
    fetch = FakeFetch(
        nominatim={"逢甲夜市": nominatim_answer},
        photon={
            "逢甲夜市": [
                photon_feature(120.646, 24.178, name="逢甲夜市", city="臺中市", district="西屯區"),
                photon_feature(120.65, 24.18, street="文華路", housenumber="100", city="臺中市"),
            ]
        },
    )
    results = make(fetch).search("逢甲夜市")
    assert results == [
        {
            "name": "逢甲夜市",
            "address": "臺中市 西屯區",
            "lat": 24.178,
            "lng": 120.646,
            "kind": None,
        },
        {
            "name": "文華路100",
            "address": "臺中市",
            "lat": 24.18,
            "lng": 120.65,
            "kind": None,
        },
    ]
    assert fetch.urls() == [NOMINATIM_URL, PHOTON_URL]
    assert fetch.calls[1][1] == {"q": "逢甲夜市", "limit": 10, "bbox": bbox_string()}


@pytest.mark.parametrize(
    ("query", "street"),
    [
        ("臺北市信義區市府路1號", "臺北市信義區市府路"),
        ("臺北市信義區市府路1之2號5樓", "臺北市信義區市府路"),
        ("市府路 45 號", "市府路"),
    ],
)
def test_house_number_is_stripped_when_nothing_found(query, street):
    fetch = FakeFetch(nominatim={street: [nominatim_item("市府路", 25.04, 121.56)]})
    results = make(fetch).search(query)
    assert [r["name"] for r in results] == ["市府路"]
    assert [params["q"] for _, params in fetch.calls] == [query, query, street]


def test_no_retry_without_house_number():
    fetch = FakeFetch()
    assert make(fetch).search("不存在的地方") == []
    assert len(fetch.calls) == 2


def test_simplified_query_is_retried_in_taiwan_traditional():
    fetch = FakeFetch(
        nominatim={"捷運市政府": [nominatim_item("捷運市政府站", 25.0408, 121.567)]},
    )
    results = make(fetch).search("地铁市政府")
    assert results[0]["name"] == "捷運市政府站"
    assert [params["q"] for _, params in fetch.calls] == ["地铁市政府", "地铁市政府", "捷運市政府"]


def test_tai_variant_is_retried_when_the_typed_spelling_misses():
    fetch = FakeFetch(
        nominatim={"臺北車站": [nominatim_item("臺北車站", 25.0478, 121.517)]},
    )
    results = make(fetch).search("台北車站")
    assert results[0]["name"] == "臺北車站"
    assert [params["q"] for _, params in fetch.calls] == ["台北車站", "台北車站", "臺北車站"]


def test_simplified_house_number_retries_the_taiwan_street():
    fetch = FakeFetch(
        nominatim={"捷運市政府": [nominatim_item("捷運市政府站", 25.0408, 121.567)]},
    )
    results = make(fetch).search("地铁市政府1號")
    assert [r["name"] for r in results] == ["捷運市政府站"]


def test_simplified_miss_tries_the_taiwan_form_once():
    fetch = FakeFetch()
    assert make(fetch).search("地铁") == []
    assert [params["q"] for _, params in fetch.calls] == ["地铁", "地铁", "捷運", "捷運"]


def test_cache_hit_makes_no_second_call():
    fetch = FakeFetch(nominatim={"台北車站": [nominatim_item("臺北車站", 25.0478, 121.517)]})
    geocoder = make(fetch)
    first = geocoder.search("台北車站")
    first[0]["name"] = "mutated"
    second = geocoder.search("  台北車站 ")
    assert second[0]["name"] == "臺北車站"
    assert len(fetch.calls) == 1


def test_throttle_spaces_nominatim_calls_one_second_apart():
    clock = FakeClock()
    fetch = FakeFetch(nominatim={"*": [nominatim_item("x", 25.0, 121.0)]})
    geocoder = make(fetch, clock)
    geocoder.search("a")
    assert clock.sleeps == []
    clock.now += 0.3
    geocoder.search("b")
    assert clock.sleeps == [pytest.approx(0.7)]
    clock.now += 5
    geocoder.search("c")
    assert len(clock.sleeps) == 1


def test_duplicates_are_removed_and_results_capped_at_five():
    items = [nominatim_item("同名", 25.04001, 121.55), nominatim_item("同名", 25.04002, 121.55001)]
    items += [nominatim_item(f"地點{i}", 25.05 + i / 100, 121.55) for i in range(6)]
    results = make(FakeFetch(nominatim={"q": items})).search("q")
    assert [r["name"] for r in results] == ["同名", "地點0", "地點1", "地點2", "地點3"]


def test_both_upstreams_failing_raises_unavailable():
    down = requests.ConnectionError("down")
    fetch = FakeFetch(nominatim={"*": down}, photon={"*": down})
    with pytest.raises(GeocodeUnavailable):
        make(fetch).search("台北車站")


VIEWBOX = (121.4, 24.9, 121.8, 25.3)


def test_viewbox_biases_nominatim_and_is_absent_without_one():
    fetch = FakeFetch(nominatim={"台北車站": [nominatim_item("臺北車站", 25.0478, 121.517)]})
    make(fetch).search("台北車站", VIEWBOX)
    params = fetch.calls[0][1]
    assert params["viewbox"] == "121.4,24.9,121.8,25.3"
    assert params["bounded"] == 0
    assert params["limit"] == 10

    plain = FakeFetch(nominatim={"台北車站": [nominatim_item("臺北車站", 25.0478, 121.517)]})
    make(plain).search("台北車站")
    assert "viewbox" not in plain.calls[0][1]
    assert "bounded" not in plain.calls[0][1]


def test_viewbox_biases_photon_toward_the_box_centre():
    fetch = FakeFetch(
        nominatim={"逢甲夜市": []},
        photon={"逢甲夜市": [photon_feature(120.646, 24.178, name="逢甲夜市")]},
    )
    make(fetch).search("逢甲夜市", VIEWBOX)
    params = fetch.calls[1][1]
    assert params["lat"] == pytest.approx(25.1)
    assert params["lon"] == pytest.approx(121.6)
    assert params["limit"] == 10
    assert "viewbox" not in params

    plain = FakeFetch(
        nominatim={"x": []},
        photon={"x": [photon_feature(121.5, 25.0, name="x")]},
    )
    make(plain).search("x")
    assert "lat" not in plain.calls[1][1]
    assert "lon" not in plain.calls[1][1]


def test_house_number_retry_keeps_the_same_viewbox():
    fetch = FakeFetch(nominatim={"市府路": [nominatim_item("市府路", 25.04, 121.56)]})
    make(fetch).search("市府路 45 號", VIEWBOX)
    assert [params["q"] for _, params in fetch.calls] == ["市府路 45 號", "市府路 45 號", "市府路"]
    for url, params in fetch.calls:
        if url == NOMINATIM_URL:
            assert params["viewbox"] == "121.4,24.9,121.8,25.3"
            assert params["bounded"] == 0
        else:
            assert params["lat"] == pytest.approx(25.1)
            assert params["lon"] == pytest.approx(121.6)


def test_upstreams_return_ten_and_the_response_keeps_five():
    items = [nominatim_item(f"地點{i}", 25.04 + i * 0.01, 121.55) for i in range(8)]
    fetch = FakeFetch(nominatim={"q": items})
    results = make(fetch).search("q")
    assert fetch.calls[0][1]["limit"] == 10
    assert [r["name"] for r in results] == ["地點0", "地點1", "地點2", "地點3", "地點4"]


_LANDMARKS = [
    "railway:station",
    "railway:halt",
    "public_transport:station",
    "building:train_station",
    "amenity:school",
    "amenity:university",
    "amenity:college",
    "boundary:administrative",
    "tourism:attraction",
    "historic:memorial",
    "place:city",
]
_LOW_PRIORITY = [
    "amenity:parking",
    "amenity:parking_entrance",
    "amenity:bicycle_parking",
    "amenity:motorcycle_parking",
    "railway:subway_entrance",
    "railway:train_station_entrance",
    "highway:bus_stop",
    "public_transport:platform",
    "public_transport:stop_position",
    "entrance:main",
]


@pytest.mark.parametrize("kind", _LANDMARKS)
def test_landmarks_rank_ahead_of_ordinary_places_and_parking(kind):
    items = [
        placed("停車場", 25.01, "amenity:parking"),
        placed("地標", 25.02, kind),
        placed("商店", 25.03, "shop:mall"),
    ]
    names = [r["name"] for r in make(FakeFetch(nominatim={"q": items})).search("q")]
    assert names == ["地標", "商店", "停車場"]


@pytest.mark.parametrize("kind", _LOW_PRIORITY)
def test_parking_entrances_and_stops_rank_last(kind):
    items = [
        placed("次要", 25.01, kind),
        placed("商店", 25.02, "shop:mall"),
        placed("車站", 25.03, "railway:station"),
    ]
    names = [r["name"] for r in make(FakeFetch(nominatim={"q": items})).search("q")]
    assert names == ["車站", "商店", "次要"]


def test_order_inside_a_tier_is_preserved():
    # Parking is listed before the station; both tier-0 hits keep their own order.
    items = [
        placed("甲停車場", 25.01, "amenity:parking"),
        placed("乙車站", 25.02, "railway:station"),
        nominatim_item("丙無標", 25.03, 121.5),
        placed("丁學校", 25.04, "amenity:school"),
        placed("戊公車站", 25.05, "highway:bus_stop"),
    ]
    names = [r["name"] for r in make(FakeFetch(nominatim={"q": items})).search("q")]
    assert names == ["乙車站", "丁學校", "丙無標", "甲停車場", "戊公車站"]


def test_ranking_happens_before_dedupe():
    # Same name, a few metres apart: the station must survive, not the parking lot.
    items = [
        nominatim_item("台北車站", 25.0478, 121.5170, category="amenity", type="parking"),
        nominatim_item("台北車站", 25.0479, 121.5171, category="railway", type="station"),
    ]
    results = make(FakeFetch(nominatim={"q": items})).search("q")
    assert [(r["name"], r["kind"]) for r in results] == [("台北車站", "railway:station")]


def test_kind_is_taken_from_each_service_and_missing_means_none():
    station = make(
        FakeFetch(
            nominatim={
                "車站": [
                    nominatim_item("臺北車站", 25.0478, 121.517, category="railway", type="station")
                ]
            }
        )
    ).search("車站")
    assert station[0]["kind"] == "railway:station"

    omitted = make(
        FakeFetch(
            nominatim={
                "缺類型": [nominatim_item("某地", 25.1, 121.5, category="amenity")],
                "無": [nominatim_item("某地", 25.2, 121.6)],
                "只有類型": [nominatim_item("某地", 25.05, 121.56, type="station")],
            }
        )
    )
    assert omitted.search("缺類型")[0]["kind"] is None
    assert omitted.search("無")[0]["kind"] is None
    assert omitted.search("只有類型")[0]["kind"] is None

    fetch = FakeFetch(
        nominatim={"夜市": []},
        photon={
            "夜市": [
                photon_feature(
                    120.6, 24.1, name="有種類", osm_key="amenity", osm_value="marketplace"
                ),
                photon_feature(120.7, 24.2, name="無種類"),
                photon_feature(120.8, 24.3, name="只有鍵", osm_key="amenity"),
            ]
        },
    )
    assert [r["kind"] for r in make(fetch).search("夜市")] == ["amenity:marketplace", None, None]


def test_cache_key_is_the_query_and_the_viewbox_to_two_decimals():
    fetch = FakeFetch(nominatim={"台北車站": [nominatim_item("臺北車站", 25.0478, 121.517)]})
    geocoder = make(fetch)
    geocoder.search("台北車站", (121.404, 25.004, 121.596, 25.196))
    assert fetch.calls[0][1]["viewbox"] == "121.404,25.004,121.596,25.196"
    geocoder.search("  台北車站 ", (121.401, 25.001, 121.599, 25.204))
    assert len(fetch.calls) == 1
    geocoder.search("台北車站", (120.1, 24.1, 122.0, 25.3))
    assert len(fetch.calls) == 2
    geocoder.search("台北車站")
    assert len(fetch.calls) == 3


# --- endpoint -------------------------------------------------------------------------


class StubGeocoder:
    def __init__(self, results=None, error=None):
        self.results = results or []
        self.error = error
        self.queries = []
        self.viewboxes = []

    def search(self, q, viewbox=None):
        self.queries.append(q)
        self.viewboxes.append(viewbox)
        if self.error:
            raise self.error
        return self.results


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("TRN_CACHE_DIR", str(tmp_path / "nothing"))
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.pop(get_geocoder, None)


def use_geocoder(stub):
    app.dependency_overrides[get_geocoder] = lambda: stub


def test_endpoint_returns_results(client):
    stub = StubGeocoder([{"name": "臺北車站", "address": "臺北市 中正區", "lat": 25.0, "lng": 121.5}])
    use_geocoder(stub)
    r = client.get("/api/geocode", params={"q": "  台北車站 "})
    assert r.status_code == 200
    assert r.json() == {
        "results": [
            {
                "name": "臺北車站",
                "address": "臺北市 中正區",
                "lat": 25.0,
                "lng": 121.5,
                "kind": None,
            }
        ]
    }
    assert stub.queries == ["台北車站"]
    assert stub.viewboxes == [None]


@pytest.mark.parametrize("q", ["", "   ", "x" * 101])
def test_endpoint_rejects_blank_or_too_long(client, q):
    stub = StubGeocoder()
    use_geocoder(stub)
    r = client.get("/api/geocode", params={"q": q})
    assert r.status_code == 422
    assert stub.queries == []


def test_endpoint_blank_query_message(client):
    use_geocoder(StubGeocoder())
    r = client.get("/api/geocode", params={"q": "   "})
    assert r.json()["detail"] == "請輸入要搜尋的地點"


def test_endpoint_502_when_unavailable(client):
    use_geocoder(StubGeocoder(error=GeocodeUnavailable()))
    r = client.get("/api/geocode", params={"q": "台北車站"})
    assert r.status_code == 502
    assert r.json() == {"detail": "搜尋服務暫時無法使用，請直接在地圖上點選。"}


def test_same_place_nearby_is_listed_once():
    # Station exits and street segments: 台/臺 spellings or a few hundred metres apart.
    fetch = FakeFetch(
        nominatim={
            "台北車站": [
                nominatim_item("台北車站", 25.0462, 121.5175),
                nominatim_item("臺北車站", 25.0477, 121.5171),
                nominatim_item("台北車站", 25.0487, 121.5143),
                nominatim_item("台北車站", 25.0700, 121.5143),
            ]
        }
    )
    names = [(r["name"], r["lat"]) for r in make(fetch).search("台北車站")]
    assert names == [("台北車站", 25.0462), ("台北車站", 25.0700)]


VIEWBOX_DETAIL = "viewbox 格式應為 minLng,minLat,maxLng,maxLat"


@pytest.mark.parametrize(
    "viewbox",
    [
        "121.4,24.9,121.8",
        "121.4,abc,121.8,25.3",
        "121.8,24.9,121.4,25.3",
        "121.4,25.3,121.8,24.9",
        "121.4,24.9,121.4,25.3",
        "99,24.9,121.8,25.3",
        "121.4,9,121.8,25.3",
        "121.4,24.9,141,25.3",
        "121.4,24.9,121.8,36",
    ],
)
def test_endpoint_rejects_a_bad_viewbox(client, viewbox):
    stub = StubGeocoder()
    use_geocoder(stub)
    r = client.get("/api/geocode", params={"q": "台北車站", "viewbox": viewbox})
    assert r.status_code == 422
    assert r.json()["detail"] == VIEWBOX_DETAIL
    assert stub.queries == []


def test_endpoint_passes_a_valid_viewbox_and_returns_kind(client):
    stub = StubGeocoder(
        [
            {
                "name": "臺北車站",
                "address": "臺北市 中正區",
                "lat": 25.0,
                "lng": 121.5,
                "kind": "railway:station",
            }
        ]
    )
    use_geocoder(stub)
    r = client.get("/api/geocode", params={"q": "台北車站", "viewbox": "121.4,24.9,121.8,25.3"})
    assert r.status_code == 200
    assert r.json()["results"][0]["kind"] == "railway:station"
    assert stub.queries == ["台北車站"]
    assert stub.viewboxes == [(121.4, 24.9, 121.8, 25.3)]


def test_endpoint_accepts_a_viewbox_on_the_range_boundary(client):
    stub = StubGeocoder([])
    use_geocoder(stub)
    r = client.get("/api/geocode", params={"q": "台北車站", "viewbox": "100,10,140,35"})
    assert r.status_code == 200
    assert stub.viewboxes == [(100.0, 10.0, 140.0, 35.0)]


# --- relevance ranking & highway guards (R4.3) ----------------------------------------


def test_national_freeway_1_ranks_above_unrelated_museum_and_construction():
    items = [
        nominatim_item("國立臺灣文學館", 22.992, 120.204, category="tourism", type="museum"),
        placed("國道一號甲線", 25.08, "highway:construction"),
        placed("國道一號", 25.05, "highway:motorway"),
        placed("國道1號說明牌", 25.03, "information:board"),
    ]
    names = [r["name"] for r in make(FakeFetch(nominatim={"國道1號": items})).search("國道1號")]
    assert names == ["國道一號", "國道一號甲線", "國道1號說明牌", "國立臺灣文學館"]


def test_prefix_highway_construction_still_outranks_unrelated_tier0_museum():
    items = [
        nominatim_item("國立臺灣文學館", 22.992, 120.204, category="tourism", type="museum"),
        placed("國道一號甲線", 25.08, "highway:construction"),
    ]
    names = [r["name"] for r in make(FakeFetch(nominatim={"國道1號": items})).search("國道1號")]
    assert names[0] == "國道一號甲線"


def test_chinese_and_arabic_numerals_are_normalized_while_preserving_arabic_digits():
    assert name_relevance_bucket("國道一號", "國道1號") == 0
    assert name_relevance_bucket("國道十一號", "國道11號") == 0
    assert name_relevance_bucket("國道十號", "國道10號") == 0
    assert name_relevance_bucket("國道二十號", "國道20號") == 0
    assert name_relevance_bucket("國道二十三號", "國道23號") == 0
    assert name_relevance_bucket("國道九十九號", "國道99號") == 0
    assert name_relevance_bucket("國 道 1 號", "國道一號") == 0

    # Existing Arabic digits stay intact so "101" stays "101" and "1" != "11".
    assert name_relevance_bucket("臺北101", "台北 101") == 0
    assert name_relevance_bucket("101", "101") == 0
    assert name_relevance_bucket("國道11號", "國道1號") == 3
    assert name_relevance_bucket("國立臺灣文學館", "國道1號") == 3
    # One-character queries do not match random substrings.
    assert name_relevance_bucket("台北車站", "北") == 3


@pytest.mark.parametrize(
    "query",
    [
        "國道1號",
        "國道99號",
        "國道 99號",
        "省道9號",
        "縣道102號",
        "鄉道1號",
        "台9號",
        "臺11號",
    ],
)
def test_highway_and_road_numbers_are_not_stripped_by_house_number_guard(query):
    assert HOUSE_NUMBER.sub("", "國道99號") == "國道99號"
    fetch = FakeFetch()
    assert make(fetch).search(query) == []
    queried = [params["q"] for _, params in fetch.calls]
    assert "國道" not in queried
    assert "省道" not in queried
    assert "縣道" not in queried
    assert "鄉道" not in queried
    assert "台" not in queried
    assert "臺" not in queried


@pytest.mark.parametrize(
    "demoted_kind",
    ["highway:construction", "highway:proposed", "information:board"],
)
def test_construction_proposed_and_board_are_demoted_to_tier2(demoted_kind):
    items = [
        placed("次要項目", 25.01, demoted_kind),
        placed("主幹道", 25.02, "highway:primary"),
        placed("車站", 25.03, "railway:station"),
    ]
    names = [r["name"] for r in make(FakeFetch(nominatim={"q": items})).search("q")]
    assert names == ["車站", "主幹道", "次要項目"]
