import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { ShareLook } from "../../../src/shared/cardLinks";
import type { HomeRead } from "../browserFreshHome";

const CARD_ID = "card-share-width";

/**
 * The look the seed's core builds the preview with. The page the panel shows is the copy's markup, which this look
 * does not change; the window's own look carries the card stylesheet, which a seed in Node cannot read.
 */
const SEED_LOOK: ShareLook = { style: "", language: "en" };

/** The card's thread, and the Share panel's first preview, built by the core before any choice. */
export const asked: HomeRead[] = [
  ["inf:cards:thread", [CARD_ID]],
  ["inf:card-links:preview", [CARD_ID, null, SEED_LOOK]],
];

/**
 * A crewmate's decision a person could share: a path in its words, so the panel lists a private detail, and two
 * buttons a stranger could vote on.
 */
export default function seed(
  userDataDir: string,
  { title, path }: { title: string; path: string },
): void {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: CARD_ID,
      author: "crewmate",
      meta: "crewmate",
      priority: 30,
      title,
      body:
        `<p>The checkout rounds tax twice. The cause is in <code class="inf-mono">${path}</code>.</p>` +
        "<p>Round once, at the end, or keep both and show the rounding line?</p>",
      status: "ready",
      createdAt: Date.now(),
      actions: [
        { id: "both", label: "Keep both and show it", variant: "secondary" },
        { id: "once", label: "Round once at the end", variant: "primary", default: true },
      ],
    });
  } finally {
    db.close();
  }
}
