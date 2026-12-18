import type { Scenario } from "../mockProvider";

/** A task whose title carries this starts here in its hours, which then end while another computer may take it (INF-14681). */
export const HOURS_MOVE_MARKER = "moves when its hours end";

/** The other computer's name as it joins. */
export const NIGHT_BOX = "Night box";

/** When each hours-end call about this computer came, for a journey counting them per quarter hour. */
export const homeHoursCalls: number[] = [];

/**
 * Both questions about a task whose title carries the marker, as a
 * decision model reading a direction that gives this computer hours and
 * sends the work to the Night box once they end would: the computer
 * question (`cc18`) starts it here now and keeps it off the Night box
 * now, an answer that moves with the clock; the hours-end question (`he2`,
 * `src/core/placed/hoursEnd.ts`) keeps it off this computer now and lets
 * the Night box take it, naming the first direction, and on the Night box's
 * own call lets it stay there. Proves the host's side only.
 */
export const hoursMove: Scenario = () => {
  homeHoursCalls.length = 0;
  return (request) => {
    if (request.isFirstmate || !request.body.includes(HOURS_MOVE_MARKER)) return undefined;
    const ending = request.body.includes("These tasks are already running on one computer");
    if (
      !ending &&
      !request.body.includes("Answer what the standing directions say about running this task on")
    )
      return undefined;
    const ids = [
      ...new Set(
        [...request.body.matchAll(/\[question ([A-Za-z0-9_-]+)\]/g)].map(
          (match) => match[1] as string,
        ),
      ),
    ];
    // The start question lists this computer first; the hours-end question
    // says which computer the tasks run on, this one or another.
    const thisOne = ids.find((id) => id.startsWith("dir"));
    const onNightBox = ending && /runs_on: [^(]*\(another computer/.test(request.body);
    if (ending && !onNightBox) homeHoursCalls.push(Date.now());
    const answer = (id: string): string => {
      if (id.startsWith("stay_")) return onNightBox ? "use" : "notnow";
      if (id.startsWith("then_")) return "none";
      if (id.startsWith("because")) return "directiona";
      if (id.startsWith("when")) return "clock";
      if (id.startsWith("can")) return "yes";
      if (id.startsWith("dir_")) return onNightBox ? "notnow" : "use";
      if (id.startsWith("dir")) return id === thisOne ? "use" : "notnow";
      return "use";
    };
    return { text: ids.map((id) => `${id}: ${answer(id)}`).join("\n") };
  };
};
