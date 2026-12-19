import { type Card, cardObservationPayloadSchemas } from "@shared/cards";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setup } from "../../../tests/helpers/cardServiceHarness";
import { freshDatabase } from "../../../tests/helpers/database";
import { seedTask } from "../tasks/seedTask";
import { CONVERTED_TASKS_MAX } from "./cardEvidenceStore";
import { CardStore } from "./cardStore";

/**
 * A task's card evidence is converted once and shared (#2092): an open
 * record read it again on every push, parsing and checking every payload
 * each time. Each case here holds what the reuse must keep while it saves
 * that work.
 */

/** Every payload check the evidence readers make, through the schemas the product itself calls. */
function countChecks(): () => number {
  const spies = Object.values(cardObservationPayloadSchemas).map((schema) =>
    vi.spyOn(schema, "safeParse"),
  );
  return () => spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
}

afterEach(() => {
  vi.restoreAllMocks();
});

type Written = {
  id: string;
  cardId: string;
  taskId: string;
  kind: "message_ref" | "seen";
  payload: Record<string, unknown>;
};

const STEPS = [
  "write A",
  "write A seen",
  "read A",
  "write and read A, rolled back",
  "write B",
  "read B",
  "delete A",
  "delete card a1",
] as const;
type Step = (typeof STEPS)[number];

/** Every sequence of `STEPS` up to `length` steps long. */
function* sequences(length: number): Generator<Step[]> {
  if (length === 0) return;
  for (const step of STEPS) yield [step];
  for (const head of sequences(length - 1)) for (const step of STEPS) yield [...head, step];
}

describe("a task's card evidence, converted once", () => {
  // The rule: reading a task's card evidence gives back exactly the rows it
  // holds now, as they were written, whatever writes, rolled-back writes,
  // deletions and earlier reads came before. A rolled-back write gives its
  // seq to the next row, so a payload kept for it must never stand for that
  // row. Bounded check: every sequence of up to four steps, on a real
  // database through the store's own writers.
  it("gives back exactly the rows a task holds after every sequence of up to four steps", () => {
    const db = freshDatabase();
    let written = 0;
    let checked = 0;
    for (const sequence of sequences(4)) {
      const run = ++checked;
      const store = new CardStore(db);
      const task = { A: `A${run}`, B: `B${run}` };
      const a1 = `a1-${run}`;
      let rows: Written[] = [];
      const write = (taskId: string, cardId: string, kind: Written["kind"]) => {
        written += 1;
        const row: Written = {
          id: `o${written}`,
          cardId,
          taskId,
          kind,
          payload: kind === "seen" ? {} : { messageId: written, who: "crewmate" },
        };
        store.observe({
          id: row.id,
          kind: row.kind,
          cardId,
          lifecycleId: `${cardId}-life`,
          taskId,
          at: written,
          actor: "crewmate",
          source: "thread",
          payload: row.payload as never,
        });
        return row;
      };
      const read = (taskId: string, expected: Written[]) => {
        const got = store.observationsForTask(taskId).map((observation) => ({
          id: observation.id,
          cardId: observation.cardId,
          taskId: observation.taskId,
          kind: observation.kind,
          payload: observation.payload,
        }));
        expect(got, sequence.join(", ")).toEqual(expected.filter((row) => row.taskId === taskId));
      };
      for (const step of sequence) {
        if (step === "write A") rows.push(write(task.A, a1, "message_ref"));
        else if (step === "write A seen") rows.push(write(task.A, `a2-${run}`, "seen"));
        else if (step === "read A") read(task.A, rows);
        else if (step === "write B") rows.push(write(task.B, `b1-${run}`, "message_ref"));
        else if (step === "read B") read(task.B, rows);
        else if (step === "delete A") {
          store.deleteForTask(task.A);
          rows = rows.filter((row) => row.taskId !== task.A);
        } else if (step === "delete card a1") {
          store.deleteEvidenceFor([a1]);
          rows = rows.filter((row) => row.cardId !== a1);
        } else {
          expect(() =>
            store.transaction(() => {
              const pending = write(task.A, a1, "message_ref");
              read(task.A, [...rows, pending]);
              throw new Error("rolled back");
            }),
          ).toThrow("rolled back");
        }
      }
      read(task.A, rows);
      read(task.B, rows);
    }
    // 8 + 8^2 + 8^3 + 8^4 sequences.
    expect(checked).toBe(4680);
    db.close();
  });

  it("converts an unchanged row again only once its task is past the most recently read", () => {
    const { cardStore } = setup();
    const tasks = Array.from({ length: CONVERTED_TASKS_MAX + 1 }, (_, n) => `t${n}`);
    for (const [n, taskId] of tasks.entries()) {
      cardStore.observe({
        id: `line-${n}`,
        kind: "message_ref",
        cardId: `card-${n}`,
        lifecycleId: `life-${n}`,
        taskId,
        at: n,
        actor: "crewmate",
        source: "thread",
        payload: { messageId: n, who: "crewmate" },
      });
    }
    const checks = countChecks();
    for (const taskId of tasks) cardStore.observationsForTask(taskId);
    expect(checks()).toBe(tasks.length);
    // The newest read tasks are all kept; the first one read has been let go.
    for (const taskId of tasks.slice(1)) cardStore.observationsForTask(taskId);
    expect(checks()).toBe(tasks.length);
    cardStore.observationsForTask("t0");
    expect(checks()).toBe(tasks.length + 1);
  });

  it("reads a task's closed cards from the evidence its record read, and a card filed elsewhere from its own", () => {
    const decision = {
      title: "Which way?",
      body: "<p>Two ways to go.</p>",
      actions: [
        { id: "left", label: "Left" },
        { id: "right", label: "Right", default: true },
      ],
    };
    let clock = 1000;
    const { db, tasks, cardStore, make } = setup(undefined, () => clock);
    seedTask(tasks, { id: "t1", title: "Build it", status: "idle" });
    const cards = make();
    const shown = cards.emitCrewmateCard("t1", decision, "m");
    cards.closeOut({ kind: "crewmate", taskId: "t1" }, "report");
    const first = cards.shown(shown) as Card;
    clock += 10;
    // Its author revises while the first version is still on the stage, and
    // the captain chooses from what they see.
    cards.emitCrewmateCard("t1", { ...decision, id: shown, title: "Which way now?" }, "m");
    cards.resolve(first, "right", "right");
    clock += 10;
    const elsewhere = cards.addFirstmateCard({ ...decision, id: "fm-x", title: "Ship it?" });
    cards.resolve(cards.shown(elsewhere) as Card, "left", "left");

    const evidence = cardStore.observationsForTask("t1");
    const checks = countChecks();
    const rows = cardStore.forTask("t1", [elsewhere], evidence);
    expect(rows.map((row) => [row.id, row.title, row.ending])).toEqual([
      [elsewhere, "Ship it?", "You chose Left"],
      [shown, "Which way?", "You chose Right"],
    ]);
    // Only the card filed under no task read its own rows.
    const own = db
      .prepare("SELECT COUNT(*) AS n FROM card_observations WHERE card_id = ?")
      .get(elsewhere) as { n: number };
    expect(own.n).toBeGreaterThan(0);
    expect(checks()).toBe(own.n);
  });
});
