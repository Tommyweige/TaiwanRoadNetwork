import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { ChevronDown, Ellipsis, Flag, Send, Users } from "lucide-react";
import { destinationName } from "../components/destination";
import type { SheetAction, SheetSize } from "../components/sheet";
import { resultSummary } from "./resultSummary";
import type { ChromeModel } from "./model";
import { ShopCategories } from "../components/SolveControls";
import { AlgoBlock, Footnote, ModeBody, PlaybackBlock, ResultBlock, RoomBlock, SearchBlock, StaleBar } from "./sections";
import "./chrome.css";

/** Releases that moved less than this many px count as a tap. */
const TAP_SLOP_PX = 6;

const TABS: { value: ChromeModel["mode"]; label: string; Icon: typeof Users }[] = [
  { value: "meeting", label: "找集合點", Icon: Users },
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

function ResultSummary({ model }: { model: ChromeModel }) {
  const [open, setOpen] = useState(false);
  const runId = model.run?.result.run_id ?? null;
  useEffect(() => {
    setOpen(false);
  }, [runId]);

  if (!model.run || !model.shownResult) return null;
  if (!model.finished) return <ResultBlock model={model} />;

  const parts = resultSummary({
    kind: model.isFixed ? "fixed" : "meeting",
    result: model.shownResult,
    destinationName: destinationName(model.destination),
  });

  return (
    <div ref={model.resultRef} className={open ? "chrome-result is-open" : "chrome-result"}>
      <button type="button" className="chrome-summary" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span className="chrome-summary__title">{parts.title}</span>
        {parts.who && <span className="chrome-summary__who">{parts.who}</span>}
        {parts.time && <span className="chrome-summary__time">{parts.time}</span>}
        <ChevronDown size={18} aria-hidden className="chrome-result__chevron" />
      </button>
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
      if (!root.current?.contains(event.target as Node)) setOpen(false);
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

function canSend(model: ChromeModel): boolean {
  if (model.solving) return false;
  return model.isFixed ? model.canFixed : model.canSolve;
}

function TabBar({ model }: { model: ChromeModel }) {
  const showCategories = !model.isFixed && model.friends.length >= 1;
  return (
    <div className="chrome-tabbar chrome-glass chrome-glass--thin">
      {showCategories && (
        <div className="chrome-tabbar__categories">
          <ShopCategories categories={model.categories} onToggleCategory={model.onToggleCategory} />
        </div>
      )}
      <div className="chrome-tabbar__row">
        <div className="chrome-tabs" role="tablist" aria-label="模式">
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
        <button
          type="button"
          className="chrome-send"
          aria-label="送出"
          title="送出"
          disabled={!canSend(model)}
          onClick={() => (model.isFixed ? model.onFixedSolve() : model.onSolve())}
        >
          <Send size={20} aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** Phone chrome: search and a … menu, a card with a grabber, and a bottom tab bar. */
export default function PhoneChrome({
  model,
  onControlsHost,
}: {
  model: ChromeModel;
  onControlsHost: (el: HTMLElement | null) => void;
}) {
  return (
    <>
      <div className="chrome-capsule chrome-glass chrome-glass--thin" role="group" aria-label="搜尋">
        <SearchBlock model={model} />
        <MapMenu onHost={onControlsHost} />
      </div>
      <section className="chrome-card chrome-glass chrome-glass--readable" data-size={model.sheetSize} aria-label="控制面板">
        <Grabber size={model.sheetSize} onSheet={model.onSheet} />
        <div className="chrome-scroll">
          {model.run && model.shownResult ? <ResultSummary model={model} /> : <p className="chrome-card__status">{model.summary}</p>}
          <StaleBar model={model} />
          <ModeBody model={model} />
          <PlaybackBlock model={model} />
          <Footnote model={model} />
          <RoomBlock model={model} />
        </div>
      </section>
      <TabBar model={model} />
    </>
  );
}
