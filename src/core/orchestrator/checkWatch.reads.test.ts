/**
 * INF-17121 (from INF-17101's reading of alpha 0.8.21-alpha.255): on the
 * captain's record the minute pass's check-watch step held the main thread
 * about 230 ms a pass, every pass. Its look over the live tasks read each
 * task's project again, a row holding a held batch's record of hundreds of
 * kilobytes, and the posture of every task with a pushed branch, though
 * none was due; each change it then read composed every version the change
 * ever had for the change's number alone. Each case runs the step as the
 * minute pass does, over a real CrewSupervisor and change delivery, and
 * counts what SQLite ran up to the step's first wait on the host.
 *
 * INF-17159 (filed from INF-17121's lab): the answers those readings wait
 * for land together, and what each sets off ran back to back, so on the same
 * record 48 readings held the main thread for a second, each reading its
 * project's row over ten times. The last two cases hold that work to a turn
 * of the event loop per reading and to one read of the project per record.
 */

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { fakeBinding, fakeSessionFactory } from "../../../tests/helpers/fakeSession";
import { FakeForge } from "../../../tests/helpers/prCiHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type StatementRun, statementsDuring } from "../../../tests/helpers/statementRuns";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { StepRunner } from "../freeze/passSteps";
import { appPathsFor } from "../paths";
import { CardStore } from "../storage/cardStore";
import { InboxStore } from "../storage/inboxStore";
import { SettingsStore } from "../storage/settingsStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { RepoRegistry } from "../workspace/repoRegistry";
import { seedProject } from "../workspace/seedProject";
import type { WorkspaceService } from "../workspace/workspaceService";
import { createChangeDelivery } from "./changeDelivery";
import { ChangePresentations } from "./changePresentations";
import { CrewSupervisor } from "./crewSupervisor";

const PROJECT = "meter";
const MINUTE = 60_000;

/**
 * A project that merges in batches of its own, with `turned` tasks whose
 * crewmate's turn ended after their pushed branch was last read and
 * `resting` tasks whose pushed branch nothing asks to read on this tick.
 * The host answers each branch at its pushed version, its checks running.
 */
function world(turned: number, resting: number) {
  const db = freshDatabase();
  const start = Date.UTC(2026, 11, 23, 17, 0, 0);
  let clock = start;
  const now = () => clock;
  const home = scratchDir("infinitary-check-watch-reads-");
  const settings = new SettingsStore(db);
  const repos = new RepoRegistry(db, join(home, "fleet"), { settings });
  // As the app wires it (`services.ts`): a projection over task reads holds the project rows too.
  const tasks = new TaskService({
    db,
    repos,
    strict: true,
    now,
    readFacts: (read) => settings.readProjection(() => repos.readProjection(read)),
  });
  const projectDir = join(home, "meter");
  mkdirSync(projectDir, { recursive: true });
  seedProject(db, {
    id: PROJECT,
    name: "meter",
    path: projectDir,
    origin: "https://github.com/acme/meter.git",
    delivery: "queue-pr",
  });
  const head = (n: number) => `${n}`.padStart(40, "c");
  const ids = (kind: string, count: number) =>
    Array.from({ length: count }, (_, n) => `${kind}${n}`.padEnd(8, "0"));
  const turnedIds = ids("t", turned);
  const restingIds = ids("r", resting);
  /** Each task's newest pushed version. */
  const pushed = new Map<string, string>();
  // Each crewmate went idle at `start`. A turned task's branch was last read a minute
  // before; a resting task's when its crewmate went idle, so nothing new is owed.
  const seeded = (id: string, n: number, lastRead: number) => {
    const worktreeDir = join(home, "copies", id);
    mkdirSync(worktreeDir, { recursive: true });
    seedTask(tasks, {
      id,
      title: `Read meter zone ${n}`,
      status: "idle",
      repoId: PROJECT,
      branch: `fm/task-${id}`,
      worktreeDir,
    });
    tasks.turns.markIdle(id, { at: start });
    // Three pushes, each read with its checks, so the change keeps three versions.
    for (let push = 0; push < 3; push += 1)
      seedDelivery(tasks, id, {
        headSha: head(n * 10 + push),
        ci: "green",
        ciAt: lastRead - (2 - push) * MINUTE,
      });
    pushed.set(id, head(n * 10 + 2));
  };
  for (const [n, id] of turnedIds.entries()) seeded(id, n, start - MINUTE);
  for (const [n, id] of restingIds.entries()) seeded(id, turned + n, start);
  const forge = Object.assign(new FakeForge(), {
    branchHead: async (branch: string) => pushed.get(branch.replace("fm/task-", "")) ?? "",
  });
  forge.change = null;
  forge.states = ["pending"];
  forge.names = ["Branch push · Code checks (Linux)"];
  const presentations = new ChangePresentations({
    tasks,
    mediaDir: () => join(home, "media"),
    head: async () => "",
  });
  /** What SQLite ran in each reading's record writes. */
  const recorded: StatementRun[][] = [];
  const step: StepRunner = (name, run) => {
    if (name !== "evidence-record") return run();
    const { result, runs } = statementsDuring(db, run);
    recorded.push(runs);
    return result;
  };
  const delivery = createChangeDelivery({
    step,
    tasks,
    repos,
    forgeFor: () => forge,
    presentations,
    validateRange: async () => {},
    now,
    proofDir: (taskId) => join(home, "proof", taskId),
  });
  const supervisor = new CrewSupervisor({
    sessions: { pi: fakeSessionFactory() },
    bind: async (accountId) => fakeBinding(accountId),
    workspace: {} as WorkspaceService,
    repos,
    tasks,
    cardStore: new CardStore(db),
    inbox: new InboxStore(db, { now }),
    paths: appPathsFor(home),
    now,
    broadcastEvent: () => {},
    broadcastCards: () => {},
    readCheckWatch: (taskId, afterTurn) => delivery.checks.readWatched(taskId, afterTurn),
    othersRunning: (taskId, own, at) => delivery.checks.othersRunning(taskId, own, at),
  });
  clock = start + MINUTE;
  /** The statements the step ran up to its first wait, and the step to wait on. */
  const pass = () => {
    let step: Promise<void> | undefined;
    const { runs } = statementsDuring(db, () => {
      step = supervisor.watch.pollCheckWatches(clock);
    });
    return { runs, step: step as Promise<void> };
  };
  /** The versions whose checks the host was asked for, in order. */
  const checksRead = () =>
    forge.calls.filter((call) => call.startsWith("checks ")).map((call) => call.slice(7));
  return { db, tasks, repos, supervisor, turnedIds, pushed, pass, checksRead, recorded };
}

function counted(runs: readonly { source: string }[]) {
  const counts = new Map<string, number>();
  for (const { source } of runs) counts.set(source, (counts.get(source) ?? 0) + 1);
  return counts;
}

it("reads its project's row and its changes' versions no more often for six pushed branches than for two", async () => {
  const few = world(2, 0);
  const many = world(6, 0);
  try {
    // What a task's own project row and its change's versions cost read on their own.
    const project = statementsDuring(many.db, () => many.repos.get(PROJECT)).runs;
    const id = many.turnedIds[0] as string;
    const handle = new Set(
      statementsDuring(many.db, () => many.tasks.changeHandleFor(id)).runs.map((r) => r.source),
    );
    const versions = statementsDuring(many.db, () => many.tasks.changeFor(id)).runs.filter(
      (run) => !handle.has(run.source),
    );
    expect(project.length).toBeGreaterThan(0);
    expect(versions.length).toBeGreaterThan(0);
    const fewPass = few.pass();
    const manyPass = many.pass();
    await Promise.all([fewPass.step, manyPass.step]);
    const fewRuns = counted(fewPass.runs);
    const manyRuns = counted(manyPass.runs);
    for (const source of new Set([...project, ...versions].map((run) => run.source)))
      expect({ source, runs: manyRuns.get(source) ?? 0 }).toEqual({
        source,
        runs: fewRuns.get(source) ?? 0,
      });
    // Every turned task's branch was read on the host at its pushed version.
    expect(many.checksRead().toSorted()).toEqual(
      many.turnedIds.map((task) => many.pushed.get(task)).toSorted(),
    );
  } finally {
    await few.supervisor.disposeAll();
    await many.supervisor.disposeAll();
    few.db.close();
    many.db.close();
  }
});

it("runs no statement for a pushed branch nothing asks it to read on this tick", async () => {
  const few = world(1, 2);
  const many = world(1, 8);
  try {
    const fewPass = few.pass();
    const manyPass = many.pass();
    await Promise.all([fewPass.step, manyPass.step]);
    expect(manyPass.runs.length).toBe(fewPass.runs.length);
    // The resting tasks' branches were left alone; the turned task's was read.
    expect(many.checksRead()).toEqual([many.pushed.get(many.turnedIds[0] as string)]);
  } finally {
    await few.supervisor.disposeAll();
    await many.supervisor.disposeAll();
    few.db.close();
    many.db.close();
  }
});

it("records each reading in an event-loop turn of its own when their answers land together", async () => {
  const { db, tasks, supervisor, turnedIds, pushed, pass } = world(6, 0);
  // Each turn of the event loop runs this once, before any immediate asked for later.
  let turn = 0;
  let counting: NodeJS.Immediate;
  const count = () => {
    turn += 1;
    counting = setImmediate(count);
  };
  counting = setImmediate(count);
  const written = new Map<number, Set<string>>();
  const stop = tasks.onChange((change) => {
    const inTurn = written.get(turn) ?? new Set<string>();
    for (const id of change.taskIds) inTurn.add(id);
    written.set(turn, inTurn);
  });
  try {
    await pass().step;
    expect(
      turnedIds.map((id) => {
        const delivery = tasks.get(id)?.delivery;
        return { ci: delivery?.ci, head: delivery?.checks?.headSha };
      }),
    ).toEqual(turnedIds.map((id) => ({ ci: "pending", head: pushed.get(id) })));
    expect(Math.max(...[...written.values()].map((ids) => ids.size))).toBe(1);
  } finally {
    clearImmediate(counting);
    stop();
    await supervisor.disposeAll();
    db.close();
  }
});

it("reads the project's row once in each reading's record writes", async () => {
  const { db, repos, supervisor, pass, recorded } = world(3, 0);
  try {
    const [project] = statementsDuring(db, () => repos.get(PROJECT)).runs;
    await pass().step;
    expect(
      recorded.map((runs) => runs.filter((run) => run.source === project?.source).length),
    ).toEqual([1, 1, 1]);
  } finally {
    await supervisor.disposeAll();
    db.close();
  }
});
