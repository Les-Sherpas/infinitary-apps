/**
 * The rule (INF-17518: "A review whose builder's computer is in reach waits
 * until the builder's conversation there is taken up again, then reads it,
 * instead of failing as out of reach"): whatever order a returning computer
 * takes up a review and its builder in, the review never ends for it, reads
 * the builder only once the builder is taken up, and is given each message
 * sent to it once.
 *
 * A bounded check on the real host (a CrewSupervisor over PlacedSessions, the
 * connection a stand-in): every order of the four things that can happen
 * while both conversations open again. Two cases below it lose the builder
 * after the review's turn already began, where no lane can hold it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { intentOf } from "../../../tests/helpers/crewHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { THERE, workComputerCrew } from "../../../tests/helpers/workComputerCrew";

const BUILDER = "builder";
const REVIEW = "review";
const HEAD = "a".repeat(40);
const FIRST = "Read the repaired shelf.";
const SECOND = "Read the label too.";

let close = async () => {};
afterEach(() => close());

/** A review that reported once, and its builder, both at rest on the work computer. */
function reviewWorld() {
  const prompts: string[] = [];
  const log: string[] = [];
  const gates = new Map<string, () => void>();
  let gated = false;
  let holdRead: Promise<void> | undefined;
  const world = workComputerCrew({
    tasks: [
      {
        id: BUILDER,
        title: "Sort the shelf",
        branch: "sort-shelf",
        outcome: "The shelf is sorted.",
      },
      {
        id: REVIEW,
        title: "Review the shelf",
        parentId: BUILDER,
        shape: { kind: "review" },
        intent: intentOf("Review the shelf"),
        outcome: "F1: one label is missing.",
      },
    ],
    open: (task) =>
      gated ? new Promise((resolve) => void gates.set(task, resolve)) : Promise.resolve(),
    answer: (channel) => {
      if (channel === "inf:working-copy:status")
        return Promise.resolve({
          present: true,
          dirty: false,
          unlandedCommits: 1,
          checkedOut: { branch: "sort-shelf", head: HEAD },
        });
      if (channel !== "inf:working-copy:revision") return undefined;
      log.push("read builder");
      return (holdRead ?? Promise.resolve()).then(() => ({
        headSha: HEAD,
        changedFiles: ["shelf.md"],
      }));
    },
    heard: (what, task, text) => {
      log.push(`${what} ${task}`);
      if (what === "prompt" && task === REVIEW) prompts.push(text ?? "");
    },
  });
  close = world.dispose;
  seedDelivery(world.h.tasks, REVIEW, { headSha: HEAD });
  /** The main thread's next turns, one conversation's step each. */
  const settle = async () => {
    for (let turn = 0; turn < 12; turn += 1) await new Promise((next) => setImmediate(next));
  };
  const waiting = () =>
    world.h.inbox
      .allFor(REVIEW)
      .map((row) => row.text)
      .join("\n");
  const times = (words: string, text: string) => text.split(words).length - 1;
  return {
    ...world,
    prompts,
    log,
    settle,
    gateOpens: () => {
      gated = true;
    },
    holdReads: (until: Promise<void> | undefined) => {
      holdRead = until;
    },
    answerOpen: async (task: string) => {
      await vi.waitFor(() => expect(gates.has(task)).toBe(true));
      gates.get(task)?.();
      gates.delete(task);
    },
    openAsked: (task: string) => vi.waitFor(() => expect(gates.has(task)).toBe(true)),
    say: (words: string) => world.supervisor.steer.steerCrewmate(REVIEW, words),
    status: () => world.h.tasks.get(REVIEW)?.status,
    /** How often the words are with the review: given to it, or waiting on its lane. */
    held: (words: string) => times(words, prompts.join("\n")) + times(words, waiting()),
    given: (words: string) => times(words, prompts.join("\n")),
  };
}
type World = ReturnType<typeof reviewWorld>;

const EVENTS = {
  "builder opened": (w: World) => w.answerOpen(BUILDER),
  "review opened": (w: World) => w.answerOpen(REVIEW),
  "inbox sweep": (w: World) => w.supervisor.watch.sweepInbox(Date.now()),
  "another message": (w: World) => w.say(SECOND),
};
type Event = keyof typeof EVENTS;

function orders<T>(items: readonly T[]): T[][] {
  if (items.length === 0) return [[]];
  return items.flatMap((item, index) =>
    orders(items.filter((_, other) => other !== index)).map((rest) => [item, ...rest]),
  );
}
const ORDERS = orders(Object.keys(EVENTS) as Event[]);

describe("a review and its builder on a computer that comes back", () => {
  it.each(ORDERS.map((order) => [order.join(", "), order] as const))(
    "waits for its builder and then reads it, each message given once: %s",
    async (_name, order) => {
      const w = reviewWorld();
      w.contact("in-reach");
      await w.placed.settled();
      await Promise.all([BUILDER, REVIEW].map((task) => w.supervisor.adoptPlaced(task)));
      w.contact("gone");
      w.restart();
      await w.say(FIRST);
      w.gateOpens();
      w.contact("in-reach");
      await Promise.all([BUILDER, REVIEW].map(w.openAsked));

      let builderOpen = false;
      for (const event of order) {
        if (event === "builder opened") builderOpen = true;
        await EVENTS[event](w);
        await w.settle();
        expect(w.status(), event).toBe("active");
        if (!builderOpen) expect(w.log, event).not.toContain("read builder");
      }
      await vi.waitFor(() => expect(w.prompts).toHaveLength(1));
      expect(w.given(FIRST)).toBe(1);
      expect(w.held(SECOND)).toBe(1);
      expect(w.log.indexOf("read builder")).toBeGreaterThan(w.log.indexOf("reopened builder"));
      expect(w.status()).toBe("active");
    },
  );

  it("waits when its builder begins opening after the review's own open was asked", async () => {
    // This Mac restarted, so no conversation is held here yet.
    const w = reviewWorld();
    w.gateOpens();
    w.contact("in-reach");
    await w.placed.settled();
    const said = w.say(FIRST);
    await w.openAsked(REVIEW);
    // The builder's computer sends its next event, which takes the builder up here.
    const event = w.placed.answer(THERE, "inf:work:events", {
      task: BUILDER,
      events: [
        { seq: 1, at: Date.now(), event: { type: "assistant_delta", taskId: BUILDER, text: "Hi" } },
      ],
    });
    await w.openAsked(BUILDER);
    await w.answerOpen(REVIEW);
    await said;
    await w.settle();
    expect(w.status()).toBe("active");
    expect(w.prompts).toEqual([]);

    await w.answerOpen(BUILDER);
    await event;
    await vi.waitFor(() => expect(w.prompts).toHaveLength(1));
    expect(w.given(FIRST)).toBe(1);
  });

  it("waits when the computer goes while its builder is read, and reads it again once back", async () => {
    const w = reviewWorld();
    w.contact("in-reach");
    await w.placed.settled();
    await Promise.all([BUILDER, REVIEW].map((task) => w.supervisor.adoptPlaced(task)));
    w.holdReads(new Promise(() => {}));
    await w.say(FIRST);
    await vi.waitFor(() => expect(w.log).toContain("read builder"));

    w.contact("gone");
    await w.settle();
    expect(w.status()).toBe("active");
    expect(w.prompts).toEqual([]);

    w.holdReads(undefined);
    w.contact("in-reach");
    await vi.waitFor(() => expect(w.prompts).toHaveLength(1));
    expect(w.given(FIRST)).toBe(1);
  });
});
