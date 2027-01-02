import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Player } from "./animation/player";
import { usePlayer } from "./animation/usePlayer";
import { getApi, type Api } from "./api/client";
import { ApiError, runErrorMessage, solveFailureMessage } from "./api/errors";
import {
  fixedCheckPoints,
  meetingCheckPoints,
  pointWarnings,
  toChecks,
  warningSummary,
  type Checks,
} from "./components/checks";
import { sheetReducer } from "./components/sheet";
import {
  DESTINATION_ID,
  destinationMarker,
  destinationName,
  fixedSummary,
  toFixedSolveRequest,
} from "./components/destination";
import { formatKm } from "./components/format";
import { formatHour, taipeiNowHour } from "./components/TrafficCurve";
import { driveTimeText } from "./components/resultView";
import { hasUnreadUpdate, markUpdateSeen } from "./changelog";
import ChangelogDialog from "./components/ChangelogDialog";
import FriendActionMenu, { type FriendMenuRequest } from "./components/FriendActionMenu";
import type { DemoPreset } from "./components/demoPresets";
import OnboardingCards, { hasSeenOnboarding, markOnboardingSeen } from "./components/OnboardingCards";
import { friendPlaced, toFriendInputs, withFriendNames, type Friend } from "./components/friends";
import type { StepMode } from "./components/PlaybackControls";
import { defaultTarget, suggestionCenter, type SearchTarget } from "./components/search";
import type { ShopCategoryId } from "./components/shopCategories";
import { roomCodeFromPath } from "./rooms/roomLink";
import {
  forgetRoomSolve,
  friendPointsOf,
  loadRoomSolve,
  roomFriendsMatchPoints,
  saveRoomSolve,
} from "./rooms/roomSolveStorage";
import { useRoom } from "./rooms/useRoom";
import { onTaiwanIsland } from "./map/island";
import { initialSession, sessionReducer, type Mode } from "./components/session";
import { useGooglePlaceId } from "./components/useGooglePlaceId";
import { OBJECTIVE_LABEL, effectiveMeetingObjective } from "./components/objective";
import { applySelectedShop } from "./components/shops";
import DesktopChrome from "./chrome/DesktopChrome";
import PhoneChrome from "./chrome/PhoneChrome";
import { fitPadding } from "./chrome/fitPadding";
import { graphStatusText, type ChromeModel, type PanelView } from "./chrome/model";
import { prepareRunAsync } from "./map/prepareRunClient";
import { emptyPreparedRun, type PreparedRun } from "./map/prepare";
import { lowGraphics, markLowGraphics, type SlowFrames } from "./map/graphicsTier";
import type { FriendPlayback } from "./types/playback";
import { placementChecks, placementFromSnap } from "./components/placement";
import { SOLVE_TIMEOUT_MS, solveProgressLabel, type SolvePhase } from "./components/solveProgress";
import MapView, { type CameraRequest, type MapRun } from "./map/MapView";
import { scrollBehavior } from "./map/motion";
import { selectedPointLabel } from "./map/pointLabel";
import { meetingTitle } from "./map/routeGeometry";
import { currentColorScheme } from "./theme";
import type { DayTypeOverride, GraphStatus, MetroRoute, Objective, RoutingCost, SolveOk, TravelMode, ViewBox } from "./types/api";
import "./styles.css";

function objectiveLabel(objective: Objective): string {
  return OBJECTIVE_LABEL[objective];
}

const PHONE_QUERY = "(max-width: 960px)";
const DEFAULT_ANIMATION_MS = 6000;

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
  const isPhoneRef = useRef(isPhone);
  isPhoneRef.current = isPhone;
  const [viewportHeight, setViewportHeight] = useState(() =>
    typeof window === "undefined" ? 844 : window.innerHeight,
  );
  useEffect(() => {
    const onResize = () => setViewportHeight(window.innerHeight);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const [sheetSize, dispatchSheet] = useReducer(sheetReducer, "collapsed");
  const [controlsHost, setControlsHost] = useState<HTMLElement | null>(null);
  const [session, dispatch] = useReducer(sessionReducer<MapRun>, undefined, initialSession);
  /** Mirrors session so a solve can tell, after an await, that its tab has moved on. */
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [stepMode, setStepMode] = useState<StepMode>("node");
  const [categoryDraft, setCategoryDraft] = useState<ShopCategoryId[] | null>(null);
  const expandAfterApplyRef = useRef(false);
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
  const [solvePhase, setSolvePhase] = useState<SolvePhase>("idle");
  const [prepareProgress, setPrepareProgress] = useState<number | null>(null);
  const [showSolveRetry, setShowSolveRetry] = useState(false);
  const solveAbortRef = useRef<AbortController | null>(null);
  const cancelledControllerRef = useRef<AbortController | null>(null);
  const solveOwnerRef = useRef<Mode | null>(null);
  /** Note when a search pick was moved onto a nearby road. */
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [offIsland, setOffIsland] = useState(false);
  const showPlacementMessage = useCallback((next: "off-island" | string | null) => {
    if (next === "off-island") {
      setSearchNote(null);
      setOffIsland(true);
      return;
    }
    setOffIsland(false);
    setSearchNote(next);
  }, []);
  /** Search reports `true` when every hit was off the island, `false` once it finds island places. */
  const onOffIsland = useCallback(
    (refused: boolean) => {
      if (refused) showPlacementMessage("off-island");
      else setOffIsland(false);
    },
    [showPlacementMessage],
  );
  /** Desktop right card. Collapsed, it is not on the map. */
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [highlightedFriendId, setHighlightedFriendId] = useState<string | null>(null);
  const [friendMenu, setFriendMenu] = useState<FriendMenuRequest | null>(null);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(
    () => !hasSeenOnboarding() && roomCodeFromPath(window.location.pathname) === null,
  );
  const openOnboarding = () => setOnboardingOpen(true);
  const closeOnboarding = () => {
    markOnboardingSeen();
    setOnboardingOpen(false);
  };
  const [unreadUpdate, setUnreadUpdate] = useState(() => hasUnreadUpdate());
  const openChangelog = () => {
    markUpdateSeen();
    setUnreadUpdate(false);
    setChangelogOpen(true);
  };
  const dismissUpdate = () => {
    markUpdateSeen();
    setUnreadUpdate(false);
  };
  const [pendingDemoSeq, setPendingDemoSeq] = useState(0);
  const onLoadDemo = (preset: DemoPreset) => {
    if (sessionRef.current.room.selfId !== null) return;
    setCategoryDraft(null);
    setShopPick(null);
    setHighlightedFriendId(null);
    dispatch({
      type: "loadDemo",
      friends: preset.friends,
      categories: [...preset.categories],
    });
    if (isPhone) dispatchSheet({ type: "set", size: "half" });
    setPendingDemoSeq((seq) => seq + 1);
  };
  useEffect(() => {
    if (pendingDemoSeq === 0) return;
    if (sessionRef.current.meeting.friends.filter(friendPlaced).length < 2) return;
    void onSolve();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire once per demo click after state commits
  }, [pendingDemoSeq]);
  const [panelView, setPanelView] = useState<Record<Mode, PanelView>>({ meeting: "edit", fixed: "edit" });
  const viewboxRef = useRef<(() => ViewBox | null) | null>(null);
  const [shopPick, setShopPick] = useState<{ runId: string; placeId: string } | null>(null);
  /** The result alone, already finished: routes and pins, no search to draw. */
  const resultOnlyRun = useCallback((result: SolveOk, endLabel?: string, keepResultVisible = false): MapRun => {
    const player = new Player([], DEFAULT_ANIMATION_MS);
    player.skipToEnd();
    return { result, prepared: emptyPreparedRun(), player, endLabel, animated: false, keepResultVisible };
  }, []);
  const dispatchRoomAction = useCallback(
    (action: Parameters<typeof dispatch>[0]) => {
      if (action.type === "roomEntered") {
        const saved = loadRoomSolve(action.code);
        if (saved !== null) {
          const restoredRun = saved.result ? resultOnlyRun(saved.result, undefined, true) : null;
          const stale = saved.result !== null && !roomFriendsMatchPoints(action.friends, saved.friendPoints);
          if (saved.selectedShopId && saved.result) {
            setShopPick({ runId: saved.result.run_id, placeId: saved.selectedShopId });
          }
          dispatch({
            ...action,
            restored: {
              categories: saved.categories,
              objective: saved.objective,
              run: restoredRun,
              stale,
              previous: saved.previous,
            },
          });
          setPanelView((prev) => ({ ...prev, meeting: restoredRun ? "result" : "edit" }));
          return;
        }
        setPanelView((prev) => ({ ...prev, meeting: "edit" }));
      } else if (action.type === "roomLeft" && sessionRef.current.room.code !== null) {
        forgetRoomSolve(sessionRef.current.room.code);
        setPanelView((prev) => ({ ...prev, meeting: "edit" }));
      }
      dispatch(action);
    },
    [resultOnlyRun],
  );
  const roomPath = useMemo(() => roomCodeFromPath(window.location.pathname), []);
  const roomApi = useRoom(
    dispatchRoomAction,
    session.room.code,
    session.room.selfId,
    () => {
      const [lng, lat] = suggestionCenter(viewboxRef.current?.() ?? null);
      return { lng, lat };
    },
    roomPath,
    session.room.hostId,
    session.room.locationMode,
  );
  const inRoom = roomApi.panel.selfId !== null && roomApi.panel.code !== null;
  const [roomOpen, setRoomOpen] = useState(
    () =>
      roomApi.panel.preferOpen &&
      !roomApi.panel.roomExpired &&
      roomApi.panel.linkError === null &&
      roomApi.panel.selfId === null,
  );
  const prevOpenNonce = useRef(roomApi.panel.openNonce);
  useEffect(() => {
    if (roomApi.panel.openNonce > prevOpenNonce.current) {
      setRoomOpen(true);
    }
    prevOpenNonce.current = roomApi.panel.openNonce;
  }, [roomApi.panel.openNonce]);
  const prevInRoom = useRef(inRoom);
  useEffect(() => {
    if (!prevInRoom.current && inRoom && roomApi.panel.error === null) {
      setRoomOpen(false);
    } else if (prevInRoom.current && !inRoom) {
      setRoomOpen(false);
    }
    prevInRoom.current = inRoom;
  }, [inRoom, roomApi.panel.error]);
  const prevRoomExpired = useRef(roomApi.panel.roomExpired);
  useEffect(() => {
    if (!prevRoomExpired.current && roomApi.panel.roomExpired) {
      setRoomOpen(false);
    }
    prevRoomExpired.current = roomApi.panel.roomExpired;
  }, [roomApi.panel.roomExpired]);

  const mode = session.mode;
  /** Mirrors mode so a search pick can tell, after its check, that the user has left that tab. */
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const active = session[mode];
  const friends = mode === "fixed" ? session.fixed.friends : session.meeting.friends;
  const gpsOnlyRoom = mode === "meeting" && session.room.selfId !== null && session.room.locationMode === "gps";
  const lockedFriendIds = useMemo(() => {
    const selfId = session.room.selfId;
    if (selfId === null) return undefined;
    const locked = new Set<string>();
    for (const friend of session.meeting.friends) {
      if (gpsOnlyRoom || friend.id !== selfId) locked.add(friend.id);
    }
    return locked;
  }, [session.room.selfId, session.meeting.friends, gpsOnlyRoom]);
  const destination = session.fixed.destination;
  const objective = session.meeting.objective;
  const notice = active.notice;
  const error = active.error;
  const solving = active.solving;
  useEffect(() => {
    if (solvePhase !== "computing") {
      setWaitSeconds(0);
      return;
    }
    const started = performance.now();
    const id = window.setInterval(() => {
      setWaitSeconds(Math.floor((performance.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [solvePhase]);
  const waitMessage = solveProgressLabel(solvePhase, waitSeconds, prepareProgress);
  const run = active.run;
  const lastRemoved = mode === "meeting" ? session.meeting.lastRemoved : session.fixed.lastRemoved;

  useEffect(() => {
    setPanelView((prev) => {
      const nextMeeting: PanelView = session.meeting.run === null ? "edit" : prev.meeting;
      const nextFixed: PanelView = session.fixed.run === null ? "edit" : prev.fixed;
      if (nextMeeting === prev.meeting && nextFixed === prev.fixed) return prev;
      return { meeting: nextMeeting, fixed: nextFixed };
    });
  }, [session.meeting.run, session.fixed.run]);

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
    if (m !== "meeting") setRoomOpen(false);
    setAnimationErrorState(null);
    setCategoryDraft(null);
    dispatch({ type: "setMode", mode: m });
    setCamera((prev) => ({ event: "tab-switched", seq: (prev?.seq ?? 0) + 1 }));
  };

  const onAddFriend = (lng: number, lat: number, name?: string, direct?: boolean) => {
    dispatch({ type: "addFriend", lng, lat, name, direct });
  };

  const moveIfSelf = roomApi.moveIfSelf;
  const commitSelfPosition = roomApi.commitSelfPosition;
  const mergePlacementCheck = useCallback(
    (tab: Mode, id: string, lng: number, lat: number, result: import("./types/api").SnapCheckResult | null) => {
      const checks = placementChecks(id, lng, lat, result);
      if (Object.keys(checks).length > 0) dispatch({ type: "patchChecks", tab, checks });
    },
    [],
  );

  const snapPlace = useCallback(async (id: string, lng: number, lat: number) => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return { ...placementFromSnap(lng, lat, null), result: null };
    }
    try {
      const [result] = await (await getApi()).snapCheck([{ id, lng, lat }]);
      const placed = placementFromSnap(lng, lat, result ?? null);
      return {
        ...placed,
        result: result !== undefined ? { ...result, id } : null,
      };
    } catch (e) {
      if (!(e instanceof ApiError)) console.error(e);
      return { ...placementFromSnap(lng, lat, null), result: null };
    }
  }, []);

  const dragSnapshotRef = useRef<
    | {
        tab: "meeting";
        id: string;
        friends: Friend[];
        checks: Checks;
        stale: boolean;
        previous: import("./components/session").ObjectiveSummary | null;
      }
    | {
        tab: "fixed";
        id: string;
        friends: Friend[];
        destination: import("./components/destination").Destination | null;
        checks: Checks;
        stale: boolean;
      }
    | null
  >(null);

  const onMoveFriend = useCallback(
    (id: string, lng: number, lat: number) => {
      if (!onTaiwanIsland(lng, lat)) {
        setOffIsland(true);
        return;
      }
      if (dragSnapshotRef.current === null) {
        const cur = sessionRef.current.meeting;
        dragSnapshotRef.current = {
          tab: "meeting",
          id,
          friends: cur.friends,
          checks: cur.checks,
          stale: cur.stale,
          previous: cur.previous,
        };
      }
      setOffIsland(false);
      dispatch({ type: "moveFriend", id, lng, lat });
      moveIfSelf(id, lng, lat);
    },
    [moveIfSelf],
  );

  const onPlaceFriend = useCallback(
    async (id: string, lng: number, lat: number) => {
      dragSnapshotRef.current = null;
      if (!onTaiwanIsland(lng, lat)) {
        showPlacementMessage("off-island");
        return;
      }
      if (sessionRef.current.room.selfId === id) commitSelfPosition(lng, lat);
      const placed = await snapPlace(id, lng, lat);
      if (!onTaiwanIsland(placed.lng, placed.lat)) {
        showPlacementMessage("off-island");
        return;
      }
      showPlacementMessage(placed.message);
      dispatch({ type: "moveFriend", id, lng: placed.lng, lat: placed.lat });
      mergePlacementCheck("meeting", id, placed.lng, placed.lat, placed.result);
      moveIfSelf(id, placed.lng, placed.lat);
      if (sessionRef.current.room.selfId === id) commitSelfPosition(placed.lng, placed.lat);
    },
    [commitSelfPosition, mergePlacementCheck, moveIfSelf, showPlacementMessage, snapPlace],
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
    if (dragSnapshotRef.current === null) {
      const cur = sessionRef.current.fixed;
      dragSnapshotRef.current = {
        tab: "fixed",
        id,
        friends: cur.friends,
        destination: cur.destination,
        checks: cur.checks,
        stale: cur.stale,
      };
    }
    setOffIsland(false);
    dispatch({ type: "moveFixed", id, lng, lat });
  }, []);

  const onPlaceFixed = useCallback(
    async (id: string, lng: number, lat: number) => {
      dragSnapshotRef.current = null;
      if (!onTaiwanIsland(lng, lat)) {
        setOffIsland(true);
        return;
      }
      setOffIsland(false);
      const placed = await snapPlace(id, lng, lat);
      if (!onTaiwanIsland(placed.lng, placed.lat)) {
        setOffIsland(true);
        return;
      }
      dispatch({ type: "moveFixed", id, lng: placed.lng, lat: placed.lat });
      mergePlacementCheck("fixed", id, placed.lng, placed.lat, placed.result);
    },
    [mergePlacementCheck, snapPlace],
  );

  const onDragRefusedOffIsland = useCallback(() => {
    const snap = dragSnapshotRef.current;
    dragSnapshotRef.current = null;
    if (snap) {
      if (snap.tab === "meeting") {
        dispatch({
          type: "restoreDrag",
          tab: "meeting",
          friends: snap.friends,
          checks: snap.checks,
          stale: snap.stale,
          previous: snap.previous,
        });
        const homeFriend = snap.friends.find((f) => f.id === snap.id);
        if (homeFriend) moveIfSelf(snap.id, homeFriend.lng, homeFriend.lat);
      } else {
        dispatch({
          type: "restoreDrag",
          tab: "fixed",
          friends: snap.friends,
          destination: snap.destination,
          checks: snap.checks,
          stale: snap.stale,
        });
      }
    }
    showPlacementMessage("off-island");
  }, [moveIfSelf, showPlacementMessage]);

  const onResetDestination = () => {
    dispatch({ type: "resetDestination" });
  };

  const fixedMarkers = useMemo(() => [...destinationMarker(destination), ...friends], [destination, friends]);

  const checkPoints = useMemo(() => {
    if (mode === "meeting") return meetingCheckPoints(session.meeting.friends);
    return fixedCheckPoints(session.fixed.destination, session.fixed.friends);
  }, [mode, session.meeting.friends, session.fixed.destination, session.fixed.friends]);

  const checkKey = JSON.stringify(checkPoints.map((p) => ({ id: p.id, lng: p.lng, lat: p.lat })));

  const currentPanelView = panelView[mode];
  useEffect(() => {
    setSearchNote(null);
  }, [mode, currentPanelView]);

  useEffect(() => {
    if (!offIsland && searchNote === null) return;
    const id = window.setTimeout(() => {
      setOffIsland(false);
      setSearchNote(null);
    }, 3500);
    return () => window.clearTimeout(id);
  }, [offIsland, searchNote]);

  const [onlineNonce, setOnlineNonce] = useState(0);
  useEffect(() => {
    const onOnline = () => setOnlineNonce((n) => n + 1);
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  useEffect(() => {
    if (checkPoints.length === 0 || checkPoints.length > 11) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const tab = mode;
    const currentChecks = sessionRef.current[tab].checks;
    const unchecked = checkPoints.filter((p) => {
      const existing = currentChecks[p.id];
      return !existing || existing.lng !== p.lng || existing.lat !== p.lat;
    });
    if (unchecked.length === 0) return;
    const timer = window.setTimeout(() => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const token = ++checkCounter.current;
      dispatch({ type: "checkStarted", tab, token });
      void (async () => {
        try {
          const api = await getApi();
          const results = await api.snapCheck(unchecked);
          dispatch({ type: "checkDone", tab, token, checks: toChecks(unchecked, results) });
        } catch (e) {
          if (!(e instanceof ApiError)) console.error(e);
        }
      })();
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on checkKey instead of checkPoints on purpose
  }, [mode, checkKey, onlineNonce]);

  const names = useMemo(() => {
    const map: Record<string, string> = {};
    for (const friend of friends) map[friend.id] = friend.name;
    map[DESTINATION_ID] = destinationName(destination);
    return map;
  }, [friends, destination]);
  const warnings = useMemo(
    () =>
      pointWarnings(
        checkPoints,
        active.checks,
        mode === "fixed" ? DESTINATION_ID : undefined,
        names,
        session.room.selfId,
      ),
    [checkPoints, active.checks, mode, names, session.room.selfId],
  );
  // The server refuses a solve when any point cannot snap or is on another island, so any warning blocks it.
  // A ref too, so solves started from a callback (category re-solve) see the current answer.
  const placementBlocked = Object.keys(warnings).length > 0;
  const placementBlockedRef = useRef(placementBlocked);
  placementBlockedRef.current = placementBlocked;
  const summaryLine = warningSummary(
    warnings,
    names,
    checkPoints.map((p) => p.id),
  );

  // A search pick is named and applied immediately. Map clicks stay unnamed and wait for confirmation.
  // A pick within 2 km of a road is moved onto that road; any snap error places the original point.
  const onMapClick = (lng: number, lat: number) => {
    if (modeRef.current === "meeting" && sessionRef.current.room.selfId !== null && sessionRef.current.room.locationMode === "gps") {
      showPlacementMessage("此房間僅限 GPS 定位，請按「用我的位置」");
      return;
    }
    void (async () => {
      if (!onTaiwanIsland(lng, lat)) {
        showPlacementMessage("off-island");
        return;
      }
      const placed = await snapPlace("map", lng, lat);
      if (!onTaiwanIsland(placed.lng, placed.lat)) {
        showPlacementMessage("off-island");
        return;
      }
      const tab = modeRef.current;
      if (tab === "fixed") onFixedMapClick(placed.lng, placed.lat, undefined, true);
      else {
        onAddFriend(placed.lng, placed.lat, undefined, sessionRef.current[tab].run !== null ? undefined : true);
        const selfId = sessionRef.current.room.selfId;
        if (selfId !== null) {
          commitSelfPosition(placed.lng, placed.lat);
          mergePlacementCheck("meeting", selfId, placed.lng, placed.lat, placed.result);
        }
      }
      showPlacementMessage(placed.message);
    })();
  };

  const onSearchPick = async (lng: number, lat: number, name: string, target: SearchTarget, fromGps = false) => {
    if (
      !fromGps &&
      modeRef.current === "meeting" &&
      sessionRef.current.room.selfId !== null &&
      sessionRef.current.room.locationMode === "gps"
    ) {
      showPlacementMessage("此房間僅限 GPS 定位，請按「用我的位置」");
      return;
    }
    if (!onTaiwanIsland(lng, lat)) {
      showPlacementMessage("off-island");
      return;
    }
    setCamera((prev) => ({
      event: "search-fly",
      center: [lng, lat],
      seq: (prev?.seq ?? 0) + 1,
    }));
    const pickMode = mode;
    const placed = await snapPlace("search", lng, lat);
    if (modeRef.current !== pickMode) return;
    if (!onTaiwanIsland(placed.lng, placed.lat)) {
      showPlacementMessage("off-island");
      return;
    }
    if (target === "friend") {
      onAddFriend(placed.lng, placed.lat, name, true);
      commitSelfPosition(placed.lng, placed.lat);
      const selfId = sessionRef.current.room.selfId;
      if (selfId !== null) mergePlacementCheck("meeting", selfId, placed.lng, placed.lat, placed.result);
    } else dispatch({ type: "fixedClick", lng: placed.lng, lat: placed.lat, name, direct: true, as: target });
    setCamera((prev) => ({ event: "search-pick", seq: (prev?.seq ?? 0) + 1 }));
    showPlacementMessage(placed.message);
  };

  // Renaming keeps the current run (and any solve in flight); its names are overlaid below.
  const onRename = (id: string, name: string) => {
    dispatch({ type: "renameFriend", tab: mode, id, name });
    if (mode === "meeting") roomApi.renameIfSelf(id, name);
  };

  const onRemove = (id: string) => {
    dispatch({ type: "removeFriend", tab: mode, id });
  };

  const onChangeMode = (id: string, nextMode: TravelMode) => {
    dispatch({ type: "setFriendMode", tab: mode, id, mode: nextMode });
    if (mode === "meeting") roomApi.setModeIfSelf(id, nextMode);
  };

  /** Starts a request on one tab: new token, that tab's previous run cleared. */
  const beginRun = (tab: Mode): number => {
    const token = ++counter.current;
    latestRun.current[tab] = token;
    setSlowNote(false);
    setAnimationErrorState((prev) => (prev && prev.tab === tab ? null : prev));
    dispatch({ type: "runStarted", tab, token });
    setCamera((prev) => ({ event: "compute-started", seq: (prev?.seq ?? 0) + 1 }));
    return token;
  };

  /** Fetches a run's roads and playback and prepares them for the map. */
  const loadAnimation = async (
    api: Api,
    result: SolveOk,
    onProgress: (pct: number) => void,
    isCurrent: () => boolean,
  ): Promise<{ playback: FriendPlayback[]; prepared: PreparedRun } | null> => {
    // Both desktop and phone use lighter geometry (LNGLAT_OFFSETS ~1cm precision, sub-pixel
    // simplification, no redundant background roads layer) so panning and playback stay fast.
    const scheme = currentColorScheme();
    if (api.loadPreparedRun) {
      const loaded = await api.loadPreparedRun(result.run_id, result.region_bbox, onProgress, {
        lite: true,
        skipRoads: true,
        scheme,
      });
      return isCurrent() ? loaded : null;
    }
    const [roads, pb] = await Promise.all([api.roads(result.run_id), api.playback(result.run_id)]);
    if (!isCurrent()) return null;
    const prepared = await prepareRunAsync(roads, pb, result.region_bbox, onProgress, {
      lite: true,
      skipRoads: true,
      scheme,
    });
    return isCurrent() ? { playback: pb, prepared } : null;
  };

  /** Shows a solved run immediately without auto-downloading roads/playback; animation loads on demand. */
  const startRun = (tab: Mode, token: number, result: SolveOk, endLabel?: string): void => {
    if (sessionRef.current[tab].token !== token) return;
    dispatch({ type: "runSucceeded", tab, token, run: resultOnlyRun(result, endLabel) });
    setPanelView((prev) => ({ ...prev, [tab]: "result" }));
  };

  const [animationLoadingState, setAnimationLoadingState] = useState<{
    tab: Mode;
    run: MapRun;
    pct: number;
  } | null>(null);
  const animationLoadingRef = useRef<{ tab: Mode; run: MapRun } | null>(null);
  const [animationErrorState, setAnimationErrorState] = useState<{
    tab: Mode;
    run: MapRun;
    message: string;
  } | null>(null);
  const [slowNote, setSlowNote] = useState(false);
  const [routing, setRouting] = useState<RoutingCost>("time");
  const routingRef = useRef<RoutingCost>("time");
  routingRef.current = routing;
  const [departureHour, setDepartureHour] = useState<number>(() => taipeiNowHour());
  const departureHourRef = useRef<number>(departureHour);
  departureHourRef.current = departureHour;
  const [dayTypeOverride, setDayTypeOverride] = useState<DayTypeOverride>("auto");
  const dayTypeOverrideRef = useRef<DayTypeOverride>("auto");
  dayTypeOverrideRef.current = dayTypeOverride;

  /** 播放搜尋動畫 on a result-only run: load the search and play it, the result stays meanwhile. */
  const onLoadAnimation = async () => {
    const tab = modeRef.current;
    const from = sessionRef.current[tab].run;
    if (from === null || from.animated !== false) return;
    if (
      animationLoadingRef.current !== null &&
      animationLoadingRef.current.tab === tab &&
      animationLoadingRef.current.run === from
    ) {
      return;
    }
    const loadingEntry = { tab, run: from, pct: 0 };
    animationLoadingRef.current = { tab, run: from };
    setAnimationLoadingState(loadingEntry);
    setAnimationErrorState((prev) => (prev && prev.tab === tab && prev.run === from ? null : prev));
    try {
      const api = await getApi();
      const loaded = await loadAnimation(
        api,
        from.result,
        (pct) => {
          setAnimationLoadingState((prev) =>
            prev && prev.tab === tab && prev.run === from ? { tab, run: from, pct } : prev,
          );
        },
        () => sessionRef.current[tab].run === from,
      );
      if (loaded === null) return;
      const player = new Player(loaded.playback, DEFAULT_ANIMATION_MS);
      player.play(performance.now());
      setSlowNote(false);
      if (isPhone) dispatchSheet({ type: "set", size: "collapsed" });
      dispatch({
        type: "runReplaced",
        tab,
        from,
        run: {
          ...from,
          prepared: loaded.prepared,
          player,
          animated: true,
          keepResultVisible: true,
          timeSliced: lowGraphics(),
        },
      });
    } catch (e) {
      if (!(e instanceof ApiError)) console.error(e);
      if (sessionRef.current[tab].run === from) {
        setAnimationErrorState({ tab, run: from, message: runErrorMessage(e) });
      }
    } finally {
      if (animationLoadingRef.current?.tab === tab && animationLoadingRef.current?.run === from) {
        animationLoadingRef.current = null;
      }
      setAnimationLoadingState((prev) => (prev && prev.tab === tab && prev.run === from ? null : prev));
    }
  };

  /** Frames came far too slowly: jump to the result and stop drawing the search. */
  const onSlowFrames = useCallback((kind: SlowFrames) => {
    // Steadily slow frames say this device cannot draw it; one stall only stops this run.
    if (kind === "slow") markLowGraphics();
    const tab = modeRef.current;
    const from = sessionRef.current[tab].run;
    if (from === null || from.animated === false) return;
    setSlowNote(true);
    dispatch({ type: "runReplaced", tab, from, run: resultOnlyRun(from.result, from.endLabel, true) });
    // resultOnlyRun is stable.
  }, [resultOnlyRun]);

  /** Latest run started per tab. A failure is hidden only when a newer run replaced it. */
  const latestRun = useRef<Record<Mode, number>>({ meeting: 0, fixed: 0 });
  const superseded = (tab: Mode, token: number) => latestRun.current[tab] !== token;

  const onRunError = (tab: Mode, token: number, e: unknown) => {
    if (superseded(tab, token)) return;
    if (!(e instanceof ApiError)) console.error(e);
    dispatch({ type: "runFailed", tab, token, error: runErrorMessage(e) });
  };


  const onSolve = async (objectiveOverride?: Objective, routingOverride?: RoutingCost) => {
    const tab = "meeting" as const;
    const meeting = sessionRef.current.meeting;
    if (meeting.friends.filter(friendPlaced).length < 2 || placementBlockedRef.current) return;
    setShowSolveRetry(false);
    solveAbortRef.current?.abort();
    cancelledControllerRef.current = null;
    solveOwnerRef.current = tab;
    setSolvePhase("computing");
    setPrepareProgress(null);
    const token = beginRun(tab);
    const controller = new AbortController();
    solveAbortRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), SOLVE_TIMEOUT_MS);
    try {
      const api = await getApi();
      const objective = effectiveMeetingObjective(
        meeting.friends.length,
        objectiveOverride ?? meeting.objective,
      );
      const activeRouting = routingOverride ?? routingRef.current;
      const activeDay = dayTypeOverrideRef.current;
      const activeHour = departureHourRef.current;
      const res = await api.solve(
        {
          friends: toFriendInputs(meeting.friends),
          objective,
          categories: meeting.categories,
          ...(activeRouting === "distance" ? { routing: "distance" as const } : {}),
          ...(activeRouting !== "distance" && activeDay !== "auto" ? { day_type: activeDay } : {}),
          ...(activeRouting !== "distance" ? { departure_time: formatHour(activeHour) } : {}),
        },
        { signal: controller.signal },
      );
      if (res.status !== "ok") {
        if (superseded(tab, token)) return;
        dispatch({ type: "runFailed", tab, token, error: solveFailureMessage(res) });
        return;
      }
      if (sessionRef.current[tab].token !== token) return;
      startRun(tab, token, res);
    } catch (e) {
      if (superseded(tab, token)) return;
      if (e instanceof DOMException && e.name === "AbortError") {
        if (cancelledControllerRef.current !== controller) {
          dispatch({
            type: "runFailed",
            tab,
            token,
            error: `計算超過 ${SOLVE_TIMEOUT_MS / 1000} 秒，請稍後再試`,
          });
          setShowSolveRetry(true);
        }
        return;
      }
      onRunError(tab, token, e);
    } finally {
      window.clearTimeout(timeout);
      if (solveAbortRef.current === controller) {
        solveAbortRef.current = null;
        solveOwnerRef.current = null;
        setSolvePhase("idle");
        setPrepareProgress(null);
      }
      if (cancelledControllerRef.current === controller) cancelledControllerRef.current = null;
      dispatch({ type: "runSettled", tab, token });
    }
  };

  const onDepartureHour = (hour: number) => {
    setDepartureHour(hour);
    departureHourRef.current = hour;
  };

  const onDayTypeOverride = (next: DayTypeOverride) => {
    setDayTypeOverride(next);
    dayTypeOverrideRef.current = next;
  };

  const onRouting = (nextRouting: RoutingCost) => {
    setRouting(nextRouting);
    routingRef.current = nextRouting;
    if (mode === "meeting" && session.meeting.friends.length >= 2 && session.meeting.run) {
      void onSolve(undefined, nextRouting);
    } else if (mode === "fixed" && session.fixed.destination && session.fixed.friends.length >= 1 && session.fixed.run) {
      void onFixedSolve(nextRouting);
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
    if (panelView.meeting !== "edit" && session.meeting.friends.length >= 2 && meetingRun) void onSolve(o);
  };

  const onFixedSolve = async (routingOverride?: RoutingCost) => {
    const tab = "fixed" as const;
    const baseReq = toFixedSolveRequest(session.fixed.friends, session.fixed.destination);
    if (baseReq === null || placementBlockedRef.current) return;
    const activeRouting = routingOverride ?? routingRef.current;
    const activeDay = dayTypeOverrideRef.current;
    const activeHour = departureHourRef.current;
    const req = {
      ...baseReq,
      ...(activeRouting === "distance" ? { routing: "distance" as const } : {}),
      ...(activeRouting !== "distance" && activeDay !== "auto" ? { day_type: activeDay } : {}),
      ...(activeRouting !== "distance" ? { departure_time: formatHour(activeHour) } : {}),
    };
    setShowSolveRetry(false);
    solveAbortRef.current?.abort();
    cancelledControllerRef.current = null;
    solveOwnerRef.current = tab;
    setSolvePhase("computing");
    setPrepareProgress(null);
    const token = beginRun(tab);
    const controller = new AbortController();
    solveAbortRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), SOLVE_TIMEOUT_MS);
    try {
      const api = await getApi();
      const res = await api.solve(req, { signal: controller.signal });
      if (res.status !== "ok") {
        if (superseded(tab, token)) return;
        dispatch({ type: "runFailed", tab, token, error: solveFailureMessage(res) });
        return;
      }
      if (sessionRef.current[tab].token !== token) return;
      startRun(tab, token, res, destinationName(session.fixed.destination));
    } catch (e) {
      if (superseded(tab, token)) return;
      if (e instanceof DOMException && e.name === "AbortError") {
        if (cancelledControllerRef.current !== controller) {
          dispatch({
            type: "runFailed",
            tab,
            token,
            error: `計算超過 ${SOLVE_TIMEOUT_MS / 1000} 秒，請稍後再試`,
          });
          setShowSolveRetry(true);
        }
        return;
      }
      onRunError(tab, token, e);
    } finally {
      window.clearTimeout(timeout);
      if (solveAbortRef.current === controller) {
        solveAbortRef.current = null;
        solveOwnerRef.current = null;
        setSolvePhase("idle");
        setPrepareProgress(null);
      }
      if (cancelledControllerRef.current === controller) cancelledControllerRef.current = null;
      dispatch({ type: "runSettled", tab, token });
    }
  };

  const onCancelSolve = useCallback(() => {
    const controller = solveAbortRef.current;
    cancelledControllerRef.current = controller;
    const tab = solveOwnerRef.current ?? modeRef.current;
    controller?.abort();
    solveAbortRef.current = null;
    solveOwnerRef.current = null;
    setSolvePhase("idle");
    setPrepareProgress(null);
    const token = sessionRef.current[tab].token;
    if (token !== 0) dispatch({ type: "runSettled", tab, token });
  }, []);

  const onRetrySolve = () => {
    setShowSolveRetry(false);
    if (modeRef.current === "fixed") void onFixedSolve();
    else void onSolve();
  };

  // Room seats that have not been placed yet are left out of the solve, so they do not count.
  const tooFew = friends.filter(friendPlaced).length < 2;
  const isFixed = mode === "fixed";

  const selectedShopId = shopPick !== null && run !== null && shopPick.runId === run.result.run_id ? shopPick.placeId : null;

  // Persist room categories, strategy, and meetup result per room across F5 reloads.
  const {
    categories: meetingCategories,
    objective: meetingObjective,
    run: meetingRun,
    solving: meetingSolving,
    stale: meetingStale,
    previous: meetingPrevious,
    friends: meetingFriends,
  } = session.meeting;
  useEffect(() => {
    const code = session.room.code;
    if (code === null || session.room.selfId === null) return;
    if (meetingSolving) {
      const prior = loadRoomSolve(code);
      saveRoomSolve(code, {
        categories: meetingCategories,
        objective: meetingObjective,
        result: prior?.result ?? null,
        selectedShopId: prior?.selectedShopId ?? null,
        previous: prior?.previous ?? null,
        friendPoints: prior?.friendPoints ?? [],
      });
      return;
    }
    const result = meetingRun?.result ?? null;
    const shopId = result !== null && shopPick !== null && shopPick.runId === result.run_id ? shopPick.placeId : null;
    const friendPoints =
      result === null
        ? []
        : meetingStale
          ? (loadRoomSolve(code)?.friendPoints ?? [])
          : friendPointsOf(meetingFriends);
    saveRoomSolve(code, {
      categories: meetingCategories,
      objective: meetingObjective,
      result,
      selectedShopId: shopId,
      previous: meetingPrevious,
      friendPoints,
    });
  }, [
    session.room.code,
    session.room.selfId,
    meetingCategories,
    meetingObjective,
    meetingRun,
    meetingSolving,
    meetingStale,
    meetingPrevious,
    meetingFriends,
    shopPick,
  ]);

  /** The run's result as shown, with the friends' current names and the chosen shop. */
  const shownResult = useMemo(() => {
    if (run === null) return null;
    const base = applySelectedShop(withFriendNames(run.result, friends), selectedShopId);
    const endLabel = run.endLabel?.trim();
    if (
      mode === "fixed" &&
      endLabel &&
      endLabel !== "目的地" &&
      endLabel !== "我的位置" &&
      !base.meeting.name?.trim()
    ) {
      return { ...base, meeting: { ...base.meeting, name: endLabel } };
    }
    return base;
  }, [run, friends, selectedShopId, mode]);

  const finished = run?.player.status === "finished";
  const pointGooglePlaceId = useGooglePlaceId(finished && shownResult ? shownResult.meeting : null);
  const pointLabel = useMemo(
    () =>
      finished && shownResult
        ? selectedPointLabel({ ...shownResult.meeting, googlePlaceId: pointGooglePlaceId })
        : null,
    [finished, shownResult, pointGooglePlaceId],
  );

  // On phones, bring the sheet to half once per run when its result appears, so the route draw-on is visible.
  const collapsedForRun = useRef<string | null>(null);
  useEffect(() => {
    const runId = run?.result.run_id ?? null;
    if (!run || !finished || runId === null || collapsedForRun.current === runId) return;
    collapsedForRun.current = runId;
    if (isPhone) {
      if (expandAfterApplyRef.current) {
        expandAfterApplyRef.current = false;
        dispatchSheet({ type: "set", size: "expanded" });
      } else {
        dispatchSheet({ type: "resultShown" });
      }
    }
  }, [run, finished, isPhone]);

  // On phones, a new error raises the sheet so the whole message is readable above the tab bar.
  const activeError = active.error;
  useEffect(() => {
    if (isPhone && activeError) dispatchSheet({ type: "resultShown" });
  }, [activeError, isPhone]);

  // Entering a room (a link, the join form, or F5 rejoining): show everyone in it.
  // On a phone the sheet drops to its short strip so the map is what you see.
  const roomSelfId = session.room.selfId;
  useEffect(() => {
    if (roomSelfId === null) return;
    if (isPhone && !sessionRef.current.meeting.run) dispatchSheet({ type: "set", size: "collapsed" });
    setCamera((prev) => ({ event: "room-entered", seq: (prev?.seq ?? 0) + 1 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per seat, not again when isPhone flips
  }, [roomSelfId]);

  const resultRef = useRef<HTMLDivElement>(null);
  const scrolledForRun = useRef<string | null>(null);
  useEffect(() => {
    const runId = run?.result.run_id ?? null;
    if (!run || !finished || runId === null || scrolledForRun.current === runId) return;
    scrolledForRun.current = runId;
    resultRef.current?.scrollIntoView({ block: "start", behavior: scrollBehavior() });
  }, [run, finished]);

  // Dismiss the undo toast for the tab that is showing it.
  useEffect(() => {
    if (lastRemoved === null) return;
    const tab = mode;
    const timer = window.setTimeout(() => dispatch({ type: "dismissUndo", tab }), 8000);
    return () => window.clearTimeout(timer);
  }, [lastRemoved, mode]);

  const canRecalculate = !placementBlocked && (isFixed ? toFixedSolveRequest(friends, destination) !== null : !tooFew);

  const onRecalculate = () => {
    if (isFixed) return onFixedSolve();
    return onSolve();
  };

  const pendingLabel = mode === "meeting" || destination !== null ? "在這裡加人" : "放目的地";

  const summary =
    finished && isFixed && shownResult
      ? fixedSummary(shownResult)
      : finished && shownResult
        ? `集合點：${meetingTitle(shownResult)} · 總距離 ${formatKm(shownResult.total_distance_m)}`
        : isFixed
          ? `到指定地點 · ${friends.length} 人`
          : `找集合點 · ${friends.length} 位朋友`;

  const compareText = session.meeting.previous
    ? `改用「${objectiveLabel(session.meeting.previous.objective)}」時：最遠${driveTimeText(session.meeting.previous.max_distance_m)}（${formatKm(session.meeting.previous.max_distance_m)}），總距離 ${formatKm(session.meeting.previous.total_distance_m)}`
    : null;

  const effectiveObjective =
    mode === "meeting" ? effectiveMeetingObjective(session.meeting.friends.length, objective) : objective;

  const effectiveView: PanelView =
    run !== null && shownResult !== null && panelView[mode] === "result" ? "result" : "edit";

  const animationLoading =
    run !== null &&
    animationLoadingState !== null &&
    animationLoadingState.tab === mode &&
    animationLoadingState.run === run
      ? animationLoadingState.pct
      : null;

  const animationError =
    run !== null &&
    animationErrorState !== null &&
    animationErrorState.tab === mode &&
    animationErrorState.run === run
      ? animationErrorState.message
      : null;

  const model: ChromeModel = {
    mode,
    onMode,
    view: effectiveView,
    onEditConditions: () => {
      if (mode === "meeting" && categoryDraft !== null) {
        dispatch({ type: "setCategories", categories: categoryDraft });
        setCategoryDraft(null);
      }
      setPanelView((prev) => ({ ...prev, [mode]: "edit" }));
    },
    onShowResult: () => {
      if (run !== null && shownResult !== null) {
        setPanelView((prev) => ({ ...prev, [mode]: "result" }));
        if (isPhone && sheetSize === "collapsed") dispatchSheet({ type: "resultShown" });
      }
    },
    graphText: graphStatusText(graph),
    searchNote,
    offIsland,
    onOffIsland,
    onSearchPick,
    getViewbox: () => viewboxRef.current?.() ?? null,
    points: {
      hasDestination: destination !== null,
      friendCount: friends.length,
      inRoom: session.room.selfId !== null,
    },
    stale: active.stale,
    solving,
    canRecalculate,
    onRecalculate,
    run,
    shownResult,
    finished,
    isFixed,
    objective: effectiveObjective,
    onObjective,
    routing,
    onRouting,
    departureHour,
    onDepartureHour,
    dayTypeOverride,
    onDayTypeOverride,
    compareText,
    resultRef,
    friends,
    onRename,
    onRemove,
    onChangeMode,
    warnings,
    notice,
    undo:
      lastRemoved !== null
        ? { name: lastRemoved.friend.name || "這位", onUndo: () => dispatch({ type: "undoRemove", tab: mode }) }
        : null,
    summaryLine,
    placementBlocked: placementBlocked && (isFixed ? toFixedSolveRequest(friends, destination) !== null : !tooFew),
    error,
    destination,
    onResetDestination,
    stepMode,
    onStepMode: setStepMode,
    canSolve: !tooFew && !placementBlocked,
    onSolve: () => void onSolve(),
    categories: session.meeting.categories,
    categoryDraft,
    onDraftCategories: (next) => {
      setCategoryDraft(next === null ? null : [...next]);
    },
    onToggleCategory: (id) => {
      setCategoryDraft(null);
      dispatch({ type: "toggleCategory", id });
      setShopPick(null);
    },
    onApplyCategories: (categories) => {
      setCategoryDraft(null);
      dispatch({ type: "setCategories", categories: [...categories] });
      setShopPick(null);
      if (isPhone && categories.length > 0) {
        expandAfterApplyRef.current = true;
        dispatchSheet({ type: "set", size: "expanded" });
      }
      queueMicrotask(() => {
        if (
          sessionRef.current.meeting.friends.filter(friendPlaced).length >= 2 &&
          !placementBlockedRef.current
        ) {
          void onSolve();
        }
      });
    },
    selectedShopId,
    onSelectShop: (placeId) => {
      if (run !== null) setShopPick({ runId: run.result.run_id, placeId });
    },
    canFixed: toFixedSolveRequest(friends, destination) !== null && !placementBlocked,
    onFixedSolve: () => void onFixedSolve(),
    showOneMoreHint: mode === "meeting" && friends.length === 1,
    meetingFriendCount: session.meeting.friends.filter(friendPlaced).length,
    onCopyMeetingFriends: () => {
      dispatch({ type: "copyMeetingFriendsToFixed" });
    },
    onSkipToEnd: () => resultRef.current?.scrollIntoView({ block: "start", behavior: scrollBehavior() }),
    drawingRoutes,
    roomMembers: session.meeting.friends.length,
    animated: run?.animated !== false,
    animationLoading,
    animationError,
    onLoadAnimation: () => void onLoadAnimation(),
    slowNote,
    waitMessage,
    solvePhase,
    solveWaitSeconds: waitSeconds,
    prepareProgress,
    onCancelSolve: solving ? onCancelSolve : null,
    onRetrySolve: showSolveRetry ? onRetrySolve : null,
    showSolveRetry,
    summary,
    sheetSize,
    onSheet: dispatchSheet,
    room: roomApi.panel,
    roomOpen,
    onRoomOpenChange: setRoomOpen,
    highlightedFriendId,
    onHighlightFriend: setHighlightedFriendId,
    onOpenFriendMenu: (id, pos) => setFriendMenu({ friendId: id, x: pos.x, y: pos.y }),
    hasUnreadUpdate: unreadUpdate,
    onOpenChangelog: openChangelog,
    onOpenOnboarding: openOnboarding,
    onDismissUpdate: dismissUpdate,
    onLoadDemo,
    onOpenRoomPanel: () => {
      roomApi.requestOpenRoom();
      setRoomOpen(true);
    },
    onUseMyLocation: () => {
      if (typeof navigator === "undefined" || !navigator.geolocation) {
        showPlacementMessage("這台裝置不支援定位，請改用搜尋或直接點地圖");
        return;
      }
      showPlacementMessage("正在取得你的位置…");
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const target = defaultTarget(modeRef.current, {
            hasDestination: sessionRef.current.fixed.destination !== null,
            friendCount:
              modeRef.current === "meeting"
                ? sessionRef.current.meeting.friends.length
                : sessionRef.current.fixed.friends.length,
          });
          void onSearchPick(pos.coords.longitude, pos.coords.latitude, "我的位置", target, true);
        },
        (err) => {
          if (err.code === err.PERMISSION_DENIED) {
            showPlacementMessage("無法取得位置，請允許瀏覽器定位權限，或改用搜尋／點地圖");
          } else if (err.code === err.TIMEOUT) {
            showPlacementMessage("定位逾時，請再試一次或改用搜尋／點地圖");
          } else {
            showPlacementMessage("目前無法定位，請改用搜尋或直接點地圖");
          }
        },
        { enableHighAccuracy: false, timeout: 10_000 },
      );
    },
  };


  const isAnimating = solving || drawingRoutes || run?.player.status === "playing";
  const mapMarkers = useMemo(
    () => (isFixed ? fixedMarkers : friends.filter(friendPlaced)),
    [isFixed, fixedMarkers, friends],
  );

  return (
    <div className={isAnimating ? "app is-animating" : "app"}>
      <MapView
        markers={mapMarkers}
        run={run}
        onMapClick={onMapClick}
        onMoveMarker={isFixed ? onFixedMove : onMoveFriend}
        onPlaceMarker={isFixed ? onPlaceFixed : onPlaceFriend}
        lockedFriendIds={isFixed ? undefined : lockedFriendIds}
        ownFriendId={isFixed ? null : session.room.selfId}
        highlightedFriendId={highlightedFriendId}
        onHoverMarker={setHighlightedFriendId}
        onMarkerMenu={(id, pos) => setFriendMenu({ friendId: id, x: pos.x, y: pos.y })}
        hasUnreadUpdate={unreadUpdate}
        onOpenChangelog={openChangelog}
        onOpenOnboarding={openOnboarding}
        onOffIsland={onDragRefusedOffIsland}
        fitPadding={fitPadding(isPhone, sheetSize, viewportHeight, inspectorOpen, isFixed, session.room.selfId !== null)}
        controlsHost={isPhone ? controlsHost : null}
        labelResult={shownResult ?? undefined}
        camera={camera}
        searching={solving}
        onSlowFrames={onSlowFrames}
        onDrawingRoutes={setDrawingRoutes}
        viewboxRef={viewboxRef}
        markerWarnings={warnings}
        metroRoutes={metroRoutes}
        pending={active.pending}
        pendingLabel={pendingLabel}
        onConfirmPending={() => {
          void (async () => {
            const tab = modeRef.current;
            const pending = sessionRef.current[tab].pending;
            if (pending === null) return;
            const placed = await snapPlace("pending", pending.lng, pending.lat);
            dispatch({ type: "cancelPending" });
            if (!onTaiwanIsland(placed.lng, placed.lat)) {
              showPlacementMessage("off-island");
              return;
            }
            if (modeRef.current !== tab) return;
            if (tab === "fixed") onFixedMapClick(placed.lng, placed.lat, undefined, true);
            else onAddFriend(placed.lng, placed.lat, undefined, true);
            showPlacementMessage(placed.message);
          })();
        }}
        onCancelPending={() => dispatch({ type: "cancelPending" })}
        pointLabel={isPhone ? null : pointLabel}
      />
      {isPhone ? (
        <PhoneChrome model={model} onControlsHost={setControlsHost} />
      ) : (
        <DesktopChrome model={model} open={inspectorOpen} onToggle={() => setInspectorOpen((value) => !value)} />
      )}
      <ChangelogDialog open={changelogOpen} onClose={() => setChangelogOpen(false)} />
      <OnboardingCards open={onboardingOpen} onClose={closeOnboarding} onLoadDemo={onLoadDemo} />
      <FriendActionMenu
        request={friendMenu}
        friend={friendMenu ? (friends.find((f) => f.id === friendMenu.friendId) ?? null) : null}
        isPhone={isPhone}
        shared={!isFixed && session.room.selfId !== null}
        isMine={!isFixed && session.room.selfId !== null && friendMenu?.friendId === session.room.selfId}
        gpsOnly={!isFixed && session.room.selfId !== null && session.room.locationMode === "gps"}
        getViewbox={() => viewboxRef.current?.() ?? null}
        onClose={() => setFriendMenu(null)}
        onMoveToPlace={(id, lng, lat, name) => {
          onRename(id, name);
          if (isFixed) void onPlaceFixed(id, lng, lat);
          else void onPlaceFriend(id, lng, lat);
          setCamera((prev) => ({ event: "search-fly", seq: (prev?.seq ?? 0) + 1, center: [lng, lat] }));
        }}
        onLocateToMe={(id) => {
          if (typeof navigator === "undefined" || !navigator.geolocation) {
            showPlacementMessage("這台裝置不支援定位，請改用搜尋或直接點地圖");
            return;
          }
          showPlacementMessage("正在取得你的位置…");
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              const lng = pos.coords.longitude;
              const lat = pos.coords.latitude;
              if (!onTaiwanIsland(lng, lat)) {
                showPlacementMessage("off-island");
                return;
              }
              if (isFixed) void onPlaceFixed(id, lng, lat);
              else void onPlaceFriend(id, lng, lat);
              setCamera((prev) => ({ event: "search-fly", seq: (prev?.seq ?? 0) + 1, center: [lng, lat] }));
            },
            (err) => {
              if (err.code === err.PERMISSION_DENIED) {
                showPlacementMessage("無法取得位置，請允許瀏覽器定位權限，或改用搜尋／點地圖");
              } else if (err.code === err.TIMEOUT) {
                showPlacementMessage("定位逾時，請再試一次或改用搜尋／點地圖");
              } else {
                showPlacementMessage("目前無法定位，請改用搜尋或直接點地圖");
              }
            },
            { enableHighAccuracy: false, timeout: 10_000 },
          );
        }}
        onFocusOnMap={(id) => {
          const target = friends.find((f) => f.id === id);
          if (!target) return;
          setHighlightedFriendId(id);
          setCamera((prev) => ({
            event: "search-fly",
            seq: (prev?.seq ?? 0) + 1,
            center: [target.lng, target.lat],
          }));
        }}
        onRename={onRename}
        onRemove={onRemove}
      />
    </div>
  );
}
