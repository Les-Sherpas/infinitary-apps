import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import type { CardAction } from "../../../src/shared/cards";
import type { HomeRead } from "../browserFreshHome";

const TASK_ID = "record-card-kinds";

/** The reads with arguments the record sends. */
export const asked: HomeRead[] = [["inf:tasks:detail", [TASK_ID]]];

/**
 * A task that showed two cards, both now closed: a decision the captain
 * answered, then a note they read.
 */
export default function seed(userDataDir: string): void {
  const db = openDatabase(userDataDir);
  try {
    const tasks = new TaskService({ db, strict: true });
    seedTask(tasks, {
      id: TASK_ID,
      title: "Chart the harbour soundings",
      status: "idle",
      startPolicy: "on-request",
      intent: { goal: "The harbour chart is current.", userWords: "chart the harbour" },
    });
    const cards = new CardStore(db);
    const shown = Date.now() - 3 * 3_600_000;
    const card = (id: string, title: string, createdAt: number, actions: CardAction[]) =>
      cards.upsert({
        id,
        taskId: TASK_ID,
        title,
        author: "firstmate",
        priority: 50,
        meta: "harbour",
        body: `<p>${title}.</p>`,
        status: "ready",
        createdAt,
        actions,
      });
    const build = { id: "build", label: "Approve and build" };
    card("plan", "How to chart the harbour", shown, [{ id: "later", label: "Not now" }, build]);
    cards.resolve("plan", build.id);
    card("soundings", "Soundings are in", shown + 60_000, []);
    cards.resolve("soundings", "close");
  } finally {
    db.close();
  }
}
