import { cardSchema } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { cardNote } from "./cardNote";

/**
 * INF-15539: on a call the voice gets the card in front's title, words and
 * choices (docs/live-voice.md, "The card in front"), but a long card's note
 * was cut through a word ("...those crews k…") and lost every choice. The
 * title and choices are to go whole, the words to end at a sentence or a
 * word, and the note to say in plain words that the card goes on.
 */

const card = (fields: { title: string; body: string; labels: string[] }) =>
  cardSchema.parse({
    id: "card-export-review",
    title: fields.title,
    body: fields.body,
    author: "crewmate",
    meta: "Export reports as one spreadsheet",
    priority: 1,
    status: "ready",
    createdAt: 1000,
    actions: fields.labels.map((label, index) => ({ id: `choice-${index}`, label })),
  });

const REVIEW = card({
  title: "Review of the export change: what should large teams get?",
  labels: ["Not now", "Send my choice"],
  body: [
    "<p>The export change lets each team download its reports as one spreadsheet, so people no longer copy rows by hand every Friday.</p>",
    "<p>I ran the export against the three largest teams in the test company, with real report sizes and the slowest network we support.</p>",
    "<h3>What the measurement found</h3>",
    "<ul><li>The largest team waited three minutes and fifty seconds on the slow network</li>",
    "<li>Two of the twelve runs failed when the person closed the page before the file finished</li>",
    "<li>Smaller teams saw no change: every file came in under ten seconds</li></ul>",
    "<p>One choice waits. Only teams with more than five thousand reports a month would notice its outcome, and today four customers are that large.</p>",
    "<fieldset><legend>What should a team with more than five thousand reports get?</legend>",
    '<label><input type="radio" name="large" value="leave"> Leave it as built, with a progress bar</label>',
    '<label><input type="radio" name="large" value="split"> Split the export into one file per month</label>',
    '<label><input type="radio" name="large" value="email"> Email a link when the file is ready</label></fieldset>',
    "<details><summary>What the other options would change</summary>",
    "<p>Splitting by month keeps everything on the page and needs no new servers, but a yearly report becomes twelve downloads that someone has to join together in their own spreadsheet program.</p>",
    "<p>Emailing a link needs a background worker, a place to keep the finished files for a week, and a new email template that the support team has to review before it goes out.</p>",
    "<p>Leaving it as built is the cheapest, and the progress bar already tells people how long is left, but four minutes is longer than most people keep a page open.</p></details>",
  ].join(""),
});

describe("the card note a call gives the voice", () => {
  it("gives a card that fits whole, with its title, words and choices", () => {
    const merge = card({
      title: "Merge the footer fix?",
      body: "<p>The footer no longer overlaps the last card on small windows.</p>",
      labels: ["Merge", "Not now"],
    });
    expect(cardNote(merge)).toBe(
      'Title: "Merge the footer fix?". The footer no longer overlaps the last card on small windows. Choices: Merge, Not now.',
    );
  });

  it("keeps a long card's title and every choice whole, ends its words where a sentence or heading ends and says the card goes on", () => {
    expect(cardNote(REVIEW)).toBe(
      'Title: "Review of the export change: what should large teams get?". ' +
        "The export change lets each team download its reports as one spreadsheet, so people no longer copy rows by hand every Friday. " +
        "I ran the export against the three largest teams in the test company, with real report sizes and the slowest network we support. " +
        "What the measurement found " +
        "- The largest team waited three minutes and fifty seconds on the slow network " +
        "- Two of the twelve runs failed when the person closed the page before the file finished " +
        "- Smaller teams saw no change: every file came in under ten seconds " +
        "One choice waits. Only teams with more than five thousand reports a month would notice its outcome, and today four customers are that large. " +
        "What should a team with more than five thousand reports get? " +
        "Leave it as built, with a progress bar Split the export into one file per month Email a link when the file is ready " +
        "What the other options would change " +
        "(The card goes on past here; you were not given the rest.) Choices: Not now, Send my choice.",
    );
  });
});
