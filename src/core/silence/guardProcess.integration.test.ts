import { type ChildProcess, fork } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import koffi from "koffi";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bundleGuard } from "../../../tests/helpers/guardBundle";
import { canPause, MAC_PAUSES_ITSELF, pausesOf } from "../../../tests/helpers/pausedProcess";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { silenceTimesAt } from "./rule";
import { serverProcess } from "./serverProcess";

/**
 * INF-17278's approved plan, builder's spec 2, on this system's own pause,
 * processor time and kill: a server paused by the system "is woken by a
 * guard outside its process", one that stays paused is ended once, and "a
 * stuck main thread and a busy one must never be restarted". The guard and
 * the server are real programs; the guard counts twenty times as fast.
 */

// Each case waits out the guard's five minutes, which take fifteen seconds here.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const SPEED = 20;
const TIMES = silenceTimesAt(SPEED);
/** Past the end of a paused server by half as long again. */
const PAST_THE_END = 1.5 * TIMES.endAfter;
const POSIX = process.platform !== "win32";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let built: { guard: string; server: string };
beforeAll(async () => {
  built = await bundleGuard();
});

const servers: ChildProcess[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.kill("SIGKILL");
});

async function guarded(dataDir = scratchDir("infinitary-guarded-")) {
  const child = fork(built.server, [built.guard, dataDir, String(SPEED), new Date().toISOString()]);
  servers.push(child);
  const lines: { outcome: string; silentMs: number }[] = [];
  child.on("message", (message: { outcome?: string; silentMs?: number }) => {
    if (message.outcome) lines.push(message as (typeof lines)[number]);
  });
  await once(child, "message");
  // Its guard sees it run before anything goes wrong.
  await sleep(6 * TIMES.beat);
  const pid = child.pid ?? -1;
  const note = join(dataDir, "guard.log");
  return {
    child,
    pid,
    dataDir,
    lines,
    noted: () => (existsSync(note) ? readFileSync(note, "utf8") : ""),
    running: () => child.exitCode === null && child.signalCode === null,
    answers: async () => {
      child.send("7 * 6");
      for (;;) {
        const [message] = await once(child, "message");
        if (message.answer === 42) return true;
      }
    },
  };
}

describe.runIf(canPause())("a server the system pauses", () => {
  it("is woken in the same process and says how long it was silent", async () => {
    const server = await guarded();
    const { once: pause } = pausesOf(server.pid);
    if (pause) pause();
    else server.child.send(MAC_PAUSES_ITSELF);
    await expect.poll(() => server.lines, { timeout: 60_000 }).toHaveLength(1);
    expect(server.lines[0]?.outcome).toBe("woken");
    expect(server.lines[0]?.silentMs).toBeGreaterThanOrEqual(TIMES.wakeAfter);
    expect(await server.answers()).toBe(true);
    expect(server.running()).toBe(true);
  });

  it("is ended once when no wake brings it back, and the next one within the hour is not", async () => {
    const first = await guarded();
    pausesOf(first.pid).held();
    await expect.poll(first.running, { timeout: 90_000 }).toBe(false);
    if (POSIX) expect(first.child.signalCode).toBe("SIGKILL");
    expect(first.noted().match(/is woken/g)?.length).toBeGreaterThanOrEqual(3);

    const next = await guarded(first.dataDir);
    await expect.poll(() => next.lines).toMatchObject([{ outcome: "restarted" }]);
    const pauses = pausesOf(next.pid);
    pauses.held();
    await sleep(PAST_THE_END);
    expect(next.running()).toBe(true);
    pauses.letGo();
    expect(await next.answers()).toBe(true);
  });
});

/** What a server that runs but does not answer is doing, longer than a paused one would last. */
const NOT_ANSWERING = {
  "a main thread stuck in a wait": `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${PAST_THE_END})`,
  "a busy main thread": `{ const until = Date.now() + ${PAST_THE_END}; while (Date.now() < until); }`,
};
it.each(Object.entries(NOT_ANSWERING))("never ends a server with %s", async (_what, source) => {
  const server = await guarded();
  server.child.send(source);
  await sleep(PAST_THE_END);
  expect(await server.answers()).toBe(true);
  expect(server.noted()).not.toMatch(/is ended/);
});

it.runIf(POSIX)("leaves a server a person stopped with a signal stopped", async () => {
  const server = await guarded();
  server.child.kill("SIGSTOP");
  await sleep(PAST_THE_END);
  expect(server.noted()).toBe("");
  expect(await (await serverProcess(server.pid))?.read()).toMatchObject({ held: true });
  server.child.kill("SIGCONT");
  expect(await server.answers()).toBe(true);
});

it.runIf(!POSIX)("reads a program a debugger holds as held", async () => {
  const server = await guarded();
  const kernel32 = koffi.load("kernel32.dll");
  const attach = kernel32.func("int32_t __stdcall DebugActiveProcess(uint32_t pid)");
  const detach = kernel32.func("int32_t __stdcall DebugActiveProcessStop(uint32_t pid)");
  const reader = await serverProcess(server.pid);
  expect(await reader?.read()).toMatchObject({ held: false });
  expect(attach(server.pid)).not.toBe(0);
  expect(await reader?.read()).toMatchObject({ held: true });
  detach(server.pid);
});

it("counts no server for the one it began with once that one ended", async () => {
  const server = await guarded();
  const reader = await serverProcess(server.pid);
  server.child.kill("SIGKILL");
  await once(server.child, "exit");
  expect(await reader?.read()).toBe("gone");
  expect(await reader?.kill()).toBe(false);
});
