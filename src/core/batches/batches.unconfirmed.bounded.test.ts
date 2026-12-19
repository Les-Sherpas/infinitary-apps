import type { BatchChange } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import { passed, setup } from "../../../tests/helpers/batchesHarness";

// Intent: outside issue #1941's case C, as INF-15210's diagnosis reproduced it: GitHub took a
// batch's background merge (202), every read of its result failed with GitHub's 502, and the
// app sent the merge again about once a minute. The rule, in one sentence: a batch merge the
// host took and did not confirm is never sent again at that version, whatever the host answers
// on the later passes and whether or not the app restarts between them.
//
// Bounded check: every combination below, run on the real Batches over its stand-in host.

const CHANGES: BatchChange[] = [
  {
    taskId: "t-parser",
    branch: "inf/parser-dates",
    head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
    title: "fix(parser): read dates with a time zone",
    body: "- Dates with a time zone are read as written.",
    at: 1_000,
  },
  {
    taskId: "t-export",
    branch: "inf/export-csv",
    head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
    title: "feat(export): add a CSV export",
    body: "- A report exports as CSV.",
    at: 2_000,
  },
];

/** What happens where the project lives before each later pass. */
const EVENTS = [
  "nothing",
  "its merge lands",
  "the host says its merge failed",
  "the app restarts",
] as const;
type Event = (typeof EVENTS)[number];

/** Every sequence of `length` events. */
function sequences(length: number): Event[][] {
  if (length === 0) return [[]];
  return sequences(length - 1).flatMap((rest) => EVENTS.map((event) => [...rest, event]));
}

describe("a batch merge the host took and did not confirm (bounded check)", () => {
  it("is never sent again at its version, over every sequence of two later passes", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const outcomes: string[] = [];
    let cases = 0;
    for (const namesVersion of [true, false])
      for (const reference of [undefined, "31/merge-1"])
        for (const events of sequences(2)) {
          cases++;
          const home = setup();
          home.host.noVersion = !namesVersion;
          for (const change of CHANGES) home.approve(change);
          await home.pass();
          home.host.report([passed("build")]);
          home.host.ready("clean");
          home.host.unconfirmNext = reference ? { task: reference } : {};
          await home.pass();
          const head = home.host.merges[0]?.head;
          const way = home.host.merges[0]?.way ?? "rebase";
          for (const event of events) {
            if (event === "its merge lands" && !home.host.pulls.get(31)?.merged)
              home.host.land(31, way);
            if (event === "the host says its merge failed" && reference)
              home.host.refusedTasks.add(reference);
            if (event === "the app restarts") await home.restart();
            await home.pass();
          }
          const sent = home.host.merges.filter((merge) => merge.head === head).length;
          if (head === undefined || sent !== 1)
            outcomes.push(
              `${namesVersion ? "a host whose merge names its version" : "a host whose merge names none"}, ${reference ? "with" : "without"} a reference, ${events.join(" / ")}: sent ${sent} times at ${head}`,
            );
        }
    vi.restoreAllMocks();
    expect(cases).toBe(64);
    expect(outcomes).toEqual([]);
  }, 60_000);
});
