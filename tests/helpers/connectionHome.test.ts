/**
 * A home `connectionHome.ts` opens stops with the test that opened it, in any
 * file: the unit project's workers keep one module cache across files
 * (`isolate: false`), so a hook the helper registered as it loaded would
 * cover only the first file to load it in a worker, and a later file's
 * homes would beat on, landing their heartbeat's timer on a later test's
 * fake clock.
 */
import { describe, expect, it } from "vitest";
import type * as ConnectionHome from "./connectionHome";
import { beatOnRunningTime } from "./runningBeat";

let helper: typeof ConnectionHome;
let beating = 0;

const countedBeat = (beat: () => void, ms: number) => {
  beating++;
  const stop = beatOnRunningTime(beat, ms);
  return () => {
    beating--;
    stop();
  };
};

// Loaded here, never at the top: a hook the helper registers as it loads then
// covers this suite alone, as it would cover only an earlier file in a shared
// worker, and the suite below stands for every later file.
describe("the suite that loads the helper", async () => {
  helper = await import("./connectionHome");

  it("loads it", () => {
    expect(helper.home).toBeTypeOf("function");
  });
});

describe("a later suite", () => {
  it("opens a home whose heartbeat beats", async () => {
    const at = await helper.home({ beatEvery: countedBeat });
    // A home listens, and so beats, only once a device is paired.
    await at.join();
    await at.connection.settled();
    expect(beating).toBe(1);
  });

  it("finds that home's heartbeat stopped once its test ended", () => {
    expect(beating).toBe(0);
  });
});
