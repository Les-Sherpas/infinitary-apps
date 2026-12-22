/**
 * The captain's ask (INF-16544's part stable-crew-prompt): "Keep only facts that stay in a
 * crewmate's saved prompt". A Claude conversation starts over when the prompt it was stamped
 * with changes (`ClaudeSessionRecord.changedSinceStart`), so a fact that changes while a task
 * runs - a computer joining, a daylight saving shift - must ride a turn (`SERVED_FACTS`) and
 * leave the stamp alone. This composes the stamp under two worlds that differ in every
 * changing fact and requires the same hashes.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { crewmateToolDelegate } from "../../../tests/helpers/crewmateToolDelegate";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import type { CrewmateComputers } from "../pi/piResources";
import { LOCAL_MACHINE_ID } from "../session/session";
import { SERVED_FACTS, type ServedFact } from "./crewServedFacts";
import { type CrewmateSpec, crewmateSessionSpec } from "./crewSession";

/** The world a stamp is composed in: what the spec is handed, and the clock and zone around it. */
type World = {
  spec: Partial<CrewmateSpec>;
  /** The instant the session opens, in the captain's time zone. */
  at: string;
};

/**
 * How world B moves each fact the table serves on a turn. A fact with no input to the spec
 * (`null`) never reaches the stamp's composer at all: it is served from the task's own state on
 * the turn that carries it, and the reason names where.
 */
const MOVES: Record<ServedFact, { spec?: Partial<CrewmateSpec>; at?: string } | { none: string }> =
  {
    computers: {
      spec: {
        computers: {
          here: "Work Mac",
          workers: [{ name: "Work Mac" }, { name: "Studio PC", sameComputer: false, ssh: true }],
          files: true,
        } satisfies CrewmateComputers,
      },
    },
    timeZone: { at: "2026-11-01T09:30:00Z" },
    directions: { none: "composed per turn from the project's records (`directionsFor`)" },
    assignment: { none: "read per turn from the review (`refreshReview`)" },
    pending: { none: "read per turn from the task's open requests (`pendingRequestsBeside`)" },
  };

const WORLD_A: World = {
  spec: {
    computers: { here: "Work Mac", workers: [{ name: "Work Mac" }] },
  },
  at: "2026-11-01T08:30:00Z",
};

function stampIn(world: World, taskDir: string) {
  vi.setSystemTime(Date.parse(world.at));
  const spec = crewmateSessionSpec(
    appPathsFor(taskDir),
    {
      ...crewmateToolDelegate(),
      machineId: LOCAL_MACHINE_ID,
      taskId: "task-1",
      cwd: taskDir,
      tempDir: taskDir,
      ...world.spec,
    },
    { backend: "claude", accountId: "acct_claude" },
  );
  if (spec.shape.turns !== "rolling") throw new Error("A crewmate's session is rolling.");
  const { stamp } = spec.shape.record;
  if (!stamp) throw new Error("A crewmate's record carries a stamp.");
  return stamp;
}

describe("a crewmate's stamped prompt", () => {
  const zone = process.env.TZ;
  afterEach(() => {
    vi.useRealTimers();
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it("names a row of the table for every fact a turn serves, and every row moves a world", () => {
    expect(Object.keys(MOVES).sort()).toEqual(Object.keys(SERVED_FACTS).sort());
  });

  it.each(Object.entries(MOVES) as [ServedFact, (typeof MOVES)[ServedFact]][])(
    "keeps the same hashes when only %s changes",
    (_fact, move) => {
      process.env.TZ = "America/Los_Angeles";
      vi.useFakeTimers({ toFake: ["Date"] });
      const root = scratchDir("crew-stable-prompt-");
      const world: World =
        "none" in move
          ? WORLD_A
          : { spec: { ...WORLD_A.spec, ...move.spec }, at: move.at ?? WORLD_A.at };
      const before = stampIn(WORLD_A, root);
      const after = stampIn(world, root);
      expect(after.promptSha).toBe(before.promptSha);
      expect(after.toolsSha).toBe(before.toolsSha);
      expect(after.tools).toEqual(before.tools);
    },
  );

  it("keeps the same hashes when every changing fact moves at once", () => {
    process.env.TZ = "America/Los_Angeles";
    vi.useFakeTimers({ toFake: ["Date"] });
    const root = scratchDir("crew-stable-prompt-all-");
    const moved = Object.values(MOVES).reduce<World>(
      (world, move) =>
        "none" in move ? world : { spec: { ...world.spec, ...move.spec }, at: move.at ?? world.at },
      WORLD_A,
    );
    const before = stampIn(WORLD_A, root);
    const after = stampIn(moved, root);
    expect(after).toEqual(before);
  });
});
