import { expect, test } from "@playwright/test";
import { decide, end, envelopes, open, option, pause, share, update } from "./helpers";
import { SHARE_TEST } from "./server";

/** Every state a link's page can be in besides open: as the plan's preview drew them on INF-14427. */

test("a link without its key is incomplete", async ({ page }) => {
  const shared = await share(envelopes()[1]!);
  await page.goto(shared.url.split("#")[0]!);
  await expect(page.getByRole("heading", { name: "This link is incomplete" })).toBeVisible();
});

test("a key that does not open the card says so", async ({ page }) => {
  const shared = await share(envelopes()[1]!);
  const wrong = `${shared.url.split("#")[0]}#${"A".repeat(43)}`;
  await page.goto(wrong);
  await expect(page.getByRole("heading", { name: "This link does not open" })).toBeVisible();
});

/**
 * The captain's pick on INF-14511's question: no engine keeps a framed card's scripts from reaching another computer,
 * so a card carrying any shows the warning page, never the card. The saved plan card carries its playable preview.
 */
test("a card with scripts of its own shows the warning page instead of the card", async ({
  page,
}) => {
  const shared = await share(envelopes()[2]!);
  await page.goto(shared.url);
  await expect(
    page.getByRole("heading", { name: "This card cannot be shown on the web" }),
  ).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
});

test("an ended link is gone, live and on a new visit", async ({ page }) => {
  const shared = await share(envelopes()[1]!);
  await open(page, shared.url);
  await end(shared);
  await expect(page.getByRole("heading", { name: "This link has ended" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "This link has ended" })).toBeVisible();
});

test("a paused link is hidden", async ({ page }) => {
  test.skip(
    Boolean(process.env.SHARE_SERVICE),
    "Pausing takes three networks' reports; the stand-in stands in for them",
  );
  const shared = await share(envelopes()[1]!);
  await open(page, shared.url);
  await pause(shared);
  await expect(page.getByRole("heading", { name: "This page is paused" })).toBeVisible();
});

test("an updated card draws its new version and says so", async ({ page }) => {
  const card = envelopes()[1]!;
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
  const shared = await share(envelopes()[0]!);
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
  test.skip(
    Boolean(process.env.SHARE_SERVICE),
    "The service keeps reports for operators; the stand-in lists them",
  );
  const shared = await share(envelopes()[1]!);
  await open(page, shared.url);
  await page.getByRole("button", { name: "Report this page" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("It is a scam or asks for passwords").check();
  await dialog.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByText("Thanks. Your report was sent.")).toBeVisible();
  const reports = (await (await fetch(`${SHARE_TEST.page}/stand-in/reports`)).json()) as {
    id: string;
    key: string;
    reason: string;
  }[];
  expect(reports).toContainEqual({ id: shared.id, key: shared.key, reason: "scam" });
});
