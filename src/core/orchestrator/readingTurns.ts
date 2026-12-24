import { setImmediate } from "node:timers";

/**
 * Hands the main thread to one waiting check reading per event-loop turn, in
 * the order their answers came. The minute's readings ask the host together,
 * so the answers land together, and each sets off up to four record writes
 * and all that hears them: run back to back, 48 readings held the main thread
 * for a second on the captain's record (INF-17159).
 *
 * The readings form one line because Node runs every immediate already queued
 * before it takes other work, so an immediate each would still run as one
 * stretch. While the line runs, `hold` keeps the board's push and the
 * presentation refresh for its end: spread over turns, the writes would
 * otherwise set off a push every few readings in place of one.
 */
export class ReadingTurns {
  private readonly waiting: (() => void)[] = [];
  private running = false;

  constructor(
    private readonly hold: () => (() => void) | undefined,
    /** Runs `run` in a later turn of the event loop; Node's own, which a test's fake timers leave. */
    private readonly nextTurn: (run: () => void) => void = (run) => setImmediate(run),
  ) {}

  /** Resolves in a turn of the caller's own, which lasts until its next wait. */
  next(): Promise<void> {
    return new Promise((resolve) => {
      this.waiting.push(resolve);
      if (this.running) return;
      const release = this.hold();
      this.running = true;
      const turn = () => {
        const resume = this.waiting.shift();
        if (resume) {
          resume();
          this.nextTurn(turn);
          return;
        }
        // A turn after the last reading's, so what that one wrote is held too.
        this.running = false;
        release?.();
      };
      this.nextTurn(turn);
    });
  }
}
