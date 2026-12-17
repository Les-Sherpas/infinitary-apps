import type { Scenario } from "../mockProvider";

/**
 * A task whose title carries this is one a standing direction keeps off
 * every computer now (INF-14679, piece 1 of INF-14670's plan).
 */
export const DIRECTION_HOURS_MARKER = "runs only in its hours";

/**
 * The computer question's signals (`cc18`, `src/core/placed/computerChoice.ts`),
 * asked in one call, answered as a decision model reading a direction that
 * allows the computers only at other hours would: each computer can run
 * the task, the directions say not now for each, the first direction
 * listed decided, and the answer moves with the clock. A scripted answer
 * proves the host's side only; the real model's reading is scored by
 * `pnpm score:computers`.
 */
export const directionHours: Scenario = () => (request) => {
  if (request.isFirstmate) return undefined;
  if (!request.body.includes("Answer what the standing directions say about running this task on"))
    return undefined;
  if (!request.body.includes(DIRECTION_HOURS_MARKER)) return undefined;
  const ids = [...request.body.matchAll(/\[question ([A-Za-z0-9_-]+)\]/g)].map(
    (match) => match[1] as string,
  );
  const answer = (id: string): string =>
    id.startsWith("can")
      ? "yes"
      : id.startsWith("dir")
        ? "notnow"
        : id === "because"
          ? "directiona"
          : "clock";
  return { text: [...new Set(ids)].map((id) => `${id}: ${answer(id)}`).join("\n") };
};
