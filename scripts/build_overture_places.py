"""Build a cleaned Overture Maps Places fallback parquet without touching production OSM.

Usage:
    python scripts/build_overture_places.py \
        --inputs ov_taipei.parquet ov_taichung.parquet ov_kaohsiung.parquet \
        --osm-places backend/data/cache/places.parquet \
        --output backend/data/cache/places_overture_preview.parquet
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import pandas as pd

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "backend"))

from app.places.overture import (
    DEFAULT_MIN_CONFIDENCE,
    convert_overture_frame,
    load_overrides,
    merge_with_osm_non_food,
)


def read_overture_parquet(path: Path) -> pd.DataFrame:
    """Read raw Overture GeoParquet into the flat columns expected by convert_overture_frame."""
    try:
        import duckdb
    except ImportError as exc:  # pragma: no cover
        raise SystemExit("duckdb is required to read raw Overture GeoParquet files.") from exc

    con = duckdb.connect()
    con.execute("INSTALL spatial; LOAD spatial;")
    posix = str(path.resolve()).replace("\\", "/")
    cols = set(con.execute(f"DESCRIBE SELECT * FROM read_parquet('{posix}')").fetchdf()["column_name"].tolist())
    cat_expr = "taxonomy.primary" if "taxonomy" in cols else "categories.primary"
    op_expr = "operating_status" if "operating_status" in cols else "NULL"
    return con.execute(
        f"""
        SELECT
            id,
            names.primary AS name,
            {cat_expr} AS primary_cat,
            {op_expr} AS operating_status,
            confidence,
            ST_X(geometry) AS lon,
            ST_Y(geometry) AS lat
        FROM read_parquet('{posix}')
        """
    ).fetchdf()


def main() -> int:
    parser = argparse.ArgumentParser(description="Convert Overture Maps Places parquet into fallback schema.")
    parser.add_argument("--inputs", nargs="+", type=Path, required=True)
    parser.add_argument("--osm-places", type=Path, default=None)
    parser.add_argument("--nodes", type=Path, default=None, help="Road graph nodes.parquet for snapping node_id")
    parser.add_argument("--overrides", type=Path, default=None)
    parser.add_argument("--min-confidence", type=float, default=DEFAULT_MIN_CONFIDENCE)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    frames = [read_overture_parquet(p) for p in args.inputs]
    raw = pd.concat(frames, ignore_index=True).drop_duplicates(subset=["id"])
    overrides = load_overrides(args.overrides)
    cleaned = convert_overture_frame(raw, min_confidence=args.min_confidence, overrides=overrides)

    if args.osm_places is not None and args.osm_places.exists():
        osm = pd.read_parquet(args.osm_places)
        out = merge_with_osm_non_food(cleaned, osm)
    else:
        out = cleaned

    if args.nodes is not None and args.nodes.exists():
        import geopandas as gpd

        from app.places.build import save_places, snap_places_to_nodes

        gdf = gpd.GeoDataFrame(
            out,
            geometry=gpd.points_from_xy(out["lon"], out["lat"]),
            crs="EPSG:4326",
        )
        nodes = pd.read_parquet(args.nodes, columns=["node_id", "lon", "lat"])
        snapped = snap_places_to_nodes(
            gdf,
            nodes["node_id"].to_numpy(),
            nodes["lon"].to_numpy(),
            nodes["lat"].to_numpy(),
        )
        args.output.parent.mkdir(parents=True, exist_ok=True)
        save_places(snapped, args.output)
        matched_n = int((snapped["node_id"] >= 0).sum())
        print(
            f"RAW_ROWS={len(raw)} CLEAN_FOOD_ROWS={len(cleaned)} OUTPUT_ROWS={len(snapped)} "
            f"SNAPPED={matched_n} UNSNAPPED={len(snapped) - matched_n}"
        )
        print("CATEGORY_COUNTS:", snapped["category"].value_counts().to_dict())
        print(f"WROTE: {args.output}")
        return 0

    args.output.parent.mkdir(parents=True, exist_ok=True)
    out.to_parquet(args.output, index=False)
    print(f"RAW_ROWS={len(raw)} CLEAN_FOOD_ROWS={len(cleaned)} OUTPUT_ROWS={len(out)}")
    print("CATEGORY_COUNTS:", out["category"].value_counts().to_dict())
    print(f"WROTE: {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
