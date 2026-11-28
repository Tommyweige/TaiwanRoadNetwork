import { describe, expect, it } from "vitest";
import { DESTINATION_ID } from "./destination";
import { SOURCE_ID } from "./route";
import { initialSession, sessionReducer, type Mode, type Session } from "./session";
import type { RouteOk } from "../types/api";

/** Stand-in for MapRun. The reducer never reads it. */
type Run = { id: string };

const MEETING_RUN: Run = { id: "meeting-run" };
const ROUTE_RUN: Run = { id: "route-run" };
const FIXED_RUN: Run = { id: "fixed-run" };

const ROUTE_RESULT: RouteOk = {
  status: "ok",
  run_id: "route-1",
  kind: "route",
  region_bbox: [121, 24, 122, 26],
  source: { snapped_lon: 121.5, snapped_lat: 25, snap_distance_m: 1 },
  target: { snapped_lon: 121.6, snapped_lat: 25.1, snap_distance_m: 2 },
  distance_m: 1000,
  path: [
    [121.5, 25],
    [121.6, 25.1],
  ],
  visited_nodes: 3,
  explored_edges: 2,
  execution_time_ms: 4,
  notes: [],
};

function succeed(
  s: Session<Run>,
  tab: Mode,
  token: number,
  run: Run,
  routeResult?: RouteOk,
): Session<Run> {
  const started = sessionReducer(s, { type: "runStarted", tab, token });
  return sessionReducer(started, { type: "runSucceeded", tab, token, run, routeResult });
}

/** Every tab has its own points, an accepted run, and an error. Tokens are still the in-flight ones. */
function loaded(): Session<Run> {
  let s = initialSession<Run>();
  s = sessionReducer(s, { type: "addFriend", lng: 121.5, lat: 25 });
  s = sessionReducer(s, { type: "setObjective", objective: "minimax" });
  s = sessionReducer(s, { type: "placeEndpoint", lng: 121.1, lat: 24.9 });
  s = sessionReducer(s, { type: "fixedClick", lng: 121.7, lat: 25.2 });
  s = sessionReducer(s, { type: "fixedClick", lng: 121.8, lat: 25.3, name: "小美" });
  s = succeed(s, "meeting", 1, MEETING_RUN);
  s = succeed(s, "route", 2, ROUTE_RUN, ROUTE_RESULT);
  s = succeed(s, "fixed", 3, FIXED_RUN);
  s = sessionReducer(s, { type: "runFailed", tab: "meeting", token: 1, error: "集合失敗" });
  s = sessionReducer(s, { type: "runFailed", tab: "route", token: 2, error: "路線失敗" });
  s = sessionReducer(s, { type: "runFailed", tab: "fixed", token: 3, error: "目的地失敗" });
  return s;
}

function expectInvalidated(slot: { token: number; run: Run | null; routeResult: RouteOk | null; error: string | null; solving: boolean }) {
  expect(slot.token).toBe(0);
  expect(slot.run).toBeNull();
  expect(slot.routeResult).toBeNull();
  expect(slot.error).toBeNull();
  expect(slot.solving).toBe(false);
}

describe("setMode", () => {
  it("keeps every tab's points, run, routeResult and error", () => {
    const before = loaded();
    const next = sessionReducer(before, { type: "setMode", mode: "route" });

    expect(next.mode).toBe("route");
    expect(next.meeting).toBe(before.meeting);
    expect(next.route).toBe(before.route);
    expect(next.fixed).toBe(before.fixed);

    expect(next.meeting.friends.map((f) => f.name)).toEqual(["朋友A"]);
    expect(next.meeting.objective).toBe("minimax");
    expect(next.meeting.run).toBe(MEETING_RUN);
    expect(next.meeting.error).toBe("集合失敗");

    expect(next.route.endpoints).toEqual({ source: { lng: 121.1, lat: 24.9 }, target: null });
    expect(next.route.run).toBe(ROUTE_RUN);
    expect(next.route.routeResult).toBe(ROUTE_RESULT);
    expect(next.route.error).toBe("路線失敗");

    expect(next.fixed.destination).toEqual({ lng: 121.7, lat: 25.2 });
    expect(next.fixed.friends.map((f) => f.name)).toEqual(["小美"]);
    expect(next.fixed.run).toBe(FIXED_RUN);
    expect(next.fixed.error).toBe("目的地失敗");
  });
});

describe("input changes", () => {
  const cases: {
    label: string;
    tab: Mode;
    apply: (s: Session<Run>) => Session<Run>;
    expectTab: (next: Session<Run>, prev: Session<Run>) => void;
  }[] = [
    {
      label: "addFriend",
      tab: "meeting",
      apply: (s) => sessionReducer(s, { type: "addFriend", lng: 122, lat: 26 }),
      expectTab: (next, prev) => {
        expect(next.meeting.friends).toHaveLength(prev.meeting.friends.length + 1);
        expect(next.meeting.objective).toBe("minimax");
        expect(next.meeting.notice).toBeNull();
      },
    },
    {
      label: "moveFriend",
      tab: "meeting",
      apply: (s) =>
        sessionReducer(s, { type: "moveFriend", id: s.meeting.friends[0]!.id, lng: 120, lat: 23 }),
      expectTab: (next) => {
        expect(next.meeting.friends[0]).toMatchObject({ lng: 120, lat: 23 });
        expect(next.meeting.objective).toBe("minimax");
      },
    },
    {
      label: "removeFriend on meeting",
      tab: "meeting",
      apply: (s) =>
        sessionReducer(s, { type: "removeFriend", tab: "meeting", id: s.meeting.friends[0]!.id }),
      expectTab: (next) => {
        expect(next.meeting.friends).toEqual([]);
        expect(next.meeting.notice).toBeNull();
        expect(next.meeting.objective).toBe("minimax");
      },
    },
    {
      label: "setObjective",
      tab: "meeting",
      apply: (s) => sessionReducer(s, { type: "setObjective", objective: "min_sum" }),
      expectTab: (next, prev) => {
        expect(next.meeting.objective).toBe("min_sum");
        expect(next.meeting.friends).toBe(prev.meeting.friends);
      },
    },
    {
      label: "placeEndpoint",
      tab: "route",
      apply: (s) => sessionReducer(s, { type: "placeEndpoint", lng: 121.2, lat: 25 }),
      expectTab: (next) => {
        expect(next.route.endpoints.target).toEqual({ lng: 121.2, lat: 25 });
        expect(next.route.notice).toBeNull();
      },
    },
    {
      label: "moveEndpoint",
      tab: "route",
      apply: (s) => sessionReducer(s, { type: "moveEndpoint", id: SOURCE_ID, lng: 120.2, lat: 23.2 }),
      expectTab: (next) => {
        expect(next.route.endpoints.source).toEqual({ lng: 120.2, lat: 23.2 });
      },
    },
    {
      label: "clearEndpoints",
      tab: "route",
      apply: (s) => sessionReducer(s, { type: "clearEndpoints" }),
      expectTab: (next) => {
        expect(next.route.endpoints).toEqual({ source: null, target: null });
        expect(next.route.notice).toBeNull();
      },
    },
    {
      label: "fixedClick",
      tab: "fixed",
      apply: (s) => sessionReducer(s, { type: "fixedClick", lng: 122.2, lat: 26.2 }),
      expectTab: (next, prev) => {
        expect(next.fixed.destination).toEqual(prev.fixed.destination);
        expect(next.fixed.friends).toHaveLength(prev.fixed.friends.length + 1);
      },
    },
    {
      label: "moveFixed",
      tab: "fixed",
      apply: (s) => sessionReducer(s, { type: "moveFixed", id: DESTINATION_ID, lng: 122.4, lat: 24.4 }),
      expectTab: (next, prev) => {
        expect(next.fixed.destination).toEqual({ lng: 122.4, lat: 24.4 });
        expect(next.fixed.friends).toBe(prev.fixed.friends);
      },
    },
    {
      label: "resetDestination",
      tab: "fixed",
      apply: (s) => sessionReducer(s, { type: "resetDestination" }),
      expectTab: (next, prev) => {
        expect(next.fixed.destination).toBeNull();
        expect(next.fixed.friends).toBe(prev.fixed.friends);
      },
    },
    {
      label: "removeFriend on fixed",
      tab: "fixed",
      apply: (s) =>
        sessionReducer(s, { type: "removeFriend", tab: "fixed", id: s.fixed.friends[0]!.id }),
      expectTab: (next, prev) => {
        expect(next.fixed.friends).toEqual([]);
        expect(next.fixed.notice).toBeNull();
        expect(next.fixed.destination).toEqual(prev.fixed.destination);
      },
    },
  ];

  it.each(cases)("$label invalidates only that tab", ({ tab, apply, expectTab }) => {
    const before = loaded();
    const next = apply(before);
    expectInvalidated(next[tab]);
    expectTab(next, before);
    for (const other of (["meeting", "route", "fixed"] as const).filter((t) => t !== tab)) {
      expect(next[other]).toBe(before[other]);
    }
  });

  it("rename keeps the run and the in-flight token", () => {
    const before = loaded();
    const meeting = sessionReducer(before, {
      type: "renameFriend",
      tab: "meeting",
      id: before.meeting.friends[0]!.id,
      name: "阿明",
    });
    expect(meeting.meeting.friends[0]!.name).toBe("阿明");
    expect(meeting.meeting.run).toBe(MEETING_RUN);
    expect(meeting.meeting.token).toBe(before.meeting.token);
    expect(meeting.meeting.solving).toBe(true);
    expect(meeting.meeting.error).toBe("集合失敗");
    expect(meeting.route).toBe(before.route);
    expect(meeting.fixed).toBe(before.fixed);

    const fixed = sessionReducer(before, {
      type: "renameFriend",
      tab: "fixed",
      id: before.fixed.friends[0]!.id,
      name: "阿華",
    });
    expect(fixed.fixed.friends[0]!.name).toBe("阿華");
    expect(fixed.fixed.run).toBe(FIXED_RUN);
    expect(fixed.fixed.token).toBe(before.fixed.token);
    expect(fixed.meeting).toBe(before.meeting);
    expect(fixed.route).toBe(before.route);
  });

  it("setObjective with the same objective changes nothing", () => {
    const before = loaded();
    expect(sessionReducer(before, { type: "setObjective", objective: "minimax" })).toBe(before);
  });

  it("removeFriend and clearEndpoints clear a notice", () => {
    let meeting = initialSession<Run>();
    for (let i = 0; i < 10; i++) meeting = sessionReducer(meeting, { type: "addFriend", lng: 121 + i * 0.01, lat: 25 });
    meeting = succeed(meeting, "meeting", 4, MEETING_RUN);
    meeting = sessionReducer(meeting, { type: "addFriend", lng: 130, lat: 20 });
    expect(meeting.meeting.notice).toBe("最多 10 位朋友");
    const removed = sessionReducer(meeting, {
      type: "removeFriend",
      tab: "meeting",
      id: meeting.meeting.friends[0]!.id,
    });
    expect(removed.meeting.notice).toBeNull();
    expect(removed.meeting.friends).toHaveLength(9);
    expectInvalidated(removed.meeting);

    let route = initialSession<Run>();
    route = sessionReducer(route, { type: "placeEndpoint", lng: 121, lat: 25 });
    route = sessionReducer(route, { type: "placeEndpoint", lng: 122, lat: 26 });
    route = succeed(route, "route", 5, ROUTE_RUN, ROUTE_RESULT);
    route = sessionReducer(route, { type: "placeEndpoint", lng: 123, lat: 27 });
    expect(route.route.notice).toBe("起點和終點都放好了；要換位置請拖曳標記，或按「清除」");
    const cleared = sessionReducer(route, { type: "clearEndpoints" });
    expect(cleared.route.notice).toBeNull();
    expect(cleared.route.endpoints).toEqual({ source: null, target: null });
    expectInvalidated(cleared.route);
  });
});

describe("addFriend", () => {
  it("at 10 friends sets notice and leaves friends and the run unchanged", () => {
    let s = initialSession<Run>();
    for (let i = 0; i < 10; i++) s = sessionReducer(s, { type: "addFriend", lng: 121 + i * 0.01, lat: 25 });
    s = succeed(s, "meeting", 6, MEETING_RUN);
    const next = sessionReducer(s, { type: "addFriend", lng: 130, lat: 20, name: "多的一位" });
    expect(next.meeting.notice).toBe("最多 10 位朋友");
    expect(next.meeting.friends).toBe(s.meeting.friends);
    expect(next.meeting.friends).toHaveLength(10);
    expect(next.meeting.run).toBe(MEETING_RUN);
    expect(next.meeting.token).toBe(6);
    expect(next.meeting.solving).toBe(true);
    expect(next.route).toBe(s.route);
    expect(next.fixed).toBe(s.fixed);
  });

  it("renames the added friend with the search place name, trimmed to 20 characters", () => {
    const next = sessionReducer(initialSession<Run>(), {
      type: "addFriend",
      lng: 121.5,
      lat: 25.04,
      name: "一二三四五六七八九十一二三四五六七八九十溢",
    });
    expect(next.meeting.friends).toHaveLength(1);
    expect(next.meeting.friends[0]!.name).toBe("一二三四五六七八九十一二三四五六七八九十");
    expect(next.meeting.notice).toBeNull();
    expectInvalidated(next.meeting);
  });

  it("placeEndpoint at two endpoints sets notice and changes nothing else", () => {
    let s = initialSession<Run>();
    s = sessionReducer(s, { type: "placeEndpoint", lng: 121, lat: 25 });
    s = sessionReducer(s, { type: "placeEndpoint", lng: 122, lat: 26 });
    s = succeed(s, "route", 8, ROUTE_RUN, ROUTE_RESULT);
    const next = sessionReducer(s, { type: "placeEndpoint", lng: 123, lat: 27 });
    expect(next.route.notice).toBe("起點和終點都放好了；要換位置請拖曳標記，或按「清除」");
    expect(next.route.endpoints).toBe(s.route.endpoints);
    expect(next.route.run).toBe(ROUTE_RUN);
    expect(next.route.routeResult).toBe(ROUTE_RESULT);
    expect(next.route.token).toBe(8);
    expect(next.meeting).toBe(s.meeting);
    expect(next.fixed).toBe(s.fixed);
  });
});

describe("fixedClick", () => {
  it("first click sets the destination and the second adds a named friend", () => {
    const first = sessionReducer(initialSession<Run>(), {
      type: "fixedClick",
      lng: 121.56,
      lat: 25.03,
      name: "不該用在目的地",
    });
    expect(first.fixed.destination).toEqual({ lng: 121.56, lat: 25.03 });
    expect(first.fixed.friends).toEqual([]);
    expect(first.fixed.notice).toBeNull();
    expect(first.meeting.friends).toEqual([]);

    const second = sessionReducer(first, { type: "fixedClick", lng: 121.5, lat: 25, name: "小明" });
    expect(second.fixed.destination).toEqual({ lng: 121.56, lat: 25.03 });
    expect(second.fixed.friends).toHaveLength(1);
    expect(second.fixed.friends[0]!.name).toBe("小明");
    expect(second.fixed.notice).toBeNull();
    expect(second.meeting).toBe(first.meeting);
  });

  it("moveFixed with the destination id moves the destination", () => {
    let s = sessionReducer(initialSession<Run>(), { type: "fixedClick", lng: 121, lat: 25 });
    s = sessionReducer(s, { type: "fixedClick", lng: 121.1, lat: 25.1 });
    s = succeed(s, "fixed", 4, FIXED_RUN);
    const movedDest = sessionReducer(s, { type: "moveFixed", id: DESTINATION_ID, lng: 122, lat: 24 });
    expect(movedDest.fixed.destination).toEqual({ lng: 122, lat: 24 });
    expect(movedDest.fixed.friends).toBe(s.fixed.friends);
    expectInvalidated(movedDest.fixed);
    expect(movedDest.meeting).toBe(s.meeting);
    expect(movedDest.route).toBe(s.route);

    const movedFriend = sessionReducer(s, {
      type: "moveFixed",
      id: s.fixed.friends[0]!.id,
      lng: 120,
      lat: 23,
    });
    expect(movedFriend.fixed.destination).toEqual({ lng: 121, lat: 25 });
    expect(movedFriend.fixed.friends[0]).toMatchObject({ lng: 120, lat: 23 });
    expectInvalidated(movedFriend.fixed);
  });
});

describe("runs", () => {
  it("ignores runSucceeded, runFailed and runSettled with a stale token", () => {
    const current = sessionReducer(initialSession<Run>(), { type: "runStarted", tab: "meeting", token: 2 });
    const staleSuccess = sessionReducer(current, {
      type: "runSucceeded",
      tab: "meeting",
      token: 1,
      run: MEETING_RUN,
    });
    const staleFail = sessionReducer(current, { type: "runFailed", tab: "meeting", token: 1, error: "過期" });
    const staleSettled = sessionReducer(current, { type: "runSettled", tab: "meeting", token: 1 });
    expect(staleSuccess).toBe(current);
    expect(staleFail).toBe(current);
    expect(staleSettled).toBe(current);

    let route = sessionReducer(initialSession<Run>(), { type: "runStarted", tab: "route", token: 5 });
    route = sessionReducer(route, { type: "placeEndpoint", lng: 121, lat: 25 });
    const late = sessionReducer(route, {
      type: "runSucceeded",
      tab: "route",
      token: 5,
      run: ROUTE_RUN,
      routeResult: ROUTE_RESULT,
    });
    expect(late).toBe(route);
    expect(late.route.run).toBeNull();
    expect(late.route.token).toBe(0);
  });

  it("applies runSucceeded, runFailed and runSettled when the token is current", () => {
    let s = sessionReducer(initialSession<Run>(), { type: "runStarted", tab: "fixed", token: 7 });
    expect(s.fixed.solving).toBe(true);
    expect(s.fixed.token).toBe(7);
    expect(s.fixed.run).toBeNull();
    expect(s.fixed.error).toBeNull();
    expect(s.fixed.notice).toBeNull();

    s = sessionReducer(s, { type: "runSucceeded", tab: "fixed", token: 7, run: FIXED_RUN });
    expect(s.fixed.run).toBe(FIXED_RUN);
    expect(s.fixed.routeResult).toBeNull();
    expect(s.fixed.token).toBe(7);
    expect(s.fixed.solving).toBe(true);

    s = sessionReducer(s, { type: "runFailed", tab: "fixed", token: 7, error: "算失敗" });
    expect(s.fixed.error).toBe("算失敗");
    expect(s.fixed.run).toBe(FIXED_RUN);

    s = sessionReducer(s, { type: "runSettled", tab: "fixed", token: 7 });
    expect(s.fixed.solving).toBe(false);
    expect(s.fixed.token).toBe(0);
    expect(s.fixed.run).toBe(FIXED_RUN);
    expect(s.fixed.error).toBe("算失敗");

    const after = sessionReducer(s, { type: "runSucceeded", tab: "fixed", token: 7, run: MEETING_RUN });
    expect(after).toBe(s);
  });

  it("lands a run in the tab that started it after the mode changes", () => {
    let s = sessionReducer(initialSession<Run>(), { type: "addFriend", lng: 121.5, lat: 25 });
    s = sessionReducer(s, { type: "runStarted", tab: "meeting", token: 9 });
    s = sessionReducer(s, { type: "setMode", mode: "fixed" });
    s = sessionReducer(s, {
      type: "runSucceeded",
      tab: "meeting",
      token: 9,
      run: MEETING_RUN,
      routeResult: ROUTE_RESULT,
    });
    s = sessionReducer(s, { type: "runSettled", tab: "meeting", token: 9 });

    expect(s.mode).toBe("fixed");
    expect(s.meeting.run).toBe(MEETING_RUN);
    expect(s.meeting.routeResult).toBe(ROUTE_RESULT);
    expect(s.meeting.solving).toBe(false);
    expect(s.meeting.token).toBe(0);
    expect(s.meeting.friends).toHaveLength(1);
    expect(s.fixed.run).toBeNull();
    expect(s.route.run).toBeNull();
  });
});
