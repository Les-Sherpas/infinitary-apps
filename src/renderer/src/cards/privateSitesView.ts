import { useEffect } from "react";
import { create } from "zustand";

/**
 * The captain's Private sites list (docs/task-browser.md, "Private sites"), read from the home once a window first
 * needs it and kept current by `inf:browser:private-sites`: a card's body, its thread and a record's links open plain
 * http to a name it covers (src/shared/linkify.ts). Until the window has read it, and where the home keeps no task
 * browsers, the list is empty, so plain http opens only to loopback names.
 */
const usePrivateSitesStore = create<{ sites: readonly string[] }>(() => ({ sites: [] }));

let following = false;

function follow(): void {
  if (following) return;
  following = true;
  try {
    window.infinitary.browser.onPrivateSites((view) =>
      usePrivateSitesStore.setState({ sites: view.sites }),
    );
    void window.infinitary.browser.privateSites().then(
      (view) => usePrivateSitesStore.setState({ sites: view.sites }),
      () => {
        following = false;
      },
    );
  } catch {
    following = false;
  }
}

export function usePrivateSites(): readonly string[] {
  useEffect(follow, []);
  return usePrivateSitesStore((s) => s.sites);
}

/** The list as this window holds it now, for a press handler that reads it once. */
export function privateSitesNow(): readonly string[] {
  follow();
  return usePrivateSitesStore.getState().sites;
}
