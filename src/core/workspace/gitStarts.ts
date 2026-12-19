import { performance } from "node:perf_hooks";
import { setImmediate } from "node:timers";

/**
 * How long one turn of the main thread may spend starting the app's own
 * gits. A start holds the main thread about a millisecond on a Mac
 * (INF-15076), and a turn that started 156 at once held it 167 to 295 ms.
 * Two slices back to back, the turn that asked and the one right after it,
 * stay well inside the freeze recorder's 50 ms line with room for the work
 * around them.
 */
export const GIT_START_SLICE_MS = 8;

export type GitStartsOptions = {
  sliceMs: number;
  /** A clock in milliseconds that moves while a start runs. */
  now: () => number;
  /** Runs `run` in a later turn of the event loop, after what is waiting to run now. */
  nextTurn: (run: () => void) => void;
};

/**
 * Starts the app's gits in the order they were asked for, at most `sliceMs`
 * of them in one turn of the main thread; the rest start in the turns after
 * (INF-15658). A pass that asks for many at once, such as the tag look's
 * first look or the project-files step, so never holds the window for all
 * of them, and a lone start still starts at once.
 *
 * A turn's slice opens at its first start and closes in the next turn, which
 * starts what waits. A start asked while others wait goes after them, even
 * when the slice has room, so none overtakes an earlier one.
 */
export class GitStarts {
  private sliceFrom: number | undefined;
  private readonly waiting: (() => void)[] = [];
  private nextTurnAsked = false;

  constructor(
    private readonly options: GitStartsOptions = {
      sliceMs: GIT_START_SLICE_MS,
      // Imported rather than the globals, which a test's fake timers replace.
      now: () => performance.now(),
      nextTurn: (run) => setImmediate(run),
    },
  ) {}

  /** Runs `start` now when this turn has room and nothing waits, else in a later turn. */
  start<T>(start: () => Promise<T>): Promise<T> {
    if (this.waiting.length === 0 && this.room()) return start();
    return new Promise<T>((resolve, reject) => {
      this.waiting.push(() => {
        // A start that throws must not keep the ones behind it waiting.
        try {
          start().then(resolve, reject);
        } catch (caught) {
          reject(caught);
        }
      });
      this.askNextTurn();
    });
  }

  /** Whether this turn's slice has room for one more start, opening it at the turn's first. */
  private room(): boolean {
    const now = this.options.now();
    if (this.sliceFrom === undefined) {
      this.sliceFrom = now;
      this.askNextTurn();
      return true;
    }
    return now - this.sliceFrom < this.options.sliceMs;
  }

  private askNextTurn(): void {
    if (this.nextTurnAsked) return;
    this.nextTurnAsked = true;
    this.options.nextTurn(() => {
      this.nextTurnAsked = false;
      this.sliceFrom = undefined;
      while (this.waiting.length > 0 && this.room()) this.waiting.shift()?.();
    });
  }
}
