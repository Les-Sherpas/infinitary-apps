import type { LoadRun } from "@shared/load";
import type { Held } from "./loadRunCalls";

/**
 * The line's newest admission pass of this event-loop turn, kept only when it
 * changed nothing: until the turn ends or something it read changes, another pass
 * finds the same, so every claim asking in the turn shares it and one reading of
 * the line. When the line's places move, every held claim asks again in one turn,
 * and a pass for each held the main thread for 116 ms with 153 claims (INF-17257).
 *
 * The line drops it as it changes. A priority or override written in the same turn
 * is read by the next pass: at once for a priority (`ComputerLoads.follow`), at the
 * watch's next one for an override.
 */
export class SharedPass {
  private kept: { held: readonly Held[]; runs?: ReadonlyMap<string, LoadRun> } | undefined;
  private turnEnds = false;

  /** Keeps the pass that just ended over these holds for the rest of the turn. */
  keep(held: readonly Held[]): void {
    this.kept = { held };
    if (this.turnEnds) return;
    this.turnEnds = true;
    setImmediate(() => {
      this.turnEnds = false;
      this.kept = undefined;
    });
  }

  drop(): void {
    this.kept = undefined;
  }

  /** Whether a pass over exactly these holds still stands. */
  stands(held: readonly Held[]): boolean {
    return this.kept?.held === held;
  }

  /** The line's runs by hold, read once for as long as the pass over these holds stands. */
  runs(held: readonly Held[], read: () => readonly LoadRun[]): ReadonlyMap<string, LoadRun> {
    const kept = this.kept?.held === held ? this.kept : undefined;
    if (kept?.runs) return kept.runs;
    const runs = new Map(read().map((run) => [run.id, run]));
    if (kept) kept.runs = runs;
    return runs;
  }
}
