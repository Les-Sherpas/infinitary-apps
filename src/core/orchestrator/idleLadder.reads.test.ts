/**
 * INF-15677: the idle ladder's minute step must stay cheap on the main
 * thread on a long record, 1,487 live tasks with 1,408 of them open. Its
 * statements stay the same however much open work waits, in the shape
 * backlog work on a long record takes: closed work it waited on, a start
 * nobody gave, and queued work waiting on it.
 */

import type Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { fakeCrewmate, fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import {
  idleLadderHarness,
  settle,
  wakesThroughInbox,
} from "../../../tests/helpers/idleLadderHarness";
import { seedTask } from "../tasks/seedTask";

fakeCrewTimersEachTest();

/** Each statement the work in `run` ran, by its text, as SQLite runs it. */
function statementsRun(db: Database.Database, run: () => void): string[] {
  const statement = Object.getPrototypeOf(db.prepare("SELECT 1")) as Database.Statement;
  const { get, all, run: write, iterate } = statement;
  const sources: string[] = [];
  statement.get = function (...args: unknown[]) {
    sources.push(this.source);
    return get.apply(this, args as never);
  };
  statement.all = function (...args: unknown[]) {
    sources.push(this.source);
    return all.apply(this, args as never);
  };
  statement.run = function (...args: unknown[]) {
    sources.push(this.source);
    return write.apply(this, args as never);
  };
  statement.iterate = function (...args: unknown[]) {
    sources.push(this.source);
    return iterate.apply(this, args as never);
  };
  try {
    run();
  } finally {
    Object.assign(statement, { get, all, run: write, iterate });
  }
  return sources;
}

describe("the idle ladder's minute pass on a long record", () => {
  const { clock, clockedSetup } = idleLadderHarness();

  async function statementsOfPass(units: number): Promise<string[]> {
    const h = wakesThroughInbox(clockedSetup(fakeCrewmate()));
    for (let n = 0; n < units; n += 1) {
      seedTask(h.tasks, { id: `fix-${n}`, title: `Fix the export retry ${n}`, status: "queued" });
      h.tasks.close(`fix-${n}`, { status: "done", reason: "merged", actor: "host" });
      seedTask(h.tasks, {
        id: `ask-${n}`,
        title: `Read the secrets through their owner ${n}`,
        status: "queued",
        startPolicy: "on-request",
        blockedBy: [`fix-${n}`],
      });
      seedTask(h.tasks, {
        id: `next-${n}`,
        title: `Announce the upload fix ${n}`,
        status: "queued",
        blockedBy: [`ask-${n}`],
      });
    }
    // Two passes first, as a launch's first minutes run them, so what they write has settled.
    for (let pass = 0; pass < 2; pass += 1) {
      h.supervisor.watch.reconcileIdle(clock.now);
      await settle();
    }
    return statementsRun(h.db, () => h.supervisor.watch.reconcileIdle(clock.now));
  }

  it("runs the same statements with three times the open work", async () => {
    const few = await statementsOfPass(4);
    const many = await statementsOfPass(12);
    expect(many.toSorted()).toEqual(few.toSorted());
  });
});

describe("the idle ladder's first pass after a restart", () => {
  const { clock, clockedSetup } = idleLadderHarness();

  /** The statements of a restart's first pass: idle work with no clock yet beside `units` of open work. */
  function statementsOfFirstPass(units: number): string[] {
    const h = wakesThroughInbox(clockedSetup(fakeCrewmate()));
    for (const id of ["export", "upload", "secrets"])
      seedTask(h.tasks, {
        id,
        title: `Fix the ${id} retry`,
        status: "completed",
        sessionFile: `/tmp/${id}.jsonl`,
      });
    for (let n = 0; n < units; n += 1) {
      seedTask(h.tasks, { id: `fix-${n}`, title: `Fix the export retry ${n}`, status: "queued" });
      h.tasks.close(`fix-${n}`, { status: "done", reason: "merged", actor: "host" });
      seedTask(h.tasks, {
        id: `ask-${n}`,
        title: `Read the secrets through their owner ${n}`,
        status: "queued",
        startPolicy: "on-request",
        blockedBy: [`fix-${n}`],
      });
      seedTask(h.tasks, {
        id: `next-${n}`,
        title: `Announce the upload fix ${n}`,
        status: "queued",
        blockedBy: [`ask-${n}`],
      });
    }
    return statementsRun(h.db, () => h.supervisor.watch.reconcileIdle(clock.now));
  }

  // INF-15995: the start's pass, which starts the clocks a quit left unstarted, stays as cheap as the minute pass.
  it("runs the same statements with three times the open work while it starts idle clocks", () => {
    const few = statementsOfFirstPass(4);
    const many = statementsOfFirstPass(12);
    expect(many.toSorted()).toEqual(few.toSorted());
  });

  it("starts every idle clock the pass finds missing in one change to the record", () => {
    const h = clockedSetup(fakeCrewmate());
    const quiet = ["export", "upload", "secrets"];
    for (const id of quiet)
      seedTask(h.tasks, {
        id,
        title: `Fix the ${id} retry`,
        status: "completed",
        sessionFile: `/tmp/${id}.jsonl`,
      });
    const touched: string[][] = [];
    h.tasks.onChange((change) => {
      const ids = change.taskIds.filter((id) => quiet.includes(id));
      if (ids.length > 0) touched.push(ids.toSorted());
    });

    h.supervisor.watch.reconcileIdle(clock.now);

    expect(quiet.map((id) => h.tasks.get(id)?.idleSince)).toEqual(quiet.map(() => clock.now));
    expect(touched).toEqual([quiet.toSorted()]);
  });
});
