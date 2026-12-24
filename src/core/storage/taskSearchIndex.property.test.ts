import type { Card, CardAnswer } from "@shared/cards";
import { foldForSearch } from "@shared/searchText";
import { describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { mulberry32, pick } from "../../../tests/helpers/generatedCalls";
import { CardService } from "../orchestrator/cardService";
import { seedTask } from "../tasks/seedTask";
import { exportTaskRecords, parseTaskExport } from "../tasks/taskExport";
import { TaskService } from "../tasks/taskService";
import { CardStore } from "./cardStore";
import type { AppDatabase } from "./db";
import {
  TASK_SEARCH_REFILL_SHARE,
  TASK_SEARCH_STEP_MAX_CHARS,
  type TaskSearchIndex,
} from "./taskSearchIndex";
import { TASK_SEARCH_PART_MAX_CHARS } from "./taskSearchParts";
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
 * 4. The same index and words give the same order on every search, and
 *    tasks whose best parts score the same go newer first, then by key,
 *    never by where their rows sit. A rebuild may rank otherwise: FTS5 never
 *    lowers the totals bm25 reads, so the index fills again from nothing once
 *    the rows it wrote pass the rows it holds by TASK_SEARCH_REFILL_SHARE
 *    (the captain's choice on INF-16749's review).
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

function world(options: { sameMoment?: boolean } = {}) {
  const db = freshDatabase();
  // CardStore stamps a choice with the real clock and a closing offer is the
  // one chosen at or after it (closingAction), so this clock starts at the
  // real time and runs ahead of it.
  let at = Date.now();
  const now = () => {
    if (!options.sameMoment) at += 1_000;
    return at;
  };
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
  return {
    db,
    tasks,
    cardStore,
    cards,
    index,
    serial: () => serial++,
    erased: false,
    /** Each card as first raised, so a choice can come from an earlier offer than the newest. */
    firstOffers: new Map<string, Card>(),
    /** Cards a captain's message waits on, which their author may not raise again. */
    replyWaiting: new Set<string>(),
    /** Open cards whose body a revision changed. */
    revised: new Set<string>(),
    /** What the generated writes reached, so a test can show it reached them. */
    reached: { revisions: 0, earlierChoices: 0 },
  };
}

type World = ReturnType<typeof world>;

/**
 * Run `between` after each read a step makes before it takes the lock, where
 * the main process's commits land beside the record process's writer. Answers
 * the restore.
 */
function landBetween(db: AppDatabase, between: () => void): () => void {
  const transaction = db.transaction;
  let landing = false;
  db.transaction = ((fn: (...args: unknown[]) => unknown) => {
    const whole = transaction.call(db, fn);
    const deferred = (...args: unknown[]) => {
      const answer = whole.deferred(...args);
      if (!db.inTransaction && !landing) {
        landing = true;
        try {
          between();
        } finally {
          landing = false;
        }
      }
      return answer;
    };
    // A bound function adds no frame of this file to the stack, so the
    // statement check still finds the app's caller of each write.
    return Object.assign(whole.bind(undefined), {
      default: whole.default,
      deferred,
      immediate: whole.immediate,
      exclusive: whole.exclusive,
    });
  }) as AppDatabase["transaction"];
  return () => {
    db.transaction = transaction;
  };
}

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

/**
 * The row count and token total bm25 ranks by, read from FTS5's averages
 * record (rowid 1 of its data table): a varint row count, then a varint
 * token total for the one column.
 */
function rankTotals(db: AppDatabase): number[] {
  const row = db.prepare("SELECT block FROM task_search_data WHERE id = 1").get() as
    | { block: Buffer }
    | undefined;
  const values: number[] = [];
  let value = 0;
  for (const byte of row?.block ?? []) {
    value = value * 128 + (byte & 0x7f);
    if (byte < 0x80) {
      values.push(value);
      value = 0;
    }
  }
  return values;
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
    // A revision raises an open card again under its id; an answered card or
    // one with a captain's reply waiting is never raised again.
    const revised = w.cardStore
      .listOpen()
      .find((open) => open.taskId === id && !w.replyWaiting.has(open.id) && rng() < 0.5);
    const cardId = revised ? revised.id.slice(`card-${id}-`.length) : `question-${w.serial()}`;
    const bodyBefore = revised ? w.cardStore.get(revised.id)?.body : undefined;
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
    // The service's own card carries the offer it was raised with; the saved row does not.
    const raised = w.cards.snapshot().find((open) => open.id === `card-${id}-${cardId}`);
    if (revised && w.cardStore.get(revised.id)?.body !== bodyBefore) {
      w.reached.revisions++;
      w.revised.add(revised.id);
      // Half the revised cards are chosen at once from the offer first raised,
      // as a captain who clicked before the revision reached them.
      const earlier = w.firstOffers.get(revised.id);
      if (earlier && rng() < 0.5) {
        w.cards.resolve(earlier, "yes", "yes", ANSWER(rng));
        w.reached.earlierChoices++;
      }
    }
    if (raised && !w.firstOffers.has(raised.id)) w.firstOffers.set(raised.id, raised);
  } else if (choice < 0.56) {
    const open = w.cardStore.listOpen().filter((card) => card.taskId === id);
    const card = open.find((entry) => w.revised.has(entry.id)) ?? open[0];
    // A choice from the card as first raised closes on that earlier offer's body.
    const earlier = card ? w.firstOffers.get(card.id) : undefined;
    const from = earlier && rng() < 0.7 ? earlier : (card as Card | undefined);
    if (card && from) w.cards.resolve(from, "yes", "yes", ANSWER(rng));
    if (card && from === earlier && w.revised.has(card.id)) w.reached.earlierChoices++;
  } else if (choice < 0.68) {
    const card = w.cardStore.listOpen().find((open) => open.taskId === id);
    const by = rng() < 0.5 ? "captain" : "crewmate";
    if (card) w.cards.addMessage(card.id, by, sentence(rng, 8));
    if (card && by === "captain") w.replyWaiting.add(card.id);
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
    let revisions = 0;
    let closings = 0;
    let earlierChoices = 0;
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
      revisions += w.reached.revisions;
      earlierChoices += w.reached.earlierChoices;
      closings += kept.filter((row) => row.includes("|closing|")).length;
    }
    // The writes revised open cards and closed some on an earlier offer than the newest.
    expect(revisions).toBeGreaterThan(0);
    expect(earlierChoices).toBeGreaterThan(0);
    expect(closings).toBeGreaterThan(0);
  });

  it("equals one rebuilt from the record when writes land between a step's read and its write", () => {
    // The captain's choice on INF-16749's review: "Shorten each step's hold on
    // the lock". A step reads and prepares its words before it takes the
    // lock, so the main process's writes can commit in between; each one
    // here lands at that moment, during a first fill and after it.
    const rng = mulberry32(SEED + 1);
    let landed = 0;
    for (let round = 0; round < 40; round++) {
      const w = world();
      const ids: string[] = [];
      const restore = landBetween(w.db, () => {
        if (rng() < 0.5) return;
        for (let n = 1 + Math.floor(rng() * 3); n > 0; n--) write(w, rng, ids);
        landed++;
      });
      try {
        const steps = 10 + Math.floor(rng() * 40);
        for (let step = 0; step < steps; step++) {
          write(w, rng, ids);
          if (rng() < 0.1) w.index.empty();
          if (rng() < 0.4) w.index.step();
        }
        while (w.index.step()) {}
      } finally {
        restore();
      }
      w.index.catchUpAll();
      const kept = indexContents(w.db);
      w.index.rebuild();
      expect(kept, `round ${round}`).toEqual(indexContents(w.db));
    }
    expect(landed).toBeGreaterThan(0);
  });

  it("writes no purged task when a purge and an import land between a fill step's read and its write", () => {
    // Emptying the index while a task exists puts the fill's cursor at the
    // record's start, where this step's read stands. The purge deletes every
    // task before it empties the index, so it leaves the cursor null, and the
    // import of another record then puts other tasks where the read stood.
    const w = world();
    seedTask(w.tasks, { id: "gone", title: "Archive the quokka files", status: "running" });
    const other = world();
    seedTask(other.tasks, { id: "kept", title: "Tidy the wombat settings", status: "running" });
    const lines = exportTaskRecords(other.tasks);
    w.index.empty();
    let landed = false;
    const restore = landBetween(w.db, () => {
      if (landed) return;
      landed = true;
      w.tasks.archive.purge();
      w.tasks.archive.importRecords(parseTaskExport(lines.join("\n")));
    });
    try {
      w.index.fillStep();
    } finally {
      restore();
    }
    w.index.catchUpAll();
    const found = (text: string) => selectTasks(w.db, { text, limit: 10, skip: 0 }).ids;
    expect(landed).toBe(true);
    expect(found("quokka")).toEqual([]);
    const kept = indexContents(w.db);
    w.index.rebuild();
    expect(kept).toEqual(indexContents(w.db));
  });

  it("keeps FTS5's row count within the refill share of the rows it holds, filling again past it", () => {
    const rng = mulberry32(SEED + 5);
    let refills = 0;
    for (let round = 0; round < 15; round++) {
      const w = world();
      const ids: string[] = [];
      // A purge empties the index too; only the empties beyond the purges are refills.
      const empty = vi.spyOn(w.index, "empty");
      const purge = vi.spyOn(w.tasks.archive, "purge");
      for (let step = 0; step < 60; step++) {
        write(w, rng, ids);
        if (rng() < 0.3) w.index.step();
      }
      w.index.catchUpAll();
      refills += empty.mock.calls.length - purge.mock.calls.length;
      const [rows = 0] = rankTotals(w.db);
      const { held } = w.db.prepare("SELECT COUNT(*) AS held FROM task_search_parts").get() as {
        held: number;
      };
      expect(rows, `round ${round}`).toBeGreaterThanOrEqual(held);
      expect(rows, `round ${round}`).toBeLessThanOrEqual(held * (1 + TASK_SEARCH_REFILL_SHARE));
    }
    // Some rounds rewrote enough parts to pass the share and fill again.
    expect(refills).toBeGreaterThan(0);
  });

  it("empties in the purge's own write, before any catch-up", () => {
    const rng = mulberry32(SEED + 6);
    const w = world();
    const ids: string[] = [];
    for (let step = 0; step < 40; step++) write(w, rng, ids);
    w.index.catchUpAll();
    w.tasks.archive.purge();
    const left = w.db
      .prepare(
        "SELECT (SELECT COUNT(*) FROM task_search_parts) AS parts, (SELECT COUNT(*) FROM task_search_queue) AS queued",
      )
      .get();
    expect(left).toEqual({ parts: 0, queued: 0 });
    expect(rankTotals(w.db)[0] ?? 0).toBe(0);
  });

  it("answers today's title and goal finds when the word index cannot be read", () => {
    const w = world();
    seedTask(w.tasks, { id: "a", title: "Repair the held batch", status: "idle" });
    w.index.catchUpAll();
    w.db.exec("DROP TABLE task_search");
    w.tasks.updateFields("a", { goal: "Find why the batch held" }, "captain");
    expect(w.tasks.select({ text: "held", limit: 30, skip: 0 }).ids).toEqual(["a"]);
  });

  it("holds every task once a first start's fill has run in steps beside writes", () => {
    const rng = mulberry32(SEED + 1);
    for (let round = 0; round < 15; round++) {
      const w = world();
      const ids: string[] = [];
      for (let step = 0; step < 30; step++) write(w, rng, ids);
      // A record from before the index: everything to fill, nothing queued.
      w.index.empty();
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

  // A lab run on a real record found single steps of 1.4 s: tasks holding
  // megabytes of pasted logs, written whole on the main thread.
  it("stops a fill step after the part that passes the step bound and a catch-up after the change that does", () => {
    const w = world();
    const log = "The release check ran on the Mac and the batch held at the journey step. ";
    const report = log.repeat(Math.ceil(40_000 / log.length));
    const perTask = 3;
    expect(report.length).toBeLessThan(TASK_SEARCH_PART_MAX_CHARS);
    expect(perTask * report.length).toBeGreaterThanOrEqual(TASK_SEARCH_STEP_MAX_CHARS);
    const ids = ["t0", "t1", "t2", "t3"];
    for (const id of ids) {
      seedTask(w.tasks, { id, title: `Run the checks ${id}`, status: "running" });
      for (let n = 0; n < perTask; n++)
        w.tasks.turns.recordReport(id, { text: report, summary: "Checks ran" });
    }
    const indexed = () =>
      (
        w.db.prepare("SELECT DISTINCT task_id FROM task_search_parts ORDER BY task_id").all() as {
          task_id: string;
        }[]
      ).map((row) => row.task_id);
    w.index.empty();
    expect(w.index.fillStep()).toBe(true);
    expect(indexed()).toEqual(["t0"]);
    while (w.index.step()) {}
    expect(indexed()).toEqual(ids);

    for (const id of ids) w.tasks.turns.recordReport(id, { text: report, summary: "Checks ran" });
    expect(w.index.catchUp()).toBe(true);
    const queued = w.db.prepare("SELECT COUNT(*) AS n FROM task_search_queue").get() as {
      n: number;
    };
    expect(queued.n).toBe(ids.length - Math.ceil(TASK_SEARCH_STEP_MAX_CHARS / report.length));
    w.index.catchUpAll();
    const kept = indexContents(w.db);
    w.index.rebuild();
    expect(kept).toEqual(indexContents(w.db));
  });

  it("fills a task whose words pass the step bound over several steps", () => {
    const w = world();
    const log = "The release check ran on the Mac and the batch held at the journey step. ";
    const report = log.repeat(Math.ceil(40_000 / log.length));
    const reports = 5;
    seedTask(w.tasks, { id: "long", title: "Run the checks again", status: "running" });
    for (let n = 0; n < reports; n++)
      w.tasks.turns.recordReport("long", { text: report, summary: "Checks ran" });
    const rows = () =>
      (
        w.db
          .prepare("SELECT COUNT(*) AS n FROM task_search_parts WHERE source = 'report'")
          .get() as { n: number }
      ).n;
    const queued = () =>
      (w.db.prepare("SELECT COUNT(*) AS n FROM task_search_queue").get() as { n: number }).n;
    w.index.empty();
    w.index.fillStep();
    const first = Math.ceil(TASK_SEARCH_STEP_MAX_CHARS / report.length);
    expect(rows()).toBe(first);
    expect(queued()).toBe(reports - first);
    while (w.index.step()) {}
    expect(rows()).toBe(reports);
    const kept = indexContents(w.db);
    w.index.rebuild();
    expect(kept).toEqual(indexContents(w.db));
  });

  it("reads a report and a card body up to the part bound, never half an entity", () => {
    const w = world();
    seedTask(w.tasks, { id: "logs", title: "Paste the release log", status: "running" });
    const filler = "the batch held again ";
    const pad = (length: number) =>
      filler.repeat(Math.ceil(length / filler.length)).slice(0, length);
    w.tasks.turns.recordReport("logs", {
      text: `zebrafish ${pad(TASK_SEARCH_PART_MAX_CHARS)} quokka`,
      summary: "Log pasted",
    });
    // The bound falls inside "&hellip;", after its first five characters.
    const head = "<p>narwhal</p><pre>";
    w.cards.emitCrewmateCard(
      "logs",
      {
        id: "log",
        title: "Keep the log",
        body: `${head}${pad(TASK_SEARCH_PART_MAX_CHARS - head.length - "&hell".length)}&hellip; wombat</pre>`,
        actions: [
          { id: "yes", label: "Approve", default: true },
          { id: "no", label: "Not now" },
        ],
      },
      "Card",
      "GPT-6 Sol",
    );
    w.index.catchUpAll();
    const found = (text: string) => selectTasks(w.db, { text, limit: 10, skip: 0 }).ids;
    expect(found("zebrafish")).toEqual(["logs"]);
    expect(found("quokka")).toEqual([]);
    expect(found("narwhal")).toEqual(["logs"]);
    expect(found("hell")).toEqual([]);
    expect(found("wombat")).toEqual([]);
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

  it("gives the same order for the same index and words on every search", () => {
    const rng = mulberry32(SEED + 3);
    for (let round = 0; round < 20; round++) {
      const w = world();
      const ids: string[] = [];
      for (let step = 0; step < 40; step++) write(w, rng, ids);
      w.index.catchUpAll();
      const texts = Array.from({ length: 8 }, () => sentence(rng, 1 + Math.floor(rng() * 3)));
      const first = texts.map((text) => searchOrder(w, text));
      expect(
        [...texts].reverse().map((text) => searchOrder(w, text)),
        `round ${round}`,
      ).toEqual([...first].reverse());
    }
  });

  it("ranks tasks whose best parts score the same newer first, then by key, never by where their rows sit", () => {
    const rng = mulberry32(SEED + 4);
    for (let round = 0; round < 20; round++) {
      // Half the rounds make every task at one moment, so only the key tells them apart.
      const w = world({ sameMoment: round % 2 === 0 });
      const made = Array.from({ length: 3 + Math.floor(rng() * 4) }, (_, at) => {
        const id = `${pick(rng, ["held", "export", "ranking", "intake"])}-${w.serial()}`;
        const record = seedTask(w.tasks, { id, title: `Item ${at}`, status: "idle" });
        return { id, key: record.key, createdAt: record.createdAt };
      });
      // The same report on each, recorded in a shuffled order, so the index's
      // rows sit in neither the tasks' nor their keys' order.
      const shuffled = [...made].sort(() => rng() - 0.5);
      for (const task of shuffled)
        w.tasks.turns.recordReport(task.id, {
          text: "Moved the export to columnar parquet files",
          summary: "Export moved",
        });
      w.index.catchUpAll();
      const expected = [...made]
        .sort((a, b) => b.createdAt - a.createdAt || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
        .map((task) => task.id);
      expect(searchOrder(w, "columnar parquet"), `round ${round}`).toEqual(expected);
    }
  });
});
