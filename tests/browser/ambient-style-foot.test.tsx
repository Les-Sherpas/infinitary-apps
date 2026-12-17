import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * A defect seen while reproducing an outside report on the sound button's
 * style list: under its two clamped lines, the foot drew the tops of a third
 * line's letters above Describe your own. The foot shows at most two whole
 * lines of a style's line, and nothing of a third.
 */

type Line = { top: number; bottom: number };

/** The foot's text as laid out, one entry per line, clamped lines included. */
function lines(foot: HTMLElement): Line[] {
  const range = document.createRange();
  range.selectNodeContents(foot);
  const found: Line[] = [];
  for (const rect of range.getClientRects()) {
    const line = found.find((seen) => Math.abs(seen.top - rect.top) < 1);
    if (line) line.bottom = Math.max(line.bottom, rect.bottom);
    else found.push({ top: rect.top, bottom: rect.bottom });
  }
  return found.sort((a, b) => a.top - b.top);
}

/** Where the foot stops drawing: the bottom of its padding box, which its overflow clips to. */
function drawnBottom(foot: HTMLElement): number {
  return foot.getBoundingClientRect().top + foot.clientTop + foot.clientHeight;
}

const foot = () => document.querySelector<HTMLElement>(".ambient-style-foot");

test("the style list's foot shows two whole lines of the default style's line and none of a third", async () => {
  await openSize();
  await openWindow(fakeBridge(subscribed(freshHome())));
  const control = () => document.querySelector<HTMLElement>("[data-ambient-control]");
  await expect.poll(control).not.toBeNull();

  // Section: resting on the sound button, then on the style's name, drops the list.
  await userEvent.hover(page.elementLocator(control()?.querySelector("button") as HTMLElement));
  // The closed pill is drawn at no opacity, which still reads as visible, and a
  // hover on its name before it opens lands on the top bar and leaves the control.
  await expect.poll(() => control()?.querySelector("[data-open]")).not.toBeNull();
  const name = page.getByRole("button", {
    name: m.shellAmbientStyleNamed({ name: m.settingsSoundStyleColdSleep() }),
  });
  await userEvent.hover(name);
  await expect.element(page.getByRole("menu", { name: m.settingsSoundStyle() })).toBeVisible();
  await expect.poll(() => foot()?.textContent).toBe(m.settingsSoundStyleColdSleepDescription());

  // Section: the line runs past two lines, so the clamp is what stops it.
  const shown = foot() as HTMLElement;
  const laid = lines(shown);
  expect(laid.length, "lines the default style's line lays out").toBeGreaterThanOrEqual(3);
  const [, second, third] = laid as [Line, Line, Line];
  const bottom = drawnBottom(shown);
  expect(second.bottom, "the second line ends inside the foot").toBeLessThanOrEqual(bottom);
  expect(bottom, "the foot stops before the third line's letters").toBeLessThanOrEqual(third.top);
});
