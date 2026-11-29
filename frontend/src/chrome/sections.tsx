import { Search } from "lucide-react";
import FriendStats from "../components/FriendStats";
import FriendList from "../components/FriendList";
import RoomPanel from "../components/RoomPanel";
import PlaybackControls from "../components/PlaybackControls";
import Pseudocode from "../components/Pseudocode";
import SearchLegend from "../components/SearchLegend";
import { sameSearchNote } from "../components/teaching";
import PlaceSearch from "../components/PlaceSearch";
import ResultPanel, { MeetingDetails } from "../components/ResultPanel";
import RoutePanel, { RouteDetails, RouteResult } from "../components/RoutePanel";
import SolveControls from "../components/SolveControls";
import SpeedPicker from "../components/SpeedPicker";
import { DESTINATION_COLOR, DESTINATION_ID, destinationName } from "../components/destination";
import { OFF_ISLAND_MESSAGE } from "../map/island";
import type { ChromeModel } from "./model";

export function ModeSegments({ model }: { model: ChromeModel }) {
  const tabs: { value: ChromeModel["mode"]; label: string }[] = [
    { value: "meeting", label: "找集合點" },
    { value: "route", label: "A→B 路線" },
    { value: "fixed", label: "到指定地點" },
  ];
  return (
    <div className="chrome-segments" role="tablist" aria-label="模式">
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={model.mode === tab.value}
          className={model.mode === tab.value ? "is-selected" : undefined}
          onClick={() => model.onMode(tab.value)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function SearchBlock({ model }: { model: ChromeModel }) {
  return (
    <div className="chrome-search">
      <Search className="chrome-search__glyph" size={18} strokeWidth={2} aria-hidden />
      <PlaceSearch
        mode={model.mode}
        points={model.points}
        onPick={model.onSearchPick}
        onOffIsland={model.onOffIsland}
        getViewbox={model.getViewbox}
      />
      {model.offIsland && (
        <p className="warn" role="alert">
          {OFF_ISLAND_MESSAGE}
        </p>
      )}
      {model.searchNote && <p className="hint">{model.searchNote}</p>}
    </div>
  );
}

export function StaleBar({ model }: { model: ChromeModel }) {
  if (!model.run || !model.stale) return null;
  return (
    <div className="stale" role="status">
      位置改了，結果是舊的{" "}
      <button type="button" className="primary" disabled={model.solving || !model.canRecalculate} onClick={model.onRecalculate}>
        重新計算
      </button>
    </div>
  );
}

export function ResultBlock({ model, attachRef = true }: { model: ChromeModel; attachRef?: boolean }) {
  if (!model.run || !model.shownResult) return null;
  return (
    <div ref={attachRef ? model.resultRef : undefined} className="result-anchor">
      {model.isRoute ? (
        model.finished && model.routeResult ? (
          <RouteResult result={model.routeResult} />
        ) : (
          <p className="hint">搜尋動畫播完後會畫出最短路線。</p>
        )
      ) : model.finished ? (
        model.isFixed ? (
          <ResultPanel result={model.shownResult} title="目的地" />
        ) : (
          <>
            <ResultPanel result={model.shownResult} objective={model.objective} />
            {model.compareText && <p className="muted compare">{model.compareText}</p>}
          </>
        )
      ) : (
        <p className="hint">
          {model.isFixed ? "動畫播完後會畫出每個人到目的地的路線。" : "搜尋動畫播完後會畫出每位朋友的路線和集合點。"}
        </p>
      )}
    </div>
  );
}

export function AlgoBlock({ model }: { model: ChromeModel }) {
  const run = model.run;
  const shown = model.shownResult;
  if (!run || !shown) return null;
  const sameCount = sameSearchNote(
    model.mode,
    shown.friends.map((friend) => run.player.settledCount(friend.friend_id)),
  );
  return (
    <details className="algo-details">
      <summary>演算法細節</summary>
      <FriendStats player={run.player} result={shown} />
      {sameCount && <p className="hint">{sameCount}</p>}
      <Pseudocode progress={run.player.progress} status={run.player.status} />
      {model.finished &&
        (model.isRoute ? (
          model.routeResult && <RouteDetails result={model.routeResult} />
        ) : (
          <MeetingDetails result={shown} />
        ))}
    </details>
  );
}

function SearchStatus({ model }: { model: ChromeModel }) {
  if (!model.waitMessage) return null;
  return (
    <p className="hint" role="status">
      {model.waitMessage}
    </p>
  );
}

export function PlaybackBlock({ model }: { model: ChromeModel }) {
  if (!model.run || !model.shownResult) return null;
  return (
    <>
      <SearchLegend />
      <PlaybackControls
        player={model.run.player}
        onSkipToEnd={model.onSkipToEnd}
        drawingRoutes={model.drawingRoutes}
      />
    </>
  );
}

function UndoToast({ model }: { model: ChromeModel }) {
  if (!model.undo) return null;
  return (
    <div className="undo" role="status">
      已移除 {model.undo.name}・
      <button type="button" className="link" onClick={model.undo.onUndo}>
        復原
      </button>
    </div>
  );
}

function SummaryLine({ model }: { model: ChromeModel }) {
  if (!model.summaryLine) return null;
  return (
    <p className="warn" role="status">
      {model.summaryLine}
    </p>
  );
}

function MeetingBody({ model }: { model: ChromeModel }) {
  const inRoom = model.room.selfId !== null;
  return (
    <>
      <section>
        <h2>朋友（{model.friends.length}/10）</h2>
        <UndoToast model={model} />
        <FriendList
          friends={model.friends}
          onRename={model.onRename}
          onRemove={model.onRemove}
          warnings={model.warnings}
          ownFriendId={model.room.selfId}
          emptyHint={inRoom ? "你的朋友會出現在這裡。" : undefined}
        />
        {model.notice && <p className="warn">{model.notice}</p>}
        {model.showOneMoreHint && (
          <p className="hint">{inRoom ? "等另一位朋友加入後就能找集合點。" : "再放一位朋友才能找集合點。"}</p>
        )}
      </section>
      <SummaryLine model={model} />
      <SolveControls
        objective={model.objective}
        onObjective={model.onObjective}
        speed={model.speed}
        onSpeed={model.onSpeed}
        canSolve={model.canSolve}
        solving={model.solving}
        onSolve={model.onSolve}
      />
      <SearchStatus model={model} />
    </>
  );
}

function FixedBody({ model }: { model: ChromeModel }) {
  const destWarning = model.warnings[DESTINATION_ID];
  return (
    <>
      <section>
        <h2>① 目的地</h2>
        {model.destination === null ? (
          <p className="hint">在地圖上點一下放目的地</p>
        ) : (
          <ul className="friend-list">
            <li className={destWarning ? "has-warning" : undefined}>
              <span className="swatch" style={{ background: DESTINATION_COLOR }} aria-hidden />
              <span className="name">{destinationName(model.destination)}</span>
              <button type="button" className="link" onClick={model.onResetDestination}>
                移除
              </button>
              {destWarning && <p className="warn small">{destWarning}</p>}
            </li>
          </ul>
        )}
      </section>
      <section className={model.destination === null ? "step-locked" : undefined}>
        <h2>② 出發的人（{model.friends.length}/10）</h2>
        <UndoToast model={model} />
        <FriendList
          friends={model.friends}
          onRename={model.onRename}
          onRemove={model.onRemove}
          nameLabel="名字"
          warnings={model.warnings}
          emptyHint={
            model.destination === null
              ? "先放好目的地，再點地圖加入出發的人"
              : "點地圖加入出發的人，可以放 1 到 10 位"
          }
        />
        {model.notice && <p className="warn">{model.notice}</p>}
      </section>
      <SummaryLine model={model} />
      <div className="controls">
        <SpeedPicker speed={model.speed} onSpeed={model.onSpeed} />
        <button type="button" className="primary" disabled={!model.canFixed || model.solving} onClick={model.onFixedSolve}>
          {model.solving ? "計算中…" : "開始計算"}
        </button>
      </div>
      <SearchStatus model={model} />
    </>
  );
}

function RouteBody({ model }: { model: ChromeModel }) {
  return (
    <>
      <RoutePanel
        endpoints={model.endpoints}
        notice={model.notice}
        onClear={model.onClearEndpoints}
        onSwap={model.onSwap}
        speed={model.speed}
        onSpeed={model.onSpeed}
        canRoute={model.canRoute}
        solving={model.solving}
        onRoute={model.onRoute}
        warnings={model.warnings}
      />
      <SearchStatus model={model} />
      <SummaryLine model={model} />
    </>
  );
}

export function ModeBody({ model }: { model: ChromeModel }) {
  return (
    <>
      {model.isRoute ? <RouteBody model={model} /> : model.isFixed ? <FixedBody model={model} /> : <MeetingBody model={model} />}
      {model.error && (
        <p className="error" role="alert">
          {model.error}
        </p>
      )}
    </>
  );
}

export function Footnote({ model }: { model: ChromeModel }) {
  return (
    <>
      <p className="muted small">道路距離沿可開車道路計算，未考慮轉彎限制。</p>
      <p className="note">{model.graphText}</p>
    </>
  );
}

/** Shared-map room. Only the meeting tab uses it, and it sits at the bottom of the control panel. */
export function RoomBlock({ model }: { model: ChromeModel }) {
  if (model.mode !== "meeting") return null;
  return <RoomPanel room={model.room} />;
}
