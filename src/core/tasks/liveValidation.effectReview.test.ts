import type { KeptValidationInput, LiveValidation } from "@shared/liveValidation";
import { validationAssignment } from "@shared/liveValidation";
import type { ReviewFinding } from "@shared/rigor";
import { describe, expect, it } from "vitest";
import {
  internalUpload,
  internalUploadScenario as scenario,
} from "../../../tests/helpers/liveValidation";
import { decideValidation, effectsAwaitingClearance, recordValidation } from "./liveValidation";

/**
 * INF-15068's goal: "When a Careful task records an exact effect at a rebased head, route its
 * required effect review even if the existing code verdict carries forward." The host routes that
 * review from `effectsAwaitingClearance`, so the rule this bounded check holds is:
 *
 *   An exact effect counts as waiting for a review at its version exactly when the gate refuses
 *   its next step - asking the captain, the captain's yes, or its start - until a review there
 *   clears it.
 *
 * Its fixture is INF-13705's Android internal upload, asked at 08be4faf03 after the passed review
 * at c61f81d carried forward. Every case is built through the real record operations; one the
 * record refuses on the way is unreachable and skipped.
 */
const head = "08be4faf03b8bf7de1543040cedd54c835ba8981";
const passed = "c61f81d4b7c0aa9fdf01869be48b011ee4e68dbb";
const versionFinding: ReviewFinding = {
  id: "read-back-version-code",
  severity: "warning",
  text: "Show Google Play reading back the internal build's version code before the release lane counts as checked.",
  action: "auto-fix",
};
const upload = internalUpload(head);
const ctx = { head, deviceId: null, at: 1 };
const yes = {
  card: "d:android-internal",
  at: 2,
  revision: 1,
  words: "Dispatch the Android release workflow to the internal track without asking",
};
const kept = { ...ctx, allowances: [yes] };

const CLEARANCE =
  /must clear the code, or keep open the finding|Code clearance for this exact effect changed|must clear this exact action/;

/** Whether the gate refuses the effect's next step at `at` for want of a review clearing it there. */
function gateHolds(state: LiveValidation, id: string, at: string): boolean {
  const context = { ...kept, head: at };
  const refusedForClearance = (attempt: () => unknown) => {
    try {
      attempt();
      return false;
    } catch (caught) {
      return caught instanceof Error && CLEARANCE.test(caught.message);
    }
  };
  const permission = state.permissions.find((item) => item.request.id === id);
  const bind = refusedForClearance(() =>
    recordValidation(
      state,
      { kind: "decision", request: id, card: "ask-again", action: "yes" },
      { ...context, decision: { offer: "offer-again" } },
    ),
  );
  const click =
    permission?.decision !== undefined &&
    refusedForClearance(() =>
      decideValidation(state, {
        card: permission.decision?.card ?? "",
        offer: permission.decision?.offer ?? "",
        action: permission.decision?.action ?? "",
        label: "Dispatch it",
        head: at,
        at: 9,
      }),
    );
  const start = refusedForClearance(() =>
    recordValidation(
      state,
      { kind: "effect-state", request: id, state: "started", evidence: "Dispatched." },
      context,
    ),
  );
  return bind || click || start;
}

type Review =
  | "none"
  | "clear-names"
  | "clear-omits"
  | "findings-names"
  | "findings-drops"
  | "blocked-names";
const REVIEWS: Review[] = [
  "none",
  "clear-names",
  "clear-omits",
  "findings-names",
  "findings-drops",
  "blocked-names",
];
const LIFECYCLES = [
  "asked",
  "bound",
  "approved",
  "declined",
  "started-click",
  "started-named",
] as const;

/** A review of `at` read by its assigned reviewer, at the evidence it was handed. */
function reviewed(state: LiveValidation, kind: Exclude<Review, "none">, at: string) {
  const assignment = validationAssignment(state, at);
  const code = kind.startsWith("clear")
    ? "clear"
    : kind.startsWith("findings")
      ? "findings"
      : "blocked";
  const input: Extract<KeptValidationInput, { kind: "review" }> = {
    kind: "review",
    head: at,
    revision: assignment.revision,
    code,
    findings:
      kind === "findings-names"
        ? [versionFinding]
        : kind === "findings-drops"
          ? [{ ...versionFinding, id: "another-finding" }]
          : [],
    coverage: "complete",
    coverageReason: "The scenario covers the internal upload.",
    effects: kind === "clear-omits" ? [] : assignment.effects,
    omitted: [],
    verdict: state.runs.at(-1)?.verdict ?? "inconclusive",
    reason: "The release lane at this version.",
  };
  return recordValidation(state, input, { ...ctx, head: at, reviewer: "reviewer", assignment });
}

describe("INF-15068: an exact effect waits for a review exactly when the gate holds it for one", () => {
  it("agrees with the gate in every case of request, review, answer, start and lapse", () => {
    const planned = recordValidation(
      undefined,
      {
        kind: "plan",
        previousRevision: 0,
        reason: "The Android release lane needs a live internal upload.",
        scenarios: [scenario],
      },
      ctx,
    );
    // A review of this version holding a finding, so a diagnostic may name it.
    const opened = reviewed(planned, "findings-names", head);
    const reviewOptions = [
      { kind: "none" as const, at: head },
      ...REVIEWS.filter((kind) => kind !== "none").flatMap((kind) => [
        { kind, at: head },
        // A review of the version the pass carried from.
        { kind, at: passed },
      ]),
    ];
    const reached = new Map<string, { held: number; free: number }>();
    let cases = 0;
    let lapsed = 0;
    for (const preChange of [false, true])
      for (const allowance of [undefined, yes.card])
        for (const diagnostic of [false, true])
          for (const first of reviewOptions)
            for (const lifecycle of LIFECYCLES)
              for (const second of reviewOptions)
                for (const lapse of [false, true]) {
                  let state: LiveValidation;
                  try {
                    state = recordValidation(
                      opened,
                      {
                        kind: "request",
                        request: {
                          ...upload,
                          preChange,
                          ...(allowance ? { allowance } : {}),
                          ...(diagnostic ? { diagnosticFor: versionFinding.id } : {}),
                        },
                      },
                      kept,
                    );
                    if (first.kind !== "none") state = reviewed(state, first.kind, first.at);
                    const bind = () =>
                      recordValidation(
                        state,
                        { kind: "decision", request: upload.id, card: "ask", action: "yes" },
                        { ...kept, decision: { offer: "offer" } },
                      );
                    const click = (action: string) =>
                      decideValidation(state, {
                        card: "ask",
                        offer: "offer",
                        action,
                        label: action,
                        head,
                        at: 4,
                      });
                    const start = () =>
                      recordValidation(
                        state,
                        {
                          kind: "effect-state",
                          request: upload.id,
                          state: "started",
                          evidence: "Dispatched.",
                        },
                        kept,
                      );
                    if (lifecycle !== "asked" && lifecycle !== "started-named") state = bind();
                    if (lifecycle === "approved" || lifecycle === "started-click")
                      state = click("yes");
                    if (lifecycle === "declined") state = click("no");
                    if (lifecycle.startsWith("started")) state = start();
                    if (second.kind !== "none") state = reviewed(state, second.kind, second.at);
                    // A newer run at this version leaves every review before it behind.
                    if (lapse)
                      state = recordValidation(
                        state,
                        {
                          kind: "run",
                          id: "rerun",
                          head,
                          scenarioRevision: state.scenarioRevision,
                          completion: "complete",
                          verdict: "go",
                          reason: "The release lane passed up to the upload.",
                          observations: [
                            {
                              scenario: scenario.id,
                              result: "pass",
                              live: true,
                              actual: "The release lane's checks passed before the upload step.",
                              evidence: ["jobs"],
                              standIns: [],
                              unproven: [],
                              attempted: [],
                            },
                          ],
                          evidence: [
                            {
                              id: "jobs",
                              description: "The release workflow's job list",
                              file: "android-release-jobs.png",
                              digest: "c".repeat(64),
                              bytes: 2048,
                            },
                          ],
                        },
                        ctx,
                      );
                  } catch (caught) {
                    if (
                      caught instanceof Error &&
                      /Live validation refused|ask again/.test(caught.message)
                    )
                      continue;
                    throw caught;
                  }
                  cases++;
                  if (lapse) lapsed++;
                  for (const at of [head, passed]) {
                    const held = gateHolds(state, upload.id, at);
                    const waiting = effectsAwaitingClearance(state, at).map(
                      (item) => item.request.id,
                    );
                    expect(
                      waiting,
                      `preChange ${preChange}, allowance ${allowance ?? "none"}, diagnostic ${diagnostic}, review ${first.kind} at ${first.at.slice(0, 7)}, ${lifecycle}, review ${second.kind} at ${second.at.slice(0, 7)}, lapse ${lapse}, read at ${at.slice(0, 7)}`,
                    ).toEqual(held ? [upload.id] : []);
                    const tally = reached.get(lifecycle) ?? { held: 0, free: 0 };
                    tally[held ? "held" : "free"]++;
                    reached.set(lifecycle, tally);
                  }
                }
    // The asked, bound and approved effect is reached both held and free, and lapsed, so the
    // agreement never rests only on cases where nothing could happen.
    for (const lifecycle of ["asked", "bound", "approved"]) {
      expect(reached.get(lifecycle)?.held, `${lifecycle} held`).toBeGreaterThan(0);
      expect(reached.get(lifecycle)?.free, `${lifecycle} free`).toBeGreaterThan(0);
    }
    expect([...reached.keys()].sort()).toEqual([...LIFECYCLES].sort());
    expect(lapsed).toBeGreaterThan(0);
    expect(cases).toBeGreaterThan(1000);
  });
});
