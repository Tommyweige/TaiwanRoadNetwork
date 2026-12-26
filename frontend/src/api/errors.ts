import type { SolveNoShop, SolveSnapFailed, SolveUnreachable } from "../types/api";

export const NETWORK_MESSAGE = "現在連不上，請稍等一下再按一次";

/** For failures that are not network or backend errors; never the network text, so a front-end bug is not reported as "can't connect". */
export const UNEXPECTED_MESSAGE = "畫面處理時發生錯誤，請重新整理頁面後再試一次";

export class ApiError extends Error {}

/**
 * The message to show for an error thrown while running a solve/route: an ApiError's own
 * message (already Chinese), otherwise UNEXPECTED_MESSAGE followed by the real error.
 */
export function runErrorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error && e.message) return `${UNEXPECTED_MESSAGE}（${e.name}: ${e.message}）`;
  return UNEXPECTED_MESSAGE;
}

/** Message for a non-2xx response. `body` is the parsed JSON, or null if it was not JSON. */
export function httpErrorMessage(status: number, body: unknown): string {
  // The dev proxy answers with a non-JSON 5xx when the backend is down.
  if (body === null || typeof body !== "object") return NETWORK_MESSAGE;
  const detail = (body as { detail?: unknown }).detail;
  if (typeof detail === "string") return detail;
  if (status === 429) return "請求過於頻繁，請稍候再試";
  if (status === 422) return "輸入資料有誤";
  return `後端發生錯誤（HTTP ${status}）`;
}

export function solveFailureMessage(r: SolveSnapFailed | SolveUnreachable | SolveNoShop): string {
  return r.message;
}
