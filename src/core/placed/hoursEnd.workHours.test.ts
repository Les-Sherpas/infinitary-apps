import type { WorkHours } from "@shared/workHours";
import { describe, expect, it } from "vitest";
import type { TaskRecord } from "../storage/taskRecords";
import { hoursHost, hoursTask, MACBOOK, MINI } from "./hoursEndTestKit";

/**
 * INF-16603's plan, part 1, item 5: the hours-end sweep reads each
 * computer's own work hours, whichever decision model answers and with no
 * question asked. Work the app placed on the Mac mini moves at its turn's
 * end once the Mac mini's hours end, pauses when no computer may take it,
 * and continues once the hours open again; a task the captain kept there
 * stays. The Mac mini takes work the app sends it every day from 9 PM to
 * 7 AM in Los Angeles.
 */
const NIGHTS: WorkHours = {
  zone: "America/Los_Angeles",
  windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: 21 * 60, to: 7 * 60 }],
};
const LEDGER = "Fix the ledger export's rounding";
const TRAINING = "Train the ranking model";
// Wednesday Dec 16 2026, 6:30 AM in Los Angeles.
const START = Date.UTC(2026, 11, 16, 14, 30);
const MINUTE = 60_000;
/** A task the app placed that no direction's answer ever watched. */
const unwatched = (task: TaskRecord): TaskRecord => ({ ...task, shape: {} as TaskRecord["shape"] });

describe("the hours-end sweep and a computer's own work hours", () => {
  it.each([
    ["a native decision model, which reads no hours", false],
    ["a chat model", true],
  ])(
    "moves work off the Mac mini when its hours end with %s, asking nothing",
    async (_name, readsHours) => {
      let now = START;
      const { sweep, seen } = hoursHost({
        tasks: [
          unwatched(hoursTask("t-ledger", LEDGER, MINI.computerId)),
          unwatched(hoursTask("t-training", TRAINING, MINI.computerId)),
        ],
        directions: [],
        answer: () => ({}),
        facts: (taskId) => ({
          automatic: true,
          kept: taskId === "t-training",
          movable: true,
          safePause: true,
        }),
        now: () => now,
        readsHours,
        hoursOf: (computerId) => (computerId === MINI.computerId ? NIGHTS : undefined),
      });
      for (; now <= START + 75 * MINUTE; now += 5 * MINUTE) await sweep.sweep();

      expect(seen.filter((event) => event.kind === "call")).toEqual([]);
      const at = (quarter: number) => (quarter * 15 - START / MINUTE) / 60 + 6.5;
      expect(
        seen.flatMap((event) =>
          event.kind === "move" ? [[event.taskId, event.to, at(event.quarter), event.why]] : [],
        ),
      ).toEqual([["t-ledger", MACBOOK.computerId, 7, { workHours: true }]]);
    },
  );

  it("pauses work no computer may take, then continues it once the Mac mini's hours open again", async () => {
    let now = START;
    const { sweep, seen } = hoursHost({
      tasks: [unwatched(hoursTask("t-ledger", LEDGER, MINI.computerId))],
      directions: [],
      answer: () => ({}),
      facts: () => ({ automatic: true, kept: false, movable: true, safePause: true }),
      now: () => now,
      readsHours: false,
      // The MacBook has no room for it all day.
      takes: async () => false,
      hoursOf: (computerId) => (computerId === MINI.computerId ? NIGHTS : undefined),
    });
    // From 6:30 AM to 9:15 PM.
    for (; now <= START + (14 * 60 + 45) * MINUTE; now += 15 * MINUTE) await sweep.sweep();

    const at = (quarter: number) => (quarter * 15 - START / MINUTE) / 60 + 6.5;
    const lines = seen.flatMap((event) =>
      event.kind === "pause" || event.kind === "resume"
        ? [[event.kind, at(event.quarter), event.text]]
        : [],
    );
    expect(lines).toEqual([
      [
        "pause",
        7,
        `Paused on ${MINI.name} until a computer's hours for work the app sends it open. Messages to it wait.`,
      ],
      [
        "resume",
        21,
        `Continues on ${MINI.name}: its hours for work the app sends it are open again.`,
      ],
    ]);
    expect(seen.some((event) => event.kind === "move")).toBe(false);
  });
});
