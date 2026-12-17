import type { FmEvent } from "@shared/events";
import type { FeedLine } from "@shared/feed";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { letGoTimer, watchReads } from "./panelLetGo";
import { COALESCE_MS, type ReadApi, ReadExecutor } from "./reads/executor";

/**
 * The approved plan for less memory at rest (part "panels-let-go"): a side
 * panel's page out of sight for a minute while the window is at rest is let
 * go, and is born again when it shows, when the window is touched, or when
 * what it reads moves, so its header and its presence stay its own code's.
 */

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
  const panel = letGoTimer(MINUTE, (letGo) => seen.push(letGo), time.clock);
  return { time, seen, panel };
}

describe("a panel out of sight in a window at rest", () => {
  it("is let go a minute after it went out of sight, once the window rests", () => {
    const { time, seen, panel } = timer();
    panel.sight(true);
    time.advance(30_000);
    panel.rest(true);
    time.advance(29_999);
    expect(seen).toEqual([]);
    time.advance(1);
    expect(seen).toEqual([true]);
  });

  it("is let go at once when the window comes to rest after the panel was out of sight a minute", () => {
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
    time.advance(MINUTE);
    panel.sight(false);
    expect(seen).toEqual([true, false]);
    panel.sight(true);
    time.advance(MINUTE);
    panel.rest(false);
    expect(seen).toEqual([true, false, true, false]);
  });

  it("is born again when what it reads moves, and let go again a minute later", () => {
    const { time, seen, panel } = timer();
    panel.sight(true);
    panel.rest(true);
    time.advance(MINUTE);
    panel.wake();
    expect(seen).toEqual([true, false]);
    time.advance(MINUTE - 1);
    expect(seen).toEqual([true, false]);
    time.advance(1);
    expect(seen).toEqual([true, false, true]);
  });

  it("keeps counting its minute after its timer is stopped and resumed", () => {
    const { time, seen, panel } = timer();
    panel.sight(true);
    panel.rest(true);
    panel.stop();
    time.advance(MINUTE);
    expect(seen).toEqual([]);
    panel.resume();
    expect(seen).toEqual([true]);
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
