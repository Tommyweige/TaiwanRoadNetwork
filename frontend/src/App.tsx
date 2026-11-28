import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Player } from "./animation/player";
import { usePlayer } from "./animation/usePlayer";
import { getApi, type Api } from "./api/client";
import { ApiError, NETWORK_MESSAGE, runErrorMessage, solveFailureMessage } from "./api/errors";
import BottomSheet from "./components/BottomSheet";
import FriendList from "./components/FriendList";
import FriendStats from "./components/FriendStats";
import PlaybackControls from "./components/PlaybackControls";
import ResultPanel, { MeetingDetails } from "./components/ResultPanel";
import RoutePanel, { RouteDetails, RouteResult } from "./components/RoutePanel";
import PlaceSearch from "./components/PlaceSearch";
import SolveControls from "./components/SolveControls";
import {
  fixedCheckPoints,
  meetingCheckPoints,
  pointWarnings,
  routeCheckPoints,
  searchPlacement,
  toChecks,
  warningSummary,
} from "./components/checks";
import { sheetReducer, type SheetSize } from "./components/sheet";
import SpeedPicker from "./components/SpeedPicker";
import {
  DESTINATION_COLOR,
  DESTINATION_ID,
  destinationMarker,
  destinationName,
  fixedSummary,
  toFixedSolveRequest,
} from "./components/destination";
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
import { initialSession, sessionReducer, type Mode } from "./components/session";
import { prepareRun } from "./map/layers";
import MapView, { type FitPadding, type MapFocus, type MapRun } from "./map/MapView";
import { meetingTitle } from "./map/routeGeometry";
import ApplePrototype from "./prototype/ApplePrototype";
import PrototypeSwitcher from "./prototype/PrototypeSwitcher";
import { placeDemoPoints } from "./prototype/demoPoints";
import { appleFitPadding } from "./prototype/fitPadding";
import type { AppleModel } from "./prototype/model";
import { readVariant, type AppleVariant } from "./prototype/variants";
import type { GraphStatus, Objective, RouteOk, SnapCheckResult, SolveOk, ViewBox } from "./types/api";
import "./styles.css";
import "./prototype/prototype.css";

const TABS: { value: Mode; label: string }[] = [
  { value: "meeting", label: "找集合點" },
  { value: "route", label: "A→B 路線" },
  { value: "fixed", label: "到指定地點" },
];

function objectiveLabel(objective: Objective): string {
  return objective === "min_sum" ? "總距離最短" : "最遠那位最短";
}

const PHONE_QUERY = "(max-width: 767px)";

/** Fit padding clearing the bottom sheet at its current size (phone); read when a run is fitted. */
function phoneFitPadding(size: SheetSize): FitPadding {
  const bottom = size === "collapsed" ? 100 : Math.round(window.innerHeight * 0.45) + 16;
  return { top: 72, bottom, left: 56, right: 56 };
}
/** Fit padding clearing the floating card (desktop). */
const DESKTOP_FIT_PADDING: FitPadding = { top: 40, bottom: 40, left: 384, right: 40 };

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
  const [variant, setVariant] = useState<AppleVariant | null>(readVariant);
  const [layersHost, setLayersHost] = useState<HTMLElement | null>(null);
  const [sheetSize, dispatchSheet] = useReducer(sheetReducer, "half");
  const [session, dispatch] = useReducer(sessionReducer<MapRun>, undefined, initialSession);
  /** Mirrors session so a solve can tell, after an await, that its tab has moved on. */
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [speed, setSpeed] = useState<Speed>(DEFAULT_SPEED);
  /** Current animation length, read when a run's Player is created (after the fetches). */
  const durationMsRef = useRef(speedDurationMs(DEFAULT_SPEED));
  const [graph, setGraph] = useState<GraphStatus | "unreachable" | null>(null);
  /** Monotonic id of each run. A tab stores the one it is waiting on. */
  const counter = useRef(0);
  /** Monotonic id of each placement check, separate from the run counter. */
  const checkCounter = useRef(0);
  /** Where the map flies after a search pick; seq makes a repeat pick of the same place fly again. */
  const [focus, setFocus] = useState<MapFocus | null>(null);
  /** Note when a search pick was moved onto a nearby road. */
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const viewboxRef = useRef<(() => ViewBox | null) | null>(null);

  const mode = session.mode;
  /** Mirrors mode so a search pick can tell, after its check, that the user has left that tab. */
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const active = session[mode];
  const friends = mode === "fixed" ? session.fixed.friends : session.meeting.friends;
  const endpoints = session.route.endpoints;
  const destination = session.fixed.destination;
  const objective = session.meeting.objective;
  const notice = active.notice;
  const error = active.error;
  const solving = active.solving;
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

  const onMode = (m: Mode) => {
    if (m === mode) return;
    const leaving = session[mode].run?.player;
    if (leaving && (leaving.status === "playing" || leaving.status === "paused")) leaving.skipToEnd();
    dispatch({ type: "setMode", mode: m });
  };

  const onAddFriend = (lng: number, lat: number, name?: string, direct?: boolean) => {
    dispatch({ type: "addFriend", lng, lat, name, direct });
  };

  const onMoveFriend = useCallback((id: string, lng: number, lat: number) => {
    dispatch({ type: "moveFriend", id, lng, lat });
  }, []);

  // First click places the destination; later clicks add a friend. `name` only names that friend.
  const onFixedMapClick = (lng: number, lat: number, name?: string, direct?: boolean) => {
    dispatch({ type: "fixedClick", lng, lat, name, direct });
  };

  const onFixedMove = useCallback((id: string, lng: number, lat: number) => {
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
  const onSearchPick = async (lng: number, lat: number, name: string) => {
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
    if (pickMode === "route") dispatch({ type: "placeEndpoint", lng: p.lng, lat: p.lat, name, direct: true });
    else if (pickMode === "fixed") onFixedMapClick(p.lng, p.lat, name, true);
    else onAddFriend(p.lng, p.lat, name, true);
    setFocus((f) => ({ lng: p.lng, lat: p.lat, seq: (f?.seq ?? 0) + 1 }));
    setSearchNote(p.message);
  };

  // Renaming keeps the current run (and any solve in flight); its names are overlaid below.
  const onRename = (id: string, name: string) => {
    if (mode === "route") return;
    dispatch({ type: "renameFriend", tab: mode, id, name });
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
    dispatch({
      type: "runSucceeded",
      tab,
      token,
      run: { result, prepared: prepareRun(roads, playback), player, endLabel },
      routeResult: routeOk,
    });
    player.play(performance.now());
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
    resultRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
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

  const undoToast =
    lastRemoved !== null && (mode === "meeting" || mode === "fixed") ? (
      <div className="undo" role="status">
        已移除 {lastRemoved.friend.name || "這位"}・
        <button type="button" className="link" onClick={() => dispatch({ type: "undoRemove", tab: mode })}>
          復原
        </button>
      </div>
    ) : null;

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

  const panel = (
    <>
      <header>
        <h1>台灣道路演算法遊樂場</h1>
        <p className="muted">
          {graph === null
            ? "正在確認後端狀態…"
            : graph === "unreachable"
              ? NETWORK_MESSAGE
              : graph.loaded
                ? `道路資料已載入：${graph.node_count.toLocaleString()} 個路口`
                : "道路資料尚未載入"}
        </p>
      </header>

      <div className="toggle" role="tablist" aria-label="模式">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={mode === t.value}
            className={mode === t.value ? "on" : ""}
            onClick={() => onMode(t.value)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <PlaceSearch
        mode={mode}
        points={{
          hasDestination: destination !== null,
          hasSource: endpoints.source !== null,
          hasTarget: endpoints.target !== null,
          friendCount: friends.length,
        }}
        onPick={onSearchPick}
        getViewbox={() => viewboxRef.current?.() ?? null}
      />
      {searchNote && <p className="hint">{searchNote}</p>}

      {run && active.stale && (
        <div className="stale" role="status">
          位置改了，結果是舊的{" "}
          <button type="button" className="primary" disabled={solving || !canRecalculate} onClick={onRecalculate}>
            重新計算
          </button>
        </div>
      )}

      {run && shownResult && (
        <div ref={resultRef} className="result-anchor">
          {isRoute ? (
            finished && routeResult ? (
              <RouteResult result={routeResult} />
            ) : (
              <p className="hint">搜尋動畫播完後會畫出最短路線。</p>
            )
          ) : finished ? (
            isFixed ? (
              <ResultPanel result={shownResult} title="目的地" />
            ) : (
              <>
                <ResultPanel result={shownResult} objective={objective} />
                {session.meeting.previous && (
                  <p className="muted compare">
                    {`改用「${objectiveLabel(session.meeting.previous.objective)}」時：總距離 ${formatKm(session.meeting.previous.total_distance_m)}，最遠那位 ${formatKm(session.meeting.previous.max_distance_m)}`}
                  </p>
                )}
              </>
            )
          ) : (
            <p className="hint">
              {isFixed
                ? "動畫播完後會畫出每個人到目的地的路線。"
                : "搜尋動畫播完後會畫出每位朋友的路線和集合點。"}
            </p>
          )}
        </div>
      )}

      {isRoute ? (
        <>
          <RoutePanel
            endpoints={endpoints}
            notice={notice}
            onClear={onClearEndpoints}
            onSwap={() => dispatch({ type: "swapEndpoints" })}
            speed={speed}
            onSpeed={onSpeed}
            canRoute={toRouteRequest(endpoints) !== null}
            solving={solving}
            onRoute={onRoute}
            warnings={warnings}
          />
          {summaryLine && (
            <p className="warn" role="status">
              {summaryLine}
            </p>
          )}
        </>
      ) : isFixed ? (
        <>
          <section>
            <h2>① 目的地</h2>
            {destination === null ? (
              <p className="hint">在地圖上點一下放目的地</p>
            ) : (
              <ul className="friend-list">
                <li className={warnings[DESTINATION_ID] ? "has-warning" : undefined}>
                  <span className="swatch" style={{ background: DESTINATION_COLOR }} aria-hidden />
                  <span className="name">{destinationName(destination)}</span>
                  <button type="button" className="link" onClick={onResetDestination}>
                    移除
                  </button>
                  {warnings[DESTINATION_ID] && <p className="warn small">{warnings[DESTINATION_ID]}</p>}
                </li>
              </ul>
            )}
          </section>
          <section className={destination === null ? "step-locked" : undefined}>
            <h2>② 出發的人（{friends.length}/10）</h2>
            {undoToast}
            <FriendList
              friends={friends}
              onRename={onRename}
              onRemove={onRemove}
              nameLabel="名字"
              warnings={warnings}
              emptyHint={
                destination === null
                  ? "先放好目的地，再點地圖加入出發的人"
                  : "點地圖加入出發的人，可以放 1 到 10 位"
              }
            />
            {notice && <p className="warn">{notice}</p>}
          </section>

          {summaryLine && (
            <p className="warn" role="status">
              {summaryLine}
            </p>
          )}
          <div className="controls">
            <SpeedPicker speed={speed} onSpeed={onSpeed} />
            <button
              type="button"
              className="primary"
              disabled={toFixedSolveRequest(friends, destination) === null || solving}
              onClick={onFixedSolve}
            >
              {solving ? "計算中…" : "開始計算"}
            </button>
          </div>
        </>
      ) : (
        <>
          <section>
            <h2>朋友（{friends.length}/10）</h2>
            {undoToast}
            <FriendList friends={friends} onRename={onRename} onRemove={onRemove} warnings={warnings} />
            {notice && <p className="warn">{notice}</p>}
            {friends.length === 1 && <p className="hint">再放一位朋友才能找集合點。</p>}
          </section>

          {summaryLine && (
            <p className="warn" role="status">
              {summaryLine}
            </p>
          )}
          <SolveControls
            objective={objective}
            onObjective={onObjective}
            speed={speed}
            onSpeed={onSpeed}
            canSolve={!tooFew}
            solving={solving}
            onSolve={() => onSolve()}
          />
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {run && shownResult && (
        <>
          <PlaybackControls
            player={run.player}
            onSkipToEnd={() => resultRef.current?.scrollIntoView({ block: "start", behavior: "smooth" })}
          />
          <details className="algo-details">
            <summary>演算法細節</summary>
            <FriendStats player={run.player} result={shownResult} />
            {finished &&
              (isRoute ? (
                routeResult && <RouteDetails result={routeResult} />
              ) : (
                <MeetingDetails result={shownResult} />
              ))}
          </details>
        </>
      )}
      <p className="muted small">道路距離沿可開車道路計算，未考慮轉彎限制。</p>
    </>
  );

  const model: AppleModel = {
    mode,
    onMode,
    graphText:
      graph === null
        ? "正在確認後端狀態…"
        : graph === "unreachable"
          ? NETWORK_MESSAGE
          : graph.loaded
            ? `道路資料已載入：${graph.node_count.toLocaleString()} 個路口`
            : "道路資料尚未載入",
    searchNote,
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
    compareText:
      finished && !isRoute && !isFixed && shownResult && session.meeting.previous
        ? `改用「${objectiveLabel(session.meeting.previous.objective)}」時：總距離 ${formatKm(session.meeting.previous.total_distance_m)}，最遠那位 ${formatKm(session.meeting.previous.max_distance_m)}`
        : null,
    resultRef,
    friends,
    onRename,
    onRemove,
    warnings,
    notice,
    undo:
      lastRemoved !== null && mode !== "route"
        ? {
            name: lastRemoved.friend.name || "這位",
            onUndo: () => dispatch({ type: "undoRemove", tab: mode === "fixed" ? "fixed" : "meeting" }),
          }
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
    showOneMoreHint: !isRoute && !isFixed && friends.length === 1,
    onSkipToEnd: () =>
      resultRef.current?.scrollIntoView({
        block: "start",
        behavior: variant !== null && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      }),
    summary,
    sheetSize,
    onSheet: dispatchSheet,
  };

  const fitPadding = variant
    ? appleFitPadding(variant, isPhone, sheetSize)
    : isPhone
      ? phoneFitPadding(sheetSize)
      : DESKTOP_FIT_PADDING;

  return (
    <div className={variant === null ? "app" : `app app--proto app--proto-${variant}`}>
      <MapView
        key={variant ?? "current"}
        chrome={variant}
        layersHost={variant === "b" && isPhone ? layersHost : null}
        markers={isRoute ? routeMarkers : isFixed ? fixedMarkers : friends}
        run={run}
        onMapClick={isRoute ? onPlaceEndpoint : isFixed ? onFixedMapClick : onAddFriend}
        onMoveMarker={isRoute ? onMoveEndpoint : isFixed ? onFixedMove : onMoveFriend}
        fitPadding={fitPadding}
        labelResult={shownResult ?? undefined}
        focus={focus}
        viewboxRef={viewboxRef}
        markerWarnings={warnings}
        pending={active.pending}
        pendingLabel={pendingLabel}
        onConfirmPending={() => dispatch({ type: "confirmPending" })}
        onCancelPending={() => dispatch({ type: "cancelPending" })}
      />
      {variant ? (
        <ApplePrototype variant={variant} isPhone={isPhone} model={model} onLayersHost={setLayersHost} />
      ) : isPhone ? (
        <BottomSheet size={sheetSize} onAction={dispatchSheet} summary={summary}>
          {panel}
        </BottomSheet>
      ) : (
        <aside className="panel">{panel}</aside>
      )}
      {import.meta.env.DEV && (
        <PrototypeSwitcher
          variant={variant}
          onChange={setVariant}
          lift={variant === "b" && isPhone}
          onDemo={() => placeDemoPoints(mode, { onAddFriend, onPlaceEndpoint, onFixedMapClick })}
        />
      )}
    </div>
  );
}
