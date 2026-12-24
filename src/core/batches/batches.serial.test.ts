import { type BatchChange, repairFixesOf } from "@shared/batches";
import { afterEach, describe, expect, it, vi } from "vitest";
import { failed, REPO, setup } from "../../../tests/helpers/batchesHarness";
import { firedTimers } from "../../../tests/helpers/firedTimers";
import type { ForgePull } from "../forge";
import { currentRequest, RequestLimit, requestAbort } from "../session/requestLimit";
import { CREW_WRITE_TURN_MS } from "./turns";

// Intent: the captain's ask after INF-17002, "once we understood it, we should figure out a
// durable fix so this doesn't happen again". On Dec 23 a repair's batch declaration and two
// stories' confirmations waited behind queued batch passes for over five minutes, answered
// "starting" at the home's limit, and one declaration landed 23.7 minutes after it was sent.
// The fix, part 1 of INF-17002's proposal: a write runs as soon as the turn running now ends,
// ahead of every waiting pass; passes asked for while one waits join it; a crewmate's waiting
// write names what it waits behind; one that has not started 2 minutes after it was asked, or
// whose request the home gave up on, leaves unrun and says nothing was recorded; a write no
// crewmate asked for, such as the captain's approval, is never dropped; and a pass of 60 s or
// more logs its phases' times. The project and its host are `batchesHarness.ts`; the request
// limit is the home's own.

const PARSER: BatchChange = {
  taskId: "t-parser",
  branch: "inf/parser-dates",
  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
  title: "fix(parser): read dates with a time zone",
  body: "- Dates with a time zone are read as written.",
  at: 1_000,
};
const EXPORT: BatchChange = {
  taskId: "t-export",
  branch: "inf/export-csv",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  title: "feat(export): add a CSV export",
  body: "- A report exports as CSV.",
  at: 2_000,
};
const LEGEND: BatchChange = {
  taskId: "t-legend",
  branch: "inf/chart-legend",
  head: "0f9e8d7c6b5a49382716f5e4d3c2b1a009182736",
  title: "fix(chart): keep the legend inside the chart",
  body: "- The legend no longer overlaps the bars.",
  at: 3_000,
};
/** The repair whose crewmate declares its change the held batch's fix. */
const REPAIR = "t-repair";

const MINUTE = 60_000;

/** Lets every turn and read already able to go on reach its next wait. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Batch #31 of PARSER and EXPORT held for a failed check, with the host's pull request read
 * waiting each time until the test lets it go, as GitHub answering slowly does, and the
 * request limit a crewmate's tool asks through.
 */
async function heldWithSlowHost() {
  const turnTimers = firedTimers();
  const limitTimers = firedTimers();
  const home = setup(undefined, { request: currentRequest, schedule: turnTimers.schedule });
  home.approve(PARSER);
  home.approve(EXPORT);
  await home.pass();
  home.host.report([failed("build")]);
  await home.pass();
  expect(home.open()).toMatchObject({ number: 31, hold: { reason: "checks" } });
  const held = home.open().head;

  /** What the record held as each pass read the pull request: the repair's fix, LEGEND in line. */
  const reads: { fix: boolean; legend: boolean }[] = [];
  /** The request signal each of those reads would join, as the GitHub host's calls do. */
  const signals: (AbortSignal | undefined)[] = [];
  const waiting: (() => void)[] = [];
  let holding = true;
  const pull = home.forge.pull?.bind(home.forge);
  if (!pull) throw new Error("the stand-in host reads pull requests");
  home.forge.pull = async (number: number): Promise<ForgePull> => {
    const record = home.record();
    reads.push({
      fix: repairFixesOf(record).includes(REPAIR),
      legend: record.line.some((entry) => entry.taskId === LEGEND.taskId),
    });
    signals.push(requestAbort().signal);
    if (holding) await new Promise<void>((resolve) => waiting.push(resolve));
    return pull(number);
  };
  const limited: string[] = [];
  const requests = new RequestLimit({
    now: limitTimers.now,
    onLimit: (at) => limited.push(at.step),
    schedule: limitTimers.schedule,
  });
  /** The repair's crewmate declares its change the held batch's fix, as `check_change` does. */
  const declare = () =>
    requests.run(REPAIR, "check_change", "inf:work:check-change", () =>
      home.batches.declareFix(REPO, REPAIR, undefined, held),
    );
  return {
    home,
    held,
    reads,
    signals,
    requests,
    limited,
    turnTimers,
    limitTimers,
    declare,
    /** The pass held at its read goes on. */
    async letGo() {
      await settle();
      waiting.shift()?.();
      await settle();
    },
    /** Every pass held now and any that follows reads at once, each read still counted. */
    async letAllGo() {
      holding = false;
      while (waiting.length) {
        waiting.shift()?.();
        await settle();
      }
    },
  };
}

/** A promise's outcome as its caller hears it, read without waiting. */
function heard<T>(promise: Promise<T>) {
  const out: { value?: T; error?: string; done: boolean } = { done: false };
  promise.then(
    (value) => Object.assign(out, { value, done: true }),
    (caught: unknown) =>
      Object.assign(out, {
        error: caught instanceof Error ? caught.message : String(caught),
        done: true,
      }),
  );
  return out;
}

afterEach(() => vi.restoreAllMocks());

describe("a write to a project's batches while passes run and wait", () => {
  it("runs a crewmate's declaration as soon as the running pass ends, ahead of the passes asked for meanwhile, which run once", async () => {
    const at = await heldWithSlowHost();
    const running = at.home.pass();
    await settle();
    expect(at.reads).toEqual([{ fix: false, legend: false }]);
    // The minute pass and two more asks while it runs, as the tick and earlier writes ask them.
    const asked = [at.home.pass(), at.home.batches.sweep(), at.home.pass()];
    at.home.advance(9 * MINUTE);
    const declared = heard(at.declare());
    await settle();
    expect(at.requests.steps(REPAIR)).toEqual([
      expect.objectContaining({ step: "waiting for meter's batch pass, running 9m" }),
    ]);

    await at.letGo();
    await running;
    await settle();
    // The declaration answered while the one pass asked meanwhile is still held at its read.
    expect(declared).toEqual({ value: undefined, done: true });
    expect(at.reads).toEqual([
      { fix: false, legend: false },
      { fix: true, legend: false },
    ]);

    await at.letAllGo();
    await Promise.all(asked);
    expect(at.reads).toHaveLength(2);
    expect(repairFixesOf(at.home.record())).toEqual([REPAIR]);
  });

  it("names the writes still ahead of a crewmate's waiting write", async () => {
    const at = await heldWithSlowHost();
    const running = at.home.pass();
    await settle();
    at.home.advance(45_000);
    const approved = at.home.approve(LEGEND);
    const declared = heard(at.declare());
    await settle();
    expect(at.requests.steps(REPAIR)).toEqual([
      expect.objectContaining({
        step: "waiting for meter's batch pass, running 45s, with 1 write ahead",
      }),
    ]);

    await at.letAllGo();
    await running;
    await approved;
    await settle();
    expect(declared).toEqual({ value: undefined, done: true });
  });

  it("drops a crewmate's write that has not started 2 minutes after it was asked, saying nothing was recorded", async () => {
    const at = await heldWithSlowHost();
    const running = at.home.pass();
    await settle();
    at.home.advance(9 * MINUTE);
    const declared = heard(at.declare());
    await settle();

    at.turnTimers.advance(CREW_WRITE_TURN_MS - 1);
    await settle();
    expect(declared.done).toBe(false);
    at.turnTimers.advance(1);
    await settle();
    expect(declared).toEqual({
      error:
        "The computer where your first mate lives waited 2 minutes for this write's turn at meter's batches, behind meter's batch pass, running 9m when it was asked, and dropped it before it ran, so nothing of it was recorded there. Send it again.",
      done: true,
    });

    await at.letAllGo();
    await running;
    await at.home.pass();
    expect(repairFixesOf(at.home.record())).toEqual([]);
    expect(at.home.open().repair).toBeUndefined();
  });

  it("never runs a crewmate's waiting write once the home gave up on its request", async () => {
    const at = await heldWithSlowHost();
    const running = at.home.pass();
    await settle();
    at.home.advance(9 * MINUTE);
    const declared = heard(at.declare());
    await settle();

    at.limitTimers.advance(5 * MINUTE);
    await settle();
    expect(at.limited).toEqual(["waiting for meter's batch pass, running 9m"]);
    expect(declared.error).toContain("its last step: waiting for meter's batch pass, running 9m");

    await at.letAllGo();
    await running;
    await at.home.pass();
    expect(repairFixesOf(at.home.record())).toEqual([]);
  });

  it("keeps the captain's approval waiting however long the pass runs, and puts it in line ahead of the waiting pass", async () => {
    const at = await heldWithSlowHost();
    const running = at.home.pass();
    await settle();
    const asked = at.home.pass();
    const approved = heard(at.home.approve(LEGEND));
    at.turnTimers.advance(10 * CREW_WRITE_TURN_MS);
    await settle();
    expect(approved.done).toBe(false);

    await at.letGo();
    await running;
    await settle();
    expect(approved).toEqual({ value: undefined, done: true });
    expect(at.home.place(LEGEND)).toMatchObject({ state: "waiting" });
    expect(at.reads.at(-1)).toEqual({ fix: false, legend: true });
    await at.letAllGo();
    await asked;
  });
});

describe("a turn's own request", () => {
  it("reads the host outside every request for a pass asked outside one, though it waited behind a pass a crewmate's request asked and that request hit its limit", async () => {
    const at = await heldWithSlowHost();
    // The repair's request asks a pass as its declaration lands, and then never answers.
    void at.requests
      .run(REPAIR, "check_change", "inf:work:check-change", async () => {
        await at.home.batches.declareFix(REPO, REPAIR, undefined, at.held);
        await new Promise<never>(() => undefined);
      })
      .catch(() => undefined);
    await settle();
    expect(at.reads).toEqual([{ fix: true, legend: false }]);
    at.limitTimers.advance(5 * MINUTE);
    expect(at.limited).toEqual(["recording in meter's batches"]);
    // The tick's pass, asked outside any request while that one still reads.
    const ticked = at.home.pass();

    await at.letAllGo();
    await ticked;
    expect(at.signals.map((signal) => signal?.aborted)).toEqual([true, undefined]);
  });

  it("records passed and withdraws the repair's fix in one answer, before the pass that declaration asks for reads the host", async () => {
    const at = await heldWithSlowHost();
    await at.declare();
    await at.letGo();
    expect(repairFixesOf(at.home.record())).toEqual([REPAIR]);

    const answered = heard(
      at.requests.run(REPAIR, "check_change", "inf:work:check-change", () =>
        at.home.batches.declarePassed(REPO, at.held, { withdraw: REPAIR }, REPAIR),
      ),
    );
    await settle();
    expect(answered).toEqual({ value: undefined, done: true });
    expect(at.home.record().repairSet?.passed).toEqual({ head: at.held, checks: ["build"] });
    expect(repairFixesOf(at.home.record())).toEqual([]);
    // The pass the declaration asked for is still held at its read, which saw both.
    expect(at.reads.at(-1)).toEqual({ fix: false, legend: false });
    await at.letAllGo();
  });
});

describe("a slow pass", () => {
  it("writes each phase's time to the app's log once a pass takes 60 seconds or more, and nothing for a faster one", async () => {
    const at = await heldWithSlowHost();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fast = at.home.pass();
    await at.letGo();
    await fast;
    expect(warn).not.toHaveBeenCalled();

    const slow = at.home.pass();
    await settle();
    at.home.advance(61_000);
    await at.letGo();
    await slow;
    expect(warn.mock.calls).toEqual([
      [
        "[batches] repo-meter: a pass took 61.0s: read 0.0s, rebuilt 0.0s, follow 61.0s, standing 0.0s, combine 0.0s, excluded 0.0s, line 0.0s, practice 0.0s",
      ],
    ]);
  });
});
