"""Shared HTTP + SQLite transport helper for Google Places API (New) adapters.

Owns the reusable bits shared by ``google_text_search`` and ``google_place_id``:
- ``GOOGLE_PLACES_API_KEY`` env lookup with optional explicit override;
- SQLite WAL + ``busy_timeout = 5000`` setup guarded by a thread lock;
- thread-locked lazy ``httpx.Client`` creation (without closing caller-injected clients);
- safe JSON POST helper returning ``(body_dict_or_none, http_status_or_none)``.
"""

from __future__ import annotations

import logging
import os
import sqlite3
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import httpx

logger = logging.getLogger(__name__)

GOOGLE_PLACES_TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText"
SQLITE_BUSY_TIMEOUT_MS = 5000
DEFAULT_TIMEOUT_SECONDS = 3.5


class GooglePlacesTransport:
    """Shared SQLite WAL and lazy HTTP transport for Google Places clients."""

    def __init__(
        self,
        *,
        api_key: str | None = None,
        db_path: str | Path | None = None,
        schema_sql: str | None = None,
        timeout_s: float = DEFAULT_TIMEOUT_SECONDS,
        client: httpx.Client | None = None,
        db_unavailable_warning: str = (
            "Google Places SQLite unavailable; using in-memory fallback."
        ),
    ) -> None:
        self._explicit_key = api_key
        self._db_path = Path(db_path) if db_path is not None else None
        self._timeout_s = timeout_s
        self._client = client
        self._owned_client: httpx.Client | None = None
        self._client_lock = threading.Lock()
        self._db_lock = threading.Lock()
        self._conn: sqlite3.Connection | None = None
        self._init_db(schema_sql, db_unavailable_warning)

    @property
    def api_key(self) -> str:
        if self._explicit_key is not None:
            return self._explicit_key.strip()
        return (os.environ.get("GOOGLE_PLACES_API_KEY") or "").strip()

    def _init_db(self, schema_sql: str | None, warning: str) -> None:
        if self._db_path is None:
            return
        try:
            self._db_path.parent.mkdir(parents=True, exist_ok=True)
            conn = sqlite3.connect(str(self._db_path), check_same_thread=False)
            conn.execute(f"PRAGMA busy_timeout = {SQLITE_BUSY_TIMEOUT_MS};")
            conn.execute("PRAGMA journal_mode=WAL;")
            if schema_sql:
                conn.execute(schema_sql)
            conn.commit()
            self._conn = conn
        except (sqlite3.Error, OSError):
            logger.warning("%s", warning)
            self._conn = None

    @contextmanager
    def db(self) -> Iterator[sqlite3.Connection | None]:
        """Yield the SQLite connection (or ``None`` for in-memory fallback) under lock."""
        with self._db_lock:
            yield self._conn

    def http_client(self) -> httpx.Client:
        """Return the injected client or lazily create a shared keep-alive client."""
        if self._client is not None:
            return self._client
        with self._client_lock:
            if self._owned_client is None:
                self._owned_client = httpx.Client(
                    timeout=self._timeout_s,
                    limits=httpx.Limits(max_connections=8, max_keepalive_connections=4),
                )
            return self._owned_client

    def post_json(
        self,
        *,
        headers: dict[str, str],
        payload: dict,
        url: str = GOOGLE_PLACES_TEXT_SEARCH_URL,
        log_label: str = "Google Places",
    ) -> tuple[dict | None, int | None]:
        """POST JSON and return ``(body_if_dict, http_status)``; ``(None, None)`` on error."""
        try:
            resp = self.http_client().post(
                url,
                headers=headers,
                json=payload,
                timeout=self._timeout_s,
            )
            if resp.status_code != 200:
                logger.warning("%s returned HTTP %s", log_label, resp.status_code)
                return None, resp.status_code
            body = resp.json()
            return (body if isinstance(body, dict) else None), 200
        except (httpx.HTTPError, ValueError):
            logger.warning("%s request failed.", log_label)
            return None, None

    def close(self) -> None:
        with self._client_lock:
            if self._owned_client is not None:
                self._owned_client.close()
                self._owned_client = None
        with self._db_lock:
            if self._conn is not None:
                self._conn.close()
                self._conn = None
