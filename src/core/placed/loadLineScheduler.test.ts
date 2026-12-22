import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { runTaskAxiCli } from "../axi/cli";
import { loadAxi, SCHEDULER_OFF_HELP } from "../axi/loadCommands";
import { JOURNAL_FILE, LoadLine } from "./loadLine";
import { type ProcessReading, processesFromPs } from "./processResources";

// The captain's ask (INF-16387's approved plan, part scheduler-switch): with a computer's
// System resource scheduler off, its line admits every claim at its first claim and runs no
// capacity, pressure, disk-floor or too-big check, keeping the run's id and record.

// Recorded Mac rows: a crewmate's wrapper (parent 4210) leading each run's group.
const leader = (pid: number): ProcessReading[] =>
  processesFromPs(`  ${pid - 1}  4210  4210 0:00.02  2800 Tue Nov  3 21:25:10 2026
${pid}  ${pid - 1}  ${pid} 0:00.03  3100 Tue Nov  3 21:25:10 2026
`) ?? [];
const busy: Extract<ResourceObservation, { status: "sampled" }> = {
  epoch: "2c7d9e14-5a3b-4f60-8e21-b4d0c6a9f357",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 14, idleFraction: 0 },
  memory: {
    totalBytes: 64 * 1024 ** 3,
    freeBytes: 1024 ** 3,
    availableBytes: 1024 ** 3,
    memoryPressure: "critical",
  },
};
const gib = 1024 ** 3;

const lines: LoadLine[] = [];
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
});

function setup(scheduler: { on: boolean }) {
  const folder = scratchDir("scheduler-line-");
  const groups = new Map<number, ProcessReading[]>();
  const rows = () => [...groups.values()].flat();
  const clock = { now: 0 };
  const line = new LoadLine({
    stateFile: join(folder, "holds.json"),
    now: () => clock.now,
    processes: async () => rows(),
    groupExists: (pid) => groups.has(pid),
    scheduler: () => scheduler.on,
  });
  lines.push(line);
  let pid = 9001;
  const claim = async (task: string, cpu: number, memoryBytes: number) => {
    pid += 2;
    groups.set(pid, leader(pid));
    clock.now += 1_000;
    return line.forTask(task).claim({ pid, demand: { cpu, memoryBytes } });
  };
  const journal = () =>
    readFileSync(join(folder, JOURNAL_FILE), "utf8")
      .trim()
      .split("\n")
      .map((each) => JSON.parse(each) as Record<string, unknown>);
  return { line, claim, journal, rows, clock };
}

describe("a line whose scheduler is off", () => {
  it("starts a claim no reading has room for, and one larger than the computer, at its first claim", async () => {
    const { line, claim, journal } = setup({ on: false });
    // No reading at all, then one with no idle processor and critical pressure.
    const unread = await claim("A", 4, 8 * gib);
    line.observe(busy, [], 0);
    const huge = await claim("B", 64, 200 * gib);
    expect([unread.state, huge.state]).toEqual(["running", "running"]);
    expect(unread.id).toBeTruthy();
    expect(huge).not.toHaveProperty("large");
    const admits = journal().filter((entry) => entry.event === "admit");
    expect(admits.map((entry) => [entry.taskId, entry.basis])).toEqual([
      ["A", "scheduler-off"],
      ["B", "scheduler-off"],
    ]);
    expect(line.snapshot().scheduler).toBe("off");
    expect(line.forTask("A").read()).toMatchObject({ scheduler: "off" });
  });

  it("counts the runs it started once turned on, so the next claim waits its turn", async () => {
    const scheduler = { on: false };
    const { line, claim, rows, clock } = setup(scheduler);
    line.observe(busy, rows(), clock.now);
    await claim("A", 4, 8 * gib);
    scheduler.on = true;
    line.reconsider();
    const next = await claim("B", 4, 8 * gib);
    expect(next.state).toBe("waiting");
    expect(line.snapshot()).not.toHaveProperty("scheduler");
    expect(line.forTask("B").read()).not.toHaveProperty("scheduler");
  });
});

describe("the load command's bare read", () => {
  it("says in its help when the task's computer has its scheduler off", async () => {
    const reads = (snapshot: Record<string, unknown>) =>
      loadAxi("1.0.0", async () => ({
        call: async () => ({ kind: "answer" as const, answer: { data: snapshot } }),
      }));
    const help = async (snapshot: Record<string, unknown>) => {
      process.exitCode = 0;
      let text = "";
      await runTaskAxiCli(reads(snapshot), [], {
        write: (chunk) => {
          text += chunk;
        },
      });
      return text;
    };
    expect(await help({ runs: [], scheduler: "off" })).toContain(SCHEDULER_OFF_HELP);
    expect(await help({ runs: [] })).not.toContain(SCHEDULER_OFF_HELP);
  });
});
