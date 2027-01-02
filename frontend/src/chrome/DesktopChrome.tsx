import { useEffect, useRef } from "react";
import { PanelRightClose, PanelRightOpen, Users } from "lucide-react";
import RoomPanel from "../components/RoomPanel";
import { destinationName } from "../components/destination";
import { rankFriends, travelTimeText } from "../components/resultView";
import BrandMark from "./BrandMark";
import type { ChromeModel } from "./model";
import { resultSummary } from "./resultSummary";
import { EditView, Footnote, ModeSegments, PlaybackBlock, ResultSummaryBar, ResultView, SearchBlock } from "./sections";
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
  const showRoomButton = model.mode === "meeting";
  const inRoom = model.room.selfId !== null && model.room.code !== null;
  const showRoomPopover = open && showRoomButton && model.roomOpen;

  useEffect(() => {
    if (!showRoomPopover) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (roomPopoverRef.current?.contains(target)) return;
      if (roomToggleRef.current?.contains(target)) return;
      model.onRoomOpenChange(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      model.onRoomOpenChange(false);
      roomToggleRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [showRoomPopover, model]);

  const showFooterPlayback =
    model.view === "result" && model.run !== null && model.shownResult !== null && model.animated === true;

  const collapsedSummary =
    !open && model.view === "result" && model.run !== null && model.shownResult !== null
      ? resultSummary({
          kind: model.isFixed ? "fixed" : "meeting",
          result: model.shownResult,
          destinationName: model.shownResult.meeting.name?.trim() || destinationName(model.destination),
        })
      : null;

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
        {!open && (model.summaryLine || model.error) && (
          <p className="warn chrome-collapsed-alert" role="alert">
            {model.summaryLine ?? model.error}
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
          {collapsedSummary && model.shownResult && (
            <span className="chrome-panel-reopen__summary">
              {collapsedSummary.title} · 最遠{" "}
              {travelTimeText(
                model.shownResult.max_duration_s,
                model.shownResult.max_distance_m,
                rankFriends(model.shownResult).at(-1)?.mode,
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
                aria-expanded={model.roomOpen}
                aria-controls="desktop-room-popover"
                onClick={() => model.onRoomOpenChange(!model.roomOpen)}
              >
                <Users size={16} aria-hidden />
                <span>{inRoom ? `房間 ${model.room.code} · ${model.roomMembers} 人` : "房間"}</span>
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
          {model.view === "result" && model.run !== null && model.shownResult !== null && (
            <div className="chrome-panel-sticky-bar">
              <ResultSummaryBar model={model} />
            </div>
          )}
          <div className="chrome-scroll">
            {model.view === "result" ? <ResultView model={model} /> : <EditView model={model} />}
            <Footnote model={model} />
          </div>
          {showFooterPlayback && (
            <div className="chrome-inspector__footer">
              <PlaybackBlock model={model} />
            </div>
          )}
        </aside>
      ) : null}
      {showRoomPopover && (
        <div id="desktop-room-popover" ref={roomPopoverRef} className="room-popover" role="dialog" aria-label="房間">
          <RoomPanel room={model.room} embedded onClose={() => model.onRoomOpenChange(false)} />
        </div>
      )}
    </>
  );
}
