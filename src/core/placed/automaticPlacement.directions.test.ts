import { describe, expect, it } from "vitest";
import {
  ledger,
  macMini,
  pickWorld,
  reading,
} from "../../../tests/helpers/automaticPlacementWorld";
import { type ComputerChoiceComputer, computerChooser } from "./computerChoice";
import type { ComputerResourceFeed } from "./computerResourceFeed";
import { memoryUsedBytes } from "./memoryUsed";

/**
 * INF-14679, piece 1 of INF-14670's plan: Automatic follows the hours and
 * conditions in standing directions. A kept answer that depends on the
 * clock is asked again once a local quarter hour, one that depends on who
 * uses a computer once that changed and its quarter hour ended, and a fixed
 * one never; the answer names the direction that decided.
 */
describe("follows the hours and conditions in standing directions", () => {
  const AFTER_HOURS = "Use the Mac mini only after 6 PM.";
  const QUARTER = 15 * 60_000;
  /**
   * The two computers' fresh readings, with whether someone uses each as
   * `using` says, and the Mac mini's processors all busy, so a task that
   * waits for it keeps waiting.
   */
  function miniBusy(using: () => boolean | undefined = () => undefined) {
    const observation = reading(1);
    if (observation.status !== "sampled") throw new Error("The captured reading is missing.");
    const fresh = (idleFraction: number) => {
      const someone = using();
      const seen = {
        ...observation,
        // A sample this long decides a refusal without being read again.
        sampleMs: 1_000,
        cpu: { ...observation.cpu, idleFraction },
        ...(someone !== undefined ? { someoneUsing: someone } : {}),
      };
      return {
        status: "fresh" as const,
        observation: seen,
        ageMs: 0,
        memoryUsedBytes: memoryUsedBytes(observation.memory),
      };
    };
    return {
      onSample: () => () => {},
      readCurrent: async () => {},
      snapshot: () => ({
        computers: [
          { computerId: null, reading: fresh(observation.cpu.idleFraction) },
          { computerId: macMini.id, reading: fresh(0) },
        ],
      }),
      sampledAt: () => undefined,
    } as unknown as ComputerResourceFeed;
  }

  it("holds a task for a direction's hours, quoting it, and asks again only once each quarter hour", async () => {
    let at = Date.UTC(2026, 11, 15, 1, 50);
    let asks = 0;
    const w = pickWorld(
      {
        allowed: () => true,
        pick: async () => {
          asks += 1;
          return {
            pick: { computerId: macMini.id, mode: "hold" },
            depends: { clock: true, someone: false },
            direction: AFTER_HOURS,
          };
        },
      },
      { clock: () => at },
    );
    try {
      const task = w.task("evening", "Fix the ledger footer");
      // The Mac mini has room, yet the task waits for the direction's hours.
      expect(await w.start(task)).toEqual({
        wait: expect.objectContaining({
          kind: "other",
          words:
            "Waiting until your standing direction lets Mac mini take it: “Use the Mac mini only after 6 PM”. Existing work stays where it started.",
        }),
      });
      at += 9 * 60_000;
      await w.start(task);
      expect(asks).toBe(1);
      // 2:00 UTC opens the next quarter hour, in the person's zone as in UTC.
      at += QUARTER;
      await w.start(task);
      expect(asks).toBe(2);
    } finally {
      w.dispose();
    }
  });

  // The signals' own answers, read by the app's chooser: the model answered
  // not now for the only computer, then said the answer moves with nothing.
  it.each(["neither", "unsure", undefined])(
    "asks a hold again each quarter hour when the model's own word for what it moves with is %s",
    async (when) => {
      let at = Date.UTC(2026, 11, 15, 1, 50);
      let says = "notnow";
      let asks = 0;
      const only = "Run work on this MacBook only after 6 PM.";
      const w = pickWorld(
        computerChooser(
          {
            allowsUse: () => true,
            decide: async (_caller, _state, questions) => {
              asks += 1;
              return Object.fromEntries(
                Object.keys(questions).flatMap((id) => {
                  const value = id.startsWith("can")
                    ? "yes"
                    : id.startsWith("dir")
                      ? says
                      : id === "because"
                        ? "directiona"
                        : when;
                  return value
                    ? [[id, { outcome: "answered" as const, value, version: "cc17-x" }]]
                    : [];
                }),
              );
            },
          },
          {
            applying: () => [{ text: only }],
          } as unknown as Parameters<typeof computerChooser>[1],
          { now: () => at, zone: () => "America/Los_Angeles" },
        ),
        { devices: () => [], clock: () => at },
      );
      try {
        const task = w.task("alone", "Fix the ledger footer");
        expect(await w.start(task)).toMatchObject({ wait: { kind: "other" } });
        await w.start(task);
        expect(asks).toBe(1);
        // 6:05 PM in Los Angeles: the direction now lets the computer take it.
        at += QUARTER;
        says = "use";
        expect(await w.start(task)).toMatchObject({ computerId: null });
        expect(asks).toBe(2);
      } finally {
        w.dispose();
      }
    },
  );

  it("starts on the computer a direction sends it to, naming the direction", async () => {
    const w = pickWorld({
      allowed: () => true,
      pick: async () => ({
        pick: { computerId: macMini.id, mode: "start" },
        depends: { clock: false, someone: false },
        direction: "Code changes run on the Mac mini.",
      }),
    });
    try {
      const task = w.task("fixed", "Fix the ledger footer");
      expect(await w.start(task)).toMatchObject({ computerId: macMini.id });
      expect(w.tasks.get(task.id)?.placement?.snapshot.picked).toEqual({
        direction: "Code changes run on the Mac mini",
      });
      expect(w.tasks.timeline(task.id).map((event) => event.text)).toContain(
        "Automatic chose Mac mini, following your standing direction “Code changes run on the Mac mini”.",
      );
    } finally {
      w.dispose();
    }
  });

  it("never asks a fixed answer again as the clock moves", async () => {
    let at = Date.UTC(2026, 11, 15, 1, 50);
    let asks = 0;
    const w = pickWorld(
      {
        allowed: () => true,
        pick: async () => {
          asks += 1;
          return {
            pick: { computerId: macMini.id, mode: "wait" },
            depends: { clock: false, someone: false },
            direction: "Code changes always wait for the Mac mini.",
          };
        },
      },
      { clock: () => at, resources: miniBusy() },
    );
    try {
      const task = w.task("held", "Fix the ledger footer");
      expect(await w.start(task)).toHaveProperty("wait");
      at += 4 * QUARTER;
      expect(await w.start(task)).toHaveProperty("wait");
      expect(asks).toBe(1);
    } finally {
      w.dispose();
    }
  });

  it("asks a presence answer again only once someone's use changed and its quarter hour ended", async () => {
    let at = Date.UTC(2026, 11, 15, 1, 50);
    let using: boolean | undefined = true;
    let asks = 0;
    const w = pickWorld(
      {
        allowed: () => true,
        pick: async () => {
          asks += 1;
          return {
            pick: { computerId: macMini.id, mode: "wait" },
            depends: { clock: false, someone: true },
            direction: "While I am using the MacBook, wait for the Mac mini.",
          };
        },
      },
      { clock: () => at, resources: miniBusy(() => using) },
    );
    try {
      const task = w.task("idle", "Fix the ledger footer");
      await w.start(task);
      expect(asks).toBe(1);
      // Changed, but within the same quarter hour.
      using = false;
      await w.start(task);
      expect(asks).toBe(1);
      at += QUARTER;
      await w.start(task);
      expect(asks).toBe(2);
      // A later quarter hour with nobody's use changed.
      at += QUARTER;
      await w.start(task);
      expect(asks).toBe(2);
    } finally {
      w.dispose();
    }
  });

  it("asks about the only computer while a direction applies, and holds the task for its hours", async () => {
    let asks = 0;
    const asked: ComputerChoiceComputer[][] = [];
    let applies = true;
    const w = pickWorld(
      {
        allowed: () => true,
        alone: () => applies,
        pick: async (_record, _repo, _shape, computers) => {
          asks += 1;
          asked.push(computers);
          return {
            pick: { computerId: null, mode: "hold" },
            depends: { clock: true, someone: false },
            direction: "Run work on this MacBook only after 6 PM.",
          };
        },
      },
      { devices: () => [] },
    );
    try {
      const task = w.task("alone", "Fix the ledger footer");
      expect(await w.start(task)).toMatchObject({ wait: { kind: "other" } });
      expect(asked).toEqual([[expect.objectContaining({ computerId: null })]]);
      // With no direction that applies, one computer is never asked about.
      applies = false;
      const other = w.task("plain", "Fix the ledger header");
      expect(await w.start(other)).toMatchObject({ computerId: null });
      expect(asks).toBe(1);
    } finally {
      w.dispose();
    }
  });

  it("starts a task the captain started with Start now as before, never held for the hours", async () => {
    let asks = 0;
    const w = pickWorld({
      allowed: () => true,
      alone: () => true,
      pick: async () => {
        asks += 1;
        return {
          pick: { computerId: macMini.id, mode: "hold" },
          depends: { clock: true, someone: false },
          direction: AFTER_HOURS,
        };
      },
    });
    try {
      const task = w.task("now", "Fix the ledger footer");
      const started = await w.placement.choose(
        task,
        ledger,
        task.title,
        { kind: "fix" },
        { captainStart: true },
      );
      expect(started).toMatchObject({ computerId: null });
      expect(asks).toBe(1);
    } finally {
      w.dispose();
    }
  });
});
