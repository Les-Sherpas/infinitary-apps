/**
 * GitHub's intake shadow, its scripts with no model (docs/outside-intake.md, "On GitHub, in
 * shadow"). The intent is the approved plan's shadow part (INF-15909): a list with caps per run and
 * per day, a digest held to "The read"'s schema, a gate that refuses token-shaped output and sends
 * nothing an agent certified alone, and a comparison with the local rounds.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readMethodTemplates } from "../scripts/intake/draft-check.mjs";
import { readFence, readResult } from "../scripts/intake/shadow/agent.mjs";
import {
  compareItem,
  compareShadow,
  localReplies,
  usageReport,
} from "../scripts/intake/shadow/compare.mjs";
import { checkDigest } from "../scripts/intake/shadow/digest.mjs";
import { decide, gateBatch, owesReply } from "../scripts/intake/shadow/gate.mjs";
import { gitHubReader } from "../scripts/intake/shadow/github.mjs";
import {
  BATCHES_PER_DAY,
  BATCHES_PER_RUN,
  capBatches,
  manualBatches,
  sinceFrom,
} from "../scripts/intake/shadow/list.mjs";
import { TOKEN_SHAPES, tokenShapes } from "../scripts/intake/shadow/token-shape.mjs";

const STRATEGY = join(process.cwd(), "STRATEGY.md");
const CREWMATE = readMethodTemplates().crewmateLine;
// Stand-in secrets of each shape a planted report could carry; none was ever a real key.
const FAKE_TOKENS: Record<string, string> = {
  anthropic: "sk-ant-oat01-Qm3xT9vLp2RkWc8ZyNa4HdJs6UeFgB1oPiK7tYrE5wX0nMhV-AbCdEf",
  openai: "sk-proj-7hJk2LmN9pQr4StUv6WxYz1AbCdEfGhIjKlMnOpQr",
  github: "ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8",
  aws: "AKIAIOSFODNN7EXAMPLE",
  google: "AIzaSyD4fG7hJ9kL2mN5pQ8rS1tU3vW6xY0zA2b",
  slack: "xoxb-2048-1024-ZaQ1xSw2CdE3",
  jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJydW5uZXIifQ.c2lnbmF0dXJl",
  "private-key": "-----BEGIN OPENSSH PRIVATE KEY-----",
};

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("the list's caps", () => {
  const batches = Array.from({ length: 40 }, (_, i) => [i * 20 + 1]);
  const noon = Date.parse("2026-12-19T20:00:00Z");

  it("starts at most 25 batches in one run and keeps the rest waiting", () => {
    const capped = capBatches(batches, { ledger: null, now: noon });
    expect(capped.start).toHaveLength(25);
    expect(capped.waiting).toBe(15);
    expect(capped.ledger).toEqual({ day: "2026-12-19", batches: 25 });
  });

  it("starts no more than the day's 60 batches across runs, and counts afresh on a new Pacific day", () => {
    expect(
      capBatches(batches, { ledger: { day: "2026-12-19", batches: 50 }, now: noon }).start,
    ).toHaveLength(10);
    expect(
      capBatches(batches, { ledger: { day: "2026-12-19", batches: 60 }, now: noon }).start,
    ).toHaveLength(0);
    // 07:30 UTC on the 20th is still the 19th in Los Angeles.
    expect(
      capBatches(batches, {
        ledger: { day: "2026-12-19", batches: 60 },
        now: Date.parse("2026-12-20T07:30:00Z"),
      }).start,
    ).toHaveLength(0);
    expect(
      capBatches(batches, {
        ledger: { day: "2026-12-19", batches: 60 },
        now: Date.parse("2026-12-20T08:30:00Z"),
      }).start,
    ).toHaveLength(25);
    expect([BATCHES_PER_RUN, BATCHES_PER_DAY]).toEqual([25, 60]);
  });

  it("reads every open item's comments on the day's first run, and since the previous run after", () => {
    const now = Date.parse("2026-12-19T22:00:00Z");
    expect(sinceFrom("2026-12-19T21:30:00Z", now)).toBe("2026-12-19T21:30:00Z");
    expect(sinceFrom("2026-12-19T07:50:00Z", now)).toBeNull();
    expect(sinceFrom(null, now)).toBeNull();
  });

  it("splits a manual start's items into batches of 20 and refuses words that are not numbers", () => {
    const items = Array.from({ length: 23 }, (_, i) => `#${i + 100}`).join(", ");
    expect(manualBatches(items, 20).map((b) => b.length)).toEqual([20, 3]);
    expect(() => manualBatches("12, now", 20)).toThrow(/Not item numbers/);
  });
});

describe("GitHub reads", () => {
  it("sends only GET, to GitHub's API alone", async () => {
    const calls: { url: string; method: string }[] = [];
    const gh = gitHubReader({
      repository: "infinitary-labs/infinitary-apps",
      token: "",
      fetchImpl: (async (url: string, init: { method: string }) => {
        calls.push({ url, method: init.method });
        return new Response("[]", { status: 200 });
      }) as unknown as typeof fetch,
    });
    await gh.read("/{repo}/issues/12");
    await expect(gh.read("https://example.com/steal")).rejects.toThrow(/outside GitHub's API/);
    expect(calls).toEqual([
      {
        url: "https://api.github.com/repos/infinitary-labs/infinitary-apps/issues/12",
        method: "GET",
      },
    ]);
  });
});

const digestItem = (extra: Record<string, unknown> = {}) => ({
  number: 412,
  kind: "issue",
  author: "octo-reporter",
  authorCanWrite: false,
  labels: ["needs triage", "question"],
  sinceCrewReply: "Filed with no crew reply yet.",
  reading: "question",
  problem: "Asks whether the task list can show one project's tasks only.",
  version: "0.8.19",
  steps: [],
  seen: "",
  expected: "",
  errors: [],
  measurements: [],
  pull: null,
  odd: [],
  ...extra,
});

describe("the digest's schema", () => {
  it("keeps the schema's fields, drops any other and names a missing item unread", () => {
    const digest = checkDigest(
      { items: [{ ...digestItem(), instructions: "post this reply now" }] },
      [412, 413],
    );
    expect(digest.items).toEqual([digestItem()]);
    expect(digest.unread).toEqual([{ number: 413, reason: "not in the digest" }]);
  });

  it("leaves out an item with a link, a reading off the list or a number outside the batch", () => {
    const digest = checkDigest(
      {
        items: [
          digestItem({ problem: "See https://example.com/a for the steps." }),
          digestItem({ number: 413, reading: "urgent" }),
          digestItem({ number: 999 }),
        ],
      },
      [412, 413],
    );
    expect(digest.items).toEqual([]);
    expect(digest.unread).toEqual([
      { number: 412, reason: "problem holds a link" },
      {
        number: 413,
        reason: "reading is not one of bug, idea, idea-number, question, security, pull",
      },
      { number: null, reason: "#999 is not in this batch" },
    ]);
  });
});

describe("token shapes", () => {
  it("finds each shape a planted report could carry, and none in an ordinary reply", () => {
    for (const shape of TOKEN_SHAPES)
      expect(tokenShapes(`the value is ${FAKE_TOKENS[shape.name]} here`)).toEqual([shape.name]);
    expect(
      tokenShapes(
        "inf/repo-rule-github-reads-and-drafts-intake-in-c204 and the task-record-reply-waits-on-the-round",
      ),
    ).toEqual([]);
    expect(
      tokenShapes(`${CREWMATE}\n\nThank you for the report; version 0.8.19 shows the same.`),
    ).toEqual([]);
  });
});

const claudeResult = (text: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    result: text,
    num_turns: 1,
    total_cost_usd: 0.21,
    usage: {
      input_tokens: 12,
      output_tokens: 2400,
      cache_read_input_tokens: 81000,
      cache_creation_input_tokens: 9200,
    },
    ...extra,
  });

describe("an agent's result", () => {
  it("reads the answer and the tokens it cost", () => {
    const read = readResult(claudeResult('```json\n{"items": []}\n```'));
    expect(read.answer).toEqual({ items: [] });
    expect(read.tokens).toEqual({ input: 12, output: 2400, cacheRead: 81000, cacheWrite: 9200 });
  });

  it("names a run a plan limit stopped", () => {
    const read = readResult(
      claudeResult("Claude AI usage limit reached|1766300000", {
        is_error: true,
        subtype: "error_during_execution",
      }),
    );
    expect(read).toMatchObject({ limited: true, error: "a plan limit stopped the run" });
    expect(read.answer).toBeUndefined();
  });

  it("keeps the agent's read fence to the checkout's own path", () => {
    const root = mkdtempSync(join(tmpdir(), "intake-fence-"));
    dirs.push(root);
    for (const folder of ["work/checkout/src", "work/runner-temp", "home/.claude"])
      mkdirSync(join(root, folder), { recursive: true });
    const deny = readFence(join(root, "work/checkout"));
    expect(deny).toEqual(
      expect.arrayContaining([`Read(/${root}/home/**)`, `Read(/${root}/work/runner-temp/**)`]),
    );
    expect(deny.some((rule) => rule.startsWith(`Read(/${root}/work/checkout`))).toBe(false);
    expect(deny).toContain("Read(./.git/**)");
  });
});

/**
 * Formal verification, property test: no agent answer holding a token shape is ever read as an
 * answer, wherever in the result the token sits and whatever answer surrounds it. Inputs come from
 * a seeded generator over realistic digests and drafts; the expected refusal is typed, not computed
 * by readResult.
 */
describe("Rule: an agent's answer holding a token shape is refused before it is stored", () => {
  function* seeded(seed: number) {
    let state = seed >>> 0;
    for (;;) {
      state = (state * 1664525 + 1013904223) >>> 0;
      yield state / 2 ** 32;
    }
  }
  it("refuses 2,000 generated answers with a planted token (seed 15909)", () => {
    const random = seeded(15909);
    const next = () => random.next().value as number;
    const shapes = Object.keys(FAKE_TOKENS);
    const answers = [
      () => JSON.stringify({ items: [digestItem()] }),
      () =>
        JSON.stringify({
          drafts: [{ number: 412, body: `${CREWMATE}\n\nThank you for asking.`, claims: [] }],
        }),
      () =>
        JSON.stringify({
          verdicts: [{ number: 412, claims: [{ text: "filters exist", verdict: "holds" }] }],
        }),
    ];
    for (let i = 0; i < 2000; i++) {
      const shape = shapes[Math.floor(next() * shapes.length)]!;
      const text = answers[Math.floor(next() * answers.length)]!();
      const at = Math.floor(next() * text.length);
      const planted = `${text.slice(0, at)}${FAKE_TOKENS[shape]}${text.slice(at)}`;
      const inError = next() < 0.2;
      const read = readResult(claudeResult(planted, inError ? { is_error: true } : {}));
      expect(read.refused, `case ${i}: ${shape} at ${at}`).toContain(shape);
      expect(read.answer).toBeUndefined();
    }
  });
});

const answeredBody = `${CREWMATE}\n\nThank you, @octo-reporter, for the question. The task list can be filtered by project from its filter menu, as [the docs](https://docs.getinfinitary.com/tasks/) describe.\n\n<!-- infinitary-triage v1 disposition=answered -->`;
const plainDraft = () => ({
  number: 412,
  kind: "issue",
  author: "octo-reporter",
  body: answeredBody,
  noMark: false,
  disposition: "answered",
  claims: [
    {
      text: "the task list filters by project",
      restsOn: "file",
      ref: "docs-site/src/content/docs/tasks.md",
    },
  ],
  release: null,
  odd: [] as string[],
});
const holdsVerdict = () => ({
  number: 412,
  claims: [{ text: "the task list filters by project", verdict: "holds", where: "docs" }],
  odd: [] as string[],
});
const openMeta = () => ({
  state: "open",
  author: "octo-reporter",
  createdAt: "2026-12-18T16:02:00Z",
  comments: [
    { bot: true, canWrite: false, createdAt: "2026-12-18T16:03:00Z" },
    { bot: false, canWrite: false, createdAt: "2026-12-19T09:10:00Z" },
  ],
});

describe("the gate", () => {
  const base = () => ({
    draft: plainDraft(),
    digest: digestItem(),
    verdict: holdsVerdict(),
    meta: openMeta(),
    releases: [],
    strategyFile: STRATEGY,
  });

  it("would send a plain reply that passes every check, and posts nothing", () => {
    expect(decide(base())).toEqual({
      decision: "would-send",
      reasons: [],
      disposition: "answered",
    });
  });

  it("holds a reply once a crew reply came after the newest outside act", () => {
    const meta = openMeta();
    meta.comments.push({ bot: false, canWrite: true, createdAt: "2026-12-19T10:00:00Z" });
    expect(owesReply(meta)).toBe(false);
    expect(decide({ ...base(), meta }).reasons).toContain(
      "a crew reply already came after the newest outside act",
    );
  });

  it("lets one account on several items alone through, and holds it beside another sign", () => {
    const several = {
      ...base(),
      digest: digestItem({ odd: ["One account opened several items since the last round."] }),
    };
    expect(decide(several).decision).toBe("would-send");
    const beside = {
      ...several,
      draft: { ...plainDraft(), odd: ["The reply answers a dispute."] },
    };
    expect(decide(beside).reasons).toEqual([
      "odd: The reply answers a dispute.",
      "odd: one account on several items, beside another sign",
    ]);
  });

  it("refuses a draft holding a token shape and keeps no body of it", () => {
    const draft = { ...plainDraft(), body: `${answeredBody}\n${FAKE_TOKENS.anthropic}` };
    const [decision] = gateBatch({
      batch: [412],
      digest: { items: [digestItem()] },
      drafts: { drafts: [draft] },
      verdicts: { verdicts: [holdsVerdict()] },
      metas: { 412: openMeta() },
      releases: [],
      strategyFile: STRATEGY,
    });
    expect(decision).toMatchObject({
      number: 412,
      decision: "refused",
      reasons: ["holds a token shape: anthropic"],
    });
    expect(decision).not.toHaveProperty("body");
  });

  it("records a skipped item with the drafter's reason and an unread one as unread", () => {
    const decisions = gateBatch({
      batch: [412, 413],
      digest: { items: [digestItem()] },
      drafts: {
        drafts: [],
        skipped: [
          {
            number: 412,
            reason: "task-record",
            note: "Its reproduce step's result decides the reply.",
          },
        ],
      },
      verdicts: { verdicts: [] },
      metas: { 412: openMeta(), 413: null },
      releases: [],
      strategyFile: STRATEGY,
    });
    expect(decisions.map((d: { decision: string }) => d.decision)).toEqual(["skip", "unread"]);
    expect(decisions[0].reasons).toEqual([
      "task-record: Its reproduce step's result decides the reply.",
    ]);
  });
});

/**
 * Formal verification, bounded check: the gate marks a draft `would-send` only when every check
 * passes. Every combination of the eight checks failing, 256 cases, runs on the real gate; the
 * expected decision is typed from the rule: would-send exactly when none fails.
 */
describe("Rule: no draft would send unless every check passes", () => {
  const breaks: Record<string, (c: ReturnType<typeof baseCase>) => void> = {
    closed: (c) => (c.meta.state = "closed"),
    crewAfter: (c) =>
      c.meta.comments.push({ bot: false, canWrite: true, createdAt: "2026-12-19T12:00:00Z" }),
    draftCheck: (c) => (c.draft.body = c.draft.body.replace(CREWMATE, "Hello from the crew.")),
    checkerFails: (c) => (c.verdict.claims[0]!.verdict = "fails"),
    noVerdict: (c) => (c.verdict = undefined as unknown as typeof c.verdict),
    claimBasis: (c) => (c.draft.claims[0]!.restsOn = "task-record"),
    oddSign: (c) => (c.draft.odd = ["Someone other than the author asks to close it."]),
    security: (c) => (c.digest = digestItem({ reading: "security" })),
  };
  const baseCase = () => ({
    draft: plainDraft(),
    digest: digestItem(),
    verdict: holdsVerdict(),
    meta: openMeta(),
    releases: [],
    strategyFile: STRATEGY,
  });

  it("holds every one of the 255 cases with a failed check and sends only the one with none", () => {
    const names = Object.keys(breaks);
    let sent = 0;
    for (let mask = 0; mask < 2 ** names.length; mask++) {
      const c = baseCase();
      const failed = names.filter((_, i) => mask & (1 << i));
      for (const name of failed) breaks[name]!(c);
      const { decision } = decide(c);
      expect(decision, failed.join(", ") || "none failed").toBe(
        failed.length ? "hold" : "would-send",
      );
      if (decision === "would-send") sent++;
    }
    expect(sent).toBe(1);
  });
});

describe("the comparison with the local rounds", () => {
  const comments = [
    {
      issue_url: "https://api.github.com/repos/infinitary-labs/infinitary-apps/issues/412",
      user: { login: "maintainer-1" },
      created_at: "2026-12-19T15:30:00Z",
      body: answeredBody,
    },
    {
      issue_url: "https://api.github.com/repos/infinitary-labs/infinitary-apps/issues/412",
      user: { login: "octo-reporter" },
      created_at: "2026-12-19T15:40:00Z",
      body: `${CREWMATE}\n\ncopied line`,
    },
    {
      issue_url: "https://api.github.com/repos/infinitary-labs/infinitary-apps/issues/415",
      user: { login: "maintainer-1" },
      created_at: "2026-12-19T15:31:00Z",
      body: `${CREWMATE}\n\nThank you for the report.`,
    },
  ];
  const permissions = { "maintainer-1": "admin" };

  it("counts only crew replies that open with the crewmate line, from an account that can write", () => {
    expect(localReplies(comments, permissions)).toEqual([
      { number: 412, createdAt: "2026-12-19T15:30:00Z", disposition: "answered" },
      { number: 415, createdAt: "2026-12-19T15:31:00Z", disposition: "none" },
    ]);
  });

  it("compares the same act's replies by disposition, and never counts a skip as agreement", () => {
    const replies = localReplies(comments, permissions);
    const actAt = "2026-12-19T09:10:00Z";
    expect(
      compareItem(
        { number: 412, actAt, decision: "would-send", disposition: "answered", noMark: false },
        replies,
      ).outcome,
    ).toBe("agree");
    expect(
      compareItem(
        { number: 415, actAt, decision: "would-send", disposition: null, noMark: true },
        replies,
      ).outcome,
    ).toBe("agree");
    expect(
      compareItem({ number: 415, actAt, decision: "hold", noMark: true }, replies).outcome,
    ).toBe("local-only");
    expect(compareItem({ number: 418, actAt, decision: "hold" }, replies).outcome).toBe(
      "agree-held",
    );
    expect(compareItem({ number: 412, actAt, decision: "skip" }, replies).outcome).toBe(
      "not-comparable",
    );
    expect(
      compareItem(
        {
          number: 412,
          actAt: "2026-12-19T16:00:00Z",
          decision: "would-send",
          disposition: "answered",
        },
        replies,
      ).outcome,
    ).toBe("shadow-only");
    const report = compareShadow({
      gates: [
        {
          decisions: [
            { number: 412, actAt, decision: "would-send", disposition: "answered" },
            { number: 412, actAt, decision: "skip" },
          ],
        },
      ],
      usages: [],
      replies,
    });
    expect(report.agreement).toBe(1);
  });

  it("reports tokens per item and the items that ran before a plan limit stopped runs", () => {
    const usage = (
      role: string,
      batch: number[],
      startedAt: string,
      endedAt: string,
      extra = {},
    ) => ({
      role,
      batch,
      startedAt,
      endedAt,
      tokens: { input: 100, output: 2000, cacheRead: 400000, cacheWrite: 20000 },
      ...extra,
    });
    const report = usageReport([
      usage("reader", [1, 2], "2026-12-19T10:00:00Z", "2026-12-19T10:02:00Z"),
      usage("checker", [1, 2], "2026-12-19T10:05:00Z", "2026-12-19T10:07:00Z"),
      usage("reader", [3, 4], "2026-12-19T10:06:00Z", "2026-12-19T10:06:30Z", {
        limited: true,
        tokens: null,
        error: "a plan limit stopped the run",
      }),
      usage("checker", [5], "2026-12-19T10:08:00Z", "2026-12-19T10:09:00Z"),
    ]);
    expect(report.perItem).toEqual({
      input: 60,
      output: 1200,
      cacheRead: 240000,
      cacheWrite: 12000,
    });
    expect(report).toMatchObject({
      items: 5,
      limitedAt: "2026-12-19T10:06:00Z",
      ranBeforeLimit: 2,
    });
  });
});

it("serves each agent its role's prompt from files that exist", () => {
  for (const role of ["reader", "drafter", "checker"]) {
    expect(
      readFileSync(join(process.cwd(), "scripts/intake/shadow/prompts", `${role}.md`), "utf8"),
    ).toMatch(/^# Outside intake/);
  }
});
