import { mkdirSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { DEFAULT_DECISIONS } from "@shared/decisions";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { writeMockClaudeClient } from "../../../tests/e2e/mockClaudeClient";
import {
  beginAnthropicStream,
  finishAnthropicStream,
  writeAnthropicText,
} from "../../../tests/helpers/anthropicDialect";
import { startClassifierTestClock } from "../../../tests/helpers/classifierClock";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ACTION_REVIEW_QUESTION, reviewAction } from "../decisions/actionReview";
import { AdaptedDecisionModel, DecisionModels } from "../decisions/decisionModel";
import { DecisionKindClassifier } from "../routing/decisionKindClassifier";
import { resetStoreLeasesForTest } from "./claudeStoreLease";
import { createClaudeSessionFactory } from "./session";

/**
 * Issue #2123 on the real client, boxed (`tests/e2e/mockClaudeClient.ts`
 * turn mode: a throwaway HOME, a dummy subscription token, no network)
 * against a local Anthropic stub that keeps each request's bytes: the
 * action reviewer's request marks its prompt cache for five minutes only,
 * and another decision question keeps the marks the client writes on its
 * own. The cost the provider reports is the live check's
 * (docs/claude-client.md, "The prompt cache's lifetime").
 */

// The classifier's boxed client measured 0.4 to 1.5 s for a cold spawn plus
// one turn (`claudeClassifierSession.integration.test.ts`); the same budget.
vi.setConfig({ testTimeout: 15_000 });

const MODEL = "claude-haiku-4-5";
const ACCOUNT = "acct_claude";

/** The words that tell the reviewer's request from the classifier's and the client's own. */
const REVIEWER_WORDS = "You review one action";
const CLASSIFIER_WORDS = "kinds";

type Kept = { system: string; raw: string };

let api: { url: string; kept: Kept[]; close: () => Promise<void> };
let stopClock: () => void;

function answerText(n: number, res: ServerResponse, text: string): void {
  beginAnthropicStream(res, 420, n);
  writeAnthropicText(res, 0, text);
  finishAnthropicStream(res, "end_turn", 1);
}

beforeAll(async () => {
  stopClock = startClassifierTestClock();
  const kept: Kept[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.method === "HEAD") {
      res.writeHead(200);
      res.end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let system = "";
      try {
        system = JSON.stringify((JSON.parse(raw) as { system?: unknown }).system ?? "");
      } catch {
        // Not a messages request.
      }
      if (!req.url?.includes("/messages")) return answerText(0, res, "ok");
      if (system.includes(REVIEWER_WORDS) || system.includes(CLASSIFIER_WORDS)) {
        kept.push({ system, raw });
        return answerText(kept.length, res, system.includes(REVIEWER_WORDS) ? "allow" : "chore");
      }
      answerText(0, res, "ok");
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  api = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    kept,
    close: () => new Promise((done) => server.close(() => done())),
  };
});

afterAll(async () => {
  try {
    await api.close();
  } finally {
    stopClock();
  }
});

afterEach(() => {
  resetStoreLeasesForTest();
});

/** The app's decision service with only the boxed Claude client to answer. */
function decisionsOnBoxedClient(): DecisionModels {
  const home = scratchDir("infinitary-claude-review-cache-home-");
  const stub = writeMockClaudeClient(home, {
    turns: { baseUrl: api.url, credential: "subscription", maxRetries: 0 },
  });
  const cwd = join(home, "firstmate", "home");
  mkdirSync(cwd, { recursive: true });
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: home,
    INFINITARY_CLAUDE_CLI: stub,
    PI_OFFLINE: "1",
    INFINITARY_PERF_BUDGETS: process.env.INFINITARY_PERF_BUDGETS,
  };
  const claude = createClaudeSessionFactory({ configDir: join(home, ".claude"), env: () => env });
  return new DecisionModels({
    settings: {
      getDecisions: () => DEFAULT_DECISIONS,
      setDecisions: () => {},
      getDecisionUses: () => ({}),
      setDecisionUses: () => {},
    },
    adapted: new AdaptedDecisionModel({
      homeDir: cwd,
      availableModels: () => [{ provider: "anthropic-claude", id: MODEL, slot: "low" }],
      quotaModels: () => undefined,
      selectAccount: () => ACCOUNT,
      flagshipAccountId: () => null,
      runtimeFor: async () => {
        throw new Error("only Claude is signed in");
      },
      sessions: { claude },
    }),
  });
}

/** Every `cache_control` mark in a request's bytes, as the provider reads them. */
function cacheMarks(raw: string): { type: string; ttl?: string }[] {
  const marks: { type: string; ttl?: string }[] = [];
  JSON.parse(raw, (key, value) => {
    if (key === "cache_control") marks.push(value as { type: string; ttl?: string });
    return value;
  });
  return marks;
}

/** A shell call as a crewmate's gate carries it, with the facts the reviewer is given. */
const REVIEW_INPUT = {
  tool: "Bash",
  input: JSON.stringify({ command: "pnpm vitest run src/core/decisions/actionReview.test.ts" }),
  goal: "Make the action reviewer's Claude session write its prompt cache for five minutes.",
  captain: "Build part 1 with a careful review",
  transcript: "Ran the options test; it passed.",
  trusted: ["github.com/infinitary-labs/infinitary-apps"],
  rules: { environment: [], allow: [], soft_deny: [], hard_deny: [] },
};

describe("the action reviewer's prompt cache on the real Claude client", () => {
  it("marks the reviewer's request for five minutes, never one hour", async () => {
    expect(ACTION_REVIEW_QUESTION.promptCache).toBe("5m");
    const first = api.kept.length;
    const answer = await reviewAction(decisionsOnBoxedClient(), "task-1", REVIEW_INPUT);
    expect(answer.verdict).toBe("allow");
    const served = api.kept.slice(first);
    expect(served).toHaveLength(1);
    const marks = cacheMarks(served[0]?.raw ?? "{}");
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.filter((mark) => mark.ttl === "1h")).toEqual([]);
  });

  it("leaves another question the client's own one-hour marks on a subscription", async () => {
    const first = api.kept.length;
    const verdict = await new DecisionKindClassifier(decisionsOnBoxedClient()).classify(
      {
        taskId: "task-1",
        title: "Bump the linter",
        goal: "Update the linter to the current minor.",
        userWords: "can you bump the linter please",
        deliverable: "change",
      },
      new AbortController().signal,
    );
    expect(verdict.kind).toBe("chore");
    const served = api.kept.slice(first);
    expect(served).toHaveLength(1);
    expect(cacheMarks(served[0]?.raw ?? "{}").some((mark) => mark.ttl === "1h")).toBe(true);
  });
});
