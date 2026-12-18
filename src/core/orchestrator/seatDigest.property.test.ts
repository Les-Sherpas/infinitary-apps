import { describe, expect, it } from "vitest";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { digestEntry, SEAT_DIGEST_EXCERPT_CHARS, seatIdentity } from "./seatDigest";

// #1523 (INF-13577 part 2, docs/architecture.md §16 "Moving across
// backends"). Rule: every quoted excerpt a first mate move carries - the
// captain's words and the turn's closing words - is at most 280 characters,
// never splits a character in two, is the text itself when it fits, and
// otherwise keeps the text's own start and its own end with the middle cut.
// Each case is one turn's words built from the shapes real turns take:
// English, Japanese and Chinese words, emoji (two UTF-16 units each), line
// breaks, runs of spaces and closing questions, at lengths from empty to
// well past the bound.

const SEED = 0x1523;
const CASES = 2_000;
const PIECES = [
  "the",
  "composer",
  "fix",
  "checks failed on main.",
  "Should I start the composer fix now?",
  "Linux package step",
  "テスト",
  "修复",
  "合并请求",
  "🚀",
  "👍🏽",
  "🧑‍💻",
  "\n",
  "\n\n",
  "\t",
  "   ",
  "-",
  "PR #1523",
];

function isLoneSurrogate(text: string, index: number): boolean {
  const code = text.charCodeAt(index);
  if (code >= 0xd800 && code <= 0xdbff) {
    const next = text.charCodeAt(index + 1);
    return !(next >= 0xdc00 && next <= 0xdfff);
  }
  if (code >= 0xdc00 && code <= 0xdfff) {
    const previous = text.charCodeAt(index - 1);
    return !(previous >= 0xd800 && previous <= 0xdbff);
  }
  return false;
}

function words(next: () => number): string {
  const count = Math.floor(next() * 260);
  const parts: string[] = [];
  for (let index = 0; index < count; index += 1) parts.push(pickFrom(next, PIECES));
  return parts.join(next() < 0.5 ? " " : "");
}

describe("a move digest excerpt (#1523)", () => {
  it("fits the bound, splits no character, and keeps the text's start and end", () => {
    const next = seededRandom(SEED);
    let cut = 0;
    for (let index = 0; index < CASES; index += 1) {
      const said = words(next);
      const flat = said.replace(/\s+/g, " ").trim();
      const entry = digestEntry({
        seat: seatIdentity("claude", "c"),
        at: index,
        trigger: "operation",
        tools: [],
        said,
        failed: false,
      });
      const excerpt = entry.said ?? "";
      const context = `case ${index}: ${JSON.stringify(said)}`;
      expect(excerpt.length, context).toBeLessThanOrEqual(SEAT_DIGEST_EXCERPT_CHARS);
      for (let at = 0; at < excerpt.length; at += 1) {
        expect(isLoneSurrogate(excerpt, at), context).toBe(false);
      }
      if (flat.length <= SEAT_DIGEST_EXCERPT_CHARS) {
        expect(excerpt, context).toBe(flat);
        continue;
      }
      cut += 1;
      const gap = excerpt.indexOf(" … ");
      expect(gap, context).toBeGreaterThan(0);
      const start = excerpt.slice(0, gap);
      const end = excerpt.slice(gap + " … ".length);
      expect(flat.startsWith(start), context).toBe(true);
      expect(flat.endsWith(end), context).toBe(true);
      // Each end keeps most of its share: at most a trimmed space and half
      // of a split pair less than the 96 and 181 characters it is given.
      expect(start.length, context).toBeGreaterThanOrEqual(94);
      expect(end.length, context).toBeGreaterThanOrEqual(179);
    }
    // The seed reaches both sides of the bound.
    expect(cut).toBeGreaterThan(CASES / 4);
    expect(cut).toBeLessThan(CASES);
  });
});
