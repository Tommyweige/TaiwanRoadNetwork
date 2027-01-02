import type { FriendInput, SolveOk, TravelMode } from "../types/api";

export const MAX_FRIENDS = 20;
export const MAX_FRIENDS_MESSAGE = "最多 20 位朋友";

const LETTERS = "ABCDEFGHIJKLMNOPQRST";

/** One fixed colour per slot (slot = letter index). */
export const FRIEND_COLORS: readonly string[] = [
  "#00C3D0",
  "#6155F5",
  "#FF2D55",
  "#FF8D28",
  "#34C759",
  "#B02FC2",
  "#AC7F5E",
  "#00C0E8",
  "#00C8B3",
  "#0088FF",
  "#2EC4B6",
  "#E63946",
  "#8AC926",
  "#F4A261",
  "#7209B7",
  "#4CC9F0",
  "#F9C74F",
  "#52B788",
  "#577590",
  "#E76F51",
];

export interface Friend {
  id: string;
  /** Slot 0..9: fixes the default letter and colour. */
  slot: number;
  name: string;
  color: string;
  lng: number;
  lat: number;
  /** False in a shared room until the member sets a location. */
  placed?: boolean;
  /** False in a shared room while that member's browser is reconnecting. */
  online?: boolean;
  /** Travel mode for routing (defaults to "car"). */
  mode?: TravelMode;
}

export function friendPlaced(friend: Friend): boolean {
  return friend.placed !== false;
}

export type AddResult = { ok: true; friends: Friend[] } | { ok: false; message: string };

let idCounter = 0;

export function addFriend(friends: Friend[], lng: number, lat: number): AddResult {
  if (friends.length >= MAX_FRIENDS) return { ok: false, message: MAX_FRIENDS_MESSAGE };
  const used = new Set(friends.map((f) => f.slot));
  let slot = 0;
  while (used.has(slot)) slot++;
  idCounter++;
  const friend: Friend = {
    id: `friend-${idCounter}`,
    slot,
    name: `朋友${LETTERS[slot]}`,
    color: FRIEND_COLORS[slot] as string,
    lng,
    lat,
    placed: true,
  };
  return { ok: true, friends: [...friends, friend] };
}

export function removeFriend(friends: Friend[], id: string): Friend[] {
  return friends.filter((f) => f.id !== id);
}

export function renameFriend(friends: Friend[], id: string, name: string): Friend[] {
  return friends.map((f) => (f.id === id ? { ...f, name } : f));
}

export function moveFriend(friends: Friend[], id: string, lng: number, lat: number): Friend[] {
  return friends.map((f) => (f.id === id ? { ...f, lng, lat, placed: true } : f));
}

export function setFriendMode(friends: Friend[], id: string, mode: TravelMode): Friend[] {
  return friends.map((f) => (f.id === id ? { ...f, mode } : f));
}

export function toFriendInputs(friends: Friend[]): FriendInput[] {
  return friends
    .filter(friendPlaced)
    .map((f) => ({
      friend_id: f.id,
      name: f.name,
      lat: f.lat,
      lng: f.lng,
      color: f.color,
      ...(f.mode === "scooter" ? { mode: "scooter" as const } : {}),
    }));
}

/** `result` with each friend's name taken from `friends` (matched by friend_id); unmatched entries unchanged. Returns the same object when nothing changes. */
function renameRows<T extends { friend_id: string; name: string }>(
  rows: T[],
  names: Map<string, string>,
): { rows: T[]; changed: boolean } {
  let changed = false;
  const next = rows.map((row) => {
    const name = names.get(row.friend_id);
    if (name === undefined || name === row.name) return row;
    changed = true;
    return { ...row, name };
  });
  return { rows: next, changed };
}

export function withFriendNames(result: SolveOk, friends: Friend[]): SolveOk {
  const names = new Map(friends.map((f) => [f.id, f.name]));
  const renamed = renameRows(result.friends, names);
  const shops = result.shops ?? [];
  let shopsChanged = false;
  const nextShops = shops.map((shop) => {
    const legs = renameRows(shop.friends, names);
    if (!legs.changed) return shop;
    shopsChanged = true;
    return { ...shop, friends: legs.rows };
  });
  if (!renamed.changed && !shopsChanged) return result;
  return { ...result, friends: renamed.rows, ...(shopsChanged ? { shops: nextShops } : {}) };
}
