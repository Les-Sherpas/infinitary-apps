import type { ChangeRecord } from "@shared/change";

/**
 * A merge that counts as the captain's: the commit it left the default
 * branch at, and for a local land or a plain Git push the commit that
 * branch stood at before, since a fast-forward lands every commit between
 * them and `sha` alone names only the last.
 */
export type CaptainMerge = { sha: string; from?: string };

/**
 * The merges that count as the captain's on a repository's default branch,
 * from the change records' receipts (docs/project-files.md, "Which text
 * runs"): every merge the app made of the version an approval covered, by
 * his click or words, the project's autonomy or a standing direction,
 * names its commit. A merge found already made on the host or one that put
 * in a later push says `approved` false, and a discarded or closed change
 * landed nothing. Only a receipt an app older than `approved` wrote is read
 * by `by`: a newer receipt naming the captain may still say false.
 */
export function captainMergeCommits(
  changes: readonly Pick<ChangeRecord, "repoId" | "receipt">[],
  repoId: string,
): CaptainMerge[] {
  return changes.flatMap((change) =>
    change.repoId === repoId &&
    change.receipt?.outcome === "merged" &&
    (change.receipt.approved ?? change.receipt.by === "captain") &&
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
