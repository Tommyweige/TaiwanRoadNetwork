import { METRO_LAYER_ID, METRO_STATION_LAYER_ID } from "./metro";

/** Base-map layer groups the user can switch on/off, keyed by OpenFreeMap dark and positron layer ids.
 *  `metro` is this app's 捷運 overlay, not a style layer from the basemap. */

export type BaseGroup =
  | "water"
  | "roads"
  | "cities"
  | "villages"
  | "green"
  | "roadNames"
  | "rail"
  | "metro"
  | "buildings"
  | "boundaries";

export const BASE_GROUPS: { key: BaseGroup; label: string; defaultOn: boolean }[] = [
  { key: "water", label: "河流湖泊", defaultOn: true },
  { key: "roads", label: "底圖道路", defaultOn: true },
  { key: "cities", label: "城市地名", defaultOn: true },
  { key: "villages", label: "鄉鎮里名", defaultOn: true },
  { key: "green", label: "山林綠地", defaultOn: false },
  { key: "roadNames", label: "道路名稱", defaultOn: true },
  { key: "rail", label: "鐵路", defaultOn: false },
  { key: "metro", label: "捷運", defaultOn: false },
  { key: "buildings", label: "建築", defaultOn: false },
  { key: "boundaries", label: "行政界線", defaultOn: false },
];

export interface BaseLayerChoice extends Record<BaseGroup, boolean> {
  /** 站名 under the 捷運 toggle. Labels draw only while 捷運 itself is on. */
  metroStationNames: boolean;
}

export const DEFAULT_CHOICE: BaseLayerChoice = {
  ...(Object.fromEntries(BASE_GROUPS.map((g) => [g.key, g.defaultOn])) as Record<BaseGroup, boolean>),
  metroStationNames: true,
};

const STORAGE_KEY = "baseLayers.v2";

const EXACT: Record<string, BaseGroup> = {
  water: "water",
  waterway: "water",
  water_name: "water",
  waterway_line_label: "water",
  water_name_point_label: "water",
  water_name_line_label: "water",
  road_area_pier: "roads",
  road_pier: "roads",
  airport: "roads",
  place_city: "cities",
  place_city_large: "cities",
  place_town: "cities",
  place_state: "cities",
  label_city: "cities",
  label_city_capital: "cities",
  label_town: "cities",
  label_state: "cities",
  place_village: "villages",
  place_suburb: "villages",
  place_other: "villages",
  label_village: "villages",
  label_other: "villages",
  park: "green",
  building: "buildings",
  [METRO_LAYER_ID]: "metro",
};

/** Checked in order: highway_name_ / highway-name- must win over highway_. */
const PREFIXES: [string, BaseGroup][] = [
  ["highway_name_", "roadNames"],
  ["highway-name-", "roadNames"],
  ["highway-shield-", "roadNames"],
  ["road_shield_", "roadNames"],
  ["road_oneway", "roadNames"],
  ["highway_", "roads"],
  ["tunnel_", "roads"],
  ["aeroway", "roads"],
  ["place_country", "cities"],
  ["label_country_", "cities"],
  ["landcover_", "green"],
  ["landuse_", "green"],
  ["railway", "rail"],
  ["boundary_", "boundaries"],
];

/** The group a style layer belongs to; null means always visible (background, unknown ids). */
export function groupOf(layerId: string): BaseGroup | null {
  const exact = EXACT[layerId];
  if (exact) return exact;
  for (const [prefix, group] of PREFIXES) {
    if (layerId.startsWith(prefix)) return group;
  }
  return null;
}

export function layerVisibility(
  layerIds: string[],
  choice: BaseLayerChoice,
): Record<string, "visible" | "none"> {
  const out: Record<string, "visible" | "none"> = {};
  for (const id of layerIds) {
    if (id === METRO_STATION_LAYER_ID) {
      out[id] = choice.metro && choice.metroStationNames ? "visible" : "none";
      continue;
    }
    const group = groupOf(id);
    out[id] = group === null || choice[group] ? "visible" : "none";
  }
  return out;
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Stored choice, with missing or invalid entries taken from the defaults. */
export function loadChoice(storage: Storage | null = defaultStorage()): BaseLayerChoice {
  const choice = { ...DEFAULT_CHOICE };
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return choice;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return choice;
    const stored = parsed as Record<string, unknown>;
    for (const { key } of BASE_GROUPS) {
      if (typeof stored[key] === "boolean") choice[key] = stored[key];
    }
    if (typeof stored.metroStationNames === "boolean") choice.metroStationNames = stored.metroStationNames;
    return choice;
  } catch {
    return { ...DEFAULT_CHOICE };
  }
}

export function saveChoice(choice: BaseLayerChoice, storage: Storage | null = defaultStorage()): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(choice));
  } catch {
    // Storage full or blocked: the choice just isn't remembered.
  }
}
