import * as m from "@shared/i18n/messages.generated";
import type { DataRefusal } from "../storage/dataFolderRefusal";

/**
 * The record is not opened over a join a step of which could not be taken
 * back yet (`held`): the app says so in a refusal window, and its next
 * start tries that step again.
 */
export class JoinHeldError extends Error {
  /** Read when the window shows it, in the language the app speaks then. */
  get refusal(): DataRefusal {
    return {
      title: m.devicesWorkJoinHeldTitle(),
      message: m.devicesWorkJoinHeldMessage(),
      next: m.devicesWorkJoinHeldNext(),
    };
  }
  constructor() {
    // i18n-exempt: the error's own message, read only in a log; the window reads `refusal`
    super("A step of joining this computer's work could not be taken back yet.");
    this.name = "JoinHeldError";
  }
}
