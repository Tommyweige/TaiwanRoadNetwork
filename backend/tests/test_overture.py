"""Unit tests for Overture Maps Places filtering, SEO cleanup, dedup, and overrides."""

from __future__ import annotations

import pandas as pd

from app.places.overture import (
    PlaceOverrides,
    classify_overture_row,
    convert_overture_frame,
)


def test_blocks_non_food_categories_even_with_brand_keywords() -> None:
    assert classify_overture_row("Qmomo", "lingerie_store") == []
    assert classify_overture_row("MoMo接髮藝術師", "beauty_salon") == []
    assert classify_overture_row("Casa & Cafe", "furniture_store") == []
    assert classify_overture_row("大灣燒烤", "restaurant_equipment_and_supply") == []
    assert classify_overture_row("MOMO+ Studio", "event_photography_service") == []


def test_blocks_meta_fan_clubs_companies_bookstores_and_convenience_cafes() -> None:
    assert classify_overture_row("新馬辣經典麻辣鍋 粉絲俱樂部", "chinese_restaurant") == []
    assert classify_overture_row("禾沐精品咖啡有限公司", "coffee_shop") == []
    assert classify_overture_row("頂級手搖磨豆機 專賣店", "coffee_shop") == []
    assert classify_overture_row("茉莉二手書店", "coffee_shop") == []
    assert classify_overture_row("洲際行政俱樂部", "cafe") == []
    assert classify_overture_row("全家FamilyMart", "cafe") == []
    assert classify_overture_row("McCafé", "coffee_shop") == []


def test_blocks_yakiniku_stalls_and_hotpot_street_snacks() -> None:
    assert "yakiniku" not in classify_overture_row("地雞主燒烤雞排", "barbecue_restaurant")
    assert "yakiniku" not in classify_overture_row("內惟神秘烤肉攤", "barbecue_restaurant")
    assert "yakiniku" not in classify_overture_row("博義師燒肉飯", "taiwanese_restaurant")
    assert "hotpot" not in classify_overture_row("大姆哥麻辣燙滷味店", "chinese_restaurant")
    assert "hotpot" not in classify_overture_row("口吅品麻辣臭豆腐", "chinese_restaurant")


def test_keeps_real_meetup_venues_and_trims_seo_pipes() -> None:
    raw = pd.DataFrame(
        [
            {
                "id": "1",
                "name": "老四川巴蜀麻辣燙 | 最後點餐 23:00",
                "primary_cat": "chinese_restaurant",
                "operating_status": None,
                "confidence": 0.99,
                "lon": 121.52,
                "lat": 25.05,
            },
            {
                "id": "2",
                "name": "茶六燒肉堂｜博愛店推薦",
                "primary_cat": "barbecue_restaurant",
                "operating_status": "open",
                "confidence": 1.0,
                "lon": 120.30,
                "lat": 22.66,
            },
            {
                "id": "3",
                "name": "舊店已關門火鍋",
                "primary_cat": "hot_pot_restaurant",
                "operating_status": "permanently_closed",
                "confidence": 1.0,
                "lon": 121.52,
                "lat": 25.05,
            },
            {
                "id": "4",
                "name": "低信心咖啡廳",
                "primary_cat": "coffee_shop",
                "operating_status": None,
                "confidence": 0.4,
                "lon": 120.66,
                "lat": 24.15,
            },
        ]
    )
    out = convert_overture_frame(raw)
    assert set(out["name"]) == {"老四川巴蜀麻辣燙", "茶六燒肉堂"}
    assert set(out["category"]) == {"燒肉", "餐廳"}


def test_keeps_hotpot_with_explicit_momo_paradise_and_dedups_near_points() -> None:
    raw = pd.DataFrame(
        [
            {
                "id": "a",
                "name": "Mo-Mo-Paradise",
                "primary_cat": "japanese_restaurant",
                "operating_status": None,
                "confidence": 0.95,
                "lon": 121.517,
                "lat": 25.046,
            },
            {
                "id": "b",
                "name": "Mo-Mo-Paradise",
                "primary_cat": "japanese_restaurant",
                "operating_status": None,
                "confidence": 1.0,
                "lon": 121.5171,
                "lat": 25.0461,
            },
            {
                "id": "c",
                "name": "八海食潮當代鍋物",
                "primary_cat": "chinese_restaurant",
                "operating_status": None,
                "confidence": 1.0,
                "lon": 121.518,
                "lat": 25.047,
            },
        ]
    )
    out = convert_overture_frame(raw)
    assert len(out) == 2
    assert set(out["category"]) == {"火鍋"}


def test_first_party_overrides_survive_refresh() -> None:
    raw = pd.DataFrame(
        [
            {
                "id": "keep",
                "name": "Overture Old Name",
                "primary_cat": "cafe",
                "operating_status": None,
                "confidence": 0.5,
                "lon": 120.66,
                "lat": 24.15,
            },
            {
                "id": "drop",
                "name": "使用者回報歇業火鍋",
                "primary_cat": "hot_pot_restaurant",
                "operating_status": "open",
                "confidence": 1.0,
                "lon": 121.52,
                "lat": 25.05,
            },
        ]
    )
    ov = PlaceOverrides(
        closed_place_ids=frozenset({"ov/drop"}),
        locked_places={
            "ov/keep": {
                "name": "人工確認咖啡廳",
                "category_ids": ["cafe"],
                "lon": 120.6601,
                "lat": 24.1501,
            }
        },
    )
    out = convert_overture_frame(raw, overrides=ov)
    assert out["place_id"].tolist() == ["ov/keep"]
    assert out["name"].tolist() == ["人工確認咖啡廳"]
