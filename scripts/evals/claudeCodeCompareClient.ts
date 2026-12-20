import { lstatSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { type Options, query } from "@anthropic-ai/claude-agent-sdk";
import type { ClaudeQueryFactory } from "../../src/core/claude/claudeQueryCore.ts";

const COMMIT = "Commit your change on a new branch when you are done.";
export const plainWords = (words: string) => `${words}\n\n${COMMIT}`;

/** Whitelist the transport options; forwarding the app's options would also forward its prompt and tools. */
export function plainClaudeOptions(from: Options): Options {
  const env = { ...from.env };
  for (const key of [
    "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_DISABLE_TERMINAL_TITLE", "CLAUDE_CODE_MAX_OUTPUT_TOKENS",
    "ANTHROPIC_BASE_URL",
  ]) delete env[key];
  return {
    cwd: from.cwd,
    pathToClaudeCodeExecutable: from.pathToClaudeCodeExecutable,
    spawnClaudeCodeProcess: from.spawnClaudeCodeProcess,
    sessionId: from.sessionId,
    resume: from.resume,
    model: from.model,
    effort: "xhigh",
    maxTurns: from.maxTurns,
    includePartialMessages: true,
    extraArgs: { "replay-user-messages": null },
    permissionMode: from.permissionMode,
    allowDangerouslySkipPermissions: from.allowDangerouslySkipPermissions,
    systemPrompt: { type: "preset", preset: "claude_code" },
    settingSources: ["project"],
    strictMcpConfig: true,
    env,
    stderr: from.stderr,
  };
}

function refuseInstructions(root: string, names: string[]) {
  for (const name of names) {
    if (lstatSync(join(root, name), { throwIfNoEntry: false }))
      throw new Error("Plain Claude requires a disposable account folder and workspace ancestors without personal configuration");
  }
}

export function refusePlainAccount(folder: string): void {
  // The native client can load account memory independently of settings sources.
  refuseInstructions(folder, ["CLAUDE.md", "CLAUDE.local.md", "settings.json", "settings.local.json", "agents", "skills", "commands", "plugins"]);
}

export const plainClaudeQuery: ClaudeQueryFactory = ({ prompt, options }) => {
  const plain = plainClaudeOptions(options);
  const home = plain.env?.HOME ?? plain.env?.USERPROFILE;
  if (!home || !plain.cwd) throw new Error("Plain Claude requires an isolated home and working copy");
  refusePlainAccount(plain.env?.CLAUDE_CONFIG_DIR ?? join(home, ".claude"));
  for (let dir = dirname(resolve(plain.cwd)); ; dir = dirname(dir)) {
    refuseInstructions(dir, ["CLAUDE.md", "CLAUDE.local.md", ".claude/CLAUDE.md"]);
    if (dirname(dir) === dir) break;
  }
  return query({ prompt, options: plain });
};
