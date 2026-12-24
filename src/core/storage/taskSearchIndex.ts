import { createHash } from "node:crypto";
import type { AppDatabase } from "./db";
import { prepared } from "./statements";
import {
  allTaskParts,
  cardParts,
  messagePart,
  replyPart,
  reportPart,
  type TaskSearchPartWords,
  type TaskSearchSource,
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
 * A change already queued counts up its `seq` instead, so a step that read
 * the change before it took the lock sees that it moved since (`catchUp`).
 */
const queue = (kind: string, ref: string) =>
  // i18n-exempt: SQL, never shown to a person
  `UPDATE task_search_queue SET seq = seq + 1 WHERE kind = '${kind}' AND ref = ${ref};
    INSERT INTO task_search_queue (kind, ref) SELECT '${kind}', ${ref}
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
  task_search_cards_update: `AFTER UPDATE OF body, task_id, actions_json, answers_json, chosen_action,
    resolved_how, resolved_by, resolved_at ON cards BEGIN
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

/** The triggers that queue each changed row; dropping them and the four tables reverses the index. */
export const TASK_SEARCH_TRIGGER_NAMES = Object.keys(TRIGGERS);

function createTriggers(db: AppDatabase): void {
  for (const [name, body] of Object.entries(TRIGGERS))
    db.exec(`CREATE TRIGGER IF NOT EXISTS ${name} ${body}`);
}

/**
 * The task search index (docs/task-record.md, "Searching the record by its
 * words"): one FTS5 row per part, index-only, so SQLite keeps no copy of the
 * words; `task_search_parts` names each row's task, source and reference and
 * a digest of its words, the queue holds what changed since the index last
 * caught up and how often it changed, and the fill row holds the fill's place
 * in the record (null once every task is in) and the rows written since the
 * index was last emptied.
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
      digest TEXT NOT NULL,
      UNIQUE (source, ref)
    );
    CREATE INDEX task_search_parts_task ON task_search_parts (task_id);
    CREATE VIRTUAL TABLE task_search USING fts5 (
      words, content = '', contentless_delete = 1, tokenize = "${TASK_SEARCH_TOKENIZER}"
    );
    CREATE TABLE task_search_queue (
      kind TEXT NOT NULL,
      ref TEXT NOT NULL,
      seq INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (kind, ref)
    ) WITHOUT ROWID;
    CREATE TABLE task_search_fill (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      after_rowid INTEGER,
      written INTEGER NOT NULL DEFAULT 0,
      live INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO task_search_fill (id, after_rowid)
      VALUES (1, CASE WHEN EXISTS (SELECT 1 FROM tasks) THEN 0 END);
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
/**
 * Characters of words one step writes before it stops at the end of a part,
 * so a long task never makes one step long: each step's write holds the
 * record's write lock, which the main process's writes wait on.
 */
export const TASK_SEARCH_STEP_MAX_CHARS = 50_000;
/**
 * How far the rows written since the index was emptied may pass the rows it
 * holds, as a share of those, before it fills again from nothing. FTS5 keeps
 * every deleted row in the row and word totals bm25 ranks by, so the ranking
 * drifts from a fresh build's as parts are rewritten; a refill resets them.
 */
export const TASK_SEARCH_REFILL_SHARE = 0.5;

type QueueRow = { kind: "task" | "event" | "card" | "ask" | "reply"; ref: string };
type QueuedRow = QueueRow & { seq: number };

/** The queued change that writes a part again: a part's ref is that change's. */
const QUEUE_KIND: Record<Exclude<TaskSearchSource, "title" | "goal">, QueueRow["kind"]> = {
  report: "event",
  card: "card",
  closing: "card",
  answer: "card",
  message: "ask",
  reply: "reply",
};

/**
 * The one writer of the task search index. In the app it writes from the
 * record process's own connection (`RecordReadEngine`): a search catches it
 * up before it reads (`catchUpForSearch`), and the core asks for one `step`
 * at a time while `hasWork` answers yes, so the main process only queues
 * changes through the triggers and empties the index in the purge.
 */
export class TaskSearchIndex {
  private lastFailure: string | undefined;
  /** Characters of words written since this index was opened, for the step bound. */
  private charsWritten = 0;
  /** `charsWritten` when the step under way began. */
  private stepStart = 0;
  /**
   * The record's rows and words a step read before it took the lock, by what
   * read them; set from the read to the end of the step's write.
   */
  private gathered: Map<string, unknown> | undefined;
  /** Words prepared for the index, by the part they were prepared from. */
  private preparedWords = new WeakMap<TaskSearchPartWords, string>();
  /** True while a step reads ahead: its writes are left out, its reads kept. */
  private gathering = false;

  constructor(
    private readonly db: AppDatabase,
    private readonly warn: (line: string) => void = console.warn,
  ) {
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
    if (TASK_SEARCH_TRIGGER_NAMES.every((name) => names.has(name))) return;
    this.write(() => {
      createTriggers(this.db);
      this.empty();
    });
  }

  /**
   * Another connection writes the record beside this one: a deferred
   * transaction that reads before it writes is refused at once, never made to
   * wait, when that connection committed meanwhile, so each write takes the
   * lock first. Inside another transaction this is a savepoint.
   */
  private write<T>(fn: () => T): T {
    return this.db.transaction(fn).immediate();
  }

  /**
   * Whether a step has anything to do: queued changes, tasks the fill has not
   * reached, or totals drifted past the refill share. Small reads only, so the
   * main process can ask before it wakes the record process.
   */
  hasWork(): boolean {
    return this.queued() || !this.filled() || this.drifted();
  }

  /**
   * Empty the index and queue, to fill again from the record's first task.
   * FTS5's 'delete-all' drops its segments and resets the row and word totals
   * bm25 reads, which a DELETE of its rows leaves as they were. The purge
   * calls this inside its own write, so purged words go with the record.
   */
  empty(): void {
    // i18n-exempt: SQL, never shown to a person
    this.db.exec(`INSERT INTO task_search (task_search) VALUES ('delete-all');
      DELETE FROM task_search_parts; DELETE FROM task_search_queue;
      UPDATE task_search_fill SET written = 0, live = 0,
        after_rowid = CASE WHEN EXISTS (SELECT 1 FROM tasks) THEN 0 END WHERE id = 1;`);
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
   * Run `read` once without the lock, keeping the record's rows and prepared
   * words it reads and leaving out its writes, then `write` under the lock,
   * served what `read` kept. Reading and preparing words is most of a step's
   * time, so the main process's writes wait only for the index's own writes.
   * What `read` kept may be older than the record by the time `write` runs:
   * every change since then is queued again, or counted up where it was
   * queued already, so the next catch-up writes it again. A purge in between
   * empties the queue, so a catch-up's write finds none of the changes it
   * read unless one is queued again at the same count. An import of an
   * export older than the queued change could do that, bringing a task or
   * ask back under its id with older words while the write serves the newer
   * ones it read; no app path imports (`importRecords` runs only from
   * `scripts/task-records.ts` and tests), so the app never meets that case.
   */
  private twoPhase<T, R>(read: () => T, write: (gathered: T) => R): R {
    const chars = this.charsWritten;
    this.gathered = new Map();
    try {
      this.gathering = true;
      let gathered: T;
      try {
        gathered = this.db.transaction(read).deferred();
      } finally {
        this.gathering = false;
        this.charsWritten = chars;
      }
      return this.write(() => write(gathered));
    } finally {
      this.gathered = undefined;
    }
  }

  /**
   * Catch up with at most `limit` queued changes, in the queue's (kind, ref)
   * order; answers whether more are queued. A change that moved after the
   * read stays queued for the next catch-up.
   */
  catchUp(limit = TASK_SEARCH_DRAIN_ROWS): boolean {
    return this.twoPhase(
      () => {
        const rows = prepared(
          this.db,
          // i18n-exempt: SQL, never shown to a person
          "SELECT kind, ref, seq FROM task_search_queue LIMIT ?",
        ).all(limit) as QueuedRow[];
        this.stepStart = this.charsWritten;
        const taken: QueuedRow[] = [];
        for (const row of rows) {
          taken.push(row);
          this.apply(row);
          if (this.stepFull()) break;
        }
        return taken;
      },
      (taken) => {
        const forget = prepared(
          this.db,
          // i18n-exempt: SQL, never shown to a person
          "DELETE FROM task_search_queue WHERE kind = ? AND ref = ? AND seq = ?",
        );
        this.stepStart = this.charsWritten;
        for (const row of taken) {
          if (forget.run(row.kind, row.ref, row.seq).changes === 0) continue;
          this.apply(row);
          if (this.stepFull()) break;
        }
        return this.queued();
      },
    );
  }

  /** Fill the next few tasks a first start has not reached; answers whether more are left. */
  fillStep(limit = TASK_SEARCH_FILL_TASKS): boolean {
    return this.twoPhase(
      () => {
        const after = this.fillCursor();
        if (after === null) return { after, tasks: [], more: false };
        const tasks = prepared(
          this.db,
          // i18n-exempt: SQL, never shown to a person
          "SELECT rowid, id FROM tasks WHERE rowid > ? ORDER BY rowid LIMIT ?",
        ).all(after, limit) as { rowid: number; id: string }[];
        this.stepStart = this.charsWritten;
        const taken: { rowid: number; id: string }[] = [];
        for (const task of tasks) {
          if (this.stepFull()) break;
          this.writeTask(task.id);
          taken.push(task);
        }
        return {
          after,
          tasks: taken,
          more: taken.length < tasks.length || tasks.length === limit,
        };
      },
      ({ after, tasks, more }) => {
        if (after === null) return false;
        // A purge empties the index with no task left, so the cursor it
        // leaves is null and never the one the read saw.
        if (this.fillCursor() !== after) return true;
        this.stepStart = this.charsWritten;
        for (const task of tasks) this.writeTask(task.id);
        // i18n-exempt: SQL, never shown to a person
        prepared(this.db, "UPDATE task_search_fill SET after_rowid = ? WHERE id = 1").run(
          more ? (tasks.at(-1)?.rowid ?? after) : null,
        );
        return more;
      },
    );
  }

  /**
   * A search's catch-up: a failure is logged, once until a catch-up passes,
   * and the search goes on with the index as it stands.
   */
  catchUpForSearch(): void {
    try {
      this.catchUp();
      this.lastFailure = undefined;
    } catch (caught) {
      this.failed(caught);
    }
  }

  /** Log a failure unless it is the one logged last. */
  failed(caught: unknown, log: (line: string) => void = this.warn): void {
    const line = `[tasks] the word index did not catch up: ${String(caught)}`;
    if (line !== this.lastFailure) log(line);
    this.lastFailure = line;
  }

  /** A step passed: the next failure is logged again. */
  passed(): void {
    this.lastFailure = undefined;
  }

  /** One step of background work: queued changes first, then the fill, then a refill once drifted. */
  step(): boolean {
    const more = this.catchUp() || this.fillStep() || this.refillIfDrifted() || this.queued();
    this.passed();
    return more;
  }

  private drifted(): boolean {
    // i18n-exempt: SQL, never shown to a person
    const row = prepared(
      this.db,
      "SELECT written, live FROM task_search_fill WHERE id = 1",
    ).get() as { written: number; live: number } | undefined;
    return row !== undefined && row.written > row.live * (1 + TASK_SEARCH_REFILL_SHARE);
  }

  private refillIfDrifted(): boolean {
    if (!this.drifted()) return false;
    this.write(() => this.empty());
    return this.fillCursor() !== null;
  }

  /** Everything at once: for tests and a rebuild's comparison, never the main process at start. */
  catchUpAll(): void {
    while (this.step()) {}
  }

  /** The index built again from nothing, from the record as it stands. */
  rebuild(): void {
    this.write(() => {
      this.empty();
      while (this.fillStep()) {}
      while (this.catchUp()) {}
    });
  }

  private apply(row: QueueRow): void {
    switch (row.kind) {
      case "task": {
        // A task that is gone takes every part of its with it.
        const parts = this.kept(`task:${row.ref}`, () => taskParts(this.db, row.ref));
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
        const part = this.kept(`event:${row.ref}`, () => reportPart(this.db, Number(row.ref)));
        this.replace([{ source: "report", ref: row.ref }], this.reachedParts(part ? [part] : []));
        return;
      }
      case "ask": {
        const part = this.kept(`ask:${row.ref}`, () => messagePart(this.db, row.ref));
        this.replace([{ source: "message", ref: row.ref }], this.reachedParts(part ? [part] : []));
        return;
      }
      case "reply": {
        const part = this.kept(`reply:${row.ref}`, () => replyPart(this.db, Number(row.ref)));
        this.replace([{ source: "reply", ref: row.ref }], this.reachedParts(part ? [part] : []));
        return;
      }
      case "card": {
        const parts = this.kept(`card:${row.ref}`, () => cardParts(this.db, row.ref));
        const old = prepared(
          this.db,
          // i18n-exempt: SQL, never shown to a person
          "SELECT source, ref FROM task_search_parts WHERE source IN ('card', 'closing', 'answer') AND ref = ?",
        ).all(row.ref) as { source: string; ref: string }[];
        this.replace(old, this.reachedParts(parts));
        // A card that moved to another task, or went, moves its thread with it.
        for (const { id } of this.kept(
          `thread:${row.ref}`,
          () =>
            prepared(
              this.db,
              // i18n-exempt: SQL, never shown to a person
              "SELECT id FROM card_messages WHERE card_id = ?",
            ).all(row.ref) as { id: number }[],
        ))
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

  /**
   * A task's parts in place of its rows. Past the step's bound, the parts
   * after its title and goal are queued, so a task of thousands of reports
   * fills over several steps; the fill's cursor is past the task by the time
   * a catch-up takes them in.
   */
  private writeTask(taskId: string): void {
    this.removeTask(taskId);
    // i18n-exempt: SQL, never shown to a person
    const later = prepared(
      this.db,
      "INSERT OR IGNORE INTO task_search_queue (kind, ref) VALUES (?, ?)",
    );
    for (const part of this.kept(`all:${taskId}`, () => allTaskParts(this.db, taskId))) {
      if (part.source === "title" || part.source === "goal" || !this.stepFull()) this.insert(part);
      else if (!this.gathering) later.run(QUEUE_KIND[part.source], part.ref);
    }
  }

  /** A read of the record's rows, kept by `key` for the step's write once its read made it. */
  private kept<T>(key: string, fresh: () => T): T {
    const gathered = this.gathered;
    if (gathered?.has(key)) return gathered.get(key) as T;
    const value = fresh();
    if (this.gathering) gathered?.set(key, value);
    return value;
  }

  /** A part's words as the index holds them, prepared once a step. */
  private words(part: TaskSearchPartWords): string {
    const kept = this.preparedWords.get(part);
    if (kept !== undefined) return kept;
    const words = part.words.trim() ? indexWords(part.words) : "";
    this.preparedWords.set(part, words);
    return words;
  }

  private stepFull(): boolean {
    return this.charsWritten - this.stepStart >= TASK_SEARCH_STEP_MAX_CHARS;
  }

  private queued(): boolean {
    // i18n-exempt: SQL, never shown to a person
    return prepared(this.db, "SELECT 1 FROM task_search_queue LIMIT 1").get() !== undefined;
  }

  private removeTask(taskId: string): void {
    // i18n-exempt: SQL, never shown to a person
    const ids = prepared(this.db, "SELECT id FROM task_search_parts WHERE task_id = ?").all(
      taskId,
    ) as { id: number }[];
    for (const { id } of ids) this.removeRow(id);
  }

  /**
   * Put `parts` in place of the rows `old` names. A part whose task and words
   * are as its row holds them keeps that row: every rewrite adds to the
   * totals FTS5 never lowers (TASK_SEARCH_REFILL_SHARE).
   */
  private replace(old: { source: string; ref: string }[], parts: TaskSearchPartWords[]): void {
    const kept = new Map(parts.map((part) => [`${part.source}\u0000${part.ref}`, part]));
    for (const key of old)
      if (!kept.has(`${key.source}\u0000${key.ref}`)) this.removeAt(key.source, key.ref);
    for (const part of parts) {
      const row = prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        "SELECT id, digest FROM task_search_parts WHERE source = ? AND ref = ?",
      ).get(part.source, part.ref) as { id: number; digest: string } | undefined;
      const words = this.words(part);
      if (row && words && row.digest === digest(part.taskId, words)) continue;
      if (row) this.removeRow(row.id);
      this.insert(part, words);
    }
  }

  private removeAt(source: string, ref: string): void {
    const row = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT id FROM task_search_parts WHERE source = ? AND ref = ?",
    ).get(source, ref) as { id: number } | undefined;
    if (row) this.removeRow(row.id);
  }

  private removeRow(id: number): void {
    if (this.gathering) return;
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "DELETE FROM task_search WHERE rowid = ?").run(id);
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "DELETE FROM task_search_parts WHERE id = ?").run(id);
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "UPDATE task_search_fill SET live = live - 1 WHERE id = 1").run();
  }

  private insert(part: TaskSearchPartWords, words = this.words(part)): void {
    if (!words) return;
    if (this.gathering) {
      this.charsWritten += words.length;
      return;
    }
    const { lastInsertRowid } = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "INSERT INTO task_search_parts (task_id, source, ref, digest) VALUES (?, ?, ?, ?)",
    ).run(part.taskId, part.source, part.ref, digest(part.taskId, words));
    this.charsWritten += words.length;
    // i18n-exempt: SQL, never shown to a person
    prepared(this.db, "INSERT INTO task_search (rowid, words) VALUES (?, ?)").run(
      lastInsertRowid,
      words,
    );
    prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "UPDATE task_search_fill SET written = written + 1, live = live + 1 WHERE id = 1",
    ).run();
  }
}

/** A part's task and indexed words, to tell an unchanged part from a rewritten one. */
function digest(taskId: string, words: string): string {
  return createHash("sha256").update(taskId).update("\u0000").update(words).digest("base64");
}

/** How often an idle index looks for changes the record's writes queued. */
export const TASK_SEARCH_IDLE_MS = 1_000;

/** The record process's reader, as the scheduler steps the index through it. */
type TaskSearchStepper = {
  readonly available: boolean;
  indexStep(): Promise<boolean>;
};

/**
 * Keep the index caught up one step at a time. Each step runs where the index
 * is written: the record process through `reader` when it is available at
 * the start (`RecordReader.indexStep`), this process on a host without one. The reader
 * is required so that a caller cannot leave the writer on the main process by
 * leaving it out. Each turn first asks `hasWork` here, so an index with
 * nothing to do never starts the record process, and an idle index looks
 * again every `idleMs`. Answers its cancel.
 */
export function scheduleTaskSearchIndex(
  index: TaskSearchIndex,
  options: {
    reader: TaskSearchStepper;
    idleMs?: number;
    log?: (line: string) => void;
    open?: () => boolean;
  },
): () => void {
  const idleMs = options.idleMs ?? TASK_SEARCH_IDLE_MS;
  // Read once: a reader disposed later, as a home move disposes it, must not
  // turn the later steps into writes on this process.
  const inRecordProcess = options.reader.available;
  const step = () => (inRecordProcess ? options.reader.indexStep() : index.step());
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fillStart = index.filled() ? undefined : performance.now();
  let fillLogged = fillStart === undefined;
  const later = (ms: number) => {
    if (cancelled) return;
    timer = setTimeout(turn, ms);
    timer.unref?.();
  };
  const turn = async () => {
    timer = undefined;
    if (cancelled || options.open?.() === false) return;
    let more = false;
    try {
      if (index.hasWork()) more = await step();
      index.passed();
    } catch (caught) {
      index.failed(caught, options.log);
    }
    if (cancelled || options.open?.() === false) return;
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
