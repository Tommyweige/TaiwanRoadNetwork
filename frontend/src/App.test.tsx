// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { createPortal } from "react-dom";
import type {
  GraphStatus,
  NearbyPlace,
  SnapCheckPoint,
  SnapCheckResult,
  SolveOk,
  SolveRequest,
} from "./types/api";
import { DESTINATION_ID } from "./components/destination";
import type { FriendPlayback } from "./types/playback";
import type { Roads } from "./types/roads";

const mapState = vi.hoisted(() => ({
  lng: 121.5,
  lat: 25.03,
  props: null as null | {
    onMapClick: (lng: number, lat: number) => void;
    pending?: { lng: number; lat: number } | null;
    pendingLabel?: string;
    onConfirmPending?: () => void;
    markerWarnings?: Record<string, string>;
    camera?: { event: "search-pick" | "tab-switched"; seq: number } | null;
    fitPadding?: { top: number; right: number; bottom: number; left: number };
    controlsHost?: HTMLElement | null;
    metroRoutes?: { name: string; color: string }[];
    pointLabel?: { text: string; href: string } | null;
  },
}));

const fakeApi = vi.hoisted(() => ({
  solve: vi.fn(),
  roads: vi.fn(),
  playback: vi.fn(),
  graphStatus: vi.fn(),
  geocode: vi.fn(),
  suggest: vi.fn(),
  snapCheck: vi.fn(),
  metroRoutes: vi.fn(),
}));

vi.mock("./map/MapView", () => ({
  default: function MapViewStub(props: NonNullable<(typeof mapState)["props"]>) {
    mapState.props = props;
    return (
      <div>
        <button type="button" onClick={() => props.onMapClick(mapState.lng, mapState.lat)}>
          地圖
        </button>
        {props.pending != null && (
          <button type="button" onClick={() => props.onConfirmPending?.()}>
            {props.pendingLabel}
          </button>
        )}
        {props.pointLabel && (
          <a href={props.pointLabel.href} target="_blank" rel="noopener noreferrer">
            {props.pointLabel.text}
          </a>
        )}
        {props.controlsHost
          ? createPortal(
              <>
                <button type="button" aria-label="放大">放大</button>
                <button type="button" aria-label="縮小">縮小</button>
                <button type="button" aria-label="地圖圖層">圖層</button>
                <button type="button" aria-label="對準標記">對準</button>
                <button type="button" aria-label="地圖出處">出處</button>
              </>,
              props.controlsHost,
            )
          : null}
      </div>
    );
  },
}));

// App imports prepareRun from here; the real module pulls in deck.gl.
vi.mock("./map/layers", () => ({
  prepareRun: () => ({
    roads: { length: 0, startIndices: new Uint32Array(), attributes: {} },
    friends: [],
  }),
}));

vi.mock("@deck.gl/core", () => {
  throw new Error("deck.gl must not load");
});
vi.mock("@deck.gl/extensions", () => {
  throw new Error("deck.gl must not load");
});
vi.mock("@deck.gl/layers", () => {
  throw new Error("deck.gl must not load");
});
vi.mock("@deck.gl/mapbox", () => {
  throw new Error("deck.gl must not load");
});
vi.mock("@deck.gl/maplibre", () => {
  throw new Error("deck.gl must not load");
});
vi.mock("maplibre-gl", () => {
  throw new Error("maplibre must not load");
});

vi.mock("./api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api/client")>();
  return { ...actual, getApi: () => Promise.resolve(fakeApi) };
});

import App from "./App";

const GRAPH: GraphStatus = {
  loaded: true,
  data_source: "test",
  data_version: "test",
  node_count: 1,
  edge_count: 0,
};

function emptyRoads(): Roads {
  return {
    nodeLon: Float64Array.of(121.55),
    nodeLat: Float64Array.of(25.04),
    edgeFrom: new Int32Array(),
    edgeTo: new Int32Array(),
    coordOffsets: Uint32Array.of(0),
    coords: new Float64Array(),
  };
}

function playbackFor(friends: { friendId: string; color: string }[]): FriendPlayback[] {
  return friends.map((friend) => ({
    friendId: friend.friendId,
    color: friend.color,
    stepCount: 1,
    settleNode: Int32Array.of(0),
    settleStep: Int32Array.of(1),
    settleDist: Float64Array.of(500),
    settlePredEdge: Int32Array.of(-1),
    discoverNode: Int32Array.of(0),
    discoverStep: Int32Array.of(0),
  }));
}

function solveOk(req: SolveRequest): SolveOk {
  return {
    status: "ok",
    run_id: "run-1",
    objective: req.destination ? "fixed" : req.objective,
    region_bbox: [121.5, 25.0, 121.6, 25.1],
    meeting: { node_id: 1, lon: 121.55, lat: 25.04, county: "臺北市", district: "信義區", road: "信義路" },
    total_distance_m: 1000,
    max_distance_m: 800,
    tie_note: req.destination ? "" : "這是依上述規則選出的路口，可能有其他同樣好的路口。",
    friends: req.friends.map((friend) => ({
      friend_id: friend.friend_id,
      name: friend.name,
      color: friend.color,
      snapped_lon: friend.lng,
      snapped_lat: friend.lat,
      snap_distance_m: 12,
      distance_m: 500,
      path: [
        [friend.lng, friend.lat],
        [121.55, 25.04],
      ],
      visited_nodes: 3,
      explored_edges: 4,
      execution_time_ms: 2,
    })),
    nearby_places: [
      { place_id: 1, name: "台北101", category: "景點", lon: 121.551, lat: 25.041, distance_m: 80 },
    ],
    notes: ["這是模擬資料，不是真的道路。"],
  };
}

const NEAR_CAFE: NearbyPlace = {
  place_id: "near",
  name: "近的咖啡",
  category: "咖啡店",
  lon: 121.551,
  lat: 25.041,
  distance_m: 40,
};
const MID_SHOP: NearbyPlace = {
  place_id: "mid",
  name: "中間的店",
  category: "餐廳",
  lon: 121.552,
  lat: 25.042,
  distance_m: 180,
};
const FAR_PARK: NearbyPlace = {
  place_id: "far",
  name: "遠的公園",
  category: "公園",
  lon: 121.56,
  lat: 25.05,
  distance_m: 420,
};

/** Solve returns these 附近地點 farthest-first, so the popup has to sort them. */
function solveWithPlaces(places: NearbyPlace[]): void {
  fakeApi.solve.mockImplementation((req: SolveRequest) => {
    fakeApi.playback.mockResolvedValue(
      playbackFor(req.friends.map((friend) => ({ friendId: friend.friend_id, color: friend.color }))),
    );
    const ok = solveOk(req);
    ok.nearby_places = places;
    return Promise.resolve(ok);
  });
}

function okSnap(points: SnapCheckPoint[]): SnapCheckResult[] {
  return points.map((point) => ({
    id: point.id,
    ok: true,
    snap_distance_m: 0,
    snapped_lng: point.lng,
    snapped_lat: point.lat,
    island: 0,
  }));
}

/** Phone layout when true. Read when matchMedia is called, so a test can set it before render. */
let phone = false;

function installDomStubs(): void {
  Element.prototype.scrollIntoView = vi.fn();
  if (!HTMLElement.prototype.setPointerCapture) {
    HTMLElement.prototype.setPointerCapture = () => {};
    HTMLElement.prototype.releasePointerCapture = () => {};
    HTMLElement.prototype.hasPointerCapture = () => false;
  }
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: phone && query === "(max-width: 767px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  });
  window.requestAnimationFrame = vi.fn(() => 1);
  window.cancelAnimationFrame = vi.fn();
}

async function clickMap(user: UserEvent, lng: number, lat: number): Promise<void> {
  mapState.lng = lng;
  mapState.lat = lat;
  await user.click(screen.getByRole("button", { name: "地圖" }));
}

async function addTwoFriends(user: UserEvent): Promise<void> {
  await clickMap(user, 121.5, 25.03);
  await screen.findByRole("textbox", { name: "朋友名字" });
  await clickMap(user, 121.51, 25.04);
  expect(screen.getAllByRole("textbox", { name: "朋友名字" })).toHaveLength(2);
}

/** Meeting tab, two friends, solve, then skip the search so the result is showing. */
async function finishMeeting(user: UserEvent): Promise<void> {
  await addTwoFriends(user);
  await user.click(screen.getByRole("button", { name: "找集合點" }));
  await user.click(await screen.findByRole("button", { name: "看結果" }));
  await screen.findByRole("heading", { name: /^集合點：/, hidden: true });
}

describe("App", () => {
  beforeEach(() => {
    phone = false;
    sessionStorage.clear();
    installDomStubs();
    mapState.lng = 121.5;
    mapState.lat = 25.03;
    mapState.props = null;
    fakeApi.solve.mockImplementation((req: SolveRequest) => {
      fakeApi.playback.mockResolvedValue(
        playbackFor(req.friends.map((friend) => ({ friendId: friend.friend_id, color: friend.color }))),
      );
      return Promise.resolve(solveOk(req));
    });
    fakeApi.roads.mockResolvedValue(emptyRoads());
    fakeApi.playback.mockResolvedValue(playbackFor([]));
    fakeApi.graphStatus.mockResolvedValue(GRAPH);
    fakeApi.geocode.mockResolvedValue([]);
    fakeApi.suggest.mockResolvedValue([]);
    fakeApi.snapCheck.mockImplementation((points: SnapCheckPoint[]) => Promise.resolve(okSnap(points)));
    fakeApi.metroRoutes.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("gives the map the 捷運 routes", async () => {
    fakeApi.metroRoutes.mockResolvedValue([
      { id: "TRTC-BR", system: "臺北捷運", line_id: "BR", name: "文湖線", color: "#b57a25", paths: [] },
    ]);
    render(<App />);
    await waitFor(() =>
      expect(mapState.props?.metroRoutes).toEqual([expect.objectContaining({ name: "文湖線", color: "#b57a25" })]),
    );
  });

  it("puts the result card above the friend list", async () => {
    const user = userEvent.setup();
    render(<App />);

    await finishMeeting(user);

    const heading = screen.getByRole("heading", { name: /^集合點：/ });
    const friendsHeading = screen.getByRole("heading", { name: /^朋友（/ });
    expect(heading.compareDocumentPosition(friendsHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(heading.closest("section")?.textContent ?? "").toContain("開車時間以平均時速 40 公里粗估");
  });

  it("names the meeting goals in plain language and still sends min_sum or minimax", async () => {
    const user = userEvent.setup();
    render(<App />);

    const sum = screen.getByRole("radio", { name: "大家都近" });
    const farthest = screen.getByRole("radio", { name: "沒人太遠" });
    expect(sum.getAttribute("aria-checked")).toBe("true");
    expect(farthest.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("radio", { name: "總距離最短" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "最遠那位最短" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "大家加起來最近" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "不要有人特別遠" })).toBeNull();

    await finishMeeting(user);
    expect((fakeApi.solve.mock.calls[0]![0] as SolveRequest).objective).toBe("min_sum");

    fakeApi.solve.mockClear();
    await user.click(farthest);
    await waitFor(() => expect(fakeApi.solve).toHaveBeenCalledTimes(1));
    expect((fakeApi.solve.mock.calls[0]![0] as SolveRequest).objective).toBe("minimax");
    expect(farthest.getAttribute("aria-checked")).toBe("true");

    await user.click(await screen.findByRole("button", { name: "看結果" }));
    expect(await screen.findByText("改用「大家都近」時：總距離 1.00 公里，最遠那位 0.80 公里")).toBeTruthy();
  });

  it("scrolls to the result every time 看結果 is pressed", async () => {
    const user = userEvent.setup();
    render(<App />);
    await finishMeeting(user);

    const scroll = Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>;
    const afterFirst = scroll.mock.calls.length;
    expect(afterFirst).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: "重播" }));
    await user.click(screen.getByRole("button", { name: "看結果" }));

    expect(scroll.mock.calls.length).toBeGreaterThan(afterFirst);
  });

  it("asks before adding a friend when a result is already showing", async () => {
    const user = userEvent.setup();
    render(<App />);
    await finishMeeting(user);
    expect(screen.queryByRole("dialog", { name: "附近地點" })).toBeNull();
    expect(screen.getByRole("button", { name: "查看附近地點" })).toBeTruthy();

    const friendsHeading = () => screen.getByRole("heading", { name: /^朋友（/ });
    expect(friendsHeading().textContent).toBe("朋友（2/10）");

    await clickMap(user, 121.52, 25.05);

    expect(friendsHeading().textContent).toBe("朋友（2/10）");
    await user.click(screen.getByRole("button", { name: "在這裡加人" }));

    expect(friendsHeading().textContent).toBe("朋友（3/10）");
    expect(screen.getByText(/位置改了，結果是舊的/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "查看附近地點" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "附近地點" })).toBeNull();
  });

  it("puts a removed friend back in the same place", async () => {
    const user = userEvent.setup();
    render(<App />);
    await addTwoFriends(user);

    const names = () =>
      screen.getAllByRole("textbox", { name: "朋友名字" }).map((el) => (el as HTMLInputElement).value);
    expect(names()).toEqual(["朋友A", "朋友B"]);

    await user.click(screen.getByRole("button", { name: "移除 朋友A" }));
    expect(names()).toEqual(["朋友B"]);

    await user.click(screen.getByRole("button", { name: "復原" }));
    expect(names()).toEqual(["朋友A", "朋友B"]);
  });

  it("drops a search pick that finishes after the tab changed", async () => {
    let resolveSnap: (results: SnapCheckResult[]) => void = () => {};
    fakeApi.snapCheck.mockImplementation(
      () =>
        new Promise<SnapCheckResult[]>((resolve) => {
          resolveSnap = resolve;
        }),
    );
    fakeApi.geocode.mockResolvedValue([
      { name: "台北車站", address: "臺北市中正區", lat: 25.0478, lng: 121.517 },
    ]);

    const user = userEvent.setup();
    render(<App />);
    await user.type(screen.getByRole("searchbox", { name: "搜尋地點或地址" }), "台北車站");
    const submitted = user.click(screen.getByRole("button", { name: "搜尋" }));
    await vi.waitFor(() => expect(fakeApi.snapCheck).toHaveBeenCalled());

    await user.click(screen.getByRole("tab", { name: "到指定地點" }));
    await act(async () => {
      resolveSnap([
        {
          id: "search",
          ok: true,
          snap_distance_m: 12,
          snapped_lng: 121.5171,
          snapped_lat: 25.0479,
          island: 0,
        },
      ]);
    });
    await submitted;

    expect(screen.queryByText(/已移到最近的道路/)).toBeNull();
    await user.click(screen.getByRole("tab", { name: "找集合點" }));
    expect(screen.queryByRole("textbox", { name: "朋友名字" })).toBeNull();
    expect(screen.queryByText(/已移到最近的道路/)).toBeNull();
  });

  it("shows a placement warning on the destination row", async () => {
    const warning = "離道路太遠（超過 2 公里），請移近道路";
    fakeApi.snapCheck.mockImplementation((points: SnapCheckPoint[]) =>
      Promise.resolve(
        points.map((point) =>
          point.id === DESTINATION_ID
            ? {
                id: point.id,
                ok: false,
                snap_distance_m: null,
                snapped_lng: null,
                snapped_lat: null,
                island: null,
              }
            : {
                id: point.id,
                ok: true,
                snap_distance_m: 0,
                snapped_lng: point.lng,
                snapped_lat: point.lat,
                island: 0,
              },
        ),
      ),
    );

    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("tab", { name: "到指定地點" }));
    await clickMap(user, 120.2, 23.0);

    expect(await screen.findByText(warning)).toBeTruthy();
    const row = screen.getByText("目的地").closest("li");
    expect(row?.classList.contains("has-warning")).toBe(true);
    expect(row?.textContent ?? "").toContain(warning);
    expect(mapState.props?.markerWarnings?.[DESTINATION_ID]).toBe(warning);
  });

  it("does not show the page title or subtitle on desktop", () => {
    render(<App />);

    expect(screen.queryByRole("heading", { name: "台灣道路演算法遊樂場" })).toBeNull();
    expect(screen.queryByText("找出大家最好會合的地方，或看兩點之間怎麼走。")).toBeNull();
  });

  it("puts the loaded road count in the inspector footnote", async () => {
    render(<App />);

    const note = await screen.findByText("道路資料：1 個路口");
    const room = screen.getByRole("region", { name: "房間" });
    expect(note.className).toBe("note");
    expect(note.nextElementSibling).toBe(room);
    expect(note.parentElement?.lastElementChild).toBe(room);
    expect(screen.queryByRole("heading", { name: "台灣道路演算法遊樂場" })).toBeNull();
    expect(screen.getAllByText("道路資料：1 個路口")).toHaveLength(1);
    expect(screen.getByRole("complementary", { name: "控制面板" }).contains(note)).toBe(true);
  });

  it("sets the camera request to search-pick with a higher seq when a place is picked", async () => {
    fakeApi.geocode.mockResolvedValue([
      { name: "台北車站", address: "臺北市中正區", lat: 25.0478, lng: 121.517 },
    ]);
    const user = userEvent.setup();
    render(<App />);
    const before = mapState.props?.camera?.seq ?? 0;

    await user.type(screen.getByRole("searchbox", { name: "搜尋地點或地址" }), "台北車站");
    await user.click(screen.getByRole("button", { name: "搜尋" }));
    await screen.findByRole("textbox", { name: "朋友名字" });

    expect(mapState.props?.camera?.event).toBe("search-pick");
    expect(mapState.props?.camera?.seq ?? 0).toBeGreaterThan(before);
  });

  it("leaves the camera request unchanged when the map is clicked", async () => {
    const user = userEvent.setup();
    render(<App />);
    const before = mapState.props?.camera;

    await clickMap(user, 121.52, 25.05);

    expect(mapState.props?.camera).toBe(before);
  });

  it("sets the camera request to tab-switched when another tab is clicked, and not when that tab is clicked again", async () => {
    const user = userEvent.setup();
    render(<App />);
    const before = mapState.props?.camera?.seq ?? 0;

    await user.click(screen.getByRole("tab", { name: "到指定地點" }));

    expect(mapState.props?.camera?.event).toBe("tab-switched");
    expect(mapState.props?.camera?.seq ?? 0).toBeGreaterThan(before);

    const seq = mapState.props?.camera?.seq;
    await user.click(screen.getByRole("tab", { name: "到指定地點" }));
    expect(mapState.props?.camera?.seq).toBe(seq);
  });

  it("puts modes and search in a toolbar and the rest in the inspector", async () => {
    render(<App />);

    const toolbar = screen.getByRole("toolbar", { name: "工具列" });
    expect(toolbar.contains(screen.getByRole("tab", { name: "找集合點" }))).toBe(true);
    expect(toolbar.contains(screen.getByRole("tab", { name: "到指定地點" }))).toBe(true);
    expect(screen.queryByRole("tab", { name: "A→B 路線" })).toBeNull();
    expect(screen.queryByRole("button", { name: "找路線" })).toBeNull();
    expect(screen.queryByRole("button", { name: "送出" })).toBeNull();
    expect(screen.queryByRole("button", { name: "更多" })).toBeNull();
    expect(toolbar.contains(screen.getByRole("searchbox", { name: "搜尋地點或地址" }))).toBe(true);

    const inspector = screen.getByRole("complementary", { name: "控制面板" });
    expect(inspector.contains(screen.getByRole("heading", { name: /^朋友（/ }))).toBe(true);
    expect(inspector.contains(await screen.findByText("道路資料：1 個路口"))).toBe(true);
    expect(toolbar.contains(screen.getByRole("heading", { name: /^朋友（/ }))).toBe(false);
    expect(screen.queryByRole("heading", { name: "台灣道路演算法遊樂場" })).toBeNull();
  });

  it("pads a fitted run clear of the toolbar and the inspector", () => {
    render(<App />);
    expect(mapState.props?.fitPadding).toEqual({ top: 96, bottom: 48, left: 48, right: 392 });
  });

  it("collapses the desktop panel so it no longer covers the map, then expands it", async () => {
    const user = userEvent.setup();
    render(<App />);

    const inspector = screen.getByRole("complementary", { name: "控制面板" });
    expect(inspector.contains(screen.getByRole("heading", { name: /^朋友（/ }))).toBe(true);

    await user.click(screen.getByRole("button", { name: "收合控制面板" }));

    const toolbar = screen.getByRole("toolbar", { name: "工具列" });
    const reopen = screen.getByRole("button", { name: "展開控制面板" });
    const search = screen.getByRole("searchbox", { name: "搜尋地點或地址" });
    expect(screen.queryByRole("complementary", { name: "控制面板" })).toBeNull();
    expect(screen.queryByRole("heading", { name: /^朋友（/ })).toBeNull();
    expect(toolbar.contains(reopen)).toBe(true);
    expect(toolbar.contains(screen.getByRole("tab", { name: "找集合點" }))).toBe(true);
    expect(toolbar.contains(search)).toBe(true);
    expect(search.closest(".chrome-search")?.contains(reopen)).toBe(false);
    expect(reopen.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(mapState.props?.fitPadding).toEqual({ top: 96, bottom: 48, left: 48, right: 48 });

    await user.click(reopen);

    expect(screen.getByRole("complementary", { name: "控制面板" }).contains(screen.getByRole("heading", { name: /^朋友（/ }))).toBe(
      true,
    );
    expect(mapState.props?.fitPadding).toEqual({ top: 96, bottom: 48, left: 48, right: 392 });
  });

  it("puts the shared-map room at the bottom of the inspector and keeps it collapsed until opened", async () => {
    const user = userEvent.setup();
    render(<App />);

    const inspector = screen.getByRole("complementary", { name: "控制面板" });
    const room = within(inspector).getByRole("button", { name: "一起看地圖" });
    const friends = within(inspector).getByRole("heading", { name: /^朋友（/ });
    const note = await within(inspector).findByText("道路資料：1 個路口");
    expect(room.getAttribute("aria-expanded")).toBe("false");
    expect(within(inspector).queryByRole("button", { name: "開房間" })).toBeNull();
    expect(friends.compareDocumentPosition(room) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(note.compareDocumentPosition(room) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);

    await user.click(room);
    expect(room.getAttribute("aria-expanded")).toBe("true");
    expect(within(inspector).getByRole("button", { name: "開房間" })).toBeTruthy();
    expect(within(inspector).getByLabelText("房間代碼")).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: "到指定地點" }));
    expect(screen.queryByRole("button", { name: "一起看地圖" })).toBeNull();
    await user.click(screen.getByRole("tab", { name: "找集合點" }));
    expect(screen.getByRole("button", { name: "一起看地圖" }).getAttribute("aria-expanded")).toBe("true");

    await user.click(screen.getByRole("button", { name: "收合控制面板" }));
    await user.click(screen.getByRole("button", { name: "展開控制面板" }));
    expect(screen.getByRole("button", { name: "一起看地圖" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("puts the shared-map room at the bottom of the phone card", async () => {
    phone = true;
    const user = userEvent.setup();
    render(<App />);

    const card = screen.getByRole("region", { name: "控制面板" });
    const room = within(card).getByRole("button", { name: "一起看地圖" });
    const friends = within(card).getByRole("heading", { name: /^朋友（/ });
    const note = await within(card).findByText("道路資料：1 個路口");
    expect(room.getAttribute("aria-expanded")).toBe("false");
    expect(friends.compareDocumentPosition(room) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(note.compareDocumentPosition(room) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);

    await user.click(room);
    expect(within(card).getByRole("button", { name: "加入房間" })).toBeTruthy();
    await user.click(room);
    expect(within(card).queryByRole("button", { name: "加入房間" })).toBeNull();
  });

  it("on a phone, starts as a short strip under the search, opens map controls from the more menu, and settles at half height", async () => {
    phone = true;
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    const user = userEvent.setup();
    render(<App />);

    const capsule = screen.getByRole("group", { name: "搜尋" });
    const search = screen.getByRole("searchbox", { name: "搜尋地點或地址" });
    const more = screen.getByRole("button", { name: "更多" });
    expect(capsule.contains(search)).toBe(true);
    expect(capsule.contains(more)).toBe(true);
    expect(screen.queryByRole("button", { name: "放大" })).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "工具列" })).toBeNull();

    await user.click(more);
    const menu = document.getElementById("phone-map-menu");
    expect(menu?.contains(search)).toBe(false);
    for (const name of ["放大", "縮小", "對準標記", "地圖出處", "地圖圖層"]) {
      expect(menu?.contains(screen.getByRole("button", { name }))).toBe(true);
    }
    await user.click(more);

    const card = screen.getByRole("region", { name: "控制面板" });
    expect(card.getAttribute("data-size")).toBe("collapsed");
    expect(within(card).getByRole("heading", { name: /^朋友（/ })).toBeTruthy();
    expect(within(card).getByRole("radiogroup", { name: "集合點目標" })).toBeTruthy();
    expect(within(card).getByRole("radiogroup", { name: "動畫速度" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "找集合點" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "一起看地圖" })).toBeTruthy();
    expect(card.contains(screen.getByRole("searchbox", { name: "搜尋地點或地址" }))).toBe(false);

    const tabs = screen.getByRole("tablist", { name: "模式" });
    expect(card.contains(tabs)).toBe(false);
    expect(screen.getByRole("tab", { name: "找集合點" }).querySelector("svg")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "A→B 路線" })).toBeNull();
    expect(tabs.querySelectorAll('[role="tab"]')).toHaveLength(2);

    await user.click(screen.getByRole("tab", { name: "到指定地點" }));
    expect(screen.getByRole("tab", { name: "到指定地點" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("heading", { name: "① 目的地" })).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "找集合點" }));

    const handle = screen.getByRole("button", { name: "調整面板高度" });
    await user.click(handle);
    expect(card.getAttribute("data-size")).toBe("expanded");
    expect(handle.getAttribute("aria-expanded")).toBe("true");
    expect(mapState.props?.fitPadding).toEqual({ top: 96, bottom: 504, left: 24, right: 24 });

    await user.click(handle);
    expect(card.getAttribute("data-size")).toBe("collapsed");
    expect(handle.getAttribute("aria-expanded")).toBe("false");
    expect(mapState.props?.fitPadding).toEqual({ top: 96, bottom: 200, left: 24, right: 24 });

    await user.click(handle);
    expect(card.getAttribute("data-size")).toBe("expanded");

    await finishMeeting(user);
    expect(card.getAttribute("data-size")).toBe("half");
    expect(mapState.props?.fitPadding).toEqual({ top: 96, bottom: 440, left: 24, right: 24 });

    const summary = screen.getByRole("button", { name: /台北101.*朋友A/ });
    const distanceRows = () =>
      screen.queryAllByRole("listitem").filter((item) => (item.textContent ?? "").includes("0.50 公里"));
    expect(summary.getAttribute("aria-expanded")).toBe("false");
    expect(distanceRows()).toEqual([]);

    await user.click(summary);
    expect(summary.getAttribute("aria-expanded")).toBe("true");
    expect(distanceRows().map((row) => row.textContent ?? "")).toEqual([
      expect.stringContaining("朋友A"),
      expect.stringContaining("朋友B"),
    ]);
    expect(distanceRows().every((row) => (row.textContent ?? "").includes("約 1 分鐘"))).toBe(true);
  });

  it("on a phone, the tab-bar send button runs the current mode", async () => {
    phone = true;
    const user = userEvent.setup();
    render(<App />);

    const send = screen.getByRole("button", { name: "送出" });
    const tabs = screen.getByRole("tablist", { name: "模式" });
    expect(send.parentElement).toBe(tabs.parentElement);
    expect(send.parentElement?.lastElementChild).toBe(send);
    expect((send as HTMLButtonElement).disabled).toBe(true);

    await addTwoFriends(user);
    expect((screen.getByRole("button", { name: "送出" }) as HTMLButtonElement).disabled).toBe(false);
    await user.click(screen.getByRole("button", { name: "送出" }));
    await waitFor(() => expect(fakeApi.solve).toHaveBeenCalledTimes(1));
    expect((fakeApi.solve.mock.calls[0]![0] as SolveRequest).destination).toBeUndefined();

    await user.click(screen.getByRole("tab", { name: "到指定地點" }));
    expect((screen.getByRole("button", { name: "送出" }) as HTMLButtonElement).disabled).toBe(true);
    await clickMap(user, 121.56, 25.03);
    await clickMap(user, 121.57, 25.04);
    fakeApi.solve.mockClear();
    const fixedSend = screen.getByRole("button", { name: "送出" });
    expect((fixedSend as HTMLButtonElement).disabled).toBe(false);
    await user.click(fixedSend);
    await waitFor(() => expect(fakeApi.solve).toHaveBeenCalledTimes(1));
    expect((fakeApi.solve.mock.calls[0]![0] as SolveRequest).destination).toEqual(
      expect.objectContaining({ lng: 121.56, lat: 25.03 }),
    );
  });

  it("shows the network message when the backend is unreachable", async () => {
    fakeApi.graphStatus.mockRejectedValue(new Error("offline"));
    render(<App />);

    expect(await screen.findByText("無法連線到後端，請確認後端已啟動")).toBeTruthy();
  });

  const places: Record<string, { name: string; address: string; lat: number; lng: number }> = {
    台北車站: { name: "台北車站", address: "臺北市中正區", lat: 25.0478, lng: 121.517 },
    台北101: { name: "台北101", address: "臺北市信義區", lat: 25.034, lng: 121.5645 },
    高雄駁二: { name: "高雄駁二", address: "高雄市鹽埕區", lat: 22.6195, lng: 120.2816 },
  };

  async function searchPlace(user: UserEvent, query: string): Promise<void> {
    const input = screen.getByRole("searchbox", { name: "搜尋地點或地址" });
    await user.clear(input);
    await user.type(input, query);
    await user.click(screen.getByRole("button", { name: "搜尋" }));
  }

  it("shows 加為朋友 as text in meeting mode, with no switch button", () => {
    render(<App />);

    expect(screen.getByText("加為朋友")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /放到/ })).toBeNull();
  });

  it("offers 目的地 as the search target before a destination is set", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("tab", { name: "到指定地點" }));

    expect(screen.getByRole("button", { name: "放到：目的地（點一下切換）" })).toBeTruthy();
    expect(screen.getByRole("searchbox", { name: "搜尋地點或地址" }).getAttribute("placeholder")).toContain(
      "搜尋目的地",
    );
  });

  it("adds a person without moving the destination, then moves the destination when that target is chosen", async () => {
    fakeApi.geocode.mockImplementation((q: string) => {
      const place = places[q];
      return Promise.resolve(place ? [place] : []);
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("tab", { name: "到指定地點" }));

    await searchPlace(user, "台北車站");
    expect(await screen.findByText("台北車站")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "名字" })).toBeNull();

    expect(await screen.findByRole("button", { name: "放到：出發的人（點一下切換）" })).toBeTruthy();
    await searchPlace(user, "台北101");
    expect(await screen.findByRole("textbox", { name: "名字" })).toHaveProperty("value", "台北101");
    expect(screen.getByText("台北車站")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "② 出發的人（1/10）" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "放到：出發的人（點一下切換）" }));
    expect(screen.getByRole("button", { name: "放到：目的地（點一下切換）" })).toBeTruthy();
    expect(screen.getByRole("searchbox", { name: "搜尋地點或地址" }).getAttribute("placeholder")).toContain(
      "搜尋目的地",
    );

    await searchPlace(user, "高雄駁二");
    expect(await screen.findByText("高雄駁二")).toBeTruthy();
    expect(screen.queryByText("台北車站")).toBeNull();
    expect(screen.getByRole("textbox", { name: "名字" })).toHaveProperty("value", "台北101");
  });

  const nearby = [
    { name: "台北101觀景台", category: "景點", lng: 121.5645, lat: 25.0336, county: "臺北市", district: "信義區" },
    { name: "四四南村", category: "景點", lng: 121.5622, lat: 25.0322, county: "臺北市", district: "信義區" },
  ];
  const coffee = [
    { name: "示範咖啡", category: "咖啡店", lng: 121.5638, lat: 25.0342, county: "臺北市", district: "信義區" },
  ];

  it("shows nearby attractions when the empty search box is focused", async () => {
    fakeApi.suggest.mockResolvedValue(nearby);
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("searchbox", { name: "搜尋地點或地址" }));

    expect(await screen.findByRole("listbox", { name: "地點建議" })).toBeTruthy();
    expect(screen.getByRole("option", { name: /台北101觀景台/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /四四南村/ })).toBeTruthy();
    expect(screen.getAllByText("景點 · 信義區")).toHaveLength(2);
    await waitFor(() => expect(fakeApi.suggest).toHaveBeenCalledWith("", [120.96, 23.7], null));
  });

  it("shows suggestions for the text typed in the search box", async () => {
    fakeApi.suggest.mockImplementation((q: string) => Promise.resolve(q === "咖啡" ? coffee : []));
    const user = userEvent.setup();
    render(<App />);

    await user.type(screen.getByRole("searchbox", { name: "搜尋地點或地址" }), "咖啡");

    expect(await screen.findByRole("listbox", { name: "地點建議" })).toBeTruthy();
    expect(screen.getByRole("option", { name: /示範咖啡/ })).toBeTruthy();
    expect(screen.getByText("咖啡店 · 信義區")).toBeTruthy();
    await waitFor(() => expect(fakeApi.suggest).toHaveBeenCalledWith("咖啡", [120.96, 23.7], null));
  });

  it("shows the traditional place when the search is typed in simplified characters", async () => {
    const metro = {
      name: "捷運市政府站",
      category: "景點",
      lng: 121.5659,
      lat: 25.0408,
      county: "臺北市",
      district: "信義區",
    };
    fakeApi.suggest.mockImplementation((q: string) => Promise.resolve(q === "地铁" ? [metro] : []));
    const user = userEvent.setup();
    render(<App />);

    await user.type(screen.getByRole("searchbox", { name: "搜尋地點或地址" }), "地铁");

    expect(await screen.findByRole("option", { name: /捷運市政府站/ })).toBeTruthy();
    expect(screen.getByText("景點 · 信義區")).toBeTruthy();
    await waitFor(() => expect(fakeApi.suggest).toHaveBeenCalledWith("地铁", [120.96, 23.7], null));
  });

  it("places a friend when the online search is typed in simplified characters", async () => {
    fakeApi.suggest.mockResolvedValue([]);
    fakeApi.geocode.mockImplementation((q: string) =>
      Promise.resolve(
        q === "地铁" ? [{ name: "捷運市政府站", address: "臺北市信義區", lat: 25.0408, lng: 121.5659 }] : [],
      ),
    );
    const user = userEvent.setup();
    render(<App />);

    await searchPlace(user, "地铁");

    expect(await screen.findByRole("textbox", { name: "朋友名字" })).toHaveProperty("value", "捷運市政府站");
    expect(fakeApi.geocode).toHaveBeenCalledWith("地铁", null);
  });

  it("adds a friend when a suggestion is clicked in 找集合點", async () => {
    fakeApi.suggest.mockResolvedValue(nearby);
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("searchbox", { name: "搜尋地點或地址" }));
    await user.click(await screen.findByRole("option", { name: /台北101觀景台/ }));

    expect(await screen.findByRole("textbox", { name: "朋友名字" })).toHaveProperty("value", "台北101觀景台");
    expect(screen.queryByRole("listbox", { name: "地點建議" })).toBeNull();
    expect(screen.getByRole("searchbox", { name: "搜尋地點或地址" })).toHaveProperty("value", "");
  });

  it("picks the first suggestion with ArrowDown and Enter", async () => {
    fakeApi.suggest.mockResolvedValue(nearby);
    fakeApi.geocode.mockClear();
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("searchbox", { name: "搜尋地點或地址" }));
    await screen.findByRole("option", { name: /台北101觀景台/ });
    await user.keyboard("{ArrowDown}{Enter}");

    expect(await screen.findByRole("textbox", { name: "朋友名字" })).toHaveProperty("value", "台北101觀景台");
    expect(fakeApi.geocode).not.toHaveBeenCalled();
  });

  it("runs a place search on Enter when no suggestion is highlighted", async () => {
    fakeApi.suggest.mockResolvedValue(nearby);
    fakeApi.geocode.mockClear();
    const user = userEvent.setup();
    render(<App />);

    const input = screen.getByRole("searchbox", { name: "搜尋地點或地址" });
    await user.type(input, "台北");
    expect(await screen.findByRole("listbox", { name: "地點建議" })).toBeTruthy();
    await user.keyboard("{Enter}");

    await waitFor(() => expect(fakeApi.geocode).toHaveBeenCalledWith("台北", null));
    expect(screen.queryByRole("textbox", { name: "朋友名字" })).toBeNull();
    expect(screen.queryByRole("listbox", { name: "地點建議" })).toBeNull();
  });

  it("explains the animation with a legend, textbook words, and pseudocode", async () => {
    const user = userEvent.setup();
    render(<App />);
    await finishMeeting(user);

    const legend = screen.getByRole("figure", { name: "動畫圖例" });
    expect(legend.textContent).toContain("已確定（settled）");
    expect(legend.textContent).toContain("待確認（frontier）");
    expect(legend.textContent).toContain("尚未探索");
    expect(legend.textContent).toContain("各自從自己的位置跑一次");

    await user.click(screen.getByText("演算法細節"));
    expect(screen.getAllByText(/已確定路口（settled）/)).toHaveLength(2);
    expect(screen.getAllByText(/待確認路口（frontier）/)).toHaveLength(2);
    expect(screen.getAllByText(/已檢查道路（relaxation）/)).toHaveLength(2);
    expect(screen.getByText(/每人的已確定路口數一樣/)).toBeTruthy();

    await user.click(screen.getByText("虛擬碼"));
    expect(screen.getByRole("listitem", { current: "step" }).textContent).toContain("搜尋結束");
  });

  it("steps one intersection at a time, seeks, and toggles playback from the keyboard", async () => {
    const user = userEvent.setup();
    render(<App />);
    await addTwoFriends(user);
    await user.click(screen.getByRole("button", { name: "找集合點" }));

    expect(await screen.findByRole("button", { name: "❚❚ 暫停" })).toBeTruthy();
    expect(screen.getByText("第 0／1 步")).toBeTruthy();
    expect((screen.getByRole("button", { name: "看結果" }) as HTMLButtonElement).disabled).toBe(false);
    await user.click(screen.getByRole("button", { name: "重播" }));
    expect(screen.getByText("第 0／1 步")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "逐路口", checked: true })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "下一步" }));
    expect(screen.getByText("第 1／1 步")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "上一步" }));
    expect(screen.getByText("第 0／1 步")).toBeTruthy();

    fireEvent.change(screen.getByRole("slider", { name: "播放進度" }), { target: { value: "1000" } });
    expect(screen.getByText("第 1／1 步")).toBeTruthy();
    expect((screen.getByRole("button", { name: "看結果" }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByText("第 1／1 步"));
    await user.keyboard(" ");
    expect(screen.getByRole("button", { name: "❚❚ 暫停" })).toBeTruthy();

    const box = screen.getByRole("searchbox", { name: "搜尋地點或地址" });
    await user.click(box);
    await user.keyboard(" ");
    expect(box).toHaveProperty("value", " ");
    expect(screen.getByRole("button", { name: "❚❚ 暫停" })).toBeTruthy();

    box.blur();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("button", { name: "▶ 繼續" })).toBeTruthy();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByText("第 1／1 步")).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "一段" }));
    expect(screen.getByRole("radio", { name: "一段", checked: true })).toBeTruthy();
  });

  it("closes the suggestion list on Escape", async () => {
    fakeApi.suggest.mockResolvedValue(nearby);
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("searchbox", { name: "搜尋地點或地址" }));
    await screen.findByRole("listbox", { name: "地點建議" });
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("listbox", { name: "地點建議" })).toBeNull();
  });

  it("shows the 集合點 as 縣市 區 and the road, and opens Google Maps at its coordinates", async () => {
    solveWithPlaces([NEAR_CAFE]);
    const user = userEvent.setup();
    render(<App />);
    await addTwoFriends(user);

    expect(screen.queryByRole("link", { name: "臺北市 信義區 信義路" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "找集合點" }));
    await user.click(await screen.findByRole("button", { name: "看結果" }));
    await screen.findByRole("heading", { name: /^集合點：/, hidden: true });

    const link = screen.getByRole("link", { name: "臺北市 信義區 信義路" });
    expect(link.textContent).toBe("臺北市 信義區 信義路");
    expect(link.getAttribute("href")).toBe("https://www.google.com/maps/search/?api=1&query=25.04,121.55");
    expect(link.getAttribute("target")).toBe("_blank");
    const card = screen.getByRole("heading", { name: /^集合點：/ }).closest("section");
    expect(card?.textContent ?? "").not.toContain("近的咖啡");
    expect(screen.queryByRole("list", { name: "附近地點" })).toBeNull();
  });

  it("shows a 附近地點 hint after 找集合點 and keeps the list closed until that hint is clicked", async () => {
    solveWithPlaces([FAR_PARK, MID_SHOP, NEAR_CAFE]);
    const user = userEvent.setup();
    render(<App />);
    await addTwoFriends(user);

    expect(screen.queryByRole("button", { name: "查看附近地點" })).toBeNull();
    expect(screen.queryByRole("list", { name: "附近地點" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "附近地點" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "找集合點" }));
    await user.click(await screen.findByRole("button", { name: "看結果" }));
    await screen.findByRole("heading", { name: /^集合點：/, hidden: true });

    expect(screen.queryByRole("dialog", { name: "附近地點" })).toBeNull();
    expect(screen.queryByRole("list", { name: "附近地點" })).toBeNull();
    expect(screen.queryByRole("link", { name: /近的咖啡/ })).toBeNull();

    await user.click(screen.getByRole("button", { name: "查看附近地點" }));

    const list = screen.getByRole("list", { name: "附近地點" });
    const names = within(list).getAllByRole("link").map((link) => link.textContent ?? "");
    expect(names[0]).toContain("近的咖啡");
    expect(names[1]).toContain("中間的店");
    expect(names[2]).toContain("遠的公園");
    expect(within(list).getByText("咖啡店 · 40 公尺")).toBeTruthy();
    expect(within(list).getByText("餐廳 · 180 公尺")).toBeTruthy();
    expect(within(list).getByText("公園 · 420 公尺")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "附近地點" })).toBeNull();
  });

  it("opens the first 附近地點 in Google Maps at its coordinates", async () => {
    solveWithPlaces([FAR_PARK, NEAR_CAFE]);
    const user = userEvent.setup();
    render(<App />);
    await finishMeeting(user);

    await user.click(screen.getByRole("button", { name: "查看附近地點" }));
    const first = within(screen.getByRole("list", { name: "附近地點" })).getAllByRole("link")[0];
    expect(first?.textContent).toContain("近的咖啡");
    expect(first?.getAttribute("href")).toBe("https://www.google.com/maps/search/?api=1&query=25.041,121.551");
    expect(first?.getAttribute("target")).toBe("_blank");
  });

  it("lists every 附近地點 the result already has, nearest first", async () => {
    const extra: NearbyPlace[] = [450, 80, 200, 120].map((distance, index) => ({
      place_id: `extra-${distance}`,
      name: `地點${index + 1}`,
      category: "餐廳",
      lon: 121.55,
      lat: 25.04 + index * 0.001,
      distance_m: distance,
    }));
    solveWithPlaces([FAR_PARK, ...extra, NEAR_CAFE]);
    const user = userEvent.setup();
    render(<App />);
    await finishMeeting(user);

    await user.click(screen.getByRole("button", { name: "查看附近地點" }));
    const names = within(screen.getByRole("list", { name: "附近地點" }))
      .getAllByRole("link")
      .map((link) => link.textContent ?? "");
    expect(names).toHaveLength(6);
    expect(names[0]).toContain("近的咖啡");
    expect(names[5]).toContain("地點1");
  });

  it("says when the 集合點 has no 附近地點", async () => {
    solveWithPlaces([]);
    const user = userEvent.setup();
    render(<App />);
    await finishMeeting(user);

    expect(screen.queryByRole("list", { name: "附近地點" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "查看附近地點" }));

    const region = screen.getByRole("region", { name: "附近地點" });
    expect(within(region).getByText("附近 500 公尺內沒有找到地點")).toBeTruthy();
    expect(within(region).queryByRole("link")).toBeNull();
    expect(screen.queryByRole("dialog", { name: "附近地點" })).toBeNull();
  });

  it("keeps the next 集合點's 附近地點 hidden until the hint is clicked", async () => {
    let solves = 0;
    fakeApi.solve.mockImplementation((req: SolveRequest) => {
      solves += 1;
      fakeApi.playback.mockResolvedValue(
        playbackFor(req.friends.map((friend) => ({ friendId: friend.friend_id, color: friend.color }))),
      );
      const ok = solveOk(req);
      ok.run_id = `run-${solves}`;
      ok.nearby_places = [NEAR_CAFE];
      return Promise.resolve(ok);
    });
    const user = userEvent.setup();
    render(<App />);
    await finishMeeting(user);

    await user.click(screen.getByRole("button", { name: "查看附近地點" }));
    expect(screen.getByRole("link", { name: /近的咖啡/ })).toBeTruthy();

    await clickMap(user, 121.52, 25.05);
    await user.click(screen.getByRole("button", { name: "在這裡加人" }));
    await user.click(screen.getByRole("button", { name: "重新計算" }));
    await user.click(await screen.findByRole("button", { name: "看結果" }));

    expect(screen.getByRole("button", { name: "查看附近地點" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "附近地點" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "附近地點" })).toBeNull();
  });

  it("hides the 附近地點 hint away from 找集合點", async () => {
    solveWithPlaces([NEAR_CAFE]);
    const user = userEvent.setup();
    render(<App />);
    await finishMeeting(user);
    expect(screen.getByRole("button", { name: "查看附近地點" })).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: "到指定地點" }));
    expect(screen.queryByRole("button", { name: "查看附近地點" })).toBeNull();

    await user.click(screen.getByRole("tab", { name: "找集合點" }));
    expect(screen.getByRole("button", { name: "查看附近地點" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "附近地點" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "附近地點" })).toBeNull();
  });

  it("shows the 附近地點 hint on the map after 找集合點 on a phone", async () => {
    phone = true;
    solveWithPlaces([NEAR_CAFE]);
    const user = userEvent.setup();
    render(<App />);
    await finishMeeting(user);

    const hint = screen.getByRole("button", { name: "查看附近地點" });
    expect(screen.getByRole("region", { name: "控制面板" }).contains(hint)).toBe(false);
    expect(screen.queryByRole("dialog", { name: "附近地點" })).toBeNull();

    await user.click(hint);
    expect(screen.getByRole("link", { name: /近的咖啡/ })).toBeTruthy();
  });

  const offIsland = "不在台灣本島";

  it("refuses a click in the sea west of Taiwan and does not check it", async () => {
    const user = userEvent.setup();
    render(<App />);

    await clickMap(user, 120.2, 24.5);

    expect(screen.getByRole("alert").textContent).toBe(offIsland);
    expect(screen.queryByRole("button", { name: "在這裡加人" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "朋友名字" })).toBeNull();
    expect(fakeApi.snapCheck).not.toHaveBeenCalled();
  });

  it("refuses a map click off Taiwan island and does not check it", async () => {
    const user = userEvent.setup();
    render(<App />);

    await clickMap(user, 119.566, 23.569);

    expect(screen.getByRole("alert").textContent).toBe(offIsland);
    expect(screen.queryByRole("button", { name: "在這裡加人" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "朋友名字" })).toBeNull();
    expect(fakeApi.snapCheck).not.toHaveBeenCalled();

    await user.click(screen.getByRole("tab", { name: "到指定地點" }));
    await clickMap(user, 118.317, 24.449);

    expect(screen.getByRole("alert").textContent).toBe(offIsland);
    expect(screen.getByText("在地圖上點一下放目的地")).toBeTruthy();
    expect(fakeApi.snapCheck).not.toHaveBeenCalled();
  });

  it("refuses a search result off Taiwan island and does not check it", async () => {
    fakeApi.geocode.mockResolvedValue([{ name: "廈門", address: "福建省", lat: 24.479, lng: 118.089 }]);
    const user = userEvent.setup();
    render(<App />);

    await user.type(screen.getByRole("searchbox", { name: "搜尋地點或地址" }), "廈門");
    await user.click(screen.getByRole("button", { name: "搜尋" }));

    expect((await screen.findByRole("alert")).textContent).toBe(offIsland);
    expect(screen.queryByRole("textbox", { name: "朋友名字" })).toBeNull();
    expect(screen.queryByRole("button", { name: /廈門/ })).toBeNull();
    expect(fakeApi.snapCheck).not.toHaveBeenCalled();
  });

  it("places the on-island search result and leaves out the one off the island", async () => {
    fakeApi.geocode.mockResolvedValue([
      { name: "馬公", address: "澎湖縣", lat: 23.569, lng: 119.566 },
      { name: "台北車站", address: "臺北市中正區", lat: 25.0478, lng: 121.517 },
    ]);
    const user = userEvent.setup();
    render(<App />);

    await user.type(screen.getByRole("searchbox", { name: "搜尋地點或地址" }), "車站");
    await user.click(screen.getByRole("button", { name: "搜尋" }));

    expect(await screen.findByRole("textbox", { name: "朋友名字" })).toHaveProperty("value", "台北車站");
    expect(screen.queryByText("馬公")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not offer a suggestion off Taiwan island", async () => {
    fakeApi.suggest.mockResolvedValue([
      { name: "南竿天后宮", category: "景點", lng: 119.95, lat: 26.16, county: "連江縣", district: "南竿鄉" },
    ]);
    const user = userEvent.setup();
    render(<App />);

    await user.type(screen.getByRole("searchbox", { name: "搜尋地點或地址" }), "南竿");

    expect((await screen.findByRole("alert")).textContent).toBe(offIsland);
    expect(screen.queryByRole("option", { name: /南竿天后宮/ })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "朋友名字" })).toBeNull();
  });
});
