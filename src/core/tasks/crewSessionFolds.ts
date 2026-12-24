import { userTextOf } from "@shared/servedFrame";
import {
  CLIENT_INTERRUPT_NOTICE,
  CLIENT_NOTICE,
  type EntryFold,
  FoldedSession,
  type FoldRead,
} from "../storage/sessionReader";

type JsonRecord = Record<string, unknown>;

/** What bounds a `SessionFolds`; the least recently read goes first past either. */
type FoldLimits<T> = {
  files: number;
  /** How much one reading holds, in whatever unit `weight` bounds. */
  weigh?: (value: T) => number;
  weight?: number;
};

/** Many session files, each followed through a fold of its own (`FoldedSession`). */
export class SessionFolds<T> {
  private readonly held = new Map<string, { session: FoldedSession<T>; weight: number }>();
  private weight = 0;

  constructor(
    private readonly begin: () => EntryFold<T>,
    private readonly limits: FoldLimits<T>,
  ) {}

  read(path: string): FoldRead<T> {
    const session = this.take(path);
    const read = session.read();
    this.keep(path, session, this.limits.weigh?.(read.value) ?? 0);
    return read;
  }

  async readAhead(path: string): Promise<void> {
    const weight = this.held.get(path)?.weight ?? 0;
    const session = this.take(path);
    this.keep(path, session, weight);
    await session.readAhead();
  }

  private take(path: string): FoldedSession<T> {
    const held = this.held.get(path);
    if (!held) return new FoldedSession(path, this.begin);
    this.held.delete(path);
    this.weight -= held.weight;
    return held.session;
  }

  private keep(path: string, session: FoldedSession<T>, weight: number): void {
    this.held.set(path, { session, weight });
    this.weight += weight;
    const { files, weight: most = Number.POSITIVE_INFINITY } = this.limits;
    for (const [oldest, { weight: freed }] of this.held) {
      if (oldest === path || (this.held.size <= files && this.weight <= most)) return;
      this.held.delete(oldest);
      this.weight -= freed;
    }
  }
}

/**
 * What the captain's lines of a transcript are read from: the session's
 * prompts, whole, and between them only the times other entries give.
 */
export type SessionPrompts = {
  /**
   * Entries `transcriptLines` reads the same captain's lines from as from
   * the whole session. Each stretch between prompts is two entries: a line
   * at the newest time a line in it is shown at, and the clock it left.
   */
  entries: () => JsonRecord[];
  /** The first time the session gives, which orders it among the task's others. */
  start: number | null;
  prompts: number;
  /** The newest time a line after the last prompt is shown at. */
  tail: number | null;
  /** Characters of prompt text held. */
  size: number;
};

type Stretch = { shown: number | null; clock: number | null };

const later = (a: number | null, b: number | null) =>
  a === null ? b : b === null ? a : Math.max(a, b);

function stretchEntries({ shown, clock }: Stretch): JsonRecord[] {
  return [
    ...(shown === null
      ? []
      : [
          {
            type: "message",
            timestamp: shown,
            message: { role: "assistant", content: [{ type: "text", text: "-" }] },
          },
        ]),
    ...(clock === null ? [] : [{ type: "clock", timestamp: clock }]),
  ];
}

export function sessionPromptsFold(): EntryFold<SessionPrompts> {
  const kept: JsonRecord[] = [];
  let stretch: Stretch = { shown: null, clock: null };
  let start: number | null = null;
  let clock: number | null = null;
  let prompts = 0;
  let size = 0;
  return {
    add: (entry) => {
      const own = entryTimeOf(entry);
      const at = own ?? clock;
      start ??= at;
      clock = later(clock, at);
      const text = promptOf(entry);
      if (text === null) {
        stretch.clock = later(stretch.clock, at);
        if (showsLine(entry)) stretch.shown = later(stretch.shown, at);
        return;
      }
      kept.push(...stretchEntries(stretch), {
        type: "message",
        id: entry.id,
        served: entry.served,
        // One with no time takes the task's clock, which an earlier session may have moved.
        ...(own === null ? {} : { timestamp: own }),
        message: { role: "user", content: text },
      });
      stretch = { shown: null, clock: null };
      prompts += 1;
      size += text.length;
    },
    value: () => ({
      entries: () => [...kept, ...stretchEntries(stretch)],
      start,
      prompts,
      tail: stretch.shown,
      size,
    }),
  };
}

/** The words of a prompt the transcript shows; null for the client's own notices and every other entry. */
function promptOf(entry: JsonRecord): string | null {
  const message = entry.message as JsonRecord | undefined;
  if (entry.type !== "message" || message?.role !== "user") return null;
  if (message.commandMode === CLIENT_NOTICE) return null;
  const text = userTextOf(message.content).trim();
  return !text || CLIENT_INTERRUPT_NOTICE.test(text) ? null : text;
}

/** Whether the transcript shows a line for an entry that is no prompt, which a line placed by its time goes before. */
function showsLine(entry: JsonRecord): boolean {
  if (entry.type === "compaction") return true;
  const message = entry.message as JsonRecord | undefined;
  if (entry.type !== "message" || message?.role !== "assistant") return false;
  if (message.stopReason === "error") return true;
  const content = Array.isArray(message.content) ? (message.content as JsonRecord[]) : [];
  return content.some(
    (part) =>
      (part.type === "text" && typeof part.text === "string" && part.text.trim() !== "") ||
      (part.type === "toolCall" && typeof part.name === "string"),
  );
}

/** When a session entry was written: its own time, else its message's. */
export function entryTimeOf(entry: JsonRecord): number | null {
  const value = entry.timestamp ?? (entry.message as JsonRecord | undefined)?.timestamp;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
