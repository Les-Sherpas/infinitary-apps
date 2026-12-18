import { usedOn } from "@shared/accountUseOn";
import type { ScheduleRecord } from "../storage/scheduleStore";
import type { ListenedEvent } from "./scheduler";

type RuleFacts = Pick<ScheduleRecord, "connection" | "projectId" | "task">;

/** Why an event rule waits, and which stop it is (docs/automation.md, "Events"). */
export type RuleStop = { words: string; by: "connection" | "use-on" };

/**
 * Whether a rule looks at the event it found: the same connection, its
 * integration not paused, and a rule of its own (not a hold's) on a project
 * the connection's Use on lists.
 */
export function looksAt(
  record: RuleFacts,
  listened: ListenedEvent | undefined,
): listened is ListenedEvent {
  return (
    !!listened &&
    listened.connection === record.connection &&
    !listened.paused &&
    (record.task !== undefined || letsUnderUseOn(listened, record.projectId ?? null))
  );
}

/** Why a rule may not listen to a connection its Use on keeps from the rule's project. */
export function ruleWordsUnderUseOn(found: Pick<ListenedEvent, "name" | "useOn">): string {
  // i18n-exempt: served to the first mate in English, as every refusal of a rule's save here
  return found.useOn === "unread"
    ? `The app could not read which projects may use ${found.name}, so no rule listens to it until the captain sets its Use on again in Settings → Integrations.`
    : `${found.name}'s Use on lists only some projects, so a rule that listens to it needs one of them as its project. The captain changes Use on in Settings → Integrations.`;
}

/** Whether the connection's Use on lets a rule of `project` listen (docs/integrations.md, "Use on"). */
export function letsUnderUseOn(
  listened: Pick<ListenedEvent, "useOn">,
  project: string | null,
): boolean {
  return listened.useOn !== "unread" && usedOn(listened.useOn, project);
}

/**
 * The Use on stop of an event rule on the connection it was saved with: it
 * changes only with the connection's Use on or the rule's project.
 */
export function stopUnderUseOn(record: RuleFacts, found: ListenedEvent): RuleStop | undefined {
  return record.task !== undefined || letsUnderUseOn(found, record.projectId ?? null)
    ? undefined
    : { words: ruleWordsUnderUseOn(found), by: "use-on" };
}
