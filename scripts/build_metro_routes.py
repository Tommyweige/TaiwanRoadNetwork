"""Build backend/app/metro_routes.json from an Overpass ``out geom`` dump.

The dump is not committed. Download it with::

    curl -A "TaiwanRoadNetwork/metro-layer" -X POST https://overpass-api.de/api/interpreter \\
      --data-urlencode 'data=[out:json][timeout:160];
        (
          relation["type"="route"]["route"="subway"](21.8,119.9,25.4,122.2);
          relation["type"="route"]["route"="light_rail"](21.8,119.9,25.4,122.2);
        );
        out geom;' -o metro-geom.json

Then ``python scripts/build_metro_routes.py metro-geom.json``.

Only route ways (empty member role) are kept. Each relation is assigned with
``app.metro.line_for_tags``. Geometries are simplified; the official color is
applied later, when the file is served, so this file stores no colors.
"""

from __future__ import annotations

import argparse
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
    parser.add_argument("--out", type=Path, default=OUT_PATH)
    args = parser.parse_args(argv)
    payload = build(json.loads(args.overpass.read_text(encoding="utf-8")))
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    args.out.write_text(text + "\n", encoding="utf-8")
    print(f"wrote {args.out} ({len(text)} bytes, {len(payload['lines'])} lines)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
