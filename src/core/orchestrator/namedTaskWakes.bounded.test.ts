/**
 * Formal verification (bounded check, INF-16227 part card-facts-wake).
 * Rule: "While a decision card is open, each status change (started, paused,
 * merged, done, dropped) of a task the card names by its exact key, recorded
 * after the card's latest revision, wakes the card's author exactly once; a
 * change before that revision, or a look after the card closed, wakes nothing,
 * whatever the order of changes, revisions, replies and closes."
 * Conditions: the host looks after every record change, as the crew watch's
 * change seam does, and once more at start (a repeated look tells nothing new).
 *
 * Every valid sequence of 1 to 5 steps over the named task's start, pause,
 * resume, drop and merge and the card's revision, reply and close runs on the
 * real `NamedTaskWakes`, `CardService`, `TaskService`, `CardStore` and
 * `InboxStore`. The expected wakes come from the rule alone: each change is
 * owed once, at the first look that finds the card open and the change newer
 * than the oracle's own record of the card's last revision.
 */
import type { Card } from "@shared/cards";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { namedTaskHarness, seedAuthorAndNamed } from "../../../tests/helpers/namedTaskHarness";

type Step = "start" | "pause" | "resume" | "drop" | "merge" | "revise" | "reply" | "close";
const STEPS: readonly Step[] = [
  "start",
  "pause",
  "resume",
  "drop",
  "merge",
  "revise",
  "reply",
  "close",
];
const BOUND = 5;

/** The named task and the card as the oracle tracks them, apart from the code under test. */
type Model = {
  task: "open" | "active" | "backlog" | "closed";
  card: "open" | "closed";
  revisedAt: number;
};

function allowed(model: Model, step: Step): boolean {
  switch (step) {
    case "start":
      return model.task === "open";
    case "pause":
      return model.task === "active";
    case "resume":
      return model.task === "backlog";
    case "drop":
    case "merge":
      return model.task !== "closed";
    case "revise":
    case "reply":
    case "close":
      return model.card === "open";
  }
}

function* sequences(model: Model, prefix: Step[]): Generator<Step[]> {
  if (prefix.length > 0) yield prefix;
  if (prefix.length === BOUND) return;
  for (const step of STEPS) {
    if (!allowed(model, step)) continue;
    yield* sequences(apply(model, step, 0), [...prefix, step]);
  }
}

function apply(model: Model, step: Step, at: number): Model {
  switch (step) {
    case "start":
      return { ...model, task: "active" };
    case "pause":
      return { ...model, task: "backlog" };
    case "resume":
      return { ...model, task: "active" };
    case "drop":
    case "merge":
      return { ...model, task: "closed" };
    case "revise":
      return { ...model, revisedAt: at };
    case "reply":
      return model;
    case "close":
      return { ...model, card: "closed" };
  }
}

const CHANGE_OF: Partial<Record<Step, string>> = {
  start: "started",
  pause: "paused",
  drop: "dropped",
  merge: "merged",
};

function run(sequence: readonly Step[]): { told: string[]; owed: string[] } {
  const h = namedTaskHarness();
  const { author, named, basis } = seedAuthorAndNamed(h.tasks);
  const body = (n: number) =>
    `<p>${named.key} starts only after ${basis.key} merges (revision ${n}).</p>`;
  const card = {
    id: "pr-2043-design-guidance",
    title: "Send the design guidance to PR #2043's contributor?",
    actions: [
      { id: "send", label: "Send it to GitHub", default: true },
      { id: "hold", label: "Hold it" },
    ],
  };
  const id = h.emit(author.id, { ...card, body: body(0) });
  let model: Model = { task: "open", card: "open", revisedAt: h.now() };
  const pending: { change: string; at: number }[] = [];
  const owed: string[] = [];
  const look = () => {
    h.look();
    if (model.card !== "open") return;
    for (const change of pending.splice(0)) {
      if (change.at > model.revisedAt) owed.push(`${change.change}@${change.at}`);
    }
  };
  let revisions = 0;
  for (const step of sequence) {
    const at = h.tick();
    switch (step) {
      case "start":
        h.tasks.starts.claimForDispatch(named.id);
        break;
      case "pause":
        h.tasks.starts.setQueued(named.id, "unqueue-task", { actor: "captain" });
        break;
      case "resume":
        h.tasks.starts.leaveBacklog(named.id, { actor: "captain" });
        break;
      case "drop":
        h.tasks.close(named.id, { status: "dropped", reason: "cancelled", actor: "captain" });
        break;
      case "merge":
        h.tasks.close(named.id, { status: "done", reason: "merged", actor: "host" });
        break;
      case "revise":
        revisions += 1;
        expect(h.emit(author.id, { ...card, body: body(revisions) })).toBe(id);
        break;
      case "reply":
        expect(
          h.cards.replyFromCrewmate(author.id, { cardId: id, text: "Still holds." }),
        ).not.toMatch(/refused|Unknown/);
        break;
      case "close":
        h.cards.resolve(h.cards.get(id) as Card, "hold", "hold");
        break;
    }
    model = apply(model, step, at);
    const change = CHANGE_OF[step];
    if (change) pending.push({ change, at });
    // The change seam's look after every write.
    look();
  }
  // The look at start after a restart, and a repeated one, tell nothing new.
  look();
  look();
  const told = h.heard.map((one) => {
    const facts = one.wake.facts as { change: string; at: number };
    return `${facts.change}@${facts.at}`;
  });
  expect(new Set(h.heard.map((one) => one.lane))).toEqual(
    new Set(h.heard.length ? [author.id] : []),
  );
  return { told, owed };
}

describe("NamedTaskWakes, every order up to five steps", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("wakes the author exactly once per change after the last revision while the card is open", () => {
    const start: Model = { task: "open", card: "open", revisedAt: 0 };
    let count = 0;
    const mismatches: string[] = [];
    for (const sequence of sequences(start, [])) {
      count += 1;
      const { told, owed } = run(sequence);
      if (JSON.stringify(told) !== JSON.stringify(owed))
        mismatches.push(`${sequence.join(",")}: told ${told.join(" ")}; owed ${owed.join(" ")}`);
    }
    expect(mismatches.slice(0, 5)).toEqual([]);
    expect(count).toBeGreaterThan(1_000);
  }, 600_000);
});
