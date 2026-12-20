/**
 * A merge the app sends with no kept approval - the first mate's
 * settle_task, or the captain's click on a first mate's merge card - that
 * the host's own merge queue takes, as the settle owners hold it once the
 * queue merges it.
 * Each case drives a real CrewSupervisor through the crew harness
 * (tests/helpers/crewHarness.ts) on the kept merge fixture's real project
 * folder (tests/helpers/crewHarnessGit.ts), and reads what project files
 * count from the change records (`captainMergeCommits`).
 */

import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewTimersEachTest,
  SETTLE_MERGE,
  settleLines,
  tick,
} from "../../../tests/helpers/crewHarness";
import { APPROVED, approved, editPolicies } from "../../../tests/helpers/crewHarnessGit";
import { captainMergeCommits } from "../projectFiles/captainMerges";
import { ChangeStore } from "../storage/changeStore";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

type Harness = Awaited<ReturnType<typeof approved>>;

async function settle(times = 5): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

/** The captain's click on a merge card of the first mate's, and its settle run to its end. */
async function clickFirstmateMerge(h: Harness): Promise<void> {
  const before = settleLines(h.tasks, h.taskId).length;
  const card = h.supervisor.addFirstmateCard({
    taskId: h.taskId,
    requiredActions: [],
    title: "Merge the meter",
    body: "<p>The meter fix is ready.</p><p>Its checks ran on the pushed version.</p>",
    actions: [{ id: "merge-pr", label: "Merge", default: true, effect: SETTLE_MERGE }],
  });
  h.supervisor.cardActions.act(card, "merge-pr");
  // A merge that closes the task adds no line of its own; a refusal does.
  await vi.waitFor(() =>
    expect(
      h.tasks.get(h.taskId)?.status === "done" ||
        settleLines(h.tasks, h.taskId)
          .slice(before)
          .some((line) => line.startsWith("Cannot merge")),
    ).toBe(true),
  );
  await vi.waitFor(() => expect(h.supervisor.settling.locks.holder(h.taskId)).toBeUndefined());
}

// Intent: INF-15983, filed from INF-15371 in its crewmate's words: "A merge
// with no kept approval records nothing when the host answers queued", so
// "the queue's later merge is read as one made outside the app" and "its
// .infinitary change waits for Apply". The goal: such a merge, "which the
// queue then merges at the version handed over, counts as the captain's for
// project files instead of waiting for Apply". A merge at another version, or
// one nothing handed to the queue, still waits, and so does one after a kept
// approval read that the host took that version out of the queue
// (docs/project-files.md, "Which text runs"; docs/forge.md, "The host's
// merge queue").
// Bounded check: every sender with no kept approval, every way the app then
// reads the queue's merge after the watch saw it, and every version found,
// run on the real settle, merge and change records; and, beside the
// crewmate's own card, a kept approval that sent the same version again, with
// and without reading its removal.
describe("a merge with no kept approval that the host's merge queue took (INF-15983)", () => {
  const LATER = "laterpush004";
  const senders = {
    // Autonomy on approves from the crewmate's card; that approval is
    // withdrawn, as a card taken down withdraws it, so the first mate's merge
    // keeps none. The checks fail while it stands, so it sends nothing.
    "the first mate's settle_task": async (h: Harness, held: boolean) => {
      h.forge.states = ["failure"];
      editPolicies(h, { autonomy: true });
      await tick();
      h.supervisor.settling.approvals.endAuthorization(
        h.taskId,
        "superseded",
        "the case reads the first mate's own merge",
      );
      if (!held) h.forge.states = ["success"];
      await h.supervisor.settling.settle.settleTaskDetailed(h.taskId, "merge-pr");
      h.forge.states = ["success"];
    },
    "the captain's click on a first mate's merge card": async (h: Harness, held: boolean) => {
      h.supervisor.closeCard(h.card.id, { kind: "crewmate", taskId: h.taskId }, "replaced");
      await tick();
      if (held) h.forge.states = ["failure"];
      await clickFirstmateMerge(h);
      h.forge.states = ["success"];
    },
    "the captain's click on a first mate's merge card beside the crewmate's": async (
      h: Harness,
      held: boolean,
    ) => {
      if (held) h.forge.states = ["failure"];
      await clickFirstmateMerge(h);
      h.forge.states = ["success"];
    },
  } as const;
  // What closes the task when the watch's read of the merge kept it open.
  const readers = {
    "the first mate's settle_task": async (h: Harness) => {
      await h.supervisor.settling.settle.settleTaskDetailed(h.taskId, "merge-pr");
    },
    "the captain's click on a new first mate's merge card": clickFirstmateMerge,
    "the first mate's close as merged on its crewmate's finished report": async (h: Harness) => {
      await h.supervisor.steer.steerCrewmate(h.taskId, "report the merge");
      // A merge card still up asks the captain, which holds a done close:
      // its crewmate takes it down with the report.
      if (h.cards().some((card) => card.id === h.card.id))
        h.supervisor.closeCard(h.card.id, { kind: "crewmate", taskId: h.taskId }, "merged");
      await h.specs[0]?.onReport?.("The queue merged #7.", undefined, { finished: true });
      h.crewmate.finishPrompt();
      await settle(3);
      await h.supervisor.settling.done.close(h.taskId, { why: "merged", deliveredIn: "#7" });
    },
  } as const;
  const versions = [
    "the version handed over",
    "a later push",
    "the version sent, with nothing handed to the queue",
  ] as const;
  type Found =
    | (typeof versions)[number]
    | "the version handed over, after a kept approval sent it again"
    | "the version handed over, after a kept approval sent it again and read its removal";
  const sendersNamed = Object.keys(senders) as (keyof typeof senders)[];
  const readersNamed = Object.keys(readers) as (keyof typeof readers)[];
  const cases: { sender: keyof typeof senders; reader: keyof typeof readers; found: Found }[] = [
    ...sendersNamed.flatMap((sender) =>
      readersNamed.flatMap((reader) => versions.map((found) => ({ sender, reader, found }))),
    ),
    ...(
      [
        "the version handed over, after a kept approval sent it again",
        "the version handed over, after a kept approval sent it again and read its removal",
      ] as const
    ).map((found) => ({
      sender: "the captain's click on a first mate's merge card beside the crewmate's" as const,
      reader: "the first mate's settle_task" as const,
      found,
    })),
  ];

  it("covers every sender, reader and version found", () => {
    expect(cases).toHaveLength(29);
  });

  // A loop rather than it.each, whose names cut each value at 40 characters.
  for (const { sender, reader, found } of cases)
    it(`${sender}; merged at ${found}; read by the watch, then ${reader}`, async () => {
      const counts =
        found === "the version handed over" ||
        found === "the version handed over, after a kept approval sent it again";
      const h = await approved();
      h.forge.hostQueue = true;
      const held = found === "the version sent, with nothing handed to the queue";
      await senders[sender](h, held);
      expect(h.forge.sends).toBe(held ? 0 : 1);
      h.crewmate.finishPrompt();
      await tick();
      if (found.includes("kept approval")) {
        // The captain's click on the crewmate's own card: a kept approval of
        // the same version, which the queue takes once more.
        h.supervisor.cardActions.act(h.card.id, "merge");
        await vi.waitFor(() =>
          expect(h.authorization()).toMatchObject({
            waiting: { on: "host-queue", head: APPROVED },
            handed: { head: APPROVED },
          }),
        );
        h.crewmate.finishPrompt();
        await tick();
        if (found.endsWith("read its removal")) {
          h.forge.inQueue = false;
          await h.supervisor.settling.kept.runMergeAuthorization(h.taskId);
          await vi.waitFor(() => expect(h.authorization()?.waiting?.on).toBe("host-removed"));
          h.crewmate.finishPrompt();
          await tick();
        }
      }
      // The queue merges it; for a later push, or nothing handed, a person
      // merges it on the host.
      if (found === "a later push") h.forge.headSha = LATER;
      h.forge.queueMerges();
      await h.supervisor.settling.settle.reconcileExternalMerge(h.taskId);
      await vi.waitFor(() => expect(h.supervisor.settling.locks.holder(h.taskId)).toBeUndefined());
      if (h.tasks.get(h.taskId)?.status !== "done") {
        h.crewmate.finishPrompt();
        await settle(3);
        await readers[reader](h);
      }
      await vi.waitFor(() => expect(h.supervisor.settling.locks.holder(h.taskId)).toBeUndefined());

      const record = h.tasks.get(h.taskId);
      const changes = new ChangeStore(h.db).list().filter((one) => one.taskId === h.taskId);
      expect({
        status: record?.status,
        closedReason: record?.closedReason,
        counted: captainMergeCommits(changes, record?.repoId ?? ""),
      }).toEqual({
        status: "done",
        closedReason: "merged",
        counted: counts ? [{ sha: `squash-${APPROVED}` }] : [],
      });
      await h.supervisor.disposeAll();
    });
});
