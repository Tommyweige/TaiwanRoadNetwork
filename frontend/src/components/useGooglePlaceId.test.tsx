// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as client from "../api/client";
import { clearGooglePlaceIdCache, useGooglePlaceId } from "./useGooglePlaceId";

describe("useGooglePlaceId", () => {
  beforeEach(() => {
    clearGooglePlaceIdCache();
    vi.restoreAllMocks();
  });

  it("resolves named places once and memoizes across hook instances", async () => {
    const resolveGooglePlaceId = vi.fn().mockResolvedValue("ChIJ_711");
    vi.spyOn(client, "getApi").mockResolvedValue({
      resolveGooglePlaceId,
    } as unknown as client.Api);

    const place = { name: "7-ELEVEN", lat: 25.0456, lon: 121.515, county: "臺北市", district: "中正區" };
    const first = renderHook(() => useGooglePlaceId(place));
    await waitFor(() => expect(first.result.current).toBe("ChIJ_711"));

    const second = renderHook(() => useGooglePlaceId(place));
    await waitFor(() => expect(second.result.current).toBe("ChIJ_711"));
    expect(resolveGooglePlaceId).toHaveBeenCalledTimes(1);
  });

  it("skips unnamed and synthetic placeholder places", async () => {
    const resolveGooglePlaceId = vi.fn().mockResolvedValue("ChIJ_NO");
    vi.spyOn(client, "getApi").mockResolvedValue({
      resolveGooglePlaceId,
    } as unknown as client.Api);

    const { result } = renderHook(() => useGooglePlaceId({ name: "目的地", lat: 25.04, lon: 121.55 }));
    expect(result.current).toBeNull();
    expect(resolveGooglePlaceId).not.toHaveBeenCalled();
  });
});
