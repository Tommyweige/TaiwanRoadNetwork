import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { ChevronDown, ChevronUp, Ellipsis, Users } from "lucide-react";
import RoomPanel from "../components/RoomPanel";
import { markDismissTap } from "../map/dismissGuard";
import { motionDuration } from "../map/motion";
import type { SheetAction, SheetSize } from "../components/sheet";
import type { ChromeModel } from "./model";
import {
  EditView,
  Footnote,
  ModeSegments,
  PhoneTopNotices,
  PrimaryAction,
  ResultView,
  SearchBlock,
  StatusRail,
} from "./sections";
import "./chrome.css";

/** Releases that moved less than this many px count as a tap. */
const TAP_SLOP_PX = 6;

function Grabber({ size, onSheet }: { size: SheetSize; onSheet: (action: SheetAction) => void }) {
  const startY = useRef<number | null>(null);
  const handledByPointer = useRef(false);

  function onPointerDown(e: PointerEvent<HTMLButtonElement>) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    startY.current = e.clientY;
    handledByPointer.current = false;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }

  function onPointerMove(e: PointerEvent<HTMLButtonElement>) {
    if (startY.current !== null) e.preventDefault();
  }

  function finish(e: PointerEvent<HTMLButtonElement>) {
    if (startY.current === null) return;
    const dy = e.clientY - startY.current;
    startY.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    handledByPointer.current = true;
    onSheet(Math.abs(dy) < TAP_SLOP_PX ? { type: "tap" } : { type: "drag", dy });
  }

  function onPointerCancel(e: PointerEvent<HTMLButtonElement>) {
    startY.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  }

  function onClick() {
    if (handledByPointer.current) {
      handledByPointer.current = false;
      return;
    }
    onSheet({ type: "tap" });
  }

  return (
    <button
      type="button"
      className="chrome-grabber"
      aria-label="調整面板高度"
      aria-expanded={size === "expanded"}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={onPointerCancel}
      onClick={onClick}
    >
      <span className="chrome-grabber__pill" aria-hidden />
    </button>
  );
}

function MapMenu({ onHost }: { onHost: (el: HTMLElement | null) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const host = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    onHost(host.current);
    return () => onHost(null);
  }, [onHost]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: Event) => {
      if (root.current?.contains(event.target as Node)) return;
      markDismissTap();
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={root} className="chrome-more">
      <button
        ref={buttonRef}
        type="button"
        className="chrome-more__button"
        aria-label="更多"
        title="更多"
        aria-expanded={open}
        aria-controls="phone-map-menu"
        onClick={() => setOpen((value) => !value)}
      >
        <Ellipsis size={22} aria-hidden />
      </button>
      <div id="phone-map-menu" className="chrome-more__panel" hidden={!open} ref={host} />
    </div>
  );
}

/** Phone chrome: a search capsule on top, and one sheet with the mode switch, two-phase views, and the main button. */
export default function PhoneChrome({
  model,
  onControlsHost,
}: {
  model: ChromeModel;
  onControlsHost: (el: HTMLElement | null) => void;
}) {
  const cardRef = useRef<HTMLElement>(null);
  const prevHeightRef = useRef<number | null>(null);
  const roomToggleRef = useRef<HTMLButtonElement>(null);
  const showRoomButton = model.mode === "meeting";
  const inRoom = model.room.selfId !== null && model.room.code !== null;
  const showRoomSheet = showRoomButton && model.roomOpen;

  // FLIP slide via GPU-composited transform instead of transitioning CSS height (avoids ~60 layouts per toggle).
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const nextHeight = el.getBoundingClientRect().height;
    const prevHeight = prevHeightRef.current;
    prevHeightRef.current = nextHeight;
    if (prevHeight === null || Math.abs(nextHeight - prevHeight) < 2) return;
    const ms = motionDuration(220);
    if (ms <= 0 || typeof el.animate !== "function") return;
    const dy = nextHeight - prevHeight;
    el.animate([{ transform: `translate3d(0, ${dy}px, 0)` }, { transform: "translate3d(0, 0, 0)" }], {
      duration: ms,
      easing: "cubic-bezier(0.32, 0.72, 0, 1)",
    });
  }, [model.sheetSize]);

  useEffect(() => {
    if (!showRoomSheet) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      model.onRoomOpenChange(false);
      roomToggleRef.current?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [showRoomSheet, model]);

  return (
    <>
      <div className="chrome-capsule chrome-glass" role="group" aria-label="搜尋">
        <SearchBlock model={model} status={false} />
        <MapMenu onHost={onControlsHost} />
        <StatusRail model={model} className="status-toast" />
      </div>
      <section
        ref={cardRef}
        className="chrome-card chrome-glass chrome-glass--readable"
        data-size={model.sheetSize}
        aria-label="控制面板"
      >
        <Grabber size={model.sheetSize} onSheet={model.onSheet} />
        <div className="sheet-header">
          <ModeSegments model={model} />
          {showRoomButton && (
            <button
              ref={roomToggleRef}
              type="button"
              className={inRoom ? "sheet-room-trigger is-in-room" : "sheet-room-trigger"}
              aria-expanded={model.roomOpen}
              onClick={() => model.onRoomOpenChange(!model.roomOpen)}
            >
              <Users size={15} aria-hidden />
              <span>{inRoom ? `${model.room.code} · ${model.roomMembers}人` : "房間"}</span>
            </button>
          )}
          <button
            type="button"
            className="sheet-collapse-btn"
            aria-label={model.sheetSize === "collapsed" ? "展開控制面板" : "收合控制面板"}
            aria-expanded={model.sheetSize !== "collapsed"}
            onClick={() =>
              model.onSheet(
                model.sheetSize === "collapsed"
                  ? { type: "set", size: model.view === "result" ? "half" : "expanded" }
                  : { type: "set", size: "collapsed" },
              )
            }
          >
            {model.sheetSize === "collapsed" ? <ChevronUp size={18} aria-hidden /> : <ChevronDown size={18} aria-hidden />}
          </button>
        </div>
        <div className="chrome-scroll">
          <PhoneTopNotices model={model} />
          <div className="sheet-body">
            {model.view === "result" ? <ResultView model={model} phone /> : <EditView model={model} phone />}
            <Footnote model={model} />
          </div>
        </div>
        <PrimaryAction model={model} />
      </section>
      {showRoomSheet && (
        <>
          <div
            className="room-sheet-backdrop"
            aria-hidden="true"
            onClick={() => {
              model.onRoomOpenChange(false);
              roomToggleRef.current?.focus();
            }}
          />
          <div className="room-sheet-dialog" role="dialog" aria-modal="true" aria-label="房間">
            <RoomPanel
              room={model.room}
              embedded
              onClose={() => {
                model.onRoomOpenChange(false);
                roomToggleRef.current?.focus();
              }}
            />
          </div>
        </>
      )}
    </>
  );
}
