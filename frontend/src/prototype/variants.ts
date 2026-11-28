/** Three Apple-style chrome variants, switchable via `?variant=a|b|c`, on the existing page. */

export type AppleVariant = "a" | "b" | "c";

/** Cycle order for the dev pill; null is the current UI. */
export const CYCLE: (AppleVariant | null)[] = ["a", "b", "c", null];

export const VARIANT_NAMES: Record<AppleVariant, string> = {
  a: "甲 · 毛玻璃側欄",
  b: "乙 · 浮動工具列",
  c: "丙 · 實心分割",
};

export function readVariant(): AppleVariant | null {
  const v = new URLSearchParams(window.location.search).get("variant")?.toLowerCase();
  return v === "a" || v === "b" || v === "c" ? v : null;
}

export function writeVariant(v: AppleVariant | null): void {
  const url = new URL(window.location.href);
  if (v) url.searchParams.set("variant", v);
  else url.searchParams.delete("variant");
  history.replaceState(null, "", url);
}
