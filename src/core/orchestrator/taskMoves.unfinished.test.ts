import { HERE } from "@shared/deviceNames";
import { describe, expect, it, vi } from "vitest";
import { computerMoveHome, MINI, REAL_GIT_WAIT } from "../../../tests/helpers/computerMoveHome";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// INF-13309's finding 4, the captain's pick "Start a task now to build it": "A move that does not
// finish wakes your first mate, which answers on the card or message that asked for it." Keep
// the real-Git integration budget (docs/test-cohorts.md).
describe("a started task's move that does not finish (real git)", {
  timeout: 10_000,
}, () => {
  const { startedHere } = computerMoveHome();

  it("wakes the first mate once when a move asked on a card does not finish, naming that card", async () => {
    const h = await startedHere({ moveIn: "fail" });
    const record = h.tasks.get(h.taskId);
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
    h.crewmate.finishPrompt();
    await vi.waitFor(
      () => expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined(),
      REAL_GIT_WAIT,
    );
    expect(h.tasks.get(h.taskId)).toMatchObject({ deviceId: null, worktreeDir: h.cwd });
    const told = h.opWakes.filter(({ wake }) => wake.facts.kind === "computer-move-unfinished");
    expect(told).toEqual([
      expect.objectContaining({
        origin: "agent",
        ref: h.taskId,
        wake: {
          facts: {
            kind: "computer-move-unfinished",
            task: { id: h.taskId, key: record?.key, title: "Fix the meter" },
            from: HERE.this,
            to: "Kun's Mac mini",
            reason: "the Mac mini's disk is full",
            by: "firstmate",
            card: "card-move-meter",
            at: expect.any(Number),
          },
        },
      }),
    ]);
    await h.supervisor.disposeAll();
  });
});
