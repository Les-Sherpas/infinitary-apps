import { AsyncLocalStorage } from "node:async_hooks";
import {
  type MarkedThrough,
  THROUGH_THE_COMMAND,
  THROUGH_THE_VOICE,
  type Through,
} from "@shared/through";

/**
 * Work the captain's own command, `infinitary-axi`, asked for
 * (docs/axi-commands.md, "Infinitary from your terminal"; INF-1895): the
 * command acts as the captain, and what it changes is recorded as the
 * captain's from the command, so the record and the first mate can tell it
 * from a click in the window. Only the command's door enters it.
 *
 * A call's voice answering the card in front (docs/live-voice.md,
 * "Answering the card in front") acts as the captain's hand the same way,
 * and what it changes is recorded as through the voice. Only the call's
 * own press enters that.
 */
const asking = new AsyncLocalStorage<MarkedThrough>();

/** The `through` an event the captain's command caused carries in its data. */
export { THROUGH_THE_COMMAND, THROUGH_THE_VOICE };

export function asTheCommand<T>(work: () => T): T {
  return asking.run(THROUGH_THE_COMMAND, work);
}

/** Runs `work` as a call's voice pressing for the captain. */
export function asTheVoice<T>(work: () => T): T {
  return asking.run(THROUGH_THE_VOICE, work);
}

export function askedFromTheCommand(): boolean {
  return asking.getStore() === THROUGH_THE_COMMAND;
}

/**
 * The mark a choice, thread line or timeline entry the captain makes now
 * carries: `command` while a request of the captain's command runs, `voice`
 * while a call's voice presses, else none (the window).
 */
export function throughNow(): MarkedThrough | undefined {
  return asking.getStore();
}

/** The mark a message carries: only the command's, since a message said on a call is `spoken`. */
export function messageThroughNow(): Through | undefined {
  return askedFromTheCommand() ? THROUGH_THE_COMMAND : undefined;
}
