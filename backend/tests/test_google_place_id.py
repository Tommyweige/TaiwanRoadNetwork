"""Tests for the free IDs-Only Google Places resolver and billing guard."""

from __future__ import annotations

import httpx
from fastapi.testclient import TestClient

from app.main import app
from app.places.google_place_id import (
    GOOGLE_PLACES_FIELD_MASK,
    GOOGLE_PLACES_TEXT_SEARCH_URL,
    GooglePlaceIdResolver,
)


def test_field_mask_is_strictly_locked_to_ids_only() -> None:
    """CRITICAL billing guard: adding any extra field escalates cost to ~$32/1k."""
    assert GOOGLE_PLACES_FIELD_MASK == "places.id"


def test_unconfigured_key_returns_none_without_http_call(tmp_path) -> None:
    calls = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(200, json={"places": [{"id": "ChIJ_SHOULD_NOT_CALL"}]})

    client = httpx.Client(transport=httpx.MockTransport(handler))
    resolver = GooglePlaceIdResolver(
        api_key="",
        cache_path=tmp_path / "cache.sqlite",
        client=client,
    )
    res = resolver.resolve(
        name="7-ELEVEN",
        lat=25.0456,
        lon=121.5150,
        county="臺北市",
        district="中正區",
    )
    assert res.google_place_id is None
    assert res.source == "unconfigured"
    assert calls == 0
    resolver.close()


def test_resolves_with_ids_only_header_and_persists_in_sqlite(tmp_path) -> None:
    seen_headers: list[httpx.Headers] = []
    seen_urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_urls.append(str(request.url))
        seen_headers.append(request.headers)
        return httpx.Response(200, json={"places": [{"id": "ChIJ_EXACT_711"}]})

    db_path = tmp_path / "place_ids.sqlite"
    client = httpx.Client(transport=httpx.MockTransport(handler))
    resolver = GooglePlaceIdResolver(api_key="test-key", cache_path=db_path, client=client)

    first = resolver.resolve(
        name="7-ELEVEN",
        lat=25.0456,
        lon=121.5150,
        county="臺北市",
        district="中正區",
    )
    assert first.google_place_id == "ChIJ_EXACT_711"
    assert first.source == "api"
    assert len(seen_urls) == 1
    assert seen_urls[0] == GOOGLE_PLACES_TEXT_SEARCH_URL
    # Lock exact header on wire so billing stays $0 unlimited.
    assert seen_headers[0]["x-goog-fieldmask"] == "places.id"
    assert seen_headers[0]["x-goog-api-key"] == "test-key"

    # Second call hits cache even on a brand-new resolver instance.
    resolver.close()
    resolver2 = GooglePlaceIdResolver(api_key="test-key", cache_path=db_path, client=client)
    second = resolver2.resolve(
        name="7-ELEVEN",
        lat=25.0456,
        lon=121.5150,
        county="臺北市",
        district="中正區",
    )
    assert second.google_place_id == "ChIJ_EXACT_711"
    assert second.source == "cache"
    assert len(seen_urls) == 1
    resolver2.close()


def test_http_failure_and_empty_results_return_none_safely(tmp_path) -> None:
    def fail_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"error": "boom"})

    fail_client = httpx.Client(transport=httpx.MockTransport(fail_handler))
    r_fail = GooglePlaceIdResolver(
        api_key="test-key",
        cache_path=tmp_path / "fail.sqlite",
        client=fail_client,
    )
    res_fail = r_fail.resolve(name="全家", lat=25.03, lon=121.56)
    assert res_fail.google_place_id is None
    assert res_fail.source == "error"
    r_fail.close()

    def empty_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"places": []})

    calls = 0

    def counting_empty(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return empty_handler(request)

    empty_client = httpx.Client(transport=httpx.MockTransport(counting_empty))
    r_empty = GooglePlaceIdResolver(
        api_key="test-key",
        cache_path=tmp_path / "empty.sqlite",
        client=empty_client,
    )
    assert r_empty.resolve(name="某不存在店", lat=25.01, lon=121.52).source == "miss"
    # Second lookup uses cached miss without re-hitting Google.
    assert r_empty.resolve(name="某不存在店", lat=25.01, lon=121.52).source == "miss"
    assert calls == 1
    r_empty.close()


def test_api_endpoint_returns_resolved_id(tmp_path) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"places": [{"id": "ChIJ_ENDPOINT"}]})

    prev = app.state.google_places
    resolver = GooglePlaceIdResolver(
        api_key="test-key",
        cache_path=tmp_path / "api.sqlite",
        client=httpx.Client(transport=httpx.MockTransport(handler)),
    )
    app.state.google_places = resolver
    try:
        client = TestClient(app)
        resp = client.post(
            "/api/places/google-id",
            json={
                "name": "7-ELEVEN",
                "lat": 25.0456,
                "lon": 121.5150,
                "county": "臺北市",
                "district": "中正區",
            },
        )
        assert resp.status_code == 200
        assert resp.json() == {"google_place_id": "ChIJ_ENDPOINT", "source": "api"}
    finally:
        resolver.close()
        app.state.google_places = prev
