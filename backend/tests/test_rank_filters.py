"""Tests ensuring non-meetup OSM noise is filtered out of shop rankings."""

from __future__ import annotations

import pandas as pd
from app.places.rank import rank_shops


def test_filters_parcel_lockers_from_convenience_and_bento_from_yakiniku() -> None:
    places = pd.DataFrame(
        [
            {"place_id": "1", "name": "蝦皮店到店 台北寶興店", "category_ids": "convenience", "lon": 121.5, "lat": 25.03, "node_id": 1},
            {"place_id": "2", "name": "7-ELEVEN 寶興門市", "category_ids": "convenience", "lon": 121.501, "lat": 25.031, "node_id": 2},
            {"place_id": "3", "name": "全家便利商店", "category_ids": "convenience", "lon": 121.502, "lat": 25.032, "node_id": 3},
            {"place_id": "4", "name": "吉野烤肉飯", "category_ids": "yakiniku,restaurant", "lon": 121.503, "lat": 25.033, "node_id": 4},
            {"place_id": "5", "name": "屋馬燒肉", "category_ids": "yakiniku,restaurant", "lon": 121.504, "lat": 25.034, "node_id": 5},
        ]
    )
    dists = {
        "a": {1: 100.0, 2: 200.0, 3: 300.0, 4: 120.0, 5: 250.0},
        "b": {1: 100.0, 2: 200.0, 3: 300.0, 4: 120.0, 5: 250.0},
    }

    conv = rank_shops(places, dists, ["convenience"], "minimax")
    assert [s["name"] for s in conv] == ["7-ELEVEN 寶興門市", "全家便利商店"]

    yk = rank_shops(places, dists, ["yakiniku"], "minimax")
    assert [s["name"] for s in yk] == ["屋馬燒肉"]

    # When restaurant is selected explicitly, 吉野烤肉飯 can still show up as a general restaurant.
    rest = rank_shops(places, dists, ["restaurant"], "minimax")
    assert "吉野烤肉飯" in [s["name"] for s in rest]


def test_filters_obvious_non_cafe_and_tobacco_mistags() -> None:
    places = pd.DataFrame(
        [
            {"place_id": "1", "name": "南屯豬腳麵線", "category_ids": "cafe", "lon": 120.638, "lat": 24.142, "node_id": 1},
            {"place_id": "2", "name": "黃家黑砂糖挫冰", "category_ids": "cafe", "lon": 120.636, "lat": 24.147, "node_id": 2},
            {"place_id": "3", "name": "路易莎咖啡", "category_ids": "cafe", "lon": 120.643, "lat": 24.146, "node_id": 3},
            {"place_id": "4", "name": "飛常冰品咖啡館", "category_ids": "cafe", "lon": 120.511, "lat": 22.489, "node_id": 4},
            {"place_id": "5", "name": "台灣菸酒南門便利商店", "category_ids": "convenience", "lon": 121.5, "lat": 25.03, "node_id": 5},
            {"place_id": "6", "name": "全家便利商店", "category_ids": "convenience", "lon": 121.501, "lat": 25.031, "node_id": 6},
        ]
    )
    dists = {
        "a": {1: 100.0, 2: 110.0, 3: 120.0, 4: 130.0, 5: 100.0, 6: 120.0},
        "b": {1: 100.0, 2: 110.0, 3: 120.0, 4: 130.0, 5: 100.0, 6: 120.0},
    }

    cafes = rank_shops(places, dists, ["cafe"], "minimax")
    assert [s["name"] for s in cafes] == ["路易莎咖啡", "飛常冰品咖啡館"]

    conv = rank_shops(places, dists, ["convenience"], "minimax")
    assert [s["name"] for s in conv] == ["全家便利商店"]


def test_filters_verified_closed_demo_places() -> None:
    places = pd.DataFrame(
        [
            {"place_id": "way/926955940", "name": "山姐姐海鮮燒烤", "category_ids": "yakiniku,restaurant", "lon": 120.303, "lat": 22.653, "node_id": 1},
            {"place_id": "way/926953490", "name": "鹿・燒肉屋", "category_ids": "yakiniku,restaurant", "lon": 120.296, "lat": 22.657, "node_id": 2},
            {"place_id": "node/14213737020", "name": "韓屋村精緻銅盤烤肉", "category_ids": "yakiniku,restaurant", "lon": 120.306, "lat": 22.655, "node_id": 3},
            {"place_id": "node/4123045289", "name": "小蒙牛頂級麻辣養生鍋", "category_ids": "hotpot,restaurant", "lon": 121.515, "lat": 25.046, "node_id": 4},
            {"place_id": "node/4118443952", "name": "精彩火鍋-館前店", "category_ids": "hotpot,restaurant", "lon": 121.515, "lat": 25.046, "node_id": 5},
            {"place_id": "node/4794229024", "name": "Mo-Mo Paradise", "category_ids": "hotpot,restaurant", "lon": 121.513, "lat": 25.042, "node_id": 6},
        ]
    )
    dists = {
        "a": {1: 100.0, 2: 110.0, 3: 120.0, 4: 100.0, 5: 110.0, 6: 120.0},
        "b": {1: 100.0, 2: 110.0, 3: 120.0, 4: 100.0, 5: 110.0, 6: 120.0},
    }

    yk = rank_shops(places, dists, ["yakiniku"], "minimax")
    assert [s["name"] for s in yk] == ["韓屋村精緻銅盤烤肉"]

    hp = rank_shops(places, dists, ["hotpot"], "minimax")
    assert [s["name"] for s in hp] == ["Mo-Mo Paradise"]
