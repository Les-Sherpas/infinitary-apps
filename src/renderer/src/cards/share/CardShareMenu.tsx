import type { CardShareState } from "@shared/cardLinks";
import * as m from "@shared/i18n/messages.generated";
import { useState } from "react";
import { useCommandKeys } from "../../app/keyHints";
import { CardMenu } from "../../design/cards/CardMenu";
import type { RowMenuItem } from "../../design/core/RowMenu";
import { useSharePanel } from "./sharePanelStore";

/** The shown card's menu, which names the card it shares (`cards.share`). */
export const SHOWN_CARD_SHARE = '[data-stage-entry="shown"] [data-card-share]';

/**
 * The `cards.share` command's run: opens the Share panel for the card the shown card's menu names once the first mate's
 * computer says the card offers Share now, and otherwise opens that menu, whose disabled row says why - the service is
 * closed, or the card offers no Share - since only this read knows it and command search cannot wait for it.
 */
export function shareShownCard(): void {
  const menu = document.querySelector<HTMLElement>(SHOWN_CARD_SHARE);
  const cardId = menu?.dataset.cardShare;
  if (!menu || !cardId) return;
  const why = () => {
    const trigger = menu.querySelector<HTMLElement>('[aria-haspopup="menu"]');
    if (trigger && trigger.getAttribute("aria-expanded") !== "true") trigger.click();
  };
  void window.infinitary.cardLinks.card(cardId).then((state) => {
    if (state.shareable) useSharePanel.getState().open(cardId);
    else why();
  }, why);
}

/**
 * The ⋯ menu of a card that can be shared (docs/card-links.md, "The Share panel"): `before`, Find in this card where
 * the stage lends it, then Share. It reads whether the card offers Share only as it opens, so a card shown and never
 * shared asks the share service nothing. While the service is closed the menu holds one disabled row saying so in
 * place of Share, and a card with an open link offers Copy link beside Share.
 */
export function CardShareMenu({ cardId, before }: { cardId: string; before: RowMenuItem[] }) {
  const [state, setState] = useState<CardShareState | "reading" | "failed">("reading");
  const open = useSharePanel((s) => s.open);
  const shareKeys = useCommandKeys("cards.share");
  const read = (opened: boolean) => {
    if (!opened) return;
    setState("reading");
    window.infinitary.cardLinks.card(cardId).then(setState, () => setState("failed"));
  };
  const items: RowMenuItem[] =
    state === "reading"
      ? [{ id: "reading", label: m.cardShareReading(), disabled: true }]
      : state === "failed" || (!state.shareable && !state.closed)
        ? [{ id: "none", label: m.cardShareNotOffered(), disabled: true }]
        : state.closed
          ? [{ id: "closed", label: m.cardShareClosed(), disabled: true }]
          : [
              {
                id: "share",
                label: m.cardShareOpen(),
                ...(shareKeys.keys ? { keys: shareKeys.keys } : {}),
                ...(shareKeys["aria-keyshortcuts"]
                  ? { keyShortcuts: shareKeys["aria-keyshortcuts"] }
                  : {}),
                onSelect: () => open(cardId),
              },
              ...(state.link
                ? [
                    {
                      id: "copy",
                      label: m.cardShareCopyLink(),
                      onSelect: () => {
                        const url = state.link?.url;
                        if (url) void navigator.clipboard.writeText(url).catch(() => {});
                      },
                    },
                  ]
                : []),
            ];
  return (
    <span data-card-share={cardId} style={{ display: "contents" }}>
      <CardMenu items={[...before, ...items]} onOpenChange={read} />
    </span>
  );
}
