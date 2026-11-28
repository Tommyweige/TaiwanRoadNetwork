/** Throwaway prototype: dev-only pill that cycles ?variant= a → b → c → current UI. */
import { useEffect } from "react";
import { CYCLE, VARIANT_NAMES, writeVariant, type AppleVariant } from "./variants";

function isTyping(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (el as HTMLElement).isContentEditable;
}

export default function PrototypeSwitcher({
  variant,
  onChange,
  onDemo,
  lift,
}: {
  variant: AppleVariant | null;
  onChange: (v: AppleVariant | null) => void;
  onDemo: () => void;
  /** Phone variant b: sit above the floating tab bar. */
  lift: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || isTyping(document.activeElement)) return;
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      e.stopPropagation();
      const dir = e.key === "ArrowRight" ? 1 : -1;
      const i = CYCLE.indexOf(variant);
      const next = CYCLE[(i + dir + CYCLE.length) % CYCLE.length] ?? null;
      writeVariant(next);
      onChange(next);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [variant, onChange]);

  const go = (dir: 1 | -1) => {
    const i = CYCLE.indexOf(variant);
    const next = CYCLE[(i + dir + CYCLE.length) % CYCLE.length] ?? null;
    writeVariant(next);
    onChange(next);
  };

  return (
    <div className={lift ? "proto-switcher proto-switcher--lift" : "proto-switcher"} role="group" aria-label="切換原型樣式">
      <button type="button" aria-label="上一個樣式" onClick={() => go(-1)}>
        ‹
      </button>
      <span className="proto-switcher__label">{variant ? VARIANT_NAMES[variant] : "目前介面"}</span>
      <button type="button" aria-label="下一個樣式" onClick={() => go(1)}>
        ›
      </button>
      <button type="button" onClick={onDemo}>
        示範資料
      </button>
    </div>
  );
}
