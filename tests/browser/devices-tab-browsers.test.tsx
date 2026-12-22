import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { CHROME, openedBrowsers, view } from "./browsersTab";
import { button, gone, shown, unansweredOf } from "./devicesTab";

/**
 * Settings -> Devices, from the approved plan for opening the first mate in a
 * browser (docs/browser-door.md): each paired browser has a row with Remove.
 */

test("each paired browser has a row with Remove, which takes it off the list", async () => {
  const { bridge } = await openedBrowsers(view());
  const row = await shown(`[data-browser-row="${CHROME.id}"]`);
  expect(row.textContent).toContain(CHROME.name);
  expect(row.textContent).toContain(m.devicesBrowserConnected());
  bridge.answer("inf:browsers:remove", { ok: true });
  await userEvent.click(button(row, m.devicesBrowserRemoveLabel({ browser: CHROME.name })));
  expect(bridge.requests("inf:browsers:remove")).toEqual([[CHROME.id]]);
  bridge.push("inf:browsers", view({ browsers: [] }));
  await gone(`[data-browser-row="${CHROME.id}"]`);
  await shown("[data-browsers-none]");
  expect(unansweredOf(bridge)).toEqual([]);
});
