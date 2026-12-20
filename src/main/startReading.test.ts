import { START_STEPS } from "@shared/startStep";
import { expect, it } from "vitest";
import { besideShell } from "../../tests/helpers/besideShell";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { stopEachTest } from "../../tests/helpers/shellStandIns";
import { ownedRunOf } from "./runCommand";
import { startDetails } from "./startDetails";
import { startReading } from "./startReading";

stopEachTest();

// Startup recovery: progress buys time until one step takes 30 seconds or the whole start takes three minutes.
it("waits for moving steps below both limits, but not at either limit", () => {
  const now = Date.now();
  const ago = (ms: number) => new Date(now - ms).toISOString();
  for (const step of START_STEPS) {
    if (step === "connected") continue;
    for (const total of [29_999, 30_000, 30_001, 179_999, 180_000, 180_001]) {
      for (const age of [0, 1, 29_999, 30_000, 30_001]) {
        if (age > total) continue;
        const run = {
          pid: process.pid,
          startedAt: ago(total),
          progress: { step, since: ago(age) },
        };
        const phase = startReading(run, now, 30_000, total, 0)?.phase;
        const expected = age < 30_000 ? (total < 180_000 ? "moving" : "long") : "stalled";
        expect(phase, `${step}: ${age} of ${total}`).toBe(expected);
      }
    }
  }
});

// A previously running first mate gets a fresh connection wait, not a startup diagnosis.
it("counts time without a connection from the later of the door and the window", () => {
  const now = Date.now();
  const ago = (ms: number) => new Date(now - ms).toISOString();
  for (const door of [0, 29_999, 30_000, 180_000]) {
    for (const window of [0, 29_999, 30_000, 180_000]) {
      const run = {
        pid: process.pid,
        startedAt: ago(360_000),
        progress: { step: "connected", since: ago(door) },
      } as const;
      const reading = startReading(run, now, 30_000, window, 0);
      expect(reading?.phase).toBe(door < 30_000 || window < 30_000 ? "connecting" : "unreachable");
    }
  }
});

// The approved public draft must never receive the copied log or private paths.
it("limits the GitHub problem form to the startup facts", () => {
  const reading = {
    step: "personal-workspace",
    phase: "stalled",
    elapsed: 54,
    onStep: 30,
    restarts: 1,
    log: process.cwd(),
  } as const;
  const draft = new URL(startDetails(reading, "0.8.19", "macOS 15", "arm64").url);
  expect(draft.pathname).toBe("/infinitary-labs/infinitary-apps/issues/new");
  expect(Object.fromEntries(draft.searchParams)).toEqual({
    template: "bug.yml",
    title: "Infinitary startup: personal-workspace",
    version: "0.8.19",
    system: "macOS 15 (arm64)",
    "what-happened":
      "Infinitary 0.8.19\nmacOS 15 (arm64)\nstalled: personal-workspace\n54 s · 30 s on step\nRestarts: 1",
  });
});

// A late press must not interrupt new progress. Only a replacement stuck on the same step gets the fallback first.
it("checks the live step before restarting and recognizes the same stall in a different run", async () => {
  const since = new Date(Date.now() - 31_000).toISOString();
  const run = {
    pid: process.pid,
    startedAt: since,
    agent: true,
    recovers: true,
    progress: { step: "personal-workspace", since },
  } as const;
  const at = besideShell(scratchDir("startup-door-"), {
    records: { running: true, run, lastStop: null },
    starts: true,
    ownedRun: ownedRunOf,
    readyMs: 1,
  });
  await at.start();
  expect(at.shell.thisMac()).toMatchObject({
    command: { state: "stopped", byWindow: true, start: { phase: "stalled", restarts: 0 } },
  });
  at.command.records.run = {
    ...run,
    progress: { step: "task-channel", since: new Date().toISOString() },
  };
  expect(at.shell.restartCommand()).toBe(false);
  expect(at.shell.startHere()).toBe(false);
  expect(at.starter.restart).not.toHaveBeenCalled();
  at.command.records.run = run;
  expect(at.shell.restartCommand()).toBe(true);
  at.command.records.run = { ...run, pid: process.ppid };
  await expect
    .poll(() => at.shell.thisMac(), { timeout: 5_000 })
    .toMatchObject({
      command: {
        state: "stopped",
        byWindow: true,
        start: { phase: "stalled", restarts: 1, repeat: true },
      },
    });
});
