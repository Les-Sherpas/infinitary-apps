import { describe, expect, it } from "vitest";
import { quarterHourOf } from "./computerChoice";
import { type HoursEndFacts, hoursEndStep } from "./hoursEnd";
import {
  type Answerer,
  hoursHost,
  hoursTask,
  MACBOOK,
  MINI,
  type Seen,
  type TaskFacts,
} from "./hoursEndTestKit";

/**
 * INF-14681's rule, from the approved plan of INF-14670 (the captain's
 * answer 3, "Move at its turn's end; pause if no computer may take it"):
 * a task never moves or pauses mid-turn, never moves or pauses when the
 * captain named its computer or kept it there, moves at most once per
 * local quarter hour, and each computer is asked about at most once per
 * quarter hour. With it, from the review of that plan's build: a task
 * moves or pauses only on an answer about the computer it runs on now,
 * never while a move is under way, moves only when Infinitary may move it,
 * and a paused task comes back only when its answer lets it stay or the
 * captain placed it. Checked over every combination of one look's facts,
 * then over every three-sweep run of one task across one or two quarter
 * hours.
 */

const BOOLS = [false, true] as const;
const VERDICTS: HoursEndFacts["verdict"][] = [
  undefined,
  ...BOOLS.flatMap((leave) =>
    (["move", "pause", "finish"] as const).map((after) => ({ leave, after })),
  ),
];

describe("one look at one task", () => {
  it("moves or pauses only at a safe pause, only a task following Automatic and not kept", () => {
    let looked = 0;
    for (const automatic of BOOLS)
      for (const kept of BOOLS)
        for (const movable of BOOLS)
          for (const verdict of VERDICTS)
            for (const paused of BOOLS)
              for (const safePause of BOOLS)
                for (const destination of BOOLS)
                  for (const movedThisQuarter of BOOLS) {
                    const facts = {
                      automatic,
                      kept,
                      movable,
                      verdict,
                      paused,
                      safePause,
                      destination,
                      movedThisQuarter,
                    };
                    const step = hoursEndStep(facts);
                    looked += 1;
                    if (step === "move" || step === "pause") {
                      expect(facts).toMatchObject({
                        safePause: true,
                        automatic: true,
                        kept: false,
                      });
                      expect(verdict).toMatchObject({ leave: true });
                    }
                    if (step === "move")
                      expect(facts).toMatchObject({ movedThisQuarter: false, movable: true });
                  }
    expect(looked).toBe(2 * 2 * 2 * 7 * 2 * 2 * 2 * 2);
  });
});

/** What the model answers for a task on the computer it runs on, by what the direction does. */
const ANSWERS: Record<string, Record<string, string>> = {
  stays: { stay: "none", dir: "use", after: "none" },
  moves: { stay: "notnow", dir: "use", after: "none" },
  pauses: { stay: "notnow", dir: "use", after: "pause" },
  nowhere: { stay: "notnow", dir: "notnow", after: "none" },
  finishes: { stay: "notnow", dir: "use", after: "finish" },
  unsure: { stay: "unsure", dir: "unsure", after: "unsure" },
};
/** Answers that let a task stay where it runs, and ones that keep it off. */
const STAYS = ["stays", "finishes"];
const LEAVES = ["moves", "pauses", "nowhere"];
const PLACES: Omit<TaskFacts, "safePause">[] = [
  { automatic: true, kept: false, movable: true },
  // Its computer is catching up, or cannot take a move: it may still pause.
  { automatic: true, kept: false, movable: false },
  { automatic: false, kept: false, movable: true },
  { automatic: true, kept: true, movable: true },
];
type Sweep = { place: (typeof PLACES)[number]; safePause: boolean; answer: string };
const SWEEPS: Sweep[] = PLACES.flatMap((place) =>
  BOOLS.flatMap((safePause) =>
    Object.keys(ANSWERS).map((answer) => ({ place, safePause, answer })),
  ),
);
// Wednesday Dec 16 2026, 7:00 AM in Los Angeles, a quarter hour's start.
const AT = Date.UTC(2026, 11, 16, 15, 0);
const MINUTE = 60_000;
/** When each of the three sweeps runs: all in one quarter hour, or across into the next. */
const TIMES = [
  [0, 1, 2],
  [0, 1, 15],
  [0, 15, 16],
].map((minutes) => minutes.map((at) => AT + at * MINUTE));

/** Each call's answer, by the computer asked about and its quarter hour. */
type Answered = Map<string, string>;

function answerer(sweep: () => Sweep, now: () => number, answered: Answered): Answerer {
  return (facts, questions) => {
    const on = (facts.runs_on ?? "").startsWith(MINI.name) ? MINI.computerId : MACBOOK.computerId;
    answered.set(`${on}@${quarterHourOf(now())}`, sweep().answer);
    return Object.fromEntries(
      Object.keys(questions).flatMap((key): [string, string][] => {
        const says = ANSWERS[sweep().answer] as Record<string, string>;
        if (key.startsWith("stay_")) return [[key, says.stay as string]];
        if (key.startsWith("dir_")) return [[key, says.dir as string]];
        if (key.startsWith("then_")) return [[key, says.after as string]];
        return [[key, "directiona"]];
      }),
    );
  };
}

function checkRun(seen: Seen[], answered: Answered): void {
  const moves = new Map<string, number>();
  const calls = new Map<string, number>();
  for (const event of seen) {
    const answer =
      event.kind === "call" ? undefined : answered.get(`${event.at.on}@${event.quarter}`);
    if (event.kind === "move" || event.kind === "pause") {
      expect(event.at.safePause).toBe(true);
      expect(event.at.automatic && !event.at.kept).toBe(true);
      expect(event.at.moving).toBe(false);
      expect(LEAVES).toContain(answer);
    }
    if (event.kind === "resume" && event.at.automatic && !event.at.kept)
      expect(STAYS).toContain(answer);
    if (event.kind === "move") {
      expect(event.at.movable).toBe(true);
      const key = `${event.taskId}@${event.quarter}`;
      moves.set(key, (moves.get(key) ?? 0) + 1);
      expect(moves.get(key)).toBe(1);
    }
    if (event.kind === "call") {
      const key = `${event.on}@${event.quarter}`;
      calls.set(key, (calls.get(key) ?? 0) + 1);
      expect(calls.get(key)).toBe(1);
    }
  }
}

describe("the sweep over three looks", () => {
  it("keeps every rule in every run of one task across one or two quarter hours", async () => {
    let runs = 0;
    let moved = 0;
    let paused = 0;
    let resumed = 0;
    for (const times of TIMES)
      for (const moves of ["land", "wait"] as const)
        for (const first of SWEEPS)
          for (const second of SWEEPS)
            for (const third of SWEEPS) {
              const plan = [first, second, third];
              let index = 0;
              const current = () => plan[index] as Sweep;
              const now = () => times[index] as number;
              const answered: Answered = new Map();
              const { sweep, seen } = hoursHost({
                tasks: [hoursTask("t-ledger", "Fix the ledger export's rounding", MINI.computerId)],
                directions: [
                  "Run work on the Mac mini only from 9 PM to 7 AM; during the day use the MacBook Pro.",
                ],
                answer: answerer(current, now, answered),
                facts: (): TaskFacts => ({ ...current().place, safePause: current().safePause }),
                now,
                moves,
              });
              for (index = 0; index < plan.length; index += 1) await sweep.sweep();
              checkRun(seen, answered);
              runs += 1;
              if (seen.some((event) => event.kind === "move")) moved += 1;
              if (seen.some((event) => event.kind === "pause")) paused += 1;
              if (seen.some((event) => event.kind === "resume")) resumed += 1;
            }
    expect(runs).toBe(3 * 2 * 48 ** 3);
    // The runs reach a move, a pause and a return, so the rules were tried on each.
    expect(moved).toBeGreaterThan(0);
    expect(paused).toBeGreaterThan(0);
    expect(resumed).toBeGreaterThan(0);
  }, 600_000);
});
