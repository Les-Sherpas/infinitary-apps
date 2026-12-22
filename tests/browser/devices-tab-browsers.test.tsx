import type { BrowserInvite, BrowsersView } from "@shared/browsers";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { button, gone, openDevices, shown, unansweredOf } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Settings -> Devices' browsers, from the approved plan for opening the first
 * mate in a browser (docs/browser-door.md): each paired browser has a row with
 * Remove, + A browser makes a one-use link, and before the first Tailscale
 * certificate it says the computer's name will appear in public certificate logs.
 */

const NAME = "studio-mac.tail4f2a9c.ts.net";
const CODE = "q3v8Jm0xV2kT9eYbW4nR7aLp1sDf6gHc5zXu0iOyEw8";

const CHROME = {
  id: "browser-4b7d1e2a-9c3f-4e6a-8d21-5f0c7b9a3e14",
  name: "Chrome on a Mac",
  pairedAt: Date.parse("2026-12-20T15:04:00Z"),
  connected: true,
};

function view(overrides: Partial<BrowsersView> = {}): BrowsersView {
  return {
    browsers: [CHROME],
    tailscale: { state: "ask", name: NAME },
    allowed: true,
    ...overrides,
  };
}

function invite(withTailscale: boolean): BrowserInvite {
  return {
    handle: "6f1f5c1e-2b8a-4d3e-9a7c-0e4b2d1f8a63",
    expiresAt: Date.now() + 10 * 60_000,
    here: `http://localhost:47624/pair#${CODE}`,
    ...(withTailscale ? { tailscale: `https://${NAME}:47624/pair#${CODE}` } : {}),
  };
}

async function opened(first: BrowsersView) {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:browsers:list", first);
  await openSize();
  await openWindow(bridge);
  const devices = await openDevices();
  await shown("[data-browsers]");
  return { bridge, devices };
}

test("each paired browser has a row with Remove, which takes it off the list", async () => {
  const { bridge } = await opened(view());
  const row = await shown(`[data-browser-row="${CHROME.id}"]`);
  expect(row.textContent).toContain(CHROME.name);
  expect(row.textContent).toContain(m.devicesBrowserConnected());
  bridge.answer("inf:browsers:remove", view({ browsers: [] }));
  await userEvent.click(button(row, m.devicesBrowserRemoveLabel({ browser: CHROME.name })));
  expect(bridge.requests("inf:browsers:remove")).toEqual([[CHROME.id]]);
  bridge.push("inf:browsers", view({ browsers: [] }));
  await gone(`[data-browser-row="${CHROME.id}"]`);
  await shown("[data-browsers-none]");
  expect(unansweredOf(bridge)).toEqual([]);
});

test("+ A browser says the name goes into public logs before the first certificate", async () => {
  const { bridge, devices } = await opened(view());
  bridge.answer("inf:browsers:invite", invite(false));
  await userEvent.click(devices.querySelector('[data-device-add="browser"]') as HTMLElement);
  const panel = await shown("[data-browser-panel]");
  expect(panel.querySelector("[data-browser-link]")?.textContent).toBe(invite(false).here);
  const notice = await shown("[data-browser-public-logs]");
  expect(notice.textContent).toBe(m.devicesBrowserTailscalePublic({ name: NAME }));
  expect(bridge.requests("inf:browsers:tailscale-certificate")).toEqual([]);

  bridge.answer(
    "inf:browsers:tailscale-certificate",
    view({ tailscale: { state: "ready", name: NAME } }),
  );
  bridge.answer("inf:browsers:stop", undefined);
  bridge.answer("inf:browsers:invite", invite(true));
  await userEvent.click(button(panel, m.devicesBrowserTailscaleGet()));
  bridge.push("inf:browsers", view({ tailscale: { state: "ready", name: NAME } }));
  // With the certificate kept, the link at the computer's Tailscale name replaces the one without it.
  await expect
    .poll(() =>
      [...document.querySelectorAll("[data-browser-panel] [data-browser-link]")].map(
        (each) => each.textContent,
      ),
    )
    .toContain(invite(true).tailscale);
  expect(document.querySelector("[data-browser-public-logs]")).toBeNull();
  expect(unansweredOf(bridge)).toEqual([]);
});

test("with no Tailscale app here, + A browser offers the link here and says what to turn on", async () => {
  const { bridge, devices } = await opened(view({ tailscale: { state: "none" } }));
  bridge.answer("inf:browsers:invite", invite(false));
  await userEvent.click(devices.querySelector('[data-device-add="browser"]') as HTMLElement);
  const panel = await shown("[data-browser-panel]");
  expect(button(panel, m.devicesBrowserOpen())).toBeTruthy();
  expect(panel.querySelector('[data-browser-tailscale="none"]')?.textContent).toBe(
    m.devicesBrowserTailscaleNone(),
  );
});
