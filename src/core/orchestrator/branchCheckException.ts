import { isBatchCheckName } from "@shared/batches";
import { checksStillRunning, currentCheckStatus, isRedCheckState } from "@shared/checkSnapshot";
import { type BranchCheckTarget, overridePasses } from "@shared/holds";
import type { RepoView } from "@shared/repos";
import type { TaskRecord } from "../storage/taskRecords";
import { publicationRepo } from "./publicationRepo";
import { mergesInOwnBatch } from "./workShape";

/** A batch owns its checks separately. Only finished, named failures of the task branch can be passed here. */
export function branchCheckTarget(
  record: TaskRecord | undefined,
  repo: RepoView | undefined,
  head: string | undefined,
  branch = record?.branch,
): BranchCheckTarget | undefined {
  const delivery = record?.delivery;
  const reading = delivery?.checks;
  if (
    !record ||
    !repo ||
    repo.id !== record.repoId ||
    !branch ||
    branch !== record.branch ||
    !mergesInOwnBatch(record, repo) ||
    delivery?.prNumber !== undefined ||
    !head ||
    head !== delivery?.headSha ||
    !reading ||
    reading.headSha !== head ||
    reading.prNumber !== undefined ||
    reading.problem ||
    checksStillRunning(reading) ||
    currentCheckStatus(delivery) !== "red" ||
    reading.items.some((item) => item.manual || isBatchCheckName(item.name))
  )
    return undefined;
  const failed = [
    ...new Set(
      reading.items.filter((item) => isRedCheckState(item.state)).map((item) => item.name),
    ),
  ].sort();
  const origin = publicationRepo(record, repo).origin;
  return failed.length && origin ? { repoId: repo.id, origin, branch, head, failed } : undefined;
}

export function currentChecksPassed(
  record: TaskRecord | undefined,
  repo: RepoView | undefined,
): boolean {
  const delivery = record?.delivery;
  const head = delivery?.headSha;
  return overridePasses(
    delivery,
    "checks",
    head,
    delivery?.prNumber === undefined
      ? branchCheckTarget(record, repo, head)
      : (delivery.prUrl ?? null),
  );
}
