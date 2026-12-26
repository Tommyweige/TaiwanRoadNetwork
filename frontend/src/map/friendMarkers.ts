import { maplibregl } from "./maplibreSetup";
import { DESTINATION_ID } from "../components/destination";
import type { Friend } from "../components/friends";
import { onTaiwanIsland } from "./island";

type MoveHandler = (id: string, lng: number, lat: number) => void;
type PlaceHandler = (id: string, lng: number, lat: number) => void;
type HoverHandler = (id: string | null) => void;
type MenuHandler = (id: string, pos: { x: number; y: number }) => void;

const LONG_PRESS_MS = 480;
const LONG_PRESS_MOVE_PX = 8;
/** Keep marker drags suppressed briefly after lifting a second finger so a pinch release cannot nudge a pin. */
export const MULTI_TOUCH_COOLDOWN_MS = 250;
/**
 * Delay the first `onMove` on a touch drag briefly so a staggered two-finger pinch
 * (second finger landing within ~100 ms) never marks a solved result stale or triggers
 * a redundant `/api/snap/check` or WebSocket broadcast.
 */
export const TOUCH_DRAG_COMMIT_MS = 100;

export function isMultiTouchSuppressed(
  activeTouches: number,
  lastMultiTouchEndMs: number,
  nowMs: number,
): boolean {
  return activeTouches >= 2 || (lastMultiTouchEndMs >= 0 && nowMs - lastMultiTouchEndMs < MULTI_TOUCH_COOLDOWN_MS);
}

/** Default names are 朋友A, 朋友B, ...; their initial is the suffix, not the shared 「朋」. */
const DEFAULT_NAME = /^朋友(.+)$/u;

/** First user-perceived character of a name (code-point aware, so CJK and emoji work). */
export function avatarInitial(name: string): string {
  const trimmed = name.trim();
  const suffix = DEFAULT_NAME.exec(trimmed)?.[1];
  return Array.from(suffix ?? trimmed)[0] ?? "?";
}

function commonPrefixLength(list: string[][]): number {
  const first = list[0];
  if (!first) return 0;
  let len = 0;
  while (len < first.length) {
    const ch = first[len];
    if (list.some((chars) => chars[len] !== ch)) break;
    len++;
  }
  return len;
}

const LEADING_SEPARATORS = /^[\s/\-·]+/u;
const ASCII_ALNUM_RUN = /^[A-Za-z0-9]+/;

/**
 * Pin text per friend id: 1 char normally, or 2 chars when two friends share the same initial
 * (e.g. 小安 and 小美 -> 小安 / 小美). If the first 2 chars still collide (e.g. 臺北車站 and
 * 臺北101/世貿站), skip the shared prefix and use the distinguishing characters instead.
 */
export function avatarLabels(friends: Friend[]): Map<string, string> {
  const initials = new Map<string, string>();
  const charMap = new Map<string, string[]>();
  const counts = new Map<string, number>();
  for (const f of friends) {
    if (f.id === DESTINATION_ID) continue;
    const trimmed = f.name.trim();
    const suffix = DEFAULT_NAME.exec(trimmed)?.[1];
    const chars = Array.from(suffix ?? trimmed);
    const ch = chars[0] ?? "?";
    initials.set(f.id, ch);
    charMap.set(f.id, chars);
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  const labels = new Map<string, string>();
  const twoCharGroups = new Map<string, string[]>();
  for (const f of friends) {
    if (f.id === DESTINATION_ID) continue;
    const ch = initials.get(f.id) ?? "?";
    if ((counts.get(ch) ?? 0) <= 1) {
      labels.set(f.id, ch);
      continue;
    }
    const chars = charMap.get(f.id) ?? [];
    const two = chars.slice(0, 2).join("") || ch;
    labels.set(f.id, two);
    const group = twoCharGroups.get(two);
    if (group) group.push(f.id);
    else twoCharGroups.set(two, [f.id]);
  }
  for (const ids of twoCharGroups.values()) {
    if (ids.length < 2) continue;
    const prefixLen = commonPrefixLength(ids.map((id) => charMap.get(id) ?? []));
    for (const id of ids) {
      const chars = charMap.get(id) ?? [];
      const remainder = chars.slice(prefixLen).join("").replace(LEADING_SEPARATORS, "");
      const alnum = ASCII_ALNUM_RUN.exec(remainder);
      const diff = alnum ? alnum[0].slice(0, 3) : Array.from(remainder).slice(0, 2).join("");
      if (diff) labels.set(id, diff);
    }
  }
  return labels;
}

/** Tooltip: drag hint, the reason the point cannot be used, or that someone else owns the pin. */
export function markerTitle(name: string, warning?: string, locked = false): string {
  if (warning) return `${name}：${warning}`;
  if (locked) return `${name}（只有本人能移動）`;
  return `${name}（可拖曳）`;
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
  el.style.webkitUserSelect = "none";
  el.style.userSelect = "none";
  el.style.setProperty("-webkit-touch-callout", "none");
  // Clicking a marker must not also add a friend on the map underneath.
  el.addEventListener("click", (e) => e.stopPropagation());
  return el;
}

const SVG_NS = "http://www.w3.org/2000/svg";

function destinationFlagIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.25");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const flag = document.createElementNS(SVG_NS, "path");
  flag.setAttribute("d", "M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z");
  flag.setAttribute("fill", "currentColor");
  const pole = document.createElementNS(SVG_NS, "line");
  pole.setAttribute("x1", "4");
  pole.setAttribute("y1", "22");
  pole.setAttribute("x2", "4");
  pole.setAttribute("y2", "15");
  svg.append(flag, pole);
  return svg;
}

const NONE_LOCKED: ReadonlySet<string> = new Set();

/** Markers closer than this on screen are fanned out so each can be seen and dragged. */
export const SPREAD_PX = 48;

/**
 * Screen offsets that fan out markers sitting on (nearly) the same spot. Markers within
 * `SPREAD_PX / 2` of each other form a group; a group of n goes round a circle whose
 * neighbours are `SPREAD_PX` apart. `first` (this browser's own pin) takes the top position.
 * Returns only ids that move.
 */
export function spreadOffsets(
  points: { id: string; x: number; y: number }[],
  first: string | null = null,
): Map<string, [number, number]> {
  const near = SPREAD_PX / 2;
  const ordered = [...points].sort((a, b) => (a.id === first ? -1 : b.id === first ? 1 : 0));
  const groups: { x: number; y: number; ids: string[] }[] = [];
  for (const p of ordered) {
    const group = groups.find((g) => Math.hypot(g.x - p.x, g.y - p.y) < near);
    if (group) group.ids.push(p.id);
    else groups.push({ x: p.x, y: p.y, ids: [p.id] });
  }
  const out = new Map<string, [number, number]>();
  for (const g of groups) {
    const n = g.ids.length;
    if (n < 2) continue;
    const radius = SPREAD_PX / (2 * Math.sin(Math.PI / n));
    g.ids.forEach((id, i) => {
      const angle = -Math.PI / 2 + (2 * Math.PI * i) / n;
      out.set(id, [Math.round(radius * Math.cos(angle)), Math.round(radius * Math.sin(angle))]);
    });
  }
  return out;
}

/** Keeps one DOM marker per friend in sync with the friend list. Locked pins cannot be dragged. */
interface MarkerVisualState {
  color: string;
  label: string;
  title: string;
  isDestination: boolean;
  warn: boolean;
  locked: boolean;
  offline: boolean;
  self: boolean;
}

export class FriendMarkers {
  private readonly markers = new Map<string, maplibregl.Marker>();
  private readonly visuals = new Map<string, MarkerVisualState>();
  private readonly dragging = new Set<string>();
  private readonly movedDrags = new Set<string>();
  private readonly abortedDrags = new Set<string>();
  private readonly dragHomes = new Map<string, [number, number]>();
  private readonly restPositions = new Map<string, [number, number]>();
  private readonly pressCancelers = new Set<() => void>();
  private readonly lockedIds = new Set<string>();
  private activeTouches = 0;
  private lastInputWasTouch = false;
  private gestureHadMultiTouch = false;
  private lastMultiTouchEndMs = -1;
  private readonly onContainerTouchStart: (event: TouchEvent) => void;
  private readonly onContainerTouchEnd: (event: TouchEvent) => void;
  private onMove: MoveHandler;
  private onPlace: PlaceHandler | null;
  private onRefuse: () => void;
  private onHover: HoverHandler | null;
  private onMenu: MenuHandler | null;

  constructor(
    private readonly map: maplibregl.Map,
    onMove: MoveHandler,
    onRefuse: () => void = () => {},
    onPlace: PlaceHandler | null = null,
    onHover: HoverHandler | null = null,
    onMenu: MenuHandler | null = null,
  ) {
    this.onMove = onMove;
    this.onPlace = onPlace;
    this.onRefuse = onRefuse;
    this.onHover = onHover;
    this.onMenu = onMenu;
    this.onContainerTouchStart = (event: TouchEvent) => {
      this.lastInputWasTouch = true;
      const prev = this.activeTouches;
      this.activeTouches = event.touches.length;
      if (prev === 0 && this.activeTouches === 1) {
        this.gestureHadMultiTouch = false;
        this.abortedDrags.clear();
        if (!isMultiTouchSuppressed(this.activeTouches, this.lastMultiTouchEndMs, performance.now())) {
          this.restoreDraggability();
        }
      }
      if (this.activeTouches >= 2) {
        this.gestureHadMultiTouch = true;
        for (const cancel of this.pressCancelers) cancel();
        this.lastMultiTouchEndMs = performance.now();
        // Immediately revert any marker drag that began right before the second finger landed.
        for (const id of this.dragging) {
          this.abortedDrags.add(id);
          const home = this.dragHomes.get(id) ?? this.restPositions.get(id);
          const marker = this.markers.get(id);
          if (home && marker) {
            marker.setLngLat(home);
            if (this.movedDrags.delete(id)) this.onMove(id, home[0], home[1]);
          }
        }
        // Temporarily disable dragging on all pins so MapLibre handles the pinch/two-finger pan cleanly.
        for (const marker of this.markers.values()) {
          if (marker.isDraggable()) marker.setDraggable(false);
        }
      } else if (prev >= 2 && this.activeTouches < 2) {
        this.lastMultiTouchEndMs = performance.now();
      }
    };
    this.onContainerTouchEnd = (event: TouchEvent) => {
      const prev = this.activeTouches;
      this.activeTouches = event.touches.length;
      if (prev >= 2 && this.activeTouches < 2) {
        this.lastMultiTouchEndMs = performance.now();
      }
      if (this.activeTouches === 0 && this.gestureHadMultiTouch) {
        this.lastMultiTouchEndMs = performance.now();
        for (const id of this.abortedDrags) {
          const home = this.dragHomes.get(id) ?? this.restPositions.get(id);
          const marker = this.markers.get(id);
          if (home && marker) {
            marker.setLngLat(home);
            marker.getElement().classList.remove("friend-marker--dragging");
            if (this.movedDrags.delete(id)) this.onMove(id, home[0], home[1]);
          }
          this.dragging.delete(id);
          this.movedDrags.delete(id);
          this.dragHomes.delete(id);
        }
        this.spread();
        window.setTimeout(() => {
          if (this.activeTouches === 0) this.restoreDraggability();
        }, MULTI_TOUCH_COOLDOWN_MS);
      }
    };
    if (typeof document !== "undefined") {
      // Listen at document capture so stopPropagation on a marker/overlay cannot hide the second finger.
      document.addEventListener("touchstart", this.onContainerTouchStart, { capture: true, passive: true });
      document.addEventListener("touchend", this.onContainerTouchEnd, { capture: true, passive: true });
      document.addEventListener("touchcancel", this.onContainerTouchEnd, { capture: true, passive: true });
    }
  }

  private multiTouchSuppressed(): boolean {
    return (
      this.gestureHadMultiTouch ||
      isMultiTouchSuppressed(this.activeTouches, this.lastMultiTouchEndMs, performance.now())
    );
  }

  private restoreDraggability(): void {
    for (const [id, marker] of this.markers) {
      const shouldDrag = !this.lockedIds.has(id);
      if (marker.isDraggable() !== shouldDrag) marker.setDraggable(shouldDrag);
    }
  }

  setMoveHandler(onMove: MoveHandler): void {
    this.onMove = onMove;
  }

  setPlaceHandler(onPlace: PlaceHandler | null): void {
    this.onPlace = onPlace;
  }

  setRefuseHandler(onRefuse: () => void): void {
    this.onRefuse = onRefuse;
  }

  setHoverHandler(onHover: HoverHandler | null): void {
    this.onHover = onHover;
  }

  setMenuHandler(onMenu: MenuHandler | null): void {
    this.onMenu = onMenu;
  }

  sync(friends: Friend[], warnings: Record<string, string> = {}, locked: ReadonlySet<string> = NONE_LOCKED): void {
    this.lockedIds.clear();
    for (const id of locked) this.lockedIds.add(id);
    const labels = avatarLabels(friends);
    const seen = new Set<string>();
    for (const f of friends) {
      seen.add(f.id);
      const isLocked = locked.has(f.id);
      let marker = this.markers.get(f.id);
      if (!marker) {
        const el = markerElement();
        el.addEventListener("pointerenter", () => this.onHover?.(f.id));
        el.addEventListener("pointerleave", () => this.onHover?.(null));
        let pressTimer: number | null = null;
        let pressX = 0;
        let pressY = 0;
        let moveCommitTimer: number | null = null;
        let pendingMove: [number, number] | null = null;
        let touchDragCommitted = false;
        const cancelMoveCommit = () => {
          if (moveCommitTimer !== null) {
            window.clearTimeout(moveCommitTimer);
            moveCommitTimer = null;
          }
          pendingMove = null;
        };
        const cancelPress = () => {
          if (pressTimer !== null) {
            window.clearTimeout(pressTimer);
            pressTimer = null;
          }
          cancelMoveCommit();
        };
        this.pressCancelers.add(cancelPress);
        el.addEventListener(
          "mousedown",
          () => {
            this.lastInputWasTouch = false;
          },
          { capture: true, passive: true },
        );
        // Never allow a 2-finger pinch/pan that grazes a marker to start a pin drag or long-press menu.
        el.addEventListener(
          "touchstart",
          (event) => {
            if (event.touches.length >= 2 || this.multiTouchSuppressed()) {
              cancelPress();
              this.abortedDrags.add(f.id);
              if (marker && marker.isDraggable()) marker.setDraggable(false);
            }
          },
          { capture: true, passive: true },
        );
        if (f.id !== DESTINATION_ID) {
          el.addEventListener("contextmenu", (event) => {
            if (!this.onMenu) return;
            event.preventDefault();
            event.stopPropagation();
            cancelPress();
            this.onMenu(f.id, { x: event.clientX, y: event.clientY });
          });
          el.addEventListener(
            "touchstart",
            (event) => {
              if (!this.onMenu || event.touches.length !== 1 || this.multiTouchSuppressed()) return;
              const touch = event.touches[0];
              if (!touch) return;
              cancelPress();
              pressX = touch.clientX;
              pressY = touch.clientY;
              pressTimer = window.setTimeout(() => {
                pressTimer = null;
                if (this.multiTouchSuppressed()) return;
                this.onMenu?.(f.id, { x: pressX, y: pressY });
              }, LONG_PRESS_MS);
            },
            { passive: true },
          );
          el.addEventListener(
            "touchmove",
            (event) => {
              if (event.touches.length >= 2 || this.multiTouchSuppressed()) {
                cancelPress();
                this.abortedDrags.add(f.id);
                return;
              }
              if (pressTimer === null) return;
              const touch = event.touches[0];
              if (!touch) return;
              if (Math.hypot(touch.clientX - pressX, touch.clientY - pressY) > LONG_PRESS_MOVE_PX) {
                cancelPress();
              }
            },
            { passive: true },
          );
          el.addEventListener("touchend", cancelPress, { passive: true });
          el.addEventListener("touchcancel", cancelPress, { passive: true });
        }
        marker = new maplibregl.Marker({ element: el, draggable: !isLocked, anchor: "center" })
          .setLngLat([f.lng, f.lat])
          .addTo(this.map);
        this.restPositions.set(f.id, [f.lng, f.lat]);
        const m = marker;
        let home: [number, number] = [f.lng, f.lat];
        let moved = false;
        m.on("dragstart", () => {
          cancelPress();
          // MapLibre mutates marker._lngLat to the dragged point BEFORE firing dragstart,
          // so always anchor `home` to the last resting position recorded before the drag began.
          const cur = m.getLngLat();
          const resting = this.restPositions.get(f.id);
          if (this.multiTouchSuppressed()) {
            this.abortedDrags.add(f.id);
            home = resting ? [resting[0], resting[1]] : [cur.lng, cur.lat];
            this.dragHomes.set(f.id, home);
            m.setLngLat(home);
            moved = false;
            return;
          }
          this.abortedDrags.delete(f.id);
          const offset = m.getOffset();
          if (offset.x !== 0 || offset.y !== 0) {
            // Pick the pin up where it is drawn, not where its shared spot is.
            const drawn = this.map.project(m.getLngLat()).add(offset);
            m.setOffset([0, 0]).setLngLat(this.map.unproject(drawn));
          }
          const picked = m.getLngLat();
          home = resting ? [resting[0], resting[1]] : [picked.lng, picked.lat];
          this.dragHomes.set(f.id, home);
          moved = false;
          this.movedDrags.delete(f.id);
          touchDragCommitted = false;
          cancelMoveCommit();
          this.dragging.add(f.id);
          m.getElement().classList.add("friend-marker--dragging");
        });
        m.on("drag", () => {
          // Check suppression before isDraggable() so MapLibre's active _onMove cannot visually
          // slide an aborted marker across the map while draggable is disabled mid-pinch.
          if (this.multiTouchSuppressed() || this.abortedDrags.has(f.id)) {
            cancelMoveCommit();
            this.abortedDrags.add(f.id);
            m.setLngLat(home);
            return;
          }
          if (!m.isDraggable()) return;
          const p = m.getLngLat();
          if (!onTaiwanIsland(p.lng, p.lat)) return;
          if (this.lastInputWasTouch && !touchDragCommitted) {
            pendingMove = [p.lng, p.lat];
            if (moveCommitTimer === null) {
              moveCommitTimer = window.setTimeout(() => {
                moveCommitTimer = null;
                if (
                  !pendingMove ||
                  this.multiTouchSuppressed() ||
                  this.abortedDrags.has(f.id) ||
                  !this.dragging.has(f.id)
                ) {
                  pendingMove = null;
                  return;
                }
                const next = pendingMove;
                pendingMove = null;
                touchDragCommitted = true;
                moved = true;
                this.movedDrags.add(f.id);
                this.onMove(f.id, next[0], next[1]);
              }, TOUCH_DRAG_COMMIT_MS);
            }
            return;
          }
          moved = true;
          this.movedDrags.add(f.id);
          this.onMove(f.id, p.lng, p.lat);
        });
        m.on("dragend", () => {
          cancelMoveCommit();
          touchDragCommitted = false;
          m.getElement().classList.remove("friend-marker--dragging");
          this.dragging.delete(f.id);
          this.dragHomes.delete(f.id);
          const wasMoved = this.movedDrags.delete(f.id) || moved;
          if (this.abortedDrags.delete(f.id) || this.multiTouchSuppressed()) {
            // Revert any early single-finger movement triggered right before the second finger landed.
            m.setLngLat(home);
            if (wasMoved) this.onMove(f.id, home[0], home[1]);
            moved = false;
            this.spread();
            if (this.activeTouches === 0 && !this.multiTouchSuppressed()) this.restoreDraggability();
            return;
          }
          const p = m.getLngLat();
          if (!onTaiwanIsland(p.lng, p.lat)) {
            m.setLngLat(home);
            if (wasMoved) this.onMove(f.id, home[0], home[1]);
            this.spread();
            this.onRefuse();
            return;
          }
          this.restPositions.set(f.id, [p.lng, p.lat]);
          if (this.onPlace) this.onPlace(f.id, p.lng, p.lat);
          else this.onMove(f.id, p.lng, p.lat);
        });
        this.markers.set(f.id, marker);
      } else if (!this.multiTouchSuppressed() && marker.isDraggable() === isLocked) {
        marker.setDraggable(!isLocked);
      }
      if (!this.dragging.has(f.id)) {
        if (!this.abortedDrags.has(f.id) && !this.multiTouchSuppressed()) {
          this.restPositions.set(f.id, [f.lng, f.lat]);
        }
        const cur = marker.getLngLat();
        if (cur.lng !== f.lng || cur.lat !== f.lat) marker.setLngLat([f.lng, f.lat]);
      }
      const warning = warnings[f.id];
      const isDestination = f.id === DESTINATION_ID;
      const warn = Boolean(warning);
      const offline = f.online === false;
      const self = locked.size > 0 && !isLocked;
      const label = isDestination ? "" : (labels.get(f.id) ?? avatarInitial(f.name));
      const title = markerTitle(f.name, warning, isLocked);
      const prev = this.visuals.get(f.id);
      if (
        !prev ||
        prev.color !== f.color ||
        prev.label !== label ||
        prev.title !== title ||
        prev.isDestination !== isDestination ||
        prev.warn !== warn ||
        prev.locked !== isLocked ||
        prev.offline !== offline ||
        prev.self !== self
      ) {
        const el = marker.getElement();
        el.classList.toggle("friend-marker--warn", warn);
        el.classList.toggle("friend-marker--locked", isLocked);
        el.classList.toggle("friend-marker--destination", isDestination);
        el.classList.toggle("friend-marker--offline", offline);
        // In a room, the one pin this browser may move is its own: ring it and keep it on top.
        el.classList.toggle("friend-marker--self", self);
        if (!prev || prev.color !== f.color || prev.isDestination !== isDestination) {
          el.style.setProperty("--friend-color", f.color);
          if (isDestination) {
            el.style.color = WHITE_TEXT;
            el.style.textShadow = "none";
          } else {
            const text = markerTextColor(f.color);
            el.style.color = text.color;
            el.style.textShadow = text.shadow;
          }
        }
        if (isDestination) {
          if (!el.firstElementChild) el.replaceChildren(destinationFlagIcon());
        } else if (!prev || prev.label !== label || prev.isDestination !== isDestination) {
          el.classList.toggle("friend-marker--compact", Array.from(label).length > 1);
          el.textContent = label;
        }
        if (!prev || prev.title !== title) {
          el.title = title;
          el.setAttribute("role", "img");
          el.setAttribute("aria-label", title);
        }
        this.visuals.set(f.id, { color: f.color, label, title, isDestination, warn, locked: isLocked, offline, self });
      }
    }
    for (const [id, marker] of this.markers) {
      if (!seen.has(id)) {
        marker.remove();
        this.markers.delete(id);
        this.visuals.delete(id);
        this.dragging.delete(id);
        this.movedDrags.delete(id);
        this.abortedDrags.delete(id);
        this.dragHomes.delete(id);
        this.restPositions.delete(id);
      }
    }
    this.selfId = locked.size > 0 ? (friends.find((f) => !locked.has(f.id))?.id ?? null) : null;
    if (this.dragging.size === 0) this.spread();
  }

  private selfId: string | null = null;
  private avoidPoint: [number, number] | null = null;

  /** Keeps the meeting/shop pin unobstructed by offsetting & compacting nearby friend markers. */
  setAvoidPoint(point: [number, number] | null): void {
    const same =
      (this.avoidPoint === null && point === null) ||
      (this.avoidPoint !== null &&
        point !== null &&
        this.avoidPoint[0] === point[0] &&
        this.avoidPoint[1] === point[1]);
    if (same) return;
    this.avoidPoint = point;
    if (this.dragging.size === 0) this.spread();
  }

  /** Fans out markers that overlap on screen. Called after a sync and when the zoom changes. */
  spread(): void {
    const points: { id: string; x: number; y: number }[] = [];
    for (const [id, marker] of this.markers) {
      if (this.dragging.has(id)) continue;
      const p = this.map.project(marker.getLngLat());
      points.push({ id, x: p.x, y: p.y });
    }
    const offsets = spreadOffsets(points, this.selfId);
    const avoid = this.avoidPoint ? this.map.project(this.avoidPoint) : null;
    for (const { id, x: px, y: py } of points) {
      const marker = this.markers.get(id);
      if (!marker) continue;
      let [ox, oy] = offsets.get(id) ?? [0, 0];
      let nearMeeting = false;
      if (avoid && id !== DESTINATION_ID) {
        const dx = px + ox - avoid.x;
        const dy = py + oy - avoid.y;
        const dist = Math.hypot(dx, dy);
        const minClear = 36;
        if (dist < minClear) {
          nearMeeting = true;
          const angle = dist > 1 ? Math.atan2(dy, dx) : 0;
          const push = minClear - dist;
          ox = Math.round(ox + Math.cos(angle) * push);
          oy = Math.round(oy + Math.sin(angle) * push);
        }
      }
      marker.getElement().classList.toggle("friend-marker--near-meeting", nearMeeting);
      const cur = marker.getOffset();
      if (cur.x !== ox || cur.y !== oy) marker.setOffset([ox, oy]);
    }
  }

  /** Highlights the given marker pin to stay in sync with list hover/route spotlight. */
  setHighlighted(id: string | null): void {
    for (const [markerId, marker] of this.markers) {
      marker.getElement().classList.toggle("friend-marker--highlighted", markerId === id);
    }
  }

  destroy(): void {
    for (const cancel of this.pressCancelers) cancel();
    this.pressCancelers.clear();
    if (typeof document !== "undefined") {
      document.removeEventListener("touchstart", this.onContainerTouchStart, { capture: true });
      document.removeEventListener("touchend", this.onContainerTouchEnd, { capture: true });
      document.removeEventListener("touchcancel", this.onContainerTouchEnd, { capture: true });
    }
    for (const m of this.markers.values()) m.remove();
    this.markers.clear();
    this.visuals.clear();
    this.abortedDrags.clear();
    this.movedDrags.clear();
    this.dragHomes.clear();
    this.restPositions.clear();
    this.lockedIds.clear();
  }
}
