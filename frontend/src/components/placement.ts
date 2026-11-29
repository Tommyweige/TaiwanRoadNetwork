import type { SnapCheckPoint, SnapCheckResult } from "../types/api";
import { searchPlacement, toChecks, type Checks } from "./checks";

export interface Placement {
  lng: number;
  lat: number;
  message: string | null;
  result: SnapCheckResult | null;
}

/** Snap placement using the same rules as search picks. */
export function placementFromSnap(lng: number, lat: number, result: SnapCheckResult | null): Placement {
  const placed = searchPlacement(lng, lat, result);
  return { ...placed, result: result !== null ? { ...result, id: result.id } : null };
}

/** Immediate checks to merge after the user placed a point that was snapped. */
export function placementChecks(id: string, lng: number, lat: number, result: SnapCheckResult | null): Checks {
  if (result === null) return {};
  const point: SnapCheckPoint = { id, lng, lat };
  return toChecks([point], [{ ...result, id }]);
}