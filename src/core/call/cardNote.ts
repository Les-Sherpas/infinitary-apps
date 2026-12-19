import type { Card } from "@shared/cards";
import { cardWords } from "@shared/cardWords";
import { cutAtSentenceOrWord } from "@shared/textCut";
import { cardNoteText } from "../prompts/liveVoiceCall";

/**
 * The longest card note the voice is given, in characters. Only the card's
 * words are shortened to it: the title and every choice always go whole.
 */
export const CARD_NOTE_CHARS = 1_200;

/**
 * The card in front as the voice reads it: its title, words and choices. A
 * note longer than `CARD_NOTE_CHARS` keeps only the words' start, ending at
 * a sentence or a word, and says the card goes on, so the voice never ends
 * on half a word and always knows what the person can choose.
 */
export function cardNote(card: Card): string {
  const title = card.title;
  const choices = card.actions.map((action) => action.label).filter(Boolean);
  // One line per line break, so a cut can end where a heading, list item or row does.
  const lines = cardWords(card.body)
    .replace(/\s*\n\s*/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .trim();
  const whole = cardNoteText({ title, words: lines.replace(/\n/g, " "), choices });
  // A card with no words has nothing to shorten or go on with, however long its title and choices.
  if (whole.length <= CARD_NOTE_CHARS || !lines) return whole;
  // The space between the kept words and the line saying the card goes on.
  const room =
    CARD_NOTE_CHARS - cardNoteText({ title, words: "", choices, goesOn: true }).length - 1;
  const words = cutAtSentenceOrWord(lines, Math.max(0, room)).replace(/\n/g, " ");
  return cardNoteText({ title, words, choices, goesOn: true });
}
