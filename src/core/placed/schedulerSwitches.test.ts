import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SCHEDULER_FILE, SchedulerSwitches } from "./schedulerSwitches";

// The captain's ask (INF-16387's approved plan): "make that off by default, and give a
// per-machine setting to turn it on". Their update answer, off-unless-busy: "Off at the update,
// except a computer whose line holds runs then".

const open = (
  folder: string,
  given: { homeBusy?: boolean; computers?: string[] } = {},
): SchedulerSwitches =>
  new SchedulerSwitches({
    path: join(folder, "load", SCHEDULER_FILE),
    homeBusy: () => given.homeBusy ?? false,
    computers: () => given.computers ?? [],
  });

describe("the System resource scheduler switches", () => {
  it("reads off everywhere on a fresh install, where no line holds a run", () => {
    const switches = open(scratchDir("scheduler-fresh-"));
    expect(switches.isOn(null)).toBe(false);
    expect(switches.isOn("mini")).toBe(false);
  });

  it("keeps the home's own line on at the update when it holds a run, recorded as set", () => {
    const folder = scratchDir("scheduler-busy-");
    expect(open(folder, { homeBusy: true }).isOn(null)).toBe(true);
    // Recorded: a later open with nothing in the line keeps it on.
    expect(open(folder, { homeBusy: false }).isOn(null)).toBe(true);
  });

  it("decides an existing work computer by its first line answer, and only that one", () => {
    const folder = scratchDir("scheduler-computers-");
    const switches = open(folder, { computers: ["busy", "idle"] });
    // Until it answers, its line stays as it was.
    expect(switches.isOn("busy")).toBe(true);
    expect(switches.isOn("idle")).toBe(true);
    expect(switches.heard("busy", true)).toBe(true);
    expect(switches.heard("idle", false)).toBe(true);
    expect(switches.heard("idle", true)).toBe(false);
    expect([switches.isOn("busy"), switches.isOn("idle")]).toEqual([true, false]);
    const again = open(folder);
    expect([again.isOn("busy"), again.isOn("idle"), again.undecided("busy")]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("keeps the captain's click across a restart, and a click decides an undecided computer", () => {
    const folder = scratchDir("scheduler-set-");
    const switches = open(folder, { computers: ["mini"] });
    expect(switches.set("mini", false)).toBe(true);
    expect(switches.set(null, true)).toBe(true);
    expect(switches.heard("mini", true)).toBe(false);
    const again = open(folder);
    expect([again.isOn(null), again.isOn("mini")]).toEqual([true, false]);
  });

  it("grants the load command on an older computer only while its switch is on", () => {
    const switches = open(scratchDir("scheduler-grant-"));
    // An older computer never hears the switch, so its line stays on there: off, its tasks get no load command.
    expect(switches.grantsLoad("old", false)).toBe(false);
    switches.set("old", true);
    expect(switches.grantsLoad("old", false)).toBe(true);
    // One that hears the switch keeps the command for cancel, on or off.
    expect(switches.grantsLoad("new", true)).toBe(true);
  });

  it("keeps every line on and turns nothing while its file cannot be read, leaving the file as it is", () => {
    const folder = scratchDir("scheduler-unreadable-");
    open(folder);
    const path = join(folder, "load", SCHEDULER_FILE);
    writeFileSync(path, "{ not json");
    const switches = open(folder);
    expect([switches.isOn(null), switches.isOn("mini"), switches.canTurn()]).toEqual([
      true,
      true,
      false,
    ]);
    expect(switches.set(null, false)).toBe(false);
    expect(readFileSync(path, "utf8")).toBe("{ not json");
  });
});
