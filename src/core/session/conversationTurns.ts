import { TurnStarts } from "../turnStarts";

/**
 * The crew's conversations opening again, one step of one conversation per
 * turn of the main thread: beginning its open, taking the conversation that
 * opened, and sweeping its lane once its computer caught up. An app start
 * and a computer coming back each ask for every running task's at once, and
 * what follows each step - its restart written, its turn begun - runs on
 * through promises already settled, so 30 tasks held the main thread 1.6 to
 * 3 s in one turn (INF-17249). One instance for the process, since each step
 * takes the same thread whichever owner asks.
 */
const conversationTurns = new TurnStarts({ sliceMs: 0 });

/** Runs `step` now when no other conversation's step took this turn, else in a turn of its own, in the order asked. */
export function onConversationTurn<T>(step: () => Promise<T>): Promise<T> {
  return conversationTurns.start(step);
}
