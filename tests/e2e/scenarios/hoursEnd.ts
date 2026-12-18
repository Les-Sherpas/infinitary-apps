import type { Scenario } from "../mockProvider";

/** A task whose title carries this starts in its hours, which then end (INF-14681). */
export const HOURS_END_MARKER = "works until its hours end";

/**
 * Both questions about a task whose title carries the marker, as a
 * decision model reading a direction that gives the only computer hours
 * would: the computer question (`cc18`) lets it start there now, an answer
 * that moves with the clock, and the hours-end question (`he1`,
 * `src/core/placed/hoursEnd.ts`) keeps it off that computer now, naming the
 * first direction. Both answers in one launch stand in for a night going by;
 * they prove the host's side only.
 */
export const hoursEnd: Scenario = () => (request) => {
  if (request.isFirstmate || !request.body.includes(HOURS_END_MARKER)) return undefined;
  const ending = request.body.includes("These tasks are already running on one computer");
  if (
    !ending &&
    !request.body.includes("Answer what the standing directions say about running this task on")
  )
    return undefined;
  const ids = [...request.body.matchAll(/\[question ([A-Za-z0-9_-]+)\]/g)].map(
    (match) => match[1] as string,
  );
  const answer = (id: string): string => {
    if (id.startsWith("stay_")) return "notnow";
    if (id.startsWith("then_")) return "none";
    if (id.startsWith("because")) return "directiona";
    if (id.startsWith("when")) return "clock";
    if (id.startsWith("can")) return "yes";
    return "use";
  };
  return { text: [...new Set(ids)].map((id) => `${id}: ${answer(id)}`).join("\n") };
};
