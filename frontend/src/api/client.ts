import type {
  GeocodeResponse,
  GeocodeResult,
  GraphStatus,
  MetroRoute,
  MetroRoutesResponse,
  PlaceSuggestResponse,
  PlaceSuggestion,
  RouteRequest,
  RouteResponse,
  SnapCheckPoint,
  SnapCheckResponse,
  SnapCheckResult,
  SolveRequest,
  SolveResponse,
  ViewBox,
} from "../types/api";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import type { PrepareOptions, PreparedRun } from "../map/prepare";
import type { BBox } from "../map/searchStyle";
import { prepareBundlesAsync } from "../map/prepareRunClient";
import { playbackFromBundle, roadsFromBundle } from "./bundle";
import { ApiError, NETWORK_MESSAGE, httpErrorMessage } from "./errors";

export interface SolveOptions {
  signal?: AbortSignal;
}

export interface Api {
  solve(req: SolveRequest, options?: SolveOptions): Promise<SolveResponse>;
  /** Single-pair shortest path; its run_id works with roads() and playback(). */
  route(req: RouteRequest): Promise<RouteResponse>;
  roads(runId: string): Promise<Roads>;
  playback(runId: string): Promise<FriendPlayback[]>;
  /** Both bundles decoded and prepared in the worker, off the main thread. Optional: test fakes use roads() and playback(). */
  loadPreparedRun?(
    runId: string,
    bbox?: BBox,
    onProgress?: (pct: number) => void,
    options?: PrepareOptions,
  ): Promise<{ playback: FriendPlayback[]; prepared: PreparedRun }>;
  graphStatus(): Promise<GraphStatus>;
  /** Place name / address search (0–5 results). `viewbox` biases toward the visible map. Errors are ApiError with the backend's message. */
  geocode(q: string, viewbox?: ViewBox | null): Promise<GeocodeResult[]>;
  /** Live place suggestions (at most 8). `center` is [lng, lat]. An empty `q` asks for nearby 景點. Errors are ApiError. */
  suggest(q: string, center: [number, number], viewbox?: ViewBox | null): Promise<PlaceSuggestion[]>;
  /** Whether each point lies on the road network. Errors are ApiError with the backend's message. */
  snapCheck(points: SnapCheckPoint[]): Promise<SnapCheckResult[]>;
  /** 捷運 routes, each already colored with that line's official color. */
  metroRoutes(): Promise<MetroRoute[]>;
  /** Optional lazy lookup for a Google Maps place_id using the free IDs-Only backend SKU. */
  resolveGooglePlaceId?(place: {
    name: string;
    lat: number;
    lon: number;
    county?: string | null;
    district?: string | null;
  }): Promise<string | null>;
}

const BINARY_TIMEOUT_MS = 60_000;
const BINARY_ATTEMPTS = 3;

async function send(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new ApiError(NETWORK_MESSAGE);
  }
}

async function request<T>(url: string, init?: RequestInit & { signal?: AbortSignal }): Promise<T> {
  const res = await send(url, init);
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(httpErrorMessage(res.status, body));
  if (body === null) throw new ApiError(NETWORK_MESSAGE);
  return body as T;
}

/** One attempt at an array bundle (`.bin`); error responses are still JSON. */
async function fetchBinaryOnce(url: string): Promise<ArrayBuffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BINARY_TIMEOUT_MS);
  try {
    const res = await send(url, { signal: controller.signal });
    if (!res.ok) {
      const body: unknown = await res.json().catch(() => null);
      throw new ApiError(httpErrorMessage(res.status, body));
    }
    try {
      return await res.arrayBuffer();
    } catch {
      throw new ApiError(NETWORK_MESSAGE);
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Fetches a bundle, retrying a dropped or timed-out download (the files are large and immutable). */
async function requestBinary(url: string): Promise<ArrayBuffer> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetchBinaryOnce(url);
    } catch (e) {
      const retryable = e instanceof ApiError && e.message === NETWORK_MESSAGE;
      if (!retryable || attempt >= BINARY_ATTEMPTS) throw e;
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
}

const runUrl = (runId: string, file: string) => `/api/runs/${encodeURIComponent(runId)}/${file}`;

/**
 * The latest run's roads.bin bytes, shared by roads() and playback() (playback is rebuilt
 * with the road edges). Only the bytes are kept: decoding copies them into new arrays,
 * so a decoded run can be handed to the worker without touching this.
 */
let roadsMemo: { runId: string; bytes: Promise<ArrayBuffer> } | null = null;

function roadsBytes(runId: string): Promise<ArrayBuffer> {
  if (roadsMemo?.runId !== runId) {
    const bytes = requestBinary(runUrl(runId, "roads.bin"));
    const memo = { runId, bytes };
    roadsMemo = memo;
    bytes.catch(() => {
      if (roadsMemo === memo) roadsMemo = null;
    });
  }
  return roadsMemo.bytes;
}

/** Four numbers (minLng, minLat, maxLng, maxLat), each to 4 decimal places, joined by commas. */
function viewboxParam(viewbox?: ViewBox | null): string {
  if (viewbox == null) return "";
  return `&viewbox=${viewbox.map((n) => n.toFixed(4)).join(",")}`;
}

/** Search URL. A viewbox is four numbers (minLng, minLat, maxLng, maxLat), each to 4 decimal places, joined by commas. */
export function geocodeUrl(q: string, viewbox?: ViewBox | null): string {
  return `/api/geocode?q=${encodeURIComponent(q)}${viewboxParam(viewbox)}`;
}

/** Suggestion URL. `center` is [lng, lat], each to 4 decimal places. Viewbox matches `geocodeUrl`. */
export function suggestUrl(q: string, center: [number, number], viewbox?: ViewBox | null): string {
  const [lng, lat] = center;
  const centerParam = `${lng.toFixed(4)},${lat.toFixed(4)}`;
  return `/api/places/suggest?q=${encodeURIComponent(q)}&center=${centerParam}${viewboxParam(viewbox)}`;
}

export const httpApi: Api = {
  solve: (req, options) =>
    request<SolveResponse>("/api/meeting/solve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
      signal: options?.signal,
    }),
  route: (req) =>
    request<RouteResponse>("/api/algorithm/dijkstra", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
    }),
  roads: async (runId) => roadsFromBundle(await roadsBytes(runId)),
  playback: async (runId) => {
    const [buf, roads] = await Promise.all([
      requestBinary(runUrl(runId, "playback.bin")),
      roadsBytes(runId),
    ]);
    return playbackFromBundle(buf, roads);
  },
  loadPreparedRun: async (runId, bbox, onProgress, options) => {
    const [roadsBuf, playbackBuf] = await Promise.all([
      roadsBytes(runId),
      requestBinary(runUrl(runId, "playback.bin")),
    ]);
    return prepareBundlesAsync(roadsBuf, playbackBuf, bbox, onProgress, options);
  },
  graphStatus: () => request<GraphStatus>("/api/graph/status"),
  geocode: async (q, viewbox) => (await request<GeocodeResponse>(geocodeUrl(q, viewbox))).results,
  suggest: async (q, center, viewbox) =>
    (await request<PlaceSuggestResponse>(suggestUrl(q, center, viewbox))).suggestions,
  snapCheck: async (points) =>
    (
      await request<SnapCheckResponse>("/api/snap/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ points }),
      })
    ).points,
  metroRoutes: async () => (await request<MetroRoutesResponse>("/api/metro/routes")).routes,
  resolveGooglePlaceId: async (place) => {
    const res = await request<{ google_place_id: string | null }>("/api/places/google-id", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: place.name,
        lat: place.lat,
        lon: place.lon,
        county: place.county ?? null,
        district: place.district ?? null,
      }),
    });
    return res.google_place_id ?? null;
  },
};

/** The mock is only bundled-in and used when VITE_MOCK_API=1. */
export async function getApi(): Promise<Api> {
  if (import.meta.env.VITE_MOCK_API === "1") {
    const { mockApi } = await import("../dev/mockApi");
    return mockApi;
  }
  return httpApi;
}
