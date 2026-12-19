import { DEFAULT_TAILSCALE_STATUS, type TailscaleStatus } from "@shared/tailscale";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { CONTROL_REFUSED, WITH_LINK } from "../fixtures/tailscale-status/needsLoginLines";
import { fakeBridge } from "./bridge";
import { button, gone, openDevices, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Outside issue #2113: built-in Tailscale waited for sign-in with no link, and
 * Settings -> Devices said to sign in on Tailscale's page with nothing to
 * press. Its row now says it waits for that page, and once Tailscale reports
 * its sign-in service was not reached, says so with Tailscale's own words and
 * a Try again (docs/devices.md, "Built-in Tailscale").
 */

const LOGIN_ERROR: string = JSON.parse(CONTROL_REFUSED).loginError;
const LINK: string = JSON.parse(WITH_LINK).authUrl;
const NO_LINK: TailscaleStatus = {
  ...DEFAULT_TAILSCALE_STATUS,
  enabled: true,
  available: true,
  state: "needs-login",
  deviceName: "studio-mac",
  magicDnsEnabled: false,
  httpsEnabled: false,
};
const UNREACHED: TailscaleStatus = { ...NO_LINK, error: LOGIN_ERROR };
const LINKED: TailscaleStatus = { ...NO_LINK, authUrl: LINK };

const HOME_ROW = '[data-device-way="tailscale"]';

function summaryOf(row: Element): string {
  return row.querySelector(".fm-devices-summary")?.textContent ?? "";
}

function buttonsOf(row: Element): string[] {
  return [...row.querySelectorAll("button")].map((each) => each.innerText.trim());
}

test("this computer's row waits for Tailscale's sign-in page, says when its service was not reached, and tries again", async () => {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:devices:list", []);
  bridge.answer("inf:devices:tailscale:get", NO_LINK);
  bridge.answer("inf:devices:tailscale:set", UNREACHED);
  bridge.answer("inf:app:open-external", { ok: true });
  await openSize();
  await openWindow(bridge);
  await openDevices();
  await userEvent.click(page.getByRole("button", { name: "List", exact: true }));

  const waiting = await shown(`${HOME_ROW}[data-tailscale-sign-in-state="waiting"]`);
  expect(summaryOf(waiting)).toBe("Waiting for Tailscale's sign-in page…");
  expect(buttonsOf(waiting)).not.toContain("Sign in to Tailscale");
  expect(buttonsOf(waiting)).not.toContain("Try again");
  expect(waiting.querySelector("[data-tailscale-login-error]")).toBeNull();

  bridge.push("inf:devices:tailscale", UNREACHED);
  const unreached = await shown(`${HOME_ROW}[data-tailscale-sign-in-state="unreachable"]`);
  expect(summaryOf(unreached)).toBe("This computer could not reach Tailscale's sign-in service.");
  const said = unreached.querySelector<HTMLDetailsElement>("[data-tailscale-login-error]");
  expect(said?.open).toBe(false);
  await userEvent.click(page.getByText("What Tailscale said", { exact: true }));
  expect(said?.open).toBe(true);
  expect(said?.querySelector(".fm-devices-tailscale-said-words")?.textContent).toBe(LOGIN_ERROR);
  expect(buttonsOf(unreached)).not.toContain("Sign in to Tailscale");

  await userEvent.click(button(unreached, "Try again"));
  await expect
    .poll(() => bridge.requests("inf:devices:tailscale:set"))
    .toEqual([[{ enabled: true }]]);

  // A link that comes later is the way on, whatever error came before it.
  bridge.push("inf:devices:tailscale", LINKED);
  const linked = await shown(`${HOME_ROW}[data-tailscale-sign-in-state="link"]`);
  await gone(`${HOME_ROW} [data-tailscale-login-error]`);
  expect(buttonsOf(linked)).toContain("Sign in to Tailscale");
  expect(buttonsOf(linked)).not.toContain("Try again");
  await userEvent.click(button(linked, "Sign in to Tailscale"));
  await expect.poll(() => bridge.requests("inf:app:open-external")).toEqual([[LINK]]);
});
