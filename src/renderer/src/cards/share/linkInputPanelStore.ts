import { create } from "zustand";

/**
 * The one From the link view a window has open (docs/card-links.md, "What came in from the link"): a shared card's
 * count and the `cards.link-input` command open it for that card, and the view closes it.
 */
type LinkInputPanelState = {
  cardId: string | null;
  open: (cardId: string) => void;
  close: () => void;
};

export const useLinkInputPanel = create<LinkInputPanelState>((set) => ({
  cardId: null,
  open: (cardId) => set({ cardId }),
  close: () => set({ cardId: null }),
}));
