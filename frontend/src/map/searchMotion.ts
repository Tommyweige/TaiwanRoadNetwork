/** Honest motion while a search is still computing: a ring that grows and fades, then repeats. */

const PERIOD_MS = 1800;
const RADIUS_START_M = 400;
const RADIUS_GROW_M = 2800;

export function searchPulse(elapsedMs: number): { radiusM: number; opacity: number } {
  const t = ((elapsedMs % PERIOD_MS) + PERIOD_MS) % PERIOD_MS / PERIOD_MS;
  return {
    radiusM: RADIUS_START_M + t * RADIUS_GROW_M,
    opacity: 0.55 * (1 - t),
  };
}
