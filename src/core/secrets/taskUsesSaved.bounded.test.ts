import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ProtectedSecrets } from "./protected";
import type { RecipientFacts } from "./recipient";
import type { ElsewhereUse, UseComputer } from "./requests";
import { SecretsSettings } from "./settings";

// Intent: INF-17050, the captain's choice "Keep the yes through restarts,
// saved on disk until the task closes", for one task, one computer and the
// exact secret allowed, still ending on task close, a replaced secret or End
// access. The rule: after any order of allowing, ending, replacing the
// secret, closing and opening the task again, and restarting, a run needs no
// card exactly when its task was allowed this secret's current record on that
// computer and nothing ended that since; and an older saved file put back, or
// a stop halfway through saving an end, never brings an ended yes back.
//
// A bounded check on the real Secrets settings and protected owner over a
// disposable custody. Bound: one secret, two tasks and two computers that run
// work, and from one allowed task every order of 3 of the 9 events below
// (729), each read in the running process and again after a restart. A use is
// approved and granted but its program never starts, which no event needs.

const TASKS = ["task-a", "task-b"] as const;
type Task = (typeof TASKS)[number];
const ALLOWED: UseComputer = { id: "work-mac", label: "Build Mac", inPlace: true };
const ANOTHER: UseComputer = { id: "work-linux", label: "Linux box", inPlace: true };
const FACTS: RecipientFacts = {
  executable: { path: "/usr/bin/deploy", digest: "a".repeat(64), copied: false },
  argv: ["deploy", "--beta"],
  inputs: [],
  cwd: "/work/site",
  env: { KEY: "deploy-key" },
  delivery: "environment",
};

const EVENTS = [
  "allow a",
  "allow b",
  "end access of a",
  "close a and open it again",
  "close a while stopped and open it again",
  "replace the secret",
  "restart",
  "put an older file back and restart",
  "stop halfway through ending a",
] as const;
type Event = (typeof EVENTS)[number];

async function world() {
  const custody = disposableCustody();
  const dir = scratchDir("secrets-saved-task-uses-");
  const path = join(dir, "task-uses.json");
  const closed = new Set<string>();
  const files: string[] = [];
  let requests = 0;
  let version = 0;
  let revision: string | null = null;
  const make = () =>
    new SecretsSettings({
      open: (initialize) =>
        ProtectedSecrets.open({
          dir,
          custody,
          initialize,
          environment: () => ({}),
          now: () => 1000,
          authentication: { available: async () => true, confirm: async () => true },
        }),
      raise: () => {},
      withdraw: () => {},
      changed: () => {},
      taskOpen: (task) => !closed.has(task),
      now: () => 1000,
    });
  let settings = make();
  const owner = async () => {
    const opened = await settings.ready();
    if (opened?.protected.availability !== "available") throw new Error("Secrets did not open.");
    return opened.protected;
  };
  const restart = async () => {
    settings = make();
    await owner();
  };
  const replace = async () => {
    const view = await settings.put({
      ref: "deploy-key",
      label: "Deploy key",
      value: `invented-${version}`,
      expectedVersion: version,
      expectedRevision: revision,
      environment: "",
    });
    const entry = view.entries.find((one) => one.ref === "deploy-key");
    if (!entry) throw new Error("The secret was not saved.");
    version = entry.version;
    revision = entry.revision ?? null;
  };
  const allow = async (task: Task) => {
    const secrets = await owner();
    requests += 1;
    const request = `request-${requests}`;
    const use: ElsewhereUse = {
      id: request,
      reason: "Deploy the site",
      facts: FACTS,
      computer: ALLOWED,
      hand: async () => "undeliverable",
    };
    const prepared = await secrets.prepareElsewhere(use, request, 2000, { task });
    if (!prepared || "refused" in prepared) throw new Error("The use was not offered.");
    // A covered run raises no card, so there is nothing to allow again.
    if (prepared.rule === "ask") {
      const proof = await secrets.confirmTaskUse(request, prepared.digest, 2000, "Allow");
      expect(await secrets.authenticate(request, prepared.digest, 2000, proof)).toBe(true);
    }
    await prepared.dispose?.();
  };
  const endAccess = async (task: Task) => {
    const kept = (await owner()).taskAllowances().find((one) => one.task === task);
    await settings.action({ kind: "end-allowance", id: kept?.id ?? "none" });
  };
  const saved = () => readFile(path, "utf8").catch(() => undefined);
  const events: Record<Event, () => Promise<boolean>> = {
    "allow a": () => allow("task-a").then(() => false),
    "allow b": () => allow("task-b").then(() => false),
    "end access of a": () => endAccess("task-a").then(() => false),
    "close a and open it again": async () => {
      closed.add("task-a");
      await settings.taskClosed("task-a");
      closed.clear();
      return false;
    },
    "close a while stopped and open it again": async () => {
      closed.add("task-a");
      await restart();
      closed.clear();
      return false;
    },
    "replace the secret": () => replace().then(() => false),
    restart: () => restart().then(() => false),
    "put an older file back and restart": async () => {
      const now = await saved();
      const older = files.findLast((file) => file !== now && file.includes("task-"));
      if (older) await writeFile(path, older);
      await restart();
      return older !== undefined;
    },
    "stop halfway through ending a": async () => {
      const held = (await owner()).taskAllowances().some((one) => one.task === "task-a");
      const write = custody.write;
      // The process stops before custody hears of the new file.
      custody.write = async (slot, bytes) =>
        slot === "task-uses-head" ? "unavailable" : write(slot, bytes);
      await endAccess("task-a");
      custody.write = write;
      await restart();
      return held;
    },
  };
  return {
    replace,
    restart,
    /** True when the saved file and custody no longer agreed at a start, so every yes is asked again. */
    async happen(event: Event): Promise<boolean> {
      const parted = await events[event]();
      const file = await saved();
      if (file !== undefined && file !== files.at(-1)) files.push(file);
      return parted;
    },
    async runsWithNoCard(task: Task, computer: UseComputer): Promise<boolean> {
      const answer = await (await owner()).checkElsewhere(computer, FACTS, { task });
      if ("problem" in answer) throw new Error(`The check answered ${answer.problem}.`);
      return answer.decision === "allow";
    },
  };
}

/** The rule, worked out from the events alone. */
function allowedAfter(events: readonly Event[], parted: readonly boolean[]): Set<Task> {
  const allowed = new Set<Task>();
  events.forEach((event, index) => {
    if (event === "allow a") allowed.add("task-a");
    else if (event === "allow b") allowed.add("task-b");
    else if (event === "replace the secret" || parted[index]) allowed.clear();
    else if (event.startsWith("close a") || event.startsWith("end access"))
      allowed.delete("task-a");
  });
  return allowed;
}

it("a run needs no card exactly while its task's yes stands, over every order of 3 events", async () => {
  const orders = EVENTS.flatMap((one) =>
    EVENTS.flatMap((two) => EVENTS.map((three): Event[] => ["allow a", one, two, three])),
  );
  let read = 0;
  const check = async (order: Event[]) => {
    const w = await world();
    await w.replace();
    const parted: boolean[] = [];
    for (const event of order) parted.push(await w.happen(event));
    const allowed = allowedAfter(order, parted);
    for (const when of ["running", "after a restart"]) {
      if (when !== "running") await w.restart();
      for (const task of TASKS)
        for (const computer of [ALLOWED, ANOTHER]) {
          read += 1;
          const expected = computer === ALLOWED && allowed.has(task);
          const noCard = await w.runsWithNoCard(task, computer);
          if (noCard !== expected)
            expect({ order, when, task, computer: computer.id, noCard }).toEqual({
              noCard: expected,
            });
        }
    }
  };
  const next = orders.values();
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (const order of next) await check(order);
    }),
  );
  expect(read).toBe(729 * 2 * 4);
}, 120_000);
