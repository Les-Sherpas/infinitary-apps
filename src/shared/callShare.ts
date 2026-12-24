import { z } from "zod";
import { callBrowserSchema, callMoveSchema } from "./liveVoice";

/**
 * One call shown in every page of this program (docs/live-voice.md, "One
 * call in every page"): the page that holds a call's microphone and speaker
 * tells the main process how the call stands, and every other page - the
 * window, or the card overlay's panel - draws it from that and asks the
 * holder to mute, hold the microphone open, end it or know the card it shows.
 */

/** The call's two caption lines, as the holder draws them (`CallCaption`). */
const sharedCaptionSchema = z.strictObject({
  key: z.number().int().nonnegative(),
  you: z.string().max(4000),
  mate: z.string().max(4000),
});

/** How the call stands, as the page holding it tells it. */
export const sharedCallSchema = z.strictObject({
  callId: z.string().min(1).max(64).nullable(),
  state: z.enum(["connecting", "live"]),
  /** When the call came on, in milliseconds since the epoch, so each page counts the same time. */
  liveSince: z.number().finite().nullable(),
  muted: z.boolean(),
  heldOpen: z.boolean(),
  working: z.number().int().nonnegative(),
  caption: sharedCaptionSchema.nullable(),
  /** The button the voice got ready, which every page drawing its card lights. */
  armed: z
    .strictObject({
      cardId: z.string().min(1).max(128),
      actionId: z.string().min(1).max(128),
    })
    .nullable(),
});
export type SharedCall = z.infer<typeof sharedCallSchema>;

/**
 * What a page that does not hold the call asks of the one that does: mute
 * or open the microphone, hold it open while the dictation key is down, end
 * the call, or name the card it shows in front (`card`), until it no longer
 * does (`card-back`, which the main process sends when that page goes).
 * The main process alone sends `hush`: on Windows, while a program holds
 * exclusive full screen, the microphone stays shut whatever Mute says, and
 * opens again as the person left it (../main/callChip.ts).
 * The holder alone sends `move`, a voice move on the cards, and `browser`, a
 * hand-off the voice pressed, each the same as the call's own push of it,
 * while another page names its card: the main process passes it to that
 * page, whose cards the voice was told are in front, which runs it
 * (docs/live-voice.md, "Moving through the cards").
 */
export const callAskSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("mute") }),
  z.strictObject({ kind: z.literal("hold"), held: z.boolean() }),
  z.strictObject({ kind: z.literal("end") }),
  z.strictObject({ kind: z.literal("card"), cardId: z.string().min(1).max(128).nullable() }),
  z.strictObject({ kind: z.literal("card-back") }),
  z.strictObject({ kind: z.literal("hush"), on: z.boolean() }),
  callMoveSchema,
  callBrowserSchema,
]);
export type CallAsk = z.infer<typeof callAskSchema>;

/**
 * The call's chip over other apps (../main/callChipWindow.ts) is a page of
 * its own, marked by this argument and attribute as the card overlay's is,
 * which draws the chip alone.
 */
const CALL_CHIP_ARG = "--inf-call-chip";
export const CALL_CHIP_ATTRIBUTE = "data-call-chip-page";

export function callChipArgument(): string {
  return CALL_CHIP_ARG;
}

export function isCallChipArgv(argv: readonly string[]): boolean {
  return argv.includes(CALL_CHIP_ARG);
}
