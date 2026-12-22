import { expect, it, vi } from "vitest";
import { COALESCE_MS, ReadExecutor } from "./executor";
import { OneTimeReads } from "./oneTime";
import { onResync } from "./resync";

// docs/view.md: every active channel and argument set is asked once on each return.
it("shares one round across duplicate readers, never across welcomes or different arguments", async () => {
  for (let mask = 0; mask < 16; mask++) {
    const reads = new OneTimeReads();
    const calls: string[] = [];
    const delivered: number[] = [];
    const requests = [
      ["inf:cards:thread", "c-buoys"],
      ["inf:cards:thread", "c-buoys"],
      ["inf:cards:thread", "c-lights"],
      ["inf:tasks:detail", "c-buoys"],
    ] as const;
    for (const [index, [channel, id]] of requests.entries()) {
      const stop = reads.follow(async (round) => {
        const answer = await round.ask(channel, [id], async () => calls.push(`${channel}:${id}`));
        delivered.push(answer);
      });
      if ((mask & (1 << index)) === 0) stop();
    }
    const open = requests
      .filter((_, i) => mask & (1 << i))
      .map(([channel, id]) => `${channel}:${id}`);
    const unique = [...new Set(open)];
    for (const reload of [false, true]) {
      await reads.welcome(reload);
      expect(calls).toEqual(unique);
      expect(delivered).toEqual(open.map((key) => unique.indexOf(key) + 1));
      calls.length = 0;
      delivered.length = 0;
    }
  }
});

// docs/view.md: a reload refreshes the stage and its board subscription with the same answer.
it("does not issue a second board request when a catalog read runs after the shell's answer", async () => {
  vi.useFakeTimers();
  const reads = new OneTimeReads();
  const board = (seq: number) => ({ seq, at: seq, tasks: [], projects: [], links: [] });
  const catalog = vi.fn(async () => board(1));
  const executor = new ReadExecutor({
    read: catalog,
    onResync,
    onEvent: () => () => {},
    onPush: () => () => {},
  });
  const shown: unknown[] = [];
  const stop = executor.subscribe(
    "tasks.board",
    { closed: false },
    {
      onValue: (value) => shown.push(value),
      onError: (error) => {
        throw error;
      },
    },
  );
  try {
    await vi.advanceTimersByTimeAsync(0);
    const stage = vi.fn(async () => board(2));
    reads.follow((round) => round.ask("inf:tasks:board", [{ closed: false }], stage));
    await reads.welcome(true);
    await vi.advanceTimersByTimeAsync(COALESCE_MS);
    expect(shown).toEqual([board(1), board(2)]);
    expect(stage).toHaveBeenCalledTimes(1);
    expect(catalog).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    vi.useRealTimers();
  }
});
