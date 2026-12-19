let cachedMatchMedia: typeof window.matchMedia | null = null;
let cachedMql: MediaQueryList | null = null;
let cachedReduced = false;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  if (window.matchMedia !== cachedMatchMedia) {
    cachedMatchMedia = window.matchMedia;
    cachedMql = window.matchMedia("(prefers-reduced-motion: reduce)");
    cachedReduced = cachedMql.matches;
    if (typeof cachedMql.addEventListener === "function") {
      cachedMql.addEventListener("change", (event) => {
        cachedReduced = event.matches;
      });
    }
  }
  return cachedMql ? cachedMql.matches : cachedReduced;
}

/** Animation length for a map move. Zero when the user prefers reduced motion. */
export function motionDuration(ms: number): number {
  return prefersReducedMotion() ? 0 : ms;
}

/** Scroll style for moving the panel to the result. Jumps when the user prefers reduced motion. */
export function scrollBehavior(): ScrollBehavior {
  return motionDuration(1) === 0 ? "auto" : "smooth";
}
