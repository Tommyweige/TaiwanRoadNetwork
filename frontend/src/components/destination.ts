import { formatKm } from "./format";
import { toFriendInputs } from "./friends";
import type { Friend } from "./friends";
import type { SolveOk, SolveRequest } from "../types/api";

/** Marker id for the destination; matches the friend_id the backend uses in snap_failed. */
export const DESTINATION_ID = "destination";
export const DESTINATION_COLOR = "#F1F3F5";
export const DESTINATION_NAME = "目的地";
export const DESTINATION_FIRST_HINT = "先在地圖上點一下放目的地，再點其他位置加入出發的人。";

export type Destination = { lng: number; lat: number; name?: string } | null;

/** The searched place name, or 目的地 when the destination was placed without one. */
export function destinationName(d: Destination): string {
  return d?.name ?? DESTINATION_NAME;
}

/** Map marker for the destination, or none when it is not set. */
export function destinationMarker(d: Destination): Friend[] {
  if (d === null) return [];
  return [{ id: DESTINATION_ID, slot: 0, name: destinationName(d), color: DESTINATION_COLOR, lng: d.lng, lat: d.lat }];
}

export function isDestinationId(id: string): boolean {
  return id === DESTINATION_ID;
}

/** null unless the destination and at least one friend are set. */
export function toFixedSolveRequest(friends: Friend[], d: Destination): SolveRequest | null {
  if (d === null || friends.length === 0) return null;
  return { friends: toFriendInputs(friends), objective: "min_sum", destination: { lat: d.lat, lng: d.lng } };
}

/** The user picked the destination themself, so no nearby-place name is put on it (it could be a different shop). */
export function fixedSummary(result: SolveOk): string {
  return `目的地 · ${result.friends.length} 人 · 總距離 ${formatKm(result.total_distance_m)}`;
}
