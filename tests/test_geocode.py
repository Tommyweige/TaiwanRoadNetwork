"""Place/address search: Nominatim then Photon, house-number retry, cache, throttle."""

import pytest
import requests
from app.geocode import NOMINATIM_URL, PHOTON_URL, Geocoder, GeocodeUnavailable
from app.main import app, get_geocoder
from fastapi.testclient import TestClient


def nominatim_item(name, lat, lng, address=None, display_name=None):
    return {
        "name": name,
        "display_name": display_name or f"{name}, 中正區, 臺北市, 臺灣",
        "lat": str(lat),
        "lon": str(lng),
        "address": address if address is not None else {"city": "臺北市", "suburb": "中正區"},
    }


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
        {"name": "臺北車站", "address": "臺北市 中正區", "lat": 25.0478, "lng": 121.5170},
        {"name": "府中站", "address": "新北市 板橋區", "lat": 25.1, "lng": 121.6},
    ]
    url, params = fetch.calls[0]
    assert url == NOMINATIM_URL
    assert params == {
        "q": "台北車站",
        "format": "jsonv2",
        "countrycodes": "tw",
        "limit": 5,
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
        {"name": "逢甲夜市", "address": "臺中市 西屯區", "lat": 24.178, "lng": 120.646},
        {"name": "文華路100", "address": "臺中市", "lat": 24.18, "lng": 120.65},
    ]
    assert fetch.urls() == [NOMINATIM_URL, PHOTON_URL]
    assert fetch.calls[1][1] == {"q": "逢甲夜市", "limit": 5, "bbox": "119.3,21.8,122.1,25.4"}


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
    items = [nominatim_item("同名", 25.00001, 121.00001), nominatim_item("同名", 25.00002, 121.0)]
    items += [nominatim_item(f"地點{i}", 25.0 + i / 100, 121.0) for i in range(6)]
    results = make(FakeFetch(nominatim={"q": items})).search("q")
    assert [r["name"] for r in results] == ["同名", "地點0", "地點1", "地點2", "地點3"]


def test_both_upstreams_failing_raises_unavailable():
    down = requests.ConnectionError("down")
    fetch = FakeFetch(nominatim={"*": down}, photon={"*": down})
    with pytest.raises(GeocodeUnavailable):
        make(fetch).search("台北車站")


# --- endpoint -------------------------------------------------------------------------


class StubGeocoder:
    def __init__(self, results=None, error=None):
        self.results = results or []
        self.error = error
        self.queries = []

    def search(self, q):
        self.queries.append(q)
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
        "results": [{"name": "臺北車站", "address": "臺北市 中正區", "lat": 25.0, "lng": 121.5}]
    }
    assert stub.queries == ["台北車站"]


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
