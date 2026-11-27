/** Throwaway prototype: everything a variant layout needs from App (state stays in App). */
import type { ReactNode } from "react";
import type { Friend } from "../components/friends";
import type { Endpoints } from "../components/route";
import type { MapRun } from "../map/MapView";
import type { Objective, RouteOk, SolveOk } from "../types/api";

export type Mode = "meeting" | "route";

export interface ProtoCtx {
  map: ReactNode;
  graphText: string;
  mode: Mode;
  onMode: (m: Mode) => void;
  friends: Friend[];
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
  notice: string | null;
  objective: Objective;
  onObjective: (o: Objective) => void;
  durationText: string;
  onDurationText: (t: string) => void;
  durationOk: boolean;
  canSolve: boolean;
  solving: boolean;
  onSolve: () => void;
  endpoints: Endpoints;
  onClearEndpoints: () => void;
  canRoute: boolean;
  onRoute: () => void;
  error: string | null;
  run: MapRun | null;
  shownResult: SolveOk | null;
  routeResult: RouteOk | null;
}
