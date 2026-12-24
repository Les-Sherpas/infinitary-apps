import { PassThrough } from "node:stream";
import type { HostBrowserOpen, HostPageEvents } from "@core/host";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskGrants } from "../pageProtocol";
import { CdpPipe } from "./cdpPipe";
import { driveChromePage } from "./chromePage";

/**
 * Pointer input waits for what is under it to draw. Intent: on a busy hosted
 * Mac, a press on a button in a frame from another site was lost, and its
 * file never came: Chrome drops a pointer event that reaches a document
 * before its first frame, and still answers it. The page draws before such a
 * frame does. The rule: a press goes out only once the page and every frame
 * under the pointer have drawn, and never waits for a frame elsewhere, which
 * Chrome may not draw at all.
 *
 * The page runs over the real pipe, against a stand-in of Chrome that holds
 * each document's drawing until the test lets it draw.
 */

const PAGE = "page";
type Placed = { under: string; box: [number, number, number, number]; target: number };
/** Each frame's place in the document it is under: a middle frame, one inside it, and one beside. */
const FRAMES: Record<string, Placed> = {
  middle: { under: PAGE, box: [0, 0, 400, 300], target: 11 },
  inner: { under: "middle", box: [0, 100, 400, 100], target: 12 },
  beside: { under: PAGE, box: [500, 0, 100, 100], target: 13 },
};

beforeEach(() => {
  // The wait for a drawing gives up after a second; no wall time passes here.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const quad = ([x, y, width, height]: Placed["box"]): number[] => [
  x,
  y,
  x + width,
  y,
  x + width,
  y + height,
  x,
  y + height,
];

/** Lets every message between the page and its Chrome arrive. */
async function quiet(): Promise<void> {
  for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

async function framedPage() {
  const toChrome = new PassThrough();
  const fromChrome = new PassThrough();
  const pipe = new CdpPipe(toChrome, fromChrome);
  const pressed: string[] = [];
  const drawing = new Map<string, () => void>();
  const tell = (message: object) => fromChrome.write(`${JSON.stringify(message)}\0`);
  toChrome.on("data", (chunk: Buffer) => {
    for (const text of chunk.toString("utf8").split("\0").filter(Boolean)) {
      const { id, method, params, sessionId } = JSON.parse(text) as {
        id: number;
        method: string;
        params: Record<string, unknown>;
        sessionId: string;
      };
      if (method === "Input.dispatchMouseEvent") pressed.push(String(params.type));
      if (String(params.expression).includes("requestAnimationFrame")) {
        drawing.set(sessionId, () => tell({ id, result: {} }));
        continue;
      }
      const owner = FRAMES[String(params.frameId)];
      const boxed = Object.values(FRAMES).find((frame) => frame.target === params.backendNodeId);
      tell({
        id,
        result: {
          ...(owner ? { backendNodeId: owner.target } : {}),
          ...(boxed ? { model: { content: quad(boxed.box) } } : {}),
        },
      });
    }
  });
  const driven = await driveChromePage({
    pipe,
    sessionId: PAGE,
    targetId: "T",
    events: new Proxy({} as HostPageEvents, { get: () => () => undefined }),
    open: { onRefused: () => undefined, allow: () => true } as unknown as HostBrowserOpen,
    viewport: { width: 800, height: 600 },
    cookies: {} as never,
    clipboard: { readText: () => "", keep: () => undefined, clear: () => {}, empty: () => true },
    grants: new AskGrants(),
    pictureFromStream: false,
    showWindow: async () => undefined,
    claims: () => false,
    close: () => undefined,
  });
  pipe.on((method, params, sessionId) => {
    if (sessionId) driven.message(method, params, sessionId);
  });
  for (const [frame, { under }] of Object.entries(FRAMES)) {
    tell({
      method: "Target.attachedToTarget",
      params: { sessionId: frame, targetInfo: { type: "iframe", targetId: frame } },
      sessionId: under,
    });
    await quiet();
  }
  return { page: driven.page, pressed, drawing };
}

function orders(names: string[]): string[][] {
  if (names.length < 2) return [names];
  return names.flatMap((name) =>
    orders(names.filter((other) => other !== name)).map((rest) => [name, ...rest]),
  );
}

describe("a press in Google Chrome", () => {
  it.each([
    { where: "on the page alone", point: { x: 450, y: 400 }, under: [PAGE] },
    { where: "in a frame", point: { x: 200, y: 50 }, under: [PAGE, "middle"] },
    {
      where: "in a frame inside a frame",
      point: { x: 200, y: 150 },
      under: [PAGE, "middle", "inner"],
    },
  ])("goes out $where once all under it drew, in every order", async ({ point, under }) => {
    for (const order of orders(under)) {
      const { page, pressed, drawing } = await framedPage();
      const click = page.click(point);
      await quiet();
      expect([...drawing.keys()].sort()).toEqual([...under].sort());
      for (const document of order) {
        expect(pressed).toEqual([]);
        drawing.get(document)?.();
        await quiet();
      }
      await click;
      expect(pressed).toEqual(["mouseMoved", "mousePressed", "mouseReleased"]);
    }
  });
});
