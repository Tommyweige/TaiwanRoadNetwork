"""Lightweight thread-safe in-memory rate limiters for API and room abuse protection."""

from __future__ import annotations

import math
import os
import threading
import time
from collections import deque
from collections.abc import Callable, Mapping


def client_ip(
    headers: Mapping[str, str],
    fallback: str | None,
    *,
    trust_cf: bool | None = None,
) -> str:
    """Resolve client IP behind Caddy (and Cloudflare only when TRN_TRUST_CF=1)."""
    use_cf = (os.environ.get("TRN_TRUST_CF") == "1") if trust_cf is None else trust_cf
    if use_cf:
        cf_ip = (headers.get("cf-connecting-ip") or "").strip()
        if cf_ip:
            return cf_ip
    xff = headers.get("x-forwarded-for") or ""
    if xff:
        parts = [part.strip() for part in xff.split(",") if part.strip()]
        if parts:
            # Prefer the rightmost entry written by the trusted reverse proxy.
            return parts[-1]
    return (fallback or "unknown").strip() or "unknown"


class SlidingWindowLimiter:
    """Per-key sliding-window rate limiter with bounded memory via pruning & key cap."""

    def __init__(
        self,
        limit: int,
        window_s: float,
        *,
        clock: Callable[[], float] = time.monotonic,
        prune_every: int = 256,
        max_keys: int = 4096,
    ) -> None:
        self.limit = limit
        self.window_s = window_s
        self._clock = clock
        self._prune_every = max(1, prune_every)
        self._max_keys = max(16, max_keys)
        self._lock = threading.Lock()
        self._hits: dict[str, deque[float]] = {}
        self._calls = 0

    def _prune(self, cutoff: float) -> None:
        stale = [k for k, dq in self._hits.items() if not dq or dq[-1] <= cutoff]
        for k in stale:
            del self._hits[k]
        if len(self._hits) >= self._max_keys:
            # Evict least-recently-seen keys so attacker key rotation cannot OOM.
            overflow = len(self._hits) - self._max_keys + 1
            oldest = sorted(
                self._hits.items(),
                key=lambda item: item[1][-1] if item[1] else -math.inf,
            )[:overflow]
            for k, _ in oldest:
                del self._hits[k]

    def is_limited(self, key: str) -> tuple[bool, int]:
        """Check whether ``key`` is currently over the limit without recording a hit."""
        if self.limit <= 0:
            return True, max(1, math.ceil(self.window_s))
        now = self._clock()
        cutoff = now - self.window_s
        with self._lock:
            dq = self._hits.get(key)
            if not dq:
                return False, 0
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if not dq:
                del self._hits[key]
                return False, 0
            if len(dq) >= self.limit:
                retry_after = max(1, math.ceil(dq[0] + self.window_s - now))
                return True, retry_after
            return False, 0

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
                self._prune(cutoff)
            dq = self._hits.get(key)
            if dq is None:
                if len(self._hits) >= self._max_keys:
                    self._prune(cutoff)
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
