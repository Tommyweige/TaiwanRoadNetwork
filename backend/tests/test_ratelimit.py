"""Tests for sliding-window rate limiting, proxy IP extraction, and per-IP Pro caps."""

from __future__ import annotations

from pathlib import Path

import httpx
from app.places.google_text_search import GoogleProTextSearch
from app.ratelimit import SlidingWindowLimiter, client_ip


def test_client_ip_ignores_cf_unless_trusted_and_uses_rightmost_xff() -> None:
    # Default: CF-Connecting-IP is ignored (grey-cloud DNS) so clients cannot spoof it.
    assert client_ip({"cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "5.6.7.8"}, "9.9.9.9") == "5.6.7.8"
    assert client_ip({"cf-connecting-ip": "1.2.3.4"}, "9.9.9.9") == "9.9.9.9"
    # Rightmost XFF entry is the one written by the trusted reverse proxy.
    assert client_ip({"x-forwarded-for": "spoofed, 10.0.0.1"}, "9.9.9.9") == "10.0.0.1"
    # When TRN_TRUST_CF=1 (explicitly enabled), CF-Connecting-IP takes precedence.
    assert (
        client_ip({"cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "5.6.7.8"}, "9.9.9.9", trust_cf=True)
        == "1.2.3.4"
    )
    assert client_ip({}, "127.0.0.1") == "127.0.0.1"
    assert client_ip({}, None) == "unknown"


def test_sliding_window_limiter_is_limited_and_evicts_keys() -> None:
    now = 100.0
    limiter = SlidingWindowLimiter(limit=2, window_s=60.0, clock=lambda: now, max_keys=16)
    assert limiter.is_limited("a") == (False, 0)
    assert limiter.allow("a") == (True, 0)
    assert limiter.allow("a") == (True, 0)
    assert limiter.is_limited("a")[0] is True
    for i in range(25):
        limiter.allow(f"k{i}")
    assert len(limiter._hits) <= 16


def test_sliding_window_limiter_blocks_and_recovers() -> None:
    now = 100.0
    limiter = SlidingWindowLimiter(limit=2, window_s=60.0, clock=lambda: now)
    assert limiter.allow("ip1") == (True, 0)
    assert limiter.allow("ip1") == (True, 0)
    allowed, retry = limiter.allow("ip1")
    assert allowed is False
    assert 1 <= retry <= 60
    # Independent key is still allowed.
    assert limiter.allow("ip2") == (True, 0)
    # After the window slides past, ip1 is allowed again.
    now = 161.0
    assert limiter.allow("ip1") == (True, 0)


def test_google_pro_per_ip_hourly_cap_falls_back_without_hitting_http(tmp_path: Path) -> None:
    calls = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(
            200,
            json={
                "places": [
                    {
                        "id": f"id-{calls}",
                        "displayName": {"text": f"火鍋 {calls}"},
                        "location": {"latitude": 25.04, "longitude": 121.51},
                        "businessStatus": "OPERATIONAL",
                    }
                ]
            },
        )

    client = GoogleProTextSearch(
        api_key="test-key",
        quota_db_path=tmp_path / "q.sqlite",
        daily_cap=100,
        monthly_cap=100,
        per_ip_hourly_cap=1,
        enabled=True,
        client=httpx.Client(transport=httpx.MockTransport(handler)),
    )
    try:
        assert client.search(["hotpot"], 121.51, 25.04, client_ip="1.1.1.1") is not None
        # Same IP blocked on 2nd call — global pool untouched!
        assert client.search(["cafe"], 121.51, 25.04, client_ip="1.1.1.1") is None
        assert calls == 1
        # Different IP still gets live Google results!
        assert client.search(["hotpot"], 121.51, 25.04, client_ip="2.2.2.2") is not None
        assert calls == 2
        assert client.usage()["daily_used"] == 2
    finally:
        client.close()
