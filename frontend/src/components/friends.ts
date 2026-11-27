import type { FriendInput, SolveOk } from "../types/api";

export const MAX_FRIENDS = 10;
export const MAX_FRIENDS_MESSAGE = "最多 10 位朋友";

const LETTERS = "ABCDEFGHIJ";

/** One fixed colour per slot (slot = letter index). */
export const FRIEND_COLORS: readonly string[] = [
  "#e6194b",
  "#3cb44b",
  "#4363d8",
  "#f58231",
  "#911eb4",
  "#0b9e9e",
  "#f032e6",
  "#8a6d00",
  "#800000",
  "#000075",
];

export interface Friend {
  id: string;
  /** Slot 0..9: fixes the default letter and colour. */
  slot: number;
  name: string;
  color: string;
  lng: number;
  lat: number;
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
  return friends.map((f) => (f.id === id ? { ...f, lng, lat } : f));
}

export function toFriendInputs(friends: Friend[]): FriendInput[] {
  return friends.map((f) => ({ friend_id: f.id, name: f.name, lat: f.lat, lng: f.lng, color: f.color }));
}

/** `result` with each friend's name taken from `friends` (matched by friend_id); unmatched entries unchanged. Returns the same object when nothing changes. */
export function withFriendNames(result: SolveOk, friends: Friend[]): SolveOk {
  const names = new Map(friends.map((f) => [f.id, f.name]));
  let changed = false;
  const renamed = result.friends.map((r) => {
    const name = names.get(r.friend_id);
    if (name === undefined || name === r.name) return r;
    changed = true;
    return { ...r, name };
  });
  return changed ? { ...result, friends: renamed } : result;
}
