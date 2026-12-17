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

/** The top of each line the foot's text lays out, clamped lines included. */
function lineTops(foot: HTMLElement): number[] {
  const range = document.createRange();
  range.selectNodeContents(foot);
  const tops: number[] = [];
  for (const rect of range.getClientRects())
    if (!tops.some((top) => Math.abs(top - rect.top) < 1)) tops.push(rect.top);
  return tops.sort((a, b) => a - b);
}

/**
 * Where the foot's third line starts, and where the foot stops drawing: its
 * padding box, which its overflow clips to. A line's text box sits at the
 * same place in every line but can reach past the line itself, as the font's
 * own heights decide, so the third line starts two line pitches below the
 * content box's top, where the first line starts.
 */
function footEdges(foot: HTMLElement) {
  const tops = lineTops(foot);
  const style = getComputedStyle(foot);
  const box = foot.getBoundingClientRect();
  const contentTop =
    box.top + Number.parseFloat(style.borderTopWidth) + Number.parseFloat(style.paddingTop);
  return {
    lines: tops.length,
    thirdStarts: contentTop + 2 * ((tops[1] ?? 0) - (tops[0] ?? 0)),
    drawnBottom: box.bottom - Number.parseFloat(style.borderBottomWidth),
  };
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
  const edges = footEdges(foot() as HTMLElement);
  expect(edges.lines, "lines the default style's line lays out").toBeGreaterThanOrEqual(3);
  // Closer than a twentieth of a pixel: layout places boxes in 64ths of one.
  expect(edges.drawnBottom, "the foot stops drawing where its third line starts").toBeCloseTo(
    edges.thirdStarts,
    1,
  );
});
