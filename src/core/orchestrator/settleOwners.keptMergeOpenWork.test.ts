/**
 * A kept merge the task's own close rules hold (outside issue #2082, pieces
 * 1 and 2). The captain clicked Merge on a task that waited on another task
 * while its checks failed: the merge waited, its line read "GitHub refused
 * it" and named no checks, and the first mate was told to steer a fix. The
 * wait now has its own kind, its line names the task it waits on or its open
 * parts, and the checks at that version are read with it, so the line and
 * the first mate's wake name every hold at once.
 * Each case drives a real CrewSupervisor and its change delivery through the
 * crew harness (tests/helpers/crewHarness.ts); the kept merge fixture
 * (tests/helpers/crewHarnessGit.ts) is a real project folder.
 */

import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewTimersEachTest,
  settleLines,
  settleWakes,
  tick,
} from "../../../tests/helpers/crewHarness";
import { approved } from "../../../tests/helpers/crewHarnessGit";
import { seedTask } from "../tasks/seedTask";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

type Harness = Awaited<ReturnType<typeof approved>>;

/** Another task the approved one waits on, linked by its crewmate after its card went up; its key. */
function waitOnAnother(h: Harness): string {
  seedTask(h.tasks, { id: "settings-copy", title: "Tidy the settings copy", status: "idle" });
  h.tasks.graph.linkWaits(h.taskId, ["settings-copy"], "crewmate");
  return h.tasks.get("settings-copy")?.key ?? "";
}

/** The captain's click on the merge card, once the attempt it starts has ended. */
async function click(h: Harness): Promise<void> {
  h.supervisor.cardActions.act(h.card.id, "merge");
  await vi.waitFor(() => expect(h.authorization()?.waiting).toBeDefined());
  await vi.waitFor(() => expect(h.supervisor.settling.locks.holder(h.taskId)).toBeUndefined());
  await tick();
}

describe("a kept merge the task's close rules hold (#2082)", () => {
  it("names the task it waits on and the checks that failed since its crewmate read them, never the host refusing it", async () => {
    const h = await approved();
    h.forge.states = ["pending"];
    await h.declare({});
    const key = waitOnAnother(h);
    h.forge.states = ["failure"];

    await click(h);

    expect(h.authorization()?.waiting).toMatchObject({ on: "open-work" });
    expect(settleLines(h.tasks, h.taskId).at(-1)).toBe(
      m.keptOpenWorkChecksFailed({ hold: m.keptOpenWorkWaits({ keys: key }) }),
    );
    const wake = settleWakes(h.ops).at(-1) ?? "";
    expect(wake).toContain(`waits on: ${key}`);
    expect(wake).toContain("The task's own close rule holds the merge, not GitHub");
    expect(wake).toContain("the checks failed");
    expect(wake).not.toContain("fix the cause without changing the approved work");
    expect(h.forge.merges).toEqual([]);

    h.tasks.close("settings-copy", { status: "done", reason: "finished", actor: "host" });
    await h.supervisor.settling.kept.runMergeAuthorization(h.taskId);

    expect(h.authorization()?.waiting).toMatchObject({ on: "checks" });
    expect(h.forge.merges).toEqual([]);
  });

  it("names the wait alone when the checks passed, and merges once that task closes", async () => {
    const h = await approved();
    h.forge.states = ["success"];
    await h.declare({});
    const key = waitOnAnother(h);

    await click(h);

    expect(h.authorization()?.waiting).toMatchObject({ on: "open-work" });
    expect(settleLines(h.tasks, h.taskId).at(-1)).toBe(
      m.keptOpenWork({ hold: m.keptOpenWorkWaits({ keys: key }) }),
    );
    expect(h.forge.merges).toEqual([]);

    h.tasks.close("settings-copy", { status: "done", reason: "finished", actor: "host" });
    await h.supervisor.settling.kept.runMergeAuthorization(h.taskId);

    expect(h.forge.merges).toEqual([h.forge.headSha]);
  });

  it("names its open part and the checks still running", async () => {
    const h = await approved();
    h.forge.states = ["pending"];
    await h.declare({});
    seedTask(h.tasks, {
      id: "meter-part",
      title: "Label the meter",
      status: "queued",
      parentId: h.taskId,
      startPolicy: "on-request",
    });
    const part = h.tasks.get("meter-part")?.key ?? "";

    await click(h);

    expect(h.authorization()?.waiting).toMatchObject({ on: "open-work" });
    expect(settleLines(h.tasks, h.taskId).at(-1)).toBe(
      m.keptOpenWorkChecks({ hold: m.keptOpenWorkParts({ count: 1, keys: part }) }),
    );
    expect(h.forge.merges).toEqual([]);
  });
});
