import type { DecisionAnswer, DecisionQuestion } from "@shared/decisions";
import { nativeServing } from "../../src/core/decisions/decisionModel";

/**
 * A merge offer asks two requests (`readMergeQuestion`): the merge question,
 * and which risk radar reading each direction names and whether it sets other
 * conditions (`readingQuestions`). This answers the second as directions
 * naming no reading and no other condition, so a stand-in
 * written for the merge question alone keeps its meaning; it returns
 * undefined for the merge question's own request.
 */
export function readingsNone(
  questions: Record<string, DecisionQuestion>,
): Record<string, DecisionAnswer> | undefined {
  if (Object.hasOwn(questions, "merge")) return undefined;
  const serving = nativeServing(questions, "reading-stand-in");
  return Object.fromEntries(
    Object.keys(questions).map((id) => [
      id,
      {
        value: id.startsWith("scope_") ? "reading-only" : "none",
        outcome: "answered" as const,
        version: serving.versions[id] ?? "",
      },
    ]),
  );
}

/** How many of a stand-in's calls asked the merge question itself. */
export function mergeAsks(decide: {
  mock: { calls: [unknown, unknown, Record<string, DecisionQuestion>, ...unknown[]][] };
}): number {
  return decide.mock.calls.filter(([, , questions]) => Object.hasOwn(questions, "merge")).length;
}
