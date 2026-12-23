import { PERSISTENT_BUDGET_MS } from "@shared/reasoning";
import { formatServedLocalTime } from "../prompts/timeZone";
import type { PersistentAsk, PersistentSelection } from "../session/session";
import type { CrewCore } from "./crewCore";

type ModelRef = { provider: string; id: string };

/**
 * Whether the task asks for Persistent on `model` (docs/model-lists.md,
 * "Persistent"): the captain named it for the task, or, with no effort
 * named, the model's Settings choice in the task's level is Persistent and
 * the task's care is not Quick, which steps that choice down to Max.
 */
export function asksPersistent(
  core: Pick<CrewCore, "options" | "briefs">,
  taskId: string,
  model: ModelRef,
): boolean {
  const shape = core.options.tasks.get(taskId)?.shape;
  if (shape?.override_reasoning !== undefined)
    return shape.override_reasoning === "max" && shape.override_persistent === true;
  const routed = core.options.router?.servedChoice(taskId);
  if (!routed || routed.model.provider !== model.provider || routed.model.id !== model.id)
    return false;
  if (!core.options.router?.persistentChoice(model, routed.slot)) return false;
  return core.briefs.deriveRigor(taskId) !== "quick";
}

/**
 * What one crew request of the task asks, read before it is sent; the
 * computer that sends it checks its account's list (`persistentRuntime`).
 * The time budget starts at the first ask, and that start is kept, so the
 * deadline stays put.
 */
export function persistentAskFor(
  core: Pick<CrewCore, "options" | "briefs" | "now">,
  taskId: string,
  model: ModelRef,
): PersistentAsk {
  if (!asksPersistent(core, taskId, model)) return undefined;
  const since = core.options.tasks.placement.persistentSince(taskId, core.now());
  return { until: since + PERSISTENT_BUDGET_MS };
}

/** The task record's line for what a request went at. */
// i18n-exempt: a task record note, written in English as every speed note is
export function persistentNote(
  model: ModelRef & { name?: string },
  selection: PersistentSelection,
  zone?: string,
): string {
  const name = model.name ?? model.id;
  if (selection.sent === "persistent")
    return `${name}: Persistent reasoning${selection.until !== undefined ? ` until ${formatServedLocalTime(selection.until, zone)}` : ""}.`;
  return `${name}: Persistent requested. Using Max on the same model and account because ${selection.reason ?? "Persistent is not available"}.`;
}
