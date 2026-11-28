import { maplibregl } from "./maplibreSetup";
import type { Friend } from "../components/friends";

type MoveHandler = (id: string, lng: number, lat: number) => void;

/** Default names are 朋友A, 朋友B, ...; their initial is the suffix, not the shared 「朋」. */
const DEFAULT_NAME = /^朋友(.+)$/u;

/** First user-perceived character of a name (code-point aware, so CJK and emoji work). */
export function avatarInitial(name: string): string {
  const trimmed = name.trim();
  const suffix = DEFAULT_NAME.exec(trimmed)?.[1];
  return Array.from(suffix ?? trimmed)[0] ?? "?";
}

/** Tooltip: drag hint, or the reason the point cannot be used. */
export function markerTitle(name: string, warning?: string): string {
  return warning ? `${name}：${warning}` : `${name}（可拖曳）`;
}

function markerElement(): HTMLDivElement {
  const el = document.createElement("div");
  el.className = "friend-marker";
  // Clicking a marker must not also add a friend on the map underneath.
  el.addEventListener("click", (e) => e.stopPropagation());
  return el;
}

/** Keeps one draggable DOM marker per friend in sync with the friend list. */
export class FriendMarkers {
  private readonly markers = new Map<string, maplibregl.Marker>();
  private onMove: MoveHandler;

  constructor(
    private readonly map: maplibregl.Map,
    onMove: MoveHandler,
  ) {
    this.onMove = onMove;
  }

  setMoveHandler(onMove: MoveHandler): void {
    this.onMove = onMove;
  }

  sync(friends: Friend[], warnings: Record<string, string> = {}): void {
    const seen = new Set<string>();
    for (const f of friends) {
      seen.add(f.id);
      let marker = this.markers.get(f.id);
      if (!marker) {
        marker = new maplibregl.Marker({ element: markerElement(), draggable: true, anchor: "center" })
          .setLngLat([f.lng, f.lat])
          .addTo(this.map);
        const m = marker;
        m.on("dragstart", () => m.getElement().classList.add("friend-marker--dragging"));
        m.on("dragend", () => {
          m.getElement().classList.remove("friend-marker--dragging");
          const p = m.getLngLat();
          this.onMove(f.id, p.lng, p.lat);
        });
        this.markers.set(f.id, marker);
      }
      const cur = marker.getLngLat();
      if (cur.lng !== f.lng || cur.lat !== f.lat) marker.setLngLat([f.lng, f.lat]);
      const el = marker.getElement();
      const warning = warnings[f.id];
      el.classList.toggle("friend-marker--warn", Boolean(warning));
      el.style.setProperty("--friend-color", f.color);
      el.textContent = avatarInitial(f.name);
      el.title = markerTitle(f.name, warning);
    }
    for (const [id, marker] of this.markers) {
      if (!seen.has(id)) {
        marker.remove();
        this.markers.delete(id);
      }
    }
  }

  destroy(): void {
    for (const m of this.markers.values()) m.remove();
    this.markers.clear();
  }
}
