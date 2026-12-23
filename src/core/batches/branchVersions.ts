import type { BatchRebuild, BatchRecord, OpenBatch } from "@shared/batches";

/** The changes, by task and approved version, the open batch's version carries. */
export function carriedBy(open: OpenBatch): BatchRebuild["members"] {
  return open.members.map(({ taskId, head }) => ({ taskId, head }));
}

/** A version of the open batch's branch and the changes, by task and version, it carried. */
export type BatchBranchVersion = NonNullable<OpenBatch["earlier"]>[number];

/** The versions of the open batch's branch `record` names now: the batch's own and each early run's. */
function namedBatchVersions(record: Pick<BatchRecord, "open" | "repairSet">): BatchBranchVersion[] {
  const open = record.open;
  if (!open) return [];
  const runs = (record.repairSet?.fixes ?? []).flatMap((fix) =>
    fix.trial
      ? [
          {
            head: fix.trial.head,
            members: fix.trial.members.map(({ taskId, head }) => ({ taskId, head })),
          },
        ]
      : [],
  );
  return [{ head: open.head, members: carriedBy(open) }, ...runs];
}

/**
 * Every version the open batch's branch carried while it stayed open, with
 * the changes each carried: the batch's version now, each early run's
 * (`repairSet.fixes[].trial`), and each earlier one kept since
 * (`OpenBatch.earlier`, `keptBatchVersions`). Empty with no open batch.
 */
export function openBatchVersions(
  record: Pick<BatchRecord, "open" | "repairSet">,
): BatchBranchVersion[] {
  return [...namedBatchVersions(record), ...(record.open?.earlier ?? [])];
}

/**
 * `next`, as the record is about to be saved over `previous`, keeping on its
 * open batch each version that batch's branch carried which `previous` named
 * and `next` no longer does (`OpenBatch.earlier`): a combine
 * again, a promoted or dropped early run, a generated commit. A crewmate may
 * build its change on any version the branch showed, and the record is all
 * that later says which one its approved head sat on (`builtOnVersions`, `./line`). A
 * batch on another branch is another batch and starts with none. The same
 * record when nothing is to be kept.
 */
export function keptBatchVersions(previous: BatchRecord, next: BatchRecord): BatchRecord {
  const open = next.open;
  if (!open || previous.open?.branch !== open.branch) return next;
  const named = new Set(namedBatchVersions(next).map((version) => version.head));
  const kept = new Map<string, BatchBranchVersion>();
  for (const version of [
    ...(previous.open.earlier ?? []),
    ...(open.earlier ?? []),
    ...namedBatchVersions(previous),
  ])
    if (!named.has(version.head) && !kept.has(version.head)) kept.set(version.head, version);
  const earlier = [...kept.values()];
  const same =
    earlier.length === (open.earlier?.length ?? 0) &&
    earlier.every((version, at) => version.head === open.earlier?.[at]?.head);
  return same ? next : { ...next, open: { ...open, earlier } };
}
