"""Tests for live Google Places Text Search (New) Pro client and hard quota caps."""

from __future__ import annotations

from pathlib import Path

import httpx
from app.places.google_text_search import (
    GOOGLE_PRO_FIELD_MASK,
    GoogleProTextSearch,
)


def _mock_client(handler) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(handler))


def test_filters_non_operational_and_locks_pro_field_mask(tmp_path: Path) -> None:
    seen: list[tuple[str, dict]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.headers.get("X-Goog-FieldMask", ""), {}))
        assert request.headers.get("X-Goog-FieldMask") == GOOGLE_PRO_FIELD_MASK
        assert "rating" not in GOOGLE_PRO_FIELD_MASK
        assert "OpeningHours" not in GOOGLE_PRO_FIELD_MASK
        return httpx.Response(
            200,
            json={
                "places": [
                    {
                        "id": "open-1",
                        "displayName": {"text": "韓屋村精緻銅盤烤肉 義享店"},
                        "location": {"latitude": 22.6553, "longitude": 120.3063},
                        "businessStatus": "OPERATIONAL",
                        "formattedAddress": "804高雄市鼓山區大順一路115號7樓",
                    },
                    {
                        "id": "closed-1",
                        "displayName": {"text": "山姐姐海鮮燒烤"},
                        "location": {"latitude": 22.6535, "longitude": 120.3033},
                        "businessStatus": "CLOSED_PERMANENTLY",
                    },
                    {
                        "id": "temp-1",
                        "displayName": {"text": "裝修中燒肉"},
                        "location": {"latitude": 22.6500, "longitude": 120.3000},
                        "businessStatus": "CLOSED_TEMPORARILY",
                    },
                ]
            },
        )

    client = GoogleProTextSearch(
        api_key="test-key",
        quota_db_path=tmp_path / "quota.sqlite",
        daily_cap=5,
        monthly_cap=10,
        enabled=True,
        client=_mock_client(handler),
    )
    try:
        hits = client.search(["yakiniku"], 120.30, 22.65)
        assert hits is not None
        assert [h.google_place_id for h in hits] == ["open-1"]
        assert hits[0].name == "韓屋村精緻銅盤烤肉 義享店"
        assert hits[0].category == "燒肉"
        assert client.usage()["daily_used"] == 1
        assert client.usage()["monthly_used"] == 1
    finally:
        client.close()


def test_enforces_hard_daily_and_monthly_caps_across_restart(tmp_path: Path) -> None:
    calls = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(
            200,
            json={
                "places": [
                    {
                        "id": f"p-{calls}",
                        "displayName": {"text": f"火鍋店 {calls}"},
                        "location": {"latitude": 25.04, "longitude": 121.51},
                        "businessStatus": "OPERATIONAL",
                    }
                ]
            },
        )

    db = tmp_path / "quota.sqlite"
    first = GoogleProTextSearch(
        api_key="test-key",
        quota_db_path=db,
        daily_cap=2,
        monthly_cap=10,
        enabled=True,
        client=_mock_client(handler),
    )
    assert first.search(["hotpot"], 121.51, 25.04) is not None
    assert first.search(["cafe"], 121.51, 25.04) is not None
    # Third call hits daily cap — must NOT hit HTTP transport.
    assert first.search(["yakiniku"], 121.51, 25.04) is None
    assert calls == 2
    first.close()

    # After restart, persisted SQLite counter still enforces the cap.
    second = GoogleProTextSearch(
        api_key="test-key",
        quota_db_path=db,
        daily_cap=2,
        monthly_cap=10,
        enabled=True,
        client=_mock_client(handler),
    )
    assert second.search(["hotpot"], 121.51, 25.04) is None
    assert calls == 2
    second.close()


def test_falls_back_when_disabled_or_too_many_categories(tmp_path: Path) -> None:
    calls = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(200, json={"places": []})

    disabled = GoogleProTextSearch(
        api_key="test-key",
        quota_db_path=tmp_path / "q1.sqlite",
        enabled=False,
        client=_mock_client(handler),
    )
    assert disabled.search(["hotpot"], 121.51, 25.04) is None
    disabled.close()

    too_many = GoogleProTextSearch(
        api_key="test-key",
        quota_db_path=tmp_path / "q2.sqlite",
        enabled=True,
        client=_mock_client(handler),
    )
    assert (
        too_many.search(["hotpot", "yakiniku", "cafe", "restaurant"], 121.51, 25.04)
        is None
    )
    assert calls == 0
    too_many.close()


def test_trims_seo_pipe_suffixes_from_display_name() -> None:
    from app.places.google_text_search import _clean_display_name

    assert (
        _clean_display_name(
            "湛燃燒肉-高雄中山店 Yakiniku Azure-高雄人氣燒肉|必吃燒肉|聚餐推薦"
        )
        == "湛燃燒肉-高雄中山店 Yakiniku Azure-高雄人氣燒肉"
    )
    assert _clean_display_name("旺角石頭火鍋｜西門總店") == "旺角石頭火鍋"
    assert _clean_display_name("老爺燒肉-七賢店") == "老爺燒肉-七賢店"
