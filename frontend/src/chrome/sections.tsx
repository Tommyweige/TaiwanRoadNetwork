import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Copy, LocateFixed, Search, TriangleAlert, Users, X } from "lucide-react";
import FriendStats from "../components/FriendStats";
import FriendList, { RowWarning } from "../components/FriendList";
import { APP_VERSION, CHANGELOG } from "../changelog";
import { MAX_FRIENDS, friendPlaced } from "../components/friends";
import PlaybackControls from "../components/PlaybackControls";
import Pseudocode from "../components/Pseudocode";
import SearchLegend from "../components/SearchLegend";
import { sameSearchNote } from "../components/teaching";
import PlaceSearch from "../components/PlaceSearch";
import {
  ROOM_EXPIRED_DETAIL,
  ROOM_EXPIRED_HEADLINE,
  ROOM_LINK_BAD_DETAIL,
  ROOM_PATH_INVALID,
  roomInviteCopyText,
} from "../rooms/roomLink";
import ResultPanel, { MeetingDetails, ResultNotes } from "../components/ResultPanel";
import TrafficCurve from "../components/TrafficCurve";
import { hasRealDuration, hasScooterFriend } from "../components/resultView";
import ShopList from "../components/ShopList";
import SolveControls, { OBJECTIVE_LABEL, ShopCategories } from "../components/SolveControls";
import { SHOP_CATEGORIES, type ShopCategoryId } from "../components/shopCategories";
import { solveProgressPercent } from "../components/solveProgress";
import { DESTINATION_COLOR, DESTINATION_ID, destinationName } from "../components/destination";
import { OFF_ISLAND_MESSAGE } from "../map/island";
import { scrollBehavior } from "../map/motion";
import { resultSummary } from "./resultSummary";
import type { ChromeModel } from "./model";

export function ModeSegments({ model }: { model: ChromeModel }) {
  const tabs: { value: ChromeModel["mode"]; label: string }[] = [
    { value: "meeting", label: "找集合點" },
    { value: "fixed", label: "到指定地點" },
  ];
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    else return;
    event.preventDefault();
    const target = tabs[next];
    if (!target) return;
    model.onMode(target.value);
    tabRefs.current[next]?.focus();
  };
  return (
    <div className="chrome-segments" role="tablist" aria-label="模式">
      {tabs.map((tab, i) => {
        const selected = model.mode === tab.value;
        return (
          <button
            key={tab.value}
            ref={(el) => {
              tabRefs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`mode-tab-${tab.value}`}
            aria-selected={selected}
            aria-controls="mode-panel"
            tabIndex={selected ? 0 : -1}
            className={selected ? "is-selected" : undefined}
            onClick={() => model.onMode(tab.value)}
            onKeyDown={(event) => onKeyDown(event, i)}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

/** A room that is gone, or a link that cannot be a room: one callout, at the top, either way. */
export function RoomExpiredCallout({ model }: { model: ChromeModel }) {
  const badLink = model.room.linkError !== null;
  if (!model.room.roomExpired && !badLink) return null;
  return (
    <div className="room-expired-callout" role="alert">
      <p className="room-expired-callout__title">
        {badLink ? ROOM_PATH_INVALID.replace("。", "") : ROOM_EXPIRED_HEADLINE}
      </p>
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
    <div className={status ? className : `${className} is-empty`}>
      <RoomReconnecting model={model} />
      {model.offIsland && (
        <p className="warn" role="alert">
          {OFF_ISLAND_MESSAGE}
        </p>
      )}
      {model.searchNote && (
        <p className="hint" role="status">
          {model.searchNote}
        </p>
      )}
    </div>
  );
}

/**
 * The search field. The desktop toolbar keeps its status line under the field; the phone
 * capsule stays one row tall and shows the status as a floating toast below it instead.
 */
export function SearchBlock({ model, status = true }: { model: ChromeModel; status?: boolean }) {
  const gpsOnly = model.room.selfId !== null && model.room.locationMode === "gps";
  return (
    <div className="chrome-search">
      <Search className="chrome-search__glyph" size={20} strokeWidth={2} aria-hidden />
      <PlaceSearch
        mode={model.mode}
        points={model.points}
        onPick={model.onSearchPick}
        onOffIsland={model.onOffIsland}
        getViewbox={model.getViewbox}
        gpsOnly={gpsOnly}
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
  const gpsOnly = inRoom && model.room.locationMode === "gps";
  if (!model.isFixed && selfFriend(model)?.placed === false) {
    return gpsOnly
      ? "此房間為「僅限 GPS」模式，請按「用我的位置」放置你的點。"
      : "拖曳有藍框的標記到你的位置，或搜尋地點設定你在哪裡。";
  }
  if (model.isFixed) {
    if (model.destination === null) return "搜尋或在地圖上點一下，先放目的地。";
    if (model.friends.length === 0) return `再加入出發的人，1 到 ${MAX_FRIENDS} 位都可以。`;
    return null;
  }
  if (model.friends.length === 0) {
    return inRoom
      ? gpsOnly
        ? "等朋友加入，或按「用我的位置」放自己的點。"
        : "等朋友加入，或在地圖上點一下放自己的位置。"
      : "點地圖或搜尋，加入第一位朋友。";
  }
  if (model.friends.length === 1) return inRoom ? "等另一位朋友加入後就能找集合點。" : "再加一位朋友就能找集合點。";
  return null;
}

/** Collapsed-sheet status once the main button can run. */
function readyLine(model: ChromeModel): string | null {
  if (model.isFixed) return model.canFixed ? `${model.friends.length} 人出發 · 可以計算了` : null;
  return model.canSolve ? `${model.friends.filter(friendPlaced).length} 位朋友 · 可以計算了` : null;
}

/** Why the main button is off: every point that cannot be used, in one sentence. */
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

/** Default seat names the room hands out: 朋友A … 朋友T. */
const DEFAULT_SEAT_NAME = /^朋友[A-T]$/u;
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

/** Room code, everyone in it (whichever tab is open), and the link to send. */
function RoomBadge({ model }: { model: ChromeModel }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const url = model.room.shareUrl;
  useEffect(() => {
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);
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
            const text =
              model.room.code !== null ? roomInviteCopyText(window.location.origin, model.room.code) : url;
            void model.room.onCopy(text).then((ok) => {
              setStatus(ok ? "copied" : "failed");
            });
          }}
        >
          <Copy size={16} aria-hidden />
          {status === "copied" ? "已複製" : "複製連結"}
        </button>
      )}
      {status === "failed" && url !== null && (
        <span className="warn small" role="status">
          複製失敗，請至房間面板複製
        </span>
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

function useScrollTopOnAlert(model: ChromeModel, root: React.RefObject<HTMLDivElement>) {
  const prevFriends = useRef(model.friends.length);
  const prevStale = useRef(model.stale);
  const alertKey = [
    model.error,
    model.notice,
    model.animationError,
    model.room.roomExpired ? "expired" : null,
    model.room.error,
    model.summaryLine,
  ].join("|");
  useEffect(() => {
    if (alertKey.replace(/\|/g, "") === "") return;
    const scroller = root.current?.closest(".chrome-scroll");
    if (scroller instanceof HTMLElement) scroller.scrollTop = 0;
  }, [alertKey, root]);
  useEffect(() => {
    const addedFriend = model.friends.length > prevFriends.current;
    const becameStale = model.stale && !prevStale.current;
    prevFriends.current = model.friends.length;
    prevStale.current = model.stale;
    if (!addedFriend && !becameStale) return;
    if (model.view !== "result" && !model.stale) return;
    const scroller = root.current?.closest(".chrome-scroll");
    if (scroller instanceof HTMLElement) scroller.scrollTop = 0;
  }, [model.friends.length, model.stale, model.view, root]);
}

function RoomLeadAlerts({ model }: { model: ChromeModel }) {
  const waitingNote = unplacedNote(model);
  return (
    <>
      <RoomExpiredCallout model={model} />
      {model.room.code !== null && model.room.selfId !== null && <RoomBadge model={model} />}
      {model.isFixed && model.room.selfId !== null && (
        <p className="hint">房間的朋友在「找集合點」，這裡的出發的人只有你看得到。</p>
      )}
      {waitingNote && <p className="hint room-waiting">{waitingNote}</p>}
      {!model.isFixed && <RenamePrompt model={model} />}
    </>
  );
}

/**
 * Persistent top strip inside `.chrome-scroll` (outside `.sheet-body`) on phones.
 * Keeps stale/error/placement warnings, room controls, edit next-step guidance,
 * and the collapsed result peek visible even when `sheetSize === "collapsed"`.
 */
export function PhoneTopNotices({ model }: { model: ChromeModel }) {
  const root = useRef<HTMLDivElement>(null);
  useScrollTopOnAlert(model, root);

  const selfUnplaced = !model.isFixed && selfFriend(model)?.placed === false;
  const step = model.view === "result" || model.run || model.summaryLine || model.room.roomExpired || model.room.linkError ? null : nextStep(model);
  const ready = model.view === "edit" && !model.run && !model.summaryLine && !step && !model.solving && !model.error ? readyLine(model) : null;
  const inRoom = model.room.selfId !== null;
  const emptyMeeting = !model.isFixed && model.friends.length === 0;
  const canUseLocation =
    emptyMeeting || selfUnplaced || (model.isFixed && model.destination !== null && model.friends.length === 0);

  const showCollapsedPeek =
    model.view === "result" &&
    model.sheetSize === "collapsed" &&
    model.run !== null &&
    model.shownResult !== null;

  const peekParts = showCollapsedPeek
    ? resultSummary({
        kind: model.isFixed ? "fixed" : "meeting",
        result: model.shownResult,
        destinationName: model.shownResult?.meeting.name?.trim() || destinationName(model.destination),
      })
    : null;

  return (
    <div className="sheet-top-notices" ref={root}>
      <RoomLeadAlerts model={model} />
      {model.error && (
        <p className="error" role="alert">
          {model.error}
        </p>
      )}
      {model.notice && (
        <p className="warn" role="alert">
          {model.notice}
        </p>
      )}
      <SolveWait model={model} />
      <StaleBar model={model} />
      {model.summaryLine && <PlacementWarning model={model} text={model.summaryLine} />}
      {ready && <p className="sheet-lead__text sheet-lead__ready">{ready}</p>}
      {step && !(model.error || model.waitMessage) && (
        <>
          <p className="sheet-lead__text">{step}</p>
          {(canUseLocation || (emptyMeeting && !inRoom)) && (
            <div className="sheet-lead__actions">
              {canUseLocation && (
                <button type="button" className="bordered sheet-lead__pill" onClick={model.onUseMyLocation}>
                  <LocateFixed size={16} aria-hidden />
                  用我的位置
                </button>
              )}
              {emptyMeeting && !inRoom && (
                <button type="button" className="outline sheet-lead__pill" onClick={model.onOpenRoomPanel}>
                  <Users size={16} aria-hidden />
                  加入或開房間
                </button>
              )}
            </div>
          )}
        </>
      )}
      {peekParts && (
        <div className="phone-result-peek">
          <span className="phone-result-peek__title">{peekParts.title}</span>
          <button
            type="button"
            className="link phone-result-peek__btn"
            onClick={() => model.onSheet({ type: "set", size: "half" })}
          >
            查看
          </button>
        </div>
      )}
    </div>
  );
}

/** The phone sheet's main CTA area. Hidden in result view or while solving. */
export function PrimaryAction({ model }: { model: ChromeModel }) {
  if (model.view === "result" || model.solving) return null;
  const ready = model.isFixed ? model.canFixed : model.canSolve;
  const canShowResult = model.run !== null && model.shownResult !== null && !model.stale;
  if (!ready && !model.placementBlocked && !canShowResult) return null;
  const showQuickCategories = !model.isFixed && model.sheetSize === "collapsed" && ready;
  return (
    <div className="sheet-action">
      {showQuickCategories && (
        <div className="sheet-action__cats">
          <ShopCategories categories={model.categories} onToggleCategory={model.onToggleCategory} />
        </div>
      )}
      <div className="sheet-action__buttons">
        {canShowResult && (
          <button type="button" className="bordered" onClick={model.onShowResult}>
            查看結果
          </button>
        )}
        {(ready || model.placementBlocked) && (
          <button
            type="button"
            className="primary"
            disabled={!ready}
            onClick={() => (model.isFixed ? model.onFixedSolve() : model.onSolve())}
          >
            {model.isFixed ? "開始計算" : "找集合點"}
          </button>
        )}
      </div>
    </div>
  );
}

export function StaleBar({ model }: { model: ChromeModel }) {
  if (!model.run || !model.stale) return null;
  return (
    <div className="stale" role="status">
      <span className="stale__text">位置改了，結果是舊的</span>
      <button
        type="button"
        className="primary"
        disabled={model.solving || !model.canRecalculate}
        onClick={model.onRecalculate}
      >
        重新計算
      </button>
    </div>
  );
}

export function AlgoBlock({ model }: { model: ChromeModel }) {
  const run = model.run;
  const shown = model.shownResult;
  if (!run || !shown) return null;
  const sameCount = model.animated
    ? sameSearchNote(
        model.mode,
        shown.friends.map((friend) => run.player.settledCount(friend.friend_id)),
      )
    : null;
  return (
    <details
      className="algo-details"
      onToggle={(event) => {
        if (event.currentTarget.open) {
          event.currentTarget.scrollIntoView?.({ behavior: scrollBehavior(), block: "nearest" });
        }
      }}
    >
      <summary>演算法細節</summary>
      <SearchLegend />
      {model.animated && (
        <>
          <div className="algo-step-mode">
            <span className="algo-step-mode__label">上一步／下一步</span>
            <div className="toggle" role="radiogroup" aria-label="上一步／下一步一次走多少">
              <button
                type="button"
                role="radio"
                aria-checked={model.stepMode === "node"}
                className={model.stepMode === "node" ? "on" : ""}
                onClick={() => model.onStepMode("node")}
              >
                一個路口
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={model.stepMode === "segment"}
                className={model.stepMode === "segment" ? "on" : ""}
                onClick={() => model.onStepMode("segment")}
              >
                一小段
              </button>
            </div>
          </div>
          <FriendStats player={run.player} result={shown} />
          {sameCount && <p className="hint">{sameCount}</p>}
          <Pseudocode progress={run.player.progress} status={run.player.status} />
        </>
      )}
      {(model.finished || !model.animated) && <MeetingDetails result={shown} />}
      <p className="algo-author-link">
        更多作品與技術筆記 →{" "}
        <a
          href="https://tommypan.com/?utm_source=yuenajian&utm_medium=algo"
          target="_blank"
          rel="noopener"
        >
          Tommy Pan ↗
        </a>
      </p>
    </details>
  );
}

export function PlaybackBlock({ model }: { model: ChromeModel }) {
  if (!model.run || !model.shownResult || !model.animated) return null;
  return (
    <PlaybackControls
      player={model.run.player}
      stepMode={model.stepMode}
      onSkipToEnd={model.onSkipToEnd}
      drawingRoutes={model.drawingRoutes}
    />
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

function DesktopEditLead({ model }: { model: ChromeModel }) {
  const root = useRef<HTMLDivElement>(null);
  useScrollTopOnAlert(model, root);
  const selfUnplaced = !model.isFixed && selfFriend(model)?.placed === false;
  const step = model.run || model.summaryLine || model.room.roomExpired || model.room.linkError ? null : nextStep(model);
  const inRoom = model.room.selfId !== null;
  const emptyMeeting = !model.isFixed && model.friends.length === 0;
  const canUseLocation =
    emptyMeeting || selfUnplaced || (model.isFixed && model.destination !== null && model.friends.length === 0);

  return (
    <div className="sheet-lead" ref={root}>
      <RoomLeadAlerts model={model} />
      {model.notice && (
        <p className="warn" role="alert">
          {model.notice}
        </p>
      )}
      {step && (
        <div className="edit-hero-empty">
          <p className="sheet-lead__text">
            {emptyMeeting && !inRoom ? "放上大家的位置，沿台灣實際道路算出折衷的集合點與附近店家。" : step}
          </p>
          {(canUseLocation || (emptyMeeting && !inRoom)) && (
            <div className="sheet-lead__actions">
              {canUseLocation && (
                <button type="button" className="bordered sheet-lead__pill" onClick={model.onUseMyLocation}>
                  <LocateFixed size={16} aria-hidden />
                  用我的位置
                </button>
              )}
              {emptyMeeting && !inRoom && (
                <button type="button" className="outline sheet-lead__pill" onClick={model.onOpenRoomPanel}>
                  <Users size={16} aria-hidden />
                  加入或開房間
                </button>
              )}
            </div>
          )}
          {emptyMeeting && !inRoom && (
            <p className="sheet-lead__privacy">
              免登入・不長期留存定位紀錄・離線自動清除・房間 12 小時過期。
              {model.onOpenOnboarding && (
                <>
                  {" "}
                  <button type="button" className="link sheet-lead__guide" onClick={model.onOpenOnboarding}>
                    使用說明
                  </button>
                </>
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function EditView({ model, phone = false }: { model: ChromeModel; phone?: boolean }) {
  const inRoom = model.room.selfId !== null;
  const canShowResult = model.run !== null && model.shownResult !== null && !model.stale;
  const showHeaderLocate = !inRoom && model.friends.length > 0 && (!model.isFixed || model.destination !== null);
  const destWarning = model.warnings[DESTINATION_ID];
  const showQuickCategories =
    phone && !model.isFixed && model.sheetSize === "collapsed" && model.canSolve && !model.solving;

  return (
    <div id="mode-panel" className="view-edit" role="tabpanel" aria-labelledby={`mode-tab-${model.mode}`}>
      {!phone && <DesktopEditLead model={model} />}
      {model.isFixed ? (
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
                  <button
                    type="button"
                    className="friend-list__remove"
                    aria-label="移除目的地"
                    title="移除目的地"
                    onClick={model.onResetDestination}
                  >
                    <X size={16} aria-hidden />
                  </button>
                </li>
              </ul>
            )}
          </section>
          <section className={model.destination === null ? "step-locked" : undefined}>
            <div className="section-header">
              <h2>② 出發的人（{model.friends.length}/{MAX_FRIENDS}）</h2>
              {showHeaderLocate && (
                <button type="button" className="section-locate-btn" onClick={model.onUseMyLocation}>
                  <LocateFixed size={15} aria-hidden />
                  用我的位置
                </button>
              )}
            </div>
            <UndoToast model={model} />
            <FriendList
              friends={model.friends}
              onRename={model.onRename}
              onRemove={model.onRemove}
              onChangeMode={model.onChangeMode}
              nameLabel="名字"
              warnings={model.warnings}
              emptyHint=""
              onOpenMenu={model.onOpenFriendMenu}
            />
            {model.friends.length === 0 && model.meetingFriendCount > 0 && (
              <button
                type="button"
                className="link copy-friends-btn"
                onClick={model.onCopyMeetingFriends}
              >
                帶入找集合點的朋友（{model.meetingFriendCount}）
              </button>
            )}
          </section>
          {!phone && model.summaryLine && <PlacementWarning model={model} text={model.summaryLine} />}
          {model.routing !== "distance" && model.onDepartureHour && model.onDayTypeOverride && (
            <TrafficCurve
              departureHour={model.departureHour ?? 12}
              onDepartureHour={model.onDepartureHour}
              dayTypeOverride={model.dayTypeOverride ?? "auto"}
              onDayTypeOverride={model.onDayTypeOverride}
            />
          )}
          {!phone && (
            <div className="controls">
              {model.onRouting && (
                <div className="toggle objective-picker" role="radiogroup" aria-label="路線計算基準">
                  {(
                    [
                      ["time", "預估最快"],
                      ["distance", "最短路程"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      role="radio"
                      aria-checked={(model.routing ?? "time") === val}
                      className={(model.routing ?? "time") === val ? "on" : ""}
                      onClick={() => model.onRouting?.(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              <SolveWait model={model} />
              {!model.canFixed && !model.solving && (
                <p className="solve-ready-hint">
                  {model.destination === null
                    ? model.friends.length > 0
                      ? "請重新設定目的地，即可重新計算"
                      : "先設目的地，再加入出發的人"
                    : "再加 1 位出發的人即可開始計算"}
                </p>
              )}
              <button
                type="button"
                className="primary"
                disabled={!model.canFixed || model.solving}
                onClick={model.onFixedSolve}
              >
                {model.solving ? "計算中…" : "開始計算"}
              </button>
              {canShowResult && (
                <button type="button" className="bordered" onClick={model.onShowResult}>
                  查看結果
                </button>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          <section>
            <div className="section-header">
              <h2>朋友（{model.friends.length}/{MAX_FRIENDS}）</h2>
              {showHeaderLocate && (
                <button type="button" className="section-locate-btn" onClick={model.onUseMyLocation}>
                  <LocateFixed size={15} aria-hidden />
                  用我的位置
                </button>
              )}
            </div>
            <UndoToast model={model} />
            <FriendList
              friends={model.friends}
              onRename={model.onRename}
              onRemove={model.onRemove}
              onChangeMode={model.onChangeMode}
              warnings={model.warnings}
              ownFriendId={model.room.selfId}
              gpsOnly={model.room.selfId !== null && model.room.locationMode === "gps"}
              emptyHint={phone ? "" : "點地圖或上方搜尋新增第一位朋友"}
              onOpenMenu={model.onOpenFriendMenu}
            />
          </section>
          {!phone && model.summaryLine && <PlacementWarning model={model} text={model.summaryLine} />}
          <SolveControls
            categories={model.categories}
            onToggleCategory={model.onToggleCategory}
            friendCount={model.friends.length}
            objective={model.objective}
            onObjective={model.onObjective}
            routing={model.routing}
            onRouting={model.onRouting}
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
            canShowResult={canShowResult}
            onShowResult={model.onShowResult}
          />
          {model.routing !== "distance" && model.onDepartureHour && model.onDayTypeOverride && (
            <TrafficCurve
              departureHour={model.departureHour ?? 12}
              onDepartureHour={model.onDepartureHour}
              dayTypeOverride={model.dayTypeOverride ?? "auto"}
              onDayTypeOverride={model.onDayTypeOverride}
            />
          )}
        </>
      )}
      {!phone && model.error && (
        <div className="status-rail status-rail--error" aria-live="polite">
          <p className="error" role="alert">
            {model.error}
          </p>
          {!model.isFixed && model.categories.length > 0 && model.error.includes("這幾類沒有") && (
            <button
              type="button"
              className="link status-rail--error__action"
              onClick={() => model.onApplyCategories([])}
            >
              清除類別，只找中間路口
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function conditionSummaryText(model: ChromeModel): string {
  const placedCount = model.friends.filter(friendPlaced).length;
  if (model.isFixed) {
    return `${placedCount} 人出發 · 到指定地點`;
  }
  const categoryLabels = model.categories
    .map((id) => SHOP_CATEGORIES.find((c) => c.id === id)?.label)
    .filter((label): label is NonNullable<typeof label> => Boolean(label));
  const parts = [
    `${placedCount} 位朋友`,
    ...(placedCount >= 3 ? [OBJECTIVE_LABEL[model.objective]] : []),
    ...(categoryLabels.length > 0 ? [categoryLabels.join("/")] : []),
  ];
  return parts.join(" · ");
}

export function ResultSummaryBar({ model }: { model: ChromeModel }) {
  return (
    <div className="result-summary-bar">
      <span className="result-summary-bar__text">{conditionSummaryText(model)}</span>
      <button type="button" className="result-summary-bar__edit" onClick={model.onEditConditions}>
        編輯
      </button>
    </div>
  );
}

function categoriesKey(ids: readonly ShopCategoryId[]): string {
  return [...ids].sort().join(",");
}

function resetNearestScrollTop(el: HTMLElement | null) {
  const scroller = el?.closest(".chrome-scroll");
  if (scroller instanceof HTMLElement) scroller.scrollTop = 0;
}

function ResultNearbySection({ model }: { model: ChromeModel }) {
  const sectionRef = useRef<HTMLElement>(null);
  const committedKey = categoriesKey(model.categories);
  const draft = model.categoryDraft ?? model.categories;
  const isDirty = categoriesKey(draft) !== committedKey;

  useEffect(() => {
    resetNearestScrollTop(sectionRef.current);
  }, [committedKey]);

  if (!model.shownResult) return null;
  const shops = model.shownResult.shops ?? [];
  const toggleDraft = (id: ShopCategoryId) => {
    const next = draft.includes(id) ? draft.filter((item) => item !== id) : [...draft, id];
    model.onDraftCategories(categoriesKey(next) === committedKey ? null : next);
  };
  const isClearAction = isDirty && draft.length === 0;
  const applyLabel = isClearAction
    ? "清除類別"
    : model.categories.length === 0
      ? `找附近的店（${draft.length}）`
      : `套用（${draft.length}）`;

  const promptText = isDirty
    ? draft.length === 0
      ? "已取消全部類別，確認後回到純集合點"
      : `已暫選 ${draft.length} 個類別，按下方確認`
    : shops.length > 0
      ? "篩選附近店家"
      : model.categories.length > 0
        ? "附近找不到符合所選類別的店家，試試換個類別或移動位置。"
        : "選類別可以找附近的店";

  const showMeta = !isDirty && (shops.length > 0 || model.categories.length === 0);
  const metaText = shops.length > 0 ? "可複選" : model.categories.length === 0 ? "可複選" : "";

  const actionBar = isDirty ? (
    <div className="result-nearby__actions">
      <button
        type="button"
        className={`result-nearby__apply${isClearAction ? " result-nearby__apply--clear" : ""}`}
        disabled={!model.canSolve || model.solving}
        onClick={() => {
          model.onApplyCategories(draft);
          resetNearestScrollTop(sectionRef.current);
        }}
      >
        {applyLabel}
      </button>
      <button
        type="button"
        className="link result-nearby__cancel"
        onClick={() => {
          model.onDraftCategories(null);
          resetNearestScrollTop(sectionRef.current);
        }}
      >
        取消
      </button>
    </div>
  ) : null;

  return (
    <section
      ref={sectionRef}
      className={`result-nearby${isDirty ? " is-dirty" : ""}`}
      aria-label="找附近的店"
    >
      <div className="result-nearby__picker">
        <div className="section-header">
          <p className="result-nearby__prompt">{promptText}</p>
          {showMeta && metaText && <span className="section-header__meta">{metaText}</span>}
        </div>
        <ShopCategories categories={draft} onToggleCategory={toggleDraft} />
        {actionBar}
      </div>
      {shops.length > 0 && (
        <div className={`result-nearby__list${isDirty ? " is-stale-draft" : ""}`}>
          <ShopList
            shops={shops}
            selectedId={model.selectedShopId}
            objective={model.objective}
            friendColors={Object.fromEntries(model.shownResult.friends.map((f) => [f.friend_id, f.color]))}
            onSelect={model.onSelectShop}
          />
        </div>
      )}
    </section>
  );
}

export function ResultView({ model, phone = false }: { model: ChromeModel; phone?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  useScrollTopOnAlert(model, root);

  if (!model.run || !model.shownResult) return null;
  const showResult = model.finished || Boolean(model.run.keepResultVisible);
  const resolvedDestName = model.shownResult.meeting.name?.trim() || destinationName(model.destination);

  return (
    <div id="mode-panel" className="view-result" role="tabpanel" aria-labelledby={`mode-tab-${model.mode}`} ref={root}>
      {!phone && (
        <div className="sheet-lead">
          <RoomLeadAlerts model={model} />
          {model.summaryLine && <PlacementWarning model={model} text={model.summaryLine} />}
          <StaleBar model={model} />
          {model.error && (
            <p className="error" role="alert">
              {model.error}
            </p>
          )}
          {model.notice && (
            <p className="warn" role="alert">
              {model.notice}
            </p>
          )}
          <SolveWait model={model} />
        </div>
      )}
      <UndoToast model={model} />
      {phone && model.sheetSize !== "half" && <ResultSummaryBar model={model} />}
      <div ref={model.resultRef} className="result-anchor">
        {showResult ? (
          <ResultPanel
            result={model.shownResult}
            title={model.isFixed ? "目的地" : "集合點"}
            objective={model.isFixed ? undefined : model.objective}
            compareText={model.isFixed ? null : model.compareText}
            ownFriendId={model.isFixed ? null : model.room.selfId}
            highlightedFriendId={model.highlightedFriendId ?? null}
            onHighlightFriend={model.onHighlightFriend}
          />
        ) : (
          <p className="hint">
            {model.isFixed
              ? `正在播放搜尋動畫（目的地：${resolvedDestName}），播完後會畫出每個人的路線。`
              : model.categories.length > 0
                ? "搜尋動畫播完後會列出折衷推薦的店，點一家就畫出路線。"
                : "搜尋動畫播完後會標出集合點和每個人的路線。"}
          </p>
        )}
      </div>
      {!model.isFixed && showResult && <ResultNearbySection model={model} />}
      {showResult && <ResultNotes result={model.shownResult} />}
      {model.animationError && (
        <p className="error" role="alert">
          {model.animationError}
        </p>
      )}
      {model.slowNote && <p className="hint">這台裝置畫搜尋動畫太慢，已直接顯示結果。</p>}
      <div className="result-bottom-links">
        {!model.animated && (
          model.shownResult.friends.length > 10 ? (
            <span className="result-bottom-links__note muted">人數超過 10 位時暫不播放全體擴散動畫</span>
          ) : (
            <>
              <button
                type="button"
                className="link result-bottom-links__anim"
                onClick={model.onLoadAnimation}
                disabled={model.animationLoading !== null}
              >
                {model.animationLoading === null
                  ? "播放搜尋動畫"
                  : `正在準備動畫… ${Math.round(model.animationLoading)}%`}
              </button>
              <span className="result-bottom-links__sep" aria-hidden>
                |
              </span>
            </>
          )
        )}
        <AlgoBlock model={model} />
      </div>
    </div>
  );
}

export function Footnote({ model }: { model: ChromeModel }) {
  if (!model.graphText) return null;
  const isLoadedSummary = model.graphText.includes("個路口");
  const latest = CHANGELOG[0];
  return (
    <div className="chrome-meta-footer-wrap">
      {model.hasUnreadUpdate && latest && (
        <div className="update-notice" role="status">
          <button type="button" className="update-notice__link" onClick={model.onOpenChangelog}>
            <span className="update-notice__dot" aria-hidden />
            <span>
              v{APP_VERSION} 更新：{latest.headline}
            </span>
          </button>
          <button
            type="button"
            className="update-notice__dismiss"
            aria-label="關閉更新提示"
            onClick={model.onDismissUpdate}
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      )}
      <p className="chrome-meta-footer" title={isLoadedSummary ? model.graphText : undefined}>
        {isLoadedSummary
          ? model.shownResult && hasRealDuration(model.shownResult)
            ? "時間依道路等級與平均車速估算（含停等），未含即時路況"
            : model.shownResult && hasScooterFriend(model.shownResult)
              ? "時間以平均時速粗估（汽車 40 / 機車 30 公里），未含即時路況"
              : "時間以平均時速 40 公里粗估，未含即時路況"
          : model.graphText}
      </p>
      <p className="chrome-meta-author">
        由{" "}
        <a
          href="https://tommypan.com/?utm_source=yuenajian&utm_medium=footer"
          target="_blank"
          rel="noopener"
        >
          Tommy Pan ↗
        </a>{" "}
        製作
      </p>
    </div>
  );
}
