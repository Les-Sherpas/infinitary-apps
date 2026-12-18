import { randomUUID } from "node:crypto";
import { HERE } from "@shared/deviceNames";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import { computerMoveHome, MINI, REAL_GIT_WAIT } from "../../../tests/helpers/computerMoveHome";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import { keptLoadRunOf } from "../tasks/keptLoadRuns";
import type { TaskService } from "../tasks/taskService";
import { CONTEXT_CONTINUE_TEXT } from "./crewRenewals";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// INF-15034, the captain: "moving a task should not break continuity of
// anything. it should be almost not perceivable by the user". Every end of a
// move tells its crewmate once where the task runs now and which heavy run
// kept its place, and sends that place to the line there. Each end below is the
// real move's own path; movedPlaces.bounded.test.ts checks the places and the
// once across lost orders and restarts.
describe("a move's end wakes its crewmate once with the places its runs kept (INF-15034, real git)", {
  timeout: 10_000,
}, () => {
  const { startedHere, relaunched } = computerMoveHome();
  const gib = 1024 ** 3;

  /** A run that waited a minute in this Mac's line left it for the move, as the line reports it. */
  function leftForMove(tasks: TaskService, taskId: string) {
    const at = Date.now();
    const id = randomUUID();
    tasks.keepLoadRuns([
      {
        taskId,
        run: keptLoadRunOf(
          {
            id,
            taskId,
            how: "left",
            demand: { cpu: 2, memoryBytes: gib },
            readings: 0,
            endedAgoMs: 0,
            waitedMs: 60_000,
            place: {},
          },
          null,
          at,
        ),
      },
    ]);
    return id;
  }
  const wakes = (
    h: { inbox: { allFor(id: string): { facts?: { kind?: string } | null }[] } },
    taskId: string,
  ) => h.inbox.allFor(taskId).filter((row) => row.facts?.kind === "computer-move-ended");
  const kept =
    "A heavy run that waited in line when the move began kept its place: 2 processors and 1024 MiB.";
  /** How many turns the crewmate was sent the move's end in, in each conversation it had. */
  const told = (...crewmates: { promptCalls: readonly string[] }[]) =>
    crewmates.flatMap((crewmate) => crewmate.promptCalls).filter((words) => words.includes(kept))
      .length;

  it("tells the crewmate there once that the task moved, and sends its run's place to that line", async () => {
    const moveChangedLine = vi.fn((_computerId: string) => ({
      confirmed: Promise.resolve(true),
      applied: Promise.resolve(),
    }));
    const h = await startedHere({ moveChangedLine });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    const id = leftForMove(h.tasks, h.taskId);
    expect(h.tasks.get(h.taskId)?.shape?.line_places).toMatchObject([{ id }]);
    expect(h.tasks.get(h.taskId)?.shape?.line_places?.[0]).not.toHaveProperty("due");
    h.crewmate.finishPrompt();
    await vi.waitFor(() => expect(h.boot.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect(h.boot.promptCalls[0]).toContain(
      `Your task moved to Kun's Mac mini and runs there now. ${kept}`,
    );
    expect(h.tasks.get(h.taskId)?.shape?.line_places).toMatchObject([{ id, due: MINI }]);
    expect(moveChangedLine).toHaveBeenLastCalledWith(MINI);
    await h.supervisor.watch.sweepGates(Date.now());
    expect(told(h.crewmate, ...h.boots)).toBe(1);
    await h.supervisor.disposeAll();
  });

  it("tells the crewmate here once when the move fails before its work crossed, and its place stays here", async () => {
    const h = await startedHere({ moveIn: "fail" });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    leftForMove(h.tasks, h.taskId);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => expect(h.crewmate.promptCalls).toHaveLength(2), REAL_GIT_WAIT);
    expect(h.crewmate.promptCalls[1]).toContain(
      `Your task's move to Kun's Mac mini did not finish: the Mac mini's disk is full. It stays on ${HERE.this}, with its work and conversation. ${kept}`,
    );
    // Its conversation was let go before packing; the wake reopens it and it goes on.
    expect(h.crewmate.promptCalls[1]).toContain(CONTEXT_CONTINUE_TEXT);
    expect(h.tasks.get(h.taskId)?.shape?.line_places).toMatchObject([{ due: RUNS_ON_THIS_MAC }]);
    await h.supervisor.watch.sweepGates(Date.now());
    expect(told(h.crewmate, ...h.boots)).toBe(1);
    await h.supervisor.disposeAll();
  });

  it("tells the crewmate here once when the move fails after its work crossed", async () => {
    const h = await startedHere({ moveIn: "fail-after-copy" });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    leftForMove(h.tasks, h.taskId);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => expect(h.crewmate.promptCalls).toHaveLength(2), REAL_GIT_WAIT);
    expect(h.crewmate.promptCalls[1]).toContain(
      "did not finish: the answer from Kun's Mac mini was lost on the way.",
    );
    await h.supervisor.watch.sweepGates(Date.now());
    expect(told(h.crewmate, ...h.boots)).toBe(1);
    await h.supervisor.disposeAll();
  });

  it("tells the crewmate there only once its conversation opened, when the first opening failed", async () => {
    const h = await startedHere({ bootFails: true });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    const id = leftForMove(h.tasks, h.taskId);
    h.crewmate.finishPrompt();
    await vi.waitFor(
      () =>
        expect(h.tasks.get(h.taskId)?.shape?.computer_move?.problem).toContain("could not reopen"),
      REAL_GIT_WAIT,
    );
    // The tick reopens it only once the move's own operation let go of it.
    await vi.waitFor(
      () => expect(h.supervisor.sessions.conversationBusy(h.taskId)).toBe(false),
      REAL_GIT_WAIT,
    );
    // Its place is not sent before its crewmate can claim it there.
    expect(wakes(h, h.taskId)).toHaveLength(0);
    expect(h.tasks.get(h.taskId)?.shape?.line_places?.[0]).not.toHaveProperty("due");
    await h.supervisor.watch.sweepGates(Date.now());
    await vi.waitFor(() => expect(h.boot.promptCalls).toHaveLength(1), REAL_GIT_WAIT);
    expect(h.boot.promptCalls[0]).toContain(
      `Your task moved to Kun's Mac mini and runs there now. ${kept}`,
    );
    expect(h.boot.promptCalls[0]).toContain(CONTEXT_CONTINUE_TEXT);
    expect(h.tasks.get(h.taskId)?.shape?.line_places).toMatchObject([{ id, due: MINI }]);
    await h.supervisor.watch.sweepGates(Date.now());
    expect(told(h.crewmate, ...h.boots)).toBe(1);
    await h.supervisor.disposeAll();
  });

  it("tells the crewmate before the failed move's copy there is removed, so a quit during the removal cannot lose it", async () => {
    let removed: () => void = () => {};
    const h = await startedHere({
      moveIn: "fail-after-copy",
      retire: () =>
        new Promise<void>((resolve) => {
          removed = resolve;
        }),
    });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    leftForMove(h.tasks, h.taskId);
    h.crewmate.finishPrompt();
    await vi.waitFor(() => expect(h.retireMoved).toHaveBeenCalled(), REAL_GIT_WAIT);
    expect(h.tasks.get(h.taskId)?.shape?.computer_move?.phase).toBe("undoing");
    expect(wakes(h, h.taskId)).toHaveLength(1);
    expect(h.tasks.get(h.taskId)?.shape?.line_places).toMatchObject([{ due: RUNS_ON_THIS_MAC }]);
    removed();
    await vi.waitFor(() => expect(h.crewmate.promptCalls).toHaveLength(2), REAL_GIT_WAIT);
    await h.supervisor.watch.sweepGates(Date.now());
    expect(told(h.crewmate, ...h.boots)).toBe(1);
    await h.supervisor.disposeAll();
  });

  it("tells the crewmate once at the next launch when a quit cut the crossing off", async () => {
    const h = await startedHere({ moveIn: "wait" });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    leftForMove(h.tasks, h.taskId);
    h.crewmate.finishPrompt();
    await h.copied.promise;
    await h.supervisor.disposeAll();
    const { fresh, reopened } = relaunched(h);
    await fresh.watch.sweepGates(Date.now());
    await vi.waitFor(() => expect(told(reopened)).toBe(1), REAL_GIT_WAIT);
    expect(reopened.promptCalls.find((words) => words.includes(kept))).toContain(
      "Your task's move to Kun's Mac mini did not finish: Infinitary stopped while its work moved.",
    );
    await fresh.watch.sweepGates(Date.now());
    expect(told(h.crewmate, ...h.boots, reopened)).toBe(1);
    await fresh.disposeAll();
  });

  it("tells the crewmate once when the move is called off, after the line it stays on confirmed it", async () => {
    const moveChangedLine = vi.fn((_computerId: string) => ({
      confirmed: Promise.resolve(true),
      applied: Promise.resolve(),
    }));
    const h = await startedHere({ moveChangedLine });
    expect((await h.supervisor.moves.requestComputerMove(h.taskId, MINI, "captain")).ok).toBe(true);
    leftForMove(h.tasks, h.taskId);
    expect((await h.supervisor.moves.cancelComputerMove(h.taskId, "captain")).ok).toBe(true);
    const [wake] = wakes(h, h.taskId);
    expect(wake?.facts).toMatchObject({
      kind: "computer-move-ended",
      computer: HERE.this,
      stayed: { to: "Kun's Mac mini" },
      runs: [{ processors: 2, memoryMib: 1024 }],
    });
    expect(wake?.facts).not.toHaveProperty("stayed.reason");
    expect(h.tasks.get(h.taskId)?.shape?.line_places).toMatchObject([{ due: RUNS_ON_THIS_MAC }]);
    expect(wakes(h, h.taskId)).toHaveLength(1);
    h.crewmate.finishPrompt();
    await h.supervisor.disposeAll();
  });
});
