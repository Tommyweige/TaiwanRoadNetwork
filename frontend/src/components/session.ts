import type { Objective, RouteOk } from "../types/api";
import { fixedCheckPoints, meetingCheckPoints, routeCheckPoints, type Checks } from "./checks";
import { isDestinationId, type Destination } from "./destination";
import { addFriend, moveFriend, removeFriend, renameFriend, type Friend } from "./friends";
import {
  EMPTY_ENDPOINTS,
  moveEndpoint,
  placeEndpoint,
  replaceTarget,
  setEndpoint,
  swapEndpoints,
  type Endpoints,
} from "./route";
import { placeFriendName } from "./search";

export type Mode = "meeting" | "route" | "fixed";

export interface ObjectiveSummary {
  objective: Objective;
  total_distance_m: number;
  max_distance_m: number;
}

/** Result slot shared by all tabs. R is the run type (App uses MapRun); kept generic so this module stays free of map code. */
export interface RunSlot<R> {
  run: R | null;
  routeResult: RouteOk | null; // route tab only; null elsewhere
  error: string | null;
  notice: string | null;
  solving: boolean;
  /** Token of the request in flight; 0 = none. A response is accepted only if its token equals this. */
  token: number;
  /** True when the points changed after the current run was computed. Only meaningful when run !== null. */
  stale: boolean;
  /** A map click waiting for confirmation (only created while run !== null). */
  pending: { lng: number; lat: number } | null;
  /** Accepted snap checks. Only checkDone writes this; a moved point simply stops matching. */
  checks: Checks;
  /** Token of the snap check in flight; 0 = none. checkDone applies only when its token equals this. */
  checkToken: number;
}

export interface MeetingTab<R> extends RunSlot<R> {
  friends: Friend[];
  objective: Objective;
  /** Summary of the result under the previous objective, shown for comparison after switching. */
  previous: ObjectiveSummary | null;
  /** Last removed friend and the index it had, for undo. */
  lastRemoved: { friend: Friend; index: number } | null;
}

export interface RouteTab<R> extends RunSlot<R> {
  endpoints: Endpoints;
}

export interface FixedTab<R> extends RunSlot<R> {
  destination: Destination;
  friends: Friend[];
  /** Last removed friend and the index it had, for undo. */
  lastRemoved: { friend: Friend; index: number } | null;
}

/** Shared map room. `soloFriends` is restored when the user leaves. Null when not in a room. */
export interface RoomState {
  code: string | null;
  selfId: string | null;
  soloFriends: Friend[] | null;
}

export const EMPTY_ROOM: RoomState = { code: null, selfId: null, soloFriends: null };

export const ROOM_OWN_PIN_MESSAGE = "在房間裡只能移動自己的朋友";

export interface Session<R> {
  mode: Mode;
  meeting: MeetingTab<R>;
  route: RouteTab<R>;
  fixed: FixedTab<R>;
  room: RoomState;
}

export type SessionAction<R> =
  | { type: "setMode"; mode: Mode }
  | { type: "addFriend"; lng: number; lat: number; name?: string; direct?: boolean }
  | { type: "moveFriend"; id: string; lng: number; lat: number }
  | { type: "removeFriend"; tab: "meeting" | "fixed"; id: string }
  | { type: "undoRemove"; tab: "meeting" | "fixed" }
  | { type: "dismissUndo"; tab: "meeting" | "fixed" }
  | { type: "renameFriend"; tab: "meeting" | "fixed"; id: string; name: string }
  | { type: "setObjective"; objective: Objective; summary?: { total_distance_m: number; max_distance_m: number } }
  | { type: "placeEndpoint"; lng: number; lat: number; name?: string; direct?: boolean; end?: "source" | "target" }
  | { type: "moveEndpoint"; id: string; lng: number; lat: number }
  | { type: "swapEndpoints" }
  | { type: "clearEndpoints" }
  | { type: "fixedClick"; lng: number; lat: number; name?: string; direct?: boolean; as?: "destination" | "person" }
  | { type: "moveFixed"; id: string; lng: number; lat: number }
  | { type: "resetDestination" }
  | { type: "confirmPending" }
  | { type: "cancelPending" }
  | { type: "runStarted"; tab: Mode; token: number }
  | { type: "runSucceeded"; tab: Mode; token: number; run: R; routeResult?: RouteOk | null }
  | { type: "runFailed"; tab: Mode; token: number; error: string }
  | { type: "runSettled"; tab: Mode; token: number }
  | { type: "checkStarted"; tab: Mode; token: number }
  | { type: "checkDone"; tab: Mode; token: number; checks: Checks }
  | { type: "roomEntered"; code: string; selfId: string; friends: Friend[] }
  | { type: "roomFriends"; friends: Friend[] }
  | { type: "roomLeft" };

function emptySlot<R>(): RunSlot<R> {
  return {
    run: null,
    routeResult: null,
    error: null,
    notice: null,
    solving: false,
    token: 0,
    stale: false,
    pending: null,
    checks: {},
    checkToken: 0,
  };
}

export function initialSession<R>(): Session<R> {
  return {
    mode: "meeting",
    meeting: { ...emptySlot(), friends: [], objective: "min_sum", previous: null, lastRemoved: null },
    route: { ...emptySlot(), endpoints: EMPTY_ENDPOINTS },
    fixed: { ...emptySlot(), destination: null, friends: [], lastRemoved: null },
    room: EMPTY_ROOM,
  };
}

/**
 * Incoming room list, keeping this browser's own name and position.
 * The room program does not echo your own drag, so a broadcast can be older than the pin you are holding.
 */
function applyRoomFriends(current: Friend[], incoming: Friend[], selfId: string): Friend[] {
  const self = current.find((friend) => friend.id === selfId);
  if (self === undefined) return incoming;
  return incoming.map((friend) =>
    friend.id === selfId ? { ...friend, name: self.name, lng: self.lng, lat: self.lat } : friend,
  );
}

function sameFriends(left: Friend[], right: Friend[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((friend, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      friend.id === other.id &&
      friend.slot === other.slot &&
      friend.name === other.name &&
      friend.color === other.color &&
      friend.lng === other.lng &&
      friend.lat === other.lat
    );
  });
}

/** Drop the meeting run when the set of friends is replaced by a room, or restored after leaving. */
function swapMeetingFriends<R>(meeting: MeetingTab<R>, friends: Friend[]): MeetingTab<R> {
  return {
    ...invalidate(meeting),
    friends,
    notice: null,
    lastRemoved: null,
    previous: null,
    stale: false,
    pending: null,
    checks: {},
    checkToken: 0,
  };
}

/** Drop the result of this tab only. Notice and the tab's points stay. */
function invalidate<R, T extends RunSlot<R>>(slot: T): T {
  return { ...slot, token: 0, run: null, routeResult: null, error: null, solving: false };
}

/** A point edit. Keep a finished run and mark it stale; drop an in-flight or empty one. */
function edited<R, T extends RunSlot<R>>(slot: T): T {
  if (slot.run !== null && !slot.solving) {
    return { ...slot, stale: true, error: null, pending: null };
  }
  return { ...invalidate(slot), stale: false, pending: null };
}

function editMeeting<R>(meeting: MeetingTab<R>, fields: Partial<MeetingTab<R>>): MeetingTab<R> {
  return { ...edited(meeting), ...fields, previous: null };
}

function editFixed<R>(fixed: FixedTab<R>, fields: Partial<FixedTab<R>>): FixedTab<R> {
  return { ...edited(fixed), ...fields };
}

function editRoute<R>(route: RouteTab<R>, fields: Partial<RouteTab<R>>): RouteTab<R> {
  return { ...edited(route), ...fields };
}

/** addFriend, then placeFriendName when a search pick supplied a name. */
function friendsAfterAdd(
  friends: Friend[],
  lng: number,
  lat: number,
  name: string | undefined,
): { ok: true; friends: Friend[] } | { ok: false; message: string } {
  const added = addFriend(friends, lng, lat);
  if (!added.ok || !name) return added;
  const oldIds = new Set(friends.map((f) => f.id));
  const created = added.friends.find((f) => !oldIds.has(f.id));
  if (!created) return added;
  return { ok: true, friends: renameFriend(added.friends, created.id, placeFriendName(name)) };
}

function taken(friends: Friend[], id: string): { friend: Friend; index: number } | null {
  const index = friends.findIndex((f) => f.id === id);
  const friend = friends[index];
  if (index < 0 || friend === undefined) return null;
  return { friend, index };
}

function insertFriend(friends: Friend[], index: number, friend: Friend): Friend[] {
  const at = Math.min(index, friends.length);
  return [...friends.slice(0, at), friend, ...friends.slice(at)];
}

function pointIds<R>(s: Session<R>, tab: Mode): Set<string> {
  if (tab === "meeting") return new Set(meetingCheckPoints(s.meeting.friends).map((p) => p.id));
  if (tab === "route") return new Set(routeCheckPoints(s.route.endpoints).map((p) => p.id));
  return new Set(fixedCheckPoints(s.fixed.destination, s.fixed.friends).map((p) => p.id));
}

function patch<R>(s: Session<R>, tab: Mode, fields: Partial<RunSlot<R>>): Session<R> {
  if (tab === "meeting") return { ...s, meeting: { ...s.meeting, ...fields } };
  if (tab === "route") return { ...s, route: { ...s.route, ...fields } };
  return { ...s, fixed: { ...s.fixed, ...fields } };
}

/** While a result is showing, a map click waits. Null means the click should apply now. */
function holdClick<R>(s: Session<R>, tab: Mode, lng: number, lat: number): Session<R> | null {
  if (s[tab].run === null) return null;
  return patch(s, tab, { pending: { lng, lat } });
}

export function sessionReducer<R>(s: Session<R>, a: SessionAction<R>): Session<R> {
  switch (a.type) {
    case "setMode": {
      if (a.mode === s.mode) return s;
      if (s[s.mode].pending === null) return { ...s, mode: a.mode };
      return { ...patch(s, s.mode, { pending: null }), mode: a.mode };
    }

    case "addFriend": {
      if (s.room.selfId !== null) {
        if (s.meeting.notice === ROOM_OWN_PIN_MESSAGE) return s;
        return { ...s, meeting: { ...s.meeting, notice: ROOM_OWN_PIN_MESSAGE } };
      }
      if (a.direct !== true) {
        const held = holdClick(s, "meeting", a.lng, a.lat);
        if (held) return held;
      }
      const added = friendsAfterAdd(s.meeting.friends, a.lng, a.lat, a.name);
      if (!added.ok) return { ...s, meeting: { ...s.meeting, notice: added.message } };
      return {
        ...s,
        meeting: editMeeting(s.meeting, { friends: added.friends, notice: null, lastRemoved: null }),
      };
    }

    case "moveFriend":
      if (s.room.selfId !== null && a.id !== s.room.selfId) return s;
      return {
        ...s,
        meeting: editMeeting(s.meeting, { friends: moveFriend(s.meeting.friends, a.id, a.lng, a.lat) }),
      };

    case "removeFriend": {
      if (a.tab === "meeting" && s.room.selfId !== null) return s;
      const picked = taken(s[a.tab].friends, a.id);
      if (picked === null) return s;
      const friends = removeFriend(s[a.tab].friends, a.id);
      const lastRemoved = { friend: picked.friend, index: picked.index };
      if (a.tab === "meeting") {
        return { ...s, meeting: editMeeting(s.meeting, { friends, notice: null, lastRemoved }) };
      }
      return { ...s, fixed: editFixed(s.fixed, { friends, notice: null, lastRemoved }) };
    }

    case "undoRemove": {
      if (a.tab === "meeting" && s.room.selfId !== null) return s;
      const last = s[a.tab].lastRemoved;
      if (last === null) return s;
      const friends = insertFriend(s[a.tab].friends, last.index, last.friend);
      if (a.tab === "meeting") {
        return { ...s, meeting: editMeeting(s.meeting, { friends, lastRemoved: null }) };
      }
      return { ...s, fixed: editFixed(s.fixed, { friends, lastRemoved: null }) };
    }

    case "dismissUndo": {
      if (s[a.tab].lastRemoved === null) return s;
      if (a.tab === "meeting") return { ...s, meeting: { ...s.meeting, lastRemoved: null } };
      return { ...s, fixed: { ...s.fixed, lastRemoved: null } };
    }

    case "renameFriend": {
      if (a.tab === "meeting" && s.room.selfId !== null && a.id !== s.room.selfId) return s;
      if (a.tab === "meeting") {
        return {
          ...s,
          meeting: { ...s.meeting, friends: renameFriend(s.meeting.friends, a.id, a.name) },
        };
      }
      return {
        ...s,
        fixed: { ...s.fixed, friends: renameFriend(s.fixed.friends, a.id, a.name) },
      };
    }

    case "setObjective": {
      if (a.objective === s.meeting.objective) return s;
      const meeting = s.meeting;
      const previous: ObjectiveSummary | null =
        a.summary !== undefined && meeting.run !== null && !meeting.stale
          ? { objective: meeting.objective, ...a.summary }
          : null;
      return { ...s, meeting: { ...invalidate(meeting), objective: a.objective, previous } };
    }

    case "placeEndpoint": {
      if (a.direct !== true) {
        const held = holdClick(s, "route", a.lng, a.lat);
        if (held) return held;
      }
      const endpoints = s.route.endpoints;
      if (a.end === "source" || a.end === "target") {
        return {
          ...s,
          route: editRoute(s.route, {
            endpoints: setEndpoint(endpoints, a.end, a.lng, a.lat, a.name),
            notice: null,
          }),
        };
      }
      if (a.direct === true && endpoints.source !== null && endpoints.target !== null) {
        return {
          ...s,
          route: editRoute(s.route, {
            endpoints: replaceTarget(endpoints, a.lng, a.lat, a.name),
            notice: null,
          }),
        };
      }
      const placed = placeEndpoint(endpoints, a.lng, a.lat, a.name);
      if (!placed.ok) return { ...s, route: { ...s.route, notice: placed.message } };
      return { ...s, route: editRoute(s.route, { endpoints: placed.endpoints, notice: null }) };
    }

    case "moveEndpoint":
      return {
        ...s,
        route: editRoute(s.route, { endpoints: moveEndpoint(s.route.endpoints, a.id, a.lng, a.lat) }),
      };

    case "swapEndpoints": {
      const { source, target } = s.route.endpoints;
      if (source === null || target === null) return s;
      return { ...s, route: editRoute(s.route, { endpoints: swapEndpoints(s.route.endpoints) }) };
    }

    case "clearEndpoints":
      return { ...s, route: editRoute(s.route, { endpoints: EMPTY_ENDPOINTS, notice: null }) };

    case "fixedClick": {
      if (a.direct !== true) {
        const held = holdClick(s, "fixed", a.lng, a.lat);
        if (held) return held;
      }
      if (a.as === "destination" || (a.as === undefined && s.fixed.destination === null)) {
        const destination =
          a.name === undefined ? { lng: a.lng, lat: a.lat } : { lng: a.lng, lat: a.lat, name: a.name };
        return {
          ...s,
          fixed: editFixed(s.fixed, { destination, notice: null }),
        };
      }
      const added = friendsAfterAdd(s.fixed.friends, a.lng, a.lat, a.name);
      if (!added.ok) return { ...s, fixed: { ...s.fixed, notice: added.message } };
      return {
        ...s,
        fixed: editFixed(s.fixed, { friends: added.friends, notice: null, lastRemoved: null }),
      };
    }

    case "moveFixed": {
      if (isDestinationId(a.id)) {
        const name = s.fixed.destination?.name;
        const destination = name === undefined ? { lng: a.lng, lat: a.lat } : { lng: a.lng, lat: a.lat, name };
        return { ...s, fixed: editFixed(s.fixed, { destination }) };
      }
      return {
        ...s,
        fixed: editFixed(s.fixed, { friends: moveFriend(s.fixed.friends, a.id, a.lng, a.lat) }),
      };
    }

    case "resetDestination":
      return { ...s, fixed: editFixed(s.fixed, { destination: null }) };

    case "confirmPending": {
      const tab = s.mode;
      const pending = s[tab].pending;
      if (pending === null) return s;
      const cleared = patch(s, tab, { pending: null });
      if (tab === "meeting") {
        return sessionReducer(cleared, { type: "addFriend", lng: pending.lng, lat: pending.lat, direct: true });
      }
      if (tab === "fixed") {
        return sessionReducer(cleared, { type: "fixedClick", lng: pending.lng, lat: pending.lat, direct: true });
      }
      return sessionReducer(cleared, { type: "placeEndpoint", lng: pending.lng, lat: pending.lat, direct: true });
    }

    case "cancelPending":
      if (s[s.mode].pending === null) return s;
      return patch(s, s.mode, { pending: null });

    case "runStarted": {
      const fields = {
        token: a.token,
        solving: true,
        run: null,
        routeResult: null,
        error: null,
        notice: null,
        pending: null,
        stale: false,
      };
      if (a.tab === "meeting") return { ...s, meeting: { ...s.meeting, ...fields, lastRemoved: null } };
      if (a.tab === "route") return patch(s, "route", fields);
      return { ...s, fixed: { ...s.fixed, ...fields, lastRemoved: null } };
    }

    case "runSucceeded":
      if (s[a.tab].token !== a.token) return s;
      return patch(s, a.tab, { run: a.run, routeResult: a.routeResult ?? null });

    case "runFailed":
      if (s[a.tab].token !== a.token) return s;
      return patch(s, a.tab, { error: a.error });

    case "runSettled":
      if (s[a.tab].token !== a.token) return s;
      return patch(s, a.tab, { solving: false, token: 0 });

    case "checkStarted":
      return patch(s, a.tab, { checkToken: a.token });

    case "roomEntered": {
      const soloFriends = s.room.soloFriends ?? s.meeting.friends;
      return {
        ...s,
        room: { code: a.code, selfId: a.selfId, soloFriends },
        meeting: swapMeetingFriends(s.meeting, a.friends),
      };
    }

    case "roomFriends": {
      if (s.room.selfId === null) return s;
      if (!a.friends.some((friend) => friend.id === s.room.selfId)) {
        return {
          ...s,
          room: EMPTY_ROOM,
          meeting: swapMeetingFriends(s.meeting, s.room.soloFriends ?? []),
        };
      }
      const friends = applyRoomFriends(s.meeting.friends, a.friends, s.room.selfId);
      if (sameFriends(friends, s.meeting.friends)) return s;
      return { ...s, meeting: editMeeting(s.meeting, { friends, lastRemoved: null }) };
    }

    case "roomLeft": {
      if (s.room.selfId === null && s.room.soloFriends === null) return s;
      return {
        ...s,
        room: EMPTY_ROOM,
        meeting: swapMeetingFriends(s.meeting, s.room.soloFriends ?? []),
      };
    }

    case "checkDone": {
      if (s[a.tab].checkToken !== a.token) return s;
      const merged: Checks = { ...s[a.tab].checks, ...a.checks };
      const live = pointIds(s, a.tab);
      const checks: Checks = {};
      for (const id of Object.keys(merged)) {
        if (!live.has(id)) continue;
        const point = merged[id];
        if (point !== undefined) checks[id] = point;
      }
      return patch(s, a.tab, { checks });
    }
  }
}
