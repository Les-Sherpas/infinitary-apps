import { Type } from "typebox";
import { boundTool } from "../session/tools";

/** Whether a live call took the words as the answer to a spoken message the turn read. */
export type SayOnCall = (words: string) => "said" | "no-call";

// i18n-exempt: tool results served only to the first mate's model
const EMPTY = "Refused: words is empty. Nothing was said.";
// i18n-exempt: tool results served only to the first mate's model
const SAID = "Said on the call. Your closing words stay the reply line and are not spoken.";
// i18n-exempt: tool results served only to the first mate's model
const NOT_SAID =
  "No live call waits on a spoken message this turn read, so nothing was said. Your closing words are your reply.";

/**
 * Speaking before the turn ends (docs/live-voice.md, "Speaking before the
 * turn ends"): on a live call the first mate says its answer to the spoken
 * messages its turn read while it goes on with the rest, instead of after
 * the whole turn. The call's own reply path speaks it, so every live voice
 * model hears it the same way, once.
 */
export function createSayOnCallTool(say: SayOnCall) {
  return boundTool({
    name: "say_on_call",
    // i18n-exempt: a tool label, which only the model runtime reads
    label: "Say on the call",
    // i18n-exempt: served to the first mate, stays English
    description:
      "On a live call, say your answer to the spoken messages this turn read now, before your other work, and then go on with the rest. Your closing words are then not spoken again.",
    parameters: Type.Object({
      words: Type.String({
        // i18n-exempt: a parameter description served only to the first mate's model
        description:
          "Your answer for the ear: one or two short sentences, no list, link or markup.",
      }),
    }),
    run: (params) => {
      const words = params.words.trim();
      if (!words) return { text: EMPTY };
      return { text: say(words) === "said" ? SAID : NOT_SAID };
    },
  });
}
