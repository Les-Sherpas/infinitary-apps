import { POINT_AT } from "@shared/cardNotes";
import * as m from "@shared/i18n/messages.generated";
import { DEFAULT_BINDINGS, keyHint } from "@shared/keyboard";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
  CARD_MENU_LABEL,
  MAXIMIZE_LABEL,
  PUT_ASIDE_LABEL,
} from "../../src/renderer/src/design/cards/cardSizeWords";
import { thisDesktop } from "../../src/renderer/src/design/core/desktop";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { inShown, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * A card's head keeps Point at in view and moves Find in this card and Share into its ⋯ menu
 * (INF-15064, the captain's pick on the corner's layout: "Find and Share. Point at stays in view:
 * four buttons, and you still see when pointing is on."). The menu's rows carry their keys, ⌘F
 * and Share's own, and Find picked from it opens the field and gives focus back to the menu.
 */

const TITLE = "Pick the release window";

const cornerLabels = () =>
  [...inShown("[data-card-corner]").querySelectorAll("button")].map((button) =>
    button.getAttribute("aria-label"),
  );

const menuRows = () =>
  [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((row) => [
    row.querySelector("span")?.textContent,
    row.querySelector("[data-menu-keys]")?.textContent,
  ]);

const kebab = () => page.getByRole("button", { name: CARD_MENU_LABEL, exact: true });

test("a card's corner holds Point at, its ⋯ menu, Maximize and Put aside, with Find and Share in the menu", async () => {
  const bridge = fakeBridge(subscribed(await seededHome({ title: TITLE })));
  // The first mate's computer says the card can be shared while the share service takes links.
  bridge.answer("inf:card-links:card", { shareable: true, closed: false });
  // The window reports the card it shows as seen while its page holds the keyboard's focus.
  bridge.answer("inf:cards:seen-update", { ok: true });
  await openSize();
  await openWindow(bridge);
  await expect.element(page.getByRole("region", { name: TITLE, exact: true })).toBeVisible();
  await stageAtRest();

  // Section: four buttons, Point at first; Find has no button of its own.
  expect(cornerLabels()).toEqual([POINT_AT, CARD_MENU_LABEL, MAXIMIZE_LABEL, PUT_ASIDE_LABEL]);

  // Section: the menu opens from the keyboard on Find in this card, then Share, each with its key.
  (kebab().element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  const find = page.getByRole("menuitem", { name: m.uiCardFind(), exact: true });
  await expect.element(find).toHaveFocus();
  const system = thisDesktop().keys;
  await expect.poll(menuRows).toEqual([
    [m.uiCardFind(), keyHint("cards.find", DEFAULT_BINDINGS, system)],
    [m.cardShareOpen(), keyHint("cards.share", DEFAULT_BINDINGS, system)],
  ]);
  await userEvent.keyboard("{ArrowDown}");
  await expect
    .element(page.getByRole("menuitem", { name: m.cardShareOpen(), exact: true }))
    .toHaveFocus();
  await userEvent.keyboard("{ArrowUp}");
  await expect.element(find).toHaveFocus();

  // Section: Find picked from the menu opens the field; Escape closes it and focus goes back to the menu.
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByRole("textbox", { name: m.uiCardFindField(), exact: true }))
    .toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(kebab()).toHaveFocus();
  await expect.poll(() => document.querySelector('[role="menu"]')).toBeNull();

  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
