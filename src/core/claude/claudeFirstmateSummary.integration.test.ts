import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { sdkBundledClaudeClient } from "../../../tests/e2e/mockClaudeClient";
import {
  beginAnthropicStream,
  finishAnthropicStream,
  type StubApi,
  type StubRequest,
  startStubApi,
  writeAnthropicText,
} from "../../../tests/helpers/anthropicDialect";
import { claudeSeatBox, seatBoxesFlushed } from "../../../tests/helpers/claudeSeatHarness";
import { firstmateTools } from "../../../tests/helpers/firstmateTools";
import { FIRSTMATE_SUMMARY_INSTRUCTIONS } from "../prompts/firstmateSummary";
import { resolveClaudeExecutable } from "./claudeCli";
import { resetStoreLeasesForTest } from "./claudeStoreLease";

/**
 * INF-14720: the first mate's own summary instructions reach the Claude
 * client's automatic fold, on the client the product runs against a stub
 * API. The client writes a fold's summary with its own prompt as the last
 * message; the seat's instructions ride at that prompt's end, where a model
 * folding a long conversation follows them.
 */

// Real client, one fold after 14 large turns, as claudeSeatOverflow runs them: below 5 s locally; allow concurrent CI work.
vi.setConfig({ testTimeout: 15_000 });

const SUMMARY_REQUEST = "Please provide your summary based on the conversation so far";

function text(body: StubRequest["body"]): { system: string; last: string } {
  const system = (body.system ?? []).map((block) => block.text ?? "").join("\n");
  const messages = body.messages ?? [];
  return { system, last: JSON.stringify(messages[messages.length - 1]?.content ?? "") };
}

let api: StubApi;
afterEach(async () => {
  try {
    await seatBoxesFlushed();
  } finally {
    await api?.close();
  }
  resetStoreLeasesForTest();
});

it("ends the client's automatic fold prompt with the first mate's summary instructions", async () => {
  api = await startStubApi();
  api.answer((request, res) => {
    // The client folds on the usage the API reports, so the stub reports the request's real size.
    const tokens = Math.ceil(JSON.stringify(request.body).length / 4);
    beginAnthropicStream(res, tokens, request.n);
    writeAnthropicText(
      res,
      0,
      text(request.body).last.includes(SUMMARY_REQUEST)
        ? "<summary>1. The captain's live asks: none.</summary>"
        : "Aye.",
    );
    finishAnthropicStream(res, "end_turn", 5);
  });
  const b = claudeSeatBox(api, resolveClaudeExecutable() ?? sdkBundledClaudeClient());
  const session = await b.factory({
    cwd: b.cwd,
    sessionsDir: join(b.home, "firstmate", "sessions"),
    binding: { backend: "claude", accountId: "acct_claude" },
    model: { provider: "anthropic-claude", id: "claude-opus-5-5" },
    tools: await firstmateTools(),
    instructions: { text: "Answer in one line.", sha: "sha-instructions" },
    requestTimeoutMs: 0,
    turnTimeoutMs: 0,
  });
  const context = "context ".repeat(11_000);
  for (let turn = 0; turn < 14; turn += 1) {
    await session.prompt(`[fm-op] context (not the user)\n${context}\nturn ${turn}`);
  }
  const folds = api.requests.filter((request) => text(request.body).last.includes(SUMMARY_REQUEST));
  const [fold] = folds;
  if (!fold) throw new Error("the client never folded the conversation");
  const prompt = JSON.parse(text(fold.body).last) as { text?: string }[] | string;
  const last =
    typeof prompt === "string" ? prompt : prompt.map((block) => block.text ?? "").join("");
  expect(last).toContain(FIRSTMATE_SUMMARY_INSTRUCTIONS);
  expect(last.indexOf(FIRSTMATE_SUMMARY_INSTRUCTIONS)).toBeGreaterThan(
    last.indexOf(SUMMARY_REQUEST),
  );
});
