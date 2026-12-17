import type { ProcessReading } from "./processResources";

/**
 * Owners widened to each tied machine program and the programs it started
 * (docs/helper.md, "A task's machines"). A booted iOS or iPadOS simulator's
 * memory sits in the hundreds of programs its `launchd_sim` starts, not in
 * `launchd_sim` itself, so a tie that named only the launcher would leave the
 * simulator counted as no task's. A program another owner already holds keeps
 * that owner; a walk that meets one stops there, since that owner's tree is
 * not the machine's.
 */
export function withMachineTrees(
  rows: readonly ProcessReading[],
  owners: ReadonlyMap<number, string>,
  machines: ReadonlyMap<number, string>,
): Map<number, string> {
  const widened = new Map(owners);
  // A machine program its task's tree or folder already holds keeps that owner.
  const tied = new Map([...machines].filter(([pid]) => !owners.has(pid)));
  for (const [pid, taskId] of tied) widened.set(pid, taskId);
  if (tied.size === 0) return widened;
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  for (const row of rows) {
    if (widened.has(row.pid)) continue;
    const seen = new Set<number>([row.pid]);
    let parent = byPid.get(row.parent);
    while (parent && parent.pid > 1 && !seen.has(parent.pid)) {
      seen.add(parent.pid);
      const machine = tied.get(parent.pid);
      if (machine) {
        widened.set(row.pid, machine);
        break;
      }
      if (owners.has(parent.pid)) break;
      parent = byPid.get(parent.parent);
    }
  }
  return widened;
}
