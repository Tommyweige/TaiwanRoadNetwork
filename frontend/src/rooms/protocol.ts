import type { Friend } from "../components/friends";
import { onTaiwanIsland } from "../map/island";

/** How often a drag sends the latest position. The map itself updates every event. */
export const ROOM_MOVE_INTERVAL_MS = 50;

export const ROOM_SERVER_DOWN = "房間伺服器沒有啟動。沒有加入房間時，還是可以自己放朋友。";
export const ROOM_DISCONNECTED = "和房間的連線中斷了。沒有加入房間時，還是可以自己放朋友。";
export const ROOM_RECONNECTING = "重新連線中…";
/** The room was gone when this tab came back. */
export const ROOM_ENDED = "這個房間已經結束了。";
export const ROOM_CODE_MESSAGE = "房間代碼要 4 位數字";
export const MSG_NO_ROOM = "沒有這個房間";

export type RoomLocationMode = "free" | "gps";

export type ServerMessage =
  | {
      op: "room";
      code: string;
      selfId: string;
      friends: Friend[];
      resume?: string;
      hostId?: string;
      locationMode?: RoomLocationMode;
    }
  | { op: "friends"; friends: Friend[]; hostId?: string; locationMode?: RoomLocationMode }
  | { op: "error"; message: string }
  | { op: "pong"; inRoom: boolean }
  | { op: "left" };

export interface RoomHello {
  name: string;
  password: string;
  lng?: number;
  lat?: number;
  /** Secret from an earlier `room` reply. Takes the same seat back after a drop or refresh. */
  resume?: string;
  /** Initial room location policy when creating a room. */
  location_mode?: RoomLocationMode;
}

/** Same-origin socket. The dev server forwards `/rooms` to the room program on port 8001. */
export function roomSocketUrl(loc: { protocol: string; host: string }): string {
  const ws = loc.protocol === "https:" ? "wss:" : "ws:";
  return `${ws}//${loc.host}/rooms/ws`;
}

/** Four digits, or null. */
export function normalizeRoomCode(text: string): string | null {
  if (!/^\d{4}$/.test(text)) return null;
  return text;
}

function isFriend(value: unknown): value is Friend {
  if (value === null || typeof value !== "object") return false;
  const friend = value as Record<string, unknown>;
  if (typeof friend.id !== "string" || friend.id.length === 0 || friend.id.length > 40) return false;
  if (typeof friend.slot !== "number" || !Number.isInteger(friend.slot) || friend.slot < 0 || friend.slot > 19) return false;
  if (typeof friend.name !== "string" || Array.from(friend.name).length > 20) return false;
  if (typeof friend.color !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(friend.color)) return false;
  if (typeof friend.lng !== "number" || typeof friend.lat !== "number") return false;
  if (!Number.isFinite(friend.lng) || !Number.isFinite(friend.lat)) return false;
  if (friend.online !== undefined && typeof friend.online !== "boolean") return false;
  if (friend.mode !== undefined && friend.mode !== "car" && friend.mode !== "scooter") return false;
  if (friend.placed === false) return true;
  return onTaiwanIsland(friend.lng, friend.lat);
}

function friendsOf(value: unknown): Friend[] | null {
  if (!Array.isArray(value) || value.length > 20) return null;
  const friends: Friend[] = [];
  for (const item of value) {
    if (!isFriend(item)) return null;
    friends.push(item);
  }
  return friends;
}

/** A server payload the client understands, or null when it should be ignored. */
export function parseServerMessage(value: unknown): ServerMessage | null {
  if (value === null || typeof value !== "object") return null;
  const message = value as Record<string, unknown>;
  if (message.op === "left") return { op: "left" };
  if (message.op === "pong") return { op: "pong", inRoom: message.in_room === true };
  if (message.op === "error") {
    if (typeof message.message !== "string" || message.message.length === 0) return null;
    return { op: "error", message: message.message };
  }
  if (message.op === "friends") {
    const friends = friendsOf(message.friends);
    if (friends === null) return null;
    const out: Extract<ServerMessage, { op: "friends" }> = { op: "friends", friends };
    if (typeof message.host_id === "string" && message.host_id.length > 0) out.hostId = message.host_id;
    if (message.location_mode === "free" || message.location_mode === "gps") out.locationMode = message.location_mode;
    return out;
  }
  if (message.op === "room") {
    const friends = friendsOf(message.friends);
    if (friends === null) return null;
    if (typeof message.code !== "string" || normalizeRoomCode(message.code) === null) return null;
    if (typeof message.self_id !== "string" || message.self_id.length === 0) return null;
    if (!friends.some((friend) => friend.id === message.self_id)) return null;
    const room: Extract<ServerMessage, { op: "room" }> = { op: "room", code: message.code, selfId: message.self_id, friends };
    if (typeof message.resume === "string" && message.resume.length > 0 && message.resume.length <= 64) {
      room.resume = message.resume;
    }
    if (typeof message.host_id === "string" && message.host_id.length > 0) room.hostId = message.host_id;
    if (message.location_mode === "free" || message.location_mode === "gps") room.locationMode = message.location_mode;
    return room;
  }
  return null;
}
