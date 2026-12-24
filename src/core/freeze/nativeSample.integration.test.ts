import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { readFreezes } from "../../../tests/helpers/freezeRecord";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { FreezeRecorder } from "./freezeRecorder";
import { armWatchdog } from "./watchdog";

let recorder: FreezeRecorder | undefined;
afterEach(async () => {
  await recorder?.stop();
  recorder = undefined;
});

// INF-16244: "When a core main-thread stall passes a few seconds with no
// JavaScript frame captured, the freeze recorder keeps a native stack sample
// of the main thread beside the stall, so a wait outside JavaScript names its
// native frames." The main thread waits on a program that ends only once the
// record holds the sample, so the sample is written while the stall goes on:
// an app that never recovers still leaves it behind.
it.runIf(process.platform === "darwin")(
  "names the native wait a stuck main thread is in, while it is still stuck",
  async () => {
    const recordPath = join(scratchDir("infinitary-freeze-native-"), "freezes.jsonl");
    await armWatchdog();
    await new Promise<void>((ended) => {
      recorder = new FreezeRecorder({
        recordPath,
        childEnv: hostEnv(),
        onFreeze: (line) => {
          if ("wallMs" in line && line.native) ended();
        },
      });
      recorder.start();
      // Atomics.wait would not do: V8 answers for its JavaScript while it waits.
      execFileSync(
        "/bin/sh",
        ["-c", 'until grep -q \'"native":\' "$1"; do sleep 0.1; done', "sh", recordPath],
        { env: hostEnv(), stdio: "ignore", timeout: 80_000 },
      );
    });

    const native = readFreezes(recordPath).find((line) => line.native)?.native;
    expect(native?.frames[0]).toMatchObject({
      name: "kevent",
      library: "libsystem_kernel.dylib",
      samples: native?.samples,
    });
    // What the main thread waits for: a program it started and waits on.
    expect(native?.frames.map((frame) => frame.name).join("\n")).toContain(
      "node::SyncProcessRunner::Spawn(",
    );
    // The main thread's stack begins in the loader; every other thread's begins in pthread.
    expect(native?.frames.at(-1)).toMatchObject({ name: "start", library: "dyld" });
  },
  90_000,
);
