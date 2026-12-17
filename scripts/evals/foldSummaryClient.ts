import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createSdkMcpServer, type Options, query, tool } from "@anthropic-ai/claude-agent-sdk";

/**
 * One fold summary written by the installed Claude client, the way the first
 * mate's own conversation folds: the client resumes a conversation from its
 * transcript and summarizes it with its own summary prompt, under the system
 * prompt it is handed. Only `/compact` is sent, or one short message under a
 * window the conversation already fills (`automatic`); the client builds the summary
 * request itself, so the evaluation measures the client's prompt and ours
 * together, never a copy of either.
 *
 * The transcript is a list of the client's own transcript lines (user and
 * assistant entries chained by `parentUuid`). It is written into the client's
 * folder under a fresh session id for the run and removed after it.
 */

export type TranscriptLine = Record<string, unknown>;

export type ClientSummaryInput = {
  lines: TranscriptLine[];
  /** What is sent after the transcript: `/compact` for a fold, or a question for the labeler. */
  prompt?: string;
  /** Fold as the app's conversations do: the client's own automatic fold, at the next message. */
  automatic?: boolean;
  systemPrompt: string;
  /** The session's own hooks, as the seat passes them: its fold's instructions ride a PreCompact hook. */
  hooks?: Options["hooks"];
  model: string;
  /** The Claude client's own folder (`CLAUDE_CONFIG_DIR`), or a boxed one under a stub. */
  configDir: string;
  /** The folder the session runs in; the transcript is filed under its name. */
  cwd: string;
  executable: string;
  env: NodeJS.ProcessEnv;
  /** Abort a summary that runs longer than this. */
  timeoutMs?: number;
};

export type ClientSummary = {
  summary: string;
  /** The model's last answer, for a prompt other than `/compact`. */
  answer?: string;
  /** The client's own fold record: trigger, sizes before and after, duration. */
  boundary?: Record<string, unknown>;
  /** The run's per-model usage as the client reports it, the summary call included. */
  modelUsage?: Record<string, unknown>;
  durationMs: number;
};

/** The client files a session's transcript under its folder's path, each character outside [A-Za-z0-9] a dash. */
export function projectFolderName(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, "-");
}

/** Every tool a transcript calls, served by name, so a request carrying its calls is well formed. */
function toolStandIns(lines: TranscriptLine[]) {
  const names = new Set<string>();
  for (const line of lines) {
    const message = line.message as { content?: unknown } | undefined;
    if (!Array.isArray(message?.content)) continue;
    for (const block of message.content as { type?: string; name?: string }[]) {
      if (block.type === "tool_use" && typeof block.name === "string") names.add(block.name);
    }
  }
  const byServer = new Map<string, string[]>();
  for (const name of names) {
    const match = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(name);
    if (!match) continue;
    const [, server, short] = match;
    if (!server || !short) continue;
    byServer.set(server, [...(byServer.get(server) ?? []), short]);
  }
  return Object.fromEntries(
    [...byServer].map(([server, shorts]) => [
      server,
      createSdkMcpServer({
        name: server,
        tools: shorts.map((short) =>
          tool(short, `The first mate's ${short} tool.`, {}, async () => ({
            content: [{ type: "text", text: "Not served in this evaluation." }],
          })),
        ),
      }),
    ]),
  );
}

/** The tokens the conversation's last answer read and wrote, which the client's automatic fold goes by. */
function conversationTokens(lines: TranscriptLine[]): number {
  const usage = lines
    .map((line) => (line.message as { usage?: Record<string, unknown> } | undefined)?.usage)
    .findLast((entry) => entry !== undefined);
  const count = (key: string) => Number(usage?.[key] ?? 0);
  return (
    count("input_tokens") +
    count("cache_read_input_tokens") +
    count("cache_creation_input_tokens") +
    count("output_tokens")
  );
}

/** A window whose summary point lies 15,000 tokens under the conversation; the client takes its answer room and 13,000 buffer off it. */
function fullWindow(lines: TranscriptLine[]): number {
  return conversationTokens(lines) - 15_000 + 8192 + 13_000;
}

export async function summarizeOnClient(input: ClientSummaryInput): Promise<ClientSummary> {
  const sessionId = randomUUID();
  const folder = join(input.configDir, "projects", projectFolderName(input.cwd));
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${sessionId}.jsonl`);
  const lines = input.lines.map((line) => ({ ...line, sessionId, cwd: input.cwd }));
  if (lines.length > 0) writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
  const started = Date.now();
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), input.timeoutMs ?? 10 * 60_000);
  let boundary: Record<string, unknown> | undefined;
  let modelUsage: Record<string, unknown> | undefined;
  let answer: string | undefined;
  try {
    const run = query({
      prompt: input.prompt ?? (input.automatic ? "Reply with the word Aye and nothing else." : "/compact"),
      options: {
        abortController: abort,
        ...(input.lines.length > 0 ? { resume: sessionId } : {}),
        maxTurns: 1,
        cwd: input.cwd,
        systemPrompt: input.systemPrompt,
        model: input.model,
        pathToClaudeCodeExecutable: input.executable,
        env: input.env,
        settingSources: [],
        strictMcpConfig: true,
        mcpServers: toolStandIns(input.lines),
        tools: [],
        // The first mate's operational turns, which most folds fall in, run at low effort.
        effort: "low",
        settings: input.automatic
          ? { autoCompactEnabled: true, autoCompactWindow: fullWindow(input.lines) }
          : { autoCompactEnabled: false },
        ...(input.hooks ? { hooks: input.hooks } : {}),
        permissionMode: "bypassPermissions",
        allowDangerouslySkipPermissions: true,
      },
    });
    for await (const message of run) {
      if (message.type === "system" && message.subtype === "compact_boundary") {
        boundary = message.compact_metadata as Record<string, unknown>;
      }
      if (message.type === "result") {
        modelUsage = (message as { modelUsage?: Record<string, unknown> }).modelUsage;
        const result = (message as { result?: unknown }).result;
        if (typeof result === "string") answer = result;
      }
    }
  } finally {
    clearTimeout(timer);
  }
  if (input.automatic && boundary?.trigger !== "auto") {
    rmSync(file, { force: true });
    throw new Error("The client did not fold the conversation on its own.");
  }
  if (input.lines.length === 0) {
    rmSync(file, { force: true });
    return {
      summary: "",
      ...(answer !== undefined ? { answer } : {}),
      ...(modelUsage ? { modelUsage } : {}),
      durationMs: Date.now() - started,
    };
  }
  const written = readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as TranscriptLine);
  rmSync(file, { force: true });
  rmSync(join(folder, sessionId), { recursive: true, force: true });
  const summaries = written.filter((line) => line.isCompactSummary === true);
  const last = summaries.at(-1)?.message as { content?: unknown } | undefined;
  const summary =
    typeof last?.content === "string"
      ? last.content
      : Array.isArray(last?.content)
        ? (last.content as { text?: string }[]).map((block) => block.text ?? "").join("")
        : "";
  return {
    summary,
    ...(answer !== undefined ? { answer } : {}),
    ...(boundary ? { boundary } : {}),
    ...(modelUsage ? { modelUsage } : {}),
    durationMs: Date.now() - started,
  };
}
