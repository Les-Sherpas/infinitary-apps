import type { DecisionAnswer, DecisionQuestion, DecisionState } from "@shared/decisions";
import type { Said } from "@shared/i18n/said";
import type { HoursWatch } from "@shared/placement";
import type { TaskRecord } from "../storage/taskRecords";
import { quarterHourOf } from "./computerChoice";
import { HoursEnd, type HoursEndComputer, type HoursEndHost } from "./hoursEnd";

/**
 * A stand-in for the crew around the hours-end sweep: tasks as the record
 * keeps them, the person's computers, and a decision model the test
 * scripts. A move it is asked for lands at once on the computer asked, the
 * way the move path's commit moves the record and keeps its watch without
 * a pause (`commitComputerMove`), unless `moves` is false.
 */
export const MINI: HoursEndComputer = {
  computerId: "875ece86-3e09-4c54-a108-15fafad9b31b",
  // i18n-exempt: a test computer's name
  name: "Kun's Mac mini",
  here: false,
  using: false,
};
export const MACBOOK: HoursEndComputer = {
  computerId: null,
  // i18n-exempt: a test computer's name
  name: "Kun's MacBook Pro",
  here: true,
  using: true,
};

export type TaskFacts = { automatic: boolean; kept: boolean; safePause: boolean };

export type Answerer = (
  facts: Record<string, string>,
  questions: Record<string, DecisionQuestion>,
) => Record<string, string>;

export type Seen =
  | { kind: "call"; on: string | null; quarter: number; tasks: string[] }
  | { kind: "move"; taskId: string; to: string | null; quarter: number; facts: TaskFacts }
  | { kind: "pause"; taskId: string; quarter: number; facts: TaskFacts; text: string; said: Said }
  | { kind: "resume"; taskId: string; quarter: number; text?: string };

export function hoursTask(id: string, title: string, on: string | null): TaskRecord {
  return {
    id,
    key: id.toUpperCase(),
    title,
    prompt: title,
    kind: "work",
    status: "active",
    repoId: "ledger",
    sessionFile: `/sessions/${id}.jsonl`,
    branch: `inf/${id}`,
    deviceId: on,
    shape: { hours_watch: { clock: true } },
  } as unknown as TaskRecord;
}

export function hoursHost(input: {
  tasks: TaskRecord[];
  directions: string[];
  answer: Answerer;
  facts: (taskId: string) => TaskFacts;
  now: () => number;
  moves?: boolean;
  readsHours?: boolean;
}): { sweep: HoursEnd; seen: Seen[] } {
  const seen: Seen[] = [];
  const records = new Map(input.tasks.map((task) => [task.id, task]));
  const quarter = () => quarterHourOf(input.now());
  const host: HoursEndHost = {
    now: input.now,
    zone: () => "America/Los_Angeles",
    models: {
      allowsUse: () => true,
      decide: async (_caller, state: DecisionState, questions) => {
        const runsOn = String(state.facts?.runs_on ?? "");
        const on = runsOn.startsWith(MINI.name) ? MINI.computerId : MACBOOK.computerId;
        seen.push({
          kind: "call",
          on,
          quarter: quarter(),
          tasks: Object.entries(state.facts ?? {})
            .filter(([key]) => key.startsWith("task_"))
            .map(([, value]) => String(value).split("\n")[0]?.replace("title: ", "") ?? ""),
        });
        const values = input.answer(state.facts as Record<string, string>, questions);
        return Object.fromEntries(
          Object.entries(values).map(([key, value]): [string, DecisionAnswer] => [
            key,
            {
              value,
              outcome: value === "unsure" ? "abstained" : "answered",
              version: "he1-x",
              source: "anthropic-claude/claude-haiku-5-5",
            },
          ]),
        );
      },
    },
    readsHours: () => input.readsHours ?? true,
    active: () => [...records.values()],
    directions: () => input.directions,
    describe: (record) => ({ goal: record.prompt, delivers: "change", project: "ledger" }),
    computers: () => [MACBOOK, MINI],
    inReach: () => true,
    automatic: (record) => input.facts(record.id).automatic,
    kept: (record) => input.facts(record.id).kept,
    safePause: (taskId) => input.facts(taskId).safePause,
    takes: async () => true,
    move: async (record, to) => {
      seen.push({
        kind: "move",
        taskId: record.id,
        to,
        quarter: quarter(),
        facts: input.facts(record.id),
      });
      if (input.moves === false) return;
      const now = records.get(record.id) as TaskRecord;
      const { paused: _gone, ...watch } = now.shape?.hours_watch ?? {};
      records.set(record.id, {
        ...now,
        deviceId: to,
        shape: { ...now.shape, hours_watch: watch } as TaskRecord["shape"],
      });
    },
    setWatch: (taskId, watch: HoursWatch | null, line) => {
      const now = records.get(taskId) as TaskRecord;
      const was = now.shape?.hours_watch?.paused;
      if (watch?.paused && !was && line)
        seen.push({
          kind: "pause",
          taskId,
          quarter: quarter(),
          facts: input.facts(taskId),
          text: line.text,
          said: line.said,
        });
      if (!watch?.paused && was)
        seen.push({
          kind: "resume",
          taskId,
          quarter: quarter(),
          ...(line ? { text: line.text } : {}),
        });
      const shape = { ...now.shape };
      if (watch) shape.hours_watch = watch;
      else delete shape.hours_watch;
      records.set(taskId, { ...now, shape: shape as TaskRecord["shape"] });
    },
    deliver: () => {},
    nameOf: (computerId) => (computerId === MINI.computerId ? MINI.name : MACBOOK.name),
  };
  return { sweep: new HoursEnd(host), seen };
}
