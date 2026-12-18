import type { CardLinkInput, CardLinkInputCounts } from "@shared/cardLinkInput";
import { useEffect, useState } from "react";
import { create } from "zustand";

/**
 * How many votes and notes came in from each shared card's links (docs/card-links.md, "What came in from the link"),
 * read once a window first needs them and kept current by `inf:card-link-input`, which carries counts and never words.
 * A card's own words from its links are read only when its counts or From the link view draw them (`useCardLinkInput`).
 */
type Counts = Map<string, CardLinkInputCounts["cards"][number]>;

const useCountsStore = create<{ counts: Counts | null }>(() => ({ counts: null }));

const toMap = (counts: CardLinkInputCounts): Counts =>
  new Map(counts.cards.map((card) => [card.cardId, card]));

let following = false;

function follow(): void {
  if (following) return;
  following = true;
  try {
    window.infinitary.cardLinks.onInput((counts) =>
      useCountsStore.setState({ counts: toMap(counts) }),
    );
    void window.infinitary.cardLinks.inputCounts().then(
      (counts) => useCountsStore.setState({ counts: toMap(counts) }),
      () => {
        following = false;
      },
    );
  } catch {
    following = false;
  }
}

/** One card's counts, or undefined while it was never shared. */
export function useCardLinkCounts(
  cardId: string | undefined,
): CardLinkInputCounts["cards"][number] | undefined {
  useEffect(follow, []);
  return useCountsStore((s) => (cardId ? s.counts?.get(cardId) : undefined));
}

/** Everything that came in for one card, read again whenever its counts' revision moves; null until read. */
export function useCardLinkInput(cardId: string | undefined): CardLinkInput | null {
  const counts = useCardLinkCounts(cardId);
  const [input, setInput] = useState<CardLinkInput | null>(null);
  const revision = counts?.revision;
  useEffect(() => {
    if (!cardId || revision === undefined) {
      setInput(null);
      return;
    }
    let current = true;
    void window.infinitary.cardLinks.input(cardId).then(
      (read) => {
        if (current) setInput(read);
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [cardId, revision]);
  return input;
}
