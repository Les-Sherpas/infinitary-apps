import { expect, test } from "@playwright/test";
import {
  decide,
  end,
  envelope,
  open,
  option,
  pause,
  reports,
  revisit,
  share,
  update,
  visit,
} from "./helpers";
import { SHARE_TEST } from "./server";

/** Every state a link's page can be in besides open: as the plan's preview drew them on INF-14427. */

test("a link without its key is incomplete", async ({ page }) => {
  const shared = await share(envelope(1));
  await visit(page, `${SHARE_TEST.page}/c/${shared.id}`);
  await expect(page.getByRole("heading", { name: "This link is incomplete" })).toBeVisible();
});

test("a key that does not open the card says so", async ({ page }) => {
  const shared = await share(envelope(1));
  const wrong = `${shared.url.split("#")[0]}#${"A".repeat(43)}`;
  await visit(page, wrong);
  await expect(page.getByRole("heading", { name: "This link does not open" })).toBeVisible();
});

/**
 * The captain's pick on INF-14511's question: no engine keeps a framed card's scripts from reaching another computer,
 * so a card carrying any shows the warning page, never the card. The saved plan card carries its playable preview.
 */
test("a card with scripts of its own shows the warning page instead of the card", async ({
  page,
}) => {
  const shared = await share(envelope(2));
  await visit(page, shared.url);
  await expect(
    page.getByRole("heading", { name: "This card cannot be shown on the web" }),
  ).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
});

test("an ended link is gone, live and on a new visit", async ({ page }) => {
  const shared = await share(envelope(1));
  await open(page, shared.url);
  await end(shared);
  await expect(page.getByRole("heading", { name: "This link has ended" })).toBeVisible();
  await revisit(page);
  await expect(page.getByRole("heading", { name: "This link has ended" })).toBeVisible();
});

test("a paused link is hidden", async ({ page }) => {
  const shared = await share(envelope(1));
  await open(page, shared.url);
  await pause(shared);
  await expect(page.getByRole("heading", { name: "This page is paused" })).toBeVisible();
});

test("an updated card draws its new version and says so", async ({ page }) => {
  const card = envelope(1);
  const shared = await share(card);
  await open(page, shared.url);
  await update(shared, {
    ...card,
    title: "WebKit: the second version",
    html: "<p>The second version.</p>",
  });
  await expect(
    page.getByText("The person who shared it updated this card.", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 1, name: "WebKit: the second version" }),
  ).toBeVisible();
  await expect(
    page.frameLocator(".card-body iframe").getByText("The second version."),
  ).toBeVisible();
});

test("a decided card closes voting and shows what was decided", async ({ page }) => {
  const shared = await share(envelope(0));
  const frame = await open(page, shared.url);
  await decide(shared, "Approve and build");
  await expect(page.locator(".banner")).toHaveText(
    "Sam has decided: Approve and build. Voting is closed.",
  );
  await expect(page.getByRole("button", { name: /Approve and build/ })).toBeDisabled();
  await (await option(frame, "pace", "monthly")).click();
  await expect(frame.locator("[data-inf-vote-mine]")).toHaveCount(0);
});

test("Report sends the link's key and reason after the check", async ({ page }) => {
  const shared = await share(envelope(1));
  await open(page, shared.url);
  await page.getByRole("button", { name: "Report this page" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("It is a scam or asks for passwords").check();
  await dialog.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByText("Thanks. Your report was sent.")).toBeVisible();
  expect(await reports()).toContainEqual(
    expect.objectContaining({ link: shared.id, key: shared.key, reason: "scam" }),
  );
});

/** Finding F20: a script in an attribute alone is a script, so a card whose only one is an onclick gets the warning. */
test("a card whose only script is an onclick attribute shows the warning page", async ({
  page,
}) => {
  const shared = await share({
    ...envelope(1),
    html: `<p>Press <button type="button" onclick="this.textContent='ran'">here</button>.</p>`,
  });
  await visit(page, shared.url);
  await expect(
    page.getByRole("heading", { name: "This card cannot be shown on the web" }),
  ).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
});

/**
 * Finding F19: when the author updates an open link to a version with scripts, the page turns into the warning page
 * and closes its live connection, so nothing more is drawn into a page that is gone.
 */
test("an update to a version with scripts shows the warning page and closes the live connection", async ({
  page,
}) => {
  const card = envelope(1);
  const shared = await share(card);
  const socket = page.waitForEvent("websocket");
  await open(page, shared.url);
  const live = await socket;
  const closed = new Promise<void>((resolve) => live.on("close", () => resolve()));
  await update(shared, { ...card, html: `${card.html}<script>document.title = "ran"</script>` });
  await expect(
    page.getByRole("heading", { name: "This card cannot be shown on the web" }),
  ).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  await closed;
});
