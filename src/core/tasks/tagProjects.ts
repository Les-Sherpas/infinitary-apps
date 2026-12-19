import type { TaskRecord } from "../storage/taskRecords";

/**
 * One project's share of a tag-moment task's merged work (docs/task-graph.md,
 * "A side-effect task"): the merges made in it, and its name as the project
 * settings hold it, or its id once they no longer name it.
 */
export type ProjectShare = { repoId: string | null; project: string; merged: TaskRecord[] };

/**
 * Why no tag will ever hold a tag-moment task's waits (`TaskGraph.untaggedWaits`):
 * a dropped wait, or waits that all closed with nothing merged (`unmerged`), or
 * work merged in more than one project, each project's share (`projects`).
 */
export type UntaggedWaits = { unmerged: TaskRecord[] } | { projects: ProjectShares };

/** Work merged in more than one project, by project: two shares or more. */
export type ProjectShares = [ProjectShare, ProjectShare, ...ProjectShare[]];

/**
 * Whether merged work was made in more than one project. A tag belongs to one
 * project, so no tag ever holds such work whole (docs/task-record.md, "A tag
 * wait"), and the tag watcher never looks for one.
 */
export function spansProjects(merged: readonly Pick<TaskRecord, "repoId">[]): boolean {
  return new Set(merged.map((task) => task.repoId)).size > 1;
}

/**
 * Merged work by the project it merged in, or undefined when it all merged in
 * one: the project holding the most merges first, then the task's own project,
 * then the one named first, each share in the order given. Readers name the
 * shares after the first as the work apart from the rest.
 */
export function projectShares(
  merged: readonly TaskRecord[],
  own: string | null,
  nameOf: (repoId: string) => string | undefined,
): ProjectShares | undefined {
  const shares = new Map<string | null, ProjectShare>();
  for (const task of merged) {
    const share = shares.get(task.repoId) ?? {
      repoId: task.repoId,
      project: (task.repoId && nameOf(task.repoId)) || (task.repoId ?? ""),
      merged: [],
    };
    share.merged.push(task);
    shares.set(task.repoId, share);
  }
  // Array sort is stable, so shares of equal size keep the order they were named in.
  const [first, second, ...more] = [...shares.values()].sort(
    (a, b) =>
      b.merged.length - a.merged.length || Number(b.repoId === own) - Number(a.repoId === own),
  );
  return first && second ? [first, second, ...more] : undefined;
}
