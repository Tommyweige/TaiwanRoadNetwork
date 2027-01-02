"""Tests for the shared GooglePlacesTransport adapter."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import httpx
from app.places import google_place_id, google_text_search, rank
from app.places.google_transport import (
    GOOGLE_PLACES_TEXT_SEARCH_URL,
    GooglePlacesTransport,
)


def test_api_key_prefers_explicit_then_env(monkeypatch) -> None:
    monkeypatch.setenv("GOOGLE_PLACES_API_KEY", "  env-key  ")
    from_env = GooglePlacesTransport()
    explicit = GooglePlacesTransport(api_key="  explicit-key  ")
    empty_explicit = GooglePlacesTransport(api_key="   ")
    try:
        assert from_env.api_key == "env-key"
        assert explicit.api_key == "explicit-key"
        assert empty_explicit.api_key == ""
    finally:
        from_env.close()
        explicit.close()
        empty_explicit.close()


def test_sqlite_enables_wal_busy_timeout_and_schema(tmp_path: Path) -> None:
    db_path = tmp_path / "nested" / "places.sqlite"
    transport = GooglePlacesTransport(
        db_path=db_path,
        schema_sql=(
            "CREATE TABLE IF NOT EXISTS items (k TEXT PRIMARY KEY, v TEXT NOT NULL)"
        ),
    )
    try:
        with transport.db() as conn:
            assert conn is not None
            mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
            timeout = conn.execute("PRAGMA busy_timeout;").fetchone()[0]
            assert str(mode).lower() == "wal"
            assert int(timeout) == 5000
            conn.execute("INSERT INTO items (k, v) VALUES (?, ?)", ("a", "1"))
            conn.commit()
    finally:
        transport.close()

    # Persisted on disk after close.
    raw = sqlite3.connect(str(db_path))
    try:
        assert raw.execute("SELECT v FROM items WHERE k = 'a'").fetchone() == ("1",)
    finally:
        raw.close()


def test_db_falls_back_to_none_when_unconfigured_or_unwritable(tmp_path: Path) -> None:
    none_transport = GooglePlacesTransport()
    dir_transport = GooglePlacesTransport(
        db_path=tmp_path,
        schema_sql="CREATE TABLE IF NOT EXISTS t (k TEXT PRIMARY KEY)",
    )
    try:
        with none_transport.db() as conn:
            assert conn is None
        with dir_transport.db() as conn:
            assert conn is None
    finally:
        none_transport.close()
        dir_transport.close()


def test_injected_client_is_reused_and_not_closed_by_transport() -> None:
    seen_urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_urls.append(str(request.url))
        return httpx.Response(200, json={"places": []})

    client = httpx.Client(transport=httpx.MockTransport(handler))
    transport = GooglePlacesTransport(client=client)
    body, status = transport.post_json(
        headers={"X-Goog-FieldMask": "places.id"},
        payload={"textQuery": "咖啡"},
        log_label="Test",
    )
    assert body == {"places": []}
    assert status == 200
    assert seen_urls == [GOOGLE_PLACES_TEXT_SEARCH_URL]
    assert transport.http_client() is client
    transport.close()
    assert not client.is_closed
    client.close()


def test_owned_http_client_is_lazy_reused_and_closed() -> None:
    transport = GooglePlacesTransport(timeout_s=2.5)
    first = transport.http_client()
    second = transport.http_client()
    assert first is second
    assert not first.is_closed
    transport.close()
    assert first.is_closed


def test_post_json_handles_non_dict_http_errors_and_invalid_json() -> None:
    def non_dict(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=["unexpected"])

    def rate_limited(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(429, json={"error": "quota"})

    def bad_json(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"{not-json", headers={"content-type": "application/json"})

    def net_err(_req: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down")

    for handler, expected in [
        (non_dict, (None, 200)),
        (rate_limited, (None, 429)),
        (bad_json, (None, None)),
        (net_err, (None, None)),
    ]:
        client = httpx.Client(transport=httpx.MockTransport(handler))
        transport = GooglePlacesTransport(client=client)
        assert transport.post_json(headers={}, payload={}, log_label="Test") == expected
        transport.close()
        client.close()


def test_rank_exports_public_is_meetup_friendly_and_clients_share_transport() -> None:
    assert callable(rank.is_meetup_friendly)
    assert not hasattr(rank, "_is_meetup_friendly")
    assert not hasattr(google_text_search, "_is_meetup_friendly")
    assert google_text_search.GooglePlacesTransport is GooglePlacesTransport
    assert google_place_id.GooglePlacesTransport is GooglePlacesTransport
