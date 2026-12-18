import { create } from "zustand";

/**
 * The one Share panel a window has open (docs/card-links.md, "The Share panel"): the card's menu and the
 * `cards.share` command open it for the shown card, and the panel closes it.
 */
type SharePanelState = {
  cardId: string | null;
  open: (cardId: string) => void;
  close: () => void;
};

export const useSharePanel = create<SharePanelState>((set) => ({
  cardId: null,
  open: (cardId) => set({ cardId }),
  close: () => set({ cardId: null }),
}));
