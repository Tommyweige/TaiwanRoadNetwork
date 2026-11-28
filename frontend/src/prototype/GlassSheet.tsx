import { useRef, type PointerEvent, type ReactNode } from "react";
import type { SheetAction, SheetSize } from "../components/sheet";

const TAP_SLOP_PX = 6;

/** Existing 3-detent sheet, restyled as glass. Drag maths match the production sheet. */
export default function GlassSheet({
  size,
  onAction,
  summary,
  children,
}: {
  size: SheetSize;
  onAction: (action: SheetAction) => void;
  summary: ReactNode;
  children: ReactNode;
}) {
  const startY = useRef<number | null>(null);
  const handledByPointer = useRef(false);
  const collapsed = size === "collapsed";

  function onPointerDown(e: PointerEvent<HTMLButtonElement>) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    startY.current = e.clientY;
    handledByPointer.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: PointerEvent<HTMLButtonElement>) {
    if (startY.current !== null) e.preventDefault();
  }

  function finish(e: PointerEvent<HTMLButtonElement>) {
    if (startY.current === null) return;
    const dy = e.clientY - startY.current;
    startY.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    handledByPointer.current = true;
    onAction(Math.abs(dy) < TAP_SLOP_PX ? { type: "tap" } : { type: "drag", dy });
  }

  function onPointerCancel(e: PointerEvent<HTMLButtonElement>) {
    startY.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  }

  function onClick() {
    if (handledByPointer.current) {
      handledByPointer.current = false;
      return;
    }
    onAction({ type: "tap" });
  }

  return (
    <section className="proto-a-sheet proto-glass proto-spring" data-size={size}>
      <button
        type="button"
        className="proto-grabber"
        aria-label="展開或收合面板"
        aria-expanded={!collapsed}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={onPointerCancel}
        onClick={onClick}
      >
        <span className="proto-grabber__pill" aria-hidden />
      </button>
      {collapsed && <p className="proto-a-summary">{summary}</p>}
      <div className="proto-a-sheet__body" hidden={collapsed}>
        {children}
      </div>
    </section>
  );
}
