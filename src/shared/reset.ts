import { z } from "zod";

/**
 * Reset Infinitary (docs/reset.md): the row in Settings → General that takes
 * this computer's Infinitary back to how it was just installed.
 */

/** What the row's question counts before the person answers it. */
export const resetScopeSchema = z.strictObject({
  /** Open tasks, whose crewmates stop and whose working copies go. */
  tasks: z.number().int().nonnegative(),
  /** Open card links, which end first (docs/card-links.md); absent from a first mate built before them. */
  links: z.number().int().nonnegative().optional(),
});
export type ResetScope = z.infer<typeof resetScopeSchema>;

/**
 * What the row hears back: the app quits now and starts again on the welcome
 * screen; the system's own confirmation was not given and nothing changed; or,
 * on a computer that controls another's first mate, that computer did not
 * answer and nothing changed on either.
 */
export const resetAnswerSchema = z.strictObject({
  outcome: z.enum(["restarting", "kept", "unreached"]),
});
export type ResetAnswer = z.infer<typeof resetAnswerSchema>;
