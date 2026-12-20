/**
 * A repair its crewmate declares changed-work through check_change, on a project
 * that asks before merging with the decision model's merge question on (INF-15301):
 * the end holds nothing, and the new merge card is asked of the captain's standing
 * directions. Drives a real CrewSupervisor and change delivery through the kept
 * merge fixture (tests/helpers/crewHarnessGit.ts), a real project folder.
 */

import { describe, expect, it, vi } from "vitest";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import { kept, REPAIRED, repair, repairTurn } from "../../../tests/helpers/crewHarnessGit";
import { mergeAsks, readingsNone } from "../../../tests/helpers/mergeReadings";
import type { ComputerCopiesSide } from "../computers/copies";
import { nativeServing } from "../decisions/decisionModel";
import type { EventScreenModels } from "../decisions/eventScreen";
import { DecisionStore } from "../storage/decisionStore";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

describe("a declared changed-work repair on a project the merge question decides", () => {
  // INF-15301, the captain's "don't i have standing direction to auto merge all batch
  // repairs like this?": on a project that asks before merging, with the merge question
  // on, a declared changed-work repair holds nothing, and the new card is asked of the
  // captain's standing directions.
  it("ends on changed-work with no hold when the merge question decides, and a covering direction merges the new card (INF-15301)", async () => {
    const answers = ["unsure", "merge:d:d-meter-tests"];
    const decide = vi.fn<EventScreenModels["decide"]>(async (_caller, _state, questions) => {
      const readings = readingsNone(questions);
      if (readings) return readings;
      const serving = nativeServing(questions, "meter-decision-model");
      const value = answers.shift() ?? "unsure";
      return {
        merge: {
          value,
          outcome: value === "unsure" ? "abstained" : "answered",
          version: serving.versions.merge ?? "",
        },
      };
    });
    const harness = await kept({
      mergeDecision: (db) => ({
        models: { allowsUse: () => true, switchMark: () => 0, decide },
        ledger: new DecisionStore(db),
        words: () => "Ship the meter fix",
        directions: () => [
          {
            id: "d-meter-tests",
            text: "In meter, a held batch's fix merges on its own once all checks pass.",
            revision: 1,
            origin: "captain-turn",
            heard: { from: "turn" },
            scope: "meter",
          },
        ],
      }),
      copiesOf: () =>
        ({
          fileStats: async () => [
            { path: "src/meter/reading.test.ts", status: "M", added: 18, deleted: 0 },
          ],
        }) as unknown as ComputerCopiesSide,
    });
    expect(harness.authorization()).toMatchObject({ status: "standing", issuer: "captain" });
    await repairTurn(harness, async () => {
      harness.forge.headSha = REPAIRED;
      expect(await harness.declare(repair("changed-work"))).toContain(
        "Recorded: the captain's kept merge approval no longer covers this change. Drive the checks green and put up a new merge card; the captain's standing directions are read on that card, so the app approves it once its checks pass only when the merge question names a direction of theirs that covers it; otherwise the card asks the captain.",
      );
      expect(harness.authorization()).toMatchObject({ status: "invalidated", holds: false });
      await harness.emit("Ready to merge the changed fix");
    });
    expect(harness.tasks.timeline(harness.taskId).map((event) => event.text)).toContain(
      "Your kept merge approval ended: its crewmate said its fix changed the approved work. Its new merge card asks you unless one of your standing directions covers it.",
    );
    await vi.waitFor(() => expect(harness.forge.merges).toEqual([REPAIRED]));
    expect(mergeAsks(decide)).toBe(2);
  });
});
