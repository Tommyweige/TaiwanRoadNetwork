import { farthestFriend, rankFriends } from "../components/resultView";
import { meetingTitle } from "../map/routeGeometry";
import type { SolveOk } from "../types/api";

/** The one line at the top of the phone card once a run has finished. */
export interface ResultSummaryLine {
  title: string;
  who: string;
  time: string;
}

/** Meeting and fixed name the farthest friend and their drive time. */
export function resultSummary(input: {
  kind: "meeting" | "fixed";
  result: SolveOk | null;
  destinationName: string;
}): ResultSummaryLine {
  if (!input.result) return { title: "結果", who: "", time: "" };
  const title = input.kind === "fixed" ? input.destinationName : meetingTitle(input.result);
  const person = farthestFriend(input.result) ?? rankFriends(input.result)[0];
  return { title, who: person?.name ?? "", time: person?.driveText ?? "" };
}
