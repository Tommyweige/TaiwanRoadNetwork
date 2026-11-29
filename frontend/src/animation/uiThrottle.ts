/** Minimum ms between UI updates driven by animation (about 4 per second). */
export const UI_UPDATE_MS = 250;

export function shouldEmitUiUpdate(lastEmitMs: number, nowMs: number): boolean {
  return nowMs - lastEmitMs >= UI_UPDATE_MS;
}