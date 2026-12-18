import { dirname, join } from "node:path";
import { SessionCompletionStore } from "../storage/sessionCompletionStore";
import { type SessionFileLook, sessionCompleteOffset } from "../storage/sessionReader";
import { sqliteThread } from "../storage/sqliteThread";
import type { ModelSession, SessionEvent } from "./session";

/**
 * Stops following, after one last pass over the source. `caughtUp` settles
 * once a pass begun after it was called has handed on what it found: a
 * pass's completions go on only after the database thread keeps them, so
 * an owner that must hear a turn's completions before its end waits for it.
 */
export type Following = (() => Promise<void>) & { caughtUp(): Promise<void> };

const notFollowing = (unsubscribe: () => void): Following =>
  Object.assign(async () => unsubscribe(), { caughtUp: async () => {} });

/**
 * Observe the complete durable source on the computer running the session,
 * never the display events or a remote copy. Pi persists after its display
 * notification, so one microtask reads that appended suffix. Claude refreshes
 * its incremental copy before reading. A failed delivery stays in the outbox.
 */
export async function followCompletions(
  session: ModelSession,
  listener: (event: SessionEvent) => void,
  now: () => number,
  local = true,
  journalPath?: string,
): Promise<Following> {
  if (!local) return notFollowing(session.subscribe(listener));
  const initial = await session.recordPath({ refresh: true });
  if (!initial) return notFollowing(session.subscribe(listener));
  // The follower reads the record on the journal's database thread, so a
  // slow disk holds that thread, never the app.
  const thread = sqliteThread();
  const look: SessionFileLook = (file, from, max) => thread.read(file, from, max);
  const waitsForRecovery = (error: unknown) =>
    console.error("[session] completion observation waits for recovery", error);
  // A thread that cannot read leaves the first activation to measure the
  // record when it can; meanwhile no pass reads it either.
  const baseline = await sessionCompleteOffset(look, initial).catch((error: unknown) => {
    waitsForRecovery(error);
    return undefined;
  });
  const journal = journalPath ?? join(dirname(initial), "completions.sqlite");
  let store: SessionCompletionStore | undefined;
  let recovering = true;
  let scheduled = false;
  let requested = false;
  let stopped = false;
  let running = Promise.resolve();
  let closing: Promise<void> | undefined;
  const scan = async () => {
    const refreshing = session.recordPath({ refresh: true });
    const path = refreshing instanceof Promise ? await refreshing : refreshing;
    if (!path) return;
    // Pi allocates a record's name before creating its file. Do not create
    // directories or indexes for a session that has not written anything.
    if (!store) {
      if (!(await look(path, 0, 0)) && !(await look(journal, 0, 0))) return;
      store = await SessionCompletionStore.open(journal, now, thread);
      await store.activate(initial, baseline);
    }
    if (recovering) {
      await store.recover(listener, dirname(path));
      recovering = false;
    }
    await store.scan(path, listener);
  };
  const safelyScan = async () => {
    try {
      await scan();
    } catch (error) {
      waitsForRecovery(error);
    }
  };
  const drain = async () => {
    while (requested && !stopped) {
      requested = false;
      await safelyScan();
    }
    scheduled = false;
  };
  const schedule = () => {
    if (stopped) return;
    requested = true;
    if (scheduled) return;
    scheduled = true;
    running = Promise.resolve().then(drain);
  };
  const unsubscribe = session.subscribe((event) => {
    listener(event);
    // A streamed piece of a reply adds no line to the record: a backend
    // writes a line once a message or block ends, and the tool event, next
    // request start or turn end after it scans that line. Scanning on every
    // piece would read the transcript on the main thread once per piece, and
    // a slow disk holds the app inside each read (INF-14708).
    if (event.type !== "assistant_delta" && event.type !== "thinking_delta") schedule();
  });
  schedule();
  const stop = () => {
    if (closing) return closing;
    unsubscribe();
    stopped = true;
    // Finish the in-flight refresh and one last pass before closing its index.
    // The owner awaits this before deleting a task or closing its database,
    // so a close whose last write failed still settles it: the facts that
    // write left unacknowledged are handed on again when the journal opens.
    closing = running
      .then(safelyScan)
      .finally(() => store?.close())
      .catch(waitsForRecovery);
    return closing;
  };
  return Object.assign(stop, {
    caughtUp: () => {
      // A pass already running may have read the source before its newest
      // lines: asking again makes the drain run one more after it.
      schedule();
      return closing ?? running;
    },
  });
}
