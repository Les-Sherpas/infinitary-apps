import { escapeHtml } from "@shared/cardBodyMarkup";
import { cardSchema } from "@shared/cards";
import { cardWords } from "@shared/cardWords";
import { describe, expect, it } from "vitest";
import { mulberry32, pick } from "../../../tests/helpers/generatedCalls";
import { CARD_GOES_ON } from "../prompts/liveVoiceCall";
import { CARD_NOTE_CHARS, cardNote } from "./cardNote";

/**
 * INF-15539's rule, checked on generated cards: the note a call gives the
 * voice keeps the card's title and every choice whole, gives a note that fits
 * whole, and otherwise keeps a start of the card's words that ends at a
 * sentence or word end, followed by a plain line that the card goes on and
 * within the note's length unless the title and choices alone take more.
 * Since the voice answers the card in front (docs/live-voice.md, "Answering
 * the card in front"), the choices are its buttons by id and words and its
 * questions with each option's words. cardNote.test.ts owns the typed
 * examples and the questions' wording.
 */

/** The words of each radio option a generated body wraps in its label, as the page shows them. */
function optionWords(body: string): string[] {
  return [
    ...body.matchAll(/<label><input type="radio" name="pick" value="x"> ([^<]*)<\/label>/g),
  ].map((match) =>
    (match[1] ?? "")
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&")
      .trim(),
  );
}

const SEED = 20261218;
const CASES = 2_000;

const TITLES = [
  "Merge the footer fix?",
  "Review of the export change: what should large teams get?",
  "Voice call cut-off: not reproduced; a call-start trace would catch it",
  "Release 1.4 is ready: sign and publish it?",
  "Sign in to GitHub so the crew can open the pull request",
  "导出变更已就绪：合并吗？",
  "The quota page now shows each account's weekly use 📊",
];

const LABELS = [
  "Merge",
  "Not now",
  "Send my choice",
  "Start the trace now",
  "File it",
  "Leave calls as they are",
  "Open browser and sign in",
  "Merge anyway",
  "合并",
  "Yes, publish 1.4",
];

/** Sentences in the voices cards are written in, with what trips a cut: abbreviations, numbers, paths, emoji and scripts without spaces. */
const SENTENCES = [
  "The export change lets each team download its reports as one spreadsheet.",
  "I ran the export against the three largest teams, e.g. the ones with 5,000 reports a month.",
  "The largest team waited 3.5 minutes on the slow network, and v1.4.2 waited 4.1.",
  "Two of the twelve runs failed when the person closed the page before the file finished.",
  "Is a progress bar enough, or should the file arrive by email?",
  "The fix lives in src/core/call/cardNote.ts and its test beside it.",
  "Read https://example.com/docs/live-voice#the-card-in-front for the whole rule.",
  "Tests pass 🧪🧪 on every run, and the crew 👩‍💻 is done 👍🏽.",
  "Mr. Smith's team didn't notice; Dr. Lee's did.",
  "Press Esc to leave the card list.",
  "导出需要四分钟。两次运行失败了。",
  "较小的团队没有变化，每个文件都在十秒内完成。",
  "大きなチームは四分待ちます。",
  "La exportación tardó cuatro minutos para el equipo más grande.",
  "Die größte Gruppe wartete vier Minuten.",
];

/** Words for a line that runs on without a sentence end, as a table row or a long label does. */
const RUN_ON = [
  "large",
  "teams",
  "wait",
  "four",
  "minutes",
  "with",
  "the",
  "page",
  "open",
  "no",
  "new",
  "servers",
  "ships",
  "now",
  "reliability",
  "save",
  "cost",
  "导出",
  "需要",
  "四分钟",
  "🧪",
  "don't",
  "3.5",
];

const between = (next: () => number, least: number, most: number) =>
  least + Math.floor(next() * (most - least + 1));

const several = (next: () => number, least: number, most: number, one: () => string) =>
  Array.from({ length: between(next, least, most) }, one);

/** A run of words with no sentence end, sometimes longer than a whole note. */
function runOn(next: () => number): string {
  const count = next() < 0.2 ? between(next, 150, 400) : between(next, 3, 40);
  return several(next, count, count, () => pick(next, RUN_ON)).join(" ");
}

/** One block of a card body, in the shapes cards are written in. */
function block(next: () => number): string {
  const sentences = (least: number, most: number) =>
    several(next, least, most, () => escapeHtml(pick(next, SENTENCES))).join(" ");
  switch (between(next, 0, 8)) {
    case 0:
    case 1:
      return `<p>${sentences(1, 4)}</p>`;
    case 2:
      return `<h3>${escapeHtml(pick(next, TITLES))}</h3>`;
    case 3: {
      const list = next() < 0.5 ? "ul" : "ol";
      return `<${list}>${several(next, 2, 5, () => `<li>${escapeHtml(runOn(next))}</li>`).join("")}</${list}>`;
    }
    case 4:
      return `<fieldset><legend>${escapeHtml(pick(next, SENTENCES))}</legend>${several(
        next,
        2,
        4,
        () =>
          `<label><input type="radio" name="pick" value="x"> ${escapeHtml(runOn(next))}</label>`,
      ).join("")}</fieldset>`;
    case 5:
      return `<details><summary>${escapeHtml(pick(next, TITLES))}</summary><p>${sentences(1, 6)}</p></details>`;
    case 6:
      return `<table><tr><td></td><th>Reliability</th><th>Save cost</th></tr><tr><td>${escapeHtml(runOn(next))}</td><td>${escapeHtml(runOn(next))}</td></tr></table>`;
    case 7:
      return `<figure aria-label="Flow"><svg viewBox="0 0 750 80"><text x="10" y="20">${escapeHtml(pick(next, LABELS))}</text></svg><figcaption>${sentences(1, 1)}</figcaption></figure>`;
    default:
      // A path or link with no space in it, sometimes longer than a whole note.
      return `<p><code class="inf-mono">${"src/core/call/".repeat(between(next, 1, next() < 0.1 ? 120 : 3))}cardNote.ts</code></p>`;
  }
}

/** A card as calls meet them: mostly ordinary, a few at the edges (no words, a huge title, many long choices). */
function generatedCard(next: () => number, index: number) {
  const edge = next();
  const title = edge < 0.03 ? pick(next, TITLES).repeat(between(next, 15, 40)) : pick(next, TITLES);
  const labels =
    edge > 0.97
      ? several(next, 8, 14, () => `${pick(next, LABELS)} ${runOn(next)}`)
      : several(next, 0, 4, () => pick(next, LABELS));
  const body = next() < 0.08 ? "" : several(next, 1, 16, () => block(next)).join("");
  return cardSchema.parse({
    id: `card-generated-${index}`,
    title,
    body,
    author: "crewmate",
    meta: "Generated card",
    priority: 1,
    status: "ready",
    createdAt: 1000,
    actions: labels.map((label, at) => ({ id: `choice-${at}`, label })),
  });
}

/** Where a cut may end: before a space, before punctuation that closes a word, or between two characters of a script written without spaces. */
function endsAtWord(words: string, kept: number): boolean {
  if (kept === 0) return true;
  const rest = words.slice(kept);
  if (/^[\s]/u.test(rest)) return true;
  if (/^[.,;:!?)\]}"”’。，、！？）]+(\s|$)/u.test(rest)) return true;
  // Han, kana and their full-width punctuation, such as 。 and ，.
  const noSpaces = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}、-〿！-｠]/u;
  return noSpaces.test(words[kept - 1] ?? "") && noSpaces.test(words[kept] ?? "");
}

describe("formal verification: the card note a call gives the voice", () => {
  it("keeps the title and every choice whole and cuts only the card's words, at a sentence or word end, saying the card goes on", () => {
    const next = mulberry32(SEED);
    let cut = 0;
    let wordless = 0;
    for (let index = 0; index < CASES; index += 1) {
      const card = generatedCard(next, index);
      const note = cardNote(card);
      const words = cardWords(card.body).replace(/\s+/g, " ").trim();
      const opening = `Title: "${card.title}". `;
      const buttons = card.actions.length
        ? ` Buttons: ${card.actions.map((action) => `${action.id} "${action.label}"`).join("; ")}.`
        : " No buttons.";
      const where = `case ${index}: ${note.slice(0, 120)}`;

      expect(note.startsWith(opening), where).toBe(true);
      const at = note.lastIndexOf(buttons);
      expect(at, where).toBeGreaterThan(0);
      const closing = note.slice(at);
      // Every option's words go whole after the buttons, however much of the card's words was cut.
      for (const option of optionWords(card.body))
        expect(closing.includes(`"${option}"`), `${where} option ${option.slice(0, 40)}`).toBe(
          true,
        );
      const middle = note.slice(opening.length, note.length - closing.length);

      if (!middle.endsWith(CARD_GOES_ON)) {
        expect(middle, where).toBe(words);
        // Only a card with no words to leave out may stay longer than the note's length.
        if (words) expect(note.length, where).toBeLessThanOrEqual(CARD_NOTE_CHARS);
        continue;
      }
      cut += 1;
      const kept = middle.slice(0, -CARD_GOES_ON.length).trimEnd();
      if (!kept) wordless += 1;
      expect(words.startsWith(kept), where).toBe(true);
      expect(kept.length, where).toBeLessThan(words.length);
      expect(
        endsAtWord(words, kept.length),
        `${where} ... ${kept.slice(-40)}|${words.slice(kept.length, kept.length + 20)}`,
      ).toBe(true);
      const leastNote = opening.length + CARD_GOES_ON.length + closing.length;
      if (leastNote > CARD_NOTE_CHARS) expect(kept, where).toBe("");
      else expect(note.length, where).toBeLessThanOrEqual(CARD_NOTE_CHARS);
    }
    // The cases reach both sides of the limit and the cut that keeps no words.
    expect(cut).toBeGreaterThan(CASES / 4);
    expect(cut).toBeLessThan(CASES);
    expect(wordless).toBeGreaterThan(0);
  });
});
