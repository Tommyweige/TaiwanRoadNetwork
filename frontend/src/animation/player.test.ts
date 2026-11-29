import { describe, expect, it } from "vitest";
import type { FriendPlayback } from "../types/playback";
import { Player } from "./player";

/** A friend whose search has `stepCount` steps and settles nothing. */
function emptyFriend(friendId: string, stepCount: number): FriendPlayback {
  return {
    friendId,
    color: "#000000",
    stepCount,
    settleNode: new Int32Array(),
    settleStep: new Int32Array(),
    settleDist: new Float64Array(),
    settlePredEdge: new Int32Array(),
    discoverNode: new Int32Array(),
    discoverStep: new Int32Array(),
  };
}

/**
 * Hand-built search over a 5-node region, 4 expansion steps:
 *   step 1: settle source 2 (0 m), discover 0 and 4
 *   step 2: settle 4 (50 m via edge 7), discover 1
 *   step 3: settle 0 (80 m via edge 3)
 *   step 4: settle 1 (120 m via edge 9)
 * Node 3 is never reached. Discovery arrays are deliberately not in step order.
 */
function smallSearch(): FriendPlayback {
  return {
    friendId: "amy",
    color: "#ff0000",
    stepCount: 4,
    settleNode: Int32Array.from([2, 4, 0, 1]),
    settleStep: Int32Array.from([1, 2, 3, 4]),
    settleDist: Float64Array.from([0, 50, 80, 120]),
    settlePredEdge: Int32Array.from([-1, 7, 3, 9]),
    discoverNode: Int32Array.from([1, 2, 0, 4]),
    discoverStep: Int32Array.from([2, 0, 1, 1]),
  };
}

const NODES = [0, 1, 2, 3, 4];

/** Playback progress that lands exactly on step `s` of the 4-step search. */
function atStep(player: Player, s: number): void {
  player.durationMs = 4000;
  player.restart(0);
  player.tick(s * 1000);
}

function snapshot(player: Player, friendId: string) {
  return {
    states: NODES.map((n) => player.nodeState(friendId, n)),
    dists: NODES.map((n) => player.distanceAt(friendId, n)),
    settled: player.settledCount(friendId),
    frontier: player.frontierCount(friendId),
  };
}

describe("Player node state", () => {
  it("moves nodes unvisited -> frontier -> settled at the right steps", () => {
    const player = new Player([smallSearch()]);
    const S = "settled", F = "frontier", U = "unvisited";
    const expected = [
      // nodes:  0  1  2  3  4
      { states: [U, U, F, U, U], settled: 0, frontier: 1 },
      { states: [F, U, S, U, F], settled: 1, frontier: 2 },
      { states: [F, F, S, U, S], settled: 2, frontier: 2 },
      { states: [S, F, S, U, S], settled: 3, frontier: 1 },
      { states: [S, S, S, U, S], settled: 4, frontier: 0 },
    ];
    expected.forEach((want, step) => {
      atStep(player, step);
      expect(player.currentStep("amy")).toBe(step);
      const got = snapshot(player, "amy");
      expect({ states: got.states, settled: got.settled, frontier: got.frontier }).toEqual(want);
    });
  });

  it("reports a distance only once the node is settled", () => {
    const player = new Player([smallSearch()]);
    atStep(player, 0);
    expect(snapshot(player, "amy").dists).toEqual([null, null, null, null, null]);
    atStep(player, 2);
    expect(snapshot(player, "amy").dists).toEqual([null, null, 0, null, 50]);
    atStep(player, 4);
    expect(snapshot(player, "amy").dists).toEqual([80, 120, 0, null, 50]);
  });

  it("treats node indices outside the search as unvisited", () => {
    const player = new Player([smallSearch()]);
    player.skipToEnd();
    expect(player.nodeState("amy", 99)).toBe("unvisited");
    expect(player.distanceAt("amy", 99)).toBeNull();
  });
});

describe("Player manual stepping", () => {
  it("pauses playback and moves 1/50 of the timeline per step", () => {
    const player = new Player([smallSearch()]);
    player.play(0);
    player.tick(1000); // progress 0.2
    player.stepForward();
    expect(player.status).toBe("paused");
    expect(player.progress).toBeCloseTo(0.22, 12);
    player.tick(4000);
    expect(player.progress).toBeCloseTo(0.22, 12);
    player.stepBackward();
    expect(player.status).toBe("paused");
    expect(player.progress).toBeCloseTo(0.2, 12);
  });

  it("clamps at both ends of the timeline", () => {
    const player = new Player([smallSearch()]);
    player.stepBackward();
    expect(player.progress).toBe(0);
    player.skipToEnd();
    player.stepForward();
    expect(player.progress).toBe(1);
    expect(player.currentStep("amy")).toBe(4);
  });

  it("forward x3 then back x3 restores every node's state and distance", () => {
    const friend: FriendPlayback = { ...smallSearch(), stepCount: 4 };
    const player = new Player([friend], 4000);
    player.play(0);
    player.tick(1000); // progress 0.25, step 1
    player.pause(1000);
    for (let i = 0; i < 12; i++) player.stepForward(); // progress 0.49, still step 1
    const before = snapshot(player, "amy");
    const progressBefore = player.progress;
    for (let i = 0; i < 3; i++) player.stepForward();
    expect(snapshot(player, "amy")).not.toEqual(before); // progress 0.55, crossed into step 2
    for (let i = 0; i < 3; i++) player.stepBackward();
    expect(player.progress).toBe(progressBefore);
    expect(snapshot(player, "amy")).toEqual(before);
  });

  it("stepping to a progress gives the same states as auto-play reaching it", () => {
    const stepped = new Player([smallSearch()]);
    for (let i = 0; i < 38; i++) stepped.stepForward(); // 38/50 = 0.76 -> step 3
    const played = new Player([smallSearch()]);
    played.play(0);
    played.tick(0.76 * 5000);
    expect(stepped.currentStep("amy")).toBe(3);
    expect(played.currentStep("amy")).toBe(3);
    expect(snapshot(stepped, "amy")).toEqual(snapshot(played, "amy"));
  });

  it("lands exactly on step boundaries despite floating-point noise", () => {
    const player = new Player([emptyFriend("a", 100)]);
    for (let i = 0; i < 29; i++) player.stepForward(); // 0.58 * 100 must be step 58
    expect(player.currentStep("a")).toBe(58);
  });
});

describe("Player transport controls", () => {
  const restartFrom: Record<string, (p: Player) => void> = {
    idle: () => {},
    playing: (p) => {
      p.play(0);
      p.tick(3000);
    },
    paused: (p) => {
      p.play(0);
      p.pause(3000);
    },
    finished: (p) => p.skipToEnd(),
  };

  for (const [from, setup] of Object.entries(restartFrom)) {
    it(`restart from ${from} goes back to progress 0 and plays`, () => {
      const player = new Player([smallSearch()]);
      setup(player);
      expect(player.status).toBe(from);
      player.restart(10_000);
      expect(player.progress).toBe(0);
      expect(player.status).toBe("playing");
      expect(player.settledCount("amy")).toBe(0);
    });
  }

  it("after restart, ticking half the duration reaches progress 0.5", () => {
    const player = new Player([smallSearch()], 4000);
    player.play(0);
    player.tick(3000);
    player.restart(10_000);
    player.tick(12_000);
    expect(player.progress).toBeCloseTo(0.5);
  });

  it("skipToEnd shows the final result", () => {
    const player = new Player([smallSearch()]);
    player.skipToEnd();
    expect(player.progress).toBe(1);
    expect(player.status).toBe("finished");
    expect(player.settledCount("amy")).toBe(4);
    expect(player.frontierCount("amy")).toBe(0);
  });

  it("play after finishing restarts from 0", () => {
    const player = new Player([smallSearch()]);
    player.skipToEnd();
    player.play(100);
    expect(player.status).toBe("playing");
    expect(player.progress).toBe(0);
    player.tick(2600);
    expect(player.progress).toBe(0.5);
  });

  it("notifies subscribers on every state change until they unsubscribe", () => {
    const player = new Player([smallSearch()]);
    let calls = 0;
    const unsubscribe = player.subscribe(() => calls++);
    player.play(0);
    player.tick(100);
    player.pause(200);
    player.stepForward();
    player.stepBackward();
    player.restart(300);
    player.skipToEnd();
    player.durationMs = 1000;
    expect(calls).toBe(8);
    unsubscribe();
    player.restart(400);
    expect(calls).toBe(8);
  });
});

/** A whole-Taiwan-sized search: n nodes, each settled at its own step, discovered one step earlier. */
function bigSearch(n: number): FriendPlayback {
  const settleNode = new Int32Array(n);
  const settleStep = new Int32Array(n);
  const settleDist = new Float64Array(n);
  const settlePredEdge = new Int32Array(n);
  const discoverNode = new Int32Array(n);
  const discoverStep = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    // Settle order is a permutation of node indices so lookups are not trivially sequential.
    const node = (i * 7919) % n;
    settleNode[i] = node;
    settleStep[i] = i + 1;
    settleDist[i] = i * 10;
    settlePredEdge[i] = i === 0 ? -1 : i - 1;
    // Discovery arrays in reverse order, so they need sorting.
    discoverNode[n - 1 - i] = node;
    discoverStep[n - 1 - i] = i;
  }
  return {
    friendId: "big",
    color: "#00ff00",
    stepCount: n,
    settleNode,
    settleStep,
    settleDist,
    settlePredEdge,
    discoverNode,
    discoverStep,
  };
}

describe("Player performance", () => {
  it("handles a 1,000,000-node search", () => {
    const n = 1_000_000;
    const data = bigSearch(n);

    const t0 = performance.now();
    const player = new Player([data]);
    const constructMs = performance.now() - t0;

    player.play(0);
    player.tick(2500); // step 500,000
    // Settled at step s: s nodes; discovered: s + 1 (one step ahead) -> frontier 1.
    expect(player.settledCount("big")).toBe(500_000);
    expect(player.frontierCount("big")).toBe(1);

    let seed = 12345;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const t1 = performance.now();
    let settled = 0;
    for (let q = 0; q < 10_000; q++) {
      if (player.nodeState("big", Math.floor(rand() * n)) === "settled") settled++;
      player.settledCount("big");
      player.frontierCount("big");
    }
    const queryMs = performance.now() - t1;

    console.log(
      `perf: construct ${constructMs.toFixed(1)} ms, 10k nodeState + counts ${queryMs.toFixed(1)} ms`,
    );
    expect(settled).toBeGreaterThan(4000);
    expect(settled).toBeLessThan(6000);
    expect(constructMs).toBeLessThan(1000);
    expect(queryMs).toBeLessThan(50);
  });
});

describe("Player one-node steps", () => {
  it("advances exactly one expansion of the longest search and pauses", () => {
    const player = new Player([smallSearch(), emptyFriend("longer", 8)]);
    player.play(0);
    player.stepNode(1);
    expect(player.status).toBe("paused");
    expect(player.timelineSteps()).toBe(8);
    expect(player.timelineStep()).toBe(1);
    expect(player.currentStep("amy")).toBe(0);
    expect(player.currentStep("longer")).toBe(1);
    player.stepNode(1);
    expect(player.timelineStep()).toBe(2);
    expect(player.currentStep("amy")).toBe(1);
  });

  it("steps back to the expansion just passed when progress is between steps", () => {
    const player = new Player([smallSearch()]);
    player.seek(0.3);
    expect(player.timelineStep()).toBe(1);
    player.stepNode(-1);
    expect(player.timelineStep()).toBe(1);
    expect(player.progress).toBeCloseTo(0.25, 6);
    player.stepNode(-1);
    expect(player.timelineStep()).toBe(0);
    expect(player.progress).toBe(0);
  });

  it("clamps at both ends of the expansion timeline", () => {
    const player = new Player([smallSearch()]);
    player.stepNode(-1);
    expect(player.progress).toBe(0);
    expect(player.timelineStep()).toBe(0);
    player.seek(1);
    expect(player.status).toBe("finished");
    expect(player.timelineStep()).toBe(4);
    player.stepNode(1);
    expect(player.progress).toBe(1);
    expect(player.status).toBe("finished");
  });

  it("seeks, pausing unless the position is the end", () => {
    const player = new Player([smallSearch()]);
    player.play(0);
    player.tick(1000);
    player.seek(0.5);
    expect(player.status).toBe("paused");
    expect(player.progress).toBeCloseTo(0.5, 6);
    player.tick(4000);
    expect(player.progress).toBeCloseTo(0.5, 6);
    player.seek(2);
    expect(player.progress).toBe(1);
    expect(player.status).toBe("finished");
    player.seek(-1);
    expect(player.progress).toBe(0);
    expect(player.status).toBe("paused");
  });
});

describe("Player timeline", () => {
  it("plays through the default 5 s duration and finishes", () => {
    const player = new Player([emptyFriend("a", 10)]);
    player.play(0);
    player.tick(2500);
    expect(player.progress).toBe(0.5);
    expect(player.status).toBe("playing");
    player.tick(5000);
    expect(player.progress).toBe(1);
    expect(player.status).toBe("finished");
    player.tick(6000);
    expect(player.progress).toBe(1);
  });

  it("maps the shared timeline to each friend's own step count", () => {
    const player = new Player([emptyFriend("short", 10), emptyFriend("long", 1000)]);
    player.play(0);
    player.tick(2500);
    expect(player.currentStep("short")).toBe(5);
    expect(player.currentStep("long")).toBe(500);
    player.tick(5000);
    expect(player.currentStep("short")).toBe(10);
    expect(player.currentStep("long")).toBe(1000);
  });

  it("stops advancing while paused and resumes from the same progress", () => {
    const player = new Player([emptyFriend("a", 10)]);
    player.play(0);
    player.tick(1000);
    player.pause(1000);
    expect(player.status).toBe("paused");
    player.tick(3000);
    expect(player.progress).toBe(0.2);
    player.play(10_000);
    expect(player.progress).toBe(0.2);
    player.tick(11_000);
    expect(player.progress).toBeCloseTo(0.4, 12);
  });

  it("keeps progress and changes speed when the duration changes mid-play", () => {
    const player = new Player([emptyFriend("a", 10)]);
    player.play(0);
    player.tick(2500);
    player.durationMs = 10_000;
    expect(player.progress).toBe(0.5);
    player.tick(2500);
    expect(player.progress).toBe(0.5);
    player.tick(5000); // 2500 ms more at half speed = +0.25
    expect(player.progress).toBeCloseTo(0.75, 12);
  });

  it("rejects a non-positive duration", () => {
    const player = new Player([emptyFriend("a", 10)]);
    expect(() => (player.durationMs = 0)).toThrow();
    expect(() => new Player([], -1)).toThrow();
  });
});
