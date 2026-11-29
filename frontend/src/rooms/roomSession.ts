/** Per-tab room join credentials so a refresh on `/r/<code>` can rejoin with the same password. */

const KEY = "trn.room-tab";

export interface RoomTabState {
  code: string;
  password: string;
  name: string;
  /** Last known self position in this room (survives refresh). */
  lng?: number;
  lat?: number;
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