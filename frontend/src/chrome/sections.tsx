import { useEffect, useRef, useState } from "react";
import { Copy, LocateFixed, Search, TriangleAlert, Users } from "lucide-react";
import FriendStats from "../components/FriendStats";
import FriendList, { RowWarning } from "../components/FriendList";
import { friendPlaced } from "../components/friends";
import RoomPanel from "../components/RoomPanel";
import PlaybackControls from "../components/PlaybackControls";
import Pseudocode from "../components/Pseudocode";
import SearchLegend from "../components/SearchLegend";
import { sameSearchNote } from "../components/teaching";
import PlaceSearch from "../components/PlaceSearch";
import { ROOM_EXPIRED_DETAIL, ROOM_EXPIRED_HEADLINE, ROOM_LINK_BAD_DETAIL, ROOM_PATH_INVALID } from "../rooms/roomLink";
import ResultPanel, { MeetingDetails } from "../components/ResultPanel";
import ShopList from "../components/ShopList";
import SolveControls, { ShopCategories } from "../components/SolveControls";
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

/** A room that is gone, or a link that cannot be a room: one callout, at the top, either way. */
export function RoomExpiredCallout({ model }: { model: ChromeModel }) {
  const badLink = model.room.linkError !== null;
  if (!model.room.roomExpired && !badLink) return null;
  return (
    <div className="room-expired-callout" role="alert">
      <p className="room-expired-callout__title">{badLink ? ROOM_PATH_INVALID.replace("。", "") : ROOM_EXPIRED_HEADLINE}</p>
      <p className="room-expired-callout__body">{badLink ? ROOM_LINK_BAD_DETAIL : ROOM_EXPIRED_DETAIL}</p>
      <button type="button" className="primary" onClick={model.room.onStartNewRoom}>
        開新房間
      </button>
      <button type="button" className="link" onClick={model.room.onGoHome}>
        自己先用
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

/** What the search and placement report back: off the island, moved to a road, reconnecting. */
export function StatusRail({ model, className = "status-rail" }: { model: ChromeModel; className?: string }) {
  const status = model.room.reconnectMessage || model.offIsland || model.searchNote;
  return (
    <div className={status ? className : `${className} is-empty`} aria-live="polite">
      <RoomReconnecting model={model} />
      {model.offIsland && (
        <p className="warn" role="alert">
          {OFF_ISLAND_MESSAGE}
        </p>
      )}
      {model.searchNote && <p className="hint">{model.searchNote}</p>}
    </div>
  );
}

/**
 * The search field. The desktop toolbar keeps its status line under the field; the phone
 * capsule stays one row tall and shows the status as a floating toast below it instead.
 */
export function SearchBlock({ model, status = true }: { model: ChromeModel; status?: boolean }) {
  return (
    <div className="chrome-search">
      <Search className="chrome-search__glyph" size={20} strokeWidth={2} aria-hidden />
      <PlaceSearch
        mode={model.mode}
        points={model.points}
        onPick={model.onSearchPick}
        onOffIsland={model.onOffIsland}
        getViewbox={model.getViewbox}
      />
      {status && <StatusRail model={model} />}
    </div>
  );
}

/** This browser's own pin in a shared room, if any. */
function selfFriend(model: ChromeModel) {
  const selfId = model.room.selfId;
  return selfId === null ? undefined : model.friends.find((friend) => friend.id === selfId);
}

/** What to do next when there is nothing to compute yet. Null once the main button can run. */
function nextStep(model: ChromeModel): string | null {
  const inRoom = model.room.selfId !== null;
  if (!model.isFixed && selfFriend(model)?.placed === false) {
    return "拖曳有藍框的標記到你的位置，或搜尋地點設定你在哪裡。";
  }
  if (model.isFixed) {
    if (model.destination === null) return "搜尋或在地圖上點一下，先放目的地。";
    if (model.friends.length === 0) return "再加入出發的人，1 到 10 位都可以。";
    return null;
  }
  if (model.friends.length === 0) {
    return inRoom ? "等朋友加入，或在地圖上點一下放自己的位置。" : "點地圖或搜尋，加入第一位朋友。";
  }
  if (model.friends.length === 1) return inRoom ? "等另一位朋友加入後就能找集合點。" : "再加一位朋友就能找集合點。";
  return null;
}

/** Collapsed-sheet status once the main button can run. */
function readyLine(model: ChromeModel): string | null {
  if (model.isFixed) return model.canFixed ? `${model.friends.length} 人出發 · 可以計算了` : null;
  return model.canSolve ? `${model.friends.filter(friendPlaced).length} 位朋友 · 可以計算了` : null;
}

/**
 * Why the main button is off: every point that cannot be used, in one sentence. On a phone it
 * sits in the lead so the collapsed sheet shows it; the list rows only carry the highlight.
 */
function PlacementWarning({ model, text }: { model: ChromeModel; text: string }) {
  const destination = model.isFixed && model.warnings[DESTINATION_ID] !== undefined;
  return (
    <div className="placement-warning" role="alert">
      <TriangleAlert size={18} aria-hidden className="placement-warning__icon" />
      <p>{text}</p>
      {destination && (
        <button type="button" className="link" onClick={model.onResetDestination}>
          重新放目的地
        </button>
      )}
    </div>
  );
}

/** Default seat names the room hands out: 朋友A … 朋友J. */
const DEFAULT_SEAT_NAME = /^朋友[A-J]$/u;
const RENAME_DISMISSED_KEY = "trn.rename-dismissed";

function renameDismissed(code: string | null): boolean {
  try {
    return code !== null && sessionStorage.getItem(RENAME_DISMISSED_KEY) === code;
  } catch {
    return false;
  }
}

/**
 * Joined without a name: offer one, inline. It never blocks the map or the main button,
 * and 先不用 hides it for this room in this tab.
 */
export function RenamePrompt({ model }: { model: ChromeModel }) {
  const self = selfFriend(model);
  const code = model.room.code;
  const [text, setText] = useState("");
  const [dismissed, setDismissed] = useState(() => renameDismissed(code));
  useEffect(() => setDismissed(renameDismissed(code)), [code]);
  if (!self || dismissed || !DEFAULT_SEAT_NAME.test(self.name.trim())) return null;
  const dismiss = () => {
    setDismissed(true);
    try {
      if (code !== null) sessionStorage.setItem(RENAME_DISMISSED_KEY, code);
    } catch {
      // Private mode: hidden for this mount only.
    }
  };
  return (
    <form
      className="rename-prompt"
      aria-label="改名字"
      onSubmit={(event) => {
        event.preventDefault();
        const name = text.trim();
        if (name !== "") model.onRename(self.id, name);
      }}
    >
      <p className="sheet-lead__text">大家看到的你叫「{self.name}」。要換成你的名字嗎？</p>
      <div className="rename-prompt__row">
        <input
          aria-label="你的名字"
          placeholder="你的名字"
          maxLength={20}
          enterKeyHint="done"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" className="bordered" disabled={text.trim() === ""}>
          改名
        </button>
        <button type="button" className="link" onClick={dismiss}>
          先不用
        </button>
      </div>
    </form>
  );
}

/** Solve progress: message, bar, cancel and retry. */
export function SolveWait({ model }: { model: ChromeModel }) {
  if (!model.waitMessage) return null;
  return (
    <div className="solve-wait" role="status">
      <p className="hint">{model.waitMessage}</p>
      {model.solvePhase !== "idle" && (
        <progress
          max={100}
          value={solveProgressPercent(model.solvePhase, model.solveWaitSeconds, model.prepareProgress) ?? 0}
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
  );
}

/**
 * Top of the panel: the one thing to read or do now. On a phone it also carries the error
 * and the solve progress, so they stay visible when the sheet is short.
 */
/** Room code, everyone in it (whichever tab is open), and the link to send. */
function RoomBadge({ model }: { model: ChromeModel }) {
  const [copied, setCopied] = useState(false);
  const url = model.room.shareUrl;
  return (
    <div className="room-badge-row">
      <p className="room-badge">
        <Users size={16} aria-hidden />
        房間 {model.room.code} · {model.roomMembers} 人
      </p>
      {url !== null && (
        <button
          type="button"
          className="link room-badge__copy"
          onClick={() => {
            void model.room.onCopy(url).then((ok) => {
              if (!ok) return;
              setCopied(true);
              window.setTimeout(() => setCopied(false), 2000);
            });
          }}
        >
          <Copy size={16} aria-hidden />
          {copied ? "已複製" : "複製連結"}
        </button>
      )}
    </div>
  );
}

/** Room friends who have not set a spot yet: the solve leaves them out, so say so. */
function unplacedNote(model: ChromeModel): string | null {
  if (model.isFixed || model.room.selfId === null) return null;
  const waiting = model.friends.filter((friend) => !friendPlaced(friend) && friend.id !== model.room.selfId);
  if (waiting.length === 0) return null;
  const names = waiting.map((friend) => friend.name || "朋友").join("、");
  return `${names} 還沒放位置，這次計算不會算進去。`;
}

export function Lead({ model, phone }: { model: ChromeModel; phone: boolean }) {
  // After a run too: a pin moved off the road is why 重新計算 is off.
  const warning = phone ? model.summaryLine : null;
  const root = useRef<HTMLDivElement>(null);
  // An alert at the top of the panel must be seen: scroll the panel back up when one appears.
  const alertKey = [model.error, model.room.roomExpired ? "expired" : null, model.room.error, warning].join("|");
  useEffect(() => {
    if (alertKey.replace(/\|/g, "") === "") return;
    const scroller = root.current?.closest(".chrome-scroll");
    if (scroller instanceof HTMLElement) scroller.scrollTop = 0;
  }, [alertKey]);
  const selfUnplaced = !model.isFixed && selfFriend(model)?.placed === false;
  const waitingNote = unplacedNote(model);
  // A dead room link: its callout is the whole lead, not stacked on the home prompt.
  const step = model.run || warning || model.room.roomExpired || model.room.linkError ? null : nextStep(model);
  const ready = phone && !model.run && !warning && !step && !model.solving && !model.error && readyLine(model);
  const inRoom = model.room.selfId !== null;
  const emptyMeeting = !model.isFixed && model.friends.length === 0;
  const canUseLocation =
    emptyMeeting || selfUnplaced || (model.isFixed && model.destination !== null && model.friends.length === 0);
  return (
    <div className="sheet-lead" ref={root}>
      <RoomExpiredCallout model={model} />
      {model.room.code !== null && model.room.selfId !== null && <RoomBadge model={model} />}
      {model.isFixed && model.room.selfId !== null && (
        <p className="hint">房間的朋友在「找集合點」，這裡的出發的人只有你看得到。</p>
      )}
      {waitingNote && <p className="hint room-waiting">{waitingNote}</p>}
      {!model.isFixed && <RenamePrompt model={model} />}
      {phone && model.error && (
        <p className="error" role="alert">
          {model.error}
        </p>
      )}
      {phone && <SolveWait model={model} />}
      {/* The phone keeps 重新計算 here so it stays on screen when the sheet is short. */}
      {phone && <StaleBar model={model} />}
      {warning && <PlacementWarning model={model} text={warning} />}
      {ready && <p className="sheet-lead__text sheet-lead__ready">{ready}</p>}
      {step && !(phone && (model.error || model.waitMessage)) && (
        <>
          <p className="sheet-lead__text">{step}</p>
          {(canUseLocation || (emptyMeeting && !inRoom)) && (
            <div className="sheet-lead__actions">
              {canUseLocation && (
                <button type="button" className="link" onClick={model.onUseMyLocation}>
                  <LocateFixed size={18} aria-hidden />
                  用我的位置
                </button>
              )}
              {emptyMeeting && !inRoom && (
                <button type="button" className="link" onClick={model.onOpenRoomPanel}>
                  <Users size={18} aria-hidden />
                  加入或開房間
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** The phone sheet's main button. Shown until a run exists; after that 重新計算 lives in the stale bar. */
export function PrimaryAction({ model }: { model: ChromeModel }) {
  // While solving, the lead's progress and 取消 are the only controls.
  if (model.run || model.solving) return null;
  const ready = model.isFixed ? model.canFixed : model.canSolve;
  // A placement warning keeps the button on screen but off, so the reason above it reads as the cause.
  if (!ready && !model.placementBlocked) return null;
  const showQuickCategories = !model.isFixed && model.sheetSize === "collapsed" && ready;
  return (
    <div className="sheet-action">
      {showQuickCategories && (
        <div className="sheet-action__cats">
          <ShopCategories categories={model.categories} onToggleCategory={model.onToggleCategory} />
        </div>
      )}
      <button
        type="button"
        className="primary"
        disabled={!ready}
        onClick={() => (model.isFixed ? model.onFixedSolve() : model.onSolve())}
      >
        {model.isFixed ? "開始計算" : "找集合點"}
      </button>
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
  const showResult = model.finished || Boolean(model.run.keepResultVisible);
  return (
    <div ref={attachRef ? model.resultRef : undefined} className="result-anchor">
      {showResult ? (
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
              showResult && <p className="hint">選類別可以找附近的店</p>
            )}
            {model.compareText && <p className="muted compare">{model.compareText}</p>}
          </>
        )
      ) : (
        <p className="hint">
          {model.isFixed
            ? "動畫播完後會畫出每個人到目的地的路線。"
            : model.categories.length > 0
              ? "搜尋動畫播完後會列出最公平的店，點一家就畫出路線。"
              : "搜尋動畫播完後會標出集合點和每個人的路線。"}
        </p>
      )}
    </div>
  );
}

export function AlgoBlock({ model }: { model: ChromeModel }) {
  const run = model.run;
  const shown = model.shownResult;
  // A result without its animation has no search to count.
  if (!run || !shown || !model.animated) return null;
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
  if (!model.animated) {
    const loading = model.animationLoading;
    return (
      <div className="playback playback--off">
        <p className="hint">
          {model.slowNote
            ? "這台裝置畫搜尋動畫太慢，已直接顯示結果。"
            : "這台裝置不支援流暢動畫，已先直接顯示結果。"}
        </p>
        <button type="button" onClick={model.onLoadAnimation} disabled={loading !== null}>
          {loading === null ? "播放搜尋動畫（可能很慢）" : `正在準備動畫… ${Math.round(loading)}%`}
        </button>
      </div>
    );
  }
  return (
    <>
      <SearchLegend />
      <PlaybackControls
        player={model.run.player}
        onSkipToEnd={model.onSkipToEnd}
        drawingRoutes={model.drawingRoutes}
      />
      <SpeedPicker speed={model.speed} onSpeed={model.onSpeed} />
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
  return <PlacementWarning model={model} text={model.summaryLine} />;
}

function MeetingBody({ model, phone }: { model: ChromeModel; phone: boolean }) {
  const friendsSection = (
    <section>
      <h2>朋友（{model.friends.length}/10）</h2>
      <UndoToast model={model} />
      <FriendList
        friends={model.friends}
        onRename={model.onRename}
        onRemove={model.onRemove}
        warnings={model.warnings}
        ownFriendId={model.room.selfId}
        emptyHint=""
      />
      {model.notice && <p className="warn">{model.notice}</p>}
    </section>
  );
  const showQuickCategories = phone && !model.isFixed && model.sheetSize === "collapsed" && model.canSolve && !model.run && !model.solving;
  const solveSection = (
    <SolveControls
      categories={model.categories}
      onToggleCategory={model.onToggleCategory}
      friendCount={model.friends.length}
      objective={model.objective}
      onObjective={model.onObjective}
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
      showAction={!phone}
      showCategories={!showQuickCategories}
    />
  );
  if (phone) {
    return (
      <>
        {solveSection}
        {friendsSection}
      </>
    );
  }
  return (
    <>
      {friendsSection}
      <SummaryLine model={model} />
      {solveSection}
    </>
  );
}

function FixedBody({ model, phone }: { model: ChromeModel; phone: boolean }) {
  const destWarning = model.warnings[DESTINATION_ID];
  return (
    <>
      <section>
        <h2>① 目的地</h2>
        {model.destination === null ? (
          <p className="hint">還沒放目的地</p>
        ) : (
          <ul className="friend-list">
            <li className={destWarning ? "has-warning" : undefined}>
              <span className="swatch" style={{ background: DESTINATION_COLOR }} aria-hidden />
              <span className="name">{destinationName(model.destination)}</span>
              {destWarning && <RowWarning text={destWarning} />}
              <button type="button" className="link link--danger" onClick={model.onResetDestination}>
                移除
              </button>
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
          emptyHint=""
        />
        {model.notice && <p className="warn">{model.notice}</p>}
      </section>
      {!phone && <SummaryLine model={model} />}
      <div className="controls">
        {!phone && <SolveWait model={model} />}
        {!phone && (
          <button type="button" className="primary" disabled={!model.canFixed || model.solving} onClick={model.onFixedSolve}>
            {model.solving ? "計算中…" : "開始計算"}
          </button>
        )}
      </div>
    </>
  );
}

/** `phone`: the sheet's lead and footer already show the error, the progress and the main button. */
export function ModeBody({ model, phone = false }: { model: ChromeModel; phone?: boolean }) {
  return (
    <>
      {model.isFixed ? <FixedBody model={model} phone={phone} /> : <MeetingBody model={model} phone={phone} />}
      {!phone && (
        <div className="status-rail status-rail--error" aria-live="polite">
          {model.error && (
            <p className="error" role="alert">
              {model.error}
            </p>
          )}
        </div>
      )}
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
