"""Download the Geofabrik Taiwan OSM extract into backend/data/.

Usage: python -u scripts/download_osm_data.py [--force]
"""
import argparse
import logging
import sys
from pathlib import Path

import requests
from tqdm import tqdm

URL = "https://download.geofabrik.de/asia/taiwan-latest.osm.pbf"
DATA_DIR = Path(__file__).resolve().parent.parent / "backend" / "data"
TARGET = DATA_DIR / "taiwan-latest.osm.pbf"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--force", action="store_true", help="re-download even if the file exists")
    args = parser.parse_args()

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    log = logging.getLogger("download")
    logging.basicConfig(
        filename=DATA_DIR / "download.log",
        level=logging.INFO,
        format="%(asctime)s %(message)s",
    )
    if TARGET.exists() and not args.force:
        print(f"Already downloaded: {TARGET} (use --force to re-download)")
        return 0

    partial = TARGET.with_suffix(".pbf.part")
    with requests.get(URL, stream=True, timeout=60) as resp:
        resp.raise_for_status()
        total = int(resp.headers.get("Content-Length", 0))
        log.info("GET %s -> %s, %d bytes", resp.url, resp.status_code, total)
        with open(partial, "wb") as f, tqdm(
            total=total, unit="B", unit_scale=True, unit_divisor=1024, desc="taiwan-latest.osm.pbf"
        ) as bar:
            for chunk in resp.iter_content(chunk_size=1 << 20):
                f.write(chunk)
                bar.update(len(chunk))
    if total and partial.stat().st_size != total:
        log.error("size mismatch: got %d, expected %d", partial.stat().st_size, total)
        print("Download incomplete; size mismatch.", file=sys.stderr)
        return 1
    partial.replace(TARGET)
    log.info("saved %s", TARGET)
    print(f"Saved {TARGET}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
