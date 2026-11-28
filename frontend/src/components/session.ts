import type { Objective, RouteOk } from "../types/api";
import { isDestinationId, type Destination } from "./destination";
import { addFriend, moveFriend, removeFriend, renameFriend, type Friend } from "./friends";
import { EMPTY_ENDPOINTS, moveEndpoint, placeEndpoint, type Endpoints } from "./route";
import { placeFriendName } from "./search";

export type Mode = "meeting" | "route" | "fixed";

/** Result slot shared by all tabs. R is the run type (App uses MapRun); kept generic so this module stays free of map code. */
export interface RunSlot<R> {
  run: R | null;
  routeResult: RouteOk | null; // route tab only; null elsewhere
  error: string | null;
  notice: string | null;
  solving: boolean;
  /** Token of the request in flight; 0 = none. A response is accepted only if its token equals this. */
  token: number;
}

export interface MeetingTab<R> extends RunSlot<R> {
  friends: Friend[];
  objective: Objective;
}

export interface RouteTab<R> extends RunSlot<R> {
  endpoints: Endpoints;
}

export interface FixedTab<R> extends RunSlot<R> {
  destination: Destination;
  friends: Friend[];
}

export interface Session<R> {
  mode: Mode;
  meeting: MeetingTab<R>;
  route: RouteTab<R>;
  fixed: FixedTab<R>;
}

export type SessionAction<R> =
  | { type: "setMode"; mode: Mode }
  | { type: "addFriend"; lng: number; lat: number; name?: string }
  | { type: "moveFriend"; id: string; lng: number; lat: number }
  | { type: "removeFriend"; tab: "meeting" | "fixed"; id: string }
  | { type: "renameFriend"; tab: "meeting" | "fixed"; id: string; name: string }
  | { type: "setObjective"; objective: Objective }
  | { type: "placeEndpoint"; lng: number; lat: number }
  | { type: "moveEndpoint"; id: string; lng: number; lat: number }
  | { type: "clearEndpoints" }
  | { type: "fixedClick"; lng: number; lat: number; name?: string }
  | { type: "moveFixed"; id: string; lng: number; lat: number }
  | { type: "resetDestination" }
  | { type: "runStarted"; tab: Mode; token: number }
  | { type: "runSucceeded"; tab: Mode; token: number; run: R; routeResult?: RouteOk | null }
  | { type: "runFailed"; tab: Mode; token: number; error: string }
  | { type: "runSettled"; tab: Mode; token: number };

function emptySlot<R>(): RunSlot<R> {
  return { run: null, routeResult: null, error: null, notice: null, solving: false, token: 0 };
}

export function initialSession<R>(): Session<R> {
  return {
    mode: "meeting",
    meeting: { ...emptySlot(), friends: [], objective: "min_sum" },
    route: { ...emptySlot(), endpoints: EMPTY_ENDPOINTS },
    fixed: { ...emptySlot(), destination: null, friends: [] },
  };
}

/** Drop the result of this tab only. Notice and the tab's points stay. */
function invalidate<R, T extends RunSlot<R>>(slot: T): T {
  return { ...slot, token: 0, run: null, routeResult: null, error: null, solving: false };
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

function patch<R>(s: Session<R>, tab: Mode, fields: Partial<RunSlot<R>>): Session<R> {
  if (tab === "meeting") return { ...s, meeting: { ...s.meeting, ...fields } };
  if (tab === "route") return { ...s, route: { ...s.route, ...fields } };
  return { ...s, fixed: { ...s.fixed, ...fields } };
}

export function sessionReducer<R>(s: Session<R>, a: SessionAction<R>): Session<R> {
  switch (a.type) {
    case "setMode":
      if (a.mode === s.mode) return s;
      return { ...s, mode: a.mode };

    case "addFriend": {
      const added = friendsAfterAdd(s.meeting.friends, a.lng, a.lat, a.name);
      if (!added.ok) return { ...s, meeting: { ...s.meeting, notice: added.message } };
      return { ...s, meeting: { ...invalidate(s.meeting), friends: added.friends, notice: null } };
    }

    case "moveFriend":
      return {
        ...s,
        meeting: {
          ...invalidate(s.meeting),
          friends: moveFriend(s.meeting.friends, a.id, a.lng, a.lat),
        },
      };

    case "removeFriend": {
      if (a.tab === "meeting") {
        return {
          ...s,
          meeting: {
            ...invalidate(s.meeting),
            friends: removeFriend(s.meeting.friends, a.id),
            notice: null,
          },
        };
      }
      return {
        ...s,
        fixed: {
          ...invalidate(s.fixed),
          friends: removeFriend(s.fixed.friends, a.id),
          notice: null,
        },
      };
    }

    case "renameFriend": {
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

    case "setObjective":
      if (a.objective === s.meeting.objective) return s;
      return { ...s, meeting: { ...invalidate(s.meeting), objective: a.objective } };

    case "placeEndpoint": {
      const placed = placeEndpoint(s.route.endpoints, a.lng, a.lat);
      if (!placed.ok) return { ...s, route: { ...s.route, notice: placed.message } };
      return { ...s, route: { ...invalidate(s.route), endpoints: placed.endpoints, notice: null } };
    }

    case "moveEndpoint":
      return {
        ...s,
        route: {
          ...invalidate(s.route),
          endpoints: moveEndpoint(s.route.endpoints, a.id, a.lng, a.lat),
        },
      };

    case "clearEndpoints":
      return { ...s, route: { ...invalidate(s.route), endpoints: EMPTY_ENDPOINTS, notice: null } };

    case "fixedClick": {
      if (s.fixed.destination === null) {
        return {
          ...s,
          fixed: { ...invalidate(s.fixed), destination: { lng: a.lng, lat: a.lat }, notice: null },
        };
      }
      const added = friendsAfterAdd(s.fixed.friends, a.lng, a.lat, a.name);
      if (!added.ok) return { ...s, fixed: { ...s.fixed, notice: added.message } };
      return { ...s, fixed: { ...invalidate(s.fixed), friends: added.friends, notice: null } };
    }

    case "moveFixed": {
      if (isDestinationId(a.id)) {
        return { ...s, fixed: { ...invalidate(s.fixed), destination: { lng: a.lng, lat: a.lat } } };
      }
      return {
        ...s,
        fixed: {
          ...invalidate(s.fixed),
          friends: moveFriend(s.fixed.friends, a.id, a.lng, a.lat),
        },
      };
    }

    case "resetDestination":
      return { ...s, fixed: { ...invalidate(s.fixed), destination: null } };

    case "runStarted":
      return patch(s, a.tab, {
        token: a.token,
        solving: true,
        run: null,
        routeResult: null,
        error: null,
        notice: null,
      });

    case "runSucceeded":
      if (s[a.tab].token !== a.token) return s;
      return patch(s, a.tab, { run: a.run, routeResult: a.routeResult ?? null });

    case "runFailed":
      if (s[a.tab].token !== a.token) return s;
      return patch(s, a.tab, { error: a.error });

    case "runSettled":
      if (s[a.tab].token !== a.token) return s;
      return patch(s, a.tab, { solving: false, token: 0 });
  }
}
