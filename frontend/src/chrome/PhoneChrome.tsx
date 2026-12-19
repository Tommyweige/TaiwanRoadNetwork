import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Check, ChevronDown, Ellipsis, Navigation, Share } from "lucide-react";
import { destinationName } from "../components/destination";
import { markDismissTap } from "../map/dismissGuard";
import { motionDuration } from "../map/motion";
import { selectedPointLabel } from "../map/pointLabel";
import type { SheetAction, SheetSize } from "../components/sheet";
import { resultSummary } from "./resultSummary";
import type { ChromeModel } from "./model";
import {
  AlgoBlock,
  Footnote,
  Lead,
  ModeBody,
  ModeSegments,
  PlaybackBlock,
  PrimaryAction,
  ResultBlock,
  RoomBlock,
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

/** Shares the place with the system sheet, or copies the link where there is none. */
async function sharePlace(title: string, text: string, url: string): Promise<"shared" | "copied" | "failed"> {
  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "failed";
    }
  }
  try {
    await navigator.clipboard.writeText(`${text}\n${url}`);
    return "copied";
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = `${text}\n${url}`;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok ? "copied" : "failed";
    } catch {
      return "failed";
    }
  }
}

/** 導航 and 分享 on the result card, so the place is one tap away without hunting for it on the map. */
function ResultActions({ title, who, href }: { title: string; who: string; href: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <div className="chrome-result__actions">
      <a className="link-button" href={href} target="_blank" rel="noopener noreferrer">
        <Navigation size={18} aria-hidden />
        導航
      </a>
      <button
        type="button"
        className="link"
        onClick={() => {
          void sharePlace(title, who ? `${title}（${who}）` : title, href).then((outcome) => {
            if (outcome === "copied") setCopied(true);
          });
        }}
      >
        {copied ? <Check size={18} aria-hidden /> : <Share size={18} aria-hidden />}
        {copied ? "已複製" : "分享"}
      </button>
      {copied && (
        <span className="chrome-result__copied" role="status">
          已複製連結
        </span>
      )}
    </div>
  );
}

function ResultSummary({ model }: { model: ChromeModel }) {
  const [open, setOpen] = useState(false);
  const runId = model.run?.result.run_id ?? null;
  useEffect(() => {
    setOpen(false);
  }, [runId]);

  if (!model.run || !model.shownResult) return null;
  if (!model.finished && !model.run.keepResultVisible) return <ResultBlock model={model} />;

  const parts = resultSummary({
    kind: model.isFixed ? "fixed" : "meeting",
    result: model.shownResult,
    destinationName: destinationName(model.destination),
  });

  return (
    <div ref={model.resultRef} className={open ? "chrome-result is-open" : "chrome-result"}>
      <button type="button" className="chrome-summary" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span className="chrome-summary__title">{parts.title}</span>
        {parts.who && (
          <span className="chrome-summary__who">
            {parts.who.split("、").map((segment, i, all) => (
              <span key={i} className="chrome-summary__item">
                {segment}
                {i < all.length - 1 ? "、" : ""}
              </span>
            ))}
          </span>
        )}
        {parts.time && <span className="chrome-summary__time">{parts.time}</span>}
        <ChevronDown size={18} aria-hidden className="chrome-result__chevron" />
      </button>
      <ResultActions title={parts.title} who={parts.who} href={selectedPointLabel(model.shownResult.meeting).href} />
      <div
        className="chrome-result__full"
        aria-hidden={open ? undefined : true}
        ref={(el) => {
          if (!el) return;
          if (open) el.removeAttribute("inert");
          else el.setAttribute("inert", "");
        }}
      >
        <div>
          <ResultBlock model={model} attachRef={false} />
          <AlgoBlock model={model} />
        </div>
      </div>
    </div>
  );
}

function MapMenu({ onHost }: { onHost: (el: HTMLElement | null) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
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
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  return (
    <div ref={root} className="chrome-more">
      <button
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

/** Phone chrome: a search capsule on top, and one sheet with the mode switch, the next step and the main button. */
export default function PhoneChrome({
  model,
  onControlsHost,
}: {
  model: ChromeModel;
  onControlsHost: (el: HTMLElement | null) => void;
}) {
  const showResult = model.run !== null && model.shownResult !== null;
  const cardRef = useRef<HTMLElement>(null);
  const prevHeightRef = useRef<number | null>(null);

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
        </div>
        <div className="chrome-scroll">
          {showResult && <ResultSummary model={model} />}
          <Lead model={model} phone />
          <div className="sheet-body">
            <ModeBody model={model} phone />
            <PlaybackBlock model={model} />
            <Footnote model={model} />
            <RoomBlock model={model} />
          </div>
        </div>
        <PrimaryAction model={model} />
      </section>
    </>
  );
}
