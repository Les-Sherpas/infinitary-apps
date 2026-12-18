import { describe, expect, it } from "vitest";
import { type HoursEndComputer, type HoursEndInput, hoursEndAsk, readHoursEnd } from "./hoursEnd";

/**
 * INF-14670's piece 3, the captain's answer 3: work already on a computer
 * when the standing directions stop allowing it there moves at its turn's
 * end, or pauses if no computer may take it, unless a direction says it
 * finishes there, moves or pauses. These read one computer's call: what it
 * asks about each task and what each task's answers decide.
 */
const mini: HoursEndComputer = {
  computerId: "875ece86-3e09-4c54-a108-15fafad9b31b",
  name: "Kun's Mac mini",
  here: false,
  using: false,
};
const macBook: HoursEndComputer = {
  computerId: null,
  name: "Kun's MacBook Pro",
  here: true,
  using: true,
};
const NIGHTS =
  "Run work on the Mac mini only from 9 PM to 7 AM; during the day use the MacBook Pro.";
const FINISH = "Work already running on the Mac mini when the night ends may finish there.";
const PAYROLL = "Payroll work runs only on the MacBook Pro.";
// Wednesday Dec 16 2026, 7:05 AM in Los Angeles.
const AT = Date.UTC(2026, 11, 16, 15, 5);
const input = (directions: string[], docs = directions): HoursEndInput => ({
  on: mini.computerId,
  tasks: [
    {
      taskId: "t-ledger",
      title: "Fix the ledger export's rounding",
      goal: "Ledger exports round each line to the cent before summing.",
      delivers: "change",
      project: "ledger",
      directions,
    },
    {
      taskId: "t-docs",
      title: "Write the export guide",
      goal: "The docs site explains the export's columns.",
      delivers: "change",
      project: "ledger",
      directions: docs,
    },
  ],
  computers: [macBook, mini],
  directions,
  now: { at: AT, zone: "America/Los_Angeles" },
});
const answered = (value: string) => ({
  value,
  outcome: "answered" as const,
  version: "he1-x",
  source: "anthropic-claude/claude-haiku-5-5",
});

describe("the hours-end question", () => {
  it("asks each task on the computer about it and every other computer in one call, with the clock", () => {
    const ask = hoursEndAsk(input([NIGHTS]));
    expect(Object.keys(ask.questions).sort()).toEqual(
      [
        "because_a",
        "dir_a_macbook",
        "stay_a",
        "then_a",
        "because_b",
        "dir_b_macbook",
        "stay_b",
        "then_b",
      ].sort(),
    );
    expect(ask.state.facts?.local_clock).toBe("Wednesday 07:05");
    expect(ask.state.facts?.standing_directions).toBe(`- directiona: ${NIGHTS}`);
    expect(ask.state.facts?.runs_on).toBe(
      "Kun's Mac mini (another computer of the person's); nobody is using it now",
    );
    expect(ask.state.facts?.task_b).toContain("title: Write the export guide");
  });

  it("tells each task which of the call's directions apply to its project", () => {
    // One call carries every project's directions on that computer; a
    // direction kept for another project's work must not decide this one.
    const ask = hoursEndAsk(input([NIGHTS, PAYROLL], [NIGHTS]));
    expect(ask.state.facts?.standing_directions).toBe(
      `- directiona: ${NIGHTS}\n- directionb: ${PAYROLL}`,
    );
    expect(ask.state.facts?.task_a).toContain("directions: directiona, directionb");
    expect(ask.state.facts?.task_b).toContain("directions: directiona");
    expect(ask.state.facts?.task_b).not.toContain("directionb");
  });

  it("moves a task kept off its computer now to the one the directions send it to, quoting the direction", () => {
    const sent = hoursEndAsk(input([NIGHTS])).directions;
    const verdicts = readHoursEnd(
      input([NIGHTS]),
      {
        stay_a: answered("notnow"),
        dir_a_macbook: answered("use"),
        then_a: answered("none"),
        because_a: answered("directiona"),
      },
      sent,
    );
    expect(verdicts.get("t-ledger")).toEqual({
      leave: true,
      after: "move",
      allowed: [null],
      direction: NIGHTS,
    });
  });

  it("lets a direction say work already there finishes there, or pauses instead of moving", () => {
    const sent = hoursEndAsk(input([NIGHTS, FINISH])).directions;
    const verdicts = readHoursEnd(
      input([NIGHTS, FINISH]),
      {
        stay_a: answered("notnow"),
        dir_a_macbook: answered("use"),
        then_a: answered("finish"),
        because_a: answered("directionb"),
        stay_b: answered("notnow"),
        dir_b_macbook: answered("notnow"),
        then_b: answered("pause"),
      },
      sent,
    );
    expect(verdicts.get("t-ledger")).toMatchObject({
      leave: true,
      after: "finish",
      direction: FINISH,
    });
    expect(verdicts.get("t-docs")).toMatchObject({ leave: true, after: "pause", allowed: [] });
  });

  it("decides nothing for a task whose answer about its own computer is unsure or failed", () => {
    const verdicts = readHoursEnd(
      input([NIGHTS]),
      {
        stay_a: { ...answered("unsure"), outcome: "abstained" as const },
        stay_b: { ...answered(""), outcome: "failed" as const },
      },
      [NIGHTS],
    );
    expect(verdicts.size).toBe(0);
  });
});
