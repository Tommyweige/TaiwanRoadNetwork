// @vitest-environment jsdom

import { useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Friend } from "../components/friends";
import type { MetroRoute, SolveOk } from "../types/api";
import { Player } from "../animation/player";
import { emptyPreparedRun, prepareRun } from "./prepare";
import MapView, { type MapRun } from "./MapView";

const overlayCalls = vi.hoisted(() => ({
  props: [] as { layers?: { id: string; props: { parameters?: Record<string, unknown> } }[] }[],
}));

const cameraCalls = vi.hoisted(() => ({
  easeTo: [] as { duration?: number }[],
  fitBounds: [] as { duration?: number }[],
  flyTo: [] as { duration?: number }[],
  zoomIn: [] as { duration?: number }[],
  zoomOut: [] as { duration?: number }[],
}));

const mapCalls = vi.hoisted(() => ({
  handlers: {} as Record<string, Array<() => void>>,
  added: [] as {
    id: string;
    type?: string;
    beforeId?: string;
    layout?: { visibility?: string; "text-field"?: unknown; "line-cap"?: unknown; "line-join"?: unknown };
    paint?: {
      "line-color"?: unknown;
      "line-dasharray"?: unknown;
      "line-opacity"?: unknown;
      "text-opacity"?: unknown;
    };
  }[],
  sources: {} as Record<string, { type: string; data: unknown }>,
  layout: [] as { id: string; name: string; value: unknown }[],
  paint: [] as { id: string; name: string; value: unknown }[],
  options: null as null | { maxBounds?: [[number, number], [number, number]] },
  minZoom: 0,
  styles: [] as string[],
}));

vi.mock("@deck.gl/maplibre", () => ({
  MapLibreOverlay: class {
    setProps(props: { layers?: { id: string; props: { parameters?: Record<string, unknown> } }[] }) {
      overlayCalls.props.push(props);
    }
    pickObject() {
      return null;
    }
    onAdd() {
      return document.createElement("div");
    }
    onRemove() {}
  },
}));

vi.mock("./maplibreSetup", () => {
  class Map {
    container: HTMLElement;
    zoom = 7;
    minZoom = 0;
    constructor(options: { container: HTMLElement; style?: string; maxBounds?: [[number, number], [number, number]] }) {
      this.container = options.container;
      mapCalls.options = options;
      if (options.style) mapCalls.styles.push(options.style);
    }
    setStyle(style: string) {
      mapCalls.styles.push(style);
      return this;
    }
    on(event: string, cb: () => void) {
      (mapCalls.handlers[event] ??= []).push(cb);
      return this;
    }
    off() {
      return this;
    }
    addControl(control: { onAdd?: (map: Map) => HTMLElement }) {
      const el = control.onAdd?.(this);
      if (el) this.container.appendChild(el);
      return this;
    }
    remove() {}
    getContainer() {
      return this.container;
    }
    getZoom() {
      return this.zoom;
    }
    setZoom(zoom: number) {
      this.zoom = zoom;
    }
    getMaxZoom() {
      return 22;
    }
    getMinZoom() {
      return this.minZoom;
    }
    setMinZoom(zoom: number) {
      this.minZoom = zoom;
      mapCalls.minZoom = zoom;
    }
    setMaxBounds(bounds: [[number, number], [number, number]]) {
      if (mapCalls.options) mapCalls.options.maxBounds = bounds;
    }
    getBounds() {
      return {
        getWest: () => 120,
        getSouth: () => 22,
        getEast: () => 122,
        getNorth: () => 25,
      };
    }
    getStyle() {
      return {
        layers: [
          { id: "background", type: "background" },
          { id: "railway_dashline", type: "line" },
          { id: "highway_name_other", type: "symbol", layout: { "text-field": "{name}" } },
          ...mapCalls.added.map((layer) => ({ id: layer.id, type: "line" })),
        ],
      };
    }
    getSource(id: string) {
      const source = mapCalls.sources[id];
      if (!source) return undefined;
      return {
        type: source.type,
        setData(data: unknown) {
          source.data = data;
        },
      };
    }
    addSource(id: string, source: { type: string; data: unknown }) {
      mapCalls.sources[id] = source;
    }
    addLayer(layer: (typeof mapCalls.added)[number], beforeId?: string) {
      mapCalls.added.push({ ...layer, beforeId });
    }
    getLayer(id: string) {
      return mapCalls.added.find((layer) => layer.id === id);
    }
    setLayoutProperty(id: string, name: string, value: unknown) {
      mapCalls.layout.push({ id, name, value });
    }
    setPaintProperty(id: string, name: string, value: unknown) {
      mapCalls.paint.push({ id, name, value });
    }
    project(point: [number, number]) {
      return { x: point[0], y: point[1] };
    }
    easeTo(options: { duration?: number }) {
      cameraCalls.easeTo.push(options);
      return this;
    }
    fitBounds(_bounds: unknown, options: { duration?: number }) {
      cameraCalls.fitBounds.push(options);
      return this;
    }
    flyTo(options: { duration?: number }) {
      cameraCalls.flyTo.push(options);
      return this;
    }
    zoomIn(options: { duration?: number }) {
      cameraCalls.zoomIn.push(options);
      return this;
    }
    zoomOut(options: { duration?: number }) {
      cameraCalls.zoomOut.push(options);
      return this;
    }
  }

  class Popup {
    on() {
      return this;
    }
    remove() {
      return this;
    }
    isOpen() {
      return false;
    }
    setLngLat() {
      return this;
    }
    setText() {
      return this;
    }
    setDOMContent() {
      return this;
    }
    addTo() {
      return this;
    }
  }

  class Marker {
    private el: HTMLElement;
    private lng = 0;
    private lat = 0;
    constructor(options?: { element?: HTMLElement }) {
      this.el = options?.element ?? document.createElement("div");
    }
    setLngLat(lngLat: [number, number]) {
      this.lng = lngLat[0];
      this.lat = lngLat[1];
      return this;
    }
    addTo() {
      document.body.appendChild(this.el);
      return this;
    }
    on() {
      return this;
    }
    getElement() {
      return this.el;
    }
    getLngLat() {
      return { lng: this.lng, lat: this.lat };
    }
    private offset = { x: 0, y: 0 };
    getOffset() {
      return this.offset;
    }
    setOffset(offset: [number, number]) {
      this.offset = { x: offset[0], y: offset[1] };
      return this;
    }
    remove() {
      this.el.remove();
    }
  }

  class NavigationControl {
    onAdd() {
      const group = document.createElement("div");
      group.className = "maplibregl-ctrl maplibregl-ctrl-group";
      for (const [className, label] of [
        ["maplibregl-ctrl-zoom-in", "Zoom in"],
        ["maplibregl-ctrl-zoom-out", "Zoom out"],
      ] as const) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = className;
        button.setAttribute("aria-label", label);
        group.appendChild(button);
      }
      return group;
    }
    onRemove() {}
  }

  class AttributionControl {
    onAdd() {
      const details = document.createElement("details");
      details.className = "maplibregl-ctrl maplibregl-ctrl-attrib maplibregl-compact maplibregl-compact-show";
      details.setAttribute("open", "");
      const summary = document.createElement("summary");
      summary.className = "maplibregl-ctrl-attrib-button";
      summary.setAttribute("aria-label", "Toggle attribution");
      details.appendChild(summary);
      return details;
    }
    onRemove() {}
  }

  return {
    maplibregl: { Map, Popup, Marker, NavigationControl, AttributionControl, LngLatBounds: class {} },
  };
});

const names = ["放大", "縮小", "地圖圖層", "對準標記", "地圖出處"];

function renderMap() {
  return render(
    <MapView markers={[]} run={null} onMapClick={() => {}} onMoveMarker={() => {}} />,
  );
}

const friendA: Friend = { id: "a", slot: 0, name: "朋友A", color: "#00E5FF", lng: 121.5, lat: 25 };
const friendB: Friend = { id: "b", slot: 1, name: "朋友B", color: "#FF2BD6", lng: 121.7, lat: 25.2 };

function reducedMotion(reduced: boolean) {
  window.matchMedia = (query: string) =>
    ({
      matches: query.includes("prefers-reduced-motion") ? reduced : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
    }) as MediaQueryList;
}

describe("map capsule", () => {
  beforeEach(() => {
    localStorage.clear();
    mapCalls.handlers = {};
    mapCalls.options = null;
    mapCalls.minZoom = 0;
    mapCalls.added.length = 0;
    mapCalls.layout.length = 0;
    mapCalls.paint.length = 0;
    mapCalls.styles.length = 0;
    for (const key of Object.keys(mapCalls.sources)) delete mapCalls.sources[key];
    cameraCalls.easeTo.length = 0;
    cameraCalls.fitBounds.length = 0;
    cameraCalls.flyTo.length = 0;
    cameraCalls.zoomIn.length = 0;
    cameraCalls.zoomOut.length = 0;
    overlayCalls.props.length = 0;
    reducedMotion(false);
  });

  afterEach(() => {
    cleanup();
    Reflect.deleteProperty(window, "matchMedia");
  });

  it("labels the selected point with 縣市 and 區, a Google Maps pin, and opens Google Maps there", () => {
    render(
      <MapView
        markers={[]}
        run={null}
        onMapClick={() => {}}
        onMoveMarker={() => {}}
        pointLabel={{
          text: "臺北市 信義區",
          href: "https://www.google.com/maps/search/?api=1&query=25.04,121.55",
          lon: 121.55,
          lat: 25.04,
        }}
      />,
    );

    const link = screen.getByRole("link", { name: "臺北市 信義區，Google 地圖" });
    expect(link.textContent).toBe("臺北市 · 信義區");
    expect(link.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(link.getAttribute("href")).toBe("https://www.google.com/maps/search/?api=1&query=25.04,121.55");
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("names every control in Chinese and starts with attribution folded", () => {
    renderMap();
    expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(names);
    expect(screen.getByRole("button", { name: "地圖出處" }).getAttribute("aria-expanded")).toBe("false");
  });

  it("renders the layers button into a host, and inline in the capsule when no host is given", async () => {
    const user = userEvent.setup();
    const { unmount } = renderMap();
    const inlineLayers = screen.getByRole("button", { name: "地圖圖層" });
    expect(screen.getByRole("button", { name: "放大" }).parentElement?.contains(inlineLayers)).toBe(true);
    unmount();

    const host = document.createElement("div");
    document.body.appendChild(host);
    render(<MapView markers={[]} run={null} onMapClick={() => {}} onMoveMarker={() => {}} layersHost={host} />);
    const hostedLayers = screen.getByRole("button", { name: "地圖圖層" });
    expect(host.contains(hostedLayers)).toBe(true);
    expect(screen.getByRole("button", { name: "放大" }).parentElement?.contains(hostedLayers)).toBe(false);
    await user.click(hostedLayers);
    expect(host.contains(screen.getByRole("checkbox", { name: "河流湖泊" }))).toBe(true);
    host.remove();
  });

  it("moves zoom, locate, and attribution into a controls host", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(<MapView markers={[]} run={null} onMapClick={() => {}} onMoveMarker={() => {}} controlsHost={host} />);
    for (const name of names) {
      expect(host.contains(screen.getByRole("button", { name }))).toBe(true);
    }
    expect(document.querySelector(".map-wrap .map-capsule")).toBeNull();
    host.remove();
  });

  it("makes flyTo, fitBounds and easeTo instant when the user prefers reduced motion", async () => {
    reducedMotion(true);
    const user = userEvent.setup();
    const { unmount } = render(
      <MapView
        markers={[friendA]}
        run={null}
        camera={{ event: "search-pick", seq: 1 }}
        onMapClick={() => {}}
        onMoveMarker={() => {}}
      />,
    );
    expect(cameraCalls.easeTo.map((call) => call.duration)).toEqual([0]);
    await user.click(screen.getByRole("button", { name: "對準標記" }));
    await user.click(screen.getByRole("button", { name: "放大" }));
    await user.click(screen.getByRole("button", { name: "縮小" }));
    expect(cameraCalls.fitBounds.map((call) => call.duration)).toEqual([0]);
    expect(cameraCalls.zoomIn.map((call) => call.duration)).toEqual([0]);
    expect(cameraCalls.zoomOut.map((call) => call.duration)).toEqual([0]);
    expect(cameraCalls.flyTo).toEqual([]);
    unmount();

    cameraCalls.fitBounds.length = 0;
    render(
      <MapView
        markers={[friendA, friendB]}
        run={null}
        camera={{ event: "search-pick", seq: 1 }}
        onMapClick={() => {}}
        onMoveMarker={() => {}}
      />,
    );
    expect(cameraCalls.fitBounds.map((call) => call.duration)).toEqual([0]);
  });

  it("keeps camera durations when reduced motion is not requested", async () => {
    reducedMotion(false);
    const user = userEvent.setup();
    render(
      <MapView
        markers={[friendA, friendB]}
        run={null}
        camera={{ event: "search-pick", seq: 1 }}
        onMapClick={() => {}}
        onMoveMarker={() => {}}
      />,
    );
    await user.click(screen.getByRole("button", { name: "對準標記" }));
    await user.click(screen.getByRole("button", { name: "放大" }));
    await user.click(screen.getByRole("button", { name: "縮小" }));
    expect(cameraCalls.fitBounds.map((call) => call.duration)).toEqual([800, 600]);
    expect(cameraCalls.zoomIn.map((call) => call.duration)).toEqual([500]);
    expect(cameraCalls.zoomOut.map((call) => call.duration)).toEqual([500]);
  });

  it("spreads a clear ring during search instead of a light that covers the map", async () => {
    reducedMotion(true);
    const stops: { offset: number; color: string }[] = [];
    const proto = HTMLCanvasElement.prototype;
    const getContext = proto.getContext;
    const toDataURL = proto.toDataURL;
    proto.getContext = (() => ({
      createRadialGradient: () => ({
        addColorStop(offset: number, color: string) {
          stops.push({ offset, color });
        },
      }),
      fillRect() {},
      fillStyle: "",
    })) as unknown as typeof proto.getContext;
    proto.toDataURL = () => "data:image/png;base64,AAAA";
    const spreadLayer = () =>
      overlayCalls.props.flatMap((props) => props.layers ?? []).find((layer) => layer.id === "search-spread");
    try {
      render(
        <MapView markers={[friendA]} run={null} searching onMapClick={() => {}} onMoveMarker={() => {}} />,
      );
      // deck.gl is loaded with import() after the map is created.
      await waitFor(() => expect(spreadLayer()).toBeDefined());
    } finally {
      proto.getContext = getContext;
      proto.toDataURL = toDataURL;
    }
    const spread = spreadLayer();
    expect(spread?.props.parameters).toMatchObject({
      blendColorSrcFactor: "src-alpha",
      blendColorDstFactor: "one-minus-src-alpha",
    });
    expect(stops.map((stop) => stop.color)).toEqual([
      "rgba(255,255,255,0)",
      "rgba(255,255,255,0)",
      "rgba(255,255,255,0.55)",
      "rgba(255,255,255,0)",
    ]);
  });

  it("lets the map zoom out past Taiwan", () => {
    renderMap();
    expect(mapCalls.options?.maxBounds).toBeUndefined();
    expect(mapCalls.minZoom).toBe(0);
    expect((screen.getByRole("button", { name: "縮小" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: "放大" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("switches basemap style live when prefers-color-scheme changes without remounting the map", () => {
    let light = false;
    const listeners = new Set<() => void>();
    window.matchMedia = ((query: string) => ({
      get matches() {
        return query.includes("light") ? light : false;
      },
      media: query,
      onchange: null,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;

    renderMap();
    expect(mapCalls.styles).toEqual(["https://tiles.openfreemap.org/styles/dark"]);

    act(() => {
      light = true;
      for (const fn of listeners) fn();
    });
    expect(mapCalls.styles).toEqual([
      "https://tiles.openfreemap.org/styles/dark",
      "https://tiles.openfreemap.org/styles/positron",
    ]);

    act(() => {
      light = false;
      for (const fn of listeners) fn();
    });
    expect(mapCalls.styles).toEqual([
      "https://tiles.openfreemap.org/styles/dark",
      "https://tiles.openfreemap.org/styles/positron",
      "https://tiles.openfreemap.org/styles/dark",
    ]);
  });
});

const wenhu: MetroRoute = {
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

function fireStyleLoad(): void {
  const handlers = mapCalls.handlers["style.load"] ?? [];
  handlers[handlers.length - 1]?.();
}

describe("捷運 layer", () => {
  beforeEach(() => {
    localStorage.clear();
    mapCalls.handlers = {};
    mapCalls.options = null;
    mapCalls.minZoom = 0;
    mapCalls.added.length = 0;
    mapCalls.layout.length = 0;
    mapCalls.paint.length = 0;
    mapCalls.styles.length = 0;
    for (const key of Object.keys(mapCalls.sources)) delete mapCalls.sources[key];
  });

  afterEach(() => {
    cleanup();
  });

  it("draws each line in its official color under the labels, and the 捷運 checkbox shows and hides it", async () => {
    const user = userEvent.setup();
    render(<MapView markers={[]} run={null} onMapClick={() => {}} onMoveMarker={() => {}} metroRoutes={[wenhu]} />);
    fireStyleLoad();

    const layer = mapCalls.added.find((item) => item.id === "metro-routes");
    expect(layer?.beforeId).toBe("highway_name_other");
    expect(layer?.layout?.visibility).toBe("none");
    expect(layer?.paint?.["line-color"]).toEqual(["to-color", ["get", "color"]]);
    const drawn = mapCalls.sources["metro-routes"]?.data as { features: { properties: { color: string; name: string } }[] };
    expect(drawn.features[0]?.properties).toMatchObject({ color: "#b57a25", name: "文湖線" });

    await user.click(screen.getByRole("button", { name: "地圖圖層" }));
    const toggle = screen.getByRole("checkbox", { name: "捷運" });
    expect(toggle).toHaveProperty("checked", false);
    await user.click(toggle);
    expect(toggle).toHaveProperty("checked", true);
    expect(mapCalls.layout.filter((call) => call.id === "metro-routes").at(-1)).toMatchObject({
      name: "visibility",
      value: "visible",
    });
    await user.click(toggle);
    expect(toggle).toHaveProperty("checked", false);
    expect(mapCalls.layout.filter((call) => call.id === "metro-routes").at(-1)).toMatchObject({
      name: "visibility",
      value: "none",
    });
  });

  it("shows station names under 捷運 and hides only the names when 站名 is off", async () => {
    const user = userEvent.setup();
    const named = {
      ...wenhu,
      stations: [{ name: "動物園", lon: 121.565, lat: 25.033 }],
    };
    render(<MapView markers={[]} run={null} onMapClick={() => {}} onMoveMarker={() => {}} metroRoutes={[named]} />);
    fireStyleLoad();

    const namesLayer = mapCalls.added.find((item) => item.id === "metro-stations");
    expect(namesLayer?.type).toBe("symbol");
    expect(namesLayer?.layout?.visibility).toBe("none");
    expect(namesLayer?.layout?.["text-field"]).toEqual(["get", "name"]);
    const drawn = mapCalls.sources["metro-stations"]?.data as { features: { properties: { name: string } }[] };
    expect(drawn.features.map((feature) => feature.properties.name)).toEqual(["動物園"]);

    await user.click(screen.getByRole("button", { name: "地圖圖層" }));
    const panel = screen.getByRole("group", { name: "底圖圖層" });
    const lines = within(panel).getByRole("checkbox", { name: "捷運" });
    const stationNames = within(panel).getByRole("checkbox", { name: "站名" });
    expect(within(panel).getByText("站名")).toBe(stationNames.parentElement);
    expect(lines.compareDocumentPosition(stationNames) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(lines).toHaveProperty("checked", false);
    expect(stationNames).toHaveProperty("checked", false);

    await user.click(lines);
    expect(lines).toHaveProperty("checked", true);
    expect(mapCalls.layout.filter((call) => call.id === "metro-routes").at(-1)).toMatchObject({
      name: "visibility",
      value: "visible",
    });
    expect(mapCalls.layout.filter((call) => call.id === "metro-stations").at(-1)).toMatchObject({
      name: "visibility",
      value: "visible",
    });

    await user.click(stationNames);
    expect(stationNames).toHaveProperty("checked", false);
    expect(mapCalls.layout.filter((call) => call.id === "metro-stations").at(-1)).toMatchObject({
      name: "visibility",
      value: "none",
    });
    expect(mapCalls.layout.filter((call) => call.id === "metro-routes").at(-1)).toMatchObject({
      name: "visibility",
      value: "visible",
    });

    await user.click(lines);
    expect(lines).toHaveProperty("checked", false);
    expect(stationNames).toHaveProperty("checked", false);
    expect(mapCalls.layout.filter((call) => call.id === "metro-stations").at(-1)).toMatchObject({
      name: "visibility",
      value: "none",
    });
    expect(mapCalls.layout.filter((call) => call.id === "metro-routes").at(-1)).toMatchObject({
      name: "visibility",
      value: "none",
    });
  });

  it("dims MRT line and station opacity when a run is active and restores them when cleared", () => {
    const emptyRoads = {
      nodeLon: Float64Array.from([]),
      nodeLat: Float64Array.from([]),
      edgeFrom: Int32Array.from([]),
      edgeTo: Int32Array.from([]),
      coordOffsets: Uint32Array.from([0]),
      coords: Float64Array.from([]),
    };
    const result: SolveOk = {
      status: "ok",
      run_id: "r1",
      objective: "min_sum",
      region_bbox: [121.5, 25.0, 121.6, 25.1],
      meeting: { node_id: 1, lon: 121.55, lat: 25.05, county: "臺北市", district: "信義區" },
      total_distance_m: 1000,
      max_distance_m: 500,
      tie_note: "",
      friends: [],
      nearby_places: [],
      notes: [],
    };
    const activeRun: MapRun = {
      result,
      prepared: prepareRun(emptyRoads, []),
      player: new Player([], 1000),
      animated: false,
    };
    const named = {
      ...wenhu,
      stations: [{ name: "動物園", lon: 121.565, lat: 25.033 }],
    };

    const { rerender, unmount } = render(
      <MapView markers={[]} run={null} onMapClick={() => {}} onMoveMarker={() => {}} metroRoutes={[named]} />,
    );
    fireStyleLoad();

    expect(mapCalls.added.find((l) => l.id === "metro-routes")?.paint).toMatchObject({
      "line-dasharray": [2.5, 1.5],
      "line-opacity": 0.5,
    });
    expect(mapCalls.added.find((l) => l.id === "metro-stations")?.paint).toMatchObject({
      "text-opacity": 0.95,
    });

    rerender(
      <MapView markers={[]} run={activeRun} onMapClick={() => {}} onMoveMarker={() => {}} metroRoutes={[named]} />,
    );
    expect(mapCalls.paint.filter((c) => c.id === "metro-routes" && c.name === "line-opacity").at(-1)?.value).toBe(0.3);
    expect(mapCalls.paint.filter((c) => c.id === "metro-stations" && c.name === "text-opacity").at(-1)?.value).toBe(0.78);

    rerender(
      <MapView markers={[]} run={null} onMapClick={() => {}} onMoveMarker={() => {}} metroRoutes={[named]} />,
    );
    expect(mapCalls.paint.filter((c) => c.id === "metro-routes" && c.name === "line-opacity").at(-1)?.value).toBe(0.5);
    expect(mapCalls.paint.filter((c) => c.id === "metro-stations" && c.name === "text-opacity").at(-1)?.value).toBe(0.95);

    unmount();

    // Also verify style.load while run is already active does not use a stale closure.
    mapCalls.added.length = 0;
    for (const key of Object.keys(mapCalls.sources)) delete mapCalls.sources[key];
    render(
      <MapView markers={[]} run={activeRun} onMapClick={() => {}} onMoveMarker={() => {}} metroRoutes={[named]} />,
    );
    fireStyleLoad();
    expect(mapCalls.added.find((l) => l.id === "metro-routes")?.paint?.["line-opacity"]).toBe(0.3);
    expect(mapCalls.added.find((l) => l.id === "metro-stations")?.paint?.["text-opacity"]).toBe(0.78);
  });

  it("ignores stale reveal rAF callbacks fired between render commit and useEffect cleanup on run upgrade", async () => {
    overlayCalls.props.length = 0;
    reducedMotion(false);
    const origRaf = window.requestAnimationFrame;
    const origCaf = window.cancelAnimationFrame;
    let nextId = 1;
    const rafQueue = new Map<number, FrameRequestCallback>();
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      const id = nextId++;
      rafQueue.set(id, cb);
      return id;
    }) as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = ((id: number) => {
      rafQueue.delete(id);
    }) as typeof window.cancelAnimationFrame;

    try {
      const roads = {
        nodeLon: Float64Array.of(121.5, 121.55),
        nodeLat: Float64Array.of(25.0, 25.05),
        edgeFrom: Int32Array.of(0),
        edgeTo: Int32Array.of(1),
        coordOffsets: Uint32Array.of(0, 2),
        coords: Float64Array.of(121.5, 25.0, 121.55, 25.05),
      };
      const result: SolveOk = {
        status: "ok",
        run_id: "r-upgrade",
        objective: "min_sum",
        region_bbox: [121.5, 25.0, 121.6, 25.1],
        meeting: { node_id: 1, lon: 121.55, lat: 25.05, county: "臺北市", district: "信義區" },
        total_distance_m: 1000,
        max_distance_m: 500,
        tie_note: "",
        friends: [],
        nearby_places: [],
        notes: [],
      };
      const initialPlayer = new Player([], 6000);
      initialPlayer.skipToEnd();
      const resultOnlyRun: MapRun = {
        result,
        prepared: emptyPreparedRun(),
        player: initialPlayer,
        animated: false,
        keepResultVisible: false,
      };

      const playback = [
        {
          friendId: "friend-2",
          color: "#FF2BD6",
          stepCount: 2,
          settleNode: Int32Array.of(0, 1),
          settleStep: Int32Array.of(0, 1),
          settleDist: Float64Array.of(0, 500),
          settlePredEdge: Int32Array.of(-1, 0),
          discoverNode: Int32Array.of(0, 1),
          discoverStep: Int32Array.of(0, 1),
        },
      ];
      const upgradedPlayer = new Player(playback, 6000);
      upgradedPlayer.play(performance.now());
      const upgradedRun: MapRun = {
        result,
        prepared: prepareRun(roads, playback),
        player: upgradedPlayer,
        animated: true,
        keepResultVisible: true,
        timeSliced: true,
      };

      let staleCbs: FrameRequestCallback[] = [];
      let propsBeforeStale = 0;
      let propsAfterStale = 0;
      let queuedDuringStale = 0;
      let ranStaleCheck = false;

      function Host({ run }: { run: MapRun }) {
        useLayoutEffect(() => {
          if (run !== upgradedRun) return;
          ranStaleCheck = true;
          propsBeforeStale = overlayCalls.props.length;
          const beforeQueueSize = rafQueue.size;
          for (const cb of staleCbs) cb(performance.now());
          propsAfterStale = overlayCalls.props.length;
          queuedDuringStale = rafQueue.size - beforeQueueSize;
        }, [run]);
        return <MapView markers={[]} run={run} onMapClick={() => {}} onMoveMarker={() => {}} />;
      }

      const { rerender } = render(<Host run={resultOnlyRun} />);
      await waitFor(() => expect(rafQueue.size).toBeGreaterThan(0));

      staleCbs = [...rafQueue.values()];
      rafQueue.clear();

      rerender(<Host run={upgradedRun} />);

      expect(ranStaleCheck).toBe(true);
      expect(propsAfterStale).toBe(propsBeforeStale);
      expect(queuedDuringStale).toBe(0);
    } finally {
      window.requestAnimationFrame = origRaf;
      window.cancelAnimationFrame = origCaf;
    }
  });
});
