import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Player } from "./animation/player";
import { usePlayer } from "./animation/usePlayer";
import { getApi, type Api } from "./api/client";
import { ApiError, NETWORK_MESSAGE, runErrorMessage, solveFailureMessage } from "./api/errors";
import BottomSheet from "./components/BottomSheet";
import FriendList from "./components/FriendList";
import FriendStats from "./components/FriendStats";
import PlaybackControls from "./components/PlaybackControls";
import ResultPanel from "./components/ResultPanel";
import RoutePanel, { RouteResult } from "./components/RoutePanel";
import SolveControls from "./components/SolveControls";
import { sheetReducer, type SheetSize } from "./components/sheet";
import {
  DESTINATION_FIRST_HINT,
  destinationMarker,
  DESTINATION_NAME,
  fixedSummary,
  isDestinationId,
  toFixedSolveRequest,
  type Destination,
} from "./components/destination";
import { MAX_DURATION_S, MIN_DURATION_S, formatKm, parseDurationSeconds } from "./components/format";
import {
  addFriend,
  moveFriend,
  removeFriend,
  renameFriend,
  toFriendInputs,
  withFriendNames,
  type Friend,
} from "./components/friends";
import {
  EMPTY_ENDPOINTS,
  endpointMarkers,
  moveEndpoint,
  placeEndpoint,
  routeToSolveView,
  toRouteRequest,
  type Endpoints,
} from "./components/route";
import { prepareRun } from "./map/layers";
import MapView, { type FitPadding, type MapRun } from "./map/MapView";
import { meetingTitle } from "./map/routeGeometry";
import type { GraphStatus, Objective, RouteOk, SolveOk } from "./types/api";
import "./styles.css";

type Mode = "meeting" | "route" | "fixed";

const TABS: { value: Mode; label: string }[] = [
  { value: "meeting", label: "集合點" },
  { value: "route", label: "單一路線" },
  { value: "fixed", label: "指定目的地" },
];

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
  const [sheetSize, dispatchSheet] = useReducer(sheetReducer, "half");
  const [mode, setMode] = useState<Mode>("meeting");
  const [friends, setFriends] = useState<Friend[]>([]);
  const [endpoints, setEndpoints] = useState<Endpoints>(EMPTY_ENDPOINTS);
  const [destination, setDestination] = useState<Destination>(null);
  const [objective, setObjective] = useState<Objective>("min_sum");
  const [durationText, setDurationText] = useState("5");
  /** Latest valid animation length, read when a run's Player is created (after the fetches). */
  const durationMsRef = useRef((parseDurationSeconds("5") ?? 5) * 1000);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [solving, setSolving] = useState(false);
  const [run, setRun] = useState<MapRun | null>(null);
  /** The raw route result behind the current route-mode run (for its result panel). */
  const [routeResult, setRouteResult] = useState<RouteOk | null>(null);
  const [graph, setGraph] = useState<GraphStatus | "unreachable" | null>(null);
  /** Bumped whenever inputs change so a late response is ignored. */
  const solveToken = useRef(0);

  usePlayer(run?.player ?? null);

  useEffect(() => {
    getApi()
      .then((api) => api.graphStatus())
      .then(setGraph)
      .catch(() => setGraph("unreachable"));
  }, []);

  const invalidate = useCallback(() => {
    solveToken.current++;
    setRun(null);
    setRouteResult(null);
    setError(null);
    setSolving(false);
  }, []);

  const onMode = (m: Mode) => {
    if (m === mode) return;
    setMode(m);
    setNotice(null);
    invalidate();
  };

  // MapView always calls the latest version of this, so reading `friends` directly is safe.
  const onAddFriend = (lng: number, lat: number) => {
    const r = addFriend(friends, lng, lat);
    if (!r.ok) {
      setNotice(r.message);
      return;
    }
    setNotice(null);
    setFriends(r.friends);
    invalidate();
  };

  const onMoveFriend = useCallback(
    (id: string, lng: number, lat: number) => {
      setFriends((list) => moveFriend(list, id, lng, lat));
      invalidate();
    },
    [invalidate],
  );

  // Fixed mode: the first click places the destination, later clicks add friends.
  const onFixedMapClick = (lng: number, lat: number) => {
    if (destination === null) {
      setDestination({ lng, lat });
      setNotice(null);
      invalidate();
      return;
    }
    onAddFriend(lng, lat);
  };

  const onFixedMove = useCallback(
    (id: string, lng: number, lat: number) => {
      if (isDestinationId(id)) {
        setDestination({ lng, lat });
        invalidate();
        return;
      }
      onMoveFriend(id, lng, lat);
    },
    [invalidate, onMoveFriend],
  );

  const onResetDestination = () => {
    setDestination(null);
    invalidate();
  };

  const fixedMarkers = useMemo(() => [...destinationMarker(destination), ...friends], [destination, friends]);

  // Same as onAddFriend: MapView calls the latest version, so reading `endpoints` is safe.
  const onPlaceEndpoint = (lng: number, lat: number) => {
    const r = placeEndpoint(endpoints, lng, lat);
    if (!r.ok) {
      setNotice(r.message);
      return;
    }
    setNotice(null);
    setEndpoints(r.endpoints);
    invalidate();
  };

  const onMoveEndpoint = useCallback(
    (id: string, lng: number, lat: number) => {
      setEndpoints((e) => moveEndpoint(e, id, lng, lat));
      invalidate();
    },
    [invalidate],
  );

  const onClearEndpoints = () => {
    setEndpoints(EMPTY_ENDPOINTS);
    setNotice(null);
    invalidate();
  };

  const routeMarkers = useMemo(() => endpointMarkers(endpoints), [endpoints]);

  // Renaming keeps the current run (and any solve in flight); its names are overlaid below.
  const onRename = (id: string, name: string) => {
    setFriends((list) => renameFriend(list, id, name));
  };

  const onRemove = (id: string) => {
    setFriends((list) => removeFriend(list, id));
    setNotice(null);
    invalidate();
  };

  const onObjective = (o: Objective) => {
    if (o === objective) return;
    setObjective(o);
    invalidate();
  };

  const durationS = parseDurationSeconds(durationText);
  const onDurationText = (text: string) => {
    setDurationText(text);
    const s = parseDurationSeconds(text);
    if (s === null) return;
    durationMsRef.current = s * 1000;
    if (run) run.player.durationMs = s * 1000;
  };

  /** Starts a request: new token, previous run cleared. */
  const beginRun = (): number => {
    const token = ++solveToken.current;
    setSolving(true);
    setError(null);
    setNotice(null);
    setRun(null);
    setRouteResult(null);
    return token;
  };

  /** Fetches the run's roads and playback, then shows and plays it. False if superseded meanwhile. */
  const startRun = async (
    api: Api,
    token: number,
    result: SolveOk,
    endLabel?: string,
  ): Promise<boolean> => {
    const [roads, playback] = await Promise.all([api.roads(result.run_id), api.playback(result.run_id)]);
    if (token !== solveToken.current) return false;
    const player = new Player(playback, durationMsRef.current);
    setRun({ result, prepared: prepareRun(roads, playback), player, endLabel });
    player.play(performance.now());
    return true;
  };

  const onRunError = (token: number, e: unknown) => {
    if (token !== solveToken.current) return;
    if (!(e instanceof ApiError)) console.error(e);
    setError(runErrorMessage(e));
  };

  const onSolve = async () => {
    if (durationS === null) return;
    const token = beginRun();
    try {
      const api = await getApi();
      const res = await api.solve({ friends: toFriendInputs(friends), objective });
      if (token !== solveToken.current) return;
      if (res.status !== "ok") {
        setError(solveFailureMessage(res));
        return;
      }
      await startRun(api, token, res);
    } catch (e) {
      onRunError(token, e);
    } finally {
      if (token === solveToken.current) setSolving(false);
    }
  };

  const onFixedSolve = async () => {
    const req = toFixedSolveRequest(friends, destination);
    if (durationS === null || req === null) return;
    const token = beginRun();
    try {
      const api = await getApi();
      const res = await api.solve(req);
      if (token !== solveToken.current) return;
      if (res.status !== "ok") {
        setError(solveFailureMessage(res));
        return;
      }
      await startRun(api, token, res, DESTINATION_NAME);
    } catch (e) {
      onRunError(token, e);
    } finally {
      if (token === solveToken.current) setSolving(false);
    }
  };

  const onRoute = async () => {
    const req = toRouteRequest(endpoints);
    if (durationS === null || req === null) return;
    const token = beginRun();
    try {
      const api = await getApi();
      const res = await api.route(req);
      if (token !== solveToken.current) return;
      if (res.status !== "ok") {
        setError(res.message);
        return;
      }
      if (await startRun(api, token, routeToSolveView(res), "終點")) setRouteResult(res);
    } catch (e) {
      onRunError(token, e);
    } finally {
      if (token === solveToken.current) setSolving(false);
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

  // On phones, collapse the sheet once per run when its result appears, so the route draw-on is visible.
  const collapsedForRun = useRef<MapRun | null>(null);
  useEffect(() => {
    if (!run || !finished || collapsedForRun.current === run) return;
    collapsedForRun.current = run;
    if (isPhone) dispatchSheet({ type: "resultShown" });
  }, [run, finished, isPhone]);

  const summary =
    finished && isRoute && routeResult
      ? `路線 ${formatKm(routeResult.distance_m)}`
      : finished && isFixed && shownResult
        ? fixedSummary(shownResult)
        : finished && !isRoute && shownResult
          ? `集合點：${meetingTitle(shownResult)} · 總距離 ${formatKm(shownResult.total_distance_m)}`
          : isRoute
            ? "單一路線"
            : isFixed
              ? `指定目的地 · ${friends.length} 位使用者`
              : `集合點 · ${friends.length} 位朋友`;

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

      {isRoute ? (
        <RoutePanel
          endpoints={endpoints}
          notice={notice}
          onClear={onClearEndpoints}
          durationText={durationText}
          onDurationText={onDurationText}
          canRoute={toRouteRequest(endpoints) !== null && durationS !== null}
          solving={solving}
          onRoute={onRoute}
        />
      ) : isFixed ? (
        <>
          <section>
            {destination === null ? (
              <p className="hint">{DESTINATION_FIRST_HINT}</p>
            ) : (
              <>
                <p>目的地：已放置</p>
                <button type="button" onClick={onResetDestination}>
                  重設目的地
                </button>
              </>
            )}
          </section>
          <section>
            <h2>使用者（{friends.length}/10）</h2>
            <FriendList friends={friends} onRename={onRename} onRemove={onRemove} />
            {notice && <p className="warn">{notice}</p>}
          </section>

          <div className="controls">
            <label className="duration">
              動畫總長（秒）
              <input
                type="number"
                min={MIN_DURATION_S}
                max={MAX_DURATION_S}
                step={1}
                value={durationText}
                onChange={(e) => onDurationText(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="primary"
              disabled={toFixedSolveRequest(friends, destination) === null || durationS === null || solving}
              onClick={onFixedSolve}
            >
              {solving ? "計算中…" : "計算距離"}
            </button>
          </div>
        </>
      ) : (
        <>
          <section>
            <h2>朋友（{friends.length}/10）</h2>
            <FriendList friends={friends} onRename={onRename} onRemove={onRemove} />
            {notice && <p className="warn">{notice}</p>}
            {friends.length === 1 && <p className="hint">再放一位朋友才能找集合點。</p>}
          </section>

          <SolveControls
            objective={objective}
            onObjective={onObjective}
            durationText={durationText}
            onDurationText={onDurationText}
            canSolve={!tooFew && durationS !== null}
            solving={solving}
            onSolve={onSolve}
          />
        </>
      )}
      {durationS === null && <p className="warn">動畫總長請輸入 1 到 120 秒</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {run && shownResult && (
        <>
          <PlaybackControls player={run.player} />
          <FriendStats player={run.player} result={shownResult} />
          {isRoute ? (
            run.player.status === "finished" && routeResult ? (
              <RouteResult result={routeResult} />
            ) : (
              <p className="hint">搜尋動畫播完後會畫出最短路線。</p>
            )
          ) : run.player.status === "finished" ? (
            <ResultPanel result={shownResult} title={isFixed ? "目的地" : undefined} />
          ) : isFixed ? (
            <p className="hint">搜尋動畫播完後會畫出每位使用者到目的地的路線。</p>
          ) : (
            <p className="hint">搜尋動畫播完後會畫出每位朋友的路線和集合點。</p>
          )}
        </>
      )}
      <p className="muted small">道路距離沿可開車道路計算，未考慮轉彎限制。</p>
    </>
  );

  return (
    <div className="app">
      <MapView
        markers={isRoute ? routeMarkers : isFixed ? fixedMarkers : friends}
        run={run}
        onMapClick={isRoute ? onPlaceEndpoint : isFixed ? onFixedMapClick : onAddFriend}
        onMoveMarker={isRoute ? onMoveEndpoint : isFixed ? onFixedMove : onMoveFriend}
        fitPadding={isPhone ? phoneFitPadding(sheetSize) : DESKTOP_FIT_PADDING}
        labelResult={shownResult ?? undefined}
      />
      {isPhone ? (
        <BottomSheet size={sheetSize} onAction={dispatchSheet} summary={summary}>
          {panel}
        </BottomSheet>
      ) : (
        <aside className="panel">{panel}</aside>
      )}
    </div>
  );
}
