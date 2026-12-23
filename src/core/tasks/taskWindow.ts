import { type ReviewWindow, reviewWindowWords } from "@shared/reviewWindow";
import { readerResolvedEvent } from "../orchestrator/readerData";
import type { TaskEvent, TaskEventActor } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import { FIRSTMATE_USAGE_TASK_ID, type WindowUsageRow } from "../storage/usageStore";
import type { TaskService } from "./taskService";

/**
 * A review window's read of the task record (docs/axi-commands.md, "Reading
 * a review window"): each task updated inside the window with what happened
 * to it there, and the window's token use from the usage ledger. Decisions
 * and token use count only what is dated inside the window, so a page's
 * rows and the summary add up to the ledger's own rows for that window.
 */

/** Token use as the ledger sums it: counts left out add nothing, cost only priced rows. */
export type WindowTokens = {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  /** Estimated US dollars over the priced rows; null when none was priced. */
  cost: number | null;
  /** Ledger rows summed. */
  records: number;
};

export type WindowModelTokens = WindowTokens & { provider: string | null; model: string | null };

/** What a window row adds to a task's list row. */
export type TaskWindowFields = {
  /** Each card about the task the captain or its author closed inside the window. */
  decisions: {
    event_id: number;
    at: string;
    text: string;
    by: TaskEventActor;
    /** The choice (`action`), how it ended, the answers to the card's questions and what the field sent. */
    data: Record<string, unknown> | null;
  }[];
  /** The automation rule its work came from. */
  rule?: { id: string; name?: string };
  /** Its token use inside the window, by model. */
  usage?: WindowTokens & { models: WindowModelTokens[] };
};

/** The first page's account of the window's token use. */
export type TaskWindowSummary = {
  since: string;
  until: string;
  /** Tasks updated inside the window. */
  tasks: number;
  /** Every ledger row dated inside the window. */
  tokens: WindowTokens;
  by_project: (WindowTokens & { project: string })[];
  by_rule: (WindowTokens & { rule: string; name?: string })[];
  by_model: WindowModelTokens[];
  /** The first mate's own turns. */
  first_mate: WindowTokens;
  /** Rows under no task of the record, such as a question asked about none. */
  other?: WindowTokens;
};

const empty = (): WindowTokens => ({
  input: 0,
  output: 0,
  cache_read: 0,
  cache_write: 0,
  cost: null,
  records: 0,
});

function add(into: WindowTokens, row: WindowUsageRow): void {
  into.input += row.input;
  into.output += row.output;
  into.cache_read += row.cacheRead;
  into.cache_write += row.cacheWrite;
  if (row.cost !== null) into.cost = (into.cost ?? 0) + row.cost;
  into.records += row.records;
}

/** The busiest first, by every token it read and wrote. */
function heaviest<T extends WindowTokens>(rows: Iterable<T>): T[] {
  const size = (row: WindowTokens) => row.input + row.output + row.cache_read + row.cache_write;
  return [...rows].sort((a, b) => size(b) - size(a));
}

/** The rule a task's work came from, a program part's through its program, in one origin read. */
export function windowRuleOf(tasks: TaskService, taskId: string): TaskWindowFields["rule"] {
  const run = tasks.capture.automationRunKept(taskId)?.run;
  if (!run) return undefined;
  return { id: run.ruleId, ...(run.name ? { name: run.name } : {}) };
}

/**
 * A closed card as every task read serves it: a reader's card words marked
 * as a reader's, and without the card evidence alias a newer event carries
 * (`observation`), which is the unified timeline's, not the reader's.
 */
export function servedDecision(
  record: TaskRecord,
  resolved: TaskEvent,
): Omit<TaskWindowFields["decisions"][number], "at"> {
  const event =
    record.shape?.unsafe_data_reader === true ? readerResolvedEvent(record.id, resolved) : resolved;
  return { event_id: event.id, text: event.text, by: event.actor, data: decisionData(event.data) };
}

function decisionData(data: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!data || !("observation" in data)) return data;
  const { observation: _alias, ...rest } = data;
  return rest;
}

/** The task's decisions dated inside the window, read by its kind and time index. */
export function windowDecisions(
  tasks: TaskService,
  record: TaskRecord,
  window: ReviewWindow,
): TaskWindowFields["decisions"] {
  return tasks
    .eventsOfKindBetween(record.id, "card_resolved", window.since, window.until)
    .map((event) => ({ ...servedDecision(record, event), at: new Date(event.at).toISOString() }));
}

/** Each task's token use by model, from the window's ledger rows. */
export function windowUsageByTask(
  rows: readonly WindowUsageRow[],
): Map<string, NonNullable<TaskWindowFields["usage"]>> {
  const out = new Map<string, NonNullable<TaskWindowFields["usage"]>>();
  for (const row of rows) {
    let task = out.get(row.taskId);
    if (!task) {
      task = { ...empty(), models: [] };
      out.set(row.taskId, task);
    }
    add(task, row);
    const model: WindowModelTokens = { provider: row.provider, model: row.model, ...empty() };
    add(model, row);
    task.models.push(model);
  }
  for (const task of out.values()) task.models = heaviest(task.models);
  return out;
}

/**
 * The window's summary from every ledger row dated inside it: each row once
 * in the total, once by model, and once by its task's project, the first
 * mate's own turns or other; a task's rule adds it once more by rule.
 */
export function windowSummary(
  tasks: TaskService,
  window: ReviewWindow,
  total: number,
  rows: readonly WindowUsageRow[],
): TaskWindowSummary {
  const tokens = empty();
  const firstMate = empty();
  const other = empty();
  const projects = new Map<string, WindowTokens & { project: string }>();
  const rules = new Map<string, WindowTokens & { rule: string; name?: string }>();
  const models = new Map<string, WindowModelTokens>();
  const ids = [...new Set(rows.map((row) => row.taskId))].filter(
    (id) => id !== FIRSTMATE_USAGE_TASK_ID,
  );
  const records = new Map(tasks.getMany(ids).map((record) => [record.id, record]));
  const projectKeys = new Map(tasks.projects.list().map((entry) => [entry.id, entry.key]));
  const ruleOf = new Map<string, TaskWindowFields["rule"]>();
  for (const row of rows) {
    add(tokens, row);
    const modelKey = JSON.stringify([row.provider, row.model]);
    const model = models.get(modelKey) ?? { provider: row.provider, model: row.model, ...empty() };
    add(model, row);
    models.set(modelKey, model);
    if (row.taskId === FIRSTMATE_USAGE_TASK_ID) {
      add(firstMate, row);
      continue;
    }
    const record = records.get(row.taskId);
    if (!record) {
      add(other, row);
      continue;
    }
    const project = projectKeys.get(record.projectId) ?? record.projectId;
    const byProject = projects.get(project) ?? { project, ...empty() };
    add(byProject, row);
    projects.set(project, byProject);
    if (!ruleOf.has(record.id)) ruleOf.set(record.id, windowRuleOf(tasks, record.id));
    const rule = ruleOf.get(record.id);
    if (rule) {
      const byRule = rules.get(rule.id) ?? {
        rule: rule.id,
        ...(rule.name ? { name: rule.name } : {}),
        ...empty(),
      };
      add(byRule, row);
      rules.set(rule.id, byRule);
    }
  }
  return {
    ...reviewWindowWords(window),
    tasks: total,
    tokens,
    by_project: heaviest(projects.values()),
    by_rule: heaviest(rules.values()),
    by_model: heaviest(models.values()),
    first_mate: firstMate,
    ...(other.records > 0 ? { other } : {}),
  };
}
