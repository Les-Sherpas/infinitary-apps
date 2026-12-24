import { priorityWords } from "../placed/computerChoice";
import type { InboxRow, InboxStore } from "../storage/inboxStore";
import type { KindWords } from "./wakes";

/**
 * The priority notice (docs/report-sort.md, "The priority notice"): a started
 * task's crewmate hears once that its task's priority changed, from the level
 * it knew to the latest one. The turn that reads only the notice leaves the
 * task as it was, as a quiet look does (`CrewTurns.beginTurn`).
 */
export type PriorityNoticeFacts = {
  kind: "task-priority-changed";
  /** The level its crewmate knew: the one before the first change it has not read. */
  from: number;
  to: number;
};

export const PRIORITY_NOTICE_WORDS: KindWords<PriorityNoticeFacts> = {
  "task-priority-changed": (facts) =>
    // i18n-exempt: served to the crewmate's model, never shown to a person
    `Your task's priority changed from ${priorityWords(facts.from)} to ${priorityWords(facts.to)}. If something you asked for at the old priority still waits its turn, such as a check that has not started, ask for it again at the new one, and leave what has started. This notice ends nothing you wait for and changes neither your scope nor your instructions. When nothing needs asking again, it needs no tool call and no report; when asking again changes what you wait for, report that.`,
};

type NoticeRow = InboxRow & { facts: PriorityNoticeFacts };

export function isPriorityNotice(row: Pick<InboxRow, "facts">): row is NoticeRow {
  return row.facts?.kind === "task-priority-changed";
}

type NoticeLane = Pick<
  InboxStore,
  "allFor" | "enqueue" | "revise" | "putBack" | "withdraw" | "transaction"
>;

/**
 * A started task's priority moved from `before` to `now`: its unread notice
 * goes on from the level its crewmate knew, or leaves the lane when the
 * change came back to that level. A notice a running turn holds counts as
 * read. Answers whether a notice waits.
 */
export function notePriorityChange(
  inbox: NoticeLane,
  taskId: string,
  before: number,
  now: number,
): boolean {
  if (before === now) return false;
  return inbox.transaction(() => {
    const unread = inbox.allFor(taskId).filter(isPriorityNotice);
    if (unread.length > 0) return fold(inbox, unread, now);
    inbox.enqueue(taskId, { facts: { kind: "task-priority-changed", from: before, to: now } });
    return true;
  });
}

/**
 * Before a delivery reads the lane: a notice its failed turn gave back and
 * one queued while that turn ran become the one notice the crewmate reads.
 * One the lane set aside stays there until the priority changes again.
 */
export function foldPriorityNotices(inbox: NoticeLane, taskId: string, now: number): void {
  const unread = inbox
    .allFor(taskId)
    .filter(isPriorityNotice)
    .filter((row) => row.escalatedAt === null);
  if (unread.length > 1) inbox.transaction(() => fold(inbox, unread, now));
}

/** `unread`, oldest first, becomes one notice from the oldest's known level to `now`, or none. */
function fold(inbox: NoticeLane, unread: readonly NoticeRow[], now: number): boolean {
  const [first, ...later] = unread;
  if (!first) return false;
  const { from, to } = first.facts;
  if (from === now) {
    inbox.withdraw(unread.map((row) => row.id));
    return false;
  }
  inbox.withdraw(later.map((row) => row.id));
  const body = { facts: { kind: "task-priority-changed" as const, from, to: now } };
  if (first.escalatedAt !== null) inbox.putBack(first.id, body);
  else if (to !== now) inbox.revise(first.id, body);
  return true;
}
