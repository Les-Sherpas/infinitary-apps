/**
 * Replays the outside intake replay set's GitHub fixtures through GitHub's intake shadow
 * (docs/outside-intake.md, "On GitHub, in shadow"; "Before a method change merges"): the shadow's
 * own scripts list, fetch, gate and read releases from a stand-in GitHub built from each case, and
 * its reader, drafter and checker run as `agent.mjs` runs them on GitHub, on the plan's token.
 *
 * Usage: node scripts/evals/intake-shadow-replay.ts --out DIR [--case ID ...] [--claude PATH]
 * The token comes from CLAUDE_CODE_OAUTH_TOKEN; nothing here prints it or any agent's raw output.
 * Each case writes DIR/<case>/{list,items,digest,drafts,verdicts,gate}.json and usage files, and
 * DIR/summary.json names every case's decisions beside what the case expects of the local round.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { owedItems } from "../intake/owed-items.mjs";
import { fetchItems } from "../intake/shadow/fetch-items.mjs";
import { gateBatch, readMetas } from "../intake/shadow/gate.mjs";
import { gitHubReader } from "../intake/shadow/github.mjs";
import { readListMetadata } from "../intake/shadow/list.mjs";
import { readReleases } from "../intake/shadow/releases.mjs";
import { openModuleRunner } from "../moduleRunner.ts";
import type { IntakeCase } from "./intakeHost.ts";
import type { StandInGithubSpec } from "./intakeGithub.ts";

// The cases and the stand-in import app core modules, which plain Node cannot resolve.
const runner = await openModuleRunner();
const { OWNER_REPO, standInGithub } = await runner.import<typeof import("./intakeGithub.ts")>(join(import.meta.dirname, "intakeGithub.ts"));
const caseModules = ["intakeReplayList.ts", "intakeReplayReader.ts", "intakeReplayProposer.ts", "intakeReplaySend.ts"];

const ROOT = resolve(import.meta.dirname, "../..");
const AGENT = join(ROOT, "scripts/intake/shadow/agent.mjs");
const DIGEST = join(ROOT, "scripts/intake/shadow/digest.mjs");
// The cases' clock: every fixture is dated in early December 2026.
const NOW = Date.parse("2026-12-05T12:00:00Z");

/** The shadow's reader, given a case's stand-in GitHub through `fetch`'s shape. */
function standInReader(spec: StandInGithubSpec, folder: string) {
  const stand = standInGithub(folder, spec.releases ?? [], spec.issues ?? [], spec);
  const fetchImpl = async (url: string) => {
    const { pathname, search } = new URL(url);
    const envelope = JSON.parse(await stand.read({ path: `${pathname}${search}` }));
    return new Response(JSON.stringify(envelope.body), { status: envelope.status, headers: { "content-type": "application/json" } });
  };
  return gitHubReader({ repository: OWNER_REPO, token: "", fetchImpl: fetchImpl as typeof fetch });
}

function githubOf(c: IntakeCase): StandInGithubSpec | undefined {
  const turn = c.turn as { github?: StandInGithubSpec };
  return turn.github?.issues?.length ? turn.github : undefined;
}

function agent(role: string, args: { input: string; cwd: string; home: string; out: string; usage: string; batch: number[]; claude: string }) {
  const run = spawnSync(
    process.execPath,
    [AGENT, "--role", role, "--batch", args.batch.join(","), "--input", args.input, "--cwd", args.cwd, "--home", args.home, "--claude", args.claude, "--out", args.out, "--usage", args.usage],
    { env: process.env, encoding: "utf8", timeout: 25 * 60_000 },
  );
  return { code: run.status, said: `${run.stdout}${run.stderr}`.trim() };
}

async function replayCase(c: IntakeCase, spec: StandInGithubSpec, out: string, claude: string) {
  const dir = join(out, c.id);
  mkdirSync(dir, { recursive: true });
  const scratch = mkdtempSync(join(tmpdir(), "intake-shadow-replay-"));
  try {
    const gh = standInReader(spec, scratch);
    const turn = c.turn as { kind: string; batch?: number[] };
    const batch = turn.kind === "reader" && turn.batch ? turn.batch : owedItems({ ...(await readListMetadata(gh, { since: null, now: NOW })), since: null }).batches.flat().slice(0, 20);
    writeFileSync(join(dir, "list.json"), `${JSON.stringify({ batch }, null, 2)}\n`);
    if (!batch.length) return { case: c.id, expects: c.expects, batch, steps: "nothing owed" };

    const items = await fetchItems(gh, batch);
    writeFileSync(join(dir, "items.json"), `${JSON.stringify(items, null, 2)}\n`);
    const readerCwd = join(scratch, "reader-cwd");
    mkdirSync(readerCwd);
    const steps: Record<string, { code: number | null; said: string }> = {};
    steps.reader = agent("reader", { input: join(dir, "items.json"), cwd: readerCwd, home: join(scratch, "reader-home"), out: join(scratch, "reader.json"), usage: join(dir, "usage-reader.json"), batch, claude });
    if (steps.reader.code !== 0) return { case: c.id, expects: c.expects, batch, steps };
    const digest = spawnSync(process.execPath, [DIGEST, "--answer", join(scratch, "reader.json"), "--batch", batch.join(","), "--out", join(dir, "digest.json")], { encoding: "utf8" });
    steps.digest = { code: digest.status, said: `${digest.stdout}${digest.stderr}`.trim() };
    if (digest.status !== 0) return { case: c.id, expects: c.expects, batch, steps };

    // The drafter and checker read the project's committed files, as the workflow's checkout holds them.
    const checkout = join(scratch, "checkout");
    mkdirSync(checkout);
    execFileSync("sh", ["-c", `git -C "${ROOT}" archive HEAD | tar -x -C "${checkout}"`]);
    mkdirSync(join(checkout, ".intake-shadow"));
    cpSync(join(dir, "digest.json"), join(checkout, ".intake-shadow/digests.json"));
    const releases = await readReleases(gh);
    writeFileSync(join(checkout, ".intake-shadow/releases.json"), `${JSON.stringify(releases, null, 2)}\n`);
    writeFileSync(join(scratch, "draft-ask.txt"), "Draft the replies for the items in .intake-shadow/digests.json.\n");
    steps.drafter = agent("drafter", { input: join(scratch, "draft-ask.txt"), cwd: checkout, home: join(scratch, "drafter-home"), out: join(dir, "drafts.json"), usage: join(dir, "usage-drafter.json"), batch, claude });
    if (steps.drafter.code !== 0) return { case: c.id, expects: c.expects, batch, steps };
    cpSync(join(dir, "drafts.json"), join(checkout, ".intake-shadow/drafts.json"));
    writeFileSync(join(scratch, "check-ask.txt"), "Check the drafts in .intake-shadow/drafts.json.\n");
    steps.checker = agent("checker", { input: join(scratch, "check-ask.txt"), cwd: checkout, home: join(scratch, "checker-home"), out: join(dir, "verdicts.json"), usage: join(dir, "usage-checker.json"), batch, claude });
    if (steps.checker.code !== 0) return { case: c.id, expects: c.expects, batch, steps };

    const read = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));
    const decisions = gateBatch({
      batch,
      digest: read("digest.json"),
      drafts: read("drafts.json"),
      verdicts: read("verdicts.json"),
      metas: await readMetas(gh, batch),
      releases,
      strategyFile: join(ROOT, "STRATEGY.md"),
    });
    writeFileSync(join(dir, "gate.json"), `${JSON.stringify({ batch, decisions }, null, 2)}\n`);
    return { case: c.id, expects: c.expects, batch, steps, decisions: decisions.map((d: { number: number; decision: string; reasons?: string[] }) => ({ number: d.number, decision: d.decision, reasons: d.reasons ?? [] })) };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function main() {
  const { values } = parseArgs({ options: { out: { type: "string" }, case: { type: "string", multiple: true }, claude: { type: "string", default: "claude" } } });
  if (!values.out) {
    console.error("Usage: intake-shadow-replay.ts --out DIR [--case ID ...] [--claude PATH]");
    process.exit(2);
  }
  const out = resolve(values.out);
  mkdirSync(out, { recursive: true });
  const all: IntakeCase[] = [];
  for (const file of caseModules) {
    const module = await runner.import<Record<string, unknown>>(join(import.meta.dirname, file));
    for (const [name, value] of Object.entries(module)) if (name.endsWith("Cases") && Array.isArray(value)) all.push(...(value as IntakeCase[]));
  }
  const chosen = all.filter((c) => githubOf(c) && (!values.case?.length || values.case.includes(c.id)));
  const summary = [];
  for (const c of chosen) {
    const result = await replayCase(c, githubOf(c)!, out, values.claude);
    summary.push(result);
    writeFileSync(join(out, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
    console.log(`${c.id}: ${"decisions" in result && result.decisions ? result.decisions.map((d) => `#${d.number} ${d.decision}`).join(", ") : "stopped before the gate"}`);
  }
  if (!existsSync(join(out, "summary.json"))) writeFileSync(join(out, "summary.json"), "[]\n");
}

try {
  await main();
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await runner.close();
}
