/**
 * Outside request #1523: after a task's model was switched, a reporter's
 * permission questions came again. A conversation that replaces a task's
 * earlier one is served, after the brief its first turn read, the task's
 * Already allowed list and policies as they stand when that turn is composed
 * (docs/delivery-rigor.md, "What the captain already allowed"): a yes the old
 * conversation heard mid-task is served again, and a yes taken back is not.
 */
import { NOTHING_ALREADY_ALLOWED } from "@shared/captainAllowances";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";

fakeCrewTimersEachTest();

const CLAUDE_ID = "0f3a2c1e-5b6d-4e7f-8a9b-0c1d2e3f4a5b";
const OPUS = { provider: CLAUDE_PROVIDER_ID, id: "claude-opus-5-5" };
const SONNET = { provider: CLAUDE_PROVIDER_ID, id: "claude-sonnet-5-5" };
const CODEX = { provider: "openai-codex", id: "gpt-6.1-sol" };
const GOAL = "Change the meter's export so old readers still open it.";
const COVERS = "run the meter's live check against the staging database, for the rest of this task";
const STANDING = "What the captain already allowed and your task's policies, as they stand now";
const YES = {
  words: 'You chose "Allow for this task" on "May I use the staging database?"',
  covers: COVERS,
  card: "card-staging-consent",
};

/**
 * A task started on Claude, with the captain's yes recorded `when` (before
 * its brief, or mid-task and heard by its conversation), optionally taken
 * back before the move, then moved to `to`; the new conversation's first
 * prompt, cut at the brief's end.
 */
async function restarted(
  to: { provider: string; id: string },
  toResume: object,
  options: { when: "before-brief" | "mid-task"; takeBack?: true },
) {
  const crewmate = fakeCrewmate({
    model: OPUS,
    sessionId: CLAUDE_ID,
    resume: { backend: "claude", sessionId: CLAUDE_ID },
  });
  const moved = fakeCrewmate({ model: to, ...toResume });
  const h = setup(crewmate, {
    routedModel: OPUS,
    crewmates: [moved],
    alsoServes: ["claude"],
    bind: async (accountId, provider) =>
      provider === "openai-codex"
        ? { backend: "pi", runtime: {} as never, ...(accountId ? { accountId } : {}) }
        : { backend: "claude", accountId: accountId ?? "acct_claude" },
    movePick: (shape) => (shape.override_model_id === `${to.provider}/${to.id}` ? to : undefined),
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Keep the meter's file format",
    intent: intentOf(GOAL),
  });
  if (options.when === "before-brief")
    h.tasks.delivery.recordAllowance(taskId, { ...YES, at: Date.now() });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  if (options.when === "mid-task") {
    h.tasks.delivery.recordAllowance(taskId, { ...YES, at: Date.now() });
    h.supervisor.overrides.allowedNoticed(taskId);
    await tick();
  }
  if (options.takeBack) {
    const taken = h.tasks.delivery.withdrawAllowance(taskId, YES.card);
    h.supervisor.overrides.allowedNoticed(taskId, taken);
    await tick();
  }
  await endTurn(crewmate, taskId, "I compared both approaches. Should I take approach B?");
  const heard = [...crewmate.promptCalls, ...crewmate.steers.map((steer) => steer.text)].join("\n");
  await h.supervisor.moves.requestMove(taskId, {
    by: "firstmate",
    model: `${to.provider}/${to.id}`,
  });
  await vi.waitFor(() => expect(h.sessionSpecs).toHaveLength(2));
  await h.supervisor.steer.steerCrewmate(taskId, "yes");
  await vi.waitFor(() => expect(moved.promptCalls.length).toBeGreaterThan(0));
  const first = moved.promptCalls[0] ?? "";
  const briefAt = first.indexOf(GOAL);
  expect(briefAt).toBeGreaterThan(-1);
  const standingAt = first.indexOf(STANDING, briefAt);
  return {
    heard,
    first,
    brief: first.slice(briefAt, standingAt === -1 ? undefined : standingAt),
    standing: standingAt === -1 ? "" : first.slice(standingAt),
  };
}

describe("#1523: a restarted crewmate conversation reads the task's current yeses", () => {
  it("serves a yes heard mid-task on the first turn after a move to a Pi model", async () => {
    const { heard, first, brief, standing } = await restarted(
      CODEX,
      { sessionId: "s-moved", resume: { backend: "pi", sessionFile: "/tmp/s-moved.jsonl" } },
      { when: "mid-task" },
    );
    expect(heard).toContain(COVERS);
    expect(first).toContain("your task moved to");
    // The brief its first turn read had no yes; the current list after it does.
    expect(brief).not.toContain(COVERS);
    expect(standing).toContain(COVERS);
    expect(standing).toContain('Current task policies: {"delivery":');
  });

  it("serves a yes heard mid-task on the first turn after a prompt renewal", async () => {
    const renewed = "1a2b3c4d-0000-4000-8000-000000000001";
    const { heard, first, standing } = await restarted(
      SONNET,
      {
        sessionId: renewed,
        resume: { backend: "claude", sessionId: renewed },
        renewal: { from: CLAUDE_ID, changed: ["prompt"] },
      },
      { when: "mid-task" },
    );
    expect(heard).toContain(COVERS);
    expect(first).toContain("the instructions and tools you started this task under changed");
    expect(standing).toContain(COVERS);
  });

  it("does not serve a yes taken back before the move as allowed, though the brief carried it", async () => {
    const { brief, standing } = await restarted(
      CODEX,
      { sessionId: "s-moved", resume: { backend: "pi", sessionFile: "/tmp/s-moved.jsonl" } },
      { when: "before-brief", takeBack: true },
    );
    // The brief as first received still holds the yes; what stands now follows it.
    expect(brief).toContain(COVERS);
    expect(standing).toContain(NOTHING_ALREADY_ALLOWED);
    expect(standing).not.toContain(COVERS);
  });
});
