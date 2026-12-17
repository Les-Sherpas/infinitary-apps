import type { CardShareState } from "@shared/cardLinks";
import * as m from "@shared/i18n/messages.generated";
import { useState } from "react";
import { RowMenu, type RowMenuItem } from "../../design/core/RowMenu";
import { useSharePanel } from "./sharePanelStore";

/** The shown card offers Share: its corner draws this menu (`cards.share`). */
export const SHOWN_CARD_SHARE = '[data-stage-entry="shown"] [data-card-share]';

/**
 * A card's ⋯ menu (docs/card-links.md, "The Share panel"). It reads whether the card offers Share only as it opens,
 * so a card shown and never shared asks the share service nothing; Share is hidden while the service is closed, and
 * a card with an open link offers Copy link beside it.
 */
export function CardShareMenu({ cardId }: { cardId: string }) {
  const [state, setState] = useState<CardShareState | "reading" | "failed">("reading");
  const open = useSharePanel((s) => s.open);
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
              { id: "share", label: m.cardShareOpen(), onSelect: () => open(cardId) },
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
    <span data-card-share="" style={{ display: "contents" }}>
      <RowMenu label={m.cardShareMenu()} items={items} size={28} onOpenChange={read} />
    </span>
  );
}
