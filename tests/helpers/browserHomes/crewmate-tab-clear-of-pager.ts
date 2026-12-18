import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";
import seedTask, { asked as taskAsked } from "./crewmate-tab-files";

type Input = { cards: number };

/** The most notes the test stacks beside the task. */
const MOST = 3;

/** The task's record and transcript, and each note's thread, read when it shows or is prepared. */
export const asked: HomeRead[] = [
  ...taskAsked,
  ...Array.from({ length: MOST }, (_, i): HomeRead => ["inf:cards:thread", [`waiting-${i + 1}`]]),
];

/**
 * The Crewmate tab's idle task and its transcript, with ordinary notes from
 * the first mate waiting on the stack, so the stack draws its pager.
 */
export default function seed(userDataDir: string, { cards }: Input): void {
  seedTask(userDataDir);
  const db = openDatabase(userDataDir);
  try {
    const store = new CardStore(db);
    for (let n = 1; n <= Math.min(cards, MOST); n++)
      store.upsert({
        id: `waiting-${n}`,
        author: "firstmate",
        meta: "firstmate",
        priority: 50,
        title: `Waiting card ${n}`,
        body: `<p>Card ${n} of ${cards} waiting on the stack.</p>`,
        status: "ready",
        createdAt: n,
        actions: [],
      });
  } finally {
    db.close();
  }
}
