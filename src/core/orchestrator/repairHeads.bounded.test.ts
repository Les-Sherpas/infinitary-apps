import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { openInMemoryDatabase } from "../storage/db";
import type { MergeAuthorization } from "../storage/taskRecordTypes";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { lineageFacts, wholeRepairHeads } from "./checkChangeTool";
import {
  candidateHead,
  declareMergeRepair,
  type LineageFacts,
  type LineageQuestion,
} from "./mergeAuthorization";

/**
 * The rule (INF-14504, where a kept merge stopped on a repair declared to
 * 3d902d52db although the branch head was that commit): whatever length a
 * crewmate writes a repair's commit ids at, from git's shortest abbreviation
 * of four hex digits to the whole id, in lower or upper case, the kept
 * approval then covers the whole id of each commit it named, which is what
 * the merge compares with the branch head it reads.
 *
 * A bounded check: every length from 4 to 40, by which heads are written
 * short (fromHead, toHead, newBase, or all three), by lower and upper case,
 * runs the host's own path from the declaration to the record -
 * `wholeRepairHeads` and `lineageFacts` over real git and
 * `declareMergeRepair`. The whole ids are the ones git gave the fixture's
 * commits as it wrote them, never the code's own reading.
 */

// Integration budget (docs/test-cohorts.md): real git, up to six reads per
// case and 296 cases in one test, so the budget is the whole sweep's.
vi.setConfig({ testTimeout: 120_000 });

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/** One identity and date for every commit, so each has the same id on every run. */
const IDENTITY = {
  GIT_AUTHOR_NAME: "Ada Crew",
  GIT_AUTHOR_EMAIL: "ada@example.com",
  GIT_AUTHOR_DATE: "1767225600 +0000",
  GIT_COMMITTER_NAME: "Ada Crew",
  GIT_COMMITTER_EMAIL: "ada@example.com",
  GIT_COMMITTER_DATE: "1767225600 +0000",
};

const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], {
    env: { ...process.env, ...IDENTITY },
    stdio: "pipe",
  })
    .toString()
    .trim();

function commit(repo: string, file: string, text: string): string {
  writeFileSync(join(repo, file), text);
  run(repo, "add", file);
  run(repo, "commit", "-m", `chore: write ${file}`);
  return run(repo, "rev-parse", "HEAD");
}

/**
 * The approved change on the default branch as it was, the default branch
 * moved on, and the approved change replayed onto it: a pure rebuild, which
 * the host accepts with no path named.
 */
function project() {
  const repo = scratchDir("infinitary-repair-heads-");
  run(repo, "init", "--initial-branch=main");
  const start = commit(repo, "readme.md", "meter\n");
  const approvedHead = commit(repo, "own.ts", "export const own = 1;\n");
  run(repo, "checkout", "--detach", start);
  const newBase = commit(repo, "license.md", "MIT\n");
  run(repo, "cherry-pick", approvedHead);
  const toHead = run(repo, "rev-parse", "HEAD");
  return { repo, approvedHead, newBase, toHead };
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

const HEADS = ["fromHead", "toHead", "newBase"] as const;
const SHORT = [["fromHead"], ["toHead"], ["newBase"], HEADS] as const;
const LENGTHS = Array.from({ length: 40 - 4 + 1 }, (_, index) => index + 4);

describe("a repair whose heads are written as short commit ids", () => {
  it("records the whole id of each commit named, in every bounded case", async () => {
    const facts = project();
    const whole = { fromHead: facts.approvedHead, toHead: facts.toHead, newBase: facts.newBase };
    const tasks = new TaskService({ db: openInMemoryDatabase(), now: () => 1_000, strict: true });
    const own = seedTask(tasks, {
      id: "own",
      title: "Add the own change",
      status: "completed",
      repoDir: facts.repo,
      repoId: "r1",
    });
    // The lineage read depends only on the heads it is given: a case that
    // resolves them as an earlier case did reads what that case read.
    const read = new Map<string, LineageFacts>();
    const lineage = async (question: LineageQuestion) => {
      const key = JSON.stringify([question.fromHead, question.toHead, question.newBase]);
      const known = read.get(key) ?? (await lineageFacts(facts.repo, question));
      read.set(key, known);
      return known;
    };
    const wrong: string[] = [];
    let cases = 0;
    for (const length of LENGTHS) {
      for (const short of SHORT) {
        for (const upper of [false, true]) {
          cases++;
          const written = (field: (typeof HEADS)[number]) => {
            if (!(short as readonly string[]).includes(field)) return whole[field];
            const cut = whole[field].slice(0, length);
            return upper ? cut.toUpperCase() : cut;
          };
          const declared = {
            fromHead: written("fromHead"),
            toHead: written("toHead"),
            newBase: written("newBase"),
            impact: "none" as const,
            changedPaths: [],
            evidence: "rebuilt the change on the newer base",
            validation: "the unit tests",
          };
          const resolved = await wholeRepairHeads(facts.repo, declared);
          if ("refused" in resolved) {
            wrong.push(`${length} ${short.join("+")} ${upper}: refused ${resolved.refused}`);
            continue;
          }
          seedDelivery(tasks, own.id, {
            mergeAuthorization: authorization(facts.approvedHead),
          });
          const answer = declareMergeRepair(
            tasks,
            own.id,
            resolved.repair,
            await lineage({
              approvedHead: facts.approvedHead,
              fromHead: resolved.repair.fromHead,
              toHead: resolved.repair.toHead,
              newBase: resolved.repair.newBase,
              read: async () => null,
            }),
            2_000,
          );
          const kept = tasks.get(own.id)?.delivery?.mergeAuthorization;
          const step = kept?.lineage.at(-1);
          const got = {
            accepted: answer.text.startsWith("Repair accepted"),
            covers: kept ? candidateHead(kept) : undefined,
            fromHead: step?.fromHead,
            toHead: step?.toHead,
            newBase: step?.newBase,
          };
          const expected = { accepted: true, covers: whole.toHead, ...whole };
          if (JSON.stringify(got) !== JSON.stringify(expected))
            wrong.push(
              `${length} ${short.join("+")} ${upper ? "upper" : "lower"}: got ${JSON.stringify(got)}, ${answer.text}`,
            );
        }
      }
    }
    expect(cases).toBe(LENGTHS.length * SHORT.length * 2);
    expect(wrong.slice(0, 5)).toEqual([]);
  });
});
