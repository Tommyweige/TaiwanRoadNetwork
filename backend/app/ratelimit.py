"""Lightweight thread-safe in-memory rate limiters for API and room abuse protection."""

from __future__ import annotations

import math
import threading
import time
from collections import deque
from collections.abc import Callable, Mapping


def client_ip(headers: Mapping[str, str], fallback: str | None) -> str:
    """Resolve client IP behind Cloudflare / Caddy reverse proxy."""
    cf_ip = (headers.get("cf-connecting-ip") or "").strip()
    if cf_ip:
        return cf_ip
    xff = headers.get("x-forwarded-for") or ""
    if xff:
        first = xff.split(",", 1)[0].strip()
        if first:
            return first
    return (fallback or "unknown").strip() or "unknown"


class SlidingWindowLimiter:
    """Per-key sliding-window rate limiter with bounded memory via periodic pruning."""

    def __init__(
        self,
        limit: int,
        window_s: float,
        *,
        clock: Callable[[], float] = time.monotonic,
        prune_every: int = 256,
    ) -> None:
        self.limit = limit
        self.window_s = window_s
        self._clock = clock
        self._prune_every = max(1, prune_every)
        self._lock = threading.Lock()
        self._hits: dict[str, deque[float]] = {}
        self._calls = 0

    def allow(self, key: str) -> tuple[bool, int]:
        """Return ``(allowed, retry_after_seconds)`` for ``key``."""
        if self.limit <= 0:
            return False, max(1, math.ceil(self.window_s))
        now = self._clock()
        cutoff = now - self.window_s
        with self._lock:
            self._calls += 1
            if self._calls >= self._prune_every:
                self._calls = 0
                stale = [k for k, dq in self._hits.items() if not dq or dq[-1] <= cutoff]
                for k in stale:
                    del self._hits[k]
            dq = self._hits.get(key)
            if dq is None:
                dq = deque()
                self._hits[key] = dq
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= self.limit:
                retry_after = max(1, math.ceil(dq[0] + self.window_s - now))
                return False, retry_after
            dq.append(now)
            return True, 0

    def reset(self) -> None:
        """Clear recorded hits (used on app startup / tests)."""
        with self._lock:
            self._hits.clear()
            self._calls = 0
