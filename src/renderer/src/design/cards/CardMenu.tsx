import * as m from "@shared/i18n/messages.generated";
import { RowMenu, type RowMenuItem } from "../core/RowMenu";

/** The card menu's kebab in the shown entry, where focus goes back when Find in this card closes. */
export const CARD_MENU_TRIGGER = '[data-card-menu] [aria-haspopup="menu"]';

/**
 * The card's ⋯ menu in its corner (design skill `components/cards/ResponseCard.prompt.md`, "The card menu"): Find in
 * this card where the stage lends finding, then the card's own rows, such as Share on a card that can be shared. The
 * corner draws it only where it holds a row.
 */
export function CardMenu({
  items,
  onOpenChange,
}: {
  items: RowMenuItem[];
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <span data-card-menu="" style={{ display: "contents" }}>
      <RowMenu
        label={m.cardShareMenu()}
        items={items}
        size={28}
        {...(onOpenChange ? { onOpenChange } : {})}
      />
    </span>
  );
}
