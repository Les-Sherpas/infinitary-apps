import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type BatchRecord, EMPTY_BATCH_RECORD } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { keptBatchVersions } from "../batches/branchVersions";
import { builtOnBatch, enqueue } from "../batches/line";
import { openInMemoryDatabase } from "../storage/db";
import type { MergeAuthorization } from "../storage/taskRecordTypes";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { approvedBaseCandidates } from "./baseFollow";
import { lineageFacts } from "./checkChangeTool";
import { declareMergeRepair } from "./mergeAuthorization";

/**
 * The rule (docs/delivery-rigor.md, "Repairs"): a repair declared `none`
 * is accepted only when every path the repaired change touches, read from
 * the base it sits on, lies inside the approved version's own paths, read
 * from the version the approved head was built on - the default branch, a
 * batch or practice version it was told to rebuild on, a version the open
 * batch's branch carried, or the part it was built on - and every approved
 * path is still there, unless the declaration names the path. A pure rebuild
 * onto a newer base is therefore accepted with no path named, whatever the
 * approved version sat on, even once the batch it sat on was combined again
 * (INF-17016: a rebuild of a change approved on a held batch's early run was
 * read from the default branch and counted the batch's 703 paths). While the batch
 * is open, a version that carried the change itself is not that base even once the
 * change left the batch, since its own files are already in it (the independent
 * review of INF-17016).
 *
 * A bounded check: every approved base below, by every new base, by every
 * repair, by every set of declared paths from the seven a case can touch, runs
 * the host's own path from the record to the verdict - `keptBatchVersions`
 * from the record as it stood at approval to the record once its batch was
 * combined again, `approvedBaseCandidates` over the task and batch records,
 * `lineageFacts` over real git and `declareMergeRepair`. The expected verdict
 * is worked out from the files each case's commits wrote, never from the
 * code's own reading.
 */

// Integration budget (docs/test-cohorts.md): real git, one lineage read per
// case and 120 cases in one test, so the budget is the whole sweep's.
vi.setConfig({ testTimeout: 200_000 });

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { stdio: "pipe" })
    .toString()
    .trim();

function commit(repo: string, file: string, text: string): string {
  writeFileSync(join(repo, file), text);
  run(repo, "add", file);
  run(repo, "commit", "-m", `chore: write ${file}`);
  return run(repo, "rev-parse", "HEAD");
}

/** The approved change's own files: two commits, one file each. */
const OWN = ["own.ts", "own2.ts"];
/** Every path a case's commits can touch outside the default branch's start. */
const PATHS = ["own.ts", "own2.ts", "extra.md", "other.ts", "batch.ts", "fix.ts", "part.ts"];

/**
 * Where the approved head was built:
 * - main: on the default branch, with no record naming a base.
 * - batch: on a held batch's version the crewmate was told to rebuild on.
 * - stale: on the same batch version, with records that also name a stray
 *   version it never sat on and the open batch carrying the change's own
 *   first commit, which an approved head built on it holds.
 * - part: on another task's approved version it was built on.
 * - fix: a held batch's fix, built on the held version, sitting in the open
 *   batch beside the changes it repairs.
 * - earlier: on the open batch's version while it held, which marks nothing in
 *   line, before the batch was combined again on the newer default branch.
 * - run: on a held batch's early run (the held change combined again with its
 *   fix), after the crewmate was told to rebuild on the held version, before
 *   the batch dropped the run and was combined again - INF-16779's 99c6c36.
 * - left: on the open batch's version that carried the change's own first commit,
 *   approved again there, which took the change out of that batch before it was
 *   combined again.
 */
const BASES = ["main", "batch", "stale", "part", "fix", "earlier", "run", "left"] as const;
/**
 * The approved change's paths: its own files and, where no version it was built on
 * carries only other changes, the other files it holds over the default branch.
 */
const APPROVED: Record<(typeof BASES)[number], readonly string[]> = {
  main: OWN,
  batch: OWN,
  stale: OWN,
  part: OWN,
  fix: OWN,
  earlier: OWN,
  run: OWN,
  left: [...OWN, "batch.ts"],
};
/**
 * Where the repaired change sits: the newer default branch, a batch formed
 * again on it carrying the same other change and one more, a newer part.
 */
const NEW_BASES = ["main", "batch", "part"] as const;
/** What the repair did on the new base, and the files that leaves the repaired change touching. */
const REPAIRS = {
  replay: ["own.ts", "own2.ts"],
  extra: ["own.ts", "own2.ts", "extra.md"],
  drop: ["own2.ts"],
  "touch-other": ["own.ts", "own2.ts", "other.ts"],
  "edit-own": ["own.ts", "own2.ts"],
} as const;
type Repair = keyof typeof REPAIRS;

function project() {
  const repo = scratchDir("infinitary-repair-lineage-");
  run(repo, "init", "--initial-branch=main");
  run(repo, "config", "user.name", "Ada Crew");
  run(repo, "config", "user.email", "ada@example.com");
  commit(repo, "readme.md", "meter\n");
  const start = commit(repo, "other.ts", "export const other = 1;\n");
  const at = (from: string, ...files: string[]) => {
    run(repo, "checkout", "--detach", from);
    let head = from;
    for (const file of files) head = commit(repo, file, `// ${file} at ${from.slice(0, 7)}\n`);
    return head;
  };
  const batch = at(start, "batch.ts");
  const fix = at(batch, "fix.ts");
  // An early run combines the held change again from the base, then the fix's own
  // difference, so it does not build on the held version.
  run(repo, "checkout", "--detach", start);
  commit(repo, "batch.ts", "// batch.ts combined again for its early run\n");
  const early = commit(repo, "fix.ts", `// fix.ts at ${batch.slice(0, 7)}\n`);
  // The batch once its fix joined it: the fix's own files in one commit of the batch's.
  run(repo, "checkout", "--detach", batch);
  for (const file of OWN) writeFileSync(join(repo, file), `// ${file} at ${batch.slice(0, 7)}\n`);
  run(repo, "add", ...OWN);
  run(repo, "commit", "-m", "fix: repair the held batch");
  const joined = run(repo, "rev-parse", "HEAD");
  const part = at(start, "part.ts");
  const stray = at(start, "stray.ts");
  const newMain = at(start, "license.md");
  const newBases = {
    main: newMain,
    batch: at(newMain, "batch.ts", "batch2.ts"),
    part: at(newMain, "part.ts"),
  };
  const ownOn = (base: string) => {
    const first = at(base, "own.ts");
    return { first, head: at(first, "own2.ts") };
  };
  const own = {
    main: ownOn(start),
    batch: ownOn(batch),
    stale: ownOn(batch),
    part: ownOn(part),
    fix: ownOn(batch),
    earlier: ownOn(batch),
    run: ownOn(early),
    left: ownOn(at(start, "batch.ts")),
  };
  return { repo, start, batch, fix, early, joined, part, stray, newMain, newBases, own };
}

type Project = ReturnType<typeof project>;

function repaired(
  facts: Project,
  approved: { first: string; head: string },
  onto: string,
  repair: Repair,
) {
  const { repo } = facts;
  run(repo, "checkout", "--detach", onto);
  if (repair !== "drop") run(repo, "cherry-pick", approved.first);
  run(repo, "cherry-pick", approved.head);
  if (repair === "extra") commit(repo, "extra.md", "notes\n");
  if (repair === "touch-other") commit(repo, "other.ts", "export const other = 2;\n");
  if (repair === "edit-own") commit(repo, "own.ts", "export const own = 2;\n");
  return run(repo, "rev-parse", "HEAD");
}

const member = (taskId: string, head: string, commit = head) => ({
  taskId,
  title: taskId,
  body: "",
  at: 2,
  branch: `inf/${taskId}`,
  head,
  commit,
});

/**
 * The record once the batch `own` was approved on, while it held, was combined
 * again on the newer default branch with one more change and `own`'s crewmate
 * was told to rebuild on it, saved over the record as it stood at approval,
 * as every write is. For `run`, its crewmate had been told to rebuild on the
 * held version and built on the early run instead, which the combine dropped.
 */
function combinedAgain(facts: Project, base: "earlier" | "run"): BatchRecord {
  const { repo, batch, early, fix } = facts;
  const other = [{ taskId: "other", head: batch }];
  const branch = "infinitary/batch";
  const trial = {
    task: "repair",
    version: fix,
    head: early,
    base: facts.start,
    members: [
      member("other", batch, run(repo, "rev-parse", `${early}~1`)),
      member("repair", fix, early),
    ],
    at: 4,
  };
  const held: BatchRecord = {
    ...EMPTY_BATCH_RECORD,
    open: {
      head: batch,
      base: facts.start,
      branch,
      since: 2,
      members: [member("other", batch)],
      hold: { at: 3, head: batch, reason: "checks", checks: ["Code checks"] },
    },
    repairSet: {
      held: [batch],
      members: other,
      sentBack: [],
      fixes: [{ taskId: "repair", base: batch, ...(base === "run" ? { trial } : {}) }],
    },
    ...(base === "run"
      ? {
          rebuilds: [
            { taskId: "own", head: "a".repeat(40), on: batch, branch, members: other, at: 1 },
          ],
        }
      : {}),
  };
  const formed = facts.newBases.batch;
  const again: BatchRecord = {
    ...EMPTY_BATCH_RECORD,
    open: {
      head: formed,
      base: facts.newMain,
      branch,
      since: 2,
      members: [
        member("other", batch, run(repo, "rev-parse", `${formed}~1`)),
        member("other2", formed),
      ],
    },
    rebuilds: [
      {
        taskId: "own",
        head: facts.own[base].head,
        on: formed,
        branch,
        members: [...other, { taskId: "other2", head: formed }],
        at: 5,
        ...(base === "run" ? { earlier: [{ on: batch, members: other }] } : {}),
      },
    ],
  };
  return keptBatchVersions(held, again);
}

/**
 * The record once `own`, a member of the open batch at an earlier version of its own, was
 * approved again at a version built on that batch's, and the batch was combined again without
 * it: each write goes through the record's writer, and the line's mark is the app's own.
 */
function leftItsBatch(facts: Project): BatchRecord {
  const { batch, newBases } = facts;
  const { first: carried, head } = facts.own.left;
  const open = {
    head: carried,
    base: facts.start,
    branch: "infinitary/batch",
    since: 2,
    members: [member("other", batch), member("own", facts.own.main.first, carried)],
  };
  const formed: BatchRecord = { ...EMPTY_BATCH_RECORD, open };
  const { commit: _commit, ...approved } = member("own", head);
  const again = keptBatchVersions(formed, enqueue(formed, approved));
  const onBatch = builtOnBatch(again, "own", carried);
  const marked: BatchRecord = {
    ...again,
    line: again.line.map((entry) => ({ ...entry, ...(onBatch ? { onBatch } : {}) })),
  };
  return keptBatchVersions(again, {
    ...marked,
    open: {
      ...open,
      head: newBases.batch,
      base: facts.newMain,
      members: [member("other", batch), member("other2", newBases.batch)],
    },
  });
}

/** The batch record each approved base leaves for the task `own`. */
function batchRecord(facts: Project, base: (typeof BASES)[number]): BatchRecord {
  const other = [{ taskId: "other", head: facts.batch }];
  if (base === "earlier" || base === "run") return combinedAgain(facts, base);
  if (base === "left") return leftItsBatch(facts);
  if (base === "batch") {
    return {
      ...EMPTY_BATCH_RECORD,
      rebuilds: [
        {
          taskId: "own",
          head: "a".repeat(40),
          on: facts.batch,
          branch: "infinitary/batch",
          members: other,
          at: 1,
        },
      ],
    };
  }
  if (base === "stale") {
    const carrying = [{ taskId: "own", head: facts.own.stale.first }, ...other];
    return {
      ...EMPTY_BATCH_RECORD,
      rebuilds: [
        {
          taskId: "own",
          head: "a".repeat(40),
          on: facts.own.stale.first,
          branch: "infinitary/batch",
          members: carrying,
          at: 2,
          earlier: [
            { on: facts.stray, members: [{ taskId: "stray", head: facts.stray }] },
            { on: facts.batch, members: other },
          ],
        },
      ],
      open: {
        head: facts.own.stale.first,
        base: facts.start,
        branch: "infinitary/batch",
        since: 2,
        members: carrying.map((member) => ({
          taskId: member.taskId,
          title: member.taskId,
          body: "",
          at: 2,
          branch: `inf/${member.taskId}`,
          head: member.head,
          commit: member.head,
        })),
      },
    };
  }
  if (base === "fix") {
    return {
      ...EMPTY_BATCH_RECORD,
      open: {
        head: facts.joined,
        base: facts.start,
        branch: "infinitary/batch",
        since: 2,
        members: [
          member("other", facts.batch),
          { ...member("own", facts.own.fix.head, facts.joined), fix: true, heldBase: facts.batch },
        ],
      },
    };
  }
  return EMPTY_BATCH_RECORD;
}

function authorization(approvedHead: string): MergeAuthorization {
  return {
    version: 1,
    id: "approval-own",
    generation: 1,
    issuer: "captain",
    at: 1,
    card: { id: "merge-card", offerId: "offer-1", actionId: "merge" },
    target: {
      repoId: "r1",
      host: "github.com",
      owner: "example",
      name: "meter",
      branch: "inf/own",
      delivery: "direct-pr",
      method: "squash",
    },
    approvedHead,
    proceedWithOpen: false,
    status: "standing",
    lineage: [],
  };
}

function subsets(paths: readonly string[]): string[][] {
  return Array.from({ length: 2 ** paths.length }, (_, mask) =>
    paths.filter((_, index) => mask & (1 << index)),
  );
}

describe("a repair declared none, read from the approved version's own base", () => {
  it("is accepted exactly when every path the two changes do not share is declared, in every bounded case", async () => {
    const facts = project();
    const declarations = subsets(PATHS);
    const wrong: string[] = [];
    let accepted = 0;
    let cases = 0;
    for (const base of BASES) {
      const tasks = new TaskService({ db: openInMemoryDatabase(), now: () => 1_000, strict: true });
      const part = seedTask(tasks, {
        id: "part",
        title: "Add the part",
        status: "completed",
        repoDir: facts.repo,
      });
      const own = seedTask(tasks, {
        id: "own",
        title: "Add the own change",
        status: "completed",
        repoDir: facts.repo,
        repoId: "r1",
        ...(base === "part"
          ? {
              shape: {
                kind: "implement",
                built_on: { task: part.key, branch: "inf/part", head: facts.part },
              },
            }
          : {}),
      });
      const record = batchRecord(facts, base);
      const builtOn = approvedBaseCandidates(tasks, own, {
        get: () => ({ batch: record }),
      });
      const approved = facts.own[base];
      for (const newBase of NEW_BASES) {
        for (const repair of Object.keys(REPAIRS) as Repair[]) {
          cases++;
          const toHead = repaired(facts, approved, facts.newBases[newBase], repair);
          const read = await lineageFacts(facts.repo, {
            approvedHead: approved.head,
            fromHead: approved.head,
            toHead,
            newBase: facts.newBases[newBase],
            ...(builtOn.length ? { builtOn } : {}),
          });
          const touched: readonly string[] = REPAIRS[repair];
          const differ = [
            ...touched.filter((path) => !APPROVED[base].includes(path)),
            ...APPROVED[base].filter((path) => !touched.includes(path)),
          ];
          for (const declared of declarations) {
            seedDelivery(tasks, own.id, { mergeAuthorization: authorization(approved.head) });
            const answer = declareMergeRepair(
              tasks,
              own.id,
              {
                fromHead: approved.head,
                toHead,
                newBase: facts.newBases[newBase],
                impact: "none",
                changedPaths: declared,
                evidence: "rebuilt the change on the newer base",
                validation: "the unit tests",
              },
              read,
              2_000,
            );
            const expected = differ.every((path) => declared.includes(path));
            const got = answer.text.startsWith("Repair accepted");
            if (got) accepted++;
            if (got !== expected) {
              wrong.push(
                `${base} base, ${newBase} new base, ${repair}, declared [${declared.join(", ")}]: expected ${expected ? "accepted" : "refused"}, got ${answer.text}`,
              );
            }
          }
        }
      }
    }
    expect(cases).toBe(BASES.length * NEW_BASES.length * Object.keys(REPAIRS).length);
    // The good outcome happens: every pure replay and own-file edit, declared with no path, among them.
    expect(accepted).toBeGreaterThan(0);
    expect(wrong.slice(0, 5)).toEqual([]);
  });
});
