import type { MachineShare } from "@shared/resources";
import type { MachineHolding } from "./machineTies";
import type { ProcessReading } from "./processResources";

/**
 * Each program in a machine's tree and the machine program it belongs to
 * (docs/helper.md, "A task's machines"). A booted iOS or iPadOS simulator's
 * memory sits in the hundreds of programs its `launchd_sim` starts, not in
 * `launchd_sim` itself, so a tie that named only the launcher would leave the
 * simulator counted as no task's. A machine program another owner already
 * holds is left out, since that owner's tree counts it; a walk that meets an
 * owned program stops there, since that owner's tree is not the machine's.
 */
export function machineMembers(
  rows: readonly ProcessReading[],
  owners: ReadonlyMap<number, string>,
  machinePids: Iterable<number>,
): Map<number, number> {
  const machines = new Set([...machinePids].filter((pid) => !owners.has(pid)));
  const members = new Map([...machines].map((pid) => [pid, pid] as const));
  if (machines.size === 0) return members;
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  for (const row of rows) {
    if (owners.has(row.pid) || members.has(row.pid)) continue;
    const seen = new Set<number>([row.pid]);
    let parent = byPid.get(row.parent);
    while (parent && parent.pid > 1 && !seen.has(parent.pid)) {
      seen.add(parent.pid);
      if (machines.has(parent.pid)) {
        members.set(row.pid, parent.pid);
        break;
      }
      if (owners.has(parent.pid)) break;
      parent = byPid.get(parent.parent);
    }
  }
  return members;
}

/**
 * The memory reading's owners and each tied machine's size: a machine one
 * task ties counts as that task's, with its tree; a shared one stays in
 * everything else, and both are listed by kind and size so a memory warning
 * can name what each task holds and what several share.
 */
export function machineHoldings(
  rows: readonly ProcessReading[],
  owners: ReadonlyMap<number, string>,
  holdings: readonly MachineHolding[],
): { owners: Map<number, string>; machines: MachineShare[] } {
  const members = machineMembers(
    rows,
    owners,
    holdings.map((holding) => holding.pid),
  );
  const byMachine = new Map(holdings.map((holding) => [holding.pid, holding]));
  const widened = new Map(owners);
  const sizes = new Map<number, { processCount: number; residentBytes: number }>();
  for (const row of rows) {
    const machine = members.get(row.pid);
    const holding = machine === undefined ? undefined : byMachine.get(machine);
    if (!holding || machine === undefined) continue;
    const [taskId, ...others] = holding.taskIds;
    if (taskId && others.length === 0) widened.set(row.pid, taskId);
    const size = sizes.get(machine) ?? { processCount: 0, residentBytes: 0 };
    size.processCount++;
    size.residentBytes += row.residentBytes;
    sizes.set(machine, size);
  }
  const machines = holdings.flatMap(({ pid, kind, name, taskIds }) => {
    const size = sizes.get(pid);
    return size ? [{ kind, ...(name ? { name } : {}), taskIds, ...size }] : [];
  });
  return { owners: widened, machines };
}
