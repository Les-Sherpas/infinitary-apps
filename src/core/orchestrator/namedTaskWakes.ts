import { type Card, cardPresentation } from "@shared/cards";
import { taskKeysIn } from "@shared/taskKeys";
import { formatServedLocalTime } from "../prompts/timeZone";
import type { TaskRecord } from "../storage/taskRecords";
import type { KindWords, TypedWake } from "./wakes";

/**
 * A task an open decision card names changed after the card's latest
 * revision (INF-16227, part card-facts-wake): its author hears it once and
 * judges whether the card still holds. The host reads only typed facts - the
 * exact keys a card writes (`taskKeysIn`), the task record's times and the
 * card's revisions - and draws, judges and refuses nothing.
 */

/** The recorded status changes a card's author hears about. */
export type NamedTaskChange = "started" | "paused" | "merged" | "done" | "dropped";

export type NamedTaskFacts = {
  kind: "named-task-changed";
  card: { id: string; title: string; revisedAt: number };
  task: { key: string; title: string };
  change: NamedTaskChange;
  at: number;
};

const CHANGE_WORDS: Record<NamedTaskChange, string> = {
  started: "started",
  paused: "was paused: it went back to the backlog",
  merged: "merged",
  done: "closed as done",
  dropped: "was dropped",
};

export const NAMED_TASK_WORDS: KindWords<NamedTaskFacts> = {
  "named-task-changed": (facts, _wake, options) => {
    const when = (at: number) => formatServedLocalTime(at, options?.timeZone);
    const { key, title } = facts.task;
    // i18n-exempt: served only to the card author's model, which reads English
    return `[fm-op] Your open card "${facts.card.title}" (${facts.card.id}) names ${key} "${title}". ${key} ${CHANGE_WORDS[facts.change]} at ${when(facts.at)}, after you last revised the card at ${when(facts.card.revisedAt)}. Re-read the card and revise it under the same id if what it says about ${key} no longer holds; if it still holds, leave the card as it is.`;
  },
};

/**
 * Each status change the record holds for a task, with its time: its start
 * (`startedAt`, which a later dispatch keeps), its newest move back to the
 * backlog while started (`backlogSince`), and its close by status and reason.
 */
export function recordedChanges(
  record: Pick<TaskRecord, "status" | "closedReason" | "startedAt" | "closedAt" | "backlogSince">,
): { change: NamedTaskChange; at: number }[] {
  const changes: { change: NamedTaskChange; at: number }[] = [];
  if (record.startedAt != null) changes.push({ change: "started", at: record.startedAt });
  // A close leaves `backlogSince` as it was, so a pause stays told after the task closes.
  if (record.backlogSince != null) changes.push({ change: "paused", at: record.backlogSince });
  if (record.closedAt != null && (record.status === "done" || record.status === "dropped")) {
    const change =
      record.status === "dropped"
        ? "dropped"
        : record.closedReason === "merged" || record.closedReason === "landed"
          ? "merged"
          : "done";
    changes.push({ change, at: record.closedAt });
  }
  return changes;
}

/** The lane a card's author hears on: its crewmate's task, or the first mate. */
export type CardAuthorLane = { lane: "crewmate"; taskId: string } | { lane: "firstmate" };

export type NamedTaskWakesHost = {
  /** Every open card, at the version its author last wrote. */
  openCards(): Iterable<Card>;
  /** When the card's author last wrote a version of it that changed what it shows. */
  revisedAt(card: Card): number;
  tasksByKey(keys: readonly string[]): TaskRecord[];
  /** Whether the wake named `once` about `ref` already went out (`InboxStore.woken`). */
  woken(ref: string, once: string): boolean;
  /** Queue the wake on the author's lane; it records `once` with the row. */
  wake(to: CardAuthorLane, wake: TypedWake & { once: string }, ref: string): void;
};

/** The name one change goes out once for: the card, the task, the change and its time. */
export function namedTaskOnce(cardId: string, taskId: string, change: NamedTaskChange, at: number) {
  return `named-task-changed:${cardId}:${taskId}:${change}:${at}`;
}

function authorLane(card: Card): CardAuthorLane | undefined {
  if (card.author === "firstmate") return { lane: "firstmate" };
  if (card.author === "crewmate" && card.taskId) return { lane: "crewmate", taskId: card.taskId };
  return undefined;
}

export class NamedTaskWakes {
  constructor(private readonly host: NamedTaskWakesHost) {}

  /**
   * One look: every open decision card whose text names a task by its exact
   * recorded key, limited to cards naming one of `changed` when given. A
   * crewmate's own task is left out of its card, since that card is about
   * the work it is doing.
   */
  look(changed?: readonly string[]): void {
    for (const card of this.host.openCards()) {
      if (cardPresentation(card) !== "decision") continue;
      const to = authorLane(card);
      if (!to) continue;
      const keys = taskKeysIn(`${card.title}\n${card.body}`);
      if (keys.length === 0) continue;
      const named = this.host
        .tasksByKey(keys)
        .filter((record) => keys.includes(record.key) && record.id !== card.taskId)
        .filter((record) => !changed || changed.includes(record.id));
      if (named.length === 0) continue;
      let revisedAt: number | undefined;
      for (const record of named) {
        // A crewmate's row is about its own task; the first mate's about the task that changed.
        const ref = to.lane === "crewmate" ? to.taskId : record.id;
        for (const { change, at } of recordedChanges(record)) {
          if (at <= card.createdAt) continue;
          const once = namedTaskOnce(card.id, record.id, change, at);
          if (this.host.woken(ref, once)) continue;
          revisedAt ??= this.host.revisedAt(card);
          if (at <= revisedAt) continue;
          this.host.wake(
            to,
            {
              facts: {
                kind: "named-task-changed",
                card: { id: card.id, title: card.title, revisedAt },
                task: { key: record.key, title: record.title },
                change,
                at,
              },
              once,
            },
            ref,
          );
        }
      }
    }
  }
}
