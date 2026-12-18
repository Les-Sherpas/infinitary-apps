import { describe, expect, it } from "vitest";
import { type Answerer, hoursHost, hoursTask, MACBOOK, MINI } from "./hoursEndTestKit";

/**
 * INF-14681, the captain's answer 3 on INF-14670's plan: "Move at its
 * turn's end; pause if no computer may take it", and the pause line's
 * promise, "until your standing direction lets a computer take it. Messages
 * to it wait". A paused task comes back once its answer lets it stay, saying
 * so in Activity and letting the messages that waited go, and moves once
 * another computer may take it.
 */
const NIGHTS =
  "Run work on the Mac mini only from 9 PM to 7 AM; during the day use the MacBook Pro.";
// Wednesday Dec 16 2026, 7:00 AM in Los Angeles.
const AT = Date.UTC(2026, 11, 16, 15, 0);
const QUARTER = 15 * 60_000;

/** The model's answers by the sweep: the Mac mini kept off with nowhere to go, then the next one. */
function answering(next: { stay: string; dir: string }): {
  answer: Answerer;
  later: () => void;
} {
  let says = { stay: "notnow", dir: "notnow" };
  return {
    answer: (_facts, questions) =>
      Object.fromEntries(
        Object.keys(questions).map((key) => {
          if (key.startsWith("stay_")) return [key, says.stay];
          if (key.startsWith("dir_")) return [key, says.dir];
          if (key.startsWith("then_")) return [key, "none"];
          return [key, "directiona"];
        }),
      ),
    later: () => {
      says = next;
    },
  };
}

function pausedThenLater(next: { stay: string; dir: string }) {
  let now = AT;
  const { answer, later } = answering(next);
  const { sweep, seen } = hoursHost({
    tasks: [hoursTask("t-search", "Rebuild the search index", MINI.computerId)],
    directions: [NIGHTS],
    answer,
    facts: () => ({ automatic: true, kept: false, movable: true, safePause: true }),
    now: () => now,
  });
  return {
    seen,
    async run() {
      await sweep.sweep();
      expect(seen.filter((event) => event.kind === "pause")).toHaveLength(1);
      later();
      now += QUARTER;
      await sweep.sweep();
    },
  };
}

describe("a task paused for the hours", () => {
  it("comes back once its answer lets it stay, saying so and letting its messages go", async () => {
    const h = pausedThenLater({ stay: "none", dir: "notnow" });
    await h.run();
    const back = h.seen.filter((event) => event.kind === "resume");
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({
      taskId: "t-search",
      text: "Continues on Kun's Mac mini: your standing directions allow it there again.",
    });
    expect(h.seen.filter((event) => event.kind === "deliver")).toEqual([
      expect.objectContaining({ taskId: "t-search" }),
    ]);
    expect(h.seen.some((event) => event.kind === "move")).toBe(false);
  });

  it("moves once another computer may take it", async () => {
    const h = pausedThenLater({ stay: "notnow", dir: "use" });
    await h.run();
    expect(
      h.seen.flatMap((event) => (event.kind === "move" ? [[event.taskId, event.to]] : [])),
    ).toEqual([["t-search", MACBOOK.computerId]]);
  });
});
