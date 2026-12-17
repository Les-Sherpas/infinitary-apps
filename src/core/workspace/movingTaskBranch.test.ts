import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { service } from "../../../tests/helpers/workspaceServices";
import { git } from "./git";
import { taskOfBranch } from "./taskBranches";

// Integration budget (docs/test-cohorts.md, "Budgets"): real git, every case
// of the bound below one after another in one repository (Mac fastest 10.5 s).
vi.setConfig({ testTimeout: 55_000 });

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/** Where a branch of the moving task's name stands against the commit its work arrives at. */
const PLACES = ["absent", "at-head", "behind", "ahead", "diverged"] as const;
type Place = (typeof PLACES)[number];
const OWNERS = ["unmarked", "this-task", "another-task"] as const;
const REMOTES = ["absent", "diverged"] as const;

type Case = {
  local: Place;
  owner: (typeof OWNERS)[number];
  checkedOut: boolean;
  remote: (typeof REMOTES)[number];
};

/** Every state of the destination's refs up to the bound: a local branch, its mark, a checkout, a remote-tracking copy. */
function everyCase(): Case[] {
  const cases: Case[] = [];
  for (const remote of REMOTES)
    for (const local of PLACES)
      for (const owner of local === "absent" ? (["unmarked"] as const) : OWNERS)
        for (const checkedOut of local === "absent" ? [false] : [false, true])
          cases.push({ local, owner, checkedOut, remote });
  return cases;
}

/**
 * The rule, from the brief's words, worked out from the case alone: a branch
 * there is taken only when it is the task's own leftover holding no commit the
 * moving work lacks; another task's branch, one checked out in a working copy,
 * and one holding other commits are refused and left as they were. A
 * remote-tracking copy never decides it.
 */
function moves(c: Case): boolean {
  if (c.local === "absent") return true;
  if (c.owner === "another-task" || c.checkedOut) return false;
  return c.local === "at-head" || c.local === "behind";
}

async function commitOn(repo: string, parent: string, message: string): Promise<string> {
  const tree = await git(repo, ["rev-parse", `${parent}^{tree}`]);
  return git(repo, [
    "-c",
    "user.name=Crewmate",
    "-c",
    "user.email=crew@localhost",
    "commit-tree",
    tree,
    "-p",
    parent,
    "-m",
    message,
  ]);
}

describe("a moving task's own branch where it arrives (the move-in brief: never overwrite a branch holding commits the task lacks)", () => {
  it("makes the working copy at the moved commit for every leftover holding only the task's commits, and leaves every other branch as it was", async () => {
    const { paths, workspace } = await service();
    const repo = paths.defaultWorkspaceDir;
    const base = await git(repo, ["rev-parse", "HEAD"]);
    const behind = await commitOn(repo, base, "feat: first step");
    const head = await commitOn(repo, behind, "feat: second step");
    const commitAt: Record<Exclude<Place, "absent">, string> = {
      "at-head": head,
      behind,
      ahead: await commitOn(repo, head, "feat: a step the task never made"),
      diverged: await commitOn(repo, behind, "feat: another way"),
    };
    const remoteCopy = await commitOn(repo, behind, "feat: pushed before a rebase");
    const elsewhere = scratchDir("moving-branch-checkouts-");
    const cases = everyCase();
    expect(cases).toHaveLength(50);
    const outcomes: string[] = [];
    for (const [index, c] of cases.entries()) {
      const taskId = `case${String(index).padStart(4, "0")}`;
      const branch = `inf/moving-${index}`;
      const ref = `refs/heads/${branch}`;
      if (c.remote === "diverged")
        await git(repo, ["update-ref", `refs/remotes/origin/${branch}`, remoteCopy]);
      if (c.local !== "absent") {
        await git(repo, ["update-ref", ref, commitAt[c.local]]);
        if (c.owner !== "unmarked")
          await git(repo, [
            "config",
            `branch.${branch}.infinitaryTask`,
            c.owner === "this-task" ? taskId : "another1",
          ]);
        if (c.checkedOut)
          await git(repo, ["worktree", "add", "--quiet", join(elsewhere, taskId), branch]);
      }
      const before = c.local === "absent" ? null : commitAt[c.local];
      const ownerBefore = await taskOfBranch(repo, branch);
      const made = await workspace
        .createTaskWorktree(taskId, repo, { headSha: head }, undefined, { moving: branch })
        .then(
          (workspace) => ({ workspace }),
          (caught: unknown) => ({ refused: caught instanceof Error ? caught.message : "" }),
        );
      const label = JSON.stringify(c);
      if (c.remote === "diverged")
        expect(await git(repo, ["rev-parse", `refs/remotes/origin/${branch}`]), label).toBe(
          remoteCopy,
        );
      if (moves(c)) {
        expect(made, label).toHaveProperty("workspace");
        expect(await git(join(paths.worktreesDir, taskId), ["rev-parse", "HEAD"]), label).toBe(
          head,
        );
        expect(await git(repo, ["rev-parse", ref]), label).toBe(head);
        expect(await taskOfBranch(repo, branch), label).toBe(taskId);
        outcomes.push("moved");
      } else {
        expect(made, label).toMatchObject({
          refused: expect.stringContaining(`The branch ${branch}`),
        });
        expect(made, label).toMatchObject({
          refused: expect.stringContaining("so the move left it as it was"),
        });
        expect(await git(repo, ["rev-parse", ref]), label).toBe(before);
        expect(await taskOfBranch(repo, branch), label).toBe(ownerBefore);
        expect(existsSync(join(paths.worktreesDir, taskId)), label).toBe(false);
        outcomes.push("refused");
      }
    }
    // The bound reaches both answers: the 2 cases with no branch, and the 8 at or behind the
    // moved commit, unmarked or the task's own and checked out nowhere, beside either remote copy.
    expect(outcomes.filter((outcome) => outcome === "moved")).toHaveLength(10);
  });
});
