import { expect, test } from "@playwright/test";
import { envelopes, notes, open, option, share } from "./helpers";

/**
 * The captain's "multiplayer" (INF-14427): two people on one link at once see each other's votes and notes live,
 * and a person who has not voted on a question sees only how many voted (question 3, "After they vote").
 */
test("two browsers vote and write at once and see each other", async ({ browser }) => {
  const shared = await share(envelopes()[0]!);
  const one = await browser.newContext();
  const two = await browser.newContext();
  const first = await one.newPage();
  const second = await two.newPage();
  const [a, b] = await Promise.all([open(first, shared.url), open(second, shared.url)]);
  const under = (frame: typeof a) => frame.locator("[data-inf-vote-under]").first();

  await (await option(a, "sealed", "all")).click();
  await expect(under(a)).toContainText("Counted as Guest 1.");
  // The second browser has not voted: a count, never the split.
  await expect(under(b)).toHaveText("1 vote so far. Vote to see how it went.");
  await expect(b.locator("[data-inf-vote-count]")).toHaveCount(0);

  await Promise.all([
    option(b, "sealed", "title").then((title) => title.click()),
    (async () => {
      await notes(first);
      await first
        .getByPlaceholder("Your note. Everyone with the link sees it.")
        .fill("Sealed is the point.");
      await first.getByRole("button", { name: "Post" }).click();
    })(),
  ]);
  await expect(under(b)).toContainText("Counted as Guest 2.");
  // Both now see the split: one each.
  await expect(a.locator("[data-inf-vote-count]")).toHaveText(["1", "1", "0", "0"]);
  await expect(b.locator("[data-inf-vote-count]")).toHaveText(["1", "1", "0", "0"]);
  await expect((await notes(second)).locator(".note")).toContainText("Sealed is the point.");
  await one.close();
  await two.close();
});
