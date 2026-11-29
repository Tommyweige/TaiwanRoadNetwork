/** Animation length for a map move. Zero when the user prefers reduced motion. */
export function motionDuration(ms: number): number {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return ms;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return 0;
  return ms;
}

/** Scroll style for moving the panel to the result. Jumps when the user prefers reduced motion. */
export function scrollBehavior(): ScrollBehavior {
  return motionDuration(1) === 0 ? "auto" : "smooth";
}
