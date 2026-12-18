import type { DecisionAnswer, DecisionQuestion } from "@shared/decisions";
import { nativeServing } from "../../src/core/decisions/decisionModel";

/**
 * A merge offer asks the merge question and, one request per direction with
 * no kept reading, which risk radar reading that direction names
 * (`readMergeQuestion`, `MergeReadings`). This answers the readings as directions naming no
 * reading, so a stand-in written for the merge question alone keeps its
 * meaning; it returns undefined for the merge question's own request.
 */
export function readingsNone(
  questions: Record<string, DecisionQuestion>,
): Record<string, DecisionAnswer> | undefined {
  if (Object.hasOwn(questions, "merge")) return undefined;
  const serving = nativeServing(questions, "reading-stand-in");
  return Object.fromEntries(
    Object.keys(questions).map((id) => [
      id,
      { value: "none", outcome: "answered" as const, version: serving.versions[id] ?? "" },
    ]),
  );
}

/** How many of a stand-in's calls asked the merge question itself. */
export function mergeAsks(decide: {
  mock: { calls: [unknown, unknown, Record<string, DecisionQuestion>, ...unknown[]][] };
}): number {
  return decide.mock.calls.filter(([, , questions]) => Object.hasOwn(questions, "merge")).length;
}
