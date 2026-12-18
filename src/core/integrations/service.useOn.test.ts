import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { integrationLines } from "@shared/integrationActions";
import { SLACK_MCP_ADDRESS } from "@shared/slack";
import type { IntegrationAsk } from "@shared/writeAsk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { IntegrationActionSpec, IntegrationBinding } from "./binding";
import { replaceCommand } from "./connectionRows";
import { mcpService } from "./providers/mcp/runs";
import { IntegrationsService } from "./service";
import { IntegrationSettingsStore } from "./store";
import { USE_ON_ROSTER_WORDS } from "./useOn";

/**
 * Use on for a connection (INF-14501's approved plan, part 4; the captain's
 * "Each account gets Use on: all projects, or ones you pick";
 * docs/integrations.md, "Use on"). Which callers a limit refuses is owned
 * by useOn.bounded.test.ts; these own how the setting is kept and shown.
 */

const READ: IntegrationActionSpec = {
  name: "read_note",
  label: "Read a note",
  effect: "reads",
  description: "Reads one note.",
  input: z.strictObject({ title: z.string() }),
};

function notesBinding(names: string[], address?: string): IntegrationBinding & { names: string[] } {
  const binding = {
    names,
    kind: "mcp" as const,
    connections: () =>
      binding.names.map((name, index) => {
        const runs = address ?? `https://notes-${index + 1}.example/mcp`;
        return {
          id: `mcp-notes-${index + 1}`,
          name,
          runs,
          service: mcpService(runs),
          account: null,
          health: "ok" as const,
          actions: [READ],
        };
      }),
    check: async () => {},
    remove: (id: string) => {
      binding.names = binding.names.filter((_, index) => `mcp-notes-${index + 1}` !== id);
    },
    call: async () => ({ text: "Release checklist: three items left." }),
  };
  return binding;
}

const githubBinding: IntegrationBinding = {
  kind: "github",
  identity: { id: "github", name: "GitHub" },
  connections: () => [{ id: "github", account: "octo", health: "ok" as const, actions: [READ] }],
  check: async () => {},
  remove: () => {},
  call: async () => ({ text: "Read." }),
};

const inboxBinding: IntegrationBinding = {
  kind: "inbox",
  one: { why: "The inbox is this computer's own door for notes." },
  connections: () => [{ id: "inbox", account: null, health: "ok" as const, actions: [READ] }],
  check: async () => {},
  remove: () => {},
  call: async () => ({ text: "Read." }),
};

function setup(
  names = ["Notes", "Work notes"],
  root = scratchDir("infinitary-use-on-service-"),
  address?: string,
) {
  const notes = notesBinding(names, address);
  const service = new IntegrationsService({
    bindings: [notes, githubBinding, inboxBinding],
    store: new IntegrationSettingsStore(root),
    projectOf: (taskId) => (taskId === "t-acme" ? "acme-api" : "home-site"),
  });
  const row = (name: string) =>
    service.view().integrations.find((entry) => entry.name === name) as {
      id: string;
      takesUseOn?: true;
      useOn?: string[];
      useOnUnread?: true;
    };
  return { root, notes, service, row };
}

describe("Use on for a connection", () => {
  it("keeps every connection saved before the setting on All projects", async () => {
    const { service, row } = setup();
    expect(row("Work notes")).toMatchObject({ takesUseOn: true });
    expect(row("Work notes").useOn).toBeUndefined();
    service.setRule(row("Work notes").id, "read_note", true);
    const answer = await service
      .forTask("t-home")
      .call("Work notes", "read_note", { title: "Release checklist" });
    expect(answer.text).toBe("Release checklist: three items left.");
  });

  it("takes none on a code host, so no project is cut off from where its code lives", () => {
    const { service, row } = setup();
    expect(row("GitHub").takesUseOn).toBeUndefined();
    expect(() => service.configure(row("GitHub").id, { useOn: ["acme-api"] })).toThrow(
      "GitHub is where projects live, so every project on it keeps reaching it; it takes no Use on.",
    );
  });

  it("takes none on the inbox, whose rule belongs to no project", () => {
    // INF-14501's approved plan, part 4: the inbox stays untouched.
    const { service } = setup();
    const inbox = service.view().integrations.find((entry) => entry.kind === "inbox");
    expect(inbox?.takesUseOn).toBeUndefined();
    expect(() => service.configure(inbox?.id ?? "", { useOn: ["acme-api"] })).toThrow(
      "takes no Use on: its rule belongs to no project, so a limit would stop it.",
    );
  });

  it("shows a saved limit, and a save of All projects forgets it", async () => {
    const { service, row } = setup();
    service.configure(row("Work notes").id, { useOn: ["acme-api", "acme-api", "home-site"] });
    expect(row("Work notes").useOn).toEqual(["acme-api", "home-site"]);
    expect(row("Notes").useOn).toBeUndefined();
    service.configure(row("Work notes").id, { useOn: null });
    expect(row("Work notes").useOn).toBeUndefined();
    expect(row("Work notes").useOnUnread).toBeUndefined();
    service.setRule(row("Work notes").id, "read_note", true);
    const answer = await service
      .forTask("t-elsewhere")
      .call("Work notes", "read_note", { title: "Release checklist" });
    expect(answer.text).toBe("Release checklist: three items left.");
  });

  it("names a limited connection to the first mate with its note", () => {
    const { service, row } = setup();
    service.configure(row("Work notes").id, { useOn: ["acme-api"] });
    const entries = service.roster();
    expect(entries.find((entry) => entry.name === "Work notes")?.useOn).toBe(USE_ON_ROSTER_WORDS);
    expect(entries.find((entry) => entry.name === "Notes")?.useOn).toBeUndefined();
    const line = service.rosterLine() ?? "";
    expect(line).toContain("Work notes (limited by Use on)");
    expect(line.split(USE_ON_ROSTER_WORDS)).toHaveLength(2);
  });

  it("shows the first mate a connection's projects and leaves a trail for each Use on change", () => {
    // Review R1: the first mate reads the list before it replaces it, and
    // each applied catalog change leaves a feed line (docs/orchestrator-contract.md).
    const { service, row } = setup();
    const line = integrationLines["integration-settings"];
    const id = row("Work notes").id;
    const before = service.view();
    const limited = service.configure(id, { useOn: ["acme-api"] });
    expect(line.trailOf([id, { useOn: ["acme-api"] }], limited, before)).toEqual({
      id: "Work notes",
    });
    const brief = line.readValue(limited) as { integrations: Record<string, unknown>[] };
    expect(brief.integrations.find((entry) => entry.name === "Work notes")?.useOn).toEqual([
      "acme-api",
    ]);
    expect(brief.integrations.find((entry) => entry.name === "Notes")).not.toHaveProperty("useOn");
    const same = service.configure(id, { useOn: ["acme-api"] });
    expect(line.trailOf([id, { useOn: ["acme-api"] }], same, limited)).toBeNull();
    const everywhere = service.configure(id, { useOn: null });
    expect(line.trailOf([id, { useOn: null }], everywhere, same)).toEqual({ id: "Work notes" });
  });

  it("keeps a limit through Edit command and an unreadable connections record, which give the row a new reference", async () => {
    const replacements: Record<string, (root: string, id: string) => void> = {
      "Edit command": (root, id) => {
        const store = new IntegrationSettingsStore(root);
        const ref = store.connections()[id]?.ref ?? "";
        const connection = {
          id,
          name: "Work notes",
          runs: "https://notes-2.example/mcp",
          account: null,
          health: "ok" as const,
          actions: [READ],
        };
        replaceCommand(store, { connection, ref }, () => {});
      },
      "an unreadable connections record": (root) =>
        writeFileSync(join(root, "connections.json"), "{ not json"),
    };
    for (const [how, replace] of Object.entries(replacements)) {
      const { root, service, row } = setup();
      const id = row("Work notes").id;
      service.configure(id, { useOn: ["acme-api"] });
      service.setRule(id, "read_note", true);
      replace(root, id);
      const after = setup(undefined, root);
      expect(after.row("Work notes").useOn, how).toEqual(["acme-api"]);
      const refused = await after.service
        .forTask("t-home")
        .call("Work notes", "read_note", { title: "Release checklist" });
      expect(refused.text, how).toContain("Work notes's Use on leaves out this task's project");
    }
  });

  it("lists only the connections a task may reach when it names their shared service", async () => {
    const { service, row } = setup(["Slack", "Slack Harbour"], undefined, SLACK_MCP_ADDRESS);
    service.configure(row("Slack Harbour").id, { useOn: ["acme-api"] });
    const home = await service.forTask("t-home").call("Slack", "read_note", { title: "Rehearsal" });
    expect(home.text).toContain(
      '"Slack" names a service, and the app never picks a connection by it.',
    );
    expect(home.text).not.toContain("Slack Harbour");
    const acme = await service.forTask("t-acme").call("Slack", "read_note", { title: "Rehearsal" });
    expect(acme.text).toContain('"Slack" names a service with 2 connections');
    expect(acme.text).toContain("Slack Harbour");
  });

  it("names no connection a task may not reach when its name matches nothing", async () => {
    // INF-14501's approved plan, part 4: the crew's roster leaves out accounts its project may not use.
    const { service, row } = setup();
    service.configure(row("Work notes").id, { useOn: ["acme-api"] });
    const home = await service.forTask("t-home").call("Calendar", "read_note", { title: "Today" });
    expect(home.text).toMatch(/Connected: .*\bNotes\b/);
    expect(home.text).not.toContain("Work notes");
    const acme = await service.forTask("t-acme").call("Calendar", "read_note", { title: "Today" });
    expect(acme.text).toContain("Work notes");
  });

  it("starts nothing when the captain clicks an ask kept before the limit", async () => {
    // docs/integrations.md, "Use on": checked before any rule, yes or start of the place, on a kept ask too.
    const { root, notes } = setup();
    const started: string[] = [];
    notes.prepare = async (id: string) => {
      started.push(id);
    };
    const kept: IntegrationAsk[] = [];
    const service = new IntegrationsService({
      bindings: [notes],
      store: new IntegrationSettingsStore(root),
      asks: {
        keep: () => undefined,
        take: () => ({ refused: "not kept" }),
        record: () => {},
        keepForFirstmate: (ask) => {
          kept.push(ask);
          return `integration-ask-${ask.id}`;
        },
      },
    });
    const id = service.view().integrations.find((entry) => entry.name === "Work notes")?.id ?? "";
    const input = { title: "Release checklist" };
    await service.call({ kind: "firstmate" }, "Work notes", "read_note", input, "Sam asked");
    expect(kept).toHaveLength(1);
    started.length = 0;
    service.configure(id, { useOn: ["acme-api"] });
    const sent = await service.sendTaken("host-row", { ask: kept[0] as IntegrationAsk }, "once");
    expect(sent.outcome).toMatchObject({
      kind: "refused",
      why: expect.stringContaining("Work notes's Use on lists only some projects"),
    });
    expect(started).toEqual([]);
  });

  it("keeps every other connection refused after an unreadable file, until each is saved again", async () => {
    const { root, service, row } = setup();
    writeFileSync(join(root, "use-on.json"), "{ not json");
    expect(row("Notes").useOnUnread).toBe(true);
    expect(row("Work notes").useOnUnread).toBe(true);
    service.configure(row("Notes").id, { useOn: null });
    expect(row("Notes").useOnUnread).toBeUndefined();
    expect(row("Work notes").useOnUnread).toBe(true);
    const refused = await service
      .forTask("t-acme")
      .call("Work notes", "read_note", { title: "Release checklist" });
    expect(refused.text).toContain("could not read which projects may use Work notes");
    service.configure(row("Work notes").id, { useOn: ["acme-api"] });
    expect(row("Work notes")).toMatchObject({ useOn: ["acme-api"] });
    expect(row("Work notes").useOnUnread).toBeUndefined();
  });

  it("forgets a removed connection's limit", async () => {
    const { root, service, row } = setup();
    const id = row("Work notes").id;
    service.configure(id, { useOn: ["acme-api"] });
    await service.remove(id);
    const file = join(root, "use-on.json");
    expect(existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}).toEqual({});
  });
});
