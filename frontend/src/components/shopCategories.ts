/**
 * Picker labels. Ids match `backend/app/places/categories.py` (spec section 7.1).
 * OSM tag rules stay on the backend; this list is only what the group can select.
 */
export const SHOP_CATEGORIES = [
  { id: "hotpot", label: "火鍋" },
  { id: "yakiniku", label: "燒肉" },
  { id: "cafe", label: "咖啡廳" },
  { id: "convenience", label: "便利商店" },
  { id: "restaurant", label: "餐廳" },
] as const;

export type ShopCategoryId = (typeof SHOP_CATEGORIES)[number]["id"];
