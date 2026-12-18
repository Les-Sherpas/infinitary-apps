import { describe, expect, it } from "vitest";
import { hoursHost, hoursTask, MACBOOK, MINI, type Seen } from "./hoursEndTestKit";

/**
 * INF-14681's replayed night, the captain's answer 3 on INF-14670's plan:
 * "Move at its turn's end; pause if no computer may take it". Three tasks
 * run on the Mac mini, which the directions allow only from 9 PM to 7 AM,
 * swept every five minutes from 6:30 to 7:45 AM. The ledger fix is mid-turn
 * at 7:00 and moves to the MacBook at its turn's end, once; the index
 * rebuild has no computer it may run on and pauses, its Activity line
 * quoting the direction; the model training was kept on the Mac mini by the
 * captain and is never asked about or moved.
 */
const NIGHTS =
  "Run work on the Mac mini only from 9 PM to 7 AM; during the day use the MacBook Pro.";
const INDEX = "Rebuild search indexes only on a computer nobody is using.";
const LEDGER = "Fix the ledger export's rounding";
const SEARCH = "Rebuild the search index";
const TRAINING = "Train the ranking model";
// Wednesday Dec 16 2026, 6:30 AM in Los Angeles.
const START = Date.UTC(2026, 11, 16, 14, 30);
const MINUTE = 60_000;

/** The model's reading of each task's facts, as a chat model given the clock would answer. */
function answer(facts: Record<string, string>, questions: Record<string, unknown>) {
  const day = (facts.local_clock ?? "").replace(/^\w+ /, "") >= "07:00";
  const onMini = (facts.runs_on ?? "").startsWith(MINI.name);
  return Object.fromEntries(
    Object.keys(questions).map((key) => {
      const t = key.split("_")[1] as string;
      const index = (facts[`task_${t}`] ?? "").includes(SEARCH);
      if (key.startsWith("stay_")) return [key, onMini && day ? "notnow" : "use"];
      if (key.startsWith("dir_")) return [key, index ? "notnow" : day ? "use" : "notnow"];
      if (key.startsWith("then_")) return [key, "none"];
      if (key.startsWith("because_")) return [key, index ? "directionb" : "directiona"];
      return [key, "clock"];
    }),
  );
}

describe("a replayed night across the end of the hours", () => {
  it("moves one task at its turn's end, pauses the one no computer may take, and leaves the kept one", async () => {
    let now = START;
    const { sweep, seen } = hoursHost({
      tasks: [
        hoursTask("t-ledger", LEDGER, MINI.computerId),
        hoursTask("t-search", SEARCH, MINI.computerId),
        hoursTask("t-training", TRAINING, MINI.computerId),
      ],
      directions: [NIGHTS, INDEX],
      answer,
      facts: (taskId) => ({
        automatic: true,
        kept: taskId === "t-training",
        movable: true,
        // The ledger fix's turn runs from 6:55 until 7:10.
        safePause: !(
          taskId === "t-ledger" &&
          now >= START + 25 * MINUTE &&
          now < START + 40 * MINUTE
        ),
      }),
      now: () => now,
    });
    for (; now <= START + 75 * MINUTE; now += 5 * MINUTE) await sweep.sweep();

    const at = (event: Seen) => (event.quarter * 15 - START / MINUTE) / 60 + 6.5;
    const moves = seen.filter((event) => event.kind === "move");
    expect(moves.map((event) => [event.taskId, event.to, at(event)])).toEqual([
      ["t-ledger", MACBOOK.computerId, 7],
    ]);
    // Its turn was still running at 7:00 and 7:05.
    expect(moves[0]).toMatchObject({ at: { safePause: true } });

    const pauses = seen.filter((event) => event.kind === "pause");
    expect(pauses).toHaveLength(1);
    expect(pauses[0]).toMatchObject({
      taskId: "t-search",
      text: `Paused on ${MINI.name} until your standing direction lets a computer take it: “Rebuild search indexes only on a computer nobody is using”. Messages to it wait.`,
      said: { m: "placeHoursPaused" },
    });

    const calls = seen.flatMap((event) => (event.kind === "call" ? [event] : []));
    // One call per computer per quarter hour: the Mac mini every quarter from
    // 6:30, the MacBook from the quarter after the ledger fix moved there.
    const asked = (on: string | null) =>
      calls.filter((event) => event.on === on).map((event) => at(event));
    expect(asked(MINI.computerId)).toEqual([6.5, 6.75, 7, 7.25, 7.5, 7.75]);
    expect(asked(MACBOOK.computerId)).toEqual([7.25, 7.5, 7.75]);
    expect(calls.flatMap((event) => event.tasks)).not.toContain(TRAINING);
  });
});
