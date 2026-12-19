import { inLanguage } from "./i18n/current.ts";
import { SOURCE_LANGUAGE } from "./i18n/languages.ts";
import * as m from "./i18n/messages.generated.ts";
import type { Slot } from "./modelSlots.ts";

/** Board order, strongest first, as `SLOTS` holds it. */
const BOARD_ORDER: readonly Slot[] = ["premium", "high", "medium", "low"];

/**
 * The one wording of a level (docs/routing.md, "A level's words"). A level
 * names how hard a task is - Hard, Normal, Simple - so it is never read as
 * the reasoning, whose words are Low, Medium and High; On demand names the
 * level the captain asks for, since no work is sorted into it on its own. The
 * saved values (premium, high, medium, low) never change and never reach a
 * person.
 */

/** A level's word as a label, in the language the app speaks: On demand, Hard, Normal, Simple. */
export function levelWord(slot: Slot): string {
  switch (slot) {
    case "premium":
      return m.uiSlotPremium();
    case "high":
      return m.uiSlotHigh();
    case "medium":
      return m.uiSlotMedium();
    case "low":
      return m.uiSlotLow();
  }
}

/**
 * A level's label inside a sentence of the language the app speaks: only its
 * first letter goes to lower case, since a later word can be a noun that
 * keeps its capital, as German's Auf Abruf does.
 */
export function levelWordInSentence(slot: Slot): string {
  const word = levelWord(slot);
  return `${word.charAt(0).toLocaleLowerCase()}${word.slice(1)}`;
}

/**
 * A level's word inside an English sentence - on demand, hard, normal,
 * simple - read from the catalog's English label, so a renamed label renames
 * the sentences too.
 */
export function levelName(slot: Slot): string {
  return inLanguage(SOURCE_LANGUAGE, () => levelWordInSentence(slot));
}

export function levelModels(slot: Slot): string {
  const name = levelName(slot);
  return slot === "premium" ? `${name} models` : `models for ${name} tasks`;
}

export function levelModel(slot: Slot): string {
  const name = levelName(slot);
  return slot === "premium" ? `an ${name} model` : `a model for ${name} tasks`;
}

/**
 * The levels in board order as one phrase about the work they take:
 * "hard tasks", "hard and normal tasks", "on demand, hard and simple tasks" -
 * an on demand task is one the captain asked an on demand model for.
 */
export function levelList(slots: readonly Slot[]): string {
  const names = BOARD_ORDER.filter((slot) => slots.includes(slot)).map(levelName);
  return names.length === 0 ? "" : `${joined(names)} tasks`;
}

function joined(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/**
 * A level as the first mate reads it: the value its tools take, then the
 * word the captain reads, "high (Hard)" or "premium (On demand)", so what it
 * says matches the screen.
 */
export function levelForFirstmate(slot: Slot): string {
  return `${slot} (${inLanguage(SOURCE_LANGUAGE, () => levelWord(slot))})`;
}
