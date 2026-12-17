import { useEffect, useMemo, useState } from "react";
import { type Clock, PREPARED_REST_MS, realClock } from "../app/stage/atRest";
import type { LiveRead } from "./frames/frameSubscriptions";
import { appReadExecutor } from "./reads/appExecutor";
import type { ReadExecutor } from "./reads/executor";

/**
 * A panel let go (docs/ui-plugins.md, "A panel let go"): a side panel's page
 * out of sight - collapsed, off its rail, or gathered into More - for a
 * minute while nobody touches the window is let go, which ends its renderer
 * process, as the stage lets its prepared card go. It is born again when it
 * shows, when the window is touched, or when a read its page held would
 * deliver something other than what it last drew, so what its header says
 * and whether it is on its rail stay its own code's.
 */
export const PANEL_LET_GO_MS = PREPARED_REST_MS;

export type LetGoTimer = {
  /** Whether the panel is out of sight now; going out of sight starts its minute. */
  sight: (outOfSight: boolean) => void;
  /** Whether the window is at rest now. */
  rest: (resting: boolean) => void;
  /** Something the page reads moved: it is born again and its minute starts over. */
  wake: () => void;
  /** Stops its timer; `resume` arms it again from what it was last told. */
  stop: () => void;
  resume: () => void;
};

/**
 * Tells `onChange` when a panel should be let go - out of sight for `ms`
 * in a window at rest - and when it should be born again. A wake while it
 * is let go brings it back for at least another `ms`.
 */
export function letGoTimer(
  ms: number,
  onChange: (letGo: boolean) => void,
  clock: Clock = realClock,
): LetGoTimer {
  let outOfSight = false;
  let resting = false;
  let since = clock.now();
  let letGo = false;
  let timer: unknown;
  const set = (value: boolean) => {
    if (value === letGo) return;
    letGo = value;
    onChange(value);
  };
  const clear = () => {
    if (timer === undefined) return;
    clock.clearTimeout(timer);
    timer = undefined;
  };
  const arm = () => {
    clear();
    if (!outOfSight || !resting) return set(false);
    const wait = since + ms - clock.now();
    if (wait <= 0) return set(true);
    set(false);
    timer = clock.setTimeout(() => {
      timer = undefined;
      arm();
    }, wait);
  };
  return {
    sight(next) {
      if (next === outOfSight) return;
      outOfSight = next;
      if (next) since = clock.now();
      arm();
    },
    rest(next) {
      if (next === resting) return;
      resting = next;
      arm();
    },
    wake() {
      since = clock.now();
      arm();
    },
    stop: clear,
    resume: arm,
  };
}

/** The reads each panel's page held live as it ended, by panel id. */
const ended = new Map<string, LiveRead[]>();

/** A panel's page ended, holding these reads live. */
export function noteEndedReads(panel: string, reads: LiveRead[]): void {
  ended.set(panel, reads);
}

/**
 * Watches the reads a let-go page held, under the grant it held them with,
 * and calls `onChange` once, at the first value other than the last that
 * page drew. A read that can no longer be watched counts as a change: the
 * page born again asks for it itself and hears why.
 */
export function watchReads(
  executor: ReadExecutor,
  reads: readonly LiveRead[],
  onChange: () => void,
): () => void {
  let fired = false;
  const fire = () => {
    if (fired) return;
    fired = true;
    onChange();
  };
  const stops: (() => void)[] = [];
  for (const read of reads) {
    const last = JSON.stringify(read.last);
    try {
      stops.push(
        executor.subscribe(
          read.read,
          read.args,
          {
            onValue: (value) => {
              if (JSON.stringify(value) !== last) fire();
            },
            // A failing read draws its failure in the page once it shows; at
            // rest it would only bring the page back to fail again.
            onError: () => {},
          },
          read.grant,
        ),
      );
    } catch {
      fire();
    }
  }
  return () => {
    for (const stop of stops) stop();
  };
}

/**
 * Whether `panel`'s page is let go now: out of sight for a minute while the
 * window is at rest, and nothing it reads has moved since.
 */
export function usePanelLetGo(panel: string, outOfSight: boolean, resting: boolean): boolean {
  const [letGo, setLetGo] = useState(false);
  const timer = useMemo(() => letGoTimer(PANEL_LET_GO_MS, setLetGo), []);
  useEffect(() => {
    timer.resume();
    return timer.stop;
  }, [timer]);
  useEffect(() => timer.sight(outOfSight), [timer, outOfSight]);
  useEffect(() => timer.rest(resting), [timer, resting]);
  // The page has ended by now: its reads were noted as it unmounted, in
  // the commit that let it go, before this effect runs.
  useEffect(() => {
    if (!letGo) return;
    return watchReads(appReadExecutor(), ended.get(panel) ?? [], () => timer.wake());
  }, [letGo, panel, timer]);
  return letGo;
}
