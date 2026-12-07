import {
  slicePathData,
  slicePointData,
  type BinaryPathData,
  type BinaryPointData,
  type PreparedFriend,
  type PreparedRun,
} from "./prepare";

/** Max primitives per WebGL chunk during time-sliced playback. Keeps every frame responsive on software WebGL. */
export const TIME_SLICE_CHUNK_SIZE = 600;
/** Strict main-thread JS budget per animation frame while advancing time-sliced chunks. */
export const FRAME_BUDGET_MS = 12;
/** If the previous frame took longer than this (ms), pause adding new GPU chunks so the UI stays responsive. */
export const SLOW_FRAME_PAUSE_MS = 120;

export interface SlicedFriend {
  friendId: string;
  treeChunks: BinaryPathData[];
  frontierChunks: BinaryPointData[];
}

export interface SlicedRun {
  friends: SlicedFriend[];
  totalChunks: number;
}

function chunkPaths(data: BinaryPathData, chunkSize: number): BinaryPathData[] {
  if (data.length === 0) return [];
  const chunks: BinaryPathData[] = [];
  for (let start = 0; start < data.length; start += chunkSize) {
    chunks.push(slicePathData(data, start, start + chunkSize));
  }
  return chunks;
}

function chunkPoints(data: BinaryPointData, chunkSize: number): BinaryPointData[] {
  if (data.length === 0) return [];
  const chunks: BinaryPointData[] = [];
  for (let start = 0; start < data.length; start += chunkSize) {
    chunks.push(slicePointData(data, start, start + chunkSize));
  }
  return chunks;
}

/** Splits a prepared run into immutable chunks, built lazily or upfront with small overhead. */
export function slicePreparedRun(run: PreparedRun, chunkSize = TIME_SLICE_CHUNK_SIZE): SlicedRun {
  let totalChunks = 0;
  const friends: SlicedFriend[] = run.friends.map((friend: PreparedFriend) => {
    const treeChunks = chunkPaths(friend.tree, chunkSize);
    const frontierChunks = chunkPoints(friend.frontier, chunkSize);
    totalChunks = Math.max(totalChunks, treeChunks.length, frontierChunks.length);
    return {
      friendId: friend.friendId,
      treeChunks,
      frontierChunks,
    };
  });
  return { friends, totalChunks };
}

/**
 * Tracks how many chunks per friend have been activated so far, advancing within
 * a strict per-frame budget so no single frame uploads hundreds of thousands of vertices.
 */
export class TimeSlicePacer {
  private unlocked = 0;
  private lastFrameMs: number | null = null;

  constructor(private readonly totalChunks: number) {}

  get activeChunks(): number {
    return this.unlocked;
  }

  /**
   * Advances unlocked chunks for this frame, respecting `FRAME_BUDGET_MS` and
   * pausing new GPU uploads if the previous frame ran slow.
   */
  step(nowMs: number, workStartMs = nowMs): number {
    const gap = this.lastFrameMs === null ? 0 : nowMs - this.lastFrameMs;
    this.lastFrameMs = nowMs;
    if (this.unlocked >= this.totalChunks) return this.unlocked;
    if (this.unlocked === 0) {
      this.unlocked = 1;
      return this.unlocked;
    }
    if (gap > SLOW_FRAME_PAUSE_MS) return this.unlocked;
    if (performance.now() - workStartMs >= FRAME_BUDGET_MS) return this.unlocked;
    const step = gap < 35 ? 2 : 1;
    this.unlocked = Math.min(this.totalChunks, this.unlocked + step);
    return this.unlocked;
  }
}
