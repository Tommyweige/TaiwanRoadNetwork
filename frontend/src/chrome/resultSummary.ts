import { farthestFriend, rankFriends, routeView } from "../components/resultView";
import { meetingTitle } from "../map/routeGeometry";
import type { RouteOk, SolveOk } from "../types/api";

/** The one line at the top of the phone card once a run has finished. */
export interface ResultSummaryLine {
  title: string;
  who: string;
  time: string;
}

/**
 * Meeting and fixed name the farthest friend and their drive time.
 * A route names its distance and drive time. `who` is that distance text.
 */
export function resultSummary(input: {
  kind: "meeting" | "fixed" | "route";
  result: SolveOk | null;
  route: RouteOk | null;
  destinationName: string;
}): ResultSummaryLine {
  if (input.kind === "route") {
    if (!input.route) return { title: "路線", who: "", time: "" };
    const view = routeView(input.route);
    return { title: "路線", who: view.distanceText, time: view.driveText };
  }
  if (!input.result) return { title: "結果", who: "", time: "" };
  const title = input.kind === "fixed" ? input.destinationName : meetingTitle(input.result);
  const person = farthestFriend(input.result) ?? rankFriends(input.result)[0];
  return { title, who: person?.name ?? "", time: person?.driveText ?? "" };
}
