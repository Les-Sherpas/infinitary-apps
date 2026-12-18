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
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fakeSession } from "../../../tests/helpers/fakeSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { sqliteThread } from "../storage/sqliteThread";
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

/**
 * INF-14958's review: a work computer's session host closes its sessions,
 * writes a stopped turn's end and closes its outboxes after the follower's
 * stop, and the stop ends in the journal's last write, which a full disk
 * or a restarted database thread can refuse. The stop and the wait still
 * settle, since the journal hands the facts that write left on again when
 * it next opens (docs/tool-repetition.md).
 */
describe("stopping the completion follower", () => {
  /** A Read the Claude client wrote, its call and its result. */
  const read = (callId: string, file: string, at: string) =>
    `${JSON.stringify({
      type: "assistant",
      uuid: `a-${callId}`,
      timestamp: `${at}.000Z`,
      message: {
        role: "assistant",
        content: [{ type: "tool_use", id: callId, name: "Read", input: { file_path: file } }],
      },
    })}\n${JSON.stringify({
      type: "user",
      uuid: `r-${callId}`,
      timestamp: `${at}.500Z`,
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: callId,
            content: "export function Footer() { return <footer>12 rivets</footer>; }",
            is_error: false,
          },
        ],
      },
    })}\n`;

  it("settles its stop when the journal's last write is refused", async () => {
    const dir = scratchDir("infinitary-follow-close-refused-");
    const record = join(dir, "5b0c7a52-3d4e-4f60-8a71-92b3c4d5e6f7.jsonl");
    writeFileSync(record, "");
    const session = fakeSession({ recordPath: record });
    const handed: string[] = [];
    const following = await followCompletions(
      session,
      (event) => {
        if (event.type === "tool_observation" && event.fact.kind === "completed")
          handed.push(event.fact.callId);
      },
      Date.now,
      true,
      join(dir, "c.sqlite"),
    );
    appendFileSync(record, read("toolu_c1", "src/footer.tsx", "2026-11-02T17:14:00"));
    session.emit({
      type: "tool_end",
      taskId: "task",
      callId: "toolu_c1",
      toolName: "Read",
      isError: false,
    });
    await following.caughtUp();
    expect(handed).toEqual(["toolu_c1"]);
    // Lines that land as the turn is stopped, with no event after them: the
    // stop's last pass keeps and hands them on, and the close's write, which
    // acknowledges them, finds the disk full.
    appendFileSync(record, read("toolu_c2", "src/header.tsx", "2026-11-02T17:14:02"));
    const thread = sqliteThread();
    const write = thread.write.bind(thread);
    const refused = vi
      .spyOn(thread, "write")
      .mockImplementationOnce(write)
      .mockRejectedValue(new Error("database or disk is full"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(following()).resolves.toBeUndefined();
      await expect(following.caughtUp()).resolves.toBeUndefined();
      expect(handed).toEqual(["toolu_c1", "toolu_c2"]);
      expect(refused).toHaveBeenCalledTimes(2);
      expect(logged).toHaveBeenCalledWith(
        "[session] completion observation waits for recovery",
        expect.any(Error),
      );
    } finally {
      refused.mockRestore();
      logged.mockRestore();
    }
  });
});
