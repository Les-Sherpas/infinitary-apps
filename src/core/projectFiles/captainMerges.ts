import type { ChangeRecord } from "@shared/change";

/**
 * A merge the captain's click made: the commit it left the default branch
 * at, and for a local land the commit that branch stood at before, since
 * a fast-forward lands every commit between them and `sha` alone names
 * only the last.
 */
export type CaptainMerge = { sha: string; from?: string };

/**
 * The merges the captain's own clicks put on a repository's default branch,
 * from the change records' receipts (docs/project-files.md, "Which text
 * runs"): a merged receipt the captain's click wrote names its commit. A
 * merge the app made on its own, by the project's autonomy or a direction,
 * or the first mate's local land carries no `by`, and a discarded or closed
 * change landed nothing.
 */
export function captainMergeCommits(
  changes: readonly Pick<ChangeRecord, "repoId" | "receipt">[],
  repoId: string,
): CaptainMerge[] {
  return changes.flatMap((change) =>
    change.repoId === repoId &&
    change.receipt?.outcome === "merged" &&
    change.receipt.by === "captain" &&
    change.receipt.sha
      ? [
          {
            sha: change.receipt.sha,
            ...(change.receipt.from ? { from: change.receipt.from } : {}),
          },
        ]
      : [],
  );
}
