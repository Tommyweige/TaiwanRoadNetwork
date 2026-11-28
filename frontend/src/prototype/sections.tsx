import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw, Search, SkipForward, X, ArrowLeftRight } from "lucide-react";
import FriendStats from "../components/FriendStats";
import ResultPanel, { MeetingDetails } from "../components/ResultPanel";
import { RouteDetails, RouteResult } from "../components/RoutePanel";
import SpeedPicker from "../components/SpeedPicker";
import PlaceSearch from "../components/PlaceSearch";
import { DESTINATION_COLOR, DESTINATION_ID, destinationName } from "../components/destination";
import { SOURCE_ID, TARGET_COLOR, TARGET_ID, ROUTE_COLOR, endpointName } from "../components/route";
import { farthestFriend, rankFriends, routeView } from "../components/resultView";
import type { Objective } from "../types/api";
import type { AppleModel } from "./model";

const OBJECTIVES: { value: Objective; label: string }[] = [
  { value: "min_sum", label: "總距離最短" },
  { value: "minimax", label: "最遠那位最短" },
];

const MODE_TABS: { value: AppleModel["mode"]; label: string }[] = [
  { value: "meeting", label: "找集合點" },
  { value: "route", label: "A→B 路線" },
  { value: "fixed", label: "到指定地點" },
];

export function modeLabel(mode: AppleModel["mode"]): string {
  return MODE_TABS.find((t) => t.value === mode)?.label ?? "";
}

export function ModeSegments({ m, className = "proto-segments" }: { m: AppleModel; className?: string }) {
  return (
    <div className={className} role="tablist" aria-label="模式">
      {MODE_TABS.map((t) => (
        <button
          key={t.value}
          type="button"
          role="tab"
          aria-selected={m.mode === t.value}
          className={m.mode === t.value ? "is-selected" : undefined}
          onClick={() => m.onMode(t.value)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function SearchBlock({ m }: { m: AppleModel }) {
  return (
    <div className="proto-search">
      <Search className="proto-search__glyph" size={18} strokeWidth={2} aria-hidden />
      <PlaceSearch mode={m.mode} points={m.points} onPick={m.onSearchPick} getViewbox={m.getViewbox} />
      {m.searchNote && <p className="hint">{m.searchNote}</p>}
    </div>
  );
}

export function StaleBar({ m }: { m: AppleModel }) {
  if (!m.run || !m.stale) return null;
  return (
    <div className="stale" role="status">
      位置改了，結果是舊的{" "}
      <button type="button" disabled={m.solving || !m.canRecalculate} onClick={m.onRecalculate}>
        重新計算
      </button>
    </div>
  );
}

function HeroFigure({ m }: { m: AppleModel }) {
  if (!m.finished || !m.shownResult) return null;
  if (m.isRoute) {
    if (!m.routeResult) return null;
    const view = routeView(m.routeResult);
    return (
      <div className="proto-hero">
        <p className="proto-hero__kicker">路線</p>
        <p className="proto-hero__figure">{view.distanceText}</p>
        <p className="proto-hero__detail">開車{view.driveText}</p>
      </div>
    );
  }
  const far = farthestFriend(m.shownResult) ?? rankFriends(m.shownResult)[0];
  if (!far) return null;
  return (
    <div className="proto-hero">
      <p className="proto-hero__kicker">{far.farthest ? `${far.name} · 最遠` : far.name}</p>
      <p className="proto-hero__figure">{far.distanceText}</p>
      <p className="proto-hero__detail">開車{far.driveText}</p>
    </div>
  );
}

export function ResultBlock({
  m,
  hero = false,
  attachRef = true,
}: {
  m: AppleModel;
  hero?: boolean;
  attachRef?: boolean;
}) {
  if (!m.run || !m.shownResult) return null;
  return (
    <div ref={attachRef ? m.resultRef : undefined} className="result-anchor">
      {hero && <HeroFigure m={m} />}
      {m.isRoute ? (
        m.finished && m.routeResult ? (
          <RouteResult result={m.routeResult} />
        ) : (
          <p className="hint">搜尋動畫播完後會畫出最短路線。</p>
        )
      ) : m.finished ? (
        m.isFixed ? (
          <ResultPanel result={m.shownResult} title="目的地" />
        ) : (
          <>
            <ResultPanel result={m.shownResult} objective={m.objective} />
            {m.compareText && <p className="muted compare">{m.compareText}</p>}
          </>
        )
      ) : (
        <p className="hint">
          {m.isFixed ? "動畫播完後會畫出每個人到目的地的路線。" : "搜尋動畫播完後會畫出每位朋友的路線和集合點。"}
        </p>
      )}
    </div>
  );
}

export function AlgoBlock({ m }: { m: AppleModel }) {
  if (!m.run || !m.shownResult) return null;
  return (
    <details className="algo-details">
      <summary>演算法細節</summary>
      <FriendStats player={m.run.player} result={m.shownResult} />
      {m.finished &&
        (m.isRoute ? m.routeResult && <RouteDetails result={m.routeResult} /> : <MeetingDetails result={m.shownResult} />)}
    </details>
  );
}

export function PlaybackBlock({ m }: { m: AppleModel }) {
  const player = m.run?.player;
  if (!m.run || !m.shownResult || !player) return null;
  const playing = player.status === "playing";
  const playLabel = playing ? "暫停" : player.status === "paused" ? "繼續" : "播放";
  const pct = Math.round(player.progress * 1000) / 10;
  return (
    <div className="proto-playback">
      <div className="proto-playback__row">
        <button
          type="button"
          className="proto-icon-btn"
          aria-label={playLabel}
          onClick={() => {
            const now = performance.now();
            if (player.status === "playing") player.pause(now);
            else player.play(now);
          }}
        >
          {playing ? <Pause size={20} aria-hidden /> : <Play size={20} aria-hidden />}
        </button>
        <button type="button" className="proto-icon-btn" aria-label="上一步" onClick={() => player.stepBackward()}>
          <ChevronLeft size={20} aria-hidden />
        </button>
        <button type="button" className="proto-icon-btn" aria-label="下一步" onClick={() => player.stepForward()}>
          <ChevronRight size={20} aria-hidden />
        </button>
        <button type="button" className="proto-icon-btn" aria-label="重播" onClick={() => player.restart(performance.now())}>
          <RotateCcw size={20} aria-hidden />
        </button>
        <button
          type="button"
          className="proto-icon-btn"
          aria-label="看結果"
          disabled={player.status === "finished"}
          onClick={() => {
            player.skipToEnd();
            m.onSkipToEnd();
          }}
        >
          <SkipForward size={20} aria-hidden />
        </button>
      </div>
      <div className="progress" role="progressbar" aria-label="播放進度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <div className="bar" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function FriendRows({ m, nameLabel }: { m: AppleModel; nameLabel: string }) {
  return (
    <ul className="proto-group proto-rows">
      {m.friends.map((f) => {
        const warning = m.warnings[f.id];
        return (
          <li key={f.id} className={warning ? "proto-row has-warning" : "proto-row"}>
            <span className="swatch" style={{ background: f.color }} aria-hidden />
            <input
              aria-label={nameLabel}
              value={f.name}
              maxLength={20}
              onChange={(e) => m.onRename(f.id, e.target.value)}
            />
            <button
              type="button"
              className="proto-icon-btn"
              aria-label={`移除 ${f.name.trim() || "這位"}`}
              onClick={() => m.onRemove(f.id)}
            >
              <X size={18} aria-hidden />
            </button>
            {warning && <p className="warn small">{warning}</p>}
          </li>
        );
      })}
    </ul>
  );
}

function UndoToast({ m }: { m: AppleModel }) {
  if (!m.undo) return null;
  return (
    <div className="undo" role="status">
      已移除 {m.undo.name}・
      <button type="button" className="link" onClick={m.undo.onUndo}>
        復原
      </button>
    </div>
  );
}

function MeetingBody({ m }: { m: AppleModel }) {
  return (
    <>
      <p className="proto-kicker">朋友（{m.friends.length}/10）</p>
      <UndoToast m={m} />
      {m.friends.length === 0 ? (
        <p className="hint">在地圖上點一下，放第一位朋友。至少要 2 位才能找集合點。</p>
      ) : (
        <FriendRows m={m} nameLabel="朋友名字" />
      )}
      {m.notice && <p className="warn">{m.notice}</p>}
      {m.showOneMoreHint && <p className="hint">再放一位朋友才能找集合點。</p>}
      <div className="proto-actions">
        <div className="toggle" role="radiogroup" aria-label="集合點目標">
          {OBJECTIVES.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={m.objective === o.value}
              className={m.objective === o.value ? "on" : undefined}
              onClick={() => m.onObjective(o.value)}
            >
              {o.label}
            </button>
          ))}
        </div>
        <SpeedPicker speed={m.speed} onSpeed={m.onSpeed} />
        <button type="button" className="primary" disabled={!m.canSolve || m.solving} onClick={() => m.onSolve()}>
          {m.solving ? "計算中…" : "找集合點"}
        </button>
      </div>
    </>
  );
}

function FixedBody({ m }: { m: AppleModel }) {
  const destWarning = m.warnings[DESTINATION_ID];
  return (
    <>
      <p className="proto-kicker">① 目的地</p>
      {m.destination === null ? (
        <p className="hint">在地圖上點一下放目的地</p>
      ) : (
        <ul className="proto-group proto-rows">
          <li className={destWarning ? "proto-row has-warning" : "proto-row"}>
            <span className="swatch" style={{ background: DESTINATION_COLOR }} aria-hidden />
            <span className="proto-row__name">{destinationName(m.destination)}</span>
            <button type="button" className="proto-icon-btn" aria-label="移除目的地" onClick={m.onResetDestination}>
              <X size={18} aria-hidden />
            </button>
            {destWarning && <p className="warn small">{destWarning}</p>}
          </li>
        </ul>
      )}
      <div className={m.destination === null ? "step-locked" : undefined}>
        <p className="proto-kicker">② 出發的人（{m.friends.length}/10）</p>
        <UndoToast m={m} />
        {m.friends.length === 0 ? (
          <p className="hint">
            {m.destination === null ? "先放好目的地，再點地圖加入出發的人" : "點地圖加入出發的人，可以放 1 到 10 位"}
          </p>
        ) : (
          <FriendRows m={m} nameLabel="名字" />
        )}
        {m.notice && <p className="warn">{m.notice}</p>}
      </div>
      <div className="proto-actions">
        <SpeedPicker speed={m.speed} onSpeed={m.onSpeed} />
        <button type="button" className="primary" disabled={!m.canFixed || m.solving} onClick={m.onFixedSolve}>
          {m.solving ? "計算中…" : "開始"}
        </button>
      </div>
    </>
  );
}

function routeHint(m: AppleModel): string {
  if (!m.endpoints.source) return "在地圖上點一下放起點";
  if (!m.endpoints.target) return "再點一下放終點";
  return "拖曳標記可調整位置";
}

function RouteBody({ m }: { m: AppleModel }) {
  const source = m.endpoints.source;
  const target = m.endpoints.target;
  const empty = !source && !target;
  const sourceWarning = m.warnings[SOURCE_ID];
  const targetWarning = m.warnings[TARGET_ID];
  return (
    <>
      <p className="proto-kicker">起點與終點</p>
      <p className="hint">{routeHint(m)}</p>
      {(source || target) && (
        <ul className="proto-group proto-rows">
          {source && (
            <li className={sourceWarning ? "proto-row has-warning" : "proto-row"}>
              <span className="swatch" style={{ background: ROUTE_COLOR }} aria-hidden />
              <span className="proto-row__name">起點：{endpointName(source, "起點")}</span>
              {sourceWarning && <p className="warn small">{sourceWarning}</p>}
            </li>
          )}
          {target && (
            <li className={targetWarning ? "proto-row has-warning" : "proto-row"}>
              <span className="swatch" style={{ background: TARGET_COLOR }} aria-hidden />
              <span className="proto-row__name">終點：{endpointName(target, "終點")}</span>
              {targetWarning && <p className="warn small">{targetWarning}</p>}
            </li>
          )}
        </ul>
      )}
      {m.notice && <p className="warn">{m.notice}</p>}
      <div className="proto-route-actions">
        <button type="button" disabled={empty} onClick={m.onClearEndpoints}>
          清除
        </button>
        <button
          type="button"
          className="proto-icon-btn"
          aria-label="對調"
          disabled={!source || !target}
          onClick={m.onSwap}
        >
          <ArrowLeftRight size={18} aria-hidden />
        </button>
      </div>
      <div className="proto-actions">
        <SpeedPicker speed={m.speed} onSpeed={m.onSpeed} />
        <button type="button" className="primary" disabled={!m.canRoute || m.solving} onClick={m.onRoute}>
          {m.solving ? "計算中…" : "計算路線"}
        </button>
      </div>
    </>
  );
}

export function ModeBody({ m }: { m: AppleModel }) {
  return (
    <>
      {m.isRoute ? <RouteBody m={m} /> : m.isFixed ? <FixedBody m={m} /> : <MeetingBody m={m} />}
      {m.summaryLine && (
        <p className="warn" role="status">
          {m.summaryLine}
        </p>
      )}
      {m.error && (
        <p className="error" role="alert">
          {m.error}
        </p>
      )}
    </>
  );
}

export function Footnote({ m }: { m: AppleModel }) {
  return (
    <>
      <p className="proto-caption">{m.graphText}</p>
      <p className="proto-caption">道路距離沿可開車道路計算，未考慮轉彎限制。</p>
    </>
  );
}
