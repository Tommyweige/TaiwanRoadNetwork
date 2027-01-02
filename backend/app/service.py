"""Framework-free playground service: snap friends, solve the 集合點 or a route, keep recent runs.

``PlaygroundService`` owns the loaded caches (road graph, admin areas, places, meta)
and an in-memory LRU of the last ``MAX_RUNS`` successful runs. The HTTP layer in
``app.main`` only translates requests and errors.

Per-run node and edge indices (used by ``roads`` and ``playback``):
- node index = position in [region node ids ascending] + [virtual ids -1, -2, ...];
- edge index = position in [region edges not removed by the overlay, by edge id]
  + [overlay-added edges, by edge id].

``roads`` coordinates are rounded to ``COORD_DECIMALS`` (about 0.1 m) to keep the
whole-Taiwan payload small; distances are never rounded. ``roads_bundle`` and
``playback_bundle`` carry the same data in the compact v2 encoding of ``app.runcodec``
(coordinates on the same 1e-6 degree grid, distances in millimetres).

Searches run on ``app.algorithms.fast`` (the same search as ``Dijkstra``, compiled), one
thread per friend. A run keeps only their arrays; the full event trace behind ``events``
is rebuilt with the reference ``Dijkstra.generate_trace`` on first request.

A run's ``_cache`` keeps only the encoded bundles; the JSON debug endpoints rebuild their
dicts on each call. A solve keyed only by friend ids and positions (not names or colours)
reuses the run and takes the request's names and colours.

Threading: FastAPI calls these methods from a threadpool. ``_lock`` guards ``_runs``
(lookup, LRU order, insert and eviction) and is never held while solving or encoding;
each run's ``lock`` makes a bundle build once and orders it against renames.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import logging
import os
import re
import threading
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd
import shapely

from app.algorithms.dijkstra import Dijkstra
from app.algorithms.fast import SearchGraph, SearchResult, search, warm_up
from app.algorithms.trace import Trace
from app.algorithms.traffic import (
    HIGHWAY_CONGESTION_WEIGHT,
    describe_traffic,
)
from app.algorithms.weights import (
    effective_speed_kmh,
    scooter_graph_view,
    weighted_graph_view,
)
from app.chinese import match_key
from app.graph.snap import (
    SnapOverlay,
    _Lines,
    _nearest_edge,
    road_name_at,
    snap_friends,
)
from app.graph.store import Region, RoadGraph
from app.metro import suggest_metro_stations
from app.optimization.meeting_point import (
    FriendRoute,
    MeetingResult,
    UnreachableFriendsError,
    meeting_from_results,
)
from app.places.build import (
    cache_match_names,
    load_admin_areas,
    load_places,
    locate,
    nearest_places,
    snap_places_to_nodes,
)
from app.places.build import (
    suggest_admin_areas as rank_admin_areas,
)
from app.places.build import (
    suggest_places as rank_places,
)
from app.places.google_text_search import GoogleProTextSearch
from app.places.landmarks import suggest_landmarks
from app.places.rank import TOP_SHOPS, rank_shops
from app.runcodec import encode_playback, encode_roads

MAX_RUNS = 10
ROAD_SNAP_THRESHOLD_M = 2000.0
MAX_SNAP_M = ROAD_SNAP_THRESHOLD_M
CHECK_RADIUS_M = ROAD_SNAP_THRESHOLD_M
BASE_BUFFER_M = 5000.0
RETRY_FACTOR = 4
COORD_DECIMALS = 6
DATA_SOURCE = "OpenStreetMap 台灣"
NOTES = ["未考慮轉彎限制", "結果只限分析區域內"]
NO_SHOP_MESSAGE = "這幾類沒有大家都開得到的店"
SHOP_CACHE_MESSAGE = "店家還沒對到道路，請重新執行預處理"
SHOP_TIE_NOTE = "依規則選出的店，可能有其他同樣公平的店"
CACHE_FILES = ("nodes.parquet", "edges.parquet", "admin_areas.parquet", "places.parquet",
               "meta.json")
ROUTE_COLOR = "#00E5FF"
ROUTE_NAMES = {"source": "起點", "target": "終點"}
DESTINATION_ID = "destination"  # snap id of a fixed destination (``solve_fixed``)
DESTINATION_NAME = "目的地"
PREPROCESS_HINT = "尚未載入道路資料，請先執行 python -u scripts/preprocess_osm.py 建立快取"
CANONICAL_LOCAL_CATEGORIES = frozenset({"捷運站", "區域", "景點", "公園", "學校", "地標", "車站"})


def _norm_local(text: str) -> str:
    return re.sub(r"\s+", "", match_key(text))


def _is_exact_canonical_hit(norm_q: str, hit: dict) -> bool:
    if not norm_q:
        return False
    category = hit.get("category")
    if category not in CANONICAL_LOCAL_CATEGORIES:
        return False
    norm_name = _norm_local(str(hit.get("name") or ""))
    if not norm_name:
        return False
    if norm_name == norm_q:
        return True
    if category == "捷運站":
        return norm_name == f"{norm_q}站" or f"捷運{norm_name}" in {norm_q, f"{norm_q}站"}
    if category == "區域":
        return norm_name.endswith((f"市{norm_q}", f"縣{norm_q}"))
    return False


def has_exact_local_match(query: str, hits: list[dict]) -> bool:
    """True when ``hits`` has an exact canonical geographic/transit match for ``query``."""
    norm_q = _norm_local(query)
    return bool(norm_q) and any(_is_exact_canonical_hit(norm_q, hit) for hit in hits)

# Playback per-friend fields: scalar meta, then arrays with their bundle dtype.
_PLAYBACK_META = ("friendId", "color", "stepCount")
_PLAYBACK_ARRAYS = {
    "settleNode": np.int32,
    "settleStep": np.int32,
    "settleDist": np.float32,
    "settlePredEdge": np.int32,
    "discoverNode": np.int32,
    "discoverStep": np.int32,
}

# Bundles are built in the background right after a run is stored.
_BUNDLE_POOL = ThreadPoolExecutor(max_workers=2, thread_name_prefix="bundle")
_log = logging.getLogger(__name__)

# The compiled search releases the GIL, so friends' searches run side by side.
_SEARCH_POOL = ThreadPoolExecutor(max_workers=min(10, os.cpu_count() or 1),
                                  thread_name_prefix="search")


class CacheMissingError(FileNotFoundError):
    """The cache directory lacks one of ``CACHE_FILES``."""


class RunNotFoundError(KeyError):
    """Unknown run id, or unknown friend id within a run."""


@dataclass
class _Run:
    run_id: str
    result: dict
    region: Region
    overlay: SnapOverlay
    index: _RunIndex
    searches: dict[str, SearchResult]
    friend_colors: dict[str, str]
    _traces: dict[str, Trace] = field(default_factory=dict)
    _cache: dict[str, bytes] = field(default_factory=dict)  # encoded bundles only
    lock: threading.RLock = field(default_factory=threading.RLock)

    def trace(self, friend_id: str) -> Trace:
        """The full event trace of one search, rebuilt with the reference ``Dijkstra``."""
        res = self.searches.get(friend_id)
        if res is None:
            raise RunNotFoundError(friend_id)
        with self.lock:
            if friend_id not in self._traces:
                adjacency = self.overlay.apply(self.region.adjacency())
                _, self._traces[friend_id] = Dijkstra().generate_trace(
                    adjacency, res.source, target=res.target, friend_id=friend_id
                )
            return self._traces[friend_id]

    def bundle(self, name: str, build) -> bytes:
        """The cached bundle ``name``, built once by ``build()`` under this run's lock."""
        with self.lock:
            if name not in self._cache:
                self._cache[name] = build()
            return self._cache[name]

    def rename(self, friends: list[dict]) -> dict:
        """Take ``friends``' names and colours; returns a copy of the updated result."""
        with self.lock:
            by_id = {f["friend_id"]: f for f in friends}
            colors = {fid: by_id[fid]["color"] for fid in self.friend_colors}
            if colors != self.friend_colors:
                self.friend_colors = colors
                self._cache.pop("playback.bin", None)
                self._cache.pop("playback.bin.gz", None)
            friends_out = [
                {**f, "name": by_id[f["friend_id"]]["name"],
                 "color": by_id[f["friend_id"]]["color"]}
                for f in self.result["friends"]
            ]
            shops = [
                {**shop, "friends": [
                    {**leg, "name": by_id[leg["friend_id"]]["name"]} for leg in shop["friends"]
                ]}
                for shop in self.result.get("shops", [])
            ]
            self.result = {**self.result, "friends": friends_out, "shops": shops}
            return _copy_result(self.result)


def _copy_result(result: dict) -> dict:
    """A copy callers may change without touching the stored result (paths stay shared)."""
    out = {k: dict(v) if isinstance(v, dict) else v for k, v in result.items()}
    for k in ("friends", "nearby_places"):
        if k in out:
            out[k] = [dict(x) for x in out[k]]
    if "shops" in out:
        out["shops"] = [
            {**shop, "friends": [dict(leg) for leg in shop["friends"]]} for shop in out["shops"]
        ]
    return out


class _RunIndex:
    """Node / edge index maps for one run (see module docstring)."""

    def __init__(
        self,
        region: Region,
        overlay: SnapOverlay,
        car_multiplier: float = 1.0,
        scooter_multiplier: float = 1.0,
    ) -> None:
        g = region.graph
        self.real_ids = region.node_ids
        self.virtual_ids = np.array(sorted(overlay.virtual_nodes, reverse=True), dtype=np.int64)
        self.node_count = len(self.real_ids) + len(self.virtual_ids)

        kept = region.edge_ids
        if overlay.removed_edge_ids:
            removed = np.fromiter(overlay.removed_edge_ids, dtype=np.int64)
            kept = kept[~np.isin(kept, removed)]
        added = sorted(overlay.added_edges, key=lambda e: e["edge_id"])
        self.kept_edge_ids = kept
        self.added_edges = added
        added_ids = np.array([e["edge_id"] for e in added], dtype=np.int64)
        self.edge_ids = np.concatenate([kept, added_ids])
        size = max(g.max_edge_id + 1, int(added_ids.max()) + 1 if len(added_ids) else 0)
        self.edge_pos = np.full(size, -1, dtype=np.int64)
        self.edge_pos[self.edge_ids] = np.arange(len(self.edge_ids), dtype=np.int64)

        # The search graph uses these same node and edge positions.
        frm = np.concatenate([g.edge_from[kept],
                              np.array([e["from_node"] for e in added], dtype=np.int64)])
        to = np.concatenate([g.edge_to[kept],
                             np.array([e["to_node"] for e in added], dtype=np.int64)])
        length = np.concatenate([g.edge_length[kept],
                                 np.array([e["length_m"] for e in added], dtype=np.float64)])
        self.edge_lengths = length
        self.edge_scooter_ok = np.concatenate([
            g.edge_scooter_ok[kept],
            np.array([bool(e.get("scooter_ok", True)) for e in added], dtype=bool),
        ])
        added_time_car = np.array(
            [
                float(e["length_m"])
                / (effective_speed_kmh(e.get("highway"), "car", float(e.get("maxspeed_kmh", 0.0))) / 3.6)
                for e in added
            ],
            dtype=np.float64,
        )
        added_time_scooter = np.array(
            [
                float(e["length_m"])
                / (
                    effective_speed_kmh(
                        e.get("highway"), "scooter", float(e.get("maxspeed_kmh", 0.0))
                    )
                    / 3.6
                )
                if bool(e.get("scooter_ok", True))
                else np.inf
                for e in added
            ],
            dtype=np.float64,
        )
        added_cong_w = np.array(
            [HIGHWAY_CONGESTION_WEIGHT.get(str(e.get("highway") or "").strip().lower(), 0.50) for e in added],
            dtype=np.float64,
        )
        cong_w = np.concatenate([g.edge_congestion_weight[kept], added_cong_w])
        hotspot = np.concatenate([
            g.edge_hotspot_boost[kept],
            np.zeros(len(added), dtype=np.float64),
        ])
        scaled_w = cong_w * (1.0 + hotspot)
        car_factor = 1.0 + (float(car_multiplier) - 1.0) * scaled_w
        scooter_factor = 1.0 + (float(scooter_multiplier) - 1.0) * scaled_w
        base_car = np.concatenate([g.edge_time_car_s[kept], added_time_car])
        base_scooter = np.concatenate([g.edge_time_scooter_s[kept], added_time_scooter])
        sig_car = np.concatenate([g.edge_signal_delay_car_s[kept], np.zeros(len(added), dtype=np.float64)])
        sig_scooter = np.concatenate([
            g.edge_signal_delay_scooter_s[kept], np.zeros(len(added), dtype=np.float64)
        ])
        self.edge_time_car = base_car * car_factor + sig_car
        self.edge_time_scooter = np.where(
            self.edge_scooter_ok,
            base_scooter * scooter_factor + sig_scooter,
            np.inf,
        )
        self.meeting_ok_mask = np.concatenate([
            g.node_meeting_ok[np.searchsorted(g.node_id, self.real_ids)],
            np.zeros(len(self.virtual_ids), dtype=bool),
        ])
        self.edge_from_index = self.node_index(frm)
        self.edge_to_index = self.node_index(to)
        self.graph = SearchGraph.build(
            np.concatenate([self.real_ids, self.virtual_ids]), self.edge_ids,
            self.edge_from_index, self.edge_to_index, length,
        )
        self._car_time_graph: SearchGraph | None = None
        self._scooter_time_graph: SearchGraph | None = None
        self._scooter_dist_graph: SearchGraph | None = None

    @property
    def car_time_graph(self) -> SearchGraph:
        if self._car_time_graph is None:
            self._car_time_graph = weighted_graph_view(self.graph, self.edge_time_car)
        return self._car_time_graph

    @property
    def scooter_time_graph(self) -> SearchGraph:
        if self._scooter_time_graph is None:
            self._scooter_time_graph = weighted_graph_view(self.graph, self.edge_time_scooter)
        return self._scooter_time_graph

    @property
    def scooter_dist_graph(self) -> SearchGraph:
        if self._scooter_dist_graph is None:
            self._scooter_dist_graph = scooter_graph_view(self.graph, self.edge_scooter_ok)
        return self._scooter_dist_graph

    def path_length_m(self, edge_ids: list[int]) -> float:
        if not edge_ids:
            return 0.0
        pos = self.edge_pos[np.asarray(edge_ids, dtype=np.int64)]
        return float(self.edge_lengths[pos].sum())

    def path_duration_s(self, edge_ids: list[int], mode: str = "car") -> float:
        if not edge_ids:
            return 0.0
        pos = self.edge_pos[np.asarray(edge_ids, dtype=np.int64)]
        arr = self.edge_time_scooter if mode == "scooter" else self.edge_time_car
        return float(arr[pos].sum())

    def search(
        self,
        sources: dict[str, int],
        target: int | None = None,
        modes: dict[str, str] | None = None,
        routing: str = "time",
    ) -> dict[str, SearchResult]:
        """One search per friend (node ids), in parallel; stop at ``target`` when given."""
        pos = {fid: int(self.node_index(np.array([n]))[0]) for fid, n in sources.items()}
        stop = -1 if target is None else int(self.node_index(np.array([target]))[0])
        futures = {}
        for fid, p in pos.items():
            mode = modes.get(fid, "car") if modes else "car"
            if routing == "distance":
                g = self.scooter_dist_graph if mode == "scooter" else self.graph
            else:
                g = self.scooter_time_graph if mode == "scooter" else self.car_time_graph
            futures[fid] = _SEARCH_POOL.submit(search, g, p, stop)
        return {fid: f.result() for fid, f in futures.items()}

    def node_index(self, ids: np.ndarray) -> np.ndarray:
        ids = np.asarray(ids, dtype=np.int64)
        out = np.empty(len(ids), dtype=np.int64)
        real = ids >= 0
        out[real] = np.searchsorted(self.real_ids, ids[real])
        # virtual_ids is -1, -2, ...: its negation is ascending.
        out[~real] = len(self.real_ids) + np.searchsorted(-self.virtual_ids, -ids[~real])
        return out

    def edge_index(self, ids: np.ndarray) -> np.ndarray:
        return self.edge_pos[np.asarray(ids, dtype=np.int64)]


def _quote_names(names: list[str]) -> str:
    return "「" + "、".join(names) + "」"


class PlaygroundService:
    def __init__(
        self,
        cache_dir: str | Path,
        *,
        google_search: GoogleProTextSearch | None = None,
    ) -> None:
        cache_dir = Path(cache_dir)
        missing = [f for f in CACHE_FILES if not (cache_dir / f).is_file()]
        if missing:
            raise CacheMissingError(f"missing {', '.join(missing)} in {cache_dir}")
        self.cache_dir = cache_dir
        self.google_search = google_search
        self.graph = RoadGraph.load(cache_dir)
        self.admin_areas = load_admin_areas(cache_dir / "admin_areas.parquet")
        self.places = load_places(cache_dir / "places.parquet")
        cache_match_names(self.places)
        self.meta = json.loads((cache_dir / "meta.json").read_text(encoding="utf-8"))
        self.data_version = str(self.meta.get("pbf_mtime_iso"))
        self._runs: OrderedDict[str, _Run] = OrderedDict()  # run_id (== request key) -> run
        self._lock = threading.RLock()
        warm_up()  # compile before searches run in parallel threads

    # --- status -----------------------------------------------------------------

    def status(self) -> dict:
        return {
            "loaded": True,
            "data_source": DATA_SOURCE,
            "data_version": self.data_version,
            "node_count": len(self.graph.node_id),
            "edge_count": len(self.graph.edge_length),
            "scooter_mask_available": bool(self.graph.has_scooter_mask),
        }

    def check_points(self, points: list[dict]) -> list[dict]:
        """Distance from each point to the nearest drivable road, and that road's island.

        Read-only: nothing is stored. A point with no road within ``CHECK_RADIUS_M``
        comes back not ok, with null snap fields.
        """
        graph = self.graph
        lines = _Lines(graph)
        out = []
        for point in points:
            lon, lat = float(point["lng"]), float(point["lat"])
            region = graph.region_for_points([(lon, lat)], CHECK_RADIUS_M)
            found = _nearest_edge(graph, region, lines, lon, lat, CHECK_RADIUS_M)
            if found is None or found[1] > CHECK_RADIUS_M:
                out.append({
                    "id": point["id"],
                    "ok": False,
                    "snap_distance_m": None,
                    "snapped_lng": None,
                    "snapped_lat": None,
                    "island": None,
                })
                continue
            edge_id, distance_m, _along, (snapped_lng, snapped_lat) = found
            out.append({
                "id": point["id"],
                "ok": distance_m <= MAX_SNAP_M,
                "snap_distance_m": round(float(distance_m), 1),
                "snapped_lng": snapped_lng,
                "snapped_lat": snapped_lat,
                "island": int(graph.component_of([graph.edge_from[edge_id]])[0]),
            })
        return out

    def _attach_admin(self, hits: list[dict]) -> list[dict]:
        suggestions = []
        for hit in hits:
            where = locate(self.admin_areas, hit["lng"], hit["lat"])
            suggestions.append({
                **hit,
                "county": where[0] if where else None,
                "district": where[1] if where else None,
            })
        return suggestions

    def _collect_local_suggestions(
        self,
        q: str,
        center_lon: float,
        center_lat: float,
        viewbox: tuple[float, float, float, float] | None,
        limit: int = 8,
    ) -> list[dict]:
        """Collect deduplicated local hits across all sources before applying ``limit``."""
        norm_q = _norm_local(q)
        source_limit = max(limit, 20) if norm_q else limit
        merged: list[dict] = []
        seen: set[tuple[str, int, int]] = set()
        for hit in (
            *suggest_landmarks(q, center_lon, center_lat, limit=source_limit),
            *suggest_metro_stations(q, center_lon, center_lat, limit=source_limit),
            *rank_admin_areas(self.admin_areas, q, center_lon, center_lat, limit=source_limit),
            *rank_places(
                self.places, q, center_lon, center_lat, viewbox=viewbox, limit=source_limit
            ),
        ):
            key = (hit["name"], round(hit["lng"], 4), round(hit["lat"], 4))
            if key in seen:
                continue
            seen.add(key)
            merged.append(hit)
        if norm_q:
            strict_exact = [
                hit
                for hit in merged
                if _is_exact_canonical_hit(norm_q, hit)
                and _norm_local(str(hit.get("name") or "")) == norm_q
            ]
            variant_exact = [
                hit
                for hit in merged
                if _is_exact_canonical_hit(norm_q, hit)
                and _norm_local(str(hit.get("name") or "")) != norm_q
            ]
            rest = [hit for hit in merged if not _is_exact_canonical_hit(norm_q, hit)]
            # Keep display-name matches (e.g. 臺北車站) ahead of alias-only matches (e.g. 公館 -> 臺北市公館).
            # Within prefix/contains matches, surface major rail/HSR hubs before suburban stops
            # regardless of distance from the whole-Taiwan map centre (Nantou).
            def _hub_sort_key(hit: dict) -> tuple[int, int]:
                name = _norm_local(str(hit.get("name") or ""))
                is_hub = name.endswith(("車站", "高鐵站", "轉運站")) or (
                    "高鐵" in name and name.endswith("站")
                )
                return (0 if is_hub else 1, len(name))

            name_prefix = sorted(
                (hit for hit in rest if _norm_local(str(hit.get("name") or "")).startswith(norm_q)),
                key=_hub_sort_key,
            )
            name_contains = sorted(
                (
                    hit
                    for hit in rest
                    if norm_q in _norm_local(str(hit.get("name") or ""))
                    and not _norm_local(str(hit.get("name") or "")).startswith(norm_q)
                ),
                key=_hub_sort_key,
            )
            alias_only = [
                hit for hit in rest if norm_q not in _norm_local(str(hit.get("name") or ""))
            ]
            return [*strict_exact, *variant_exact, *name_prefix, *name_contains, *alias_only]
        return merged

    def _merge_local_suggestions(
        self,
        q: str,
        center_lon: float,
        center_lat: float,
        viewbox: tuple[float, float, float, float] | None,
        limit: int = 8,
    ) -> list[dict]:
        """Places, 捷運站, and 區域, de-duplicated, in one ranked list."""
        return self._collect_local_suggestions(q, center_lon, center_lat, viewbox, limit=limit)[
            :limit
        ]

    def suggest_places(
        self,
        q: str,
        center_lon: float,
        center_lat: float,
        viewbox: tuple[float, float, float, float] | None = None,
    ) -> list[dict]:
        """Ranked place suggestions, with the county and district of each point."""
        hits = self._merge_local_suggestions(q, center_lon, center_lat, viewbox)
        return self._attach_admin(hits)

    def _format_local_geocode(self, hits: list[dict]) -> list[dict]:
        out: list[dict] = []
        for hit in hits:
            where = locate(self.admin_areas, hit["lng"], hit["lat"])
            address = ""
            if where:
                address = f"{where[0]}{where[1]}"
            elif hit.get("category"):
                address = str(hit["category"])
            out.append(
                {
                    "name": hit["name"],
                    "address": address,
                    "lat": hit["lat"],
                    "lng": hit["lng"],
                }
            )
        return out

    def search_local_geocode(
        self, q: str, center_lon: float, center_lat: float
    ) -> tuple[list[dict], bool]:
        """Up to 5 local geocode hits and whether an exact canonical match exists before capping."""
        all_hits = self._collect_local_suggestions(q, center_lon, center_lat, None, limit=5)
        exact = has_exact_local_match(q, all_hits)
        return self._format_local_geocode(all_hits[:5]), exact

    def local_geocode(self, q: str, center_lon: float, center_lat: float) -> list[dict]:
        """Instant matches from the local cache (捷運, 區域, named places)."""
        results, _ = self.search_local_geocode(q, center_lon, center_lat)
        return results

    # --- solve ------------------------------------------------------------------

    def solve(
        self,
        friends: list[dict],
        objective: str = "min_sum",
        categories: list[str] | None = None,
        client_ip: str | None = None,
        routing: str = "time",
        departure_time: str | None = None,
        day_type: str = "auto",
    ) -> dict:
        """Snap ``friends`` and either rank real shops or pick one intersection.

        ``categories`` (shop category ids) ranks drivable shops of those kinds.
        Without them, the result is still the fairest intersection. Returns a dict
        with ``status`` "ok", "snap_failed", "unreachable" or "no_shop".
        """
        categories = list(categories or [])
        if categories:
            missing = self._shop_cache_message()
            if missing is not None:
                return {"status": "no_shop", "message": missing}
        traffic_info = describe_traffic(
            departure_time=departure_time, day_type_override=day_type  # type: ignore[arg-type]
        )
        car_mult = float(traffic_info["car_multiplier"])
        scooter_mult = float(traffic_info["scooter_multiplier"])
        obj_key: str | list = [objective, categories, routing] if categories else [objective, routing]
        if routing == "time":
            obj_key = [objective, categories] if categories else objective
        obj_key = [obj_key, traffic_info["day_type"], traffic_info["time_label"]]
        key = self._request_key(friends, obj_key)
        run = self._lookup(key)
        if run is not None:
            return run.rename(friends)

        points = [(float(f["lng"]), float(f["lat"])) for f in friends]
        modes = {f["friend_id"]: str(f.get("mode") or "car") for f in friends}
        g = self.graph
        regions = self._regions(points)
        names = {f["friend_id"]: f["name"] for f in friends}
        unreachable: list[str] = []
        for make_region in regions:
            region = make_region()
            overlay = snap_friends(
                g, region, [(f["friend_id"], p[0], p[1]) for f, p in zip(friends, points)],
                max_snap_m=MAX_SNAP_M,
                modes=modes,
            )
            failed = [f for f in friends if not overlay.results[f["friend_id"]].ok]
            if failed:
                return self._snap_failed(failed, overlay)
            cut_off = self._other_islands(overlay, [f["friend_id"] for f in friends])
            if cut_off:
                unreachable = cut_off
                break
            index = _RunIndex(
                region, overlay, car_multiplier=car_mult, scooter_multiplier=scooter_mult
            )
            sources = {f["friend_id"]: overlay.results[f["friend_id"]].node_id for f in friends}
            try:
                meeting = meeting_from_results(
                    sources,
                    index.search(sources, modes=modes, routing=routing),
                    objective,
                    allowed_mask=index.meeting_ok_mask,
                )
            except UnreachableFriendsError as exc:
                unreachable = exc.friend_ids
                continue
            if categories:
                shops = self._fair_shops(
                    region, overlay, index, meeting, friends, categories, objective, client_ip=client_ip
                )
                if not shops:
                    return {"status": "no_shop", "message": NO_SHOP_MESSAGE}
                return self._store_run(
                    key, friends, region, overlay, index, meeting,
                    shops=shops, routing=routing, traffic_info=traffic_info,
                )
            return self._store_run(
                key, friends, region, overlay, index, meeting,
                routing=routing, traffic_info=traffic_info,
            )

        return {
            "status": "unreachable",
            "friend_ids": unreachable,
            "message": _quote_names([names[f] for f in unreachable]) + "所在位置無法開車到達其他人",
        }

    def solve_fixed(
        self,
        friends: list[dict],
        destination: dict,
        routing: str = "time",
        departure_time: str | None = None,
        day_type: str = "auto",
    ) -> dict:
        """Route each of ``friends`` to the fixed ``destination`` (lat, lng): no 集合點 search.

        One Dijkstra per friend, stopping once the destination settles. The result has the
        ``solve`` shape with objective "fixed"; ``status`` is "ok", "snap_failed" (the
        destination's id is ``DESTINATION_ID``) or "unreachable".
        """
        dest = (float(destination["lng"]), float(destination["lat"]))
        traffic_info = describe_traffic(
            departure_time=departure_time, day_type_override=day_type  # type: ignore[arg-type]
        )
        car_mult = float(traffic_info["car_multiplier"])
        scooter_mult = float(traffic_info["scooter_multiplier"])
        fixed_key: list = (
            ["fixed", round(dest[0], 6), round(dest[1], 6)]
            if routing == "time"
            else ["fixed", round(dest[0], 6), round(dest[1], 6), routing]
        )
        fixed_key = [*fixed_key, traffic_info["day_type"], traffic_info["time_label"]]
        key = self._request_key(friends, fixed_key)
        run = self._lookup(key)
        if run is not None:
            return run.rename(friends)

        g = self.graph
        ends = [*friends, {"friend_id": DESTINATION_ID, "name": DESTINATION_NAME}]
        points = [(float(f["lng"]), float(f["lat"])) for f in friends] + [dest]
        modes = {f["friend_id"]: str(f.get("mode") or "car") for f in friends}
        names = {f["friend_id"]: f["name"] for f in friends}
        unreachable: list[str] = []
        for make_region in self._regions(points):
            region = make_region()
            overlay = snap_friends(
                g, region, [(e["friend_id"], p[0], p[1]) for e, p in zip(ends, points)],
                max_snap_m=MAX_SNAP_M,
                modes=modes,
            )
            failed = [e for e in ends if not overlay.results[e["friend_id"]].ok]
            if failed:
                return self._snap_failed(failed, overlay)
            cut_off = self._other_islands(overlay, [e["friend_id"] for e in ends],
                                          anchor=DESTINATION_ID)
            if cut_off:
                unreachable = cut_off
                break
            index = _RunIndex(
                region, overlay, car_multiplier=car_mult, scooter_multiplier=scooter_mult
            )
            dst_node = overlay.results[DESTINATION_ID].node_id
            results = index.search(
                {fid: overlay.results[fid].node_id for fid in names},
                target=dst_node,
                modes=modes,
                routing=routing,
            )
            unreachable = [fid for fid, res in results.items() if not res.reaches(dst_node)]
            if unreachable:
                continue
            per_friend = {}
            for fid, res in results.items():
                path_nodes, edge_ids, distance = res.path(dst_node)
                per_friend[fid] = FriendRoute(overlay.results[fid].node_id, distance,
                                              path_nodes, edge_ids)
            dists = [r.distance_m for r in per_friend.values()]
            meeting = MeetingResult(
                objective="fixed", meeting_node=dst_node, total_distance_m=sum(dists),
                max_distance_m=max(dists), per_friend=per_friend, candidate_count=1,
                results=results, tie_note="",
            )
            snap = overlay.results[DESTINATION_ID]
            return self._store_run(
                key, friends, region, overlay, index, meeting,
                (snap.snapped_lon, snap.snapped_lat),
                routing=routing, traffic_info=traffic_info,
            )

        return {
            "status": "unreachable",
            "friend_ids": unreachable,
            "message": _quote_names([names[f] for f in unreachable]) + "所在位置無法開車到達目的地",
        }

    def _lookup(self, run_id: str) -> _Run | None:
        """The run, marked most recently used; None when unknown or evicted."""
        with self._lock:
            run = self._runs.get(run_id)
            if run is not None:
                self._runs.move_to_end(run_id)
            return run

    def _other_islands(self, overlay: SnapOverlay, ids: list[str],
                       anchor: str | None = None) -> list[str]:
        """Ids snapped onto a different road-network island than the largest group's.

        Ties go to the island of the first id; empty when all share one island. With
        ``anchor`` (one of ``ids``), the island is the anchor's instead of the largest. A
        virtual snap node takes the island of its split edge's from-node.
        """
        g = self.graph
        nodes = []
        for fid in ids:
            snap = overlay.results[fid]
            nodes.append(snap.node_id if snap.node_id >= 0 else int(g.edge_from[snap.edge_id]))
        comp = g.component_of(np.array(nodes, dtype=np.int64)).tolist()
        if anchor is None:
            main = max(dict.fromkeys(comp), key=comp.count)
        else:
            main = comp[ids.index(anchor)]
        return [fid for fid, c in zip(ids, comp) if c != main]

    def _regions(self, points: list[tuple[float, float]]):
        """Region makers to try in turn: base buffer, larger buffer, the whole graph.

        Each region's bbox also covers both ends of every point's nearest edge (within
        ``MAX_SNAP_M``), so a point near the middle of a long road keeps that road.
        """
        g = self.graph
        points = list(points)
        for lon, lat in list(points):
            points.extend(g.nearest_edge_endpoints(lon, lat, MAX_SNAP_M))
        return [
            lambda: g.region_for_points(points, BASE_BUFFER_M),
            lambda: g.region_for_points(points, BASE_BUFFER_M * RETRY_FACTOR),
            lambda: g.region(
                min(g.lon.min(), *(p[0] for p in points)),
                min(g.lat.min(), *(p[1] for p in points)),
                max(g.lon.max(), *(p[0] for p in points)),
                max(g.lat.max(), *(p[1] for p in points)),
                buffer_m=0,
            ),
        ]

    # --- route ------------------------------------------------------------------

    def route(self, source: dict, target: dict) -> dict:
        """Snap ``source`` / ``target`` (lat, lng) and run Dijkstra until the target settles.

        Returns a dict with ``status`` "ok", "snap_failed" or "unreachable".
        """
        points = [(float(source["lng"]), float(source["lat"])),
                  (float(target["lng"]), float(target["lat"]))]
        key = self._route_key(points)
        run = self._lookup(key)
        if run is not None:
            return _copy_result(run.result)

        g = self.graph
        ends = [{"friend_id": fid, "name": name} for fid, name in ROUTE_NAMES.items()]
        for make_region in self._regions(points):
            region = make_region()
            overlay = snap_friends(
                g, region, [(e["friend_id"], p[0], p[1]) for e, p in zip(ends, points)],
                max_snap_m=MAX_SNAP_M,
            )
            failed = [e for e in ends if not overlay.results[e["friend_id"]].ok]
            if failed:
                return self._snap_failed(failed, overlay)
            if self._other_islands(overlay, list(ROUTE_NAMES)):
                break
            index = _RunIndex(region, overlay)
            src_node = overlay.results["source"].node_id
            dst_node = overlay.results["target"].node_id
            res = index.search({"source": src_node}, target=dst_node)["source"]
            if not res.reaches(dst_node):
                continue
            return self._store_route(key, region, overlay, index, res)

        return {
            "status": "unreachable",
            "friend_ids": ["target"],
            "message": "從起點無法開車到達終點",
        }

    def _route_key(self, points: list[tuple[float, float]]) -> str:
        parts = [(round(lon, 6), round(lat, 6)) for lon, lat in points]
        raw = json.dumps(["route", parts, self.data_version])
        return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]

    def _store_route(self, key, region, overlay, index: _RunIndex, res: SearchResult) -> dict:
        def end(fid: str) -> dict:
            snap = overlay.results[fid]
            return {"snapped_lon": snap.snapped_lon, "snapped_lat": snap.snapped_lat,
                    "snap_distance_m": snap.snap_distance_m}

        src, dst = end("source"), end("target")
        _, edge_ids, _duration_s = res.path(overlay.results["target"].node_id)
        distance = index.path_length_m(edge_ids)
        result = {
            "status": "ok",
            "run_id": key,
            "kind": "route",
            "region_bbox": [float(v) for v in region.bbox],
            "source": src,
            "target": dst,
            "distance_m": distance,
            "path": self._path_coords(overlay, edge_ids, (dst["snapped_lon"], dst["snapped_lat"])),
            "visited_nodes": res.visited_nodes,
            "explored_edges": res.explored_edges,
            "execution_time_ms": res.execution_time_ms,
            "notes": list(NOTES),
        }
        res.release()
        return self._remember(_Run(key, result, region, overlay, index, {"source": res},
                                   {"source": ROUTE_COLOR}))

    def _remember(self, run: _Run) -> dict:
        """Store ``run`` (evicting the least recently used); returns a copy of its result.

        When another thread stored the same key meanwhile, keep theirs and rename it.
        """
        with self._lock:
            existing = self._runs.get(run.run_id)
            if existing is None:
                self._runs[run.run_id] = run
                while len(self._runs) > MAX_RUNS:
                    self._runs.popitem(last=False)
                _BUNDLE_POOL.submit(self._prebuild, run)
                return _copy_result(run.result)
            self._runs.move_to_end(run.run_id)
        if run.result.get("kind") == "route":
            return _copy_result(existing.result)
        return existing.rename(run.result["friends"])

    def _request_key(self, friends: list[dict], objective: str | list) -> str:
        """Friend ids, rounded positions and modes, objective, data version: not names or colours.

        A fixed-destination solve passes ``["fixed", lon, lat]`` as ``objective``.
        """
        parts = [
            (
                f["friend_id"],
                round(float(f["lng"]), 6),
                round(float(f["lat"]), 6),
                str(f.get("mode") or "car"),
            )
            for f in friends
        ]
        raw = json.dumps([parts, objective, self.data_version], ensure_ascii=False)
        return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]

    def _snap_failed(self, failed: list[dict], overlay: SnapOverlay) -> dict:
        out, messages = [], []
        for f in failed:
            r = overlay.results[f["friend_id"]]
            out.append({
                "friend_id": f["friend_id"],
                "name": f["name"],
                "reason": r.reason,
                "snap_distance_m": r.snap_distance_m,
            })
            if r.reason == "too_far":
                messages.append(f"{_quote_names([f['name']])}的位置不在路邊，請他重新放一次")
            else:
                messages.append(f"{_quote_names([f['name']])}的位置不在路邊，請他重新放一次")
        return {"status": "snap_failed", "friends": out, "message": "；".join(messages)}

    def _shop_cache_message(self) -> str | None:
        columns = set(self.places.columns)
        if "node_id" not in columns or "category_ids" not in columns:
            return SHOP_CACHE_MESSAGE
        return None

    def _live_google_shops(
        self,
        region,
        meeting: MeetingResult,
        friends: list[dict],
        dists: dict[str, dict[int, float]],
        categories: list[str],
        objective: str,
        *,
        client_ip: str | None = None,
    ) -> list[dict] | None:
        """Query live OPERATIONAL places via Google Text Search (New) Pro and rank on OSM."""
        if self.google_search is None:
            return None
        mlon, mlat = self.graph.node_lonlat(meeting.meeting_node)
        hits = self.google_search.search(
            categories, mlon, mlat, radius_m=3000.0, client_ip=client_ip
        )
        if not hits:
            return None
        lons = [h.lon for h in hits]
        lats = [h.lat for h in hits]
        pad = 0.012
        g = self.graph
        box_mask = (
            region.node_mask
            & (g.lon >= min(lons) - pad)
            & (g.lon <= max(lons) + pad)
            & (g.lat >= min(lats) - pad)
            & (g.lat <= max(lats) + pad)
        )
        node_ids = g.node_id[box_mask]
        if len(node_ids) == 0:
            return None
        frame = pd.DataFrame(
            [
                {
                    "place_id": h.place_id,
                    "google_place_id": h.google_place_id,
                    "name": h.name,
                    "category": h.category,
                    "category_ids": h.category_id,
                    "lon": h.lon,
                    "lat": h.lat,
                }
                for h in hits
            ]
        )
        snapped = snap_places_to_nodes(frame, node_ids, g.lon[box_mask], g.lat[box_mask])
        maps = [dists[f["friend_id"]] for f in friends]
        rows: list[dict] = []
        for rec in snapped.itertuples(index=False):
            node = int(rec.node_id)
            if node < 0:
                continue
            legs: list[float] = []
            reachable = True
            for dist_map in maps:
                metres = dist_map.get(node)
                if metres is None:
                    reachable = False
                    break
                legs.append(float(metres))
            if not reachable:
                continue
            rows.append(
                {
                    "place_id": str(rec.place_id),
                    "google_place_id": str(rec.google_place_id),
                    "name": str(rec.name),
                    "category": str(rec.category),
                    "lon": float(rec.lon),
                    "lat": float(rec.lat),
                    "node_id": node,
                    "total_distance_m": sum(legs),
                    "max_distance_m": max(legs),
                }
            )
        if not rows:
            return None
        if objective == "min_sum":
            rows.sort(key=lambda r: (r["total_distance_m"], r["max_distance_m"], r["place_id"]))
        else:
            rows.sort(key=lambda r: (r["max_distance_m"], r["total_distance_m"], r["place_id"]))
        return rows[:TOP_SHOPS]

    def _fair_shops(self, region, overlay, index: _RunIndex, meeting: MeetingResult,
                    friends: list[dict], categories: list[str], objective: str,
                    client_ip: str | None = None) -> list[dict]:
        """Top shops inside this region, with a road path for every friend."""
        dists = {f["friend_id"]: meeting.results[f["friend_id"]].dist for f in friends}
        ranked = self._live_google_shops(
            region, meeting, friends, dists, categories, objective, client_ip=client_ip
        )
        if ranked is None:
            places = self.places
            lo_lon, lo_lat, hi_lon, hi_lat = (float(v) for v in region.bbox)
            hits = places.sindex.query(shapely.box(lo_lon, lo_lat, hi_lon, hi_lat), predicate="intersects")
            subset = places.iloc[hits] if len(hits) else places.iloc[0:0]
            ranked = rank_shops(subset, dists, categories, objective)
        shops = []
        for row in ranked:
            where = locate(self.admin_areas, row["lon"], row["lat"])
            shop_legs = self._shop_legs(
                overlay, index, meeting, friends, row["node_id"], (row["lon"], row["lat"])
            )
            leg_dists = [leg["distance_m"] for leg in shop_legs]
            leg_durs = [leg["duration_s"] for leg in shop_legs]
            entry = {
                "place_id": row["place_id"],
                "name": row["name"],
                "category": row["category"],
                "lon": row["lon"],
                "lat": row["lat"],
                "county": where[0] if where else None,
                "district": where[1] if where else None,
                "total_distance_m": sum(leg_dists),
                "max_distance_m": max(leg_dists) if leg_dists else 0.0,
                "total_duration_s": sum(leg_durs),
                "max_duration_s": max(leg_durs) if leg_durs else 0.0,
                "friends": shop_legs,
                "node_id": row["node_id"],
            }
            if row.get("google_place_id"):
                entry["google_place_id"] = row["google_place_id"]
            shops.append(entry)
        return shops

    def _shop_legs(self, overlay: SnapOverlay, index: _RunIndex, meeting: MeetingResult,
                   friends: list[dict], node_id: int, shop: tuple[float, float]) -> list[dict]:
        """Road path to ``node_id``, with a last point on the shop itself."""
        node_lon, node_lat = self.graph.node_lonlat(node_id)
        legs = []
        for friend in friends:
            fid = friend["friend_id"]
            _nodes, edge_ids, _cost = meeting.results[fid].path(node_id)
            coords = self._path_coords(overlay, edge_ids, (node_lon, node_lat))
            end = [shop[0], shop[1]]
            if not coords or coords[-1] != end:
                coords = [*coords, end]
            legs.append({
                "friend_id": fid,
                "name": friend["name"],
                "distance_m": index.path_length_m(edge_ids),
                "duration_s": index.path_duration_s(edge_ids, str(friend.get("mode") or "car")),
                "path": coords,
            })
        return legs

    def _store_run(self, key, friends, region, overlay, index: _RunIndex, meeting: MeetingResult,
                   meeting_lonlat: tuple[float, float] | None = None,
                   shops: list[dict] | None = None,
                   routing: str = "time",
                   traffic_info: dict | None = None) -> dict:
        """Store a solved run. ``meeting_lonlat`` overrides the meeting node's position
        (a fixed destination may be a virtual snap node). ``shops`` makes the top shop
        the result instead of the intersection."""
        top = shops[0] if shops else None
        if top is not None:
            mlon, mlat = top["lon"], top["lat"]
            meeting_node = int(top["node_id"])
            where = (top["county"], top["district"])
            total = top["total_distance_m"]
            worst = top["max_distance_m"]
            tie_note = SHOP_TIE_NOTE
            nearby: list[dict] = []
            legs = {leg["friend_id"]: leg for leg in top["friends"]}
        else:
            mlon, mlat = meeting_lonlat or self.graph.node_lonlat(meeting.meeting_node)
            meeting_node = meeting.meeting_node
            located = locate(self.admin_areas, mlon, mlat)
            where = (located[0], located[1]) if located else (None, None)
            total = meeting.total_distance_m
            worst = meeting.max_distance_m
            tie_note = meeting.tie_note
            nearby = nearest_places(self.places, mlon, mlat)
            legs = {}
        friend_out = []
        for f in friends:
            fid = f["friend_id"]
            snap = overlay.results[fid]
            route = meeting.per_friend[fid]
            res = meeting.results[fid]
            leg = legs.get(fid)
            if leg is not None:
                dist_m = float(leg["distance_m"])
                dur_s = float(leg["duration_s"])
            else:
                dist_m = index.path_length_m(route.path_edge_ids)
                dur_s = index.path_duration_s(route.path_edge_ids, str(f.get("mode") or "car"))
            friend_out.append({
                "friend_id": fid,
                "name": f["name"],
                "color": f["color"],
                "mode": str(f.get("mode") or "car"),
                "snapped_lon": snap.snapped_lon,
                "snapped_lat": snap.snapped_lat,
                "snap_distance_m": snap.snap_distance_m,
                "distance_m": dist_m,
                "duration_s": dur_s,
                "path": leg["path"] if leg else self._path_coords(overlay, route.path_edge_ids, (mlon, mlat)),
                "visited_nodes": res.visited_nodes,
                "explored_edges": res.explored_edges,
                "execution_time_ms": res.execution_time_ms,
            })
        total = sum(f["distance_m"] for f in friend_out)
        worst = max((f["distance_m"] for f in friend_out), default=0.0)
        total_dur = sum(f["duration_s"] for f in friend_out)
        worst_dur = max((f["duration_s"] for f in friend_out), default=0.0)
        public_shops = [{k: v for k, v in shop.items() if k != "node_id"} for shop in (shops or [])]
        result = {
            "status": "ok",
            "run_id": key,
            "objective": meeting.objective,
            "routing": routing,
            "region_bbox": [float(v) for v in region.bbox],
            "meeting": {
                "node_id": meeting_node,
                "lon": mlon,
                "lat": mlat,
                "county": where[0],
                "district": where[1],
                "road": road_name_at(self.graph, overlay, meeting_node),
                "name": top["name"] if top is not None else None,
                "google_place_id": top.get("google_place_id") if top is not None else None,
            },
            "total_distance_m": total,
            "max_distance_m": worst,
            "total_duration_s": total_dur,
            "max_duration_s": worst_dur,
            "tie_note": tie_note,
            "friends": friend_out,
            "nearby_places": nearby,
            "shops": public_shops,
            "notes": list(NOTES),
            "traffic_info": traffic_info,
        }
        for res in meeting.results.values():
            res.release()
        return self._remember(_Run(key, result, region, overlay, index, meeting.results,
                                   {f["friend_id"]: f["color"] for f in friends}))

    @staticmethod
    def _path_coords(overlay: SnapOverlay, edge_ids: list[int], end: tuple[float, float]):
        if not edge_ids:
            return [[end[0], end[1]]]
        out: list[list[float]] = []
        for eid in edge_ids:
            coords = shapely.get_coordinates(overlay.edge_geometry(eid)).tolist()
            if out and coords and out[-1] == coords[0]:
                coords = coords[1:]
            out.extend(coords)
        return out

    # --- run accessors ----------------------------------------------------------

    def _run(self, run_id: str) -> _Run:
        run = self._lookup(run_id)
        if run is None:
            raise RunNotFoundError(run_id)
        return run

    def result(self, run_id: str) -> dict:
        run = self._run(run_id)
        with run.lock:
            return _copy_result(run.result)

    def roads(self, run_id: str) -> dict:
        """Built on each call (a debug endpoint); the bundle is what the app caches."""
        a = self._roads_arrays(self._run(run_id))

        def rounded(x: np.ndarray) -> list[float]:
            return np.round(x, COORD_DECIMALS).tolist()

        return {
            "nodes": {"lon": rounded(a["lon"]), "lat": rounded(a["lat"])},
            "edges": {
                "from_index": a["from_index"].tolist(),
                "to_index": a["to_index"].tolist(),
                "coord_offsets": a["coord_offsets"].tolist(),
                "coords": rounded(a["coords"]),
            },
        }

    def roads_bundle(self, run_id: str) -> bytes:
        """``roads`` as a v2 array bundle (``app.runcodec``)."""
        run = self._run(run_id)
        return run.bundle("roads.bin", lambda: self._build_roads_bundle(run))

    def _build_roads_bundle(self, run: _Run) -> bytes:
        a = self._roads_arrays(run)
        return encode_roads(a["lon"], a["lat"], a["from_index"], a["to_index"],
                            a["coord_offsets"], a["coords"])

    def gzipped_bundle(self, run_id: str, name: str) -> bytes:
        """``roads.bin`` or ``playback.bin`` gzipped once and cached with the run."""
        return self._gzipped(self._run(run_id), name)

    def _gzipped(self, run: _Run, name: str) -> bytes:
        # The raw bundle is only kept when a client asked for it uncompressed.
        build = self._build_roads_bundle if name == "roads.bin" else self._build_playback_bundle

        def compress() -> bytes:
            raw = run._cache.get(name) or build(run)
            return gzip.compress(raw, compresslevel=3, mtime=0)

        return run.bundle(f"{name}.gz", compress)

    def _prebuild(self, run: _Run) -> None:
        """Build both gzipped bundles now: the client asks for them right after solving."""
        for name in ("roads.bin", "playback.bin"):
            try:
                self._gzipped(run, name)
            except Exception:  # noqa: BLE001 - the request path builds (and reports) again
                _log.exception("prebuilding %s for run %s failed", name, run.run_id)

    def _roads_arrays(self, run: _Run) -> dict[str, np.ndarray]:
        g = self.graph
        idx = run.index
        virt = [run.overlay.virtual_nodes[int(v)] for v in idx.virtual_ids]
        mask = run.region.node_mask
        lon = np.concatenate([g.lon[mask], np.array([v[0] for v in virt], dtype=np.float64)])
        lat = np.concatenate([g.lat[mask], np.array([v[1] for v in virt], dtype=np.float64)])

        kept = idx.kept_edge_ids
        added = idx.added_edges
        geoms = np.concatenate([
            g.edge_geoms[kept],
            np.array([e["geometry"] for e in added], dtype=object),
        ]) if added else g.edge_geoms[kept]
        counts = shapely.get_num_coordinates(geoms)
        offsets = np.concatenate([[0], np.cumsum(counts)]).astype(np.int64)
        coords = shapely.get_coordinates(geoms).ravel()

        frm = np.concatenate([g.edge_from[kept],
                              np.array([e["from_node"] for e in added], dtype=np.int64)])
        to = np.concatenate([g.edge_to[kept],
                             np.array([e["to_node"] for e in added], dtype=np.int64)])
        arrays = {
            "lon": lon,
            "lat": lat,
            "from_index": idx.node_index(frm),
            "to_index": idx.node_index(to),
            "coord_offsets": offsets,
            "coords": coords,
        }
        return arrays

    def playback(self, run_id: str) -> dict:
        """Built on each call (a debug endpoint); the bundle is what the app caches."""
        return {"friends": [
            {**{k: v for k, v in f.items() if k in _PLAYBACK_META},
             **{k: f[k].tolist() for k in _PLAYBACK_ARRAYS}}
            for f in self._playback_arrays(self._run(run_id))
        ]}

    def playback_bundle(self, run_id: str) -> bytes:
        """``playback`` as an array bundle; friend ``i``'s arrays are named ``"{i}.<field>"``."""
        run = self._run(run_id)
        return run.bundle("playback.bin", lambda: self._build_playback_bundle(run))

    def _build_playback_bundle(self, run: _Run) -> bytes:
        return encode_playback(self._playback_arrays(run))

    def _playback_arrays(self, run: _Run) -> list[dict]:
        # Under the run lock: colours change on rename, and traces are shared state.
        with run.lock:
            return self._build_playback_arrays(run)

    @staticmethod
    def _build_playback_arrays(run: _Run) -> list[dict]:
        # Search positions are the run's node and edge indices (see ``_RunIndex``).
        out = []
        for fid, res in run.searches.items():
            n = res.visited_nodes
            out.append({
                "friendId": fid,
                "color": run.friend_colors[fid],
                "stepCount": res.step_count,
                "settleNode": res.settle_pos,
                "settleStep": np.arange(1, n + 1, dtype=np.int64),
                "settleDist": res.settle_dist,
                "settlePredEdge": res.settle_edge,
                "discoverNode": res.discover_pos,
                "discoverStep": res.discover_step,
            })
        return out

    def events(self, run_id: str, friend_id: str, offset: int = 0, limit: int = 1000) -> dict:
        trace = self._run(run_id).trace(friend_id)
        return {"total": len(trace), "events": trace.events(offset, limit)}


def load_service(cache_dir: str | Path) -> PlaygroundService | None:
    """The service, or None when the cache is missing."""
    try:
        return PlaygroundService(cache_dir)
    except CacheMissingError:
        return None

