import type { GraphStatus, PlaybackJson, RoadsJson, SolveRequest, SolveResponse } from "../types/api";
import { ApiError, NETWORK_MESSAGE, httpErrorMessage } from "./errors";

export interface Api {
  solve(req: SolveRequest): Promise<SolveResponse>;
  roads(runId: string): Promise<RoadsJson>;
  playback(runId: string): Promise<PlaybackJson>;
  graphStatus(): Promise<GraphStatus>;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError(NETWORK_MESSAGE);
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(httpErrorMessage(res.status, body));
  if (body === null) throw new ApiError(NETWORK_MESSAGE);
  return body as T;
}

export const httpApi: Api = {
  solve: (req) =>
    request<SolveResponse>("/api/meeting/solve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
    }),
  roads: (runId) => request<RoadsJson>(`/api/runs/${encodeURIComponent(runId)}/roads`),
  playback: (runId) => request<PlaybackJson>(`/api/runs/${encodeURIComponent(runId)}/playback`),
  graphStatus: () => request<GraphStatus>("/api/graph/status"),
};

/** The mock is only bundled-in and used when VITE_MOCK_API=1. */
export async function getApi(): Promise<Api> {
  if (import.meta.env.VITE_MOCK_API === "1") {
    const { mockApi } = await import("../dev/mockApi");
    return mockApi;
  }
  return httpApi;
}
