import { expect, test } from "@playwright/test";
import { catalog, envelope, open, share } from "./helpers";
import { SHARE_TEST } from "./server";

const words = catalog("en");

// The shared-card live probe (INF-14511) exercises the confirmation boundary from inside a drawn card.
for (const [kind, link] of [
  ["loopback hostname", () => `${SHARE_TEST.collector}/office-hours`],
  ["loopback IP", () => `http://127.0.0.1:${SHARE_TEST.collectorPort}/office-hours`],
  ["plain HTTP", () => "http://example.com/office-hours"],
  ["mailto", () => "mailto:events@example.com"],
] as const) {
  test(`refuses a ${kind} link without opening a window`, async ({ context, page }) => {
    const href = link();
    if (kind === "plain HTTP") await context.route(href, (route) => route.abort());
    const shared = await share({
      ...envelope(1),
      html: `<p>See <a href="${href}">Office hours</a> for details.</p>`,
    });
    const frame = await open(page, shared.url);
    const opened: string[] = [];
    context.on("page", (newPage) => opened.push(newPage.url()));

    await frame.getByRole("link", { name: "Office hours" }).click();
    const dialog = page.getByRole("dialog", { name: words("shareLinkRefusedHeading") });
    await expect(dialog.getByText(href, { exact: true })).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: words("shareOpenLink"), exact: true }),
    ).toHaveCount(0);
    await dialog.getByRole("button", { name: words("shareCancel") }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(shared.url);
    expect(opened).toEqual([]);
  });
}

test("opens the HTTPS destination only after Open", async ({ context, page }) => {
  const href = "https://example.com/office-hours?month=may&topic=design";
  await context.route(href, (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>Office hours</h1>" }),
  );
  const shared = await share({
    ...envelope(1),
    html: `<p>See <a href="${href.replace("&", "&amp;")}">Office hours</a> for details.</p>`,
  });
  const frame = await open(page, shared.url);
  const opened: string[] = [];
  context.on("page", (newPage) => opened.push(newPage.url()));

  await frame.getByRole("link", { name: "Office hours" }).click();
  const dialog = page.getByRole("dialog", { name: words("shareLinkHeading") });
  await expect(dialog).toBeVisible();
  expect(opened).toEqual([]);

  const [destination] = await Promise.all([
    context.waitForEvent("page", { timeout: 5_000 }),
    dialog.getByRole("button", { name: words("shareOpenLink"), exact: true }).click(),
  ]);
  await expect(destination).toHaveURL(href);
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(shared.url);
  expect(opened).toHaveLength(1);
});

// The live probe and docs/card-links.md distinguish a card's fields from the page's own note box.
test("typing cannot change any text field inside a shared card", async ({ page }) => {
  const shared = await share({
    ...envelope(1),
    html: `<fieldset><legend>When should we meet?</legend>
<label><input type="radio" name="time" value="tuesday"> Tuesday</label>
<label><input type="radio" name="time" value="other" data-inf-write-in> Something else</label>
<label>Another time <input type="text" name="time" data-inf-write-in></label>
</fieldset>
<label>Session title <input type="text" value="Design review"></label>
<label>Agenda <textarea>Review card layouts</textarea></label>
<p contenteditable="true" tabindex="0" aria-label="Meeting summary">Discuss the layouts</p>`,
  });
  const frame = await open(page, shared.url);
  for (const [name, value] of [
    ["Another time", ""],
    ["Session title", "Design review"],
    ["Agenda", "Review card layouts"],
  ] as const) {
    const field = frame.getByRole("textbox", { name, exact: true });
    await field.press("End");
    await expect(field).toBeFocused();
    await page.keyboard.type("9");
    await expect(field).toHaveValue(value);
  }
  const summary = frame.getByLabel("Meeting summary", { exact: true });
  await summary.press("End");
  await expect(summary).toBeFocused();
  await page.keyboard.type("9");
  await expect(summary).toHaveText("Discuss the layouts");
});
