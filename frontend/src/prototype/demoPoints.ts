import type { Mode } from "../components/session";

/**
 * Points on the mock backend's 6×6 grid around Taipei 101
 * (origin lng 121.5605, lat 25.0305, step 0.0015).
 */
const FRIENDS = [
  { lng: 121.5635, lat: 25.0335 },
  { lng: 121.5665, lat: 25.0335 },
  { lng: 121.565, lat: 25.032 },
  { lng: 121.565, lat: 25.0365 },
] as const;

export interface DemoActions {
  onAddFriend: (lng: number, lat: number) => void;
  onPlaceEndpoint: (lng: number, lat: number) => void;
  onFixedMapClick: (lng: number, lat: number) => void;
}

/** Fills the current mode through the same handlers a map click uses. */
export function placeDemoPoints(mode: Mode, actions: DemoActions): void {
  if (mode === "meeting") {
    for (const p of FRIENDS) actions.onAddFriend(p.lng, p.lat);
    return;
  }
  if (mode === "route") {
    actions.onPlaceEndpoint(121.562, 25.032);
    actions.onPlaceEndpoint(121.5665, 25.0365);
    return;
  }
  // Fixed mode's first click places the destination, then each click adds a friend.
  actions.onFixedMapClick(121.5645, 25.034);
  for (const p of FRIENDS) actions.onFixedMapClick(p.lng, p.lat);
}
