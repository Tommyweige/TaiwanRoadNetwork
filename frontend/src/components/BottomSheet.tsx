import { useRef } from "react";
import type { PointerEvent, ReactNode } from "react";
import type { SheetAction, SheetSize } from "./sheet";

/** Releases that moved less than this many px count as a tap. */
const TAP_SLOP_PX = 6;

const CSS = `
.bottom-sheet {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  height: calc(72px + env(safe-area-inset-bottom, 0px));
  padding-bottom: env(safe-area-inset-bottom, 0px);
  background: rgba(14, 16, 24, 0.92);
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  border-radius: 16px 16px 0 0;
  box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.35);
  color: #e8eaf2;
  overflow: hidden;
  transition: height 240ms cubic-bezier(0.2, 0.8, 0.2, 1);
}
.bottom-sheet[data-size="half"] {
  height: calc(45vh + env(safe-area-inset-bottom, 0px));
}
.bottom-sheet[data-size="expanded"] {
  height: calc(85vh + env(safe-area-inset-bottom, 0px));
}
.bottom-sheet__handle {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 44px;
  height: 44px;
  padding: 0;
  margin: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: grab;
  touch-action: none;
  -webkit-tap-highlight-color: transparent;
}
.bottom-sheet__handle:active { cursor: grabbing; }
.bottom-sheet__handle:focus-visible {
  outline: 2px solid rgba(255, 255, 255, 0.6);
  outline-offset: -4px;
  border-radius: 12px;
}
.bottom-sheet__grip {
  width: 40px;
  height: 5px;
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.35);
}
.bottom-sheet__summary {
  flex: none;
  height: 28px;
  line-height: 28px;
  padding: 0 16px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 14px;
}
.bottom-sheet__content {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  padding: 8px 16px 16px;
}
.bottom-sheet[data-size="collapsed"] .bottom-sheet__content {
  visibility: hidden;
}
@media (prefers-reduced-motion: reduce) {
  .bottom-sheet { transition: none; }
}
`;

export interface BottomSheetProps {
  size: SheetSize;
  onAction(a: SheetAction): void;
  summary: ReactNode;
  children: ReactNode;
}

export default function BottomSheet({ size, onAction, summary, children }: BottomSheetProps) {
  // Start Y of the active drag; null when no pointer is down on the handle.
  const startY = useRef<number | null>(null);
  // Set when a pointer gesture already dispatched, so the follow-up click is ignored.
  const handledByPointer = useRef(false);

  function onPointerDown(e: PointerEvent<HTMLButtonElement>) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    startY.current = e.clientY;
    handledByPointer.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: PointerEvent<HTMLButtonElement>) {
    // Tracking only; the drag is resolved on release with the total dy.
    if (startY.current !== null) e.preventDefault();
  }

  function finish(e: PointerEvent<HTMLButtonElement>) {
    if (startY.current === null) return;
    const dy = e.clientY - startY.current;
    startY.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    handledByPointer.current = true;
    onAction(Math.abs(dy) < TAP_SLOP_PX ? { type: "tap" } : { type: "drag", dy });
  }

  function onPointerCancel(e: PointerEvent<HTMLButtonElement>) {
    startY.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }

  function onClick() {
    // Pointer release already dispatched; keyboard activation (Enter/Space) lands here.
    if (handledByPointer.current) {
      handledByPointer.current = false;
      return;
    }
    onAction({ type: "tap" });
  }

  const collapsed = size === "collapsed";

  return (
    <section className="bottom-sheet" data-size={size}>
      <style>{CSS}</style>
      <button
        type="button"
        className="bottom-sheet__handle"
        aria-label="展開或收合面板"
        aria-expanded={!collapsed}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={onPointerCancel}
        onClick={onClick}
      >
        <span className="bottom-sheet__grip" aria-hidden />
      </button>
      <div className="bottom-sheet__summary">{summary}</div>
      <div className="bottom-sheet__content" aria-hidden={collapsed}>
        {children}
      </div>
    </section>
  );
}
