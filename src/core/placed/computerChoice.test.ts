import { describe, expect, it } from "vitest";
import { parseOption } from "../decisions/decisionModel";
import {
  askComputerChoice,
  COMPUTER_QUESTION_VERSION,
  type ComputerChoiceComputer,
  type ComputerChoiceInput,
  type ComputerChoiceModels,
  computerAskKey,
  computerChoiceQuestions,
  computerChoiceState,
  computerChooser,
  QUESTION_FOR,
  readBecause,
  readComputerPick,
  readDepends,
  readDirected,
  readSignalPick,
  readsHours,
  SIGNALS_VERSION,
  signalQuestions,
} from "./computerChoice";

/**
 * INF-1729's computer question: the answers it offers for the computers that
 * can run a task, and what an answer starts or waits on. The captain's two
 * computers, as the Nov 14 audit read them: this MacBook and a Mac mini
 * that runs work.
 */
const macBook: ComputerChoiceComputer = {
  computerId: null,
  name: "Kun's MacBook Pro",
  here: true,
  status: "room",
  roomFor: 3,
  model: "anthropic-claude/claude-opus-5-5",
  continued: false,
};
const macMini: ComputerChoiceComputer = {
  computerId: "875ece86-3e09-4c54-a108-15fafad9b31b",
  name: "Kun’s Mac mini",
  here: false,
  status: "busy",
  model: "anthropic-claude/claude-opus-5-5",
  continued: true,
};

describe("the computer question", () => {
  it("asks where the task belongs among every computer, and what to do only when one cannot start it now", () => {
    const questions = computerChoiceQuestions([macBook, macMini]);
    expect(Object.keys(questions.computer?.criteria ?? {})).toEqual([
      "onmacbook",
      "onmini",
      "usual",
      "unsure",
    ]);
    expect(Object.keys(questions.ifNotNow?.criteria ?? {})).toEqual([
      "anyway",
      "wait",
      "other",
      "usual",
      "unsure",
    ]);
    // A person's own model answers in one word, read as letters: each option survives that read.
    for (const question of Object.values(questions)) {
      const ids = Object.keys(question.criteria);
      expect(question.abstain).toBe("unsure");
      expect(ids.map((id) => parseOption(`${id}.`, ids))).toEqual(ids);
    }
    expect(Object.keys(computerChoiceQuestions([macBook, { ...macMini, status: "room" }]))).toEqual(
      ["computer"],
    );
  });

  it("starts or waits on the computer the task belongs on, as its room and the second answer say", () => {
    const answer = (value: string, outcome: "answered" | "abstained" | "failed" = "answered") => ({
      value,
      outcome,
      version: "cc13-x",
      source: "jev/jev-1.13.0",
    });
    const away = { ...macMini, status: "away" as const };
    const pick = (computers: ComputerChoiceComputer[], where: string, notNow?: string) =>
      readComputerPick(computers, {
        computer: answer(where),
        ...(notNow ? { ifNotNow: answer(notNow) } : {}),
      });
    // Room: the first answer alone starts it.
    expect(pick([macBook, macMini], "onmacbook")).toEqual({
      computerId: null,
      mode: "start",
      source: "jev/jev-1.13.0",
    });
    // Busy: start anyway, wait, or leave another computer to the usual rules.
    expect(pick([macBook, macMini], "onmini", "anyway")).toMatchObject({
      computerId: macMini.computerId,
      mode: "start",
    });
    expect(pick([macBook, macMini], "onmini", "wait")?.mode).toBe("wait");
    expect(pick([macBook, macMini], "onmini", "other")).toBeUndefined();
    expect(pick([macBook, macMini], "onmini")).toBeUndefined();
    // Out of reach: anyway waits, since nothing can start there.
    expect(pick([macBook, away], "onmini", "anyway")).toMatchObject({
      computerId: macMini.computerId,
      mode: "wait",
    });
    expect(pick([macBook, macMini], "usual", "anyway")).toBeUndefined();
    expect(
      readComputerPick([macBook, macMini], { computer: answer("unsure", "abstained") }),
    ).toBeUndefined();
    expect(
      readComputerPick([macBook, macMini], { computer: answer("onmini", "failed") }),
    ).toBeUndefined();
    expect(pick([macBook, macMini], "onelsewhere")).toBeUndefined();
  });

  it("sends each direction whole, leaving out and counting one that does not fit", () => {
    const long = "Run it on the Mac mini. ".repeat(1_200);
    const { facts } = computerChoiceState(
      {
        task: { title: "Fix the footer", goal: "Fix it.", delivers: "change", project: "ledger" },
        directions: ["Code changes run on the Mac mini.", long],
        computers: [macBook, macMini],
      },
      COMPUTER_QUESTION_VERSION,
    );
    expect(facts.standing_directions).toBe("- Code changes run on the Mac mini.");
    expect(facts.directions_left_out).toBe(1);
  });
});

/**
 * INF-10678's signals, as INF-14679 and INF-14796 extend them (cc18): per computer,
 * whether it can run the task and what the directions say about running it
 * there now, by the local time and whether someone uses it; then which
 * direction decided and whether the answer depends on the clock or on
 * presence. The app combines those with each computer's room. A third
 * computer here is kept for urgent work, as INF-10679 plans.
 */
describe("the computer signals", () => {
  const reserved: ComputerChoiceComputer = {
    computerId: "mini-0",
    name: "kuns-mac-m6-16gb-0",
    here: false,
    status: "room",
    roomFor: 6,
    continued: false,
  };
  const answer = (value: string, outcome: "answered" | "abstained" | "failed" = "answered") => ({
    value,
    outcome,
    version: "cc17-x",
    source: "anthropic-claude/claude-haiku-5-5",
  });
  /** Answers by question id, each answered unless it is unsure. */
  const answers = (values: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        answer(value, value === "unsure" ? "abstained" : "answered"),
      ]),
    );

  it("asks each computer whether it can run the task and what the directions say about it there now", () => {
    const questions = signalQuestions([macBook, macMini, reserved], 2);
    expect(Object.keys(questions)).toEqual([
      "canmacbook",
      "dirmacbook",
      "canmini",
      "dirmini",
      "cankuns",
      "dirkuns",
      "because",
      "when",
    ]);
    expect(Object.keys(questions.canmini?.criteria ?? {})).toEqual(["yes", "only", "no", "unsure"]);
    expect(Object.keys(questions.dirmini?.criteria ?? {})).toEqual([
      "use",
      "avoid",
      "notnow",
      "none",
      "unsure",
    ]);
    // One option per direction the facts list, by the name they list it under.
    expect(Object.keys(questions.because?.criteria ?? {})).toEqual([
      "directiona",
      "directionb",
      "none",
      "unsure",
    ]);
    expect(Object.keys(questions.when?.criteria ?? {})).toEqual([
      "clock",
      "someone",
      "both",
      "neither",
      "unsure",
    ]);
    // A person's own model answers in one word, read as letters: each option survives that read.
    for (const question of Object.values(questions)) {
      const ids = Object.keys(question.criteria);
      expect(question.abstain).toBe("unsure");
      expect(ids.map((id) => parseOption(`${id}.`, ids))).toEqual(ids);
    }
  });

  it("combines the answers with each computer's room", () => {
    const pick = (computers: ComputerChoiceComputer[], values: Record<string, string>) =>
      readSignalPick(computers, answers(values));
    // The direction sends this work to the Mac mini, which is busy, and allows
    // the MacBook only then (none): the MacBook starts it.
    expect(pick([macBook, macMini], { dirmacbook: "none", dirmini: "use" })).toEqual({
      computerId: null,
      mode: "start",
      source: "anthropic-claude/claude-haiku-5-5",
    });
    // Code work kept off the MacBook waits for the busy Mac mini.
    expect(pick([macBook, macMini], { dirmacbook: "avoid", dirmini: "use" })).toMatchObject({
      computerId: macMini.computerId,
      mode: "wait",
    });
    // A use computer with room starts it.
    expect(
      pick([macBook, { ...macMini, status: "room" }], { dirmacbook: "none", dirmini: "use" }),
    ).toMatchObject({ computerId: macMini.computerId, mode: "start" });
    // A computer that cannot run the task is out, whatever the directions say.
    expect(
      pick([macBook, { ...macMini, status: "room" }], { canmini: "no", dirmini: "use" }),
    ).toMatchObject({ computerId: null, mode: "start" });
    // A normal task kept off the reserved computer, every other one busy: it waits, and never takes the reserved room.
    expect(
      pick([{ ...macBook, status: "busy" }, macMini, reserved], {
        dirmacbook: "none",
        dirmini: "use",
        dirkuns: "avoid",
      }),
    ).toMatchObject({ computerId: macMini.computerId, mode: "wait" });
    // Nothing out and nothing answered use: the usual rules choose.
    expect(pick([macBook, macMini], { dirmacbook: "none", dirmini: "none" })).toBeUndefined();
    expect(pick([macBook, macMini], { dirmacbook: "unsure", canmini: "unsure" })).toBeUndefined();
    expect(readSignalPick([macBook, macMini], {})).toBeUndefined();
    // A failed answer counts as no answer.
    expect(
      readSignalPick([macBook, macMini], { dirmacbook: answer("avoid", "failed") }),
    ).toBeUndefined();
    // Every computer answered no: none is left out, so the usual rules choose.
    expect(pick([macBook, macMini], { canmacbook: "no", canmini: "no" })).toBeUndefined();
  });

  // INF-14679 (3): a task can wait for the hours a direction gives a computer,
  // the captain's Start now starts it as before, and its own words win.
  it("holds a task the directions allow only at another time, unless the captain started it or its own words need a computer", () => {
    const pick = (
      computers: ComputerChoiceComputer[],
      values: Record<string, string>,
      captainStart = false,
    ) => readSignalPick(computers, answers(values), { captainStart });
    const mini = { ...macMini, status: "room" as const };
    // The Mac mini only after hours, the MacBook never: it holds for the Mac mini though it has room.
    expect(pick([macBook, mini], { dirmacbook: "avoid", dirmini: "notnow" })).toMatchObject({
      computerId: macMini.computerId,
      mode: "hold",
    });
    // Another computer the directions allow now takes it.
    expect(pick([macBook, mini], { dirmacbook: "none", dirmini: "notnow" })).toMatchObject({
      computerId: null,
      mode: "start",
    });
    // The captain's Start now is never held: with none allowed, the usual rules choose.
    expect(pick([macBook, mini], { dirmacbook: "avoid", dirmini: "notnow" }, true)).toBeUndefined();
    // The task's own words need the Mac mini: it starts there whatever the hours say.
    expect(
      pick([macBook, mini], { canmini: "only", dirmacbook: "use", dirmini: "notnow" }),
    ).toMatchObject({ computerId: macMini.computerId, mode: "start" });
    // The only computer, allowed only at other hours: it holds.
    expect(pick([mini], { dirmini: "notnow" })).toMatchObject({
      computerId: macMini.computerId,
      mode: "hold",
    });
    // A hold waits for a computer in reach when one is not now too.
    expect(
      pick([{ ...macBook, status: "away" }, mini], { dirmacbook: "notnow", dirmini: "notnow" }),
    ).toMatchObject({ computerId: macMini.computerId, mode: "hold" });
  });

  it("reads which direction decided, what it said of each computer, and whether that moves with the clock or presence", () => {
    expect(readDepends(answers({ when: "clock" }))).toEqual({ clock: true, someone: false });
    expect(readDepends(answers({ when: "someone" }))).toEqual({ clock: false, someone: true });
    expect(readDepends(answers({ when: "both" }))).toEqual({ clock: true, someone: true });
    expect(readDepends(answers({ when: "neither" }))).toEqual({ clock: false, someone: false });
    expect(readDepends(answers({ when: "unsure" }))).toEqual({ clock: false, someone: false });
    // Not now holds only for now, whatever the when answer says.
    expect(readDepends(answers({ dirmini: "notnow", when: "neither" }))).toEqual({
      clock: true,
      someone: false,
    });
    const sent = ["Code changes run on the Mac mini.", "Use the MacBook only after 6 PM."];
    expect(readBecause(answers({ because: "directionb" }), sent)).toBe(
      "Use the MacBook only after 6 PM.",
    );
    expect(readBecause(answers({ because: "none" }), sent)).toBeUndefined();
    expect(readBecause(answers({ because: "directionc" }), sent)).toBeUndefined();
    expect(
      readDirected(
        [macBook, macMini, reserved],
        answers({ dirmacbook: "notnow", dirmini: "use", cankuns: "only", dirkuns: "avoid" }),
      ),
    ).toEqual([
      { computerId: null, says: "not-now" },
      { computerId: macMini.computerId, says: "use" },
    ]);
  });

  it("among the computers it may start on, keeps to the best model, then the work it continues, then the most room", () => {
    const pick = (computers: ComputerChoiceComputer[], values: Record<string, string>) =>
      readSignalPick(computers, answers(values))?.computerId;
    const book = { ...macBook, status: "room" as const, continued: false };
    const mini = { ...macMini, status: "room" as const, continued: false };
    const both = { dirmacbook: "use", dirmini: "use" };
    // The best model wins over more room, among use computers and among the rest.
    expect(
      pick(
        [
          { ...book, bestModel: false, roomFor: 3 },
          { ...mini, bestModel: true, roomFor: 1 },
        ],
        both,
      ),
    ).toBe(macMini.computerId);
    expect(
      pick(
        [
          { ...book, bestModel: false, roomFor: 3 },
          { ...mini, bestModel: true, roomFor: 1 },
          { ...reserved, status: "busy" },
        ],
        { dirmacbook: "none", dirmini: "none", dirkuns: "use" },
      ),
    ).toBe(macMini.computerId);
    // Among computers serving the best model, the one the task continues wins over more room.
    expect(
      pick(
        [
          { ...book, roomFor: 3 },
          { ...mini, roomFor: 1, continued: true },
        ],
        both,
      ),
    ).toBe(macMini.computerId);
    // Then the most room.
    expect(
      pick(
        [
          { ...book, roomFor: 1 },
          { ...mini, roomFor: 3 },
        ],
        both,
      ),
    ).toBe(macMini.computerId);
  });

  /**
   * Formal verification, bounded (INF-14679's plan): every room state, every
   * answer to both signals for three computers, and a captain's Start or not
   * (27 x 25^3 x 2 = 843,750 cases). Rule: no task starts on a computer the
   * current answer keeps it off - answered no, avoid or not now, unless the
   * task's own words need it - while another computer is not kept off; none
   * starts on a computer answered not now unless its words need that computer
   * or the captain started it, even when every computer is kept off; none
   * starts out of reach; and a captain's Start is never held.
   */
  it("never starts a task where the current answer keeps it off while another computer is left, nor out of reach", () => {
    const statuses = ["room", "busy", "away"] as const;
    const cans = ["yes", "only", "no", "unsure", undefined] as const;
    const dirs = ["use", "avoid", "notnow", "none", "unsure"] as const;
    const ids = ["macbook", "mini", "kuns"];
    const base = [macBook, macMini, reserved];
    let cases = 0;
    for (let s = 0; s < 27; s += 1) {
      const computers = base.map((computer, at) => ({
        ...computer,
        status: statuses[Math.floor(s / 3 ** at) % 3] as (typeof statuses)[number],
      }));
      for (let a = 0; a < 25 ** 3; a += 1) {
        const values: Record<string, string> = {};
        const kept = ids.map((id, at) => {
          const k = Math.floor(a / 25 ** at) % 25;
          const can = cans[k % 5];
          const dir = dirs[Math.floor(k / 5)] as string;
          if (can) values[`can${id}`] = can;
          values[`dir${id}`] = dir;
          return can !== "only" && (can === "no" || dir === "avoid" || dir === "notnow");
        });
        for (const captainStart of [false, true]) {
          const pick = readSignalPick(computers, answers(values), { captainStart });
          cases += 1;
          const seen = JSON.stringify({ s, values, captainStart });
          if (captainStart) expect(pick?.mode, seen).not.toBe("hold");
          if (pick?.mode !== "start") continue;
          const at = computers.findIndex((computer) => computer.computerId === pick.computerId);
          expect(computers[at]?.status, seen).not.toBe("away");
          if (kept.some((each) => !each)) expect(kept[at], seen).toBe(false);
          const id = ids[at] as string;
          if (!captainStart && values[`can${id}`] !== "only")
            expect(values[`dir${id}`], seen).not.toBe("notnow");
        }
      }
    }
    expect(cases).toBe(843_750);
  });

  it("tells the signals the task's priority and no computer's room; the two questions keep their scored facts", () => {
    const input: ComputerChoiceInput = {
      task: {
        title: "Repair held merge batch #885",
        goal: "Repair it.",
        delivers: "change",
        project: "ledger",
        priority: 0,
      },
      directions: [],
      computers: [macBook, macMini],
    };
    const { facts } = computerChoiceState(
      {
        ...input,
        directions: ["Use the MacBook only after 6 PM."],
        computers: [macBook, { ...macMini, using: false }],
        now: { at: Date.UTC(2026, 11, 15, 2, 30), zone: "America/Los_Angeles" },
      },
      SIGNALS_VERSION,
    );
    expect(facts.task_priority).toBe("urgent (P0)");
    expect(facts.computer_1).toBe(
      "Kun's MacBook Pro (this computer, the one Infinitary's window runs on); whether someone is using it now is unknown",
    );
    expect(facts.computer_2).toBe(
      "Kun’s Mac mini (another computer of the person's); nobody is using it now",
    );
    // INF-14679 (1): the person's local time, weekday and zone.
    expect(facts.local_time).toBe("Mon, Dec 14, 6:30 PM PST");
    expect(facts.time_zone).toBe("America/Los_Angeles (UTC-08:00)");
    expect(facts.standing_directions).toBe("- directiona: Use the MacBook only after 6 PM.");
    const earlier = computerChoiceState(
      { ...input, now: { at: Date.UTC(2026, 11, 15, 2, 30), zone: "America/Los_Angeles" } },
      COMPUTER_QUESTION_VERSION,
    ).facts;
    expect(earlier.task_priority).toBeUndefined();
    expect(earlier.local_time).toBeUndefined();
    expect(earlier.computer_1).toBe(
      "Kun's MacBook Pro (this computer, the one Infinitary's window runs on); has room for about 3 more tasks like this; best model here anthropic-claude/claude-opus-5-5",
    );
  });

  it("says it reads a direction's hours only with the use on and an answerer given the time", () => {
    const models = (on: boolean, native?: boolean) => ({
      allowsUse: () => on,
      ...(native === undefined ? {} : { active: () => ({ native }) }),
    });
    expect(readsHours(models(true, false))).toBe(true);
    expect(readsHours(models(true))).toBe(true);
    expect(readsHours(models(true, true))).toBe(false);
    expect(readsHours(models(false, false))).toBe(false);
  });

  it("asks chat models the signals in one call, and native models the two questions", async () => {
    const asked: { together: boolean; versions: string[] }[] = [];
    const models = (native: boolean): ComputerChoiceModels => ({
      allowsUse: () => true,
      active: () => ({ native }),
      decide: async (caller, _state, questions) => {
        asked.push({
          together: caller.together === true,
          versions: [...new Set(Object.values(questions).map((question) => question.version))],
        });
        return {};
      },
    });
    const input = {
      task: {
        title: "Fix the footer",
        goal: "Fix it.",
        delivers: "change" as const,
        project: "ledger",
      },
      directions: [],
      computers: [macBook, macMini],
    };
    await askComputerChoice(models(false), "t1", input, new AbortController().signal);
    await askComputerChoice(models(true), "t2", input, new AbortController().signal);
    // INF-14679 (3): one computer too, for the signals alone, which read the hours.
    await askComputerChoice(
      models(false),
      "t3",
      { ...input, computers: [macBook] },
      new AbortController().signal,
    );
    await askComputerChoice(
      models(true),
      "t4",
      { ...input, computers: [macBook] },
      new AbortController().signal,
    );
    expect(QUESTION_FOR).toEqual({ chat: "cc18", native: "cc13" });
    expect(asked).toEqual([
      { together: true, versions: ["cc18"] },
      { together: false, versions: ["cc13"] },
      { together: true, versions: ["cc18"] },
    ]);
  });

  // The captain's answer on INF-10859's review: keep the model's answers and
  // re-check room on every pass.
  it("reads the signals' answers again against fresh room, by computer, without asking again", async () => {
    let asks = 0;
    const models: ComputerChoiceModels = {
      allowsUse: () => true,
      active: () => ({ native: false }),
      decide: async () => {
        asks += 1;
        return answers({ dirmacbook: "avoid", dirmini: "use" });
      },
    };
    const input = {
      task: {
        title: "Fix the footer",
        goal: "Fix it.",
        delivers: "change" as const,
        project: "ledger",
      },
      directions: [],
      computers: [macBook, macMini],
    };
    const { pick: kept } = await askComputerChoice(
      models,
      "t1",
      input,
      new AbortController().signal,
    );
    expect(kept).toMatchObject({ computerId: macMini.computerId, mode: "wait" });
    const freed = { ...macMini, status: "room" as const };
    expect(kept?.reread?.([macBook, freed])).toMatchObject({
      computerId: macMini.computerId,
      mode: "start",
    });
    // A list in another order, with a computer the model was not asked about
    // whose name takes the Mac mini's short name: each answer stays with its
    // own computer.
    expect(
      kept?.reread?.([
        { ...reserved, computerId: "studio", name: "Studio mini" },
        { ...freed, continued: false },
        macBook,
      ]),
    ).toMatchObject({
      computerId: macMini.computerId,
      mode: "start",
    });
    expect(kept?.reread?.([macBook, { ...macMini, status: "away" }])).toMatchObject({
      computerId: macMini.computerId,
      mode: "wait",
    });
    expect(asks).toBe(1);
  });

  it("keys a kept answer by the task's priority and the directions that apply", () => {
    const key = computerAskKey(2, ["Code changes run on the Mac mini."]);
    expect(computerAskKey(2, ["Code changes run on the Mac mini."])).toBe(key);
    expect(computerAskKey(0, ["Code changes run on the Mac mini."])).not.toBe(key);
    expect(
      computerAskKey(2, ["Code changes run on the Mac mini.", "Keep mini-0 for urgent work."]),
    ).not.toBe(key);
  });
});

/**
 * INF-14679 (4): a computer's Settings -> Devices row quotes what the newest
 * answer naming a direction said of it, while that still holds.
 */
describe("what the directions said of each computer", () => {
  const record = {
    id: "t1",
    title: "Fix the ledger footer",
    prompt: "Fix it.",
    priority: 2,
  } as unknown as Parameters<ReturnType<typeof computerChooser>["pick"]>[0];
  const repo = { id: "ledger", name: "ledger" } as unknown as Parameters<
    ReturnType<typeof computerChooser>["pick"]
  >[1];
  const answered = (value: string) => ({
    value,
    outcome: "answered" as const,
    version: "cc17-x",
    source: "anthropic-claude/claude-haiku-5-5",
  });

  it("keeps the newest line naming a direction, dropping it once its quarter hour ends or the direction no longer applies", async () => {
    let at = Date.UTC(2026, 11, 15, 1, 50);
    let texts = ["Use the Mac mini only after 6 PM."];
    let when = "clock";
    let mini = "notnow";
    const models: ComputerChoiceModels = {
      allowsUse: () => true,
      active: () => ({ native: false }),
      decide: async () => ({
        dirmacbook: answered("none"),
        dirmini: answered(mini),
        because: answered("directiona"),
        when: answered(when),
      }),
    };
    const chooser = computerChooser(
      models,
      { applying: () => texts.map((text) => ({ text })) as never },
      { now: () => at, zone: () => "America/Los_Angeles" },
    );
    await chooser.pick(record, repo, { kind: "fix" }, [macBook, macMini]);
    expect(chooser.directed()).toEqual([
      {
        computerId: macMini.computerId,
        says: "not-now",
        direction: "Use the Mac mini only after 6 PM",
      },
    ]);
    // 2:00 UTC is the next local quarter hour: an answer read from the clock no longer holds.
    at += 10 * 60_000;
    expect(chooser.directed()).toEqual([]);
    // So does one read from who uses a computer alone.
    texts = ["While I am using the MacBook, run work on the Mac mini."];
    mini = "use";
    when = "someone";
    await chooser.pick(record, repo, { kind: "fix" }, [macBook, macMini]);
    expect(chooser.directed()).toHaveLength(1);
    at += 15 * 60_000;
    expect(chooser.directed()).toEqual([]);
    // A fixed answer holds until the direction is revised or retired.
    when = "neither";
    await chooser.pick(record, repo, { kind: "fix" }, [macBook, macMini]);
    at += 60 * 60_000;
    expect(chooser.directed()).toHaveLength(1);
    texts = ["Use the Mac mini only after 7 PM."];
    expect(chooser.directed()).toEqual([]);
  });
});
