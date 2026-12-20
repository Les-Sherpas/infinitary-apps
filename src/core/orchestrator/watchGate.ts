import type { HostReading } from "../integrations/answerWatch";

/**
 * What every watch on one sign-in keeps (docs/automation.md, "Watches"),
 * so the app reads a host only as that host allows: no look before a time
 * the host named, at least a minute after a wait it named none for,
 * doubling while it keeps asking, at most `WATCH_LOOKS_AT_ONCE` looks at
 * once, and, with under a fifth of its calls left, one look per watch in
 * `WATCH_SLOW_MS` until the host's reset. The Scheduler asks it before
 * each watch's look and tells it what each look answered. It forgets
 * everything when the app quits: a look after a restart that meets the
 * same limit waits again.
 */

/** The most looks that go through one sign-in at once, far under GitHub's 100. */
export const WATCH_LOOKS_AT_ONCE = 5;
/** The shortest wait after a host asked the app to wait, doubled while it keeps asking. */
export const HOST_WAIT_MIN_MS = 60 * 1000;
/** The longest a doubled wait grows to when the host names no time. */
export const HOST_WAIT_MAX_MS = 60 * 60 * 1000;
/** How often a watch looks while its sign-in has under a fifth of its calls left. */
export const WATCH_SLOW_MS = 15 * 60 * 1000;
/** A window with no reset named is taken as the hour a host counts its calls in. */
const WINDOW_MS = 60 * 60 * 1000;

type SignInLooks = {
  /** No look before this time. */
  until: number;
  /** Waits in a row the host asked for; an answered look clears them. */
  waits: number;
  /** When the wait now kept was set. */
  waitSetAt: number;
  /** Until this time each watch looks once in `WATCH_SLOW_MS`. */
  slowUntil: number;
  /** Looks going now. */
  going: number;
  /**
   * Watches turned away for room, since when: the next free places are
   * theirs, so the same watches, first in the list each tick, never take
   * every place.
   */
  owed: Map<string, number>;
};

/** A watch turned away that has not asked again in this long gives up its claim, as a rule gone or paused does. */
const OWED_MS = 5 * 60 * 1000;

/** Why a watch may not look now. */
export type WatchHeld = "waiting" | "slowed" | "busy";

export class WatchGate {
  private readonly signIns = new Map<string, SignInLooks>();
  /** When each watch last started a look, by its rule. */
  private readonly lastLook = new Map<string, number>();

  private of(signIn: string): SignInLooks {
    let state = this.signIns.get(signIn);
    if (!state) {
      state = { until: 0, waits: 0, waitSetAt: 0, slowUntil: 0, going: 0, owed: new Map() };
      this.signIns.set(signIn, state);
    }
    return state;
  }

  /** Why the watch `rule` on `signIn` may not look at `now`; undefined when it may. */
  held(signIn: string, rule: string, now: number): WatchHeld | undefined {
    const state = this.signIns.get(signIn);
    if (!state) return undefined;
    if (now < state.until) return "waiting";
    const last = this.lastLook.get(rule);
    if (now < state.slowUntil && last !== undefined && now - last < WATCH_SLOW_MS) return "slowed";
    for (const [owed, since] of state.owed) if (now - since > OWED_MS) state.owed.delete(owed);
    const claimed = state.owed.has(rule) ? 0 : state.owed.size;
    if (state.going + claimed >= WATCH_LOOKS_AT_ONCE) {
      if (!state.owed.has(rule)) state.owed.set(rule, now);
      return "busy";
    }
    return undefined;
  }

  /** A look starts; call only when `held` answered undefined. */
  started(signIn: string, rule: string, now: number): void {
    const state = this.of(signIn);
    state.going += 1;
    state.owed.delete(rule);
    this.lastLook.set(rule, now);
  }

  /** A look ended, however it ended. */
  ended(signIn: string): void {
    const state = this.of(signIn);
    state.going = Math.max(0, state.going - 1);
  }

  /**
   * The host asked the app to wait, answering the look `rule` started: until
   * the time it named, and never less than a minute doubled for each wait
   * in a row before this one. Looks that were already going when the kept
   * wait was set meet the same limit; they keep the time the host named
   * but count no new wait, so several looks limited together double once.
   */
  waited(signIn: string, rule: string, until: number | null, now: number): void {
    const state = this.of(signIn);
    const startedAt = this.lastLook.get(rule) ?? now;
    if (state.waits > 0 && startedAt <= state.waitSetAt) {
      state.until = Math.max(state.until, until ?? 0);
      return;
    }
    const floor = now + Math.min(HOST_WAIT_MAX_MS, HOST_WAIT_MIN_MS * 2 ** state.waits);
    state.waits += 1;
    state.waitSetAt = now;
    state.until = Math.max(state.until, floor, until ?? 0);
  }

  /** A look answered, with what the host said of its limits beside the answer. */
  answered(signIn: string, reading: HostReading | undefined, now: number): void {
    const state = this.of(signIn);
    state.waits = 0;
    if (reading?.waitUntil !== undefined) state.until = Math.max(state.until, reading.waitUntil);
    const { remaining, limit } = reading ?? {};
    if (reading?.low || (remaining !== undefined && limit !== undefined && remaining * 5 < limit))
      state.slowUntil = Math.max(state.slowUntil, reading?.resetAt ?? now + WINDOW_MS);
  }

  /** Forget a rule that is gone. */
  forget(rule: string): void {
    this.lastLook.delete(rule);
    for (const state of this.signIns.values()) state.owed.delete(rule);
  }
}
