import { describe, expect, it } from "vitest";
import { PrivateDetailFinder } from "./privateDetails";

/**
 * The Share panel finds private details in a card's words and hides them (docs/card-links.md, "The Share panel"). Code
 * and style rules are not addresses, and a path that ends a sentence keeps the sentence's period out of it, so hiding
 * it never takes words the card needs (review of the share panel change).
 */

const finder = new PrivateDetailFinder(["Studio Mac"]);
const found = (text: string) => finder.find(text).map(({ kind, text }) => [kind, text]);

describe("private details in a card's words", () => {
  it.each([
    "Read it with std::fs and build it with Vec::new.",
    "Call self::create from the module.",
    "Call codec::b64 to read the token.",
    ".card::after { content: ''; } a::before { color: red; }",
  ])("finds no network address in code or a style rule: %s", (text) => {
    expect(found(text)).toEqual([]);
  });

  it("still finds IPv6 addresses that stand apart", () => {
    expect(found("The relay answered on fe80::1 and on 2001:db8:85a3:0:0:8a2e:370:7334.")).toEqual([
      ["address", "fe80::1"],
      ["address", "2001:db8:85a3:0:0:8a2e:370:7334"],
    ]);
  });

  it("leaves a sentence's last period or comma out of a path", () => {
    expect(
      found(
        "The log is in /Users/sam/Library/Logs/build.log. The copy is at ~/notes/plan.md, and C:\\Users\\sam\\plan.txt.",
      ),
    ).toEqual([
      ["path", "/Users/sam/Library/Logs/build.log"],
      ["path", "~/notes/plan.md"],
      ["path", "C:\\Users\\sam\\plan.txt"],
    ]);
    expect(found("Open file:///Users/sam/plan.md.")).toEqual([
      ["path", "file:///Users/sam/plan.md"],
    ]);
  });
});
