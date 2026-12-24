import type { BatchRebuild } from "@shared/batches";
import { generatedPaths, git } from "../workspace/git";
import { rebased, settledTree } from "./stackReplay";

/** What a change built on a batch version is carried as: the difference `from` to `theirs`. */
export type OwnWork = {
  from: string;
  theirs: string;
  /** The version's commits of the change's own earlier versions whose work that difference holds, oldest first. */
  earlier: string[];
  /** The generated files taking that work out of the version clashed in, which kept the version's copy. */
  kept: string[];
};

/**
 * The difference that carries a change built on a batch version with all of
 * its own work (docs/forge.md, "A change rebuilt on an open batch"). A
 * version that carried the change's own earlier version already holds that
 * version's files, so the plain difference from it leaves them out. Each of
 * those earlier versions that stands neither ahead in the batch nor merged
 * (`stands`) is first taken out of `from`, newest first, as a revert of the
 * version's own commit of it, and the difference is read from there. Null
 * when that commit cannot be told among the version's, or its work cannot be
 * taken out because a later change of that version changed the same lines:
 * the files the plain difference would leave out are then known to exist and
 * not known to be carried, so the change must not go.
 */
export async function ownWork(input: {
  repoDir: string;
  taskId: string;
  /** The batch version the change is built on. */
  version: string;
  /** The changes that version carried, in commit order, the change's own among them. */
  members: BatchRebuild["members"];
  /** Whether the change's own earlier version at `head` is ahead in the batch or merged. */
  stands: (head: string) => boolean;
  /** Where the difference starts: `version`, or an approved version built on it. */
  from: string;
  theirs: string;
  /** The default branch, whose commits are none of the batch version's own. */
  tip: string;
  regenerates?: boolean;
}): Promise<OwnWork | null> {
  const { repoDir, taskId, version, members, from, theirs } = input;
  const plain: OwnWork = { from, theirs, earlier: [], kept: [] };
  const places = members.flatMap((member, place) =>
    member.taskId === taskId && !input.stands(member.head) ? [place] : [],
  );
  if (places.length === 0) return plain;
  const listed = await git(repoDir, [
    "rev-list",
    "--first-parent",
    "--reverse",
    version,
    `^${input.tip}`,
  ]);
  const commits = listed.split("\n").filter(Boolean);
  // The default branch holds the whole version, so the change's earlier work is under it already.
  if (commits.length === 0) return plain;
  const earlier = await commitsAt(repoDir, commits, members.length, places);
  if (!earlier) return null;
  let without = from;
  const kept = new Set<string>();
  for (const commit of [...earlier].reverse()) {
    const reverted = await settledTree(
      repoDir,
      await rebased(repoDir, without, commit),
      await rebased(repoDir, `${commit}^`, commit),
      input.regenerates,
    );
    if (reverted === null) return null;
    for (const path of reverted.kept) kept.add(path);
    without = await rebased(repoDir, reverted.tree, from);
  }
  return {
    from: without,
    theirs: await rebased(repoDir, theirs, without),
    earlier,
    kept: [...kept].sort(),
  };
}

/**
 * The commits at `places` of a batch version's changes, `count` of them, one
 * commit each. The project's checks may have added one commit of generated
 * files (`generatedOnTop`, `./combine`), on top or under a practice's own
 * changes; undefined when which commit that is would change the answer, or
 * when the version's commits are not its changes'.
 */
async function commitsAt(
  repoDir: string,
  commits: readonly string[],
  count: number,
  places: readonly number[],
): Promise<string[] | undefined> {
  const at = (changes: readonly string[]) => places.map((place) => changes[place] as string);
  if (commits.length === count) return at(commits);
  if (commits.length !== count + 1) return undefined;
  const answers = new Map<string, string[]>();
  for (const [place, commit] of commits.entries()) {
    if (!(await generatedOnly(repoDir, commit))) continue;
    const answer = at(commits.filter((_, index) => index !== place));
    answers.set(answer.join(), answer);
  }
  return answers.size === 1 ? [...answers.values()][0] : undefined;
}

/** Whether every file `commit` changes is one its parent marks generated. */
async function generatedOnly(repoDir: string, commit: string): Promise<boolean> {
  const parent = `${commit}^`;
  const listed = await git(
    repoDir,
    ["diff-tree", "-r", "--no-commit-id", "--name-only", "-z", parent, commit],
    { trim: false },
  );
  const files = listed.split("\0").filter(Boolean);
  if (files.length === 0) return false;
  const generated = await generatedPaths(repoDir, parent, files);
  return files.every((file) => generated.has(file));
}
