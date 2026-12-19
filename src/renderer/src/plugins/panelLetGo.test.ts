import type { FmEvent } from "@shared/events";
import type { FeedLine } from "@shared/feed";
import type { PersonalStoreChange } from "@shared/personal/manifest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchRest } from "../app/stage/atRest";
import {
  letGoTimer,
  PANEL_LET_GO_MS,
  PANEL_RESTLESS_MS,
  watchReads,
  watchStore,
} from "./panelLetGo";
import { COALESCE_MS, type ReadApi, ReadExecutor } from "./reads/executor";

/**
 * The approved plan for less memory at rest (part "panels-let-go"): a side
 * panel's page out of sight while the window is at rest is let go, and is
 * born again when it shows, when the window is touched, or when what it
 * reads moves, so its header and its presence stay its own code's. The plan
 * to cut idle CPU and memory (part "panels-15s") set the time to 15 seconds
 * after the window was last touched, where it was a minute.
 */

const LET_GO = PANEL_LET_GO_MS;
const MINUTE = 60_000;

function fakeClock() {
  let now = 0;
  let next: { at: number; run: () => void } | undefined;
  return {
    clock: {
      now: () => now,
      setTimeout: (run: () => void, ms: number) => {
        next = { at: now + ms, run };
        return next;
      },
      clearTimeout: (timer: unknown) => {
        if (timer === next) next = undefined;
      },
    },
    advance(ms: number) {
      const end = now + ms;
      while (next && next.at <= end) {
        const due = next;
        next = undefined;
        now = due.at;
        due.run();
      }
      now = end;
    },
  };
}

function timer() {
  const time = fakeClock();
  const seen: boolean[] = [];
  const panel = letGoTimer(LET_GO, (letGo) => seen.push(letGo), time.clock);
  return { time, seen, panel };
}

describe("a panel out of sight while nobody touches the window", () => {
  it("is let go 15 seconds after the last touch, and not before", () => {
    const time = fakeClock();
    const seen: boolean[] = [];
    const panel = letGoTimer(PANEL_LET_GO_MS, (letGo) => seen.push(letGo), time.clock);
    const page = new EventTarget();
    panel.sight(true);
    watchRest(page, PANEL_LET_GO_MS, panel.rest, time.clock);
    time.advance(5_000);
    page.dispatchEvent(new Event("pointermove"));
    time.advance(14_999);
    expect(seen).toEqual([]);
    time.advance(1);
    expect(seen).toEqual([true]);
    page.dispatchEvent(new Event("keydown"));
    expect(seen).toEqual([true, false]);
  });
});

describe("a panel out of sight in a window at rest", () => {
  it("is let go its time after it went out of sight, once the window rests", () => {
    const { time, seen, panel } = timer();
    panel.sight(true);
    time.advance(LET_GO / 2);
    panel.rest(true);
    time.advance(LET_GO / 2 - 1);
    expect(seen).toEqual([]);
    time.advance(1);
    expect(seen).toEqual([true]);
  });

  it("is let go at once when the window comes to rest after the panel was out of sight its time", () => {
    const { time, seen, panel } = timer();
    panel.sight(true);
    time.advance(5 * MINUTE);
    panel.rest(true);
    expect(seen).toEqual([true]);
  });

  it("is never let go while it shows, however long the window rests", () => {
    const { time, seen, panel } = timer();
    panel.rest(true);
    time.advance(10 * MINUTE);
    expect(seen).toEqual([]);
  });

  it("is never let go while the window is in use, however long it is out of sight", () => {
    const { time, seen, panel } = timer();
    panel.sight(true);
    time.advance(10 * MINUTE);
    expect(seen).toEqual([]);
  });

  it("is born again when it shows, and when the window is touched", () => {
    const { time, seen, panel } = timer();
    panel.sight(true);
    panel.rest(true);
    time.advance(LET_GO);
    panel.sight(false);
    expect(seen).toEqual([true, false]);
    panel.sight(true);
    time.advance(LET_GO);
    panel.rest(false);
    expect(seen).toEqual([true, false, true, false]);
  });

  it("is born again when what it reads moves, and let go again its time later", () => {
    const { time, seen, panel } = timer();
    panel.sight(true);
    panel.rest(true);
    time.advance(LET_GO);
    time.advance(30_000);
    panel.wake();
    expect(seen).toEqual([true, false]);
    time.advance(LET_GO - 1);
    expect(seen).toEqual([true, false]);
    time.advance(1);
    expect(seen).toEqual([true, false, true]);
  });

  // Review of the let-go change: a read that moves every few seconds (such
  // as computers.resources) would otherwise restart its renderer every minute.
  it("stays once what it reads wakes it within seconds of being let go", () => {
    const { time, seen, panel } = timer();
    panel.sight(true);
    panel.rest(true);
    time.advance(LET_GO);
    time.advance(2_000);
    panel.wake();
    time.advance(10 * MINUTE);
    expect(seen).toEqual([true, false]);
  });

  it("is let go again after a touch once a quick wake kept it", () => {
    const { time, seen, panel } = timer();
    panel.sight(true);
    panel.rest(true);
    time.advance(LET_GO);
    panel.wake();
    panel.rest(false);
    panel.rest(true);
    time.advance(LET_GO);
    expect(seen).toEqual([true, false, true]);
  });

  it("keeps counting its time after its timer is stopped and resumed", () => {
    const { time, seen, panel } = timer();
    panel.sight(true);
    panel.rest(true);
    panel.stop();
    time.advance(LET_GO);
    expect(seen).toEqual([]);
    panel.resume();
    expect(seen).toEqual([true]);
  });
});

/**
 * The let-go timer's rule (formal verification, bounded): a
 * panel that shows, or any panel while the window is in use, is never let
 * go, whatever order its sight, the window's rest, a read's wake, the
 * timer's stop and resume and the clock's steps come in. Every sequence of
 * up to five of these events runs on the real timer.
 */
describe("the let-go rule over every order of events", () => {
  type Step = { name: string; run: (t: ReturnType<typeof timer>) => void };
  const STEPS: Step[] = [
    { name: "shows", run: (t) => t.panel.sight(false) },
    { name: "hides", run: (t) => t.panel.sight(true) },
    { name: "touched", run: (t) => t.panel.rest(false) },
    { name: "rests", run: (t) => t.panel.rest(true) },
    { name: "wake", run: (t) => t.panel.wake() },
    { name: "stop", run: (t) => t.panel.stop() },
    { name: "resume", run: (t) => t.panel.resume() },
    { name: "+2s", run: (t) => t.time.advance(2_000) },
    { name: "+10s", run: (t) => t.time.advance(PANEL_RESTLESS_MS) },
    { name: "+let-go", run: (t) => t.time.advance(LET_GO) },
  ];
  const LENGTH = 5;

  it(`holds for every sequence of up to ${LENGTH} events`, () => {
    let sequences = 0;
    const broken: string[] = [];
    const walk = (prefix: number[]) => {
      if (prefix.length > 0) {
        sequences += 1;
        const t = timer();
        let outOfSight = false;
        let resting = false;
        for (const index of prefix) {
          const step = STEPS[index];
          if (!step) throw new Error(`no step ${index}`);
          step.run(t);
          if (step.name === "shows") outOfSight = false;
          if (step.name === "hides") outOfSight = true;
          if (step.name === "touched") resting = false;
          if (step.name === "rests") resting = true;
          const letGo = t.seen.at(-1) ?? false;
          if (letGo && (!outOfSight || !resting)) {
            broken.push(prefix.map((i) => STEPS[i]?.name).join(", "));
            return;
          }
        }
      }
      if (prefix.length === LENGTH) return;
      for (let index = 0; index < STEPS.length; index++) walk([...prefix, index]);
    };
    walk([]);
    expect(broken.slice(0, 3)).toEqual([]);
    expect(sequences).toBe(111_110);
  });
});

const LINE: FeedLine = {
  kind: "ok",
  text: "INF-12 merged: Fixed the footer.",
  at: 1_766_000_000_000,
  taskKey: "INF-12",
  event: "landed",
};
const NEXT_LINE: FeedLine = {
  kind: "info",
  text: "Started INF-13.",
  at: 1_766_000_060_000,
};
const NEW_FEED_LINE: FmEvent = { type: "firstmate_note", text: "Started INF-13." };

function feedApi(initial: FeedLine[]) {
  const listeners = new Set<(event: FmEvent) => void>();
  let lines = initial;
  const api: ReadApi = {
    read: async () => lines,
    onEvent: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onPush: () => () => {},
  };
  return {
    executor: new ReadExecutor(api),
    write(next: FeedLine[], event: FmEvent) {
      lines = next;
      for (const listener of listeners) listener(event);
    },
  };
}

describe("the reads of a page let go", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("wake it when the feed it drew gains a line, and not before", async () => {
    const feed = feedApi([LINE]);
    let woke = 0;
    watchReads(
      feed.executor,
      [{ read: "feed.recent", args: {}, grant: {}, last: [LINE] }],
      () => (woke += 1),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(woke).toBe(0);
    feed.write([LINE, NEXT_LINE], NEW_FEED_LINE);
    await vi.advanceTimersByTimeAsync(COALESCE_MS * 2);
    expect(woke).toBe(1);
  });

  it("wake it at once when the feed moved between its end and the watch", async () => {
    const feed = feedApi([LINE, NEXT_LINE]);
    let woke = 0;
    watchReads(
      feed.executor,
      [{ read: "feed.recent", args: {}, grant: {}, last: [LINE] }],
      () => (woke += 1),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(woke).toBe(1);
  });

  it("wake it once however many lines arrive", async () => {
    const feed = feedApi([LINE]);
    let woke = 0;
    watchReads(
      feed.executor,
      [{ read: "feed.recent", args: {}, grant: {}, last: [LINE] }],
      () => (woke += 1),
    );
    await vi.advanceTimersByTimeAsync(0);
    feed.write([LINE, NEXT_LINE], NEW_FEED_LINE);
    await vi.advanceTimersByTimeAsync(COALESCE_MS * 2);
    feed.write([LINE, NEXT_LINE, LINE], NEW_FEED_LINE);
    await vi.advanceTimersByTimeAsync(COALESCE_MS * 2);
    expect(woke).toBe(1);
  });

  it("stop being watched once the page is born again", async () => {
    const feed = feedApi([LINE]);
    let woke = 0;
    const stop = watchReads(
      feed.executor,
      [{ read: "feed.recent", args: {}, grant: {}, last: [LINE] }],
      () => (woke += 1),
    );
    await vi.advanceTimersByTimeAsync(0);
    stop();
    feed.write([LINE, NEXT_LINE], NEW_FEED_LINE);
    await vi.advanceTimersByTimeAsync(COALESCE_MS * 2);
    expect(woke).toBe(0);
  });

  it("wake it when a read it held can no longer be watched", () => {
    const feed = feedApi([LINE]);
    let woke = 0;
    watchReads(
      feed.executor,
      [{ read: "feed.retired", args: {}, grant: {}, last: [LINE] }],
      () => (woke += 1),
    );
    expect(woke).toBe(1);
  });
});

/** A personal panel's store, as the window hears its changes (`inf:plugins:db`). */
function storeChanges() {
  const listeners = new Set<(change: PersonalStoreChange) => void>();
  return {
    onChange(listener: (change: PersonalStoreChange) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    write(change: PersonalStoreChange) {
      for (const listener of [...listeners]) listener(change);
    },
  };
}

// Review of the let-go change: a panel's background task writes its store at
// rest, and its collapsed header follows it.
describe("the store of a page let go", () => {
  it("wakes it once when its own slice changes, and not for a draft or another panel", () => {
    const store = storeChanges();
    let woke = 0;
    watchStore(store.onChange, "standup", () => (woke += 1));
    store.write({ extensionId: "standup", key: "items", draft: true });
    store.write({ extensionId: "reading-list", key: "items" });
    expect(woke).toBe(0);
    store.write({ extensionId: "standup", key: "items" });
    store.write({ extensionId: "standup", key: "summary" });
    expect(woke).toBe(1);
  });

  it("stops hearing the store once the page is born again", () => {
    const store = storeChanges();
    let woke = 0;
    const stop = watchStore(store.onChange, "standup", () => (woke += 1));
    stop();
    store.write({ extensionId: "standup", key: "items" });
    expect(woke).toBe(0);
  });
});
