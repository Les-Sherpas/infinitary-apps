import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FreezeIncident, freezeIncidentSchema } from "./freezeRecorder";
import { READ_NATIVE_STACK } from "./nativeSample";
import { WATCHDOG_SOURCE } from "./watchdog";

// INF-16244: "When a core main-thread stall passes a few seconds with no
// JavaScript frame captured, the freeze recorder keeps a native stack sample
// of the main thread beside the stall, so a wait outside JavaScript names its
// native frames." INF-16226 met one of 48 seconds the record could not name.

/**
 * Two real reports of `/usr/bin/sample` on Electron's main thread, cut to the
 * threads a case reads: one held in a wait, one busy parsing and compressing.
 */
const report = (name: string) =>
  readFileSync(
    join(__dirname, "../../../tests/fixtures/native-sample", `electron-${name}.txt`),
    "utf8",
  );
const WAIT = report("wait");
const BUSY = report("busy");

type NativeStack = NonNullable<FreezeIncident["native"]>;
const readNativeStack = new Function(`${READ_NATIVE_STACK}; return readNativeStack;`)() as (
  text: string,
) => NativeStack | null;

describe("the native stack in a sample's report", () => {
  it("names the wait a stuck main thread is in, innermost first", () => {
    const stack = readNativeStack(WAIT);
    expect(stack?.samples).toBe(89);
    expect(stack?.frames.slice(0, 2)).toEqual([
      { name: "__psynch_cvwait", library: "libsystem_kernel.dylib", samples: 89, offset: 8 },
      { name: "_pthread_cond_wait", library: "libsystem_pthread.dylib", samples: 89, offset: 1024 },
    ]);
    expect(stack?.frames.at(-1)).toEqual({
      name: "start",
      library: "dyld",
      samples: 89,
      offset: 6652,
    });
  });

  it("follows a busy main thread to the innermost function half its stacks share", () => {
    const stack = readNativeStack(BUSY);
    expect(stack?.samples).toBe(87);
    expect(stack?.frames[0]).toEqual({
      name: "v8::String::MakeExternal(v8::String::ExternalOneByteStringResource*)",
      library: "Electron Framework",
      samples: 47,
      offset: 112_088,
    });
    // Machine code V8 made for JavaScript belongs to no library, so it has no offset.
    expect(stack?.frames[3]).toEqual({ name: "???", library: "<unknown binary>", samples: 51 });
  });

  it("gives an unnamed function's place in its library, so its name can be looked up", () => {
    // The same busy report's thread that waits for the inspector's signal.
    const thread = BUSY.slice(BUSY.lastIndexOf("\n    87 Thread_"));
    const stack = readNativeStack(`Call graph:${thread}`);
    expect(stack?.frames.find((frame) => frame.name === "???")).toEqual({
      name: "???",
      library: "Electron Framework",
      samples: 87,
      offset: 0x5f70,
    });
  });

  it("reads nothing from a report with no call graph, as a refused sample leaves", () => {
    expect(readNativeStack("")).toBeNull();
  });
});

const RECORD = "/record/freezes.jsonl";
const IN_WAIT = "__psynch_cvwait";
const IN_WORK = "v8::String::MakeExternal(v8::String::ExternalOneByteStringResource*)";

/** One sampler the watchdog started: which stall it was for, and what the check has had it do. */
type Sampler = {
  stall: number;
  args: string[];
  stderr: EventEmitter;
  finish: (error: null, report: string) => void;
  taken?: "inside" | "after";
  finished?: boolean;
};

/**
 * The watchdog's real source beside a main thread this check moves by hand:
 * the clock and timers are Vitest's, the record is kept in memory so it
 * outlives a killed process, and the inspector and the programs it starts
 * answer only when the check says so.
 */
class Bench {
  readonly posted: unknown[] = [];
  readonly samplers: Sampler[] = [];
  /** The unanswered request for the JavaScript call path of each stall, by the stall's number. */
  readonly paths = new Map<number, (error: null, answer: unknown) => void>();
  /** Stalls ended so far, which is also the number of the one going on. */
  ended = 0;
  private hear: (message: unknown) => void = () => {};
  private readonly beatClock = new BigInt64Array(new SharedArrayBuffer(24));
  private before: Record<string, unknown> | undefined;

  constructor(private readonly files: Map<string, string>) {
    const real = createRequire(import.meta.url);
    const asked = (answer: (error: null, answer: unknown) => void) =>
      this.paths.set(this.ended, answer);
    const standIns: Record<string, unknown> = {
      "node:worker_threads": {
        parentPort: {
          on: (_event: string, hear: (message: unknown) => void) => {
            this.hear = hear;
          },
          postMessage: (message: unknown) => this.posted.push(structuredClone(message)),
        },
        workerData: {
          lateMs: 1_000,
          systemMs: 5_000,
          nativeAfterMs: 2_000,
          armed: new Int32Array(new SharedArrayBuffer(4)),
        },
      },
      "node:inspector": {
        Session: class {
          connectToMainThread() {}
          post = (_method: string, _params: unknown, answer: (e: null, a: unknown) => void) =>
            asked(answer);
        },
      },
      "node:child_process": {
        execFile: (program: string, args: string[], _options: unknown, finish: () => void) => {
          const stderr = new EventEmitter();
          if (program === "/usr/bin/sample")
            this.samplers.push({ stall: this.ended, args, stderr, finish });
          return { stderr };
        },
      },
      "node:fs": {
        readFileSync: (path: string) => {
          const text = this.files.get(path);
          if (text === undefined) throw new Error("ENOENT");
          return text;
        },
        writeFileSync: (path: string, text: string) => this.files.set(path, text),
        renameSync: (from: string, to: string) => {
          this.files.set(to, this.files.get(from) ?? "");
          this.files.delete(from);
        },
      },
    };
    new Function("require", "process", WATCHDOG_SOURCE)(
      (name: string) => standIns[name] ?? real(name),
      { platform: "darwin", pid: 4242, hrtime: process.hrtime },
    );
    this.hear({
      record: { path: RECORD, thresholdMs: 50, maxLines: 500, beatClock: this.beatClock },
    });
  }

  /** The main thread's heartbeat, which ends the stall going on; the next one starts with it. */
  beat(): void {
    const reading = {
      at: process.hrtime.bigint(),
      probeNs: 6_000,
      cpu: { user: 0, system: 0 },
      memory: { major: 0, minor: 0, rss: 0, fsRead: 0, voluntary: 0 },
    };
    Atomics.store(this.beatClock, 0, reading.at);
    this.hear({ ...reading, fastestNs: 6_000, ...(this.before ? { before: this.before } : {}) });
    if (this.before) this.ended += 1;
    this.before = reading;
  }

  /** The main thread answers a stall's request with the JavaScript it runs then. */
  answer(stall: number): void {
    const answer = this.paths.get(stall);
    this.paths.delete(stall);
    const frames = [{ name: "onStreamRead", file: "stream_base_commons", line: 171, column: 22 }];
    answer?.(null, { result: { value: { frames, at: process.hrtime.bigint().toString() } } });
  }

  /** `sample` says its last stack is taken. */
  take(sampler: Sampler): void {
    sampler.taken = sampler.stall === this.ended ? "inside" : "after";
    sampler.stderr.emit("data", "Sampling completed, processing symbols...\n");
  }

  /** `sample` has named its stacks and exits; the first saw a wait, the next one work. */
  finish(sampler: Sampler): void {
    sampler.finished = true;
    sampler.finish(null, sampler === this.samplers[0] ? WAIT : BUSY);
  }

  lines(): FreezeIncident[] {
    return (this.files.get(RECORD) ?? "")
      .split("\n")
      .filter(Boolean)
      .map((text) => freezeIncidentSchema.parse(JSON.parse(text)));
  }
}

describe("a stall's native sample", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "hrtime"],
      now: new Date("2026-12-20T08:10:46.089Z"),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is asked for once a stall has gone two seconds with no JavaScript frame read", () => {
    const bench = new Bench(new Map());
    bench.beat();
    vi.advanceTimersByTime(1_950);
    expect(bench.samplers).toEqual([]);
    vi.advanceTimersByTime(20_000);
    expect(bench.samplers.map((sampler) => sampler.args)).toEqual([
      ["4242", "1", "10", "-file", "/dev/stdout"],
    ]);
    // A process that dies stuck shows the sample was asked for, even with none back.
    expect(bench.lines()).toEqual([
      expect.objectContaining({ status: "started", nativeRequestedAt: expect.any(String) }),
    ]);
  });

  it("is never asked for in a stall whose JavaScript was read", () => {
    const bench = new Bench(new Map());
    bench.beat();
    vi.advanceTimersByTime(60);
    bench.answer(0);
    vi.advanceTimersByTime(20_000);
    expect(bench.samplers).toEqual([]);
  });

  /** Everything that can happen next: time passing, or one of the parties the watchdog waits on. */
  type Step = "time" | "beat" | "answer 0" | "answer 1" | "take 0" | "take 1" | "end 0" | "end 1";
  type Told = { sinceBeat: number; answered: Set<number>; waitedAfter: Set<number> };

  function next(bench: Bench, told: Told, last: Step | undefined): Step[] {
    // One step of time already passes every wait the watchdog has, so two in a row add no order.
    const steps: Step[] = last === "time" ? [] : ["time"];
    if (told.sinceBeat > 0 && bench.ended < 2) steps.push("beat");
    for (const stall of [0, 1] as const) {
      if (bench.paths.has(stall)) steps.push(`answer ${stall}`);
      const sampler = bench.samplers[stall];
      if (sampler && !sampler.taken) steps.push(`take ${stall}`);
      if (sampler?.taken && !sampler.finished) steps.push(`end ${stall}`);
    }
    return steps;
  }

  function play(bench: Bench, told: Told, step: Step): void {
    const [what, which] = step.split(" ");
    const place = Number(which);
    const sampler = bench.samplers[place];
    if (what === "time") {
      vi.advanceTimersByTime(2_050);
      told.sinceBeat += 1;
      for (let stall = 0; stall < bench.ended; stall += 1) told.waitedAfter.add(stall);
    } else if (what === "beat") {
      bench.beat();
      told.sinceBeat = 0;
    } else if (what === "answer") {
      bench.answer(place);
      told.answered.add(place);
    } else if (sampler && what === "take") bench.take(sampler);
    else if (sampler) bench.finish(sampler);
  }

  // Rule: whatever order a long stall's native sample, its call path and its
  // end come in, and wherever the app is then killed, the stall has one line
  // and is counted once, and both hold its own sample once that is read,
  // unless the stall ended before its last stack was taken.
  it("stays with its own stall, counted once, in every order of eight events and a kill", () => {
    const STEPS = 8;
    const kept = new Set<string>();
    const walk = (path: Step[]): void => {
      vi.clearAllTimers();
      const files = new Map<string, string>();
      const bench = new Bench(files);
      bench.beat();
      const told: Told = { sinceBeat: 0, answered: new Set(), waitedAfter: new Set() };
      const asked: boolean[] = [];
      for (const step of path) {
        play(bench, told, step);
        asked[bench.ended] ||= bench.paths.has(bench.ended) || told.answered.has(bench.ended);
      }
      const following = path.length < STEPS ? next(bench, told, path.at(-1)) : [];

      // The process is killed here, and the next one recovers what it left.
      vi.clearAllTimers();
      const recovering = new Bench(files);
      const lines = recovering.lines();
      const counted = [...bench.posted, ...recovering.posted].flatMap((message) => {
        const line = freezeIncidentSchema.safeParse(message);
        return line.success ? [line.data] : [];
      });
      const joined = bench.posted.flatMap((message) =>
        message && typeof message === "object" && "sampled" in message
          ? [freezeIncidentSchema.parse(message.sampled)]
          : [],
      );
      const stalls = bench.ended + (told.sinceBeat > 0 ? 1 : 0);
      const order = path.join(", ");
      expect(lines, order).toHaveLength(stalls);
      for (const [stall, line] of lines.entries()) {
        const complete =
          stall < bench.ended &&
          (!asked[stall] || told.answered.has(stall) || told.waitedAfter.has(stall));
        expect(line.status, order).toBe(complete ? "completed" : "interrupted");
        const mine = counted.filter((one) => one.incidentId === line.incidentId);
        expect(mine, order).toHaveLength(1);
        const place = bench.samplers.findIndex((sampler) => sampler.stall === stall);
        const sampler = bench.samplers[place];
        const name =
          sampler?.finished && sampler.taken === "inside" ? [IN_WAIT, IN_WORK][place] : undefined;
        expect(line.native?.frames[0]?.name, order).toBe(name);
        const heard = [...mine, ...joined.filter((one) => one.incidentId === line.incidentId)];
        expect(heard.at(-1)?.native?.frames[0]?.name, order).toBe(name);
        if (name) kept.add(name);
      }
      for (const step of following) walk([...path, step]);
    };
    walk(["time"]);
    // The orders reach far enough that each of the two stalls kept a sample in some of them.
    expect(kept).toEqual(new Set([IN_WAIT, IN_WORK]));
  });
});
