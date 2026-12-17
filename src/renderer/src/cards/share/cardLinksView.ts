import type { CardLinksView } from "@shared/cardLinks";
import { useEffect } from "react";
import { create } from "zustand";

/**
 * The open card links and the free allowance (docs/card-links.md), read once a window first needs them and kept
 * current by `inf:card-links`: the card corner, the Share panel and Settings → Sharing read the same copy.
 */
const useCardLinksStore = create<{ view: CardLinksView | null }>(() => ({ view: null }));

let following = false;

function follow(): void {
  if (following) return;
  following = true;
  try {
    window.infinitary.cardLinks.onChange((view) => useCardLinksStore.setState({ view }));
    void window.infinitary.cardLinks.get().then(
      (view) => useCardLinksStore.setState({ view }),
      () => {
        following = false;
      },
    );
  } catch {
    following = false;
  }
}

export function useCardLinks(): CardLinksView | null {
  useEffect(follow, []);
  return useCardLinksStore((s) => s.view);
}

/** The administrator turned card sharing off; false until the window has read the view. */
export function useCardSharingOff(): boolean {
  return useCardLinks()?.disabled ?? false;
}
