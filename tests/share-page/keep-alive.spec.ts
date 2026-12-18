import { expect, test } from "@playwright/test";
import { envelope, open, option, share } from "./helpers";

/**
 * The bug this guards: the page kept its live connection with a JSON ping, which the share service refuses as a bad
 * message, so the service closed an open page's connection on its eleventh keep-alive, about five and a half minutes
 * in. The service answers only the bare text `ping`, with `pong`, and never counts it (docs/share-service.md in the
 * service's own repository, "GET /v1/links/:id/live").
 */
test("a page left open past ten keep-alives keeps its live connection and still counts a vote", async ({
  page,
}) => {
  const heard: string[] = [];
  page.on("websocket", (socket) => {
    socket.on("framereceived", (frame) => heard.push(String(frame.payload)));
  });
  await page.clock.install();
  const shared = await share(envelope(0));
  const frame = await open(page, shared.url);
  // The keep-alive starts as the live connection opens, which the service's welcome answers.
  await expect.poll(() => heard.some((text) => text.includes('"t":"welcome"'))).toBe(true);

  // Six minutes at one keep-alive each 30 s: twelve, past the ten refusals after which the service closes a socket.
  await page.clock.runFor(6 * 60_000);
  await expect
    .poll(() => heard.filter((text) => text === "pong").length, {
      message: "the service answered more than ten keep-alives",
    })
    .toBeGreaterThan(10);
  await expect(page.locator(".banner")).toBeHidden();

  await (await option(frame, "pace", "monthly")).click();
  await expect(frame.locator("[data-inf-vote-mine]")).toHaveCount(1);
});
