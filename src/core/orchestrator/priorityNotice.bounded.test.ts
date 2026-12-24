/**
 * Formal verification (bounded check, INF-17214, from the task's goal:
 * "Several changes before the crewmate reads them arrive as one notice with
 * the latest level; a change back to the level it already knows sends nothing").
 * Rule: "Whenever a started task's crewmate takes a turn, it is told of its
 * task's priority exactly when that differs from the level it last read: one
 * new notice, from that level to the current one. Otherwise it is told
 * nothing, or hears again one it had read that names the current level,
 * whatever the order of changes, turns, reads, failures and restarts."
 * Conditions: the crewmate has read a notice once its conversation took the
 * words in, however that turn ends; one the lane set aside after its last try
 * goes again at the next change.
 *
 * Every order of 7 steps runs over the real `InboxStore`, the real
 * `HeldWords` and the notice's own code, the last two driven the way
 * `CrewTurns.runTurn` and `endTurn` do; each shorter order is the start of
 * one. What is owed comes from the rule alone: the oracle keeps the level
 * last read, the current one and the words read, and never reads a row.
 */
import { afterAll, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { InboxStore } from "../storage/inboxStore";
import { HeldWords } from "./heldWords";
import {
  foldPriorityNotices,
  isPriorityNotice,
  markNoticesRead,
  notePriorityChange,
} from "./priorityNotice";

const LEVELS = [0, 1, 2] as const;
const START = 2;
const BOUND = 7;
type Level = (typeof LEVELS)[number];
type Step = Level | "turn" | "read" | "ends" | "fails" | "cut" | "set aside";
type Turn = "none" | "unread" | "read";

/** Whether `step` can follow, by the level and the turn alone. */
function follows(now: Level, turn: Turn, step: Step): boolean {
  if (typeof step === "number") return step !== now;
  if (step === "turn" || step === "set aside") return turn === "none";
  if (step === "read") return turn === "unread";
  // A turn ends well only after its conversation took its prompt in.
  if (step === "ends") return turn === "read";
  return turn !== "none";
}

const STEPS: readonly Step[] = [...LEVELS, "turn", "read", "ends", "fails", "cut", "set aside"];

function* orders(now: Level, turn: Turn, prefix: Step[]): Generator<Step[]> {
  if (prefix.length === BOUND) {
    yield prefix;
    return;
  }
  for (const step of STEPS) {
    if (!follows(now, turn, step)) continue;
    const next = [...prefix, step];
    if (typeof step === "number") yield* orders(step, turn, next);
    else if (step === "turn") yield* orders(now, "unread", next);
    else if (step === "read") yield* orders(now, "read", next);
    else yield* orders(now, "none", next);
  }
}

describe("the priority notice, every order of seven steps", () => {
  const db = freshDatabase();
  const inbox = new InboxStore(db, { now: () => 1_000 });
  afterAll(() => db.close());

  /** The notices a delivery would hand over now, folded as `CrewFacts.deliverableRows` does first. */
  const waiting = (task: string, now: Level) => {
    foldPriorityNotices(inbox, task, now);
    return inbox
      .allFor(task)
      .filter(isPriorityNotice)
      .filter((row) => row.escalatedAt === null);
  };

  /** The first turn that told the wrong thing, or undefined. */
  function mismatch(task: string, order: readonly Step[]): string | undefined {
    let held = new HeldWords();
    let conversation = 1;
    let known: Level = START;
    let now: Level = START;
    let setAside = false;
    const wordsRead = new Set<string>();
    let turn: { ids: number[]; sent: number[]; told: string[]; names: Level; read: boolean } = {
      ids: [],
      sent: [],
      told: [],
      names: START,
      read: false,
    };
    for (const [index, step] of order.entries()) {
      // The lane's sweep reads the lane at any time, a running turn's included.
      waiting(task, now);
      if (typeof step === "number") {
        notePriorityChange(inbox, task, now, step);
        now = step;
        setAside = false;
        continue;
      }
      switch (step) {
        case "turn": {
          const rows = waiting(task, now);
          const holds = held.of(task, String(conversation));
          const sent = rows.filter((row) => !holds.has(row.id));
          const told = sent.map((row) => `${row.facts.from}->${row.facts.to}`);
          const owed = known === now || setAside ? undefined : `${known}->${now}`;
          const right =
            owed !== undefined
              ? told.join() === owed
              : told.length === 0 ||
                (told.length === 1 &&
                  wordsRead.has(told.join()) &&
                  told.join().endsWith(`->${now}`));
          if (!right)
            return `${order.slice(0, index + 1).join(", ")}: told ${told.join(" ") || "nothing"}; owed ${owed ?? "nothing new"}`;
          const ids = rows.map((row) => row.id);
          inbox.markDelivered(ids);
          turn = {
            ids,
            sent: sent.map((row) => row.id),
            told,
            names: owed ? now : known,
            read: false,
          };
          break;
        }
        case "read":
          turn.read = true;
          known = turn.names;
          for (const words of turn.told) wordsRead.add(words);
          markNoticesRead(inbox, turn.ids);
          break;
        case "ends":
          held.release(task, turn.ids);
          inbox.ack(turn.ids);
          break;
        case "fails":
          held.afterFailure(
            task,
            String(conversation),
            turn.ids,
            new Set(turn.read ? turn.sent : []),
          );
          inbox.release(turn.ids);
          break;
        case "cut":
          // The app quit under the turn: the held words, kept in memory only, are gone.
          held = new HeldWords();
          conversation += 1;
          inbox.resetInFlight();
          break;
        case "set aside":
          for (const row of waiting(task, now)) inbox.markEscalated(row.id);
          setAside = true;
          break;
      }
    }
    return undefined;
  }

  it("tells the crewmate one new notice when the priority differs from the level it read, else none", () => {
    const mismatches: string[] = [];
    let count = 0;
    for (const order of orders(START, "none", [])) {
      const task = `task-${count++}`;
      const wrong = mismatch(task, order);
      if (wrong) mismatches.push(wrong);
      inbox.deleteFor(task);
    }
    expect(mismatches.slice(0, 5)).toEqual([]);
    expect(count).toBeGreaterThan(20_000);
  }, 120_000);
});
