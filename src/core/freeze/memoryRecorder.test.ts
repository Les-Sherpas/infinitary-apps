import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { MemoryRecorder, memorySplit, readMemoryRecord } from "./memoryRecorder";

const io: { beforeAppend?: () => Promise<void> } = {};
vi.mock("node:fs/promises", async () => {
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  return {
    ...actual,
    // Holds a real append at its I/O boundary; the write and the record stay real.
    appendFile: async (...args: Parameters<typeof actual.appendFile>) => {
      await io.beforeAppend?.();
      return actual.appendFile(...args);
    },
  };
});

// INF-2392: the main process held 9 GB, 6.6 GB of it native and cold, and an
// outside reading could not tell retained native objects from buffers
// JavaScript still references. The plan's first step: a periodic reading in
// the alpha freeze recorder that splits native from JavaScript memory.

describe("the freeze recorder's memory reading", () => {
  it("records the process's own memory, split between the JavaScript heap and native memory", async () => {
    const recordPath = join(scratchDir("infinitary-memory-reading-"), "memory.jsonl");
    // A buffer JavaScript still holds is native memory it references.
    const held = Buffer.alloc(32 * 1024 * 1024, 1);
    const recorder = new MemoryRecorder({
      recordPath,
      // The system's footprint counts the heap and the native memory
      // JavaScript holds whether or not their pages are resident, so the
      // stand-in is those two plus 64 MiB that nothing in JavaScript holds.
      // Resident memory is no stand-in: a worker that has run many files
      // can hold more heap and external memory than is resident, once the
      // system compressed pages or never touched them.
      footprint: async () => {
        const { heapTotal, external } = process.memoryUsage();
        return heapTotal + external + 64 * 1024 * 1024;
      },
      build: {
        computer: "disposable test process",
        version: "0.6.2-alpha.80",
        commit: null,
        mutable: false,
      },
    });
    await recorder.read();
    const [line] = readMemoryRecord(recordPath);
    expect(line).toMatchObject({ pid: process.pid, build: { version: "0.6.2-alpha.80" } });
    expect(line?.externalBytes).toBeGreaterThanOrEqual(held.byteLength);
    expect(line?.arrayBuffersBytes).toBeGreaterThanOrEqual(held.byteLength);
    expect(line?.heapUsedBytes).toBeLessThanOrEqual(line?.heapTotalBytes ?? 0);
    const split = memorySplit(line ?? expect.unreachable());
    expect(split.javascriptBytes).toBe(line?.heapTotalBytes);
    expect(split.heldNativeBytes).toBe(line?.externalBytes);
    expect(split.unheldNativeBytes).toBe(
      (line?.footprintBytes ?? 0) - (line?.heapTotalBytes ?? 0) - (line?.externalBytes ?? 0),
    );
    held.fill(0);
  });

  it("says the footprint is unknown, never zero, when the host cannot read it", async () => {
    const recordPath = join(scratchDir("infinitary-memory-unknown-"), "memory.jsonl");
    await new MemoryRecorder({ recordPath, footprint: async () => null }).read();
    await new MemoryRecorder({
      recordPath,
      footprint: () => Promise.reject(new Error("unreadable")),
    }).read();
    const lines = readMemoryRecord(recordPath);
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line.footprintBytes).toBeUndefined();
      expect(line.rssBytes).toBeGreaterThan(0);
      expect(memorySplit(line).unheldNativeBytes).toBeNull();
    }
  });

  it("keeps only the newest readings, so the record never grows past its bound", async () => {
    const recordPath = join(scratchDir("infinitary-memory-bound-"), "memory.jsonl");
    let minute = 0;
    const recorder = new MemoryRecorder({
      recordPath,
      maxLines: 10,
      now: () => new Date(Date.UTC(2026, 10, 3, 12, minute++)),
    });
    for (let i = 0; i < 40; i++) await recorder.read();
    const lines = readMemoryRecord(recordPath);
    expect(lines.length).toBeGreaterThanOrEqual(10);
    expect(lines.length).toBeLessThanOrEqual(11);
    expect(lines.at(-1)?.at).toBe(new Date(Date.UTC(2026, 10, 3, 12, 39)).toISOString());
    // Oldest first, with no torn lines.
    expect(readFileSync(recordPath, "utf8").trim().split("\n")).toHaveLength(lines.length);
  });

  // INF-16197: a merge batch's Linux run failed the alpha boot test's removal
  // of the app's folder with ENOTEMPTY after the core's dispose resolved;
  // nothing the recorder started may write there once its stop resolves.
  it("writes nothing once stopped, dropping a reading still being taken", async () => {
    const recordPath = join(scratchDir("infinitary-memory-stop-taking-"), "memory.jsonl");
    let answer: (bytes: number) => void = () => {};
    const footprint = new Promise<number>((resolve) => {
      answer = resolve;
    });
    const recorder = new MemoryRecorder({ recordPath, footprint: () => footprint });
    recorder.start();
    await recorder.stop();
    answer(process.memoryUsage().rss);
    // A reading asked for now waits behind the one being taken.
    await recorder.read();
    expect(existsSync(recordPath)).toBe(false);
  });

  it("resolves its stop only once the reading being written is in the record", async () => {
    const recordPath = join(scratchDir("infinitary-memory-stop-writing-"), "memory.jsonl");
    let appending: () => void = () => {};
    const appendBegan = new Promise<void>((resolve) => {
      appending = resolve;
    });
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    io.beforeAppend = () => {
      appending();
      return held;
    };
    try {
      const recorder = new MemoryRecorder({ recordPath });
      recorder.start();
      await appendBegan;
      let stopped = false;
      const stop = recorder.stop().then(() => {
        stopped = true;
      });
      // Every promise already settled has run by the next turn, a stop that did not wait among them.
      await new Promise((resolve) => setImmediate(resolve));
      expect(stopped).toBe(false);
      release();
      await stop;
      expect(readMemoryRecord(recordPath)).toHaveLength(1);
    } finally {
      io.beforeAppend = undefined;
    }
  });
});
