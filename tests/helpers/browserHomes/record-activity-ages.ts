import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import type { HomeRead } from "../browserFreshHome";

const TASK_ID = "record-activity-ages";

/** The reads with arguments the record sends. */
export const asked: HomeRead[] = [["inf:tasks:detail", [TASK_ID]]];

/** When each of the record's lines was written, in milliseconds since the epoch. */
export type Times = { filed: number; checked: number; reported: number; noted: number };

/**
 * A long-lived task whose Activity holds one line of each age: its filing,
 * a report a day later, another report that opens to its whole text, and a
 * progress note just written.
 */
export default function seed(userDataDir: string, at: Times): void {
  const db = openDatabase(userDataDir);
  try {
    let clock = at.filed;
    const tasks = new TaskService({ db, strict: true, now: () => clock });
    seedTask(tasks, {
      id: TASK_ID,
      title: "Check the practice release on both computers",
      status: "idle",
      startPolicy: "on-request",
      intent: { goal: "The practice release passes.", userWords: "check the practice release" },
    });
    clock = at.checked;
    tasks.turns.recordReport(TASK_ID, {
      text: "The Mac check passed on the practice release.",
      summary: "The Mac check passed on the practice release.",
    });
    clock = at.reported;
    tasks.turns.recordReport(TASK_ID, {
      text: "Both checks passed on the practice release.\nThe Windows check took twelve minutes.",
      summary: "Both checks passed on the practice release.",
    });
    clock = at.noted;
    tasks.noteProgress(TASK_ID, "Writing the release note.");
  } finally {
    db.close();
  }
}
