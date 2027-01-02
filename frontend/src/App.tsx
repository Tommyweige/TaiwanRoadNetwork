import { startTransition, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { usePlayer } from "./animation/usePlayer";
import { getApi } from "./api/client";
import { ApiError } from "./api/errors";
import {
  fixedCheckPoints,
  meetingCheckPoints,
  pointWarnings,
  searchPlacement,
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
import { travelTimeText } from "./components/resultView";
import { hasUnreadUpdate, markUpdateSeen } from "./changelog";
import ChangelogDialog from "./components/ChangelogDialog";
import FriendActionMenu, { type FriendMenuRequest } from "./components/FriendActionMenu";
import type { DemoPreset } from "./components/demoPresets";
import OnboardingCards, { hasSeenOnboarding, markOnboardingSeen } from "./components/OnboardingCards";
import { friendPlaced, withFriendNames, type Friend } from "./components/friends";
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
  type SavedRoomSolve,
} from "./rooms/roomSolveStorage";
import { useRoom } from "./rooms/useRoom";
import { onTaiwanIsland } from "./map/island";
import { initialSession, sessionReducer, type Mode } from "./components/session";
import { useGooglePlaceId } from "./components/useGooglePlaceId";
import { useSolveRunner } from "./components/useSolveRunner";
import { OBJECTIVE_LABEL, effectiveMeetingObjective } from "./components/objective";
import { applySelectedShop } from "./components/shops";
import DesktopChrome from "./chrome/DesktopChrome";
import PhoneChrome from "./chrome/PhoneChrome";
import { fitPadding } from "./chrome/fitPadding";
import { graphStatusText, type ChromeModel, type PanelView } from "./chrome/model";
import MapView, { type CameraRequest, type MapRun } from "./map/MapView";
import { scrollBehavior } from "./map/motion";
import { selectedPointLabel } from "./map/pointLabel";
import { meetingTitle } from "./map/routeGeometry";
import type { GraphStatus, MetroRoute, Objective, TravelMode, ViewBox } from "./types/api";
import "./styles.css";

function objectiveLabel(objective: Objective): string {
  return OBJECTIVE_LABEL[objective];
}

const PHONE_QUERY = "(max-width: 960px)";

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
  /** Monotonic id of each placement check, separate from the run counter. */
  const checkCounter = useRef(0);
  /** Camera planner request; seq makes a repeat of the same kind of event run again. */
  const [camera, setCamera] = useState<CameraRequest | null>(null);
  const [drawingRoutes, setDrawingRoutes] = useState(false);
  /** Mirrors whether any placement warning blocks solving; updated below after warnings compute. */
  const placementBlockedRef = useRef(false);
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
  const [panelView, setPanelView] = useState<Record<Mode, PanelView>>({ meeting: "edit", fixed: "edit" });
  const modeRef = useRef<Mode>(session.mode);
  modeRef.current = session.mode;
  const onResultReady = useCallback((tab: Mode) => {
    setPanelView((prev) => ({ ...prev, [tab]: "result" }));
  }, []);
  const onComputeStarted = useCallback(() => {
    setCamera((prev) => ({ event: "compute-started", seq: (prev?.seq ?? 0) + 1 }));
  }, []);
  const onAnimationStart = useCallback(() => {
    if (isPhoneRef.current) dispatchSheet({ type: "set", size: "collapsed" });
  }, []);
  const solveRunner = useSolveRunner({
    session,
    sessionRef,
    modeRef,
    placementBlockedRef,
    dispatch,
    onResultReady,
    onComputeStarted,
    onAnimationStart,
  });
  const { resultOnlyRun } = solveRunner;
  useEffect(() => {
    if (pendingDemoSeq === 0) return;
    if (sessionRef.current.meeting.friends.filter(friendPlaced).length < 2) return;
    void solveRunner.solveMeeting();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire once per demo click after state commits
  }, [pendingDemoSeq]);
  const viewboxRef = useRef<(() => ViewBox | null) | null>(null);
  const [shopPick, setShopPick] = useState<{ runId: string; placeId: string } | null>(null);
  /** In-memory cache of the last saved room solve payload so drag/rename never calls JSON.parse synchronously. */
  const lastSavedRoomSolveRef = useRef<{ code: string; state: SavedRoomSolve; sig: string } | null>(null);
  const pendingRoomSaveRef = useRef<{ code: string; state: SavedRoomSolve; timer: ReturnType<typeof setTimeout> } | null>(
    null,
  );
  const flushRoomSave = useCallback(() => {
    const pending = pendingRoomSaveRef.current;
    if (pending === null) return;
    clearTimeout(pending.timer);
    pendingRoomSaveRef.current = null;
    saveRoomSolve(pending.code, pending.state);
  }, []);
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushRoomSave();
    };
    window.addEventListener("pagehide", flushRoomSave);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      flushRoomSave();
      window.removeEventListener("pagehide", flushRoomSave);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [flushRoomSave]);
  const dispatchRoomAction = useCallback(
    (action: Parameters<typeof dispatch>[0]) => {
      if (action.type === "roomEntered") {
        const saved = loadRoomSolve(action.code);
        if (saved !== null) {
          lastSavedRoomSolveRef.current = { code: action.code, state: saved, sig: "" };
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
        lastSavedRoomSolveRef.current = null;
        setPanelView((prev) => ({ ...prev, meeting: "edit" }));
      } else if (action.type === "roomLeft" && sessionRef.current.room.code !== null) {
        if (pendingRoomSaveRef.current !== null) {
          clearTimeout(pendingRoomSaveRef.current.timer);
          pendingRoomSaveRef.current = null;
        }
        lastSavedRoomSolveRef.current = null;
        forgetRoomSolve(sessionRef.current.room.code);
        setPanelView((prev) => ({ ...prev, meeting: "edit" }));
      }
      dispatch(action);
    },
    [resultOnlyRun],
  );
  const roomPath = useMemo(() => roomCodeFromPath(window.location.pathname), []);
  const [roomOpen, setRoomOpen] = useState(() => roomPath !== null && roomPath !== "invalid");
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
    { onOpenChange: setRoomOpen },
  );

  const mode = session.mode;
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
    solveRunner.clearAnimationError();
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
      if (result === null) return;
      const checks = toChecks([{ id, lng, lat }], [{ ...result, id }]);
      if (Object.keys(checks).length > 0) dispatch({ type: "patchChecks", tab, checks });
    },
    [],
  );

  const snapPlace = useCallback(async (id: string, lng: number, lat: number) => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return { ...searchPlacement(lng, lat, null), result: null };
    }
    try {
      const [result] = await (await getApi()).snapCheck([{ id, lng, lat }]);
      const placed = searchPlacement(lng, lat, result ?? null);
      return {
        ...placed,
        result: result !== undefined ? { ...result, id } : null,
      };
    } catch (e) {
      if (!(e instanceof ApiError)) console.error(e);
      return { ...searchPlacement(lng, lat, null), result: null };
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

  const checkKey = useMemo(
    () => JSON.stringify(checkPoints.map((p) => ({ id: p.id, lng: p.lng, lat: p.lat }))),
    [checkPoints],
  );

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
  // Synced into a ref declared above so solves started from callbacks see the current answer.
  const placementBlocked = Object.keys(warnings).length > 0;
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
              total_duration_s: meetingRun.result.total_duration_s ?? null,
              max_duration_s: meetingRun.result.max_duration_s ?? null,
            },
          }
        : {}),
    });
    if (panelView.meeting !== "edit" && session.meeting.friends.length >= 2 && meetingRun) {
      void solveRunner.solveMeeting(o);
    }
  };

  // Room seats that have not been placed yet are left out of the solve, so they do not count.
  const tooFew = friends.filter(friendPlaced).length < 2;
  const isFixed = mode === "fixed";

  const selectedShopId = shopPick !== null && run !== null && shopPick.runId === run.result.run_id ? shopPick.placeId : null;

  // Persist room categories, strategy, and meetup result per room across F5 reloads.
  // Cached in a ref and debounced 250ms (flushed on pagehide/visibilitychange) to keep INP low.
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
    const cached = lastSavedRoomSolveRef.current?.code === code ? lastSavedRoomSolveRef.current : null;
    const nextState: SavedRoomSolve = meetingSolving
      ? {
          categories: meetingCategories,
          objective: meetingObjective,
          result: cached?.state.result ?? null,
          selectedShopId: cached?.state.selectedShopId ?? null,
          previous: cached?.state.previous ?? null,
          friendPoints: cached?.state.friendPoints ?? [],
        }
      : (() => {
          const result = meetingRun?.result ?? null;
          const shopId =
            result !== null && shopPick !== null && shopPick.runId === result.run_id ? shopPick.placeId : null;
          const friendPoints =
            result === null
              ? []
              : meetingStale
                ? (cached?.state.friendPoints ?? [])
                : friendPointsOf(meetingFriends);
          return {
            categories: meetingCategories,
            objective: meetingObjective,
            result,
            selectedShopId: shopId,
            previous: meetingPrevious,
            friendPoints,
          };
        })();
    // Signature excludes friend names so renaming never triggers localStorage serialization.
    const prevObj = nextState.previous;
    const sig = [
      code,
      nextState.categories.join(","),
      nextState.objective,
      nextState.result?.run_id ?? "",
      nextState.selectedShopId ?? "",
      prevObj ? `${prevObj.objective}:${prevObj.total_distance_m}:${prevObj.max_distance_m}:${prevObj.total_duration_s ?? ""}:${prevObj.max_duration_s ?? ""}` : "",
      nextState.friendPoints.map((p) => `${p.id}:${p.lng},${p.lat}`).join(";"),
    ].join("|");
    if (cached && cached.sig === sig) return;
    lastSavedRoomSolveRef.current = { code, state: nextState, sig };
    if (pendingRoomSaveRef.current !== null) {
      clearTimeout(pendingRoomSaveRef.current.timer);
    }
    const timer = setTimeout(() => {
      pendingRoomSaveRef.current = null;
      saveRoomSolve(code, nextState);
    }, 250);
    pendingRoomSaveRef.current = { code, state: nextState, timer };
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
    if (currentPanelView !== "result" || resultRef.current === null) return;
    scrolledForRun.current = runId;
    resultRef.current.scrollIntoView({ block: "start", behavior: scrollBehavior() });
  }, [run, finished, currentPanelView]);

  // Dismiss the undo toast for the tab that is showing it.
  useEffect(() => {
    if (lastRemoved === null) return;
    const tab = mode;
    const timer = window.setTimeout(() => dispatch({ type: "dismissUndo", tab }), 8000);
    return () => window.clearTimeout(timer);
  }, [lastRemoved, mode]);

  const canRecalculate = !placementBlocked && (isFixed ? toFixedSolveRequest(friends, destination) !== null : !tooFew);

  const onRecalculate = () => {
    if (isFixed) return solveRunner.solveFixed();
    return solveRunner.solveMeeting();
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
    ? `改用「${objectiveLabel(session.meeting.previous.objective)}」時：最遠${travelTimeText(session.meeting.previous.max_duration_s, session.meeting.previous.max_distance_m)}（${formatKm(session.meeting.previous.max_distance_m)}），總距離 ${formatKm(session.meeting.previous.total_distance_m)}`
    : null;

  const effectiveObjective =
    mode === "meeting" ? effectiveMeetingObjective(session.meeting.friends.length, objective) : objective;

  const effectiveView: PanelView =
    run !== null && shownResult !== null && panelView[mode] === "result" ? "result" : "edit";

  const model: ChromeModel = {
    view: {
      mode,
      onMode,
      panel: effectiveView,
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
      sheetSize,
      onSheet: dispatchSheet,
      graphText: graphStatusText(graph),
      hasUnreadUpdate: unreadUpdate,
      onOpenChangelog: openChangelog,
      onDismissUpdate: dismissUpdate,
      onOpenOnboarding: openOnboarding,
      onLoadDemo,
    },
    search: {
      note: searchNote,
      offIsland,
      onOffIsland,
      onPick: onSearchPick,
      getViewbox: () => viewboxRef.current?.() ?? null,
      points: {
        hasDestination: destination !== null,
        friendCount: friends.length,
        inRoom: session.room.selfId !== null,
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
    },
    friends: {
      list: friends,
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
      destination,
      onResetDestination,
      showOneMoreHint: mode === "meeting" && friends.length === 1,
      meetingFriendCount: session.meeting.friends.filter(friendPlaced).length,
      onCopyMeetingFriends: () => {
        dispatch({ type: "copyMeetingFriendsToFixed" });
      },
      highlightedId: highlightedFriendId,
      onHighlight: setHighlightedFriendId,
      onOpenMenu: (id, pos) => setFriendMenu({ friendId: id, x: pos.x, y: pos.y }),
    },
    solve: {
      isFixed,
      solving,
      canSolve: !tooFew && !placementBlocked,
      onSolve: () => void solveRunner.solveMeeting(),
      canFixed: toFixedSolveRequest(friends, destination) !== null && !placementBlocked,
      onFixedSolve: () => void solveRunner.solveFixed(),
      canRecalculate,
      onRecalculate,
      objective: effectiveObjective,
      onObjective,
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
            void solveRunner.solveMeeting();
          }
        });
      },
      error,
      isNoShop: solveRunner.isNoShop,
      waitMessage: solveRunner.waitMessage,
      phase: solveRunner.solvePhase,
      waitSeconds: solveRunner.solveWaitSeconds,
      prepareProgress: solveRunner.prepareProgress,
      onCancel: solving ? solveRunner.cancelSolve : null,
      onRetry: solveRunner.showSolveRetry ? solveRunner.retrySolve : null,
      showRetry: solveRunner.showSolveRetry,
    },
    result: {
      run,
      shown: shownResult,
      stale: active.stale,
      finished,
      compareText,
      summary,
      ref: resultRef,
      selectedShopId,
      onSelectShop: (placeId) => {
        if (run !== null) {
          const runId = run.result.run_id;
          startTransition(() => setShopPick({ runId, placeId }));
        }
      },
      stepMode,
      onStepMode: setStepMode,
      onSkipToEnd: () => resultRef.current?.scrollIntoView({ block: "start", behavior: scrollBehavior() }),
      drawingRoutes,
      animated: run?.animated !== false,
      animationLoading: solveRunner.animationLoading,
      animationError: solveRunner.animationError,
      onLoadAnimation: () => void solveRunner.loadAnimation(),
      slowNote: solveRunner.slowNote,
      metroRoutes,
    },
    room: {
      panel: roomApi.panel,
      members: session.meeting.friends.length,
      open: roomOpen,
      onOpenChange: setRoomOpen,
      onOpenPanel: () => {
        roomApi.requestOpenRoom();
        setRoomOpen(true);
      },
    },
  };


  const inRoom = session.room.selfId !== null;
  const stableFitPadding = useMemo(
    () => fitPadding(isPhone, sheetSize, viewportHeight, inspectorOpen, isFixed, inRoom),
    [isPhone, sheetSize, viewportHeight, inspectorOpen, isFixed, inRoom],
  );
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
        fitPadding={stableFitPadding}
        controlsHost={isPhone ? controlsHost : null}
        labelResult={shownResult ?? undefined}
        camera={camera}
        searching={solving}
        onSlowFrames={solveRunner.onSlowFrames}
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
