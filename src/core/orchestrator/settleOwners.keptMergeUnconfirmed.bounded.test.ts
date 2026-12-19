import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  reboot,
  tick,
} from "../../../tests/helpers/crewHarness";
import { APPROVED, approved, REPAIRED } from "../../../tests/helpers/crewHarnessGit";
import { ForgeMergeUnconfirmed } from "../forge";
import { TaskService } from "../tasks/taskService";
import { createChangeDelivery } from "./changeDelivery";
import type { CrewSupervisor } from "./crewSupervisor";

// Integration budget (docs/test-cohorts.md): 50 sequences, each on a fresh kept merge fixture,
// fastest of three Mac runs 7.3 s on a loaded host; five times is 40 s.

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// Intent: outside issue #1941's follow-up for one change's merge, outside a batch. GitHub took
// the background merge (202) and every read of its result failed with its 502, so the merge it
// took may still land; the GitHub forge answers that as `ForgeMergeUnconfirmed`. The rule, in
// one sentence: a merge of one change under the captain's kept approval that the host took and
// did not confirm is never sent again at that version, whatever happens before each later run
// of the approval, until its pull request reads merged or closed.
//
// Bounded check: every sequence of two events below, for the task's own pull request and for
// one named by its number, run on the real settle owners over the GitHub stand-in.

/** GitHub's words for a merge it took whose result could not be read, as its forge says them. */
const UNREAD =
  "GitHub took the merge and its result could not be read: GitHub answered 502 to GET /repos/o/r/pulls/7/merge-async/0b9f7d3a-52c1-4e8b-9a6d-1f4c2e7b8a90: Server Error";

/** What happens before each later run of the approval. */
const EVENTS = [
  "nothing",
  "the app restarts",
  "GitHub cannot be read",
  "a push moves the pull request to another version",
  "its merge lands",
] as const;
type Event = (typeof EVENTS)[number];

/** Every sequence of `length` events. */
function sequences(length: number): Event[][] {
  if (length === 0) return [[]];
  return sequences(length - 1).flatMap((rest) => EVENTS.map((event) => [...rest, event]));
}

/** The versions the stand-in took a merge request at, after the merge card's click and each event. */
async function sentVersions(referenced: boolean, events: Event[]): Promise<string[]> {
  const h = await approved({ referenced });
  const sent: string[] = [];
  const putIn = h.forge.putIn.bind(h.forge);
  h.forge.putIn = async (change, head, way, beforeSend) => {
    const before = h.forge.sends;
    try {
      return await putIn(change, head, way, beforeSend);
    } finally {
      if (h.forge.sends > before) sent.push(head);
    }
  };
  h.forge.refuse = new ForgeMergeUnconfirmed(UNREAD);
  h.supervisor.cardActions.act(h.card.id, "merge");
  await vi.waitFor(() => expect(h.authorization()?.waiting?.on).toBe("outcome"));
  // A merge sent again from here on would go through.
  h.forge.refuse = undefined;
  h.crewmate.finishPrompt();
  await tick();
  let supervisor: CrewSupervisor = h.supervisor;
  for (const event of events) {
    if (event === "the app restarts") {
      await supervisor.disposeAll();
      const tasks = new TaskService({ db: h.db, strict: true });
      const delivery = createChangeDelivery({ tasks, repos: h.repos, forgeFor: () => h.forge });
      const resumed = fakeCrewmate();
      supervisor = reboot(
        { paths: h.paths, db: h.db, workspace: h.workspace },
        vi.fn(async () => resumed),
        {
          repos: h.repos,
          tasks,
          mergePullRequest: (id, guard, beforeDispatch) =>
            delivery.merges.merge(id, guard, beforeDispatch),
          mergeReview: (id, reviewId, guard) => delivery.reviews.mergeReview(id, reviewId, guard),
          reviewGate: (id, reviewId) => delivery.reviews.reviewGate(id, reviewId),
          readPull: (id, number, mergeTask, place) =>
            delivery.merges.pullState(id, number, mergeTask, place),
        },
      );
      supervisor.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });
    }
    if (event === "GitHub cannot be read") h.forge.unreadable.add(7);
    if (event === "a push moves the pull request to another version") h.forge.headSha = REPAIRED;
    if (event === "its merge lands") h.forge.merged = true;
    await supervisor.settling.kept.runMergeAuthorization(h.taskId);
    h.forge.unreadable.delete(7);
  }
  await supervisor.disposeAll();
  return sent;
}

describe("a kept merge GitHub took and could not confirm (bounded check, #1941)", () => {
  it("is never sent again at its version, over every sequence of two later runs", async () => {
    const outcomes: string[] = [];
    let cases = 0;
    for (const referenced of [false, true])
      for (const events of sequences(2)) {
        cases++;
        const sent = await sentVersions(referenced, events);
        const again = sent.filter((head) => head === APPROVED).length;
        if (again !== 1)
          outcomes.push(
            `${referenced ? "a pull request named by its number" : "the task's own pull request"}, ${events.join(" / ")}: sent ${again} times at ${APPROVED}`,
          );
      }
    expect(cases).toBe(50);
    expect(outcomes).toEqual([]);
  }, 40_000);
});
