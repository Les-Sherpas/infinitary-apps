// A user's report (INF-3734): a cut through the middle of an emoji left half
// of it behind and the first mate stopped answering. The fix asked for: cut
// text by whole characters wherever it gets truncated. These cases own what a
// cut keeps; firstmateContext.cuts.test.ts owns the turn that reads it.
import { describe, expect, it } from "vitest";
import { characterBoundary, cutAtSentenceOrWord, cutText, cutTextEnd } from "./textCut";

// 🧪 is U+1F9EA, written as two UTF-16 code units (D83E DDEA).
const TEST_TUBE = "🧪";

describe("cutText", () => {
  it("keeps the first max code units when the cut falls between characters", () => {
    expect(cutText(`abc${TEST_TUBE}def`, 5)).toBe(`abc${TEST_TUBE}`);
    expect(cutText("abcdef", 3)).toBe("abc");
    expect(cutText("abc", 10)).toBe("abc");
  });

  it("leaves out an emoji the cut would split, rather than keep half of it", () => {
    const text = `abc${TEST_TUBE}def`;
    expect(text.slice(0, 4).charCodeAt(3).toString(16)).toBe("d83e");
    expect(cutText(text, 4)).toBe("abc");
  });
});

describe("cutTextEnd", () => {
  it("keeps the last max code units, leaving out an emoji the cut would split", () => {
    const text = `abc${TEST_TUBE}def`;
    expect(cutTextEnd(text, 5)).toBe(`${TEST_TUBE}def`);
    expect(text.slice(-4).charCodeAt(0).toString(16)).toBe("ddea");
    expect(cutTextEnd(text, 4)).toBe("def");
    expect(cutTextEnd(text, 10)).toBe(text);
  });
});

describe("characterBoundary", () => {
  it("moves an index between the halves of an emoji past it, and leaves any other index alone", () => {
    const text = `abc${TEST_TUBE}def`;
    expect(characterBoundary(text, 4)).toBe(5);
    expect(characterBoundary(text, 3)).toBe(3);
    expect(characterBoundary(text, 5)).toBe(5);
    expect(characterBoundary(text, text.length)).toBe(text.length);
  });
});

// INF-15539: a call's card note cut through a word ("...those crews k…"), so
// the voice heard a fragment and none of the card's choices. Its words are to
// end at a sentence or a word end instead; cardNote.test.ts owns the note.
describe("cutAtSentenceOrWord", () => {
  const FOUND =
    "The export took four minutes for the largest team. Two of twelve runs failed when the page closed. Smaller teams saw no change.";

  it("keeps the last whole sentence that fits", () => {
    expect(cutAtSentenceOrWord(FOUND, 110)).toBe(
      "The export took four minutes for the largest team. Two of twelve runs failed when the page closed.",
    );
    expect(cutAtSentenceOrWord(FOUND, 60)).toBe(
      "The export took four minutes for the largest team.",
    );
  });

  it("ends a heading or a list item as it ends a sentence", () => {
    expect(
      cutAtSentenceOrWord("What changed\n- The footer moves up\n- The last card shows whole", 40),
    ).toBe("What changed\n- The footer moves up");
  });

  it("cuts after the last whole word when not even the first sentence fits", () => {
    expect(cutAtSentenceOrWord(FOUND, 33)).toBe("The export took four minutes for");
    expect(cutAtSentenceOrWord(FOUND, 32)).toBe("The export took four minutes for");
    expect(cutAtSentenceOrWord(FOUND, 31)).toBe("The export took four minutes");
  });

  it("cuts Chinese, written without spaces, at a sentence or between its words", () => {
    expect(cutAtSentenceOrWord("导出需要四分钟。两次运行失败了。较小的团队没有变化。", 20)).toBe(
      "导出需要四分钟。两次运行失败了。",
    );
    expect(cutAtSentenceOrWord("导出需要四分钟才能完成", 6)).toBe("导出需要四");
  });

  it("never keeps half an emoji or a word that does not fit", () => {
    expect(cutAtSentenceOrWord(`Tests pass ${TEST_TUBE}${TEST_TUBE} on every run`, 12)).toBe(
      "Tests pass",
    );
    expect(cutAtSentenceOrWord("Unbelievably long", 5)).toBe("");
  });

  // Found by cardNote.property.test.ts: Unicode ends a word at each slash of
  // a path, so the cut left "src/core/call" of a longer path.
  it("never keeps part of a path or a hyphenated word", () => {
    expect(cutAtSentenceOrWord("Open src/core/call/cardNote.ts to read it", 20)).toBe("Open");
    expect(cutAtSentenceOrWord("a four-minute wait", 10)).toBe("a");
  });
});
