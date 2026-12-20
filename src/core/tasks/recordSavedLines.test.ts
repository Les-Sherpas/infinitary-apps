import { inLanguage } from "@shared/i18n/current";
import { englishOf } from "@shared/i18n/said";
import { wordedActivity } from "@shared/i18n/wordedActivity";
import type { TaskActivityLine, TaskDetail } from "@shared/tasks";
import { describe, expect, it } from "vitest";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "./seedTask";
import { TaskProtocol } from "./taskProtocol";
import { TaskService } from "./taskService";

/** French typography's no-break space, inside « » and before a colon. */
const NBSP = " ";

/**
 * INF-15288: the Activity lines a task's own writers save - a link, an
 * interrupt, a turn's problem, a hold and its end, a close and a drop -
 * and the lines about another task read in the window's language, while
 * the English agents read stays as it was. Written through the writers and
 * read through the record's own read, as the window reads it.
 */
function setup() {
  const db = openInMemoryDatabase();
  let now = 1_000_000;
  const tasks = new TaskService({ db, now: () => (now += 60_000), strict: true });
  const protocol = new TaskProtocol({
    tasks,
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    broadcastEvent: () => {},
    emit: () => {},
    now: () => now,
    coalesceMs: 0,
  });
  return { tasks, detail: (id: string): TaskDetail => protocol.detail(id), at: () => now };
}

/** Every line of the record's Activity, folded ones after their row. */
const lines = (detail: TaskDetail): TaskActivityLine[] =>
  detail.activityLog.flatMap((row) => [row, ...(row.folded ?? [])]);

describe("a record's saved Activity lines in the window's language (INF-15288)", () => {
  it("words a task's links, interrupt, problem, hold and drop, and the lines about the tasks it links to", () => {
    const { tasks, detail, at } = setup();
    const task = seedTask(tasks, {
      id: "release",
      title: "Check the practice release on both computers",
      status: "queued",
    });
    const followUp = seedTask(tasks, {
      id: "installer",
      title: "Sign the Windows installer",
      status: "queued",
    });
    const blocker = seedTask(tasks, {
      id: "linux",
      title: "Fix the Linux build",
      status: "queued",
    });
    const start = (id: string, assignee: string) =>
      tasks.starts.dispatch(id, {
        workspace: { repoDir: "", worktreeDir: "", branch: `inf/${id}` },
        accountId: null,
        assignee,
      });
    start(task.id, "crewmate 12");
    tasks.graph.link(followUp.id, task.id, "discovered-from", "crewmate");
    tasks.graph.link(blocker.id, task.id, "blocks", "firstmate");
    start(blocker.id, "crewmate 13");
    seedDelivery(
      tasks,
      blocker.id,
      { prNumber: 77, prUrl: "https://github.com/o/r/pull/77", changeLabel: "#77" },
      { kind: "pr_opened", text: "PR #77 https://github.com/o/r/pull/77" },
    );
    tasks.close(blocker.id, { status: "done", reason: "merged", actor: "host" });
    tasks.graph.unlink(blocker.id, task.id, "blocks", "firstmate");
    tasks.turns.recordInterrupt(task.id, {
      actor: "captain",
      mode: "interrupt",
      effect: "requested",
      via: "tool",
      decision: null,
    });
    tasks.turns.recordTurnFailure(task.id, "The model's server closed the connection.");
    tasks.turns.setActivity(task.id, "idle");
    const held = tasks.turns.hold(task.id, {
      until: at() + 3 * 60 * 60_000,
      reason: "the Windows runner is busy",
    });
    expect(held.ok).toBe(true);
    tasks.turns.hold(task.id, null);
    start(followUp.id, "crewmate 14");
    tasks.close(followUp.id, { status: "done", reason: "finished", actor: "host" });
    tasks.dropWithChildren(task.id, {
      reason: "The release moved to next week.",
      actor: "firstmate",
    });

    const record = detail(task.id);
    const saved = lines(record).filter(
      (line) => line.kind !== "dispatched" && line.kind !== "created",
    );
    const linux = blocker.key;
    const installer = followUp.key;
    // What agents read: the English each writer saved before it saved facts.
    expect(saved.map((line) => line.text)).toEqual([
      `follow-up filed: "Sign the Windows installer" (${installer})`,
      `waits for "Fix the Linux build" (${linux})`,
      `${linux}, which this task waits for, started.`,
      `${linux}, which this task waits for, opened pull request #77.`,
      `${linux}, which this task waits for, merged pull request #77.`,
      'no longer blocked by "Fix the Linux build"',
      "interrupt requested",
      "hit a problem: The model's server closed the connection.",
      "Held until its wait ends: the Windows runner is busy",
      "Hold lifted",
      `${installer}, filed by this task, started.`,
      `${installer}, filed by this task, finished.`,
      "dropped - The release moved to next week.",
    ]);
    for (const line of saved) expect(line.said && englishOf(line.said)).toBe(line.text);
    const french = inLanguage("fr", () => lines(wordedActivity(record)))
      .filter((line) => line.kind !== "dispatched" && line.kind !== "created")
      .map((line) => line.text);
    expect(french).toEqual([
      `tâche de suivi classée${NBSP}: «${NBSP}Sign the Windows installer${NBSP}» (${installer})`,
      `attend «${NBSP}Fix the Linux build${NBSP}» (${linux})`,
      `${linux}, que cette tâche attend, a démarré.`,
      `${linux}, que cette tâche attend, a ouvert la demande de tirage #77.`,
      `${linux}, que cette tâche attend, a fusionné la demande de tirage #77.`,
      `n’est plus bloquée par «${NBSP}Fix the Linux build${NBSP}»`,
      "interruption demandée",
      `a rencontré un problème${NBSP}: The model's server closed the connection.`,
      `Retenue jusqu’à la fin de son attente${NBSP}: the Windows runner is busy`,
      "Retenue levée",
      `${installer}, classée par cette tâche, a démarré.`,
      `${installer}, classée par cette tâche, est terminée.`,
      "écartée – The release moved to next week.",
    ]);
  });
});
