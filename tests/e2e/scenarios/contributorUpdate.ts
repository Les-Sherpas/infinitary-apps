import type { ScriptedArgs } from "../../helpers/scriptedCalls";
import type { Scenario } from "../mockProvider";
import { sinceLastUser } from "../providerRequest";

/**
 * docs/outside-intake.md, "Carrying it to the merge", after the merge click: once the host
 * refuses the approved version as a conflict, the crewmate pushes its update to the
 * contributor's branch and declares it, with no second review, story or card. A journey names
 * it before the scenario that put the card up.
 */
export function contributorUpdate(
  repair: NonNullable<ScriptedArgs<"check_change">["conflictRepair"]>,
  pushed: () => void,
): Scenario {
  return () =>
    ({ body, isFirstmate, wantsStream }) => {
      if (isFirstmate || !wantsStream) return undefined;
      const { user, results } = sinceLastUser(body);
      if (!user.includes("merge conflicts") || !user.includes(repair.fromHead)) return undefined;
      if (results.length) return { text: "The update is declared and its checks passed." };
      pushed();
      return { calls: [{ name: "check_change", args: { conflictRepair: repair } }] };
    };
}
