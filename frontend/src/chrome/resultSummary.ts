import { allDriveTimesSummary } from "../components/resultView";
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
  // Same words as the card's heading (集合點：…), so the summary and the open card agree.
  const title = input.kind === "fixed" ? `到 ${input.destinationName}` : `集合點 · ${meetingTitle(input.result)}`;
  return { title, who: allDriveTimesSummary(input.result), time: "" };
}
