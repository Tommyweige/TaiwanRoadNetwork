/** Frames slower than this mean the device is not keeping up with the repaint rate. */
const SLOW_FRAME_MS = 25;
/** Consecutive slow frames (smoothed) before backing off. */
const SLOW_FRAMES = 10;
/** Gaps longer than this are a hidden tab or a stall, not the steady frame rate. */
const IGNORE_GAP_MS = 500;

/**
 * When to repaint the search while it plays. Starts at `startMs` between paints; if frames
 * keep arriving slowly it doubles the interval, up to `maxMs`. It never speeds back up, so it
 * cannot oscillate: make a new pacer per run.
 */
export class PaintPacer {
  intervalMs: number;
  private readonly maxMs: number;
  private lastFrameMs: number | null = null;
  private lastPaintMs = -Infinity;
  private emaMs = 0;
  private slow = 0;

  constructor(startMs: number, maxMs: number) {
    this.intervalMs = Math.min(startMs, maxMs);
    this.maxMs = maxMs;
  }

  /** Call once per animation frame while playing; true when this frame should repaint. */
  frame(nowMs: number): boolean {
    const gap = this.lastFrameMs === null ? null : nowMs - this.lastFrameMs;
    this.lastFrameMs = nowMs;
    if (gap !== null && gap > 0 && gap < IGNORE_GAP_MS) {
      this.emaMs = this.emaMs === 0 ? gap : this.emaMs * 0.8 + gap * 0.2;
      this.slow = this.emaMs > SLOW_FRAME_MS ? this.slow + 1 : 0;
      if (this.slow >= SLOW_FRAMES && this.intervalMs < this.maxMs) {
        this.intervalMs = Math.min(this.maxMs, this.intervalMs * 2);
        this.slow = 0;
        this.emaMs = 0;
      }
    }
    if (nowMs - this.lastPaintMs < this.intervalMs) return false;
    this.lastPaintMs = nowMs;
    return true;
  }

  /** A forced repaint (pause, seek, finish) counts as a paint, so the next one is spaced from it. */
  painted(nowMs: number): void {
    this.lastPaintMs = nowMs;
  }
}
