"""One table of shop categories for the fair-shop ranking (spec section 7.1).

Add a row here to support another kind of shop. OSM matching and the
Traditional Chinese label live together so the picker and the cache cannot drift.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class ShopCategory:
    id: str
    label: str
    amenity: tuple[str, ...] = ()
    shop: tuple[str, ...] = ()
    """When non-empty, cuisine must contain one of these tokens as well."""
    cuisine: tuple[str, ...] = ()


# Earlier rows win the on-screen label when several match and are selected.
SHOP_CATEGORIES: tuple[ShopCategory, ...] = (
    ShopCategory("hotpot", "火鍋", amenity=("restaurant",), cuisine=("hotpot",)),
    ShopCategory(
        "yakiniku",
        "燒肉",
        amenity=("restaurant",),
        cuisine=("yakiniku", "barbecue", "korean_barbecue"),
    ),
    ShopCategory("cafe", "咖啡廳", amenity=("cafe",), shop=("coffee",)),
    ShopCategory("convenience", "便利商店", shop=("convenience",)),
    ShopCategory("restaurant", "餐廳", amenity=("restaurant", "fast_food")),
)

SHOP_CATEGORY_IDS = {cat.id for cat in SHOP_CATEGORIES}


def ordered_categories(ids: list[str]) -> list[str]:
    """Selected ids in table order, dropping duplicates."""
    chosen = set(ids)
    return [cat.id for cat in SHOP_CATEGORIES if cat.id in chosen]


def _tokens(value: object) -> set[str]:
    if value is None:
        return set()
    text = str(value).strip().lower()
    if text in {"", "none", "nan", "<na>"}:
        return set()
    parts = text.replace(",", ";").replace("|", ";").split(";")
    return {part.strip() for part in parts if part.strip()}


def matching_shop_ids(amenity: object, shop: object, cuisine: object) -> list[str]:
    """Category ids this OSM tag combination belongs to, in table order."""
    amenity_tokens = _tokens(amenity)
    shop_tokens = _tokens(shop)
    cuisine_tokens = _tokens(cuisine)
    ids: list[str] = []
    for cat in SHOP_CATEGORIES:
        tagged = bool(amenity_tokens & set(cat.amenity)) or bool(shop_tokens & set(cat.shop))
        if not tagged:
            continue
        if cat.cuisine and not (cuisine_tokens & set(cat.cuisine)):
            continue
        ids.append(cat.id)
    return ids


def shop_label(ids: list[str]) -> str | None:
    """Most specific label, which is the first id because ids are in table order."""
    if not ids:
        return None
    for cat in SHOP_CATEGORIES:
        if cat.id == ids[0]:
            return cat.label
    return None


def display_label(matched: set[str], selected: set[str]) -> str:
    """Label for a shop given the categories the group picked.

    The earliest table row that both matches the shop and was selected wins.
    A hotpot place selected only as 餐廳 is therefore labelled 餐廳.
    """
    for cat in SHOP_CATEGORIES:
        if cat.id in matched and cat.id in selected:
            return cat.label
    return ""
