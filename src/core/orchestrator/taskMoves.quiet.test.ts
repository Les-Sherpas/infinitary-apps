import { HERE } from "@shared/deviceNames";
import { describe, expect, it, vi } from "vitest";
import { computerMoveHome, MINI, REAL_GIT_WAIT } from "../../../tests/helpers/computerMoveHome";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import type { CrewMachines } from "../placed/crewMachines";
import type { AccountAttachment } from "./crewSupervisorOptions";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

const MOVED_LINE = `the captain moved it from ${HERE.this} to Kun's Mac mini; it keeps its key, branch, working copy and files`;

/**
 * The home's account choice on a reopen: on the Mac mini it binds that
 * computer's own account, which is a change from the one the task ran on
 * here; here it keeps or changes the account as `here` says.
 */
function accountsChoosing(here: { changed: boolean }): AccountAttachment {
  return {
    selectForSpawn: async () => "acct-here",
    reselectForResume: async (_taskId, _held, _model, machine) =>
      machine === MINI
        ? { accountId: "acct-mini", changed: true }
        : here.changed
          ? { accountId: "acct-sibling", changed: true }
          : { accountId: "acct-here", changed: false },
    labelOf: (id) => (id === "acct-mini" ? "Mini Claude" : "Sibling Claude"),
  };
}

// INF-14952 part C, from the captain's words: "moving a task should not break continuity of
// anything. it should be almost not perceivable by the user". A landed move is not news, and the
// account a move binds there is not a feed line of its own. Keep the real-Git integration budget
// (docs/test-cohorts.md).
describe("a landed move stays out of the feed (real git)", { timeout: 10_000 }, () => {
  const { startedHere, relaunched } = computerMoveHome();

  it("lands on the Mac mini with its account there, writing a quiet timeline line and no feed line", async () => {
    const h = await startedHere({ accounts: accountsChoosing({ changed: false }) });
    // The Mac mini has said what it holds, so the reopen there chooses its account.
    (h.machines as { signInsOf: CrewMachines["signInsOf"] }).signInsOf = async () =>
      ({ providers: [], accounts: [] }) as unknown as Awaited<
        ReturnType<CrewMachines["signInsOf"]>
      >;
    const asked = Date.now();
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => {
      expect(h.tasks.get(h.taskId)?.deviceId).toBe(MINI);
      expect(h.tasks.get(h.taskId)?.accountId).toBe("acct-mini");
    }, REAL_GIT_WAIT);
    expect(h.opened).toHaveLength(1);
    expect(h.opened[0]).toMatchObject({ machine: MINI });
    const line = h.tasks.timeline(h.taskId).find((event) => event.text === MOVED_LINE);
    expect(line).toMatchObject({ feed: false, data: { news: false } });
    expect(
      h.tasks.listFeedEvents(100).filter((event) => event.taskId === h.taskId && event.at >= asked),
    ).toEqual([]);
    expect(
      h.events.filter((event) => event.type === "firstmate_note" && event.taskId === h.taskId),
    ).toEqual([]);
    await h.supervisor.disposeAll();
  });

  it("still says so when a reopen here finds the account it ran on gone", async () => {
    const h = await startedHere({ accounts: accountsChoosing({ changed: false }) });
    h.crewmate.finishPrompt();
    await vi.waitFor(
      () => expect(h.supervisor.sessions.conversationBusy(h.taskId)).toBe(false),
      REAL_GIT_WAIT,
    );
    await h.supervisor.disposeAll();
    const notes: string[] = [];
    const { fresh } = relaunched(h, {
      accounts: accountsChoosing({ changed: true }),
      broadcastEvent: (event) => {
        if (event.type === "firstmate_note" && event.taskId === h.taskId) notes.push(event.text);
      },
    });
    await fresh.steer.steerCrewmate(h.taskId, "Check the footer too.");
    await vi.waitFor(
      () => expect(h.tasks.get(h.taskId)?.accountId).toBe("acct-sibling"),
      REAL_GIT_WAIT,
    );
    expect(notes).toEqual([
      'Task "Fix the meter" moved to Sibling Claude - its previous account is no longer available.',
    ]);
    await fresh.disposeAll();
  });
});
