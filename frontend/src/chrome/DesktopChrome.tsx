import { useRef } from "react";
import { PanelRightClose, PanelRightOpen, Users } from "lucide-react";
import RoomPanel from "../components/RoomPanel";
import { rankFriends, travelTimeText } from "../components/resultView";
import BrandMark from "./BrandMark";
import type { ChromeModel } from "./model";
import { EditView, Footnote, ModeSegments, PlaybackBlock, ResultSummaryBar, ResultView, SearchBlock } from "./sections";
import { activeResultSummary, canShowPlayback, hasReadyResult, isInRoom, useRoomDialogDismiss } from "./sharedShell";
import "./chrome.css";

/** Desktop chrome: a floating toolbar for mode and search, and a right inspector for the rest. */
export default function DesktopChrome({
  model,
  open,
  onToggle,
}: {
  model: ChromeModel;
  open: boolean;
  onToggle: () => void;
}) {
  const roomToggleRef = useRef<HTMLButtonElement>(null);
  const roomPopoverRef = useRef<HTMLDivElement>(null);
  const { view, friends, solve, result, room } = model;
  const showRoomButton = view.mode === "meeting";
  const inRoom = isInRoom(room);
  const showRoomPopover = open && showRoomButton && room.open;

  useRoomDialogDismiss({
    open: showRoomPopover,
    onClose: () => room.onOpenChange(false),
    toggleRef: roomToggleRef,
    popoverRef: roomPopoverRef,
  });

  const resultReady = view.panel === "result" && hasReadyResult(result);
  const collapsedSummary = !open && resultReady ? activeResultSummary(model) : null;

  return (
    <>
      <div
        className={
          open
            ? "chrome-toolbar chrome-glass chrome-glass--thin"
            : "chrome-toolbar chrome-glass chrome-glass--thin is-panel-collapsed"
        }
        data-panel-open={open ? "true" : "false"}
        role="toolbar"
        aria-label="工具列"
      >
        <span className="chrome-brand">
          <BrandMark size={20} />
          <span>約哪見</span>
        </span>
        <ModeSegments model={model} />
        <SearchBlock model={model} />
        {/* The panel is folded away: its warning or error still has to be readable. */}
        {!open && (friends.summaryLine || solve.error) && (
          <p className="warn chrome-collapsed-alert" role="alert">
            {friends.summaryLine ?? solve.error}
          </p>
        )}
      </div>
      {!open && (
        <button
          type="button"
          className="chrome-panel-reopen chrome-glass"
          aria-label="展開控制面板"
          title="展開控制面板"
          aria-expanded={false}
          onClick={onToggle}
        >
          {collapsedSummary && result.shown && (
            <span className="chrome-panel-reopen__summary">
              {collapsedSummary.title} · 最遠{" "}
              {travelTimeText(
                result.shown.max_duration_s,
                result.shown.max_distance_m,
                rankFriends(result.shown).at(-1)?.mode,
              ).replace(/^約\s*/, "")}
            </span>
          )}
          <PanelRightOpen size={18} aria-hidden />
        </button>
      )}
      {open ? (
        <aside id="desktop-inspector" className="chrome-inspector chrome-glass chrome-glass--readable" aria-label="控制面板">
          <div className="chrome-panel-header">
            {showRoomButton ? (
              <button
                ref={roomToggleRef}
                type="button"
                className={inRoom ? "chrome-room-trigger is-in-room" : "chrome-room-trigger"}
                aria-expanded={room.open}
                aria-controls="desktop-room-popover"
                onClick={() => room.onOpenChange(!room.open)}
              >
                <Users size={16} aria-hidden />
                <span>{inRoom ? `房間 ${room.panel.code} · ${room.members} 人` : "房間"}</span>
              </button>
            ) : (
              <span className="chrome-panel-header__title">到指定地點</span>
            )}
            <button
              type="button"
              className="chrome-inspector__toggle"
              aria-label="收合控制面板"
              title="收合控制面板"
              aria-expanded={true}
              aria-controls="desktop-inspector"
              onClick={onToggle}
            >
              <PanelRightClose size={18} aria-hidden />
            </button>
          </div>
          {resultReady && (
            <div className="chrome-panel-sticky-bar">
              <ResultSummaryBar model={model} />
            </div>
          )}
          <div className="chrome-scroll">
            {view.panel === "result" ? <ResultView model={model} /> : <EditView model={model} />}
            <Footnote model={model} />
          </div>
          {canShowPlayback(model) && (
            <div className="chrome-inspector__footer">
              <PlaybackBlock model={model} />
            </div>
          )}
        </aside>
      ) : null}
      {showRoomPopover && (
        <div id="desktop-room-popover" ref={roomPopoverRef} className="room-popover" role="dialog" aria-label="房間">
          <RoomPanel room={room.panel} embedded onClose={() => room.onOpenChange(false)} />
        </div>
      )}
    </>
  );
}
