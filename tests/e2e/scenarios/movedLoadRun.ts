import { MOVE_KEPT_PLACES } from "../../../src/core/orchestrator/noticeWakes";
import type { Scenario } from "../mockProvider";
import { loadRunCall } from "./loadRun";

/**
 * INF-15034: a crewmate whose declared heavy run waits in line when the
 * captain moves its task. A commission carrying `MOVED_RUN_MARKER` starts
 * its run in the background; one also carrying `MOVED_RUN_HOLD` keeps its
 * turn going after that, until the spec calls `releaseHeldCrew`. Woken with
 * the words that a run kept its place, the crewmate runs the same command
 * again, as those words tell it to.
 */
export const MOVED_RUN_MARKER = "run my heavy build, which may wait in line";
export const MOVED_RUN_HOLD = "and keep working meanwhile";
/** The part of the move's end the crewmate is woken with when a run kept its place. */
export const MOVED_RUN_WOKEN = MOVE_KEPT_PLACES;

export const movedLoadRun: Scenario = () => {
  let held = false;
  return ({ isFirstmate, wantsStream, body, latestUserTail, hasToolResults }) => {
    if (isFirstmate || !wantsStream || !body.includes(MOVED_RUN_MARKER)) return undefined;
    if (!hasToolResults && latestUserTail.includes(MOVED_RUN_MARKER))
      return { calls: [loadRunCall()] };
    if (!hasToolResults && latestUserTail.includes(MOVED_RUN_WOKEN))
      return { calls: [loadRunCall()] };
    if (hasToolResults && body.includes(MOVED_RUN_HOLD) && !held) {
      held = true;
      return { held: true };
    }
    return hasToolResults ? { text: "The heavy build runs in the background." } : undefined;
  };
};
