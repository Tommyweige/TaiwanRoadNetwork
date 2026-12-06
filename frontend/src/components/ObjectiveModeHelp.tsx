import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Info } from "lucide-react";
import type { Objective } from "../types/api";
import { OBJECTIVE_HELP } from "./objective";

function MinSumDiagram({ reduced }: { reduced: boolean }) {
  return (
    <svg className="objective-diagram" viewBox="0 0 120 52" width="120" height="52" aria-hidden>
      <circle className="objective-diagram__friend" cx="22" cy="30" r="4" />
      <circle className="objective-diagram__friend objective-diagram__friend--c" cx="92" cy="18" r="3.5" />
      <circle className="objective-diagram__friend objective-diagram__friend--c" cx="98" cy="26" r="3.5" />
      <circle className="objective-diagram__friend objective-diagram__friend--c" cx="90" cy="34" r="3.5" />
      <g className={reduced ? "objective-diagram__pin objective-diagram__pin--sum-end" : "objective-diagram__pin objective-diagram__pin--sum"}>
        <path d="M58 20 L66 36 L50 36 Z" fill="currentColor" />
      </g>
    </svg>
  );
}

function MinimaxDiagram({ reduced }: { reduced: boolean }) {
  return (
    <svg className="objective-diagram" viewBox="0 0 120 52" width="120" height="52" aria-hidden>
      <circle className="objective-diagram__friend" cx="28" cy="22" r="3.5" />
      <circle className="objective-diagram__friend" cx="34" cy="32" r="3.5" />
      <circle className="objective-diagram__friend objective-diagram__friend--far" cx="102" cy="28" r="4" />
      <line
        className={reduced ? "objective-diagram__line objective-diagram__line--fair-end" : "objective-diagram__line objective-diagram__line--fair"}
        x1="58"
        y1="26"
        x2="102"
        y2="28"
      />
      <g className={reduced ? "objective-diagram__pin objective-diagram__pin--fair-end" : "objective-diagram__pin objective-diagram__pin--fair"}>
        <path d="M52 18 L60 34 L44 34 Z" fill="currentColor" />
      </g>
    </svg>
  );
}

export function ObjectiveDiagram({ objective, reduced }: { objective: Objective; reduced: boolean }) {
  return objective === "min_sum" ? <MinSumDiagram reduced={reduced} /> : <MinimaxDiagram reduced={reduced} />;
}

/** Tooltip with diagram; hover on desktop, ⓘ on touch. */
export function ObjectiveModeHelp({ objective }: { objective: Objective }) {
  const popoverId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mql.matches);
    on();
    mql.addEventListener("change", on);
    return () => mql.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDoc = (event: MouseEvent | TouchEvent) => {
      if (rootRef.current?.contains(event.target as Node) !== true) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("touchstart", onDoc);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("touchstart", onDoc);
    };
  }, [open]);

  const toggle = useCallback((event: { stopPropagation: () => void; preventDefault: () => void }) => {
    event.stopPropagation();
    event.preventDefault();
    setOpen((value) => !value);
  }, []);

  return (
    <div
      ref={rootRef}
      className={`objective-help${open ? " objective-help--open" : ""}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className="objective-help__trigger"
        aria-expanded={open}
        aria-controls={popoverId}
        aria-label={`${objective === "min_sum" ? "省時" : "公平"}說明`}
        onClick={toggle}
        onTouchEnd={toggle}
      >
        <Info size={16} aria-hidden />
      </button>
      <div id={popoverId} role="tooltip" className="objective-help__popover">
        <p className="objective-help__text">{OBJECTIVE_HELP[objective]}</p>
        <ObjectiveDiagram objective={objective} reduced={reduced} />
      </div>
    </div>
  );
}