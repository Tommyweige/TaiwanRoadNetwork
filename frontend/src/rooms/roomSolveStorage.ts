import { friendPlaced, type Friend } from "../components/friends";
import type { ObjectiveSummary } from "../components/session";
import { SHOP_CATEGORIES, type ShopCategoryId } from "../components/shopCategories";
import type { Objective, SolveOk } from "../types/api";

const PREFIX = "trn.room-solve.";
const VALID_CATEGORIES = new Set<string>(SHOP_CATEGORIES.map((c) => c.id));

export interface SavedFriendPoint {
  id: string;
  lng: number;
  lat: number;
}

export interface SavedRoomSolve {
  categories: ShopCategoryId[];
  objective: Objective;
  result: SolveOk | null;
  selectedShopId: string | null;
  previous: ObjectiveSummary | null;
  friendPoints: SavedFriendPoint[];
}

function isValidCategories(value: unknown): value is ShopCategoryId[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string" && VALID_CATEGORIES.has(item));
}

function isValidObjective(value: unknown): value is Objective {
  return value === "min_sum" || value === "minimax";
}

function isValidResult(value: unknown): value is SolveOk {
  if (value === null || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return (
    r.status === "ok" &&
    typeof r.run_id === "string" &&
    Array.isArray(r.friends) &&
    r.meeting !== null &&
    typeof r.meeting === "object"
  );
}

function isValidFriendPoints(value: unknown): value is SavedFriendPoint[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        item !== null &&
        typeof item === "object" &&
        typeof (item as SavedFriendPoint).id === "string" &&
        typeof (item as SavedFriendPoint).lng === "number" &&
        typeof (item as SavedFriendPoint).lat === "number",
    )
  );
}

export function friendPointsOf(friends: Friend[]): SavedFriendPoint[] {
  return friends.filter(friendPlaced).map((f) => ({ id: f.id, lng: f.lng, lat: f.lat }));
}

export function roomFriendsMatchPoints(friends: Friend[], savedPoints: SavedFriendPoint[]): boolean {
  const placed = friends.filter(friendPlaced);
  if (placed.length !== savedPoints.length) return false;
  const byId = new Map(savedPoints.map((p) => [p.id, p]));
  return placed.every((f) => {
    const p = byId.get(f.id);
    return p !== undefined && Math.abs(f.lng - p.lng) < 1e-6 && Math.abs(f.lat - p.lat) < 1e-6;
  });
}

export function loadRoomSolve(code: string): SavedRoomSolve | null {
  try {
    const raw = localStorage.getItem(PREFIX + code);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as Partial<SavedRoomSolve>;
    if (!isValidCategories(parsed.categories) || !isValidObjective(parsed.objective)) return null;
    const result = parsed.result === null || parsed.result === undefined ? null : isValidResult(parsed.result) ? parsed.result : null;
    const selectedShopId = typeof parsed.selectedShopId === "string" ? parsed.selectedShopId : null;
    const previous =
      parsed.previous !== null &&
      parsed.previous !== undefined &&
      typeof parsed.previous === "object" &&
      isValidObjective((parsed.previous as ObjectiveSummary).objective) &&
      typeof (parsed.previous as ObjectiveSummary).total_distance_m === "number" &&
      typeof (parsed.previous as ObjectiveSummary).max_distance_m === "number"
        ? parsed.previous
        : null;
    const friendPoints = isValidFriendPoints(parsed.friendPoints) ? parsed.friendPoints : [];
    return {
      categories: parsed.categories,
      objective: parsed.objective,
      result,
      selectedShopId,
      previous,
      friendPoints,
    };
  } catch {
    return null;
  }
}

export function saveRoomSolve(code: string, state: SavedRoomSolve): void {
  const key = PREFIX + code;
  const payload = JSON.stringify(state);
  try {
    localStorage.setItem(key, payload);
  } catch {
    // Storage full: drop older room solves first, then retry without result if still needed.
    try {
      const staleKeys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(PREFIX) && k !== key) staleKeys.push(k);
      }
      for (const k of staleKeys) localStorage.removeItem(k);
      localStorage.setItem(key, payload);
    } catch {
      try {
        localStorage.setItem(
          key,
          JSON.stringify({ ...state, result: null, selectedShopId: null, friendPoints: [] }),
        );
      } catch {
        // Private mode can block storage completely.
      }
    }
  }
}

export function forgetRoomSolve(code: string): void {
  try {
    localStorage.removeItem(PREFIX + code);
  } catch {
    // ignore
  }
}
