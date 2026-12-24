import type { BatchRecord } from "@shared/batches";

/**
 * Whether a project's batch record can hold anything of a task, answered without a turn
 * (`BatchTurns`), so a story confirmed for a change no batch has yet never waits for a pass.
 *
 * The saved record alone cannot answer it. An approval waiting its turn puts the task there
 * once it runs, and the running turn may put back what it took out while it worked, as Try
 * again on a paused project's merge does with the rest of the line (`BatchMerges.replaceWaited`).
 * No other turn adds a task the record did not hold when that turn began.
 *
 * Its callers tell it of a turn or an approval in plain calls, never around their work in a
 * promise of its own: the pass an approval asks for joins the one waiting only when it is asked
 * before that one starts, and one more promise between them makes it a second pass.
 */
export class BatchPresence {
  /**
   * The record each project's last turn began with. It stays once that turn ends: a task only
   * it names then takes a turn, which starts at once.
   */
  private readonly began = new Map<string, BatchRecord>();
  /** Every approval asked to join a line and not yet recorded there. */
  private readonly joining = new Set<{ repoId: string; taskId: string }>();

  constructor(private readonly record: (repoId: string) => BatchRecord) {}

  /** A turn of the project begins now. */
  begins(repoId: string): void {
    this.began.set(repoId, this.record(repoId));
  }

  /** An approval asks to join the line now; call what it answers once its write settled. */
  joins(repoId: string, taskId: string): () => void {
    const approval = { repoId, taskId };
    this.joining.add(approval);
    return () => {
      this.joining.delete(approval);
    };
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
