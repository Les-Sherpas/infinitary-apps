import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { SHOWN_ENTRY } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * INF-10468: a card's thread drew its change links and the line a revision
 * saved before it said what it changed in English in every language, since
 * the core saved them as English words. With German saved as the app's
 * language, the links the app names itself and that saved line read German;
 * a card's title, written by its author, stays as written. One window with
 * the first mate's card, whose thread holds a revision line saved before and
 * a revision that renamed the card, edited a line under no heading and gave
 * it its choices.
 */

const LANGUAGE = "de";
const EARLIER_TITLE = "Earlier project checks";
const TITLE = "Review the project checks";
const FIRST_BODY = `<p>Review the project before starting work.</p><p>Use another account.</p><p>Nothing starts until you choose.</p><p>Your connected accounts stay unchanged.</p>`;
const REVISED_BODY = FIRST_BODY.replace("Use another account.", "Use your connected account.");
const ACTIONS = [
  { id: "keep", label: "Keep waiting", default: true },
  { id: "leave", label: "Leave it" },
];

const lines = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(`${SHOWN_ENTRY} ${selector}`)].map((element) =>
    element.textContent?.trim(),
  );

test("a revision's change links and a saved revised line read in the saved language", async () => {
  const seeded = subscribed(
    await seededHome({
      first: { title: EARLIER_TITLE, body: FIRST_BODY },
      captain: "Check the connected account before starting.",
      earlier: EARLIER_TITLE,
      revisions: [
        { write: { title: TITLE, body: REVISED_BODY, actions: ACTIONS }, reply: "Done." },
      ],
    }),
  );
  const prefs = seeded["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const bridge = fakeBridge({
    ...seeded,
    "inf:shell:preferences": { ...prefs, appearance: { ...prefs.appearance, language: LANGUAGE } },
  });
  bridge.answer("inf:cards:seen-update", { ok: true });
  await openSize();
  await openWindow(bridge);
  await expect
    .poll(() => lines("[data-revision-link]"))
    .toEqual(["Titel", "Änderung 1", "Schaltflächen"]);
  // The card's title is its author's words, so it stays as written.
  expect(lines('[data-thread-message="host"]')).toEqual(
    expect.arrayContaining([expect.stringContaining("überarbeitet: Earlier project checks")]),
  );
  expect(lines("[data-revision-unavailable]")).toEqual(["Änderungslinks nicht verfügbar"]);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
