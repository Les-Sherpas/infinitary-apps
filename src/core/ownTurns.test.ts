import { afterEach, describe, expect, it } from "vitest";
import { runOnOwnTurn, takeOwnTurn } from "./ownTurns";

/**
 * Turns of their own (src/core/ownTurns.ts), on the real event loop: the
 * freeze recorder's heartbeat is a 10 ms interval (`docs/freeze-recorder.md`),
 * so each 30 ms piece here is a stretch a beat must close.
 */
const busy = (ms: number) => {
  const end = performance.now() + ms;
  while (performance.now() < end);
};

describe("turns of their own", () => {
  let beat: ReturnType<typeof setInterval> | undefined;
  afterEach(() => clearInterval(beat));

  it("holds apart pieces whose waits a busy computer made late together, and the late work before them", async () => {
    const ran: string[] = [];
    beat = setInterval(() => ran.push("beat"), 10);
    const piece = (name: string) => () => {
      ran.push(name);
      busy(30);
    };
    await new Promise<void>((ended) => {
      setTimeout(() => runOnOwnTurn(piece("answers")), 2);
      setTimeout(() => {
        runOnOwnTurn(piece("pass"));
        runOnOwnTurn(() => ended());
      }, 3);
      setTimeout(piece("board"), 4);
      busy(30);
    });
    expect(ran.slice(ran.indexOf("board"))).toEqual([
      "board",
      "beat",
      "answers",
      "beat",
      "pass",
      "beat",
    ]);
  });

  it("leaves out a piece called off before its turn, and still runs the ones behind it", async () => {
    const ran: string[] = [];
    runOnOwnTurn(() => ran.push("first"));
    const callOff = runOnOwnTurn(() => ran.push("called off"));
    runOnOwnTurn(() => ran.push("behind"));
    callOff();
    await takeOwnTurn();
    expect(ran).toEqual(["first", "behind"]);
  });
});
