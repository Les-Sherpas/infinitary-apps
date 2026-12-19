import type { PersonalStoreChange } from "@shared/personal/manifest";
import { useEffect, useMemo, useState } from "react";
import { type Clock, realClock } from "../app/stage/atRest";
import type { LiveRead } from "./frames/frameSubscriptions";
import { appReadExecutor } from "./reads/appExecutor";
import type { ReadExecutor } from "./reads/executor";

/**
 * A panel let go (docs/ui-plugins.md, "A panel let go"): a side panel's page
 * out of sight - collapsed, off its rail, or gathered into More - for 15
 * seconds while nobody touches the window is let go, which ends its renderer
 * process. The window's rest for this is the panels' own 15 seconds, not the
 * stage's prepared-card minute (`PREPARED_REST_MS`), since a minute left
 * hidden pages holding their memory through most short absences. It is born
 * again when it shows, when the window is touched, when a read its page held
 * would deliver something other than what it last drew, or when its own
 * store changes, so what its header says and whether it is on its rail stay
 * its own code's.
 */
export const PANEL_LET_GO_MS = 15_000;

/**
 * A page its data wakes this soon after it was let go reads something that
 * moves every few seconds (such as `computers.resources`): letting it go
 * again would only restart its renderer every few seconds, so it stays until the
 * window is touched or the panel shows.
 */
export const PANEL_RESTLESS_MS = 10_000;

export type LetGoTimer = {
  /** Whether the panel is out of sight now; going out of sight starts its `ms`. */
  sight: (outOfSight: boolean) => void;
  /** Whether the window is at rest now. */
  rest: (resting: boolean) => void;
  /**
   * Something the page reads moved: it is born again and its `ms` starts
   * over, or, woken within `restlessMs` of being let go, it stays until the
   * panel shows or the window is touched.
   */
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
  restlessMs: number = PANEL_RESTLESS_MS,
): LetGoTimer {
  let outOfSight = false;
  let resting = false;
  let since = clock.now();
  let letGo = false;
  let letGoAt = 0;
  let restless = false;
  let timer: unknown;
  const set = (value: boolean) => {
    if (value === letGo) return;
    letGo = value;
    if (value) letGoAt = clock.now();
    onChange(value);
  };
  const clear = () => {
    if (timer === undefined) return;
    clock.clearTimeout(timer);
    timer = undefined;
  };
  const arm = () => {
    clear();
    if (!outOfSight || !resting || restless) return set(false);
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
      else restless = false;
      arm();
    },
    rest(next) {
      if (next === resting) return;
      resting = next;
      if (!next) restless = false;
      arm();
    },
    wake() {
      if (letGo && clock.now() - letGoAt < restlessMs) restless = true;
      since = clock.now();
      arm();
    },
    stop: clear,
    resume: arm,
  };
}

/**
 * What each panel's page held as it ended, by panel id: its live reads and
 * the extension whose store it was bound to. An entry lives only until the
 * page is born again or the panel leaves the rail.
 */
const ended = new Map<string, { reads: readonly LiveRead[]; store: string | null }>();

/**
 * The panels being let go now. The timer marks a panel before the commit
 * that ends its page, so a page that ends for another reason - its panel
 * collapsed with no body kept, or reloaded - leaves nothing behind.
 */
const lettingGo = new Set<string>();

/** A panel's page ended, holding these reads live and bound to `store`'s slice, if any. */
export function noteEndedReads(
  panel: string,
  reads: readonly LiveRead[],
  store: string | null = null,
): void {
  if (lettingGo.has(panel)) ended.set(panel, { reads, store });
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
    try {
      stops.push(
        executor.subscribe(
          read.read,
          read.args,
          {
            onValue: (value) => {
              // Most pushes hand back what the page drew; identity settles
              // them without serializing the board or the feed.
              if (value !== read.last && JSON.stringify(value) !== JSON.stringify(read.last)) {
                fire();
              }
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
 * Watches an extension's store for a change to its panel's own slice (never
 * its draft's), and calls `onChange` once at the first.
 */
export function watchStore(
  changes: (listener: (change: PersonalStoreChange) => void) => () => void,
  extensionId: string,
  onChange: () => void,
): () => void {
  let fired = false;
  return changes((change) => {
    if (fired || change.extensionId !== extensionId || change.draft === true) return;
    fired = true;
    onChange();
  });
}

/**
 * Whether `panel`'s page is let go now: out of sight for `PANEL_LET_GO_MS`
 * while the window is at rest, and nothing it reads or keeps has moved since.
 */
export function usePanelLetGo(panel: string, outOfSight: boolean, resting: boolean): boolean {
  const [letGo, setLetGo] = useState(false);
  const timer = useMemo(
    () =>
      letGoTimer(PANEL_LET_GO_MS, (next) => {
        if (next) lettingGo.add(panel);
        else lettingGo.delete(panel);
        setLetGo(next);
      }),
    [panel],
  );
  useEffect(() => {
    timer.resume();
    return timer.stop;
  }, [timer]);
  useEffect(() => timer.sight(outOfSight), [timer, outOfSight]);
  useEffect(() => timer.rest(resting), [timer, resting]);
  // The page has ended by now: what it held was noted as it unmounted, in
  // the commit that let it go, before this effect runs. Born again, the
  // page notes afresh at its next end, so the entry goes.
  useEffect(() => {
    if (!letGo) {
      ended.delete(panel);
      return;
    }
    const page = ended.get(panel);
    const stopReads = watchReads(appReadExecutor(), page?.reads ?? [], timer.wake);
    const stopStore = page?.store
      ? watchStore(window.infinitary.plugins.db.onChange, page.store, timer.wake)
      : undefined;
    return () => {
      stopReads();
      stopStore?.();
    };
  }, [letGo, panel, timer]);
  useEffect(
    () => () => {
      ended.delete(panel);
      lettingGo.delete(panel);
    },
    [panel],
  );
  return letGo;
}
