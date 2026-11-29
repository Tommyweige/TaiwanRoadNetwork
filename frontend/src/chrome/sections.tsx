import { Search } from "lucide-react";
import FriendStats from "../components/FriendStats";
import FriendList from "../components/FriendList";
import RoomPanel from "../components/RoomPanel";
import PlaybackControls from "../components/PlaybackControls";
import Pseudocode from "../components/Pseudocode";
import SearchLegend from "../components/SearchLegend";
import { sameSearchNote } from "../components/teaching";
import PlaceSearch from "../components/PlaceSearch";
import { ROOM_EXPIRED_HEADLINE } from "../rooms/roomLink";
import ResultPanel, { MeetingDetails } from "../components/ResultPanel";
import ShopList from "../components/ShopList";
import SolveControls from "../components/SolveControls";
import { solveProgressPercent } from "../components/solveProgress";
import SpeedPicker from "../components/SpeedPicker";
import { DESTINATION_COLOR, DESTINATION_ID, destinationName } from "../components/destination";
import { OFF_ISLAND_MESSAGE } from "../map/island";
import type { ChromeModel } from "./model";

export function ModeSegments({ model }: { model: ChromeModel }) {
  const tabs: { value: ChromeModel["mode"]; label: string }[] = [
    { value: "meeting", label: "找集合點" },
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

export function RoomExpiredCallout({ model }: { model: ChromeModel }) {
  if (!model.room.roomExpired) return null;
  return (
    <div className="room-expired-callout" role="alert">
      <p className="room-expired-callout__title">{ROOM_EXPIRED_HEADLINE}</p>
      <button type="button" className="primary" onClick={model.room.onStartNewRoom}>
        開新房間
      </button>
    </div>
  );
}

export function RoomReconnecting({ model }: { model: ChromeModel }) {
  if (!model.room.reconnectMessage) return null;
  return (
    <p className="room-reconnecting" role="status">
      {model.room.reconnectMessage}
    </p>
  );
}

export function SearchBlock({ model }: { model: ChromeModel }) {
  return (
    <div className="chrome-search">
      <RoomExpiredCallout model={model} />
      {model.mode === "meeting" && <p className="home-intro">幫朋友找中間碰面的地方</p>}
      <Search className="chrome-search__glyph" size={18} strokeWidth={2} aria-hidden />
      <PlaceSearch
        mode={model.mode}
        points={model.points}
        onPick={model.onSearchPick}
        onOffIsland={model.onOffIsland}
        getViewbox={model.getViewbox}
      />
      <div className="chrome-search__actions">
        <button type="button" className="link" onClick={model.onUseMyLocation}>
          用我現在的位置
        </button>
        {model.mode === "meeting" && model.room.selfId === null && (
          <button type="button" className="link" onClick={model.onOpenRoomPanel}>
            加入房間
          </button>
        )}
      </div>
      <div className="status-rail" aria-live="polite">
        <RoomReconnecting model={model} />
        {model.offIsland && (
          <p className="warn" role="alert">
            {OFF_ISLAND_MESSAGE}
          </p>
        )}
        {model.searchNote && <p className="hint">{model.searchNote}</p>}
      </div>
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
      {model.finished ? (
        model.isFixed ? (
          <ResultPanel result={model.shownResult} title="目的地" />
        ) : (
          <>
            <ResultPanel result={model.shownResult} title="集合點" objective={model.objective} />
            {(model.shownResult.shops ?? []).length > 0 ? (
              <ShopList
                shops={model.shownResult.shops ?? []}
                selectedId={model.selectedShopId}
                objective={model.objective}
                onSelect={model.onSelectShop}
              />
            ) : (
              model.finished && <p className="hint">選類別可以找附近的店</p>
            )}
            {model.compareText && <p className="muted compare">{model.compareText}</p>}
          </>
        )
      ) : (
        <p className="hint">
          {model.isFixed ? "動畫播完後會畫出每個人到目的地的路線。" : "搜尋動畫播完後會列出最公平的店，點一家就畫出路線。"}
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
      {model.finished && <MeetingDetails result={shown} />}
    </details>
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
        categories={model.categories}
        onToggleCategory={model.onToggleCategory}
        friendCount={model.friends.length}
        objective={model.objective}
        onObjective={model.onObjective}
        speed={model.speed}
        onSpeed={model.onSpeed}
        canSolve={model.canSolve}
        solving={model.solving}
        onSolve={model.onSolve}
        solvePhase={model.solvePhase}
        solveWaitSeconds={model.solveWaitSeconds}
        prepareProgress={model.prepareProgress}
        waitMessage={model.waitMessage}
        onCancelSolve={model.onCancelSolve ?? undefined}
        onRetrySolve={model.onRetrySolve ?? undefined}
        showRetry={model.showSolveRetry}
        showCategoryPicker={model.shopCategoriesInPanel}
      />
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
        {model.waitMessage && (
          <div className="solve-wait" role="status">
            <p className="hint">{model.waitMessage}</p>
            {model.solvePhase !== "idle" && (
              <progress
                max={100}
                value={
                  solveProgressPercent(model.solvePhase, model.solveWaitSeconds, model.prepareProgress) ?? 0
                }
                aria-label="搜尋進度"
              />
            )}
            {model.solving && model.onCancelSolve && (
              <button type="button" className="outline solve-cancel" onClick={model.onCancelSolve}>
                取消
              </button>
            )}
            {model.showSolveRetry && model.onRetrySolve && (
              <button type="button" className="primary" onClick={model.onRetrySolve}>
                重試
              </button>
            )}
          </div>
        )}
        <button type="button" className="primary" disabled={!model.canFixed || model.solving} onClick={model.onFixedSolve}>
          {model.solving ? "計算中…" : "開始計算"}
        </button>
      </div>
    </>
  );
}

export function ModeBody({ model }: { model: ChromeModel }) {
  return (
    <>
      {model.isFixed ? <FixedBody model={model} /> : <MeetingBody model={model} />}
      <div className="status-rail status-rail--error" aria-live="polite">
        {model.error && (
          <p className="error" role="alert">
            {model.error}
          </p>
        )}
      </div>
    </>
  );
}

export function Footnote({ model }: { model: ChromeModel }) {
  return (
    <>
      <p className="muted small">道路距離沿可開車道路計算，未考慮轉彎限制。</p>
      {model.graphText && <p className="note">{model.graphText}</p>}
    </>
  );
}

/** Shared-map room. Only the meeting tab uses it, and it sits at the bottom of the control panel. */
export function RoomBlock({ model }: { model: ChromeModel }) {
  if (model.mode !== "meeting") return null;
  return <RoomPanel room={model.room} />;
}
