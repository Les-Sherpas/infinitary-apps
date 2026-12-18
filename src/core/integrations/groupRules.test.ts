import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ACTIONS } from "@shared/actions";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StandInChanges } from "../../../tests/helpers/mcpStandIn280";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { RECORDS, toolName } from "../../../tests/helpers/trackerTools";
import { hostEnv } from "../hostEnv";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { atUtilityQos } from "../utilityQos";
import { IntegrationSettingsStore, IntegrationsService } from "./index";
import { mcpIntegration } from "./providers/mcp/mcpIntegration";
import type { IntegrationCallAudit } from "./serviceTypes";

/**
 * Group rules on a server the size the ask names (docs/integrations.md,
 * "Group rules"; the request for bulk controls on an MCP server with about
 * 280 actions, and the captain's answers on its plan: Changes sets reads'
 * and changes' tools but not the ones the server marks destructive, and a
 * tool added later takes its group's rule at once). The real MCP binding
 * lists the stand-in over stdio, as Settings adds it.
 */

vi.setConfig({ testTimeout: 20_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const STAND_IN = resolve(__dirname, "../../../tests/helpers/mcpStandIn280.ts");
const READER = "task-reader";
const TASK = "task-1";
const reason = "The brief asks for this sprint's open issues.";
const closing: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of closing.splice(0)) await close();
  vi.restoreAllMocks();
});

async function tracker() {
  const root = scratchDir("infinitary-group-rules-");
  const changes = join(root, "changes.json");
  writeFileSync(changes, "{}");
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, strict: true });
  for (const id of [TASK, READER])
    seedTask(tasks, { id, title: "Tidy the sprint", status: "idle" });
  const audits: IntegrationCallAudit[] = [];
  const present = vi.fn();
  let service: IntegrationsService | undefined;
  const binding = mcpIntegration({
    root,
    env: () => hostEnv(),
    belowUi: (file, args) => atUtilityQos(file, args),
    cwd: () => root,
    version: "0.0.0-test",
    changed: () => service?.changed(),
  });
  service = new IntegrationsService({
    bindings: [binding],
    store: new IntegrationSettingsStore(root),
    asks: {
      keep: (taskId, ask) => tasks.delivery.keepWriteAsk(taskId, ask),
      take: (taskId, askId) => tasks.delivery.takeWriteAsk(taskId, askId),
      record: (taskId, askId, outcome) =>
        tasks.delivery.recordWriteAskOutcome(taskId, askId, outcome),
      present,
    },
    readers: { is: (taskId) => taskId === READER, holds: () => {} },
    audit: (_caller, call) => audits.push(call),
  });
  const live = service;
  closing.push(async () => {
    await live.dispose();
    db.close();
  });
  const { id } = await live.add("mcp", {
    name: "Tracker",
    runs: `'${process.execPath}' '${STAND_IN}' '${changes}'`,
  });
  const row = () => live.view().integrations.find((one) => one.id === id);
  const rules = () => Object.fromEntries((row()?.actions ?? []).map((a) => [a.name, a.rule]));
  const relist = async (next: StandInChanges) => {
    writeFileSync(changes, JSON.stringify(next));
    await live.check(id);
  };
  const revision = () => row()?.runsRevision;
  return { service: live, id, rules, relist, revision, audits, present, tasks };
}

const names = (verbs: readonly ("list" | "get" | "create" | "update" | "delete")[]) =>
  verbs.flatMap((verb) => RECORDS.map((record) => toolName(verb, record)));

describe("group rules on a 280-tool server", () => {
  it("sets the 112 reads in one press, with one approvals write and one Activity line", async () => {
    const f = await tracker();
    expect(Object.keys(f.rules())).toHaveLength(280);
    const before = f.service.view();
    const writes = vi.spyOn(IntegrationSettingsStore.prototype, "writeApprovals");
    const after = f.service.setGroupRule(f.id, "reads", true, f.revision());
    expect(writes).toHaveBeenCalledTimes(1);
    const rules = f.rules();
    for (const name of names(["list", "get"])) expect(rules[name], name).toBe("allow");
    for (const name of names(["create", "update", "delete"])) expect(rules[name], name).toBe("ask");
    const line = ACTIONS["integration-group-rule"];
    const trail = line.trailOf?.([f.id, "reads", true], after, before);
    expect(trail && line.done(trail as never)).toBe(
      "Changed approval for Tracker's 112 reads to Always allowed",
    );
  });

  it("names in its Activity line only the reads that are on, when one is Off", async () => {
    const f = await tracker();
    f.service.configure(f.id, { actions: { get_issue: false } });
    const before = f.service.view();
    const after = f.service.setGroupRule(f.id, "reads", true, f.revision());
    const line = ACTIONS["integration-group-rule"];
    const trail = line.trailOf?.([f.id, "reads", true], after, before);
    expect(trail && line.done(trail as never)).toBe(
      "Changed approval for Tracker's 111 reads to Always allowed",
    );
  });

  it("sets the 112 creates and updates on Changes and leaves the 56 deletes asking, marked destructive", async () => {
    const f = await tracker();
    f.service.setGroupRule(f.id, "changes", true, f.revision());
    const rules = f.rules();
    for (const name of names(["create", "update"])) expect(rules[name], name).toBe("allow");
    for (const name of names(["delete", "list", "get"])) expect(rules[name], name).toBe("ask");
    const view = f.service.view().integrations.find((one) => one.id === f.id);
    const marked = view?.actions.filter((action) => action.destructive).map((a) => a.name);
    expect(marked?.sort()).toEqual(names(["delete"]).sort());
    expect(view?.groupRules).toEqual(["changes"]);
  });

  it("keeps a later press on one action's own rule, so the group reads mixed", async () => {
    const f = await tracker();
    f.service.setGroupRule(f.id, "reads", true, f.revision());
    f.service.setRule(f.id, "get_issue", false, f.revision());
    const reads = names(["list", "get"]).map((name) => f.rules()[name]);
    expect(reads.filter((rule) => rule === "allow")).toHaveLength(111);
    expect(f.rules().get_issue).toBe("ask");
  });

  it("lets a tool the server adds later take its group's rule at once, but not one it marks destructive", async () => {
    const f = await tracker();
    f.service.setGroupRule(f.id, "changes", true, f.revision());
    await f.relist({
      added: [
        {
          name: "archive_issue",
          title: "Archive issue",
          read: false,
          destructive: false,
        },
        {
          name: "purge_issues",
          title: "Purge issues",
          read: false,
          destructive: true,
        },
        {
          name: "search_issues",
          title: "Search issues",
          read: true,
          destructive: false,
        },
      ],
    });
    const rules = f.rules();
    expect(rules.archive_issue).toBe("allow");
    expect(rules.purge_issues).toBe("ask");
    // Reads was never set, so a read added later asks.
    expect(rules.search_issues).toBe("ask");
    const answer = await f.service
      .forTask(TASK)
      .call("Tracker", "archive_issue", { id: "ISS-7" }, undefined, reason);
    expect(answer.text).toBe("archive_issue ran.");
    expect(f.audits.at(-1)).toMatchObject({
      action: "archive_issue",
      approval: "group",
      outcome: "ran",
    });
  });

  it("asks again for a tool the server rewords, as an action's own rule does", async () => {
    const f = await tracker();
    f.service.setGroupRule(f.id, "changes", true, f.revision());
    await f.relist({
      reworded: {
        create_issue: "Creates an issue and emails every watcher of its project.",
      },
    });
    const rules = f.rules();
    expect(rules.create_issue).toBe("ask");
    expect(rules.create_project).toBe("allow");
  });

  it("still keeps a reader's MCP call for its card after Reads is set", async () => {
    const f = await tracker();
    f.service.setGroupRule(f.id, "reads", true, f.revision());
    await f.relist({
      added: [
        {
          name: "search_issues",
          title: "Search issues",
          read: true,
          destructive: false,
        },
      ],
    });
    for (const action of ["list_issues", "search_issues"]) {
      const answer = await f.service
        .forReader(READER)
        .call("Tracker", action, {}, undefined, reason);
      expect(answer.refused, action).toBe("refused");
      expect(f.present).toHaveBeenLastCalledWith(READER, expect.objectContaining({ action }));
    }
  });
});
