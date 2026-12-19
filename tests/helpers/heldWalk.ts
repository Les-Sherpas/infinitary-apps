import type { TaskService } from "../../src/core/tasks/taskService";

/**
 * The held set as the pass read it before INF-3641: outward from the live
 * set, one composed record and its links at a time. The one-statement read
 * must answer exactly as this walk does.
 */
export function walkedHeld(tasks: TaskService): Set<string> {
  const held = new Set<string>();
  const named = (ref: string) => (ref ? (tasks.get(ref) ?? tasks.byKey(ref)) : undefined);
  const pending = tasks.listLive();
  for (let record = pending.pop(); record; record = pending.pop()) {
    if (held.has(record.id)) continue;
    held.add(record.id);
    const refs = [
      ...tasks.graph
        .linksFrom(record.id)
        .filter((link) => link.type === "discovered-from")
        .map((link) => link.toId),
      ...tasks.graph
        .linksTo(record.id)
        .filter((link) => link.type === "blocks" || link.type === "replaced-by")
        .map((link) => link.fromId),
      ...tasks.graph.escalatedFrom(record.id),
    ];
    if (record.shape?.basis) refs.push(record.shape.basis);
    if (record.shape?.escalate_from) refs.push(record.shape.escalate_from);
    for (const ref of refs) {
      const ancestor = named(ref.trim());
      if (ancestor && !held.has(ancestor.id)) pending.push(ancestor);
    }
  }
  return held;
}
