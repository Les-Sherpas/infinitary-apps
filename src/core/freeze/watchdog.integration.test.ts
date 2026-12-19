import { Session } from "node:inspector/promises";
import { expect, it } from "vitest";
import { armWatchdog, takeWatchdog } from "./watchdog";

/**
 * Read in the worker once its script has run, on the turn after an immediate,
 * so a look that reaches it mid-script cannot miss a timer the script sets
 * after that point.
 */
const READ_RESOURCES =
  "new Promise((resolve) => setImmediate(resolve)).then(() => process.getActiveResourcesInfo())";

/**
 * What keeps the one worker thread this test started alive, read inside it
 * through the inspector: a timer reads as "Timeout", and the port it hears
 * the main thread on as "MessagePort".
 */
async function workerResources(): Promise<unknown> {
  const session = new Session();
  session.connect();
  try {
    const workers: string[] = [];
    session.on("NodeWorker.attachedToWorker", ({ params }) => workers.push(params.sessionId));
    await session.post("NodeWorker.enable", { waitForDebuggerOnStart: false });
    expect(workers).toHaveLength(1);
    const [sessionId] = workers;
    const answer = new Promise<unknown>((resolve) => {
      session.on("NodeWorker.receivedMessageFromWorker", ({ params }) => {
        if (params.sessionId !== sessionId) return;
        const message = JSON.parse(params.message) as {
          id?: number;
          result?: { result?: { value?: unknown } };
        };
        if (message.id === 1) resolve(message.result?.result?.value);
      });
    });
    await session.post("NodeWorker.sendMessageToWorker", {
      sessionId: sessionId ?? "",
      message: JSON.stringify({
        id: 1,
        method: "Runtime.evaluate",
        params: { expression: READ_RESOURCES, awaitPromise: true, returnByValue: true },
      }),
    });
    return await answer;
  } finally {
    session.disconnect();
  }
}

// INF-15562: an armed watchdog no recorder has taken does not poll. An
// alpha's window armed one it never handed to a recorder, and its look every
// 20 ms woke the window about 90 times a second at rest.
it("holds no timer while no recorder has taken it, waiting only for its record", async () => {
  armWatchdog();
  try {
    expect(await workerResources()).toEqual(["MessagePort"]);
  } finally {
    await takeWatchdog()?.terminate();
  }
});
