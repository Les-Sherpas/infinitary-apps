import { describe, expect, it } from "vitest";
import simulator from "../../../tests/fixtures/memory-warnings/booted-simulator.json";
import { withMachineTrees } from "./machineTrees";
import { type ProcessReading, processResources } from "./processResources";

// INF-13309 finding 2, the captain's "Start" pick: a task's simulator counts
// as that task's memory. A booted simulator's memory sits in the programs its
// launchd_sim starts, so the tie on launchd_sim reaches them too.
const rows: ProcessReading[] = (simulator.rows as [number, number, number][]).map(
  ([pid, parent, kb]) => ({
    pid,
    parent,
    group: pid,
    started: "Wed Dec 16 21:29:32 2026",
    cpuMs: 0,
    residentBytes: kb * 1024,
  }),
);
const crewShell: ProcessReading = {
  pid: 51234,
  parent: 1,
  group: 51234,
  started: "Wed Dec 16 21:20:02 2026",
  cpuMs: 0,
  residentBytes: 6 * 1024 ** 2,
};

describe("a tied machine's programs count as its task's", () => {
  it("counts every program a tied simulator's launchd_sim started as the task's memory", () => {
    const owners = new Map([[crewShell.pid, "ac297dc0"]]);
    const widened = withMachineTrees(
      [...rows, crewShell],
      owners,
      new Map([[simulator.launcher, "ac297dc0"]]),
    );
    const resources = processResources(rows, [...rows, crewShell], widened, 1000);
    if (resources.status !== "sampled") throw new Error("not sampled");
    const simulatorKb = (simulator.rows as [number, number, number][]).reduce(
      (sum, [, , kb]) => sum + kb,
      0,
    );
    expect(resources.tasks).toEqual([
      expect.objectContaining({
        taskId: "ac297dc0",
        processCount: rows.length + 1,
        residentBytes: simulatorKb * 1024 + crewShell.residentBytes,
      }),
    ]);
    expect(resources.other.processCount).toBe(0);
  });

  it("keeps a program's own owner, and counts nothing for a machine no task ties", () => {
    const child = rows[1]!;
    const owners = new Map([
      [child.pid, "other-task"],
      [simulator.launcher, "launching-task"],
    ]);
    const widened = withMachineTrees(rows, owners, new Map([[simulator.launcher, "ac297dc0"]]));
    expect(widened.get(child.pid)).toBe("other-task");
    expect(widened.get(simulator.launcher)).toBe("launching-task");
    expect(widened.get(rows[2]!.pid)).toBeUndefined();
    expect(withMachineTrees(rows, new Map(), new Map()).size).toBe(0);
  });
});
