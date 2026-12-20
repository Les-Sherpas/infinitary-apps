import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { plainClaudeQuery, plainWords } from "../scripts/evals/claudeCodeCompareClient.ts";
import { type ComparisonTrial, scoreComparison } from "../scripts/evals/claudeCodeCompareScore.ts";
import { startInputGate } from "../scripts/evals/inputGate.ts";
import { hostEnv } from "../src/core/hostEnv.ts";
import { writeMockClaudeClient } from "./e2e/mockClaudeClient.ts";
import {
  finishAnthropicStream,
  writeAnthropicEvent,
  writeAnthropicText,
} from "./helpers/anthropicDialect.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

// The approved paired evaluation compares the native Claude prompt, not a second Infinitary seat.
it("sends the project instructions and exact plain task through the native Claude client", async () => {
  const root = scratchDir("compare-client-");
  const project = join(root, "project");
  const person = join(root, ".claude");
  mkdirSync(project);
  mkdirSync(person);
  const projectWords = "Use the one-word table separator in generated examples.";
  const personalWords = "Always ask before changing the planning calendar.";
  const appWords = "Report to the first mate with the task's merge card.";
  const ask = "Correct the column widths in the example table.";
  writeFileSync(join(project, "CLAUDE.md"), projectWords);

  const requests: Record<string, unknown>[] = [];
  const api = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    if (req.method !== "POST" || req.url?.split("?")[0] !== "/v1/messages") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end('{"type":"error","error":{"type":"not_found_error","message":"Not found"}}');
      return;
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
    requests.push(body);
    res.writeHead(200, { "content-type": "text/event-stream" });
    writeAnthropicEvent(res, "message_start", {
      type: "message_start",
      message: {
        id: `msg_compare_${requests.length}`,
        type: "message",
        role: "assistant",
        model: body.model,
        content: [],
        stop_reason: null,
        usage: {
          input_tokens: 2,
          cache_read_input_tokens: 31_431,
          cache_creation_input_tokens: 1882,
          cache_creation: { ephemeral_5m_input_tokens: 312, ephemeral_1h_input_tokens: 1570 },
          output_tokens: 0,
        },
      },
    });
    writeAnthropicText(res, 0, "The table example is ready.");
    finishAnthropicStream(res, "end_turn", 265);
  });
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  const gate = await startInputGate({
    ceiling: 8_000_000,
    scratch: root,
    upstream: `http://127.0.0.1:${(api.address() as AddressInfo).port}`,
    otherHosts: "refuse",
  });
  try {
    const launcher = writeMockClaudeClient(root, {
      turns: {
        proxy: { url: gate.env.HTTPS_PROXY, ca: gate.env.NODE_EXTRA_CA_CERTS },
        credential: "subscription",
        maxRetries: 0,
      },
    });
    async function* prompt() {
      yield {
        type: "user" as const,
        session_id: "",
        parent_tool_use_id: null,
        message: { role: "user" as const, content: plainWords(ask) },
      };
    }
    const launch = () =>
      plainClaudeQuery({
        prompt: prompt(),
        options: {
          cwd: project,
          pathToClaudeCodeExecutable: launcher,
          model: "claude-opus-5-5",
          maxTurns: 2,
          permissionMode: "bypassPermissions",
          allowDangerouslySkipPermissions: true,
          env: hostEnv({ HOME: root, CLAUDE_CONFIG_DIR: person, ...gate.env }),
          systemPrompt: appWords,
          settingSources: ["user", "project", "local"],
          tools: [],
        },
      });
    writeFileSync(join(person, "CLAUDE.md"), personalWords);
    expect(launch).toThrow("without personal configuration");
    unlinkSync(join(person, "CLAUDE.md"));
    const work = launch();
    try {
      for await (const message of work) {
        if (message.type === "result") expect(message.subtype).toBe("success");
      }
    } finally {
      work.close();
    }
    const main = requests.find((each) => Array.isArray(each.tools) && each.tools.length > 0);
    if (!main) throw new Error("No default-tool Claude request reached the API");
    expect(JSON.stringify(main)).toContain(projectWords);
    expect(JSON.stringify(main)).not.toContain(personalWords);
    expect(JSON.stringify(main)).not.toContain(appWords);
    expect(JSON.stringify(main?.messages)).toContain(
      JSON.stringify(`${ask}\n\nCommit your change on a new branch when you are done.`).slice(
        1,
        -1,
      ),
    );
    expect(main?.tools).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "Bash" })]),
    );
    expect(
      gate
        .requests()
        .find(({ messageId }) => messageId === `msg_compare_${requests.indexOf(main) + 1}`)?.meter,
    ).toMatchObject({ cacheWrite5m: 312, cacheWrite1h: 1570, output: 265 });
  } finally {
    await gate.close();
    api.closeAllConnections();
    await new Promise<void>((resolve) => api.close(() => resolve()));
  }
}, 35_000);

// These counts are the real cache-lifetime fixture described in claudeCallUsage.test.ts.
// The paired plan owns the transformation of a recorded request, not claims about which arm wins.
function recordedPair(task: string, slower: boolean): ComparisonTrial[] {
  return (["infinitary", "plain"] as const).map((side) => {
    const wallMs = slower && side === "infinitary" ? 3000 : 1500;
    return {
      task,
      side,
      repeat: 1,
      ending: "complete",
      acceptance: "pass",
      usageComplete: true,
      calls: [
        {
          seat: "builder",
          model: "claude-opus-5-5",
          startedAt: 0,
          endedAt: 1200,
          toolMs: 300,
          input: 2,
          cacheRead: 31_431,
          cacheWrite5m: 312,
          cacheWrite1h: 1570,
          output: 265,
          commands: [],
          summaries: 0,
        },
      ],
      wallMs,
      modelMs: 1200,
      toolMs: 300,
      firstmateMs: 0,
    };
  });
}

describe("the approved comparison's paired score", () => {
  it("separates even results from a twofold time difference across tasks", () => {
    const even = scoreComparison(
      ["t01", "t02", "t03"].flatMap((task) => recordedPair(task, false)),
    );
    const worse = scoreComparison(
      ["t01", "t02", "t03"].flatMap((task) => recordedPair(task, true)),
    );
    expect(even.verdict).toBe("not-shown-worse");
    expect(even.comparison.weightedTokens).toEqual({ ratio: 1, low: 1, high: 1, tasks: 3 });
    expect(even.trials[0]?.effort).toMatchObject({ inputTokens: 33_315, weightedTokens: 6428.55 });
    expect(worse.verdict).toBe("worse");
    expect(worse.comparison.wallMs).toEqual({ ratio: 2, low: 2, high: 2, tasks: 3 });
  });

  it("keeps an unreported cache write out of dollar totals", () => {
    const [infinitary, plain] = recordedPair("t01", false);
    const call = infinitary?.calls[0];
    if (!infinitary || !plain || !call) throw new Error("Expected a matched fixture");
    const result = scoreComparison([
      { ...infinitary, calls: [{ ...call, cacheWrite1h: null }] },
      plain,
      ...recordedPair("t02", false),
    ]);
    expect(result.verdict).toBe("inconclusive");
    expect(result.infinitary.dollars).toBe(null);
    expect(result.infinitary.costPerSolved).toBe(null);
  });

  it("charges capped and failed trials without counting either as solved", () => {
    const modes = ["complete", "capped", "unfinished"] as const;
    for (const ending of modes)
      for (const acceptance of ["pass", "fail", "not-run"] as const) {
        const first = recordedPair("t01", false);
        const second = recordedPair("t02", false);
        const [infinitary, plain] = first;
        if (!infinitary || !plain) throw new Error("Expected a matched fixture");
        const result = scoreComparison([{ ...infinitary, ending, acceptance }, plain, ...second]);
        const solves = ending === "complete" && acceptance === "pass" ? 2 : 1;
        expect(result.infinitary.solves).toBe(solves);
        expect(result.infinitary.costPerSolved).toBeCloseTo(0.0514284 / solves, 10);
      }
  });
});
