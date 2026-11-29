/** Animation length for a map move. Zero when the user prefers reduced motion. */
export function motionDuration(ms: number): number {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return ms;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return 0;
  return ms;
}
