import { expect, type Page, test } from "@playwright/test";
import { envelopes, notes, open, option, phone, share } from "./helpers";

/**
 * The page a shared link opens, as the captain asked on INF-14427: the card drawn as the app draws it, working at a
 * phone's and a desktop's width, votes on its options and buttons, and notes on its words, parts and picture places.
 */

const evidence = process.env.SHARE_PAGE_EVIDENCE;

async function picture(page: Page, name: string): Promise<void> {
  if (evidence)
    await page.screenshot({
      path: `${evidence}/${test.info().project.name}-${name}.png`,
      fullPage: false,
    });
}

test("a saved plan card draws whole, with its questions and buttons", async ({ page }) => {
  const plan = envelopes()[0]!;
  const shared = await share(plan);
  const frame = await open(page, shared.url);
  await expect(page.getByRole("heading", { level: 1, name: plan.title })).toBeVisible();
  await expect(page.getByText("Shared by Sam")).toBeVisible();
  // Its words, a tradeoff chart's option and a question's option, drawn by the app's own card sheet.
  await expect(frame.getByText("1. How much of a shared card may our server read?")).toBeAttached();
  await expect(frame.locator('input[type="radio"][name="sealed"]').first()).toBeAttached();
  await expect(page.getByRole("heading", { name: "What would you do?" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve and build" })).toBeVisible();
  await expect(page.getByText("Sam decides. Votes and notes only inform.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Report this page" })).toBeVisible();
  // A phone's width puts the notes in a sheet behind a tab; a desktop's beside the card.
  if (phone(page)) {
    await expect(page.locator(".rail")).toBeHidden();
    await expect(page.locator(".tab")).toHaveText("Add a note");
  } else {
    const card = await page.locator(".card").boundingBox();
    const rail = await page.locator(".rail").boundingBox();
    expect(rail && card && rail.x > card.x + card.width - 1).toBe(true);
  }
  await picture(page, "plan");
});

test("a vote counts at once, shows the split only after voting, and can be taken back", async ({
  page,
}) => {
  const plan = envelopes()[0]!;
  const shared = await share(plan);
  const frame = await open(page, shared.url);
  const sealedAll = await option(frame, "sealed", "all");
  await expect(frame.locator("[data-inf-vote-under]").first()).toHaveText("No votes yet.");
  await sealedAll.click();
  // The bot check passes in the stand-in, and the vote lands.
  await expect(frame.locator("[data-inf-vote-mine]")).toHaveCount(1);
  await expect(frame.locator("[data-inf-vote-count]").first()).toBeVisible();
  // Names stay on the page: the line in the card's frame never says who.
  await expect(frame.locator("[data-inf-vote-under]").first()).toContainText("Your vote counts.");
  await picture(page, "voted");
  // Say why starts a note on the question itself.
  await frame.getByRole("button", { name: "Say why" }).first().click();
  await expect(page.locator(".rail .anchor")).toContainText(
    "1. How much of a shared card may our server read?",
  );
  if (phone(page)) await page.keyboard.press("Escape");
  await frame.getByRole("button", { name: "Take it back" }).click();
  await expect(frame.locator("[data-inf-vote-mine]")).toHaveCount(0);
  await expect(frame.locator("[data-inf-vote-count]")).toHaveCount(0);
  // A press on the card's button is a vote too, never an action.
  await page.getByRole("button", { name: "Approve and build" }).click();
  await expect(page.getByRole("button", { name: /Approve and build/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator(".card-foot .under")).toContainText("Counted as Guest 1.");
});

test("a note on selected words shows in the notes and lights its words", async ({ page }) => {
  const decision = envelopes()[1]!;
  const shared = await share(decision);
  const frame = await open(page, shared.url);
  const words = frame.getByText("I recommend drawing without the card's scripts.", {
    exact: false,
  });
  // A person drags across the paragraph's first line; the frame reports the selection once the pointer lifts.
  const box = (await words.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + Math.min(box.width - 2, 260), box.y + 8, { steps: 8 });
  await page.mouse.up();
  // The frame reports the selection; the page offers a note beside it.
  await page.locator(".offer").click();
  const rail = page.locator(".rail");
  await expect(rail.locator(".anchor")).toContainText("recommend drawing without");
  await page.getByPlaceholder("Your name (optional)").fill("Ada");
  await page
    .getByPlaceholder("Your note. Everyone with the link sees it.")
    .fill("Agreed: words matter more than motion.");
  await page.getByRole("button", { name: "Post" }).click();
  const note = rail.locator(".note").first();
  await expect(note).toContainText("Agreed: words matter more than motion.");
  await expect(note).toContainText("Ada (name not checked)");
  await expect(note.locator(".at")).toContainText("recommend drawing without");
  await expect(page.locator(".tab")).toHaveText(/Notes · 1/);
  await picture(page, "note");
  // A flat reply under it, and the writer may delete it.
  await note.getByRole("button", { name: "Reply" }).click();
  await page
    .getByPlaceholder("Your note. Everyone with the link sees it.")
    .fill("And phones still open it.");
  await page.getByRole("button", { name: "Post" }).click();
  await expect(rail.locator(".note.reply")).toContainText("And phones still open it.");
  await note.getByRole("button", { name: "Delete" }).click();
  await expect(rail.locator(".note")).toHaveCount(0);
});

test("pointing at a part starts a note on it", async ({ page }) => {
  const shared = await share(envelopes()[1]!);
  const frame = await open(page, shared.url);
  const rail = await notes(page);
  await rail.getByRole("button", { name: "Point at" }).click();
  await frame.getByText("In Safari's engine, WebKit", { exact: false }).click();
  await expect(page.locator(".rail .anchor")).toContainText("In Safari's engine, WebKit");
  await page.getByPlaceholder("Your note. Everyone with the link sees it.").fill("Which iPhones?");
  await page.getByRole("button", { name: "Post" }).click();
  await expect(page.locator(".rail .note .at")).toContainText("In Safari's engine");
});

test("a picture's place takes a note", async ({ page }) => {
  const shared = await share(envelopes()[1]!);
  const frame = await open(page, shared.url);
  await frame.locator("figure svg").first().click();
  const viewer = page.locator("dialog.viewer");
  await expect(viewer).toBeVisible();
  const box = await viewer.locator("img").boundingBox();
  if (!box) throw new Error("The picture viewer drew no picture");
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 140, box.y + 60, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator(".rail .anchor")).toContainText("A place in:");
  await page
    .getByPlaceholder("Your note. Everyone with the link sees it.")
    .fill("This row is the problem.");
  await page.getByRole("button", { name: "Post" }).click();
  await expect(page.locator(".rail .note .at")).toContainText("A place in:");
});

test("a link in the card asks first and shows its whole address", async ({ page }) => {
  const card = {
    ...envelopes()[1]!,
    html: '<p>Read <a href="https://example.com/a/long/path?with=query&and=more">the source</a>.</p>',
  };
  const shared = await share(card);
  const frame = await open(page, shared.url);
  const opened = page
    .context()
    .waitForEvent("page", { timeout: 1_000 })
    .catch(() => undefined);
  await frame.getByRole("link", { name: "the source" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Open this address?");
  await expect(dialog.locator(".address")).toHaveText(
    "https://example.com/a/long/path?with=query&and=more",
  );
  // Nothing opened before the person said so.
  expect(await opened).toBeUndefined();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
});

test("a note's words stay words, whatever they hold", async ({ page }) => {
  const shared = await share(envelopes()[1]!);
  await open(page, shared.url);
  await notes(page);
  const hostile = `<img src=x onerror="document.title='owned'"><script>document.title='owned'</script>`;
  await page.getByPlaceholder("Your name (optional)").fill(`<b>Mallory</b>`);
  await page.getByPlaceholder("Your note. Everyone with the link sees it.").fill(hostile);
  await page.getByRole("button", { name: "Post" }).click();
  const note = page.locator(".rail .note").first();
  await expect(note.locator(".words")).toHaveText(hostile);
  await expect(note).toContainText("<b>Mallory</b> (name not checked)");
  await expect(note.locator("img, script")).toHaveCount(0);
  await expect(note.locator("b")).toHaveText("<b>Mallory</b> (name not checked)");
  expect(await page.title()).not.toBe("owned");
});
