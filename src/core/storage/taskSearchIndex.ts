import type { AppDatabase } from "./db";
import { prepared } from "./statements";
import {
  allTaskParts,
  cardParts,
  messagePart,
  replyPart,
  reportPart,
  type TaskSearchPartWords,
  taskParts,
} from "./taskSearchParts";
import { indexWords, TASK_SEARCH_TOKENIZER } from "./taskSearchWords";

/**
 * Triggers on the record's own tables queue each changed part by what changed
 * (`task_search_queue`); nothing else in them, so they need no function of
 * the app's and any write, whoever makes it, is caught. `TaskSearchIndex` is
 * the one writer of the index: it reads each queued part from its row again.
 */
/**
 * A trigger's own `OR IGNORE` gives way to the conflict clause of the
 * statement that fired it, so an upsert's `ON CONFLICT ... DO UPDATE` would
 * fail on a change already queued; the queue row is added only when absent.
 */
const queue = (kind: string, ref: string) =>
  // i18n-exempt: SQL, never shown to a person
  `INSERT INTO task_search_queue (kind, ref) SELECT '${kind}', ${ref}
    WHERE NOT EXISTS (SELECT 1 FROM task_search_queue WHERE kind = '${kind}' AND ref = ${ref});`;

const TRIGGERS: Record<string, string> = {
  // i18n-exempt: SQL, never shown to a person
  task_search_tasks_insert: `AFTER INSERT ON tasks BEGIN
    ${queue("task", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_tasks_update: `AFTER UPDATE OF title, specification_id ON tasks BEGIN
    ${queue("task", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_tasks_delete: `AFTER DELETE ON tasks BEGIN
    ${queue("task", "OLD.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_specifications_insert: `AFTER INSERT ON task_specifications BEGIN
    ${queue("task", "NEW.task_id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_specifications_update: `AFTER UPDATE OF goal, task_id ON task_specifications BEGIN
    ${queue("task", "NEW.task_id")}
    ${queue("task", "OLD.task_id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_events_insert: `AFTER INSERT ON task_events WHEN NEW.kind = 'report' BEGIN
    ${queue("event", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_events_update: `AFTER UPDATE OF text, kind, task_id ON task_events
    WHEN NEW.kind = 'report' OR OLD.kind = 'report' BEGIN
    ${queue("event", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_events_delete: `AFTER DELETE ON task_events WHEN OLD.kind = 'report' BEGIN
    ${queue("event", "OLD.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_cards_insert: `AFTER INSERT ON cards BEGIN
    ${queue("card", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_cards_update: `AFTER UPDATE OF body, task_id, answers_json, chosen_action, resolved_at ON cards BEGIN
    ${queue("card", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_cards_delete: `AFTER DELETE ON cards BEGIN
    ${queue("card", "OLD.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_observations_insert: `AFTER INSERT ON card_observations
    WHEN NEW.kind IN ('offer', 'action') BEGIN
    ${queue("card", "NEW.card_id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_observations_delete: `AFTER DELETE ON card_observations
    WHEN OLD.kind IN ('offer', 'action') BEGIN
    ${queue("card", "OLD.card_id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_asks_insert: `AFTER INSERT ON captain_asks BEGIN
    ${queue("ask", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_asks_update: `AFTER UPDATE OF text, task_id ON captain_asks BEGIN
    ${queue("ask", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_asks_delete: `AFTER DELETE ON captain_asks BEGIN
    ${queue("ask", "OLD.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_messages_insert: `AFTER INSERT ON card_messages BEGIN
    ${queue("reply", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_messages_update: `AFTER UPDATE OF text, card_id ON card_messages BEGIN
    ${queue("reply", "NEW.id")} END`,
  // i18n-exempt: SQL, never shown to a person
  task_search_messages_delete: `AFTER DELETE ON card_messages BEGIN
    ${queue("reply", "OLD.id")} END`,
};

function createTriggers(db: AppDatabase): void {
  for (const [name, body] of Object.entries(TRIGGERS))
    db.exec(`CREATE TRIGGER IF NOT EXISTS ${name} ${body}`);
}

/**
 * The task search index (docs/task-record.md, "Searching the record by its
 * words"): one FTS5 row per part, index-only, so SQLite keeps no copy of the
 * words; `task_search_parts` names each row's task, source and reference, the
 * queue holds what changed since the index last caught up, and the fill row
 * is the first start's place in the record (null once every task is in).
 * Additive: dropping the four tables and the triggers reverses it.
 */
export function addTaskSearchIndex(db: AppDatabase): void {
  // i18n-exempt: SQL, never shown to a person
  db.exec(`
    CREATE TABLE task_search_parts (
      id INTEGER PRIMARY KEY,
      task_id TEXT NOT NULL,
      source TEXT NOT NULL,
      ref TEXT NOT NULL,
      UNIQUE (source, ref)
    );
    CREATE INDEX task_search_parts_task ON task_search_parts (task_id);
    CREATE VIRTUAL TABLE task_search USING fts5 (
      words, content = '', contentless_delete = 1, tokenize = "${TASK_SEARCH_TOKENIZER}"
    );
    CREATE TABLE task_search_queue (
      kind TEXT NOT NULL,
      ref TEXT NOT NULL,
      PRIMARY KEY (kind, ref)
    ) WITHOUT ROWID;
    CREATE TABLE task_search_fill (id INTEGER PRIMARY KEY CHECK (id = 1), after_rowid INTEGER);
    INSERT INTO task_search_fill (id, after_rowid) VALUES (1, 0);
  `);
  createTriggers(db);
}

/** Whether this record has the index: one opened at an earlier migration has not. */
export function hasTaskSearchIndex(db: AppDatabase): boolean {
  return (
    db
      // i18n-exempt: SQL, never shown to a person
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'task_search_fill'")
      .get() !== undefined
  );
}

/** Tasks one fill step reads: a long task's parts are a few hundred rows. */
export const TASK_SEARCH_FILL_TASKS = 25;
/** Queued changes one catch-up step reads. */
export const TASK_SEARCH_DRAIN_ROWS = 200;

type QueueRow = { kind: "task" | "event" | "card" | "ask" | "reply"; ref: string };

/**
 * The one writer of the task search index. A search catches it up before it
 * reads (`catchUp`), and the core runs `step` on separate turns of the main
 * process until nothing is left, so each step's work stays small.
 */
export class TaskSearchIndex {
  constructor(private readonly db: AppDatabase) {
    this.ensureTriggers();
  }

  /**
   * A migration that rebuilds one of the record's tables drops its triggers,
   * and writes made meanwhile were never queued: the triggers come back and
   * the index fills again from nothing.
   */
  private ensureTriggers(): void {
    const names = new Set(
      (
        this.db
          .prepare(
            // i18n-exempt: SQL, never shown to a person
            "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'task_search_%'",
          )
          .all() as { name: string }[]
      ).map((row) => row.name),
    );
    if (Object.keys(TRIGGERS).every((name) => names.has(name))) return;
    this.db.transaction(() => {
      createTriggers(this.db);
      this.clear();
    })();
  }

  private clear(): void {
    // i18n-exempt: SQL, never shown to a person
    this.db.exec(`DELETE FROM task_search; DELETE FROM task_search_parts; DELETE FROM task_search_queue;
      UPDATE task_search_fill SET after_rowid = 0 WHERE id = 1;`);
  }

  /** Whether any queued change or any unfilled task is left. */
  pending(): boolean {
    // i18n-exempt: SQL, never shown to a person
    const queued = prepared(this.db, "SELECT 1 FROM task_search_queue LIMIT 1").get();
    return queued !== undefined || this.fillCursor() !== null;
  }

  /** Whether every task has been filled in once. */
  filled(): boolean {
    return this.fillCursor() === null;
  }

  private fillCursor(): number | null {
    // i18n-exempt: SQL, never shown to a person
    const row = prepared(this.db, "SELECT after_rowid FROM task_search_fill WHERE id = 1").get() as
      | { after_rowid: number | null }
      | undefined;
    return row ? row.after_rowid : null;
  }

  /**
   * Catch up with at most `limit` queued changes, oldest kinds first, in one
   * transaction; answers whether more are queued.
   */
  catchUp(limit = TASK_SEARCH_DRAIN_ROWS): boolean {
    return this.db.transaction(() => {
      // i18n-exempt: SQL, never shown to a person
      const rows = prepared(this.db, "SELECT kind, ref FROM task_search_queue LIMIT ?").all(
        limit + 1,
      ) as QueueRow[];
      // i18n-exempt: SQL, never shown to a person
      const forget = prepared(this.db, "DELETE FROM task_search_queue WHERE kind = ? AND ref = ?");
      for (const row of rows.slice(0, limit)) {
        forget.run(row.kind, row.ref);
        this.apply(row);
      }
      return rows.length > limit;
    })();
  }

  /** Fill the next few tasks a first start has not reached; answers whether more are left. */
  fillStep(limit = TASK_SEARCH_FILL_TASKS): boolean {
    return this.db.transaction(() => {
      const after = this.fillCursor();
      if (after === null) return false;
      const tasks = prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        "SELECT rowid, id FROM tasks WHERE rowid > ? ORDER BY rowid LIMIT ?",
      ).all(after, limit) as { rowid: number; id: string }[];
      for (const task of tasks) this.writeTask(task.id);
      const last = tasks.at(-1);
      // i18n-exempt: SQL, never shown to a person
      prepared(this.db, "UPDATE task_search_fill SET after_rowid = ? WHERE id = 1").run(
        tasks.length < limit || !last ? null : last.rowid,
      );
      return tasks.length === limit;
    })();
  }

  /** One step of background work: queued changes first, then the fill. */
  step(): boolean {
    if (this.catchUp()) return true;
    return this.fillStep();
  }

  /** Everything at once: for tests and a rebuild's comparison, never the main process at start. */
  catchUpAll(): void {
    while (this.step()) {}
  }

  /** The index built again from nothing, from the record as it stands. */
  rebuild(): void {
    this.db.transaction(() => {
      this.clear();
      // i18n-exempt: SQL, never shown to a person
      prepared(this.db, "UPDATE task_search_fill SET after_rowid = NULL WHERE id = 1").run();
      // i18n-exempt: SQL, never shown to a person
      for (const { id } of this.db.prepare("SELECT id FROM tasks ORDER BY rowid").all() as {
        id: string;
      }[])
        this.writeTask(id);
    })();
  }

  private apply(row: QueueRow): void {
    switch (row.kind) {
      case "task": {
        // A task that is gone takes every part of its with it.
        const parts = taskParts(this.db, row.ref);
        if (parts.length === 0) {
          this.removeTask(row.ref);
          return;
        }
        if (!this.reached(row.ref)) return;
        // A task new to the index, such as one an import brings, is written
        // whole: rows already saved for it were never written as its parts.
        const known = prepared(
          this.db,
          // i18n-exempt: SQL, never shown to a person
          "SELECT 1 FROM task_search_parts WHERE task_id = ? LIMIT 1",
        ).get(row.ref);
        if (!known) {
          this.writeTask(row.ref);
          return;
        }
        this.replace(
          ["title", "goal"].map((source) => ({ source, ref: row.ref })),
          parts,
        );
        return;
      }
      case "event": {
        const part = reportPart(this.db, Number(row.ref));
        this.replace([{ source: "report", ref: row.ref }], this.reachedParts(part ? [part] : []));
        return;
      }
      case "ask": {
        const part = messagePart(this.db, row.ref);
        this.replace([{ source: "message", ref: row.ref }], this.reachedParts(part ? [part] : []));
        return;
      }
      case "reply": {
        const part = replyPart(this.db, Number(row.ref));
        this.replace([{ source: "reply", ref: row.ref }], this.reachedParts(part ? [part] : []));
        return;
      }
      case "card": {
        const parts = cardParts(this.db, row.ref);
        const old = prepared(
          this.db,
          // i18n-exempt: SQL, never shown to a person
          "SELECT source, ref FROM task_search_parts WHERE source IN ('card', 'closing', 'answer') AND ref = ?",
        ).all(row.ref) as { source: string; ref: string }[];
        this.replace(old, this.reachedParts(parts));
        // A card that moved to another task, or went, moves its thread with it.
        for (const { id } of prepared(
          this.db,
          // i18n-exempt: SQL, never shown to a person
          "SELECT id FROM card_messages WHERE card_id = ?",
        ).all(row.ref) as { id: number }[])
          this.apply({ kind: "reply", ref: String(id) });
        return;
      }
    }
  }

  /**
   * Whether the first fill has reached this task: one it has not yet reached
   * is written whole when it gets there, so a change to it waits until then.
   */
  private reached(taskId: string): boolean {
    const after = this.fillCursor();
    if (after === null) return true;
    // i18n-exempt: SQL, never shown to a person
    const row = prepared(this.db, "SELECT rowid FROM tasks WHERE id = ?").get(taskId) as
      | { rowid: number }
      | undefined;
    return row !== undefined && row.rowid <= after;
  }

  private reachedParts(parts: TaskSearchPartWords[]): TaskSearchPartWords[] {
    return parts.filter((part) => this.reached(part.taskId));
  }

  private writeTask(taskId: string): void {
    this.removeTask(taskId);
    for (const part of allTaskParts(this.db, taskId)) this.insert(part);
  }

  private removeTask(taskId: string): void {
    // i18n-exempt: SQL, never shown to a person
    const ids = prepared(this.db, "SELECT id FROM task_search_parts WHERE task_id = ?").all(
      taskId,
    ) as { id: number }[];
    for (const { id } of ids) this.removeRow(id);
  }

  private replace(old: { source: string; ref: string }[], parts: TaskSearchPartWords[]): void {
    for (const key of old) {
      const row = prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        "SELECT id FROM task_search_parts WHERE source = ? AND ref = ?",
      ).get(key.source, key.ref) as { id: number } | undefined;
      if (row) this.removeRow(row.id);
    }
    for (const part of parts) {
      const row = prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        "SELECT id FROM task_search_parts WHERE source = ? AND ref = ?",
      ).get(part.source, part.ref) as { id: number } | undefined;
      if (row) this.removeRow(row.id);
      this.insert(part);
    }
  }

  private removeRow(id: number): void {
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "DELETE FROM task_search WHERE rowid = ?").run(id);
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "DELETE FROM task_search_parts WHERE id = ?").run(id);
  }

  private insert(part: TaskSearchPartWords): void {
    if (!part.words.trim()) return;
    const { lastInsertRowid } = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "INSERT INTO task_search_parts (task_id, source, ref) VALUES (?, ?, ?)",
    ).run(part.taskId, part.source, part.ref);
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "INSERT INTO task_search (rowid, words) VALUES (?, ?)").run(
      lastInsertRowid,
      indexWords(part.words),
    );
  }
}

/** How often an idle index looks for changes the record's writes queued. */
export const TASK_SEARCH_IDLE_MS = 1_000;

/**
 * Keep the index caught up on separate turns of the main process: each turn
 * takes one small step (`TaskSearchIndex.step`), so other work runs between
 * them, and an idle index looks again every `idleMs`. Answers its cancel.
 */
export function scheduleTaskSearchIndex(
  index: TaskSearchIndex,
  options: { idleMs?: number; log?: (line: string) => void; open?: () => boolean } = {},
): () => void {
  const idleMs = options.idleMs ?? TASK_SEARCH_IDLE_MS;
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fillStart = index.filled() ? undefined : performance.now();
  let fillLogged = fillStart === undefined;
  const later = (ms: number) => {
    if (cancelled) return;
    timer = setTimeout(turn, ms);
    timer.unref?.();
  };
  const turn = () => {
    timer = undefined;
    if (cancelled || options.open?.() === false) return;
    let more = false;
    try {
      more = index.step();
    } catch (caught) {
      options.log?.(`[tasks] the word index did not catch up: ${String(caught)}`);
    }
    if (!fillLogged && index.filled() && fillStart !== undefined) {
      fillLogged = true;
      options.log?.(
        `[tasks] the word index took in every task in ${Math.round(performance.now() - fillStart)} ms`,
      );
    }
    later(more ? 0 : idleMs);
  };
  later(0);
  return () => {
    cancelled = true;
    if (timer) clearTimeout(timer);
  };
}
