import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HERE } from "@shared/deviceNames";
import { describe, expect, it, vi } from "vitest";
import { computerMoveHome, MINI, REAL_GIT_WAIT } from "../../../tests/helpers/computerMoveHome";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import { git } from "../workspace/git";
import type { LandingCheck } from "../workspace/landingRehearsal";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// Intent: INF-15289's approved plan, part 2 (landing rehearsal): the computer a task moves
// to is asked again at the safe pause, before this Mac lets anything go. A refusal then
// leaves the conversation, the working copy and the task where they were, and the first
// mate hears the reason once. What that computer answers is placedMoveRehearsal.test.ts's;
// here it stands in as the order's answer. Keep the real-Git integration budget
// (docs/test-cohorts.md).
describe("a move whose rehearsal refuses at the safe pause (real git)", { timeout: 10_000 }, () => {
  const { startedHere } = computerMoveHome();

  it("lets nothing go, keeps the conversation here and wakes the first mate once with the reason", async () => {
    const rehearsal: { current: LandingCheck } = { current: {} };
    const h = await startedHere({ rehearsal });
    const record = h.tasks.get(h.taskId);
    const head = await git(h.cwd, ["rev-parse", "HEAD"]);
    expect(
      (
        await h.supervisor.moves.requestComputerMove(
          h.taskId,
          MINI,
          "firstmate",
          [],
          false,
          "card-move-meter",
        )
      ).ok,
    ).toBe(true);
    const words =
      "The computer it moves to has 0.2 GB free where the task's working copy goes, and the task's work needs about 1.0 GB. The task moves there once that much is free.";
    rehearsal.current = { refused: { kind: "space", text: words } };

    h.crewmate.finishPrompt();
    await vi.waitFor(
      () => expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined(),
      REAL_GIT_WAIT,
    );

    expect(h.moveOut).not.toHaveBeenCalled();
    expect(h.moveIn).not.toHaveBeenCalled();
    expect(h.opened).toEqual([]);
    expect(h.tasks.get(h.taskId)).toMatchObject({ deviceId: null, worktreeDir: h.cwd });
    expect(await git(h.cwd, ["rev-parse", "HEAD"])).toBe(head);
    expect(readFileSync(join(h.cwd, "notes.md"), "utf8")).toBe("untracked notes\n");
    expect(h.tasks.timeline(h.taskId).map((event) => event.text)).toContain(
      `Its move to Kun's Mac mini did not start: ${words} It stays on ${HERE.this}.`,
    );
    const told = h.opWakes.filter(({ wake }) => wake.facts.kind === "computer-move-unfinished");
    expect(told).toEqual([
      expect.objectContaining({
        ref: h.taskId,
        wake: {
          facts: expect.objectContaining({
            kind: "computer-move-unfinished",
            task: { id: h.taskId, key: record?.key, title: "Fix the meter" },
            from: HERE.this,
            to: "Kun's Mac mini",
            reason: words,
            card: "card-move-meter",
          }),
        },
      }),
    ]);
    // The conversation it kept here takes the next words.
    expect(await h.supervisor.steer.steerCrewmate(h.taskId, "Check the header too.")).toBe(
      "mid-turn",
    );
    await vi.waitFor(() => expect(h.crewmate.promptCalls).toHaveLength(2), REAL_GIT_WAIT);
    await h.supervisor.disposeAll();
  });
});
