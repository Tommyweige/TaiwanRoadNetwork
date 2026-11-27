import { useCallback, useEffect, useRef, useState } from "react";
import { Player } from "./animation/player";
import { usePlayer } from "./animation/usePlayer";
import { getApi } from "./api/client";
import { toPlayback, toRoads } from "./api/convert";
import { ApiError, NETWORK_MESSAGE, solveFailureMessage } from "./api/errors";
import FriendList from "./components/FriendList";
import FriendStats from "./components/FriendStats";
import PlaybackControls from "./components/PlaybackControls";
import ResultPanel from "./components/ResultPanel";
import SolveControls from "./components/SolveControls";
import { parseDurationSeconds } from "./components/format";
import {
  addFriend,
  moveFriend,
  removeFriend,
  renameFriend,
  toFriendInputs,
  type Friend,
} from "./components/friends";
import { prepareRun } from "./map/layers";
import MapView, { type MapRun } from "./map/MapView";
import type { GraphStatus, Objective } from "./types/api";
import "./styles.css";

export default function App() {
  const [friends, setFriends] = useState<Friend[]>([]);
  const [objective, setObjective] = useState<Objective>("min_sum");
  const [durationText, setDurationText] = useState("5");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [solving, setSolving] = useState(false);
  const [run, setRun] = useState<MapRun | null>(null);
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
    setError(null);
    setSolving(false);
  }, []);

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

  const onRename = (id: string, name: string) => {
    setFriends((list) => renameFriend(list, id, name));
    invalidate();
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
    if (s !== null && run) run.player.durationMs = s * 1000;
  };

  const onSolve = async () => {
    if (durationS === null) return;
    const token = ++solveToken.current;
    setSolving(true);
    setError(null);
    setRun(null);
    try {
      const api = await getApi();
      const res = await api.solve({ friends: toFriendInputs(friends), objective });
      if (token !== solveToken.current) return;
      if (res.status !== "ok") {
        setError(solveFailureMessage(res));
        return;
      }
      const [roadsJson, playbackJson] = await Promise.all([api.roads(res.run_id), api.playback(res.run_id)]);
      if (token !== solveToken.current) return;
      const roads = toRoads(roadsJson);
      const playback = toPlayback(playbackJson);
      const player = new Player(playback, durationS * 1000);
      setRun({ result: res, prepared: prepareRun(roads, playback), player });
      player.play(performance.now());
    } catch (e) {
      if (token !== solveToken.current) return;
      setError(e instanceof ApiError ? e.message : e instanceof Error ? `資料格式錯誤：${e.message}` : NETWORK_MESSAGE);
    } finally {
      if (token === solveToken.current) setSolving(false);
    }
  };

  const tooFew = friends.length < 2;

  return (
    <div className="app">
      <MapView friends={friends} run={run} onAddFriend={onAddFriend} onMoveFriend={onMoveFriend} />
      <aside className="panel">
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
        {durationS === null && <p className="warn">動畫總長請輸入 1 到 120 秒</p>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        {run && (
          <>
            <PlaybackControls player={run.player} />
            <FriendStats player={run.player} result={run.result} />
            {run.player.status === "finished" ? (
              <ResultPanel result={run.result} />
            ) : (
              <p className="hint">搜尋動畫播完後會畫出每位朋友的路線和集合點。</p>
            )}
          </>
        )}
        <p className="muted small">道路距離沿可開車道路計算，未考慮轉彎限制。</p>
      </aside>
    </div>
  );
}
