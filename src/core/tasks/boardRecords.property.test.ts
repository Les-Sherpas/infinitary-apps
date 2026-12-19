import { describe, expect, it, vi } from "vitest";
import { prose, repair, story, validation } from "../../../tests/e2e/captainSizedRecord";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { taskProtocolFixture } from "../../../tests/helpers/taskProtocol";
import type { TaskRecord } from "../storage/taskRecords";
import { boardRecordOf } from "./boardRecords";
import { seedTask } from "./seedTask";
import { graphFor, type LiveFacts, viewOf } from "./taskView";

/**
 * INF-15579's approved plan, part board-cache: the board's row cache keeps
 * only the fields its rows read, and reads the rest from the record when
 * something asks, so "every screen, phone and first mate read of the board
 * must still get the fields it shows; a dropped field shows blank" never
 * happens. Checked over seeded random closed rows built by the app's own
 * writers, with the saved words of a long-used home's rows
 * (`tests/e2e/captainSizedRecord.ts`):
 *
 * 1. Every field of a kept closed row reads back as the saved record's.
 * 2. A kept closed row's view equals the whole record's view, and building
 *    it reads nothing back from the record.
 * 3. The board's row for a closed task equals the task's view built from
 *    its whole record (`byKeys`), and the board reads none of the words it
 *    left out of its closed rows back from the record.
 */

const SEED = 15579;
const CASES = 40;

function random(seed: number) {
  let state = seed;
  return (n: number) => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    // The high bits: the low bits of this generator repeat with a short period.
    return (state >>> 16) % n;
  };
}

const NO_FACTS: LiveFacts = {
  waits: undefined,
  repo: undefined,
  posture: undefined,
  place: undefined,
  computerMove: undefined,
  startAttempt: undefined,
};

/** What each case varied, for the failure message. */
type Shape = {
  id: string;
  prompt: number;
  intent: boolean;
  outcome: "none" | "plain" | "intent-lead";
  delivery: string[];
  close: "done" | "dropped" | "live";
};

function seedRows(f: ReturnType<typeof taskProtocolFixture>, pick: (n: number) => number): Shape[] {
  const shapes: Shape[] = [];
  const count = 1 + pick(4);
  for (let index = 0; index < count; index += 1) {
    const id = `row${index}`;
    const at = f.clock();
    const shape: Shape = {
      id,
      prompt: [0, 40, 2_000][pick(3)] as number,
      intent: pick(2) === 0,
      outcome: (["none", "plain", "intent-lead"] as const)[pick(3)] as Shape["outcome"],
      delivery: ["presentation", "liveValidation", "ciRepair"].filter(() => pick(2) === 0),
      close: (["done", "done", "dropped", "live"] as const)[pick(4)] as Shape["close"],
    };
    const report =
      shape.outcome === "plain"
        ? prose(600 + pick(3_000), index)
        : shape.outcome === "intent-lead"
          ? `Intent: ${prose(120, index)}\n\nWhat changed: ${prose(900, index + 1)}`
          : undefined;
    seedTask(f.tasks, {
      id,
      title: `Keep the board current ${index}`,
      repoId: "r1",
      goal: prose(80 + pick(400), index + 2),
      prompt: prose(shape.prompt, index + 3),
      ...(shape.intent ? { intent: { goal: prose(300, index + 4), userWords: "" } } : {}),
      status: "completed",
      ...(report ? { outcome: report } : {}),
    });
    if (shape.delivery.length > 0)
      seedDelivery(f.tasks, id, {
        mode: "local-only",
        headSha: `${id}-head`,
        ...(shape.delivery.includes("presentation")
          ? { presentation: story(id, 2_000 + pick(6_000)) }
          : {}),
        ...(shape.delivery.includes("liveValidation")
          ? { liveValidation: validation(id, 1_000 + pick(4_000), at) }
          : {}),
        ...(shape.delivery.includes("ciRepair")
          ? { ciRepair: repair(id, 600 + pick(2_000), at) }
          : {}),
      });
    if (shape.close === "done")
      f.tasks.close(id, { status: "done", reason: "landed", actor: "captain" });
    if (shape.close === "dropped")
      f.tasks.close(id, { status: "dropped", reason: "discarded", actor: "captain" });
    f.tick(1_000);
    shapes.push(shape);
  }
  return shapes;
}

describe("the board's lean closed rows (INF-15579, part board-cache)", () => {
  it("read back every saved field and give each closed row the view of its whole record", () => {
    const pick = random(SEED);
    let closedRows = 0;
    let leftOutWords = 0;
    for (let index = 0; index < CASES; index += 1) {
      const f = taskProtocolFixture();
      try {
        const shapes = seedRows(f, pick);
        const options = { tasks: f.tasks, cards: { listOpen: () => [], snapshot: () => [] } };
        for (const shape of shapes) {
          const whole = f.tasks.get(shape.id) as TaskRecord;
          const read = vi.fn((id: string) => f.tasks.get(id));
          const lean = boardRecordOf(whole, read);
          const graph = graphFor(options, [whole]);
          const tiers = new Map();
          // 2: the view, before any field is read back.
          expect(viewOf(options, lean, graph, tiers, NO_FACTS), JSON.stringify(shape)).toEqual(
            viewOf(options, whole, graph, tiers, NO_FACTS),
          );
          expect(read, JSON.stringify(shape)).not.toHaveBeenCalled();
          // 1: every field, the left-out words read back from the record,
          // also inside a read projection the board's rows are handed to.
          expect({ ...lean }, JSON.stringify(shape)).toEqual({ ...whole });
          expect(
            f.tasks.readProjection(() => ({ ...lean }), [lean]),
            JSON.stringify(shape),
          ).toEqual({ ...whole });
          expect(
            lean.delivery ? { ...lean.delivery } : lean.delivery,
            JSON.stringify(shape),
          ).toEqual(whole.delivery ? { ...whole.delivery } : whole.delivery);
          if (shape.close !== "live") {
            closedRows += 1;
            expect(lean, JSON.stringify(shape)).not.toBe(whole);
            if (read.mock.calls.length > 0) leftOutWords += 1;
          } else expect(lean).toBe(whole);
        }
      } finally {
        f.protocol.dispose();
        f.db.close();
      }
    }
    // The cases reached closed rows, and their left-out words were read from the record.
    expect(closedRows).toBeGreaterThan(CASES / 2);
    expect(leftOutWords).toBe(closedRows);
  });

  it("builds and updates the board's closed rows as their whole records' views, reading no left-out word", () => {
    const pick = random(SEED + 1);
    for (let index = 0; index < CASES; index += 1) {
      const f = taskProtocolFixture();
      try {
        const shapes = seedRows(f, pick);
        const closed = new Set(shapes.filter((s) => s.close !== "live").map((s) => s.id));
        const get = vi.spyOn(f.tasks, "get");
        const first = f.protocol.board();
        // A row written after the first build reaches the cache by refresh.
        const last = shapes.at(-1) as Shape;
        if (last.close === "live")
          f.tasks.close(last.id, { status: "done", reason: "landed", actor: "captain" });
        const board = f.protocol.board();
        // Neither build asked the record for a closed row it already held.
        const reads = get.mock.calls.map(([id]) => id).filter((id) => closed.has(id));
        expect(reads, JSON.stringify(shapes)).toEqual([]);
        get.mockRestore();
        expect(first.tasks.length).toBe(shapes.length);
        for (const row of board.tasks) {
          const [whole] = f.protocol.byKeys([row.key]);
          expect(row, JSON.stringify(shapes)).toEqual(whole);
        }
      } finally {
        f.protocol.dispose();
        f.db.close();
      }
    }
  });
});
