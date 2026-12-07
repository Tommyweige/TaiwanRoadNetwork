/**
 * Whether this browser can draw the search animation. Without a GPU (SwiftShader, llvmpipe)
 * one frame of a large search costs seconds, which freezes the tab and starves the room
 * socket. Such browsers get the result straight away; the animation is opt-in there.
 */

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|lavapipe/i;

/** True for a WebGL renderer string that names a software rasteriser. */
export function isSoftwareRenderer(renderer: string | null): boolean {
  return renderer !== null && SOFTWARE.test(renderer);
}

function webglRenderer(): string | null {
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as WebGLRenderingContext | null;
    if (!gl) return null;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return typeof name === "string" ? name : null;
  } catch {
    return null;
  }
}

/** `?anim=on` / `?anim=off` override the check (for testing on either kind of machine). */
function override(): boolean | null {
  if (typeof window === "undefined") return null;
  const value = new URLSearchParams(window.location.search).get("anim");
  if (value === "on") return false;
  if (value === "off") return true;
  return null;
}

let low: boolean | null = null;

/** True when the search animation should not play by itself. Checked once, then remembered. */
export function lowGraphics(): boolean {
  if (low === null) low = override() ?? (typeof document === "undefined" ? false : isSoftwareRenderer(webglRenderer()));
  return low;
}

/** Frames proved too slow: later runs in this page start with the result too. */
export function markLowGraphics(): void {
  if (override() === false) return;
  low = true;
}

/** Tests only. */
export function resetGraphicsTier(value: boolean | null = null): void {
  low = value;
}

/** A frame slower than this is not animation any more. */
export const SLOW_FRAME_MS = 350;
/** Threshold used when manually playing on a known software renderer: ~6.6 fps. */
export const LOW_TIER_SLOW_FRAME_MS = 150;
/** This many slow frames within the last WINDOW frames give up on the animation. */
const SLOW_FRAMES = 3;
const WINDOW = 8;
/** One gap this long stops the run's animation. */
const STALL_MS = 3000;
/**
 * Frames in the first second are not judged: a real GPU compiles deck.gl's shaders and uploads
 * the run's buffers then, and a few slow frames there say nothing about the steady rate
 * (PaintPacer ignores the same kind of gap).
 */
export const WARMUP_MS = 1000;

/** What a too-slow animation looks like: steadily slow frames, or one long stall. */
export type SlowFrames = "slow" | "stall";

/**
 * Watches animation frames. `frame()` reports once when frames are too slow to keep animating:
 * "slow" for several slow frames in a short window (this device), "stall" for one gap of a
 * few seconds (could be this run only). Call `reset()` when the page comes back into view,
 * so time spent in another app is not counted as a frame.
 */
export class FrameWatch {
  private last: number | null = null;
  private start: number | null = null;
  private recent: boolean[] = [];
  private fired = false;

  constructor(private readonly slowFrameMs: number = SLOW_FRAME_MS) {}

  reset(): void {
    this.last = null;
    this.start = null;
    this.recent = [];
  }

  frame(nowMs: number, hidden = false): SlowFrames | null {
    if (this.fired) return null;
    if (hidden) {
      this.reset();
      return null;
    }
    const gap = this.last === null ? 0 : nowMs - this.last;
    this.last = nowMs;
    this.start ??= nowMs;
    if (gap <= 0 || nowMs - this.start < WARMUP_MS) return null;
    this.recent.push(gap > this.slowFrameMs);
    if (this.recent.length > WINDOW) this.recent.shift();
    const slow = this.recent.filter(Boolean).length;
    if (slow >= SLOW_FRAMES) {
      this.fired = true;
      return "slow";
    }
    if (gap > STALL_MS) {
      this.fired = true;
      return "stall";
    }
    return null;
  }
}
