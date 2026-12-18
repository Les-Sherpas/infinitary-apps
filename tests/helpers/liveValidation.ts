import { recordValidation } from "../../src/core/tasks/liveValidation";
import type { LiveValidation, ValidationScenario } from "../../src/shared/liveValidation";

/** Existing review-lifecycle fixtures use empty branches, not a running product.
 * INF-125 adds proof as a prerequisite without weakening those lifecycle assertions.
 * Behavioral proof and permission refusals are exercised by liveValidation.test.ts and the host tests.
 */
export function noSurfaceProof(
  head: string,
  reviewer = "fixture-reviewer",
  reason?: string,
): LiveValidation {
  return {
    scenarioRevision: 1,
    scenarios: [],
    plans: [
      {
        revision: 1,
        reason: reason ?? "The lifecycle fixture's branch contains no running product.",
        scenarios: [],
        at: 1,
      },
    ],
    runs: [
      {
        kind: "run",
        id: "empty-branch",
        head,
        scenarioRevision: 1,
        revision: 1,
        deviceId: null,
        at: 2,
        completion: "complete",
        verdict: "no-surface",
        reason: reason ?? "This empty branch has no behavior to run.",
        observations: [],
        evidence: [],
      },
    ],
    reviews: [
      {
        kind: "review",
        head,
        revision: 1,
        code: "clear",
        coverage: "complete",
        coverageReason: reason ?? "No running surface exists in this lifecycle fixture.",
        effects: [],
        omitted: [],
        verdict: "no-surface",
        reason: reason
          ? `${reason} No live pass is claimed.`
          : "The reviewer accepts the empty branch's no-surface reason, not a live pass.",
        reviewer,
        scenarioRevision: 1,
        at: 3,
      },
    ],
    permissions: [],
  };
}

/**
 * INF-13705's live check: the Android 0.2.0 release lane, whose upload to
 * Google Play's internal track others can see, as its builder planned it.
 */
export const internalUploadScenario: ValidationScenario = {
  id: "internal-upload",
  source: "INF-10381 approved part 13 and INF-13705 release gates",
  importance: "required",
  action: "Dispatch android-release.yml on merged main for Android 0.2.0, internal only.",
  expected:
    "Every Android part passes; Google Play reads back the signed build as completed on internal.",
  adverse: "A failed Android check prevents upload; an unknown result is reconciled, not retried.",
  environment: "GitHub-hosted Ubuntu and organization Play internal track",
  signal: "Exact run source, complete jobs, version code and Play internal receipt",
  boundary: "Release workflow, signing and live internal track",
};

/** INF-13705's exact effect, the internal upload, asked at `head` as its builder asked it. */
export const internalUpload = (head: string) => ({
  kind: "effect" as const,
  id: "play-internal-020",
  head,
  scenario: internalUploadScenario.id,
  action:
    "Dispatch android-release.yml once on main for Android 0.2.0, move none, empty build and hand_upload false.",
  destination: "Infinitary public GitHub Actions and Google Play internal testing",
  audience: "Repository artifact readers, Google Play and existing authorized internal testers",
  visibility: "others" as const,
  persistent: true,
  purpose: "Build the Play internal candidate after the merged phone-high scene test fix.",
  lastingEffects:
    "A visible workflow run; on success it replaces the internal build and tags the source android-v0.2.0.",
  cleanup: "The artifact expires after 14 days; the internal build and tag stay as the release.",
  access: "The release workflow's configured Play service account",
  preChange: false,
  prerequisitePublication: false,
});

/** The internal upload planned and asked at `head`, which no review has read yet. */
export function internalUploadAsked(head: string, at = 1): LiveValidation {
  const context = { head, deviceId: null, at };
  const planned = recordValidation(
    undefined,
    {
      kind: "plan",
      previousRevision: 0,
      reason: "The Android release lane needs a live internal upload.",
      scenarios: [internalUploadScenario],
    },
    context,
  );
  return recordValidation(planned, { kind: "request", request: internalUpload(head) }, context);
}
