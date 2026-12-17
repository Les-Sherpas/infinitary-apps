import { describe, expect, it } from "vitest";
import simulator from "../../../tests/fixtures/memory-warnings/booted-simulator.json";
import { isMachineProgram } from "./machinePrograms";
import { machineOwners } from "./machineTies";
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
    const [, child, sibling] = rows;
    if (!child || !sibling) throw new Error("the fixture holds the launcher and its programs");
    const owners = new Map([
      [child.pid, "other-task"],
      [simulator.launcher, "launching-task"],
    ]);
    const widened = withMachineTrees(rows, owners, new Map([[simulator.launcher, "ac297dc0"]]));
    expect(widened.get(child.pid)).toBe("other-task");
    expect(widened.get(simulator.launcher)).toBe("launching-task");
    expect(widened.get(sibling.pid)).toBeUndefined();
    expect(withMachineTrees(rows, new Map(), new Map()).size).toBe(0);
  });
});

// The same pick: an iPhone or iPad simulator or an Android emulator a crew
// task started counts as that task's memory, known by its registered stop or
// by a name holding the task's code.
describe("a task's simulators and emulators", () => {
  it("ties a booted simulator to the task whose stop names its device, with every program under it", () => {
    expect(isMachineProgram("launchd_sim")).toBe(true);
    const tasks = [
      { taskId: "ac297dc0", prefixes: [], stops: [simulator.stop] },
      { taskId: "f170631d", key: "INF-14673", prefixes: [], stops: [] },
    ];
    const tied = machineOwners(new Map([[simulator.launcher, simulator.launcherFiles]]), tasks);
    expect([...tied]).toEqual([[simulator.launcher, "ac297dc0"]]);
    const widened = withMachineTrees(rows, new Map(), tied);
    expect(new Set(rows.map((row) => widened.get(row.pid)))).toEqual(new Set(["ac297dc0"]));
  });

  it("leaves a simulator no open task's stop names unclaimed", () => {
    const tasks = [{ taskId: "f170631d", key: "INF-14673", prefixes: [], stops: [] }];
    const tied = machineOwners(new Map([[simulator.launcher, simulator.launcherFiles]]), tasks);
    expect(tied.size).toBe(0);
  });

  // The Android emulator runs its device in QEMU, which keeps the device's
  // disks in its AVD's <name>.avd folder. No running emulator's open files
  // were read for this test; the path is the folder avdmanager creates.
  it("ties an Android emulator whose AVD name holds the task's code", () => {
    expect(isMachineProgram("qemu-system-aarch64-headless")).toBe(true);
    const files = ["/Users/builder/.android/avd/f170631d-pixel.avd/userdata-qemu.img.qcow2"];
    const tasks = [
      { taskId: "f170631d", key: "INF-14673", prefixes: [], stops: [] },
      { taskId: "ac297dc0", prefixes: [], stops: [simulator.stop] },
    ];
    expect([...machineOwners(new Map([[4242, files]]), tasks)]).toEqual([[4242, "f170631d"]]);
  });
});
