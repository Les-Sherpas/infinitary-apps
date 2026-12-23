import { nowGroupOf } from "@shared/nowPanel";
import {
  ASK_KEEP_MS,
  ASK_WORDS,
  ASKS_LISTED,
  inEffect,
  type ReleaseFact,
  type TaskAsk,
  type TaskAsks,
} from "@shared/taskAsks";
import { closedPastWeek, type TaskBoard, type TaskView } from "@shared/tasks";
import { cutText } from "@shared/textCut";
import { currentReceipt } from "../storage/changeProjection";
import type { TaskRecord } from "../storage/taskRecords";
import type { ReadFact, ReleaseFacts, ReleaseWant } from "../tasks/releaseFacts";
import type { TaskService } from "../tasks/taskService";
import type { AskEnding } from "./askEnding";

/**
 * The least time between two builds of the answer: the board moves many
 * times a second while the crew works, and every board push re-reads Your
 * asks. A read inside it gets the last answer, and one build after it
 * catches up, announced with `task_asks` when it says something new.
 */
export const ASKS_BUILD_MS = 2_000;

/**
 * How long after its close merged work the board no longer lists is read
 * for a release fact: past it the change counts as in effect, so a read
 * never asks git about every merge of the record.
 */
export const ASK_RELEASE_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;

export type AskBoardHost = {
  tasks: TaskService;
  ending: Pick<AskEnding, "ownWorkOf">;
  board: () => TaskBoard;
  /** The board's views of rows it no longer lists (`TaskProtocol.viewsOf`). */
  views: (ids: readonly string[]) => TaskView[];
  facts: Pick<ReleaseFacts, "read">;
  /** A project's folder, while it is on disk. */
  folder: (repoId: string) => string | undefined;
  now: () => number;
  /** Tells every reader the answer moved (`task_asks`). */
  moved: (seq: number) => void;
  /** Runs `run` after `ms`; answers its cancel. */
  later?: (run: () => void, ms: number) => () => void;
};

const isMerge = (record: Pick<TaskRecord, "closedReason">) =>
  record.closedReason === "merged" || record.closedReason === "landed";

/**
 * Your asks (docs/task-board.md, "Your asks"): each followed message of the
 * captain's, newest first, whose own work - the open work list's rule
 * (`AskEnding.ownWork`), tied tasks left out - holds a task the board
 * lists, at most `ASKS_LISTED`. A message stays until `ASK_KEEP_MS` after
 * all of that work is closed and in effect, so merged work whose change is
 * not in the home's build yet keeps its message after the board's seven
 * days, and its row rides the answer (`TaskAsks.tasks`).
 */
export class AskBoard {
  // Counts on from the clock, so a home that restarted, updated or moved
  // answers with a seq no window holds from before.
  private seq: number;
  private last: { signature: string; value: TaskAsks; builtAt: number } | undefined;
  private trailing: (() => void) | undefined;

  constructor(private readonly host: AskBoardHost) {
    this.seq = host.now();
  }

  read(): TaskAsks {
    const last = this.last;
    if (last && this.host.now() - last.builtAt < ASKS_BUILD_MS) {
      this.catchUpLater(last.builtAt);
      return last.value;
    }
    return this.build();
  }

  /** Builds the answer again now, as a release fact moving does, and announces it when it moved. */
  refresh(): void {
    const before = this.seq;
    this.build();
    if (this.seq !== before) this.host.moved(this.seq);
  }

  dispose(): void {
    this.trailing?.();
    this.trailing = undefined;
  }

  private catchUpLater(builtAt: number): void {
    if (this.trailing || !this.host.later) return;
    const wait = Math.max(0, ASKS_BUILD_MS - (this.host.now() - builtAt));
    this.trailing = this.host.later(() => {
      this.trailing = undefined;
      this.refresh();
    }, wait);
  }

  private build(): TaskAsks {
    const now = this.host.now();
    const board = this.host.board();
    const listed = new Set(
      board.tasks
        .filter(
          (task) =>
            nowGroupOf(task) !== null &&
            !(task.status === "done" && closedPastWeek(task, board.at)),
        )
        .map((task) => task.id),
    );
    // A message whose own work holds no listed task may still keep merged
    // work closed before the board's week, until its change is in effect.
    const keepFrom = now - ASK_KEEP_MS;
    const merged = new Set(this.host.tasks.mergedSince(now - ASK_RELEASE_LOOKBACK_MS));
    // The walk starts from the work that can keep a message, never from the
    // whole followed history: on a long record that walk held the core
    // thread 0.3 s a build and over 1 s after a start.
    const reached = this.host.tasks.readProjection(() => {
      const ids = new Set<string>();
      for (const id of [...listed, ...merged])
        for (const ask of this.host.tasks.capture.asksAbove(id, false)) ids.add(ask.id);
      return ids;
    });
    const messages = this.host.tasks.capture
      .followedAsksNewest()
      .filter((message) => reached.has(message.id));
    const ownByAsk = this.host.ending.ownWorkOf(
      messages.map((message) => message.id),
      (own) => listedCount(own, listed) >= ASKS_LISTED,
    );
    const ownIds = new Set([...ownByAsk.values()].flat().map((task) => task.id));
    // Only merged work needs its whole record: its receipt names the commit
    // a release fact reads, and its close when it leaves.
    const records = new Map(
      this.host.tasks
        .getMany([...ownIds].filter((id) => merged.has(id)))
        .map((record) => [record.id, record]),
    );
    const wants: ReleaseWant[] = [];
    for (const record of records.values()) {
      if (record.status !== "done" || !isMerge(record) || !record.repoId) continue;
      const offBoard = !listed.has(record.id);
      const commit = currentReceipt(record)?.sha;
      const folder = this.host.folder(record.repoId);
      if (commit && folder)
        wants.push({
          taskId: record.id,
          folder,
          commit,
          ...(offBoard ? { since: true as const } : {}),
        });
    }
    const facts = this.host.facts.read(wants);
    const asks: TaskAsk[] = [];
    const kept = new Set<string>();
    for (const message of messages) {
      if (asks.length >= ASKS_LISTED) break;
      const own = ownByAsk.get(message.id);
      if (!own) continue;
      const taskIds: string[] = [];
      for (const task of own) {
        if (task.status === "dropped") continue;
        if (listed.has(task.id)) {
          taskIds.push(task.id);
          continue;
        }
        const record = records.get(task.id);
        if (record && keptAfterWeek(record, facts.get(task.id), keepFrom)) {
          taskIds.push(task.id);
          kept.add(task.id);
        }
      }
      if (taskIds.length === 0) continue;
      const text = this.host.tasks.capture.askTextOf(message.id) ?? "";
      const words = cutText(text, ASK_WORDS);
      asks.push({
        id: message.id,
        at: message.at,
        words,
        ...(words.length < text.length ? { cut: true as const } : {}),
        taskIds,
      });
    }
    const releases: Record<string, ReleaseFact> = {};
    for (const ask of asks) {
      for (const id of ask.taskIds) {
        const fact = facts.get(id)?.fact;
        if (fact) releases[id] = fact;
      }
    }
    const tasks = this.host.views([...kept]);
    const signature = JSON.stringify([asks, tasks, releases]);
    if (signature !== this.last?.signature) this.seq += 1;
    const value: TaskAsks = { seq: this.seq, at: now, asks, tasks, releases };
    this.last = { signature, value, builtAt: now };
    return value;
  }
}

/** How many messages so far hold a listed task: the walk stops once enough do. */
function listedCount(
  own: ReadonlyMap<string, readonly { id: string }[]>,
  listed: ReadonlySet<string>,
): number {
  let count = 0;
  for (const tasks of own.values()) if (tasks.some((task) => listed.has(task.id))) count += 1;
  return count;
}

/**
 * Whether merged work the board no longer lists still keeps its message:
 * its change is not in effect yet, or took effect within the keep. Without
 * a fact, or a time it took effect, it took effect at its close, as the
 * board's week says.
 */
function keptAfterWeek(record: TaskRecord, read: ReadFact | undefined, keepFrom: number): boolean {
  if (record.status !== "done" || !isMerge(record)) return false;
  if (!read) return false;
  if (!inEffect(read.fact)) return true;
  return Math.max(record.closedAt ?? 0, read.effectSince ?? 0) >= keepFrom;
}
