import type { DeviceView } from "@shared/devices";
import { DEFAULT_TAILSCALE_STATUS, type TailscaleStatus } from "@shared/tailscale";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { CONTROL_REFUSED } from "../fixtures/tailscale-status/needsLoginLines";
import { fakeBridge } from "./bridge";
import { button, MINI, openDevices, selectDevice, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Outside issue #2113 on a connected computer's built-in Tailscale: its row
 * names that computer while it waits for Tailscale's sign-in page, and when it
 * could not reach Tailscale's sign-in service, with Tailscale's words and a
 * Try again that turns it on again on that computer (docs/devices.md,
 * "Built-in Tailscale").
 */

const LOGIN_ERROR: string = JSON.parse(CONTROL_REFUSED).loginError;
const NO_LINK: TailscaleStatus = {
  ...DEFAULT_TAILSCALE_STATUS,
  enabled: true,
  available: true,
  state: "needs-login",
  deviceName: "mac-mini",
  magicDnsEnabled: false,
  httpsEnabled: false,
};
const UNREACHED: TailscaleStatus = { ...NO_LINK, error: LOGIN_ERROR };
const MINI_ROW = `[data-device-tailscale="${MINI.id}"] [data-device-way="tailscale"]`;

function summaryOf(row: Element): string {
  return row.querySelector(".fm-devices-summary")?.textContent ?? "";
}

test("a connected computer's row names it when it could not reach Tailscale's sign-in service, and tries again on it", async () => {
  const bridge = fakeBridge(freshHome());
  const listed: DeviceView[] = [MINI];
  bridge.answer("inf:devices:list", listed);
  bridge.answer("inf:devices:tailscale:get", DEFAULT_TAILSCALE_STATUS);
  bridge.answer("inf:devices:tailscale:devices", [{ deviceId: MINI.id, status: NO_LINK }]);
  bridge.answer("inf:devices:tailscale:set", UNREACHED);
  await openSize();
  await openWindow(bridge);
  await openDevices();
  await selectDevice(MINI.id);

  const waiting = await shown(`${MINI_ROW}[data-tailscale-sign-in-state="waiting"]`);
  expect(summaryOf(waiting)).toBe("Waiting for Tailscale's sign-in page for Mac mini…");

  bridge.push("inf:devices:tailscale:devices", [{ deviceId: MINI.id, status: UNREACHED }]);
  const unreached = await shown(`${MINI_ROW}[data-tailscale-sign-in-state="unreachable"]`);
  expect(summaryOf(unreached)).toBe("Mac mini could not reach Tailscale's sign-in service.");
  expect(
    unreached.querySelector("[data-tailscale-login-error] .fm-devices-tailscale-said-words")
      ?.textContent,
  ).toBe(LOGIN_ERROR);

  await userEvent.click(button(unreached, "Try again"));
  await expect
    .poll(() => bridge.requests("inf:devices:tailscale:set"))
    .toEqual([[{ enabled: true, deviceId: MINI.id }]]);
});
