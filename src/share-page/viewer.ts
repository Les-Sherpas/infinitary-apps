import { base64url } from "@shared/share/sealing";
import { SHARED_NAME_MAX } from "@shared/share/sharedCard";

/**
 * What this browser keeps for shared links (docs/card-links.md, "One vote per browser"): a random key per link, which
 * the service counts one browser's votes under, and the name the person typed once. Both stay in this browser; the key
 * never leaves it but to the share service, and the name only inside sealed notes.
 */

const VIEWER_PREFIX = "infShare.viewer.";
const NAME = "infShare.name";

function stored(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

function store(key: string, value: string | undefined): void {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // A browser that keeps nothing still votes: it gets a new key on each visit, as clearing it would.
  }
}

/** This browser's key for one link, made on its first visit. */
export function viewerKey(link: string): string {
  const kept = stored(VIEWER_PREFIX + link);
  if (kept && /^[A-Za-z0-9_-]{43}$/.test(kept)) return kept;
  const made = base64url(crypto.getRandomValues(new Uint8Array(32)));
  store(VIEWER_PREFIX + link, made);
  return made;
}

/** The name this browser's person typed, if any. */
export function viewerName(): string | undefined {
  const name = stored(NAME)?.trim();
  return name ? name.slice(0, SHARED_NAME_MAX) : undefined;
}

export function keepViewerName(name: string): void {
  const trimmed = name.trim().slice(0, SHARED_NAME_MAX);
  store(NAME, trimmed || undefined);
}
