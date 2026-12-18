/**
 * A stand-in MCP server over stdio for an answer that holds pictures and
 * sound (#1957): its capture tool answers the way browser and screen MCP
 * servers do - a text block, an image block, an audio block and an
 * embedded resource with a blob - and its one resource, `screen://latest`,
 * reads as that picture's blob. Served in either protocol era.
 *
 *   node tests/helpers/mcpPictureStandIn.ts <legacy|modern> <picture.png> <sound.wav>
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { McpServer as LegacyMcpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport as LegacyStdioTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";

export const CAPTURE_TOOL = "capture_page";
export const CAPTURE_WORDS = "Captured the current page.";
export const SCREEN_URI = "screen://latest";
export const EXPORT_URI = "file:///exports/page.png";

const [era, picture, sound] = process.argv.slice(2);
// Run as a program it serves; imported by a test it only lends its names.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!picture || !sound)
    throw new Error("usage: mcpPictureStandIn.ts <legacy|modern> <picture.png> <sound.wav>");
  const png = readFileSync(picture).toString("base64");
  const wav = readFileSync(sound).toString("base64");
  const answer = () => ({
    content: [
      { type: "text" as const, text: CAPTURE_WORDS },
      { type: "image" as const, data: png, mimeType: "image/png" },
      { type: "audio" as const, data: wav, mimeType: "audio/wav" },
      {
        type: "resource" as const,
        resource: { uri: EXPORT_URI, mimeType: "image/png", blob: png },
      },
    ],
  });
  const tool = {
    description: "Captures the current page as a picture and a short sound.",
    annotations: { readOnlyHint: true },
  };
  const latest = { title: "Latest screenshot", mimeType: "image/png" };
  const blob = (uri: URL) => ({ contents: [{ uri: uri.href, mimeType: "image/png", blob: png }] });
  if (era === "modern")
    serveStdio(() => {
      const server = new McpServer({ name: "pictures", version: "1.0.0" }, { capabilities: {} });
      server.registerTool(CAPTURE_TOOL, { ...tool, inputSchema: z.object({}) }, async () =>
        answer(),
      );
      server.registerResource("latest", SCREEN_URI, latest, async (uri) => blob(uri));
      return server;
    });
  else {
    const server = new LegacyMcpServer({ name: "pictures", version: "1.0.0" });
    server.registerTool(CAPTURE_TOOL, { ...tool, inputSchema: {} }, async () => answer());
    server.registerResource("latest", SCREEN_URI, latest, async (uri) => blob(uri));
    await server.connect(new LegacyStdioTransport());
  }
}
