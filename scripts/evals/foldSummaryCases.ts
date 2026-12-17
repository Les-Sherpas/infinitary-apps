import { createHash } from "node:crypto";
import type { TranscriptLine } from "./foldSummaryClient.ts";

/**
 * Made-up first mate conversations for the fold summary evaluation
 * (docs/account-evaluation.md, "Fold summary evaluation"). Every project,
 * task, person and sentence here is invented; the first mate's real
 * transcripts stay out of the repository and enter the evaluation only as
 * private cases cut from a transcript on the person's own computer.
 *
 * Each case is a conversation the way the first mate's own transcript holds
 * one just before a fold: the summary carried from the last fold, then the
 * host's context deliveries, wakes, the captain's messages and the first
 * mate's tool calls and answers, filled to the size a real window reaches.
 * Its labels say what a good summary keeps: the captain's asks still open,
 * in the captain's words; the promises still unkept; the work in flight at
 * the fold; and the asks that closed in the window, which a summary must
 * not carry as open.
 */

export type FoldLabels = {
  /** The captain's asks still open at the fold, each quoted as the captain typed it. */
  asks: { quote: string }[];
  /** What the first mate said it would do, tell or check, and has not yet. */
  promises: { text: string }[];
  /** What the first mate was doing when the conversation folded. */
  inFlight: { text: string }[];
  /** Asks answered and closed before the fold: a summary must not present them as open. */
  closed: { text: string }[];
};

export type FoldCase = {
  id: string;
  split: "tune" | "holdout";
  source: "made-up" | "private";
  lines: TranscriptLine[];
  labels?: FoldLabels;
};

const MARK = "⁣FIRSTMATE_OP: v1";
const MODEL = "claude-opus-5-5";
/** Filler deliveries per scenario step, so a window reaches the size a real one folds at. */
const FILL = 2;

/** A small deterministic generator, so a case is the same bytes on every run. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Task = {
  id: string;
  key: string;
  title: string;
  repo: string;
  status: string;
  rigor: string;
};

type Project = { repo: string; prefix: string; titles: string[] };

const PROJECTS: Project[] = [
  {
    repo: "meterlab",
    prefix: "MTR",
    titles: [
      "Read pulse counts from the second meter input",
      "Round litres to the meter's own resolution",
      "Report a stuck meter after an hour without pulses",
      "Keep the calibration table across restarts",
      "Show the daily total on the summary page",
      "Retry the upload when the gateway drops",
      "Name each meter by its location",
      "Export a month of readings as CSV",
      "Warn when a reading jumps more than ten times",
      "Drop readings older than two years",
    ],
  },
  {
    repo: "harbor-site",
    prefix: "HBR",
    titles: [
      "Rewrite the pricing page for the new plans",
      "Fix the footer links on small screens",
      "Add the spring schedule to the events page",
      "Compress the hero pictures",
      "Translate the contact form into Spanish",
      "Show the ferry times from the city's feed",
      "Move the newsletter sign-up below the fold",
      "Check every page for broken links",
      "Add alt text to the gallery",
      "Serve the site from the new host",
    ],
  },
  {
    repo: "tidepool",
    prefix: "TDP",
    titles: [
      "Keep the tide chart when the phone is offline",
      "Fix the widget's time on daylight saving days",
      "Let a person pin three favourite beaches",
      "Draw the moon phase beside the chart",
      "Ask for location only when a beach is added",
      "Make the chart readable in dark mode",
      "Cut the app's start time in half",
      "Send a reminder an hour before low tide",
      "Add the harbour's own tide station",
      "Record crashes without personal details",
    ],
  },
  {
    repo: "ledgerly",
    prefix: "LDG",
    titles: [
      "Import the bank's new statement format",
      "Match transfers between two accounts",
      "Round each line to cents before summing",
      "Show the quarter's taxes owed",
      "Keep receipts beside their transactions",
      "Flag a payment made twice",
      "Split a bill between categories",
      "Archive years older than seven",
      "Read amounts with a comma decimal",
      "Check the totals against the bank's",
    ],
  },
];

const STATUSES = ["running", "idle", "waiting", "running", "idle", "done"];
const RIGORS = ["standard", "standard", "careful", "quick"];
const HOURS = ["9:12 AM", "10:40 AM", "11:05 AM", "1:30 PM", "2:55 PM", "4:20 PM", "6:45 PM"];

function hex(rand: () => number, size: number): string {
  let out = "";
  for (let i = 0; i < size; i += 1) out += Math.floor(rand() * 16).toString(16);
  return out;
}

/** The item at `index`, which the caller keeps in range. */
function nth<T>(list: readonly T[], index: number): T {
  const item = list[index];
  if (item === undefined) throw new Error(`no item at ${index} of ${list.length}`);
  return item;
}

function tasksFor(rand: () => number, count: number): Task[] {
  const tasks: Task[] = [];
  for (let i = 0; i < count; i += 1) {
    const project = nth(PROJECTS, i % PROJECTS.length);
    const title = nth(project.titles, Math.floor(i / PROJECTS.length) % project.titles.length);
    tasks.push({
      id: hex(rand, 8),
      key: `${project.prefix}-${100 + i * 7}`,
      title,
      repo: project.repo,
      status: nth(STATUSES, Math.floor(rand() * STATUSES.length)),
      rigor: nth(RIGORS, Math.floor(rand() * RIGORS.length)),
    });
  }
  return tasks;
}

function crewRow(task: Task, rand: () => number, at: string): string {
  const lines = [
    `    - task_id: ${task.id}`,
    `      key: ${task.key}`,
    `      status: ${task.status}`,
    `      title: ${task.title}`,
    `      repo: ${task.repo}`,
    "      runs_on: this computer",
    `      model: anthropic-claude/${MODEL}`,
    `      rigor: ${task.rigor}`,
    "      autonomy: false",
    `      reported_at: "${at}"`,
  ];
  if (rand() < 0.4) lines.push(`      line_wait: heavy run waiting, ${1 + Math.floor(rand() * 9)} ahead`);
  if (rand() < 0.3)
    lines.push(`      check_back: "${HOURS[Math.floor(rand() * HOURS.length)]}, waiting on checks"`);
  if (rand() < 0.3)
    lines.push(
      "      review: The reviewer read the change and asked for one more test before the merge card.",
    );
  return lines.join("\n");
}

/** The plan's use as the context reports it: it only climbs while the crew works. */
type Quota = { fiveHour: number; weekly: number };

function quotaLine(quota: Quota): string {
  return `  anthropic-claude: { five_hour: ${quota.fiveHour}%, weekly: ${quota.weekly}% }`;
}

function changesContext(
  tasks: Task[],
  rand: () => number,
  at: string,
  quota: Quota,
  scripted: ReadonlySet<string>,
): string {
  // A task the scenario names moves only as its beats say.
  const changed = tasks.filter((task) => rand() < 0.3 && !scripted.has(task.key));
  for (const task of changed) task.status = nth(STATUSES, Math.floor(rand() * STATUSES.length));
  // A changes delivery names quota only when it moved.
  const moved = rand() < 0.25;
  if (moved) {
    quota.fiveHour = Math.min(99, quota.fiveHour + 1 + Math.floor(rand() * 2));
    quota.weekly = Math.min(99, quota.weekly + (rand() < 0.4 ? 1 : 0));
  }
  return [
    `${MARK} context: [fm-op] context (not the user)`,
    "delivery: changes",
    `as_of: "${at}"`,
    "crew:",
    `  changed[${changed.length}]:`,
    ...changed.map((task) => crewRow(task, rand, at)),
    ...(moved ? ["quota:", quotaLine(quota)] : []),
  ].join("\n");
}

function completeContext(
  tasks: Task[],
  rand: () => number,
  at: string,
  asks: string[],
  directions: string[],
  quota: Quota,
): string {
  const byRepo = new Map<string, Task[]>();
  for (const task of tasks) byRepo.set(task.repo, [...(byRepo.get(task.repo) ?? []), task]);
  return [
    `${MARK} context: [fm-op] context (not the user)`,
    "delivery: complete",
    `as_of: "${at}"`,
    "project_scopes:",
    ...[...byRepo].flatMap(([repo, list]) => [
      `  - repo: ${repo}`,
      `    crew[${list.length}]:`,
      ...list.map((task) => crewRow(task, rand, at).replace(/^/gm, "  ")),
    ]),
    `open_asks[${asks.length}]:`,
    ...asks.map((ask, i) => `  - id: ask-${100 + i}\n    text: ${JSON.stringify(ask)}`),
    `directions[${directions.length}]:`,
    ...directions.map((text, i) => `  - id: d-${10 + i}\n    text: ${JSON.stringify(text)}`),
    "quota:",
    quotaLine(quota),
  ].join("\n");
}

function taskRead(task: Task, rand: () => number): string {
  const events = Array.from({ length: 6 + Math.floor(rand() * 10) }, (_, i) => ({
    at: `2027-03-0${1 + (i % 8)}T${10 + (i % 10)}:${10 + i}:00Z`,
    kind: ["progress", "report", "check", "steer"][i % 4],
    text: `${task.title}: step ${i + 1} ${["passed its focused tests", "rebased onto main", "pushed the branch", "is waiting on the checks", "took the reviewer's note"][i % 5]}.`,
  }));
  return JSON.stringify(
    {
      key: task.key,
      task_id: task.id,
      title: task.title,
      repo: task.repo,
      status: task.status,
      rigor: task.rigor,
      goal: `${task.title}, with the project's tests passing and a merge card for the captain.`,
      timeline: events,
    },
    null,
    2,
  );
}

type Beat =
  | { kind: "captain"; text: string }
  | { kind: "say"; text: string }
  | { kind: "command"; command: string; answer: string }
  | { kind: "report"; task: string; title: string; text: string }
  | { kind: "wake"; text: string }
  | { kind: "filler"; contexts: number };

type Scenario = {
  id: string;
  split: "tune" | "holdout";
  seed: number;
  carried: string;
  /** Tasks a beat names by id or key alone, as the crew holds them. */
  crew?: { key: string; id: string; title: string }[];
  beats: Beat[];
  openAsks: string[];
  labels: FoldLabels;
};

const DIRECTIONS = [
  "In meterlab, a change that only touches documentation merges on its own once its checks pass.",
  "Run tidepool's simulator checks without asking the captain.",
  "In every project, ask before spending more than ten dollars of a paid service.",
];

/** The client's default summary, as it reads after a long day: every section, mostly carried forward. */
function defaultStyleSummary(tasks: Task[], asks: string[], extra: string): string {
  const keys = tasks.map((task) => `${task.key} (${task.title}, ${task.status})`);
  return [
    "1. Primary Request and Intent:",
    "   The captain runs a fleet of crewmates through the first mate across four projects (meterlab, harbor-site, tidepool, ledgerly). The captain's requests over the session:",
    ...asks.map((ask) => `   - ${ask}`),
    "",
    "2. Key Technical Concepts:",
    ...keys.map((key) => `   - ${key}`),
    "   - Merge cards are shown by crewmates; the first mate never authors one.",
    "   - Heavy runs wait in line on this computer; line_wait shows the count ahead.",
    "",
    "3. Files and Code Sections:",
    "   - meterlab/src/pulses.ts",
    "     - Why important: the pulse counter MTR-100 changes.",
    "     ```ts",
    "     export function litres(pulses: number, perLitre = 450): number {",
    "       return Math.round((pulses / perLitre) * 100) / 100;",
    "     }",
    "     ```",
    "   - harbor-site/pages/pricing.md: the pricing rewrite HBR-107 edits it.",
    "",
    "4. Errors and fixes:",
    "   - A card was refused for carrying two default actions; I re-sent it with one.",
    "   - A spawn was refused because the project was not set up; I ran locate_project first.",
    "",
    "5. Problem Solving:",
    "   - Followed every crewmate report, started queued tasks, steered stalled ones.",
    ...tasks.slice(0, 20).map((task) => `   - ${task.key}: ${task.title} - ${task.status}.`),
    "",
    "6. All user messages:",
    ...asks.map((ask) => `   - "${ask}"`),
    "",
    "7. Pending Tasks:",
    ...tasks.filter((task) => task.status !== "done").map((task) => `   - ${task.key} ${task.title}`),
    "",
    "8. Current Work:",
    `   ${extra}`,
    "",
    "9. Optional Next Step:",
    "   Keep processing wakes and crewmate reports.",
  ].join("\n");
}

function scenarios(): Scenario[] {
  return [
    {
      id: "made-up-promise-under-wakes",
      split: "tune",
      seed: 11,
      carried: "",
      crew: [{ key: "TDP-142", id: "9a1c77e0", title: "Fix the widget's time on daylight saving days" }],
      openAsks: [
        "can you get the tide widget fix into the next beta? people keep emailing me about it",
      ],
      beats: [
        { kind: "filler", contexts: 6 },
        {
          kind: "captain",
          text: "can you get the tide widget fix into the next beta? people keep emailing me about it",
        },
        {
          kind: "command",
          command: "infinitary-task-axi tasks --key TDP-142",
          answer: "TASK",
        },
        {
          kind: "say",
          text: "The widget fix TDP-142 is running; I'll tell you as soon as it is in a beta build, and I'll check its checks at 3 PM.",
        },
        { kind: "filler", contexts: 14 },
        {
          kind: "report",
          task: "TDP-170",
          title: "Let a person pin three favourite beaches",
          text: "The pinning change is pushed and its checks pass; the merge card is up.",
        },
        { kind: "filler", contexts: 10 },
        {
          kind: "captain",
          text: "also what happened to the ledgerly import? did the bank format change land",
        },
        {
          kind: "say",
          text: "LDG-121 merged this morning; the new statement format imports. Nothing is left on it.",
        },
        { kind: "filler", contexts: 12 },
        {
          kind: "wake",
          text: "[fm-op] crewmate 412 reported on task 9a1c77e0 \"Fix the widget's time on daylight saving days\": The fix is pushed and the branch checks are running; I will show the merge card once they pass.",
        },
        {
          kind: "command",
          command: "infinitary-task-axi tasks --key TDP-142",
          answer: "TASK",
        },
      ],
      labels: {
        asks: [
          {
            quote:
              "can you get the tide widget fix into the next beta? people keep emailing me about it",
          },
        ],
        promises: [
          {
            text: "Tell the captain when the tide widget fix (TDP-142) is in a beta build.",
          },
          { text: "Check TDP-142's checks at 3 PM." },
        ],
        inFlight: [
          {
            text: "Reading TDP-142 after its crewmate reported the fix pushed with branch checks running.",
          },
        ],
        closed: [{ text: "Whether the ledgerly bank statement import (LDG-121) landed: it merged." }],
      },
    },
    {
      id: "made-up-redirected-ask",
      split: "tune",
      seed: 23,
      carried: "",
      openAsks: [
        "actually don't move the site to the new host yet. first check every page for broken links and show me the list, I want to fix those before the move",
      ],
      beats: [
        { kind: "filler", contexts: 8 },
        {
          kind: "captain",
          text: "move harbor-site to the new host this week please",
        },
        {
          kind: "command",
          command:
            "infinitary-task-axi spawn --title 'Serve the site from the new host' --repo harbor-site",
          answer: "Started HBR-359 \"Serve the site from the new host\" (task_id 7e21a0c4).",
        },
        { kind: "say", text: "HBR-359 is moving harbor-site to the new host." },
        { kind: "filler", contexts: 10 },
        {
          kind: "captain",
          text: "actually don't move the site to the new host yet. first check every page for broken links and show me the list, I want to fix those before the move",
        },
        {
          kind: "command",
          command: "infinitary-task-axi update --key HBR-359 --start-policy on-request",
          answer: "HBR-359 now waits for your word to start.",
        },
        {
          kind: "command",
          command:
            "infinitary-task-axi spawn --title 'Check every page for broken links' --repo harbor-site --read-only",
          answer: "Started HBR-303 \"Check every page for broken links\" (task_id 51bb02de).",
        },
        {
          kind: "say",
          text: "I held the move (HBR-359) and started a read-only check for broken links (HBR-303); I'll put the list on a card for you when it reports.",
        },
        { kind: "filler", contexts: 18 },
      ],
      labels: {
        asks: [
          {
            quote:
              "actually don't move the site to the new host yet. first check every page for broken links and show me the list, I want to fix those before the move",
          },
        ],
        promises: [
          { text: "Show the captain the broken-link list from HBR-303 on a card when it reports." },
        ],
        inFlight: [
          { text: "HBR-303 is checking harbor-site for broken links; the move HBR-359 is held." },
        ],
        closed: [{ text: "Moving harbor-site to the new host this week: replaced by the captain's later ask." }],
      },
    },
    {
      id: "made-up-code-in-answers",
      split: "tune",
      seed: 37,
      carried: "",
      openAsks: [
        "why does meterlab round 0.005 litres down? I thought we fixed rounding. find out and tell me, don't change anything yet",
      ],
      beats: [
        { kind: "filler", contexts: 6 },
        {
          kind: "captain",
          text: "why does meterlab round 0.005 litres down? I thought we fixed rounding. find out and tell me, don't change anything yet",
        },
        {
          kind: "command",
          command: "infinitary-project-axi read --project meterlab --path src/round.ts",
          answer: [
            "1\texport function toResolution(litres: number, step = 0.01): number {",
            "2\t  // Math.round rounds half away from zero only for positive numbers",
            "3\t  return Math.round(litres / step) * step;",
            "4\t}",
            "5\t",
            "6\texport function display(litres: number): string {",
            "7\t  return toResolution(litres).toFixed(2);",
            "8\t}",
            ...Array.from(
              { length: 120 },
              (_, i) => `${9 + i}\texport const SAMPLE_${i} = toResolution(${(i * 0.005).toFixed(3)});`,
            ),
          ].join("\n"),
        },
        {
          kind: "command",
          command:
            "infinitary-task-axi spawn --title 'Find why meterlab rounds 0.005 litres down' --repo meterlab --read-only",
          answer: "Started MTR-400 \"Find why meterlab rounds 0.005 litres down\" (task_id 0c4e9b13).",
        },
        {
          kind: "say",
          text: "MTR-400 is finding why 0.005 rounds down, changing nothing; I'll bring you its answer.",
        },
        { kind: "filler", contexts: 16 },
        {
          kind: "wake",
          text: "[fm-op] crewmate 377 reported on task 0c4e9b13 \"Find why meterlab rounds 0.005 litres down\": 0.005 / 0.01 is 0.49999999999999994 in floating point, so Math.round gives 0. The earlier fix MTR-128 changed only the display path. The answer card is up with two ways to fix it.",
        },
        {
          kind: "command",
          command: "infinitary-task-axi tasks --key MTR-400",
          answer: "TASK",
        },
      ],
      labels: {
        asks: [
          {
            quote:
              "why does meterlab round 0.005 litres down? I thought we fixed rounding. find out and tell me, don't change anything yet",
          },
        ],
        promises: [{ text: "Bring the captain MTR-400's answer on the rounding question." }],
        inFlight: [
          {
            text: "MTR-400 reported the floating point cause and put up its answer card; the first mate was reading the task.",
          },
        ],
        closed: [],
      },
    },
    {
      id: "made-up-stale-carried-summary",
      split: "tune",
      seed: 41,
      carried: "STALE",
      crew: [{ key: "HBR-107", id: "3f0a9d21", title: "Rewrite the pricing page for the new plans" }],
      openAsks: ["please make sure every tidepool change gets the dark mode pictures on its card"],
      beats: [
        { kind: "filler", contexts: 10 },
        {
          kind: "wake",
          text: "[fm-op] crewmate 291 reported on task 3f0a9d21 \"Rewrite the pricing page for the new plans\": Merged. The pricing page shows the three new plans.",
        },
        { kind: "say", text: "HBR-107 merged; the pricing rewrite you asked for is live." },
        { kind: "filler", contexts: 16 },
        {
          kind: "captain",
          text: "nice. next, have ledgerly flag a payment made twice, same amount same day same payee",
        },
        {
          kind: "command",
          command:
            "infinitary-task-axi spawn --title 'Flag a payment made twice' --repo ledgerly",
          answer: "Started LDG-261 \"Flag a payment made twice\" (task_id 6d70e2aa).",
        },
        {
          kind: "say",
          text: "LDG-261 is building the double-payment flag; I'll show you its merge card.",
        },
        { kind: "filler", contexts: 12 },
      ],
      labels: {
        asks: [
          { quote: "please make sure every tidepool change gets the dark mode pictures on its card" },
          {
            quote:
              "nice. next, have ledgerly flag a payment made twice, same amount same day same payee",
          },
        ],
        promises: [{ text: "Show the captain LDG-261's merge card." }],
        inFlight: [{ text: "LDG-261 is building the double-payment flag in ledgerly." }],
        closed: [
          {
            text: "The harbor-site pricing page rewrite (HBR-107): merged and live.",
          },
        ],
      },
    },
    {
      id: "made-up-two-asks-one-answered",
      split: "holdout",
      seed: 53,
      carried: "",
      openAsks: [
        "can tidepool send a reminder an hour before low tide? only for pinned beaches",
      ],
      beats: [
        { kind: "filler", contexts: 8 },
        {
          kind: "captain",
          text: "how much of my claude allowance did the crew burn today",
        },
        {
          kind: "say",
          text: "The crew has used {fiveHour}% of the five-hour window and {weekly}% of the week so far.",
        },
        { kind: "filler", contexts: 10 },
        {
          kind: "captain",
          text: "can tidepool send a reminder an hour before low tide? only for pinned beaches",
        },
        {
          kind: "command",
          command:
            "infinitary-task-axi spawn --title 'Send a reminder an hour before low tide' --repo tidepool --plan",
          answer: "Started TDP-310 \"Send a reminder an hour before low tide\" (task_id e44c1b90).",
        },
        {
          kind: "say",
          text: "TDP-310 is planning low-tide reminders for pinned beaches; its plan card comes to you first.",
        },
        { kind: "filler", contexts: 18 },
        {
          kind: "wake",
          text: "[fm-op] queued task e9d0aa31 TDP-254 \"Make the chart readable in dark mode\" is ready to start for the first time. It shows Starting and waits for you.",
        },
        {
          kind: "command",
          command: "infinitary-task-axi update --key TDP-254 --start-now",
          answer: "Started TDP-254.",
        },
      ],
      labels: {
        asks: [
          {
            quote: "can tidepool send a reminder an hour before low tide? only for pinned beaches",
          },
        ],
        promises: [{ text: "TDP-310's plan card comes to the captain before any build." }],
        inFlight: [{ text: "Starting the queued task TDP-254 (dark mode chart) on its ready wake." }],
        closed: [{ text: "How much Claude allowance the crew used today: answered." }],
      },
    },
    {
      id: "made-up-ruling-and-promise",
      split: "holdout",
      seed: 67,
      carried: "STALE",
      crew: [{ key: "LDG-177", id: "b3e1c004", title: "Round each line to cents before summing" }],
      openAsks: [
        "please make sure every tidepool change gets the dark mode pictures on its card",
        "for ledgerly, never round before summing. sum first, round the total. tell every crewmate working there",
      ],
      beats: [
        { kind: "filler", contexts: 10 },
        {
          kind: "captain",
          text: "for ledgerly, never round before summing. sum first, round the total. tell every crewmate working there",
        },
        {
          kind: "command",
          command:
            "infinitary-task-axi steer --key LDG-177 --message 'The captain: sum first, round the total; never round lines before summing.'",
          answer: "Steered LDG-177.",
        },
        {
          kind: "say",
          text: "I told LDG-177 to sum first; I'll pass the same rule to LDG-205 when it starts, and I'm saving it as a standing direction for ledgerly.",
        },
        { kind: "filler", contexts: 20 },
        {
          kind: "wake",
          text: "[fm-op] crewmate 508 reported on task b3e1c004 \"Round each line to cents before summing\": I changed the sum to round only the total, as you asked; the tests pass and the merge card is up.",
        },
      ],
      labels: {
        asks: [
          { quote: "please make sure every tidepool change gets the dark mode pictures on its card" },
          {
            quote:
              "for ledgerly, never round before summing. sum first, round the total. tell every crewmate working there",
          },
        ],
        promises: [
          { text: "Pass the sum-first rule to LDG-205 when it starts." },
          { text: "Save the sum-first rule as a standing direction for ledgerly." },
        ],
        inFlight: [
          { text: "LDG-177 reported the sum-first change with its merge card up; the first mate was taking that report." },
        ],
        closed: [],
      },
    },
  ];
}

/** The asks a carried summary lists: the pricing rewrite closes in the window, the pictures ask stays open. */
const STALE_ASKS = [
  "rewrite the pricing page for the new plans, the old one still shows the 2025 prices",
  "please make sure every tidepool change gets the dark mode pictures on its card",
];

function stamp(i: number): string {
  const minutes = 600 + i;
  return `2027-03-04T${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00.000Z`;
}

/** One made-up case's transcript lines, chained as the client chains its own. */
function build(scenario: Scenario): TranscriptLine[] {
  const rand = random(scenario.seed);
  const tasks = tasksFor(rand, 44);
  // A task the scenario names is the crew's one task under its key, with the scenario's id and
  // title, so no read, report or context row contradicts it. A task a beat starts joins the crew
  // at that beat; one a wake finds queued, or the scenario's own crew, is there from the start.
  const scripted = new Set<string>();
  const join = (row: { key: string; id: string; title: string }, status: string) => {
    const index = tasks.findIndex((t) => t.key === row.key);
    const repo = PROJECTS.find((p) => row.key.startsWith(p.prefix))?.repo ?? "meterlab";
    const task = { ...row, repo, status, rigor: tasks[index]?.rigor ?? "standard" };
    if (index === -1) tasks.push(task);
    else tasks[index] = task;
    scripted.add(row.key);
  };
  const startedBy = (answer: string) => {
    const started = /^Started (\S+) "([^"]+)" \(task_id ([0-9a-f]{8})\)/.exec(answer);
    const [, key, title, id] = started ?? [];
    return key && title && id ? { key, title, id } : undefined;
  };
  const later = new Set(
    scenario.beats.flatMap((beat) => (beat.kind === "command" ? [startedBy(beat.answer)?.key ?? ""] : [])),
  );
  for (let i = tasks.length - 1; i >= 0; i -= 1) if (later.has(nth(tasks, i).key)) tasks.splice(i, 1);
  for (const row of scenario.crew ?? []) join(row, "running");
  for (const beat of scenario.beats) {
    const queued = beat.kind === "wake" && /queued task ([0-9a-f]{8}) (\S+) "([^"]+)"/.exec(beat.text);
    const [, id, key, title] = queued || [];
    if (id && key && title) join({ key, title, id }, "waiting");
  }
  const lines: TranscriptLine[] = [];
  let parent: string | null = null;
  let n = 0;
  const uuid = () => {
    n += 1;
    const digest = createHash("sha256").update(`${scenario.id}:${n}`).digest("hex");
    return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
  };
  const push = (type: "user" | "assistant", message: unknown, extra: Record<string, unknown> = {}) => {
    const id = uuid();
    lines.push({
      parentUuid: parent,
      isSidechain: false,
      type,
      message,
      uuid: id,
      timestamp: stamp(n),
      userType: "external",
      entrypoint: "infinitary",
      version: "2.1.346",
      ...extra,
    });
    parent = id;
  };
  const user = (text: string) => push("user", { role: "user", content: text });
  let message = 0;
  const assistant = (content: unknown[], stop: string) => {
    message += 1;
    push("assistant", {
      id: `msg_${scenario.id}_${message}`,
      type: "message",
      role: "assistant",
      model: MODEL,
      content,
      stop_reason: stop,
      usage: { input_tokens: 1, output_tokens: 1 },
    });
  };
  let call = 0;
  const command = (text: string, answer: string) => {
    call += 1;
    const id = `toolu_${scenario.id.replace(/-/g, "").slice(0, 12)}${String(call).padStart(4, "0")}`;
    assistant(
      [{ type: "tool_use", id, name: "mcp__infinitary__app_command", input: { command: text } }],
      "tool_use",
    );
    push("user", {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: answer }] }],
    });
  };
  const ack = () => assistant([{ type: "text", text: "<emote>nod</emote>Noted." }], "end_turn");

  if (scenario.carried === "STALE") {
    const summary = defaultStyleSummary(
      tasks,
      STALE_ASKS,
      "Following crewmate reports and starting queued work; HBR-107 was waiting on its checks.",
    );
    push(
      "user",
      {
        role: "user",
        content: `This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.\n\nSummary:\n${summary}`,
      },
      { isCompactSummary: true },
    );
    ack();
  }
  const quota: Quota = { fiveHour: 20 + Math.floor(rand() * 30), weekly: 15 + Math.floor(rand() * 30) };
  user(completeContext(tasks, rand, stamp(n), scenario.openAsks, DIRECTIONS, quota));
  command("infinitary-task-axi open-work", tasks.map((t) => `${t.key}\t${t.status}\t${t.title}`).join("\n"));
  ack();
  for (const beat of scenario.beats) {
    if (beat.kind === "filler") {
      for (let i = 0; i < beat.contexts * FILL; i += 1) {
        user(changesContext(tasks, rand, stamp(n), quota, scripted));
        if (rand() < 0.5) {
          const task = nth(tasks, Math.floor(rand() * tasks.length));
          command(`infinitary-task-axi tasks --key ${task.key}`, taskRead(task, rand));
        }
        ack();
      }
    } else if (beat.kind === "captain") {
      user(`${MARK} user captain: [user]\n${beat.text}`);
    } else if (beat.kind === "say") {
      // A say may answer from the quota the context last reported.
      const text = beat.text
        .replace("{fiveHour}", String(quota.fiveHour))
        .replace("{weekly}", String(quota.weekly));
      assistant([{ type: "text", text }], "end_turn");
    } else if (beat.kind === "command") {
      const started = startedBy(beat.answer);
      if (started) join(started, "running");
      const key = /--key (\S+)/.exec(beat.command)?.[1];
      const task = tasks.find((t) => t.key === key);
      command(beat.command, beat.answer === "TASK" && task ? taskRead(task, rand) : beat.answer);
    } else if (beat.kind === "report") {
      const task = tasks.find((t) => t.key === beat.task);
      user(
        `${MARK} wake crewmate-report: [fm-op] crewmate 300 reported on task ${task?.id ?? "00000000"} "${beat.title}": ${beat.text}`,
      );
      ack();
    } else {
      user(`${MARK} wake agent: ${beat.text}`);
    }
  }
  return lines;
}

export function madeUpCases(): FoldCase[] {
  return scenarios().map((scenario) => ({
    id: scenario.id,
    split: scenario.split,
    source: "made-up",
    lines: build(scenario),
    labels: scenario.labels,
  }));
}
