import type { RefObject } from "react";
import { NETWORK_MESSAGE } from "../api/errors";
import type { Destination } from "../components/destination";
import type { DemoPreset } from "../components/demoPresets";
import type { StepMode } from "../components/PlaybackControls";
import type { Friend } from "../components/friends";
import type { PointState, SearchTarget } from "../components/search";
import type { Mode } from "../components/session";
import type { SheetAction, SheetSize } from "../components/sheet";
import type { MapRun } from "../map/MapView";
import type { RoomPanelModel } from "../rooms/useRoom";
import type { ShopCategoryId } from "../components/shopCategories";
import type { SolvePhase } from "../components/solveProgress";
import type { DayTypeOverride, GraphStatus, Objective, RoutingCost, SolveOk, TravelMode, ViewBox } from "../types/api";

export type PanelView = "edit" | "result";

/** State and actions the chrome renders. Behaviour stays in App. */
export interface ChromeModel {
  mode: Mode;
  onMode: (mode: Mode) => void;
  view: PanelView;
  onEditConditions: () => void;
  onShowResult: () => void;
  graphText: string | null;
  searchNote: string | null;
  /** A click or search result was outside Taiwan island. */
  offIsland: boolean;
  onOffIsland: (refused: boolean) => void;
  onSearchPick: (lng: number, lat: number, name: string, target: SearchTarget) => void;
  getViewbox: () => ViewBox | null;
  points: PointState;
  stale: boolean;
  solving: boolean;
  canRecalculate: boolean;
  onRecalculate: () => void;
  run: MapRun | null;
  shownResult: SolveOk | null;
  finished: boolean;
  isFixed: boolean;
  objective: Objective;
  onObjective: (objective: Objective) => void;
  routing?: RoutingCost;
  onRouting?: (routing: RoutingCost) => void;
  departureHour?: number;
  onDepartureHour?: (hour: number) => void;
  dayTypeOverride?: DayTypeOverride;
  onDayTypeOverride?: (dayType: DayTypeOverride) => void;
  categories: readonly ShopCategoryId[];
  categoryDraft: readonly ShopCategoryId[] | null;
  onDraftCategories: (categories: readonly ShopCategoryId[] | null) => void;
  onToggleCategory: (id: ShopCategoryId) => void;
  onApplyCategories: (categories: readonly ShopCategoryId[]) => void;
  selectedShopId: string | null;
  onSelectShop: (placeId: string) => void;
  compareText: string | null;
  resultRef: RefObject<HTMLDivElement>;
  friends: Friend[];
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
  onChangeMode?: (id: string, mode: TravelMode) => void;
  warnings: Record<string, string>;
  notice: string | null;
  undo: { name: string; onUndo: () => void } | null;
  /** One sentence for every point that cannot be used; null when all are fine. */
  summaryLine: string | null;
  /** A solve request exists but a placement warning blocks it. */
  placementBlocked: boolean;
  error: string | null;
  destination: Destination;
  onResetDestination: () => void;
  stepMode: StepMode;
  onStepMode: (mode: StepMode) => void;
  canSolve: boolean;
  onSolve: () => void;
  canFixed: boolean;
  onFixedSolve: () => void;
  showOneMoreHint: boolean;
  meetingFriendCount: number;
  onCopyMeetingFriends: () => void;
  onSkipToEnd: () => void;
  drawingRoutes: boolean;
  /** Everyone in the shared room, whichever tab is open. */
  roomMembers: number;
  /** False when the result is shown without its search animation. */
  animated: boolean;
  /** Load progress (0..100) of the search animation after 播放搜尋動畫, or null. */
  animationLoading: number | null;
  animationError: string | null;
  onLoadAnimation: () => void;
  /** The animation was stopped because frames came too slowly. */
  slowNote: boolean;
  /** Shown while a search is still computing. */
  waitMessage: string | null;
  solvePhase: SolvePhase;
  solveWaitSeconds: number;
  prepareProgress: number | null;
  onCancelSolve: (() => void) | null;
  onRetrySolve: (() => void) | null;
  showSolveRetry: boolean;
  summary: string;
  sheetSize: SheetSize;
  onSheet: (action: SheetAction) => void;
  room: RoomPanelModel;
  roomOpen: boolean;
  onRoomOpenChange: (open: boolean) => void;
  onOpenRoomPanel: () => void;
  onUseMyLocation: () => void;
  highlightedFriendId?: string | null;
  onHighlightFriend?: (id: string | null) => void;
  onOpenFriendMenu?: (id: string, pos: { x: number; y: number }) => void;
  hasUnreadUpdate?: boolean;
  onOpenChangelog?: () => void;
  onDismissUpdate?: () => void;
  onOpenOnboarding?: () => void;
  onLoadDemo?: (preset: DemoPreset) => void;
}

/** Footnote line for the backend and the loaded road network. Wording matches the current panel. */
export function graphStatusText(graph: GraphStatus | "unreachable" | null): string | null {
  if (graph === null) return null;
  if (graph === "unreachable") return NETWORK_MESSAGE;
  if (!graph.loaded) return "道路資料尚未載入";
  return `${graph.node_count.toLocaleString()} 個路口 · 未含即時路況`;
}
