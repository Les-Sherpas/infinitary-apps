import type { Card, CardThread } from "@shared/cards";
import type { FmEvent } from "@shared/events";
import { readCatalog } from "@shared/reads";
import type { TaskDetail } from "@shared/tasks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { CardService } from "../orchestrator/cardService";
import { taskCardRowsWithHolds } from "../storage/cardHolds";
import { CardStore } from "../storage/cardStore";
import { seedTask } from "./seedTask";
import { TaskProtocol } from "./taskProtocol";
import { TaskService } from "./taskService";
import { TaskTimeline } from "./taskTimeline";

// Intent: INF-17245, the goal that a change to a card an open task page does not show no longer has
// the home build that page's record again. The rule: a card change that moves a task's record always
// has a held record ask again, by what the home pushes of it. Every kind of change the card service
// makes is made to a crewmate's own card and to a decision that names no task, each from several
// states, and told as the app tells it.

const NOW = 1_800_000_000_000;
const decision = {
  id: "which-scale",
  title: "Which scale should the chart use?",
  body: "<p>Both scales fit the data.</p>",
  actions: [
    { id: "linear", label: "Linear", default: true },
    { id: "log", label: "Logarithmic" },
  ],
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function world() {
  let at = NOW;
  const now = () => (at += 1_000);
  const events: FmEvent[] = [];
  const pushes: Card[][] = [];
  const threads: CardThread[] = [];
  const db = freshDatabase();
  const tasks = new TaskService({ db, strict: true, now });
  const cardStore = new CardStore(db);
  const cards = new CardService({
    now,
    tasks,
    cardStore,
    syncCaptainGate: () => {},
    closeAnsweredTask: () => false,
    settleFacts: () => undefined,
    followupNotice: () => undefined,
    broadcastCrewCounts: () => {},
    broadcastEvent: () => {},
    broadcastCards: (stack) => pushes.push(stack),
    broadcastThread: (thread) => threads.push(thread),
  });
  const protocol = new TaskProtocol({
    tasks,
    repos: { get: () => undefined },
    cards: {
      listOpen: () => [...cards.values()],
      snapshot: () => cards.taskSnapshot(),
      shownAs: (id) => cards.shownAs(id),
      forTask: (id, extraIds, evidence) => taskCardRowsWithHolds(cardStore, id, extraIds, evidence),
      observationsForTask: (id) => cardStore.observationsForTaskParts(id),
    },
    broadcastEvent: (event) => events.push(event),
    emit: () => {},
    now: () => NOW,
    timeline: new TaskTimeline({ tasks, cards: cardStore }),
  });
  for (const id of ["chart", "footer"])
    seedTask(tasks, { id, title: `The work of ${id}`, status: "idle" });
  const crewCard = (taskId: string, more: Partial<typeof decision> & { reply?: string } = {}) => {
    const id = cards.emitCrewmateCard(taskId, { ...decision, ...more }, "The work", "A model");
    cards.closeOut({ kind: "crewmate", taskId }, "idle");
    return id;
  };
  /** Makes `change` and answers whether anything it pushed asks for the record `held` again. */
  const asksAgain = (held: TaskDetail, change: () => void): boolean => {
    cards.flushBroadcast();
    let before = pushes.at(-1);
    pushes.length = threads.length = events.length = 0;
    change();
    cards.flushBroadcast();
    const { invalidate } = readCatalog["tasks.detail"];
    const args = { id: held.id };
    const moves = (channel: string, payload: unknown, last?: unknown) =>
      invalidate.pushesWhen?.some(
        (push) => push.channel === channel && push.moves(payload, args, held, last),
      ) ?? false;
    const cardsMoved = pushes.map((pushed) => {
      const last = before;
      before = pushed;
      return moves("inf:cards", pushed, last);
    });
    return (
      cardsMoved.includes(true) ||
      threads.some((thread) => moves("inf:cards:thread", thread)) ||
      events.some((event) => invalidate.events?.(event, args, held))
    );
  };
  return { tasks, cardStore, cards, protocol, crewCard, asksAgain };
}
type World = ReturnType<typeof world>;

/** Each card whose record is held: where it stands and the task whose record lists it. */
const CARDS: Record<string, (w: World) => { cardId: string; taskId: string }> = {
  "a crewmate's card": (w) => ({ cardId: w.crewCard("chart"), taskId: "chart" }),
  "a decision that names no task": (w) => {
    const cardId = w.cards.addFirstmateCard(decision);
    // The card names no task; the tool that shows it files one, whose record lists it.
    const row = w.tasks.capture.fileDecision({ id: "decide", title: decision.title, cardId });
    return { cardId, taskId: row.id };
  },
};

type Change = (w: World, cardId: string, taskId: string) => void;
const line: Change = ({ cards }, id) =>
  void cards.addMessage(id, "captain", "Which one reads better?");
const aside: Change = ({ cards }, id) => cards.setMinimized(id, true);
const see: Change = ({ cards }, id) => cards.seen(id, cards.shown(id)?.offerId ?? "");
const answer: Change = ({ cards }, id) => {
  const card = cards.get(id);
  if (card) cards.resolve(card, "linear", "linear");
};
const STATES: Record<string, Change[]> = {
  "just shown": [],
  "with a question under it": [line],
  "put aside": [aside],
  answered: [answer],
};
const CHANGES: Record<string, Change> = {
  "a line from the captain": line,
  "a line from its author": ({ cards }, id) =>
    void cards.addMessage(id, "crewmate", "The linear one."),
  "put aside": aside,
  "brought back": ({ cards }, id) => cards.setMinimized(id, false),
  answered: answer,
  dismissed: ({ cards }, id) => {
    const card = cards.get(id);
    if (card) cards.dismiss(card);
  },
  "taken down": ({ cards }, id) => cards.takeDown(id, "No longer needed"),
  "shown again with other words": (w, id, taskId) => {
    const more = {
      body: "<p>The linear one fits better.</p>",
      // A revision of a card with the captain's line waiting answers it, or is refused.
      ...(w.cardStore.awaitingAuthor(id) ? { reply: "The linear one, as it now says." } : {}),
    };
    if (taskId === "chart") w.crewCard("chart", more);
    else w.cards.addFirstmateCard({ ...decision, ...more });
  },
  "another card beside it": (w) =>
    void w.crewCard("chart", { id: "which-color", title: "Which color?" }),
  // A sighting pushes nothing itself: the next card push, whichever card it is for, brings it.
  "seen, then another task's card shown": (w, id, taskId) => {
    see(w, id, taskId);
    w.crewCard("footer");
  },
};

const recordOf = ({ protocol }: World, taskId: string): TaskDetail => protocol.detail(taskId);
const end = ({ cards, protocol }: World) => {
  cards.dispose();
  protocol.dispose();
};

describe("a card change and an open task's record", () => {
  it("asks for the record again whenever the change moved it", () => {
    const missed: string[] = [];
    const moving = new Set<string>();
    for (const [whose, show] of Object.entries(CARDS))
      for (const [state, earlier] of Object.entries(STATES))
        for (const [name, change] of Object.entries(CHANGES)) {
          const w = world();
          const { cardId, taskId } = show(w);
          for (const before of earlier) before(w, cardId, taskId);
          const held = recordOf(w, taskId);
          try {
            const asked = w.asksAgain(held, () => change(w, cardId, taskId));
            if (JSON.stringify(recordOf(w, taskId)) === JSON.stringify(held)) continue;
            moving.add(name);
            if (!asked) missed.push(`${whose}, ${state}: ${name}`);
          } catch (caught) {
            // A change this state does not allow, such as new words on an answered card.
            if (!String(caught).includes("refused")) throw caught;
          } finally {
            end(w);
          }
        }
    expect(missed).toEqual([]);
    // Every kind of change moved the record from at least one state, so none passed unread.
    expect([...moving].sort()).toEqual(Object.keys(CHANGES).sort());
  });

  it("asks for nothing of a task with no open card when other tasks' cards change", () => {
    const w = world();
    const own = w.crewCard("chart");
    answer(w, own, "chart");
    const held = recordOf(w, "chart");
    const other = w.crewCard("footer", { id: "footer-words", title: "Which words?" });
    const asked = Object.entries({ line, aside, answer }).filter(([, change]) =>
      w.asksAgain(held, () => change(w, other, "footer")),
    );
    expect(asked).toEqual([]);
    end(w);
  });
});
