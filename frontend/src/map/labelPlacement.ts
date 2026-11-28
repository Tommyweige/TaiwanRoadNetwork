/** Screen-space label boxes and greedy placement, so map labels never cover each other. */

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface LabelCandidate extends Box {
  key: string;
  /** Higher wins when two labels overlap. */
  priority: number;
}

export interface LabelSpec {
  text: string;
  /** Font size in px. */
  size: number;
  /** Background padding [horizontal, vertical] in px. */
  padding: [number, number];
  /** Vertical pixel offset from the anchor. */
  offsetY: number;
  /** "center": the text is centred on the offset point; "top": it hangs below it. */
  baseline: "center" | "top";
}

const WIDE = /[⺀-鿿가-힯豈-﫿＀-￯]/;

/** Estimated rendered width: CJK and full-width characters take a full em, the rest about 0.6 em. */
export function textWidth(text: string, size: number): number {
  let em = 0;
  for (const ch of text) em += WIDE.test(ch) ? 1 : 0.6;
  return em * size;
}

/** The padded chip of a horizontally centred label anchored at the screen point `[x, y]`. */
export function labelBox([x, y]: [number, number], spec: LabelSpec): Box {
  const [padX, padY] = spec.padding;
  const halfW = textWidth(spec.text, spec.size) / 2 + padX;
  const height = spec.size + 2 * padY;
  const y0 = spec.baseline === "top" ? y + spec.offsetY - padY : y + spec.offsetY - height / 2;
  return { x0: x - halfW, y0, x1: x + halfW, y1: y0 + height };
}

function overlaps(a: Box, b: Box): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

/** Keys of the labels to show: highest priority first (input order breaks ties); a label overlapping a kept one is dropped. */
export function placeLabels(candidates: LabelCandidate[]): Set<string> {
  const order = candidates.map((c, i) => ({ c, i })).sort((a, b) => b.c.priority - a.c.priority || a.i - b.i);
  const kept: LabelCandidate[] = [];
  for (const { c } of order) {
    if (!kept.some((k) => overlaps(k, c))) kept.push(c);
  }
  return new Set(kept.map((k) => k.key));
}
