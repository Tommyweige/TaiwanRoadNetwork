"""One table of shop categories for the fair-shop ranking (spec section 7.1).

Add a row here to support another kind of shop. OSM matching and the
Traditional Chinese label live together so the picker and the cache cannot drift.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.chinese import match_key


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

# Hand-tea chains tagged as cafe in OSM; exclude from 咖啡廳 fair-shop picks.
_CAFE_BUBBLE_TEA_CUISINE = frozenset({"bubble_tea"})
_CAFE_BUBBLE_TEA_NAME_KEYS = tuple(
    match_key(marker)
    for marker in (
        "清心福全",
        "50嵐",
        "五十嵐",
        "CoCo",
        "都可",
        "迷客夏",
        "龜記",
        "可不可",
        "五桐大道",
        "五桐",
        "一芳",
        "茶湯會",
        "老虎堂",
        "珍煮丹",
        "萬波",
        "大苑子",
        "COMEBUY",
        "迷客",
    )
)


def is_bubble_tea_cafe(name: object, cuisine: object) -> bool:
    """True when the place is bubble tea, not a sit-down coffee shop."""
    cuisine_tokens = _tokens(cuisine)
    if cuisine_tokens & _CAFE_BUBBLE_TEA_CUISINE:
        return True
    if name is None:
        return False
    text = str(name).strip()
    if text == "":
        return False
    key = match_key(text)
    return any(marker in key for marker in _CAFE_BUBBLE_TEA_NAME_KEYS)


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


def matching_shop_ids(
    amenity: object,
    shop: object,
    cuisine: object,
    name: object = None,
) -> list[str]:
    """Category ids this OSM tag combination belongs to, in table order."""
    amenity_tokens = _tokens(amenity)
    shop_tokens = _tokens(shop)
    cuisine_tokens = _tokens(cuisine)
    bubble_tea = is_bubble_tea_cafe(name, cuisine)
    ids: list[str] = []
    for cat in SHOP_CATEGORIES:
        tagged = bool(amenity_tokens & set(cat.amenity)) or bool(shop_tokens & set(cat.shop))
        if not tagged:
            continue
        if cat.cuisine and not (cuisine_tokens & set(cat.cuisine)):
            continue
        if cat.id == "cafe" and bubble_tea:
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
