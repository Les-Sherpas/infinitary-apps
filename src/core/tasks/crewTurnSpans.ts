import { statSync } from "node:fs";
import { userTextOf } from "@shared/servedFrame";
import type { TaskTimeSpan } from "@shared/taskTime";
import {
  CLIENT_INTERRUPT_NOTICE,
  type EntryFold,
  type FollowerRead,
  timeOf,
} from "../storage/sessionReader";
import type { TaskRecord } from "../storage/taskRecords";
import type { FollowedSession } from "./crewTranscript";

type JsonRecord = Record<string, unknown>;

/** How many session files' turns are kept at once, the least recently read let go first. */
const SPANS_KEPT_MAX = 2048;

/**
 * A crewmate's turns, read from the sessions the app keeps for its task
 * (docs/task-record.md, "Where a task's time went"): each runs from a
 * message the crewmate was sent to the last line of the conversation before
 * the next one. The client's interrupt notice is nobody's message, so it
 * starts no turn. A line with no time of its own takes the newest time read
 * before it. It keeps the turns alone, so a session is followed through it
 * without its entries.
 */
export function turnSpansFold(): EntryFold<TaskTimeSpan[]> {
  const spans: TaskTimeSpan[] = [];
  let clock = 0;
  const reach = (at: number) => {
    const open = spans.at(-1);
    if (open) open.to = Math.max(open.to, at);
  };
  return {
    add: (entry, joined) => {
      // The message it joined already gave its time.
      if (joined) return;
      const at = timeOf(entry) ?? clock;
      clock = Math.max(clock, at);
      if (entry.type === "compaction") return reach(at);
      if (entry.type !== "message") return;
      const message = entry.message as JsonRecord | undefined;
      if (!message) return;
      const notice =
        message.role === "user" && CLIENT_INTERRUPT_NOTICE.test(userTextOf(message.content).trim());
      if (message.role !== "user" || notice) return reach(at);
      spans.push({ from: at, to: at });
    },
    // Copies: the last turn still grows.
    value: () => spans.filter((span) => span.from > 0).map((span) => ({ ...span })),
  };
}

/** The turns of a session already read whole. */
export function turnSpansOf(entries: readonly JsonRecord[]): TaskTimeSpan[] {
  const fold = turnSpansFold();
  for (const entry of entries) fold.add(entry, false);
  return fold.value();
}

/**
 * Every turn a task's crewmate took, across its kept sessions, oldest first.
 * Each session is followed through a fold that keeps only its turns
 * (`CrewTranscripts.sessions`), so one that grew costs its new lines. Each
 * file's turns are kept with the inode and size they were read at, and a
 * file still there is not opened again.
 */
export class CrewTurnSpans {
  private readonly kept = new Map<string, KeptSpans>();

  constructor(private readonly sessions: (task: TaskRecord) => readonly FollowedSession[]) {}

  of(task: TaskRecord): TaskTimeSpan[] {
    return this.sessions(task)
      .flatMap((session) => this.read(session))
      .sort((a, b) => a.from - b.from);
  }

  private read(session: FollowedSession): TaskTimeSpan[] {
    let kept = this.kept.get(session.path);
    if (kept) this.kept.delete(session.path);
    if (!kept || !sameFile(kept.file, fileAt(session.path))) {
      const { value, file } = session.read();
      kept = { file, spans: value };
    }
    this.kept.set(session.path, kept);
    if (this.kept.size > SPANS_KEPT_MAX) {
      const oldest = this.kept.keys().next().value;
      if (oldest !== undefined) this.kept.delete(oldest);
    }
    return kept.spans;
  }
}

type FileAt = FollowerRead["file"];

type KeptSpans = { file: FileAt; spans: TaskTimeSpan[] };

function fileAt(path: string): FileAt {
  try {
    const { ino, size } = statSync(path);
    return { ino, size };
  } catch {
    return null;
  }
}

/** A file that could not be read is never the same, so its next read asks its follower again. */
function sameFile(a: FileAt, b: FileAt): boolean {
  return a !== null && b !== null && a.ino === b.ino && a.size === b.size;
}
