import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import { replyWithSettings } from "../../../src/shared/cardAnswerLines";
import type { CardAnswer } from "../../../src/shared/cards";
import type { HomeRead } from "../browserFreshHome";

const CARD_ID = "thread-settings-caret";
const LIFECYCLE_ID = "thread-settings-caret-1";

type Input = { title: string; reply: string; answer: string; settings: CardAnswer[] };

/** The card's thread, read when the card shows. */
export const asked: HomeRead[] = [["inf:cards:thread", [CARD_ID]]];

/**
 * A decision the captain answered in its thread, their reply carrying the
 * settings the card held, saved as a reply through the card saves it (their
 * words, then the settings, with the answers recorded beside the line): the
 * thread opens beside the card in a wide window.
 */
export default function seed(userDataDir: string, { title, reply, answer, settings }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    const cards = new CardStore(db);
    cards.upsert({
      id: CARD_ID,
      lifecycleId: LIFECYCLE_ID,
      author: "firstmate",
      meta: "firstmate",
      priority: 30,
      title,
      body:
        "<p>I recommend waiting a week so the login fix and the billing change ship together.</p>" +
        '<fieldset><legend>Which plan should ship?</legend><label><input type="radio" name="plan" value="one"> Ship Tuesday</label>' +
        '<label><input type="radio" name="plan" value="two"> Wait a week</label></fieldset>',
      status: "ready",
      createdAt: Date.now(),
      actions: [
        { id: "later", label: "Not now", variant: "secondary" },
        { id: "go", label: "Approve", variant: "primary", default: true },
      ],
    });
    const sent = cards.appendMessage({
      cardId: CARD_ID,
      who: "captain",
      text: replyWithSettings(reply, settings),
    });
    cards.observe({
      id: "thread-settings-caret-reply",
      kind: "message_ref",
      cardId: CARD_ID,
      lifecycleId: LIFECYCLE_ID,
      at: sent.at,
      actor: "captain",
      source: "thread",
      messageId: sent.id,
      payload: { messageId: sent.id, who: "captain", answers: settings, questionsGap: "absent" },
    });
    cards.appendMessage({ cardId: CARD_ID, who: "firstmate", text: answer });
  } finally {
    db.close();
  }
}
