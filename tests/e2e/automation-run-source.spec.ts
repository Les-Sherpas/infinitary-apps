import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { Scheduler } from "../../src/core/orchestrator/scheduler";
import { CAPTAIN_TURN_REF, captainTurn } from "../../src/core/orchestrator/wakes";
import { openDatabase } from "../../src/core/storage/db";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../../src/core/storage/inboxStore";
import { ScheduleStore } from "../../src/core/storage/scheduleStore";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import {
  RUN_BESIDE_MESSAGE,
  runBesideMessageFirstmate,
  runBesideMessageRound,
  runStartAnswered,
} from "./scenarios/runBesideMessage";

/**
 * Work a rule's run starts keeps that run as its source when the captain's
 * parked words on another subject reach the first mate in the same turn
 * (INF-8162: an Outside intake round filed in such a turn was saved as the
 * captain's message's answer, so it lost its rule's notes, standing answers
 * and one card per run; docs/task-capture.md, docs/automation.md).
 *
 * - Promised result: the first mate's start that names neither the message
 *   nor the run is refused, naming both, and files nothing; its retry naming
 *   the run files one task that keeps the rule and run as its origin, is not
 *   the message's answer, and whose crewmate is briefed as the rule's.
 * - Data: one daily rule saved through the core's own `Scheduler`, the
 *   captain's words parked in the inbox as a busy first mate leaves them, and
 *   the rule's run fired after them through the scheduler's own tick, so the
 *   launch's first drain serves both in one turn.
 * - Completion signal: the retried start's result in the first mate's next
 *   request, after which the round's saved origin and the message's attached
 *   tasks are read from the task record; the refusal in the first mate's
 *   request; the crewmate's brief, as the stand-in model received it.
 * - Platform prerequisites: none beyond the hermetic launcher.
 * - Shared resources: none; its own userData and HOME.
 */

/** Words as a request body carries them: inside a JSON string, quotes escaped. */
const inBody = (words: string) => JSON.stringify(words).slice(1, -1);
const SERVES_RULE = inBody(`This task serves the automation "${RUN_BESIDE_MESSAGE.rule}"`);
const REFUSED = inBody(
  `message ${RUN_BESIDE_MESSAGE.ask} and an automation's run: name the one this work answers`,
);

test("a rule's run read beside the captain's parked words keeps its round when the start names the run", async () => {
  test.setTimeout(3 * 60_000);
  const userDataDir = scratchDir("infinitary-automation-run-source-");
  const db = openDatabase(userDataDir);
  // TaskService performs boot recovery in its constructor: build it only before launch.
  const tasks = new TaskService({ db });
  const inbox = new InboxStore(db);
  const store = new ScheduleStore(db);
  const scheduler = new Scheduler({
    store,
    notify: (wake, origin) => inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin),
    broadcastEvent: () => {},
  });
  const rule = scheduler.create(
    { kind: "daily", hour: 14, minute: 0, timeZone: "America/Los_Angeles" },
    RUN_BESIDE_MESSAGE.prompt,
    true,
    RUN_BESIDE_MESSAGE.rule,
  );
  const ask = tasks.capture.openAsk({ id: RUN_BESIDE_MESSAGE.ask, text: RUN_BESIDE_MESSAGE.words });
  inbox.enqueue(
    FIRSTMATE_RECIPIENT,
    captainTurn(RUN_BESIDE_MESSAGE.words, false, undefined, ask.id),
    CAPTAIN_TURN_REF,
    "captain",
  );
  store.setNextFire(rule.id, Date.now() - 60_000);
  scheduler.tick(Date.now());
  const [run] = store.runs(rule.id);
  expect(run?.inboxId).not.toBeNull();
  db.pragma("query_only = ON");
  const app = await launchApp({
    withMockProvider: true,
    userDataDir,
    scenarios: [runBesideMessageFirstmate, runBesideMessageRound],
  });
  try {
    const rounds = () => tasks.list().filter((task) => task.title === RUN_BESIDE_MESSAGE.title);
    const bodies = () => app.mockProvider?.requestBodies() ?? [];
    await expect.poll(() => bodies().some(runStartAnswered), { timeout: 90_000 }).toBe(true);
    expect(rounds()).toHaveLength(1);
    const [round] = rounds();
    expect(bodies().some((body) => body.includes(REFUSED))).toBe(true);
    expect(tasks.capture.automationStart(round?.id ?? "")).toMatchObject({
      ruleId: rule.id,
      run: run?.id,
    });
    expect(tasks.capture.asksFor(round?.id ?? "")).toEqual([]);
    // The parked words settle on a task of their own when the turn closes, never on the round.
    expect(tasks.capture.getAsk(ask.id)?.taskId).not.toBe(round?.id);
    await expect
      .poll(
        () =>
          bodies().some(
            (body) => body.includes(RUN_BESIDE_MESSAGE.goal) && body.includes(SERVES_RULE),
          ),
        { timeout: 60_000 },
      )
      .toBe(true);
    const kept = [
      `round ${round?.key}: origin ${JSON.stringify(tasks.capture.automationStart(round?.id ?? ""))}`,
      `asks attached to the round: ${tasks.capture.asksFor(round?.id ?? "").length}`,
      `parked message ${ask.id}: task ${tasks.capture.getAsk(ask.id)?.taskId ?? "none"} (round ${round?.id})`,
      `first mate heard the refusal: ${bodies().some((body) => body.includes(REFUSED))}`,
      `crewmate briefed as the rule's: ${bodies().some((body) => body.includes(SERVES_RULE))}`,
    ].join("\n");
    writeFileSync(test.info().outputPath("run-source.txt"), kept);
    const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
    if (evidence) writeFileSync(join(evidence, "run-source.txt"), kept);
  } finally {
    await app.close();
  }
});
