import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

const CARD_ID = "card-menu-release";

/** The card's thread, which the window reads when the card shows. */
export const asked: HomeRead[] = [["inf:cards:thread", [CARD_ID]]];

/**
 * One of the first mate's decisions, as its turn writes one: it takes a reply, so its head
 * carries Point at, and a person could share it, so its ⋯ menu holds Share beside Find.
 */
export default function seed(userDataDir: string, { title }: { title: string }): void {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: CARD_ID,
      author: "firstmate",
      meta: "firstmate",
      priority: 30,
      title,
      body:
        "<p>I recommend the second plan: it keeps billing and login in one release.</p>" +
        "<p>The first plan ships the login fix on Tuesday, and the second waits a week for the billing review.</p>",
      status: "ready",
      createdAt: Date.now(),
      actions: [
        { id: "later", label: "Save for later", variant: "secondary" },
        { id: "go", label: "Approve", variant: "primary", default: true },
      ],
    });
  } finally {
    db.close();
  }
}
