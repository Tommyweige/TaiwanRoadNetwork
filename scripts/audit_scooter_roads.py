"""Read-only audit tool for Taiwan scooter (白牌普通重機) road rules.

Reads ``backend/data/taiwan-latest.osm.pbf`` with the same rules as
``backend/app/graph/scooter.py``, prints grouped stats for boundary ``trunk``
ways and ``motorcycle=no`` primary/secondary segments, and writes:
  - ``<out>/scooter_audit.csv`` (grouped by highway + name + motorcycle tag)
  - ``<out>/scooter_audit.html`` (interactive MapLibre map: red=blocked, green=allowed)

Usage:
    PYTHONUTF8=1 backend/.venv/Scripts/python.exe scripts/audit_scooter_roads.py [--out DIR]
"""

from __future__ import annotations

import argparse
import html
import json
import sys
from pathlib import Path

import pandas as pd

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "backend"))

from app.graph.scooter import compute_scooter_ok, load_scooter_overrides

DEFAULT_PBF = REPO_ROOT / "backend" / "data" / "taiwan-latest.osm.pbf"
DEFAULT_OUT = REPO_ROOT / "backend" / "data" / "scooter_audit"
BOUNDARY_PATTERN = r"快速|高架|交流道|線$"


def _feature_collection(df: pd.DataFrame) -> dict:
    features = []
    for row in df.itertuples(index=False):
        geom = row.geometry
        if geom is None or geom.is_empty:
            continue
        coords = [[round(float(x), 5), round(float(y), 5)] for x, y in geom.coords[:64]]
        if len(coords) < 2:
            continue
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "way_id": int(row.id),
                    "highway": str(row.highway or ""),
                    "name": str(row.name or "(unnamed)"),
                    "motorcycle": str(row.motorcycle or ""),
                    "scooter_ok": bool(row.scooter_ok),
                },
                "geometry": {"type": "LineString", "coordinates": coords},
            }
        )
    return {"type": "FeatureCollection", "features": features}


def _write_html(path: Path, fc: dict, summary: dict) -> None:
    payload = json.dumps(fc, ensure_ascii=False)
    title = html.escape("台灣機車路權核對圖（紅＝禁行，綠＝可騎）")
    doc = f"""<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>{title}</title>
<link href="https://unpkg.com/maplibre-gl@5/dist/maplibre-gl.css" rel="stylesheet" />
<script src="https://unpkg.com/maplibre-gl@5/dist/maplibre-gl.js"></script>
<style>
  html, body, #map {{ margin: 0; height: 100%; font-family: system-ui, "Noto Sans TC", sans-serif; }}
  .hud {{
    position: fixed; top: 12px; left: 12px; z-index: 2; max-width: 340px;
    background: rgba(20, 23, 27, 0.9); color: #f4f3ef; padding: 12px 14px;
    border-radius: 10px; font-size: 13px; line-height: 1.5; backdrop-filter: blur(8px);
  }}
  .swatch {{ display: inline-block; width: 12px; height: 4px; vertical-align: middle; margin-right: 6px; }}
  .red {{ background: #ef4444; }}
  .green {{ background: #22c55e; }}
  .hud button {{
    margin: 6px 6px 0 0; padding: 4px 10px; border-radius: 6px; border: 1px solid #475569;
    background: #1e293b; color: #f8fafc; cursor: pointer; font-size: 12px;
  }}
</style>
</head>
<body>
<div id="map"></div>
<div class="hud">
  <strong>{title}</strong><br />
  <span class="swatch red"></span>禁行白牌（{summary["blocked_total"]:,} 條）<br />
  <span class="swatch green"></span>特例／邊界可騎（{summary["sample_allowed"]:,} 條）<br />
  <div>
    <button onclick="map.flyTo({{center:[121.53,25.04],zoom:12}})">雙北</button>
    <button onclick="map.flyTo({{center:[120.66,24.16],zoom:12}})">台中</button>
    <button onclick="map.flyTo({{center:[120.30,22.63],zoom:12}})">高雄</button>
    <button onclick="map.flyTo({{center:[120.95,23.65],zoom:7}})">全台</button>
  </div>
</div>
<script>
const data = {payload};
const map = new maplibregl.Map({{
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/liberty',
  center: [121.53, 25.04],
  zoom: 12
}});
map.on('load', () => {{
  map.addSource('audit', {{ type: 'geojson', data }});
  map.addLayer({{
    id: 'audit-lines',
    type: 'line',
    source: 'audit',
    paint: {{
      'line-color': ['case', ['get', 'scooter_ok'], '#22c55e', '#ef4444'],
      'line-width': 3.5,
      'line-opacity': 0.85
    }}
  }});
  map.on('click', 'audit-lines', (e) => {{
    const p = e.features[0].properties;
    const coords = e.lngLat;
    const gmap = `https://www.google.com/maps/@${{coords.lat}},${{coords.lng}},17z`;
    new maplibregl.Popup()
      .setLngLat(coords)
      .setHTML(`<b>${{p.name}}</b><br/>way_id: <code>${{p.way_id}}</code><br/>highway: ${{p.highway}}<br/>motorcycle: ${{p.motorcycle || '(none)'}}<br/>scooter_ok: <b>${{p.scooter_ok}}</b><br/><a href="${{gmap}}" target="_blank">開 Google 地圖街景核對</a>`)
      .addTo(map);
  }});
  map.on('mouseenter', 'audit-lines', () => map.getCanvas().style.cursor = 'pointer');
  map.on('mouseleave', 'audit-lines', () => map.getCanvas().style.cursor = '');
}});
</script>
</body>
</html>
"""
    path.write_text(doc, encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--pbf", type=Path, default=DEFAULT_PBF)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args(argv)

    import pyrosm

    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    osm = pyrosm.OSM(str(args.pbf.resolve()))
    net = osm.get_network(
        network_type="driving+service",
        extra_attributes=["motorcycle", "moped", "motor_vehicle", "motorcar", "motorroad", "ref"],
        nodes=False,
    )
    overrides = load_scooter_overrides()
    net = net.copy()
    net["scooter_ok"] = compute_scooter_ok(net, overrides)

    # Boundary trunk roads (no 快速/高架/交流道/線 suffix) + all explicit motorcycle tags.
    is_trunk = net["highway"].isin(["trunk", "trunk_link"])
    is_blocked = ~net["scooter_ok"]
    boundary_trunk = is_trunk & ~net["name"].fillna("").str.contains(BOUNDARY_PATTERN, regex=True)
    has_mc = net["motorcycle"].notna() if "motorcycle" in net.columns else pd.Series(False, index=net.index)

    audit_slice = net[boundary_trunk | has_mc].copy()
    audit_slice["lat"] = audit_slice.geometry.centroid.y.round(5)
    audit_slice["lon"] = audit_slice.geometry.centroid.x.round(5)

    grouped = (
        audit_slice.assign(
            name_clean=audit_slice["name"].fillna("(unnamed)"),
            mc_clean=audit_slice["motorcycle"].fillna(""),
        )
        .groupby(["highway", "name_clean", "mc_clean", "scooter_ok"], as_index=False)
        .agg(
            way_count=("id", "count"),
            sample_way_id=("id", "first"),
            lat=("lat", "first"),
            lon=("lon", "first"),
        )
        .sort_values(["scooter_ok", "highway", "way_count"], ascending=[True, True, False])
    )
    grouped["gmaps_url"] = grouped.apply(
        lambda r: f"https://www.google.com/maps/@{r['lat']},{r['lon']},16z", axis=1
    )
    csv_path = out / "scooter_audit.csv"
    grouped.to_csv(csv_path, index=False, encoding="utf-8-sig")

    # Map shows blocked roads (excl. motorway_link noise) + allowed explicit motorcycle ways.
    map_df = net[is_blocked | (has_mc & net["scooter_ok"])]
    fc = _feature_collection(map_df)
    html_path = out / "scooter_audit.html"
    summary = {
        "total_ways": len(net),
        "blocked_total": int(is_blocked.sum()),
        "allowed_total": int(net["scooter_ok"].sum()),
        "boundary_trunk_ways": int(boundary_trunk.sum()),
        "sample_allowed": int((has_mc & net["scooter_ok"]).sum()),
    }
    _write_html(html_path, fc, summary)
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    print(f"CSV:  {csv_path}")
    print(f"HTML: {html_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
