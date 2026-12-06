import { MSG_NO_ROOM, normalizeRoomCode } from "./protocol";

export { MSG_NO_ROOM };

export const ROOM_PATH_INVALID = "這個房間連結不正確。";
export const ROOM_LINK_HOME_LABEL = "回到首頁";
export const ROOM_EXPIRED_HEADLINE = "找不到這個房間";
export const ROOM_EXPIRED_DETAIL = "可能已經結束，或代碼不對。請朋友再傳一次連結，或開新房間。";
export const ROOM_LINK_BAD_DETAIL = "房間代碼是 4 位數字。請朋友再傳一次連結，或開新房間。";

/** Code from `/r/<code>`, `invalid` when the path shape is wrong, or null when not a room URL. */
export type RoomPathCode = string | "invalid" | null;

export function roomCodeFromPath(pathname: string): RoomPathCode {
  // `/r` or `/r/` with no code is a broken link too.
  if (/^\/r\/?$/.test(pathname)) return "invalid";
  const match = /^\/r\/([^/]+)\/?$/.exec(pathname);
  if (match === null) return null;
  const segment = match[1];
  if (segment === undefined) return "invalid";
  return normalizeRoomCode(segment) ?? "invalid";
}

export function roomPathFor(code: string): string {
  return `/r/${code}`;
}

export function roomShareUrl(origin: string, code: string): string {
  return `${origin}${roomPathFor(code)}`;
}

/** Clipboard text: full invite URL plus one short line in Chinese. */
export function roomInviteCopyText(origin: string, code: string): string {
  return `${roomShareUrl(origin, code)}\n一起在地圖上找碰面地點（房間 ${code}）`;
}

export function pushRoomPath(code: string): void {
  const path = roomPathFor(code);
  if (typeof window !== "undefined" && window.location.pathname !== path) {
    window.history.pushState(null, "", path);
  }
}

export function pushHomePath(): void {
  if (typeof window !== "undefined" && window.location.pathname !== "/") {
    window.history.pushState(null, "", "/");
  }
}

/** True when the server says the room is gone (expired or never existed). */
export function isMissingRoomError(message: string): boolean {
  return message === MSG_NO_ROOM;
}