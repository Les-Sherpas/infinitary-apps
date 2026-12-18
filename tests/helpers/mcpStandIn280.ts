/**
 * A stand-in MCP server the size the group rules' ask names ("a MCP server
 * ... exposes about 280 actions"): 56 kinds of record, each with
 * list and get (read-only), create and update, and delete, which the server
 * marks destructive, the way work-tracking platforms shape their tools.
 *
 * A changes file, read at each start, lets a test add tools or reword one
 * between listings, as a server update does.
 *
 *   node tests/helpers/mcpStandIn280.ts [changes.json]
 */
import { existsSync, readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { RECORDS, toolName, toolTitle, VERBS, type Verb, words } from "./trackerTools.ts";

/** A tool a server update adds: its name, whether it reads, and whether the server marks it destructive. */
export type AddedTool = { name: string; title: string; read: boolean; destructive: boolean };

/** What the next start lists beyond the 280: tools added, and descriptions reworded by tool name. */
export type StandInChanges = { added?: AddedTool[]; reworded?: Record<string, string> };

function described(verb: Verb, record: string): string {
  const w = words(record);
  switch (verb) {
    case "list":
      return `Lists ${w}s in the workspace the signed-in person can see, newest first.`;
    case "get":
      return `Returns one ${w} by its id or key, with its fields and owner.`;
    case "create":
      return `Creates a ${w} in the given project with the fields supplied.`;
    case "update":
      return `Updates fields on an existing ${w}. Only the fields supplied change.`;
    case "delete":
      return `Permanently deletes a ${w} and its history. This cannot be undone.`;
  }
}

function server(changes: StandInChanges): McpServer {
  const s = new McpServer({ name: "tracker-stand-in", version: "1.0.0" });
  const ran = (name: string) => async () => ({
    content: [{ type: "text" as const, text: `${name} ran.` }],
  });
  for (const record of RECORDS)
    for (const verb of VERBS) {
      const name = toolName(verb, record);
      const read = verb === "list" || verb === "get";
      s.registerTool(
        name,
        {
          title: toolTitle(verb, record),
          description: changes.reworded?.[name] ?? described(verb, record),
          inputSchema: z.object({ id: z.string().optional(), title: z.string().optional() }),
          annotations: {
            readOnlyHint: read,
            ...(verb === "delete" ? { destructiveHint: true } : {}),
            ...(verb === "update" ? { destructiveHint: false } : {}),
          },
        },
        ran(name),
      );
    }
  for (const tool of changes.added ?? [])
    s.registerTool(
      tool.name,
      {
        title: tool.title,
        description: `${tool.title}.`,
        inputSchema: z.object({ id: z.string().optional() }),
        annotations: {
          readOnlyHint: tool.read,
          ...(tool.destructive ? { destructiveHint: true } : {}),
        },
      },
      ran(tool.name),
    );
  return s;
}

if (process.argv[1]?.endsWith("mcpStandIn280.ts")) {
  const file = process.argv[2];
  const changes: StandInChanges =
    file && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  serveStdio(() => server(changes));
}
