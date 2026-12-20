import type { CardMessage } from "@shared/cards";
import type { FmEvent } from "@shared/events";
import type { TaskActivityRow } from "@shared/tasks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COALESCE_MS, type ReadApi, ReadExecutor } from "../plugins/reads/executor";
import {
  CALL_LANDS_MS,
  replyDoing,
  replyDoingApi,
  replyDoingReads,
  replyDoingTask,
} from "./useReplyDoing";

// INF-990 friction 3: replies asking INF-799's and INF-887's crewmates for
// code changes went 41 and 26 minutes with no sign of work. The thread's
// working row names what the crewmate does on the reply; the rows and
// words are INF-799's own (its reply at 7:27 PM, about 40 commands after).
const asked = new Date("2026-10-22T19:27:02-07:00").getTime();
const reply: CardMessage = {
  id: 7,
  cardId: "card-c7c984b8-1",
  who: "captain",
  text: "rename review to audit, research to deep research, and run the Haiku 5.5 evaluations",
  at: asked,
};
const brief: TaskActivityRow = {
  id: 1,
  at: asked - 3_600_000,
  kind: "progress",
  text: "Brief: rename the review and research modes.",
  actions: [{ at: asked - 600_000, text: "Ran pnpm typecheck" }],
};
const steer: TaskActivityRow = { id: 2, at: asked, kind: "steered", text: reply.text };

describe("what the crewmate is doing on the captain's reply", () => {
  it("names its newest action since the captain's reply", () => {
    const working = {
      ...steer,
      actions: [{ at: asked + 120_000, text: "Rename review to audit in the mode list" }],
    };
    expect(replyDoing({ activityLog: [brief, working] }, [reply])).toBe(
      "Rename review to audit in the mode list",
    );
  });

  it("names nothing before its first doing since the reply, so an older one never stands as work on it", () => {
    expect(replyDoing({ activityLog: [brief, steer] }, [reply])).toBeUndefined();
  });

  it("names nothing on a thread the captain has not written in, or before the record is read", () => {
    expect(replyDoing({ activityLog: [brief] }, [])).toBeUndefined();
    expect(replyDoing(undefined, [reply])).toBeUndefined();
  });
});

// docs/card-threads.md: the thread reads the Now line off the record only on
// a crewmate's card the captain replied under, while that turn runs, and the
// read re-reads on each of the crewmate's calls. An alpha's stall record had
// it re-reading a 4 MB record on every board push, card push and other
// task's turn end, about once a second, each read a stall on the home. The
// events are that home's during one reply's ten-second turn, in which the
// crewmate ran one command while another crewmate reported.
describe("the working row's read of the crewmate's record", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const crewmate = "328041f8";
  const other = "1fe76c24";

  function home() {
    const events = new Set<(event: FmEvent) => void>();
    const pushes = new Map<string, Set<(payload: unknown) => void>>();
    const read = vi.fn(async () => ({ activityLog: [], said: null }));
    const api: ReadApi = {
      read,
      onEvent: (listener) => {
        events.add(listener);
        return () => events.delete(listener);
      },
      onPush: (channel, listener) => {
        const set = pushes.get(channel) ?? new Set();
        pushes.set(channel, set);
        set.add(listener);
        return () => set.delete(listener);
      },
    };
    return {
      read,
      subscribe: () =>
        new ReadExecutor(
          replyDoingApi(api),
          replyDoingReads as unknown as ConstructorParameters<typeof ReadExecutor>[1],
        ).subscribe("tasks.detail", { id: crewmate }, { onValue: () => {}, onError: () => {} }),
      emit: (event: FmEvent) => {
        for (const listener of events) listener(event);
      },
      push: (channel: string) => {
        for (const listener of pushes.get(channel) ?? []) listener(undefined);
      },
    };
  }

  it("reads the record again on its own crewmate's calls, never on a board or card push or another task's turn", async () => {
    const { read, subscribe, emit, push } = home();
    const stop = subscribe();
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);

    push("inf:tasks:delta");
    push("inf:tasks");
    push("inf:cards");
    emit({ type: "turn_end", taskId: other, usage: { input: 18, output: 3_190 } });
    emit({
      type: "task_event",
      taskId: other,
      key: "INF-15804",
      kind: "report",
      text: "I rebased the fallback removal onto main, which had moved 35 commits; the rebase was clean",
      at: 1_797_717_906_780,
      feed: true,
    });
    await vi.advanceTimersByTimeAsync(COALESCE_MS * 2);
    expect(read).toHaveBeenCalledTimes(1);

    emit({ type: "tool_start", taskId: crewmate, callId: "call_1", toolName: "bash" });
    await vi.advanceTimersByTimeAsync(COALESCE_MS * 2);
    expect(read).toHaveBeenCalledTimes(2);
    emit({
      type: "tool_end",
      taskId: crewmate,
      callId: "call_1",
      toolName: "bash",
      isError: false,
    });
    await vi.advanceTimersByTimeAsync(COALESCE_MS * 2);
    expect(read).toHaveBeenCalledTimes(3);
    emit({ type: "turn_end", taskId: crewmate, usage: { input: 909, output: 315 } });
    await vi.advanceTimersByTimeAsync(COALESCE_MS * 2);
    expect(read).toHaveBeenCalledTimes(4);
    stop();
  });

  // A Claude crewmate's call can reach the home before its transcript holds
  // it (`RecordCopy.growing`), so the read on its start can miss it; without
  // a later read the row would name the previous doing while a long command
  // runs.
  it("reads a call that is still running once more a second after it started", async () => {
    const { read, subscribe, emit } = home();
    const stop = subscribe();
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);

    const tests = "toolu_01Hq8mXc4VbN2rTzKf7LpDsW";
    emit({ type: "tool_start", taskId: crewmate, callId: tests, toolName: "Bash" });
    await vi.advanceTimersByTimeAsync(COALESCE_MS * 2);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(CALL_LANDS_MS);
    expect(read).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(CALL_LANDS_MS * 5);
    expect(read).toHaveBeenCalledTimes(3);
    emit({ type: "tool_end", taskId: crewmate, callId: tests, toolName: "Bash", isError: false });
    await vi.advanceTimersByTimeAsync(COALESCE_MS * 2);
    expect(read).toHaveBeenCalledTimes(4);

    const look = "toolu_01Ar5wYk9QeJ3nUc6TgB8xMv";
    emit({ type: "tool_start", taskId: crewmate, callId: look, toolName: "Read" });
    await vi.advanceTimersByTimeAsync(COALESCE_MS * 2);
    emit({ type: "tool_end", taskId: crewmate, callId: look, toolName: "Read", isError: false });
    await vi.advanceTimersByTimeAsync(COALESCE_MS * 2);
    expect(read).toHaveBeenCalledTimes(6);
    await vi.advanceTimersByTimeAsync(CALL_LANDS_MS * 2);
    expect(read).toHaveBeenCalledTimes(6);
    stop();
  });

  it("reads only a crewmate's card the captain replied under, while its crewmate works", () => {
    const card = { author: "crewmate" as const, taskId: crewmate };
    expect(replyDoingTask(card, [reply], true)).toBe(crewmate);
    expect(replyDoingTask(card, [], true)).toBeUndefined();
    expect(replyDoingTask(card, [{ ...reply, who: "crewmate" }], true)).toBeUndefined();
    expect(replyDoingTask(card, [reply], false)).toBeUndefined();
  });
});
