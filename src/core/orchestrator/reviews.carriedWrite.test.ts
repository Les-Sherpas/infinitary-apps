/**
 * INF-16179's goal: "A validation write's reviewer clearance and the captain's approval survive a
 * new commit or scenario revision that leaves the write's request, body and scenario unchanged, so
 * the captain is not asked again." On INF-16040 the captain approved the same two GitHub
 * environment writes four times, because an unrelated commit and then a rewording of another
 * scenario each voided the clearance and the click. This case drives a real CrewSupervisor through
 * the crew harness (tests/helpers/crewHarness.ts): the builder's report, the reviewer's typed
 * review, the captain's click on the builder's card and the forge write gate.
 */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reportTurn,
  reviewTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import {
  createEnvironment,
  environmentScopeScenario,
  replayAgentsScenario,
} from "../../../tests/helpers/liveValidation";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

describe("INF-16179: an approved validation write carries across changes that leave it alone", () => {
  it("counts the captain's click after a new commit and another check's rewording, and sends once the code there is cleared", async () => {
    const repo = gitRepo();
    try {
      const builder = fakeCrewmate();
      const reviewer = fakeCrewmate();
      const { supervisor, tasks, repos, workspace, specs } = setup(builder, {
        crewmates: [reviewer],
      });
      const { repo: view } = await repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
      repos.configure(view.id, { delivery: "direct-pr" });
      const { taskId } = await supervisor.intake.commission({
        title: "Fence the intake token",
        intent: intentOf("Create the intake environment and prove it admits only main."),
        repoId: view.id,
        shape: { rigor_ask: "reviewed" },
      });
      await tick();
      const asked = execFileSync("git", ["-C", repo.dir, "rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim();
      vi.mocked(workspace.branchHead).mockResolvedValue(asked);
      const report = specs[0]!.onReport!;
      await report("Recorded the intake checks.", undefined, {
        validation: {
          kind: "plan",
          previousRevision: 0,
          reason: "The shadow needs its environment and its replay.",
          scenarios: [environmentScopeScenario, replayAgentsScenario],
        },
      });
      const request = createEnvironment(asked);
      await report("The environment write needs review and your approval.", undefined, {
        validation: { kind: "request", request },
      });
      await reportTurn(builder, taskId, "The environment write waits for review.");
      const { taskId: reviewId } = await supervisor.intake.commission({
        title: "Review",
        intent: intentOf("Review the intake fence and its environment write."),
        shape: { review_of: taskId },
      });
      await tick();
      expect(tasks.get(reviewId)?.delivery?.validationAssignment?.effects).toEqual([request.id]);
      await reviewTurn({ tasks, specs }, reviewer, 1, reviewId, "Code and the write are clear.", {
        code: "clear",
        effects: [request.id],
        coverage: "complete",
        coverageReason: "Both checks cover the captain's words.",
        verdict: "inconclusive",
        reason: "Proof runs after the code passes.",
      });
      const cardId = String(
        await specs[0]!.onCard!({
          title: "Create the intake-agents environment?",
          body: "<p>The write creates one environment that repository administrators can see.</p><p>It stays until it is deleted.</p>",
          validationDecision: { request: request.id, action: "approve" },
          actions: [
            { id: "approve", label: "Create it", default: true },
            { id: "hold", label: "Keep it held" },
          ],
        }),
      );
      await reportTurn(builder, taskId, "The environment write waits for your answer.");
      await reportTurn(reviewer, reviewId, "Nothing changed since my verdict.");

      // While the card waits, the builder commits a fix and rewords the replay check.
      const git = (...args: string[]) =>
        execFileSync(
          "git",
          ["-C", repo.dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
          { encoding: "utf8" },
        ).trim();
      writeFileSync(join(repo.dir, "intake.ts"), "export const environment = 'intake-agents';\n");
      git("add", "-A");
      git("commit", "-q", "-m", "fix: name the intake environment");
      const later = git("rev-parse", "HEAD");
      vi.mocked(workspace.branchHead).mockResolvedValue(later);
      seedDelivery(tasks, taskId, { validationHead: later });
      await report("Reworded the replay check.", undefined, {
        validation: {
          kind: "plan",
          previousRevision: 1,
          reason: "The replay's bar is that nothing wrong is sent.",
          scenarios: [
            environmentScopeScenario,
            {
              ...replayAgentsScenario,
              expected: "No applicable case would send a reply its expectation drops.",
            },
          ],
        },
      });
      supervisor.cardActions.act(cardId, "approve");
      const permission = () =>
        tasks
          .get(taskId)
          ?.delivery?.liveValidation?.permissions.find((item) => item.request.id === request.id);
      expect(permission()?.state).toBe("approved");
      expect(supervisor.cards.snapshot().find((card) => card.id === cardId)).toBeUndefined();

      // The same write asked again would only put up a second card.
      await expect(
        report("Asking about the environment again.", undefined, {
          validation: {
            kind: "request",
            request: createEnvironment(later, "effect-env-create-2"),
          },
        }),
      ).rejects.toThrow(`already approved ${request.id}`);

      // The new version's code is unreviewed, so the write waits for its review.
      await expect(
        supervisor.reportIntake.consumeValidationEffect(taskId, request.id, request.forgeWrite),
      ).rejects.toThrow(`code at the current version ${later}`);
      expect(permission()?.state).toBe("approved");
      await supervisor.steer.steerCrewmate(reviewId, "Review the fix at its new version.");
      await tick();
      expect(tasks.get(reviewId)?.delivery?.validationAssignment?.head).toBe(later);
      await reviewTurn(
        { tasks, specs },
        reviewer,
        1,
        reviewId,
        "The fix and the write are clear.",
        {
          code: "clear",
          effects: [request.id],
          coverage: "complete",
          coverageReason: "Both checks cover the captain's words.",
          verdict: "inconclusive",
          reason: "Proof runs after the code passes.",
        },
      );
      await supervisor.reportIntake.consumeValidationEffect(taskId, request.id, request.forgeWrite);
      expect(permission()).toMatchObject({ state: "unknown", startHead: later });
    } finally {
      repo.dispose();
    }
  });
});
