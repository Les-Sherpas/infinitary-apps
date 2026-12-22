import { describe, expect, it } from "vitest";
import { fakeCrewmate, fakeCrewTimersEachTest, setup } from "../../../tests/helpers/crewHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { TaskGate, TaskRecord } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { taskHolds } from "../tasks/taskHolds";
import { gateOwnerWords } from "./gateOwner";
import { gateHoldWords } from "./settleService";

/**
 * The rule (INF-15889's plan, part refusal-ways, and INF-16161): for every
 * live task and every gate it can carry, the owner a close refusal names is
 * the one that really ends the wait - the captain for a parked decision or
 * a crewmate's wait on them, the app for a time, an outside event its rule
 * watches, an app update, a running job's check-back or an allowance reset
 * on open work, and no one for an allowance reset on started work, since
 * only open work's start sweep ends one (docs/task-graph.md, "Gates on
 * active rows").
 * The approved hold-owner plan extends this to readiness, explicit Start,
 * crew status, next move and merge. A matching check-back holds close but
 * never merge; a card waiting for that merge never holds it either.
 * Bound: two live statuses, thirteen gate shapes and both captain-wait states.
 */

const UNTIL = Date.UTC(2026, 11, 20, 23, 0);

type Shape = {
  name: string;
  gate: TaskGate | null;
  checkBack?: true;
  ends: "captain" | "app" | "allowance" | "none";
};

/** Each gate as the writer named beside it sets it. */
const SHAPES: Shape[] = [
  { name: "no gate", gate: null, ends: "none" },
  // `IdleLadder.syncCaptainGate` and a parked decision.
  { name: "a parked decision", gate: { kind: "captain", ref: "card-meter-park" }, ends: "captain" },
  { name: "an unnamed captain gate", gate: { kind: "captain" }, ends: "captain" },
  { name: "the merge story", gate: { kind: "captain", ref: "card-meter-story" }, ends: "captain" },
  {
    name: "a later continuation",
    gate: { kind: "at-time", until: UNTIL + 3600000 },
    checkBack: true,
    ends: "app",
  },
  {
    name: "a picture-capable model",
    gate: { kind: "quota-reset", ref: "bucket:high", cause: "pictures" },
    ends: "allowance",
  },
  // `TaskService.turns.hold` on started work, `start_after` at_time on open work.
  {
    name: "a timed hold",
    gate: { kind: "at-time", until: UNTIL, reason: "the nightly run" },
    ends: "app",
  },
  // `HoldRules.watchStart`, a wait with no time that its rule's event ends.
  {
    name: "an outside event",
    gate: { kind: "at-time", reason: "the deploy run", ref: "rule-deploy-run" },
    ends: "app",
  },
  // `HoldRules` through `TaskService.turns.hold`, a hold an app update ends sooner.
  {
    name: "an app update",
    gate: { kind: "at-time", until: UNTIL, update: { device: "mac-studio", version: "0.8.21" } },
    ends: "app",
  },
  // A report's check-back on a running job.
  { name: "a check-back", gate: { kind: "at-time", until: UNTIL }, checkBack: true, ends: "app" },
  // `reasoningWaitGate`, a level's allowance.
  {
    name: "a level's allowance",
    gate: { kind: "quota-reset", ref: "bucket:high" },
    ends: "allowance",
  },
  // A level with no model placed (`ReasoningHolds.holdForReasoning`).
  {
    name: "an empty level",
    gate: { kind: "quota-reset", ref: "bucket:premium", cause: "empty" },
    ends: "allowance",
  },
  // `start_after` when_quota_resets naming a provider.
  {
    name: "a provider's allowance",
    gate: { kind: "quota-reset", ref: "openai-codex" },
    ends: "allowance",
  },
];

const STATUSES = ["open", "active"] as const;

type Case = { status: (typeof STATUSES)[number]; shape: Shape; captainWait: boolean };

function everyCase(): Case[] {
  return STATUSES.flatMap((status) =>
    SHAPES.flatMap((shape) => [false, true].map((captainWait) => ({ status, shape, captainWait }))),
  );
}

/** The owner the rule names, worked out from the case. */
function expectedOwner({ status, shape, captainWait }: Case): "captain" | "other" | undefined {
  if (captainWait || shape.ends === "captain") return "captain";
  if (shape.ends === "app") return "other";
  if (shape.ends === "allowance") return status === "open" ? "other" : undefined;
  return undefined;
}

function recordOf({
  status,
  shape,
  captainWait,
}: Case): Pick<TaskRecord, "gate" | "status" | "delivery"> {
  return {
    status,
    gate: shape.gate,
    delivery: {
      mode: "direct-pr",
      ...(shape.checkBack
        ? { checkBack: { at: UNTIL - 3_600_000, until: UNTIL, waitingFor: "the nightly build" } }
        : {}),
      ...(captainWait
        ? { captainWait: { at: UNTIL - 7_200_000, reason: "which meter vendor to keep" } }
        : {}),
    },
  };
}

fakeCrewTimersEachTest();

describe("the task hold owner across readers", () => {
  it("names each live gate, leaves started work free of allowance gates and passes the calls it offers", () => {
    const { tasks, supervisor } = setup(fakeCrewmate());
    const cases = everyCase();
    expect(cases).toHaveLength(52);
    const passed = new Set(["card-meter-story"]);
    for (const [index, c] of cases.entries()) {
      const { status, shape, captainWait } = c;
      const id = `meter-${index}`;
      const label = `${status}, ${shape.name}, captain wait ${captainWait}`;
      const open = status === "open";
      seedTask(tasks, { id, title: "Check the meter reading", status: open ? "queued" : "idle" });
      tasks.placement.setGate(id, shape.gate);
      seedDelivery(tasks, id, recordOf(c).delivery ?? {});
      const record = tasks.get(id);
      if (!record) throw new Error(label);
      const held =
        shape.ends === "app" || shape.ends === "captain" || (shape.ends === "allowance" && open);
      const merge = held && shape.name !== "a check-back" && shape.name !== "the merge story";
      expect(gateOwnerWords(record)?.owner, label).toBe(expectedOwner(c));
      expect(Boolean(gateHoldWords(record, passed)), label).toBe(merge);
      expect(tasks.graph.flagsOf(record).held, label).toBe(held);
      expect(
        tasks.graph.listReady().some((row) => row.id === id),
        label,
      ).toBe(open && !held);
      expect(Boolean(taskHolds(record, "move", { onStack: () => true }).gate), label).toBe(held);
      const line = supervisor.facts.crewStatus(id)[0]?.gate;
      if (!open) expect(line, label).toBeUndefined();
      else if (!held) expect(line, label).toContain("Waiting for a computer to start it");
      else {
        expect(line, label).toBeDefined();
        expect(line, label).not.toContain("Waiting for a computer to start it");
      }
      const start = taskHolds(record, "start");
      expect(Boolean(start.gate), label).toBe(held);
      if (open) {
        expect(
          start.holds.flatMap((h) => h.calls),
          label,
        ).toEqual(held ? ["start_now"] : []);
        expect(supervisor.hostOps.startRefusal(record, "tool"), label).toBeUndefined();
      }
      for (const action of ["close", "merge"] as const) {
        const result = taskHolds(record, action, { passed });
        expect(result.holds.length, label).toBe(
          Number(captainWait) + Number(action === "merge" ? merge : held),
        );
        for (const hold of result.holds) {
          const decision = hold.reason === "captain-wait" || shape.ends === "captain";
          expect(hold.endedBy, label).toBe(decision ? "captain" : "outside");
          for (const call of hold.calls) {
            if (call === "steer_crewmate") {
              expect(tasks.turns.clearDeclaration(id), label).toBe(true);
            } else if (call === "override.waits" || call === "override.decisions") {
              tasks.delivery.recordPermissionRecords(id, {
                override: {
                  holds: [call === "override.waits" ? "waits" : "decisions"],
                  words: "Go ahead",
                  until: "task",
                  at: UNTIL,
                },
              });
            } else throw new Error(`Unexpected ${call} for ${action}`);
            const changed = tasks.get(id);
            if (!changed) throw new Error(label);
            tasks.placement.setGate(id, shape.gate);
            seedDelivery(tasks, id, { ...record.delivery, override: undefined });
            expect(
              taskHolds(changed, action, { passed }).holds.some(
                (next) => next.reason === hold.reason,
              ),
              `${label}, ${call}`,
            ).toBe(false);
          }
        }
      }
    }
  });
});
