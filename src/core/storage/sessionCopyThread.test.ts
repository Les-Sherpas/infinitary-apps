/**
 * INF-14726: the app's copy of a Claude transcript is brought up to the
 * client's file on a thread of its own, so the client keeps writing while a
 * pass runs. The rule, from docs/claude-client.md ("The record") and the
 * task's brief: a pass leaves the copy a byte prefix of the client's file,
 * holding at least what the client had written when it began, wherever the
 * client's appends fall between the pass's own file calls; a whole rewrite
 * of the two files, one after the other in either order, that changes the
 * copy's size (the words-from-outside pass, docs/task-retention.md) leaves
 * it a prefix too once both are rewritten, and the next pass completes it;
 * so does removing the copy, as deleting a task's records does: a pass
 * never splices the client's bytes onto a copy at another length than it
 * measured. A rewrite that leaves the copy's size alone is outside the
 * rule: those writers change a conversation only once its session is
 * closed, and a closed session asks no pass.
 *
 * A bounded check on the pass the thread runs: every placement of one or
 * two of those events before any of the pass's file calls, from three
 * starts - no copy yet, a copy behind and a copy already whole - whose
 * passage lies further back than the pass's tail compare reaches.
 */
import * as fs from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  type CopyAsk,
  type CopyThreadEvents,
  SessionCopyThread,
  type SessionMirrorOutcome,
  sessionCopierCore,
} from "./sessionCopyThread";

const SESSION = "5b0c7a52-3d4e-4f60-8a71-92b3c4d5e6f7";
const PASSAGE =
  "<<outside google-data 2026-11-02T09:14:00Z>>Subject: Friday dinner\nFrom: Lena\nTable for four at eight, the usual place.<</outside>>";
const NOTE = "[Google content deleted]";

const line = (entry: object) => `${JSON.stringify(entry)}\n`;
const L1 = line({
  type: "user",
  uuid: "6f1d2c3b-0a9e-4d8c-b7a6-1e2f3a4b5c6d",
  timestamp: "2026-11-02T17:14:03.120Z",
  sessionId: SESSION,
  message: {
    role: "user",
    content: [{ type: "tool_result", tool_use_id: "toolu_01Gmail", content: PASSAGE }],
  },
});
/** A file read whole, as long as a crewmate's reads of source files often are. */
const READ = line({
  type: "user",
  uuid: "9c4a5f6e-3d2b-4a1f-8e9d-4b5c6d7e8f90",
  timestamp: "2026-11-02T17:14:04.360Z",
  sessionId: SESSION,
  message: {
    role: "user",
    content: [
      {
        type: "tool_result",
        tool_use_id: "toolu_01ReadCopy",
        content: fs.readFileSync(new URL("./sessionCopyThread.ts", import.meta.url), "utf8"),
      },
    ],
  },
});
const L2 = line({
  type: "assistant",
  uuid: "7a2e3d4c-1b0f-4e9d-8c7b-2f3a4b5c6d7e",
  timestamp: "2026-11-02T17:14:05.480Z",
  sessionId: SESSION,
  message: { role: "assistant", content: [{ type: "text", text: "Lena booked Friday at eight." }] },
});
const L3 = line({
  type: "assistant",
  uuid: "8b3f4e5d-2c1a-4f0e-9d8c-3a4b5c6d7e8f",
  timestamp: "2026-11-02T17:14:07.910Z",
  sessionId: SESSION,
  message: {
    role: "assistant",
    content: [
      {
        type: "tool_use",
        id: "toolu_02Calendar",
        name: "Bash",
        input: { command: "infinitary-integrations-axi call google calendar_add" },
      },
    ],
  },
});
const half = (text: string) => text.slice(0, Math.floor(text.length / 2));

type Event = "append-line" | "rewrite-client" | "rewrite-copy" | "copy-removed";
const ALL: readonly Event[] = ["append-line", "rewrite-client", "rewrite-copy", "copy-removed"];

/**
 * What the copy holds and what the client's file holds before the pass,
 * and what may happen during it. The pass copies bytes, never lines, so a
 * copy ending mid-line stands for any copy behind the client's file. A
 * copy holds the due passage, so a rewrite changes its size.
 */
const STARTS = {
  "no copy yet": { copy: undefined, client: L1 + READ + L2, events: ["append-line"] },
  "a copy ending mid-line": {
    copy: L1 + READ + half(L2),
    client: L1 + READ + L2 + L3,
    events: ALL,
  },
  "a copy already whole": { copy: L1 + READ + L2, client: L1 + READ + L2, events: ALL },
} satisfies Record<string, { copy: string | undefined; client: string; events: readonly Event[] }>;
type Start = (typeof STARTS)[keyof typeof STARTS];

type Files = { source: string; target: string };

/** The client appends a line, as it does while a turn runs. */
function clientAppends(files: Files, text: string): void {
  fs.appendFileSync(files.source, text);
}

/**
 * One file rewritten whole through a file moved into place, as the
 * words-from-outside pass replaces a due passage in each file in turn.
 */
function rewrite(file: string): void {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, "utf8");
  const scrubbed = text.replace(JSON.stringify(PASSAGE).slice(1, -1), NOTE);
  if (scrubbed === text) return;
  fs.writeFileSync(`${file}.next`, scrubbed);
  fs.renameSync(`${file}.next`, file);
}

/** The real file system, with the events due before each of the pass's file calls run first. */
function steppedFs(due: Map<number, Event[]>, files: Files, fired: Event[]): typeof fs {
  let calls = 0;
  const before = () => {
    for (const event of due.get(calls) ?? []) {
      if (event === "append-line") clientAppends(files, L3);
      else if (event === "copy-removed") fs.rmSync(files.target, { force: true });
      else rewrite(event === "rewrite-client" ? files.source : files.target);
      fired.push(event);
    }
    calls += 1;
  };
  const stepped = <F extends (...args: never[]) => unknown>(call: F): F =>
    ((...args: unknown[]) => {
      before();
      return (call as unknown as (...rest: unknown[]) => unknown)(...args);
    }) as unknown as F;
  return {
    ...fs,
    openSync: stepped(fs.openSync),
    closeSync: stepped(fs.closeSync),
    readSync: stepped(fs.readSync),
    writeSync: stepped(fs.writeSync),
    statSync: stepped(fs.statSync),
    fstatSync: stepped(fs.fstatSync),
    mkdirSync: stepped(fs.mkdirSync),
    callCount: () => calls,
  } as typeof fs;
}

function prepared(dir: string, name: string, start: Start): Files {
  const files = {
    source: join(dir, "client", `${SESSION}.jsonl`),
    target: join(dir, name, `${SESSION}.jsonl`),
  };
  fs.rmSync(join(dir, name), { recursive: true, force: true });
  fs.mkdirSync(join(dir, "client"), { recursive: true });
  fs.writeFileSync(files.source, start.client);
  if (start.copy !== undefined) {
    fs.mkdirSync(join(dir, name), { recursive: true });
    fs.writeFileSync(files.target, start.copy);
  }
  return files;
}

/** Every way to place one event, or two in order, before the pass's file calls 0..calls-1. */
function* placements(calls: number, events: readonly Event[]): Generator<Map<number, Event[]>> {
  for (let at = 0; at < calls; at++) for (const event of events) yield new Map([[at, [event]]]);
  for (let first = 0; first < calls; first++)
    for (let second = first; second < calls; second++)
      for (const one of events)
        for (const other of events)
          yield first === second
            ? new Map([[first, [one, other]]])
            : new Map([
                [first, [one]],
                [second, [other]],
              ]);
}

const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0));

describe("a copy pass, wherever the client's writes fall", () => {
  for (const [name, start] of Object.entries(STARTS)) {
    it(`leaves the copy a prefix of the client's file that the next pass completes: ${name}`, () => {
      const dir = scratchDir("infinitary-copy-pass-");
      const quiet = prepared(dir, "quiet", start);
      const counted = steppedFs(new Map(), quiet, []);
      sessionCopierCore(counted).pass(quiet.source, quiet.target);
      const calls = (counted as unknown as { callCount: () => number }).callCount();
      expect(calls).toBeGreaterThan(5);
      let cases = 0;
      for (const due of placements(calls, start.events)) {
        const files = prepared(dir, "case", start);
        const fired: Event[] = [];
        const began = read(files.source).length;
        const outcome = sessionCopierCore(steppedFs(due, files, fired)).pass(
          files.source,
          files.target,
        );
        // The words-from-outside pass rewrites both files, so a rewrite of
        // one during the pass is followed by the other's after it.
        const rewrote = fired.some((event) => event.startsWith("rewrite"));
        if (rewrote) for (const file of [files.source, files.target]) rewrite(file);
        const copy = read(files.target);
        const client = read(files.source);
        const order = [...due].map(([at, events]) => `${events.join("+")}@${at}`).join(", ");
        expect(client.subarray(0, copy.length).equals(copy), `prefix after ${order}`).toBe(true);
        if (fired.every((event) => event === "append-line")) {
          expect(outcome, `outcome after ${order}`).toEqual({ kind: "copied", bytes: copy.length });
          expect(copy.length, `holds what was written by ${order}`).toBeGreaterThanOrEqual(began);
        }
        sessionCopierCore(fs).pass(files.source, files.target);
        expect(read(files.target).equals(read(files.source)), `next pass after ${order}`).toBe(
          true,
        );
        cases += 1;
      }
      // One event before each call, or two in order before a pair of calls.
      const kinds = start.events.length;
      expect(cases).toBe(kinds * calls + (kinds * kinds * calls * (calls + 1)) / 2);
    });
  }
});

/**
 * INF-14946: the seat's turn close waits for its own pass on the main
 * thread (`servedState`), so the thread is handed the passes nobody waits
 * for - every crewmate's - one at a time, in the order asked, and the
 * seat's pass waits behind one other at most (docs/claude-client.md, "The
 * record").
 */
describe("passes handed to the copy thread", () => {
  const CREW = [
    { task: "3f9a1c2e", session: "0c1d2e3f-4a5b-4c6d-8e7f-a0b1c2d3e4f5" },
    { task: "7b2d4e6f", session: "1d2e3f4a-5b6c-4d7e-9f8a-b1c2d3e4f5a6" },
    { task: "a4c6e8f0", session: "2e3f4a5b-6c7d-4e8f-8a9b-c2d3e4f5a6b7" },
    { task: "c1e3a5b7", session: "3f4a5b6c-7d8e-4f9a-9b0c-d3e4f5a6b7c8" },
    { task: "e8f0a2c4", session: "4a5b6c7d-8e9f-4a0b-8c1d-e4f5a6b7c8d9" },
  ];
  const SEAT = "5b6c7d8e-9f0a-4b1c-9d2e-f5a6b7c8d9e0";

  it("runs the seat's waiting pass behind one crewmate's pass at most, and every crewmate's after it", async () => {
    const dir = scratchDir("infinitary-copy-thread-");
    const crew = CREW.map(({ task, session }) => ({
      source: join(dir, "client", "projects", `-worktrees-${task}`, `${session}.jsonl`),
      target: join(dir, "crewmates", task, "sessions", `${session}.jsonl`),
    }));
    for (const files of crew) {
      fs.mkdirSync(join(files.source, ".."), { recursive: true });
      fs.writeFileSync(files.source, L1 + READ + L2);
    }
    const seat = {
      source: join(dir, "client", "projects", "-firstmate-home", `${SEAT}.jsonl`),
      target: join(dir, "firstmate", "claude", `${SEAT}.jsonl`),
    };
    fs.mkdirSync(join(seat.source, ".."), { recursive: true });
    fs.writeFileSync(seat.source, L1 + L2);

    const thread = new SessionCopyThread();
    const asked = crew.map((files) => thread.pass(files.source, files.target));
    // The thread starts cold here; the order, not the wait's limit, is under test.
    expect(thread.passWaiting(seat.source, seat.target, 30_000)).toEqual({
      kind: "copied",
      bytes: Buffer.byteLength(L1 + L2),
    });
    const whole = Buffer.byteLength(L1 + READ + L2);
    expect(crew.map((files) => read(files.target).length)).toEqual([whole, 0, 0, 0, 0]);

    expect(await Promise.all(asked)).toEqual(crew.map(() => ({ kind: "copied", bytes: whole })));
    for (const files of crew) expect(read(files.target).equals(read(files.source))).toBe(true);
    expect(read(seat.target).equals(read(seat.source))).toBe(true);
  });

  /**
   * A bounded check on the hand-off, with a stand-in thread that answers
   * when told: every order of up to 7 steps, each step a crewmate's pass
   * asked, the thread answering the pass it holds, or the thread stopping.
   * The test keeps its own line of the passes not yet answered and expects
   * the thread to be handed them in that order, one at a time, and every
   * one to be answered once: with its own outcome, or with the stop's
   * reason when the thread stopped before answering it.
   */
  it("holds one pass at most and answers each once in the order asked, through every order of asks, answers and stops", async () => {
    type Step = "ask" | "answer" | "stop";
    const STEPS: readonly Step[] = ["ask", "answer", "stop"];
    const BOUND = 7;
    const STOPPED = "the transcript copy thread stopped";
    function* orders(length: number): Generator<Step[]> {
      if (length === 0) {
        yield [];
        return;
      }
      for (const shorter of orders(length - 1)) for (const step of STEPS) yield [...shorter, step];
    }
    type Settled = { n: number; outcome: SessionMirrorOutcome } | { n: number; error: string };
    type StandIn = { events: CopyThreadEvents; held: CopyAsk[]; stopped: boolean };
    const target = (n: number) =>
      join("/crew", "crewmates", `task-${n}`, "sessions", `${SESSION}.jsonl`);
    // The stand-in answers each pass with a size of its own, so an answer
    // given to the wrong pass shows.
    const bytesFor = (n: number) => 1000 + n;

    let cases = 0;
    for (let length = 0; length <= BOUND; length++) {
      for (const order of orders(length)) {
        const threads: StandIn[] = [];
        const copier = new SessionCopyThread((events) => {
          const thread: StandIn = { events, held: [], stopped: false };
          threads.push(thread);
          return { post: (ask) => thread.held.push(ask) };
        });
        const live = () => threads.find((thread) => !thread.stopped);
        const settled: Settled[] = [];
        const expected: Settled[] = [];
        let line: number[] = [];
        let asks = 0;
        const answer = (thread: StandIn) => {
          const ask = thread.held.shift();
          if (!ask) return;
          const n = line.shift();
          if (n === undefined)
            throw new Error(`${order.join(" ")}: a pass in hand with none asked`);
          expect(ask.target, `${order.join(" ")}: handed in the order asked`).toBe(target(n));
          const outcome: SessionMirrorOutcome = { kind: "copied", bytes: bytesFor(n) };
          expected.push({ n, outcome });
          thread.events.answered({ id: ask.id, outcome });
        };
        for (const step of order) {
          const thread = live();
          if (step === "ask") {
            const n = asks++;
            line.push(n);
            copier.pass(`/client/${n}.jsonl`, target(n)).then(
              (outcome) => settled.push({ n, outcome }),
              (error: Error) => settled.push({ n, error: error.message }),
            );
          } else if (step === "answer" && thread) answer(thread);
          else if (step === "stop" && thread) {
            thread.stopped = true;
            for (const n of line) expected.push({ n, error: STOPPED });
            line = [];
            thread.events.lost(STOPPED);
          }
          for (const each of threads) {
            expect(each.held.length, `${order.join(" ")}: passes in hand`).toBeLessThanOrEqual(1);
          }
          const now = live();
          if (line.length > 0) expect(now?.held.length, `${order.join(" ")}: one in hand`).toBe(1);
        }
        for (let thread = live(); thread?.held.length; thread = live()) answer(thread);
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(settled, order.join(" ")).toEqual(expected);
        expect(settled.length, order.join(" ")).toBe(asks);
        cases += 1;
      }
    }
    expect(cases).toBe((3 ** (BOUND + 1) - 1) / 2);
  });
});
