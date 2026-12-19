import type { CardAnswer } from "@shared/cards";
import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { answerStack, SHOWN_ENTRY } from "./stack";
import { openWindow } from "./window";

/**
 * The settings a captain's reply carried fold under one line whose caret
 * points at the words while closed and down while open (the design skill's
 * CardThread.prompt.md). Right to left the closed caret points left, so the
 * open one turns the other way to point down, as the card frame's fold
 * triangle does; turned clockwise as left to right does, it would point up.
 */

const TITLE = "Pick the release plan";
const REPLY = "Wait for the billing review.";
const ANSWER = "Holding the release until billing merges.";
const SETTINGS: CardAnswer[] = [
  { name: "plan", values: ["two"], labels: ["Wait a week"], changed: true },
];

type Way = "up" | "down" | "left" | "right";

/**
 * Which way the caret points as the window draws it now: away from the one
 * side its border paints, turned by its transform. Mid-turn reads "turning".
 */
function caretPoints(): Way | "turning" {
  const caret = document.querySelector<HTMLElement>(`${SHOWN_ENTRY} [data-thread-settings-caret]`);
  if (!caret) throw new Error("no settings caret in the shown card's thread");
  const style = getComputedStyle(caret);
  const away = { left: [1, 0], right: [-1, 0], top: [0, 1], bottom: [0, -1] } as const;
  const painted = (Object.keys(away) as (keyof typeof away)[]).filter(
    (side) =>
      Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0 &&
      style.getPropertyValue(`border-${side}-color`) !== "rgba(0, 0, 0, 0)",
  );
  const [side] = painted;
  if (painted.length !== 1 || !side) throw new Error(`the caret paints ${painted.length} sides`);
  const turn = new DOMMatrixReadOnly(style.transform === "none" ? undefined : style.transform);
  const [x, y] = away[side];
  const tip = turn.transformPoint({ x, y });
  const from = turn.transformPoint({ x: 0, y: 0 });
  const dx = tip.x - from.x;
  const dy = tip.y - from.y;
  if (dx > 0.99) return "right";
  if (dx < -0.99) return "left";
  if (dy > 0.99) return "down";
  if (dy < -0.99) return "up";
  return "turning";
}

const toggle = () => {
  const found = document.querySelector<HTMLElement>(`${SHOWN_ENTRY} [data-thread-settings-toggle]`);
  if (!found) throw new Error("no settings toggle in the shown card's thread");
  return found;
};

/** Opens or closes the settings with a press, and reads the caret once it has turned. */
async function press(open: boolean, closed: Way): Promise<void> {
  await userEvent.click(page.elementLocator(toggle()));
  await expect.poll(() => toggle().getAttribute("aria-expanded")).toBe(String(open));
  await expect
    .poll(() => document.querySelectorAll(`${SHOWN_ENTRY} [data-thread-settings]`).length)
    .toBe(open ? 1 : 0);
  await expect.poll(caretPoints).toBe(open ? "down" : closed);
}

test("a thread's settings caret points down when open, left to right and right to left", async () => {
  const home = subscribed(
    await seededHome({ title: TITLE, reply: REPLY, answer: ANSWER, settings: SETTINGS }),
  );
  const prefs = home["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  await page.viewport(1280, 820);
  await openWindow(bridge);
  await expect.element(page.getByRole("region", { name: TITLE, exact: true })).toBeVisible();
  await expect
    .poll(() => document.querySelectorAll(`${SHOWN_ENTRY} [data-thread-settings-toggle]`).length)
    .toBe(1);

  // Left to right, the closed caret points right, at the words after it.
  expect(document.documentElement.dir).not.toBe("rtl");
  await expect.poll(caretPoints).toBe("right");
  await press(true, "right");
  await press(false, "right");

  bridge.push("inf:shell:preferences", {
    ...prefs,
    appearance: { ...prefs.appearance, language: "ar" },
  });
  await expect.poll(() => document.documentElement.dir).toBe("rtl");
  await expect.poll(() => toggle().getAttribute("aria-expanded")).toBe("false");

  // Right to left, the closed caret points left, at the words after it.
  await expect.poll(caretPoints).toBe("left");
  await press(true, "left");
  await press(false, "left");
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
