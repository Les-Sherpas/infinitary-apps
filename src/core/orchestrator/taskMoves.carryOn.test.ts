/**
 * The carry-on move (INF-17071's approved plan for #657, part carry-on-move):
 * started work whose allowance ran out carries on at its own level where it
 * runs - on another account serving its model with room first, else on the
 * model its own shape routes to now - and waits, saying when its allowance
 * resets, when only a lower level has room. Each case drives the
 * supervisor's own door (`TaskMoves.requestMove`) over the real router.
 */
import type { ModelSession, SessionSpec } from "@core/session/session";
import { offeringKey } from "@shared/modelSlots";
import { resetWhen } from "@shared/modelWhy";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
} from "../../../tests/helpers/crewHarness";
import { grok, levelPoolRouter, mini, sol, sonnet } from "../../../tests/helpers/levelPool";
import { formatServedLocalTime } from "../prompts/timeZone";
import type { AccountServeability } from "./idleAccountHolds";

fakeCrewTimersEachTest();

const DAY = 24 * 60 * 60 * 1000;

/** The newest routing row's model and reasons for the task. */
function newestRouting(h: ReturnType<typeof setup>, taskId: string) {
  const row = h.db
    .prepare(
      "SELECT provider, model, served, reasons_json FROM decisions WHERE kind = 'routing' AND task_id = ? ORDER BY id DESC LIMIT 1",
    )
    .get(taskId) as { provider: string; model: string; served: string; reasons_json: string };
  return {
    model: `${row.provider}/${row.model}`,
    served: row.served,
    reasons: JSON.parse(row.reasons_json) as string[],
  };
}

/**
 * A Hard task started on Grok, the pool's roomiest Hard model, on the Grok
 * account `acct-grok`; every crewmate the host opens answers on the model
 * its spec asked for and is kept in `opened`.
 */
async function startedOnGrok(
  extras: {
    serveability?: AccountServeability;
    runOutTarget?: (
      taskId: string,
      provider: string,
      from: string,
      model: string,
    ) => string | undefined;
    allowsTask?: (accountId: string, taskId: string) => boolean;
  } = {},
) {
  const left = new Map([
    [offeringKey(grok), 90],
    [offeringKey(sol), 60],
    [offeringKey(sonnet), 40],
    [offeringKey(mini), 90],
  ]);
  const opened: FakeCrewmate[] = [];
  const opens: SessionSpec[] = [];
  const open = vi.fn(async (spec: SessionSpec) => {
    opens.push(spec);
    const crewmate = fakeCrewmate({
      model: spec.model ?? grok,
      sessionId: `s-${opened.length + 1}`,
      resume: { backend: "pi", sessionFile: `/tmp/s-${opened.length + 1}.jsonl` },
    });
    opened.push(crewmate);
    return crewmate as ModelSession;
  });
  const h = setup(fakeCrewmate(), {
    realRouter: (db) => levelPoolRouter(db, left),
    open,
    accounts: {
      selectForSpawn: (_taskId, provider) =>
        provider === grok.provider ? "acct-grok" : `acct-${provider}`,
      reselectForResume: (_taskId, accountId) => ({
        ...(accountId ? { accountId } : {}),
        changed: false,
      }),
      labelOf: (accountId) => accountId,
      ...(extras.runOutTarget ? { runOutTarget: extras.runOutTarget } : {}),
      ...(extras.allowsTask ? { allowsTask: extras.allowsTask } : {}),
    },
    ...(extras.serveability ? { serveability: extras.serveability } : {}),
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Build the meter",
    intent: intentOf("build the meter"),
    shape: { intelligence: "high" },
  });
  await vi.waitFor(() => expect(opened[0]?.promptCalls).toHaveLength(1));
  expect(h.tasks.get(taskId)?.model).toBe(offeringKey(grok));
  return { ...h, taskId, left, opened, opens };
}

describe("a carry-on move", () => {
  // Plan: "otherwise route the task's own shape where it runs, shape unchanged".
  it("moves a task whose provider ran out to another provider's model at its level, keeping its work and shape", async () => {
    const h = await startedOnGrok();
    await endTurn(h.opened[0] as FakeCrewmate, h.taskId, "Started on the meter.");
    const before = h.tasks.get(h.taskId);
    h.left.set(offeringKey(grok), 0);

    const answer = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      carryOn: true,
    });

    expect(answer.ok).toBe(true);
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.model).toBe(offeringKey(sol)));
    await vi.waitFor(() => expect(h.opens).toHaveLength(2));
    const after = h.tasks.get(h.taskId);
    expect(after).toMatchObject({
      status: "active",
      branch: before?.branch,
      worktreeDir: before?.worktreeDir,
    });
    expect(after?.shape?.level_ask).toBeUndefined();
    expect(after?.shape?.override_model_id).toBeUndefined();
    expect(after?.shape?.premium_ask).toBeUndefined();
    expect(h.opens[1]?.model).toEqual(sol);
    const routed = newestRouting(h, h.taskId);
    expect(routed).toMatchObject({ model: offeringKey(sol), served: "high" });
    expect(routed.reasons).toContain("moved by the first mate to carry on at its level");
  });

  // Plan: "refuse in words when the served level is below the level its newest routing row served, naming the reset".
  it("waits when only a lower level has room, naming when the allowance resets, and changes nothing", async () => {
    const resetsAt = Date.now() + 7 * DAY;
    const h = await startedOnGrok({
      serveability: {
        cutOff: (accountId) =>
          accountId === "acct-grok"
            ? { class: "no_headroom", since: Date.now(), resetsAt }
            : undefined,
        providerName: () => "xAI",
      },
    });
    await endTurn(h.opened[0] as FakeCrewmate, h.taskId, "Started on the meter.");
    for (const model of [grok, sol, sonnet]) h.left.set(offeringKey(model), 0);
    const before = h.tasks.get(h.taskId);
    const rows = newestRouting(h, h.taskId);

    const answer = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      carryOn: true,
    });

    expect(answer).toEqual({
      ok: false,
      text: `No model for high work can take ${before?.key} "Build the meter" now, so it stays where it runs and its allowance resets at ${formatServedLocalTime(resetsAt)}.`,
    });
    expect(h.tasks.get(h.taskId)).toMatchObject({ model: offeringKey(grok), shape: before?.shape });
    expect(newestRouting(h, h.taskId)).toEqual(rows);
    expect(h.opens).toHaveLength(1);
  });

  // Review INF-17099 (carry-on-refusal-shown): a waiting carry-on refused at the turn's end
  // writes its Activity line as a fact, worded in the reader's language.
  it("refused at the turn's end, names the level and the reset in a line worded where it is shown", async () => {
    const resetsAt = Date.now() + 7 * DAY;
    const h = await startedOnGrok({
      serveability: {
        cutOff: (accountId) =>
          accountId === "acct-grok"
            ? { class: "no_headroom", since: Date.now(), resetsAt }
            : undefined,
        providerName: () => "xAI",
      },
    });
    h.left.set(offeringKey(grok), 0);
    const answer = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      carryOn: true,
    });
    expect(answer.ok).toBe(true);
    for (const model of [sol, sonnet]) h.left.set(offeringKey(model), 0);
    const key = h.tasks.get(h.taskId)?.key;

    h.opened[0]?.finishPrompt();

    await vi.waitFor(() =>
      expect(h.events).toContainEqual({
        type: "firstmate_note",
        taskId: h.taskId,
        text: `No model for high work can take ${key} "Build the meter" now, so it stays where it runs and its allowance resets at ${formatServedLocalTime(resetsAt)}.`,
        said: {
          m: "crewmateCarryOnWaitsReset",
          a: {
            level: { m: "uiSlotHigh" },
            task: `${key} "Build the meter"`,
            time: resetWhen(resetsAt, Date.now()),
          },
        },
      }),
    );
    // Review INF-17099 (carry-on-reset-day): a reset days away names its day, not only its time.
    const note = h.events.find((event) => event.type === "firstmate_note" && event.said);
    const fill = note?.type === "firstmate_note" ? note.said?.a?.time : undefined;
    expect(fill).toMatch(/, \d\d:\d\d$/);
    expect(h.tasks.get(h.taskId)?.model).toBe(offeringKey(grok));
  });

  // Plan: "when another account serves the task's model with room (AccountSelector.runOutTarget), switch the account".
  it("switches to another account serving the same model with room before routing anywhere else", async () => {
    const asked: string[][] = [];
    const h = await startedOnGrok({
      runOutTarget: (taskId, provider, from, model) => {
        asked.push([taskId, provider, from, model]);
        return "acct-grok-2";
      },
    });
    await endTurn(h.opened[0] as FakeCrewmate, h.taskId, "Started on the meter.");
    h.left.set(offeringKey(grok), 0);
    const rows = newestRouting(h, h.taskId);
    const conversation = h.tasks.get(h.taskId)?.sessionFile;
    expect(conversation).toBeTruthy();

    const answer = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      carryOn: true,
    });

    expect(answer.ok).toBe(true);
    expect(asked).toEqual([[h.taskId, grok.provider, "acct-grok", grok.id]]);
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.accountId).toBe("acct-grok-2"));
    await vi.waitFor(() => expect(h.opens).toHaveLength(2));
    expect(h.tasks.get(h.taskId)?.model).toBe(offeringKey(grok));
    expect(h.opens[1]).toMatchObject({ model: grok, binding: { accountId: "acct-grok-2" } });
    expect(h.specs.at(-1)).toMatchObject({ model: grok, resumeToken: conversation });
    expect(newestRouting(h, h.taskId)).toEqual(rows);
    // The switch is the asker's, named without a provider (review INF-17099).
    const key = h.tasks.get(h.taskId)?.key;
    expect(h.tasks.timeline(h.taskId).map((event) => [event.actor, event.text])).toContainEqual([
      "firstmate",
      `${key} "Build the meter" moved to acct-grok-2; it keeps its conversation.`,
    ]);
  });

  // docs/inbox.md: a move asked for this task answers a crash hold; an account switch the host made keeps it.
  it("answers a crash hold when its account way switches, as any move asked for the task does", async () => {
    const h = await startedOnGrok({ runOutTarget: () => "acct-grok-2" });
    await endTurn(h.opened[0] as FakeCrewmate, h.taskId, "Started on the meter.");
    const held = h.inbox.enqueue(h.taskId, "Run the release checklist.");
    for (let end = 0; end < 2; end += 1) {
      h.inbox.markDelivered([held]);
      h.inbox.releaseCut([held], { unexpected: true });
    }
    expect(h.inbox.stuck(h.taskId)).toMatchObject({ crashes: 2 });

    const answer = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      carryOn: true,
    });

    expect(answer.ok).toBe(true);
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.accountId).toBe("acct-grok-2"));
    expect(h.inbox.stuck(h.taskId)).toBeUndefined();
  });

  // Plan: the account way comes first at the turn's end too, and the switch waits on the record, so a quit keeps it.
  it("asked while the turn runs with another account there, waits on the record and switches the account once the turn ends", async () => {
    const h = await startedOnGrok({ runOutTarget: () => "acct-grok-2" });
    h.left.set(offeringKey(grok), 0);
    const rows = newestRouting(h, h.taskId);

    const answer = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      carryOn: true,
    });

    expect(answer.ok).toBe(true);
    expect(h.tasks.get(h.taskId)?.shape?.model_switch).toMatchObject({
      by: "firstmate",
      carryOn: true,
    });
    expect(h.tasks.get(h.taskId)?.accountId).toBe("acct-grok");
    h.opened[0]?.finishPrompt();
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.accountId).toBe("acct-grok-2"));
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.shape?.model_switch).toBeUndefined());
    expect(h.tasks.get(h.taskId)?.model).toBe(offeringKey(grok));
    expect(h.opens[1]).toMatchObject({ model: grok, binding: { accountId: "acct-grok-2" } });
    expect(newestRouting(h, h.taskId)).toEqual(rows);
  });

  // Review INF-17099: a switch refused at the turn's end routes the task's own shape instead of waiting.
  it("routes at its level once the turn ends when the account switch there is refused", async () => {
    const h = await startedOnGrok({
      runOutTarget: () => "acct-grok-2",
      allowsTask: (accountId) => accountId !== "acct-grok-2",
    });
    h.left.set(offeringKey(grok), 0);

    const answer = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      carryOn: true,
    });

    expect(answer.ok).toBe(true);
    h.opened[0]?.finishPrompt();
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.model).toBe(offeringKey(sol)));
    expect(h.tasks.get(h.taskId)?.accountId).not.toBe("acct-grok-2");
    expect(newestRouting(h, h.taskId).reasons).toContain(
      "moved by the first mate to carry on at its level",
    );
  });

  // A carry-on asked mid-turn waits on the record and runs by the same rule at the turn's end.
  it("asked while the turn runs, waits on the record and carries on at its level once the turn ends", async () => {
    const h = await startedOnGrok();
    h.left.set(offeringKey(grok), 0);
    h.left.set(offeringKey(mini), 95);

    const answer = await h.supervisor.moves.requestMove(h.taskId, {
      by: "firstmate",
      carryOn: true,
    });

    expect(answer.ok).toBe(true);
    expect(h.tasks.get(h.taskId)?.shape?.model_switch).toMatchObject({
      by: "firstmate",
      carryOn: true,
    });
    h.left.set(offeringKey(sol), 0);
    h.left.set(offeringKey(sonnet), 30);
    h.opened[0]?.finishPrompt();
    await vi.waitFor(() => expect(h.tasks.get(h.taskId)?.model).toBe(offeringKey(sonnet)));
    const routed = newestRouting(h, h.taskId);
    expect(routed).toMatchObject({ served: "high" });
    expect(routed.reasons).toContain("moved by the first mate to carry on at its level");
    expect(h.tasks.get(h.taskId)?.shape?.model_switch).toBeUndefined();
  });
});
