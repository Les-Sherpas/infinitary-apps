import type { BatchRecord } from "@shared/batches";

/**
 * Whether a project's batch record can hold anything of a task, answered without a turn
 * (`BatchTurns`), so a story confirmed for a change no batch has yet never waits for a pass.
 *
 * The saved record alone cannot answer it. An approval waiting its turn puts the task there
 * once it runs, and the running turn may put back what it took out while it worked, as Try
 * again on a paused project's merge does with the rest of the line (`BatchMerges.replaceWaited`).
 * No other turn adds a task the record did not hold when that turn began.
 */
export class BatchPresence {
  /** The record each project's running turn began with. */
  private readonly began = new Map<string, BatchRecord>();
  /** Every approval asked to join a line and not yet recorded there. */
  private readonly joining = new Set<{ repoId: string; taskId: string }>();

  constructor(private readonly record: (repoId: string) => BatchRecord) {}

  /** Runs a turn's work, keeping the record it began with until it ends. */
  async turn<T>(repoId: string, work: () => Promise<T>): Promise<T> {
    this.began.set(repoId, this.record(repoId));
    try {
      return await work();
    } finally {
      this.began.delete(repoId);
    }
  }

  /** Asks an approval's write, counting its task as there from the ask until the write settles. */
  async joins<T>(repoId: string, taskId: string, write: () => Promise<T>): Promise<T> {
    const approval = { repoId, taskId };
    this.joining.add(approval);
    try {
      return await write();
    } finally {
      this.joining.delete(approval);
    }
  }

  absent(repoId: string, taskId: string): boolean {
    for (const approval of this.joining)
      if (approval.repoId === repoId && approval.taskId === taskId) return false;
    // Read as text, so a field that comes to name tasks is covered without a list of fields here.
    const named = JSON.stringify(taskId);
    return ![this.record(repoId), this.began.get(repoId)].some((record) =>
      JSON.stringify(record ?? null).includes(named),
    );
  }
}
