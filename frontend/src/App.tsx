import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Player } from "./animation/player";
import { usePlayer } from "./animation/usePlayer";
import { getApi, type Api } from "./api/client";
import { ApiError, runErrorMessage, solveFailureMessage } from "./api/errors";
import {
  fixedCheckPoints,
  meetingCheckPoints,
  pointWarnings,
  routeCheckPoints,
  searchPlacement,
  toChecks,
  warningSummary,
} from "./components/checks";
import { sheetReducer } from "./components/sheet";
import {
  DESTINATION_ID,
  destinationMarker,
  destinationName,
  fixedSummary,
  toFixedSolveRequest,
} from "./components/destination";
import NearbyPlacesHint from "./components/NearbyPlacesHint";
import { DEFAULT_SPEED, formatKm, speedDurationMs, type Speed } from "./components/format";
import { toFriendInputs, withFriendNames } from "./components/friends";
import {
  SOURCE_ID,
  TARGET_ID,
  endpointMarkers,
  endpointName,
  routeToSolveView,
  toRouteRequest,
} from "./components/route";
import { suggestionCenter, type SearchTarget } from "./components/search";
import { useRoom } from "./rooms/useRoom";
import { onTaiwanIsland } from "./map/island";
import { initialSession, sessionReducer, type Mode } from "./components/session";
import DesktopChrome from "./chrome/DesktopChrome";
import PhoneChrome from "./chrome/PhoneChrome";
import { fitPadding } from "./chrome/fitPadding";
import { graphStatusText, type ChromeModel } from "./chrome/model";
import { prepareRun } from "./map/layers";
import MapView, { type CameraRequest, type MapRun } from "./map/MapView";
import { scrollBehavior } from "./map/motion";
import { selectedPointLabel } from "./map/pointLabel";
import { meetingTitle } from "./map/routeGeometry";
import type { GraphStatus, MetroRoute, Objective, RouteOk, SnapCheckResult, SolveOk, ViewBox } from "./types/api";
import "./styles.css";

function objectiveLabel(objective: Objective): string {
  return objective === "min_sum" ? "總距離最短" : "最遠那位最短";
}

const PHONE_QUERY = "(max-width: 767px)";

function matchesPhone(): boolean {
  return typeof window !== "undefined" && window.matchMedia(PHONE_QUERY).matches;
}

/** True while the viewport is phone-sized; follows resizes and rotations. */
function useIsPhone(): boolean {
  const [isPhone, setIsPhone] = useState(matchesPhone);
  useEffect(() => {
    const mql = window.matchMedia(PHONE_QUERY);
    const onChange = () => setIsPhone(mql.matches);
    onChange();
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return isPhone;
}

export default function App() {
  const isPhone = useIsPhone();
  const [sheetSize, dispatchSheet] = useReducer(sheetReducer, "half");
  const [layersHost, setLayersHost] = useState<HTMLElement | null>(null);
  const [session, dispatch] = useReducer(sessionReducer<MapRun>, undefined, initialSession);
  /** Mirrors session so a solve can tell, after an await, that its tab has moved on. */
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [speed, setSpeed] = useState<Speed>(DEFAULT_SPEED);
  /** Current animation length, read when a run's Player is created (after the fetches). */
  const durationMsRef = useRef(speedDurationMs(DEFAULT_SPEED));
  const [graph, setGraph] = useState<GraphStatus | "unreachable" | null>(null);
  const [metroRoutes, setMetroRoutes] = useState<MetroRoute[]>([]);
  /** Monotonic id of each run. A tab stores the one it is waiting on. */
  const counter = useRef(0);
  /** Monotonic id of each placement check, separate from the run counter. */
  const checkCounter = useRef(0);
  /** Camera planner request; seq makes a repeat of the same kind of event run again. */
  const [camera, setCamera] = useState<CameraRequest | null>(null);
  const [drawingRoutes, setDrawingRoutes] = useState(false);
  const [waitSeconds, setWaitSeconds] = useState(0);
  /** Note when a search pick was moved onto a nearby road. */
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [offIsland, setOffIsland] = useState(false);
  /** Desktop right card. Collapsed, it is not on the map. */
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const viewboxRef = useRef<(() => ViewBox | null) | null>(null);
  const roomApi = useRoom(dispatch, session.room.code, session.room.selfId, () => {
    const [lng, lat] = suggestionCenter(viewboxRef.current?.() ?? null);
    return { lng, lat };
  });

  const mode = session.mode;
  /** Mirrors mode so a search pick can tell, after its check, that the user has left that tab. */
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const active = session[mode];
  const friends = mode === "fixed" ? session.fixed.friends : session.meeting.friends;
  const lockedFriendIds = useMemo(() => {
    const selfId = session.room.selfId;
    if (selfId === null) return undefined;
    const locked = new Set<string>();
    for (const friend of session.meeting.friends) {
      if (friend.id !== selfId) locked.add(friend.id);
    }
    return locked;
  }, [session.room.selfId, session.meeting.friends]);
  const endpoints = session.route.endpoints;
  const destination = session.fixed.destination;
  const objective = session.meeting.objective;
  const notice = active.notice;
  const error = active.error;
  const solving = active.solving;
  useEffect(() => {
    if (!solving) {
      setWaitSeconds(0);
      return;
    }
    const started = performance.now();
    const id = window.setInterval(() => {
      setWaitSeconds(Math.floor((performance.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [solving]);
  const waitMessage = !solving
    ? null
    : waitSeconds >= 1
      ? `正在計算最短路徑…已等待 ${waitSeconds} 秒`
      : "正在計算最短路徑…";
  const run = active.run;
  const routeResult = active.routeResult;
  const lastRemoved =
    mode === "meeting" ? session.meeting.lastRemoved : mode === "fixed" ? session.fixed.lastRemoved : null;

  usePlayer(run?.player ?? null);

  useEffect(() => {
    getApi()
      .then((api) => api.graphStatus())
      .then(setGraph)
      .catch(() => setGraph("unreachable"));
  }, []);

  useEffect(() => {
    let alive = true;
    getApi()
      .then((api) => api.metroRoutes())
      .then((routes) => {
        if (alive) setMetroRoutes(routes);
      })
      .catch(() => {
        if (alive) setMetroRoutes([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  const onMode = (m: Mode) => {
    if (m === mode) return;
    const leaving = session[mode].run?.player;
    if (leaving && (leaving.status === "playing" || leaving.status === "paused")) leaving.skipToEnd();
    dispatch({ type: "setMode", mode: m });
    setCamera((prev) => ({ event: "tab-switched", seq: (prev?.seq ?? 0) + 1 }));
  };

  const onAddFriend = (lng: number, lat: number, name?: string, direct?: boolean) => {
    dispatch({ type: "addFriend", lng, lat, name, direct });
  };

  const moveIfSelf = roomApi.moveIfSelf;
  const onMoveFriend = useCallback(
    (id: string, lng: number, lat: number) => {
      if (!onTaiwanIsland(lng, lat)) {
        setOffIsland(true);
        return;
      }
      setOffIsland(false);
      dispatch({ type: "moveFriend", id, lng, lat });
      moveIfSelf(id, lng, lat);
    },
    [moveIfSelf],
  );

  // First click places the destination; later clicks add a friend. `name` only names that friend.
  const onFixedMapClick = (lng: number, lat: number, name?: string, direct?: boolean) => {
    dispatch({ type: "fixedClick", lng, lat, name, direct });
  };

  const onFixedMove = useCallback((id: string, lng: number, lat: number) => {
    if (!onTaiwanIsland(lng, lat)) {
      setOffIsland(true);
      return;
    }
    setOffIsland(false);
    dispatch({ type: "moveFixed", id, lng, lat });
  }, []);

  const onResetDestination = () => {
    dispatch({ type: "resetDestination" });
  };

  const fixedMarkers = useMemo(() => [...destinationMarker(destination), ...friends], [destination, friends]);

  const onPlaceEndpoint = (lng: number, lat: number, direct?: boolean) => {
    dispatch({ type: "placeEndpoint", lng, lat, direct });
  };

  const onMoveEndpoint = useCallback((id: string, lng: number, lat: number) => {
    if (!onTaiwanIsland(lng, lat)) {
      setOffIsland(true);
      return;
    }
    setOffIsland(false);
    dispatch({ type: "moveEndpoint", id, lng, lat });
  }, []);

  const onClearEndpoints = () => {
    dispatch({ type: "clearEndpoints" });
  };

  const routeMarkers = useMemo(() => endpointMarkers(endpoints), [endpoints]);

  const checkPoints = useMemo(() => {
    if (mode === "meeting") return meetingCheckPoints(session.meeting.friends);
    if (mode === "fixed") return fixedCheckPoints(session.fixed.destination, session.fixed.friends);
    return routeCheckPoints(session.route.endpoints);
  }, [mode, session.meeting.friends, session.fixed.destination, session.fixed.friends, session.route.endpoints]);

  const checkKey = JSON.stringify(checkPoints.map((p) => ({ id: p.id, lng: p.lng, lat: p.lat })));

  useEffect(() => {
    setSearchNote(null);
  }, [mode]);

  useEffect(() => {
    if (checkPoints.length === 0 || checkPoints.length > 11) return;
    const tab = mode;
    const points = checkPoints;
    const timer = window.setTimeout(() => {
      const token = ++checkCounter.current;
      dispatch({ type: "checkStarted", tab, token });
      void (async () => {
        try {
          const api = await getApi();
          const results = await api.snapCheck(points);
          dispatch({ type: "checkDone", tab, token, checks: toChecks(points, results) });
        } catch (e) {
          if (!(e instanceof ApiError)) console.error(e);
        }
      })();
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on checkKey instead of checkPoints on purpose
  }, [mode, checkKey]);

  const warnings = useMemo(
    () =>
      pointWarnings(
        checkPoints,
        active.checks,
        mode === "fixed" ? DESTINATION_ID : mode === "route" ? SOURCE_ID : undefined,
      ),
    [checkPoints, active.checks, mode],
  );
  const names: Record<string, string> = {};
  for (const friend of friends) names[friend.id] = friend.name;
  names[DESTINATION_ID] = destinationName(destination);
  names[SOURCE_ID] = endpointName(endpoints.source, "起點");
  names[TARGET_ID] = endpointName(endpoints.target, "終點");
  const summaryLine = warningSummary(
    warnings,
    names,
    checkPoints.map((p) => p.id),
  );

  // A search pick is named and applied immediately. Map clicks stay unnamed and wait for confirmation.
  // A pick within 2 km of a road is moved onto that road; any snap error places the original point.
  const onMapClick = (lng: number, lat: number) => {
    if (!onTaiwanIsland(lng, lat)) {
      setOffIsland(true);
      return;
    }
    setOffIsland(false);
    if (mode === "route") onPlaceEndpoint(lng, lat);
    else if (mode === "fixed") onFixedMapClick(lng, lat);
    else onAddFriend(lng, lat);
  };

  const onSearchPick = async (lng: number, lat: number, name: string, target: SearchTarget) => {
    if (!onTaiwanIsland(lng, lat)) {
      setOffIsland(true);
      return;
    }
    const pickMode = mode;
    let r: SnapCheckResult | null = null;
    try {
      const [result] = await (await getApi()).snapCheck([{ id: "search", lng, lat }]);
      r = result ?? null;
    } catch (e) {
      if (!(e instanceof ApiError)) console.error(e);
    }
    if (modeRef.current !== pickMode) return;
    const p = searchPlacement(lng, lat, r ?? null);
    if (!onTaiwanIsland(p.lng, p.lat)) {
      setOffIsland(true);
      return;
    }
    setOffIsland(false);
    if (target === "friend") onAddFriend(p.lng, p.lat, name, true);
    else if (target === "destination" || target === "person") {
      dispatch({ type: "fixedClick", lng: p.lng, lat: p.lat, name, direct: true, as: target });
    } else {
      dispatch({ type: "placeEndpoint", lng: p.lng, lat: p.lat, name, direct: true, end: target });
    }
    setCamera((prev) => ({ event: "search-pick", seq: (prev?.seq ?? 0) + 1 }));
    setSearchNote(p.message);
  };

  // Renaming keeps the current run (and any solve in flight); its names are overlaid below.
  const onRename = (id: string, name: string) => {
    if (mode === "route") return;
    dispatch({ type: "renameFriend", tab: mode, id, name });
    if (mode === "meeting") roomApi.renameIfSelf(id, name);
  };

  const onRemove = (id: string) => {
    if (mode === "route") return;
    dispatch({ type: "removeFriend", tab: mode, id });
  };

  const onSpeed = (s: Speed) => {
    setSpeed(s);
    const ms = speedDurationMs(s);
    durationMsRef.current = ms;
    if (run) run.player.durationMs = ms;
  };

  /** Starts a request on one tab: new token, that tab's previous run cleared. */
  const beginRun = (tab: Mode): number => {
    const token = ++counter.current;
    dispatch({ type: "runStarted", tab, token });
    setCamera((prev) => ({ event: "compute-started", seq: (prev?.seq ?? 0) + 1 }));
    return token;
  };

  /**
   * Fetches the run's roads and playback, then shows and plays it.
   * The ref check skips a tab that has moved on; the reducer ignores a stale token either way.
   */
  const startRun = async (
    api: Api,
    tab: Mode,
    token: number,
    result: SolveOk,
    routeOk?: RouteOk,
    endLabel?: string,
  ): Promise<void> => {
    if (sessionRef.current[tab].token !== token) return;
    const [roads, playback] = await Promise.all([api.roads(result.run_id), api.playback(result.run_id)]);
    if (sessionRef.current[tab].token !== token) return;
    const player = new Player(playback, durationMsRef.current);
    // Start the search now. The camera is already moving from compute-started, and
    // the route draws on the frame the trace finishes. 看結果 is what skips ahead.
    player.play(performance.now());
    dispatch({
      type: "runSucceeded",
      tab,
      token,
      run: { result, prepared: prepareRun(roads, playback, result.region_bbox), player, endLabel },
      routeResult: routeOk,
    });
  };

  const onRunError = (tab: Mode, token: number, e: unknown) => {
    if (sessionRef.current[tab].token !== token) return;
    if (!(e instanceof ApiError)) console.error(e);
    dispatch({ type: "runFailed", tab, token, error: runErrorMessage(e) });
  };

  const onSolve = async (objectiveOverride?: Objective) => {
    const tab = "meeting" as const;
    const { friends: inputs, objective: goal } = session.meeting;
    const token = beginRun(tab);
    try {
      const api = await getApi();
      const res = await api.solve({ friends: toFriendInputs(inputs), objective: objectiveOverride ?? goal });
      if (sessionRef.current[tab].token !== token) return;
      if (res.status !== "ok") {
        dispatch({ type: "runFailed", tab, token, error: solveFailureMessage(res) });
        return;
      }
      await startRun(api, tab, token, res);
    } catch (e) {
      onRunError(tab, token, e);
    } finally {
      dispatch({ type: "runSettled", tab, token });
    }
  };

  const onObjective = (o: Objective) => {
    const meetingRun = session.meeting.run;
    dispatch({
      type: "setObjective",
      objective: o,
      ...(meetingRun
        ? {
            summary: {
              total_distance_m: meetingRun.result.total_distance_m,
              max_distance_m: meetingRun.result.max_distance_m,
            },
          }
        : {}),
    });
    if (session.meeting.friends.length >= 2 && meetingRun) void onSolve(o);
  };

  const onFixedSolve = async () => {
    const tab = "fixed" as const;
    const req = toFixedSolveRequest(session.fixed.friends, session.fixed.destination);
    if (req === null) return;
    const token = beginRun(tab);
    try {
      const api = await getApi();
      const res = await api.solve(req);
      if (sessionRef.current[tab].token !== token) return;
      if (res.status !== "ok") {
        dispatch({ type: "runFailed", tab, token, error: solveFailureMessage(res) });
        return;
      }
      await startRun(api, tab, token, res, undefined, destinationName(session.fixed.destination));
    } catch (e) {
      onRunError(tab, token, e);
    } finally {
      dispatch({ type: "runSettled", tab, token });
    }
  };

  const onRoute = async () => {
    const tab = "route" as const;
    const req = toRouteRequest(session.route.endpoints);
    if (req === null) return;
    const token = beginRun(tab);
    try {
      const api = await getApi();
      const res = await api.route(req);
      if (sessionRef.current[tab].token !== token) return;
      if (res.status !== "ok") {
        dispatch({ type: "runFailed", tab, token, error: res.message });
        return;
      }
      await startRun(api, tab, token, routeToSolveView(res), res, endpointName(session.route.endpoints.target, "終點"));
    } catch (e) {
      onRunError(tab, token, e);
    } finally {
      dispatch({ type: "runSettled", tab, token });
    }
  };

  const tooFew = friends.length < 2;
  const isRoute = mode === "route";
  const isFixed = mode === "fixed";

  /** The run's result as shown: in meeting and fixed mode with the friends' current names (renames keep the run). */
  const shownResult = useMemo(
    () => (run === null ? null : isRoute ? run.result : withFriendNames(run.result, friends)),
    [run, isRoute, friends],
  );

  const finished = run?.player.status === "finished";
  const showPlacesHint =
    mode === "meeting" && finished === true && shownResult !== null && !active.stale;
  const pointLabel = useMemo(
    () => (mode !== "route" && finished && shownResult ? selectedPointLabel(shownResult.meeting) : null),
    [mode, finished, shownResult],
  );

  // On phones, bring the sheet to half once per run when its result appears, so the route draw-on is visible.
  const collapsedForRun = useRef<MapRun | null>(null);
  useEffect(() => {
    if (!run || !finished || collapsedForRun.current === run) return;
    collapsedForRun.current = run;
    if (isPhone) dispatchSheet({ type: "resultShown" });
  }, [run, finished, isPhone]);

  const resultRef = useRef<HTMLDivElement>(null);
  const scrolledForRun = useRef<MapRun | null>(null);
  useEffect(() => {
    if (!run || !finished || scrolledForRun.current === run) return;
    scrolledForRun.current = run;
    resultRef.current?.scrollIntoView({ block: "start", behavior: scrollBehavior() });
  }, [run, finished]);

  // Dismiss the undo toast for the tab that is showing it.
  useEffect(() => {
    if (lastRemoved === null || (mode !== "meeting" && mode !== "fixed")) return;
    const tab = mode;
    const timer = window.setTimeout(() => dispatch({ type: "dismissUndo", tab }), 8000);
    return () => window.clearTimeout(timer);
  }, [lastRemoved, mode]);

  const canRecalculate = isRoute
    ? toRouteRequest(endpoints) !== null
    : isFixed
      ? toFixedSolveRequest(friends, destination) !== null
      : !tooFew;

  const onRecalculate = () => {
    if (isRoute) return onRoute();
    if (isFixed) return onFixedSolve();
    return onSolve();
  };

  const pendingLabel =
    mode === "meeting"
      ? "在這裡加人"
      : mode === "fixed"
        ? destination !== null
          ? "在這裡加人"
          : "放目的地"
        : endpoints.source === null
          ? "放起點"
          : endpoints.target === null
            ? "放終點"
            : "改放終點";

  const summary =
    finished && isRoute && routeResult
      ? `路線 ${formatKm(routeResult.distance_m)}`
      : finished && isFixed && shownResult
        ? fixedSummary(shownResult)
        : finished && !isRoute && shownResult
          ? `集合點：${meetingTitle(shownResult)} · 總距離 ${formatKm(shownResult.total_distance_m)}`
          : isRoute
            ? "A→B 路線"
            : isFixed
              ? `到指定地點 · ${friends.length} 人`
              : `找集合點 · ${friends.length} 位朋友`;

  const compareText = session.meeting.previous
    ? `改用「${objectiveLabel(session.meeting.previous.objective)}」時：總距離 ${formatKm(session.meeting.previous.total_distance_m)}，最遠那位 ${formatKm(session.meeting.previous.max_distance_m)}`
    : null;

  const model: ChromeModel = {
    mode,
    onMode,
    graphText: graphStatusText(graph),
    searchNote,
    offIsland,
    onOffIsland: setOffIsland,
    onSearchPick,
    getViewbox: () => viewboxRef.current?.() ?? null,
    points: {
      hasDestination: destination !== null,
      hasSource: endpoints.source !== null,
      hasTarget: endpoints.target !== null,
      friendCount: friends.length,
    },
    stale: active.stale,
    solving,
    canRecalculate,
    onRecalculate,
    run,
    shownResult,
    routeResult,
    finished,
    isRoute,
    isFixed,
    objective,
    onObjective,
    compareText,
    resultRef,
    friends,
    onRename,
    onRemove,
    warnings,
    notice,
    undo:
      lastRemoved !== null && (mode === "meeting" || mode === "fixed")
        ? { name: lastRemoved.friend.name || "這位", onUndo: () => dispatch({ type: "undoRemove", tab: mode }) }
        : null,
    summaryLine,
    error,
    destination,
    onResetDestination,
    endpoints,
    onClearEndpoints,
    onSwap: () => dispatch({ type: "swapEndpoints" }),
    speed,
    onSpeed,
    canSolve: !tooFew,
    onSolve: () => void onSolve(),
    canFixed: toFixedSolveRequest(friends, destination) !== null,
    onFixedSolve: () => void onFixedSolve(),
    canRoute: toRouteRequest(endpoints) !== null,
    onRoute: () => void onRoute(),
    showOneMoreHint: mode === "meeting" && friends.length === 1,
    onSkipToEnd: () => resultRef.current?.scrollIntoView({ block: "start", behavior: scrollBehavior() }),
    drawingRoutes,
    waitMessage,
    summary,
    sheetSize,
    onSheet: dispatchSheet,
    room: roomApi.panel,
  };


  return (
    <div className="app">
      <MapView
        markers={isRoute ? routeMarkers : isFixed ? fixedMarkers : friends}
        run={run}
        onMapClick={onMapClick}
        onMoveMarker={isRoute ? onMoveEndpoint : isFixed ? onFixedMove : onMoveFriend}
        lockedFriendIds={isRoute || isFixed ? undefined : lockedFriendIds}
        onOffIsland={() => setOffIsland(true)}
        fitPadding={fitPadding(isPhone, sheetSize, window.innerHeight, inspectorOpen)}
        layersHost={isPhone ? layersHost : null}
        labelResult={shownResult ?? undefined}
        camera={camera}
        searching={solving}
        onDrawingRoutes={setDrawingRoutes}
        viewboxRef={viewboxRef}
        markerWarnings={warnings}
        metroRoutes={metroRoutes}
        pending={active.pending}
        pendingLabel={pendingLabel}
        onConfirmPending={() => dispatch({ type: "confirmPending" })}
        onCancelPending={() => dispatch({ type: "cancelPending" })}
        pointLabel={pointLabel}
      />
      {isPhone ? (
        <PhoneChrome model={model} onLayersHost={setLayersHost} />
      ) : (
        <DesktopChrome model={model} open={inspectorOpen} onToggle={() => setInspectorOpen((value) => !value)} />
      )}
      {showPlacesHint && shownResult && (
        <NearbyPlacesHint key={shownResult.run_id} places={shownResult.nearby_places} />
      )}
    </div>
  );
}
