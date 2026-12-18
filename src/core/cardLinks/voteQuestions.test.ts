import { describe, expect, it } from "vitest";
import { voteQuestionsIn } from "./voteQuestions";

// The review of INF-14513: the page votes on a select's option under the browser's `option.value`, which for an
// option with no value attribute is its text with whitespace collapsed; the app must read the same value, or that
// option's votes land under an earlier version and its count never shows.
describe("a shared card's questions as the app reads them", () => {
  it("reads an option with no value attribute under its collapsed text, as the browser votes on it", () => {
    const html =
      '<select name="room"><option value="lib">The library</option>' +
      "<option>\n  Ana's   kitchen\t</option></select>";
    expect(voteQuestionsIn(html)).toEqual([
      {
        name: "room",
        many: false,
        options: [
          { value: "lib", label: "The library" },
          { value: "Ana's kitchen", label: "Ana's kitchen" },
        ],
      },
    ]);
  });
});
