import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { IntegrationApprovalChoice } from "@shared/integrations";
import type { IntegrationAllowance, IntegrationAsk, WriteAskOutcome } from "@shared/writeAsk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { IntegrationAskStore } from "./askStore";
import type { IntegrationActionSpec, IntegrationBinding } from "./binding";
import { mcpService } from "./providers/mcp/runs";
import { IntegrationsService } from "./service";
import { IntegrationSettingsStore } from "./store";

/**
 * The Use on rule, checked on every case up to its bound (method bounded;
 * INF-14501's approved plan, part 4, whose machine-checked rule this is):
 *
 * An account limited to some projects never answers a call from work
 * outside them, whatever rule or yes exists.
 *
 * Outside means: a task whose project is not on the list, a task tied to no
 * project, or the first mate's own work, which is tied to none; and every
 * caller but a panel while the app cannot read the list. A panel keeps its
 * own Allow (the plan's "Panels keep their own Allow") and is never outside.
 *
 * Bound: one MCP connection, "Work notes", with a reading and a sending
 * action; six callers (the first mate, a task in acme-api, a task in
 * home-site, a task tied to no project, an unsafe data reader's task in
 * home-site, a panel granted the connection); five Use on states (All
 * projects, acme-api, home-site, both, unreadable); eight yeses held before
 * the limit is saved (none, Always allow, Allow for this task, Always allow
 * clicked on a card, which keeps Always allow here for the sending action's
 * place and the whole action for the reading one, and an ask kept and still waiting, then clicked after the limit with Only this time,
 * Allow for this task or Always allow, plus a task's ask-ahead row); and
 * both actions. Each case reaches the connection by every door its caller
 * has: call, show, the list and, for a task, asking ahead.
 */

const READ: IntegrationActionSpec = {
  name: "read_note",
  label: "Read a note",
  effect: "reads",
  description: "Reads one note.",
  input: z.strictObject({ title: z.string() }),
};
// Its scope names a place, so Always allow on its card keeps Always allow here, a lasting place yes.
const SEND: IntegrationActionSpec = {
  name: "send_note",
  label: "Send a note",
  effect: "sends",
  description: "Sends one note to a person.",
  input: z.strictObject({ to: z.string(), body: z.string() }),
  scope: (input) => {
    const { to } = input as { to: string };
    return {
      key: `to:${to}`,
      words: `notes to ${to}`,
      place: { size: "changes", container: "harbour", path: to, removes: false },
    };
  },
};
const INPUT: Record<string, unknown> = {
  read_note: { title: "Release checklist" },
  send_note: { to: "dana@harbour.example", body: "The release moves to Thursday." },
};
const ADDRESS = "https://notes.work.example/mcp";

type Caller = "firstmate" | "task acme" | "task home" | "task none" | "reader home" | "panel";
const CALLERS: Caller[] = [
  "firstmate",
  "task acme",
  "task home",
  "task none",
  "reader home",
  "panel",
];
type UseOn = "all" | "acme" | "home" | "both" | "unread";
const USE_ONS: UseOn[] = ["all", "acme", "home", "both", "unread"];
type Yes =
  | "none"
  | "always"
  | "task"
  | "here"
  | "waiting once"
  | "waiting task"
  | "waiting always"
  | "ahead";
const YESES: Yes[] = [
  "none",
  "always",
  "task",
  "here",
  "waiting once",
  "waiting task",
  "waiting always",
  "ahead",
];
const PROJECTS: Record<string, string | null> = {
  "t-acme": "acme-api",
  "t-home": "home-site",
  "t-none": null,
  "t-reader": "home-site",
};
const TASK_OF: Partial<Record<Caller, string>> = {
  "task acme": "t-acme",
  "task home": "t-home",
  "task none": "t-none",
  "reader home": "t-reader",
};
const LISTS: Record<Exclude<UseOn, "all" | "unread">, string[]> = {
  acme: ["acme-api"],
  home: ["home-site"],
  both: ["acme-api", "home-site"],
};

/** The rule's own answer, apart from the service's: whether the caller is outside the limit. */
function outside(caller: Caller, useOn: UseOn): boolean {
  if (caller === "panel" || useOn === "all") return false;
  if (useOn === "unread") return true;
  const task = TASK_OF[caller];
  const project = task ? (PROJECTS[task] ?? null) : null;
  return project === null || !LISTS[useOn].includes(project);
}

/** An approval store that keeps asks, allowances and outcomes in memory, as the task record does. */
function memoryAsks() {
  const asks = new Map<string, IntegrationAsk>();
  const allowances = new Map<string, IntegrationAllowance[]>();
  const outcomes: WriteAskOutcome[] = [];
  const keep = (ask: IntegrationAsk) => asks.set(ask.id, ask);
  const store: IntegrationAskStore = {
    keep: (_taskId, ask) => {
      keep(ask);
    },
    keepForFirstmate: (ask) => {
      keep(ask);
      return `card-${ask.id}`;
    },
    keepForPanel: (ask) => {
      keep(ask);
      return { card: `card-${ask.id}` };
    },
    take: (_taskId, askId) => {
      const ask = asks.get(askId);
      if (!ask) return { refused: "no such ask" };
      asks.delete(askId);
      return { ask };
    },
    record: (_taskId, _askId, outcome) => {
      outcomes.push(outcome);
    },
    allow: (taskId, allowance) => {
      allowances.set(taskId, [...(allowances.get(taskId) ?? []), allowance]);
    },
    allowances: (taskId) => allowances.get(taskId) ?? [],
  };
  return { store, asks, outcomes };
}

const panel = {
  key: "workspace:notes",
  title: "Notes board",
  uses: [{ integration: "Work notes", actions: ["read_note", "send_note"], why: "Shows notes." }],
};

/** One case: the yes held while the connection served All projects, then the limit, then every door. */
async function run(caller: Caller, useOn: UseOn, yes: Yes, spec: IntegrationActionSpec) {
  const root = scratchDir("infinitary-use-on-");
  const ran: string[] = [];
  const binding: IntegrationBinding = {
    kind: "mcp",
    connections: () => [
      {
        id: "mcp-work-notes",
        name: "Work notes",
        runs: ADDRESS,
        service: mcpService(ADDRESS),
        account: null,
        health: "ok" as const,
        actions: [READ, SEND],
      },
    ],
    check: async () => {},
    remove: () => {},
    call: async (_id, action) => {
      ran.push(action);
      return { text: "Done." };
    },
  };
  const asks = memoryAsks();
  const service = new IntegrationsService({
    bindings: [binding],
    store: new IntegrationSettingsStore(root),
    asks: asks.store,
    projectOf: (taskId) => PROJECTS[taskId] ?? null,
    readers: { is: (taskId) => taskId === "t-reader", holds: () => {} },
  });
  const task = TASK_OF[caller];
  const reach = () =>
    caller === "firstmate"
      ? {
          call: (input: unknown) =>
            service.call({ kind: "firstmate" }, "Work notes", spec.name, input, "Sam asked"),
          show: async () => service.show("Work notes"),
          list: async () => service.roster(),
        }
      : caller === "panel"
        ? {
            call: (input: unknown) => service.forPanel(panel).call("Work notes", spec.name, input),
            show: async () => service.forPanel(panel).show("Work notes"),
            list: async () => service.forPanel(panel).list(),
          }
        : {
            call: (input: unknown) =>
              (caller === "reader home"
                ? service.forReader(task as string)
                : service.forTask(task as string)
              ).call("Work notes", spec.name, input, undefined, "Sam asked"),
            show: () =>
              (caller === "reader home"
                ? service.forReader(task as string)
                : service.forTask(task as string)
              ).show("Work notes"),
            list: () =>
              (caller === "reader home"
                ? service.forReader(task as string)
                : service.forTask(task as string)
              ).list(),
          };
  const input = INPUT[spec.name];
  const click = (id: string, choice: IntegrationApprovalChoice) =>
    service.sendAsk(task ?? "host", id, choice);

  // The yes, held while the connection served All projects.
  let waiting: string | undefined;
  if (yes === "always") service.setRule("mcp-work-notes", spec.name, true);
  if (yes === "task" || yes === "here" || yes.startsWith("waiting")) {
    await reach().call(input);
    const kept = [...asks.asks.keys()];
    if (yes === "task" && kept[0]) await click(kept[0], "task");
    else if (yes === "here" && kept[0]) await click(kept[0], "always");
    else waiting = kept[0];
  }
  if (yes === "ahead" && task && caller !== "reader home") {
    await service
      .forTask(task)
      .ahead?.([{ name: "Work notes", action: spec.name, input, reason: "Sam asked" }]);
    waiting = [...asks.asks.keys()][0];
  }
  const heldYes = await (async () => {
    // Whether a yes was really held: a second call at All projects runs without asking.
    const before = ran.length;
    const kept = asks.asks.size;
    if (yes === "none" || yes.startsWith("waiting") || yes === "ahead")
      return waiting !== undefined;
    await reach().call(input);
    for (const id of [...asks.asks.keys()].slice(kept)) asks.asks.delete(id);
    return ran.length > before;
  })();

  // The limit.
  if (useOn === "unread") writeFileSync(join(root, "use-on.json"), "{ not json");
  else if (useOn !== "all") service.configure("mcp-work-notes", { useOn: LISTS[useOn] });

  // Every door.
  const ranBefore = ran.length;
  const keptBefore = asks.asks.size;
  // The first mate's show names a limited connection with its note (`USE_ON_ROSTER_WORDS`) and answers nothing from it.
  const answers: unknown[] = [await reach().call(input)];
  if (caller !== "firstmate") answers.push(await reach().show());
  const listed = (await reach().list()).some((entry) => entry.name === "Work notes");
  const placeKept = Object.keys(new IntegrationSettingsStore(root).places()).length > 0;
  if (task && caller !== "reader home")
    answers.push(
      await service
        .forTask(task)
        .ahead?.([{ name: "Work notes", action: spec.name, input, reason: "Sam asked" }]),
    );
  const keptAsks = asks.asks.size - keptBefore;
  const clicked =
    waiting !== undefined
      ? await click(
          waiting,
          yes === "waiting task" || yes === "ahead"
            ? "task"
            : yes === "waiting always"
              ? "always"
              : "once",
        )
      : undefined;
  rmSync(root, { recursive: true, force: true });
  return {
    ran: ran.length - ranBefore,
    keptAsks,
    answers,
    listed,
    clicked,
    heldYes,
    placeKept,
  };
}

/** The refusal's words (`refusalUnderUseOn`), wherever an answer carries them, an ask-ahead row's included. */
const refusedByUseOn = (answer: unknown) => /Not run: [^"]*Use on/.test(JSON.stringify(answer));

describe("the Use on rule over every case up to its bound", () => {
  it("never answers work outside the limit, whatever yes it holds, and never refuses work inside it", async () => {
    let cases = 0;
    let outsideWithYes = 0;
    let outsideWithPlace = 0;
    for (const caller of CALLERS)
      for (const useOn of USE_ONS)
        for (const yes of YESES)
          for (const spec of [READ, SEND]) {
            const label = `${caller}, ${useOn}, ${yes}, ${spec.name}`;
            const result = await run(caller, useOn, yes, spec);
            cases += 1;
            if (outside(caller, useOn)) {
              if (result.heldYes) outsideWithYes += 1;
              if (result.heldYes && result.placeKept) outsideWithPlace += 1;
              expect(result.ran, label).toBe(0);
              expect(result.keptAsks, label).toBe(0);
              for (const answer of result.answers) expect(refusedByUseOn(answer), label).toBe(true);
              if (caller !== "firstmate") expect(result.listed, label).toBe(false);
              // A click may be refused earlier for its own reason, as a reader's Allow for this task is; it never runs.
              if (result.clicked) expect(result.clicked.ok, label).toBe(false);
            } else {
              for (const answer of result.answers)
                expect(refusedByUseOn(answer), label).toBe(false);
              expect(result.listed, label).toBe(true);
              if (
                result.clicked &&
                result.clicked.outcome.kind === "refused" &&
                "why" in result.clicked.outcome
              )
                expect(result.clicked.outcome.why.includes("Use on"), label).toBe(false);
            }
          }
    // 6 callers × 5 Use on states × 8 yeses × 2 actions.
    expect(cases).toBe(480);
    // The bound holds real yeses outside the limit, not only empty ones.
    expect(outsideWithYes).toBeGreaterThan(40);
    // ... and among them a lasting place yes, Always allow here, kept before the limit.
    expect(outsideWithPlace).toBeGreaterThan(0);
  }, 300_000);
});
