import { expect, type Page, test } from "@playwright/test";
import { catalog, envelope, open, option, share } from "./helpers";

/**
 * Review INF-14678's coverage at b3d5dc3, from the plan on INF-14427 ("the page says what happened" for every state):
 * each refusal the share service sends a vote, each reason it closes the live connection, and a bot check whose script
 * never loads end in the page's own words from the catalog, never in silence. The service's messages come through the
 * page's real live connection, with one message answered or the connection closed on the service's behalf.
 */

const words = catalog("en");

/** Answers the page's next vote with the service's refusal `error`; everything else goes to the service. */
async function refuseVotes(page: Page, error: string): Promise<void> {
  await page.routeWebSocket(/\/v1\/links\/.*\/live/, (socket) => {
    const service = socket.connectToServer();
    socket.onMessage((message) => {
      // The page's keep-alive is the bare text `ping`, which is not JSON.
      if (message !== "ping" && JSON.parse(String(message)).t === "vote")
        socket.send(JSON.stringify({ t: "error", error, for: "vote" }));
      else service.send(message);
    });
    service.onMessage((message) => socket.send(message));
  });
}

// The service's refusals of a vote (the share service's error names) and the catalog line the page says for each.
const REFUSALS: [string, string][] = [
  ["verify-failed", "shareVerifyFailed"],
  ["not-configured", "shareVerifyFailed"],
  ["verify-first", "shareVerifyAgain"],
  ["full", "shareFull"],
  ["voting-closed", "shareVotingClosed"],
  ["questions-full", "shareQuestionsFull"],
  ["votes-per-minute", "shareTooFast"],
  ["bad-message", "shareNotSent"],
];

for (const [error, key] of REFUSALS)
  test(`a vote the service refuses as ${error} says so and counts nothing`, async ({ page }) => {
    await refuseVotes(page, error);
    const shared = await share(envelope(0));
    const frame = await open(page, shared.url);
    await (await option(frame, "pace", "monthly")).click();
    await expect(page.locator(".toast")).toHaveText(words(key));
    await expect(frame.locator("[data-inf-vote-mine]")).toHaveCount(0);
  });

// The service's close codes (share service, "Live connection") and whether the page offers to reconnect.
const CLOSES: [number, string, boolean][] = [
  [4004, "shareLiveBusy", true],
  [4005, "shareLiveTooFast", true],
  [4006, "shareLiveIdle", true],
  [4007, "shareLiveDay", false],
  [4008, "shareLiveRefused", false],
  [1011, "shareLiveLost", true],
];

for (const [code, key, reconnect] of CLOSES)
  test(`a live connection the service closes with ${code} says why`, async ({ page }) => {
    let close: (() => Promise<void>) | undefined;
    await page.routeWebSocket(/\/v1\/links\/.*\/live/, (socket) => {
      const service = socket.connectToServer();
      socket.onMessage((message) => service.send(message));
      service.onMessage((message) => socket.send(message));
      close = () => socket.close({ code, reason: "stand-in" });
    });
    const shared = await share(envelope(1));
    await open(page, shared.url);
    await expect.poll(() => close !== undefined).toBe(true);
    await close?.();
    await expect(page.locator(".banner")).toContainText(words(key));
    await expect(
      page.locator(".banner").getByRole("button", { name: words("shareReconnect") }),
    ).toHaveCount(reconnect ? 1 : 0);
  });

test("a bot check whose script never loads says so and counts nothing", async ({ page }) => {
  await page.context().route("**/turnstile-stand-in.js", (route) => route.abort());
  const shared = await share(envelope(0));
  const frame = await open(page, shared.url);
  await (await option(frame, "pace", "monthly")).click();
  await expect(page.locator(".toast")).toHaveText(words("shareVerifyFailed"));
  await expect(frame.locator("[data-inf-vote-mine]")).toHaveCount(0);
});
