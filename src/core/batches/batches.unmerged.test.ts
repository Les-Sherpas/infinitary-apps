import type { BatchChange } from "@shared/batches";
import { afterEach, describe, expect, it, vi } from "vitest";
import { passed, setup } from "../../../tests/helpers/batchesHarness";
import type { ForgeReadiness } from "../forge";
import { BATCH_WORDS } from "./batches";
import { BATCH_UNMERGED_WAKE_MS } from "./unmerged";

// Intent: outside issue #1941, as INF-15210's diagnosis reproduced it: a batch whose checks all
// passed sat unmerged for hours while GitHub answered each merge with its server error (502),
// with no log line, no word to the first mate, and the Batches panel reading "checking". Each
// failed try is logged with the host's words and counted on the batch, its owner hears of it
// half an hour after its checks passed, and a merge GitHub took whose result could not be read
// is never sent again. The project and its host are `batchesHarness.ts`.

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

/** GitHub's answer to a merge while its servers fail, as the app words it. */
const SERVER_ERROR =
  "GitHub answered 502 to PUT /repos/acme/meter/pulls/31/merge-async: Server Error";

/** Batch #31 of two approved changes, its checks passed, and the host reading it `readiness`. */
async function greenBatch(readiness: ForgeReadiness, mergeFails?: string) {
  const home = setup();
  home.host.mergeFails = mergeFails;
  home.approve(PARSER);
  home.approve(EXPORT);
  await home.pass();
  home.host.report([passed("build")]);
  home.host.ready(readiness);
  await home.pass();
  return home;
}

/** The app's own log lines about batch merges. */
function mergeLog() {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  return () =>
    warn.mock.calls
      .map((call) => call.map(String).join(" "))
      .filter((line) => line.startsWith("[batches] meter: the merge of"));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a batch whose checks passed and that does not merge", () => {
  it("logs each failed merge try with the host's words, counts it on the batch, and merges once the host takes it", async () => {
    const log = mergeLog();
    const home = await greenBatch("clean", SERVER_ERROR);
    await home.pass();
    await home.pass();
    const head = home.open().head;
    const tries = home.host.merges.length;
    expect(tries).toBeGreaterThanOrEqual(3);
    expect(home.host.merges.every((merge) => merge.head === head)).toBe(true);
    expect(log()).toEqual(
      Array.from(
        { length: tries },
        (_, at) =>
          `[batches] meter: the merge of #31 failed (try ${at + 1}); the next pass tries again: ${SERVER_ERROR}`,
      ),
    );
    expect(home.open()).toMatchObject({ merging: { head, tries, said: SERVER_ERROR } });
    expect(home.open().hold).toBeUndefined();

    home.host.mergeFails = undefined;
    await home.pass();
    expect(home.record().open).toBeUndefined();
    expect(home.place(PARSER)).toMatchObject({ state: "merged", receipt: { number: 31 } });
    expect(home.host.merges).toHaveLength(tries + 1);
  });

  it("tells its owner on each pass from half an hour after its checks passed, while its merges keep failing", async () => {
    const home = await greenBatch("clean", SERVER_ERROR);
    const { since } = home.open().merging ?? { since: 0 };
    home.advance(BATCH_UNMERGED_WAKE_MS - 60_000);
    await home.pass();
    expect(home.heard.unmerged).toEqual([]);
    home.advance(60_000);
    await home.pass();
    await home.pass();
    const head = home.open().head;
    expect(home.heard.unmerged).toHaveLength(2);
    expect(home.heard.unmerged[0]).toMatchObject({
      repo: { name: "meter" },
      open: { head, number: 31 },
      tries: home.host.merges.length - 1,
      said: SERVER_ERROR,
      readiness: "clean",
    });
    expect(home.heard.unmerged[0]?.waitedMs).toBeGreaterThanOrEqual(BATCH_UNMERGED_WAKE_MS);
    expect(home.heard.unmerged[0]?.waitedMs).toBeLessThan(BATCH_UNMERGED_WAKE_MS + 1_000);
    expect(home.open().merging?.since).toBe(since);
  });

  it("tells its owner of a pull request the host never reads ready, with no merge sent", async () => {
    const log = mergeLog();
    const home = await greenBatch("computing");
    home.advance(BATCH_UNMERGED_WAKE_MS);
    await home.pass();
    expect(home.host.merges).toEqual([]);
    expect(log()).toEqual([]);
    expect(home.heard.unmerged).toEqual([
      expect.objectContaining({ tries: 0, readiness: "computing" }),
    ]);
    expect(home.heard.unmerged[0]?.said).toBeUndefined();
  });

  it("never sends again a merge GitHub took whose result could not be read, and finishes if it lands", async () => {
    const log = mergeLog();
    const home = await greenBatch("computing");
    home.host.unconfirmNext = {};
    home.host.ready("clean");
    await home.pass();
    const head = home.open().head;
    expect(home.host.merges).toEqual([expect.objectContaining({ number: 31, head })]);
    expect(log()).toEqual([
      "[batches] meter: the merge of #31 was sent and not confirmed, so it is not sent again at this version: GitHub was asked to merge #31 and has not finished it.",
    ]);

    // Later passes and a restart read the pull request and send nothing: it is held, saying so.
    await home.pass();
    await home.restart();
    home.advance(BATCH_UNMERGED_WAKE_MS);
    await home.pass();
    expect(home.host.merges).toHaveLength(1);
    expect(home.open().hold).toMatchObject({
      reason: "merge-way",
      head,
      detail: BATCH_WORDS.unconfirmed("GitHub"),
    });
    expect(home.heard.notes.at(-1)).toEqual(BATCH_WORDS.unanswered("meter", "#31", "GitHub"));
    expect(home.heard.unmerged).toEqual([]);

    home.host.land(31, "rebase");
    await home.pass();
    expect(home.record().open).toBeUndefined();
    expect(home.place(PARSER)).toMatchObject({ state: "merged", receipt: { number: 31 } });
    expect(home.host.merges).toHaveLength(1);
  });
});
