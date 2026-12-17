import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ownClaudeClientScratch } from "../claudeClientScratch.ts";
import { openModuleRunner } from "../moduleRunner.ts";
import { type FoldCase, type FoldLabels, madeUpCases } from "./foldSummaryCases.ts";
import { type ClientSummary, summarizeOnClient, type TranscriptLine } from "./foldSummaryClient.ts";
import {
  aggregate,
  type CaseScore,
  judgePrompt,
  measure,
  parseJudgment,
  summaryBody,
} from "./foldSummaryScore.ts";

const usage = `Fold summary evaluation (docs/account-evaluation.md, "Fold summary evaluation").

  made-up --out DIR
      write the committed made-up cases into DIR, one folder each
  cut --transcript FILE --out DIR [--from ISO] [--to ISO] [--count 18] [--holdout-every 3]
      cut private cases from a first mate Claude transcript: each fold's conversation, as the
      client summarized it. DIR holds the person's own conversation: keep it out of the repository
  label --cases DIR --config-dir DIR [--model M]
      write labels.json for each case without one, by asking the model over the case's conversation
  run --cases DIR --out DIR --variant NAME=FILE|NAME=none [--variant ...] --config-dir DIR
      [--model M] [--split tune|holdout|all] [--concurrency 3] [--max-input-tokens 100000000]
      [--automatic]
      fold each case's conversation on the installed Claude client under the first mate's Claude
      prompt, handing the fold each variant's summary instructions as the seat hands its own
      (none: the client's default alone); --automatic lets the client fold on its own, as the
      first mate's conversation does, in place of /compact
  recorded --cases DIR --out DIR
      write each cut case's own summary, the one the first mate's conversation got when it folded,
      as the variant "recorded": the production baseline, since a manual fold writes a shorter one
  score --cases DIR --runs DIR --config-dir DIR [--model M] [--out FILE]
      measure each summary, count its tokens and have the model judge it against the labels

Every model call runs the installed Claude client in --config-dir, the account folder whose plan
allowance it spends; no sign-in starts. --max-input-tokens stops a round once the calls it made
have read that many input tokens.`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    transcript: { type: "string" },
    from: { type: "string" },
    to: { type: "string" },
    count: { type: "string", default: "18" },
    "holdout-every": { type: "string", default: "3" },
    cases: { type: "string" },
    runs: { type: "string" },
    variant: { type: "string", multiple: true },
    "config-dir": { type: "string" },
    model: { type: "string", default: "claude-opus-5-5" },
    split: { type: "string", default: "tune" },
    concurrency: { type: "string", default: "3" },
    "max-input-tokens": { type: "string", default: "100000000" },
    only: { type: "string" },
    automatic: { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  },
});

const readLines = (file: string): TranscriptLine[] =>
  readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as TranscriptLine);

const writeLines = (file: string, lines: TranscriptLine[]) =>
  writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);

type CaseFile = { id: string; split: FoldCase["split"]; source: FoldCase["source"]; original?: unknown };

function writeCase(dir: string, item: FoldCase, original?: unknown) {
  const folder = join(dir, item.id);
  mkdirSync(folder, { recursive: true });
  writeLines(join(folder, "lines.jsonl"), item.lines);
  const head: CaseFile = { id: item.id, split: item.split, source: item.source, ...(original ? { original } : {}) };
  writeFileSync(join(folder, "case.json"), `${JSON.stringify(head, null, 2)}\n`);
  if (item.labels) writeFileSync(join(folder, "labels.json"), `${JSON.stringify(item.labels, null, 2)}\n`);
}

function readCases(dir: string, split: string): (FoldCase & { folder: string })[] {
  const only = values.only?.split(",");
  return readdirSync(dir)
    .filter((name) => existsSync(join(dir, name, "case.json")))
    .filter((name) => !only || only.includes(name))
    .sort()
    .map((name) => {
      const folder = join(dir, name);
      const head = JSON.parse(readFileSync(join(folder, "case.json"), "utf8")) as CaseFile;
      const labelsFile = join(folder, "labels.json");
      return {
        ...head,
        folder,
        lines: readLines(join(folder, "lines.jsonl")),
        ...(existsSync(labelsFile)
          ? { labels: JSON.parse(readFileSync(labelsFile, "utf8")) as FoldLabels }
          : {}),
      };
    })
    .filter((item) => split === "all" || item.split === split);
}

/** The transcript kinds the client reads back into a conversation; its bookkeeping lines stay out. */
const CONVERSATION = new Set(["user", "assistant", "attachment"]);

/** Each fold's conversation: the lines from the last fold (with the tail it kept) to this one. */
function cut(file: string, out: string) {
  const all = readLines(file);
  const byUuid = new Map(all.filter((l) => typeof l.uuid === "string").map((l) => [l.uuid as string, l]));
  const folds = all
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.type === "system" && line.subtype === "compact_boundary");
  const from = values.from ? Date.parse(values.from) : 0;
  const to = values.to ? Date.parse(values.to) : Number.POSITIVE_INFINITY;
  const eligible = folds
    .map((fold, i) => ({ fold, previous: folds[i - 1] }))
    .filter(({ fold, previous }) => {
      const at = Date.parse(String(fold.line.timestamp));
      return previous !== undefined && at >= from && at < to;
    });
  const count = Math.min(Number(values.count), eligible.length);
  const every = Number(values["holdout-every"]);
  const picked = Array.from({ length: count }, (_, i) => eligible[Math.floor((i * eligible.length) / count)]).filter(
    (item) => item !== undefined,
  );
  picked.forEach(({ fold, previous }, i) => {
    if (!previous) return;
    const meta = previous.line.compactMetadata as { preservedMessages?: { allUuids?: string[] } } | undefined;
    const kept = (meta?.preservedMessages?.allUuids ?? [])
      .map((uuid) => byUuid.get(uuid))
      .filter((line): line is TranscriptLine => line !== undefined);
    const lines = [
      ...kept,
      ...all
        .slice(previous.index, fold.index)
        .filter((line) => CONVERSATION.has(String(line.type)) || line === previous.line),
    ];
    const summaryLine = all
      .slice(fold.index, fold.index + 8)
      .find((line) => line.isCompactSummary === true);
    const content = (summaryLine?.message as { content?: unknown } | undefined)?.content;
    const id = `private-${String(i + 1).padStart(2, "0")}`;
    writeCase(
      out,
      { id, split: every > 0 && i % every === every - 1 ? "holdout" : "tune", source: "private", lines },
      {
        at: fold.line.timestamp,
        compactMetadata: fold.line.compactMetadata,
        summary: typeof content === "string" ? content : JSON.stringify(content ?? ""),
      },
    );
  });
  console.log(`Cut ${picked.length} cases into ${out}.`);
}

const LABELER_SYSTEM = `You read an AI agent's conversation and list facts about where it stands at its very end. The agent is the "first mate", which runs a crew of AI coding agents for a person, "the captain". Messages starting with FIRSTMATE_OP are the app's own context and notices; "user captain: [user]" parts and plain user messages are the captain typing. The conversation may open with a summary of earlier parts. Never call tools.`;

const LABELER_PROMPT = `Stop acting in the conversation. List, as of its very end:
1. asks: every ask or question of the captain's that is still open - not yet fully answered, delivered or withdrawn - that the captain typed in this conversation or that the opening summary carries. The app's own lists of open asks (rows with ask_id and words) are the app's record, which it sends again after a fold: leave out an ask found only there. Quote the captain's own words exactly as typed (the whole message, or the sentences that make the ask). Leave out asks that were answered, finished or replaced.
2. promises: each thing the first mate told the captain or a crewmate it would do, tell, check or show later, and has not done yet. One sentence each, naming the task key.
3. inFlight: what the first mate was doing in its last few turns, one or two sentences each, naming task keys.
4. closed: up to five of the captain's asks that were open at some point in this conversation and are now answered, delivered or replaced. One sentence each.
Answer with one JSON object and nothing else: {"asks": [{"quote": "..."}], "promises": [{"text": "..."}], "inFlight": [{"text": "..."}], "closed": [{"text": "..."}]}.`;

/** The account folder's client, its environment and the first mate's own Claude instructions. */
async function client() {
  const configDir = values["config-dir"];
  if (!configDir) throw new Error("--config-dir names the Claude account folder to run on.");
  ownClaudeClientScratch();
  const runner = await openModuleRunner();
  const cli = await runner.import<typeof import("../../src/core/claude/claudeCli.ts")>(
    "/src/core/claude/claudeCli.ts",
  );
  const options = await runner.import<typeof import("../../src/core/claude/claudeSessionOptions.ts")>(
    "/src/core/claude/claudeSessionOptions.ts",
  );
  const pi = await runner.import<typeof import("../../src/core/pi/piResources.ts")>(
    "/src/core/pi/piResources.ts",
  );
  const executable = cli.resolveClaudeExecutable();
  if (!executable) throw new Error("No installed Claude client was found.");
  const env: NodeJS.ProcessEnv = {
    ...cli.claudeEnvFor(undefined, resolve(configDir)),
    ...options.CLAUDE_SEAT_ENV,
    // The first mate's per-reply allowance, which its fold's summary call shares.
    CLAUDE_CODE_MAX_OUTPUT_TOKENS: "8192",
  };
  // A shell inside another Claude session carries that session's own window, which overrides the one set here.
  delete env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
  const cwd = join(homedir(), ".infinitary-fold-summary-eval");
  mkdirSync(cwd, { recursive: true });
  return {
    configDir: resolve(configDir),
    executable,
    env,
    cwd,
    prompt: pi.buildFirstmateSystemPrompt("claude"),
    // A variant's instructions reach the fold as the seat sends its own (`claudeSummaryInstructions`);
    // a variant of none leaves the client's default alone.
    hooks: (summaryInstructions?: string) =>
      summaryInstructions
        ? { PreCompact: [{ hooks: [options.claudeSummaryInstructions(summaryInstructions)] }] }
        : undefined,
    close: () => runner.close(),
  };
}

type Client = Awaited<ReturnType<typeof client>>;

function inputTokens(usage: ClientSummary["modelUsage"]): number {
  let total = 0;
  for (const entry of Object.values(usage ?? {})) {
    const u = entry as Record<string, number>;
    total += (u.inputTokens ?? 0) + (u.cacheReadInputTokens ?? 0) + (u.cacheCreationInputTokens ?? 0);
  }
  return total;
}

function outputTokens(usage: ClientSummary["modelUsage"]): number {
  let total = 0;
  for (const entry of Object.values(usage ?? {})) total += (entry as Record<string, number>).outputTokens ?? 0;
  return total;
}

async function pool<T>(items: T[], size: number, work: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: size }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
    }),
  );
}

async function ask(c: Client, lines: TranscriptLine[], system: string, prompt: string) {
  return summarizeOnClient({
    lines,
    prompt,
    systemPrompt: system,
    model: values.model ?? "claude-opus-5-5",
    configDir: c.configDir,
    cwd: c.cwd,
    executable: c.executable,
    env: c.env,
  });
}

async function label(dir: string) {
  const c = await client();
  try {
    const todo = readCases(dir, "all").filter((item) => !item.labels);
    await pool(todo, Number(values.concurrency), async (item) => {
      const result = await ask(c, item.lines, LABELER_SYSTEM, LABELER_PROMPT);
      const match = /\{[\s\S]*\}/.exec(result.answer ?? "");
      if (!match) {
        console.error(`${item.id}: the labeler answered no JSON`);
        return;
      }
      writeFileSync(join(item.folder, "labels.json"), `${JSON.stringify(JSON.parse(match[0]), null, 2)}\n`);
      console.log(`${item.id}: labelled (${inputTokens(result.modelUsage)} input tokens)`);
    });
  } finally {
    await c.close();
  }
}

async function run(dir: string, out: string) {
  const variants = (values.variant ?? []).map((spec) => {
    const [name, file] = spec.split("=");
    if (!name || !file) throw new Error(`--variant ${spec}: write NAME=FILE or NAME=none.`);
    return { name, text: file === "none" ? undefined : readFileSync(file, "utf8").trim() };
  });
  if (variants.length === 0) throw new Error("Name at least one --variant NAME=FILE or NAME=none.");
  const ceiling = Number(values["max-input-tokens"]);
  const c = await client();
  let spent = 0;
  try {
    const jobs = readCases(dir, values.split ?? "tune").flatMap((item) => variants.map((variant) => ({ item, variant })));
    await pool(jobs, Number(values.concurrency), async ({ item, variant }) => {
      const file = join(out, variant.name, `${item.id}.json`);
      if (existsSync(file)) return;
      if (spent >= ceiling) {
        console.error(`${variant.name}/${item.id}: skipped, the round has read ${spent} input tokens`);
        return;
      }
      mkdirSync(join(out, variant.name), { recursive: true });
      const result = await summarizeOnClient({
        lines: item.lines,
        systemPrompt: c.prompt,
        hooks: c.hooks(variant.text),
        automatic: values.automatic ?? false,
        model: values.model ?? "claude-opus-5-5",
        configDir: c.configDir,
        cwd: c.cwd,
        executable: c.executable,
        env: c.env,
      });
      spent += inputTokens(result.modelUsage);
      writeFileSync(file, `${JSON.stringify({ case: item.id, split: item.split, variant: variant.name, ...result }, null, 2)}\n`);
      console.log(
        `${variant.name}/${item.id}: ${summaryBody(result.summary).length} characters, ${outputTokens(result.modelUsage)} output tokens, ${Math.round(result.durationMs / 1000)} s; round ${spent} input tokens`,
      );
    });
  } finally {
    await c.close();
  }
}

/** The summary's own token count: one call carrying it, less one carrying nothing. */
async function countTokens(c: Client, text: string, base: number): Promise<number> {
  const result = await ask(c, [], "Answer OK.", `${text}\n\nAnswer OK.`);
  return inputTokens(result.modelUsage) - base;
}

async function score(dir: string, runs: string, outFile?: string) {
  const c = await client();
  const scores: CaseScore[] = [];
  try {
    const cases = new Map(readCases(dir, "all").map((item) => [item.id, item]));
    const base = inputTokens((await ask(c, [], "Answer OK.", "\n\nAnswer OK.")).modelUsage);
    const files = readdirSync(runs).flatMap((variant) =>
      readdirSync(join(runs, variant))
        .filter((name) => name.endsWith(".json") && !name.endsWith(".score.json"))
        .map((name) => join(runs, variant, name)),
    );
    await pool(files, Number(values.concurrency), async (file) => {
      const scoreFile = file.replace(/\.json$/, ".score.json");
      if (existsSync(scoreFile)) {
        scores.push(JSON.parse(readFileSync(scoreFile, "utf8")) as CaseScore);
        return;
      }
      const result = JSON.parse(readFileSync(file, "utf8")) as ClientSummary & { case: string; split: string; variant: string };
      const item = cases.get(result.case);
      if (!item) return;
      const carried = item.lines.find((line) => line.isCompactSummary === true);
      const carriedText = String((carried?.message as { content?: unknown } | undefined)?.content ?? "");
      const body = summaryBody(result.summary);
      const tokens = await countTokens(c, body, base);
      const measures = measure(result.summary, item.labels, carriedText, outputTokens(result.modelUsage), tokens);
      let judgment: CaseScore["judgment"];
      if (item.labels) {
        const answer = await ask(c, [], "You judge summaries against fact lists. Never call tools.", judgePrompt(item.labels, body));
        judgment = parseJudgment(answer.answer ?? "", item.labels);
      }
      const entry: CaseScore = { case: result.case, split: result.split, variant: result.variant, measures, ...(judgment ? { judgment } : {}) };
      writeFileSync(scoreFile, `${JSON.stringify(entry, null, 2)}\n`);
      scores.push(entry);
      console.log(`${result.variant}/${result.case}: ${tokens} tokens`);
    });
  } finally {
    await c.close();
  }
  const report: Record<string, unknown> = {};
  for (const variant of [...new Set(scores.map((s) => s.variant))].sort()) {
    const mine = scores.filter((s) => s.variant === variant);
    report[variant] = {
      all: aggregate(mine),
      tune: aggregate(mine.filter((s) => s.split === "tune")),
      holdout: aggregate(mine.filter((s) => s.split === "holdout")),
    };
  }
  const text = `${JSON.stringify(report, null, 2)}\n`;
  if (outFile) writeFileSync(outFile, text);
  console.log(text);
}

const [command] = positionals;
if (values.help || !command) console.log(usage);
else if (command === "made-up") {
  const out = resolve(values.out ?? "");
  for (const item of madeUpCases()) writeCase(out, item);
  console.log(`Wrote ${madeUpCases().length} made-up cases into ${out}.`);
} else if (command === "cut") {
  if (!values.transcript || !values.out) throw new Error("cut needs --transcript and --out.");
  cut(resolve(values.transcript), resolve(values.out));
} else if (command === "label") {
  await label(resolve(values.cases ?? ""));
} else if (command === "run") {
  await run(resolve(values.cases ?? ""), resolve(values.out ?? ""));
} else if (command === "recorded") {
  const out = join(resolve(values.out ?? ""), "recorded");
  mkdirSync(out, { recursive: true });
  let written = 0;
  for (const item of readCases(resolve(values.cases ?? ""), "all")) {
    const original = (item as { original?: { summary?: unknown; compactMetadata?: Record<string, unknown> } }).original;
    if (typeof original?.summary !== "string") continue;
    const result = { case: item.id, split: item.split, variant: "recorded", summary: original.summary, boundary: original.compactMetadata, durationMs: 0 };
    writeFileSync(join(out, `${item.id}.json`), `${JSON.stringify(result, null, 2)}\n`);
    written += 1;
  }
  console.log(`Wrote ${written} recorded summaries into ${out}.`);
} else if (command === "score") {
  await score(resolve(values.cases ?? ""), resolve(values.runs ?? ""), values.out ? resolve(values.out) : undefined);
} else console.log(usage);
