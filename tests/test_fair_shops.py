"""Shop categories, preprocess snap, and fairness ranking."""

import geopandas as gpd
import pandas as pd
from app.places.build import SNAP_MAX_M, build_places, snap_places_to_nodes
from app.places.categories import is_bubble_tea_cafe, matching_shop_ids
from app.places.rank import rank_shops
from shapely.geometry import Point


def _pois(rows):
    base = {
        "osm_type": "node",
        "amenity": None,
        "shop": None,
        "leisure": None,
        "tourism": None,
        "cuisine": None,
        "geometry": Point(121.5, 25.0),
    }
    return gpd.GeoDataFrame([{**base, **row} for row in rows], geometry="geometry", crs="EPSG:4326")


def test_bubble_tea_is_not_a_cafe():
    assert is_bubble_tea_cafe("清心福全 台大店", None) is True
    assert is_bubble_tea_cafe("50嵐 台北車站", None) is True
    assert is_bubble_tea_cafe("CoCo都可", "coffee") is True
    assert is_bubble_tea_cafe("路易莎", "bubble_tea") is True
    assert matching_shop_ids("cafe", None, "bubble_tea", "任意") == []
    assert matching_shop_ids("cafe", None, None, "50嵐 信義") == []
    assert matching_shop_ids("cafe", None, None, "路易莎咖啡") == ["cafe"]
    assert matching_shop_ids(None, "coffee", None, "星巴克") == ["cafe"]


def test_shop_table_matches_osm_tags():
    assert matching_shop_ids("restaurant", None, "hotpot") == ["hotpot", "restaurant"]
    assert matching_shop_ids("restaurant", None, "chinese;hotpot") == ["hotpot", "restaurant"]
    assert matching_shop_ids("restaurant", None, "yakiniku") == ["yakiniku", "restaurant"]
    assert matching_shop_ids("restaurant", None, "barbecue") == ["yakiniku", "restaurant"]
    assert matching_shop_ids("restaurant", None, "korean_barbecue") == ["yakiniku", "restaurant"]
    assert matching_shop_ids("restaurant", None, None) == ["restaurant"]
    assert matching_shop_ids("fast_food", None, None) == ["restaurant"]
    assert matching_shop_ids("cafe", None, None) == ["cafe"]
    assert matching_shop_ids(None, "coffee", None) == ["cafe"]
    assert matching_shop_ids(None, "convenience", None) == ["convenience"]
    assert matching_shop_ids("bench", None, "hotpot") == []


def test_hotpot_is_labelled_before_generic_restaurant():
    places = build_places(
        _pois(
            [
                {"id": 1, "name": "紅鍋", "amenity": "restaurant", "cuisine": "hotpot"},
                {"id": 2, "name": "一般", "amenity": "restaurant"},
            ]
        )
    )
    labels = dict(zip(places["place_id"], places["category"], strict=True))
    ids = dict(zip(places["place_id"], places["category_ids"], strict=True))
    assert labels == {"node/1": "火鍋", "node/2": "餐廳"}
    assert ids["node/1"] == "hotpot,restaurant"


def _shop(place_id, name, ids, node, lon=121.0, lat=25.0):
    return {
        "place_id": place_id,
        "name": name,
        "category_ids": ids,
        "node_id": node,
        "lon": lon,
        "lat": lat,
    }


def _frame(rows):
    return pd.DataFrame(rows)


def test_min_sum_and_minimax_pick_different_shops():
    places = _frame(
        [
            _shop("s1", "甲", "restaurant", 1, 121.00, 25.00),
            _shop("s2", "乙", "restaurant", 2, 121.01, 25.00),
        ]
    )
    # A is close to 甲 and far from 乙; B is moderate to both, closer to 乙's worst-case.
    dists = {"A": {1: 0.0, 2: 6.0}, "B": {1: 10.0, 2: 6.0}}

    by_sum = [row["name"] for row in rank_shops(places, dists, ["restaurant"], "min_sum")]
    by_max = [row["name"] for row in rank_shops(places, dists, ["restaurant"], "minimax")]

    assert by_sum == ["甲", "乙"]
    assert by_max == ["乙", "甲"]


def test_rank_drops_undrivable_shops_and_other_categories():
    places = _frame(
        [
            _shop("near", "火鍋店", "hotpot,restaurant", 1),
            _shop("lost", "斷路", "hotpot,restaurant", 9),
            _shop("foot", "巷口", "hotpot,restaurant", -1),
            _shop("cafe", "咖啡", "cafe", 1),
        ]
    )
    dists = {"A": {1: 3.0}, "B": {1: 4.0}}

    ranked = rank_shops(places, dists, ["hotpot"], "min_sum")

    assert [row["name"] for row in ranked] == ["火鍋店"]
    assert ranked[0]["category"] == "火鍋"
    assert ranked[0]["distances"] == {"A": 3.0, "B": 4.0}


def test_restaurant_selection_labels_a_hotpot_shop_as_restaurant():
    places = _frame([_shop("s", "紅鍋", "hotpot,restaurant", 1)])
    ranked = rank_shops(places, {"A": {1: 1.0}, "B": {1: 2.0}}, ["restaurant"], "min_sum")
    assert ranked[0]["category"] == "餐廳"


def test_rank_keeps_ten_and_the_fairer_same_name_shop():
    rows = [_shop(f"s{i}", f"店{i}", "convenience", i, lon=121.0 + i * 0.01) for i in range(1, 12)]
    # Same name about 20 m from 店1, but a longer drive. It must not take a slot.
    rows.append(_shop("dup", "店1", "convenience", 30, lon=121.01 + 0.0002, lat=25.0))
    dists = {fid: {i: float(i) for i in list(range(1, 12)) + [30]} for fid in ("A", "B")}
    ranked = rank_shops(_frame(rows), dists, ["convenience"], "min_sum", limit=10)

    assert [row["name"] for row in ranked] == [f"店{i}" for i in range(1, 11)]
    assert ranked[0]["node_id"] == 1
    assert sum(row["name"] == "店1" for row in ranked) == 1


def test_equal_scores_keep_the_smaller_place_id():
    places = _frame(
        [
            _shop("b", "後", "cafe", 1, lon=121.0, lat=25.0),
            _shop("a", "先", "cafe", 2, lon=121.2, lat=25.0),
        ]
    )
    dists = {"A": {1: 5.0, 2: 5.0}, "B": {1: 5.0, 2: 5.0}}
    assert [row["place_id"] for row in rank_shops(places, dists, ["cafe"], "min_sum")] == ["a", "b"]


def test_snap_uses_the_nearest_node_and_drops_a_far_shop():
    places = gpd.GeoDataFrame(
        {"place_id": ["near", "far"], "name": ["近", "遠"], "lon": [121.0, 121.05], "lat": [25.0, 25.0]},
        geometry=[Point(121.0, 25.0), Point(121.05, 25.0)],
        crs="EPSG:4326",
    )
    # About 100 m east, and another node slightly farther. 121.05 is several km away.
    snapped = snap_places_to_nodes(
        places,
        node_ids=pd.Series([7, 3]).to_numpy(),
        node_lon=pd.Series([121.001, 121.002]).to_numpy(),
        node_lat=pd.Series([25.0, 25.0]).to_numpy(),
    )

    assert snapped["node_id"].tolist() == [7, -1]
    assert "node_id" not in places.columns
    assert SNAP_MAX_M == 800


def test_rank_balances_multi_category_selection_and_filters_generic_names():
    rows = [_shop(f"h{i}", f"鍋物{i}", "hotpot,restaurant", i) for i in range(1, 13)]
    rows.append(_shop("y1", "燒肉王", "yakiniku,restaurant", 20))
    rows.append(_shop("bad1", "上海", "restaurant", 1))
    rows.append(_shop("bad2", "餐廳", "restaurant", 1))
    dists = {
        "A": {**{i: float(i * 10) for i in range(1, 13)}, 20: 150.0},
        "B": {**{i: float(i * 10) for i in range(1, 13)}, 20: 150.0},
    }

    ranked = rank_shops(_frame(rows), dists, ["hotpot", "yakiniku"], "minimax", limit=10)
    names = [row["name"] for row in ranked]
    assert len(ranked) == 10
    assert names[0] == "鍋物1"
    assert "燒肉王" in names
    assert "上海" not in names
    assert "餐廳" not in names

    rest_ranked = rank_shops(_frame(rows), dists, ["restaurant"], "min_sum")
    rest_names = [row["name"] for row in rest_ranked]
    assert "上海" not in rest_names
    assert "餐廳" not in rest_names


def test_rank_default_limit_returns_up_to_thirty_shops():
    rows = [_shop(f"s{i}", f"火鍋{i}", "hotpot", i, lon=121.0 + i * 0.005) for i in range(1, 36)]
    dists = {fid: {i: float(i * 10) for i in range(1, 36)} for fid in ("A", "B")}
    ranked = rank_shops(_frame(rows), dists, ["hotpot"], "minimax")
    assert len(ranked) == 30


def test_rank_shops_sorts_by_duration_s_without_storing_seconds_as_distance_m():
    places = _frame(
        [
            _shop("fast", "快店", "restaurant", 1, 121.00, 25.00),
            _shop("short", "近但慢", "restaurant", 2, 121.01, 25.00),
        ]
    )
    dists = {"A": {1: 5000.0, 2: 1000.0}, "B": {1: 5000.0, 2: 1000.0}}
    durations = {"A": {1: 180.0, 2: 420.0}, "B": {1: 180.0, 2: 420.0}}

    ranked = rank_shops(places, dists, ["restaurant"], "min_sum", durations=durations)
    assert [r["place_id"] for r in ranked] == ["fast", "short"]
    assert ranked[0]["total_duration_s"] == 360.0
    assert ranked[0]["max_duration_s"] == 180.0
    assert ranked[0]["total_distance_m"] == 10000.0
    assert ranked[0]["max_distance_m"] == 5000.0
    assert ranked[0]["durations"] == {"A": 180.0, "B": 180.0}
    assert ranked[0]["distances"] == {"A": 5000.0, "B": 5000.0}

    # When only durations are passed, *_distance_m keys must NOT hold seconds.
    dur_only = rank_shops(places, None, ["restaurant"], "min_sum", durations=durations)
    assert [r["place_id"] for r in dur_only] == ["fast", "short"]
    assert dur_only[0]["total_duration_s"] == 360.0
    assert "total_distance_m" not in dur_only[0]
    assert "max_distance_m" not in dur_only[0]
    assert "distances" not in dur_only[0]


def test_rank_shops_google_and_osm_share_filtering_dedup_and_quota():
    def _make_rows(prefix: str, extra_cols: dict | None = None):
        rows = [
            {**_shop(f"{prefix}h{i}", f"鍋物{i}", "hotpot", i, lon=121.0 + i * 0.005), **(extra_cols or {})}
            for i in range(1, 7)
        ]
        # Duplicate name within SAME_SHOP_M (100 m) with worse duration must be dropped.
        rows.append(
            {
                **_shop(f"{prefix}dup", "鍋物1", "hotpot", 20, lon=121.005 + 0.0002, lat=25.0),
                **(extra_cols or {}),
            }
        )
        # Unhelpful generic name must be dropped.
        rows.append({**_shop(f"{prefix}bad", "火鍋", "hotpot", 1), **(extra_cols or {})})
        # Meetup-unfriendly bento under yakiniku must be dropped.
        rows.append({**_shop(f"{prefix}bento", "炭烤燒肉飯便當", "yakiniku", 1), **(extra_cols or {})})
        # Valid yakiniku must receive multi-category quota even if slower than hotpot #1..6.
        rows.append({**_shop(f"{prefix}y1", "炭火燒肉屋", "yakiniku", 21), **(extra_cols or {})})
        # Unreachable node must be dropped.
        rows.append({**_shop(f"{prefix}off", "斷路鍋物", "hotpot", 99), **(extra_cols or {})})
        return rows

    durations = {
        "A": {**{i: float(i * 60) for i in range(1, 7)}, 20: 900.0, 21: 1200.0},
        "B": {**{i: float(i * 60) for i in range(1, 7)}, 20: 900.0, 21: 1200.0},
    }

    osm_ranked = rank_shops(
        _frame(_make_rows("osm_")), None, ["hotpot", "yakiniku"], "min_sum", limit=5, durations=durations
    )
    google_ranked = rank_shops(
        _frame(_make_rows("g_", {"google_place_id": "gp-id", "category": "自訂類別"})),
        None,
        ["hotpot", "yakiniku"],
        "min_sum",
        limit=5,
        durations=durations,
        source="google",
    )

    assert [r["name"] for r in google_ranked] == [r["name"] for r in osm_ranked]
    assert "炭火燒肉屋" in [r["name"] for r in google_ranked]
    assert "火鍋" not in [r["name"] for r in google_ranked]
    assert "炭烤燒肉飯便當" not in [r["name"] for r in google_ranked]
    assert "斷路鍋物" not in [r["name"] for r in google_ranked]
    assert sum(r["name"] == "鍋物1" for r in google_ranked) == 1
    assert all(r["google_place_id"] == "gp-id" for r in google_ranked)
    assert all(r["category"] == "自訂類別" for r in google_ranked)
