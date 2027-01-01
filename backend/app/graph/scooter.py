"""Taiwan ordinary heavy scooter (白牌普通重機, 50–250 cc) road-access rules.

Shared by graph preprocessing (``build.py``) and the read-only audit script
(``scripts/audit_scooter_roads.py``). Explicit OSM ``motorcycle`` tags and
first-party ``scooter_overrides.json`` way-id lists win over highway defaults.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd

SCOOTER_OVERRIDES_PATH = Path(__file__).with_name("scooter_overrides.json")

TRAVEL_MODES = ("car", "scooter")

SCOOTER_ALLOW_TAGS = frozenset({"yes", "designated", "permissive"})
SCOOTER_BLOCK_TAGS = frozenset({"no", "private", "permit", ">250 cc"})
SCOOTER_BLOCKED_HIGHWAYS = frozenset({"motorway", "motorway_link", "trunk", "trunk_link"})


@dataclass(frozen=True)
class ScooterOverrides:
    """Persistent manual way-id overrides for Taiwan edge cases."""

    allow_way_ids: frozenset[int] = field(default_factory=frozenset)
    deny_way_ids: frozenset[int] = field(default_factory=frozenset)


def load_scooter_overrides(path: Path | None = None) -> ScooterOverrides:
    """Load ``scooter_overrides.json``; return empty overrides if the file is absent."""
    target = path if path is not None else SCOOTER_OVERRIDES_PATH
    if not target.is_file():
        return ScooterOverrides()
    data = json.loads(target.read_text(encoding="utf-8"))
    allow = frozenset(int(w) for w in data.get("allow_way_ids", ()))
    deny = frozenset(int(w) for w in data.get("deny_way_ids", ()))
    return ScooterOverrides(allow_way_ids=allow, deny_way_ids=deny)


def _norm_tag(value: object) -> str:
    if value is None or (isinstance(value, float) and np.isnan(value)):
        return ""
    return str(value).strip().lower()


def _tag_series(df: pd.DataFrame, column: str) -> pd.Series:
    if column not in df.columns:
        return pd.Series("", index=df.index, dtype="string")
    return df[column].astype("string").str.strip().str.lower().fillna("")


def is_scooter_allowed(
    highway: object,
    motorcycle: object = "",
    motor_vehicle: object = "",
    motorroad: object = "",
    *,
    way_id: int | None = None,
    overrides: ScooterOverrides | None = None,
) -> bool:
    """Return True when a single OSM road segment permits white-plate scooters."""
    if overrides is not None and way_id is not None:
        wid = int(way_id)
        if wid in overrides.deny_way_ids:
            return False
        if wid in overrides.allow_way_ids:
            return True

    mc = _norm_tag(motorcycle)
    if mc in SCOOTER_BLOCK_TAGS:
        return False
    if mc in SCOOTER_ALLOW_TAGS:
        return True

    mv = _norm_tag(motor_vehicle)
    if mv in {"no", "private"}:
        return False

    hw = _norm_tag(highway)
    if hw in SCOOTER_BLOCKED_HIGHWAYS:
        return False
    return _norm_tag(motorroad) != "yes"


def compute_scooter_ok(
    edges: pd.DataFrame,
    overrides: ScooterOverrides | None = None,
) -> np.ndarray:
    """Vectorized scooter-access mask aligned with ``edges`` row order."""
    n = len(edges)
    if n == 0:
        return np.zeros(0, dtype=bool)

    highway = _tag_series(edges, "highway")
    motorcycle = _tag_series(edges, "motorcycle")
    motor_vehicle = _tag_series(edges, "motor_vehicle")
    motorroad = _tag_series(edges, "motorroad")

    ok = ~highway.isin(SCOOTER_BLOCKED_HIGHWAYS)
    ok &= motorroad != "yes"
    ok &= ~motor_vehicle.isin({"no", "private"})

    # Explicit motorcycle tags override highway/motorroad defaults.
    ok = ok | motorcycle.isin(SCOOTER_ALLOW_TAGS)
    ok = ok & ~motorcycle.isin(SCOOTER_BLOCK_TAGS)

    out = ok.to_numpy(dtype=bool, copy=True)

    if overrides is not None and "id" in edges.columns:
        wids = edges["id"].to_numpy(dtype=np.int64)
        if overrides.allow_way_ids:
            out[np.isin(wids, list(overrides.allow_way_ids))] = True
        if overrides.deny_way_ids:
            out[np.isin(wids, list(overrides.deny_way_ids))] = False
    return out
