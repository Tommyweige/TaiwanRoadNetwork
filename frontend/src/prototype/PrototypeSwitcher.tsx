/** Throwaway prototype: dev-only pill that cycles ?variant= A → B → C → current UI. */
import { useEffect } from "react";
import { CYCLE, VARIANT_NAMES, writeVariant, type Variant } from "./variants";
import "./prototype.css";

function isTyping(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (el as HTMLElement).isContentEditable;
}

export default function PrototypeSwitcher({
  variant,
  onChange,
}: {
  variant: Variant | null;
  onChange: (v: Variant | null) => void;
}) {
  const go = (dir: 1 | -1) => {
    const i = CYCLE.indexOf(variant);
    const next = CYCLE[(i + dir + CYCLE.length) % CYCLE.length] ?? null;
    writeVariant(next);
    onChange(next);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || isTyping(document.activeElement)) return;
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="proto-switcher" role="group" aria-label="切換原型樣式">
      <button type="button" aria-label="上一個樣式" onClick={() => go(-1)}>
        ‹
      </button>
      <span>{variant ? `${variant} ${VARIANT_NAMES[variant]}` : "目前介面"}</span>
      <button type="button" aria-label="下一個樣式" onClick={() => go(1)}>
        ›
      </button>
    </div>
  );
}
