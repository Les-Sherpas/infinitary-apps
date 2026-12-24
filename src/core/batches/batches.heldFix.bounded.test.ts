import type { BatchChange } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import { failed, passed, REPO, running, setup } from "../../../tests/helpers/batchesHarness";

// Intent: two bugs being fixed, both a held batch running checks certain to fail because its
// repair was missing (docs/forge.md, "A held batch"). A send-back beside the fix during the
// fix's early run put the held version, which had failed, back on the batch's branch; and a
// batch the fix had joined was combined again without it while its next version was still in
// its own branch check. The rules, one sentence each:
//
// 1. Once a change was sent back from a held batch, or one of its members left or was
//    reworded, no later push puts a version whose checks already failed on its branch.
// 2. Once a declared fix joined a batch that held, every later push of that batch carries a
//    version of the fix, while the fix's task is open and its declaration stands.
//
// Bounded check: every pair of events named below, each followed by a pass, run on the real
// Batches over its stand-in host (`batchesHarness.ts`).

const PARSER: BatchChange = {
  taskId: "t-parser",
  branch: "fm/task-parser",
  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
  title: "fix(parser): read dates with a time zone",
  body: "- Dates with a time zone are read as written.",
  at: 1_000,
};
const EXPORT: BatchChange = {
  taskId: "t-export",
  branch: "fm/task-export",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  title: "feat(export): add a CSV export",
  body: "- A report exports as CSV.",
  at: 2_000,
};
const LEGEND: BatchChange = {
  taskId: "t-legend",
  branch: "fm/task-legend",
  head: "0f9e8d7c6b5a49382716f5e4d3c2b1a009182736",
  title: "fix(chart): keep the legend inside the chart",
  body: "- The legend no longer overlaps the bars.",
  at: 3_000,
};
const FIX: BatchChange = {
  taskId: "t-fix",
  branch: "fm/task-fix",
  head: "3c2b1a0918f7e6d5c4b3a2918070f6e5d4c3b2a1",
  title: "fix(export): read dates through the parser's new form",
  body: "- The export reads dates as the parser now writes them.",
  at: 7_000,
};
const FIX_NEXT: BatchChange = { ...FIX, head: "b8e1f04a7c2d9e5b3f6a0c8d1e4b7a2f5c9d0e3b" };
const REASON = "its export test fails on the batch's version";
const REWORDED = { ...EXPORT, body: "- A report exports as quoted CSV." };

type Home = ReturnType<typeof setup>;

/** Each version whose checks the host read failed, with how many pushes came before. */
type Failed = Map<string, number>;

function reportFailed(home: Home, failedAt: Failed) {
  home.host.report([passed("build"), failed("unit-tests")]);
  const head = home.host.batchHead();
  if (!failedAt.has(head)) failedAt.set(head, home.heard.pushes.length);
}

const membersOf = (home: Home) =>
  JSON.stringify(
    (home.record().open?.members ?? []).map(({ taskId, head, title, body }) => [
      taskId,
      head,
      title,
      body,
    ]),
  );

const MEMBER_CHANGES = [
  "the repair sends a change back beside the fix",
  "the repair sends a change back alone",
  "the repair sends a change back and withdraws the fix",
  "a member leaves",
  "a member is reworded",
] as const;
const THEN = [
  "another pass",
  "the fix is approved",
  "the batch's checks fail",
  "the repair withdraws the fix",
  "the app restarts",
] as const;
type EarlyRunEvent = (typeof MEMBER_CHANGES)[number] | (typeof THEN)[number];

/** Two approved changes held on a failed check, a third in line, and the fix's early run. */
async function heldWithEarlyRun(failedAt: Failed) {
  const home = setup();
  home.repos.configure(REPO, { batchGap: 180 });
  home.approve(PARSER);
  home.approve(EXPORT);
  await home.pass();
  reportFailed(home, failedAt);
  await home.pass();
  home.approve(LEGEND);
  await home.pass();
  const held = home.open();
  home.builtOn.set(FIX.head, held.head);
  await home.batches.declareFix(REPO, FIX.taskId, FIX.head);
  await home.pass();
  const { taskId, branch, head, title, body } = FIX;
  await home.batches.revise(REPO, { taskId, branch, head, title, body });
  await home.pass();
  home.host.report([passed("build"), running("unit-tests")]);
  return { home, held: held.head };
}

async function earlyRunEvent(home: Home, held: string, event: EarlyRunEvent, failedAt: Failed) {
  const sendBack = {
    action: "send-back" as const,
    head: held,
    changes: [{ taskId: EXPORT.taskId, reason: REASON }],
  };
  if (event === "the repair sends a change back beside the fix")
    await home.batches.answer(REPO, sendBack, FIX.taskId);
  if (event === "the repair sends a change back alone") await home.batches.answer(REPO, sendBack);
  if (event === "the repair sends a change back and withdraws the fix")
    await home.batches.answer(REPO, sendBack, { withdraw: FIX.taskId });
  if (event === "a member leaves") await home.batches.withdraw(REPO, PARSER.taskId);
  if (event === "a member is reworded") await home.batches.revise(REPO, REWORDED);
  if (event === "the fix is approved") await home.approve(FIX);
  if (event === "the batch's checks fail") reportFailed(home, failedAt);
  if (event === "the repair withdraws the fix") await home.batches.withdrawFix(REPO, FIX.taskId);
  if (event === "the app restarts") await home.restart();
  await home.pass();
}

const JOINED_EVENTS = [
  "the fix's approval moves to its next version",
  "the fix's story is confirmed at its next version",
  "the fix's next version is approved",
  "a member leaves",
  "the batch's checks fail",
] as const;
type JoinedEvent = (typeof JOINED_EVENTS)[number];

/** Two approved changes held on a failed check, and the declared fix joined at its approval. */
async function heldWithFixJoined() {
  const home = setup();
  home.approve(PARSER);
  home.approve(EXPORT);
  await home.pass();
  home.host.report([passed("build"), failed("unit-tests")]);
  await home.pass();
  await home.batches.declareFix(REPO, FIX.taskId);
  await home.approve(FIX);
  await home.pass();
  home.host.report([passed("build"), running("unit-tests")]);
  return home;
}

async function joinedEvent(home: Home, event: JoinedEvent) {
  if (event === "the fix's approval moves to its next version")
    home.approvals.set(FIX.taskId, FIX_NEXT.head);
  if (event === "the fix's story is confirmed at its next version") {
    const { taskId, branch, head, title, body } = FIX_NEXT;
    await home.batches.revise(REPO, { taskId, branch, head, title, body });
  }
  if (event === "the fix's next version is approved") await home.approve(FIX_NEXT);
  if (event === "a member leaves") await home.batches.withdraw(REPO, PARSER.taskId);
  if (event === "the batch's checks fail")
    home.host.report([passed("build"), failed("unit-tests")]);
  await home.pass();
}

describe("a held batch's repair (bounded check)", () => {
  it("never puts a version that failed on the branch again once its members changed during the fix's early run, for every member change and each next event", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken: string[] = [];
    let cases = 0;
    for (const change of MEMBER_CHANGES)
      for (const then of THEN) {
        cases++;
        const failedAt: Failed = new Map();
        const { home, held } = await heldWithEarlyRun(failedAt);
        const from = home.heard.pushes.length;
        const before = membersOf(home);
        await earlyRunEvent(home, held, change, failedAt);
        if (membersOf(home) === before) {
          broken.push(`${change}: changed no member`);
          continue;
        }
        await earlyRunEvent(home, held, then, failedAt);
        const again = home.heard.pushes.flatMap((push, at) => {
          const failedBefore = failedAt.get(push.head);
          return at >= from && failedBefore !== undefined && failedBefore <= at ? [push.head] : [];
        });
        if (again.length) broken.push(`${change} / ${then}: pushed ${again.join(", ")} again`);
      }
    vi.restoreAllMocks();
    expect(cases).toBe(25);
    expect(broken).toEqual([]);
  }, 120_000);

  it("carries the joined fix in every later push of its batch, over every sequence of two events", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken: string[] = [];
    let cases = 0;
    for (const first of JOINED_EVENTS)
      for (const second of JOINED_EVENTS) {
        cases++;
        const home = await heldWithFixJoined();
        const from = home.heard.pushes.length;
        await joinedEvent(home, first);
        await joinedEvent(home, second);
        const without = home.heard.pushes
          .slice(from)
          .filter(
            (push) =>
              !(home.host.carried.get(push.head) ?? []).some(
                (commit) => commit.title === FIX.title,
              ),
          );
        if (without.length)
          broken.push(
            `${first} / ${second}: pushed ${without.map((push) => push.head).join(", ")} without the fix`,
          );
      }
    vi.restoreAllMocks();
    expect(cases).toBe(25);
    expect(broken).toEqual([]);
  }, 120_000);
});
