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

const NIGHTS = "Run meter work on the Mac mini only from 9 PM to 7 AM";

// INF-14681, the captain's answer 3 on INF-14670's plan ("Move at its
// turn's end; pause if no computer may take it"), and docs/helper.md, "When
// the hours in a direction end": a move the app asks for the hours says so
// in Activity, quoting the direction, and keeps watching the task where it
// lands; a move the captain asks names the computer, so the hours stop.
describe("a move the hours in a direction ask (INF-14681, real git)", {
  timeout: 10_000,
}, () => {
  const { startedHere } = computerMoveHome();

  it("quotes the direction when asked and when moved, and keeps watching the task unpaused where it lands", async () => {
    const h = await startedHere();
    h.tasks.placement.setHoursWatch(h.taskId, {
      watched: true,
      paused: { on: null, direction: NIGHTS, at: Date.now() },
    });
    const asked = await h.supervisor.moves.requestComputerMove(
      h.taskId,
      MINI,
      "firstmate",
      [],
      false,
      undefined,
      { direction: NIGHTS },
    );
    expect(asked.ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);

    const lines = h.tasks
      .timeline(h.taskId)
      .filter((event) => event.actor === "host")
      .map((event) => event.text);
    expect(lines).toContain(
      `Moves from ${HERE.this} to Kun's Mac mini at its turn's end, as your standing direction says: “${NIGHTS}”.`,
    );
    expect(lines).toContain(
      `Moved from ${HERE.this} to Kun's Mac mini, as your standing direction says: “${NIGHTS}”.`,
    );
    expect(h.tasks.get(h.taskId)?.shape?.hours_watch).toEqual({ watched: true });
    await h.supervisor.disposeAll();
  });

  // The captain's answer on the review of INF-14681: "Cancel keeps it
  // there; the hours never move or pause it again".
  it("stops watching a task whose hours move the captain cancels, and keeps it where it is", async () => {
    const h = await startedHere();
    h.tasks.placement.setHoursWatch(h.taskId, { watched: true, moved: 1 });
    const asked = await h.supervisor.moves.requestComputerMove(
      h.taskId,
      MINI,
      "firstmate",
      [],
      false,
      undefined,
      { direction: NIGHTS },
    );
    expect(asked.ok).toBe(true);
    expect((await h.supervisor.moves.cancelComputerMove(h.taskId, "captain")).ok).toBe(true);
    const record = h.tasks.get(h.taskId);
    expect(record?.shape?.computer_move).toBeUndefined();
    expect(record?.shape?.hours_watch).toBeUndefined();
    expect(record?.deviceId ?? null).toBeNull();
    await h.supervisor.disposeAll();
  });

  it("stops watching a task the captain moves", async () => {
    const h = await startedHere();
    h.tasks.placement.setHoursWatch(h.taskId, { watched: true });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.shape?.computer_move).toBeUndefined();
    }, REAL_GIT_WAIT);
    expect(h.tasks.get(h.taskId)?.shape?.hours_watch).toBeUndefined();
    await h.supervisor.disposeAll();
  });
});
