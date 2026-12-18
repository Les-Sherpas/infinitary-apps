import * as m from "@shared/i18n/messages.generated";
import type { AnyCommandId } from "@shared/keyboard";
import type React from "react";
import { createContext, useContext } from "react";
import type { RowMenuItem } from "../core/MenuPanel";

/**
 * Finding words in the shown card, lent by the stage to the card it shows
 * (design skill `components/cards/ResponseCard.prompt.md`, "Find in this
 * card"): whether the find field is open, the press of the card menu's Find
 * in this card, and the field the head draws in place of its meta line while
 * it is open. A card the stage keeps drawn while it leaves gets its row as it
 * was shown, pressing nothing and with no field. A card the stage prepares, a
 * card drawn off the stage, a panel's card and a task's browser get none, so
 * their menus hold no Find.
 */
export type CardFind = {
  open: boolean;
  /** The menu's Find in this card: opens the field with the caret in it. */
  start: () => void;
  /** The find field, drawn in the head in place of the meta line, task key and model chip. */
  field: React.ReactNode;
  /** The key hint of the command that does the same (`cards.find`). */
  keys?: string | undefined;
  "aria-keyshortcuts"?: string | undefined;
  "data-key-command"?: AnyCommandId | undefined;
};

export const CardFindContext = createContext<CardFind | null>(null);

/** The find field while it is open on this card, for the head to draw in place of its meta line. */
export function useCardFindField(): React.ReactNode | null {
  const find = useContext(CardFindContext);
  return find?.open ? find.field : null;
}

/** Lucide search: the app's own search icon. */
export const FIND_ICON = (
  <svg
    width={16}
    height={16}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.5}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.3-4.3" />
  </svg>
);

/**
 * Find in this card as the first row of the card's ⋯ menu (`CardMenu`), with its key hint; none where the stage lends
 * no find. It stays while the field is open, where a pick selects the field's words again, as ⌘F does.
 */
export function useCardFindRows(): RowMenuItem[] {
  const find = useContext(CardFindContext);
  if (!find) return [];
  return [
    {
      id: "find",
      label: m.uiCardFind(),
      ...(find.keys ? { keys: find.keys } : {}),
      ...(find["aria-keyshortcuts"] ? { keyShortcuts: find["aria-keyshortcuts"] } : {}),
      onSelect: () => find.start(),
    },
  ];
}
