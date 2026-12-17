import type { StoreValue } from "@infinitary/contracts";
import { PANEL_GROUPS, type PanelGroup, type TagFilter } from "./rows";

/**
 * Where a person left the Tasks panel, kept for its next page (`rail.keep`):
 * a page let go out of sight is born again from it, with the same groups
 * open, the same search and its words, the pressed tag and the list's stop
 * (docs/ui-plugins.md, "A panel let go"). The groups the captain collapsed,
 * the grouping and the tag and priority groups are the panel's store's.
 */
export type TasksPlace = {
  expanded: PanelGroup[];
  searching: boolean;
  query: string;
  tag: TagFilter;
  stop: string | null;
};

/** The search's words a place keeps: enough for any search, well inside what a keep holds. */
const QUERY_KEPT_MAX = 500;
/** A list stop is a row's or a header's key: a task id or a group name, never long. */
const STOP_KEPT_MAX = 200;

export const NO_PLACE: TasksPlace = {
  expanded: [],
  searching: false,
  query: "",
  tag: null,
  stop: null,
};

export function tasksPlaceValue(place: TasksPlace): StoreValue {
  return { ...place, query: place.query.slice(0, QUERY_KEPT_MAX) };
}

/** A kept value read back, field by field: anything else is the place a fresh page starts from. */
export function tasksPlaceOf(value: StoreValue): TasksPlace {
  if (!value || typeof value !== "object" || Array.isArray(value)) return NO_PLACE;
  const kept = value as Record<string, StoreValue>;
  const groups: readonly string[] = PANEL_GROUPS;
  return {
    expanded: Array.isArray(kept.expanded)
      ? kept.expanded.filter(
          (group): group is PanelGroup => typeof group === "string" && groups.includes(group),
        )
      : [],
    searching: kept.searching === true,
    query: typeof kept.query === "string" ? kept.query.slice(0, QUERY_KEPT_MAX) : "",
    tag: typeof kept.tag === "string" ? kept.tag : null,
    stop: typeof kept.stop === "string" && kept.stop.length <= STOP_KEPT_MAX ? kept.stop : null,
  };
}
