import { describe, expect, test } from "vitest";
import { wordedNoteDone } from "./cardLeave.ts";
import { endedCloseOf, endedLineOf, endedLineWords, settledLineOf } from "./endedCard.ts";
import { inLanguage } from "./i18n/current.ts";

// INF-15156: an ended card's Close, its rest words and its ender line were
// typed English, so a window or phone in another language read them in English.
const REASON = "The crewmate on this task answered it under its own card.";

describe("an ended card's line", () => {
  test("saves its English beside the fact it was worded from, whatever the home's language", () => {
    expect(inLanguage("fr", () => endedLineOf("firstmate", REASON))).toEqual({
      line: "Your first mate ended this card: The crewmate on this task answered it under its own card. Nothing on it waits on you.",
      said: {
        m: "cardEndedLineFirstmateReason",
        a: { reason: "The crewmate on this task answered it under its own card" },
      },
    });
    expect(endedLineOf("crewmate", " ")).toEqual({
      line: "Its crewmate ended this card. Nothing on it waits on you.",
      said: { m: "cardEndedLineCrewmate" },
    });
    expect(inLanguage("de", () => settledLineOf("Use kWh, as the bills do.")).line).toBe(
      "Settled by your reply: Use kWh, as the bills do. Nothing on it waits on you.",
    );
  });

  test("reads in the window's language from its fact", () => {
    expect(inLanguage("fr", () => endedLineWords(endedLineOf("crewmate", REASON)))).toBe(
      "Son équipier a terminé cette carte : The crewmate on this task answered it under its own card. Rien n’y attend plus de vous.",
    );
    expect(inLanguage("ar", () => endedLineWords(endedLineOf("crewmate")))).toBe(
      "أنهى فرد الطاقم هذه البطاقة. لا شيء فيها بانتظارك.",
    );
  });

  test("on a card ended before its fact was saved reads as saved", () => {
    const line = "Its crewmate ended this card. Nothing on it waits on you.";
    expect(inLanguage("fr", () => endedLineWords({ line }))).toBe(line);
  });
});

describe("an ended card's Close", () => {
  test("reads Close in English, as it always did", () => {
    expect(endedCloseOf()).toMatchObject({
      label: "Close",
      restWords: "Close · nothing on it waits on you",
      closesTask: false,
    });
  });

  test("reads in the window's language whatever the home's", () => {
    const fromEnglishHome = endedCloseOf();
    expect(inLanguage("fr", () => wordedNoteDone(fromEnglishHome))).toEqual({
      label: "Fermer",
      restWords: "Fermer · rien n’y attend plus de vous",
    });
  });
});
