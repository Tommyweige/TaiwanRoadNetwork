"""Internal local-cache suggestion gathering, ranking, and canonical matching."""

from __future__ import annotations

import re

from app.chinese import match_key
from app.metro import suggest_metro_stations
from app.places.build import locate
from app.places.build import suggest_admin_areas as rank_admin_areas
from app.places.build import suggest_places as rank_places
from app.places.landmarks import suggest_landmarks

CANONICAL_LOCAL_CATEGORIES = frozenset({"捷運站", "區域", "景點", "公園", "學校", "地標", "車站"})


def norm_local(text: str) -> str:
    return re.sub(r"\s+", "", match_key(text))


def is_exact_canonical_hit(norm_q: str, hit: dict) -> bool:
    if not norm_q:
        return False
    category = hit.get("category")
    if category not in CANONICAL_LOCAL_CATEGORIES:
        return False
    norm_name = norm_local(str(hit.get("name") or ""))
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
    norm_q = norm_local(query)
    return bool(norm_q) and any(is_exact_canonical_hit(norm_q, hit) for hit in hits)


def _hub_sort_key(hit: dict) -> tuple[int, int]:
    name = norm_local(str(hit.get("name") or ""))
    is_hub = name.endswith(("車站", "高鐵站", "轉運站")) or (
        "高鐵" in name and name.endswith("站")
    )
    return (0 if is_hub else 1, len(name))


def collect_local_suggestions(
    admin_areas,
    places,
    q: str,
    center_lon: float,
    center_lat: float,
    viewbox: tuple[float, float, float, float] | None,
    limit: int = 8,
) -> list[dict]:
    """Collect deduplicated local hits across all sources before applying ``limit``."""
    norm_q = norm_local(q)
    source_limit = max(limit, 20) if norm_q else limit
    merged: list[dict] = []
    seen: set[tuple[str, int, int]] = set()
    for hit in (
        *suggest_landmarks(q, center_lon, center_lat, limit=source_limit),
        *suggest_metro_stations(q, center_lon, center_lat, limit=source_limit),
        *rank_admin_areas(admin_areas, q, center_lon, center_lat, limit=source_limit),
        *rank_places(places, q, center_lon, center_lat, viewbox=viewbox, limit=source_limit),
    ):
        key = (hit["name"], round(hit["lng"], 4), round(hit["lat"], 4))
        if key in seen:
            continue
        seen.add(key)
        merged.append(hit)
    if not norm_q:
        return merged

    strict_exact = [
        hit
        for hit in merged
        if is_exact_canonical_hit(norm_q, hit) and norm_local(str(hit.get("name") or "")) == norm_q
    ]
    variant_exact = [
        hit
        for hit in merged
        if is_exact_canonical_hit(norm_q, hit) and norm_local(str(hit.get("name") or "")) != norm_q
    ]
    rest = [hit for hit in merged if not is_exact_canonical_hit(norm_q, hit)]
    # Keep display-name matches ahead of alias-only matches, and surface major rail/HSR hubs
    # before suburban stops regardless of distance from the whole-Taiwan map centre (Nantou).
    name_prefix = sorted(
        (hit for hit in rest if norm_local(str(hit.get("name") or "")).startswith(norm_q)),
        key=_hub_sort_key,
    )
    name_contains = sorted(
        (
            hit
            for hit in rest
            if norm_q in norm_local(str(hit.get("name") or ""))
            and not norm_local(str(hit.get("name") or "")).startswith(norm_q)
        ),
        key=_hub_sort_key,
    )
    alias_only = [hit for hit in rest if norm_q not in norm_local(str(hit.get("name") or ""))]
    return [*strict_exact, *variant_exact, *name_prefix, *name_contains, *alias_only]


def attach_admin(admin_areas, hits: list[dict]) -> list[dict]:
    """Attach resolved county and district fields to each suggestion hit."""
    suggestions = []
    for hit in hits:
        where = locate(admin_areas, hit["lng"], hit["lat"])
        suggestions.append(
            {
                **hit,
                "county": where[0] if where else None,
                "district": where[1] if where else None,
            }
        )
    return suggestions


def format_local_geocode(admin_areas, hits: list[dict]) -> list[dict]:
    """Format local suggestion hits into geocode API payloads."""
    out: list[dict] = []
    for hit in hits:
        where = locate(admin_areas, hit["lng"], hit["lat"])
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
    admin_areas,
    places,
    q: str,
    center_lon: float,
    center_lat: float,
    limit: int = 5,
) -> tuple[list[dict], bool]:
    """Up to ``limit`` local geocode hits and whether an exact canonical match exists."""
    all_hits = collect_local_suggestions(admin_areas, places, q, center_lon, center_lat, None, limit=limit)
    exact = has_exact_local_match(q, all_hits)
    return format_local_geocode(admin_areas, all_hits[:limit]), exact
