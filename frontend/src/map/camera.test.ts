import { describe, expect, it } from "vitest";
import {
  INITIAL_CAMERA_MEMORY,
  POINTS_MAX_ZOOM,
  ROOM_FIT_DURATION_MS,
  boundsOf,
  planCamera,
  type Bounds,
  type CameraEvent,
  type CameraMemory,
  type CameraMove,
  type CameraView,
  type LngLat,
} from "./camera";

const remembered: CameraMove = {
  kind: "center",
  center: [121, 25],
  zoom: 12,
  duration: 800,
};

const occupied: CameraMemory = { userMoved: true, last: remembered };

const view: CameraView = { points: [[121.5, 25]], zoom: 10 };

describe("boundsOf", () => {
  it("spans the western, southern, eastern and northern extremes", () => {
    expect(
      boundsOf([
        [121, 25],
        [120.5, 24.8],
        [121.2, 25.1],
      ]),
    ).toEqual([120.5, 24.8, 121.2, 25.1]);
  });

  it("throws when given no points", () => {
    expect(() => boundsOf([])).toThrow();
  });
});

describe("planCamera", () => {
  it("does not move the camera when a point is added from the map", () => {
    expect(planCamera(occupied, { type: "point-added", source: "map" }, view)).toEqual({
      move: { kind: "none" },
      memory: occupied,
    });
  });

  it("does not move the camera when a point is dragged", () => {
    expect(planCamera(occupied, { type: "point-added", source: "drag" }, view)).toEqual({
      move: { kind: "none" },
      memory: occupied,
    });
  });

  it("does not move the camera when a search pick adds nothing", () => {
    const empty: CameraView = { points: [], zoom: 10 };
    expect(planCamera(occupied, { type: "point-added", source: "search" }, empty)).toEqual({
      move: { kind: "none" },
      memory: occupied,
    });
  });

  it("does not move the camera when switching to a tab with no points", () => {
    const empty: CameraView = { points: [], zoom: 10 };
    expect(planCamera(occupied, { type: "tab-switched" }, empty)).toEqual({
      move: { kind: "none" },
      memory: occupied,
    });
  });

  it("centers a single search pick at zoom 13 when the map is at zoom 7", () => {
    const one: CameraView = { points: [[121.5, 25]], zoom: 7 };
    const move: CameraMove = { kind: "center", center: [121.5, 25], zoom: 13, duration: 800 };
    expect(planCamera(occupied, { type: "point-added", source: "search" }, one)).toEqual({
      move,
      memory: { userMoved: false, last: move },
    });
  });

  it("keeps zoom 16 when centering a single search pick", () => {
    const one: CameraView = { points: [[121.5, 25]], zoom: 16 };
    const move: CameraMove = { kind: "center", center: [121.5, 25], zoom: 16, duration: 800 };
    expect(planCamera(occupied, { type: "point-added", source: "search" }, one)).toEqual({
      move,
      memory: { userMoved: false, last: move },
    });
  });

  it("centers the only point at zoom 13 when switching to a tab at zoom 7", () => {
    const one: CameraView = { points: [[120.9, 24.7]], zoom: 7 };
    const move: CameraMove = { kind: "center", center: [120.9, 24.7], zoom: 13, duration: 800 };
    expect(planCamera(occupied, { type: "tab-switched" }, one)).toEqual({
      move,
      memory: { userMoved: false, last: move },
    });
  });

  it("fits two or more points after a search pick", () => {
    const many: CameraView = {
      points: [
        [121, 25],
        [120.5, 24.8],
        [121.2, 25.1],
      ],
      zoom: 8,
    };
    const move: CameraMove = {
      kind: "fit",
      bounds: [120.5, 24.8, 121.2, 25.1],
      maxZoom: 14,
      extraTop: 0,
      duration: 800,
    };
    expect(planCamera(occupied, { type: "point-added", source: "search" }, many)).toEqual({
      move,
      memory: { userMoved: false, last: move },
    });
  });

  it("fits two or more points when switching tabs", () => {
    const many: CameraView = {
      points: [
        [121, 24],
        [122, 26],
      ],
      zoom: 11,
    };
    const move: CameraMove = {
      kind: "fit",
      bounds: [121, 24, 122, 26],
      maxZoom: 14,
      extraTop: 0,
      duration: 800,
    };
    expect(planCamera(occupied, { type: "tab-switched" }, many)).toEqual({
      move,
      memory: { userMoved: false, last: move },
    });
  });

  it("fits a ready result with padding above the pin", () => {
    const move: CameraMove = {
      kind: "fit",
      bounds: [120.1, 23.5, 121.8, 25.4],
      maxZoom: 14,
      extraTop: 40,
      duration: 800,
    };
    expect(
      planCamera(occupied, { type: "result-ready", bounds: [120.1, 23.5, 121.8, 25.4] }, view),
    ).toEqual({
      move,
      memory: { userMoved: false, last: move },
    });
  });

  it("does not move when the viewport resizes before any automatic move", () => {
    expect(planCamera(INITIAL_CAMERA_MEMORY, { type: "viewport-resized" }, view)).toEqual({
      move: { kind: "none" },
      memory: { userMoved: false, last: null },
    });
  });

  it("does not move when the viewport resizes after the user moved the map", () => {
    expect(planCamera(occupied, { type: "viewport-resized" }, view)).toEqual({
      move: { kind: "none" },
      memory: occupied,
    });
  });

  it("repeats the last automatic move in 300ms when the viewport resizes", () => {
    const last: CameraMove = {
      kind: "fit",
      bounds: [120.5, 24.8, 121.2, 25.1],
      maxZoom: 14,
      extraTop: 0,
      duration: 800,
    };
    const memory: CameraMemory = { userMoved: false, last };
    expect(planCamera(memory, { type: "viewport-resized" }, view)).toEqual({
      move: {
        kind: "fit",
        bounds: [120.5, 24.8, 121.2, 25.1],
        maxZoom: 14,
        extraTop: 0,
        duration: 300,
      },
      memory: {
        userMoved: false,
        last: {
          kind: "fit",
          bounds: [120.5, 24.8, 121.2, 25.1],
          maxZoom: 14,
          extraTop: 0,
          duration: 800,
        },
      },
    });
  });

  it("frames every point when a search starts, even after the user has panned", () => {
    const two: CameraView = {
      points: [
        [121, 25],
        [121.4, 25.2],
      ],
      zoom: 8,
    };
    const fit: CameraMove = {
      kind: "fit",
      bounds: [121, 25, 121.4, 25.2],
      maxZoom: 14,
      extraTop: 0,
      duration: 800,
    };
    expect(planCamera(occupied, { type: "compute-started" }, two)).toEqual({
      move: fit,
      memory: { userMoved: false, last: fit },
    });
  });

  it("records that the user moved the map and does not move the camera", () => {
    const memory: CameraMemory = { userMoved: false, last: remembered };
    expect(planCamera(memory, { type: "user-moved-map" }, view)).toEqual({
      move: { kind: "none" },
      memory: { userMoved: true, last: remembered },
    });
  });

  it("drops a resize after the user moves, then replays the next search pick", () => {
    const afterUser = planCamera({ userMoved: false, last: remembered }, { type: "user-moved-map" }, view);
    expect(planCamera(afterUser.memory, { type: "viewport-resized" }, view)).toEqual({
      move: { kind: "none" },
      memory: { userMoved: true, last: remembered },
    });

    const one: CameraView = { points: [[121.5, 25]], zoom: 7 };
    const pick: CameraMove = { kind: "center", center: [121.5, 25], zoom: 13, duration: 800 };
    const picked = planCamera(afterUser.memory, { type: "point-added", source: "search" }, one);
    expect(picked).toEqual({
      move: pick,
      memory: { userMoved: false, last: pick },
    });

    expect(planCamera(picked.memory, { type: "viewport-resized" }, one)).toEqual({
      move: { kind: "center", center: [121.5, 25], zoom: 13, duration: 300 },
      memory: { userMoved: false, last: pick },
    });
  });

  it("does not mutate the memory, event, or view it is given", () => {
    const points: LngLat[] = [
      [121, 25],
      [120.5, 24.8],
    ];
    const givenView: CameraView = { points, zoom: 9 };
    const givenMemory: CameraMemory = {
      userMoved: false,
      last: {
        kind: "fit",
        bounds: [120, 24, 122, 26],
        maxZoom: 14,
        extraTop: 0,
        duration: 800,
      },
    };
    const bounds: Bounds = [119, 22, 123, 27];
    const events: CameraEvent[] = [
      { type: "result-ready", bounds },
      { type: "point-added", source: "search" },
      { type: "point-added", source: "map" },
      { type: "point-added", source: "drag" },
      { type: "tab-switched" },
      { type: "compute-started" },
      { type: "viewport-resized" },
      { type: "user-moved-map" },
    ];
    const memoryBefore = structuredClone(givenMemory);
    const viewBefore = structuredClone(givenView);
    const boundsBefore = structuredClone(bounds);

    for (const event of events) planCamera(givenMemory, event, givenView);
    boundsOf(points);

    expect(givenMemory).toEqual(memoryBefore);
    expect(givenView).toEqual(viewBefore);
    expect(points).toEqual([
      [121, 25],
      [120.5, 24.8],
    ]);
    expect(bounds).toEqual(boundsBefore);
  });
});

describe("room-entered", () => {
  it("fits everyone in the room in 600 ms, no closer than zoom 14, even after the user panned", () => {
    const points: LngLat[] = [
      [121.5, 25.0],
      [121.6, 25.1],
    ];
    const { move } = planCamera(occupied, { type: "room-entered" }, { points, zoom: 8 });
    expect(move).toEqual({
      kind: "fit",
      bounds: [121.5, 25.0, 121.6, 25.1],
      maxZoom: POINTS_MAX_ZOOM,
      extraTop: 0,
      duration: ROOM_FIT_DURATION_MS,
    });
    expect(POINTS_MAX_ZOOM).toBe(14);
    expect(ROOM_FIT_DURATION_MS).toBe(600);
  });

  it("centres on the only person in the room", () => {
    const { move } = planCamera(INITIAL_CAMERA_MEMORY, { type: "room-entered" }, view);
    expect(move).toEqual(expect.objectContaining({ kind: "center", center: [121.5, 25], duration: ROOM_FIT_DURATION_MS }));
  });
});
