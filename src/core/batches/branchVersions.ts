import type { BatchChange, BatchRebuild, BatchRecord, OpenBatch } from "@shared/batches";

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
 * the changes each carried when it was first saved: the batch's version now,
 * each early run's (`repairSet.fixes[].trial`), and each one kept since
 * (`OpenBatch.earlier`, `keptBatchVersions`), whose changes stand over the
 * batch's own list, which loses a change that leaves. Empty with no open batch.
 */
export function openBatchVersions(
  record: Pick<BatchRecord, "open" | "repairSet">,
): BatchBranchVersion[] {
  const earlier = record.open?.earlier ?? [];
  const kept = new Set(earlier.map((version) => version.head));
  return [...namedBatchVersions(record).filter((version) => !kept.has(version.head)), ...earlier];
}

/**
 * `next`, as the record is about to be saved over `previous`, keeping on its
 * open batch each version that batch's branch carried, with the changes it
 * was first saved with, once `next` no longer names it with them
 * (`OpenBatch.earlier`): a combine again, a promoted or dropped early run, a
 * generated commit, or a change that left the batch, whose work its version
 * still holds until the batch is combined again (`withdraw`, `./line`). A
 * crewmate may build its change on any version the branch showed, and the
 * record is all that later says which one its approved head sat on and
 * whether that one carried the change itself (`builtOnVersions`, `./line`).
 * A batch on another branch is another batch and starts with none, so a
 * change that still needs one of the versions takes it along
 * (`takenAlong`). The same record when nothing is to be kept.
 */
export function keptBatchVersions(previous: BatchRecord, next: BatchRecord): BatchRecord {
  const open = next.open;
  if (!open || previous.open?.branch !== open.branch) return takenAlong(previous, next);
  // The first entry for a version wins, so the changes it was first saved with stand.
  const first = new Map<string, BatchBranchVersion>();
  for (const version of [
    ...(previous.open.earlier ?? []),
    ...(open.earlier ?? []),
    ...namedBatchVersions(previous),
  ])
    if (!first.has(version.head)) first.set(version.head, version);
  const named = new Set(namedBatchVersions(next).map((version) => JSON.stringify(version)));
  const earlier = [...first.values()].filter((version) => !named.has(JSON.stringify(version)));
  const same = JSON.stringify(earlier) === JSON.stringify(open.earlier ?? []);
  return same ? next : { ...next, open: { ...open, earlier } };
}

/**
 * `next`, as the open batch of `previous` ends or moves to another branch and
 * the record stops naming its branch's versions: a fix carried from a held
 * version (`heldBase`) that carried an earlier version of the fix's own
 * change keeps that version with its changes on itself (`onBatch`), so a
 * later batch still carries it with that earlier version's files
 * (`ownWork`, `./ownEarlier`). Any other change stays as it is.
 */
function takenAlong(previous: BatchRecord, next: BatchRecord): BatchRecord {
  const versions = openBatchVersions(previous);
  if (versions.length === 0) return next;
  let taken = false;
  const along = <Entry extends BatchChange>(entry: Entry): Entry => {
    if (!entry.heldBase || entry.onBatch) return entry;
    const held = versions.find((version) => version.head === entry.heldBase);
    if (!held?.members.some((member) => member.taskId === entry.taskId)) return entry;
    taken = true;
    return { ...entry, onBatch: held };
  };
  const line = next.line.map(along);
  const members = next.open?.members.map(along);
  if (!taken) return next;
  return {
    ...next,
    line,
    ...(next.open && members ? { open: { ...next.open, members } } : {}),
  };
}
