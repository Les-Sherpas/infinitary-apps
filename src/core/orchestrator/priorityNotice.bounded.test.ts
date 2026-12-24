/**
 * Formal verification (bounded check, INF-17214, from the task's goal:
 * "Several changes before the crewmate reads them arrive as one notice with
 * the latest level; a change back to the level it already knows sends nothing").
 * Rule: "Whenever a started task's crewmate can take a turn, exactly one
 * priority notice waits for it when the task's priority differs from the one
 * its crewmate last read, naming that one and the current one, and none waits
 * when they are the same, whatever the order of changes, turns, failures and
 * restarts."
 * Conditions: the crewmate has read a notice once the turn that carried it
 * ends well; a notice whose turn failed or was cut counts as unread; one the
 * lane set aside after its last try goes again at the next change.
 *
 * Every valid sequence of 1 to 7 steps runs over the real `InboxStore` and
 * the notice's own code. The expected notice comes from the rule alone: the
 * oracle keeps the level last read and the task's level, and never reads a row.
 */
import { afterAll, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { InboxStore } from "../storage/inboxStore";
import { foldPriorityNotices, isPriorityNotice, notePriorityChange } from "./priorityNotice";

const LEVELS = [0, 1, 2] as const;
const START = 2;
const BOUND = 7;
type Level = (typeof LEVELS)[number];
type Step = Level | "turn" | "ends" | "fails" | "cut" | "set aside";

/** What the rule needs to know, tracked apart from the code under test. */
type Oracle = {
  read: Level;
  now: Level;
  /** The level the running turn's notice names, once that turn ends well. */
  reading?: Level;
  setAside: boolean;
};

const owed = (oracle: Oracle) =>
  oracle.setAside || oracle.read === oracle.now ? [] : [`${oracle.read}->${oracle.now}`];

function allowed(oracle: Oracle, step: Step): boolean {
  if (typeof step === "number") return step !== oracle.now;
  if (step === "turn" || step === "set aside")
    return oracle.reading === undefined && owed(oracle).length > 0;
  return oracle.reading !== undefined;
}

function apply(oracle: Oracle, step: Step): Oracle {
  if (typeof step === "number") return { ...oracle, now: step, setAside: false };
  const { reading, ...rest } = oracle;
  switch (step) {
    case "turn":
      return { ...oracle, reading: oracle.now };
    case "ends":
      return { ...rest, read: reading ?? rest.read };
    case "fails":
    case "cut":
      return rest;
    case "set aside":
      return { ...oracle, setAside: true };
  }
}

const STEPS: readonly Step[] = [...LEVELS, "turn", "ends", "fails", "cut", "set aside"];

function* sequences(oracle: Oracle, prefix: Step[]): Generator<Step[]> {
  if (prefix.length > 0) yield prefix;
  if (prefix.length === BOUND) return;
  for (const step of STEPS)
    if (allowed(oracle, step)) yield* sequences(apply(oracle, step), [...prefix, step]);
}

describe("the priority notice, every order up to seven steps", () => {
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

  function mismatch(task: string, sequence: readonly Step[]): string | undefined {
    let oracle: Oracle = { read: START, now: START, setAside: false };
    for (const [index, step] of sequence.entries()) {
      const inFlight = inbox.inFlight(task).map((row) => row.id);
      if (typeof step === "number") notePriorityChange(inbox, task, oracle.now, step);
      else if (step === "turn") inbox.markDelivered(waiting(task, oracle.now).map((row) => row.id));
      else if (step === "ends") inbox.ack(inFlight);
      else if (step === "fails") inbox.release(inFlight);
      else if (step === "cut") inbox.resetInFlight();
      else for (const row of waiting(task, oracle.now)) inbox.markEscalated(row.id);
      oracle = apply(oracle, step);
      // A running turn takes no notice (`CrewFacts.served`), so the lane is read between turns.
      if (oracle.reading !== undefined) continue;
      const told = waiting(task, oracle.now).map((row) => `${row.facts.from}->${row.facts.to}`);
      if (JSON.stringify(told) !== JSON.stringify(owed(oracle)))
        return `${sequence.slice(0, index + 1).join(", ")}: waits ${told.join(" ") || "none"}; owed ${owed(oracle).join(" ") || "none"}`;
    }
    return undefined;
  }

  it("keeps one notice from the level last read to the current one, or none when they match", () => {
    const mismatches: string[] = [];
    let count = 0;
    for (const sequence of sequences({ read: START, now: START, setAside: false }, [])) {
      const task = `task-${count++}`;
      const wrong = mismatch(task, sequence);
      if (wrong) mismatches.push(wrong);
      inbox.deleteFor(task);
    }
    expect(mismatches.slice(0, 5)).toEqual([]);
    expect(count).toBeGreaterThan(5_000);
  }, 120_000);
});
