import type { HostBrowserInput, HostBrowserInputAnswer, HostPageEvents } from "@core/host";
import { describe, expect, it } from "vitest";
import {
  AskGrants,
  type ProtocolPage,
  protocolCommands,
  protocolMessage,
  protocolState,
} from "./pageProtocol";

/**
 * The task browser's right click (docs/task-browser.md, "Copy"): a right
 * click the page leaves to the browser answers `menu`, and the view opens the
 * window's own Copy, Paste and Select All. The captain's words: "currently i
 * can't copy some text from within a task browser to my desktop"; INF-7386
 * found a right click showed no menu, INF-8565 found the menu missing on
 * Linux once the page's report of the right click came after the release's
 * answer, and INF-13300 found the same race inside a frame from another site.
 *
 * The rule, checked in every order the engine may run and deliver things in:
 * a right click's release answers `menu` exactly when the document under the
 * pointer left that click's menu to the browser. The engine is a stand-in that keeps only what
 * Chromium keeps: the page runs inputs in the order they came and protocol
 * commands in the order they came, in any interleaving of the two; what the
 * page tells and answers on its protocol channel arrives in the order the page
 * sent it; and an input's answer, which the browser sends once the page ran
 * that input, arrives in input order, anywhere among the channel's messages.
 * A probe of Electron's engine under load saw both of the orders the old
 * answer missed the menu in: a command sent beside the right click answered
 * before the page's report of it, and both of the click's input answers
 * ahead of that report.
 *
 * A frame from another site runs in a process of its own, attached through
 * a session of its own (`PageFrames`): the page's input reaches it when the
 * click lands in it, and it runs its own commands and tells and answers on
 * its own channel, in no order with the page's.
 *
 * Two of the engine's moves commute when neither is the host's to hear
 * before the other: a run and a delivery, or runs in two documents. The walk
 * tries such a pair in one order only (a sleep set), and every order of the
 * host's deliveries and of each document's runs, so it reaches every order
 * of what the host hears without walking each interleaving that gives it.
 */

type Sent = { method: string; params: Record<string, unknown>; answer: () => void };

/** The page's own document, or a frame from another site on it. */
type Doc = "page" | "frame";

const FRAME_SESSION = "frame-session";

/**
 * One move the engine can make next: a document runs an input or a command,
 * or the host hears a channel's next message or an input's answer. `kind`
 * names the queue whose head it takes, so a move kept asleep is the same
 * move for as long as that head stays.
 */
type Move = { name: string; kind: string; doc?: Doc; delivers: boolean; make: () => void };

/** Whether making `a` and `b` in either order leaves the engine and the host the same. */
function commute(a: Pick<Move, "doc" | "delivers">, b: Pick<Move, "doc" | "delivers">): boolean {
  if (a.delivers && b.delivers) return false;
  if (!a.delivers && !b.delivers) return a.doc !== b.doc;
  return true;
}

/** Where the page fires `contextmenu`: at the press on Linux and the Mac, at the release on Windows. */
type MenuAt = "mousePressed" | "mouseReleased";

type Scenario = {
  menuAt: MenuAt;
  /** For each right click in turn, whether the document it lands in leaves its menu to the browser. */
  leaves: boolean[];
  /**
   * For each right click in turn, the document it lands in. With it, the page
   * holds a frame from another site from the start; without it, no frame,
   * and every click lands on the page.
   */
  at?: Doc[];
};

type Run = {
  /** Each right click's release answer, or none when it never answered. */
  answers: (HostBrowserInputAnswer | undefined)[];
  /** How many moves the walk could take at each step, those asleep left out. */
  widths: number[];
  /** Every move left was asleep: an order the walk already reached another way, cut short. */
  asleep: boolean;
  /** The moves the engine made, which a wrong answer names. */
  steps: string[];
};

const right = (type: "down" | "up"): HostBrowserInput => ({
  kind: "pointer",
  type,
  x: 200,
  y: 85,
  button: "right",
  clickCount: 1,
  modifiers: 0,
});

/**
 * Every promise chain the last move started runs to its next wait on the
 * engine. The input waits on the engine only through promises, so turns of
 * the microtask queue reach that wait, far sooner than a turn of the event
 * loop at every step: the turns stop once `progress` held still for 20.
 */
async function settle(progress: () => number): Promise<void> {
  let last = progress();
  for (let still = 0; still < 20; ) {
    await Promise.resolve();
    const now = progress();
    still = now === last ? still + 1 : 0;
    last = now;
  }
}

/**
 * The captain's right clicks, one after another as a person makes them,
 * the next once the last one's release answered, with the engine making the
 * move `choices` names at each step, and its first move past them.
 */
async function run(scenario: Scenario, choices: number[]): Promise<Run> {
  const inputs: Sent[] = [];
  const docs: Doc[] = scenario.at ? ["page", "frame"] : ["page"];
  const sessionOf = (doc: Doc): string | undefined => (doc === "frame" ? FRAME_SESSION : undefined);
  const docOf = (sessionId: string | undefined): Doc | undefined =>
    sessionId === undefined ? "page" : sessionId === FRAME_SESSION ? "frame" : undefined;
  const commands: Record<Doc, Sent[]> = { page: [], frame: [] };
  const channels: Record<Doc, { name: string; deliver: () => void }[]> = { page: [], frame: [] };
  const acks: { name: string; deliver: () => void }[] = [];
  let inputsRun = 0;
  let sends = 0;
  let answered = 0;
  // Until the clicks begin, every command answers at once, so the frame is
  // attached and prepared as the host prepares one.
  let moving = false;
  const grants = new AskGrants();
  // The captain holds the browser, so each press first lets the site write the clipboard.
  grants.holdWrites();
  const shared: ProtocolPage = {
    sendTo: <T>(method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
      new Promise<T>((resolve, reject) => {
        if (!moving) {
          resolve({} as T);
          return;
        }
        sends += 1;
        const sent = { method, params, answer: () => resolve({} as T) };
        const doc = docOf(sessionId);
        if (!doc) reject(new Error(`No session ${String(sessionId)}`));
        else if (method.startsWith("Input.") && doc === "page") inputs.push(sent);
        else commands[doc].push(sent);
      }),
    events: new Proxy({} as HostPageEvents, { get: () => () => undefined }),
    onRefused: () => undefined,
    allow: () => false,
    grants,
    alive: () => true,
    url: () => "https://notes.example/",
    clipboard: { readText: () => "", keep: () => undefined, clear: () => {}, empty: () => true },
  };
  const state = protocolState(shared, { width: 800, height: 600 });
  if (scenario.at) {
    await state.frames.onEvent(
      "Target.attachedToTarget",
      { sessionId: FRAME_SESSION, targetInfo: { type: "iframe", targetId: "frame-target" } },
      undefined,
    );
  }
  moving = true;
  const page = protocolCommands(shared, state);
  const answers: (HostBrowserInputAnswer | undefined)[] = scenario.leaves.map(() => undefined);
  void (async () => {
    for (let click = 0; click < scenario.leaves.length; click += 1) {
      void page.input(right("down"));
      answers[click] = await page.input(right("up"));
      answered += 1;
    }
  })();

  const moves = (): Move[] => {
    const found: Move[] = [];
    const input = inputs[0];
    if (input) {
      // Each right click is a press and a release, run by the document it lands in.
      const click = Math.floor(inputsRun / 2);
      const doc = scenario.at?.[click] ?? "page";
      found.push({
        name: `${doc} runs ${String(input.params.type)}`,
        kind: "input",
        doc,
        delivers: false,
        make: () => {
          inputs.shift();
          inputsRun += 1;
          if (input.params.type === scenario.menuAt && scenario.leaves[click] === true) {
            channels[doc].push({
              name: `${doc} tells menu`,
              deliver: () =>
                protocolMessage(
                  shared,
                  state,
                  "Runtime.bindingCalled",
                  { name: state.pickerBinding, payload: "menu" },
                  sessionOf(doc),
                ),
            });
          }
          acks.push({ name: `${String(input.params.type)} answered`, deliver: input.answer });
        },
      });
    }
    for (const doc of docs) {
      const command = commands[doc][0];
      if (command) {
        found.push({
          name: `${doc} runs ${command.method}`,
          kind: `${doc} command`,
          doc,
          delivers: false,
          make: () => {
            commands[doc].shift();
            channels[doc].push({ name: `${command.method} answered`, deliver: command.answer });
          },
        });
      }
    }
    for (const [queue, kind] of [
      ...docs.map((doc) => [channels[doc], `${doc} channel`] as const),
      [acks, "input answer"] as const,
    ]) {
      const head = queue[0];
      if (head) {
        found.push({
          name: `${kind}: ${head.name}`,
          kind,
          delivers: true,
          make: () => {
            queue.shift();
            head.deliver();
          },
        });
      }
    }
    return found;
  };

  const widths: number[] = [];
  const steps: string[] = [];
  // Moves an earlier order took from a state on this path, each commuting with
  // every move made since: taking one now reaches an order already walked.
  let sleeping: Move[] = [];
  for (;;) {
    await settle(() => sends + answered);
    const now = moves();
    if (now.length === 0) break;
    const awake = now.filter((move) => !sleeping.some((asleep) => asleep.kind === move.kind));
    if (awake.length === 0) return { answers, widths, steps, asleep: true };
    const choice = choices[widths.length] ?? 0;
    const move = awake[choice];
    if (!move) throw new Error("A choice past the moves the engine had");
    widths.push(awake.length);
    steps.push(move.name);
    sleeping = [...sleeping, ...awake.slice(0, choice)].filter((asleep) => commute(asleep, move));
    move.make();
  }
  return { answers, widths, steps, asleep: false };
}

/**
 * The first order of the engine's moves in which a right click answers other
 * than the document under the pointer left it, trying each choice at each
 * step in turn, and how many whole orders it tried.
 */
async function firstWrongOrder(scenario: Scenario): Promise<{ wrong?: string; orders: number }> {
  let choices: number[] = [];
  let orders = 0;
  for (;;) {
    const done = await run(scenario, choices);
    if (!done.asleep) {
      orders += 1;
      const got = done.answers.map((answer) => (answer ? answer.menu === true : "never answered"));
      if (JSON.stringify(got) !== JSON.stringify(scenario.leaves)) {
        return { wrong: `answered ${JSON.stringify(got)}: ${done.steps.join(" > ")}`, orders };
      }
    }
    const taken = done.widths.map((_, at) => choices[at] ?? 0);
    let at = taken.length - 1;
    while (at >= 0 && (taken[at] ?? 0) + 1 >= (done.widths[at] ?? 0)) at -= 1;
    if (at < 0) return { orders };
    choices = [...taken.slice(0, at), (taken[at] ?? 0) + 1];
  }
}

const SCENARIOS: Scenario[] = (["mousePressed", "mouseReleased"] as const).flatMap((menuAt) => [
  { menuAt, leaves: [true] },
  { menuAt, leaves: [false] },
  { menuAt, leaves: [true, false] },
  { menuAt, leaves: [false, true] },
  { menuAt, leaves: [true, true] },
]);

const DOCS: Doc[] = ["page", "frame"];
const BOTH = [true, false];

/** One or two right clicks, each on the page or in the frame, each left or kept. */
const IN_A_FRAME: Scenario[] = (["mousePressed", "mouseReleased"] as const).flatMap((menuAt) => [
  ...DOCS.flatMap((at) => BOTH.map((leaves) => ({ menuAt, leaves: [leaves], at: [at] }))),
  ...DOCS.flatMap((first) =>
    DOCS.flatMap((second) =>
      BOTH.flatMap((one) =>
        BOTH.map((two) => ({ menuAt, leaves: [one, two], at: [first, second] })),
      ),
    ),
  ),
]);

describe("a right click on the task browser's page", () => {
  it.each(SCENARIOS)(
    "answers menu exactly when the page left it, fired at $menuAt, for clicks the page leaves $leaves, in every order",
    async (scenario) => {
      const { wrong, orders } = await firstWrongOrder(scenario);
      expect(wrong).toBeUndefined();
      // More than the one order a quiet engine takes, so the check reached the orders a busy one takes.
      expect(orders).toBeGreaterThan(1);
    },
  );
});

describe("a right click on a page holding a frame from another site", () => {
  it.each(IN_A_FRAME)(
    "answers menu exactly when the document under the pointer left it, fired at $menuAt, for clicks in $at left $leaves, in every order",
    async (scenario) => {
      const { wrong, orders } = await firstWrongOrder(scenario);
      expect(wrong).toBeUndefined();
      expect(orders).toBeGreaterThan(1);
    },
  );
});
