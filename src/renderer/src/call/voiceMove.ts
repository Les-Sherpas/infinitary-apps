import { type Card, onStage } from "@shared/cards";
import { inLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import type { VoiceMovePlace } from "@shared/liveVoice";
import { VOICE_MOVE_REFUSALS, type VoiceMove } from "@shared/voiceMoves";
import { cardSearchRefusal } from "../app/cardSearchRows";
import { cardReadyForCommands, scrollShownCard } from "../app/cardStage";
import { runWindowCommand, windowCommandRefusal } from "../app/shellCommands";
import { shownEntry } from "../app/stack";
import { cardsPutAside } from "../app/stackActions";
import { useShellStore } from "../app/store";

/** What a voice move came to in this window: refused in the window's words, or ran. */
export type VoiceMoveRun =
  | { ran: false; refusal: string }
  /**
   * It ran; `target` is the card it brings to the front, `from` where that card stood,
   * `leaves` the card it puts aside and `brings` the cards it brings back, which move
   * only once the home saved them and the window read the cards again.
   */
  | { ran: true; target?: string; from?: VoiceMovePlace; leaves?: string; brings?: string[] };

const refused = (refusal: string): VoiceMoveRun => ({ ran: false, refusal });
const RAN: VoiceMoveRun = { ran: true };
/** The window's refusals are catalog words; served to the voice, they stay English (docs/i18n.md). */
const english = <T>(word: () => T): T => inLanguage(SOURCE_LANGUAGE, word);

/**
 * A call's voice moving through this window's cards (docs/live-voice.md,
 * "Moving through the cards"): each move runs as its command does from a key
 * or command search, through the same refusals, so the voice can do nothing
 * the captain's own keys could not.
 */
export function runVoiceMove(move: VoiceMove, card: string | undefined): VoiceMoveRun {
  // Settings refuses every stack move, and no key of the voice's closes it: a move
  // returns the window to its cards first, so a call never needs a hand to get back.
  if (useShellStore.getState().view !== "home") useShellStore.getState().setView("home");
  // A message field's own keys page the card; the voice reaches the stage's scroll directly.
  if (move === "message.scroll-card-down" || move === "message.scroll-card-up")
    return scrollShownCard(move === "message.scroll-card-down" ? 1 : -1)
      ? RAN
      : refused(VOICE_MOVE_REFUSALS.scrollsNoFurther);
  // Go to a card opens command search to type in; the voice names the card instead,
  // and reaches a card off the stack too.
  if (move === "cards.go-to") return goToCard(card ?? "");
  const refusal = english(() => windowCommandRefusal(move));
  if (refusal !== null) return refused(refusal);
  // The voice only brings cards back: on a full stage the key would put every card aside.
  if (move === "cards.minimize-all") {
    const shell = useShellStore.getState();
    const brings = cardsPutAside(shell).map((card) => card.id);
    if (brings.length === 0) return refused(VOICE_MOVE_REFUSALS.nothingPutAside);
    shell.bringBackEveryCard();
    return { ran: true, brings };
  }
  const leaves = move === "cards.minimize" ? shownEntry(useShellStore.getState())?.id : undefined;
  runWindowCommand(move, "voice");
  return leaves === undefined ? RAN : { ran: true, leaves };
}

/** Whether every card in `ids` has left the put-aside list, as a bring-back saves them. */
export function broughtBack(ids: readonly string[]): boolean {
  return !cardsPutAside(useShellStore.getState()).some((card) => ids.includes(card.id));
}

/** Whether the card in front is still drawing, when the window's commands wait for it. */
export function shownCardArriving(): boolean {
  const shell = useShellStore.getState();
  const id = shownEntry(shell)?.id;
  return id !== undefined && !cardReadyForCommands(shell, id);
}

/** The words a title is matched by: lowercase, letters and digits of any script. */
function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * Brings forward the open card whose title holds most of the spoken words,
 * wherever it stands: on the stack it is shown, put aside it comes back
 * through the minus's own request, held back by the project focus it is let
 * through. One waiting on its author moves nothing. The first card in the
 * window's card list wins a tie.
 */
function goToCard(spoken: string): VoiceMoveRun {
  const said = wordsOf(spoken);
  if (said.length === 0) return refused(VOICE_MOVE_REFUSALS.sayWhichCard);
  const shell = useShellStore.getState();
  const held = new Set(shell.heldBackCardIds);
  let best: { card: Card; score: number } | undefined;
  for (const card of shell.cards) {
    if (card.ended) continue;
    const title = wordsOf(card.title);
    const score = said.filter((word) => title.some((part) => part.startsWith(word))).length;
    if (score > (best?.score ?? 0)) best = { card, score };
  }
  const card = best?.card;
  if (!card) return refused(VOICE_MOVE_REFUSALS.noTitleMatches(spoken.trim()));
  const refusal = english(() => cardSearchRefusal(card, shell.thisMac));
  if (refusal !== null) return refused(refusal);
  // The window draws no open card off the stack: one waiting on its author moves
  // nothing, and the voice hears when it comes back.
  if (!onStage(card)) return refused(VOICE_MOVE_REFUSALS.waitsOnItsAuthor(card.title));
  const from: VoiceMovePlace | undefined = card.minimized
    ? "aside"
    : held.has(card.id)
      ? "held-back"
      : undefined;
  if (!shell.focusCard(card.id)) return refused(VOICE_MOVE_REFUSALS.noTitleMatches(spoken.trim()));
  return { ran: true, target: card.id, ...(from ? { from } : {}) };
}
