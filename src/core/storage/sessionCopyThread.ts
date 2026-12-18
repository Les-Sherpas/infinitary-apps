import * as path from "node:path";
import {
  MessageChannel,
  type MessagePort,
  receiveMessageOnPort,
  type Transferable,
  Worker,
} from "node:worker_threads";

/**
 * The thread that brings the app's copies of the Claude client's
 * transcripts up to the client's files (`SessionRecordStore.mirror`,
 * docs/claude-client.md "The record"). A pass reads what the client
 * appended and appends it to the copy; on a slow disk each of those calls
 * can wait for seconds, and on the main thread every wait held the whole
 * app (INF-14708's lab and the alpha.205 freeze record, where copy appends
 * were the largest named stall).
 *
 * - One thread runs every pass, one at a time, so a copy has one writer
 *   and two passes never append the same bytes.
 * - The passes nobody waits for are handed to the thread one at a time, in
 *   the order asked, so the one pass the main thread waits for (the seat's
 *   turn close) runs behind one other pass at most, never behind every
 *   crewmate's copy asked before it.
 * - The thread calls the file system itself, never through Node's shared
 *   file pool, so a copy waiting on the disk holds up no other file read.
 * - A pass appends only to the copy it measured: one written again whole
 *   meanwhile (the outside-words pass renames a new file into place) or
 *   removed is measured again, so the copy stays a byte prefix of the
 *   client's file.
 * - A pass handed on keeps its process alive until it is answered, as a
 *   pending file write would, and an idle thread keeps none alive: a plain
 *   Node process that used it ends on its own once its last pass is
 *   answered, and not before. A process ended mid-pass leaves the copy a
 *   prefix, which the next run's first pass extends.
 */

export type SessionMirrorOutcome =
  /** The copy now holds the client's file up to this many bytes. */
  | { kind: "copied"; bytes: number }
  /** The client has no file for the session (yet, or any more); the copy is untouched. */
  | { kind: "no-source" }
  /** The client's file no longer extends the copy; the copy is left as it was. */
  | { kind: "diverged" };

/** Runs copy passes for the stores of this process. */
export type SessionCopier = {
  pass(source: string, target: string): Promise<SessionMirrorOutcome>;
  /**
   * The same pass, with the main thread waiting for it: only for a read
   * that must see the copy whole at once and cannot wait (the seat's turn
   * close, `servedState`). It runs behind the one pass the thread has in
   * hand, if any. Throws when the pass takes longer than `waitMs`.
   */
  passWaiting(source: string, target: string, waitMs?: number): SessionMirrorOutcome;
};

/** How much of the copy's tail a pass compares before it extends it. */
export const PREFIX_CHECK_BYTES = 4096;

/** How long a waiting pass holds the main thread at most; the copy is then read as it stands. */
export const COPY_WAIT_MS = 5_000;

/** A copy written again whole this many times during one pass is left to the next pass. */
const MEASURES = 3;

/**
 * The pass, as plain JavaScript a worker thread evaluates
 * (`new Worker(..., { eval: true })`), like the helper's outbox writer: it
 * needs no built file of its own, and a test can run it on its own thread.
 */
const CORE = `
function sessionCopier(fs, path, prefixBytes, measures) {
  function readAt(fd, position, length) {
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const count = fs.readSync(fd, buffer, read, length - read, position + read);
      if (count === 0) break;
      read += count;
    }
    return buffer.subarray(0, read);
  }
  function sizeOf(file) {
    try {
      return fs.statSync(file).size;
    } catch (error) {
      if (error && error.code === "ENOENT") return 0;
      throw error;
    }
  }
  function tailOf(file, size, span) {
    let fd;
    try {
      fd = fs.openSync(file, "r");
    } catch (error) {
      if (error && error.code === "ENOENT") return undefined;
      throw error;
    }
    try {
      return readAt(fd, size - span, span);
    } finally {
      fs.closeSync(fd);
    }
  }
  function pass(source, target) {
    for (let measure = 0; measure < measures; measure++) {
      let input;
      try {
        input = fs.openSync(source, "r");
      } catch (error) {
        if (error && error.code === "ENOENT") return { kind: "no-source" };
        throw error;
      }
      try {
        const copied = sizeOf(target);
        const available = fs.fstatSync(input).size;
        if (available < copied) return { kind: "diverged" };
        if (copied > 0) {
          const span = Math.min(copied, prefixBytes);
          const tail = tailOf(target, copied, span);
          // Removed since it was measured: measure again.
          if (!tail) continue;
          if (!readAt(input, copied - span, span).equals(tail)) return { kind: "diverged" };
        }
        if (available === copied) return { kind: "copied", bytes: copied };
        const fresh = readAt(input, copied, available - copied);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const output = fs.openSync(target, "a");
        try {
          // This thread is the copy's only appender, so another size means
          // the copy was written again whole or removed since it was
          // measured: measure both files again.
          if (fs.fstatSync(output).size !== copied) continue;
          let written = 0;
          while (written < fresh.length)
            written += fs.writeSync(output, fresh, written, fresh.length - written);
        } finally {
          fs.closeSync(output);
        }
        return { kind: "copied", bytes: copied + fresh.length };
      } finally {
        fs.closeSync(input);
      }
    }
    throw new Error("the copy was written again whole during every measure of the pass");
  }
  return { pass };
}
`;

const THREAD = `
const { parentPort, workerData } = require("node:worker_threads");
const copier = sessionCopier(require("node:fs"), require("node:path"), workerData.prefixBytes, workerData.measures);
parentPort.on("message", (ask) => {
  let answer;
  try {
    answer = { id: ask.id, outcome: copier.pass(ask.source, ask.target) };
  } catch (error) {
    answer = { id: ask.id, error: error && error.message ? error.message : String(error) };
  }
  if (!ask.port) {
    parentPort.postMessage(answer);
    return;
  }
  ask.port.postMessage(answer);
  ask.port.close();
  Atomics.store(ask.signal, 0, 1);
  Atomics.notify(ask.signal, 0);
});
`;

/** A pass handed to the thread; a waiting pass carries the port and signal it answers on. */
export type CopyAsk = {
  id: number;
  source: string;
  target: string;
  port?: MessagePort;
  signal?: Int32Array;
};

/** The thread's answer to a pass. */
export type CopyAnswer = { id: number; outcome?: SessionMirrorOutcome; error?: string };

/** What the copier hears from its thread. */
export type CopyThreadEvents = {
  answered(answer: CopyAnswer): void;
  lost(why: string): void;
};

/** A started thread, as the copier hands it passes: a real worker, or a test's stand-in for one. */
export type CopyWorker = { post(ask: CopyAsk, transferList?: readonly Transferable[]): void };

/** A pass asked without waiting, until the thread answers it. */
type Ask = CopyAsk & {
  resolve: (outcome: SessionMirrorOutcome) => void;
  reject: (error: Error) => void;
};

/** The pass run in place, on the calling thread: for a test that steps it with the real file system. */
export function sessionCopierCore(fs: typeof import("node:fs")): {
  pass(source: string, target: string): SessionMirrorOutcome;
} {
  // i18n-exempt: the copier's own source, which no person reads
  return new Function(`${CORE}\nreturn sessionCopier;`)()(fs, path, PREFIX_CHECK_BYTES, MEASURES);
}

function startCopyWorker(events: CopyThreadEvents): CopyWorker {
  const worker = new Worker(`${CORE}\n${THREAD}`, {
    eval: true,
    workerData: { prefixBytes: PREFIX_CHECK_BYTES, measures: MEASURES },
  });
  // Passes handed on that answer through the "message" event; a waiting
  // pass answers on its own port, to a main thread held until it does.
  let unanswered = 0;
  worker.on("message", (answer: CopyAnswer) => {
    if (--unanswered === 0) worker.unref();
    events.answered(answer);
  });
  worker.on("error", (error) => events.lost(error.message));
  // i18n-exempt: a line in the app's own log, read in English like its others
  worker.on("exit", () => events.lost("the transcript copy thread stopped"));
  // After the listeners: adding a worker's first "message" listener refs it
  // again in Node, and an idle thread must keep no process alive.
  worker.unref();
  return {
    post: (ask, transferList) => {
      if (!ask.port && unanswered++ === 0) worker.ref();
      worker.postMessage(ask, transferList);
    },
  };
}

export class SessionCopyThread implements SessionCopier {
  private worker: CopyWorker | undefined;
  private id = 0;
  /** The pass asked without waiting that the thread holds: one at most. */
  private inHand: Ask | undefined;
  /** Passes asked without waiting and not yet handed to the thread, oldest first. */
  private readonly queued: Ask[] = [];

  constructor(private readonly start: (events: CopyThreadEvents) => CopyWorker = startCopyWorker) {}

  pass(source: string, target: string): Promise<SessionMirrorOutcome> {
    return new Promise((resolve, reject) => {
      this.queued.push({ id: ++this.id, source, target, resolve, reject });
      // Asks queue only while one is in hand, so with none in hand this
      // hands on the ask just made, and a thread that cannot start
      // rejects it here.
      this.handOn();
    });
  }

  passWaiting(source: string, target: string, waitMs = COPY_WAIT_MS): SessionMirrorOutcome {
    const worker = this.started();
    const id = ++this.id;
    const { port1, port2 } = new MessageChannel();
    const signal = new Int32Array(new SharedArrayBuffer(4));
    try {
      worker.post({ id, source, target, port: port2, signal }, [port2]);
      Atomics.wait(signal, 0, 0, waitMs);
      const answer = receiveMessageOnPort(port1)?.message as CopyAnswer | undefined;
      if (!answer) throw new Error(`the transcript copy took longer than ${waitMs} ms`);
      if (answer.error !== undefined) throw new Error(answer.error);
      return answer.outcome as SessionMirrorOutcome;
    } finally {
      port1.close();
    }
  }

  /** Hand the thread the oldest pass asked without waiting, once it holds none. */
  private handOn(): void {
    if (this.inHand) return;
    const next = this.queued.shift();
    if (!next) return;
    const worker = this.started();
    this.inHand = next;
    worker.post({ id: next.id, source: next.source, target: next.target });
  }

  private started(): CopyWorker {
    if (this.worker) return this.worker;
    const worker = this.start({
      // A waiting pass answers on its own port, so every answer here is the pass in hand.
      answered: (answer) => {
        const ask = this.inHand;
        if (this.worker !== worker || !ask || ask.id !== answer.id) return;
        this.inHand = undefined;
        if (answer.error !== undefined) ask.reject(new Error(answer.error));
        else ask.resolve(answer.outcome as SessionMirrorOutcome);
        this.handOn();
      },
      lost: (why) => {
        if (this.worker !== worker) return;
        this.worker = undefined;
        const asked = [...(this.inHand ? [this.inHand] : []), ...this.queued.splice(0)];
        this.inHand = undefined;
        // Every pass asked before the thread stopped fails with it, as one
        // already handed to it would; the next pass starts another thread.
        for (const ask of asked) ask.reject(new Error(why));
      },
    });
    this.worker = worker;
    return worker;
  }
}

let shared: SessionCopyThread | undefined;

/** The process's one copy thread, started at its first pass. */
export function sessionCopyThread(): SessionCopier {
  shared ??= new SessionCopyThread();
  return shared;
}
