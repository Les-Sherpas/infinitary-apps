import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import type { WakeBody } from "../orchestrator/wakes";
import { FIRSTMATE_RECIPIENT, InboxStore } from "./inboxStore";

/**
 * The kind `allOfKind("turn-resumed")` reads, and the two rows of another
 * kind whose payload still holds its name: a typed wake whose words name it
 * and prose naming it.
 */
const SHAPES: { name: string; body: WakeBody; ofKind: boolean }[] = [
  {
    name: "turn-resumed",
    body: { facts: { kind: "turn-resumed", stopped: "update" } },
    ofKind: true,
  },
  {
    name: "captain words naming it",
    body: {
      facts: {
        kind: "captain-turn",
        words: "Why is the turn-resumed row still waiting after the update?",
        imagesDropped: false,
      },
    },
    ofKind: false,
  },
  {
    name: "prose naming it",
    body: "The turn-resumed row from this morning's update is still queued on your lane.",
    ofKind: false,
  },
];
const STATES = ["pending", "in flight", "escalated", "revised"] as const;
/** A task's lane and the first mate's, which a turn its time limit cut resumes on. */
const LANES = ["3f887e71", FIRSTMATE_RECIPIENT];
const MOST_ROWS = 3;

type Row = { lane: string; shape: (typeof SHAPES)[number]; state: (typeof STATES)[number] };

/** Every sequence of up to `MOST_ROWS` rows, each a lane, a shape and a state. */
function* cases(): Generator<Row[]> {
  const choices = LANES.flatMap((lane) =>
    SHAPES.flatMap((shape) => STATES.map((state) => ({ lane, shape, state }))),
  );
  let level: Row[][] = [[]];
  yield [];
  for (let length = 1; length <= MOST_ROWS; length++) {
    level = level.flatMap((rows) => choices.map((choice) => [...rows, choice]));
    yield* level;
  }
}

function describeCase(rows: Row[]): string {
  return rows.map((row) => `${row.lane}: ${row.shape.name}, ${row.state}`).join("; ") || "none";
}

describe("InboxStore.allOfKind", () => {
  // Intent: an update's Resuming work (docs/devices.md, "Settings -> Devices"; docs/alpha.md,
  // "Saving work before an update") reads the turn-resumed rows through `allOfKind` on every task
  // write while a task resumes, so the read gives back exactly the not-in-flight rows of the kind,
  // by lane and then oldest first, whatever else the lanes hold. Bounded check: every sequence of
  // up to three rows over two lanes, three shapes and four states, run on the real store.
  it("gives back every not-in-flight row of the kind and nothing else, by lane and then oldest first", () => {
    const db = freshDatabase();
    const inbox = new InboxStore(db);
    let checked = 0;
    for (const rows of cases()) {
      db.exec("DELETE FROM inbox");
      const written = rows.map((row) => {
        if (row.state !== "revised") return inbox.enqueue(row.lane, row.shape.body);
        const before = SHAPES.find((shape) => shape.ofKind !== row.shape.ofKind)?.body ?? "";
        const id = inbox.enqueue(row.lane, before);
        inbox.revise(id, row.shape.body);
        return id;
      });
      rows.forEach((row, index) => {
        const id = written[index] as number;
        if (row.state === "in flight") inbox.markDelivered([id]);
        if (row.state === "escalated") inbox.markEscalated(id);
      });
      const expected = rows
        .map((row, index) => ({ row, id: written[index] as number }))
        .filter(({ row }) => row.shape.ofKind && row.state !== "in flight")
        .sort((a, b) => (a.row.lane < b.row.lane ? -1 : a.row.lane > b.row.lane ? 1 : a.id - b.id))
        .map(({ id }) => id);
      const read = inbox.allOfKind("turn-resumed").map((row) => row.id);
      if (read.join() !== expected.join())
        expect({ case: describeCase(rows), read }).toEqual({
          case: describeCase(rows),
          read: expected,
        });
      checked += 1;
    }
    expect(checked).toBe(1 + 24 + 24 ** 2 + 24 ** 3);
  });
});
