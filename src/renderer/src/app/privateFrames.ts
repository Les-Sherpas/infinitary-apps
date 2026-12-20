import type { FramePrivacy } from "@shared/plugins/bridge";
import type { OnScreenKind } from "@shared/privateDetails";
import { useMemo } from "react";
import { PRIVATE_WORDS } from "./privateWords";
import { useShellStore } from "./store";

const KINDS: readonly OnScreenKind[] = ["email", "address", "key"];

function byKind(words: (kind: OnScreenKind) => string): Record<OnScreenKind, string> {
  return Object.fromEntries(KINDS.map((kind) => [kind, words(kind)])) as Record<
    OnScreenKind,
    string
  >;
}

/** The window's choice on personal details as a card's page or a panel hears it (`FRAME_PRIVATE_SCRIPT`). */
export function framePrivacy(): FramePrivacy {
  return {
    hide: !useShellStore.getState().privateDetailsShown,
    words: { point: byKind(PRIVATE_WORDS.point), focus: byKind(PRIVATE_WORDS.focus) },
  };
}

/** `framePrivacy`, again whenever the choice or the window's language changes. */
export function useFramePrivacy(): FramePrivacy {
  const shown = useShellStore((s) => s.privateDetailsShown);
  const language = useShellStore((s) => s.language);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the words are read in the window's language
  return useMemo(framePrivacy, [shown, language]);
}
