import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ContextDelivery, type ContextSection } from "./contextDelivery";

/**
 * INF-16813's approved plan, part 2, the rule to check in every case: "a
 * changes block is sent only on top of a context the same conversation has
 * read". Reopening the same conversation keeps what it read; a new
 * conversation, a fold, a rewrite of its transcript and an app restart do not.
 *
 * A bounded check: every order of up to BOUND events, run on the real
 * `ContextDelivery`. Each conversation's knowledge is what a reader holds
 * after reading each context it was sent, in order, as `DELIVERY_COMPLETE`
 * tells the model to read them; at every context sent, reading it on top of
 * that knowledge must give the facts as they stand.
 *
 * INF-16820 adds the part on what follows a fold: only the complete context
 * after a fold says rows as lines, and a new conversation, a rewritten one
 * and a restart still get every row whole.
 */

const BOUND = 6;

type Facts = { crew: Record<string, number>; quota?: number; quotaNamed: boolean };

const FACTS: Facts[] = [
  { crew: {}, quotaNamed: true },
  { crew: { a: 0 }, quota: 0, quotaNamed: true },
  { crew: { a: 1, b: 0 }, quota: 1, quotaNamed: true },
  // The quota section not named at all, as when a section leaves the context.
  { crew: { b: 0 }, quotaNamed: false },
];

type Knowledge = { crew: Record<string, number>; quota?: number };

const EVENTS = [
  "send",
  "read",
  "fold",
  "rewrite",
  "reopen-same",
  "open-other",
  "restart",
  ...FACTS.map((_, n) => `facts-${n}`),
] as const;
type Event = (typeof EVENTS)[number];

function sections(facts: Facts): Record<string, ContextSection> {
  const crew: ContextSection = {
    kind: "rows",
    lines: "crew_lines",
    // A row at 0 is quiet, so a compact context says it as a line.
    rows: Object.entries(facts.crew).map(([id, v]) => ({
      id,
      value: { id, v },
      ...(v === 0 ? { line: { id, v } } : {}),
    })),
  };
  return facts.quotaNamed ? { crew, quota: { kind: "whole", value: facts.quota } } : { crew };
}

function asKnowledge(facts: Facts): Knowledge {
  return { crew: { ...facts.crew }, ...(facts.quota === undefined ? {} : { quota: facts.quota }) };
}

type Row = { id: string; v: number };

/** A complete context read alone: every section listed; one not listed is empty. */
function readComplete(payload: Record<string, unknown>): Knowledge {
  const listed = [...((payload.crew ?? []) as Row[]), ...((payload.crew_lines ?? []) as Row[])];
  const crew = Object.fromEntries(listed.map((row) => [row.id, row.v]));
  return { crew, ...(payload.quota === undefined ? {} : { quota: payload.quota as number }) };
}

/** A changes context read on top of what was read before. */
function readChanges(before: Knowledge, payload: Record<string, unknown>): Knowledge {
  const crew = { ...before.crew };
  const change = payload.crew as { changed?: Row[]; removed?: string[] } | undefined;
  for (const id of change?.removed ?? []) delete crew[id];
  for (const row of change?.changed ?? []) crew[row.id] = row.v;
  let quota = before.quota;
  if ("quota" in payload) quota = payload.quota as number;
  const gone = (payload.removed_sections ?? []) as string[];
  if (gone.includes("quota")) quota = undefined;
  if (gone.includes("crew")) for (const id of Object.keys(crew)) delete crew[id];
  return { crew, ...(quota === undefined ? {} : { quota }) };
}

/** Row order is no fact: a reader keys rows by id. */
function same(knowledge: Knowledge): string {
  const crew = Object.entries(knowledge.crew).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify({ crew, quota: knowledge.quota ?? null });
}

type Sent = { text: string; complete: boolean; payload: Record<string, unknown> };

/** Runs one order of events; returns the first broken case, or undefined. */
function run(order: readonly Event[]): string | undefined {
  let delivery = new ContextDelivery();
  let facts = FACTS[0] as Facts;
  const conversations = ["c1", "c2", "c3"];
  let next = 1;
  let attached = "c1";
  // What each conversation's transcript holds, read in order; undefined: nothing to build on.
  const knowledge = new Map<string, Knowledge | undefined>();
  let inFlight: Sent[] = [];
  let seq = 0;
  // What reset the delivery last was a fold.
  let folded = false;
  delivery.attach(attached);
  for (const [step, event] of order.entries()) {
    const at = `step ${step} (${event}) of ${order.join(",")}`;
    switch (event) {
      case "send": {
        const { payload, complete, offer } = delivery.render(sections(facts));
        seq += 1;
        const text = `context ${seq} ${JSON.stringify(payload)}`;
        delivery.offer(text, offer);
        delivery.expect(text);
        const quiet = Object.values(facts.crew).includes(0);
        const compact = "crew_lines" in payload;
        if (compact !== (complete && folded && quiet))
          return `${at}: ${compact ? "lines went where rows go whole" : "a quiet row went whole after a fold"}`;
        const base = knowledge.get(attached);
        if (!complete && base === undefined)
          return `${at}: a changes block went to ${attached}, which has read no context to build on`;
        const after = complete ? readComplete(payload) : readChanges(base as Knowledge, payload);
        if (same(after) !== same(asKnowledge(facts)))
          return `${at}: reading the block gives ${same(after)}, not ${same(asKnowledge(facts))}`;
        inFlight.push({ text, complete, payload });
        break;
      }
      case "read": {
        const sent = inFlight.shift();
        if (!sent) break;
        const base = knowledge.get(attached);
        knowledge.set(
          attached,
          sent.complete
            ? readComplete(sent.payload)
            : base === undefined
              ? undefined
              : readChanges(base, sent.payload),
        );
        delivery.read(createHash("sha256").update(sent.text).digest("hex"));
        break;
      }
      case "fold":
        // The backend summarized the conversation: nothing it read before is held whole.
        knowledge.set(attached, undefined);
        inFlight = [];
        folded = true;
        delivery.reset("compact");
        break;
      case "rewrite":
        // The sweep let go of the conversation and rewrote its files.
        knowledge.set(attached, undefined);
        inFlight = [];
        folded = false;
        delivery.reset();
        delivery.attach(attached);
        break;
      case "reopen-same":
        inFlight = [];
        delivery.attach(attached);
        break;
      case "open-other":
        // A renewal, a move, a context recovery or a client with no transcript: a new id.
        inFlight = [];
        folded = false;
        attached = conversations[next % conversations.length] as string;
        next += 1;
        if (!knowledge.has(attached)) knowledge.set(attached, undefined);
        delivery.attach(attached);
        break;
      case "restart":
        // A new process: the transcripts stay, the delivery starts empty.
        inFlight = [];
        folded = false;
        delivery = new ContextDelivery();
        delivery.attach(attached);
        break;
      default:
        facts = FACTS[Number(event.slice("facts-".length))] as Facts;
    }
  }
  return undefined;
}

function* orders(length: number): Generator<Event[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of orders(length - 1)) for (const event of EVENTS) yield [...head, event];
}

describe("context delivery across reopens (INF-16813 part 2)", () => {
  it(`sends changes only on top of what the same conversation read, in every order of ${BOUND} events`, () => {
    let cases = 0;
    for (const order of orders(BOUND)) {
      const broken = run(order);
      if (broken) expect.fail(broken);
      cases += 1;
    }
    expect(cases).toBe(EVENTS.length ** BOUND);
  }, 300_000);

  it("keeps the view when the same conversation reopens, so the next context carries only changes", () => {
    const delivery = new ContextDelivery();
    delivery.attach("claude:7a1f03c2");
    const first = delivery.render(sections(FACTS[1] as Facts));
    delivery.offer("first", first.offer);
    delivery.expect("first");
    delivery.read(createHash("sha256").update("first").digest("hex"));
    delivery.attach("claude:7a1f03c2");
    const reopened = delivery.render(sections(FACTS[1] as Facts));
    expect(reopened.complete).toBe(false);
    expect(reopened.payload).toEqual({});
    delivery.attach("claude:0c55e2d9");
    expect(delivery.render(sections(FACTS[1] as Facts)).complete).toBe(true);
  });
});
