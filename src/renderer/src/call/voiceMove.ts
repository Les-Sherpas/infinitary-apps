import { type Card, onStage } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import type { VoiceMovePlace } from "@shared/liveVoice";
import type { VoiceMove } from "@shared/voiceMoves";
import { cardSearchRefusal } from "../app/cardSearchRows";
import { cardReadyForCommands, scrollShownCard } from "../app/cardStage";
import { runWindowCommand, windowCommandRefusal } from "../app/shellCommands";
import { shownEntry } from "../app/stack";
import { cardsPutAside } from "../app/stackActions";
import { useShellStore } from "../app/store";

/** What a voice move came to in this window: refused in the window's words, or ran. */
export type VoiceMoveRun =
  | { ran: false; refusal: string }
  /** It ran; `target` is the card it brings to the front, `from` where that card stood. */
  | { ran: true; target?: string; from?: VoiceMovePlace };

const refused = (refusal: string): VoiceMoveRun => ({ ran: false, refusal });
const RAN: VoiceMoveRun = { ran: true };

/**
 * A call's voice moving through this window's cards (docs/live-voice.md,
 * "Moving through the cards"): each move runs as its command does from a key
 * or command search, through the same refusals, so the voice can do nothing
 * the captain's own keys could not.
 */
export function runVoiceMove(move: VoiceMove, card: string | undefined): VoiceMoveRun {
  // A message field's own keys page the card; the voice reaches the stage's scroll directly.
  if (move === "message.scroll-card-down" || move === "message.scroll-card-up")
    return scrollShownCard(move === "message.scroll-card-down" ? 1 : -1)
      ? RAN
      : refused(m.refuseCardScrollsNoFurther());
  // Go to a card opens command search to type in; the voice names the card instead,
  // and reaches a card off the stack too.
  if (move === "cards.go-to") return goToCard(card ?? "");
  const refusal = windowCommandRefusal(move);
  if (refusal !== null) return refused(refusal);
  // The voice only brings cards back: on a full stage the key would put every card aside.
  if (move === "cards.minimize-all") {
    const shell = useShellStore.getState();
    if (cardsPutAside(shell).length === 0) return refused(m.refuseNoCardIsPutAside());
    shell.bringBackEveryCard();
    return RAN;
  }
  runWindowCommand(move, "voice");
  return RAN;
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
 * through, and waiting on its author it is shown in front without going
 * back on the stack, as a click on it in Activity does. The first card in
 * the window's card list wins a tie.
 */
function goToCard(spoken: string): VoiceMoveRun {
  const said = wordsOf(spoken);
  if (said.length === 0) return refused(m.refuseSayWhichCard());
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
  if (!card) return refused(m.refuseNoCardMatches({ words: spoken.trim() }));
  const refusal = cardSearchRefusal(card, shell.thisMac);
  if (refusal !== null) return refused(refusal);
  const from: VoiceMovePlace | undefined = card.minimized
    ? "aside"
    : !onStage(card)
      ? "waiting"
      : held.has(card.id)
        ? "held-back"
        : undefined;
  if (from === "waiting") shell.openPastCard(card.id);
  else if (!shell.focusCard(card.id))
    return refused(m.refuseNoCardMatches({ words: spoken.trim() }));
  if (useShellStore.getState().view !== "home") useShellStore.getState().setView("home");
  return { ran: true, target: card.id, ...(from ? { from } : {}) };
}
