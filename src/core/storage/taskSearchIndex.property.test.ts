import type { Card, CardAnswer } from "@shared/cards";
import { foldForSearch } from "@shared/searchText";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { mulberry32, pick } from "../../../tests/helpers/generatedCalls";
import { CardService } from "../orchestrator/cardService";
import { seedTask } from "../tasks/seedTask";
import { exportTaskRecords, parseTaskExport } from "../tasks/taskExport";
import { TaskService } from "../tasks/taskService";
import { CardStore } from "./cardStore";
import type { AppDatabase } from "./db";
import type { TaskSearchIndex } from "./taskSearchIndex";
import { selectTasks } from "./taskSelection";

/**
 * INF-8383's approved plan, part 1: the rules its builder checks by machine
 * (docs/task-record.md, "Searching the record by its words"), each on
 * seeded records written through the app's own writers.
 *
 * 1. After any sequence of record writes, the search index equals one
 *    rebuilt from the record.
 * 2. A search answers every task today's title and goal substring search
 *    answers, in today's order, before any other.
 * 4. The same record and words always give the same order.
 *
 * Rule 3, what a search may serve, is in taskSearch.integration.test.ts.
 */

const SEED = 20261222;

/** Words of the kind task records hold, English and Chinese, with numbers and pull requests. */
const WORDS = [
  "held",
  "batch",
  "repair",
  "export",
  "parquet",
  "reader",
  "archive",
  "Café",
  "ranking",
  "#878",
  "878",
  "ms",
  "sign-in",
  "notarization",
  "检索",
  "任务记录",
  "outside",
  "intake",
  "flush",
  "retry",
  "Windows",
  "release",
];

function sentence(rng: () => number, length = 3 + Math.floor(rng() * 8)): string {
  return Array.from({ length }, () => pick(rng, WORDS)).join(" ");
}

function world() {
  const db = freshDatabase();
  let at = Date.parse("2026-12-01T16:00:00.000Z");
  const now = () => (at += 1_000);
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
    broadcastCards: () => {},
    broadcastThread: () => {},
  });
  const index = tasks.searchIndex as TaskSearchIndex;
  let serial = 0;
  return { db, tasks, cardStore, cards, index, serial: () => serial++, erased: false };
}

type World = ReturnType<typeof world>;

/** Every index row, as its part and the words FTS5 holds for it at each place. */
function indexContents(db: AppDatabase): string[] {
  db.exec(
    "CREATE VIRTUAL TABLE IF NOT EXISTS temp.task_search_terms USING fts5vocab(main, task_search, instance)",
  );
  const rows = db
    .prepare(
      `SELECT p.task_id, p.source, p.ref, group_concat(v.term || '@' || v.offset, ' ') AS terms
       FROM task_search_parts p
       LEFT JOIN (SELECT doc, term, offset FROM temp.task_search_terms ORDER BY doc, offset) v ON v.doc = p.id
       GROUP BY p.id`,
    )
    .all() as { task_id: string; source: string; ref: string; terms: string | null }[];
  const orphans = db
    .prepare(
      "SELECT COUNT(*) AS n FROM (SELECT DISTINCT doc FROM temp.task_search_terms) WHERE doc NOT IN (SELECT id FROM task_search_parts)",
    )
    .get() as { n: number };
  return [
    ...rows.map((row) => `${row.task_id}|${row.source}|${row.ref}|${row.terms ?? ""}`).sort(),
    `orphans:${orphans.n}`,
  ];
}

const ANSWER = (rng: () => number): CardAnswer[] => [
  {
    name: "pick",
    values: ["a"],
    labels: [sentence(rng, 2)],
    changed: true,
    ...(rng() < 0.6 ? { written: sentence(rng) } : {}),
  },
];

/** One random write through the app's own writers. */
function write(w: World, rng: () => number, ids: string[]): void {
  const live = ids.filter((id) => w.tasks.get(id));
  const some = () => pick(rng, live);
  const choice = rng();
  if (live.length === 0 || choice < 0.12) {
    const id = `task-${w.serial()}`;
    seedTask(w.tasks, {
      id,
      title: sentence(rng, 2 + Math.floor(rng() * 3)),
      ...(rng() < 0.7 ? { goal: sentence(rng, 12) } : {}),
      status: pick(rng, ["queued", "running", "idle", "completed", "cancelled"] as const),
    });
    ids.push(id);
    return;
  }
  const id = some();
  if (choice < 0.2) {
    w.tasks.updateFields(
      id,
      rng() < 0.5
        ? { title: sentence(rng, 2 + Math.floor(rng() * 3)) }
        : { goal: sentence(rng, 10) },
      "captain",
    );
  } else if (choice < 0.34) {
    w.tasks.turns.recordReport(id, { text: sentence(rng, 20), summary: sentence(rng, 4) });
  } else if (choice < 0.46) {
    // A card with actions needs an open task (CardEmits.upsertEmitted).
    const record = w.tasks.get(id);
    if (!record || TaskService.isClosed(record)) return;
    // Each raise is a new question: a card answered or with a reply waiting is never raised again.
    const cardId = `question-${w.serial()}`;
    w.cards.emitCrewmateCard(
      id,
      {
        id: cardId,
        title: sentence(rng, 4),
        body: `<p>${sentence(rng, 15)}</p><svg><text>${sentence(rng, 2)}</text></svg>`,
        actions: [
          { id: "yes", label: "Approve", default: true },
          { id: "no", label: "Not now" },
        ],
      },
      "Card",
      "GPT-6 Sol",
    );
  } else if (choice < 0.56) {
    const open = w.cardStore.listOpen().filter((card) => card.taskId === id);
    const card = open[0];
    if (card) w.cards.resolve(card as Card, "yes", "yes", ANSWER(rng));
  } else if (choice < 0.68) {
    const card = w.cardStore.listOpen().find((open) => open.taskId === id);
    if (card) w.cards.addMessage(card.id, rng() < 0.5 ? "captain" : "crewmate", sentence(rng, 8));
  } else if (choice < 0.78) {
    const askId = `ask-${w.serial()}`;
    w.tasks.capture.openAsk({ id: askId, text: sentence(rng, 9) });
    w.tasks.capture.attachAsk(askId, id, "tool:spawn_crewmate");
  } else if (choice < 0.84) {
    w.tasks.archive.discardFailedSpawn(id);
    w.erased = true;
  } else if (choice < 0.87) {
    w.cardStore.deleteForTask(id);
  } else if (choice < 0.9) {
    // The purge empties the record; an import brings an export of it back.
    const lines = exportTaskRecords(w.tasks);
    w.tasks.archive.purge();
    // An erased task's asks stay in the record, and an import refuses an ask naming no task.
    if (!w.erased && rng() < 0.7) w.tasks.archive.importRecords(parseTaskExport(lines.join("\n")));
  }
}

describe("the record's word index (INF-8383 part 1)", () => {
  it("equals one rebuilt from the record after any sequence of real writes", () => {
    const rng = mulberry32(SEED);
    for (let round = 0; round < 40; round++) {
      const w = world();
      const ids: string[] = [];
      const steps = 10 + Math.floor(rng() * 40);
      for (let step = 0; step < steps; step++) {
        write(w, rng, ids);
        // Catching up at random moments, as searches and the background steps do.
        if (rng() < 0.3) w.index.catchUp(1 + Math.floor(rng() * 5));
      }
      w.index.catchUpAll();
      const kept = indexContents(w.db);
      w.index.rebuild();
      expect(kept, `round ${round}`).toEqual(indexContents(w.db));
    }
  });

  it("holds every task once a first start's fill has run in steps beside writes", () => {
    const rng = mulberry32(SEED + 1);
    for (let round = 0; round < 15; round++) {
      const w = world();
      const ids: string[] = [];
      for (let step = 0; step < 30; step++) write(w, rng, ids);
      // A record from before the index: everything to fill, nothing queued.
      w.db.exec(
        "DELETE FROM task_search; DELETE FROM task_search_parts; DELETE FROM task_search_queue; UPDATE task_search_fill SET after_rowid = 0",
      );
      while (w.index.fillStep(1 + Math.floor(rng() * 3))) {
        if (rng() < 0.5) write(w, rng, ids);
        if (rng() < 0.5) w.index.catchUp();
      }
      w.index.catchUpAll();
      expect(w.index.filled()).toBe(true);
      const kept = indexContents(w.db);
      w.index.rebuild();
      expect(kept, `round ${round}`).toEqual(indexContents(w.db));
    }
  });
});

const STATUS_ORDER: Record<string, number> = { active: 0, open: 1, done: 2, dropped: 3 };

type Row = {
  id: string;
  title: string;
  goal: string | null;
  status: string;
  priority: number;
  updated_at: number;
  created_at: number;
  seq: number;
};

/** Today's text search, as docs/task-record.md describes it: title or goal holds the folded text, in the board's order. */
function todayOrder(w: World, text: string): string[] {
  const needle = foldForSearch(text.trim());
  const rows = w.db
    .prepare(
      "SELECT id, title, goal, status, priority, updated_at, created_at, seq FROM task_records",
    )
    .all() as Row[];
  return rows
    .filter(
      (row) =>
        foldForSearch(row.title).includes(needle) || foldForSearch(row.goal ?? "").includes(needle),
    )
    .sort(
      (a, b) =>
        (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9) ||
        a.priority - b.priority ||
        b.updated_at - a.updated_at ||
        a.created_at - b.created_at ||
        a.seq - b.seq,
    )
    .map((row) => row.id);
}

function searchOrder(w: World, text: string): string[] {
  const selection = selectTasks(w.db, { text, limit: 1, skip: 0, snapshot: true });
  return selection.order ?? selection.ids;
}

describe("the ranked order of a text search (INF-8383 part 1)", () => {
  it("lists every task today's title and goal search finds first, in today's order", () => {
    const rng = mulberry32(SEED + 2);
    let compared = 0;
    for (let round = 0; round < 30; round++) {
      const w = world();
      const ids: string[] = [];
      for (let step = 0; step < 40; step++) write(w, rng, ids);
      w.index.catchUpAll();
      for (let query = 0; query < 10; query++) {
        const text =
          rng() < 0.7 ? sentence(rng, 1 + Math.floor(rng() * 2)) : pick(rng, WORDS).slice(0, 3);
        const today = todayOrder(w, text);
        const order = searchOrder(w, text);
        expect(order.slice(0, today.length), `round ${round}: ${text}`).toEqual(today);
        expect(new Set(order).size).toBe(order.length);
        compared += today.length;
      }
    }
    expect(compared).toBeGreaterThan(0);
  });

  it("puts a typed key first, before today's matches", () => {
    const w = world();
    seedTask(w.tasks, { id: "a", title: "Repair the held batch", status: "idle" });
    const b = seedTask(w.tasks, { id: "b", title: "Other work", status: "idle" });
    w.index.catchUpAll();
    expect(searchOrder(w, b.key)).toEqual(["b"]);
    expect(searchOrder(w, b.key.toLowerCase())[0]).toBe("b");
  });

  it("gives the same order for the same record and words, whatever order the index was written in", () => {
    const rng = mulberry32(SEED + 3);
    for (let round = 0; round < 20; round++) {
      const w = world();
      const ids: string[] = [];
      for (let step = 0; step < 40; step++) write(w, rng, ids);
      w.index.catchUpAll();
      const texts = Array.from({ length: 8 }, () => sentence(rng, 1 + Math.floor(rng() * 3)));
      const first = texts.map((text) => searchOrder(w, text));
      expect(texts.map((text) => searchOrder(w, text))).toEqual(first);
      // A rebuild writes every part again under other row ids, task by task.
      w.index.rebuild();
      expect(
        texts.map((text) => searchOrder(w, text)),
        `round ${round}`,
      ).toEqual(first);
    }
  });
});
