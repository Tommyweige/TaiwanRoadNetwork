import { useEffect, useRef, type RefObject } from "react";
import { destinationName } from "../components/destination";
import type { ChromeModel, ChromeResultModel, ChromeRoomModel } from "./model";
import { resultSummary, type ResultSummaryLine } from "./resultSummary";

/** True when this browser holds a seat in an active shared room. */
export function isInRoom(room: ChromeRoomModel): boolean {
  return room.panel.selfId !== null && room.panel.code !== null;
}

/** True when a run and its projected result object are both available. */
export function hasReadyResult(result: ChromeResultModel): boolean {
  return result.run !== null && result.shown !== null;
}

/** True when the chrome should mount the playback controls bar/dock. */
export function canShowPlayback(model: ChromeModel): boolean {
  return model.view.panel === "result" && hasReadyResult(model.result) && model.result.animated === true;
}

/** Shared summary line for collapsed desktop reopen pill and collapsed phone peek bar. */
export function activeResultSummary(model: ChromeModel): ResultSummaryLine {
  return resultSummary({
    kind: model.solve.isFixed ? "fixed" : "meeting",
    result: model.result.shown,
    destinationName: model.result.shown?.meeting.name?.trim() || destinationName(model.friends.destination),
  });
}

/**
 * Shared dismissal handling for the room popover (desktop) and room sheet dialog (phone):
 * closes on Escape and returns focus to the toggle button, and optionally closes on outside pointerdown.
 */
export function useRoomDialogDismiss({
  open,
  onClose,
  toggleRef,
  popoverRef,
}: {
  open: boolean;
  onClose: () => void;
  toggleRef: RefObject<HTMLElement>;
  popoverRef?: RefObject<HTMLElement>;
}): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!popoverRef) return;
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (toggleRef.current?.contains(target)) return;
      onCloseRef.current();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onCloseRef.current();
      toggleRef.current?.focus();
    };
    if (popoverRef) document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      if (popoverRef) document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, popoverRef, toggleRef]);
}
