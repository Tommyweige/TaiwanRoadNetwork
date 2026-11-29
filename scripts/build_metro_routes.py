"""Build backend/app/metro_routes.json from an Overpass ``out geom`` dump.

The dump is not committed. Download it with::

    curl -A "TaiwanRoadNetwork/metro-layer" -X POST https://overpass-api.de/api/interpreter \\
      --data-urlencode 'data=[out:json][timeout:160];
        (
          relation["type"="route"]["route"="subway"](21.8,119.9,25.4,122.2);
          relation["type"="route"]["route"="light_rail"](21.8,119.9,25.4,122.2);
        );
        out geom;' -o metro-geom.json

Station names come from a node dump (not the relation geometry)::

    curl -A "TaiwanRoadNetwork/metro-stations" -X POST https://overpass-api.de/api/interpreter \\
      --data-urlencode 'data=[out:json][timeout:80];
        (
          node["railway"="station"]["station"="subway"](21.8,119.9,25.4,122.2);
          node["station"="light_rail"](21.8,119.9,25.4,122.2);
          node["railway"="stop"]["light_rail"="yes"](21.8,119.9,25.4,122.2);
        );
        out body;' -o metro-stations.json

Then ``python scripts/build_metro_routes.py metro-geom.json --stations metro-stations.json``.

Only route ways (empty member role) are kept. Each relation is assigned with
``app.metro.line_for_tags``. Geometries are simplified; the official color is
applied later, when the file is served, so this file stores no colors.
Stations are passenger stops near those lines. The same name within 180 m is
one label. A rebuild that passes no station dump keeps the stations already
in the output file.
"""

from __future__ import annotations

import argparse
import itertools
import json
import math
from collections import defaultdict
from pathlib import Path

from app.metro import line_for_tags

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = REPO_ROOT / "backend" / "app" / "metro_routes.json"
# About 9 m. Tight enough that station curves stay, loose enough to shrink the file.
SIMPLIFY_DEGREES = 0.00008


def _perp(point: tuple[float, float], start: tuple[float, float], end: tuple[float, float]) -> float:
    px, py = point
    ax, ay = start
    bx, by = end
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        return math.hypot(px - ax, py - ay)
    t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)
    t = max(0.0, min(1.0, t))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def simplify(points: list[tuple[float, float]], epsilon: float) -> list[tuple[float, float]]:
    """Douglas–Peucker. Keeps the endpoints."""
    count = len(points)
    if count < 3:
        return points
    keep = [False] * count
    keep[0] = True
    keep[-1] = True
    stack = [(0, count - 1)]
    while stack:
        start, end = stack.pop()
        worst_at = -1
        worst = -1.0
        origin, dest = points[start], points[end]
        for index in range(start + 1, end):
            distance = _perp(points[index], origin, dest)
            if distance > worst:
                worst = distance
                worst_at = index
        if worst > epsilon and worst_at != -1:
            keep[worst_at] = True
            stack.append((start, worst_at))
            stack.append((worst_at, end))
    return [point for point, kept in zip(points, keep, strict=True) if kept]


def _round_path(raw: list[dict[str, float]]) -> list[tuple[float, float]]:
    points: list[tuple[float, float]] = []
    for node in raw:
        point = (round(float(node["lon"]), 5), round(float(node["lat"]), 5))
        if not points or points[-1] != point:
            points.append(point)
    return points


def _track_paths(relation: dict) -> list[list[tuple[float, float]]]:
    paths: list[list[tuple[float, float]]] = []
    for member in relation.get("members", []):
        if member.get("type") != "way" or member.get("role"):
            continue
        geometry = member.get("geometry") or []
        if len(geometry) < 2:
            continue
        path = _round_path(geometry)
        if len(path) >= 2:
            paths.append(path)
    return paths


def _dedupe(paths: list[list[tuple[float, float]]]) -> list[list[tuple[float, float]]]:
    seen: set[tuple[tuple[float, float], ...]] = set()
    unique: list[list[tuple[float, float]]] = []
    for path in paths:
        forward = tuple(path)
        backward = tuple(reversed(path))
        key = min(forward, backward)
        if key in seen:
            continue
        seen.add(key)
        unique.append(path)
    return unique


def _stitch(segments: list[list[tuple[float, float]]]) -> list[list[tuple[float, float]]]:
    """Join ways that meet at a degree-2 endpoint. Junctions stay split."""
    ends: dict[tuple[float, float], list[int]] = defaultdict(list)
    for index, segment in enumerate(segments):
        if segment[0] == segment[-1]:
            continue
        ends[segment[0]].append(index)
        ends[segment[-1]].append(index)
    used = [False] * len(segments)

    def grow(chain: list[tuple[float, float]], end: tuple[float, float]) -> list[tuple[float, float]]:
        while True:
            candidates = [index for index in ends[end] if not used[index]]
            if len(ends[end]) != 2 or len(candidates) != 1:
                break
            nxt = candidates[0]
            used[nxt] = True
            segment = segments[nxt]
            if segment[0] == end:
                chain.extend(segment[1:])
                end = segment[-1]
            else:
                chain.extend(list(reversed(segment))[1:])
                end = segment[0]
        return chain

    merged: list[list[tuple[float, float]]] = []
    for index, segment in enumerate(segments):
        if used[index]:
            continue
        used[index] = True
        forward = grow(list(segment), segment[-1])
        backward = grow(list(reversed(forward)), forward[0])
        merged.append(list(reversed(backward)))
    return merged


def _distance_m(lon: float, lat: float, paths: list[list[list[float]]]) -> float:
    lat_m = 111_320.0
    lon_m = 111_320.0 * math.cos(math.radians(lat))
    best = float("inf")
    for path in paths:
        for start, end in itertools.pairwise(path):
            ax = (start[0] - lon) * lon_m
            ay = (start[1] - lat) * lat_m
            bx = (end[0] - lon) * lon_m
            by = (end[1] - lat) * lat_m
            dx, dy = bx - ax, by - ay
            if dx == 0.0 and dy == 0.0:
                dist = math.hypot(ax, ay)
            else:
                along = max(0.0, min(1.0, -((ax * dx) + (ay * dy)) / ((dx * dx) + (dy * dy))))
                dist = math.hypot(ax + along * dx, ay + along * dy)
            best = min(best, dist)
    return best


def _haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    radius = 6_371_000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    h = math.sin(dlat / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlon / 2) ** 2
    return 2 * radius * math.asin(min(1.0, math.sqrt(h)))


def stations_from_elements(elements: list[dict], lines: list[dict]) -> list[dict[str, float | str]]:
    """Passenger station labels near the drawn lines. The same name within 180 m is kept once."""
    paths = [path for line in lines for path in line.get("paths", [])]
    candidates: list[dict[str, float | str | int]] = []
    for element in elements:
        if element.get("type") != "node":
            continue
        tags = element.get("tags") or {}
        name = str(tags.get("name:zh-Hant") or tags.get("name:zh") or tags.get("name") or "").strip()
        if not name or "機廠" in name:
            continue
        blob = " ".join(str(tags.get(key) or "") for key in ("network", "operator", "name"))
        if "Skytrain" in blob or "skytrain" in blob or "臺糖" in blob or "台糖" in blob:
            continue
        try:
            lon = float(element["lon"])
            lat = float(element["lat"])
        except (KeyError, TypeError, ValueError):
            continue
        dist = _distance_m(lon, lat, paths)
        if dist > 80:
            continue
        rank = 0 if tags.get("railway") == "station" else 1
        candidates.append({"name": name, "lon": lon, "lat": lat, "dist": dist, "rank": rank})
    candidates.sort(key=lambda item: (int(item["rank"]), float(item["dist"]), str(item["name"])))
    kept: list[dict[str, float | str]] = []
    for item in candidates:
        name = str(item["name"])
        lon = float(item["lon"])
        lat = float(item["lat"])
        key = name.replace("台", "臺").replace(" ", "")
        if any(
            key == str(other["name"]).replace("台", "臺").replace(" ", "")
            and _haversine_m(lon, lat, float(other["lon"]), float(other["lat"])) < 180
            for other in kept
        ):
            continue
        kept.append({"name": name, "lon": round(lon, 5), "lat": round(lat, 5)})
    kept.sort(key=lambda item: (-float(item["lat"]), float(item["lon"]), str(item["name"])))
    return kept


def build(overpass: dict) -> dict[str, object]:
    grouped: dict[str, list[list[tuple[float, float]]]] = defaultdict(list)
    skipped: list[str] = []
    for relation in overpass.get("elements", []):
        tags = relation.get("tags") or {}
        line_id = line_for_tags(tags)
        if line_id is None:
            skipped.append(tags.get("name") or str(relation.get("id")))
            continue
        grouped[line_id].extend(_track_paths(relation))

    lines = []
    for line_id in sorted(grouped):
        simplified = [simplify(path, SIMPLIFY_DEGREES) for path in _dedupe(grouped[line_id])]
        simplified = [path for path in simplified if len(path) >= 2]
        stitched = _stitch(simplified)
        paths = [[list(point) for point in path] for path in stitched if len(path) >= 2]
        lines.append({"id": line_id, "paths": paths})
        points = sum(len(path) for path in paths)
        print(f"{line_id:8} paths={len(paths):4} points={points:5}")
    if skipped:
        print("skipped:", ", ".join(skipped))
    return {
        "retrieved": "2026-11-29",
        "license": "ODbL",
        "attribution": "© OpenStreetMap contributors",
        "lines": lines,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("overpass", type=Path, help="Overpass JSON produced with out geom")
    parser.add_argument("--stations", type=Path, help="Overpass JSON of station nodes (out body)")
    parser.add_argument("--out", type=Path, default=OUT_PATH)
    args = parser.parse_args(argv)
    payload = build(json.loads(args.overpass.read_text(encoding="utf-8")))
    if args.stations is not None:
        elements = json.loads(args.stations.read_text(encoding="utf-8")).get("elements", [])
        payload["stations"] = stations_from_elements(elements, payload["lines"])
    elif args.out.exists():
        previous = json.loads(args.out.read_text(encoding="utf-8"))
        if isinstance(previous, dict) and previous.get("stations"):
            payload["stations"] = previous["stations"]
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    args.out.write_text(text + "\n", encoding="utf-8")
    print(f"wrote {args.out} ({len(text)} bytes, {len(payload['lines'])} lines)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
