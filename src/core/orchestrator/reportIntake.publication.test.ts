/**
 * The branch a builder's publication start is judged against, as the report
 * intake takes it in (docs/delivery-rigor.md, "Visible validation effects").
 * INF-11899's part E, approved by the captain: an approved prerequisite
 * publication is tied to the project and branch the version is published
 * from. INF-10458 moved its working copy to a narrower branch than the one
 * its record names, and its approvals name that narrower branch, so the
 * intake reads the branch the working copy has checked out.
 */

import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { effectsAwaitingClearance } from "../tasks/liveValidation";
import { seedProject } from "../workspace/seedProject";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// The task's working copy, a real git folder on the branch named, so the
// intake reads the checked-out branch with git as it does on this computer.
function checkOut(dir: string | undefined, branch: string): void {
  if (!dir) throw new Error("the task has no working copy");
  execFileSync("git", ["init", "--quiet", "--initial-branch", branch, dir]);
}

fakeCrewTimersEachTest();

const FIRST = "4365027177a119085e76c23eafed3da2dc70430f";
const SECOND = "14bad1988fae5a2f2a78b7cb3d0fdd12cde9b7e8";
const NARROW = "inf/meter-count-narrow";

async function approvedOnNarrowBranch() {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
  seedProject(h.db, {
    id: "meter",
    name: "meter",
    path: scratchDir("infinitary-meter-"),
    origin: "https://github.com/octo/meter.git",
    delivery: "queue-pr",
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Correct the meter",
    intent: intentOf("make the meter count every press"),
    repoId: "meter",
  });
  await tick();
  const spec = h.specs.at(-1);
  if (!spec?.onReport) throw new Error("the crewmate's tools are not bound");
  vi.mocked(h.workspace.taskWorkStatus).mockResolvedValue({ dirty: false, unlandedCommits: 1 });
  const task = h.tasks.get(taskId);
  if (!task?.branch || task.branch === NARROW) throw new Error("the task's own branch is missing");
  const scenario = {
    id: "count-press",
    source: "make the meter count every press",
    importance: "required" as const,
    action: "Run the meter journey on the published branch",
    expected: "The meter reads 8 after eight presses",
    adverse: "A missed press reads 7",
    environment: "The project's hosted runner",
    signal: "The journey's count",
    boundary: "Actual forge publication",
  };
  const clear = (head: string) => {
    const effects = ["publish-narrow"];
    h.tasks.delivery.recordLiveValidation(
      taskId,
      {
        kind: "review",
        head,
        revision: 0,
        code: "clear",
        coverage: "complete",
        coverageReason: "The publication is the journey's boundary.",
        effects,
        omitted: [],
        verdict: "inconclusive",
        reason: "Read the whole change at this version.",
      },
      {
        head,
        reviewer: "reviewer",
        assignment: { head, revision: 0, scenarioRevision: 1, effects },
      },
    );
  };
  const narrow = { repoId: "meter", branch: NARROW };
  h.tasks.delivery.recordLiveValidation(
    taskId,
    { kind: "plan", previousRevision: 0, reason: "The journey runs there.", scenarios: [scenario] },
    { head: FIRST },
  );
  h.tasks.delivery.recordLiveValidation(
    taskId,
    {
      kind: "request",
      request: {
        kind: "effect",
        id: "publish-narrow",
        head: FIRST,
        scenario: scenario.id,
        action: "Publish the narrow branch so its journey runs",
        destination: "The project's repository, the narrow branch",
        audience: "People who can read the repository",
        visibility: "others",
        persistent: true,
        purpose: "Run the meter journey on the exact source",
        lastingEffects: "The branch becomes visible and its checks start",
        cleanup: "The branch is retired with the change",
        access: "The app's sign-in where the project lives",
        preChange: false,
        prerequisitePublication: true,
        publication: narrow,
      },
    },
    { head: FIRST, publication: narrow },
  );
  clear(FIRST);
  h.tasks.delivery.recordLiveValidation(
    taskId,
    { kind: "decision", request: "publish-narrow", card: "publish-card", action: "publish" },
    { head: FIRST, decision: { offer: "shown" } },
  );
  h.tasks.delivery.decideLiveValidation(taskId, {
    card: "publish-card",
    offer: "shown",
    action: "publish",
    label: "Publish the branch",
    head: FIRST,
  });
  for (const state of ["started", "succeeded"] as const)
    h.tasks.delivery.recordLiveValidation(
      taskId,
      { kind: "effect-state", request: "publish-narrow", state, evidence: `The push ${state}.` },
      { head: FIRST, publication: narrow },
    );
  clear(SECOND);
  vi.mocked(h.workspace.branchHead).mockResolvedValue(SECOND);
  const start = () =>
    spec.onReport?.("Publishing the cleared version.", undefined, {
      validation: {
        kind: "effect-state",
        request: "publish-narrow",
        state: "started",
        evidence: "The worktree is clean at the cleared version and the push begins.",
      },
    });
  return { h, taskId, start, dir: task.worktreeDir };
}

describe("a builder's publication start under its branch's approval", () => {
  it("starts a later version from the branch the working copy has checked out, not the record's", async () => {
    const { h, taskId, start, dir } = await approvedOnNarrowBranch();
    checkOut(dir, NARROW);
    await start();
    expect(h.tasks.get(taskId)?.delivery?.liveValidation?.permissions[0]).toMatchObject({
      state: "started",
      request: { id: "publish-narrow", head: FIRST },
    });
  });

  it("refuses it when the working copy is back on the record's own branch", async () => {
    const { h, taskId, start, dir } = await approvedOnNarrowBranch();
    const own = h.tasks.get(taskId)?.branch;
    if (!own) throw new Error("the task's own branch is missing");
    checkOut(dir, own);
    await expect(start()).rejects.toThrow(`this version is published from ${own}`);
    expect(h.tasks.get(taskId)?.delivery?.liveValidation?.permissions[0]?.state).toBe("succeeded");
  });
});

// A prerequisite publication request whose repoId named the repository's name
// instead of its registered id reached the captain's approval card, and the
// approved request could then neither start nor take an outcome, which held
// the corrected request behind it. The fixture's id and name differ, so each
// case can tell which of the two a request named.
const REGISTERED = "5c1e09ab";
const REPOSITORY_NAME = "meter";

async function taskInNamedRepository() {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
  seedProject(h.db, {
    id: REGISTERED,
    name: REPOSITORY_NAME,
    path: scratchDir("infinitary-meter-"),
    origin: "https://github.com/octo/meter.git",
    delivery: "direct-pr",
    rigor: "reviewed",
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Correct the meter",
    intent: intentOf("make the meter count every press"),
    repoId: REGISTERED,
  });
  await tick();
  const spec = h.specs.at(-1);
  if (!spec?.onReport || !spec.onCard) throw new Error("the crewmate's tools are not bound");
  vi.mocked(h.workspace.taskWorkStatus).mockResolvedValue({ dirty: false, unlandedCommits: 1 });
  vi.mocked(h.workspace.branchHead).mockResolvedValue(FIRST);
  const branch = h.tasks.get(taskId)?.branch;
  if (!branch) throw new Error("the task's own branch is missing");
  const scenario = {
    id: "count-press",
    source: "make the meter count every press",
    importance: "required" as const,
    action: "Run the meter check on the published pull request",
    expected: "The meter reads 8 after eight presses",
    adverse: "A missed press reads 7",
    environment: "The project's pull request check",
    signal: "The check's count",
    boundary: "Actual forge publication",
  };
  h.tasks.delivery.recordLiveValidation(
    taskId,
    { kind: "plan", previousRevision: 0, reason: "The check runs there.", scenarios: [scenario] },
    { head: FIRST },
  );
  const request = (id: string, publication?: { repoId: string; branch: string }) => ({
    kind: "effect" as const,
    id,
    head: FIRST,
    scenario: scenario.id,
    action: `Push branch ${branch} to octo/meter and open a draft pull request for it`,
    destination: "octo/meter on GitHub",
    audience: "People who can read the repository",
    visibility: "others" as const,
    persistent: true,
    purpose: "Run the meter check on the exact head",
    lastingEffects: "A branch and a draft pull request remain until merged or closed",
    cleanup: "Close the pull request and delete the branch if the change is dropped",
    access: "The app's sign-in where the project lives",
    preChange: false,
    prerequisitePublication: true,
    ...(publication ? { publication } : {}),
  });
  const ask = (id: string, publication?: { repoId: string; branch: string }) =>
    spec.onReport?.("Asking to publish the branch for its check.", undefined, {
      validation: { kind: "request", request: request(id, publication) },
    });
  const permissions = () => h.tasks.get(taskId)?.delivery?.liveValidation?.permissions ?? [];
  return { h, spec, taskId, branch, scenario, request, ask, permissions };
}

describe("a prerequisite publication's repository binding", () => {
  it("refuses a binding that names the repository's name before any approval card, recording nothing", async () => {
    const { h, spec, branch, ask, permissions } = await taskInNamedRepository();
    await expect(ask("publish-pr", { repoId: REPOSITORY_NAME, branch })).rejects.toThrow(
      `publication.repoId is ${REPOSITORY_NAME}, and this task's repository is registered as ${REGISTERED}. A prerequisite publication on this task publishes this task's own repository: name repoId ${REGISTERED}, or omit publication`,
    );
    expect(permissions()).toEqual([]);
    const title = "Publish the meter fix as a draft pull request?";
    await expect(
      Promise.resolve(
        spec.onCard?.({
          title,
          body: "<p>The check runs only on a pull request, so the branch goes up as a draft.</p>",
          actions: [
            { id: "publish", label: "Publish the draft pull request", default: true },
            { id: "hold", label: "Not now" },
          ],
          validationDecision: { request: "publish-pr", action: "publish" },
        }),
      ),
    ).rejects.toThrow("Bind an open decision to a current unanswered request");
    expect(h.supervisor.cards.snapshot().some((card) => card.title === title)).toBe(false);
  });

  it("records a binding that names the registered id, and one that names none, on this repository and branch", async () => {
    const { branch, ask, permissions } = await taskInNamedRepository();
    await ask("publish-pr", { repoId: REGISTERED, branch });
    await ask("publish-pr-unnamed");
    expect(permissions().map(({ state, request }) => ({ state, request }))).toEqual([
      {
        state: "requested",
        request: expect.objectContaining({
          id: "publish-pr",
          publication: { repoId: REGISTERED, branch },
        }),
      },
      {
        state: "requested",
        request: expect.objectContaining({
          id: "publish-pr-unnamed",
          publication: { repoId: REGISTERED, branch },
        }),
      },
    ]);
  });

  it("closes an approval kept bound to the repository's name on a failed report, so it no longer awaits review", async () => {
    const { h, spec, taskId, branch, scenario, request } = await taskInNamedRepository();
    // The record as the app kept it before the request was refused: the
    // captain approved the request bound to the name, and it never started.
    const recorded = h.tasks.get(taskId)?.delivery?.liveValidation;
    if (!recorded) throw new Error("the plan was not recorded");
    seedDelivery(h.tasks, taskId, {
      liveValidation: {
        ...recorded,
        permissions: [
          {
            request: request("publish-pr", { repoId: REPOSITORY_NAME, branch }),
            scenario,
            state: "approved",
            at: 1,
            decision: { card: "publish-card", offer: "shown", action: "publish" },
            answer: { at: 2, action: "publish", label: "Publish the draft pull request" },
          },
        ],
      },
    });
    const kept = () => h.tasks.get(taskId)?.delivery?.liveValidation;
    expect(effectsAwaitingClearance(kept(), FIRST).map(({ request }) => request.id)).toEqual([
      "publish-pr",
    ]);
    const evidence = "The host lists no branch and no pull request for the change.";
    await spec.onReport?.("Closing the publication that can never start.", undefined, {
      validation: { kind: "effect-state", request: "publish-pr", state: "failed", evidence },
    });
    expect(kept()?.permissions[0]).toMatchObject({ state: "expired", outcome: evidence });
    expect(effectsAwaitingClearance(kept(), FIRST)).toEqual([]);
  });
});
