import { type CardPlace, keepsCaptainTurn, shownToCaptain } from "@shared/cardPlace";
import { type Card, cardWord } from "@shared/cards";
import type { TaskGate } from "../storage/taskRecords";
import { isGate } from "../tasks/taskHolds";
import { cardEmitter } from "./cardIds";
import { asksAbout } from "./reviewCard";

/** Open is a lifecycle fact, not a witness that the captain has something to answer. */
export function idleCardFacts(
  cards: Iterable<Card>,
  placeOf: (id: string) => CardPlace | undefined,
  tasks: Parameters<typeof asksAbout>[2],
  taskId: string,
  gate: TaskGate | null,
  waiting: boolean,
  finished: boolean,
) {
  let decision = false;
  let any = false;
  let own = false;
  let aside = false;
  let shown = false;
  for (const card of cards) {
    const named = isGate(gate, "captain") && gate.ref === card.id;
    const about = asksAbout(card, taskId, tasks);
    if (!named && !about) continue;
    const holdsDecision = named || cardWord(card) === "decision";
    const crew = about && cardEmitter(card.id, card.taskId ?? taskId) === "crewmate";
    const place = placeOf(card.id);
    if (!keepsCaptainTurn(place)) continue;
    any = true;
    decision ||= holdsDecision;
    own ||= crew;
    if (holdsDecision || waiting || (finished && crew)) {
      if (shownToCaptain(place)) shown = true;
      else aside = true;
    }
  }
  return { decision, any, own, aside: aside && !shown };
}
