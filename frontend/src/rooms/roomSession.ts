/** Per-tab room join credentials so a refresh on `/r/<code>` can rejoin with the same password. */

const KEY = "trn.room-tab";

export interface RoomTabState {
  code: string;
  password: string;
  name: string;
  /** Last known self position in this room (survives refresh). */
  lng?: number;
  lat?: number;
  /** Seat token from the room program, so a refresh or reconnect is not a new friend. */
  resume?: string;
}

export function loadRoomTab(): RoomTabState | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as RoomTabState;
    if (typeof parsed.code !== "string" || typeof parsed.password !== "string" || typeof parsed.name !== "string") {
      return null;
    }
    if (parsed.lng !== undefined && (typeof parsed.lng !== "number" || !Number.isFinite(parsed.lng))) return null;
    if (parsed.lat !== undefined && (typeof parsed.lat !== "number" || !Number.isFinite(parsed.lat))) return null;
    if (parsed.resume !== undefined && typeof parsed.resume !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveRoomTab(state: RoomTabState): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Private mode can block storage.
  }
}

export function clearRoomTab(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
/** A fresh seat token (URL-safe, 32 chars). The room program keeps it as this tab's seat. */
export function newSeatToken(): string {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/*
 * The seat token is also kept per room in localStorage, so closing the tab and opening the
 * room link again takes the same seat back instead of leaving a second, offline copy of you.
 * Two tabs open at once must not share a seat: a new tab first asks the open ones (over a
 * BroadcastChannel) whether the token is in use, and takes a fresh one if so.
 */
const SEAT_PREFIX = "trn.room-seat.";
const SEAT_CHANNEL = "trn-room-seat";
/** How long a new tab waits for an open tab to say "that seat is mine". */
export const SEAT_ASK_MS = 300;

export function storedSeat(code: string): string | null {
  try {
    return localStorage.getItem(SEAT_PREFIX + code);
  } catch {
    return null;
  }
}

export function rememberSeat(code: string, token: string): void {
  try {
    localStorage.setItem(SEAT_PREFIX + code, token);
  } catch {
    // Private mode: the tab still has its own copy.
  }
}

export function forgetSeat(code: string): void {
  try {
    localStorage.removeItem(SEAT_PREFIX + code);
  } catch {
    // ignore
  }
}

function channel(): BroadcastChannel | null {
  return typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(SEAT_CHANNEL);
}

/** True when another open tab answers that it holds `token`. */
export function seatHeldElsewhere(token: string, waitMs = SEAT_ASK_MS): Promise<boolean> {
  const ch = channel();
  if (ch === null) return Promise.resolve(false);
  return new Promise((resolve) => {
    const done = (held: boolean) => {
      clearTimeout(timer);
      ch.close();
      resolve(held);
    };
    const timer = setTimeout(() => done(false), waitMs);
    ch.onmessage = (event: MessageEvent<{ held?: string }>) => {
      if (event.data?.held === token) done(true);
    };
    ch.postMessage({ ask: token });
  });
}

/** Tell any other open tab holding `token` that this tab is taking over the single seat. */
export function announceSeatTakeover(token: string): void {
  const ch = channel();
  if (ch === null) return;
  try {
    ch.postMessage({ take: token });
  } finally {
    ch.close();
  }
}

/**
 * Listen for another tab taking over this tab's seat (so one browser never leaves two pins).
 * Returns a stop function.
 */
export function listenSeatTakeover(holds: (token: string) => boolean, onTaken: () => void): () => void {
  const ch = channel();
  if (ch === null) return () => {};
  ch.onmessage = (event: MessageEvent<{ ask?: string; take?: string }>) => {
    const ask = event.data?.ask;
    if (typeof ask === "string" && holds(ask)) ch.postMessage({ held: ask });
    const take = event.data?.take;
    if (typeof take === "string" && holds(take)) onTaken();
  };
  return () => ch.close();
}
