import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { outsideCensus } from "../../../tests/helpers/statementCheck";
import { TaskLinkStore, type TaskLinkType } from "../storage/taskLinkStore";
import { TaskStore } from "../storage/taskRecords";
import { TaskReferenceStore } from "../storage/taskReferenceStore";
import { seedTask } from "./seedTask";
import { TaskGraphRefusal } from "./taskGraph";
import { TaskService } from "./taskService";

/**
 * The first mate's context reads each block's per-task facts in one
 * statement per kind (INF-15626, part fm-context of INF-15578's plan), and
 * its text must stay what reading each task alone gives. The rule checked
 * here, for every task of a generated record and every set of tasks read
 * ahead: a fact read after the read-ahead equals the same fact read for
 * that task alone, outside any shared read.
 */

const LINK_TYPES: readonly TaskLinkType[] = ["blocks", "related", "discovered-from", "replaced-by"];
const SEED = 15626;
const CASES = 60;

/** A small deterministic generator (mulberry32), so every run tries the same cases. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    below: (n: number) => Math.floor(next() * n),
    chance: (p: number) => next() < p,
  };
}

/**
 * A record shaped like a captain's: open, started and closed tasks, parts
 * under parents, work built on, retried or branched from earlier work, the
 * four kinds of link written in the same millisecond as often as not,
 * reports, restart notes, stronger-model moves and host-raised tasks.
 */
function generatedRecord(seed: number) {
  const random = generator(seed);
  const db = freshDatabase();
  let clock = 1_000;
  const tasks = new TaskService({ db, strict: true, now: () => clock });
  const ids: string[] = [];
  const count = 8 + random.below(18);
  outsideCensus(() => {
    for (let i = 0; i < count; i += 1) {
      clock += random.below(3);
      const id = `t${i}`;
      const earlier = ids.length > 0 ? ids[random.below(ids.length)] : undefined;
      const reference = earlier && random.chance(0.4) ? random.below(3) : undefined;
      seedTask(tasks, {
        id,
        title: `Work ${i}`,
        status: (["queued", "idle", "running", "queued"] as const)[random.below(4)] ?? "queued",
        ...(earlier && random.chance(0.35) ? { parentId: earlier } : {}),
        shape: {
          kind: "implement",
          ...(random.chance(0.2) ? { kind_source: "host:review" } : {}),
          ...(reference === 0 ? { basis: earlier } : {}),
          ...(reference === 1 ? { escalate_from: earlier } : {}),
          ...(reference === 2 ? { branch_from: earlier } : {}),
        },
      });
      ids.push(id);
    }
    for (let l = random.below(count * 2); l > 0; l -= 1) {
      const from = ids[random.below(ids.length)] as string;
      const to = ids[random.below(ids.length)] as string;
      if (from === to) continue;
      const type = LINK_TYPES[random.below(LINK_TYPES.length)] as TaskLinkType;
      // Few distinct times, so links tie on time and the order's later columns decide.
      try {
        tasks.graph.insertLink(from, to, type, "crewmate", 5_000 + random.below(3));
      } catch (refused) {
        // The graph refuses a wait that closes a loop; the record keeps what it took.
        if (!(refused instanceof TaskGraphRefusal)) throw refused;
      }
    }
    for (const id of ids) {
      for (let r = random.below(3); r > 0; r -= 1) {
        clock += random.below(2);
        tasks.turns.recordReport(id, { text: `Report on ${id}.` });
      }
      for (let n = random.below(3); n > 0; n -= 1) {
        clock += random.below(2);
        tasks.note(id, `Has not carried on after the app reopened: ${n}.`, {
          news: false,
          data: { restartOutcome: { reopenedAt: clock, outcome: "waiting" } },
        });
      }
      if (random.chance(0.2)) {
        const other = ids[random.below(ids.length)] as string;
        if (other !== id)
          tasks.turns.recordEscalation({
            from: { id, key: tasks.get(id)?.key ?? id },
            to: { id: other, key: tasks.get(other)?.key ?? other },
            attempt: 2,
            tier: "high",
          });
      }
      if (random.chance(0.15)) tasks.close(id, { status: "done", reason: "merged", actor: "host" });
    }
  });
  const ahead = ids.filter(() => random.chance(0.5));
  return { db, tasks, ids, ahead };
}

/** Every per-task fact the roster's read-ahead covers, as the task service answers it. */
function factsOf(tasks: TaskService, id: string) {
  return {
    reportedAt: tasks.lastReportAt(id),
    restart: tasks.restartObservation(id),
    escalatedFrom: tasks.graph.escalatedFrom(id),
    escalatedTo: tasks.graph.escalatedTo(id),
    liveParts: tasks.graph.openChildren(id).map((record) => record.id),
    linksTo: tasks.graph.linksTo(id),
    linksFrom: tasks.graph.linksFrom(id),
  };
}

describe("reads ahead of the first mate's context", () => {
  it("give each task the facts reading it alone gives", () => {
    for (let c = 0; c < CASES; c += 1) {
      const { db, tasks, ids, ahead } = generatedRecord(SEED + c);
      try {
        const alone = new Map(ids.map((id) => [id, factsOf(tasks, id)] as const));
        const shared = tasks.readProjection(() => {
          tasks.readAheadTaskFacts(ahead);
          return new Map(ids.map((id) => [id, factsOf(tasks, id)] as const));
        });
        for (const id of ids) expect(shared.get(id), `case ${c}, ${id}`).toEqual(alone.get(id));
      } finally {
        db.close();
      }
    }
  });

  it("give each link and reference list of one kind what that kind's own statement gives", () => {
    for (let c = 0; c < CASES; c += 1) {
      const { db, ids, ahead } = generatedRecord(SEED + c);
      try {
        const linksAlone = new TaskLinkStore(db);
        const sharedLinks = { linksTo: new Map(), linksFrom: new Map() };
        const links = new TaskLinkStore(db, () => sharedLinks);
        const referencesAlone = new TaskReferenceStore(db);
        const sharedReferences = new Map();
        const references = new TaskReferenceStore(db, () => sharedReferences);
        links.prime(ahead);
        references.prime(ahead);
        for (const id of ids) {
          for (const type of [undefined, ...LINK_TYPES]) {
            expect(links.listTo(id, type), `case ${c}, to ${id} ${type}`).toEqual(
              linksAlone.listTo(id, type),
            );
            expect(links.listFrom(id, type), `case ${c}, from ${id} ${type}`).toEqual(
              linksAlone.listFrom(id, type),
            );
          }
          expect(references.list(id), `case ${c}, references of ${id}`).toEqual(
            referencesAlone.list(id),
          );
        }
      } finally {
        db.close();
      }
    }
  });

  it("give each task its host-raised mark and live parts as one task's statement gives", () => {
    for (let c = 0; c < CASES; c += 1) {
      const { db, ids, ahead } = generatedRecord(SEED + c);
      try {
        const store = new TaskStore(db, { keep: true });
        const alone = new TaskStore(db);
        const read = (from: TaskStore) =>
          ids.map((id) => ({
            id,
            raised: from.hostRaised(id),
            parts: from.listLiveChildren(id).map((record) => record.id),
          }));
        const shared = store.readProjection(() => {
          store.primeHostRaised(ahead);
          store.primeLiveChildren(ahead);
          return read(store);
        });
        expect(shared, `case ${c}`).toEqual(read(alone));
      } finally {
        db.close();
      }
    }
  });
});
