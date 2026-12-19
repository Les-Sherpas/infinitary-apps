import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";

/**
 * A large fleet as a person reported it: `crew` idle work tasks, the first
 * `waiting` of them with a decision card waiting on the person. The cards
 * are minimized, so the card stack leaves the stage in view.
 */
type Input = { crew: number; waiting: number };

export default function seed(userDataDir: string, { crew, waiting }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    const tasks = new TaskService({ db, strict: true });
    const cards = new CardStore(db);
    for (let i = 0; i < crew; i++) {
      const worktreeDir = join(userDataDir, "crew", String(i));
      mkdirSync(worktreeDir, { recursive: true });
      seedTask(tasks, {
        id: `crew-${i}`,
        title: `Crew ${i}`,
        status: "idle",
        worktreeDir,
        outcome: "Waiting for the captain.",
        createdAt: Date.now() + i,
      });
      if (i < waiting)
        cards.upsert({
          id: `decision-${i}`,
          author: "crewmate",
          meta: "crewmate",
          taskId: `crew-${i}`,
          priority: 20,
          title: `Decision ${i}`,
          body: `<p>Decision ${i}.</p>`,
          actions: [
            { id: "yes", label: "Approve", default: true },
            { id: "no", label: "Not now" },
          ],
          status: "ready",
          minimized: true,
          createdAt: 10_000 + i,
        });
    }
  } finally {
    db.close();
  }
}
