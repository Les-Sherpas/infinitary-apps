import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { TaskRecord } from "../storage/taskRecords";
import { CrewTranscripts } from "./crewTranscript";
import { CrewTurnSpans, turnSpansOf } from "./crewTurnSpans";

// The plan for outside request #457, part time-on-record: the Working lane
// is the crewmate's turns, read from the sessions the app keeps for its
// task: each from a message the crewmate was sent to the last line before
// the next one.

const T0 = Date.parse("2026-11-02T17:00:00.000Z");
const iso = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();

const sent = (seconds: number, text: string) => ({
  type: "message",
  timestamp: iso(seconds),
  message: { role: "user", content: [{ type: "text", text }] },
});
const said = (seconds: number | undefined, text: string) => ({
  type: "message",
  ...(seconds === undefined ? {} : { timestamp: iso(seconds) }),
  message: { role: "assistant", content: [{ type: "text", text }] },
});
const toolResult = (seconds: number) => ({
  type: "message",
  timestamp: iso(seconds),
  message: {
    role: "toolResult",
    toolCallId: "c1",
    toolName: "bash",
    content: [{ type: "text", text: "ok" }],
  },
});

const span = (from: number, to: number) => ({ from: T0 + from * 1000, to: T0 + to * 1000 });

describe("a crewmate's turns", () => {
  it("runs each turn from the message sent to the last line before the next one", () => {
    const lines = [
      { type: "session", version: 3, id: "pi-harbour", cwd: "/work/harbour" },
      sent(0, "Chart the harbour's soundings."),
      said(30, "Reading the survey."),
      toolResult(95),
      said(120, "Charted."),
      sent(600, "Use the lowest astronomical tide."),
      said(660, "Switched the datum."),
    ];
    expect(turnSpansOf(lines)).toEqual([span(0, 120), span(600, 660)]);
  });

  it("starts no turn on the client's interrupt notice, and a line with no time takes the time before it", () => {
    const lines = [
      sent(0, "Chart the harbour's soundings."),
      said(40, "Reading the survey."),
      sent(50, "[Request interrupted by user]"),
      said(undefined, "Stopped."),
      { type: "compaction", timestamp: iso(70), summary: "Charting the harbour." },
      said(90, "Carrying on."),
    ];
    expect(turnSpansOf(lines)).toEqual([span(0, 90)]);
  });

  it("reads every kept session of the task, oldest turn first", () => {
    const root = scratchDir("infinitary-crew-turns-");
    const dir = join(root, "harbour", "sessions");
    mkdirSync(dir, { recursive: true });
    const write = (name: string, lines: Record<string, unknown>[]) =>
      writeFileSync(join(dir, name), `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
    write("2026-11-02T17-10-00-000Z_pi-later.jsonl", [
      { type: "session", version: 3, id: "pi-later", cwd: "/work/harbour" },
      sent(600, "Use the lowest astronomical tide."),
      said(660, "Switched the datum."),
    ]);
    write("2026-11-02T17-00-00-000Z_pi-first.jsonl", [
      { type: "session", version: 3, id: "pi-first", cwd: "/work/harbour" },
      sent(0, "Chart the harbour's soundings."),
      said(120, "Charted."),
    ]);
    const transcripts = new CrewTranscripts({ recordDirOf: (id) => join(root, id, "sessions") });
    const turns = new CrewTurnSpans((task) => transcripts.sessions(task));
    const task = { id: "harbour" } as TaskRecord;
    expect(turns.of(task)).toEqual([span(0, 120), span(600, 660)]);
    // The session grows; the next read follows it.
    appendFileSync(
      join(dir, "2026-11-02T17-10-00-000Z_pi-later.jsonl"),
      `${JSON.stringify(said(700, "Done."))}\n`,
    );
    expect(turns.of(task)).toEqual([span(0, 120), span(600, 700)]);
  });

  // INF-12444's plan, part session-spans: a task whose session follower was
  // let go under the transcript reader's cap kept costing a whole parse of
  // its sessions at every time read.
  it("reads an unchanged session again only after it grew, even once its follower was let go", () => {
    const root = scratchDir("infinitary-crew-turns-kept-");
    const write = (id: string, lines: Record<string, unknown>[]) => {
      const dir = join(root, id, "sessions");
      mkdirSync(dir, { recursive: true });
      const path = join(dir, `2026-11-02T17-00-00-000Z_pi-${id}.jsonl`);
      writeFileSync(path, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
      return path;
    };
    const harbour = write("harbour", [
      { type: "session", version: 3, id: "pi-harbour", cwd: "/work/harbour" },
      sent(0, "Chart the harbour's soundings."),
      said(120, "Charted."),
    ]);
    // One more task than the transcript reader follows sessions of.
    const others = Array.from({ length: 16 }, (_, index) => `berth-${index}`);
    for (const id of others) {
      write(id, [
        { type: "session", version: 3, id: `pi-${id}`, cwd: `/work/${id}` },
        sent(0, `Moor at ${id}.`),
      ]);
    }
    const transcripts = new CrewTranscripts({ recordDirOf: (id) => join(root, id, "sessions") });
    const reads: string[] = [];
    const turns = new CrewTurnSpans((task) =>
      transcripts.sessions(task).map((session) => ({
        path: session.path,
        read: () => {
          reads.push(session.path);
          return session.read();
        },
      })),
    );
    const harbourTask = { id: "harbour" } as TaskRecord;
    expect(turns.of(harbourTask)).toEqual([span(0, 120)]);
    for (const id of others) turns.of({ id } as TaskRecord);
    reads.length = 0;

    expect(turns.of(harbourTask)).toEqual([span(0, 120)]);
    expect(reads).toEqual([]);

    appendFileSync(
      harbour,
      `${[sent(600, "Use the lowest astronomical tide."), said(660, "Switched the datum.")]
        .map((line) => JSON.stringify(line))
        .join("\n")}\n`,
    );
    expect(turns.of(harbourTask)).toEqual([span(0, 120), span(600, 660)]);
    expect(reads).toEqual([harbour]);
  });

  // INF-17326, from INF-17279: with more crewmates than the transcript reader follows, each one's
  // growing session was parsed again from its first byte at every read of its time.
  it("reads only the lines a session gained, however many other sessions were read since", () => {
    const { transcripts, write } = crewOf("infinitary-crew-turns-grown-");
    const turns = new CrewTurnSpans((task) => transcripts.sessions(task));
    const harbour = write("harbour", [
      sent(0, "Chart the harbour's soundings."),
      said(120, "Done."),
    ]);
    expect(turns.of(record("harbour"))).toEqual([span(0, 120)]);
    for (let berth = 0; berth < 60; berth += 1) {
      write(`berth-${berth}`, [sent(0, "Moor here.")]);
      turns.of(record(`berth-${berth}`));
    }
    blankOut(harbour);
    appendFileSync(harbour, `${JSON.stringify(said(700, "Carrying on."))}\n`);
    expect(turns.of(record("harbour"))).toEqual([span(0, 700)]);
  });

  // INF-17326: a crewmate's read of a task's record parsed a long conversation whole before it
  // answered, and the app stood still meanwhile.
  it("takes a long session in over several turns of the event loop before the read that needs it", async () => {
    const { transcripts, write } = crewOf("infinitary-crew-turns-ahead-");
    const page = "Sounding at low water, lead line eleven fathoms. ".repeat(400);
    const harbour = write("harbour", [
      ...Array.from({ length: 150 }, (_, index) => sent(index, page)),
    ]);
    let others = 0;
    let done = false;
    const beside = () => {
      others += 1;
      if (!done) setImmediate(beside);
    };
    setImmediate(beside);
    await transcripts.turnsAhead(record("harbour"));
    done = true;
    // Nearly 3 MB in stretches of half a megabyte.
    expect(others).toBeGreaterThanOrEqual(4);
    blankOut(harbour);
    const turns = new CrewTurnSpans((task) => transcripts.sessions(task));
    expect(turns.of(record("harbour"))).toEqual(
      Array.from({ length: 150 }, (_, index) => span(index, index)),
    );
  });
});

const record = (id: string) => ({ id }) as TaskRecord;

function crewOf(prefix: string) {
  const root = scratchDir(prefix);
  const write = (id: string, lines: Record<string, unknown>[]) => {
    const dir = join(root, id, "sessions");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `2026-11-02T17-00-00-000Z_pi-${id}.jsonl`);
    const header = { type: "session", version: 3, id: `pi-${id}`, cwd: `/work/${id}` };
    writeFileSync(path, `${[header, ...lines].map((line) => JSON.stringify(line)).join("\n")}\n`);
    return path;
  };
  return {
    transcripts: new CrewTranscripts({ recordDirOf: (id) => join(root, id, "sessions") }),
    write,
  };
}

/** Spoils every line but the first in place, so a read from the start could not answer as before. */
function blankOut(path: string) {
  const text = readFileSync(path);
  const from = text.indexOf(0x0a) + 1;
  const file = openSync(path, "r+");
  writeSync(file, Buffer.alloc(text.length - from - 1, " "), 0, text.length - from - 1, from);
  closeSync(file);
}
