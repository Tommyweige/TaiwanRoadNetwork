/** Wire types for the backend HTTP API (JSON as received). */

export type Objective = "min_sum" | "minimax";
export type TravelMode = "car" | "scooter";
export type RoutingCost = "time" | "distance";
export type DayType = "weekday" | "weekend" | "holiday";
export type DayTypeOverride = "auto" | DayType;

export interface TrafficInfo {
  day_type: DayType;
  holiday_name?: string | null;
  is_holiday: boolean;
  hour: number;
  time_label: string;
  car_multiplier: number;
  scooter_multiplier: number;
  warning?: string | null;
}

export interface FriendInput {
  friend_id: string;
  name: string;
  lat: number;
  lng: number;
  color: string;
  mode?: TravelMode;
}

export interface LatLng {
  lat: number;
  lng: number;
}

export interface SolveRequest {
  friends: FriendInput[];
  objective: Objective;
  /** Routing cost: "time" (default, uses OSM maxspeed + highway drag) or "distance". */
  routing?: RoutingCost;
  /** Optional "HH:MM" Asia/Taipei departure time for bell-curve congestion. */
  departure_time?: string;
  /** Optional day type override ("auto" uses official Taiwan holiday calendar). */
  day_type?: DayTypeOverride;
  /** Fixed-destination mode: route every friend here instead of choosing a meeting point (friends may then be 1–10). */
  destination?: LatLng;
  /** Shop category ids. When set, the result is real shops instead of an intersection. */
  categories?: string[];
}

export interface MeetingPoint {
  node_id: number;
  lon: number;
  lat: number;
  county: string | null;
  district: string | null;
  /** Road at this 路口. Null when every incident edge is unnamed. */
  road?: string | null;
  /** Shop name when this point is a real shop. */
  name?: string | null;
  /** Pre-resolved Google Maps place_id when fetched live via Places API. */
  google_place_id?: string | null;
}

export interface FriendResult {
  friend_id: string;
  name: string;
  color: string;
  mode?: TravelMode;
  snapped_lon: number;
  snapped_lat: number;
  snap_distance_m: number;
  distance_m: number;
  duration_s?: number | null;
  path: [number, number][];
  visited_nodes: number;
  explored_edges: number;
  execution_time_ms: number;
}

export interface NearbyPlace {
  place_id: string | number;
  name: string;
  /** Already Traditional Chinese (餐廳, 咖啡店, ...). */
  category: string;
  lon: number;
  lat: number;
  distance_m: number;
}

export interface ShopLeg {
  friend_id: string;
  name: string;
  distance_m: number;
  duration_s?: number | null;
  path: [number, number][];
}

/** One real shop ranked by the fairness objective. */
export interface FairShop {
  place_id: string;
  name: string;
  category: string;
  lon: number;
  lat: number;
  county: string | null;
  district: string | null;
  total_distance_m: number;
  max_distance_m: number;
  total_duration_s?: number | null;
  max_duration_s?: number | null;
  friends: ShopLeg[];
  /** Pre-resolved Google Maps place_id when fetched live via Places API. */
  google_place_id?: string | null;
}

export interface SolveOk {
  status: "ok";
  run_id: string;
  /** "fixed" when the request carried a destination; `meeting` is then the snapped destination (node_id may be negative). */
  objective: Objective | "fixed";
  routing?: RoutingCost;
  region_bbox: [number, number, number, number];
  meeting: MeetingPoint;
  total_distance_m: number;
  max_distance_m: number;
  total_duration_s?: number | null;
  max_duration_s?: number | null;
  tie_note: string;
  friends: FriendResult[];
  nearby_places: NearbyPlace[];
  /** Fairest shops when the request named categories. Empty for an intersection result. */
  shops?: FairShop[];
  notes: string[];
  traffic_info?: TrafficInfo | null;
}

export interface SolveSnapFailed {
  status: "snap_failed";
  friends: { friend_id: string; name: string; reason: string; snap_distance_m: number | null }[];
  message: string;
}

export interface SolveUnreachable {
  status: "unreachable";
  friend_ids: string[];
  message: string;
}

export interface SolveNoShop {
  status: "no_shop";
  message: string;
}

export type SolveResponse = SolveOk | SolveSnapFailed | SolveUnreachable | SolveNoShop;

export interface RouteRequest {
  source: LatLng;
  target: LatLng;
}

export interface RouteEndpoint {
  snapped_lon: number;
  snapped_lat: number;
  snap_distance_m: number;
}

export interface RouteOk {
  status: "ok";
  run_id: string;
  kind: "route";
  region_bbox: [number, number, number, number];
  source: RouteEndpoint;
  target: RouteEndpoint;
  distance_m: number;
  path: [number, number][];
  visited_nodes: number;
  explored_edges: number;
  execution_time_ms: number;
  notes: string[];
}

export interface RouteUnreachable {
  status: "unreachable";
  friend_ids: string[];
  message: string;
}

/** snap_failed reuses SolveSnapFailed with friend_id "source"/"target" (「起點」/「終點」). */
export type RouteResponse = RouteOk | SolveSnapFailed | RouteUnreachable;

export interface RoadsJson {
  nodes: { lon: number[]; lat: number[] };
  edges: {
    from_index: number[];
    to_index: number[];
    /** n_edges + 1 cumulative offsets, counted in [lon, lat] pairs. */
    coord_offsets: number[];
    /** Flat lon, lat, lon, lat, ... */
    coords: number[];
  };
}

export interface FriendPlaybackJson {
  friendId: string;
  color: string;
  stepCount: number;
  settleNode: number[];
  settleStep: number[];
  settleDist: number[];
  settlePredEdge: number[];
  discoverNode: number[];
  discoverStep: number[];
}

export interface PlaybackJson {
  friends: FriendPlaybackJson[];
}

export interface GeocodeResult {
  name: string;
  /** May be empty. */
  address: string;
  lat: number;
  lng: number;
  kind?: string | null;
}

export interface GeocodeResponse {
  /** 0–5 results. */
  results: GeocodeResult[];
}

export interface PlaceSuggestion {
  name: string;
  category: string;
  lng: number;
  lat: number;
  county: string | null;
  district: string | null;
}

export interface PlaceSuggestResponse {
  /** At most 8 suggestions. */
  suggestions: PlaceSuggestion[];
}

/** [minLng, minLat, maxLng, maxLat] */
export type ViewBox = [number, number, number, number];

export interface SnapCheckPoint {
  id: string;
  lng: number;
  lat: number;
}

export interface SnapCheckResult {
  id: string;
  ok: boolean;
  snap_distance_m: number | null;
  snapped_lng: number | null;
  snapped_lat: number | null;
  island: number | null;
}

export interface SnapCheckResponse {
  points: SnapCheckResult[];
}

export interface GraphStatus {
  loaded: boolean;
  data_source: string | null;
  data_version: string | null;
  node_count: number;
  edge_count: number;
}

/** One 捷運 station label. `name` is the local station name. */
export interface MetroStation {
  name: string;
  lon: number;
  lat: number;
}

/** One 捷運 line. `color` is that line's official color. `paths` are [lon, lat] linestrings. */
export interface MetroRoute {
  id: string;
  system: string;
  line_id: string;
  name: string;
  color: string;
  paths: [number, number][][];
  /** Stations drawn with this line. Missing on older payloads. */
  stations?: MetroStation[];
}

export interface MetroRoutesResponse {
  routes: MetroRoute[];
}
