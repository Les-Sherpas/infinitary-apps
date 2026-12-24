import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { LoadLine, UNCOLLECTED_MS } from "./loadLine";
import { processesFromPs } from "./processResources";

// docs/heavy-runs.md, "The order of the line": claims asking in one event-loop turn
// share an admission pass while nothing it read has changed (INF-17257). Sharing is
// only for speed, so which run starts, what each claim is told and the order of the
// line are the same as when every claim runs a pass of its own.
//
// A bounded check: every sequence of BOUND changes, with a claim before the first and
// after each, played on two lines. One hears it all in one turn, so its claims may share.
// The other hears each event in a turn of its own, where nothing is shared.

const BOUND = 3;
const CHANGES = [
  /** A task becomes urgent; the home asks for a pass (`ComputerLoads.follow`). */
  "urgent",
  /** An override is recorded, and the watch's next pass reads it. */
  "override",
  /** A task is asked to move off the computer; nothing asks for a pass. */
  "moves",
  /** Readings: nothing free, room for a small run only, room for every run. */
  "reading-full",
  "reading-some",
  "reading-free",
  /** The first run's program ends, and the reading lists it no more. */
  "front-ends",
  /** The wrapper of a run whose admission lapsed uncollected asks again. */
  "lapsed-asks",
  /** A run of another task asks for the first time. */
  "new-run",
] as const;
type Change = (typeof CHANGES)[number];

const MIB = 1024 ** 2;
const STARTED = "Wed Dec 23 00:12:40 2026";
const wall = Date.parse("2026-12-24T01:04:11-08:00");
/** Each task's one run: the front asks for the most, as a full test run does. */
const RUNS = {
  running: { pid: 30_002, demand: { cpu: 4, memoryBytes: 8192 * MIB } },
  lapsed: { pid: 30_004, demand: { cpu: 2, memoryBytes: 2048 * MIB } },
  front: { pid: 30_006, demand: { cpu: 6, memoryBytes: 20_480 * MIB } },
  small: { pid: 30_008, demand: { cpu: 2, memoryBytes: 3072 * MIB } },
  asking: { pid: 30_010, demand: { cpu: 2, memoryBytes: 2048 * MIB } },
  fresh: { pid: 30_012, demand: { cpu: 2, memoryBytes: 2048 * MIB } },
} as const;
type Task = keyof typeof RUNS;

const table = (without?: Task) =>
  processesFromPs(
    (Object.keys(RUNS) as Task[])
      .filter((task) => task !== without)
      .map((task) => {
        const { pid } = RUNS[task];
        return `  ${pid - 1}  4210  4210 0:00.02  2800 ${STARTED}\n${pid}  ${pid - 1}  ${pid} 0:00.03  3100 ${STARTED}\n`;
      })
      .join(""),
  ) ?? [];

/** A reading of a Mac with 14 processors and 64 GiB. */
const reading = (idle: number, availableGiB: number): ResourceObservation => ({
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: idle / 14 },
  memory: {
    totalBytes: 64 * 1024 * MIB,
    freeBytes: 512 * MIB,
    availableBytes: availableGiB * 1024 * MIB,
    memoryPressure: "normal",
  },
});
const FULL = reading(0.4, 1);
const SOME = reading(9, 22);
const FREE = reading(13, 60);

const folder = scratchDir("one-turn-line-");
const lines: LoadLine[] = [];
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
});

/** Plays the changes and answers what every claim was told, then the line as it ended. */
async function play(changes: readonly Change[], between: () => Promise<void>) {
  const stateFile = join(folder, "holds.json");
  const hold = (task: Task, more: object) => ({
    id: `00000000-0000-4000-8000-0000000${RUNS[task].pid}`,
    taskId: task,
    ...RUNS[task],
    started: STARTED,
    state: "waiting",
    caller: { pid: RUNS[task].pid - 1, started: STARTED },
    joined: wall - (40_000 - RUNS[task].pid) * 1000,
    ...more,
  });
  writeFileSync(
    stateFile,
    JSON.stringify([
      hold("running", { state: "running", admitted: wall - 60_000 }),
      hold("lapsed", {}),
    ]),
  );
  let clock = 10_000;
  let rows = table();
  const urgent = new Set<string>();
  const overrides = new Set<string>();
  const moving = new Set<string>();
  const line = new LoadLine({
    stateFile,
    now: () => clock,
    wallClock: () => wall + clock,
    processes: async () => rows,
    groupExists: () => true,
    priority: (task) => (urgent.has(task) ? 0 : undefined),
    overridden: (task) => overrides.has(task),
    moving: () => moving,
  });
  lines.push(line);
  const told: string[] = [];
  const claim = async (task: Task) => {
    const said = await line
      .forTask(task)
      .claim(RUNS[task])
      .then(
        ({ id: _id, ...answer }) => JSON.stringify(answer),
        (error: Error) => error.message,
      );
    told.push(`${task}: ${said}`);
  };
  // The first waiting run is admitted, never collected, and lapses back to waiting.
  line.observe(FREE, rows);
  clock += UNCOLLECTED_MS;
  line.observe(FULL, rows);
  for (const task of ["front", "small", "asking"] as const) await claim(task);
  await new Promise((resolve) => setImmediate(resolve));
  told.length = 0;

  const change = (step: Change): void | Promise<void> => {
    switch (step) {
      case "urgent":
        urgent.add("asking");
        return line.reconsider();
      case "override":
        overrides.add("small");
        return line.reconsider();
      case "moves":
        moving.add("small");
        return;
      case "reading-full":
        return line.observe(FULL, rows);
      case "reading-some":
        return line.observe(SOME, rows);
      case "reading-free":
        return line.observe(FREE, rows);
      case "front-ends":
        rows = table("front");
        return line.observe(FULL, rows);
      case "lapsed-asks":
        return claim("lapsed");
      case "new-run":
        return claim("fresh");
    }
  };
  await claim("asking");
  for (const step of changes) {
    await between();
    await change(step);
    await between();
    await claim("asking");
  }
  await between();
  await claim("front");
  const end = line.snapshot().runs.map(({ id: _id, ...run }) => run);
  line.dispose();
  return { told, end };
}

function* sequences(length: number): Generator<Change[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const shorter of sequences(length - 1))
    for (const change of CHANGES) yield [...shorter, change];
}

it(`tells every claim the same in one turn as in turns of their own, after every sequence of ${BOUND} changes`, async () => {
  const started = new Set<string>();
  let checked = 0;
  for (const changes of sequences(BOUND)) {
    const shared = await play(changes, async () => {});
    const apart = await play(changes, () => new Promise((resolve) => setImmediate(resolve)));
    expect(shared, changes.join(", ")).toEqual(apart);
    for (const run of apart.end) if (run.state === "running") started.add(run.taskId);
    checked += 1;
  }
  expect(checked).toBe(9 ** 3);
  // The changes reach every run's start, so agreeing is not agreeing that nothing starts.
  expect([...started].sort()).toEqual(["asking", "fresh", "front", "lapsed", "running", "small"]);
}, 30_000);
