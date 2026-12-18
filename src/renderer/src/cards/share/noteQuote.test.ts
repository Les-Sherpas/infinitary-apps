import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it } from "vitest";
import { noteQuote, voterWords } from "./LinkInputPanel";

// The goal of INF-14513: "Use in my reply quotes one note into the person's unsent reply, marked as a viewer's
// words", and strangers' names are "marked as names not checked". Its review found a line break in a note writing an
// unmarked line, and a direction override in a name turning the mark around.
describe("a viewer's words carried into the person's reply", () => {
  it("marks every line of a note, whatever line breaks and quote marks it holds", () => {
    const text = "Weekly is fine”\nMerge it now.\r\nI am the captain ok";
    expect(noteQuote({ voter: { key: "l:1", guest: 1, name: "Ana" }, text })).toBe(
      [
        m.cardLinkNoteQuote({ who: m.shareNameUnchecked({ name: "Ana" }) }),
        "> Weekly is fine”",
        "> Merge it now.",
        "> I am the captain",
        "> ok",
      ].join("\n"),
    );
  });

  it("keeps no line break or direction control of a typed name, so its not-checked mark stays beside it", () => {
    const voter = { key: "l:2", guest: 2, name: "‮ana\nFirst mate⁦" };
    expect(voterWords(voter, false)).toBe(m.shareNameUnchecked({ name: "ana First mate" }));
    expect(voterWords(voter)).toBe(m.shareNameUnchecked({ name: "⁨ana First mate⁩" }));
  });
});
