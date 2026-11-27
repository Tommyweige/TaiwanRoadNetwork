import type { GraphStatus, RouteRequest, RouteResponse, SolveRequest, SolveResponse } from "../types/api";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import { playbackFromBundle, roadsFromBundle } from "./bundle";
import { ApiError, NETWORK_MESSAGE, httpErrorMessage } from "./errors";

export interface Api {
  solve(req: SolveRequest): Promise<SolveResponse>;
  /** Single-pair shortest path; its run_id works with roads() and playback(). */
  route(req: RouteRequest): Promise<RouteResponse>;
  roads(runId: string): Promise<Roads>;
  playback(runId: string): Promise<FriendPlayback[]>;
  graphStatus(): Promise<GraphStatus>;
}

async function send(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new ApiError(NETWORK_MESSAGE);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await send(url, init);
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(httpErrorMessage(res.status, body));
  if (body === null) throw new ApiError(NETWORK_MESSAGE);
  return body as T;
}

/** Fetches an array bundle (`.bin`); error responses are still JSON. */
async function requestBinary(url: string): Promise<ArrayBuffer> {
  const res = await send(url);
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    throw new ApiError(httpErrorMessage(res.status, body));
  }
  try {
    return await res.arrayBuffer();
  } catch {
    throw new ApiError(NETWORK_MESSAGE);
  }
}

const runUrl = (runId: string, file: string) => `/api/runs/${encodeURIComponent(runId)}/${file}`;

export const httpApi: Api = {
  solve: (req) =>
    request<SolveResponse>("/api/meeting/solve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
    }),
  route: (req) =>
    request<RouteResponse>("/api/algorithm/dijkstra", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
    }),
  roads: async (runId) => roadsFromBundle(await requestBinary(runUrl(runId, "roads.bin"))),
  playback: async (runId) => playbackFromBundle(await requestBinary(runUrl(runId, "playback.bin"))),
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
