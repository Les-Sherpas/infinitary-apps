import type {
  UsageQuery,
  UsageSummary,
  UsageTaskCosts,
  UsageTaskCostsQuery,
  UsageTasks,
  UsageTasksQuery,
} from "@shared/usage";
import type { UsageWrapped, UsageWrappedQuery } from "@shared/usageWrapped";
import type { PlacedWorkAnswer, PlacedWorkRead } from "../routing/placedWork";
import type { RecentFamilies } from "../storage/costLimitStore";
import type { WarmableTable } from "../storage/queryIndexes";
import type { SavedWorkPage } from "../storage/savedWork";
import type { TaskMatch } from "../storage/taskSearch";
import type {
  ClosedTaskSearch,
  ClosedTaskSearchInput,
  TaskSelection,
  TaskSelectionInput,
} from "../storage/taskSelection";
import type { WindowUsage, WindowUsageInput } from "../storage/windowUsage";

export type WarmTableInput = {
  table: WarmableTable;
  afterRowid: number;
  limit: number;
};

export type WarmTableAnswer = {
  nextRowid: number | null;
};

/** The cost limit row's count (`CostLimitStore.recent`): the limit in dollars, or null for none. */
export type CostLimitRecentInput = { limitUsd: number | null; since: number };

export type RecordRead =
  | { kind: "tasks"; input: TaskSelectionInput }
  | { kind: "closed"; input: ClosedTaskSearchInput }
  | { kind: "taskMatches"; input: { ids: string[]; text: string } }
  | { kind: "placed"; input: PlacedWorkRead }
  | { kind: "usageSummary"; input: { query: UsageQuery; now: number } }
  | { kind: "usageTasks"; input: { query: UsageTasksQuery; now: number } }
  | { kind: "usageTaskCosts"; input: { query: UsageTaskCostsQuery; now: number } }
  | { kind: "usageWrapped"; input: { query: UsageWrappedQuery; now: number } }
  | { kind: "costLimitRecent"; input: CostLimitRecentInput }
  | { kind: "windowUsage"; input: WindowUsageInput }
  | { kind: "savedWork"; input: { after: number; limit: number } }
  | { kind: "warmTable"; input: WarmTableInput }
  | { kind: "indexStep"; input: Record<string, never> };
export type RecordAnswer =
  | TaskSelection
  | ClosedTaskSearch
  | { matches: Record<string, TaskMatch> }
  | PlacedWorkAnswer
  | UsageSummary
  | UsageTasks
  | UsageTaskCosts
  | UsageWrapped
  | RecentFamilies
  | WindowUsage
  | SavedWorkPage
  | WarmTableAnswer
  | { more: boolean };
export type RecordParent =
  | { type: "open"; path: string }
  | { type: "batch"; reads: { id: number; request: RecordRead }[] };
export type RecordChild =
  | { type: "ready" }
  | { type: "failed"; message: string }
  | { type: "answer"; id: number; answer: RecordAnswer }
  | { type: "error"; id: number; message: string };
