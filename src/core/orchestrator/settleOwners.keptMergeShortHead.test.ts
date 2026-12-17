/**
 * The captain's kept merge approval (FI3-304) carried to a repair the
 * crewmate names by a short commit id. A crewmate declared its repair to
 * 3d902d52db; the host accepted it, then the kept merge stopped, saying the
 * branch at 3d902d52dbe9de534acf0bed08549bc571345bb5 was past the approval
 * covering 3d902d52db, the same commit (INF-14504). The declaration now
 * records the whole id of the one commit a short id names, and refuses a
 * short id two commits share.
 * Each case drives a real CrewSupervisor and its CheckChangeTool through the
 * crew harness (tests/helpers/crewHarness.ts); the kept merge fixture
 * (tests/helpers/crewHarnessGit.ts) is a real project folder, and the
 * repaired versions are real commits in it.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import { kept, NEW_BASE, repair, repairTurn } from "../../../tests/helpers/crewHarnessGit";

// Integration budget (docs/test-cohorts.md): two kept-merge fixtures over real git.
vi.setConfig({ testTimeout: 30_000 });

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

/** One identity for the commits this file writes, whatever the shell running it sets. */
const IDENTITY = {
  GIT_AUTHOR_NAME: "Ada Crew",
  GIT_AUTHOR_EMAIL: "ada@example.com",
  GIT_AUTHOR_DATE: "1767225600 +0000",
  GIT_COMMITTER_NAME: "Ada Crew",
  GIT_COMMITTER_EMAIL: "ada@example.com",
  GIT_COMMITTER_DATE: "1767225600 +0000",
};
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const git = (dir: string, args: string[], input?: string) =>
  execFileSync("git", ["-C", dir, ...args], {
    env: { ...process.env, ...IDENTITY },
    stdio: "pipe",
    ...(input === undefined ? {} : { input }),
  })
    .toString()
    .trim();

/** The kept fixture's project folder, where the repaired versions are committed. */
function projectDir(h: Awaited<ReturnType<typeof kept>>): string {
  const repoId = h.tasks.get(h.taskId)?.repoId;
  const dir = repoId ? h.repos.get(repoId)?.path : undefined;
  if (!dir) throw new Error("the kept fixture's task has a project folder");
  return dir;
}

/**
 * Two root commits whose ids start with the same four hex digits, written
 * into `dir`. Their texts differ only in a number, searched in order, so
 * the pair is the same on every run.
 */
function twoCommitsSharingAPrefix(dir: string): { prefix: string; ids: [string, string] } {
  git(dir, ["hash-object", "-w", "-t", "tree", "--stdin"], "");
  const text = (n: number) =>
    `tree ${EMPTY_TREE}\nauthor Ada Crew <ada@example.com> 1767225600 +0000\ncommitter Ada Crew <ada@example.com> 1767225600 +0000\n\nrepair ${n}\n`;
  const seen = new Map<string, number>();
  for (let n = 0; ; n++) {
    const body = text(n);
    const id = createHash("sha1")
      .update(`commit ${Buffer.byteLength(body)}\0${body}`)
      .digest("hex");
    const prefix = id.slice(0, 4);
    const earlier = seen.get(prefix);
    if (earlier !== undefined) {
      const first = git(dir, ["hash-object", "-w", "-t", "commit", "--stdin"], text(earlier));
      const second = git(dir, ["hash-object", "-w", "-t", "commit", "--stdin"], body);
      return { prefix, ids: [first, second] };
    }
    seen.set(prefix, n);
  }
}

/** The crewmate's none declaration of its repair, with `toHead` as it wrote it. */
const repairTo = (toHead: string) => {
  const declared = repair("none").conflictRepair;
  if (!declared) throw new Error("the fixture's repair is a conflictRepair");
  return { conflictRepair: { ...declared, toHead } };
};

describe("a kept merge's repair named by a short commit id (INF-14504)", () => {
  it("merges the branch head the short id names, with no new card", async () => {
    const h = await kept();
    const dir = projectDir(h);
    const repaired = git(dir, ["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "repaired"]);
    const short = repaired.slice(0, 10);
    let said: string | undefined;
    await repairTurn(h, async () => {
      h.forge.headSha = repaired;
      said = await h.declare(repairTo(short));
    });
    expect(said).toContain(
      `Repair accepted: the captain's kept merge approval now covers ${repaired}`,
    );
    await vi.waitFor(() =>
      expect(h.tasks.get(h.taskId)).toMatchObject({ status: "done", closedReason: "merged" }),
    );
    expect(h.forge.merges).toEqual([repaired]);
    expect(h.authorization()).toMatchObject({
      status: "consumed",
      receipt: { head: repaired },
      lineage: [{ toHead: repaired, newBase: NEW_BASE, impact: "none" }],
    });
  });

  it("refuses a short id two commits share, and keeps the approval where it was", async () => {
    const h = await kept();
    const { prefix, ids } = twoCommitsSharingAPrefix(projectDir(h));
    const before = h.authorization();
    let said: string | undefined;
    await repairTurn(h, async () => {
      h.forge.headSha = ids[0];
      said = await h.declare(repairTo(prefix));
    });
    expect(said).toContain(
      `Repair declaration refused: toHead ${prefix} names 2 commits in this project's repository`,
    );
    expect(said).toContain(ids[0]);
    expect(said).toContain(ids[1]);
    expect(said).toContain("Declare it by its whole commit id.");
    expect(h.authorization()?.lineage).toEqual(before?.lineage);
    expect(h.authorization()?.status).toBe("standing");
    expect(h.forge.merges).toEqual([]);
  });
});
