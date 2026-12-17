/**
 * INF-14726: a follower pass hands its completions on only once the
 * database thread keeps them, so a work computer's turn end waits for the
 * follower (docs/helper.md, docs/tool-repetition.md). The rule: `caughtUp`
 * settles only once a pass begun after it was asked has finished, and every
 * wait settles once the passes finish, however the session's events, the
 * waits and the passes' ends interleave.
 *
 * A bounded check over every order of up to `BOUND` steps, each a session
 * event, a wait asked or the running pass finishing. Each pass here ends at
 * its record refresh, the first thing a pass awaits, which the check holds
 * until a step finishes it.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeSession } from "../../../tests/helpers/fakeSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { followCompletions } from "./followCompletions";

const BOUND = 6;
type Step = "event" | "ask" | "finish";

function* orders(prefix: Step[] = []): Generator<Step[]> {
  yield prefix;
  if (prefix.length === BOUND) return;
  for (const step of ["event", "ask", "finish"] as const) yield* orders([...prefix, step]);
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("waiting for the completion follower", () => {
  it("settles a wait only once a pass begun after it finished, and every wait once the passes finish", async () => {
    const dir = scratchDir("infinitary-follow-caught-up-");
    const record = join(dir, "5b0c7a52-3d4e-4f60-8a71-92b3c4d5e6f7.jsonl");
    writeFileSync(record, "");
    let checked = 0;
    for (const order of orders()) {
      let step = 0;
      const passes: { startedAt: number; finished: boolean; finish: () => void }[] = [];
      const running = () => passes.filter((pass) => !pass.finished);
      const session = fakeSession({ recordPath: record });
      let opened = false;
      function recordPath(): string | undefined;
      function recordPath(options: {
        refresh?: boolean;
      }): string | undefined | Promise<string | undefined>;
      function recordPath(_options?: {
        refresh?: boolean;
      }): string | undefined | Promise<string | undefined> {
        // The follower's own open reads the path once before following.
        if (!opened) {
          opened = true;
          return record;
        }
        return new Promise((resolve) => {
          const pass = {
            startedAt: step,
            finished: false,
            finish: () => {
              pass.finished = true;
              resolve(undefined);
            },
          };
          passes.push(pass);
        });
      }
      session.recordPath = recordPath;
      const following = await followCompletions(
        session,
        () => {},
        Date.now,
        true,
        join(dir, "c.sqlite"),
      );
      await settle();
      const asks: { at: number; finishedStarts: number[] | undefined }[] = [];
      for (const next of order) {
        step += 1;
        if (next === "event")
          session.emit({
            type: "tool_end",
            taskId: "task",
            callId: "toolu_01Read",
            toolName: "Read",
            isError: false,
          });
        else if (next === "ask") {
          const ask: (typeof asks)[number] = { at: step, finishedStarts: undefined };
          asks.push(ask);
          void following.caughtUp().then(() => {
            ask.finishedStarts = passes
              .filter((pass) => pass.finished)
              .map((pass) => pass.startedAt);
          });
        } else running()[0]?.finish();
        await settle();
      }
      while (running().length) {
        step += 1;
        running()[0]?.finish();
        await settle();
      }
      const named = order.join(" > ") || "(none)";
      for (const ask of asks) {
        expect(ask.finishedStarts, `wait at step ${ask.at} of ${named}`).toBeDefined();
        expect(
          Math.max(-1, ...(ask.finishedStarts ?? [])),
          `wait at step ${ask.at} of ${named}`,
        ).toBeGreaterThanOrEqual(ask.at);
      }
      // Stopping runs one last pass, which this order's steps never finish.
      const stopping = following();
      await settle();
      for (const pass of running()) pass.finish();
      await stopping;
      checked += 1;
    }
    expect(checked).toBe((3 ** (BOUND + 1) - 1) / 2);
  });
});
