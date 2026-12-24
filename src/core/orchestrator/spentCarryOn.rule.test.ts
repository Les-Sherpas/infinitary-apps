/**
 * The two rules a spent allowance's carry-on makes (INF-17071's approved plan
 * for #657; docs/inbox.md, "A lane on a withheld account"):
 *
 *   `unstick` move, given no provider's refusal, takes a started task only
 *   while a spent allowance holds its lane or the lane itself is held after a
 *   crash; any other started task is refused and nothing of it changes.
 *
 *   The model a spent allowance's wake names for a task is the model `unstick`
 *   move then carries it on with, on the task's own level and never below it;
 *   when the wake names none, the move changes nothing.
 *
 * A bounded check: every mix of what holds the lane (nothing, a spent
 * account, one spent model of it, a signed-out account), a crash hold or
 * none, another account with room or none, and room or none at each of the
 * two other models of the level, with a lower level always open, runs on the
 * real supervisor, router and wake. The expected answer comes from the mix,
 * never from the code. A lane the provider kept refusing rests on
 * crewTurns.stuck.test.ts.
 */
import { offeringKey } from "@shared/modelSlots";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  type FakeCrewmate,
  fakeCrewTimersEachTest,
  tick,
} from "../../../tests/helpers/crewHarness";
import { grok, slotsOf, sol, sonnet } from "../../../tests/helpers/levelPool";
import { startedOnGrok } from "../../../tests/helpers/startedOnGrok";
import type { AccountServeability } from "./idleAccountHolds";

fakeCrewTimersEachTest();

const HOLDS = ["none", "spent-account", "spent-model", "signed-out"] as const;
const BOTH = [false, true] as const;
const MIXES = HOLDS.flatMap((hold) =>
  BOTH.flatMap((crashed) =>
    BOTH.flatMap((otherAccount) =>
      BOTH.flatMap((solRoom) =>
        BOTH.map((sonnetRoom) => ({ hold, crashed, otherAccount, solRoom, sonnetRoom })),
      ),
    ),
  ),
);
type Mix = (typeof MIXES)[number];

const RESET_AWAY = 7 * 24 * 60 * 60 * 1000;

async function held(mix: Mix) {
  let begun: number | undefined;
  const serveability: AccountServeability = {
    cutOff: (accountId) => {
      if (begun === undefined || accountId !== "acct-grok") return undefined;
      if (mix.hold === "spent-account")
        return { class: "no_headroom", since: begun, resetsAt: begun + RESET_AWAY };
      return mix.hold === "signed-out" ? { class: "signed_out", since: begun } : undefined;
    },
    modelHeld: (accountId, model) =>
      begun !== undefined &&
      mix.hold === "spent-model" &&
      accountId === "acct-grok" &&
      model === grok.id
        ? { since: begun, resetsAt: begun + RESET_AWAY }
        : undefined,
    providerName: () => "Grok",
  };
  const h = await startedOnGrok({
    serveability,
    ...(mix.otherAccount ? { runOutTarget: () => "acct-grok-2" } : {}),
  });
  await endTurn(h.opened[0] as FakeCrewmate, h.taskId, "Started on the meter.");
  // The hold comes before the reading that shows it, so Grok's own still shows room.
  h.left.set(offeringKey(grok), 90);
  h.left.set(offeringKey(sol), mix.solRoom ? 60 : 0);
  h.left.set(offeringKey(sonnet), mix.sonnetRoom ? 40 : 0);
  if (mix.crashed) {
    const row = h.inbox.enqueue(h.taskId, "Run the release checklist.");
    for (let end = 0; end < 2; end += 1) {
      h.inbox.markDelivered([row]);
      h.inbox.releaseCut([row], { unexpected: true });
    }
  }
  begun = Date.now();
  return h;
}

type Held = Awaited<ReturnType<typeof held>>;

async function wakeNamed(h: Held): Promise<string | undefined> {
  h.supervisor.watch.reconcileIdle(Date.now());
  await tick();
  await tick();
  const facts = h.opWakes.map((sent) => sent.wake.facts);
  const told = facts.filter((fact) => fact.kind === "provider-cut-off");
  expect(told).toHaveLength(1);
  const [fact] = told;
  if (fact?.kind !== "provider-cut-off") throw new Error("No wake for the spent allowance.");
  expect(fact.tasks).toEqual([
    expect.objectContaining({ id: h.taskId, key: h.tasks.get(h.taskId)?.key, level: "high" }),
  ]);
  return fact.tasks[0]?.moveTo;
}

const placeOf = (h: Held) => {
  const record = h.tasks.get(h.taskId);
  return { model: record?.model, accountId: record?.accountId };
};

describe("unstick move and a spent allowance's wake, over every mix of holds and room", () => {
  it.each(MIXES)(
    "$hold, crashed $crashed, other account $otherAccount, room $solRoom $sonnetRoom",
    async (mix) => {
      const h = await held(mix);
      const spent = mix.hold === "spent-account" || mix.hold === "spent-model";
      const before = placeOf(h);
      const named = spent ? await wakeNamed(h) : undefined;

      const answer = await h.supervisor.turns.unstick(h.taskId, "move");
      await tick();

      if (!spent) {
        expect(answer.ok).toBe(mix.crashed);
        if (mix.crashed) return;
        expect(answer.text).toContain("held by a spent allowance, which this one is not");
        expect(placeOf(h)).toEqual(before);
        return;
      }
      const room = mix.otherAccount || mix.solRoom || mix.sonnetRoom;
      expect(named !== undefined).toBe(room);
      expect(answer.ok).toBe(room);
      if (!room) {
        expect(placeOf(h)).toEqual(before);
        return;
      }
      await vi.waitFor(() => expect(placeOf(h)).not.toEqual(before));
      const after = placeOf(h);
      const moved = [grok, sol, sonnet].find((model) => offeringKey(model) === after.model);
      expect(moved && slotsOf(moved)).toEqual(["high"]);
      if (mix.otherAccount) {
        expect(after).toEqual({ model: offeringKey(grok), accountId: "acct-grok-2" });
        expect(named).toBe(`${h.supervisor.turns.modelName(grok)} on another account`);
      } else {
        expect(moved).not.toBe(grok);
        expect(named).toBe(moved && h.supervisor.turns.modelName(moved));
      }
    },
  );
});
