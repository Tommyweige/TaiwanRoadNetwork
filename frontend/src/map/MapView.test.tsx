// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Friend } from "../components/friends";
import MapView from "./MapView";

const cameraCalls = vi.hoisted(() => ({
  easeTo: [] as { duration?: number }[],
  fitBounds: [] as { duration?: number }[],
  flyTo: [] as { duration?: number }[],
  zoomIn: [] as { duration?: number }[],
  zoomOut: [] as { duration?: number }[],
}));

vi.mock("@deck.gl/maplibre", () => ({
  MapLibreOverlay: class {
    setProps() {}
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
    constructor(options: { container: HTMLElement }) {
      this.container = options.container;
    }
    on() {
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
      return 7;
    }
    getMaxZoom() {
      return 22;
    }
    getMinZoom() {
      return 0;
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
      return { layers: [] };
    }
    setLayoutProperty() {}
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
    remove() {}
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
    cameraCalls.easeTo.length = 0;
    cameraCalls.fitBounds.length = 0;
    cameraCalls.flyTo.length = 0;
    cameraCalls.zoomIn.length = 0;
    cameraCalls.zoomOut.length = 0;
    reducedMotion(false);
  });

  afterEach(() => {
    cleanup();
    Reflect.deleteProperty(window, "matchMedia");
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
});
