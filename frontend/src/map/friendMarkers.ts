import { maplibregl } from "./maplibreSetup";
import type { Friend } from "../components/friends";
import { onTaiwanIsland } from "./island";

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

const DARK_TEXT = "#111318";
const WHITE_TEXT = "#ffffff";
const WHITE_TEXT_SHADOW = "0 1px 2px rgba(0, 0, 0, 0.55)";

/** sRGB channel 0–255 to linear light (WCAG 2 relative luminance). */
function linearChannel(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16);
  const red = linearChannel((value >> 16) & 0xff);
  const green = linearChannel((value >> 8) & 0xff);
  const blue = linearChannel(value & 0xff);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatio(first: number, second: number): number {
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Black or white text, whichever contrasts more with a `#rrggbb` fill, and the matching shadow. */
export function markerTextColor(background: string): { color: string; shadow: string } {
  const fill = relativeLuminance(background);
  const dark = contrastRatio(fill, relativeLuminance(DARK_TEXT));
  const white = contrastRatio(fill, relativeLuminance(WHITE_TEXT));
  if (white > dark) return { color: WHITE_TEXT, shadow: WHITE_TEXT_SHADOW };
  return { color: DARK_TEXT, shadow: "none" };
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
  private onRefuse: () => void;

  constructor(
    private readonly map: maplibregl.Map,
    onMove: MoveHandler,
    onRefuse: () => void = () => {},
  ) {
    this.onMove = onMove;
    this.onRefuse = onRefuse;
  }

  setMoveHandler(onMove: MoveHandler): void {
    this.onMove = onMove;
  }

  setRefuseHandler(onRefuse: () => void): void {
    this.onRefuse = onRefuse;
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
        let home: [number, number] = [f.lng, f.lat];
        m.on("dragstart", () => {
          const cur = m.getLngLat();
          home = [cur.lng, cur.lat];
          m.getElement().classList.add("friend-marker--dragging");
        });
        m.on("dragend", () => {
          m.getElement().classList.remove("friend-marker--dragging");
          const p = m.getLngLat();
          if (!onTaiwanIsland(p.lng, p.lat)) {
            m.setLngLat(home);
            this.onRefuse();
            return;
          }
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
      const text = markerTextColor(f.color);
      el.style.color = text.color;
      el.style.textShadow = text.shadow;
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
