import { useEffect, useRef, useState, type PointerEvent } from "react";
import { ChevronDown, Flag, Route, Users } from "lucide-react";
import { CoachTarget, TeachingEntry } from "../coach/Teaching";
import { destinationName } from "../components/destination";
import type { SheetAction, SheetSize } from "../components/sheet";
import { resultSummary } from "./resultSummary";
import type { ChromeModel } from "./model";
import { AlgoBlock, Footnote, ModeBody, PlaybackBlock, ResultBlock, SearchBlock, StaleBar } from "./sections";
import "./chrome.css";

/** Releases that moved less than this many px count as a tap. */
const TAP_SLOP_PX = 6;

const TABS: { value: ChromeModel["mode"]; label: string; Icon: typeof Users }[] = [
  { value: "meeting", label: "找集合點", Icon: Users },
  { value: "route", label: "A→B 路線", Icon: Route },
  { value: "fixed", label: "到指定地點", Icon: Flag },
];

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
      aria-expanded={size !== "collapsed"}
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

function ResultSummary({ model }: { model: ChromeModel }) {
  const [open, setOpen] = useState(false);
  const runId = model.run?.result.run_id ?? null;
  useEffect(() => {
    setOpen(false);
  }, [runId]);

  if (!model.run || !model.shownResult) return null;
  if (!model.finished || (model.isRoute && !model.routeResult)) return <ResultBlock model={model} />;

  const parts = resultSummary({
    kind: model.isRoute ? "route" : model.isFixed ? "fixed" : "meeting",
    result: model.shownResult,
    route: model.routeResult,
    destinationName: destinationName(model.destination),
  });

  return (
    <div ref={model.resultRef} className={open ? "chrome-result is-open" : "chrome-result"}>
      <CoachTarget id="result">
        <button type="button" className="chrome-summary" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          <span className="chrome-summary__title">{parts.title}</span>
          {parts.who && <span className="chrome-summary__who">{parts.who}</span>}
          {parts.time && <span className="chrome-summary__time">{parts.time}</span>}
          <ChevronDown size={18} aria-hidden className="chrome-result__chevron" />
        </button>
      </CoachTarget>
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

function LayersSlot({ onHost }: { onHost: (el: HTMLElement | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    onHost(ref.current);
    return () => onHost(null);
  }, [onHost]);
  return <div ref={ref} className="chrome-capsule__layers" />;
}

function TabBar({ model }: { model: ChromeModel }) {
  return (
    <div className="chrome-tabs chrome-glass chrome-glass--thin" role="tablist" aria-label="模式">
      {TABS.map((tab) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={model.mode === tab.value}
          className={model.mode === tab.value ? "is-selected" : undefined}
          onClick={() => model.onMode(tab.value)}
        >
          <tab.Icon size={20} aria-hidden />
          <span>{tab.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Phone chrome: search capsule, a card with a grabber, and a bottom tab bar. */
export default function PhoneChrome({
  model,
  onLayersHost,
}: {
  model: ChromeModel;
  onLayersHost: (el: HTMLElement | null) => void;
}) {
  return (
    <>
      <div className="chrome-capsule chrome-glass chrome-glass--thin" role="group" aria-label="搜尋">
        <CoachTarget id="search">
          <SearchBlock model={model} />
        </CoachTarget>
        <LayersSlot onHost={onLayersHost} />
        <TeachingEntry />
      </div>
      <section className="chrome-card chrome-glass chrome-glass--readable" data-size={model.sheetSize} aria-label="控制面板">
        <CoachTarget id="sheet">
          <Grabber size={model.sheetSize} onSheet={model.onSheet} />
        </CoachTarget>
        <div className="chrome-scroll">
          {model.run && model.shownResult ? <ResultSummary model={model} /> : <p className="chrome-card__status">{model.summary}</p>}
          <StaleBar model={model} />
          <ModeBody model={model} />
          <PlaybackBlock model={model} />
          <Footnote model={model} />
        </div>
      </section>
      <CoachTarget id="mode">
        <TabBar model={model} />
      </CoachTarget>
    </>
  );
}
