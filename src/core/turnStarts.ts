import { performance } from "node:perf_hooks";
import { setImmediate } from "node:timers";

export type TurnStartsOptions = {
  /** How long one turn may spend starting work; 0 starts one piece of work a turn. */
  sliceMs: number;
  /** A clock in milliseconds that moves while a start runs. */
  now?: () => number;
  /** Runs `run` in a later turn of the event loop, after what is waiting to run now. */
  nextTurn?: (run: () => void) => void;
};

/**
 * Starts work in the order it was asked for, at most `sliceMs` of it in one
 * turn of the main thread; the rest starts in the turns after (INF-15658).
 * A pass that asks for much at once so never holds the window for all of
 * it, and lone work still starts at once.
 *
 * A turn's slice opens at its first start and closes in the next turn, which
 * starts what waits. A start asked while others wait goes after them, even
 * when the slice has room, so none overtakes an earlier one.
 *
 * The slice counts what a start does before it first waits. Work that goes
 * on through promises already settled stays in the same turn uncounted, so
 * such work takes a slice of 0.
 */
export class TurnStarts {
  private sliceFrom: number | undefined;
  private readonly waiting: (() => void)[] = [];
  private nextTurnAsked = false;
  private readonly sliceMs: number;
  private readonly now: () => number;
  private readonly nextTurn: (run: () => void) => void;

  constructor(options: TurnStartsOptions) {
    this.sliceMs = options.sliceMs;
    // Imported rather than the globals, which a test's fake timers replace.
    this.now = options.now ?? (() => performance.now());
    this.nextTurn = options.nextTurn ?? ((run) => setImmediate(run));
  }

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
    const now = this.now();
    if (this.sliceFrom === undefined) {
      this.sliceFrom = now;
      this.askNextTurn();
      return true;
    }
    return now - this.sliceFrom < this.sliceMs;
  }

  private askNextTurn(): void {
    if (this.nextTurnAsked) return;
    this.nextTurnAsked = true;
    this.nextTurn(() => {
      this.nextTurnAsked = false;
      this.sliceFrom = undefined;
      while (this.waiting.length > 0 && this.room()) this.waiting.shift()?.();
    });
  }
}
