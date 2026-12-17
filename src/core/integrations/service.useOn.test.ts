import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { IntegrationActionSpec, IntegrationBinding } from "./binding";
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

function notesBinding(names: string[]): IntegrationBinding & { names: string[] } {
  const binding = {
    names,
    kind: "mcp" as const,
    connections: () =>
      binding.names.map((name, index) => {
        const runs = `https://notes-${index + 1}.example/mcp`;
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

function setup(names = ["Notes", "Work notes"]) {
  const root = scratchDir("infinitary-use-on-service-");
  const notes = notesBinding(names);
  const service = new IntegrationsService({
    bindings: [notes, githubBinding],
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

  it("shows a saved limit, and a save of All projects forgets it", () => {
    const { service, row } = setup();
    service.configure(row("Work notes").id, { useOn: ["acme-api", "acme-api", "home-site"] });
    expect(row("Work notes").useOn).toEqual(["acme-api", "home-site"]);
    expect(row("Notes").useOn).toBeUndefined();
    service.configure(row("Work notes").id, { useOn: null });
    expect(row("Work notes").useOn).toBeUndefined();
  });

  it("names a limited connection to the first mate with its note", () => {
    const { service, row } = setup();
    service.configure(row("Work notes").id, { useOn: ["acme-api"] });
    const entries = service.roster();
    expect(entries.find((entry) => entry.name === "Work notes")?.useOn).toBe(USE_ON_ROSTER_WORDS);
    expect(entries.find((entry) => entry.name === "Notes")?.useOn).toBeUndefined();
    expect(service.rosterLine()).toContain(USE_ON_ROSTER_WORDS);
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
