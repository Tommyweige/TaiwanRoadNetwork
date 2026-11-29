import { afterEach, describe, expect, it, vi } from "vitest";
import type { GeocodeResult, MetroRoute, SnapCheckPoint, SnapCheckResult } from "../types/api";
import { geocodeUrl, httpApi, suggestUrl } from "./client";
import { ApiError } from "./errors";

afterEach(() => {
  vi.unstubAllGlobals();
});

interface FetchReply {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}

function stubFetch(body: unknown, status = 200) {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<FetchReply>>(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const place: GeocodeResult = { name: "台北101", address: "臺北市信義區", lat: 25.034, lng: 121.5645 };

const points: SnapCheckPoint[] = [{ id: "a", lng: 121.56, lat: 25.03 }];

const snapped: SnapCheckResult[] = [
  {
    id: "a",
    ok: true,
    snap_distance_m: 12.4,
    snapped_lng: 121.5605,
    snapped_lat: 25.0305,
    island: 0,
  },
];

describe("geocodeUrl", () => {
  it("encodes spaces and Chinese and omits viewbox when none is given", () => {
    expect(geocodeUrl("台北 101")).toBe("/api/geocode?q=%E5%8F%B0%E5%8C%97%20101");
    expect(geocodeUrl("台北 101", null)).toBe("/api/geocode?q=%E5%8F%B0%E5%8C%97%20101");
  });

  it("appends viewbox rounded to 4 decimals with literal commas", () => {
    expect(geocodeUrl("台北 101", [121.56449, 25.03396, 121.57001, 25.04004])).toBe(
      "/api/geocode?q=%E5%8F%B0%E5%8C%97%20101&viewbox=121.5645,25.0340,121.5700,25.0400",
    );
  });
});

describe("suggestUrl", () => {
  it("encodes spaces and Chinese and formats the centre to 4 decimals, omitting viewbox when none is given", () => {
    expect(suggestUrl("台北 101", [120.96, 23.7])).toBe(
      "/api/places/suggest?q=%E5%8F%B0%E5%8C%97%20101&center=120.9600,23.7000",
    );
    expect(suggestUrl("", [120.96, 23.7], null)).toBe("/api/places/suggest?q=&center=120.9600,23.7000");
  });

  it("appends viewbox rounded to 4 decimals with literal commas", () => {
    expect(suggestUrl("咖啡", [121.5645, 25.03396], [121.56449, 25.03396, 121.57001, 25.04004])).toBe(
      "/api/places/suggest?q=%E5%92%96%E5%95%A1&center=121.5645,25.0340&viewbox=121.5645,25.0340,121.5700,25.0400",
    );
  });
});

describe("httpApi.suggest", () => {
  const row = {
    name: "四四南村",
    category: "景點",
    lng: 121.5622,
    lat: 25.0322,
    county: "臺北市",
    district: "信義區",
  };

  it("GETs the suggest URL and returns the suggestions array", async () => {
    const fetchMock = stubFetch({ suggestions: [row] });
    await expect(httpApi.suggest("四四", [120.96, 23.7])).resolves.toEqual([row]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/places/suggest?q=%E5%9B%9B%E5%9B%9B&center=120.9600,23.7000");
    expect(init?.method ?? "GET").toBe("GET");
    expect(init?.body).toBeUndefined();
  });

  it("GETs the viewbox URL when a box is given", async () => {
    const fetchMock = stubFetch({ suggestions: [row] });
    await expect(httpApi.suggest("四四", [121.5645, 25.034], [121.5, 25, 121.6, 25.1])).resolves.toEqual([row]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(
      "/api/places/suggest?q=%E5%9B%9B%E5%9B%9B&center=121.5645,25.0340&viewbox=121.5000,25.0000,121.6000,25.1000",
    );
    expect(init?.method ?? "GET").toBe("GET");
    expect(init?.body).toBeUndefined();
  });
});

describe("httpApi.geocode", () => {
  it("GETs the geocode URL and returns the results array", async () => {
    const fetchMock = stubFetch({ results: [place] });
    await expect(httpApi.geocode("台北 101")).resolves.toEqual([place]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/geocode?q=%E5%8F%B0%E5%8C%97%20101");
    expect(init?.method ?? "GET").toBe("GET");
    expect(init?.body).toBeUndefined();
  });

  it("GETs the viewbox URL when a box is given", async () => {
    const fetchMock = stubFetch({ results: [place] });
    await expect(httpApi.geocode("台北101", [121.5, 25, 121.6, 25.1])).resolves.toEqual([place]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/geocode?q=%E5%8F%B0%E5%8C%97101&viewbox=121.5000,25.0000,121.6000,25.1000");
    expect(init?.method ?? "GET").toBe("GET");
    expect(init?.body).toBeUndefined();
  });

  it("raises ApiError when the server returns 503", async () => {
    stubFetch({ detail: "道路資料尚未載入" }, 503);
    const err = await httpApi.geocode("台北101").then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).toBe("道路資料尚未載入");
  });
});

describe("httpApi.metroRoutes", () => {
  const route: MetroRoute = {
    id: "TRTC-BR",
    system: "臺北捷運",
    line_id: "BR",
    name: "文湖線",
    color: "#b57a25",
    paths: [
      [
        [121.56, 25.03],
        [121.57, 25.04],
      ],
    ],
  };

  it("GETs the metro routes and returns the routes array", async () => {
    const fetchMock = stubFetch({ routes: [route] });
    await expect(httpApi.metroRoutes()).resolves.toEqual([route]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/metro/routes");
    expect(init?.method ?? "GET").toBe("GET");
    expect(init?.body).toBeUndefined();
  });
});

describe("httpApi.snapCheck", () => {
  it("POSTs the points as JSON and returns the points array", async () => {
    const fetchMock = stubFetch({ points: snapped });
    await expect(httpApi.snapCheck(points)).resolves.toEqual(snapped);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/snap/check");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(String(init?.body))).toEqual({ points });
  });

  it("raises ApiError when the server returns 503", async () => {
    stubFetch({ detail: "道路資料尚未載入" }, 503);
    const err = await httpApi.snapCheck(points).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).toBe("道路資料尚未載入");
  });
});
