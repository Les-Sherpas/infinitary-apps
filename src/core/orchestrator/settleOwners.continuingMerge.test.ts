/**
 * Outside issue #2127: after the captain's Merge on a merge card that keeps
 * the task open (after: continue), the app's next read of the merged pull
 * request took the app's own merge for one made outside the app, woke the
 * crewmate a second time and asked it for a merge card with after close,
 * which went up for a pull request already merged and decided nothing.
 * docs/forge.md: "A continuing merge, on the task's own branch or any other,
 * keeps the task and its working copy and wakes the crewmate once." A pull
 * request merged where the project lives keeps its wake (INF-3799).
 * Each case drives a real CrewSupervisor, its check watch and change
 * delivery through the crew harness (tests/helpers/crewHarness.ts); the kept
 * merge fixture (tests/helpers/crewHarnessGit.ts) is a real project folder.
 */

import type { Card } from "@shared/cards";
import { describe, expect, it, vi } from "vitest";
import { completionBody, fakeCrewTimersEachTest, tick } from "../../../tests/helpers/crewHarness";
import { APPROVED, approved } from "../../../tests/helpers/crewHarnessGit";
import { MERGE_CONTINUED_LEAD } from "./deliveryWakes";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

type Harness = Awaited<ReturnType<typeof approved>>;

/** The external-merge wake's words, as the crewmate reads them (`deliveryWakes.ts`). */
const EXTERNAL_MERGE_LEAD = "The project's host confirms #7 merged";
const ASKS_FOR_MERGE_CARD = "put up your merge card";

const isMergeCard = (card: Pick<Card, "actions">) =>
  card.actions.some((action) => action.effect?.kind === "merge");

async function settle(times = 5): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

/**
 * The crewmate's merge card says the task continues after its merge; the
 * captain clicks Merge, and the crewmate's turn after the merge's one wake
 * ends with no card.
 */
async function continuingMerge(): Promise<Harness> {
  const h = await approved({ checkWatch: true });
  await h.supervisor.steer.steerCrewmate(h.taskId, "offer the merge; more work follows");
  await h.specs[0]?.onCard?.({
    id: h.card.id,
    requiredActions: [],
    title: "Ready to merge",
    body: completionBody("<p>The PR is ready.</p><p>CI is green on the tested head.</p>"),
    actions: [{ id: "merge", default: true, effect: { kind: "merge", after: "continue" } }],
  });
  h.crewmate.finishPrompt();
  await tick();
  const card = h.cards().find((each) => each.taskId === h.taskId && isMergeCard(each));
  if (!card) throw new Error("The continuing merge card did not go up.");
  h.supervisor.cardActions.act(card.id, "merge");
  await vi.waitFor(() => expect(h.forge.merges).toEqual([APPROVED]));
  await vi.waitFor(() =>
    expect(h.crewmate.promptCalls.some((call) => call.includes(MERGE_CONTINUED_LEAD))).toBe(true),
  );
  h.crewmate.finishPrompt();
  await settle(3);
  return h;
}

/** The pull request merged where the project lives: no merge card was clicked (INF-3799). */
async function mergedByHand(): Promise<Harness> {
  const h = await approved({ checkWatch: true });
  h.supervisor.cards.takeDown(h.card.id, "The crewmate withdrew it.");
  h.forge.merged = true;
  await tick();
  return h;
}

type Event = "read" | "check" | "turn";
const EVENTS: readonly Event[] = ["read", "check", "turn"];

/** What each later event does, as the app's tick, the crewmate's tool or its next turn does it. */
async function play(h: Harness, event: Event, answers: string[]): Promise<void> {
  if (event === "read") {
    // The shared tick's read of the pull request, then the task lane's sweep
    // that delivers a wake it queued, each past the quiet refresh.
    vi.setSystemTime(Date.now() + 6 * 60_000);
    await h.supervisor.watch.pollCheckWatches(Date.now());
    await settle();
    await h.supervisor.watch.sweepTaskLane(h.taskId, Date.now());
    await settle();
  } else if (event === "check") {
    answers.push(String(await h.declare({})));
  } else {
    await h.supervisor.steer.steerCrewmate(h.taskId, "carry on with the remaining work");
    await settle(2);
  }
  // A turn the event started, or the wake it delivered, ends.
  h.crewmate.finishPrompt();
  await settle(3);
}

function externalMergeWakes(h: Harness, since: number) {
  return {
    queued: h.inbox.wokenNames(h.taskId, "external-merge"),
    told: h.crewmate.promptCalls.slice(since).filter((call) => call.includes(EXTERNAL_MERGE_LEAD)),
  };
}

describe("a merge the app made that keeps the task open (#2127)", () => {
  it("wakes the crewmate once, asks for a finished report instead of a second merge card, and closes as merged on that report", async () => {
    const h = await continuingMerge();
    const since = h.crewmate.promptCalls.length;

    const answers: string[] = [];
    await play(h, "read", answers);
    expect(externalMergeWakes(h, since)).toEqual({ queued: [], told: [] });
    expect(h.crewmate.promptCalls.slice(since)).toEqual([]);
    expect(h.tasks.get(h.taskId)?.status).toBe("active");

    await play(h, "check", answers);
    const [answer] = answers;
    expect(answer).toContain("#7 was merged on GitHub by the app");
    expect(answer).toContain("put up no merge card for it");
    expect(answer).toContain("finished");
    expect(answer).not.toContain("outside the app");

    // The first mate's close on the crewmate's finished report, as lab C of
    // the reproduction drove it.
    await h.supervisor.steer.steerCrewmate(h.taskId, "finish the follow-up work");
    await h.specs[0]?.onReport?.("All of the work is done.", undefined, { finished: true });
    h.crewmate.finishPrompt();
    await settle(3);
    await h.supervisor.settling.done.close(h.taskId, { why: "merged", deliveredIn: "#7" });
    await settle(3);
    expect(h.tasks.get(h.taskId)).toMatchObject({ status: "done", closedReason: "merged" });
  });

  it("wakes the crewmate once after the continuing merge of a pull request on another branch it reviewed", async () => {
    const h = await approved({ referenced: true, checkWatch: true });
    h.supervisor.cardActions.act(h.card.id, "merge");
    await vi.waitFor(() => expect(h.forge.merges).toEqual([APPROVED]));
    await vi.waitFor(() =>
      expect(h.crewmate.promptCalls.some((call) => call.includes(MERGE_CONTINUED_LEAD))).toBe(true),
    );
    h.crewmate.finishPrompt();
    await settle(3);
    const since = h.crewmate.promptCalls.length;
    const answers: string[] = [];
    await play(h, "read", answers);
    await play(h, "check", answers);
    expect(externalMergeWakes(h, since)).toEqual({ queued: [], told: [] });
    expect(answers[0]).toContain("#7 was merged on GitHub by the app");
    expect(h.tasks.get(h.taskId)?.status).toBe("active");
  });

  // Formal verification, bounded: every order of three later events after
  // each kind of merge, run on the real supervisor. The expected wakes come
  // from the case alone: the app's merge woke the crewmate once already, and
  // a merge made where the project lives is told once, at the first read.
  const orders: Event[][] = EVENTS.flatMap((a) =>
    EVENTS.flatMap((b) => EVENTS.map((c) => [a, b, c])),
  );

  it.each(orders)(
    "after the app's continuing merge, %s, %s, %s: no external-merge wake and no ask for a merge card",
    async (...order) => {
      const h = await continuingMerge();
      const since = h.crewmate.promptCalls.length;
      const answers: string[] = [];
      for (const event of order) await play(h, event, answers);
      expect(externalMergeWakes(h, since)).toEqual({ queued: [], told: [] });
      for (const words of [...h.crewmate.promptCalls.slice(since), ...answers])
        expect(words).not.toContain(ASKS_FOR_MERGE_CARD);
      expect(
        h.crewmate.promptCalls.filter((call) => call.includes(MERGE_CONTINUED_LEAD)),
      ).toHaveLength(1);
    },
  );

  it.each(orders)(
    "after a merge made where the project lives, %s, %s, %s: one external-merge wake once a read comes",
    async (...order) => {
      const h = await mergedByHand();
      const since = h.crewmate.promptCalls.length;
      const answers: string[] = [];
      for (const event of order) await play(h, event, answers);
      const expected = order.includes("read") ? 1 : 0;
      const wakes = externalMergeWakes(h, since);
      expect(wakes.queued).toHaveLength(expected);
      expect(wakes.told).toHaveLength(expected);
      for (const words of answers) expect(words).toContain("outside the app");
    },
  );
});
