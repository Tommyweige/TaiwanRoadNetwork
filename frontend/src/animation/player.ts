import type { FriendPlayback } from "../types/playback";

export const DEFAULT_DURATION_MS = 5000;
/** One manual step = 1/50 of the timeline. */
export const STEP_FRACTION = 1 / 50;

export type PlayerStatus = "idle" | "playing" | "paused" | "finished";
export type NodeState = "unvisited" | "frontier" | "settled";

/** Step value meaning "never happens". */
const NEVER = 0x7fffffff;
/**
 * Absorbs floating-point noise in progress * stepCount (e.g. 0.29 * 100 = 28.999999999999996)
 * so a progress that is "exactly" on a step boundary lands on that step.
 */
const STEP_EPSILON = 1e-9;
/** Manual steps snap progress to this grid so back-then-forward is bit-identical. */
const PROGRESS_GRID = 1e9;

function assertDuration(ms: number): void {
  if (!(ms > 0) || !Number.isFinite(ms)) {
    throw new RangeError(`durationMs must be a finite number > 0, got ${ms}`);
  }
}

function clamp01(p: number): number {
  if (!Number.isFinite(p)) return 0;
  return p < 0 ? 0 : p > 1 ? 1 : p;
}

/** Number of elements in a non-decreasing array that are <= value. */
function upperBound(sorted: Int32Array, value: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((sorted[mid] as number) <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Per-friend lookup tables, built once in O(n). */
class FriendIndex {
  readonly stepCount: number;
  readonly settleStepSorted: Int32Array;
  readonly discoverStepSorted: Int32Array;
  /** Indexed by region node index. */
  private readonly nodeSettleStep: Int32Array;
  private readonly nodeDiscoverStep: Int32Array;
  private readonly nodeDist: Float64Array;

  constructor(f: FriendPlayback) {
    if (!(f.stepCount >= 0)) throw new RangeError(`stepCount must be >= 0 for ${f.friendId}`);
    this.stepCount = f.stepCount;
    this.settleStepSorted = f.settleStep;
    for (let i = 1; i < f.settleStep.length; i++) {
      if ((f.settleStep[i] as number) < (f.settleStep[i - 1] as number)) {
        throw new Error(`settleStep must be non-decreasing for ${f.friendId}`);
      }
    }
    let discoverSorted = true;
    for (let i = 1; i < f.discoverStep.length; i++) {
      if ((f.discoverStep[i] as number) < (f.discoverStep[i - 1] as number)) {
        discoverSorted = false;
        break;
      }
    }
    this.discoverStepSorted = discoverSorted ? f.discoverStep : Int32Array.from(f.discoverStep).sort();

    let size = 0;
    for (let i = 0; i < f.settleNode.length; i++) {
      const n = (f.settleNode[i] as number) + 1;
      if (n > size) size = n;
    }
    for (let i = 0; i < f.discoverNode.length; i++) {
      const n = (f.discoverNode[i] as number) + 1;
      if (n > size) size = n;
    }

    this.nodeSettleStep = new Int32Array(size).fill(NEVER);
    this.nodeDiscoverStep = new Int32Array(size).fill(NEVER);
    this.nodeDist = new Float64Array(size);
    for (let i = 0; i < f.settleNode.length; i++) {
      const n = f.settleNode[i] as number;
      this.nodeSettleStep[n] = f.settleStep[i] as number;
      this.nodeDist[n] = f.settleDist[i] as number;
    }
    for (let i = 0; i < f.discoverNode.length; i++) {
      const n = f.discoverNode[i] as number;
      const s = f.discoverStep[i] as number;
      if (s < (this.nodeDiscoverStep[n] as number)) this.nodeDiscoverStep[n] = s;
    }
  }

  nodeState(node: number, step: number): NodeState {
    if (!(node >= 0 && node < this.nodeSettleStep.length)) return "unvisited";
    if ((this.nodeSettleStep[node] as number) <= step) return "settled";
    if ((this.nodeDiscoverStep[node] as number) <= step) return "frontier";
    return "unvisited";
  }

  distanceAt(node: number, step: number): number | null {
    if (!(node >= 0 && node < this.nodeSettleStep.length)) return null;
    return (this.nodeSettleStep[node] as number) <= step ? (this.nodeDist[node] as number) : null;
  }

  settledCount(step: number): number {
    return upperBound(this.settleStepSorted, step);
  }

  /** Every settled node was discovered first, so frontier = discovered - settled. */
  frontierCount(step: number): number {
    return upperBound(this.discoverStepSorted, step) - this.settledCount(step);
  }
}

/**
 * Framework-free playback engine. All friends share one timeline (`progress`, 0..1);
 * each maps it to its own step count, so all finish together after `durationMs`.
 * Every query is derived from `progress` alone, so moving back and forth never drifts.
 * Time is injected: the caller passes the clock to play/pause/tick.
 */
export class Player {
  private _status: PlayerStatus = "idle";
  private _progress = 0;
  private _durationMs: number;
  /** Progress and clock time at the moment playing (re)started. */
  private anchorProgress = 0;
  private anchorMs = 0;
  /** Clock time that `_progress` corresponds to while playing. */
  private lastTickMs = 0;
  private readonly friends = new Map<string, FriendIndex>();
  private readonly listeners = new Set<() => void>();

  constructor(friends: FriendPlayback[], durationMs: number = DEFAULT_DURATION_MS) {
    assertDuration(durationMs);
    this._durationMs = durationMs;
    for (const f of friends) this.friends.set(f.friendId, new FriendIndex(f));
  }

  get status(): PlayerStatus {
    return this._status;
  }

  get progress(): number {
    return this._progress;
  }

  get durationMs(): number {
    return this._durationMs;
  }

  set durationMs(ms: number) {
    assertDuration(ms);
    // Re-anchor at the last observed (time, progress) so the change does not jump the timeline.
    this.anchorProgress = this._progress;
    this.anchorMs = this.lastTickMs;
    this._durationMs = ms;
    this.emit();
  }

  play(nowMs: number): void {
    if (this._status === "playing") return;
    if (this._status === "finished") this._progress = 0;
    this._status = "playing";
    this.anchorProgress = this._progress;
    this.anchorMs = nowMs;
    this.lastTickMs = nowMs;
    this.emit();
  }

  pause(nowMs: number): void {
    if (this._status !== "playing") return;
    this.advanceTo(nowMs);
    if (this._status === "playing") this._status = "paused";
    this.emit();
  }

  tick(nowMs: number): void {
    if (this._status !== "playing") return;
    this.advanceTo(nowMs);
    this.emit();
  }

  stepForward(): void {
    this.stepBy(STEP_FRACTION);
  }

  stepBackward(): void {
    this.stepBy(-STEP_FRACTION);
  }

  /** Expansion count of the longest search. Zero when there is nothing to play. */
  timelineSteps(): number {
    let max = 0;
    for (const friend of this.friends.values()) if (friend.stepCount > max) max = friend.stepCount;
    return max;
  }

  /** How many expansions of the longest search are done at the current progress. */
  timelineStep(): number {
    const total = this.timelineSteps();
    if (total === 0 || this._progress >= 1) return total;
    return Math.min(total, Math.floor(this._progress * total + STEP_EPSILON));
  }

  /** Jump to a progress in 0..1 and pause. Progress 1 finishes. */
  seek(progress: number): void {
    const snapped = Math.round(clamp01(progress) * PROGRESS_GRID) / PROGRESS_GRID;
    this._progress = snapped;
    this._status = snapped >= 1 ? "finished" : "paused";
    this.emit();
  }

  /**
   * Move one expansion of the longest search.
   * Stepping backward from between two expansions returns to the one just passed.
   */
  stepNode(direction: 1 | -1): void {
    const total = this.timelineSteps();
    if (total <= 0) {
      if (this._status === "playing") this.pause(this.lastTickMs);
      return;
    }
    const current = this.timelineStep();
    const onBoundary = this._progress >= 1 || Math.abs(this._progress * total - current) <= 1e-6;
    const target =
      direction > 0 ? Math.min(total, current + 1) : !onBoundary ? current : Math.max(0, current - 1);
    const next = target / total;
    if (Math.abs(next - this._progress) <= 1e-12) {
      if (this._status === "playing") this.pause(this.lastTickMs);
      return;
    }
    this.seek(next);
  }

  /** Jump back to the start and play from there, whatever the current status. */
  restart(nowMs: number): void {
    this._progress = 0;
    this._status = "playing";
    this.anchorProgress = 0;
    this.anchorMs = nowMs;
    this.lastTickMs = nowMs;
    this.emit();
  }

  skipToEnd(): void {
    this._progress = 1;
    this._status = "finished";
    this.emit();
  }

  currentStep(friendId: string): number {
    const f = this.friend(friendId);
    if (this._progress >= 1) return f.stepCount;
    return Math.min(f.stepCount, Math.floor(this._progress * f.stepCount + STEP_EPSILON));
  }

  nodeState(friendId: string, nodeIndex: number): NodeState {
    return this.friend(friendId).nodeState(nodeIndex, this.currentStep(friendId));
  }

  settledCount(friendId: string): number {
    return this.friend(friendId).settledCount(this.currentStep(friendId));
  }

  frontierCount(friendId: string): number {
    return this.friend(friendId).frontierCount(this.currentStep(friendId));
  }

  distanceAt(friendId: string, nodeIndex: number): number | null {
    return this.friend(friendId).distanceAt(nodeIndex, this.currentStep(friendId));
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private advanceTo(nowMs: number): void {
    this.lastTickMs = nowMs;
    const p = this.anchorProgress + (nowMs - this.anchorMs) / this._durationMs;
    if (p >= 1) {
      this._progress = 1;
      this._status = "finished";
    } else {
      this._progress = Math.max(0, p);
    }
  }

  private stepBy(delta: number): void {
    const p = clamp01(Math.round((this._progress + delta) * PROGRESS_GRID) / PROGRESS_GRID);
    this._progress = p;
    this._status = p >= 1 ? "finished" : "paused";
    this.emit();
  }

  private friend(friendId: string): FriendIndex {
    const f = this.friends.get(friendId);
    if (!f) throw new Error(`unknown friend ${friendId}`);
    return f;
  }

  private emit(): void {
    for (const l of [...this.listeners]) l();
  }
}
