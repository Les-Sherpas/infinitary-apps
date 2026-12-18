import { CREWMATE_WORDS } from "@shared/crewTranscript";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { CREWMATE_FILES_TASK as TASK_ID } from "../fixtures/crewmateTabFiles";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { intersects, type Rect } from "./layout";
import { answerStack, stageAtRest } from "./stack";
import { openWindow } from "./window";

/**
 * A task's card stays clear of the stack's pager and the first mate's
 * message box while its crewmate streams into the Crewmate tab, and the
 * first letter typed in the tab's box moves nothing. A trial in a 1600 x
 * 1000 window found the card's foot drawn under the pager and the box
 * while the box was empty: the stage's shell kept the tab's height from
 * when it opened while the streamed words grew the tab past it, and the
 * first keystroke measured the shell again and jumped the card up.
 */

/** The window the trial found it in. */
const TRIAL_WINDOW = { width: 1600, height: 1000 } as const;

/** What a crewmate says as it works, a paragraph at a time. */
const SAID = [
  "The failure I am fixing is the kind that only shows up on the second page, which is why the tests missed it.",
  "The tests I am adding cover the first page, the last page and a page past the end.",
  "The empty list is the case to check first: it must produce an empty page and a null cursor, not a crash.",
  "I checked the behaviour with an empty string, a null value and a number before settling on the guard.",
  "The simplest fix is to compute the rule once, in a helper, and let both call sites use it.",
  "A single item and an exact multiple of the page size are the two edges worth pinning down.",
  "The rounding happens once, at the end, so the per-line totals still add up to the invoice total.",
  "There is one more caller in the export path that repeats the same three lines, so it gets the helper too.",
];

const rectOf = (selector: string): Rect => {
  const box = document.querySelector(selector)?.getBoundingClientRect();
  if (!box) throw new Error(`The window drew no ${selector}`);
  return { x: box.x, y: box.y, width: box.width, height: box.height };
};
const card = () => rectOf("[data-card-layer] [data-task-crewmate]");

test("a task's card stays clear of the pager while its crewmate streams, and typing in its box moves nothing", async () => {
  const home = subscribed(await seededHome({ cards: 3 }));
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  const since = Date.UTC(2026, 10, 30, 17, 3);
  let text = "";
  bridge.answer("inf:tasks:crewmate", () => ({
    taskId: TASK_ID,
    earlier: 0,
    revision: "2",
    lines: [
      {
        kind: "brief",
        id: "u0",
        at: since - 120_000,
        text: "Goal: fix the second page of the invoice export.",
      },
      { kind: "said", id: "u1", at: since - 60_000, text: "I will start from the export's pager." },
    ],
  }));
  bridge.answer("inf:tasks:crewmate:live", () => ({
    taskId: TASK_ID,
    text,
    since: text ? since : null,
  }));
  await page.viewport(TRIAL_WINDOW.width, TRIAL_WINDOW.height);
  await openWindow(bridge);
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  useShellStore.getState().openCrewmateView(TASK_ID);
  const field = page.getByRole("textbox", { name: CREWMATE_WORDS.field });
  await expect.element(field).toBeVisible();
  await expect.poll(() => document.querySelector("[data-card-pager]")).not.toBeNull();
  await stageAtRest();
  const opened = card();

  // The crewmate talks until the tab is as tall as a card may be, its transcript scrolling.
  const tab = () => document.querySelector<HTMLElement>("[data-task-crewmate]");
  const full = () => {
    const surface = tab();
    return (
      surface !== null &&
      surface.offsetHeight >= Number.parseFloat(getComputedStyle(surface).maxHeight) - 0.5
    );
  };
  const times = (said: string) => (tab()?.textContent ?? "").split(said).length - 1;
  for (const [round, said] of [1, 2].flatMap((round) =>
    SAID.map((said) => [round, said] as const),
  )) {
    if (full()) break;
    const words = `${said}\n\n`;
    text = `${text}${words}`;
    bridge.push("inf:event", { type: "assistant_delta", taskId: TASK_ID, text: words });
    await expect.poll(() => times(said)).toBe(round);
  }
  expect(full(), "the streamed words fill the Crewmate tab").toBe(true);
  await stageAtRest();
  const streamed = card();
  expect(streamed.height, "the tab grew as its crewmate talked").toBeGreaterThan(opened.height);
  expect(intersects(streamed, rectOf("[data-card-pager-lane]")), "card over the pager").toBe(false);
  expect(intersects(streamed, rectOf("[data-prompt-dock]")), "card over the message box").toBe(
    false,
  );

  await userEvent.click(field);
  await userEvent.keyboard("x");
  await expect.element(field).toHaveValue("x");
  await stageAtRest();
  expect(card(), "the card after the first letter").toEqual(streamed);
  await userEvent.keyboard("{Backspace}");
  await expect.element(field).toHaveValue("");
  await stageAtRest();
  expect(card(), "the card with the letter deleted").toEqual(streamed);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
