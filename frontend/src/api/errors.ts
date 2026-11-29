import type { SolveNoShop, SolveSnapFailed, SolveUnreachable } from "../types/api";

export const NETWORK_MESSAGE = "無法連線到後端，請確認後端已啟動";

export const UNEXPECTED_MESSAGE = "資料讀取失敗，請重新整理頁面後再試一次";

export class ApiError extends Error {}

/** The message to show for an error thrown while running a solve/route: an ApiError's own message (already Chinese), otherwise UNEXPECTED_MESSAGE. */
export function runErrorMessage(e: unknown): string {
  return e instanceof ApiError ? e.message : UNEXPECTED_MESSAGE;
}

/** Message for a non-2xx response. `body` is the parsed JSON, or null if it was not JSON. */
export function httpErrorMessage(status: number, body: unknown): string {
  // The dev proxy answers with a non-JSON 5xx when the backend is down.
  if (body === null || typeof body !== "object") return NETWORK_MESSAGE;
  const detail = (body as { detail?: unknown }).detail;
  if (typeof detail === "string") return detail;
  if (status === 422) return "輸入資料有誤";
  return `後端發生錯誤（HTTP ${status}）`;
}

export function solveFailureMessage(r: SolveSnapFailed | SolveUnreachable | SolveNoShop): string {
  return r.message;
}
