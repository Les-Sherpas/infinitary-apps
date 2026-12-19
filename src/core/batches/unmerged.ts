import { mergingAt, type OpenBatch } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import type { ForgeReadiness } from "../forge";

/**
 * How long a batch whose checks passed may stay unmerged at one version before its owner
 * hears it once (#1941). A batch whose checks passed merges at the same pass when its host
 * takes the merge, and a merge the host took is read on rather than sent again, so half an
 * hour without a merge means each merge fails or the host never reads the pull request ready.
 */
export const BATCH_UNMERGED_WAKE_MS = 30 * 60_000;

/** What the owner hears about a batch whose checks passed and that has not merged. */
export type BatchUnmerged = {
  repo: RepoView;
  open: OpenBatch;
  /** Since its checks passed at this version with nothing holding it. */
  waitedMs: number;
  /** The merges the host failed with a passing error since then. */
  tries: number;
  /** The host's words for the last of them. */
  said?: string;
  /** How the host read the pull request at this pass. */
  readiness: ForgeReadiness;
};

/**
 * The open batch's wait once its owner should hear it: its checks passed at its version with
 * nothing holding it `BATCH_UNMERGED_WAKE_MS` ago or more. A batch waiting on a member's
 * answer to newer words, in the host's own merge queue, or with a merge the host took and has
 * not confirmed is left out: each of those already says so where it shows.
 */
export function unmergedWait(
  open: OpenBatch | undefined,
  now: number,
): Pick<BatchUnmerged, "waitedMs" | "tries" | "said"> | undefined {
  const merging = mergingAt(open);
  if (!open || !merging) return undefined;
  if (open.waits?.length || open.queued === open.head || open.unconfirmed?.head === open.head)
    return undefined;
  const waitedMs = now - merging.since;
  if (waitedMs < BATCH_UNMERGED_WAKE_MS) return undefined;
  return { waitedMs, tries: merging.tries ?? 0, ...(merging.said ? { said: merging.said } : {}) };
}
