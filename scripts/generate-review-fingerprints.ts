import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  englishAt,
  readSiteLanguages,
  reviewedFingerprints,
  unrecordedParts,
  writeFingerprints,
} from "./docs-site-languages.ts";
import { errorLine } from "./github-errors.ts";
import { openModuleRunner, REPO_ROOT } from "./moduleRunner.ts";
import {
  addedRecords,
  addToRecord,
  changeBase,
  generatedJson,
  git,
  lineMarks,
  type ReviewRecord,
  recordLine,
  reviewed,
} from "./review-records.ts";

/**
 * The generator of the review fingerprints (docs/testing.md, "Review records
 * and fingerprints"), which the merge batch runs (scripts/batch-regenerate.ts).
 * It writes a new value only for text whose changes since this checkout left
 * main each recorded a re-read, and leaves every other as it was, so the
 * check that compares it still fails.
 *
 *   node scripts/generate-review-fingerprints.ts            writes what it may
 *   node scripts/generate-review-fingerprints.ts --check    fails on a change
 *       with no record, and on a prompt value out of step
 *   node scripts/generate-review-fingerprints.ts --record "<why>"   records
 *       that the served card texts' new words were read, and writes them
 *
 * The docs pages' values are compared by scripts/docs-site-languages.ts, and
 * their records are written by its --stamp.
 */

const PROMPTS = "src/core/prompts";
export const WORDING_FILE = `${PROMPTS}/wording.generated.json`;
export const WORDING_RECORDS = `${PROMPTS}/wording-records`;
const SITE_RECORDS = "docs-site/reviews";

export type Wording = { CARD_AUTHORING: string; HANDOFF: string };
const TEXTS = ["CARD_AUTHORING", "HANDOFF"] as const;

/** The value the wording file holds for a text. */
export function wordingHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** A served text a sentence a line, so a record names the sentences a change touched. */
function sentences(text: string): string {
  return text.split(/(?<=[.?!])\s+/).join("\n");
}

async function wordingFrom(root: string): Promise<Wording> {
  const runner = await openModuleRunner([], root);
  try {
    const card = await runner.import<Wording>(join(root, PROMPTS, "cardContract.ts"));
    return { CARD_AUTHORING: card.CARD_AUTHORING, HANDOFF: card.HANDOFF };
  } finally {
    await runner.close();
  }
}

/**
 * The served texts at a version: a copy of the source the texts are built
 * from, with every file the checkout changed since put back as it was there.
 * A copy keeps the built files git does not hold, which the texts import.
 */
async function wordingAt(base: string, current: Wording): Promise<Wording> {
  const folders = ["src/core", "src/shared"];
  const changed = git(REPO_ROOT, ["diff", "--no-renames", "--name-only", "-z", base, "--", ...folders])
    .split("\0")
    .filter(Boolean);
  if (changed.length === 0) return current;
  const root = mkdtempSync(join(tmpdir(), "infinitary-wording-base-"));
  try {
    for (const folder of folders) cpSync(join(REPO_ROOT, folder), join(root, folder), { recursive: true });
    symlinkSync(join(REPO_ROOT, "node_modules"), join(root, "node_modules"), "junction");
    for (const path of changed) {
      try {
        writeFileSync(join(root, path), execFileSync("git", ["-C", REPO_ROOT, "show", `${base}:${path}`], { stdio: ["ignore", "pipe", "ignore"] }));
      } catch {
        // The base had no such file.
        rmSync(join(root, path), { force: true });
      }
    }
    return await wordingFrom(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function readWording(): Partial<Wording> {
  const path = join(REPO_ROOT, WORDING_FILE);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
}

/** The wording file's values a generator may write: a new one only for a text whose change was recorded. */
export function reviewedWording(
  had: Partial<Wording>,
  before: Wording,
  now: Wording,
  records: readonly ReviewRecord[],
): { values: Partial<Wording>; held: string[] } {
  const values: Partial<Wording> = {};
  const held: string[] = [];
  for (const name of TEXTS) {
    const value = wordingHash(now[name]);
    if (had[name] === value || reviewed(name, sentences(before[name]), sentences(now[name]), records)) {
      values[name] = value;
    } else {
      held.push(name);
      if (had[name]) values[name] = had[name];
    }
  }
  return { values, held };
}

/** Each served text changed since its base with no record of the re-read. */
export function unrecordedWording(before: Wording, now: Wording, records: readonly ReviewRecord[]): string[] {
  return TEXTS.filter((name) => {
    const [was, is] = [sentences(before[name]), sentences(now[name])];
    return lineMarks(was, is).length > 0 && !reviewed(name, was, is, records);
  });
}

const RECORD_COMMAND = 'node scripts/generate-review-fingerprints.ts --record "<what changed and why>"';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const base = changeBase(REPO_ROOT);
  const now = await wordingFrom(REPO_ROOT);
  const before = base ? await wordingAt(base, now) : now;
  const at = args.indexOf("--record");
  if (at !== -1) {
    const why = args[at + 1]?.trim();
    if (!why || why.startsWith("--")) throw new Error(`usage: ${RECORD_COMMAND}`);
    const had = readWording();
    const moved = TEXTS.filter(
      (name) => had[name] !== wordingHash(now[name]) || lineMarks(sentences(before[name]), sentences(now[name])).length > 0,
    );
    if (moved.length === 0) return console.log("The served card texts are as recorded; nothing to add.");
    addToRecord(REPO_ROOT, WORDING_RECORDS, ".md", [
      why,
      ...moved.map((name) => recordLine(name, sentences(before[name]), sentences(now[name]))),
    ]);
    writeFileSync(
      join(REPO_ROOT, WORDING_FILE),
      generatedJson(Object.fromEntries(TEXTS.map((name) => [name, wordingHash(now[name])]))),
    );
    return console.log(`Recorded ${moved.join(" and ")} and wrote ${WORDING_FILE}.`);
  }
  const site = readSiteLanguages();
  // Without history nothing can be told reviewed, so no record is read.
  const englishBefore = base ? englishAt(base) : (name: string) => site.english.get(name) ?? "";
  const siteRecords = base ? addedRecords(REPO_ROOT, SITE_RECORDS, base) : [];
  const wordingRecords = base ? addedRecords(REPO_ROOT, WORDING_RECORDS, base) : [];
  if (args.includes("--check")) {
    const problems = [
      ...TEXTS.filter((name) => readWording()[name] !== wordingHash(now[name])).map(
        (name) => `${WORDING_FILE} does not hold ${name}'s words: once they are read, run ${RECORD_COMMAND}`,
      ),
      ...unrecordedWording(before, now, wordingRecords).map(
        (name) => `${name} changed with no record of it: run ${RECORD_COMMAND}`,
      ),
      ...unrecordedParts(site, englishBefore, siteRecords).map(
        (part) =>
          `${part} has no record of a re-read since its English changed: bring it up to date, then run node scripts/docs-site-languages.ts --stamp docs-site/src/content/docs/${part.split(" ")[0]}`,
      ),
    ];
    if (!base) console.log("No history reaches where this checkout left main, so no record was read.");
    for (const problem of problems) console.error(errorLine(problem, { title: "Review records" }));
    if (problems.length > 0) process.exit(1);
    console.log("The review records check passed.");
    return;
  }
  const docs = reviewedFingerprints(site, englishBefore, siteRecords);
  writeFingerprints(docs.recorded);
  const wording = reviewedWording(readWording(), before, now, wordingRecords);
  writeFileSync(join(REPO_ROOT, WORDING_FILE), generatedJson(wording.values));
  const held = [...docs.held, ...wording.held];
  if (held.length > 0) {
    console.log(`Left as they were, with no record that their change was read: ${held.join("; ")}`);
  }
}

if (process.argv[1]?.endsWith("generate-review-fingerprints.ts")) await main();
