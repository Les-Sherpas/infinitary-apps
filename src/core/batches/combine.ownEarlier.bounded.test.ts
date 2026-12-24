import type { BatchChange, BatchRecord } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import { AT, change, type Host, host, run, write } from "../../../tests/helpers/combineHost";
import type { Forge } from "../forge";
import { keptBatchVersions } from "./branchVersions";
import { type Combined, combine, generatedOnTop, LEFT_OUT_WORDS, pushBatch } from "./combine";
import { batchCombineInput } from "./combineInput";
import {
  builtOnBatch,
  carried,
  combined,
  declarationsOf,
  declared,
  enqueue,
  hold,
  reopened,
  sendBack,
  withdraw,
} from "./line";
import { BatchRebuilds } from "./rebuild";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): each batch's combines run real git against a bare
// host, up to twenty-seven of them in one test.
vi.setConfig({ testTimeout: 200_000 });

// Intent: a bug being fixed, in the words it was filed with: a change approved again at a version
// built on the open batch version that carried its earlier one goes into the next combine with all
// of its own files, or is left out with a reason, never with files silently missing
// (docs/forge.md, "A change rebuilt on an open batch"). As one rule: the combined version holds
// exactly the default branch, each change it lists and nothing else, where a change approved again
// counts as everything its approved version changed since the work it began with, its earlier
// version's files included; it is left out only when a later change of that batch version edited
// the same lines as its earlier version, and then its reason names that version.
//
// Bounded check: every batch below, against everything the new version may do with the earlier
// one's files, every route such a version takes to a combine, and with another change of that
// batch version staying or leaving. The record steps, the mark, the combine's input and the
// combine are the app's own, over real git.

const GENERATED = "src/schema.generated.ts";
const LABELS = "src/labels.ts";
const LEGEND = "src/legend.ts";
const KEY = "src/legend-key.ts";
const REPO = { id: "repo-meter", name: "meter" };

const lines = (...text: string[]) => `${text.join("\n")}\n`;
/** One file two changes edit far apart, so a lost edit inside a file is seen, not only a lost file. */
const labels = (first: string, last: string) =>
  lines(first, "// 2", "// 3", "// 4", "// 5", "// 6", "// 7", "// 8", last);
const LEGEND_FIRST = lines("legend one", "legend two", "legend three");

const START = {
  ".gitattributes": `${GENERATED} linguist-generated\n`,
  [GENERATED]: "schema: start\n",
  [LABELS]: labels("// first", "// last"),
};

/** The batch version the change is approved again on: its changes in order, and what else it holds. */
const BATCHES = [
  { name: "first of two", order: ["legend", "export"], generated: false, edited: false },
  { name: "last of two", order: ["export", "legend"], generated: false, edited: false },
  { name: "first, under generated files", order: ["legend", "export"], generated: true },
  { name: "last, under generated files", order: ["export", "legend"], generated: true },
  { name: "under a later change to its lines", order: ["legend", "export"], edited: true },
  {
    name: "under a later change to its lines and generated files",
    order: ["legend", "export"],
    generated: true,
    edited: true,
  },
] as const satisfies readonly BatchCase[];
type BatchCase = {
  name: string;
  order: readonly ("legend" | "export")[];
  generated?: boolean;
  edited?: boolean;
};

/** What the version approved again does with its earlier version's files, and what is then its own. */
const WORKS = {
  "adds a file": { label: "// legend", legend: LEGEND_FIRST, key: "key\n" },
  "rewrites them": {
    label: "// legend, again",
    legend: lines("legend 1", "legend 2", "legend 3"),
    key: undefined,
  },
  "drops one and adds a file": { label: "// legend", legend: undefined, key: "key\n" },
} as const;
type Work = keyof typeof WORKS;

const ROUTES = [
  "approved again in the open batch",
  "declared the held batch's own fix",
  "sent back beside its own fix",
  "its own fix, once that batch was stopped and the next forms",
  "practiced on the held batch that still carries it",
] as const;
type Route = (typeof ROUTES)[number];

type World = { at: Host; repo: RepoView; batch: BatchCase; record: BatchRecord; version: string };

const forgeFor = () => ({ defaultBranch: async () => "main" }) as unknown as Forge;
const repoAt = (at: Host) => ({ ...REPO, path: at.home }) as RepoView;

/** The record as the app's one writer saves it (`Batches.save`). */
const save = (previous: BatchRecord, next: BatchRecord) => keptBatchVersions(previous, next);

/** Combine what `carried` gives, and the record once the batch was pushed. */
async function pass(
  at: Host,
  record: BatchRecord,
  join: "fixes" | "line",
  branch: string,
): Promise<{ result: Combined; record: BatchRecord }> {
  const changes = carried(record, join);
  const fixTasks = new Set(
    changes
      .filter((entry) => declarationsOf(record, entry).length > 0)
      .map((entry) => entry.taskId),
  );
  const result = await combine({
    ...(await batchCombineInput({ forgeFor }, repoAt(at), record)),
    changes,
    ...(fixTasks.size ? { fixTasks } : {}),
    at: AT,
  });
  return { result, record: save(record, combined(record, result, { branch, at: AT })) };
}

/** Each waiting change marked as built on the batch version its branch holds, as a pass marks it. */
async function marked(at: Host, record: BatchRecord): Promise<BatchRecord> {
  let saved = record;
  const rebuilds = new BatchRebuilds({
    options: { now: () => AT, settle: () => {}, taskNote: () => {}, forgeFor },
    record: () => saved,
    save: (_id, next) => {
      saved = save(saved, next);
      return saved;
    },
    stillAt: () => true,
  });
  return rebuilds.markRebuilt(repoAt(at), record);
}

const BRANCH = "infinitary-batch/3e1f";

/** The batch pushed with the legend change's earlier version in it, and the default branch moved since. */
async function world(batch: BatchCase): Promise<World> {
  const at = host();
  const onMain = (files: Record<string, string>, words: string) => {
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    for (const [path, text] of Object.entries(files)) write(at.work, path, text);
    run(at.work, "add", "-A");
    run(at.work, "commit", "-m", words);
    run(at.work, "push", "origin", "HEAD:refs/heads/main");
    run(at.work, "fetch", "--quiet", "origin");
  };
  onMain(START, "chore: add the labels");
  const first = {
    legend: () =>
      change(at, {
        taskId: "task-legend",
        title: "feat(chart): add a legend",
        files: {
          [LEGEND]: LEGEND_FIRST,
          [LABELS]: labels("// legend", "// last"),
          ...(batch.generated ? { [GENERATED]: "schema: legend\n" } : {}),
        },
        approvedAt: batch.order.indexOf("legend") + 1,
      }),
    export: () =>
      change(at, {
        taskId: "task-export",
        title: "feat(report): export a report",
        files: { "src/export.ts": "export\n", [LABELS]: labels("// first", "// export") },
        approvedAt: batch.order.indexOf("export") + 1,
      }),
  };
  let record: BatchRecord = { line: [], leftOut: [], receipts: [] };
  for (const name of batch.order) record = save(record, enqueue(record, first[name]()));
  let expected: string | null = null;
  const push = async (head: string) => {
    await pushBatch({ repoDir: at.home, branch: BRANCH, head, expected });
    expected = head;
    run(at.work, "fetch", "--quiet", "origin");
  };
  record = (await pass(at, record, "line", BRANCH)).record;
  await push(record.open?.head as string);
  if (batch.edited) {
    const tint = change(at, {
      taskId: "task-tint",
      title: "feat(chart): tint the legend",
      files: { [LEGEND]: lines("legend one", "legend tinted", "legend three") },
      from: `origin/${BRANCH}`,
      approvedAt: 3,
    });
    record = await marked(at, save(record, enqueue(record, tint)));
    record = (await pass(at, record, "line", BRANCH)).record;
    await push(record.open?.head as string);
  }
  if (batch.generated && record.open) {
    // The project's checks write the generated files for the whole batch, one commit on top.
    const under = record.open.head;
    run(at.work, "checkout", "--quiet", "--detach", under);
    write(at.work, GENERATED, "schema: the whole batch\n");
    run(at.work, "commit", "-am", "chore: write the generated files");
    const pushed = run(at.work, "rev-parse", "HEAD");
    run(at.work, "push", "origin", `HEAD:refs/heads/${BRANCH}`);
    const head = await generatedOnTop({
      repoDir: at.home,
      branch: BRANCH,
      head: under,
      pushed,
      at: AT,
    });
    if (!head) throw new Error("The generated commit was not taken");
    expected = pushed;
    await push(head);
    record = save(record, {
      ...record,
      open: { ...record.open, head, generated: head },
      regenerated: AT,
    });
  }
  expect(record.open?.members.map((member) => member.taskId)).toEqual([
    ...batch.order.map((name) => `task-${name}`),
    ...(batch.edited ? ["task-tint"] : []),
  ]);
  onMain({ "src/clock.ts": "clock\n" }, "feat: add a clock");
  return { at, repo: repoAt(at), batch, record, version: record.open?.head as string };
}

/** The legend change's next version, built on the batch version that carried its earlier one. */
function approvedAgain({ at, batch, version }: World, work: Work): BatchChange {
  const own = WORKS[work];
  run(at.work, "checkout", "--quiet", "-B", "fm/task-legend", version);
  if (own.legend === undefined) run(at.work, "rm", "--quiet", LEGEND);
  else if (!batch.edited) write(at.work, LEGEND, own.legend);
  write(at.work, LABELS, labels(own.label, "// export"));
  if (own.key) write(at.work, KEY, own.key);
  run(at.work, "add", "-A");
  run(at.work, "commit", "-m", "wip: legend, again");
  run(at.work, "push", "--force", "origin", "HEAD:refs/heads/fm/task-legend");
  return {
    taskId: "task-legend",
    branch: "fm/task-legend",
    head: run(at.work, "rev-parse", "HEAD"),
    title: "feat(chart): add a legend with a key",
    body: "",
    at: 10,
  };
}

/** The version approved again taken to a combine by `route`, with the export change gone when it `leaves`. */
async function taken(world: World, again: BatchChange, route: Route, leaves: boolean) {
  const { at, repo, version } = world;
  let record = world.record;
  const step = (next: BatchRecord) => {
    record = save(record, next);
  };
  const held = () =>
    hold(record, { at: AT, head: version, reason: "checks", checks: ["unit-tests"] }).record;
  if (route === "practiced on the held batch that still carries it") {
    step(held());
    const onBatch = builtOnBatch(record, again.taskId, version);
    return combine({
      ...(await batchCombineInput({ forgeFor }, repo, record)),
      changes: [{ ...again, ...(onBatch ? { onBatch } : {}) }],
      priorMembers: record.open?.members ?? [],
      defaultTip: run(at.work, "rev-parse", "origin/main"),
      onto: version,
      mergedWith: (taskId) => record.open?.members.find((member) => member.taskId === taskId)?.head,
      at: AT,
    });
  }
  if (route === "approved again in the open batch") {
    step(enqueue(record, again));
    record = await marked(at, record);
    if (leaves) step(withdraw(record, "task-export"));
    return (await pass(at, record, "line", BRANCH)).result;
  }
  step(held());
  if (route === "sent back beside its own fix")
    step(
      sendBack(record, again.taskId, { head: "the earlier version" }, "its test fails", AT).record,
    );
  step(declared(record, again.taskId, again.head));
  step(enqueue(record, again));
  if (leaves) step(withdraw(record, "task-export"));
  const joined = await pass(at, record, "fixes", BRANCH);
  if (route !== "its own fix, once that batch was stopped and the next forms") return joined.result;
  const stopped = save(joined.record, reopened(joined.record, AT, true));
  return (await pass(at, stopped, "line", "infinitary-batch/77aa")).result;
}

/** Every file of `version` with its text, the generated one aside: the project's checks write it again. */
function tree(dir: string, version: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const line of run(dir, "grep", "--no-color", "--no-line-number", "^", version).split("\n")) {
    const [, file = "", text = ""] = /^([^:]+):(.*)$/.exec(line.slice(version.length + 1)) ?? [];
    if (file !== GENERATED) files[file] = file in files ? `${files[file]}\n${text}` : text;
  }
  return files;
}

describe("a change approved again on the batch version that carried its earlier version", () => {
  it.each(BATCHES)(
    "goes with all of its own work or is left out with a reason: $name",
    async (batch) => {
      const built = await world(batch);
      const { at, version } = built;
      const onMain = tree(at.work, "origin/main");
      let tried = 0;
      // What a version does with the earlier files changes nothing once those files cannot be told apart.
      const works = (Object.keys(WORKS) as Work[]).slice(0, batch.edited ? 1 : undefined);
      for (const work of works) {
        const again = approvedAgain(built, work);
        for (const route of ROUTES)
          for (const leaves of [false, true]) {
            const practiced = route === "practiced on the held batch that still carries it";
            const stopped = route === "its own fix, once that batch was stopped and the next forms";
            // Practice leaves the batch as it is, and a change left out of it joins no later one.
            if ((practiced && leaves) || (stopped && batch.edited)) continue;
            tried++;
            const where = `${work}; ${route}; export ${leaves ? "leaves" : "stays"}`;
            const result = await taken(built, again, route, leaves);
            const said = {
              carried: result.members.map((member) => member.taskId),
              leftOut: result.leftOut.map((left) => [left.change.taskId, left.reason]),
              files: tree(at.home, result.head),
            };
            if (practiced) {
              // Its earlier version is still under it, so the practice version is the change's own.
              expect(said, where).toEqual({
                carried: ["task-legend"],
                leftOut: [],
                files: tree(at.work, again.head),
              });
              continue;
            }
            const others = leaves ? [] : ["task-export"];
            const own = batch.edited ? undefined : WORKS[work];
            expect(said, where).toEqual({
              carried: [...others, ...(own ? ["task-legend"] : [])],
              leftOut: own
                ? []
                : [
                    ["task-tint", expect.stringContaining("no longer combines")],
                    [
                      "task-legend",
                      route === "approved again in the open batch"
                        ? LEFT_OUT_WORDS.earlierWork(version)
                        : LEFT_OUT_WORDS.fixEarlierWork(version),
                    ],
                  ],
              files: {
                ...onMain,
                [LABELS]: labels(own?.label ?? "// first", leaves ? "// last" : "// export").trim(),
                ...(leaves ? {} : { "src/export.ts": "export" }),
                ...(own?.legend ? { [LEGEND]: own.legend.trim() } : {}),
                ...(own?.key ? { [KEY]: own.key.trim() } : {}),
              },
            });
            // The earlier version's generated file is not carried, so the batch says it kept its own.
            expect(
              result.members.find((m) => m.taskId === "task-legend")?.generatedKept,
              where,
            ).toEqual(own && batch.generated ? [GENERATED] : undefined);
          }
      }
      expect(tried).toBe(batch.edited ? 7 : 27);
    },
  );
});
